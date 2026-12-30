import {createHash, randomUUID} from 'node:crypto';
import {readFile, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import '../../calendar.js';
import '../../subscriptions.js';
import {buildTopicClusters, inputRecords, linkRecords} from './cluster.mjs';
import {
  createCodexProvider, createOpenAIProvider, evidenceFor, hasChinese, hasSecret,
  modelId, PROMPT_VERSION, publicUrl, redact, validateDigest, withTimeout
} from './provider.mjs';

const calendar = globalThis.PlantCalendar;
const subscriptions = globalThis.PlantSubscriptions;
const list = value => Array.isArray(value) ? value : [];
const unique = values => [...new Set(values.filter(Boolean))];
const days = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'});
const dayOf = value => days.format(new Date(value));
const dayMs = 86_400_000;
const ageOn = (row, date) => row.date ? (Date.parse(date) - Date.parse(row.date.slice(0, 10))) / dayMs : Infinity;
export const DEFAULT_WEIGHTS = Object.freeze({
  directionRelevance: 0.35, recency: 0.20, followedPeers: 0.20,
  sourceReliability: 0.15, novelty: 0.10
});
export const DEFAULT_EXPLORE_RATIO = 0.2;
const defaultDirections = ['生物固氮', '植物信号传递', '酶学与作用机制'];
const directionAliases = {
  胞外信号感知与传递: '植物信号传递', 酶的结构与作用机制: '酶学与作用机制'
};
const reliability = {
  正式发表: 0.95, 实验结构: 0.95, 待发表结构: 0.88, 数据库公告: 0.94,
  机构新闻: 0.75, 学会公告: 0.78, 科研通知: 0.77, 编辑评论: 0.68,
  预测模型: 0.72, 软件更新: 0.85, 预印本: 0.58, 发表状态待核对: 0.35,
  期刊更正: 0.91, 撤稿: 0.91, 关注声明: 0.88
};

function publicData(value, key) {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value) && (!publicUrl(value) || key && value.includes(key))) return '';
    return redact(value, key);
  }
  if (Array.isArray(value)) return value.map(item => publicData(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([name]) =>
      !/^(?:note|notes|savedAt|reader|api[_-]?key|authorization|password|credentials|token|access_token|refresh_token|__proto__)$/i.test(name) &&
      !hasSecret(name) && !(key && name.includes(key))).map(([name, item]) => [name, publicData(item, key)]));
  }
  return value;
}

function weightsOf(config) {
  const weights = Object.fromEntries(Object.entries(DEFAULT_WEIGHTS).map(([name, initial]) => {
    const value = config?.[name] ?? initial;
    if (!Number.isFinite(value) || value < 0) throw new Error('推荐权重必须为有限的非负数。');
    return [name, value];
  }));
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  if (!total || !Number.isFinite(total)) throw new Error('至少需要一项有效推荐权重。');
  if (Math.abs(total - 1) < Number.EPSILON * 2) return weights;
  return Object.fromEntries(Object.entries(weights).map(([name, value]) => [name, value / total]));
}

function editorialFor(row, existing, papers) {
  const editorial = row.kind === 'paper' ? existing.papers?.[row.sourceKey] :
    row.kind === 'structure' ? existing.structures?.[row.code] : undefined;
  const candidate = row.kind === 'paper' && papers[row.sourceKey];
  const sourceAbstract = row.origins.map(origin => origin.abstractText).filter(Boolean);
  const exact = candidate?.abstractHash ?
    sourceAbstract.some(value => createHash('sha256').update(value).digest('hex') === candidate.abstractHash) :
    candidate && (!candidate.title || candidate.title === row.title);
  const paper = exact ? candidate : undefined;
  const digest = Object.fromEntries(Object.entries({
    title: editorial?.title || paper?.titleZh,
    summary: editorial?.summary || paper?.oneLiner || paper?.keyFindings,
    why: editorial?.why || paper?.whyWatch,
    limits: paper?.limitations
  }).filter(([, value]) => typeof value === 'string' && hasChinese(value)));
  return {
    ...row, editorial: Object.keys(digest).length ? digest : undefined,
    directions: unique([...row.directions, ...list(editorial?.directions), paper?.area]),
    identities: [...row.identities, ...list(editorial?.identities).filter(person => person && typeof person === 'object')],
    affiliation: row.affiliation || editorial?.affiliation
  };
}

