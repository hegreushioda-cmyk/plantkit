import {readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {createHttp} from './http.mjs';
import {authorMetadata, dedupe, doiOf, isJournalFurniture, normalizeItem, paperStatus, plain, shiftDay, todayAt} from './normalize.mjs';
import {fitSnapshot, publicData, validDate, validItem, validSource} from './validate.mjs';
import {paperSources} from './sources/papers.mjs';
import {journalSources} from './sources/journals.mjs';
import {databaseSources} from './sources/databases.mjs';
import {domesticSources} from './sources/domestic.mjs';
import {societySources} from './sources/societies.mjs';
import {softwareSources} from './sources/software-ai.mjs';

export const adapters = [...paperSources, ...journalSources, ...databaseSources,
  ...domesticSources, ...societySources, ...softwareSources];
const calendar = globalThis.PlantCalendar;
const httpStatus = /^HTTP [1-5]\d{2}$/;
const verifiedSchedule = {
  'cal:oxford-funding': {precision: 'instant', start: '2027-01-06T12:00:00Z', zone: 'Europe/London',
    url: 'https://www.ox.ac.uk/admissions/graduate/courses/dphil-biology'}
};
// Historical SPINDLY structures from the RCSB entry API, cross-referenced by UniProt Q96301.
const verifiedStructures = [
  {pdbId: '7Y4I', title: 'Crystal structure of SPINDLY in complex with GDP',
    releaseDate: '2022-12-07', method: 'X-RAY DIFFRACTION', resolution: 2.85,
    species: 'Arabidopsis thaliana', uniprot: 'Q96301', doi: '10.1038/s41467-022-35234-0'},
  {pdbId: '8DTF', title: 'Cryo-EM structure of the full length Arabidopsis SPY with complete TPRs',
    releaseDate: '2023-03-08', method: 'ELECTRON MICROSCOPY', resolution: 3.7,
    species: 'Arabidopsis thaliana', uniprot: 'Q96301'}
];

function errorText(error) {
  if (httpStatus.test(error?.message)) return error.message;
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return '请求超时';
  if (/CERT|ISSUER|TLS|SSL/.test(error?.cause?.code || '')) return 'TLS 证书校验失败';
  if (error?.name === 'TypeError') return '网络连接失败';
  if (error?.name === 'SyntaxError') return '响应格式无效';
  if (/^上游|^本地文献/.test(error?.message || '') && publicData(error.message)) return plain(error.message, 75);
  return '来源响应无法解析';
}

function validators(response) {
  const metadata = {};
  if (/^(?:W\/)?"[\w:./+-]{1,110}"$/.test(response.etag || '') && publicData(response.etag)) metadata.etag = response.etag;
  if (response.lastModified && Number.isFinite(Date.parse(response.lastModified))) {
    metadata.lastModified = new Date(response.lastModified).toUTCString();
  }
  return metadata;
}

async function readEndpoints(adapter, context, resources) {
  const settled = await Promise.allSettled(adapter.endpoints.map(async endpoint => {
    const url = typeof endpoint.url === 'function' ? endpoint.url(context) : endpoint.url;
    const key = createHash('sha256').update(url).digest('hex').slice(0, 12);
    const cached = resources[key];
    const response = await context.request(url, {...cached, accept: endpoint.accept});
    if (response.unchanged) {
      if (!cached) throw new Error('304 without stored validators');
      return {items: [], examined: 0, unchanged: true, key, metadata: cached};
    }
    const result = await endpoint.parse(response, context);
    if (!Array.isArray(result.items) || !Number.isSafeInteger(result.examined) || result.examined < 0 ||
        (!result.items.length && result.dropped)) throw new Error('No valid records in response');
    return {...result, key, metadata: result.dropped || result.partial ? null : validators(response)};
  }));
  const good = settled.filter(entry => entry.status === 'fulfilled').map(entry => entry.value);
  const errors = [...new Set([...settled.filter(entry => entry.status === 'rejected').map(entry => errorText(entry.reason)),
    ...good.map(result => result.error).filter(Boolean)])];
  return {items: good.flatMap(result => result.items), examined: good.reduce((count, result) => count + result.examined, 0),
    dropped: good.reduce((count, result) => count + (result.dropped || 0), 0), failed: !good.length,
    partial: errors.length > 0 || good.some(result => result.partial),
    unchanged: good.length > 0 && good.every(result => result.unchanged),
    error: errors.join(' / ') || null, resources: Object.fromEntries(good.filter(result =>
      result.metadata && Object.keys(result.metadata).length).map(result => [result.key, result.metadata]))};
}

async function beforeDeadline(operation, timeout) {
  const controller = new AbortController();
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new DOMException('Request deadline exceeded', 'TimeoutError');
        reject(error);
        controller.abort(error);
      }, timeout);
    });
    return await Promise.race([deadline, Promise.resolve().then(() => operation(controller.signal))]);
  } finally {
    clearTimeout(timer);
  }
}

