import {createHash} from 'node:crypto';
import '../../discovery.js';
import {kinds, publicData, publicUrl, validDate, validItem} from './validate.mjs';

// Retraction records use the same rolling-paper schema as other publication notices.
kinds.paper.push('撤稿');

const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’',
  lsquo: '‘', ldquo: '“', rdquo: '”', alpha: 'α', beta: 'β', times: '×', micro: 'µ', rsquor: '’', hellip: '…'};
export const decodeEntities = value => value.replace(/&(#x[\da-f]+|#\d+|[a-z]\w*);/gi, (entity, code) => {
  if (!code.startsWith('#')) return Object.hasOwn(entities, code) ? entities[code] : entity;
  const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
});
export function plain(value, limit = 500) {
  let text = typeof value === 'string' ? value : '';
  text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  for (let pass = 0; pass < 3; pass++) text = decodeEntities(text);
  return text.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|iframe|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(?:a|b|i|em|strong|sup|sub|span)\b[^>]*>/gi, '')
    .replace(/<\/?[a-z!?][^>]*>/gi, ' ')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, limit).trim();
}

export function canonicalUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return '';
  let candidate;
  try { candidate = new URL(decodeEntities(value), base); } catch { return ''; }
  if (!publicUrl(candidate.href)) return '';
  for (const key of [...candidate.searchParams.keys()]) {
    if (/^(?:utm_.+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi)$/i.test(key)) candidate.searchParams.delete(key);
  }
  candidate.searchParams.sort();
  return candidate.href;
}