const directionKey = value => String(directionAliases[value] || value).normalize('NFKC').trim().toLowerCase();
function personaOf(persona) {
  const directions = persona.directions ?? (persona.direction ? [persona.direction] : defaultDirections);
  return {
    directions: list(directions).map(directionKey).filter(Boolean),
    separateOwnLab: persona.separateOwnLab !== false,
    keywords: list(persona.keywords).filter(value => typeof value === 'string' && value.trim()),
    peers: [...list(persona.followedPeers ?? persona.followed ?? persona.following),
      ...list(persona.followedAuthors), ...list(persona.followedLabs)]
  };
}

function scoreRecord(row, persona, weights, editionDate, frequencies) {
  const title = row.title;
  const document = [title, row.abstractText, row.summary, row.editorial?.summary].filter(Boolean).join(' ');
  const directions = row.directions.map(directionKey);
  const matching = persona.directions.filter(direction => directions.includes(direction) || subscriptions.matches(document, direction));
  const keywords = persona.keywords.filter(word => subscriptions.matches(document, word));
  const directionRelevance = matching.length || keywords.length ? Math.min(1, 0.83 + 0.06 * (matching.length + keywords.length)) : 0;
  const identities = [...row.identities, ...[row.affiliation, row.kind === 'news' && row.source].filter(Boolean).map(institution => ({institution}))];
  const peers = [row.authorString, row.correspondingAuthor, row.affiliation,
    ...identities.flatMap(person => [person.name, person.institution, person.orcid])].filter(Boolean).join(' ');
  const followedPeers = persona.peers.some(peer => {
    if (typeof peer === 'string') return subscriptions.matches(peers, peer);
    if (!peer || typeof peer !== 'object') return false;
    if (peer.orcid || peer.institution && peer.name || peer.kind === 'institution') {
      return Boolean(subscriptions.matchEntity(peer, identities));
    }
    return Boolean(peer.name && subscriptions.matches(peers, peer.name));
  }) ? 1 : 0;
  const age = ageOn(row, editionDate);
  const recency = row.kind === 'calendar' ? 1 / (1 + Math.abs(age) / 7) :
    age <= 1 ? 1 : age <= 3 ? 0.9 : age <= 7 ? 0.65 : age <= 14 ? 0.28 : 0;
  const special = row.evidence === 'exp' || (['tool', 'news'].includes(row.kind) && Boolean(row.version));
  const common = row.directions.length ? Math.min(...row.directions.map(direction => frequencies.get(direction))) : 1;
  const distinct = common <= 1 ? 1 : 1 / Math.sqrt(common);
  const novelty = Math.min(1, (special ? 0.6 : 0.25) + 0.3 * distinct + 0.1 * recency);
  const factors = {directionRelevance, recency, followedPeers,
    sourceReliability: reliability[row.status] ?? (row.kind === 'calendar' ? 0.75 : 0.5), novelty};
  const score = Object.entries(weights).reduce((sum, [key, weight]) => sum + weight * factors[key], 0);
  return {...row, score, factors, matchedDirections: matching, matchedKeywords: keywords, explore: false};
}

function compareRank(a, b) {
  return b.score - a.score || (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id);
}

function selectItems(rows, limit, ratio, persona) {
  const exploration = persona.directions.length || persona.keywords.length ? Math.round(limit * ratio) : 0;
  const core = [], outside = [];
  for (const row of rows) (row.factors.directionRelevance > 0 ? core : outside).push(row);
  const reserved = Math.min(exploration, outside.length);
  return [...core.slice(0, limit - reserved),
    ...outside.slice(0, Math.max(reserved, limit - core.length)).map(row => ({...row, explore: true}))].sort(compareRank);
}