async function execute(adapter, context, previous, timeout) {
  try {
    const result = await beforeDeadline(signal => {
      const request = (url, options) => context.request(url, {...options, signal});
      const operation = {...context, request};
      return adapter.collect ? adapter.collect(operation) : readEndpoints(adapter, operation, previous?.cursor?.resources || {});
    }, timeout);
    if (!Array.isArray(result.items) || !Number.isSafeInteger(result.examined) || result.examined < 0) {
      throw new Error('Invalid adapter result');
    }
    const items = result.items.filter(raw => raw?.kind !== 'paper' || !isJournalFurniture(raw.title)).map(raw => raw && typeof raw === 'object'
      ? normalizeItem({...raw, institution: raw.institution || adapter.institution}, adapter) : null);
    return {sourceId: adapter.id, name: adapter.name, group: adapter.group, url: adapter.url, ...result, items};
  } catch (error) {
    return {sourceId: adapter.id, name: adapter.name, group: adapter.group, url: adapter.url,
      items: [], examined: 0, failed: true, error: errorText(error)};
  }
}

async function enrichAuthors(items, request, timeout) {
  const pending = items.filter(item => item.kind === 'paper' && doiOf(item.doi) &&
    (!item.identities?.some(person => person.orcid) || !item.authorString || !item.affiliation))
    .sort((a, b) => b.priority - a.priority || b.date.localeCompare(a.date));
  const dois = [...new Set(pending.map(item => doiOf(item.doi)))];
  if (!dois.length) return items;
  const byDoi = new Map();
  try {
    await beforeDeadline(async signal => {
      const batchSize = 25;
      const batches = [];
      for (let start = 0; start < dois.length; start += batchSize) {
        const batch = dois.slice(start, start + batchSize);
        const allowed = new Set(batch);
        const query = new URLSearchParams({filter: 'doi:' + batch.map(doi => 'https://doi.org/' + doi).join('|'),
          select: 'doi,authorships', per_page: String(batch.length)});
        batches.push((async () => {
          const response = await request('https://api.openalex.org/works?' + query, {accept: 'application/json', signal});
          if (signal.aborted) return;
          const results = JSON.parse(response.text).results;
          if (!Array.isArray(results)) return;
          for (const work of results) {
            const doi = doiOf(work?.doi);
            if (!allowed.has(doi) || !Array.isArray(work.authorships)) continue;
            const authors = work.authorships.filter(entry => entry?.author).map(entry => ({
              name: plain(entry.author.display_name, 140),
              orcid: entry.author.orcid,
              institution: (Array.isArray(entry.institutions) ? entry.institutions : [])
                .map(institution => plain(institution?.display_name, 180)).find(Boolean),
              corresponding: entry.is_corresponding === true
            })).filter(author => author.name);
            if (authors.length) byDoi.set(doi, authors);
          }
        })());
      }
      await Promise.allSettled(batches);
    }, timeout);
  } catch {
    // Keep completed batches when the shared enrichment deadline expires.
  }
  const candidates = new Set(pending);
  return items.map(item => {
    const authors = candidates.has(item) && byDoi.get(doiOf(item.doi));
    if (!authors) return item;
    const affiliation = authors.find(author => author.corresponding && author.institution)?.institution ||
      authors.find(author => author.institution)?.institution;
    return authorMetadata(item, authors.filter(author => author.orcid || author.institution),
      authors.map(author => author.name).join(', '), affiliation);
  });
}

function counts(items) {
  const result = new Map();
  for (const item of items) {
    for (const id of item.sourceIds) result.set(id, (result.get(id) || 0) + 1);
  }
  return result;
}

