(() => {
  'use strict';

  const DAY = 86_400_000;
  const UNKNOWN = '发表状态待核对';
  const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
  const unique = values => [...new Set(values.filter(Boolean))];
  const plain = value => typeof value === 'string' ? value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&(amp|nbsp|quot|apos|lt|gt);/gi, (_, name) => ({amp:'&', nbsp:' ', quot:'"', apos:"'", lt:'<', gt:'>'})[name.toLowerCase()])
    .replace(/\s+/g, ' ').trim() : '';
  const normalized = value => plain(value).normalize('NFKC').toLowerCase();
  const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bound = (value, max = 1) => Math.max(0, Math.min(max, Number(value) || 0));

  function canonicalUrl(value) {
    if (typeof value !== 'string') return '';
    const address = value.trim().replace(/&amp;/gi, '&');
    const authority = address.match(/^https?:\/\/([^/?#\\]+)/i)?.[1];
    if (!authority || authority.includes('@') || /\s/u.test(authority) || /\\|[\u0000-\u001f\u007f]/u.test(address)) return '';
    let url;
    try { url = new URL(address); } catch { return ''; }
    if (url.username || url.password) return '';
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    const tracking = /^(?:utm_.*|spm|fbclid|gclid|dclid|msclkid|ref|mc_cid|mc_eid|_hsenc|_hsmi)$/i;
    // Keep raw values and the order of repeated keys, including percent-encoded bytes.
    const query = url.search.slice(1).split('&').filter(Boolean).map(part => ({part, key:new URLSearchParams(part).keys().next().value || ''}));
    const retained = query.filter(({key}) => !tracking.test(key))
      .sort((a,b) => a.key < b.key ? -1 : Number(a.key > b.key));
    url.search = retained.map(({part}) => part).join('&');
    return url.href;
  }

  function doiOf(value) {
    let text = String(value ?? '').trim().replace(/^(?:paper:|doi:\s*)/i, '');
    const url = canonicalUrl(text);
    if (url) {
      const parsed = new URL(url);
      if (!/^(?:dx\.)?doi\.org$/.test(parsed.hostname)) return '';
      text = parsed.pathname.slice(1);
      try { text = decodeURIComponent(text); } catch { return ''; }
    }
    return /^10\.\d{4,9}\/[^\s<>"?#]+$/i.test(text) ? text.toLowerCase() : '';
  }

  const pmidOf = value => String(value ?? '').trim()
    .match(/^(?:(?:paper:)?pmid:\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,11})\/?$/i)?.[1] || '';
  const pdbOf = value => String(value ?? '').trim().toUpperCase().replace(/^PDB:/, '')
    .replace(/^PDB_0000(?=[1-9][A-Z0-9]{3}$)/, '').match(/^(?:[1-9][A-Z0-9]{3}|PDB_[A-Z0-9]{8})$/)?.[0] || '';
  const modelOf = value => String(value ?? '').trim().toUpperCase().replace(/^MODEL:/, '')
    .match(/^AF-[A-Z0-9]+-F\d+(?:-MODEL_V\d+)?$/)?.[0] || '';

  function dayOf(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return '';
    const day = value.slice(0, 10), time = Date.parse(day);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day ? day : '';
  }

  function todayAt(now) {
    const time = typeof now === 'string' ? Date.parse(now) : Number(now ?? Date.now());
    return new Date((Number.isFinite(time) ? time : Date.now()) + 8 * 3_600_000).toISOString().slice(0, 10);
  }

  function statusOf(item) {
    const record = item.record || {};
    const flags = [...list(item.flags), ...list(record.flags)];
    const status = item.status || record.status || ((item.event || ['event','deadline'].includes(item.kind)) && item.type) || '';
    if (status === '预测模型' || item.evidence === 'pred' || modelOf(item.code || item.modelId || item.id)) return '预测模型';
    if (status && status !== UNKNOWN && status !== '状态待核对') {
      if (/^预印本/.test(status)) return '预印本';
      if (status === '评论') return '编辑评论';
      return status;
    }
    if (flags.includes('撤稿')) return '撤稿';
    if (flags.includes('关注声明')) return '关注声明';
    if (flags.includes('预印本') || /^(?:ppr|biorxiv|medrxiv)$/i.test(record.source || item.source || '') ||
      item.preprintServer || record.preprintServer) return '预印本';
    if (flags.includes('更正')) return '期刊更正';
    if (flags.includes('评论') || flags.includes('编辑评论')) return '编辑评论';
    if (flags.includes('正式发表')) return '正式发表';
    if (item.evidence === 'exp' || (pdbOf(item.pdbId || item.code || item.id) && (item.method || item.releaseDate))) {
      return '实验结构';
    }
    return status || UNKNOWN;
  }

  function kindOf(item, status) {
    if (['实验结构', '待发表结构', '预测模型'].includes(status) || item.pdbId) return 'structure';
    if (status === '软件更新') return 'tool';
    if (item.event || ['deadline', 'event'].includes(item.kind)) return 'calendar';
    if (['机构新闻', '学会公告', '数据库公告'].includes(status)) return 'news';
    if (item.kind) return item.kind === 'story' ? 'news' : item.kind;
    if (item.record || item.doi || item.DOI || item.pmid || item.journalTitle ||
      ['预印本', '正式发表', '编辑评论', '期刊更正', '关注声明', '撤稿'].includes(status)) return 'paper';
    return 'news';
  }

  function itemInfo(item) {
    const record = item.record || {};
    const status = statusOf(item);
    const kind = kindOf(item, status);
    const url = [item.url, record.url, item.oaUrl, record.oaUrl].map(canonicalUrl).find(Boolean) || '';
    const pdbUrl = url.match(/^https?:\/\/(?:www\.)?rcsb\.org\/(?:structure|3d-view)\/([^/?#]+)/i)?.[1];
    const doi = doiOf(item.doi || item.DOI || record.doi || record.DOI) || (kind === 'paper' && (doiOf(url) || doiOf(item.id))) || '';
    const pubmedId = /^(?:paper:)?pmid:/i.test(item.id || '') || (record.source || item.source) === 'MED';
    const pmid = pmidOf(item.pmid || item.PMID || record.pmid || record.PMID) ||
      (kind === 'paper' && (pmidOf(url) || (pubmedId && pmidOf(item.id)))) || '';
    const pdb = kind === 'structure' && (pdbOf(item.pdbId) || pdbOf(item.code) || pdbOf(item.id) || pdbOf(pdbUrl)) || '';
    const model = status === '预测模型' && (modelOf(item.code) || modelOf(item.id) || modelOf(item.modelId)) || '';
    const title = plain(item.en || record.title || item.title);
    const [year] = [record.pubYear, item.pubYear, item.date, record.firstPublicationDate, item.firstPublicationDate, item.publishedDate]
      .map(value => String(value ?? '').match(/^\d{4}/)?.[0]).filter(Boolean);
    const source = plain(item.journalTitle || record.journalTitle || item.source || record.source) ||
      (pdb ? 'RCSB PDB' : model ? 'AlphaFold DB' : '');
    const providedId = item.id && String(item.id);
    const publicationId = doi ? 'paper:' + doi : pmid ? 'paper:pmid:' + pmid : '';
    const id = providedId || (kind === 'paper' && publicationId && publicationId + (status === '预印本' ? ':preprint' : '')) ||
      (pdb && 'pdb:' + pdb) || (model && 'model:' + model);
    const link = url || (kind === 'paper' && (doi ? 'https://doi.org/' + doi : pmid ? 'https://pubmed.ncbi.nlm.nih.gov/' + pmid : '')) ||
      (pdb && 'https://www.rcsb.org/structure/' + pdb) || (model && 'https://alphafold.ebi.ac.uk/entry/' + model.split('-')[1]) || '';
    return {item, record, kind, status, doi, pmid, pdb, model, title, year, source, url: link,
      id: id || (link ? kind + ':' + link : '')};
  }

  function publicDates(info) {
    const {item, record, kind} = info;
    const values = kind === 'structure'
      ? [item.releaseDate, item.publishedAt, item.date, item.modelDate]
      : kind === 'calendar' ? [item.publishedAt, item.publishedDate, item.announcementDate]
        : [item.electronicPublicationDate, record.electronicPublicationDate, item.publishedOnline,
          item.firstPublicationDate, record.firstPublicationDate, item.publishedAt, item.publishedDate, record.publishedDate,
          item.date, item.revisionDate, record.revisionDate];
    return unique(values.map(dayOf));
  }

  const dateOf = (info, cutoff) => publicDates(info).find(day => !cutoff || day <= cutoff) || '';
  const byDate = (a, b) => dateOf(b).localeCompare(dateOf(a)) || a.id.localeCompare(b.id);
  const paperFlags = new Set(['预印本', '正式发表', '编辑评论', '期刊更正', '关注声明', '撤稿']);

  function titleWords(value) {
    const words = normalized(value).match(/[\p{L}\p{N}]+/gu) || [];
    return new Set(words.flatMap(word => /\p{Script=Han}/u.test(word) && word.length > 2 ?
      Array.from({length:word.length - 1}, (_, i) => word.slice(i, i + 2)) : [word]));
  }

  function similarity(left, right) {
    const shared = [...left].filter(word => right.has(word)).length;
    return shared / (left.size + right.size - shared || 1);
  }

  function firstAuthor({item, record}) {
    const author = item.firstAuthor || record.firstAuthor || list(item.authors || record.authors)[0] ||
      (item.authorString || record.authorString || '').split(/[,;]/)[0];
    const family = typeof author === 'object' && (author.family || author.lastName || author.surname);
    const names = normalized(family || (typeof author === 'object' ? author.name || author.fullName : author)).match(/[\p{L}\p{N}]+/gu) || [];
    if (family) return names.join(' ');
    // Discovery stores a mix of “Family I” and full names.
    return names.at(-1)?.length === 1 || (record.source || item.source) === 'MED' ? names[0] || '' : names.at(-1) || '';
  }

  function identityKeys(info) {
    const {kind, item, doi, pmid, pdb, model, url} = info;
    const event = item.event || item;
    const scope = kind === 'calendar' ? '|' + (event.start || '') + '|' + (item.type || info.status) :
      kind === 'tool' ? '|' + normalized(item.version).replace(/^v/, '') : '';
    return [kind === 'paper' && doi && 'doi:' + doi, kind === 'paper' && pmid && 'pmid:' + pmid,
      pdb && 'pdb:' + pdb, model && 'model:' + model, url && kind + ':url:' + url + scope].filter(Boolean);
  }

  function compatible(a, b) {
    if (a.kind !== b.kind) return false;
    const defined = status => status !== UNKNOWN && status !== '状态待核对';
    if (defined(a.status) && defined(b.status) && a.status !== b.status) {
      if (a.kind !== 'structure' || ![a.status,b.status].every(status => ['实验结构','待发表结构'].includes(status))) return false;
    }
    if (a.kind === 'paper') {
      if (a.doi && b.doi) return a.doi === b.doi;
      if (a.pmid && b.pmid) return a.pmid === b.pmid;
    }
    if (a.kind === 'structure') {
      if (a.pdb && b.pdb) return a.pdb === b.pdb;
      if (a.model && b.model) return a.model === b.model;
    }
    return true;
  }

  function likelyDuplicate(a, b) {
    if (!['paper', 'news'].includes(a.kind) || !compatible(a, b) || !a.year || a.year !== b.year ||
      Math.min(a.words.size, b.words.size) < 5) return false;
    const overlap = similarity(a.words, b.words);
    if (overlap < .86) return false;
    if (a.url && b.url && a.url !== b.url && a.url.split('?')[0] === b.url.split('?')[0]) return false;
    const sameSource = !!a.source && normalized(a.source) === normalized(b.source);
    if (a.kind === 'news') return sameSource;
    if (a.author && b.author) return a.author === b.author;
    return sameSource && overlap === 1 && a.words.size >= 7 && !!dateOf(a) && dateOf(a) === dateOf(b);
  }

  const unionFields = ['directions','flags','sources','sourceIds','sourceNames','related','inferredRelated',
    'relatedDois','pdbIds','pdbEntries','identities','targets','genes','pathways','versionLinks'];

  function mergeFields(primary, secondary) {
    const combined = {...primary};
    for (const [key, value] of Object.entries(secondary)) {
      if (combined[key] == null || combined[key] === '') combined[key] = value;
    }
    for (const key of unionFields) {
      if (primary[key] == null && secondary[key] == null) continue;
      const entries = [...list(primary[key]), ...list(secondary[key])];
      combined[key] = [...new Map(entries.map(entry => [JSON.stringify(entry), entry])).values()];
    }
    return combined;
  }

  function materialize(info) {
    const {item, id, kind, status, source, url, pdb, model, doi, pmid} = info;
    return {...item, id: id || item.id, kind, status, source, url,
      date: dayOf(item.date) || dateOf(info) || dayOf(item.start),
      ...(doi && {doi}), ...(pmid && {pmid}), ...((pdb || model) && {code:pdb || model})};
  }

  function mergeDuplicate(previous, info) {
    const preferNew = ([UNKNOWN,'状态待核对'].includes(previous.status) && ![UNKNOWN,'状态待核对'].includes(info.status)) ||
      (previous.status === '待发表结构' && info.status === '实验结构') ||
      (info.status === '预印本' && Number(info.item.version || info.record.version || 0) > Number(previous.item.version || previous.record.version || 0));
    const [primary, secondary] = preferNew ? [info, previous] : [previous, info];
    const merged = mergeFields(materialize(primary), materialize(secondary));
    if (primary.item.record || secondary.item.record) merged.record = mergeFields(primary.record, secondary.record);
    return {...itemInfo(merged), words:new Set([...primary.words, ...secondary.words]), author:primary.author || secondary.author};
  }

  function dedupeItems(items) {
    const exact = new Map(), words = new Map(), records = new Set();
    function updateIndex(index, values, row, remove) {
      for (const key of values) {
        if (!index.has(key)) index.set(key, new Set());
        if (remove) index.get(key).delete(remove);
        index.get(key).add(row);
      }
    }
    for (const item of list(items).filter(Boolean)) {
      const info = {...itemInfo(item), words:titleWords(item.en || item.record?.title || item.title)};
      info.author = firstAuthor(info);
      const keys = identityKeys(info);
      const matches = unique(keys.flatMap(key => [...(exact.get(key) || [])])).filter(row => compatible(info, row.info));
      let [match] = matches;
      if (!match && ['paper', 'news'].includes(info.kind)) {
        const candidates = new Set([...info.words].flatMap(word => [...(words.get(word) || [])]));
        match = [...candidates].find(row => likelyDuplicate(info, row.info));
      }
      if (!match) {
        match = {info:{...info, item:materialize(info)}, keys:new Set()};
        records.add(match);
      } else {
        match.info = mergeDuplicate(match.info, info);
        for (const other of matches.slice(1)) {
          if (!compatible(match.info, other.info)) continue;
          match.info = mergeDuplicate(match.info, other.info);
          records.delete(other);
          updateIndex(exact, other.keys, match, other);
          updateIndex(words, other.info.words, match, other);
          for (const key of other.keys) match.keys.add(key);
        }
      }
      for (const key of keys) match.keys.add(key);
      updateIndex(exact, keys, match);
      updateIndex(words, info.words, match);
    }
    return [...records].map(row => row.info.item);
  }

  function referenceKeys(value) {
    if (!value) return [];
    if (typeof value === 'object') return unique([
      ...referenceKeys(value.id), ...referenceKeys(value.doi || value.DOI || value.paperDoi),
      ...referenceKeys(value.pdbId || value.code), ...referenceKeys(value.url),
      ...(value.pmid && pmidOf(value.pmid) ? ['pmid:' + pmidOf(value.pmid)] : [])
    ]);
    const text = String(value).trim();
    const doi = doiOf(text), pdb = pdbOf(text), model = modelOf(text), url = canonicalUrl(text);
    const pmid = /^(?:paper:)?pmid:|^https?:\/\/pubmed\./i.test(text) && pmidOf(text);
    return unique(['id:' + text, doi && 'doi:' + doi, pmid && 'pmid:' + pmid,
      pdb && 'pdb:' + pdb, model && 'model:' + model, url && 'url:' + url]);
  }

  function ownReferences(info) {
    const keys = ['id:' + info.id, info.url && 'url:' + info.url, info.pdb && 'pdb:' + info.pdb, info.model && 'model:' + info.model];
    if (info.kind === 'paper') keys.push(info.doi && 'doi:' + info.doi, info.pmid && 'pmid:' + info.pmid);
    return unique(keys);
  }

  function relatedReferences(info) {
    const {item, record, kind} = info;
    const from = data => ['related','inferredRelated','relatedDoi','relatedDois','publishedDoi','preprintDoi','paper','paperDoi','paperId',
      'pdbEntries','pdbIds','structureIds','structures','versionLinks'].flatMap(key => list(data[key]).flatMap(referenceKeys));
    return unique([...from(item), ...from(record), kind !== 'paper' && info.doi && 'doi:' + info.doi,
      kind !== 'paper' && info.pmid && 'pmid:' + info.pmid]);
  }

  function referenceIndex(infos) {
    const index = new Map();
    for (const info of infos) for (const key of ownReferences(info)) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(info);
    }
    return index;
  }

  const linkedRecords = (refs, index) => unique(refs.flatMap(key => index.get(key) || []));

  function relationBuckets(infos, index) {
    const links = new Map(infos.map(info => [info, new Set()]));
    for (const info of infos) for (const other of linkedRecords(relatedReferences(info), index)) {
      if (other === info) continue;
      links.get(info).add(other);
      links.get(other).add(info);
    }
    return links;
  }

  function connected(records, edges) {
    const groups = [], visited = new Set();
    for (const root of records) {
      if (visited.has(root)) continue;
      const group = new Set([root]);
      for (const node of group) for (const other of edges.get(node)) group.add(other);
      for (const node of group) visited.add(node);
      groups.push([...group]);
    }
    return groups;
  }

  const linkStatuses = new Set(['预印本','正式发表','机构新闻','学会公告','编辑评论','实验结构','待发表结构','预测模型']);
  const publication = info => info.kind === 'paper' && ['预印本','正式发表'].includes(info.status);
  const versionEntry = info => ({id:info.id, status:info.status, source:info.source, date:dateOf(info), url:info.url});

  function linkVersions(items) {
    const infos = list(items).filter(Boolean).map(itemInfo);
    const eligible = infos.filter(info => info.id && linkStatuses.has(info.status));
    const index = referenceIndex(eligible);
    const direct = relationBuckets(eligible, index);
    for (const info of eligible) {
      if (info.kind !== 'paper') continue;
      const identifiers = [info.doi && 'doi:' + info.doi, info.pmid && 'pmid:' + info.pmid].filter(Boolean);
      for (const other of linkedRecords(identifiers, index)) {
        if (other.status === info.status) continue;
        direct.get(info).add(other);
        direct.get(other).add(info);
      }
    }
    const papers = eligible.filter(publication), journals = papers.filter(info => info.status === '正式发表')
      .map(info => ({info, words:titleWords(info.title), author:firstAuthor(info)}));
    const backbone = new Map(papers.map(info => [info, new Set()]));
    for (const preprint of papers.filter(info => info.status === '预印本')) {
      const words = titleWords(preprint.title), author = firstAuthor(preprint);
      for (const {info:journal, words:journalWords, author:journalAuthor} of journals) {
        const exactId = (preprint.doi && preprint.doi === journal.doi) || (preprint.pmid && preprint.pmid === journal.pmid);
        const similarTitle = author && author === journalAuthor && words.size >= 6 &&
          (!preprint.year || !journal.year || Math.abs(Number(preprint.year) - Number(journal.year)) <= 3) &&
          similarity(words, journalWords) >= .86;
        if (exactId || direct.get(preprint).has(journal) || similarTitle) {
          backbone.get(preprint).add(journal);
          backbone.get(journal).add(preprint);
        }
      }
    }
    const versions = new Map(eligible.map(info => [info, new Set(direct.get(info))]));
    for (const group of connected(papers, backbone)) {
      const associated = unique(group.flatMap(info => [info, ...direct.get(info)]));
      for (const info of associated) for (const other of associated) versions.get(info).add(other);
    }
    return infos.map(info => {
      const entries = [...(versions.get(info) || [])].filter(other => other !== info && other.status !== info.status).sort(byDate);
      const byVersion = new Map(entries.map(other => [other.id + '|' + other.status, versionEntry(other)]));
      return {...materialize(info), versionLinks:[...byVersion.values()]};
    });
  }

  const directionRules = [
    ['生物固氮', /nitrogenase|nitrogen.fixation|diazotroph|固氮/i],
    ['根瘤共生', /nodulat|rhizobi|root.nodul|nod.factor|symbiosome|mycorrhiz|根瘤|菌根/i],
    ['植物信号传递', /signal|kinase|receptor|immun|气孔|信号|受体|免疫/i],
    ['植物小肽与受体', /peptide|\b(?:scoop|ctnip|screw)\d*\b|小肽/i],
    ['蛋白质结构生物学', /protein structure|structural basis|cryo.em|crystall|结构|冷冻电镜/i],
    ['酶学与作用机制', /cataly|enzyme|transferase|synthase|phosphatase|酶/i],
    ['AI 辅助科研', /alphafold|machine learning|deep learning|artificial intelligence|\bai.(?:guided|assisted|powered)\b|人工智能|AI\s*辅助科研/i],
    ['植物分子生物学', /arabidopsis|\bplant[s]?\b|植物|拟南芥/i]
  ];
  const families = [
    ['co2','HT1–MPK4 与 CO₂ 感知', /\bHT1\b|(?=.*\bMPK4\b)(?=.*(?:\bCO2\b|HCO3|stomat|bicarbonate|气孔|碳酸氢))/i],
    ['screw','SCREW/CTNIP–HSL3 小肽信号', /\b(?:CTNIP\d*|HSL3)\b/i],
    ['mik2','MIK2–BAK1 与 SCOOP 小肽', /\bMIK2\b|\bSCOOP\d+\b|\bSCOOP\b(?=.*(?:peptide|receptor|小肽|受体))/i],
    ['nsp','NSP1–NSP2 结瘤转录调控', /\bNSP[12]\b/i],
    ['hak','HAK4/HAK5 离子转运', /\b(?:[a-z]{2})?HAK[45]\b/i],
    ['spindly','SPINDLY 与糖基转移', /\bSPINDLY\b/i],
    ['nod-factors','NFR1/NFR5–SYMRK–NIN 结瘤信号', /\b(?:NFR[15]|SYMRK)\b/i],
    ['feronia','FERONIA 与 RALF 小肽', /\bFERONIA\b|\bRALF\d*\b/i],
    ['nitrogenase','Nitrogenase/NIF 固氮', /nitrogenase|\bNIF(?:HDK|[HDKENB])\b|固氮酶/i]
  ];

  function familyMatches(value) {
    const text = value.normalize('NFKC');
    const contextual = /plant|arabidopsis|receptor|peptide|glycosyltransferase|nodulat|rhizobi|拟南芥|结瘤|小肽|受体|糖基转移酶/i.test(text);
    return families.filter(([id,,pattern]) => pattern.test(text) || (contextual &&
      ((id === 'screw' && /\b(?:SCREW\d*|NUT)\b/.test(text)) || (id === 'spindly' && /\bSPY\b/.test(text)) ||
      (id === 'nod-factors' && /\bNIN\b/.test(text) && /nodulat|rhizobi|结瘤/i.test(text)))));
  }

  const annotatedTargets = info => unique([info.item, info.record].flatMap(data =>
    [...list(data.targets), ...list(data.genes), ...list(data.pathways)].map(plain)));
  const rawTopic = info => [info.title, info.item.title, ...annotatedTargets(info)].map(plain).join(' ');
  const abstractOf = info => plain(info.item.abstractText || info.record.abstractText || info.item.abstract || info.record.abstract);
  const directionList = (info, text = rawTopic(info) + ' ' + abstractOf(info)) => unique([
    ...list(info.item.directions), ...directionRules.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
    info.kind === 'structure' && '蛋白质结构生物学', info.kind === 'tool' && 'AI 辅助科研'
  ]);

  function catalogItems(catalog) {
    const incoming = catalog.items instanceof Map ? [...catalog.items.values()] : list(catalog.items);
    const sections = ['papers','stories','structures','tools','events'].flatMap(key => list(catalog[key]).filter(Boolean).map(item => ({
      kind:({papers:'paper', stories:'news', structures:'structure', tools:'tool', events:'calendar'})[key], ...item
    })));
    return [...sections, ...incoming];
  }

  function catalogResearch(catalog) {
    const initial = catalogItems(catalog).filter(item => item && ['paper','structure','news'].includes(itemInfo(item).kind));
    const embedded = initial.flatMap(item => list(item.pdbEntries || item.record?.pdbEntries).flatMap(entry => {
      if (!entry?.releaseDate || !pdbOf(entry.pdbId || entry.code)) return [];
      const parent = itemInfo(item);
      return [{title:entry.title || item.en || item.title, ...entry, kind:'structure', paper:parent.id, directions:item.directions}];
    }));
    return linkVersions(dedupeItems([...initial, ...embedded])).map(itemInfo);
  }

  function buildClusters(catalogData = {}, curatedClusters = catalogData.clusters || []) {
    const infos = catalogResearch(catalogData), index = referenceIndex(infos), edges = relationBuckets(infos, index);
    const buckets = new Map();
    const bucket = (key, short) => {
      if (!buckets.has(key)) buckets.set(key, {id:'topic:' + key, short, members:new Set()});
      return buckets.get(key).members;
    };
    for (const info of infos) {
      for (const [key, short] of familyMatches(rawTopic(info))) bucket(key, short).add(info);
      for (const label of annotatedTargets(info)) {
        if (!familyMatches(label).length) bucket('target:' + encodeURIComponent(normalized(label)), label).add(info);
      }
    }
    const structureRefs = new Map();
    for (const info of infos) for (const key of relatedReferences(info).filter(ref => ref.startsWith('pdb:'))) {
      if (!structureRefs.has(key)) structureRefs.set(key, []);
      structureRefs.get(key).push(info);
    }
    for (const shared of structureRefs.values()) for (const info of shared) for (const other of shared) edges.get(info).add(other);
    const documents = members => [...members].filter(info => info.kind === 'paper' || info.kind === 'news');
    for (const group of connected(infos, edges)) {
      if (documents(group).length < 2) continue;
      const anchor = group.filter(info => info.kind === 'paper').sort((a,b) => a.id.localeCompare(b.id))[0] || group[0];
      const shared = [...buckets.values()].filter(spec => [...spec.members].filter(info => group.includes(info)).length >= 2);
      if (shared.length) for (const spec of shared) for (const info of group) spec.members.add(info);
      else {
        const members = bucket('related:' + encodeURIComponent(anchor.id), '关联研究与证据');
        for (const info of group) members.add(info);
      }
    }
    const augment = members => {
      for (const info of [...members]) for (const other of edges.get(info)) members.add(other);
      return members;
    };
    const dynamic = [...buckets.values()].filter(spec => documents(augment(spec.members)).length >= 2);
    const resolve = (value, kind) => linkedRecords(referenceKeys(value), index).find(info => !kind || info.kind === kind);
    const curated = list(curatedClusters?.clusters || curatedClusters).filter(Boolean).map(spec => {
      const lead = resolve(spec.lead, 'paper') || resolve(spec.lead);
      const members = new Set(unique([lead,
        ...list(spec.papers).map(value => resolve(value, 'paper')), ...list(spec.structures).map(value => resolve(value, 'structure')),
        ...list(spec.stories).map(value => resolve(value, 'news'))]));
      augment(members);
      for (const candidate of dynamic) {
        const overlap = [...candidate.members].filter(info => members.has(info));
        if (overlap.length >= 2 && documents(overlap).length) {
          for (const info of candidate.members) members.add(info);
          candidate.covered = true;
        }
      }
      return cluster(spec, members, lead);
    });
    const generated = dynamic.filter(spec => !spec.covered).map(({id, short, members}) => {
      const paperCount = [...members].filter(info => info.kind === 'paper').length;
      const structureCount = [...members].filter(info => info.kind === 'structure').length;
      const storyCount = [...members].filter(info => info.kind === 'news').length;
      return cluster({id, short, title:short === '关联研究与证据' ? short + ' · ' + (documents(members).sort(byDate)[0].item.title || '') : short,
        summary:`公开记录汇集 ${paperCount} 篇文献、${storyCount} 条报道和 ${structureCount} 条结构记录。`,
        why:'沿关联记录查看研究对象、发表状态与原始证据。'}, members);
    });
    return [...curated, ...generated.sort((a,b) => (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id))];
  }

  function cluster(spec, members, preferredLead) {
    const ordered = [...members].sort(byDate);
    const ofKind = kind => ordered.filter(info => info.kind === kind).map(info => info.item);
    const papers = ofKind('paper'), structures = ofKind('structure'), stories = ofKind('news');
    const lead = preferredLead?.item || papers.find(paper => paper.status === '正式发表') || papers[0] || stories[0] || structures[0] || null;
    const ids = new Set(ordered.map(info => info.id));
    const versionChain = ordered.filter(info => list(info.item.versionLinks).some(link => ids.has(link.id))).reverse().map(versionEntry);
    return {...spec, kind:'cluster', category:'专题', short:spec.short || spec.title || '', title:spec.title || spec.short || '',
      summary:spec.summary || '', why:spec.why || '', lead, papers, structures, stories, versionChain,
      plate:structures[0], related:spec.related || [], status:lead?.status, source:lead?.source, date:lead?.date, url:lead?.url,
      directions:unique([...list(spec.directions), ...ordered.flatMap(info => directionList(info))])};
  }

  const dimensions = ['relevance','timeliness','following','reliability','novelty'];
  const defaultWeights = [35,20,20,15,10];
  const reliability = {
    '正式发表':1, '实验结构':1, '待发表结构':.9, '数据库公告':.95, '软件更新':.95, '机构新闻':.85,
    '学会公告':.85, '编辑评论':.7, '期刊更正':.7, '预测模型':.6, '预印本':.45, '关注声明':.35, '撤稿':0
  };

  function normalizedWeights(values) {
    const weights = defaultWeights.map((weight, index) => bound(
      (Array.isArray(values) ? values[index] : values?.[dimensions[index]]) ?? weight, 100));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return total ? weights.map(weight => weight / total) : defaultWeights.map(weight => weight / 100);
  }

  const termAliases = [
    ['SCREW','CTNIP'], ['NUT','HSL3'], ['BAK1','SERK3'], ['SPY','SPINDLY'],
    ['华中农业大学','华农','Huazhong Agricultural University','HZAU']
  ];
  const ambiguousAliases = new Set(['SCREW','NUT','SPY']);

  function matchesTerm(value, term) {
    const key = normalized(term);
    if (!key) return false;
    const aliases = termAliases.find(group => group.some(alias => normalized(alias) === key)) || [term];
    const text = plain(value).normalize('NFKC');
    return aliases.some(alias => {
      const pattern = escapeRegExp(normalized(alias));
      if (/\p{Script=Han}/u.test(alias)) return normalized(text).includes(pattern);
      const suffix = /^(?:SCREW|CTNIP)$/i.test(alias) ? '\\d*' : '';
      const expression = '(?:^|[^a-z0-9_])' + pattern + suffix + '(?=$|[^a-z0-9_])';
      if (ambiguousAliases.has(alias)) return /plant|arabidopsis|peptide|receptor|glycosyltransferase|植物|小肽|受体/i.test(text) &&
        new RegExp(expression.replace(pattern, alias).replaceAll('a-z', 'A-Za-z')).test(text);
      return new RegExp(expression, 'i').test(text);
    });
  }

  function orcidOf(value) {
    const orcid = plain(value).replace(/^https?:\/\/orcid\.org\//i, '').toUpperCase();
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcid)) return '';
    const digits = orcid.replaceAll('-', '');
    const sum = [...digits.slice(0,-1)].reduce((total, digit) => (total + Number(digit)) * 2 % 11, 0);
    const check = (12 - sum) % 11;
    return digits.at(-1) === (check === 10 ? 'X' : String(check)) ? orcid : '';
  }

  const affiliations = person => [...list(person.institution), ...list(person.affiliation), ...list(person.affiliations)]
    .flatMap(value => typeof value === 'object' && value ? [value.name, value.institution, value.displayName] : [value]).filter(Boolean);

  function followSignal(info, prefs, following) {
    const people = [...list(info.item.identities), ...list(info.record.identities), ...list(info.item.authors || info.record.authors)]
      .filter(person => person && typeof person === 'object');
    const organizations = [...affiliations(info.item), ...affiliations(info.record), ...people.flatMap(affiliations)];
    let hit = prefs.school && organizations.some(value => matchesTerm(value, prefs.school)) ?
      {score:.55, reason:'所属学校匹配 ' + prefs.school} : {score:0, reason:''};
    for (const entity of following) {
      if (!entity || typeof entity !== 'object') continue;
      const expected = entity.institution || (entity.kind === 'institution' ? entity.name : '');
      const orcid = orcidOf(entity.orcid);
      if (entity.kind === 'institution' && expected && organizations.some(value => matchesTerm(value, expected)) && hit.score < .6) {
        hit = {score:.6, reason:'关注机构 ' + entity.name};
      }
      for (const person of people) {
        const actual = orcidOf(person.orcid || person.ORCID);
        const sameSchool = expected && affiliations(person).some(value => matchesTerm(value, expected));
        if (orcid && orcid === actual && sameSchool) return {score:1, reason:'ORCID 与机构核验 ' + entity.name};
        if (orcid && orcid === actual && hit.score < .45) hit = {score:.45, reason:'ORCID 核验 ' + entity.name};
        const sameName = unique([entity.name, ...list(entity.aliases)]).some(name => normalized(name) === normalized(person.name || person.fullName));
        if (sameSchool && sameName && !(orcid && actual && orcid !== actual) && hit.score < .6) {
          hit = {score:.6, reason:'姓名与机构匹配 ' + entity.name};
        }
      }
    }
    return hit;
  }

  function structureEvidence(info) {
    return ['实验结构','待发表结构'].includes(info.status) && !!info.pdb;
  }

  const methodRules = [
    ['冷冻电镜', /cryo[-\s]?(?:em|electron microscopy)|冷冻电镜/i],
    ['电子显微镜', /electron microscopy|电子显微镜|^EM$/i],
    ['X 射线晶体学', /x[-\s]?ray (?:crystallography|diffraction)|X\s*射线(?:晶体学|衍射)|^X-RAY$/i],
    ['核磁共振', /nuclear magnetic resonance|\bNMR\b|核磁共振/i],
    ['遗传突变', /site.directed mutagenesis|\bmutagenesis\b|loss.of.function mutan|遗传突变|定点突变|突变体/i],
    ['多组学', /multi[-\s]?omics|多组学/i],
    ['AlphaFold 预测', /alphafold/i]
  ];
  const methodsOf = value => methodRules.filter(([name, pattern]) => pattern.test(value) &&
    (name !== '电子显微镜' || !methodRules[0][1].test(value))).map(([name]) => name);

  function rankItems(items, context = {}) {
    const prefs = {...context.preferences, ...context.prefs, ...context};
    const today = dayOf(context.today) || todayAt(context.now), now = Date.parse(today);
    const weights = normalizedWeights(prefs.weights);
    const limit = Math.max(0, Math.trunc(Number(context.limit ?? 5) || 0));
    const following = list(context.following || context.subscriptions || prefs.following);
    const local = context.localSignals || {};
    const localTerms = Array.isArray(local) ? local : [...list(local.terms), ...list(local.keywords), ...list(local.directions)];
    const requested = unique(list(prefs.directions));
    const original = list(items).filter(Boolean);
    const universe = [...original, ...list(context.structures).filter(Boolean), ...list(context.versionItems).filter(Boolean)];
    const linked = linkVersions(universe).map(itemInfo);
    const lookup = referenceIndex(linked);
    const candidates = [];
    for (const [i, item] of original.entries()) {
      const info = linked[i], dates = publicDates(info);
      const date = dateOf(info, today);
      if (dates.length && !date && info.kind !== 'calendar') continue;
      const text = [rawTopic(info), abstractOf(info), info.item.summary, info.source].map(plain).join(' ');
      const directions = directionList(info, text);
      if (context.direction && !directions.includes(context.direction)) continue;
      const hits = requested.filter(name => directions.includes(name) || matchesTerm(text, name));
      const keywords = unique(list(prefs.keywords)).filter(word => matchesTerm(text, word));
      const journals = unique(list(prefs.journals)).filter(journal => normalized(info.source) === normalized(journal) ||
        normalized(info.source.replace(/\s*:[\s\S]*$/, '')) === normalized(journal));
      const localHit = localTerms.find(word => directions.includes(word) || matchesTerm(text, word)) ||
        list(local.journals).find(journal => normalized(info.source) === normalized(journal));
      const relevance = bound((hits.length ? hits.some(name => name !== '植物分子生物学') ? .8 : .55 : 0) +
        Math.min(.65, keywords.length * .35) + (journals.length ? .25 : 0) + (localHit ? .25 : 0));
      const age = date ? (now - Date.parse(date)) / DAY : Infinity;
      const recency = Math.exp(-age / 100);
      const followed = followSignal(info, prefs, following);
      let quality = reliability[info.status] ?? .2;
      if (['实验结构','待发表结构'].includes(info.status) && !structureEvidence(info)) quality = .3;
      const directStructures = [...list(info.item.pdbEntries), ...list(info.record.pdbEntries)].filter(entry => entry && pdbOf(entry.pdbId || entry.code));
      const versions = list(info.item.versionLinks).filter(link => !link.date || link.date <= today);
      const structures = unique([...(structureEvidence(info) ? [info] : []), ...versions.flatMap(link =>
        linkedRecords(['id:' + link.id], lookup).filter(other => other.status === link.status && structureEvidence(other)))]);
      const newStructures = [...structures.map(other => ({code:other.pdb, date:dateOf(other), method:other.item.method})),
        ...directStructures.map(entry => ({code:pdbOf(entry.pdbId || entry.code), date:dayOf(entry.releaseDate), method:entry.method}))]
        .filter(entry => entry.date && entry.date <= today);
      const newStructure = newStructures.filter(entry => now - Date.parse(entry.date) <= 45 * DAY)
        .sort((a,b) => b.date.localeCompare(a.date))[0];
      const linkedStructure = newStructure?.code || structures.find(other => publicDates(other).some(day => day <= today))?.pdb ||
        newStructures[0]?.code || directStructures.find(entry => !entry.releaseDate)?.pdbId;
      const breakthrough = versions.some(link => link.status === '预印本') &&
        (info.status === '正式发表' && age <= 45 || versions.some(link => link.status === '正式发表' && link.date &&
          link.date <= today && now - Date.parse(link.date) <= 45 * DAY));
      const newStory = (info.status === '机构新闻' && age <= 45 && versions.some(link => link.status === '正式发表')) ||
        versions.some(link => link.status === '机构新闻' && link.date && link.date <= today && now - Date.parse(link.date) <= 45 * DAY);
      const themes = unique([...familyMatches(rawTopic(info)).map(([id]) => id), ...annotatedTargets(info).map(normalized)]);
      candidates.push({item, info, date, directions, hits, keywords, journals, localHit, followed, quality, themes,
        words:titleWords(info.title), versions, newStructure, linkedStructure, breakthrough, newStory,
        signals:[relevance, recency, followed.score, quality]});
    }

    const total = Math.min(limit, candidates.length);
    const ratio = context.explore === false || context.direction ? 0 : bound(context.exploreRatio ?? .2);
    const slots = Math.min(Math.max(0, total - 1), Math.round(total * ratio));
    const results = [], chosen = [];
    const available = new Set(candidates);
    function score(row) {
      const alreadyCovered = chosen.some(previous => row.themes.some(theme => previous.themes.includes(theme)) ||
        similarity(row.words, previous.words) >= .55 || row.versions.some(link => link.id === previous.info.id));
      const novelty = bound((row.newStructure ? .45 : 0) + (row.breakthrough || row.newStory ? .3 : 0) + (alreadyCovered ? 0 : .4));
      const signals = [...row.signals, novelty];
      return {row, score:signals.reduce((sum, signal, i) => sum + signal * weights[i], 0)};
    }
    const compare = (a,b) => b.score - a.score || b.row.date.localeCompare(a.row.date) || a.row.info.id.localeCompare(b.row.info.id);
    function select({row, score}, explore) {
      const reasons = [explore && '跨方向探索', ...row.hits.slice(0,2).map(hit => '命中' + hit + '方向'),
        row.keywords.length && '匹配关键词 ' + row.keywords.slice(0,2).join('、'),
        row.journals.length && '关注期刊 ' + row.journals[0], row.localHit && '匹配本机画像词 ' + row.localHit, row.followed.reason];
      if (row.newStructure) {
        const method = methodsOf(plain(row.newStructure.method))[0];
        reasons.push('新公开' + (method || '实验') + '结构 ' + row.newStructure.code);
      } else if (row.linkedStructure) reasons.push('关联实验结构 ' + row.linkedStructure);
      if (row.breakthrough) reasons.push('已关联预印本与近期正式发表版本');
      if (row.newStory) reasons.push('关联近期机构解读');
      const explainReason = unique(reasons).join(' · ') || (row.date ? '公开来源 · ' + row.info.status : '公开日期待核实');
      results.push({item:row.item, score, reason:explainReason, explainReason, explore, publicDate:row.date});
      available.delete(row);
      chosen.push(row);
    }
    for (let i = 0; i < total - slots; i++) select([...available].map(score).sort(compare)[0], false);
    const focus = requested.length ? requested : [chosen[0]?.directions[0]].filter(Boolean);
    for (let i = 0; i < slots; i++) {
      const ranked = [...available].map(score).sort(compare);
      const pick = ranked.find(({row}) => focus.length && row.quality >= .7 && row.date &&
        row.directions.length && !row.directions.some(direction => focus.includes(direction)));
      select(pick || ranked[0], Boolean(pick));
    }
    return results;
  }

  const genre = {
    '预印本':'预印本·未经同行评审', '正式发表':'正式发表', '机构新闻':'机构新闻', '学会公告':'机构新闻',
    '编辑评论':'编辑评论', '实验结构':'实验结构', '预测模型':'预测模型', '数据库公告':'数据库公告', '软件更新':'软件更新'
  };

  function evidenceText(info) {
    const {item, record} = info;
    const fields = info.kind === 'paper' ? [
      ['abstractText', item.abstractText], ['record.abstractText', record.abstractText], ['abstract', item.abstract], ['record.abstract', record.abstract]
    ] : [
      ['announcementText',item.announcementText], ['releaseNotes',item.releaseNotes], ['sourceText',item.sourceText],
      ['publicText',item.publicText], ['originalText',item.originalText], ['abstractText',item.abstractText],
      ['summary',item.summaryIsExcerpt === true ? item.summary : '']
    ];
    return fields.map(([field,value]) => [field,plain(value)]).find(([,value]) => value) || ['', ''];
  }

  function buildModeADigest(item = {}) {
    const info = itemInfo(item), {kind, status, source, url, pdb, model} = info;
    const experimental = structureEvidence(info);
    const label = '[' + (experimental ? '实验结构' : genre[status] || (status === UNKNOWN ? '状态待核实' : status)) + ']';
    const [field, text] = evidenceText(info);
    const sentences = text.split(/(?<=[。！？!?])\s*|(?<=\.)\s+(?=[A-Z\p{Script=Han}])/u).filter(Boolean);
    const findings = sentences.filter(sentence => /\b(?:we (?:show|found|find|demonstrate|observed|report|reveal)|our (?:data|results)|(?:results|data) (?:show|indicate|suggest)|was released|is now available)\b|结果(?:表明|显示)|研究发现|我们发现|正式发布|已发布/iu.test(sentence));
    const excerpt = findings[0] || sentences[0];
    const quote = excerpt && (excerpt.length <= 360 ? excerpt : excerpt.slice(0,360) + '…');
    const structureCode = experimental ? pdb : status === '预测模型' ? model : '';
    const method = kind === 'structure' && plain(item.method);
    const methods = unique([...methodsOf(text), ...(method ? methodsOf(method) : [])]);
    const targets = unique((text + (kind === 'structure' ? ' ' + info.title : '')).match(
      /\b(?:HT1|MPK4|CO2|SCREW\d*|CTNIP\d*|HSL3|NUT|MIK2|BAK1|SCOOP\d*|NSP[12]|(?:[A-Za-z]{2})?HAK[45]|SPINDLY|SPY|NFR[15]|SYMRK|NIN|FERONIA|RALF\d*|Nitrogenase|NIF(?:HDK|[HDKENB]))\b/g) || []);
    const publishedStructure = experimental && Number(item.resolution) > 0 && Number.isFinite(Number(item.resolution));
    const structureFields = unique([structureCode && '条目 ' + structureCode, method && '记录方法 ' + (methodsOf(method)[0] || method),
      publishedStructure && '分辨率 ' + Number(item.resolution) + ' Å', plain(item.species) && kind === 'structure' && '物种 ' + plain(item.species)]);
    const missing = kind === 'paper' ? '摘要未收录，具体机制待核实原文' :
      kind === 'structure' ? '具体机制待核实关联原文' : '原始公告正文未收录，具体内容待核实原文';
    const keyFindings = quote ? (findings.length ? '原文要点' : '原文摘录，结论待核实') + '「' + quote + '」' : missing;
    const summary = [label, ...structureFields, targets.length && '记录提及 ' + targets.join('、'),
      text && methods.length && '原文或记录提及方法 ' + methods.join('、'), keyFindings,
      status === '待发表结构' && '关联论文发表状态待核实'].filter(Boolean).join(' · ');
    const whyWatch = status === '预测模型' ? '可从模型条目查阅预测构象，实验验证待核实。' :
      experimental ? '可回查 PDB 记录中的实验条件与坐标。' :
        quote ? '可对照原文查阅证据与结论适用范围。' : '从原始来源核实发布内容与研究证据。';
    const evidence = [];
    if (quote) evidence.push({field, excerpt:quote, source, url});
    if (structureFields.length) evidence.push({field:'structure', excerpt:structureFields.join(' · '), source, url});
    return {mode:'A', label, status, title:item.title || info.title, summary, oneLiner:summary, keyFindings, why:whyWatch,
      whyWatch, targets, methods, evidence, source, url, date:dateOf(info)};
  }

  function composeDailyBriefing(model = {}, opts = {}) {
    const date = dayOf(opts.date || opts.today) || todayAt(opts.now), expanded = opts.expanded ?? opts.mode === 'detail';
    const items = catalogItems(model);
    const ready = dedupeItems(items.filter(Boolean)).map(itemInfo);
    const onDate = info => dateOf(info, date);
    const newest = (a,b) => onDate(b).localeCompare(onDate(a)) || a.id.localeCompare(b.id);
    const ofKind = kind => ready.filter(info => info.kind === kind && onDate(info)).sort(newest).map(info => info.item);
    const clusters = list(model.clusters).filter(Boolean);
    const topics = clusters.some(topic => typeof topic.lead === 'string') || (!clusters.length && opts.buildClusters !== false) ?
      buildClusters(model, clusters) : clusters;
    const lead = topics.map(itemInfo).filter(onDate).sort(newest)[0]?.item || null;
    const stories = ofKind('news').slice(0, expanded ? 4 : 2);
    const structures = ofKind('structure');
    const tools = ofKind('tool').slice(0, expanded ? 4 : 2);
    const events = ready.filter(info => info.kind === 'calendar').map(info => info.item).filter(item => {
      const event = item.event || item;
      const last = dayOf(event.end || event.start || item.date);
      return last && last >= date && (!publicDates(itemInfo(item)).length || onDate(itemInfo(item)));
    }).sort((a,b) => String(a.event?.start || a.start || a.date).localeCompare(String(b.event?.start || b.start || b.date))).slice(0, 3);
    const reads = rankItems(ofKind('paper').filter(item => item.status !== '撤稿'),
      {...opts, today:date, limit:opts.limit ?? (expanded ? 5 : 3), structures, versionItems:stories}).map(result => {
      const info = itemInfo(result.item), cache = model.digests;
      const digest = result.item.digest || (cache instanceof Map ? cache.get(info.id) || cache.get(info.doi) :
        cache?.[info.id] || cache?.[info.doi]) || buildModeADigest(result.item);
      return {...result, digest};
    });
    const line = item => {
      const info = itemInfo(item), link = info.url ? `[${item.title}](<${info.url}>)` : item.title;
      return '- ' + [link, info.source, onDate(info) || dayOf(item.event?.start || item.start), info.status].filter(Boolean).join(' · ');
    };
    const section = (title, rows) => rows.length && '## ' + title + '\n\n' + rows.join('\n');
    const title = '植研集科研早报 · ' + date;
    const markdown = ['# ' + title, lead && `## ${lead.title}\n\n${lead.summary || ''}\n\n${line(lead)}`,
      section('荐读论文', reads.map(({item,digest,explainReason}) => line(item) + ' · ' + explainReason +
        (expanded && (digest.summary || digest.keyFindings || digest.oneLiner) ? '\n  ' + (digest.summary || digest.keyFindings || digest.oneLiner) : ''))),
      section('同行动态', stories.map(line)), section('结构动态', structures.slice(0, expanded ? 4 : 2).map(line)),
      section('近期学术机会', events.map(line)), section('工具动态', tools.map(line))].filter(Boolean).join('\n\n') + '\n';
    return {date, title, lead, cluster:lead, reads, stories, structures:structures.slice(0, expanded ? 4 : 2), events, tools, markdown};
  }

  // The browser and Node entry points accept both discovery records and portal items.
  // Ranking weights follow dimensions order. The returned item is the original caller record.
  const api = {canonicalUrl, dedupeItems, linkVersions, buildClusters, rankItems, buildModeADigest, composeDailyBriefing};
  globalThis.PlantNewsCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