const statusGuide = {
  预印本: '后续发表及同行评审情况待核实。',
  正式发表: '可对照原论文确认方法、对照与结论适用范围。',
  机构新闻: '可沿发布方提供的线索查找论文和原始数据。',
  数据库公告: '关注条目收录、字段定义和版本变动。',
  编辑评论: '可对照原论文检视评论涉及的证据和论点。',
  实验结构: '可核对实验方法、构建体、配体和结构坐标。',
  待发表结构: '数据库已列出实验结构，关联论文的发表情况待核实。',
  预测模型: '可用于提出结构假设，模型所示相互作用与功能待实验核实。',
  软件更新: '可核对发布说明、兼容性与现有流程的迁移成本。'
};

function sourceExcerpt(value) {
  const sentences = value.match(/[^。！？!?]+?(?:[。！？!?]+|\.(?=\s+[A-Z]|$)|$)/gu) || [value];
  const findings = sentences.filter(sentence => /(?:\b(?:we (?:show|find|found|report|identify|identified|demonstrate)|reveals?|results? show)\b|结果(?:表明|显示)|研究(?:发现|表明))/i.test(sentence));
  const first = (findings[0] || sentences[0] || '').trim();
  return first.length > 270 ? first.slice(0, 267).replace(/\s+\S*$/, '') + '…' : first;
}

function ruleDigest(row, evidence) {
  const title = row.editorial?.title || (hasChinese(row.title) ? row.title :
    `${row.status} · ${row.directions[0] || '科研资讯'}｜${row.title}`);
  const excerpt = sourceExcerpt(row.editorial?.summary || row.summary || row.abstractText || '');
  const line = excerpt ? hasChinese(excerpt) ? excerpt :
    `${evidence.analysisScope === '基于公开公告' ? '公告' : '原始资料'}要点（原文）｜${excerpt}` :
    row.evidence === 'exp' && row.code ? `数据库收录 ${row.code}，实验方法${row.method ? '为 ' + row.method : '待核实'}${row.resolution ? `，分辨率为 ${row.resolution} Å` : ''}。` :
      row.evidence === 'pred' && row.code ? `预测模型编号 ${row.code}，置信度与具体构象待核实。` :
        '来源仅提供题录，研究结果与证据细节待核实。';
  const caution = evidence.needsReview ? '先核对记录。更正、撤稿或关注声明涉及的结论待核实。' :
    row.editorial?.limits || statusGuide[row.status] || '可查阅来源核实细节。';
  const match = [...row.matchedDirections, ...row.matchedKeywords].map(term =>
    row.directions.find(direction => directionKey(direction) === term) || term);
  const why = evidence.needsReview ? '先核对记录。' : row.editorial?.why || row.impact ||
    (match.length ? `与${match.join('、')}方向相关。` : row.explore ? '作为跨方向阅读，可和本方向的研究问题或方法对照。' :
      statusGuide[row.status] || '便于追踪来源及后续更新。');
  return {title, summary: [line, caution === line ? '来源记录可用于进一步核实。' : caution].join('\n'), why};
}

function bindDigest(digest, evidence, model = '') {
  const {contentHash, sourceIds, promptVersion, analysisScope, needsReview} = evidence;
  const why = needsReview && !digest.why.includes('先核对记录') ? digest.why + ' 先核对记录。' : digest.why;
  const lines = digest.summary.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const summary = lines.length === 1 ? lines[0] + '\n证据范围以所列来源记录为准。' :
    [...lines.slice(0, 2), lines.slice(2).join(' ')].filter(Boolean).join('\n');
  return {...digest, summary, why, contentHash, sourceIds, promptVersion, analysisScope,
    mode: model ? 'b' : 'a', ...(model && {model})};
}

function fromCache(entry, evidence, key) {
  if (!entry || !modelId(entry.model) || entry.contentHash !== evidence.contentHash ||
    entry.promptVersion !== evidence.promptVersion || entry.analysisScope !== evidence.analysisScope ||
    JSON.stringify(entry.sourceIds) !== JSON.stringify(evidence.sourceIds)) return null;
  try { return validateDigest(entry.digest, evidence, {key}); }
  catch { return null; }
}

