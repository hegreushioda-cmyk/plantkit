import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import '../news-core.js';

const Core = globalThis.PlantNewsCore;
const {canonicalUrl, dedupeItems, linkVersions, buildClusters, rankItems, buildModeADigest, composeDailyBriefing} = Core;
const today = '2026-12-30';
const doiUrl = doi => 'https://doi.org/' + doi;

function paper(id, extra = {}) {
  return {id, kind:'paper', status:'正式发表', source:'Plant Physiology', title:id, date:'2026-12-28', ...extra};
}

function structure(code, extra = {}) {
  return {id:'pdb:' + code, kind:'structure', status:'实验结构', code, source:'RCSB PDB',
    title:code, releaseDate:'2026-12-27', url:'https://www.rcsb.org/structure/' + code, ...extra};
}

test('loads the same API as a standalone browser script and a Node module', () => {
  const script = readFileSync(new URL('../news-core.js', import.meta.url), 'utf8');
  const sandbox = {URL};
  runInNewContext(script, sandbox);
  assert.deepEqual(Object.keys(sandbox.PlantNewsCore), Object.keys(Core));
  assert.equal(sandbox.PlantNewsCore.canonicalUrl('https://PLANT.example/news/'), 'https://plant.example/news');
  assert.equal(createRequire(import.meta.url)('../news-core.js'), Core);
});

test('canonical URL strips credentials, fragments and tracking while retaining article and event parameters', () => {
  assert.equal(canonicalUrl('HTTPS://Example.ORG:443/CEP/getbrochure.htm///?year=2026&utm_Source=x&course_code=4441&SPM=1&id=6&fbclid=bad&gclid=bad&ref=feed#agenda'),
    'https://example.org/CEP/getbrochure.htm?course_code=4441&id=6&year=2026');
  assert.equal(canonicalUrl('http://EXAMPLE.org/?tag=z&tag=a&ID=A%2BB&reference=1'),
    'http://example.org/?ID=A%2BB&reference=1&tag=z&tag=a');
  assert.equal(canonicalUrl('https://example.org/a?name=one%20two&id=%FF&flag&%75tm_source=rss'),
    'https://example.org/a?flag&id=%FF&name=one%20two');
  for (const url of ['ftp://example.org/a','javascript:alert(1)','//example.org/a','https://u:p@example.org/a',
    'https://u@example.org/a','https://@example.org/a','https:///example.org/a','https://example.org\\@bad.test/a','https:example.org']) {
    assert.equal(canonicalUrl(url), '', url);
  }
});

test('dedupes by DOI, PMID, PDB and canonical URL, in that order, and uses qualified title similarity', () => {
  const rows = [
    paper('doi-a',{doi:'10.1000/Case', pmid:'42123300', sourceIds:['pubmed']}),
    paper('doi-b',{doi:'https://dx.doi.org/10.1000/case', pmid:'42123399', sourceIds:['crossref'], abstractText:'Original abstract.'}),
    paper('contradictory-doi',{doi:'10.1000/elsewhere', pmid:'42123300'}),
    paper('pmid-a',{pmid:'PMID: 42123301'}), paper('pmid-b',{url:'https://pubmed.ncbi.nlm.nih.gov/42123301/?utm_medium=rss'}),
    structure('9X2R',{title:'structure meta',doi:'10.1000/case'}),
    {kind:'structure',id:'collector-pdb',pdbId:'pdb_00009x2r',title:'PDB duplicate',status:'待发表结构'},
    {id:'story-url',kind:'news',title:'Plant news A',date:today,url:'https://university.example/a?id=700&ref=wire'},
    {id:'story-rss',kind:'news',title:'Plant news B',date:today,url:'https://UNIVERSITY.example/a/?id=700&utm_source=rss'},
    {id:'story-other',kind:'news',title:'Plant news B',date:today,url:'https://university.example/a?id=701'},
    paper('fuzzy-a',{title:'Structural basis of peptide perception by the plant immunity receptor HSL3', authorString:'Nguyen A, Wu B'}),
    paper('fuzzy-b',{title:'The structural basis of peptide perception by plant immunity receptor HSL3', authorString:'Nguyen A, Zhao C'}),
    paper('other-author',{title:'Structural basis of peptide perception by the plant immunity receptor HSL3', authorString:'Suzuki Y, Li C'}),
    paper('other-year',{title:'Structural basis of peptide perception by the plant immunity receptor HSL3', authorString:'Nguyen A', date:'2024-07-03'}),
    paper('no-byline',{title:'Structural basis of peptide perception by the plant immunity receptor HSL3'})
  ];
  const original = structuredClone(rows);
  const deduped = dedupeItems(rows);
  assert.deepEqual(rows, original);
  assert.deepEqual(deduped.map(x => x.id), ['doi-a','contradictory-doi','pmid-a','pdb:9X2R',
    'story-url','story-other','fuzzy-a','other-author','other-year']);
  assert.deepEqual(deduped[0].sourceIds, ['pubmed','crossref']);
  assert.equal(deduped[0].abstractText, 'Original abstract.');
  assert.equal(deduped[3].status, '实验结构');
  assert.equal(dedupeItems(deduped).length, deduped.length);
});

