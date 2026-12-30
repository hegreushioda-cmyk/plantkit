import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {DEFAULT_EXPLORE_RATIO, DEFAULT_WEIGHTS, runNewsAgent} from '../pipeline/news/agent.mjs';
import {buildTopicClusters, inputRecords, linkRecords, urlIdentity} from '../pipeline/news/cluster.mjs';
import {createOpenAIProvider, evidenceFor, PROMPT_VERSION, validateDigest} from '../pipeline/news/provider.mjs';

const now = '2026-12-30T03:00:00Z';
const env = {};
const date = '2026-12-29';
const preprint = {
  id: 'biorxiv:before', doi: '10.1101/2026.12.01.123456',
  title: 'MIK2 receptor binds the SCOOP peptide with BAK1 in Arabidopsis',
  source: 'PPR', journalTitle: 'bioRxiv', flags: ['预印本'], firstPublicationDate: '2026-12-22',
  authorString: 'Lee J, Kim A', abstractText: 'We show that MIK2 binds the SCOOP peptide.',
  url: 'https://www.biorxiv.org/content/10.1101/2026.12.01.123456v1'
};
const paper = {
  id: 'pubmed:after', doi: '10.1234/mik2.2026', pmid: '41000000',
  title: 'The MIK2 receptor binds SCOOP peptide with BAK1 in Arabidopsis',
  source: 'MED', journalTitle: 'Plant Journal', flags: ['正式发表'], firstPublicationDate: date,
  authorString: 'Lee J, Kim A', abstractText: 'We show that peptide binding was measured in vitro.',
  url: 'https://doi.org/10.1234/mik2.2026'
};
const story = {
  id: 'news:university', kind: 'news', status: '机构新闻', title: '高校团队报道 MIK2 小肽识别', date,
  source: '植物研究大学', url: 'https://lab.example.edu/report?id=mik2&utm_source=newsletter',
  summary: '团队公告提到受体与小肽的结合实验（原论文 DOI ' + paper.doi + '）。'
};
const comment = {
  id: 'paper:comment', title: '评论｜小肽信号的解释边界', status: '编辑评论', doi: '10.1234/editorial', date,
  source: 'Plant Journal', summary: '评论讨论了不同实验体系的可比性。', related: [paper.doi]
};
const exp = {
  pdbId: '9aaa', doi: paper.doi, title: 'MIK2–SCOOP 复合物实验结构', method: 'ELECTRON MICROSCOPY',
  resolution: 2.4, releaseDate: date
};
const pred = {
  code: 'AF-Q9TEST-F1', evidence: 'pred', doi: paper.doi, title: 'MIK2 单体预测模型',
  url: 'https://alphafold.ebi.ac.uk/entry/Q9TEST', date, resolution: 1
};
const fragment = {id: 'unknown', kind: 'paper', title: 'An unverified observation', source: 'Repository'};
const correction = {
  id: 'correction', kind: 'paper', title: 'Correction: A plant finding', status: '期刊更正', date,
  source: 'Plant Journal', doi: '10.1234/correction', summary: '期刊修订了图注。'
};
const snapshot = {stories: [story], structures: [exp, pred], items: [comment, fragment, correction]};
const discovery = {rows: [preprint, paper]};
const fakeKey = 'sk-plantkit-fixture-only';
const fakeEnv = {OPENAI_API_KEY: fakeKey, OPENAI_MODEL: 'test-model', OPENAI_BASE_URL: 'https://provider.example.test/v1'};
const valid = {title: '小肽识别的研究线索', summary: '文本涉及植物信号。\n仍需核对原始资料。', why: '可追踪当前的识别证据。'};
const response = digest => ({ok: true, json: async () => ({choices: [{message: {content: JSON.stringify(digest)}}]})});
const run = options => runNewsAgent({now, env, ...options});

test('Mode A is deterministic, makes no model call and preserves evidence categories', async () => {
  let calls = 0;
  const provider = {model: 'test-model', generate() { calls++; throw Error('unexpected'); }};
  const curated = {id: 'topic:mik2', curated: true, short: '小肽信号', title: '人工核验专题', summary: '对照论文与结构。',
    why: '可以对照结构。', papers: [paper.doi], structures: ['9AAA'], stories: [story.id], lead: paper.doi};
  const args = {discovery, newsSnapshot: snapshot, existingDigests: {clusters: [curated]}, mode: 'a', provider, limit: 20};
  const result = await run(args);
  assert.deepEqual(result, await run(args));
  assert.equal(calls, 0);
  assert.equal(result.mode, 'a');
  assert.equal((await run({discovery, newsSnapshot: snapshot})).mode, 'a');
  assert.equal(result.briefing.date, '2026-12-30');
  assert.equal(result.briefing.sections.length, 3);
  const byId = new Map(result.items.map(item => [item.id, item]));
  assert.equal(byId.get(preprint.id).status, '预印本');
  assert.equal(byId.get(paper.id).status, '正式发表');
  assert.equal(byId.get(story.id).status, '机构新闻');
  assert.equal(byId.get(comment.id).status, '编辑评论');
  assert.equal(byId.get('structure:9AAA').evidence, 'exp');
  assert.equal(byId.get('structure:9AAA').status, '实验结构');
  assert.equal(byId.get('structure:AF-Q9TEST-F1').evidence, 'pred');
  assert.equal(byId.get('structure:AF-Q9TEST-F1').status, '预测模型');
  assert.equal(byId.get('structure:AF-Q9TEST-F1').resolution, undefined);
  assert.equal(byId.get(paper.id).analysisScope, '基于摘要');
  assert.equal(byId.get(story.id).analysisScope, '基于公开公告');
  assert.equal(byId.has(fragment.id), false);
  assert.ok(result.records.some(row => row.id === fragment.id));
  assert.match(byId.get(correction.id).why, /先核对记录/);
  for (const item of result.items) {
    assert.match(item.title, /\p{Script=Han}/u);
    assert.ok([2, 3].includes(item.summary.split('\n').length));
    assert.match(item.contentHash, /^[a-f\d]{64}$/);
    assert.equal(item.promptVersion, PROMPT_VERSION);
    assert.deepEqual(item.sourceIds, [item.id]);
  }
  const group = result.clusters.find(cluster => cluster.id === curated.id);
  assert.equal(group.title, curated.title);
  assert.equal(group.summary, curated.summary);
  assert.equal(group.why, curated.why);
  assert.equal(group.lead, curated.lead);
  assert.deepEqual(group.papers, curated.papers);
  assert.deepEqual(group.structures, curated.structures);
  assert.deepEqual(group.stories, curated.stories);
  assert(!group.recordIds.includes('structure:AF-Q9TEST-F1'));
  assert.ok(result.briefing.topicIds.includes(group.id));
});