async function enrich(jobs, provider, cache, key) {
  let failed = 0, reused = 0, generated = 0;
  const model = modelId(provider?.model);
  const requests = [];
  for (const job of jobs) {
    const previous = cache.get(job.id);
    const digest = fromCache(previous, job.evidence, key);
    if (digest && (!model || previous.model === model)) {
      job.result = bindDigest(digest, job.evidence, previous.model);
      reused++;
    } else {
      if (!digest && previous?.contentHash === job.evidence.contentHash && previous.promptVersion === job.evidence.promptVersion) {
        cache.delete(job.id);
      }
      if (provider) requests.push(job);
    }
  }
  for (let start = 0; start < requests.length; start += 3) {
    await Promise.all(requests.slice(start, start + 3).map(async job => {
      try {
        const output = await withTimeout(signal => provider.generate({kind: job.kind, evidence: job.evidence, signal}),
          provider.timeoutMs ?? 45_000);
        const digest = validateDigest(output, job.evidence, {key});
        job.result = bindDigest(digest, job.evidence, model);
        const {contentHash, sourceIds, promptVersion, analysisScope} = job.evidence;
        cache.set(job.id, {contentHash, sourceIds, promptVersion, analysisScope, model, digest});
        generated++;
      } catch { failed++; }
    }));
  }
  return {failed, reused, generated};
}

function briefingSections(items, clusters, date) {
  return {
    date, title: date + ' 植研集科研早报',
    summary: items.length ? `本期选入 ${items.length} 条资讯，其中 ${items.filter(item => item.explore).length} 条为跨方向阅读。` :
      '本期来源中暂无可选条目。',
    itemIds: items.map(item => item.id),
    topicIds: clusters.map(topic => topic.id),
    sections: [
      {id: 'recommended', title: '重点阅读', itemIds: items.filter(item => !item.explore).map(item => item.id)},
      {id: 'explore', title: '跨方向阅读', itemIds: items.filter(item => item.explore).map(item => item.id)},
      {id: 'topics', title: '专题解读', topicIds: clusters.map(topic => topic.id)}
    ]
  };
}

function sourceRecord(row) {
  const {id, kind, title, status, source, sourceIds, date, url, doi, pmid, code, evidence, method, resolution, version, related} = row;
  return {id, kind, title, status, source, sourceIds, date, url, doi, pmid, code, evidence, method, resolution, version,
    ...(row.event && {event: row.event}),
    ...Object.fromEntries(['dateKind', 'firstPublicationDate', 'electronicPublicationDate', 'firstIndexDate']
      .filter(key => row[key]).map(key => [key, row[key]])),
    ...(related.length && {related}),
    ...(row.origins.length > 1 && {origins: row.origins.map(({id, source, sourceIds, status, date, url}) =>
      ({id, source, sourceIds, status, date, url}))})};
}

