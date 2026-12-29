import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import '../discovery.js';
import '../studio.js';
import { parseJatsFullText } from '../pipeline/pmc-fulltext.mjs';
import { fulltextPromptVersion, fulltextHash, digestCandidates, validate } from '../pipeline/analyze.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const D = globalThis.PlantDiscovery;
const S = globalThis.PlantStudio;

const discovery = JSON.parse(readFileSync(join(root, 'data/discovery.json'), 'utf8'));
const digests = JSON.parse(readFileSync(join(root, 'data/digests.json'), 'utf8'));

function sliceWindow(days) {
  const end = discovery.end;
  const from = D.shift(end, -(days - 1));
  const nowMs = D.ordinal(end);
  return {
    from,
    end,
    rows: discovery.rows.filter(r => D.ageMatch(r, 'published', { from, to: end }, nowMs))
  };
}

test('buildDailyProgress computes exact real metrics on 7-day and 30-day discovery slices', () => {
  const w7 = sliceWindow(7);
  const p7 = S.buildDailyProgress(w7.rows, digests, {
    windowLabel: '近 7 天',
    states: discovery.states,
    updatedAt: discovery.updatedAt
  });

  // Independent recount
  const rel7 = w7.rows.filter(r => D.assess(r).level > 0 || D.isLab(r));
  const dig7 = rel7.filter(r => Boolean(digests[D.identity(r)]));
  const expectedPct7 = rel7.length ? Math.round((dig7.length / rel7.length) * 100) : 0;

  assert.equal(p7.windowLabel, '近 7 天');
  assert.equal(p7.totalRelevant, rel7.length);
  assert.equal(p7.digestedCount, dig7.length);
  const fullCount = rows => rows.filter(r => digests[D.identity(r)]?.promptVersion === fulltextPromptVersion).length;
  assert.equal(p7.fulltextDigestedCount, fullCount(dig7));
  if (process.env.PLANTKIT_ALLOW_PARTIAL_DIGESTS !== '1') {
    assert.ok(p7.fulltextDigestedCount >= 1);
  }
  assert.equal(p7.abstractDigestedCount, dig7.length - fullCount(dig7));
  assert.equal(p7.pendingCount, rel7.length - dig7.length);
  assert.equal(p7.coveragePct, expectedPct7);
  assert.equal(p7.byArea.length, 3);
  assert.deepEqual(p7.byArea.map(b => b.area), D.areas);
  assert.equal(p7.byArea.reduce((s, b) => s + b.digested, 0), p7.digestedCount);
  assert.equal(p7.pdbCount, rel7.filter(r => r.pdbEntries?.length > 0).length);
  assert.equal(p7.preprintCount, rel7.filter(r => D.typesOf(r).includes('预印本') || r.source === 'PPR' || /^10\.(?:1101|64898|21203|20944)\//i.test(D.doi(r.doi || ''))).length);
  assert.equal(p7.labCount, rel7.filter(r => D.isLab(r)).length);

  // Zero fabrication: highlights strictly come from digested papers in window
  assert.ok(p7.highlights.length <= 5);
  assert.equal(p7.highlights.length, Math.min(5, dig7.length));
  for (const h of p7.highlights) {
    assert.ok(digests[h.id], `highlight ${h.id} must exist in digests.json`);
    assert.equal(h.analysisScope, digests[h.id].analysisScope);
    assert.equal(h.titleZh, digests[h.id].titleZh);
    assert.equal(h.oneLiner, digests[h.id].oneLiner);
  }

  // Real sourceProgress reflects discovery.states (whether med failed locally or succeeded in CI)
  const stateValues = Object.values(discovery.states);
  assert.equal(p7.sourceProgress.total, stateValues.length);
  assert.equal(p7.sourceProgress.failed, stateValues.filter(s => s.state === 'failed').length);
  assert.equal(p7.sourceProgress.ok, stateValues.filter(s => s.state === 'ok').length);

  // 30-day slice check
  const w30 = sliceWindow(30);
  const p30 = S.buildDailyProgress(w30.rows, digests, { windowLabel: '近 30 天', states: discovery.states });
  assert.ok(p30.totalRelevant >= p7.totalRelevant);
  assert.ok(p30.digestedCount >= p7.digestedCount);
  assert.equal(p30.fulltextDigestedCount, fullCount(w30.rows.filter(r => D.assess(r).level > 0 || D.isLab(r))));
  assert.ok(fullCount(discovery.rows) >= 2);
  if (process.env.PLANTKIT_ALLOW_PARTIAL_DIGESTS !== '1') {
    assert.ok(p30.fulltextDigestedCount >= 4);
  }
  assert.equal(p30.abstractDigestedCount + p30.fulltextDigestedCount, p30.digestedCount);
  assert.equal(p30.pendingCount + p30.digestedCount, p30.totalRelevant);
  assert.equal(p30.highlights.length, Math.min(5, p30.digestedCount));
});

test('renderProgressStripHTML and renderRefreshProgressHTML escape untrusted content cleanly', () => {
  const xssRow = {
    source: 'MED',
    id: '99999999',
    doi: '10.1000/xss-test',
    title: '<script>alert(1)</script> Arabidopsis receptor peptide',
    abstractText: 'Arabidopsis receptor-like kinase BAK1 binds peptide ligand.',
    firstPublicationDate: '2026-12-28',
    flags: ['正式发表']
  };
  const xssDigest = {
    titleZh: '<img src=x onerror=alert(2)> 中文标题',
    oneLiner: '<b>突破</b> "quoted"',
    area: '胞外信号感知与传递',
    priority: '值得精读',
    analysisScope: '基于摘要',
    promptVersion: 'xu-abstract-1'
  };
  const progress = S.buildDailyProgress([xssRow], { '10.1000/xss-test': xssDigest }, {
    windowLabel: '<svg onload=alert(3)> 近 7 天',
    states: { med: { state: 'failed', error: '<script>bad</script>' }, epmc: { state: 'ok', count: 10, examined: 10 } }
  });

  const stripHtml = S.renderProgressStripHTML(progress);
  assert.ok(!stripHtml.includes('<script>'));
  assert.ok(!stripHtml.includes('<img src=x'));
  assert.ok(!stripHtml.includes('<svg onload='));
  assert.ok(stripHtml.includes('&lt;img src=x onerror=alert(2)&gt;'));
  assert.ok(stripHtml.includes('data-paper-id="10.1000/xss-test"'));
  assert.ok(stripHtml.includes('<details class="studio-pulse">'));

  const refreshHtml = S.renderRefreshProgressHTML(
    {
      epmc: { state: 'ok', count: 12, examined: 12 },
      med: { state: 'failed', count: 0, examined: 0, error: '<script>err</script>' },
      bio: { state: 'running' }
    },
    ['epmc', 'med', 'bio', 'pdb']
  );
  assert.ok(!refreshHtml.includes('<script>'));
  assert.ok(refreshHtml.includes('&lt;script&gt;err&lt;/script&gt;'));
  assert.ok(refreshHtml.includes('data-done="2" data-total="4"'));
  assert.ok(refreshHtml.includes('50%'));
  assert.ok(refreshHtml.includes('RCSB PDB'));

  // Empty progress has honest empty state
  const emptyHtml = S.renderProgressStripHTML(S.buildDailyProgress([], {}));
  assert.ok(emptyHtml.includes('0 / 0 篇'));
  assert.ok(emptyHtml.includes('暂无已验证的 AI 解读亮点'));
});

test('formatLoc / parseLoc / normalizeEvidenceEntry roundtrip and match papers.js schema', () => {
  const cases = [
    { input: { fig: '2c', page: '5' }, formatted: 'Fig. 2c · p.5', parsed: { fig: 'Fig. 2c', page: '5' } },
    { input: { fig: 'Fig. 2c', page: 5 }, formatted: 'Fig. 2c · p.5', parsed: { fig: 'Fig. 2c', page: '5' } },
    { input: { fig: 'Extended Data Fig. 3', page: 'p. 12' }, formatted: 'Extended Data Fig. 3 · p.12', parsed: { fig: 'Extended Data Fig. 3', page: '12' } },
    { input: { fig: 'Table 1', page: '' }, formatted: 'Table 1', parsed: { fig: 'Table 1', page: '' } },
    { input: { fig: '', page: '9-10' }, formatted: 'p.9-10', parsed: { fig: '', page: '9-10' } },
    { input: { fig: '', page: '' }, formatted: '', parsed: { fig: '', page: '' } }
  ];
  for (const c of cases) {
    const f = S.formatLoc(c.input);
    assert.equal(f, c.formatted);
    const p = S.parseLoc(f);
    assert.deepEqual(p, c.parsed);
    assert.equal(S.formatLoc(p), c.formatted);
  }

  // Matches papers.js validateRecord() expectation: exact { quote, loc, comment } strings
  const ev = S.normalizeEvidenceEntry({
    quote: '  BAK1 stabilizes SCOOP binding  ',
    fig: '3a',
    page: '7',
    comment: '  直接支持共受体招募模型  '
  });
  assert.deepEqual(Object.keys(ev).sort(), ['comment', 'loc', 'quote']);
  assert.deepEqual(ev, {
    quote: 'BAK1 stabilizes SCOOP binding',
    loc: 'Fig. 3a · p.7',
    comment: '直接支持共受体招募模型'
  });
  for (const v of Object.values(ev)) assert.equal(typeof v, 'string');

  const evFallback = S.normalizeEvidenceEntry({ quote: 'q', loc: 'Fig. 1b · p.2', comment: 'c' });
  assert.equal(evFallback.loc, 'Fig. 1b · p.2');

  assert.throws(() => S.normalizeEvidenceEntry({ quote: {} }), /文本/);
});

test('createLocalPdfController validates type/size and revokes object URLs leak-free', () => {
  const created = [];
  const revoked = [];
  let seq = 0;
  const fakeUrl = {
    createObjectURL(file) {
      const u = `blob:local/${++seq}/${file.name}`;
      created.push(u);
      return u;
    },
    revokeObjectURL(url) {
      revoked.push(url);
    }
  };

  const ctrl = S.createLocalPdfController({ maxBytes: 1024 * 1024, urlApi: fakeUrl });
  assert.equal(ctrl.current(), null);
  assert.equal(ctrl.close(), false);

  // Reject non-PDF and oversize before touching createObjectURL
  assert.throws(() => ctrl.open({ name: 'notes.html', type: 'text/html', size: 100 }), /PDF/);
  assert.throws(() => ctrl.open({ name: 'fake.pdf', type: 'image/png', size: 100 }), /PDF/);
  assert.throws(() => ctrl.open({ name: 'empty.pdf', type: 'application/pdf', size: 0 }), /为空/);
  assert.throws(() => ctrl.open({ name: 'huge.pdf', type: 'application/pdf', size: 2 * 1024 * 1024 }), /上限/);
  assert.equal(created.length, 0);

  // Valid open
  const f1 = ctrl.open({ name: 'paper1.pdf', type: 'application/pdf', size: 5000 });
  assert.equal(f1.name, 'paper1.pdf');
  assert.equal(f1.size, 5000);
  assert.equal(ctrl.current().url, f1.url);

  // Invalid open must NOT revoke active valid PDF
  assert.throws(() => ctrl.open({ name: 'bad.txt', type: 'text/plain', size: 50 }), /PDF/);
  assert.equal(revoked.length, 0);
  assert.equal(ctrl.current().url, f1.url);

  // Replacing revokes previous URL (empty MIME with .pdf extension supported)
  const f2 = ctrl.open({ name: 'PAPER2.PDF', type: '', size: 8000 });
  assert.deepEqual(revoked, [f1.url]);
  assert.equal(ctrl.current().url, f2.url);

  // Close revokes active URL
  assert.equal(ctrl.close(), true);
  assert.deepEqual(revoked, [f1.url, f2.url]);
  assert.equal(ctrl.current(), null);
  assert.equal(ctrl.close(), false);
});

test('buildComparison and renderComparisonHTML work on 3 real papers and escape XSS', () => {
  const digestedRows = discovery.rows.filter(r => digests[D.identity(r)]).slice(0, 2);
  const pdbRow = discovery.rows.find(r => r.pdbEntries?.length > 0 && !digestedRows.includes(r));
  const picked = [...digestedRows, pdbRow];
  assert.equal(picked.length, 3);

  const readingMap = new Map([
    [D.identity(picked[0]), {
      status: 'reading',
      tags: ['组会', '重点'],
      note: '可对照代表作',
      reader: { question: '钙与肽如何竞争？', conclusion: '结合同一 GAF 口袋', questions: '体内是否成立？' },
      evidence: [{ quote: 'Ca2+ <script>x</script> competes with NOP-1', loc: 'Fig. 3b · p.6', comment: 'ITC 曲线' }]
    }]
  ]);

  const matrix = S.buildComparison(picked, digests, readingMap);
  assert.equal(matrix.count, 3);
  assert.equal(matrix.rows.length, 10);
  assert.deepEqual(
    matrix.rows.map(r => r.label),
    ['标题（中/英）', '期刊与日期', '研究方向', '分析范围', '核心发现', '主要方法', '实验结构', '潜在贡献', '研究局限', '个人图号证据']
  );
  const expectedScope0 = digests[D.identity(picked[0])].analysisScope;
  assert.equal(matrix.items[0].analysisScope, expectedScope0);
  assert.equal(matrix.items[2].structures.includes(pdbRow.pdbEntries[0].pdbId), true);
  assert.equal(matrix.items[0].evidence[0].loc, 'Fig. 3b · p.6');

  const html = S.renderComparisonHTML(matrix);
  assert.ok(html.includes('<table class="studio-compare">'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(html.includes('Fig. 3b · p.6'));
  assert.ok(html.includes(expectedScope0));
  assert.ok(html.includes(matrix.disclaimer));

  // Bounds validation
  assert.throws(() => S.buildComparison([picked[0]], digests, readingMap), /2–6/);
  assert.throws(() => S.buildComparison(discovery.rows.slice(0, 7), digests, readingMap), /6/);
});

test('group-meeting Markdown, Notes Markdown, and BibTeX exporters handle escaping and collisions', () => {
  const realPub = discovery.rows.find(r => r.doi === '10.1038/s41477-026-02377-7') || discovery.rows.find(r => digests[D.identity(r)] && !D.typesOf(r).includes('预印本'));
  const realPre = discovery.rows.find(r => digests[D.identity(r)] && D.typesOf(r).includes('预印本')) ||
    discovery.rows.find(r => D.typesOf(r).includes('预印本'));
  assert.ok(realPub && realPre);

  const readingMap = [
    {
      ...realPub,
      status: 'done',
      tags: ['精读'],
      reader: { question: 'SCREW 如何识别？', conclusion: '促进复合物组装', questions: '与 SCOOP 亲和力差异？' },
      evidence: [{ quote: 'KD = 12 nM', loc: 'Fig. 2a · p.4', comment: '核心定量结果' }]
    }
  ];

  const gmMd = S.exportGroupMeetingMarkdown([realPub, realPre], digests, readingMap, {
    title: '徐曙彤课题组周组会',
    date: '2026-12-29'
  });
  assert.ok(gmMd.startsWith('# 徐曙彤课题组周组会'));
  assert.ok(gmMd.includes('## 一、总体概览'));
  assert.ok(gmMd.includes('## 二、逐篇汇报要点'));
  assert.ok(gmMd.includes('## 三、跨论文对比表'));
  assert.ok(gmMd.includes('基于摘要的条目引用前请核对原文与图表。'));
  assert.ok(gmMd.includes('Fig. 2a · p.4'));
  assert.ok(gmMd.includes('与 SCOOP 亲和力差异？'));

  const notesMd = S.exportNotesMarkdown([realPub], digests, readingMap);
  assert.ok(notesMd.includes('## AI 速读/精读'));
  assert.ok(notesMd.includes('## 个人阅读笔记'));
  assert.ok(notesMd.includes('## 图号与页面证据'));
  assert.ok(notesMd.includes('#精读'));

  // BibTeX escaping, preprint vs article, and key collision deduplication
  const bibRecords = [
    {
      source: 'MED',
      doi: '10.1000/test_doi_1',
      pmid: '12345678',
      title: 'SCREW & BAK1: 50% gain_rate #1',
      authorString: 'Xu S, Li Y',
      journalTitle: 'Nature Plants & More',
      pubYear: '2026',
      flags: ['正式发表']
    },
    {
      source: 'MED',
      doi: '10.1000/test_doi_2',
      title: 'SCREW & BAK1: second paper',
      authorString: 'Xu S, Wang Z',
      journalTitle: 'Nature Plants',
      pubYear: '2026',
      flags: ['正式发表']
    },
    {
      source: 'PPR',
      doi: '10.64898/2026.12.18.775166',
      title: 'Dynamic mechanism_v2 of OsCDS1',
      authorString: 'Zhang A, Chen B',
      journalTitle: 'bioRxiv',
      preprintServer: 'bioRxiv',
      version: 2,
      pubYear: '2026',
      flags: ['预印本']
    }
  ];
  const bib = S.exportBibTeX(bibRecords);
  assert.ok(bib.includes('@article{xu2026screw,'));
  assert.ok(bib.includes('@article{xu2026screwb,'));
  assert.ok(bib.includes('@misc{zhang2026dynamic,'));
  assert.ok(bib.includes('SCREW \\& BAK1: 50\\% gain\\_rate \\#1'));
  assert.ok(bib.includes('journal = {Nature Plants \\& More}'));
  assert.ok(bib.includes('doi = {10.1000/test_doi_1}')); // literal DOI, unescaped underscore
  assert.ok(bib.includes('howpublished = {bioRxiv}'));
  assert.ok(bib.includes('note = {Preprint v2}'));
});

test('PMC full-text pipeline readiness for xu-fulltext-1 candidates in discovery.json', () => {
  // Confirm real PMCID candidates exist in discovery.json
  const targetPmcids = process.env.PLANTKIT_ALLOW_PARTIAL_DIGESTS === '1'
    ? ['PMC11649560', 'PMC9715652']
    : ['PMC11649560', 'PMC9715652', 'PMC13470054'];
  const matched = targetPmcids.map(id => discovery.rows.find(r => r.pmcid === id));
  for (let i = 0; i < targetPmcids.length; i++) {
    assert.ok(matched[i], `expected ${targetPmcids[i]} in discovery.json`);
  }

  // Confirm fulltextAvailable candidates align with analyze.mjs digestCandidates
  const ftCandidates = discovery.rows.filter(r => r.pmcid && r.fulltextAvailable && D.assess(r).level >= 3);
  assert.ok(ftCandidates.length >= 1, 'expected at least 1 L3 fulltextAvailable candidate');
  const allDigestCands = digestCandidates(discovery);
  assert.ok(allDigestCands.length >= 1);
  assert.equal(fulltextPromptVersion, 'xu-fulltext-1');
  assert.equal(typeof validate, 'function');

  // Verify pmc-fulltext.mjs parses JATS XML into a digestInput compatible with fulltextHash + xu-fulltext-1
  const sampleXml = `
    <article>
      <front><article-meta>
        <title-group><article-title>Sample Plant Receptor Study</article-title></title-group>
        <abstract><p>Abstract text for receptor peptide complex.</p></abstract>
      </article-meta></front>
      <body>
        <sec sec-type="results"><title>Results</title><p>Cryo-EM structure (PDB 8WEC) reveals binding pocket.</p></sec>
        <sec sec-type="discussion"><title>Discussion</title><p>Conserved co-receptor recruitment.</p></sec>
      </body>
      <floats-group>
        <fig id="fig1"><label>Fig. 1</label><caption><title>Overview.</title><p>Complex architecture.</p></caption></fig>
      </floats-group>
    </article>`;
  const parsed = parseJatsFullText(sampleXml, 'PMC11649560');
  assert.equal(parsed.pmcid, 'PMC11649560');
  assert.equal(parsed.hasBody, true);
  assert.equal(parsed.figureCount, 1);
  assert.deepEqual(parsed.pdbIdsInText, ['8WEC']);
  assert.match(fulltextHash(parsed.digestInput.text), /^[a-f0-9]{64}$/);
});