test('Mode A uses hash-matched paper digests and stops using a stale abstract digest', async () => {
  const abstractHash = createHash('sha256').update(paper.abstractText).digest('hex');
  const paperDigests = {[paper.doi]: {abstractHash, titleZh: '已核验中文题目',
    oneLiner: '已核验的摘要结论。', whyWatch: '可复查实验条件。'}};
  const original = await run({discovery: {rows: [paper]}, paperDigests});
  assert.equal(original.items[0].title, '已核验中文题目');
  const changed = await run({discovery: {rows: [{...paper, abstractText: 'The updated abstract reports no binding.'}]}, paperDigests});
  assert.notEqual(changed.items[0].title, original.items[0].title);
  assert.doesNotMatch(changed.items[0].summary, /已核验的摘要结论/);
});

test('Mode B sends a strict schema, caches records and topics, and invalidates on evidence changes', async () => {
  const requests = [];
  const provider = createOpenAIProvider({env: fakeEnv, transport: async (url, options) => {
    assert.equal(url, 'https://provider.example.test/v1/chat/completions');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + fakeKey);
    const body = JSON.parse(options.body);
    assert.equal(body.response_format.json_schema.strict, true);
    assert.equal(body.response_format.json_schema.schema.additionalProperties, false);
    assert.doesNotMatch(options.body, /sk-plantkit-fixture-only/);
    const request = JSON.parse(body.messages[1].content);
    assert.equal(request.promptVersion, PROMPT_VERSION);
    assert.match(request.contentHash, /^[a-f\d]{64}$/);
    requests.push(request);
    return response(valid);
  }});
  const args = {discovery, newsSnapshot: snapshot, provider, limit: 10};
  const first = await run(args);
  assert.equal(first.mode, 'b');
  assert.ok(requests.some(request => request.kind === 'topic'));
  const firstCount = requests.length;
  assert.equal(first.modelStats.generated, firstCount);
  const firstItem = first.items.find(item => item.id === paper.id);
  assert.equal(firstItem.title, valid.title);
  assert.equal(firstItem.model, fakeEnv.OPENAI_MODEL);
  const cached = await run({...args, existingDigests: first});
  assert.equal(requests.length, firstCount);
  assert.equal(cached.modelStats.reused, firstCount);
  assert.equal(cached.clusters.find(topic => topic.id === 'topic:mik2').mode, 'b');
  assert.deepEqual(cached.agentCache, first.agentCache);
  const changed = await run({...args, existingDigests: cached, discovery: {rows: [
    preprint, {...paper, abstractText: 'We show that the previous peptide binding result changed.'}
  ]}});
  assert.ok(requests.length > firstCount);
  const updated = changed.items.find(item => item.id === paper.id);
  assert.notEqual(updated.contentHash, firstItem.contentHash);
  assert.equal(changed.agentCache[paper.id].contentHash, updated.contentHash);
  assert.equal(requests.filter(request => request.kind === 'item' && request.sourceIds.includes(story.id)).length, 1);
});

test('model output rejects fabricated references, unsupported scoring and unsafe or incomplete text', async t => {
  const cases = [
    ['fabricated URL', {...valid, why: '请看 https://invented.example.test/claim。'}],
    ['invented DOI', {...valid, why: '原文编号 DOI:10.9999/fabricated。'}],
    ['invented FTP URL', {...valid, why: '请看 ftp://invented.example.test/claim。'}],
    ['percentage boast', {...valid, why: '相关度 ９８％，值得关注。'}],
    ['secret', {...valid, why: '请使用 ' + fakeKey + '。'}],
    ['Bearer token', {...valid, why: '请使用 Bearer fake-token。'}],
    ['placeholder', {...valid, why: '以下为模拟摘要。'}],
    ['misclassified prediction', {...valid, summary: '这是 AlphaFold 实验结构。'}],
    ['non-Chinese', {...valid, title: 'The research report'}]
  ];
  for (const [label, output] of cases) await t.test(label, async () => {
    const provider = createOpenAIProvider({env: fakeEnv, transport: async () => response(output)});
    const result = await run({discovery: {rows: [paper]}, provider});
    assert.equal(result.items[0].mode, 'a');
    assert.equal(result.modelStats.failed, 1);
    assert.deepEqual(result.agentCache, {});
    assert.doesNotMatch(JSON.stringify(result), /sk-plantkit-fixture-only|Bearer fake-token|invented\.example|10\.9999\/fabricated/);
  });
  const provider = createOpenAIProvider({env: fakeEnv, transport: async () =>
    response({...valid, why: '可核对原文 https://doi.org/10.1234/mik2.2026。'})});
  const accepted = await run({discovery: {rows: [paper]}, provider});
  assert.equal(accepted.items[0].mode, 'b');
});