test('a DOI and PMID bridge merges compatible duplicates without swallowing another publication', () => {
  const doi = '10.1000/bridge', pmid = '43165623';
  const rows = [paper('doi-only',{doi}), paper('pmid-only',{pmid,abstractText:'PubMed abstract.'}),
    paper('both',{doi,pmid}), paper('different-doi',{doi:'10.1000/different',pmid})];
  const result = dedupeItems(rows);
  assert.deepEqual(result.map(item => item.id), ['doi-only','different-doi']);
  assert.equal(result[0].abstractText,'PubMed abstract.');
});

test('papers, institutional stories, editorials, PDB and AlphaFold records keep their own evidence status', () => {
  const pre = '10.1101/2025.12.03.537001', pub = '10.1093/plphys/kiaf129';
  const rows = [
    paper('preprint',{status:'预印本', source:'bioRxiv', doi:pre, related:[doiUrl(pub)], date:'2025-12-03', url:doiUrl(pre)}),
    paper('published',{doi:pub, url:doiUrl(pub), pdbEntries:[{pdbId:'9X2R'}]}),
    {id:'story',kind:'news',status:'机构新闻',source:'University',related:[{doi:pub}],date:today,url:'https://university.example/new'},
    paper('editorial',{status:'编辑评论',doi:'10.1111/nph.12345',related:[pub]}),
    structure('9X2R',{doi:pub}),
    {id:'model:AF-Q9M7K4-F1',kind:'structure',evidence:'pred',doi:pub,code:'AF-Q9M7K4-F1',modelDate:today}
  ];
  const result = linkVersions(dedupeItems(rows));
  assert.equal(result.length, 6);
  const statuses = Object.fromEntries(result.map(item => [item.id,item.status]));
  assert.deepEqual(statuses, {'preprint':'预印本','published':'正式发表','story':'机构新闻','editorial':'编辑评论',
    'pdb:9X2R':'实验结构','model:AF-Q9M7K4-F1':'预测模型'});
  for (const item of result) {
    assert.equal(item.versionLinks.length, 5);
    for (const link of item.versionLinks) {
      assert.equal(link.status, statuses[link.id]);
      assert(link.source && link.date && canonicalUrl(link.url), link.id);
    }
  }
  assert.equal(rows[0].versionLinks, undefined);
  assert.equal(dedupeItems([{...rows[0],doi:pub,url:doiUrl(pub)}, rows[1]]).length, 2);
});

test('infers near-identical preprint and journal titles with author agreement, but does not link unrelated papers through a shared structure', () => {
  const title = 'A cytokinin response connects legume root nodule development with symbiosis';
  const rows = [paper('pre',{status:'预印本',doi:'10.1101/2025.12.04.537002',title,authorString:'Nguyen A'}),
    paper('matched',{doi:'10.1000/matched',title:title + ' pathways',authorString:'Nguyen A',pdbIds:['9X2R']}),
    paper('unrelated',{doi:'10.1000/unrelated',title,authorString:'Zhao X',pdbIds:['9X2R']}),
    structure('9X2R')];
  const [pre, published, unrelated] = linkVersions(rows);
  assert.deepEqual(new Set(pre.versionLinks.map(x => x.id)), new Set(['matched','pdb:9X2R']));
  assert(published.versionLinks.some(link => link.id === 'pre'));
  assert.deepEqual(unrelated.versionLinks.map(link => link.id), ['pdb:9X2R']);
});

