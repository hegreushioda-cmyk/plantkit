// Node 22+, no third-party runtime dependencies. Only hard-coded public searches are sent.
import '../discovery.js';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {getOpenAlex} from './openalex.mjs';
import {collectOpenAlexCitations, collectSemanticRecs} from './sources/citation.mjs';
import {collectPreprintsExt, collectSecondaryJournals} from './sources/preprints.mjs';
import {fetchPmcFullText} from './pmc-fulltext.mjs';
import {buildRunReport, formatRunSummary} from './run-report.mjs';

const D = globalThis.PlantDiscovery;
process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const args = process.argv.slice(2);
const get = (name, defaultValue) => args.includes('--' + name) ? args[args.indexOf('--' + name) + 1] : defaultValue;
const end = get('end', D.dateKey());
const days = Number(get('days', 30));
const profile = get('profile', 'ci');
if (!['ci', 'browser'].includes(profile)) throw Error('Use --profile ci|browser');
if (!D.iso(end) || !Number.isInteger(days) || days < 1 || days > 90) throw Error('Use --days 1..90 and --end YYYY-MM-DD');
const start = D.shift(end, 1 - days);

const allKeys = Object.keys(D.sourceNames);
const defaultIds = profile === 'browser' ? D.browserSourceOrder : D.ciSourceOrder;
const ids = get('sources', defaultIds.join(',')).split(',').filter(Boolean);
if (ids.some(id => !allKeys.includes(id))) throw Error('Invalid source');

const coreIds = ids.filter(id => ['epmc', 'med', 'bio', 'cross', 'oa', 'pdb', 'lab'].includes(id));
const modularIds = ids.filter(id => ['cite', 'sem', 'ppr_ext', 'cross_sec'].includes(id));

const fullPath = path.join(tmpdir(), 'plantkit-public-candidates-v6.json');
const target = 'data/discovery.json';
const digestsPath = 'data/digests.json';
const stored = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : null;
const digestCache = fs.existsSync(digestsPath) ? JSON.parse(fs.readFileSync(digestsPath, 'utf8')) : {};
const protectedIds = new Set(Object.keys(digestCache));

const started = Date.now();
const logState = (name, state) =>
  console.log(name, state.state, `${state.count}/${state.examined}`, state.error || '', Math.round((Date.now() - started) / 1000) + 's');

// 1. Core collectors via shared discovery.js (includes browser-safe RCSB PDB)
const openAlex = profile === 'ci' ? getOpenAlex : undefined;
if (openAlex) console.log('OpenAlex access:', process.env.OPENALEX_API_KEY?.trim() ? 'authenticated' : 'anonymous');
const data = await D.collect({
  start,
  end,
  profile,
  ids: coreIds,
  full: profile === 'ci',
  getOpenAlex: openAlex,
  onStatus: logState,
});

// Tag discoveryOrigin on freshly collected core rows so provenance survives merge
for (const r of data.rows) {
  if (!r.discoveryOrigin) {
    const src = (r.sources || []).find(s => s !== 'lab') || r.sources?.[0];
    const origin = D.defaultOriginFor(src);
    r.discoveryOrigin = origin;
    r.discoveryOrigins = D.unique([...(r.discoveryOrigins || []), origin]);
  }
}