test('a fabricated publication, crop yield and multinational trial fall back without caching', async () => {
  const onlyPreprint = {rows: [preprint]};
  const evidence = evidenceFor(inputRecords(onlyPreprint));
  const claims = [
    '该研究已正式发表。', '该研究已通过同行评审。', '该研究已发表于国际期刊。',
    '研究对象为水稻。', '研究测定了产量。', '实验结果增加了三倍。', '结果提高了两倍。', '结果提高了十倍。',
    '研究进行了田间试验。', '研究完成了多国试验。', '信号提高了 30%。', '研究完成于 2028 年。',
    '作者报道了 2.3 Å 分辨率。', '可查阅结构编号 9ZZZ。'
  ];
  for (const summary of claims) assert.throws(() => validateDigest({...valid, summary}, evidence), /证据校验/, summary);
  assert.doesNotThrow(() => validateDigest({...valid, summary: '预印本尚未正式发表。'}, evidence));
  const output = {...valid, summary: '该研究已正式发表，使水稻产量增加三倍，并完成多国田间试验。'};
  const rule = await run({discovery: onlyPreprint, mode: 'a'});
  const result = await run({discovery: onlyPreprint, provider: {model: 'test-model', generate: () => output}});
  assert.deepEqual(result.modelStats, {generated: 0, reused: 0, failed: 1});
  assert.deepEqual(result.agentCache, {});
  assert.deepEqual(result.items, rule.items);
  assert.equal(result.items[0].mode, 'a');
  assert.equal(result.items[0].status, '预印本');
  assert.match(result.items[0].summary, /同行评审情况待核实/);
  assert.ok(result.items[0].verification.includes('预印本发表情况待核实'));
});

test('fact checks distinguish identifiers, measurement units and the two structure statuses', () => {
  const evidence = evidenceFor(inputRecords({rows: [{...paper, abstractText:
    'Arabidopsis samples in two field trials show a 3-fold increase, a 30% difference and 40 observations.'}]},
    {structures: [exp]}));
  const summary = '拟南芥田间试验记录到三倍增幅和 30% 的差异，复合物 9AAA 的分辨率为 2.4 Å。相关基因是 MIK2。';
  assert.doesNotThrow(() => validateDigest({...valid, summary}, evidence));
  for (const claim of ['增加 40%。', '增加 2.4 倍。', '分辨率为 30 Å。', '结构 9ZZZ 的分辨率为 2.4 Å。']) {
    assert.throws(() => validateDigest({...valid, summary: claim}, evidence), /证据校验/, claim);
  }
  const predicted = evidenceFor([{id: 'prediction', status: '预测模型', title: '预测结果',
    summary: '来源提及对照技术 X 射线、冷冻电镜、实验测定、晶体结构及 2.3 Å。'}]);
  for (const claim of ['此模型来自 X 射线。', '此模型来自冷冻电镜。', '该模型经实验测定。',
    '该模型是晶体结构。', '其分辨率为 2.3 Å。']) {
    assert.throws(() => validateDigest({...valid, summary: claim}, predicted), /证据校验/, claim);
  }
  const pending = evidenceFor([{id: 'pending', status: '待发表结构', title: '待发表结构', resolution: 2.4}]);
  assert.throws(() => validateDigest({...valid, summary: '关联论文已发表。'}, pending), /证据校验/);
  assert.doesNotThrow(() => validateDigest({...valid, summary: '结构分辨率为 2.4 Å，论文是否发表待核实。'}, pending));
});

test('numeric evidence matches translated quantities and preserves ratio units', () => {
  const evidence = evidenceFor(inputRecords({rows: [{...preprint, abstractText:
    'Two field trials recorded thirty-two percent and 32.5% differences, 8‰, and twenty-three observations. 比例为三分之二，另一项比例达八成五。'}]}));
  for (const summary of [
    '完成两项田间试验，差异为百分之三十二和百分之三十二点五。',
    '差异为千分之八，共二十三项观察。', '比例为三分之二。', '比例达八成五。', '差异为百分之32.5。',
    '可用两到三行概述证据。'
  ]) {
    assert.doesNotThrow(() => validateDigest({...valid, summary}, evidence), summary);
  }
  for (const summary of ['三项田间试验。', '差异为千分之三十二。', '差异为百分之八。', '比例为三分之一。']) {
    assert.throws(() => validateDigest({...valid, summary}, evidence), /证据校验/, summary);
  }
});