test('keeps separate deadlines and software releases on shared landing pages', () => {
  const page = 'https://program.example/getbrochure.htm';
  const rows = [{id:'a',kind:'calendar',url:page + '?course_code=4441',status:'会议摘要投稿截止',event:{start:'2027-01-01'}},
    {id:'b',kind:'calendar',url:page + '?course_code=4442',status:'会议摘要投稿截止',event:{start:'2027-01-01'}},
    {id:'c',kind:'calendar',url:page + '?course_code=4441',status:'注册截止',event:{start:'2027-01-01'}},
    {id:'d',kind:'calendar',url:page + '?course_code=4441',status:'会议摘要投稿截止',event:{start:'2027-02-01'}},
    {id:'a-feed',kind:'calendar',url:page + '?course_code=4441&ref=feed',status:'会议摘要投稿截止',event:{start:'2027-01-01'}},
    ...['v3.1','3.2','v3.2'].map(version => ({id:version,kind:'tool',status:'软件更新',url:'https://tool.example/',version}))];
  assert.deepEqual(dedupeItems(rows).map(item => item.id), ['a','b','c','d','v3.1','3.2']);
});

test('generates molecular target topics across papers, stories and multiple structures', () => {
  const pre = paper('screw-pre',{doi:'10.1101/2026.47211',status:'预印本', title:'CTNIP peptide binding in plants'});
  const published = paper('hsl3-article',{doi:'10.1000/hsl3',title:'HSL3 peptide receptors in plant immunity',inferredRelated:[pre.doi]});
  const other = paper('second-article',{doi:'10.1000/screw',title:'SCREW2 peptides activate a plant receptor'});
  const story = {id:'institution',title:'Plant article about the immune receptor',status:'机构新闻',date:today,doi:published.doi};
  const s1 = structure('9W1S',{title:'HSL3 in complex with CTNIP',doi:published.doi});
  const s2 = structure('9VH2',{title:'CTNIP Arabidopsis complex'});
  const note = {id:'maintenance',kind:'news',title:'Tighten the screw and plant a nut',status:'机构新闻',date:today};
  const catalog = {papers:[pre,published,other],structures:[s1,s2],stories:[story,note]};
  const clusters = buildClusters(catalog);
  const cluster = clusters.find(item => item.id === 'topic:screw');
  assert(cluster);
  assert(cluster.title && cluster.short && cluster.summary && cluster.why);
  assert.deepEqual(new Set(cluster.papers.map(item => item.id)),new Set(['screw-pre','hsl3-article','second-article']));
  assert.deepEqual(new Set(cluster.structures.map(item => item.code)),new Set(['9W1S','9VH2']));
  assert.deepEqual(cluster.stories.map(item => item.id),['institution']);
  assert(cluster.directions.includes('植物小肽与受体'));
  assert(cluster.versionChain.some(link => link.status === '预印本'));
  assert(cluster.versionChain.some(link => link.status === '正式发表'));
  const spec = {id:'topic:curated-screw',short:'已核验专题',title:'人工选题',summary:'原始编者文字',why:'已核验关注理由',
    lead:published.doi,papers:[published.doi,pre.doi],structures:['9W1S'],directions:['植物信号传递']};
  const curated = buildClusters(catalog,[spec]);
  assert.deepEqual(curated.map(topic => topic.id), [spec.id]);
  assert.equal(curated[0].summary, spec.summary);
  assert.equal(curated[0].lead.id, published.id);
  assert.equal(curated[0].structures.length, 2);
});

test('groups explicit DOI references, shared PDB complexes, and unseen targets recorded as metadata', () => {
  const one = paper('one',{doi:'10.1000/one',pdbEntries:[{pdbId:'8WEC'}]});
  const two = paper('two',{doi:'10.1000/two',pdbEntries:[{pdbId:'8WEC'}]});
  const story = {id:'report',status:'机构新闻',related:[{doi:two.doi}],title:'Report on the full study'};
  const three = paper('three',{targets:['NovelX']});
  const four = paper('four',{targets:['novelx']});
  const clusters = buildClusters({papers:[one,two,three,four],stories:[story],structures:[structure('8WEC')]});
  const shared = clusters.find(cluster => cluster.id.startsWith('topic:related:'));
  assert.deepEqual(shared.papers.map(item => item.id), ['one','two']);
  assert.equal(shared.structures[0].code, '8WEC');
  assert.equal(shared.stories[0].id, 'report');
  assert.deepEqual(clusters.find(cluster => cluster.id === 'topic:target:novelx').papers.map(item => item.id), ['four','three']);
});

