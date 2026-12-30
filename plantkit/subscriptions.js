(() => {
  const prefsKey = 'plantkit:news:prefs:v1';
  const subsKey = 'plantkit:news:subs:v1';
  const preferenceEvent = 'plantkit:news:preferences';
  const backupType = 'PlantKit.subscriptions';
  const maxBackupSize = 5 * 1024 * 1024;
  const maxFollows = 75;
  const maxTerms = 50;
  const maxTermLength = 120;
  const list = value => Array.isArray(value) ? value : [];
  const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const cleanText = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  const normalize = value => cleanText(value).toLowerCase();
  const parse = value => {
    try { return JSON.parse(value); } catch { return null; }
  };

  const directions = ['植物分子生物学', '生物固氮', '根瘤共生', '植物信号传递', '植物小肽与受体', '蛋白质结构生物学', '酶学与作用机制', 'AI 辅助科研'];
  const categories = ['科研进展', '同行动态', 'AI 科研', '学术机会', '蛋白结构', '专题'];
  const weightLabels = ['研究方向', '关键词与期刊', '关注对象', '时间新近度', '来源与证据'];
  const defaultWeights = [35, 20, 20, 15, 10];
  const defaultOwnLab = {enabled: true, name: '徐曙彤课题组', pi: '徐曙彤', aliases: 'Shutong Xu',
    school: '华中农业大学', orcid: '0000-0002-9894-1735', separateFromDaily: true, maxDailyAgeDays: 14};
  const dailyWindows = [7, 14, 21, 30];
  const roles = {person: '科研人员', lab: '课题组', institution: '科研机构', direction: '研究方向', keyword: '关键词'};
  const directionPresets = [
    ['固氮与根瘤共生方向', [directions[1], directions[2]]],
    ['小肽受体与信号方向', [directions[3], directions[4]]],
    ['结构生物学与酶学方向', [directions[5], directions[6]]],
    ['AI 辅助植物科研', [directions[7]]]
  ];
  const molecularAliases = [
    ['SCREW', 'CTNIP'],
    ['NUT', 'HSL3'],
    ['BAK1', 'SERK3', 'ELG', 'AT4G33430'],
    ['SPY', 'SPINDLY', 'AT3G11540'],
    ['MIK2', 'LRR-KISS', 'AT4G08850'],
    ['FER', 'FERONIA', 'AT3G51550'],
    ['NFR1', 'LYK3'],
    ['NFR5', 'NFP'],
    ['SYMRK', 'DMI2'],
    ['CCaMK', 'DMI3']
  ];
  const institutionAliases = [
    ['华中农业大学', '华农', 'Huazhong Agricultural University', 'HZAU'],
    ['华中农业大学生命科学技术学院', 'College of Life Science and Technology, Huazhong Agricultural University',
      'College of Life Science and Technology, HZAU'],
    ['中国科学院分子植物科学卓越创新中心', '分子植物卓越中心', 'CEMPS', 'SIPPE',
      'CAS Center for Excellence in Molecular Plant Sciences', 'Center for Excellence in Molecular Plant Sciences',
      'Shanghai Institute of Plant Physiology and Ecology'],
    ['中国科学院遗传与发育生物学研究所', '遗传发育所', 'IGDB', 'Institute of Genetics and Developmental Biology'],
    ['John Innes Centre', 'JIC'],
    ['University of Zurich', 'UZH', '苏黎世大学', 'Universität Zürich'],
    ['Max Planck Institute for Plant Breeding Research', 'MPIPZ', '马克斯·普朗克植物育种研究所']
  ];
  const builtInAliases = [...molecularAliases, ...institutionAliases];
  const recommendedJournals = [
    ['Nature Plants', 'Nat Plants'], ['The Plant Cell', 'Plant Cell'],
    ['Molecular Plant', 'Mol Plant'], ['Plant Physiology', 'Plant Physiol'],
    ['New Phytologist', 'New Phytol'], ['Science'], ['Nature'],
    ['PNAS', 'Proc Natl Acad Sci U S A', 'Proceedings of the National Academy of Sciences',
      'Proceedings of the National Academy of Sciences of the United States of America'],
    ['Plant Communications', 'Plant Commun (Lond)', 'Plant Commun'], ['The Plant Journal', 'Plant J', 'Plant Journal']
  ];
  const cleanJournal = value => cleanText(String(value ?? '').split(' : ')[0])
    .replace(/\s+\([^()]*,[^()]*\)$/, '');
  const journalNames = new Map(recommendedJournals.flatMap(group =>
    group.map(name => [normalize(name), group[0]])));
  function journalKey(value) {
    const key = normalize(cleanJournal(value)).replaceAll('.', '');
    return normalize(journalNames.get(key) || key);
  }

  const schoolOptions = [
    institutionAliases[0][0], '中国农业大学', '南京农业大学', '浙江大学', '北京大学', '西北农林科技大学', '台湾大学',
    ...institutionAliases.slice(2).map(group => group[0])
  ];
  const starter = [
    {kind: 'lab', name: '徐曙彤课题组', aliases: ['Shutong Xu', '徐曙彤'], institution: '华中农业大学', orcid: '0000-0002-9894-1735'},
    {kind: 'person', name: 'Cyril Zipfel', institution: 'University of Zurich'},
    {kind: 'institution', name: 'John Innes Centre'}
  ];
  const recommendations = [
    ...starter,
    ...institutionAliases.slice(1).filter(group => group[0] !== 'John Innes Centre')
      .map(([name]) => ({kind: 'institution', name})),
    {kind: 'direction', name: directions[2]},
    {kind: 'direction', name: directions[4]},
    {kind: 'keyword', name: 'CTNIP'},
    {kind: 'keyword', name: 'BAK1'}
  ];

  const reLiteral = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenEdge = '[\\p{Script=Latin}\\p{N}_]';
  const tokenPattern = (term, suffix = '', flags = 'iu') =>
    new RegExp('(?<!' + tokenEdge + ')' + reLiteral(term) + suffix + '(?!' + tokenEdge + ')', flags);
  function hasTerm(value, term) {
    const word = cleanText(term);
    if (!word) return false;
    return /\p{Script=Han}/u.test(word) ? value.toLowerCase().includes(word.toLowerCase()) : tokenPattern(word).test(value);
  }
  const familySymbols = new Set(['SCREW', 'CTNIP']);
  const ambiguousSymbols = /^(?:SCREW\d*|NUT|SPY|FER|ELG)$/;
  const plantContext = /\barabidopsis\b|\b(?:medicago|lotus japonicus|oryza|nicotiana|legume|rhizobia|rice|soybean|wheat|maize)\b|\b(?:phytocytokines?|brassinosteroids?)\b|\bplants (?:recognize|respond|sense|use)\b|\bplant (?:immunity|defen[cs]e|signal\w*|development|molecular|peptides?|proteins?|pathways?|receptors?|cells?|stress|biology)\b|receptors? in plants|拟南芥|植物/i;
  const familyContext = {
    SCREW: /\bSCREW\d*[- ]+(?:peptides?|phytocytokines?)\b/i,
    NUT: /\b(?:HSL3|CTNIP\d*|SCREW\d*)\b/i,
    SPY: /\bSPY[- ]+(?:glycosyltransferase|fucosyltransferase)\b|\bO[- ]fucosyltransferase\b/i,
    FER: /\b(?:RALF\d*|FERONIA)\b/i,
    ELG: /\bELG[- ]+receptor(?:-like)? kinase\b/i
  };
  const ordinaryPrefixes = {
    SCREW: /\b(?:bone|orthopedic|orthopaedic|titanium|metal|set|wood|surgical)[ -]+$/i,
    NUT: /\b(?:tree|edible|food|mixed|hex|wing|locking|lug)[ -]+$/i
  };
  const ordinarySuffixes = {
    SCREW: /^\s+(?:threads?|implants?)\b/i,
    NUT: /^\s+(?:and bolt|allerg(?:y|ies)|trees?|oil|flour)\b/i,
    SPY: /^\s+(?:camera|agency|satellite)\b/i
  };
  function matchesAlias(value, alias) {
    const symbol = alias.toUpperCase();
    const family = /^SCREW\d*$/.test(symbol) ? 'SCREW' : symbol;
    const suffix = familySymbols.has(symbol) ? '\\d*' : '';
    if (!ambiguousSymbols.test(symbol)) {
      return suffix ? tokenPattern(alias, suffix).test(value) : hasTerm(value, alias);
    }
    // Keep case and scientific context checks even when a custom group uses a lower-case spelling.
    for (const hit of value.matchAll(tokenPattern(symbol, suffix, 'gu'))) {
      const before = value.slice(Math.max(0, hit.index - 100), hit.index);
      const after = value.slice(hit.index + hit[0].length, hit.index + hit[0].length + 100);
      if (ordinaryPrefixes[family]?.test(before) || ordinarySuffixes[family]?.test(after)) continue;
      const nearby = before + hit[0] + after;
      if (plantContext.test(nearby) || familyContext[family]?.test(nearby)) return true;
    }
    return false;
  }

  function uniqueStrings(values, keyOf = normalize) {
    const unique = new Map();
    for (const value of list(values)) {
      if (typeof value !== 'string') continue;
      const label = value.trim().slice(0, maxTermLength);
      const key = keyOf(label);
      if (label && !unique.has(key)) unique.set(key, label);
      if (unique.size >= maxTerms) break;
    }
    return [...unique.values()];
  }
  const aliasKey = group => JSON.stringify(group.map(normalize).sort());
  function customAliases(values) {
    const unique = new Map();
    for (const group of list(values)) {
      const terms = uniqueStrings(group);
      if (terms.length > 1) unique.set(aliasKey(terms), terms);
      if (unique.size >= maxTerms) break;
    }
    return [...unique.values()];
  }
  function aliasIndex(groups) {
    const index = new Map();
    for (const group of groups) {
      const component = new Map();
      for (const label of group) {
        const key = normalize(label);
        for (const [oldKey, oldLabel] of index.get(key) || []) component.set(oldKey, oldLabel);
        if (!component.has(key)) component.set(key, label);
      }
      for (const key of component.keys()) index.set(key, component);
    }
    return index;
  }

  const orcid = value => String(value ?? '').trim()
    .replace(/^https?:\/\/orcid\.org\/([^/]+)\/?$/i, '$1').toUpperCase();
  function validOrcid(value) {
    const id = orcid(value);
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id)) return false;
    const digits = id.replaceAll('-', '');
    let sum = 0;
    for (const digit of digits.slice(0, -1)) sum = (sum + Number(digit)) * 2 % 11;
    const check = (12 - sum) % 11;
    return digits.at(-1) === (check === 10 ? 'X' : String(check));
  }

  const institutionIndex = aliasIndex(institutionAliases);
  function sameInstitution(actual, expected) {
    const affiliation = cleanText(actual);
    const key = normalize(expected);
    if (!affiliation || !key) return false;
    const equivalents = institutionIndex.get(key);
    return [...(equivalents?.values() || [expected])].some(alias => {
      if (alias === '华农') return /(?:^|[\s,，;；（(])华农(?=$|[\s,，;；）)]|生命科学技术学院)/.test(affiliation);
      return hasTerm(affiliation, alias);
    });
  }
  const identityResults = {
    none: '',
    ambiguous: '同名待核实（需核对机构/ORCID）',
    'orcid-institution': 'ORCID 与机构核验',
    orcid: 'ORCID 核验',
    'name-institution': '姓名与机构匹配',
    institution: '机构匹配',
    direction: '方向匹配',
    keyword: '关键词匹配'
  };
  const identityResult = status => ({
    confirmed: status !== 'none' && status !== 'ambiguous', status, label: identityResults[status]
  });

  function inspectIdentityMatch(entity, identities, context = '') {
    const records = list(identities).filter(isObject);
    const text = typeof context === 'string' ? context : context?.text;
    if (entity.kind === 'institution') {
      return identityResult(records.some(record => sameInstitution(record.institution, entity.name)) ? 'institution' : 'none');
    }

    const names = [entity.name, ...list(entity.aliases)].filter(name => normalize(name));
    if (entity.kind === 'direction' || entity.kind === 'keyword') {
      const directionMatch = entity.kind === 'direction' &&
        list(context?.directions).some(direction => names.some(name => normalize(name) === normalize(direction)));
      const inferredMatch = entity.kind === 'direction' && directionPatterns.some(([direction, pattern]) =>
        names.includes(direction) && pattern.test(text || ''));
      const textMatch = names.some(name => matches(text, name));
      return identityResult(directionMatch || inferredMatch || textMatch ? entity.kind : 'none');
    }

    if (entity.kind !== 'person' && entity.kind !== 'lab') return identityResult('none');
    const expectedId = orcid(entity.orcid);
    let best = 'none';
    let namedRecord = false;
    for (const record of records) {
      const nameMatch = names.some(name => normalize(name) === normalize(record.name));
      namedRecord ||= nameMatch;
      const actualId = orcid(record.orcid);
      if (expectedId && actualId) {
        if (expectedId !== actualId || !validOrcid(actualId)) continue;
        if (sameInstitution(record.institution, entity.institution)) return identityResult('orcid-institution');
        best = 'orcid';
        continue;
      }
      if (!nameMatch || best === 'orcid') continue;
      if (sameInstitution(record.institution, entity.institution)) best = 'name-institution';
      else if (best === 'none') best = 'ambiguous';
    }
    // Text mentions can flag a candidate but carry no author-level affiliation evidence.
    if (best === 'none' && !namedRecord && names.some(name => hasTerm(cleanText(text), name))) best = 'ambiguous';
    return identityResult(best);
  }
  function matchEntity(entity, identities, context) {
    const result = inspectIdentityMatch(entity, identities, context);
    return result.confirmed ? result.label : '';
  }

  const bounded = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  const weightValues = values => defaultWeights.map((initial, i) => bounded(values?.[i] ?? initial));
  function normalizedWeights(values) {
    const clean = list(values).map(value => {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? number : 0;
    });
    const total = clean.reduce((sum, value) => sum + value, 0);
    return (total ? clean : defaultWeights).map(value => value / (total || 100));
  }
  function cleanOwnLab(value) {
    const lab = {...defaultOwnLab};
    for (const field of ['name', 'pi', 'aliases', 'school']) {
      if (typeof value?.[field] === 'string') lab[field] = cleanText(value[field]).slice(0, maxTermLength);
    }
    for (const field of ['enabled', 'separateFromDaily']) {
      if (typeof value?.[field] === 'boolean') lab[field] = value[field];
    }
    if (typeof value?.orcid === 'string') lab.orcid = validOrcid(value.orcid) ? orcid(value.orcid) : '';
    if (dailyWindows.includes(Number(value?.maxDailyAgeDays))) lab.maxDailyAgeDays = Number(value.maxDailyAgeDays);
    return lab;
  }
  function cleanPreferences(value) {
    return {
      school: typeof value?.school === 'string' ? value.school.trim().slice(0, maxTermLength) : '华中农业大学',
      ownLab: cleanOwnLab(value?.ownLab),
      directions: uniqueStrings(value?.directions ?? directions.slice(0, 7)).filter(direction => directions.includes(direction)),
      keywords: uniqueStrings(value?.keywords),
      journals: uniqueStrings(value?.journals, journalKey),
      categories: uniqueStrings(value?.categories ?? categories).filter(category => categories.includes(category)),
      weights: weightValues(value?.weights),
      customAliases: customAliases(value?.customAliases)
    };
  }
  const entityKey = entity => {
    const id = orcid(entity.orcid);
    return [entity.kind, id || normalize(entity.name), id ? '' : normalize(entity.institution)].join('|');
  };
  function cleanEntity(value) {
    if (!isObject(value) || !Object.hasOwn(roles, value.kind) || typeof value.name !== 'string' || !value.name.trim()) return null;
    const id = orcid(value.orcid);
    return {
      kind: value.kind,
      name: value.name.trim().slice(0, maxTermLength),
      institution: String(value.institution || '').trim().slice(0, maxTermLength),
      orcid: validOrcid(id) ? id : '',
      aliases: uniqueStrings(value.aliases)
    };
  }
  function cleanFollowing(values) {
    const unique = new Map();
    for (const record of Array.isArray(values) ? values : starter) {
      const entity = cleanEntity(record);
      if (entity) unique.set(entityKey(entity), entity);
    }
    return [...unique.values()].slice(0, maxFollows);
  }

  function storageValue(key, storage) {
    try { return parse((storage || globalThis.localStorage).getItem(key)); } catch { return null; }
  }
  let prefs = cleanPreferences(storageValue(prefsKey));
  let following = cleanFollowing(storageValue(subsKey));
  let aliases, aliasTerms;
  function applyPreferences(value) {
    prefs = value;
    aliases = [...builtInAliases, ...prefs.customAliases];
    aliasTerms = aliasIndex(aliases);
  }
  applyPreferences(prefs);

  function matches(value, term) {
    const text = cleanText(value);
    const word = cleanText(term);
    if (!text || !word) return false;
    const group = aliasTerms.get(normalize(word));
    return [...(group?.values() || [word])].some(alias => matchesAlias(text, alias));
  }

  function notify() {
    globalThis.dispatchEvent?.(new Event(preferenceEvent));
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch { if (typeof toast === 'function') toast('浏览器未允许保存，当前设置仅在本页有效'); }
    notify();
  }
  function setPreferences(changes) {
    const next = cleanPreferences({...prefs, ...changes});
    if (JSON.stringify(next) === JSON.stringify(prefs)) return;
    applyPreferences(next);
    save(prefsKey, prefs);
  }
  const ownLab = () => ({...prefs.ownLab});
  function setOwnLab(patch) {
    if (!isObject(patch) || (orcid(patch.orcid) && !validOrcid(patch.orcid))) return false;
    const next = cleanOwnLab({...prefs.ownLab, ...patch});
    const syncSchool = Object.hasOwn(patch, 'school') && next.school !== prefs.ownLab.school && prefs.school === prefs.ownLab.school;
    setPreferences({ownLab: next, ...(syncSchool && {school: next.school})});
    return true;
  }
  function matchOwnLab(itemOrIdentities, text) {
    const lab = prefs.ownLab;
    if (!lab.enabled) return '';
    const item = itemOrIdentities;
    const identities = Array.isArray(item) ? item : item?.identities || item?.record?.identities;
    const reason = matchEntity({kind: 'lab', name: lab.pi, aliases: split(lab.aliases),
      institution: lab.school, orcid: lab.orcid}, identities, text ?? item?.search);
    return reason || (lab.orcid === defaultOwnLab.orcid && item?.record?.lab === true ? '课题组成果记录' : '');
  }
  function addFollow(value) {
    const entity = cleanEntity(value);
    if (!entity || (orcid(value.orcid) && !entity.orcid) || following.length >= maxFollows) return false;
    const key = entityKey(entity);
    if (following.some(item => entityKey(item) === key)) return false;
    following = [...following, entity];
    save(subsKey, following);
    return true;
  }
  function removeFollow(key) {
    const next = following.filter(entity => entityKey(entity) !== key);
    if (next.length === following.length) return false;
    following = next;
    save(subsKey, following);
    return true;
  }

  function exportConfiguration() {
    return JSON.stringify({type: backupType, version: 1, prefs, following}, null, 2);
  }
  const backupString = value => typeof value === 'string' && value.length <= maxTermLength;
  const backupStrings = value => Array.isArray(value) && value.length <= maxTerms && value.every(term => backupString(term) && term.trim());
  function parseConfiguration(text) {
    if (typeof text !== 'string' || text.length > maxBackupSize) throw new Error('请选择 5 MB 以内的设置备份');
    const data = parse(text.replace(/^\uFEFF/, ''));
    if (data?.type !== backupType || data.version !== 1 || !isObject(data.prefs)) {
      throw new Error('请选择植研集导出的关注与个性化设置 JSON');
    }
    const value = data.prefs;
    if (Object.hasOwn(value, 'ownLab') && (!isObject(value.ownLab) ||
      (value.ownLab.orcid != null && (!backupString(value.ownLab.orcid) ||
        (orcid(value.ownLab.orcid) && !validOrcid(value.ownLab.orcid)))))) {
      throw new Error('备份中的本课题组设置或 ORCID 有误');
    }
    if (!backupString(value.school) || !backupStrings(value.directions) || !value.directions.every(term => directions.includes(term)) ||
      !backupStrings(value.categories) || !value.categories.every(term => categories.includes(term)) ||
      !backupStrings(value.keywords) || !backupStrings(value.journals) ||
      !Array.isArray(value.weights) || value.weights.length !== defaultWeights.length ||
      !value.weights.every(number => Number.isInteger(number) && number >= 0 && number <= 100) ||
      (Object.hasOwn(value, 'customAliases') && (!Array.isArray(value.customAliases) || value.customAliases.length > maxTerms ||
        !value.customAliases.every(group => backupStrings(group) && new Set(group.map(normalize)).size > 1)))) {
      throw new Error('备份中的推荐设置或同义词组格式有误');
    }
    if (!Array.isArray(data.following) || data.following.length > maxFollows || !data.following.every(entity =>
      isObject(entity) && Object.hasOwn(roles, entity.kind) && backupString(entity.name) && entity.name.trim() &&
      backupString(entity.institution ?? '') && backupStrings(entity.aliases ?? []) &&
      (entity.orcid == null || entity.orcid === '' || (typeof entity.orcid === 'string' && validOrcid(entity.orcid))))) {
      throw new Error('备份中的关注对象或 ORCID 有误');
    }
    return {prefs: cleanPreferences(value), following: cleanFollowing(data.following)};
  }
  function importConfiguration(text) {
    const next = parseConfiguration(text);
    let previous;
    try {
      previous = localStorage.getItem(prefsKey);
      localStorage.setItem(prefsKey, JSON.stringify(next.prefs));
    } catch {
      throw new Error('浏览器未允许导入设置');
    }
    try {
      localStorage.setItem(subsKey, JSON.stringify(next.following));
    } catch {
      if (previous === null) localStorage.removeItem(prefsKey);
      else localStorage.setItem(prefsKey, previous);
      throw new Error('浏览器未允许导入关注对象');
    }
    applyPreferences(next.prefs);
    following = next.following;
    notify();
  }

  const profileKey = 'plantkit:profile:v1';
  const papersKey = 'plantkit:papers:v1';
  const readKey = 'plantkit:read:v1';
  const areaDirections = [directions[1], directions[3], directions[6]];
  const directionPatterns = [
    [directions[1], /\bnitrogen(?:\s+|-)(?:fixation|fixing)|nitrogenase|diazotroph|固氮/i],
    [directions[2], /nodulat|\bnod[- ]factors?|root nodule|rhizobi|arbuscular mycorrhiz|根瘤|结瘤|菌根/i],
    [directions[3], /signall?ing|kinase|receptor|plant immunity|信号|受体/i],
    [directions[4], /peptides?|phytocytokines?|小肽/i],
    [directions[5], /protein structure|structural basis|cryo[- ]?em|crystal structure|蛋白质?结构|冷冻电镜/i],
    [directions[6], /cataly|enzyme|transferase|synthase|phosphatase|酶|催化/i],
    [directions[7], /alphafold|machine learning|deep learning|ai[- ]guided|人工智能/i]
  ];
  const stopWords = new Set(('also and are based between both cell cells development during effect effects for from function gene genes ' +
    'has have how identification identified into mechanism mechanisms molecular plant plants protein proteins regulation research results reveal ' +
    'reveals role showed shows study studies that the their these this through using was were which with').split(' '));
  const molecularTerms = new Map(molecularAliases.flatMap(group => group.map(term => [normalize(term), group[0]])));

  function deriveLocalSignals(storage) {
    const profile = storageValue(profileKey, storage);
    const feedback = Object.values(isObject(profile?.feedback) ? profile.feedback : {}).filter(entry => entry?.state === 'like');
    const rows = [
      ...list(profile?.seeds), ...feedback,
      ...list(storageValue(papersKey, storage)), ...list(storageValue(readKey, storage)).slice(0, 8)
    ].filter(isObject);
    const recordIds = new Map();
    const parents = rows.map((_, i) => i);
    const collected = {journals: new Map(), directions: new Map(), keywords: new Map()};
    function recordKeys(row) {
      return [
        row.doi && 'doi:' + normalize(row.doi).replace(/^(?:doi:|https?:\/\/(?:dx\.)?doi\.org\/)\s*/, ''),
        row.pmid && 'pmid:' + row.pmid,
        row.pmcid && 'pmc:' + normalize(row.pmcid),
        row.title && 'title:' + normalize(row.title).replace(/\.$/, ''),
        row.id && 'id:' + (row.source || '') + '/' + row.id
      ].filter(Boolean);
    }
    function representative(id) {
      while (parents[id] !== id) {
        parents[id] = parents[parents[id]];
        id = parents[id];
      }
      return id;
    }
    // Join duplicate records before counting. A later copy can link a PMID-only row to a DOI-only row.
    for (const [i, row] of rows.entries()) {
      for (const key of recordKeys(row)) {
        if (recordIds.has(key)) parents[representative(i)] = representative(recordIds.get(key));
        recordIds.set(key, i);
      }
    }
    function count(field, label, record, explicit = true) {
      if (typeof label !== 'string' || !label.trim()) return;
      const key = field === 'journals' ? journalKey(label) : normalize(label);
      const data = collected[field].get(key) || {label, papers: new Set(), explicit: false};
      data.papers.add(record);
      data.explicit ||= explicit;
      collected[field].set(key, data);
    }
    for (const [i, row] of rows.entries()) {
      const record = representative(i);

      const journal = cleanJournal(row.journal || row.journalTitle || row.journalInfo?.journal?.title);
      count('journals', journalNames.get(journalKey(journal)) || journal, record);
      const terms = [...list(row.keywords), ...list(row.tags)].filter(value => typeof value === 'string');
      const title = String(row.title || '').slice(0, 1000);
      const text = cleanText([title, String(row.abstractText || '').slice(0, 3000), ...terms, ...list(row.tokens)].join(' '));
      const known = molecularAliases.filter(group => group.some(alias => matchesAlias(text, alias))).map(group => group[0]);
      const inferred = directionPatterns.filter(([, pattern]) => pattern.test(text)).map(([direction]) => direction);
      const explicit = list(row.directions).filter(direction => directions.includes(direction));
      if (Number.isInteger(row.area) && areaDirections[row.area]) explicit.push(areaDirections[row.area]);
      if (!inferred.length && !explicit.length && plantContext.test(text)) inferred.push(directions[0]);
      for (const direction of [...explicit, ...inferred]) count('directions', direction, record);

      for (const term of [...known, ...terms]) {
        const word = term.trim();
        const family = molecularTerms.get(normalize(word));
        if (family && ambiguousSymbols.test(word.toUpperCase()) && !known.includes(family)) continue;
        count('keywords', family || word, record);
      }
      for (const token of [...(title.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) || []), ...list(row.tokens)]) {
        if (typeof token !== 'string' || !/^[A-Za-z][A-Za-z0-9-]{2,}$/.test(token)) continue;
        const key = normalize(token);
        if (stopWords.has(key) || molecularTerms.has(key) || ambiguousSymbols.test(token.toUpperCase())) continue;
        const isSymbol = /^[A-Z][A-Z0-9-]*\d[A-Z0-9-]*$/.test(token);
        count('keywords', isSymbol ? token : key, record, isSymbol);
      }
    }
    return Object.fromEntries(Object.entries(collected).map(([field, values]) => [field,
      [...values.values()].filter(value => value.explicit || value.papers.size > 1)
        .map(value => ({label: value.label, count: value.papers.size}))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
        .slice(0, field === 'keywords' ? 10 : 8)
    ]));
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
      const key = event.key;
      const updatePrefs = key === prefsKey || key === null;
      const updateFollowing = key === subsKey || key === null;
      if (!updatePrefs && !updateFollowing && ![profileKey, papersKey, readKey].includes(key)) return;
      if (updatePrefs) applyPreferences(cleanPreferences(storageValue(prefsKey)));
      if (updateFollowing) following = cleanFollowing(storageValue(subsKey));
      if (updatePrefs || updateFollowing) notify();
      const root = document.querySelector('#subscriptionsPage');
      if (root && !root.hidden) mount(root);
    });
  }

  const split = value => uniqueStrings(String(value ?? '').split(/[,，;；、\n]/));
  const checks = (name, labels) => '<div class="mp-check-grid">' + labels.map(label =>
    `<label class="mp-check-option"><input type="checkbox" name="${name}" value="${esc(label)}">${esc(label)}</label>`).join('') + '</div>';
  const choice = (type, value, label = value) =>
    `<button type="button" class="mp-tab" data-${type}="${esc(value)}" aria-pressed="false">${esc(label)}</button>`;
  const metadata = entity => [roles[entity.kind], entity.institution, entity.orcid && 'ORCID ' + entity.orcid].filter(Boolean).join(' · ');

  function mount(root) {
    const signals = deriveLocalSignals();
    const signalLabels = {journals: '期刊', directions: '方向', keywords: '关键词'};
    const signalSections = Object.entries(signals).filter(([, values]) => values.length).map(([field, values]) =>
      `<fieldset><legend>${signalLabels[field]}</legend><div class="mp-action-links">${values.map(({label, count}) =>
        `<button type="button" class="mp-text-action" data-adopt="${field}" data-term="${esc(label)}">${esc(label)} · ${count} 篇</button>`).join('')}</div></fieldset>`
    ).join('');

    root.innerHTML = `<div class="mp-subs-page">
      <header class="mp-masthead">
        <div class="mp-mast-left"><h1 class="mp-mast-title">关注与个性化</h1></div>
        <a class="mp-action-outline" href="#portal" data-page="portal">${icon('arrow')}返回首页</a>
      </header>
      <section class="mp-panel-sheet mp-own-lab" aria-labelledby="mpOwnLabTitle">
        <h2 id="mpOwnLabTitle">本课题组单独设置</h2>
        <form id="mpOwnLab" class="mp-form-grid">
          <div class="mp-own-lab-fields">
            ${[['name', '课题组名称'], ['pi', 'PI 姓名'], ['aliases', 'PI 英文名或别名'],
              ['orcid', 'PI ORCID'], ['school', '所属学校或机构']].map(([name, label]) =>
              `<label>${label} <input class="field" name="${name}" maxlength="120"></label>`).join('')}
            <label>首页荐读与快讯新鲜度上限 <select class="field" name="maxDailyAgeDays">
              ${dailyWindows.map(days => `<option value="${days}">${days} 天${days === 14 ? '（默认）' : ''}</option>`).join('')}
            </select></label>
          </div>
          <label class="mp-own-lab-check"><input type="checkbox" name="enabled">启用本课题组追踪</label>
          <label class="mp-own-lab-check"><input type="checkbox" name="separateFromDaily">课题组既有成果在「本课题组与同行动态」独立展示，不混入每日荐读（仅近 7 天新发成果进入早报提醒）</label>
          <div><button type="submit" class="mp-action-solid">保存课题组设置</button></div>
          <p class="mp-stream-count" role="status" data-own-lab-status></p>
        </form>
      </section>
      <div class="mp-subs-grid">
        <section class="mp-panel-sheet" aria-labelledby="mpPrefsTitle">
          <h2 id="mpPrefsTitle">推荐设置</h2>
          <form id="mpPrefs" class="mp-form-grid">
            <label>所属学校 <input class="field" name="school" list="mpSchoolOptions" maxlength="120"></label>
            <datalist id="mpSchoolOptions">${schoolOptions.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>
            <label>关注关键词 <input class="field" name="keywords" placeholder="用逗号分隔"></label>
            <fieldset><legend>关注期刊</legend>
              <input class="field" name="journals" aria-label="自定义关注期刊" placeholder="用逗号分隔">
              <div class="mp-action-links">${recommendedJournals.map(([name]) => choice('journal', name)).join('')}</div>
            </fieldset>
            <fieldset><legend>重点研究方向</legend>
              <div class="mp-action-links">${directionPresets.map(([label], index) => choice('direction-preset', index, label)).join('')}</div>
              ${checks('directions', directions)}
            </fieldset>
            <fieldset><legend>感兴趣的资讯类型</legend>${checks('categories', categories)}</fieldset>
            <fieldset><legend>推荐排序权重</legend>
              <div class="mp-weight-sliders">${weightLabels.map(label =>
                `<label class="mp-weight-row"><span>${label}</span><input name="weight" type="range" min="0" max="100"><output></output></label>`).join('')}</div>
              <button type="button" class="mp-text-action" data-reset-weights>恢复默认权重 (35/20/20/15/10)</button>
            </fieldset>
            <fieldset><legend>来自本机文献库与画像的兴趣线索</legend>
              ${signalSections || '<p class="mp-empty">收藏或阅读论文、添加种子文献或标记感兴趣后，这里会显示可采纳的线索。</p>'}
            </fieldset>
          </form>
          <div class="mp-edition-controls">
            <button type="button" class="mp-action-outline" data-config-export>${icon('download')}导出设置 JSON</button>
            <button type="button" class="mp-action-outline" data-config-import>导入设置 JSON</button>
            <input type="file" accept=".json,application/json" aria-label="选择关注与个性化备份" hidden>
          </div>
          <p class="mp-stream-count" role="status" data-config-status></p>
        </section>
        <section class="mp-panel-sheet" aria-labelledby="mpTrackingTitle">
          <h2 id="mpTrackingTitle">追踪对象</h2>
          <h3 class="mp-sub-meta">推荐关注</h3>
          <div class="mp-sub-list" data-recommended></div>
          <h3 class="mp-sub-meta">添加关注对象</h3>
          <form id="mpAddFollow" class="mp-form-grid">
            <label>类型 <select name="kind" class="field">${Object.entries(roles).map(([kind, label]) =>
              `<option value="${kind}" ${kind === 'lab' ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
            <label>名称 <input class="field" name="name" required maxlength="120"></label>
            <datalist id="mpFollowDirections">${directions.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>
            <fieldset data-researcher-fields><legend>身份核验</legend>
              <div class="mp-form-grid">
                <label>所属机构 <input class="field" name="institution" list="mpSchoolOptions" maxlength="120"></label>
                <label>ORCID <input class="field" name="orcid" placeholder="0000-0000-0000-0000" maxlength="60"></label>
              </div>
            </fieldset>
            <label>别名 <input class="field" name="aliases" placeholder="用逗号分隔"></label>
            <button class="mp-action-solid" type="submit">${icon('plus')}添加关注</button>
          </form>
          <h3 class="mp-sub-meta">已关注</h3>
          <div class="mp-sub-list" data-following></div>
          <details class="mp-aliases" data-identity-check>
            <summary>核对快照中的同名记录</summary>
            <div class="mp-sub-list"></div>
          </details>
          <details class="mp-aliases">
            <summary>检索同义词</summary>
            <form id="mpAddAliases" class="mp-form-grid">
              <label>自定义同义词组 <input class="field" name="terms" required placeholder="至少两个词，用逗号分隔"></label>
              <button type="submit" class="mp-action-outline">添加词组</button>
            </form>
            <div class="mp-sub-list" data-custom-aliases></div>
            <details class="mp-aliases">
              <summary>内置同义词</summary>
              <ul>${builtInAliases.map(group => `<li>${esc(group.join(' ↔ '))}</li>`).join('')}</ul>
            </details>
          </details>
        </section>
      </div>
    </div>`;

    const one = selector => root.querySelector(selector);
    const many = selector => [...root.querySelectorAll(selector)];
    const form = one('#mpPrefs');
    const labForm = one('#mpOwnLab');
    const add = one('#mpAddFollow');
    const aliasForm = one('#mpAddAliases');
    const suggested = one('[data-recommended]');
    const current = one('[data-following]');
    const identityCheck = one('[data-identity-check]');
    const custom = one('[data-custom-aliases]');
    const weights = many('#mpPrefs [name="weight"]');
    const outputs = many('#mpPrefs output');
    const categoryChecks = many('#mpPrefs [name="categories"]');
    const directionChecks = many('#mpPrefs [name="directions"]');
    const formatter = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 1});
    const isSelected = (field, label) => {
      const keyOf = field === 'journals' ? journalKey : normalize;
      return prefs[field].some(term => keyOf(term) === keyOf(label));
    };

    function refreshControls() {
      normalizedWeights(prefs.weights).forEach((weight, i) => { outputs[i].value = formatter.format(weight); });
      for (const control of many('[data-journal]')) {
        control.setAttribute('aria-pressed', isSelected('journals', control.dataset.journal));
      }
      for (const control of many('[data-direction-preset]')) {
        const selected = directionPresets[control.dataset.directionPreset][1];
        control.setAttribute('aria-pressed', selected.length === prefs.directions.length &&
          selected.every(direction => prefs.directions.includes(direction)));
      }
      for (const control of many('[data-adopt]')) {
        const selected = isSelected(control.dataset.adopt, control.dataset.term);
        control.setAttribute('aria-pressed', selected);
        control.disabled = selected;
      }
    }
    function syncForm() {
      for (const [name, value] of Object.entries(prefs.ownLab)) {
        const input = labForm.elements.namedItem(name);
        if (input.type === 'checkbox') input.checked = value;
        else input.value = value;
      }
      form.elements.school.value = prefs.school;
      form.elements.keywords.value = prefs.keywords.join('，');
      form.elements.journals.value = prefs.journals.join('，');
      categoryChecks.forEach(input => { input.checked = prefs.categories.includes(input.value); });
      directionChecks.forEach(input => { input.checked = prefs.directions.includes(input.value); });
      weights.forEach((input, i) => { input.value = prefs.weights[i]; });
      refreshControls();
    }
    function updateForm() {
      const data = new FormData(form);
      setPreferences({
        school: data.get('school'), keywords: split(data.get('keywords')), journals: split(data.get('journals')),
        directions: data.getAll('directions'), categories: data.getAll('categories'), weights: data.getAll('weight')
      });
      refreshControls();
    }
    function updateResearcherFields() {
      const kind = add.elements.kind.value;
      const researcher = kind === 'person' || kind === 'lab';
      one('[data-researcher-fields]').hidden = !researcher;
      add.elements.institution.disabled = !researcher;
      add.elements.orcid.disabled = !researcher;
      add.elements.name.setAttribute('list', kind === 'direction' ? 'mpFollowDirections' : '');
    }
    function renderIdentityCheck() {
      if (!identityCheck.open) return;
      const researchers = following.filter(entity => entity.kind === 'person' || entity.kind === 'lab');
      const items = typeof PlantNews === 'undefined' ? [] : [...PlantNews.catalog().items.values()];
      const candidates = [];
      for (const item of items) {
        for (const entity of researchers) {
          const result = inspectIdentityMatch(entity, item.identities, item.search || item.title);
          if (result.status === 'ambiguous') candidates.push({item, entity, label: result.label});
          if (candidates.length === 8) break;
        }
        if (candidates.length === 8) break;
      }
      identityCheck.querySelector('.mp-sub-list').innerHTML = candidates.map(({item, entity, label}) =>
        `<article class="mp-sub-row"><div><strong>${esc(entity.name)}</strong>
          <div class="mp-sub-meta is-unverified mp-status-text">${esc(label)}</div>
          <button type="button" class="mp-cluster-item" data-mp-detail="${esc(item.id)}">${esc(item.title)}</button></div></article>`
      ).join('') || '<p class="mp-empty">当前快照暂无需要核对的同名记录。</p>';
    }
    function recommendedFollow(entity) {
      return following.find(item => entityKey(item) === entityKey(entity) ||
        (entity.kind === 'institution' && item.kind === entity.kind &&
          sameInstitution(item.name, entity.name) && sameInstitution(entity.name, item.name)));
    }
    function syncFollowing() {
      suggested.innerHTML = recommendations.map((entity, index) => {
        const selected = !!recommendedFollow(entity);
        return `<article class="mp-sub-row"><div><strong>${esc(entity.name)}</strong><div class="mp-sub-meta">${esc(metadata(entity))}</div></div>
          <button type="button" class="mp-text-action" data-recommend-follow="${index}" aria-pressed="${selected}"
            aria-label="${selected ? '取消关注' : '关注'} ${esc(entity.name)}">${selected ? '已关注' : '关注'}</button></article>`;
      }).join('');
      current.innerHTML = following.map(entity =>
        `<article class="mp-sub-row"><div><strong>${esc(entity.name)}</strong><div class="mp-sub-meta">${esc(metadata(entity))}</div></div>
          <button type="button" class="mp-text-action" data-remove-follow="${esc(entityKey(entity))}"
            aria-label="取消关注 ${esc(entity.name)}">取消关注</button></article>`
      ).join('') || '<p class="mp-empty">暂未添加关注对象。</p>';
      renderIdentityCheck();
    }
    function syncAliases() {
      custom.innerHTML = prefs.customAliases.map((group, index) =>
        `<div class="mp-sub-row"><span>${esc(group.join(' ↔ '))}</span>
          <button type="button" class="mp-text-action" data-remove-alias="${index}" aria-label="移除词组 ${esc(group.join('、'))}">移除</button></div>`
      ).join('');
    }

    const labOrcid = labForm.elements.namedItem('orcid');
    labOrcid.oninput = () => labOrcid.setCustomValidity('');
    labForm.onsubmit = event => {
      event.preventDefault();
      const data = new FormData(labForm);
      if (!setOwnLab({...Object.fromEntries(data), enabled: data.has('enabled'),
        separateFromDaily: data.has('separateFromDaily')})) {
        labOrcid.setCustomValidity('请输入校验有效的 ORCID');
        labOrcid.reportValidity();
        return;
      }
      syncForm();
      one('[data-own-lab-status]').textContent = '已保存课题组设置';
    };
    form.oninput = updateForm;
    form.onsubmit = event => { event.preventDefault(); updateForm(); };
    form.onclick = event => {
      const control = event.target.closest('[data-journal], [data-direction-preset], [data-reset-weights], [data-adopt]');
      if (!control) return;
      const {journal, directionPreset, adopt, term} = control.dataset;
      if (journal !== undefined) {
        const journals = isSelected('journals', journal) ?
          prefs.journals.filter(value => journalKey(value) !== journalKey(journal)) : [...prefs.journals, journal];
        setPreferences({journals});
      } else if (directionPreset !== undefined) {
        setPreferences({directions: directionPresets[directionPreset][1]});
      } else if (adopt !== undefined) {
        const selected = prefs[adopt];
        if (selected.length >= maxTerms) toast('这组设置已达到 50 项');
        else if (!isSelected(adopt, term)) setPreferences({[adopt]: [...selected, term]});
      } else {
        setPreferences({weights: defaultWeights});
      }
      syncForm();
    };

    add.elements.kind.onchange = updateResearcherFields;
    add.elements.orcid.oninput = () => add.elements.orcid.setCustomValidity('');
    add.onsubmit = event => {
      event.preventDefault();
      const value = Object.fromEntries(new FormData(add));
      if (orcid(value.orcid) && !validOrcid(value.orcid)) {
        add.elements.orcid.setCustomValidity('请输入校验有效的 ORCID');
        add.elements.orcid.reportValidity();
        return;
      }
      if (!value.name.trim()) { toast('请填写关注对象的名称'); return; }
      if (!addFollow({...value, aliases: split(value.aliases)})) {
        toast(following.length >= maxFollows ? '最多可关注 75 项' : '已关注该对象');
        return;
      }
      add.reset();
      updateResearcherFields();
      syncFollowing();
      add.elements.name.focus();
    };
    suggested.onclick = event => {
      const button = event.target.closest('[data-recommend-follow]');
      if (!button) return;
      const index = button.dataset.recommendFollow;
      const entity = recommendations[index];
      const existing = recommendedFollow(entity);
      if (existing) removeFollow(entityKey(existing));
      else if (!addFollow(entity)) { toast('最多可关注 75 项'); return; }
      syncFollowing();
      suggested.querySelector('[data-recommend-follow="' + index + '"]').focus();
    };
    current.onclick = event => {
      const button = event.target.closest('[data-remove-follow]');
      if (button && removeFollow(button.dataset.removeFollow)) {
        syncFollowing();
        (current.querySelector('[data-remove-follow]') || add.elements.name).focus();
      }
    };
    identityCheck.ontoggle = renderIdentityCheck;

    aliasForm.elements.terms.oninput = () => aliasForm.elements.terms.setCustomValidity('');
    aliasForm.onsubmit = event => {
      event.preventDefault();
      const input = aliasForm.elements.terms;
      const group = split(input.value);
      if (group.length < 2) {
        input.setCustomValidity('请输入至少两个不同的同义词');
        input.reportValidity();
        return;
      }
      if (aliases.some(terms => aliasKey(terms) === aliasKey(group))) { toast('这组同义词已存在'); return; }
      if (prefs.customAliases.length >= maxTerms) { toast('最多可添加 50 组自定义同义词'); return; }
      setPreferences({customAliases: [...prefs.customAliases, group]});
      aliasForm.reset();
      syncAliases();
    };
    custom.onclick = event => {
      const button = event.target.closest('[data-remove-alias]');
      if (!button) return;
      setPreferences({customAliases: prefs.customAliases.filter((_, i) => i !== Number(button.dataset.removeAlias))});
      syncAliases();
      aliasForm.elements.terms.focus();
    };

    const fileInput = one('input[type="file"]');
    const importButton = one('[data-config-import]');
    const status = one('[data-config-status]');
    one('[data-config-export]').onclick = () => {
      frontier.downloadText('PlantKit-关注与个性化.json', exportConfiguration(), 'application/json;charset=utf-8');
    };
    importButton.onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      importButton.disabled = true;
      try {
        if (file.size > maxBackupSize) throw new Error('请选择 5 MB 以内的设置备份');
        const text = await file.text();
        if (!fileInput.isConnected) return;
        importConfiguration(text);
        syncForm();
        syncFollowing();
        syncAliases();
        status.textContent = '已导入关注与个性化设置';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        importButton.disabled = false;
      }
    };

    syncForm();
    updateResearcherFields();
    syncFollowing();
    syncAliases();
  }

  globalThis.PlantSubscriptions = {
    directions, categories, roles, recommendations,
    get aliases() { return aliases; },
    matches, validOrcid, matchEntity, inspectIdentityMatch, entityKey, journalKey, normalizedWeights,
    preferences: () => prefs, following: () => following, mount,
    setPreferences, ownLab, setOwnLab, matchOwnLab, addFollow, removeFollow, deriveLocalSignals, exportConfiguration, importConfiguration
  };
})();