test('Mode B falls back for unsupported publication, polarity, entities and mechanisms', async t => {
  const negative = {...preprint, title: 'An assay of the MIK2 receptor and SCOOP peptide',
    abstractText: 'We show that MIK2 does not bind the SCOOP peptide.'};
  const withoutRelationship = {...preprint, title: negative.title, abstractText: 'We examined MIK2 and SCOOP.'};
  const cases = [
    ['该研究已在《自然》刊登，同行评审已完成'],
    ['该工作经同行评审后正式刊出'],
    ['同行评审已完成'],
    ['该研究在 Nature Plants 刊登'],
    ['可参阅《自然·植物》的报道', paper],
    ['可参阅 Nature Communications 的报道', paper],
    ['MIK2 不与 SCOOP 小肽结合'],
    ['MIK2 无法识别 SCOOP'],
    ['未检测到小肽结合'],
    ['MIK2 与 SCOOP 结合', negative],
    ['MIK2 抑制并降解 SCOOP'],
    ['FLS2 通过磷酸化调控气孔'],
    ['FLS2 识别小肽'],
    ['MIK2 通过磷酸化调控气孔'],
    ['该论文已被期刊接受。'],
    ['该研究已通过外审。'],
    ['经过盲审并定稿付印。'],
    ['该稿件已送审。'],
    ['稿件未经同行评审但已完成外审。'],
    ['该研究进入正刊。'],
    ['该论文 accepted by the journal。'],
    ['MIK2 与 SCOOP 的结合被排除。'],
    ['二者结合呈阴性。'],
    ['MIK2 对 SCOOP 毫无亲和力。'],
    ['MIK2 与 SCOOP 形成稳定复合物。', negative],
    ['MIK2 与 SCOOP 配对。', negative],
    ['MIK2 识别 SCOOP。', withoutRelationship],
    ['MIK2 激活 SCOOP。'],
    ['MIK2 依赖 SCOOP。'],
    ['MIK2 结合 SCOOP 后发生内吞。'],
    ['MIK2 随后定位于质膜。'],
    ['研究通过酵母双杂交检测结合。'],
    ['MIK2 的结合率为百分之八十。'],
    ['结合率达八成。'],
    ['结合率约八成五。'],
    ['结合率为千分之八。'],
    ['样品中有三分之二发生结合。'],
    ['实验共进行了三次。']
  ];
  for (const [summary, row = preprint] of cases) await t.test(summary, async () => {
    const result = await run({discovery: {rows: [row]}, mode: 'b',
      provider: {model: 'test-model', generate: () => ({...valid, summary})}});
    assert.deepEqual(result.modelStats, {generated: 0, reused: 0, failed: 1});
    assert.deepEqual(result.agentCache, {});
    assert.equal(result.items[0].mode, 'a');
  });
  const evidence = evidenceFor(inputRecords({rows: [preprint]}));
  for (const summary of ['预印本尚未通过同行评审。', '未经外审。', '盲审情况待核实。',
    '同行评审情况待核实。', '该研究已发表于 bioRxiv。', '该研究已在 bioRxiv 发表。', '不沿用有疑问的结论。']) {
    assert.doesNotThrow(() => validateDigest({...valid, summary}, evidence));
  }
  assert.doesNotThrow(() => validateDigest({...valid, summary: 'MIK2 不与 SCOOP 结合。'},
    evidenceFor(inputRecords({rows: [negative]}))));
  assert.doesNotThrow(() => validateDigest({...valid, summary: 'MIK2 与 SCOOP 的结合被排除。'},
    evidenceFor(inputRecords({rows: [negative]}))));
  assert.doesNotThrow(() => validateDigest({...valid, summary: '论文已发表于《植物细胞》。'},
    evidenceFor(inputRecords({rows: [{...paper, journalTitle: 'The Plant Cell'}]}))));
});