const dayFormat = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'});
export const todayAt = now => dayFormat.format(now);
export const shiftDay = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
export function reportedDay(value) {
  const text = plain(value, 100);
  if (validDate(text)) return text.length === 10 ? text : todayAt(Date.parse(text));
  const m = text.match(/^\[?(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?(?:\]|$)/);
  if (m) {
    const day = [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-');
    return validDate(day) ? day : '';
  }
  if (!/^(?:(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?),? )?(?:(\d{1,2})[- ]([A-Za-z]{3,9})[- ]\d{4}|([A-Za-z]{3,9}) (\d{1,2}), \d{4})(?: \d{2}:\d{2}(?::\d{2})? (?:[+-]\d{4}|GMT|UTC|UT|[ECMP][SD]T))?$/i.test(text)) return '';
  const time = Date.parse(text);
  if (!Number.isFinite(time)) return '';
  const expected = Number(text.match(/\b\d{1,2}\b/)?.[0]);
  const local = Date.parse(text.split(/ \d{2}:\d{2}/)[0] + ' UTC');
  return new Date(local).getUTCDate() === expected
    ? (text.includes(':') ? todayAt(time) : new Date(local).toISOString().slice(0, 10)) : '';
}

export function doiOf(value) {
  let text = String(value || '').trim();
  try { text = decodeURIComponent(text); } catch {}
  return text.replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, '')
    .match(/^10\.\d{4,9}\/[-._;()/:a-z0-9+%]+$/i)?.[0].toLowerCase() || '';
}

export const pdbCode = value => String(value || '').trim().toUpperCase().replace(/^PDB_0000(?=[1-9][A-Z0-9]{3}$)/, '');
const pmidOf = value => String(value || '').match(/^(?:PMID:\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,11})\/?$/i)?.[1] || '';
const categories = {paper: '科研进展', structure: '蛋白结构', tool: 'AI 科研', news: '同行动态', calendar: '学术机会'};
const defaultStatus = {paper: '发表状态待核对', structure: '待发表结构', tool: '软件更新', news: '机构新闻'};
const journalFurniture = /^(?:(?:issue|journal) information|(?:journal )?masthead|(?:front |back |inside )?cover(?: image| illustration| art)?|front matter|back matter|table of contents|contents|editorial board)(?:$|\s*[:：–—(-]|\s+(?:for|vol(?:ume)?\.?|issue|\d))/i;
export const isJournalFurniture = title => journalFurniture.test(plain(title).replace(/[.!]+$/, ''));

const paperMarks = [
  ['撤稿', /撤稿|撤回|\b(?:retract(?:ion|ed)|withdrawn|withdrawal)\b/i],
  ['关注声明', /关注声明|\bexpression[ -]of[ -]concern\b/i],
  ['期刊更正', /更正|\b(?:correction|corrigendum|erratum)\b/i],
  ['编辑评论', /评论|\b(?:editorial|commentary|news\s*(?:&|and)\s*views|spotlight|comment|perspective|letter to (?:the )?editor)\b/i],
  ['预印本', /预印本|\b(?:preprint|posted-content)\b/i],
  ['正式发表', /正式发表|\b(?:journal.article|published|peer.reviewed)\b/i]
];
const paperTitleMarks = /^(?:\[\s*)?(?:(?:author|publisher)[’'s ]+)?(?:retraction(?: notice)?|notice of retraction|retracted|withdrawn|expression[ -]of[ -]concern|correction|corrigendum|erratum|editorial|commentary|news\s*(?:&|and)\s*views|spotlight|comment|letter to (?:the )?editor|撤稿|撤回|关注声明|期刊更正|更正|编辑评论|评论)(?=\b|\s|[:：–—\-\]]|$)/i;
const paperTitleSuffix = /[\[(](retracted|retraction|author correction|publisher correction|corrigendum|erratum|expression of concern)[\])]\s*$/i;
const list = value => Array.isArray(value) ? value : [];

export function paperStatus(row) {
  const types = [...[row.type, row.subtype].filter(Boolean), ...list(row.types), ...list(row.pubTypeList?.pubType)];
  const title = plain(row.title);
  const flags = [...list(row.flags), ...globalThis.PlantDiscovery.typesOf({...row, title, types})];
  const descriptors = [row.status, ...types, ...flags.filter(flag => flag !== '原文有更正'),
    title.match(paperTitleMarks)?.[0], title.match(paperTitleSuffix)?.[1]].filter(Boolean);
  return paperMarks.find(([, pattern]) => descriptors.some(value => pattern.test(value)))?.[0] || row.status;
}

export function orcidOf(value) {
  const id = plain(value, 100).replace(/^https?:\/\/(?:www\.)?orcid\.org\//i, '').replace(/\/$/, '').toUpperCase();
  return /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id) ? id : undefined;
}

export function mergeIdentities(people) {
  const merged = [];
  for (const person of people) {
    if (!person || typeof person !== 'object') continue;
    const name = plain(person.name, 140) || undefined;
    const orcid = orcidOf(person.orcid);
    const institution = plain(person.institution, 180) || undefined;
    const identity = Object.fromEntries(Object.entries({name, orcid, institution}).filter(([, value]) => value));
    if (!Object.keys(identity).length || !publicData(identity)) continue;
    const sameName = entry => name && entry.name?.normalize('NFKC').toLowerCase() === name.normalize('NFKC').toLowerCase();
    const existing = merged.find(entry => orcid && entry.orcid === orcid) ||
      merged.find(entry => sameName(entry) && (!entry.orcid || !orcid) ||
        !name && !entry.name && !orcid && !entry.orcid && institution === entry.institution);
    if (existing) {
      for (const [key, value] of Object.entries(identity)) existing[key] ??= value;
    } else merged.push(identity);
  }
  return merged;
}

export function authorMetadata(item, people, authorString, affiliation) {
  const identities = mergeIdentities([...list(item.identities), ...people]);
  const byline = plain(item.authorString || authorString, 1000);
  const institution = plain(item.affiliation || affiliation, 180);
  return {...item, ...(identities.length && {identities}),
    ...(byline && publicData(byline) && {authorString: byline}),
    ...(institution && publicData(institution) && {affiliation: institution})};
}
const directionRules = [
  ['生物固氮', /nitrogenase|nitrogen.fixation|diazotroph|固氮/i],
  ['根瘤共生', /nodulat|rhizobi|mycorrhiz|根瘤|菌根|共生/i],
  ['植物信号传递', /signal|kinase|receptor|immun|气孔|信号|受体|免疫/i],
  ['植物小肽与受体', /peptide|\b(?:scoop|ctnip|screw)\d*\b|小肽/i],
  ['蛋白质结构生物学', /structure|cryo.em|crystall|结构|冷冻电镜/i],
  ['酶学与作用机制', /cataly|enzyme|transferase|synthase|phosphatase|酶/i],
  ['AI 辅助科研', /alphafold|machine learning|deep learning|AI.guided|人工智能/i]
];

export function normalizeItem(raw, adapter, today) {
  const title = plain(raw.title, 350), url = canonicalUrl(raw.url, adapter.url);
  const kind = raw.kind || 'news';
  if (kind === 'paper' && isJournalFurniture(title)) return null;
  const status = (kind === 'paper' ? paperStatus(raw) : raw.status) || defaultStatus[kind];
  const doi = doiOf(raw.doi) || doiOf(url) || undefined;
  const pmid = pmidOf(raw.pmid) || pmidOf(url) || undefined;
  const code = kind === 'structure' ? pdbCode(raw.code) : undefined;
  const date = reportedDay(raw.date);
  if (today && date > today && kind !== 'calendar') return null;
  const summary = plain(raw.summary, 360) || undefined;
  const version = plain(raw.version, 45) || undefined;
  const tool = plain(raw.tool, 60) || undefined;
  const matches = directionRules.filter(([, pattern]) => pattern.test(title + ' ' + (summary || ''))).map(([direction]) => direction);
  const directions = raw.directions || (kind === 'tool' ? ['AI 辅助科研'] :
    kind === 'structure' ? [...new Set(['蛋白质结构生物学', ...matches])] :
    matches.length ? matches : kind === 'paper' ? ['植物分子生物学'] : []);
  const key = kind === 'paper' && (doi || (pmid && 'pmid:' + pmid)) || code ||
    createHash('sha256').update(kind === 'tool' && tool && version ? tool.toLowerCase() + '|' + version :
      url + (kind === 'calendar' ? '|' + raw.event?.start + '|' + status : '')).digest('hex').slice(0, 20);
  const item = {
    id: kind + ':' + key, kind, category: raw.category || categories[kind], status, title, date, url,
    source: plain(raw.source || adapter.name, 280), sourceIds: [adapter.id], summary, directions, doi, pmid, code,
    priority: kind === 'paper' && raw.lab === true ? Math.max(adapter.priority ?? 2, 6) : adapter.priority ?? 2,
    version, tool, publishedAt: validDate(raw.publishedAt) && raw.publishedAt.length > 10 ? raw.publishedAt : undefined,
    mark: plain(raw.mark, 30) || undefined, manual: plain(raw.manual, 40) || undefined,
    impact: plain(raw.impact, 240) || undefined, method: plain(raw.method, 80) || undefined,
    resolution: Number.isFinite(Number(raw.resolution)) && Number(raw.resolution) > 0 ? Number(raw.resolution) : undefined,
    species: plain(raw.species, 110) || undefined
  };
  if (kind === 'calendar' && raw.event) {
    const {start, end, precision, zone, kind: eventKind} = raw.event;
    item.event = {start, end, precision, zone, kind: eventKind};
  }
  if (kind === 'paper') {
    item.abstractText = plain(raw.abstractText, 950) || undefined;
    const flags = [...new Set(list(raw.flags).map(value => plain(value, 40)).filter(Boolean))];
    const notice = doiOf(raw.notice) || pmidOf(raw.notice);
    if (flags.length) item.flags = flags;
    if (notice) item.notice = notice;
    if (typeof raw.lab === 'boolean') item.lab = raw.lab;
    if (['在线发表', '首次收录'].includes(raw.dateKind)) item.dateKind = raw.dateKind;
    for (const key of ['firstPublicationDate', 'electronicPublicationDate', 'firstIndexDate']) {
      const date = reportedDay(raw[key]);
      if (date) item[key] = date;
    }
    const related = [...new Set(list(raw.related).map(doiOf).filter(value => value && value !== doi))];
    if (related.length) item.related = related;
  }
  const people = [...list(raw.identities), ...(raw.institution ? [{institution: raw.institution}] : [])];
  const normalized = authorMetadata(item, people, raw.authorString, raw.affiliation || raw.institution);
  return validItem(normalized) ? normalized : null;
}

const titleKey = title => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const grams = text => new Set(text.match(/\p{Script=Han}/u)
  ? Array.from({length: text.length - 2}, (_, n) => text.slice(n, n + 3)) : text.split(' '));
function similar(a, b) {
  if (a.length < 22 || b.length < 22) return false;
  if (a === b) return true;
  const left = grams(a), right = grams(b);
  return 2 * [...left].filter(word => right.has(word)).length / (left.size + right.size) >= .9;
}

const urlKey = url => canonicalUrl(url).replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/(?=[?#]|$)/, '');
const identityKeys = item => [
  item.kind === 'paper' && doiOf(item.doi) && 'doi:' + doiOf(item.doi),
  item.kind === 'paper' && pmidOf(item.pmid) && 'pmid:' + pmidOf(item.pmid),
  item.kind === 'structure' && item.code && 'pdb:' + pdbCode(item.code),
  item.kind === 'tool' && item.tool && item.version && 'tool:' + item.tool.toLowerCase() + ':' + item.version,
  item.url && item.kind !== 'structure' && item.kind + ':url:' + urlKey(item.url) + (item.kind === 'calendar' ? ':' + item.status + ':' + item.event.start :
    item.kind === 'tool' ? ':' + item.version : '')
].filter(Boolean);

function mayFuzz(a, b) {
  if (a.kind !== b.kind || ['structure', 'calendar', 'tool'].includes(a.kind) ||
    a.kind === 'paper' && a.status !== b.status && (paperMarks.slice(0, 5).some(([status]) => a.status === status || b.status === status)) ||
    (a.doi && b.doi && a.doi !== b.doi) || (a.pmid && b.pmid && a.pmid !== b.pmid) ||
    Math.abs(Date.parse(a.date) - Date.parse(b.date)) > 7 * 86400000) return false;
  const left = new URL(a.url), right = new URL(b.url);
  return left.hostname !== right.hostname || left.pathname !== right.pathname || left.search === right.search;
}

export function dedupe(items) {
  const records = new Set(), seen = new Map();
  for (const item of items) {
    const title = titleKey(item.title);
    const direct = new Set(identityKeys(item).map(key => seen.get(key)).filter(record => record &&
      (item.kind !== 'paper' || (!(item.doi && record.item.doi && item.doi !== record.item.doi) &&
      !(item.pmid && record.item.pmid && item.pmid !== record.item.pmid)))));
    if (!direct.size) {
      for (const record of records) {
        if (mayFuzz(item, record.item) && similar(title, record.title)) {
          direct.add(record);
          break;
        }
      }
    }
    const ordered = [...direct].map(record => record.item).concat(item).sort((a, b) =>
      (b.priority || 0) - (a.priority || 0));
    const primary = ordered[0];
    let combined = {...primary, doi: ordered.find(x => x.doi)?.doi, pmid: ordered.find(x => x.pmid)?.pmid,
      summary: ordered.find(x => x.summary)?.summary, sourceIds: [...new Set(ordered.flatMap(x => x.sourceIds))],
      directions: [...new Set(ordered.flatMap(x => x.directions))]};
    const verified = ordered.find(x => x.lab);
    if (verified?.identities?.length && verified !== primary) {
      combined.identities = [...verified.identities, ...list(combined.identities)];
    }
    combined = authorMetadata(combined, ordered.slice(1).flatMap(x => list(x.identities)),
      ordered.find(x => x.authorString)?.authorString,
      ordered.find(x => x.lab && x.affiliation)?.affiliation || ordered.find(x => x.affiliation)?.affiliation);
    if (combined.kind === 'paper') {
      combined.abstractText = plain(ordered.find(x => x.abstractText)?.abstractText, 950) || undefined;
      const flags = [...new Set(ordered.flatMap(x => list(x.flags)))];
      const related = [...new Set(ordered.flatMap(x => list(x.related)))];
      combined.status = paperStatus({...combined, flags: [...flags, ...ordered.map(x => x.status)]});
      if (flags.length) combined.flags = flags;
      if (related.length) combined.related = related;
      if (ordered.some(x => x.lab)) combined.lab = true;
      combined.affiliation = ordered.find(x => x.lab && x.affiliation)?.affiliation || combined.affiliation;
      for (const key of ['notice', 'firstPublicationDate', 'electronicPublicationDate', 'firstIndexDate']) {
        const value = ordered.find(x => x[key])?.[key];
        if (value) combined[key] = value;
      }
      const indexed = ordered.find(x => x.dateKind === '首次收录');
      // A normalized non-index date already passed the collector's edition cutoff.
      const publication = ordered.find(x => x.date && x.dateKind !== '首次收录');
      if (indexed && publication) {
        combined.date = publication.date;
        if (publication.dateKind) combined.dateKind = publication.dateKind;
        else delete combined.dateKind;
      } else if (indexed) {
        combined.date = indexed.date;
        combined.dateKind = indexed.dateKind;
      }
    }
    const keys = new Set([...identityKeys(combined), ...identityKeys(item)]);
    for (const record of direct) {
      records.delete(record);
      for (const key of record.keys) keys.add(key);
    }
    const record = {item: combined, keys, title: titleKey(combined.title)};
    records.add(record);
    for (const key of keys) seen.set(key, record);
  }
  return [...records].map(record => record.item);
}