// 2. Modular CI-only v6 collectors (citation graph, semantic recs, cross-cat preprints, Tier C secondary journals)
const extraRows = [];
if (profile === 'ci' && modularIds.length) {
  const jobs = [];
  if (modularIds.includes('cite')) {
    jobs.push((async () => {
      try {
        const res = await collectOpenAlexCitations({ start, end });
        const st = { state: res.state, count: res.count, examined: res.examined, ...(res.error ? { error: res.error } : {}), at: new Date().toISOString() };
        data.states.cite = st;
        logState('cite', st);
        extraRows.push(...res.rows);
      } catch (e) {
        const st = { state: 'failed', count: 0, examined: 0, error: e.message, at: new Date().toISOString() };
        data.states.cite = st;
        logState('cite', st);
      }
    })());
  }
  if (modularIds.includes('sem')) {
    jobs.push((async () => {
      const res = await collectSemanticRecs({ start, end });
      const st = { state: res.state, count: res.count, examined: res.examined, ...(res.error ? { error: res.error } : {}), at: new Date().toISOString() };
      data.states.sem = st;
      logState('sem', st);
      extraRows.push(...res.rows);
    })());
  }
  if (modularIds.includes('ppr_ext')) {
    jobs.push((async () => {
      try {
        const res = await collectPreprintsExt({ start, end });
        const st = { state: res.state, count: res.count, examined: res.examined, ...(res.error ? { error: res.error } : {}), at: new Date().toISOString() };
        data.states.ppr_ext = st;
        logState('ppr_ext', st);
        extraRows.push(...res.rows);
      } catch (e) {
        const st = { state: 'failed', count: 0, examined: 0, error: e.message, at: new Date().toISOString() };
        data.states.ppr_ext = st;
        logState('ppr_ext', st);
      }
    })());
  }
  if (modularIds.includes('cross_sec')) {
    jobs.push((async () => {
      try {
        const res = await collectSecondaryJournals({ start, end });
        const st = { state: res.state, count: res.count, examined: res.examined, ...(res.error ? { error: res.error } : {}), at: new Date().toISOString() };
        data.states.cross_sec = st;
        logState('cross_sec', st);
        extraRows.push(...res.rows);
      } catch (e) {
        const st = { state: 'failed', count: 0, examined: 0, error: e.message, at: new Date().toISOString() };
        data.states.cross_sec = st;
        logState('cross_sec', st);
      }
    })());
  }
  await Promise.all(jobs);
}

const combinedNew = [...data.rows, ...extraRows];
if (!combinedNew.length || !Object.keys(data.states).some(k => k !== 'lab' && data.states[k].state !== 'failed')) {
  throw Error('No successful source. Preserving earlier snapshot.');
}

// 3. 90-day rolling retention (lab all-time)
const window90 = D.shift(end, -89);
const within90 = r =>
  D.isLab(r) ||
  [
    D.dateOf(r),
    r.firstIndexDate,
    r.pubmedEntryDate,
    r.electronicPublicationDate,
    r.revisionDate,
    ...(r.pdbEntries || []).map(p => p.releaseDate),
  ].some(t => t && t >= window90 && t <= end);

const base = args.includes('--fresh') ? [] : (stored?.rows || []).filter(within90);
const baseDigested = new Map();
for (const r of base) {
  const id = D.identity(r);
  if (protectedIds.has(id)) baseDigested.set(id, { ...r });
}
data.rows = D.merge([...base, ...combinedNew]).filter(within90);

// 4. DOI abstract/OA/PMCID backfill
data.backfill = await D.backfill(data.rows, undefined, openAlex);
data.rows = D.merge(data.rows);

// Preserve exact provenance-hashed metadata for already-digested rows while retaining v6 enrichments
for (const r of data.rows) {
  const orig = baseDigested.get(D.identity(r));
  if (!orig) continue;
  for (const k of ['title', 'doi', 'pmid', 'abstractText', 'firstPublicationDate', 'publishedDate', 'electronicPublicationDate', 'revisionDate', 'flags']) {
    if (orig[k] === undefined) delete r[k];
    else r[k] = orig[k];
  }
}