test('resolves published PlantKit curated records on the real snapshot and retains curated wording', () => {
  const readData = file => JSON.parse(readFileSync(new URL('../data/' + file, import.meta.url), 'utf8'));
  const snapshot = readData('news-snapshot.json'), digests = readData('news-digests.json');
  const curated = digests.clusters.filter(spec => spec.curated !== false);
  const actual = buildClusters(snapshot, curated);
  for (const [i, spec] of curated.entries()) {
    assert.equal(actual[i].id, spec.id);
    assert.equal(actual[i].summary, spec.summary);
    assert.equal(actual[i].lead.doi, spec.lead);
    for (const doi of spec.papers) assert(actual[i].papers.some(item => item.doi === doi), doi);
    for (const code of spec.structures) assert(actual[i].structures.some(item => item.code === code), code);
  }
});

const focusItems = [
  paper('fixation',{title:'Dynamics of nitrogen fixation in rhizobial root nodules',
    directions:['生物固氮','根瘤共生'],pdbEntries:[{pdbId:'9X2R'}],journalImpactFactor:8}),
  paper('peptide',{title:'CTNIP peptides activate plant receptors',directions:['植物小肽与受体'],source:'New Phytologist',journalImpactFactor:10}),
  paper('ai',{title:'Deep learning for research image curation',directions:['AI 辅助科研']}),
  paper('general',{title:'A distant genomics analysis across mammalian species',source:'Nature',impactFactor:64})
];

test('different research directions yield distinct top reads and ignore journal impact factor', () => {
  for (const [directions, expected] of [[['生物固氮','根瘤共生'],'fixation'],[['植物小肽与受体'],'peptide'],[['AI 辅助科研'],'ai']]) {
    const [top] = rankItems(focusItems,{today,directions,limit:1});
    assert.equal(top.item.id, expected);
    assert(top.explainReason.includes(directions[0]));
    assert.doesNotMatch(top.explainReason, /\d+\s*[%％]/);
  }
  assert.match(rankItems(focusItems,{today,directions:['生物固氮'],limit:1})[0].explainReason, /关联实验结构 9X2R/);
  assert.equal(rankItems(focusItems,{today,keywords:['SCREW'],journals:['New Phytologist'],limit:1})[0].item.id,'peptide');
  assert.equal(rankItems(focusItems,{today,localSignals:{keywords:['deep learning']},limit:1})[0].item.id,'ai');
});

test('normalizes arbitrary weights in order, follows verified author identities, and uses actual online dates', () => {
  const id = '0000-0002-9894-1735';
  const school = '华中农业大学';
  const following = [{kind:'person',name:'Shutong Xu',institution:school,orcid:id}];
  const papers = [
    paper('relevant',{title:'Nitrogen fixation in root nodules',date:'2026-09-01',directions:['生物固氮']}),
    paper('fresh',{title:'First online article',date:'2027-02-01',record:{electronicPublicationDate:today}}),
    paper('verified',{title:'An established article',date:'2026-06-15',identities:[{name:'Shutong Xu',orcid:id,institution:'Huazhong Agricultural University'}]}),
    paper('school',{title:'A school article',identities:[{name:'Other Author',institution:school}]}),
    paper('same-name',{title:'An article with a named author',identities:[{name:'Shutong Xu',institution:'Other University'}]}),
    paper('future',{title:'Future issue without known online release',date:'2027-02-02'}),
    paper('indexed',{title:'Index record without known online release',date:'2027-02-01',record:{firstIndexDate:today}})
  ];
  const opts = {today, directions:['生物固氮'], school, following, limit:10, exploreRatio:0};
  const defaults = rankItems(papers,opts);
  assert.deepEqual(defaults, rankItems(papers,{...opts,weights:[35,20,20,15,10]}));
  assert.deepEqual(defaults, rankItems(papers,{...opts,weights:[70,40,40,30,20]}));
  assert.deepEqual(defaults, rankItems(papers,{...opts,weights:[0,0,0,0,0]}));
  assert.equal(defaults[0].item.id,'relevant');
  assert(!defaults.some(row => ['future','indexed'].includes(row.item.id)));
  assert.equal(rankItems(papers,{...opts,weights:[0,100,0,0,0]})[0].item.id,'fresh');
  assert.equal(rankItems(papers,{...opts,weights:[0,100,0,0,0]})[0].publicDate,today);
  const authorWeighted = rankItems(papers,{...opts,weights:{relevance:0,timeliness:0,following:10,reliability:0,novelty:0}});
  assert.equal(authorWeighted[0].item.id,'verified');
  assert.equal(authorWeighted[0].score,1);
  assert.equal(authorWeighted[1].item.id,'school');
  assert.equal(authorWeighted.find(row => row.item.id === 'same-name').score,0);
  assert.match(authorWeighted[0].explainReason,/ORCID 与机构核验/);
});

