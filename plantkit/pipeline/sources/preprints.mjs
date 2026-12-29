// Zero-dependency Extended Preprints & Tier C Secondary Journals collector (PlantKit v6).
// Includes bioRxiv cross-categories (biochemistry, biophysics, microbiology),
// Crossref Research Square (10.21203) + Preprints.org (10.20944), and 8 secondary journals
// with from-pub-date for Elsevier/Springer journals (Structure, aBIOTECH, JBC).
// Skips zero-yield molecular_biology, arXiv:q-bio.BM, and SSRN.
import '../../discovery.js';
import {getOpenAlex} from '../openalex.mjs';

const D = globalThis.PlantDiscovery;
const UA = 'PlantKit/6.0 (public academic discovery; mailto:plantkit@example.org)';
const wait = ms => new Promise(r => setTimeout(r, ms));

export const BIORXIV_EXTRA_CATEGORIES = ['biochemistry', 'biophysics', 'microbiology'];

export const SECONDARY_JOURNALS = [
  { key: 'emboj', name: 'The EMBO Journal', issns: ['0261-4189', '1460-2075'], dateFilter: 'online', scope: 'general' },
  { key: 'structure', name: 'Structure', issns: ['0969-2126', '1878-4186'], dateFilter: 'pub', scope: 'general' },
  { key: 'pce', name: 'Plant, Cell & Environment', issns: ['0140-7791', '1365-3040'], dateFilter: 'online', scope: 'plant' },
  { key: 'jipb', name: 'Journal of Integrative Plant Biology', issns: ['1672-9072', '1744-7909'], dateFilter: 'online', scope: 'plant' },
  { key: 'abiotech', name: 'aBIOTECH', issns: ['2096-6326', '2662-1738'], dateFilter: 'pub', scope: 'plant' },
  { key: 'jbc', name: 'Journal of Biological Chemistry', issns: ['0021-9258', '1083-351X'], dateFilter: 'pub', scope: 'general' },
  { key: 'nar', name: 'Nucleic Acids Research', issns: ['0305-1048', '1362-4962'], dateFilter: 'online', scope: 'general' },
  { key: 'plosgen', name: 'PLOS Genetics', issns: ['1553-7390', '1553-7404'], dateFilter: 'online', scope: 'general' },
];

const PLANT_CORE_RE = /\b(?:plants?|arabidopsis|oryza|rice|wheat|triticum|maize|zea mays|soybean|glycine max|medicago|lotus japonicus|legumes?|leguminous|alfalfa|chickpea|pea|phaseolus|vigna|rhizobi\w*|sinorhizobium|bradyrhizobium|mesorhizobium|azospirillum|nodulat\w*|root nodule\w*|symbiosome\w*|bacteroid\w*|nitrogenase|nod factor\w*|nicotiana|tobacco|tomato|solanum|potato|barley|hordeum|sorghum|cotton|gossypium|brassica|poplar|populus|marchantia|physcomitrium|chlamydomonas|chloroplast\w*|plastid\w*|photosynthe\w*|stomata\w*|phloem|xylem|meristem|rhizosphere|phytohormone\w*|auxin|gibberellin|jasmonat\w*|salicylat\w*|strigolacton\w*|brassinosteroid\w*|cytokinin\w*|abscisic|ethylene receptor|feronia|bak1|bik1|rlck\w*|pti|eti|serk\d*|fls2|mik2|scoop\w*|screw\w*|ralf\w*|phytosulfokin\w*|spindly|della|nsp[12]|nin|nfr[15]|symrk|in planta|planta|angiosperm\w*|monocot\w*|dicot\w*|eudicot\w*|bryophyte\w*|crop\w*|agronom\w*|cereal\w*|flora|leaf|leaves|seedling\w*|roots?|floral|pollen|endosperm|pericarp|mesophyll|guard cell\w*|cell wall\w*|lignin|suberin|trichome\w*|phytoalexin\w*|phytopathogen\w*|oomycet\w*|magnaporthe|xanthomonas|ralstonia|fusarium|agrobacterium|grapevine|citrus|apple|malus|cucumber|cucumis|tea plant|camellia|cannabis|lotus|vicia|lupinus|trifolium|cajanus|arachis|peanut|faba|herbicide\w*|duckweed|chitosan|chitin|receptor[- ]like)\b/i;