// 5. Hard 500-row cap (never drop lab, pdb, caution, level === 3, or already-digested rows)
const MAX_ROWS = 500;
if (data.rows.length > MAX_ROWS) {
  const isProtected = r => {
    if (D.isLab(r) || protectedIds.has(D.identity(r))) return true;
    if (r.source === 'PDB' || r.pdbEntries?.length) return true;
    const g = D.assess(r);
    return g.level === 3 || !!g.caution;
  };
  const protectedRows = data.rows.filter(isProtected);
  const droppable = data.rows
    .filter(r => !isProtected(r))
    .sort((a, b) => D.assess(b).level - D.assess(a).level || D.dateOf(b, 'updated').localeCompare(D.dateOf(a, 'updated')));
  const keepCount = Math.max(0, MAX_ROWS - protectedRows.length);
  data.rows = [...protectedRows, ...droppable.slice(0, keepCount)];
  console.log(`Retention cap applied: trimmed ${droppable.length - keepCount} low-priority rows to stay <= ${MAX_ROWS}`);
}

// 6. Lightweight Europe PMC full-text availability & PDB cross-link check (CI only, zero raw XML stored!)
if (profile === 'ci' && !args.includes('--skip-fulltext')) {
  const targets = data.rows
    .filter(r => /^PMC\d+$/i.test(r.pmcid || '') && !r.fulltextAvailable && (D.isLab(r) || D.assess(r).level >= 2))
    .sort((a, b) => Number(D.isLab(b)) - Number(D.isLab(a)) || D.assess(b).level - D.assess(a).level || D.dateOf(b, 'updated').localeCompare(D.dateOf(a, 'updated')))
    .slice(0, 30);
  let checked = 0, available = 0, pdbLinks = 0, unavailable = 0;
  const queue = [...targets];
  async function worker() {
    for (; queue.length;) {
      const r = queue.shift();
      checked++;
      try {
        const res = await fetchPmcFullText(r.pmcid, { timeoutMs: 25000, retries: 1 });
        if (res.ok && res.hasBody) {
          available++;
          r.fulltextAvailable = true;
          if (res.figureCount > 0) r.figureCount = res.figureCount;
          if (res.tableCount > 0) r.tableCount = res.tableCount;
          if (res.pdbIdsInText?.length) {
            const added = res.pdbIdsInText.slice(0, 12).map(id => ({ pdbId: id, method: 'OTHER' }));
            r.pdbEntries = D.normPdbEntries([...(r.pdbEntries || []), ...added]);
            pdbLinks += res.pdbIdsInText.length;
          }
        } else {
          unavailable++;
        }
      } catch { unavailable++; }
    }
  }
  if (queue.length) {
    await Promise.all(Array.from({ length: Math.min(5, queue.length) }, worker));
  }
  data.fulltextCheck = { checked, available, unavailable, pdbLinks };
  console.log({ fulltextCheck: data.fulltextCheck });
}

console.log({ tiers: data.states.cross?.tiers, backfill: data.backfill, totalRows: data.rows.length });
const isFresh = args.includes('--fresh');
if (!isFresh) data.states = { ...stored?.states, ...data.states };
const previousRows = !isFresh && Array.isArray(stored?.rows) ? stored.rows : null;
data.runReport = buildRunReport(previousRows, data.rows, { fresh: isFresh });
const runSummary = formatRunSummary(data.runReport, data.states);
console.log(runSummary);
if (process.env.GITHUB_STEP_SUMMARY) {
  try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, runSummary + '\n\n'); } catch {}
}

const write = (p, v) => { fs.writeFileSync(p + '.tmp', JSON.stringify(v)); fs.renameSync(p + '.tmp', p); };
write(fullPath, data);
write(target, { ...data, rows: data.rows.map(r => D.snapshotRow(r, protectedIds)) });
console.log(`${data.rows.length} records saved (profile=${profile}, elapsed=${Math.round((Date.now() - started) / 1000)}s)`);
for (const r of data.rows.filter(r => !r.lab && r.source !== 'PDB' && D.dateOf(r) <= end && D.assess(r).level >= 2).sort((a, b) => D.dateOf(b).localeCompare(D.dateOf(a))).slice(0, 10)) {
  console.log(D.dateOf(r), D.assess(r).grade, `[${(r.discoveryOrigins || [r.discoveryOrigin]).filter(Boolean).join(',') || 'v5'}]`, r.title.slice(0, 90));
}