export async function runNewsAgent({
  discovery, newsSnapshot, existingDigests = {}, paperDigests = {}, persona = {}, weights,
  mode = 'auto', provider, limit = 12, now = Date.now(), exploreRatio = persona?.exploreRatio ?? weights?.exploreRatio ?? DEFAULT_EXPLORE_RATIO,
  env = process.env, codex = false
} = {}) {
  if (!['auto', 'a', 'b'].includes(mode)) throw new Error('请选择 auto、a 或 b 模式。');
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('推荐条数必须为正整数。');
  if (!Number.isFinite(exploreRatio) || exploreRatio < 0.15 || exploreRatio > 0.20) throw new Error('探索比例必须在 0.15 至 0.20 之间。');
  if (!Number.isFinite(new Date(now).getTime())) throw new Error('早报日期无效。');
  const key = env.OPENAI_API_KEY || '';
  const configured = Boolean(codex || provider || env.OPENAI_API_KEY && env.OPENAI_MODEL);
  const modeB = mode === 'b' || mode === 'auto' && configured;
  let providerFailed = 0;
  if (modeB) {
    try {
      provider ??= codex ? createCodexProvider({env}) : createOpenAIProvider({env});
      const name = modelId(provider.model);
      if (!name || key && name.includes(key) || typeof provider.generate !== 'function') throw new Error('模型配置无效。');
    } catch {
      provider = undefined;
      providerFailed++;
    }
  }
  const existing = publicData(existingDigests, key) || {};
  const papers = publicData(paperDigests, key) || {};
  const date = dayOf(now);
  const preferences = personaOf(persona || {});
  const rankingWeights = weightsOf(weights);
  const publicDiscovery = publicData(discovery, key);
  const publicSnapshot = publicData(newsSnapshot, key);
  // inputRecords merges discovery and snapshot aliases before ranking.
  const labOnly = rows => list(rows).filter(row => row?.lab === true);
  const labRows = inputRecords(labOnly(Array.isArray(publicDiscovery) ? publicDiscovery : publicDiscovery?.rows), {
    papers: labOnly(publicSnapshot?.papers),
    items: labOnly(Array.isArray(publicSnapshot) ? publicSnapshot : publicSnapshot?.items || publicSnapshot?.records)
  }).filter(row => row.kind === 'paper');
  const paperKeys = row => unique([row.doi && 'doi:' + row.doi, row.pmid && 'pmid:' + row.pmid,
    ...row.origins.map(origin => 'id:' + origin.id)]);
  const labKeys = new Set(labRows.flatMap(paperKeys));
  const eligible = inputRecords(publicDiscovery, publicSnapshot).map(row => editorialFor(row, existing, papers));
  const linked = linkRecords(eligible);
  const frequencies = new Map();
  for (const row of linked) for (const direction of row.directions) frequencies.set(direction, (frequencies.get(direction) || 0) + 1);
  const nowMs = new Date(now).getTime();
  const isExpiredCalendar = row => row.kind === 'calendar' &&
    (row.event ? calendar.expired(row.event, nowMs) : Boolean(row.date && row.date.slice(0, 10) < date));
  const ranked = linked.filter(row => !isExpiredCalendar(row) && (!row.date || row.date.slice(0, 10) <= date || row.kind === 'calendar'))
    .map(row => scoreRecord(row, preferences, rankingWeights, date, frequencies)).sort(compareRank);
  const fresh = [], recent = [];
  for (const row of ranked) {
    const age = ageOn(row, date);
    if (row.kind === 'calendar' || age <= 7) fresh.push(row);
    else if (age <= 14 && !(preferences.separateOwnLab && row.kind === 'paper' && paperKeys(row).some(key => labKeys.has(key)))) {
      recent.push(row);
    }
  }
  const selected = selectItems(fresh, Math.min(limit, fresh.length), exploreRatio, preferences);
  const remaining = Math.min(limit - selected.length, recent.length);
  selected.push(...selectItems(recent, remaining, exploreRatio, preferences));
  const clusters = buildTopicClusters(linked, {linked: true, existingDigests: existing});
  const byId = new Map(linked.map(row => [row.id, row]));
  const clusterJobs = clusters.map(cluster => ({
    id: cluster.id, kind: 'topic', curated: cluster.curated,
    cluster, evidence: evidenceFor(cluster.recordIds.map(id => byId.get(id)))
  }));
  const jobs = selected.map(row => {
    const publication = byId.get(row.publishedVersion);
    const sources = publication && (!publication.date || publication.date <= date) ? [row, publication] : [row];
    return {id: row.id, kind: 'item', row, evidence: evidenceFor(sources)};
  });
  const cache = new Map(Object.entries(existing.agentCache || {}).filter(([, entry]) =>
    modelId(entry?.model) && entry.promptVersion === PROMPT_VERSION && /^[a-f\d]{64}$/.test(entry.contentHash || '') &&
    !JSON.stringify(entry).includes('[已脱敏]')));
  let modelStats = {failed: providerFailed, reused: 0, generated: 0};
  if (modeB) {
    const main = jobs.filter(job => job.evidence.analysisScope !== '规则与题录' && !job.evidence.needsReview).slice(0, 12);
    const topics = clusterJobs.filter(job => !job.curated && !job.evidence.needsReview && job.evidence.analysisScope !== '规则与题录')
      .sort((a, b) => Number(b.cluster.recordIds.some(id => selected.some(row => row.id === id))) -
        Number(a.cluster.recordIds.some(id => selected.some(row => row.id === id))));
    const targets = [...main, ...topics.slice(0, 4)];
    const stats = await enrich(targets, provider, cache, key);
    modelStats = {...stats, failed: stats.failed + providerFailed};
  }
  const items = jobs.map(job => {
    const {row, evidence} = job;
    const digest = job.result || bindDigest(ruleDigest(row, evidence), evidence);
    const verification = unique([!row.url && '来源链接待核实', !row.date && '日期待核实',
      (!row.abstractText && !row.summary && !row.editorial?.summary) && '证据细节待核实',
      row.status === '预印本' && !evidence.records.some(record => record.id === row.publishedVersion) && '预印本发表情况待核实',
      evidence.needsReview && '先核对记录']);
    return {...sourceRecord(row), directions: row.directions, category: row.category, score: row.score,
      factors: row.factors, explore: row.explore, matchedDirections: row.matchedDirections,
      title: digest.title, originalTitle: row.title, sourceSummary: row.summary,
      ...digest, sourceRecordIds: digest.sourceIds, collectorIds: row.sourceIds, verification};
  });
  const topics = clusterJobs.map(({cluster, evidence, result}) => {
    const wording = {title: cluster.title, summary: cluster.summary, why: cluster.why};
    const digest = result || bindDigest(wording, evidence);
    return {...cluster, ...digest, ...(cluster.curated && {...wording, mode: 'curated'})};
  });
  const selectedIds = new Set(selected.map(row => row.id));
  const selectedTopics = topics.filter(topic => topic.recordIds.some(id => selectedIds.has(id)))
    .map(topic => ({topic, latest: topic.recordIds.map(id => byId.get(id)?.date || '').sort().at(-1) || ''}))
    .sort((a, b) => b.latest.localeCompare(a.latest)).map(({topic}) => topic);
  const result = {
    clusters: topics, papers: existing.papers || {}, structures: existing.structures || {}, projections: existing.projections || {},
    items, records: linked.map(sourceRecord), briefing: briefingSections(items, selectedTopics, date),
    mode: modeB ? 'b' : 'a', weights: rankingWeights, exploreRatio, modelStats,
    agentCache: Object.fromEntries(cache)
  };
  return publicData(result, key);
}