test('applies source reliability and novelty weights independently and reranks duplicate themes', () => {
  const redundant = ['a','b'].map(id => paper(id,{title:'NSP1 NSP2 controls root nodule reactions in Medicago'}));
  const other = paper('z',{title:'An alternate result about nitrogenase in soybean'});
  const pre = paper('pre',{status:'预印本',title:'A new result on nitrogenase',date:today,source:'bioRxiv',impactFactor:100});
  const exp = structure('9X2R',{method:'cryo-EM',title:'NFR1 structure'});
  const predicted = {id:'prediction',kind:'structure',status:'预测模型',code:'AF-Q9M7K4-F1',title:'Predicted HAK model',modelDate:today};
  const quality = rankItems([pre,predicted,exp,other],{today,weights:[0,0,0,100,0],exploreRatio:0});
  assert.deepEqual(quality.map(row => row.item.id), ['z','pdb:9X2R','prediction','pre']);
  const noveltyOnly = {today,weights:[0,0,0,0,100],exploreRatio:0};
  assert.deepEqual(rankItems([...redundant,other],noveltyOnly).map(row => row.item.id), ['a','z','b']);
  assert.match(rankItems([exp,other],noveltyOnly)[0].explainReason,/新公开冷冻电镜结构 9X2R/);
});

test('reserves a high-quality cross-direction slot and preserves the explicit direction filter', () => {
  const preferred = Array.from({length:6},(_,i) => paper('nodule-' + i,{title:'Root nodule signalling ' + i,directions:['根瘤共生']}));
  const exploration = structure('8WEC',{title:'HSL3 receptor',method:'cryo-EM',directions:['植物小肽与受体']});
  const lower = paper('adjacent-pre',{status:'预印本',date:today,title:'AI model for microscopy',directions:['AI 辅助科研']});
  const opts = {today,directions:['根瘤共生'],limit:5};
  const ranked = rankItems([...preferred,lower,exploration],opts);
  assert.equal(ranked.filter(item => item.explore).length,1);
  assert.equal(ranked.at(-1).item.id, 'pdb:8WEC');
  assert.match(ranked.at(-1).explainReason,/跨方向探索 · 新公开冷冻电镜结构 8WEC/);
  assert(rankItems([...preferred,exploration],{...opts,exploreRatio:0}).every(row => !row.explore && row.item.kind === 'paper'));
  assert(rankItems([...preferred,exploration],{...opts,direction:'根瘤共生'}).every(row => !row.explore && row.item.kind === 'paper'));
  assert(rankItems([...preferred,lower],opts).every(row => !row.explore));
});