test('Mode B checks the polarity of each proposition in a mixed sentence', async t => {
  const cases = [
    {
      abstractText: 'MIK2 binds SCOOP but does not bind BAK1.',
      accept: [
        'MIK2 与 SCOOP 结合。',
        'MIK2 不与 BAK1 结合。',
        'MIK2 与 BAK1 的结合被排除。',
        'MIK2 与 SCOOP 结合，但不与 BAK1 结合。',
        'MIK2 与 SCOOP 结合但不结合 BAK1。'
      ],
      reject: [
        'MIK2 与 SCOOP 的结合被排除。',
        'MIK2 不与 SCOOP 结合。',
        'MIK2 与 BAK1 结合。',
        'MIK2 与 BAK1 形成稳定复合物。',
        'MIK2 与 BAK1 结合但不与 SCOOP 结合。',
        'MIK2 与 FLS2 结合。'
      ]
    },
    {
      abstractText: 'MIK2 binds SCOOP rather than BAK1.',
      accept: ['MIK2 与 SCOOP 结合。', 'MIK2 与 SCOOP 结合而非 BAK1。'],
      reject: ['MIK2 与 SCOOP 的结合被排除。', 'MIK2 与 BAK1 结合。']
    },
    {
      abstractText: 'MIK2 binds SCOOP, whereas BAK1 does not.',
      accept: ['MIK2 与 SCOOP 结合。', 'BAK1 与 SCOOP 的结合被排除。'],
      reject: ['MIK2 与 SCOOP 的结合被排除。', 'BAK1 与 SCOOP 结合。']
    },
    ...[
      'MIK2 binds SCOOP but not BAK1 or FLS2.',
      'MIK2 binds SCOOP and not BAK1 or FLS2.',
      'MIK2 binds SCOOP, not BAK1 or FLS2.',
      'MIK2 binds SCOOP rather than BAK1 or FLS2.',
      'MIK2 binds SCOOP rather than BAK1 and FLS2.',
      'MIK2 binds SCOOP, not BAK1, or FLS2.',
      'MIK2 结合 SCOOP 而非 BAK1 或 FLS2。',
      'MIK2 结合 SCOOP 但不是 BAK1 或者 FLS2。'
    ].map(abstractText => ({
      abstractText,
      accept: ['MIK2 与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。', 'MIK2 不与 FLS2 结合。'],
      reject: ['BAK1 不与 FLS2 结合。', 'BAK1 与 FLS2 结合。', 'MIK2 与 BAK1 结合。',
        'MIK2 与 FLS2 结合。', 'MIK2 不与 SCOOP 结合。']
    })),
    ...[
      'MIK2 binds SCOOP but not BAK1 and binds FLS2.',
      'MIK2 binds SCOOP, not BAK1, and binds FLS2.',
      'MIK2 binds SCOOP rather than BAK1 and binds FLS2.'
    ].map(abstractText => ({
      abstractText,
      accept: ['MIK2 与 FLS2 结合。', 'MIK2 与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。',
        'MIK2 与 FLS2 结合，但不与 BAK1 结合。'],
      reject: ['MIK2 不与 FLS2 结合。', 'BAK1 不与 FLS2 结合。', 'MIK2 与 BAK1 结合。',
        'MIK2 不与 SCOOP 结合。']
    })),
    {
      abstractText: 'MIK2 binds SCOOP but not BAK1 and FLS2 binds SCOOP.',
      accept: ['FLS2 与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。'],
      reject: ['FLS2 不与 SCOOP 结合。', 'MIK2 与 FLS2 结合。']
    },
    {
      abstractText: 'MIK2 binds SCOOP, whereas BAK1 and FLS2 do not.',
      accept: ['BAK1 不与 SCOOP 结合。', 'FLS2 不与 SCOOP 结合。', 'MIK2 与 SCOOP 结合。'],
      reject: ['BAK1 不与 FLS2 结合。', 'BAK1 与 SCOOP 结合。', 'FLS2 与 SCOOP 结合。']
    },
    {
      abstractText: 'MIK2 binds SCOOP12, not BAK1.',
      accept: ['MIK2 与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。'],
      reject: ['MIK2 不与 SCOOP 结合。', 'MIK2 与 BAK1 结合。']
    },
    {
      abstractText: 'MIK2 binds SCOOP but does not bind FLS2, nor does it bind BAK1.',
      accept: ['MIK2 与 SCOOP 结合但不与 BAK1 结合。'],
      reject: ['MIK2 与 BAK1 结合。']
    },
    {
      abstractText: 'MIK2 与 SCOOP 结合但不与 BAK1 结合。',
      accept: ['MIK2 与 BAK1 的结合被排除。'],
      reject: ['MIK2 与 SCOOP 的结合被排除。']
    },
    ...['MIK2 binds neither SCOOP nor BAK1.', 'MIK2 does not bind SCOOP or BAK1.',
      'MIK2 does not bind either SCOOP or BAK1.'].map(abstractText => ({
      abstractText,
      accept: ['MIK2 不与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。',
        'MIK2 既不与 SCOOP 结合，也不与 BAK1 结合。'],
      reject: ['BAK1 不与 SCOOP 结合。', 'BAK1 与 SCOOP 结合。',
        'MIK2 与 SCOOP 结合。', 'MIK2 与 BAK1 结合。']
    })),
    ...['Neither MIK2 nor BAK1 binds SCOOP.', 'MIK2 and BAK1 do not bind SCOOP.'].map(abstractText => ({
      abstractText,
      accept: ['MIK2 不与 SCOOP 结合。', 'BAK1 不与 SCOOP 结合。'],
      reject: ['BAK1 不与 MIK2 结合。', 'MIK2 与 SCOOP 结合。']
    })),
    {
      abstractText: 'Both MIK2 and BAK1 bind SCOOP.',
      accept: ['MIK2 与 SCOOP 结合。', 'BAK1 与 SCOOP 结合。'],
      reject: ['BAK1 与 MIK2 结合。', 'BAK1 不与 SCOOP 结合。']
    },
    {
      abstractText: 'MIK2 binds both SCOOP and BAK1.',
      accept: ['MIK2 与 SCOOP 结合。', 'MIK2 与 BAK1 结合。'],
      reject: ['SCOOP 与 BAK1 结合。']
    },
    {
      abstractText: 'MIK2 receptor binds the SCOOP peptide with BAK1 in Arabidopsis.',
      accept: ['MIK2 与 SCOOP 和 BAK1 形成复合物。'],
      reject: ['MIK2 不与 SCOOP 结合。']
    },
    ...['MIK2 neither binds SCOOP nor activates BAK1.', 'MIK2 既不与 SCOOP 结合也不激活 BAK1。']
      .map(abstractText => ({
        abstractText,
        accept: ['MIK2 既不与 SCOOP 结合也不激活 BAK1。'],
        reject: ['MIK2 激活 BAK1。', 'MIK2 不激活 SCOOP。', 'MIK2 不与 BAK1 结合。']
      })),
    ...['MIK2 does not bind BAK1 and binds SCOOP.', 'MIK2 does not bind BAK1 or binds SCOOP.',
      'MIK2 不结合 BAK1 且结合 SCOOP。', 'MIK2 不结合 BAK1 并且结合 SCOOP。',
      'MIK2 不结合 BAK1 并结合 SCOOP。'].map(abstractText => ({
      abstractText,
      accept: ['MIK2 与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。', 'MIK2 不与 BAK1 结合，但与 SCOOP 结合。'],
      reject: ['MIK2 不与 SCOOP 结合。', 'MIK2 与 SCOOP 的结合被排除。', 'MIK2 与 BAK1 结合。']
    })),
    {
      abstractText: 'MIK2 binds BAK1 and does not bind SCOOP.',
      accept: ['MIK2 与 BAK1 结合。', 'MIK2 不与 SCOOP 结合。'],
      reject: ['MIK2 不与 BAK1 结合。', 'MIK2 与 SCOOP 结合。']
    },
    {
      abstractText: 'MIK2 does not bind BAK1 and FLS2 binds SCOOP.',
      accept: ['FLS2 与 SCOOP 结合。', 'MIK2 不与 BAK1 结合。'],
      reject: ['MIK2 与 SCOOP 结合。', 'FLS2 不与 SCOOP 结合。', 'MIK2 与 BAK1 结合。']
    }
  ];
  for (const {abstractText, accept, reject} of cases) {
    const row = {...preprint, title: 'An assay involving MIK2, SCOOP, BAK1 and FLS2', abstractText};
    for (const [mode, summaries] of [['b', accept], ['a', reject]]) {
      for (const summary of summaries) await t.test(abstractText + ' → ' + summary, async () => {
        const result = await run({discovery: {rows: [row]}, mode: 'b',
          provider: {model: 'test-model', generate: () => ({...valid, summary})}});
        assert.equal(result.items[0].mode, mode);
        assert.deepEqual(result.modelStats, {generated: mode === 'b' ? 1 : 0, reused: 0, failed: mode === 'a' ? 1 : 0});
        if (mode === 'a') assert.deepEqual(result.agentCache, {});
      });
    }
  }
});

