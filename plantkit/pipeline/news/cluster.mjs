import {isJournalFurniture, paperStatus} from './normalize.mjs';
import {doiOf, evidenceFor, hash, publicUrl, redact} from './provider.mjs';

const list = value => Array.isArray(value) ? value : [];
const unique = values => [...new Set(values.filter(Boolean))];
const compact = value => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== '' && item != null && item !== false));
const text = value => typeof value === 'string' ? redact(value
  .replace(/&(amp|quot|apos|nbsp|lt|gt);/gi, (_, code) => ({amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>'})[code.toLowerCase()]))
  .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
  .replace(/<\/?(?:[a-z][\w:-]*|!--)[^>]*>/gi, ' ')
  .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim() : '';
const keyText = value => text(value).normalize('NFKC').toLowerCase();
const hasPdb = value => /^(?:[1-9][a-z0-9]{3}|pdb_[a-z0-9]{8})$/i.test(value);
const pdbCode = value => text(value).toUpperCase().replace(/^PDB_0000(?=[1-9][A-Z0-9]{3}$)/, '');
const isModel = value => /^AF-[A-Z0-9]+(?:-F\d+)?(?:-MODEL_V\d+)?$/i.test(value);
const day = value => {
  const date = text(value);
  if (!/^\d{4}-\d{2}-\d{2}(?:T.+)?$/.test(date)) return '';
  const time = Date.parse(date.slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date.slice(0, 10) &&
    Number.isFinite(Date.parse(date)) ? date : '';
};

export function urlIdentity(value) {
  const url = publicUrl(value);
  if (!url) return '';
  const parsed = new URL(url);
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^(?:utm_.+|spm(?:_id_from)?|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi)$/i.test(key)) parsed.searchParams.delete(key);
  }
  parsed.searchParams.sort();
  return parsed.hostname + (parsed.port ? ':' + parsed.port : '') + parsed.pathname.replace(/\/$/, '') + parsed.search;
}

const pmidOf = value => String(value ?? '').match(/^(?:pmid:\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,11})\/?$/i)?.[1] || '';
const authorName = value => text(value?.family || value?.lastName || value?.name || value?.fullName || value);
const categories = {paper: '科研进展', structure: '蛋白结构', news: '同行动态', tool: 'AI 科研', calendar: '学术机会'};
const rules = [
  ['生物固氮', /nitrogenase|nitrogen.fixation|diazotroph|固氮/i],
  ['根瘤共生', /nodulat|rhizobi|mycorrhiz|根瘤|菌根/i],
  ['植物信号传递', /signal|kinase|receptor|immun|气孔|信号|受体|免疫/i],
  ['植物小肽与受体', /peptide|\b(?:scoop|ctnip|screw)\d*\b|小肽/i],
  ['蛋白质结构生物学', /structur|cryo.em|crystall|结构|冷冻电镜/i],
  ['酶学与作用机制', /cataly|enzyme|transferase|synthase|phosphatase|酶/i],
  ['AI 辅助科研', /alphafold|machine learning|deep learning|AI.guided|人工智能/i]
];

function recordStatus(raw, kind, predicted) {
  if (kind === 'structure') {
    if (predicted) return '预测模型';
    return !raw.tbp && raw.status !== '待发表结构' && (raw.doi || raw.paper || raw.status === '实验结构') ?
      '实验结构' : '待发表结构';
  }
  if (kind === 'paper') {
    const flags = [...list(raw.flags)];
    if (raw.preprintServer || /^(?:PPR|bioRxiv|medRxiv)$/i.test(raw.source)) flags.push('预印本');
    return paperStatus({...raw, flags}) || '发表状态待核对';
  }
  return text(raw.status || raw.type) || ({news: '机构新闻', tool: '软件更新', calendar: '学术活动'})[kind];
}

function normalize(raw, kindHint) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title);
  if (!title) return null;
  const publicLink = publicUrl(raw.url);
  const code = pdbCode(raw.code || raw.pdbId || raw.modelId ||
    publicLink.match(/^https?:\/\/(?:www\.rcsb\.org|alphafold\.ebi\.ac\.uk)\/(?:structure|entry|3d-view)\/([^/?#]+)/i)?.[1]);
  const predicted = raw.evidence === 'pred' || /预测模型|predicted|alphafold/i.test([raw.status, raw.source, raw.database].join(' ')) ||
    /^https?:\/\/alphafold\.ebi\.ac\.uk\/(?:entry|files)\//i.test(publicLink) || isModel(code);
  const kind = kindHint || raw.kind || (hasPdb(code) || predicted ? 'structure' :
    raw.preprintServer || raw.journalTitle || raw.flags || raw.doi && !raw.status ? 'paper' :
      /^(?:预印本|正式发表|编辑评论|期刊更正|撤稿|published|preprint|editorial)/i.test(raw.status) ? 'paper' : 'news');
  if (!Object.hasOwn(categories, kind) || kind === 'structure' && !predicted && !hasPdb(code) ||
      kind === 'paper' && isJournalFurniture(title)) return null;
  const status = recordStatus(raw, kind, predicted);
  const doi = doiOf(raw.doi) || (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(publicLink) ?
    doiOf(publicLink.split(/[?#]/)[0]) : '');
  const pmid = pmidOf(raw.pmid) || pmidOf(raw.url);
  const source = text(raw.sourceName || (kind === 'paper' ? raw.journalTitle : '') || raw.source) ||
    (kind === 'structure' ? predicted ? 'AlphaFold DB' : 'RCSB PDB' : '待核实');
  const sourceKey = kind === 'structure' ? code : kind === 'paper' ? doi || (pmid && 'pmid:' + pmid) ||
    (raw.source && raw.id && text(raw.source + ':' + raw.id)) : '';
  const url = publicUrl(raw.url || raw.oaUrl) || (kind === 'paper' && doi ? 'https://doi.org/' + doi :
    kind === 'paper' && pmid ? 'https://pubmed.ncbi.nlm.nih.gov/' + pmid + '/' :
      kind === 'structure' && hasPdb(code) && !predicted ? 'https://www.rcsb.org/structure/' + code : '');
  const date = [raw.date, kind === 'paper' && raw.dateKind === '首次收录' && raw.firstIndexDate,
    kind === 'paper' && raw.dateKind === '在线发表' && raw.electronicPublicationDate,
    kind === 'paper' && raw.revisionDate, raw.firstPublicationDate, raw.publishedDate,
    raw.electronicPublicationDate, raw.releaseDate, raw.modelDate, raw.start, raw.event?.start].map(day).find(Boolean) || '';
  const originalId = text(String(raw.id ?? ''));
  const id = originalId || (sourceKey ? kind + ':' + sourceKey : url ? kind + ':' + hash([url, kind === 'calendar' && date]).slice(0, 20) : '');
  if (!id) return null;
  const summary = text(raw.summary), abstractText = text(raw.abstractText);
  const explicitDirections = list(raw.directions).map(text);
  const directions = unique([...explicitDirections, ...rules.filter(([, pattern]) =>
    pattern.test([title, summary, abstractText].join(' '))).map(([direction]) => direction),
  kind === 'structure' && '蛋白质结构生物学', kind === 'tool' && 'AI 辅助科研']);
  const identities = [ ...list(raw.identities), ...list(raw.authors).filter(author => author && typeof author === 'object')]
    .filter(person => person && typeof person === 'object')
    .map(person => compact({name: text(person.name || person.fullName || [person.given, person.family].filter(Boolean).join(' ')),
      family: text(person.family || person.lastName), institution: text(person.institution || person.affiliation), orcid: text(person.orcid)}));
  const suppliedIds = unique([...list(raw.sourceIds), ...list(raw.sources)].map(text));
  const citedDois = kind === 'news' || status === '编辑评论' ? (summary.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9+%]+/gi) || [])
    .map(value => value.replace(/[.;]+$/, '')) : [];
  const links = [...list(raw.related), ...list(raw.inferredRelated), ...list(raw.relatedPapers), ...citedDois,
    raw.paper, raw.paperDoi, raw.publishedDoi, raw.preprintDoi, raw.relatedDoi, ...list(raw.pdbEntries).map(entry => entry?.pdbId)]
    .flatMap(item => item && typeof item === 'object' ? [item.id, item.doi, item.pmid && 'pmid:' + item.pmid, item.code, item.url] : [item]).map(text);
  const versionLinks = kind === 'paper' ? unique([raw.publishedDoi, raw.preprintDoi,
    ...(status === '预印本' || list(raw.sources).length ? list(raw.related) : [])].map(doiOf)) : [];
  const dates = kind === 'paper' && compact({
    dateKind: ['在线发表', '首次收录'].includes(raw.dateKind) && raw.dateKind,
    firstPublicationDate: day(raw.firstPublicationDate),
    electronicPublicationDate: day(raw.electronicPublicationDate),
    firstIndexDate: day(raw.firstIndexDate)
  });
  const schedule = kind === 'calendar' && (raw.event || (raw.start && raw));
  const event = schedule && compact({
    start: schedule.start, end: schedule.end, precision: schedule.precision,
    zone: schedule.zone, kind: schedule.kind !== 'calendar' ? schedule.kind : undefined
  });
  return {
    ...dates,
    ...(event && {event}),
    ...compact({id, kind, status, title, url, date, source, doi, pmid, summary, abstractText, sourceKey,
      code: kind === 'structure' && code, version: text(String(raw.version ?? '')), tool: text(raw.tool), impact: text(raw.impact),
      category: text(raw.category) || categories[kind], method: kind === 'structure' && text(raw.method),
      evidence: kind === 'structure' && (predicted ? 'pred' : 'exp'),
      resolution: kind === 'structure' && !predicted && Number(raw.resolution) > 0 && Number.isFinite(Number(raw.resolution)) ? Number(raw.resolution) : undefined,
      affiliation: text(raw.affiliation || raw.institution), species: text(raw.species),
      notice: text(list(raw.flags).includes('原文有更正') ? '原文有更正 ' + (raw.notice || '') : raw.notice),
      authorString: text(raw.authorString || list(raw.authors).filter(author => typeof author === 'string').join('; ')),
      firstAuthor: authorName(raw.firstAuthor),
      correspondingAuthor: authorName(raw.correspondingAuthor || list(raw.correspondingAuthors)[0]),
      year: /^\d{4}$/.test(raw.pubYear) ? String(raw.pubYear) : date.slice(0, 4)}),
    directions, identities, links: unique(links), versionLinks, targets: unique([...list(raw.targets), ...list(raw.topics)].map(text)),
    sourceIds: suppliedIds.length ? suppliedIds : [source],
    origins: [compact({id, title, summary, abstractText, date, status, url, doi, source, sourceIds: suppliedIds})]
  };
}

function discoveryRows(rows) {
  return list(rows).flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const entries = list(row.pdbEntries).filter(entry => entry && hasPdb(pdbCode(entry.pdbId || entry.code)));
    const standalone = row.source === 'PDB' && !(doiOf(row.doi) || pmidOf(row.pmid));
    const paper = standalone ? [] : [normalize(row, 'paper')];
    const structures = entries.map(entry => normalize({...entry, title: entry.title || row.title,
      source: 'RCSB PDB', sourceIds: ['rcsb-pdb'], doi: row.doi, paper: row.doi || (row.pmid && 'pmid:' + row.pmid),
      tbp: row.tbp, directions: row.directions, related: entries.filter(other => other !== entry).map(other => other.pdbId || other.code)
    }, 'structure'));
    if (standalone && !structures.length) {
      structures.push(normalize({...row, code: row.code || row.pdbId || row.id, tbp: true}, 'structure'));
    }
    return [...paper, ...structures];
  });
}

export function inputRecords(discovery, snapshot) {
  return deduplicate([
    ...discoveryRows(Array.isArray(discovery) ? discovery : discovery?.rows),
    ...discoveryRows(snapshot?.papers),
    ...list(snapshot?.structures).map(row => normalize(row, 'structure')),
    ...list(snapshot?.stories).map(row => normalize(row, 'news')),
    ...list(snapshot?.tools).map(row => normalize(row, 'tool')),
    ...list(snapshot?.events).map(row => normalize(row, 'calendar')),
    ...list(Array.isArray(snapshot) ? snapshot : snapshot?.items || snapshot?.records).map(row => normalize(row))
  ].filter(Boolean));
}

function identityKeys(row) {
  const url = urlIdentity(row.url);
  const suffix = row.kind === 'calendar' ? ':' + row.status + ':' + row.date : '';
  return unique([
    'id:' + row.id + suffix,
    row.kind === 'paper' && row.doi && 'doi:' + row.doi,
    row.kind === 'paper' && row.pmid && 'pmid:' + row.pmid,
    row.code && 'code:' + row.code,
    url && 'url:' + url + suffix,
    row.kind === 'tool' && row.tool && row.version && 'tool:' + keyText(row.tool) + ':' + row.version.replace(/^v/i, '')
  ]).map(key => row.kind + ':' + key);
}

function sameVersion(a, b) {
  const paper = a.kind === 'paper';
  if (paper && ((a.doi && b.doi && a.doi !== b.doi) || (a.pmid && b.pmid && a.pmid !== b.pmid))) return false;
  if (a.kind === 'structure' && a.code && b.code && a.code !== b.code) return false;
  if (a.version && b.version && a.version.replace(/^v/i, '') !== b.version.replace(/^v/i, '')) return false;
  if (a.kind === 'calendar') return a.status === b.status && a.date === b.date;
  if (a.kind === 'structure') return a.evidence === b.evidence;
  if (['news', 'tool'].includes(a.kind)) return a.status === b.status;
  return a.status === b.status || [a.status, b.status].includes('发表状态待核对');
}

function combine(a, b) {
  const preferred = a.status === '发表状态待核对' || a.status === '待发表结构' && b.status === '实验结构' ? b : a;
  const other = preferred === a ? b : a;
  const merged = {...other, ...preferred};
  const aliases = new Map([...a.origins, ...b.origins].map(origin => [JSON.stringify(origin), origin]));
  if (merged.kind === 'paper' && (preferred.dateKind === '首次收录') !== (other.dateKind === '首次收录')) {
    const publication = preferred.dateKind === '首次收录' ? other : preferred;
    if (publication.date) {
      merged.date = publication.date;
      if (publication.dateKind) merged.dateKind = publication.dateKind;
      else delete merged.dateKind;
    }
  }
  return {...merged, id: a.id, sourceKey: merged.doi && merged.kind === 'paper' ? merged.doi : merged.sourceKey,
    summary: a.summary || b.summary, abstractText: (a.abstractText?.length || 0) >= (b.abstractText?.length || 0) ? a.abstractText : b.abstractText,
    sourceIds: unique([...a.sourceIds, ...b.sourceIds]), origins: [...aliases.values()],
    year: preferred.year || other.year, authorString: preferred.authorString || other.authorString,
    affiliation: preferred.affiliation || other.affiliation, notice: preferred.notice || other.notice,
    directions: unique([...a.directions, ...b.directions]), links: unique([...a.links, ...b.links]),
    versionLinks: unique([...a.versionLinks, ...b.versionLinks]),
    targets: unique([...a.targets, ...b.targets]), identities: [...a.identities, ...b.identities]};
}

function deduplicate(rows) {
  const index = new Map(), groups = new Set();
  for (const row of rows) {
    const keys = identityKeys(row);
    const candidates = unique(keys.flatMap(key => [...(index.get(key) || [])]));
    const matches = [];
    let item = row;
    for (const group of candidates) {
      if (!sameVersion(group.item, item)) continue;
      matches.push(group);
      item = combine(group.item, item);
    }
    const allKeys = unique([...keys, ...matches.flatMap(group => group.keys)]);
    const group = {item, keys: allKeys};
    for (const old of matches) {
      groups.delete(old);
      for (const key of old.keys) index.get(key).delete(old);
    }
    groups.add(group);
    for (const key of allKeys) {
      if (!index.has(key)) index.set(key, new Set());
      index.get(key).add(group);
    }
  }
  const used = new Set();
  return [...groups].map(({item}) => {
    const id = used.has(item.id) ? item.id + ':' + hash([
      item.kind, item.status, item.version, item.doi, item.pmid, item.url, item.date, item.title
    ]).slice(0, 12) : item.id;
    used.add(id);
    return {...item, id};
  });
}

const words = value => keyText(value).match(/[a-z\d]+|\p{Script=Han}+/gu) || [];
const stop = new Set(['a', 'an', 'of', 'to', 'in', 'the', 'and', 'by', 'for', 'with', 'on', 'from', 'research', 'study', 'how']);
const geneTokens = title => new Set(title.match(/\b(?:[A-Z]{2,8}\d{1,2}[A-Z]?|[A-Z]{4,8})\b/g) || []);
function tokens(title) {
  return new Set(words(title).flatMap(word => /\p{Script=Han}/u.test(word) && word.length > 2 ?
    Array.from({length: word.length - 1}, (_, i) => word.slice(i, i + 2)) : [word]).filter(word => !stop.has(word)));
}

function surname(name) {
  const parts = words(name);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  if (/^[A-Z](?:[. ]?[A-Z]){0,3}\.?$/.test(name.trim().split(/\s+/).at(-1))) return parts[0];
  return parts.at(-1);
}

function surnames(row) {
  const authors = (row.authorString || '').split(/[,;]/).map(name => name.trim()).filter(Boolean);
  return unique([row.firstAuthor && surname(row.firstAuthor), row.identities[0]?.family && keyText(row.identities[0].family),
    surname(row.identities[0]?.name || ''),
    surname(authors[0] || ''), row.correspondingAuthor && surname(row.correspondingAuthor),
    row.kind === 'news' && surname(row.identities.at(-1)?.name || '')]);
}

function referenceKeys(value) {
  if (!value) return [];
  return unique([keyText(value), doiOf(value) && 'doi:' + doiOf(value),
    pmidOf(value) && 'pmid:' + pmidOf(value), urlIdentity(value) && 'url:' + urlIdentity(value)]);
}

function referenceIndex(records) {
  const index = new Map();
  for (const row of records) {
    const keys = unique([row.id, row.sourceKey, row.code, row.doi, row.pmid && 'pmid:' + row.pmid,
      row.url, ...row.origins.flatMap(origin => [origin.id, origin.url])].flatMap(referenceKeys));
    for (const key of keys) {
      if (!index.has(key)) index.set(key, new Set());
      index.get(key).add(row);
    }
  }
  return value => unique(referenceKeys(value).flatMap(key => [...(index.get(key) || [])]));
}

export function linkRecords(records) {
  const lookup = referenceIndex(records);
  const links = new Map(records.map(row => [row.id, new Set()]));
  function link(a, b) {
    if (a.id === b.id) return;
    links.get(a.id).add(b.id);
    links.get(b.id).add(a.id);
  }
  const tokenIndex = new Map();
  for (const row of records) {
    for (const ref of unique([...row.links, row.doi, row.pmid && 'pmid:' + row.pmid])) {
      for (const match of lookup(ref)) link(row, match);
    }
    if (!row.year || !['paper', 'structure', 'news'].includes(row.kind)) continue;
    const title = tokens(row.title);
    if (title.size < 3) continue;
    const family = surnames(row);
    const genes = geneTokens(row.title);
    const overlap = new Map();
    for (const word of title) {
      if (!tokenIndex.has(word)) tokenIndex.set(word, []);
      for (const candidate of tokenIndex.get(word)) overlap.set(candidate, (overlap.get(candidate) || 0) + 1);
    }
    for (const [candidate, common] of overlap) {
      const years = Math.abs(Number(candidate.row.year) - Number(row.year));
      const jaccard = common / (title.size + candidate.title.size - common);
      if (genes.size && candidate.genes.size && ![...genes].some(gene => candidate.genes.has(gene))) continue;
      if (years <= 2 && common >= 3 && (jaccard >= 0.72 && family.some(name => candidate.family.includes(name)) ||
        years <= 1 && jaccard === 1 && row.kind !== candidate.row.kind)) link(row, candidate.row);
    }
    const candidate = {row, title, family, genes};
    for (const word of title) tokenIndex.get(word).push(candidate);
  }
  const byId = new Map(records.map(row => [row.id, row]));
  return records.map(row => {
    const related = [...links.get(row.id)].sort();
    const publishedVersion = row.status === '预印本' && related.map(id => byId.get(id)).find(other =>
      other.kind === 'paper' && other.status === '正式发表' &&
      (row.doi && row.doi === other.doi || row.versionLinks?.includes(other.doi) || other.versionLinks?.includes(row.doi)));
    return {...row, related, ...(publishedVersion && {publishedVersion: publishedVersion.id})};
  });
}

const namedTopics = [
  ['co2', 'HT1–MPK4 气孔感知', /\b(?:HT1|MPK4|MPK12)\b/i],
  ['screw', 'SCREW/CTNIP 小肽识别', /\b(?:CTNIP\d*|HSL3)\b|\b(?:SCREW\d*|NUT)\b(?=[\s\S]*(?:peptide|kinase|plant|小肽|植物|拟南芥|受体))|(?:peptide|kinase|plant|小肽|植物|拟南芥|受体)[\s\S]*\b(?:SCREW\d*|NUT)\b/],
  ['mik2', 'MIK2–BAK1 与 SCOOP 信号', /\b(?:MIK2|SCOOP\d*)\b/i],
  ['nsp', 'NSP1–NSP2 结瘤调控', /\b(?:NSP1|NSP2)\b/i],
  ['hak', 'HAK4/HAK5 离子转运', /\b(?:[A-Z]{2})?HAK[45]\b/i],
  ['spindly', 'SPINDLY 的结构与底物识别', /\bSPINDLY\b|\bArabidopsis SPY\b|\bSPY\b.*(?:fucosyl|糖基)/i]
];

function collectTopics(records) {
  const groups = new Map(), byId = new Map(records.map(row => [row.id, row]));
  const visited = new Set(), components = new Map();
  for (const row of records) {
    if (visited.has(row.id)) continue;
    const component = new Set([row]);
    for (const member of component) {
      visited.add(member.id);
      components.set(member.id, component);
      for (const id of member.related) if (byId.has(id)) component.add(byId.get(id));
    }
  }
  function add(key, short, row) {
    if (!groups.has(key)) groups.set(key, {id: 'topic:' + key, short, members: new Set()});
    for (const member of components.get(row.id)) groups.get(key).members.add(member);
  }
  for (const row of records) {
    if (!['paper', 'structure', 'news'].includes(row.kind)) continue;
    const value = [row.title, row.summary, row.abstractText].filter(Boolean).join(' ');
    let named = false;
    for (const [key, short, pattern] of namedTopics) {
      if (!pattern.test(value)) continue;
      add(key, short, row);
      named = true;
    }
    for (const target of row.targets) add('target-' + hash(keyText(target)).slice(0, 12), target, row);
    if (!named) {
      for (const target of unique(row.title.match(/\b(?:[A-Z]{2,8}\d{1,2}[A-Z]?|[A-Z][a-z]{1,2}[A-Z]{2,6}\d{0,2})\b/g) || [])) {
        if (/^(?:CO2|H2O|N2O|COVID\d*|HLA\d*|PDB\d*|CAS\d*|SARS\d*|EM\d+)$/i.test(target)) continue;
        add('gene-' + target.toLowerCase(), target, row);
      }
    }
  }
  for (const component of new Set(components.values())) {
    if (!completeTopic([...component]) || [...groups.values()].some(group => component.size <= group.members.size &&
      [...component].every(row => group.members.has(row)))) continue;
    const lead = leadRecord([...component]);
    add('linked-' + hash(lead.doi || lead.pmid || lead.id).slice(0, 12), lead.title, lead);
  }
  return [...groups.values()].filter(group => completeTopic([...group.members]));
}

const researchPaper = row => row.kind === 'paper' && ['正式发表', '预印本'].includes(row.status);
function completeTopic(rows) {
  const papers = rows.filter(researchPaper);
  const byId = new Map(papers.map(row => [row.id, row]));
  const distinct = new Set(papers.map(row => {
    const publication = byId.get(row.publishedVersion);
    return publication ? publication.sourceKey || publication.id : row.sourceKey || row.id;
  }));
  if (distinct.size >= 2) return true;
  return papers.some(paper => paper.status === '正式发表' &&
    rows.some(row => row.kind === 'structure' && row.evidence === 'exp' && paper.related.includes(row.id)) &&
    rows.some(row => ['机构新闻', '编辑评论'].includes(row.status) && paper.related.includes(row.id)));
}

function leadRecord(rows) {
  return [...rows].sort((a, b) => Number(b.kind === 'paper') - Number(a.kind === 'paper') ||
    Number(b.status === '正式发表') - Number(a.status === '正式发表') ||
    (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id))[0];
}

function topicOutput(spec, members) {
  const lead = leadRecord(members);
  const {records, needsReview, ...evidence} = evidenceFor(members);
  const name = spec.short === '关联研究' ? lead.title : text(spec.short) || lead.title;
  const references = spec.curated ? {
    lead: spec.lead, papers: list(spec.papers), structures: list(spec.structures), stories: list(spec.stories)
  } : {
    lead: lead.sourceKey || lead.id,
    papers: unique(members.filter(researchPaper).map(row => row.sourceKey || row.id)),
    structures: unique(members.filter(row => row.kind === 'structure').map(row => row.code)),
    stories: unique(members.filter(row => row.kind === 'news').map(row => row.id))
  };
  const summary = `已收录 ${members.length} 条来源记录。\n${needsReview ? '先核对记录，结论待核实。' : '可按发表状态与证据类型对照原始记录，共同结论待核实。'}`;
  const why = '适合对照论文、来源记录与结构证据的对应关系。' + (needsReview ? ' 先核对记录。' : '');
  return {...spec, ...evidence, short: name, title: spec.title === '关联研究专题' ? name + '专题' : spec.title || name + '专题',
    ...references, summary: spec.summary ?? summary, why: spec.why ?? why,
    directions: spec.curated && spec.directions ? spec.directions : unique(members.flatMap(row => row.directions)),
    recordIds: members.map(row => row.id).sort()};
}

export function buildTopicClusters(records = [], options = {}) {
  const linked = options.linked ? records : linkRecords(deduplicate(records.map(row =>
    Array.isArray(row.origins) ? row : normalize(row)).filter(Boolean)));
  const lookup = referenceIndex(linked);
  const resolve = (refs, kind) => list(refs).flatMap(ref => lookup(ref).filter(row => row.kind === kind));
  const manual = list(options.existingClusters || options.existingDigests?.clusters).filter(spec => spec && spec.id && spec.curated !== false);
  const topics = new Map(manual.map(spec => {
    const leadMatches = lookup(spec.lead).filter(row => ['paper', 'structure', 'news'].includes(row.kind));
    const lead = leadMatches.find(row => row.kind === 'paper') || leadMatches[0];
    const members = new Set(unique([lead, ...resolve(spec.papers, 'paper'),
      ...resolve(spec.structures, 'structure'), ...resolve(spec.stories, 'news')]));
    return [spec.id, {spec, members, curated: true}];
  }));
  for (const {id, short, members} of collectTopics(linked)) {
    const match = topics.get(id) || [...topics.values()].find(topic =>
      [...members].every(row => topic.members.has(row)));
    if (match?.curated) continue;
    if (match) for (const row of members) match.members.add(row);
    else topics.set(id, {spec: {id, short}, members});
  }
  return [...topics.values()].flatMap(({spec, members, curated}) => {
    const rows = [...members];
    return completeTopic(rows) ? [topicOutput({...spec, curated: Boolean(curated)}, rows)] : [];
  });
}