const ANIMAL_MEDICAL_RE = /\b(?:human\w*|patients?|clinical|tumor\w*|tumour\w*|cancer\w*|carcinoma|glioma|leukemia|mouse|mice|murine|rats?|mammali\w*|zebrafish|drosophila|c\.? elegans|caenorhabditis|xenopus|he[kl]293|hela|cho cells?|hiv|sars-cov|covid|influenza|hepatitis|herpes|malaria|plasmodium|trypanosoma|neuron\w*|synap\w*|brain|hippocamp\w*|cardiac|myocardi\w*|renal|kidney|liver|hepatic|lung|pulmonar\w*|diabetes|insulin|obesity|alzheimer\w*|parkinson\w*|immunotherap\w*|t[- ]cell\w*|b[- ]cell\w*|macrophage\w*|neutrophil\w*|cytokine\w*|antibody|vaccin\w*|blood|serum|plasma|platelet\w*|vascular|endotheli\w*|embryo(?:nic)? stem|sperm|oocyte|testis|ovary|prostate|breast|colon|gastric|gut|microbiota in mice|intestin\w*)\b/i;

export function assessPlantFit(row, journalScope = '') {
  const title = String(row.title || '');
  const text = `${title} ${row.abstractText || ''}`;
  const isPlantJournal = (journalScope || row.journalScope) === 'plant';
  const plantInTitle = PLANT_CORE_RE.test(title);
  const plantMatches = text.match(new RegExp(PLANT_CORE_RE.source, 'gi')) || [];
  const animalInTitle = ANIMAL_MEDICAL_RE.test(title);
  const animalMatches = text.match(new RegExp(ANIMAL_MEDICAL_RE.source, 'gi')) || [];
  const strongPlant = isPlantJournal || plantInTitle || (plantMatches.length >= 2 && animalMatches.length <= 1);
  const likelyNoise = animalInTitle && !plantInTitle;
  return {
    plantRelevant: strongPlant && !likelyNoise,
    isPlantJournal,
    plantInTitle,
    plantHitCount: plantMatches.length,
    animalInTitle,
    animalHitCount: animalMatches.length,
    likelyNoise,
  };
}

async function fetchJson(url, { timeoutMs = 22000, retries = 2, signal } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(onAbort, timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA },
        signal: abort.signal,
        referrerPolicy: 'no-referrer',
      });
      if (res.ok) return { ok: true, status: res.status, data: await res.json() };
      lastErr = { ok: false, status: res.status, error: `HTTP ${res.status}` };
      if (res.status < 500 && res.status !== 429 && res.status !== 408) return lastErr;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = { ok: false, status: 0, error: e.cause?.code || e.name || e.message };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (i < retries) await wait(900 * 2 ** i);
  }
  return lastErr;
}

function normalizeCrossrefPosted(item, serverName) {
  const posted = item.posted?.['date-parts']?.[0]?.length === 3
    ? D.iso(item.posted['date-parts'][0].map(n => String(n).padStart(2, '0')).join('-'))
    : '';
  const created = item.created?.['date-parts']?.[0]?.length === 3
    ? D.iso(item.created['date-parts'][0].map(n => String(n).padStart(2, '0')).join('-'))
    : '';
  return D.norm({
    source: 'PPR',
    id: item.DOI,
    doi: item.DOI,
    title: item.title?.[0],
    abstractText: item.abstract,
    authorString: item.author?.map(a => [a.family, a.given].filter(Boolean).join(' ') || a.name).join(', '),
    journalTitle: serverName,
    types: ['preprint'],
    preprintServer: serverName,
    pubYear: (posted || created).slice(0, 4),
    firstPublicationDate: posted || created,
    discoveryOrigin: 'preprint',
    discoveryOrigins: ['preprint'],
    dateSource: 'ppr_ext',
  }, 'ppr_ext');
}