test('Agent records retain collection dates and second-precision calendar events', async () => {
  const event = {start: '2026-12-30T12:00:01Z', end: '2026-12-30T12:30:02Z',
    precision: 'instant', zone: 'Europe/London', kind: 'deadline'};
  const fields = {dateKind: '首次收录', firstIndexDate: date, firstPublicationDate: '2027-01-03'};
  const indexed = {...paper, ...fields, date};
  const calendar = {id: 'calendar:instant', kind: 'calendar', status: '申请截止', date: '2026-12-30',
    title: '研究会议申请', url: 'https://example.org/apply', event};
  const result = await run({mode: 'a', discovery: {rows: [indexed]}, newsSnapshot: {items: [calendar]}});
  assert.deepEqual(result.records.find(row => row.id === calendar.id).event, event);
  const record = result.records.find(row => row.id === paper.id);
  for (const [key, value] of Object.entries(fields)) assert.equal(record[key], value);
});

test('preprint publication claims require a linked formal version', async () => {
  const provider = {model: 'test-model', generate: () => ({...valid, summary: '这篇研究已有正式发表的版本。'})};
  const unpublished = await run({discovery, provider});
  assert.equal(unpublished.items.find(item => item.id === preprint.id).mode, 'a');
  const published = await run({discovery: {rows: [{...preprint, publishedDoi: paper.doi}, paper]}, provider});
  const digest = published.items.find(item => item.id === preprint.id);
  assert.equal(digest.mode, 'b');
  assert.ok(digest.sourceIds.includes(paper.id));
});

test('model timeouts and HTTP errors fall back without logging secrets or discarding good cache', async t => {
  const good = createOpenAIProvider({env: fakeEnv, transport: async () => response(valid)});
  const first = await run({discovery: {rows: [paper]}, provider: good});
  const logs = [];
  t.mock.method(console, 'error', (...values) => logs.push(values.join(' ')));
  t.mock.method(console, 'warn', (...values) => logs.push(values.join(' ')));
  let signal, errorBodyRead = false;
  const timeout = createOpenAIProvider({env: fakeEnv, timeoutMs: 10, transport: async (_, options) => {
    signal = options.signal;
    return new Promise(() => {});
  }});
  const failure = createOpenAIProvider({env: fakeEnv, transport: async () => ({
    ok: false, status: 500, json: async () => { errorBodyRead = true; throw Error('Bearer ' + fakeKey); }
  })});
  const rejects = createOpenAIProvider({env: fakeEnv, transport: async () => { throw Error('server echoed ' + fakeKey); }});
  const changed = {...paper, abstractText: 'We measured a different interaction.'};
  for (const provider of [timeout, failure, rejects]) {
    const result = await run({discovery: {rows: [changed]}, provider, existingDigests: first});
    assert.equal(result.items[0].mode, 'a');
    assert.equal(result.modelStats.failed, 1);
    assert.deepEqual(result.agentCache, first.agentCache);
    assert.doesNotMatch(JSON.stringify(result) + logs.join(' '), /sk-plantkit-fixture-only/);
  }
  assert.equal(signal.aborted, true);
  assert.equal(errorBodyRead, false);
});

test('OpenAI base URLs reject insecure schemes, credentials, query strings and fragments', () => {
  for (const base of ['http://example.org/v1', 'https://user:secret@example.org', 'https://example.org/v1?',
    'https://example.org/v1?token=secret', 'https://example.org/v1#', 'https://example.org/v1#secret']) {
    assert.throws(() => createOpenAIProvider({env: {...fakeEnv, OPENAI_BASE_URL: base}}),
      error => /HTTPS/.test(error.message) && !/secret/.test(error.message));
  }
});