export async function collectNews({
  previous = {}, discovery = {}, sources = adapters, now = Date.now(), days = 30,
  fetch, http = {}, request = createHttp({fetch, ...http}), sourceTimeout = 90_000, authorTimeout = 12_000, budget
} = {}) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 90) throw new Error('days must be an integer from 1 to 90');
  const checkedAt = new Date(now).toISOString();
  const today = todayAt(now), start = shiftDay(today, 1 - days), cutoff = shiftDay(today, -89);
  const history = (previous.items || []).filter(item => item?.kind !== 'paper' || !isJournalFurniture(item.title))
    .map(item => item?.kind === 'paper' ? {...item, status: paperStatus(item)} : item).filter(validItem);
  const expires = item => item.kind === 'calendar' && calendar.expired(item.event, now);
  const verifiedLabPaper = item => item.kind === 'paper' && item.lab === true;
  const recent = item => item.kind === 'calendar' ? !expires(item) :
    item.date <= today && (verifiedLabPaper(item) || item.date >= cutoff);
  const oldSources = new Map((previous.sources || []).filter(validSource).map(source => [source.id, source]));
  const curatedSources = (previous.sources || []).filter(source => !source.id && publicData(source));
  const context = {today, start, discovery, request};
  const results = await Promise.all(sources.map(adapter => execute(adapter, context, oldSources.get(adapter.id), sourceTimeout)));
  const fresh = [], statuses = [];
  for (const result of results) {
    const {sourceId: id, name, group, url, examined} = result;
    const old = oldSources.get(id);
    const candidates = result.items.filter(Boolean).filter(item =>
      recent(item) && (item.kind === 'calendar' || verifiedLabPaper(item) || item.date >= start));
    const rejected = (result.dropped || 0) + result.items.filter(item => !item).length;
    const failed = result.failed || (rejected > 0 && !result.items.some(Boolean));
    const partial = !failed && (result.partial || rejected > 0);
    const fallback = history.some(item => item.sourceIds.includes(id) && recent(item));
    const state = failed ? (fallback ? 'stale' : 'failed') : partial ? 'partial' : 'ok';
    const error = result.error && publicData(result.error) ? plain(result.error, 120) :
      rejected ? '有 ' + rejected + ' 条记录缺少有效元数据' : null;
    const observed = failed || result.unchanged ? null : validDate(result.fetchedAt) ? result.fetchedAt : checkedAt;
    const lastSuccessAt = observed && (!old?.lastSuccessAt || observed > old.lastSuccessAt) ? observed : old?.lastSuccessAt || null;
    const latest = [old?.cursor?.latest, ...candidates.filter(item => item.kind !== 'calendar' && item.date >= start).map(item => item.date)]
      .filter(validDate).sort().at(-1) || null;
    const resources = failed ? old?.cursor?.resources : {...(partial ? old?.cursor?.resources : {}), ...result.resources};
    const health = {id, name, group, url, state, count: 0, examined, checkedAt, lastSuccessAt, error,
      cursor: {latest, resources: resources || {}}};
    if (!validSource(health)) throw new Error('Invalid news adapter health metadata: ' + id);
    statuses.push(health);
    if (!failed) fresh.push(...candidates);
  }
  const networkSources = new Set(sources.filter(adapter => !adapter.local).map(adapter => adapter.id));
  const required = statuses.filter(source => !networkSources.size || networkSources.has(source.id));
  const preserve = required.length > 0 && required.every(source => ['failed', 'stale'].includes(source.state));
  const protectedPapers = preserve ? fresh.filter(verifiedLabPaper) : [];
  const retained = preserve ? history.filter(item => !expires(item)) : history.filter(recent);
  const merged = preserve && !protectedPapers.length ? retained :
    dedupe([...(preserve ? protectedPapers : fresh), ...retained]);
  const items = preserve ? merged : await enrichAuthors(merged, request, authorTimeout);
  const events = (previous.events || []).map(event => {
    const actual = Object.hasOwn(verifiedSchedule, event.id) && verifiedSchedule[event.id];
    if (!actual || ![actual.start, actual.start.slice(0, 10)].includes(event.start)) return event;
    const {end, ...baseline} = event;
    return {...baseline, ...actual};
  }).filter(event => !calendar.expired(event, now));
  const baselineStructures = previous.structures || [];
  const pdbIds = new Set(baselineStructures.map(row => (row.pdbId || row.code)?.toUpperCase()));
  const structures = [...baselineStructures, ...verifiedStructures.filter(row =>
    row.releaseDate <= today && !pdbIds.has(row.pdbId))];
  const baseline = {...previous, checked: preserve ? previous.checked : today,
    events, structures, sources: [], states: {}, items};
  if (!publicData(baseline)) throw new Error('News snapshot contains unsafe content');
  const annotate = snapshot => {
    const retained = counts(snapshot.items);
    const health = statuses.map(source => ({...source, count: retained.get(source.id) || 0}));
    return {...snapshot, sources: [...health, ...curatedSources], states: Object.fromEntries(health.map(source => [source.id, source]))};
  };
  if (preserve && !protectedPapers.length) return {snapshot: annotate(baseline), preserved: true};
  // Reserve space for per-source counts while sizing the compact public snapshot.
  const bounded = annotate(baseline);
  return {snapshot: annotate(fitSnapshot(bounded, budget)), preserved: preserve};
}

function readJson(url, optional = false) {
  try { return JSON.parse(readFileSync(url, 'utf8')); }
  catch (error) { if (optional && error.code === 'ENOENT') return {}; throw error; }
}

async function main() {
  const {values} = parseArgs({options: {days: {type: 'string', default: '30'}, profile: {type: 'string', default: 'ci'}}});
  if (!/^\d{1,2}$/.test(values.days) || !['ci', 'local'].includes(values.profile)) throw new Error('Use --days 1-90 --profile ci|local');
  const path = new URL('../../data/news-snapshot.json', import.meta.url);
  const previous = readJson(path, true);
  const discovery = readJson(new URL('../../data/discovery.json', import.meta.url), true);
  const result = await collectNews({previous, discovery, days: Number(values.days),
    http: {timeout: values.profile === 'ci' ? 13_000 : 15_000}});
  const temporary = new URL('news-snapshot.' + randomUUID() + '.json', path);
  try {
    writeFileSync(temporary, JSON.stringify(result.snapshot, null, 2) + '\n', {flag: 'wx'});
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, {force: true});
  }
  for (const source of Object.values(result.snapshot.states)) {
    console.log([source.id, source.state, source.count + '/' + source.examined, source.error].filter(Boolean).join(' · '));
  }
  console.log('News snapshot: ' + result.snapshot.items.length + ' unique rolling items' +
    (result.preserved ? ' · upstream unavailable, preserved historical items' : ''));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