async function fetchBiorxivCategory(category, start, end, { maxPages = 22, signal } = {}) {
  let cursor = 0, total = null, error = null;
  const rows = [];
  for (let p = 0; p < maxPages; p++) {
    if (p > 0) await wait(300);
    const url = `https://api.biorxiv.org/details/biorxiv/${start}/${end}/${cursor}/json?category=${category}`;
    const res = await fetchJson(url, { signal });
    if (!res.ok) { error = res.error; break; }
    total = Number(res.data?.messages?.[0]?.total ?? 0);
    const batch = res.data?.collection || [];
    for (const r of batch) {
      const n = D.bioRow(r);
      if (n) {
        n.sources = D.unique([...n.sources, 'ppr_ext']);
        n.discoveryOrigin = 'preprint';
        n.discoveryOrigins = ['preprint'];
        rows.push(n);
      }
    }
    cursor += batch.length;
    if (!batch.length || cursor >= total) break;
  }
  return { key: `biorxiv:${category}`, examined: rows.length, rows, error };
}

async function fetchCrossrefPreprints(name, prefix, start, end, { maxPages = 3, signal } = {}) {
  const q = 'plant Arabidopsis legume nodulation rhizobium receptor peptide enzyme structure';
  const rows = [];
  let total = null, error = null;
  for (let p = 0; p < maxPages; p++) {
    if (p > 0) await wait(900);
    const params = new URLSearchParams({
      filter: `prefix:${prefix},type:posted-content,from-posted-date:${start},until-posted-date:${end}`,
      'query.bibliographic': q,
      select: 'DOI,title,posted,created,abstract,author',
      rows: '100',
      offset: String(p * 100),
    });
    const res = await fetchJson(`https://api.crossref.org/works?${params}`, { signal });
    if (!res.ok) { error = res.error; break; }
    total = Number(res.data?.message?.['total-results'] ?? 0);
    const items = res.data?.message?.items || [];
    for (const it of items) {
      const n = normalizeCrossrefPosted(it, name);
      if (n) rows.push(n);
    }
    if (items.length < 100 || (p + 1) * 100 >= total) break;
  }
  return { key: `crossref-ppr:${prefix}`, examined: rows.length, rows, error };
}

async function fetchSecondaryJournal(j, start, end, { maxPages = 3, signal } = {}) {
  const rows = [];
  let total = null, error = null;
  const fromKey = j.dateFilter === 'online' ? 'from-online-pub-date' : 'from-pub-date';
  const untilKey = j.dateFilter === 'online' ? 'until-online-pub-date' : 'until-pub-date';
  const filter = [`${fromKey}:${start}`, `${untilKey}:${end}`, 'type:journal-article', ...j.issns.map(s => `issn:${s}`)].join(',');
  for (let p = 0; p < maxPages; p++) {
    if (p > 0) await wait(600);
    const params = new URLSearchParams({
      filter,
      select: 'DOI,title,container-title,published-online,published-print,published,abstract,author,relation,type,update-to',
      rows: '100',
      offset: String(p * 100),
      order: 'desc',
      sort: j.dateFilter === 'online' ? 'published-online' : 'published',
    });
    const res = await fetchJson(`https://api.crossref.org/works?${params}`, { signal });
    if (!res.ok) { error = res.error; break; }
    total = Number(res.data?.message?.['total-results'] ?? 0);
    const items = res.data?.message?.items || [];
    for (const it of items) {
      const n = D.crossRow(it);
      if (n) {
        n.sources = D.unique([...n.sources, 'cross_sec']);
        n.discoveryOrigin = 'journal';
        n.discoveryOrigins = ['journal'];
        rows.push({ row: n, journalScope: j.scope });
      }
    }
    if (items.length < 100 || (p + 1) * 100 >= total) break;
  }
  return { key: `journal:${j.key}`, scope: j.scope, examined: rows.length, items: rows, error };
}