test('identifier de-duplication preserves URL parameters, collection origins and distinct versions', async () => {
  const mirrors = [
    {...story, id: 'news:duplicate', source: 'Campus feed', url: 'https://lab.example.edu/report?spm=track&id=mik2'},
    {...story, id: 'news:other', url: 'https://lab.example.edu/report?id=another', title: '另一所高校的新公告', related: []},
    {...paper, id: 'crossref:paper', kind: 'paper', doi: 'https://doi.org/10.1234/MIK2.2026',
      source: 'Crossref', journalTitle: 'Plant Journal', authorString: '', url: 'https://journal.example.edu/article?id=11'},
    {...preprint, id: 'biorxiv:revision', kind: 'paper', version: '2', revisionDate: date,
      url: 'https://www.biorxiv.org/content/10.1101/2026.12.01.123456v2'}
  ];
  const result = await run({discovery: {rows: [{...preprint, version: 1}, paper]},
    newsSnapshot: {...snapshot, items: [...snapshot.items, ...mirrors]}, limit: 30});
  const publications = result.records.filter(item => item.doi === paper.doi && item.kind === 'paper');
  assert.equal(publications.length, 1);
  assert.deepEqual(publications[0].origins.map(origin => origin.url).sort(), [paper.url, mirrors[2].url].sort());
  assert.equal(result.records.filter(item => item.doi === preprint.doi).length, 2);
  assert.equal(result.records.filter(item => item.kind === 'news').length, 2);
  const originalStory = result.records.find(item => item.origins?.some(origin => origin.id === story.id));
  assert.equal(originalStory.origins.length, 2);
  assert.equal(urlIdentity(story.url), urlIdentity(mirrors[0].url));
  assert.notEqual(urlIdentity(story.url), urlIdentity(mirrors[1].url));
  const group = result.clusters.find(cluster => cluster.id === 'topic:mik2');
  assert.ok(group.papers.includes(preprint.doi) && group.papers.includes(paper.doi));
  assert.ok(group.structures.includes('9AAA') && group.structures.includes('AF-Q9TEST-F1'));
  assert.ok(group.stories.includes(originalStory.id));
  const originalPreprint = result.records.find(item => item.id === preprint.id);
  assert.ok(originalPreprint.related.includes(publications[0].id));
  assert.ok(publications[0].related.includes(originalPreprint.id));
  assert.ok(publications[0].related.includes(originalStory.id));
  assert.ok(originalStory.related.includes(publications[0].id));
});

test('automatic clusters combine several publications and structures by target or typed references', () => {
  function source(target, index) {
    const doi = '10.3456/target.' + index;
    return {paper: {...paper, id: 'p:' + index, title: target + ' 的受体结构研究', doi, url: 'https://doi.org/' + doi, pmid: String(41003000 + index)},
      structure: {pdbId: '7X' + String(index).padStart(2, '0'), paper: doi, title: '实验复合物', releaseDate: date}};
  }
  const targets = ['HT1', 'MPK4', 'SCREW1', 'CTNIP', 'NSP1', 'NSP2', 'HAK4', 'HAK5', 'SPINDLY', 'SPINDLY', 'MIK2', 'SCOOP12'];
  const sources = targets.map(source);
  const linkA = {...paper, id: 'ref:a', title: 'Plant sulfur assimilation assay', doi: '10.3456/ref.a', pmid: '41004000'};
  const linkB = {...paper, id: 'ref:b', title: 'A time-resolved workflow for chloroplast samples',
    doi: '10.3456/ref.b', pmid: '41004001', related: [{doi: linkA.doi}]};
  const records = inputRecords({rows: [...sources.map(entry => entry.paper), linkA, linkB]},
    {structures: sources.map(entry => entry.structure)});
  const groups = buildTopicClusters(records);
  for (const topic of ['co2', 'screw', 'nsp', 'hak', 'spindly', 'mik2']) {
    const group = groups.find(cluster => cluster.id === 'topic:' + topic);
    assert.ok(group, topic);
    assert.equal(group.papers.length, 2, topic);
    assert.equal(group.structures.length, 2, topic);
    assert.equal(group.sourceIds.length, 4, topic);
  }
  const linked = linkRecords(records);
  assert.ok(linked.find(row => row.id === 'ref:a').related.includes('ref:b'));
  assert.ok(linked.find(row => row.id === 'ref:b').related.includes('ref:a'));
  assert.ok(groups.some(cluster => cluster.papers.includes(linkA.doi) && cluster.papers.includes(linkB.doi)));
  assert.ok(groups.every(cluster => cluster.title !== '关联研究专题'));
});

test('only complete clusters reach the edition, while a paper keeps its own structure link', async () => {
  const unsupported = {id: 'topic:empty', short: '关联研究', title: '关联研究专题', structures: ['45ZZ']};
  const standalone = {pdbId: '45ZZ', title: 'Standalone enzyme coordinates'};
  const result = await run({discovery: {rows: [paper]}, newsSnapshot: {structures: [exp, standalone]},
    existingDigests: {clusters: [unsupported]}, mode: 'a'});
  assert.deepEqual(result.clusters, []);
  assert.deepEqual(result.briefing.topicIds, []);
  assert.ok(result.records.find(record => record.id === paper.id).related.includes('structure:9AAA'));

  const options = {discovery: {rows: [paper]}, mode: 'a'};
  const complete = await run({...options, newsSnapshot: {stories: [story], structures: [exp]}});
  assert.ok(complete.clusters.some(group => group.papers.length === 1 && group.stories.includes(story.id) &&
    group.structures.includes('9AAA')));
  const linkedVersions = await run({...options, discovery: {rows: [{...preprint, publishedDoi: paper.doi}, paper]}});
  assert.deepEqual(linkedVersions.clusters, []);
});