test('Mode A tags evidence genres precisely and marks absent evidence as unverified', () => {
  const genres = [
    [{...paper('pre'),status:'预印本'},'[预印本·未经同行评审]'], [paper('published'),'[正式发表]'],
    [{kind:'news',status:'机构新闻'},'[机构新闻]'], [paper('editorial',{status:'编辑评论'}),'[编辑评论]'],
    [structure('9X2R'),'[实验结构]'], [structure('9X2R',{status:'待发表结构'}),'[实验结构]'],
    [{status:'预测模型',code:'AF-Q9M7K4-F1'},'[预测模型]'], [{status:'数据库公告'},'[数据库公告]'],
    [{status:'软件更新'},'[软件更新]']
  ];
  for (const [item,label] of genres) {
    const digest = buildModeADigest(item);
    assert.equal(digest.label,label);
    assert(digest.summary.startsWith(label));
    assert.match(digest.summary,/待核实/);
  }
  const missing = buildModeADigest(paper('missing',{title:'SPINDLY identified by cryo-EM',summary:'Invented mechanism and results.'}));
  assert.match(missing.summary,/摘要未收录，具体机制待核实原文/);
  assert.deepEqual(missing.evidence,[]);
  assert.deepEqual(missing.targets,[]);
  assert.deepEqual(missing.methods,[]);
  assert.doesNotMatch(missing.summary,/SPINDLY|冷冻电镜|Invented/);
  const predicted = buildModeADigest({status:'预测模型',code:'AF-Q9M7K4-F1',resolution:2.0,method:'AlphaFold'});
  assert.doesNotMatch(predicted.summary,/分辨率|实验结构/);
});

test('Mode A preserves source excerpts, uncertainty and structure metadata without rewriting the evidence', () => {
  const url = doiUrl('10.1000/evidence');
  const item = paper('evidence',{url,abstractText:'<p>We used cryo-EM and site-directed mutagenesis.</p><p>We show that HSL3 may bind CTNIP under these conditions.</p>'});
  const digest = buildModeADigest(item);
  assert.deepEqual(digest.methods, ['冷冻电镜','遗传突变']);
  assert.deepEqual(digest.targets, ['HSL3','CTNIP']);
  assert.deepEqual(digest.evidence, [{field:'abstractText',source:'Plant Physiology',url,
    excerpt:'We show that HSL3 may bind CTNIP under these conditions.'}]);
  assert.match(digest.summary,/may bind/);
  const official = buildModeADigest({status:'数据库公告',source:'wwPDB',url:'https://wwpdb.org/news/notice',
    announcementText:'新版归档已发布。该公告说明了获取归档的方式。'});
  assert.equal(official.evidence[0].excerpt, '新版归档已发布。');
  const exp = buildModeADigest(structure('9X2R',{method:'ELECTRON MICROSCOPY',resolution:2.3,species:'Medicago truncatula'}));
  assert.match(exp.summary,/电子显微镜.*2\.3 Å.*Medicago truncatula/);
  assert.doesNotMatch(exp.summary,/冷冻电镜/);
  assert.match(exp.evidence[0].url,/rcsb\.org\/structure\/9X2R$/);
});

test('daily briefing uses cached Mode B where present, synthesizes Mode A elsewhere, and respects editions', () => {
  const cached = {keyFindings:'已缓存的解读',whyWatch:'已缓存关注理由'};
  const first = paper('cached',{doi:'10.1000/cached',title:'Cached public research',date:'2027-01-20',
    electronicPublicationDate:'2026-12-29',digest:cached});
  const second = paper('uncached',{title:'Uncached public research',doi:'10.1000/uncached'});
  const future = paper('future-issue',{title:'Future issue',date:'2027-01-21',digest:cached});
  const event = {id:'calendar:conference',kind:'calendar',status:'学术会议',title:'Conference',source:'Host',url:'https://host.example/event',
    event:{start:'2027-02-01'}};
  const oldEvent = {...event,id:'calendar:past',event:{start:'2026-12-25'}};
  const result = composeDailyBriefing({papers:[first,second,future],events:[event,oldEvent]}, {date:today,mode:'detail'});
  assert.equal(result.date,today);
  assert.equal(result.reads.length,2);
  assert.equal(result.reads.find(x => x.item.id === 'cached').digest,cached);
  assert.match(result.reads.find(x => x.item.id === 'uncached').digest.summary,/待核实/);
  assert.deepEqual(result.events.map(item => item.id),[event.id]);
  assert.match(result.markdown,/已缓存的解读/);
  assert.match(result.markdown,/https:\/\/doi\.org\/10\.1000\/uncached/);
  assert.match(result.markdown,/Cached public research.*2026-12-29/);
  assert.doesNotMatch(result.markdown,/Future issue|2027-01-20/);
});