const root = fileURLToPath(new URL('../../', import.meta.url));

function dailyPackage(result) {
  const byId = new Map(result.records.map(record => [record.id, record]));
  const used = new Set([...result.briefing.itemIds, ...result.clusters.flatMap(topic => topic.recordIds)]);
  for (const id of used) for (const ref of byId.get(id)?.related || []) used.add(ref);
  // The source catalog already exists in the two inputs. Bundle the records needed to resolve the edition.
  const records = [...used].flatMap(id => {
    const row = byId.get(id);
    if (!row) return [];
    const {sourceIds, method, resolution, origins, version, ...reference} = row;
    return [reference];
  });
  const items = result.items.map(({origins, sourceSummary, sourceRecordIds, ...item}) => item);
  return {...result, items, records};
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

async function cli() {
  const {values} = parseArgs({options: {
    'dry-run': {type: 'boolean'}, limit: {type: 'string'}, mode: {type: 'string'},
    codex: {type: 'boolean'}, out: {type: 'string'}
  }});
  const output = values.out ? resolve(values.out) : join(root, 'data', 'news-digests.json');
  const [discovery, newsSnapshot, baseline, previous, paperDigests] = await Promise.all([
    readJson(join(root, 'data', 'discovery.json')), readJson(join(root, 'data', 'news-snapshot.json')),
    readJson(join(root, 'data', 'news-digests.json'), {}), readJson(output, {}),
    readJson(join(root, 'data', 'digests.json'), {})
  ]);
  const existingDigests = {...baseline, ...previous};
  const result = dailyPackage(await runNewsAgent({discovery, newsSnapshot, existingDigests, paperDigests,
    limit: values.limit === undefined ? undefined : Number(values.limit), mode: values.mode, codex: values.codex}));
  if (!values['dry-run']) {
    const temp = join(dirname(output), '.plantkit-news-' + randomUUID() + '.tmp');
    try {
      await writeFile(temp, JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
      await rename(temp, output);
    } finally { await rm(temp, {force: true}); }
  }
  console.log(JSON.stringify({date: result.briefing.date, mode: result.mode, items: result.items.length,
    clusters: result.clusters.length, ...result.modelStats, bytes: Buffer.byteLength(JSON.stringify(result)),
    dryRun: Boolean(values['dry-run'])}));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await cli().catch(() => {
    console.error('科研早报生成失败，请检查参数、输入快照或输出路径。');
    process.exitCode = 1;
  });
}