test('ranking uses configurable evidence weights and reserves a cross-direction slot', async () => {
  const entries = Array.from({length: 12}, (_, index) => ({
    id: 'paper:' + index, kind: 'paper', status: index === 1 ? '预印本' : '正式发表',
    title: index % 2 ? 'Small peptide signaling in Arabidopsis ' + index : 'Rhizobial nodulation and nitrogen fixation ' + index,
    summary: '研究资料描述了原始实验。', directions: [index % 2 ? '植物小肽与受体' : '生物固氮'],
    doi: '10.1234/ranking.' + index, date: index === 1 ? '2026-12-23' : date,
    source: index === 0 ? 'High Impact Factor Journal' : 'Field Journal',
    impactFactor: index === 0 ? 1000 : 2, authorString: index === 1 ? 'Cyril Zipfel' : 'Lee J'
  }));
  const args = {newsSnapshot: {items: entries}, limit: 5};
  const peptides = await run({...args, persona: {directions: ['植物小肽与受体']}});
  const nodules = await run({...args, persona: {directions: ['生物固氮']}});
  assert.deepEqual(peptides.weights, DEFAULT_WEIGHTS);
  assert.equal(peptides.exploreRatio, DEFAULT_EXPLORE_RATIO);
  assert.equal(peptides.items.filter(item => item.explore).length, 1);
  assert.equal(nodules.items.filter(item => item.explore).length, 1);
  assert.notEqual(peptides.items[0].id, nodules.items[0].id);
  assert.ok(peptides.items[0].matchedDirections.includes('植物小肽与受体'));
  assert.ok(nodules.items[0].matchedDirections.includes('生物固氮'));
  const followed = await run({...args, persona: {directions: ['植物小肽与受体'], followedAuthors: ['Cyril Zipfel']},
    weights: {directionRelevance: 0, recency: 0, followedPeers: 100, sourceReliability: 0, novelty: 0}, exploreRatio: 0.15});
  assert.equal(followed.weights.followedPeers, 1);
  assert.equal(followed.items[0].id, 'paper:1');
  assert.equal(followed.items[0].factors.followedPeers, 1);
  assert.equal(followed.exploreRatio, 0.15);
});

test('daily briefing fills with recent papers first and isolates historical own-lab seeds', async () => {
  const entry = (id, date, lab = false) => ({id, date, lab, kind: 'paper', status: '正式发表',
    title: 'Arabidopsis receptor ' + id, doi: '10.1234/' + id, source: 'Plant Journal',
    authorString: lab ? 'Followed Author' : 'Other Author'});
  const fresh = [entry('day-1', '2026-12-29'), entry('day-3', '2026-12-27'), entry('day-7', '2026-12-23', true)];
  const labSeed = entry('lab-seed', '2026-12-22', true);
  const day14 = entry('day-14', '2026-12-16');
  const old = entry('old-paper', '2026-12-15');
  const oldStructure = {...exp, doi: undefined, releaseDate: '2026-12-15'};
  const args = {mode: 'a', persona: {followedAuthors: ['Followed Author']},
    newsSnapshot: {items: [...fresh, labSeed, day14, old], structures: [oldStructure]}};
  const result = await run({...args, limit: 3});
  assert.deepEqual(new Set(result.briefing.itemIds), new Set(fresh.map(row => row.id)));
  assert.deepEqual(Object.fromEntries(result.items.map(row => [row.id, row.factors.recency])),
    {'day-1': 1, 'day-3': 0.9, 'day-7': 0.65});
  const backfilled = await run({...args, limit: 12});
  assert.deepEqual(backfilled.briefing.itemIds, [...result.briefing.itemIds, day14.id]);
  assert.equal(backfilled.items.at(-1).factors.recency, 0.28);
  const combined = await run({...args, persona: {...args.persona, separateOwnLab: false}});
  assert.ok(combined.briefing.itemIds.includes(labSeed.id));
  const historical = await run({mode: 'a', newsSnapshot: {items: [old, {...labSeed, date: old.date},
    entry('june-paper', '2026-06-01')]}});
  assert.deepEqual(historical.briefing.itemIds, []);

  const genericLocalization = await run({
    discovery: {rows: [{...paper, abstractText: 'Subcellular localization was examined in leaf epidermal cells.'}]},
    provider: {model: 'test-model', generate: () => ({...valid, summary: '实验表明，该蛋白定位于细胞核。\n仍需核对原始资料。'})}
  });
  assert.equal(genericLocalization.items[0].mode, 'a');
  assert.equal(genericLocalization.modelStats.failed, 1);

  const droughtOnly = await run({
    discovery: {rows: [{...paper, abstractText: 'Mutant plants showed altered susceptibility to drought in soil.'}]},
    provider: {model: 'test-model', generate: () => ({...valid, summary: '研究揭示了植物抗病机制。\n仍需核对原始资料。'})}
  });
  assert.equal(droughtOnly.items[0].mode, 'a');
  assert.equal(droughtOnly.modelStats.failed, 1);

  const blastToolOnly = await run({
    discovery: {rows: [{...paper, abstractText: 'Homologs were identified using BLAST searches against the protein database.'}]},
    provider: {model: 'test-model', generate: () => ({...valid, summary: '研究揭示了植物抗病机制。\n仍需核对原始资料。'})}
  });
  assert.equal(blastToolOnly.items[0].mode, 'a');
  assert.equal(blastToolOnly.modelStats.failed, 1);

  const expiredEvent = {id: 'cal:past', kind: 'calendar', type: '国内外学术会议', title: 'Past Congress',
    precision: 'day', start: '2027-01-10', zone: 'Asia/Shanghai', url: 'https://example.org/congress'};
  const futureRun = await run({now: '2027-09-01T03:00:00Z', mode: 'a', newsSnapshot: {events: [expiredEvent]}});
  assert.deepEqual(futureRun.briefing.itemIds, []);
});