export async function backfillAbstractsOpenAlex(rows, { signal } = {}) {
  const missing = rows.filter(r => !r.abstractText?.trim() && D.validDoi(r.doi));
  let filled = 0;
  for (let i = 0; i < missing.length; i += 25) {
    if (i > 0) await wait(350);
    const batch = missing.slice(i, i + 25);
    const map = new Map(batch.map(r => [D.doi(r.doi), r]));
    const params = new URLSearchParams({
      filter: `doi:${[...map.keys()].join('|')}`,
      per_page: '25',
      select: 'id,doi,title,type,ids,open_access,abstract_inverted_index,is_retracted',
    });
    let data;
    try {
      data = await getOpenAlex(`https://api.openalex.org/works?${params}`, { timeoutMs: 20000, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      continue;
    }
    for (const hit of data?.results || []) {
      const target = map.get(D.validDoi(hit.doi));
      if (!target) continue;
      const extra = D.oaRow(hit);
      if (extra?.abstractText && !target.abstractText?.trim()) {
        target.abstractText = extra.abstractText;
        target.sources = D.unique([...(target.sources || []), 'oa']);
        if (!target.oaUrl && extra.oaUrl) target.oaUrl = extra.oaUrl;
        if (extra.isOpenAccess === 'Y') target.isOpenAccess = 'Y';
        filled++;
      }
    }
  }
  return { requested: missing.length, filled };
}

export async function collectPreprintsExt({ start, end, signal } = {}) {
  const parts = [];
  let errorCount = 0;
  // Run bioRxiv cross-categories 2 at a time
  for (let i = 0; i < BIORXIV_EXTRA_CATEGORIES.length; i += 2) {
    const chunk = await Promise.all(BIORXIV_EXTRA_CATEGORIES.slice(i, i + 2).map(c => fetchBiorxivCategory(c, start, end, { signal })));
    for (const r of chunk) { if (r.error) errorCount++; parts.push(r); }
  }
  const rs = await fetchCrossrefPreprints('Research Square', '10.21203', start, end, { signal });
  if (rs.error) errorCount++;
  parts.push(rs);
  await wait(400);
  const po = await fetchCrossrefPreprints('Preprints.org', '10.20944', start, end, { signal });
  if (po.error) errorCount++;
  parts.push(po);

  const allRaw = parts.flatMap(p => p.rows);
  const missingAbs = allRaw.filter(r => !r.abstractText?.trim());
  if (missingAbs.length) await backfillAbstractsOpenAlex(missingAbs, { signal });

  const kept = allRaw.filter(r => {
    const g = D.signals(r)[0];
    if (g.level < 2) return false;
    return assessPlantFit(r, 'general').plantRelevant;
  });
  const rows = D.merge(kept);
  const state = errorCount === 0 ? 'ok' : (rows.length || errorCount < parts.length ? 'partial' : 'failed');
  return {
    state,
    examined: parts.reduce((s, p) => s + p.examined, 0),
    count: rows.length,
    error: errorCount ? `${errorCount}/${parts.length} 子源异常` : undefined,
    rows,
  };
}

export async function collectSecondaryJournals({ start, end, signal } = {}) {
  const wrapped = [];
  let examined = 0;
  let errorCount = 0;
  for (const j of SECONDARY_JOURNALS) {
    await wait(350);
    const res = await fetchSecondaryJournal(j, start, end, { signal });
    examined += res.examined;
    if (res.error) errorCount++;
    wrapped.push(...res.items);
  }
  // Batch backfill missing abstracts via OpenAlex so Elsevier/Springer journals are scored fairly
  await backfillAbstractsOpenAlex(wrapped.map(x => x.row), { signal });

  const kept = wrapped
    .filter(({ row, journalScope }) => {
      const g = D.signals(row)[0];
      if (g.level < 2) return false;
      return assessPlantFit(row, journalScope).plantRelevant;
    })
    .map(x => x.row);
  const rows = D.merge(kept);
  const state = errorCount === 0 ? 'ok' : (rows.length || errorCount < SECONDARY_JOURNALS.length ? 'partial' : 'failed');
  return {
    state,
    examined,
    count: rows.length,
    error: errorCount ? `${errorCount}/${SECONDARY_JOURNALS.length} 期刊异常` : undefined,
    rows,
  };
}

export default {
  id: 'ppr_ext',
  label: '拓展预印本',
  browserSafe: false,
  defaultInBrowser: false,
  origin: 'preprint',
  async run(ctx) {
    const res = await collectPreprintsExt({ start: ctx.start, end: ctx.end, signal: ctx.signal });
    ctx.push(res.rows);
    return res.state === 'ok';
  },
};
