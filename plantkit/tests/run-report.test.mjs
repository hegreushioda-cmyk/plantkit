import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {RUN_REPORT_VERSION, buildRunReport, formatRunSummary} from '../pipeline/run-report.mjs';

const D = globalThis.PlantDiscovery;
const plantkitDir = fileURLToPath(new URL('..', import.meta.url));
const sampleSnapshot = JSON.parse(fs.readFileSync(path.join(plantkitDir, 'data', 'discovery.json'), 'utf8'));

test('first run and --fresh produce baseline=false with null increments', () => {
  const rows = [
    { source: 'MED', id: '10001', pmid: '10001', doi: '10.1038/s41477-026-00001-1', fulltextAvailable: true },
    { source: 'PDB', id: '9PT6', title: 'Structure A' },
  ];

  const firstRun = buildRunReport(null, rows);
  assert.deepEqual(firstRun, {
    version: RUN_REPORT_VERSION,
    baseline: false,
    added: null,
    removed: null,
    fulltextAdded: null,
    total: 2,
  });

  const undefRun = buildRunReport(undefined, rows);
  assert.deepEqual(undefRun, firstRun);

  const invalidBaseline = buildRunReport({ notRows: true }, rows);
  assert.deepEqual(invalidBaseline, firstRun);

  const freshRun = buildRunReport(rows, rows, { fresh: true });
  assert.deepEqual(freshRun, {
    version: 1,
    baseline: false,
    added: null,
    removed: null,
    fulltextAdded: null,
    total: 2,
  });

  const emptyCurrent = buildRunReport(null, []);
  assert.deepEqual(emptyCurrent, {
    version: 1,
    baseline: false,
    added: null,
    removed: null,
    fulltextAdded: null,
    total: 0,
  });
});

test('identical snapshots report zero added, removed, and fulltextAdded', () => {
  const report = buildRunReport(sampleSnapshot.rows, sampleSnapshot.rows.map(r => ({ ...r })));
  assert.deepEqual(report, {
    version: 1,
    baseline: true,
    added: 0,
    removed: 0,
    fulltextAdded: 0,
    total: sampleSnapshot.rows.length,
  });
  // Exactly the 6 allowed aggregate keys.
  assert.deepEqual(
    Object.keys(report).sort(),
    ['added', 'baseline', 'fulltextAdded', 'removed', 'total', 'version'],
  );
});

test('additions and removals track exact final retained delta', () => {
  const prev = [
    { source: 'MED', id: '10001', pmid: '10001', doi: '10.1038/s41477-026-00001-1' },
    { source: 'MED', id: '10002', pmid: '10002', doi: '10.1038/s41477-026-00002-2' },
    { source: 'OA', id: 'W7000000001' },
  ];
  const curr = [
    { source: 'MED', id: '10001', pmid: '10001', doi: '10.1038/s41477-026-00001-1' },
    { source: 'MED', id: '10003', pmid: '10003', doi: '10.1038/s41477-026-00003-3' },
    { source: 'MED', id: '10004', pmid: '10004', doi: '10.1038/s41477-026-00004-4', fulltextAvailable: true },
  ];
  const report = buildRunReport(prev, curr);
  assert.deepEqual(report, {
    version: 1,
    baseline: true,
    added: 2,
    removed: 2,
    fulltextAdded: 0, // New paper with fulltextAvailable must NOT increment fulltextAdded.
    total: 3,
  });
  assert.equal(prev.length + report.added - report.removed, report.total);
});

test('backfilled DOI, normalized DOI, PMID, PMCID, and source:id aliases prevent false additions', () => {
  const prev = [
    // Will gain DOI via backfill while keeping PMID
    { source: 'MED', id: '20001', pmid: '20001', title: 'Alpha paper' },
    // Will gain DOI while keeping PMCID across sources
    { source: 'EPMC', id: '30001', pmcid: 'pmc123456', title: 'Beta paper' },
    // Will gain DOI while keeping OpenAlex source:id
    { source: 'OA', id: 'W9000000001', title: 'Gamma paper' },
    // Will normalize DOI casing/prefix and change source
    { source: 'EPMC', id: '40001', doi: 'https://doi.org/10.1038/S41477-026-00009-9', title: 'Delta paper' },
    // TBP PDB entry stays matched by source:id even before DOI arrives
    { source: 'PDB', id: '9T9Q', title: 'Epsilon structure' },
  ];
  const curr = [
    { source: 'EPMC', id: '99999', pmid: '20001', doi: '10.1038/s41477-026-10001-1', title: 'Alpha paper' },
    { source: 'OA', id: 'W7777777', pmcid: 'PMC123456', doi: '10.1038/s41477-026-10002-2', title: 'Beta paper' },
    { source: 'OA', id: 'W9000000001', doi: '10.1038/s41477-026-10003-3', title: 'Gamma paper' },
    { source: 'MED', id: '40002', doi: 'doi:10.1038/s41477-026-00009-9', title: 'Delta paper' },
    { source: 'PDB', id: '9T9Q', doi: '10.1038/s41477-026-10004-4', title: 'Epsilon structure' },
  ];

  const report = buildRunReport(prev, curr);
  assert.deepEqual(report, {
    version: 1,
    baseline: true,
    added: 0,
    removed: 0,
    fulltextAdded: 0,
    total: 5,
  });
});

test('fulltextAvailable transitions only count on matched existing records', () => {
  const prev = [
    { source: 'MED', id: '50001', pmid: '50001', doi: '10.1038/a', fulltextAvailable: false },
    { source: 'MED', id: '50002', pmid: '50002', doi: '10.1038/b', fulltextAvailable: true },
    { source: 'MED', id: '50003', pmid: '50003', doi: '10.1038/c', fulltextAvailable: true },
    // Existing without DOI, gains both DOI and fulltextAvailable
    { source: 'MED', id: '50004', pmid: '50004' },
  ];
  const curr = [
    { source: 'MED', id: '50001', pmid: '50001', doi: '10.1038/a', fulltextAvailable: true }, // +1 fulltextAdded
    { source: 'MED', id: '50002', pmid: '50002', doi: '10.1038/b', fulltextAvailable: true }, // unchanged
    { source: 'MED', id: '50003', pmid: '50003', doi: '10.1038/c', fulltextAvailable: false }, // lost -> not counted
    { source: 'EPMC', id: '88888', pmid: '50004', doi: '10.1038/d', fulltextAvailable: true }, // +1 fulltextAdded
    { source: 'MED', id: '50005', pmid: '50005', doi: '10.1038/e', fulltextAvailable: true }, // added -> NOT fulltextAdded
  ];

  const report = buildRunReport(prev, curr);
  assert.deepEqual(report, {
    version: 1,
    baseline: true,
    added: 1,
    removed: 0,
    fulltextAdded: 2,
    total: 5,
  });
});

test('different DOIs, preprint vs published versions, and title-only matches are never merged', () => {
  const sharedTitle = 'Structural basis of legume nodulation receptor signaling and peptide recognition';
  const prev = [
    // Different valid DOI sharing the same PMID and title
    { source: 'PPR', id: '10.1101/2026.01.01.1', doi: '10.1101/2026.01.01.1', pmid: '60001', title: sharedTitle, flags: ['预印本'] },
    // Same title, different source/id, no shared identifier
    { source: 'MED', id: '60002', title: sharedTitle, flags: ['正式发表'] },
    // Different valid DOIs sharing the same PMCID
    { source: 'EPMC', id: '60003', doi: '10.1038/version-1', pmcid: 'PMC999999', title: 'Versioned paper' },
    // Same PMID without DOI, opposite preprint/published flags
    { source: 'PPR', id: '60004', pmid: '60004', title: 'No DOI preprint', flags: ['预印本'] },
  ];
  const curr = [
    { source: 'MED', id: '60001', doi: '10.1038/s41477-026-60001-1', pmid: '60001', title: sharedTitle, flags: ['正式发表'] },
    { source: 'OA', id: 'W60002', title: sharedTitle, flags: ['正式发表'] },
    { source: 'EPMC', id: '60003', doi: '10.1038/version-2', pmcid: 'PMC999999', title: 'Versioned paper' },
    { source: 'MED', id: '60004', pmid: '60004', title: 'No DOI preprint', flags: ['正式发表'] },
  ];

  const report = buildRunReport(prev, curr);
  assert.deepEqual(report, {
    version: 1,
    baseline: true,
    added: 4,
    removed: 4,
    fulltextAdded: 0,
    total: 4,
  });

  // Exact DOI match takes priority over weaker PMID alias regardless of array order.
  const prev2 = [
    { source: 'MED', id: '70001', pmid: '70001', doi: '10.1038/exact-a' },
    { source: 'MED', id: '70002', pmid: '70001' },
  ];
  const curr2 = [
    { source: 'MED', id: '70002', pmid: '70001', doi: '10.1038/new-b', fulltextAvailable: true },
    { source: 'MED', id: '70001', pmid: '70001', doi: '10.1038/exact-a' },
  ];
  assert.deepEqual(buildRunReport(prev2, curr2), {
    version: 1,
    baseline: true,
    added: 0,
    removed: 0,
    fulltextAdded: 1,
    total: 2,
  });

  // Splitting one DOI-less record into two distinct DOIs counts the extra one as added.
  const splitPrev = [{ source: 'MED', id: '80001', pmid: '80001' }];
  const splitCurr = [
    { source: 'MED', id: '80001', pmid: '80001', doi: '10.1038/split-a' },
    { source: 'MED', id: '80002', pmid: '80001', doi: '10.1038/split-b', fulltextAvailable: true },
  ];
  assert.deepEqual(buildRunReport(splitPrev, splitCurr), {
    version: 1,
    baseline: true,
    added: 1,
    removed: 0,
    fulltextAdded: 0,
    total: 2,
  });
});

test('malformed DOI strings are not treated as canonical matches', () => {
  const prev = [{ source: 'MED', id: '90001', doi: 'invalid', title: 'Bad A' }];
  const curr = [{ source: 'OA', id: 'W90002', doi: 'invalid', title: 'Bad B' }];
  assert.deepEqual(buildRunReport(prev, curr), {
    version: 1,
    baseline: true,
    added: 1,
    removed: 1,
    fulltextAdded: 0,
    total: 1,
  });
  assert.equal(D.validDoi('invalid'), '');
});

test('formatRunSummary preserves known state counts without leaking errors or unknown keys', () => {
  const errorSentinel = 'plantkit-error-sentinel-do-not-emit';
  const report = { version: 1, baseline: true, added: 3, removed: 1, fulltextAdded: 2, total: 260 };
  const states = {
    epmc: { state: 'ok', count: 84, examined: 84 },
    med: { state: 'failed', count: 0, examined: 0, error: `raw upstream error ${errorSentinel}` },
    bio: { state: 'partial', count: 12, examined: 50, error: 'HTTP 429' },
    unknownSource: { state: 'ok', count: 9, examined: 9 },
    'bad-key!': { state: 'ok', count: 1, examined: 1 },
  };
  const summary = formatRunSummary(report, states);
  assert.match(summary, /total=260, added=3, removed=1, fulltextAdded=2/);
  assert.match(summary, /epmc:ok\(84\/84\)/);
  assert.match(summary, /med:failed\(0\/0\)/);
  assert.match(summary, /bio:partial\(12\/50\)/);
  assert.match(summary, /not net library additions/);
  assert(!summary.includes(errorSentinel));
  assert(!summary.includes('raw upstream error'));
  assert(!summary.includes('HTTP 429'));
  assert(!summary.includes('unknownSource'));
  assert(!summary.includes('bad-key'));

  const noBaseline = formatRunSummary({ version: 1, baseline: false, added: null, removed: null, fulltextAdded: null, total: 10 }, {});
  assert.match(noBaseline, /total=10, baseline=none \(added=n\/a, removed=n\/a, fulltextAdded=n\/a\)/);
});

test('collect.mjs persists runReport and preserves upstream states offline', () => {
  const collectSrc = fs.readFileSync(path.join(plantkitDir, 'pipeline', 'collect.mjs'), 'utf8');
  assert.match(collectSrc, /buildRunReport\(previousRows,\s*data\.rows,\s*\{\s*fresh:\s*isFresh\s*\}\)/);
  assert.match(collectSrc, /data\.states\s*=\s*\{\s*\.\.\.stored\?\.states,\s*\.\.\.data\.states\s*\}/);

  // Execute collect.mjs against a mocked local fetch inside an isolated OS temp directory.
  const tmpRoot = fs.mkdtempSync(path.join(tmpdir(), 'plantkit-run-report-'));
  const runTmpDir = path.join(tmpRoot, 'tmp');
  fs.mkdirSync(path.join(tmpRoot, 'plantkit', 'data'), { recursive: true });
  fs.mkdirSync(runTmpDir, { recursive: true });
  const stepSummaryPath = path.join(tmpRoot, 'step-summary.md');
  try {
    // Copy minimal runtime files needed by collect.mjs into temp workspace
    for (const rel of [
      'discovery.js',
      'pipeline/collect.mjs',
      'pipeline/run-report.mjs',
      'pipeline/openalex.mjs',
      'pipeline/pmc-fulltext.mjs',
      'pipeline/sources/citation.mjs',
      'pipeline/sources/preprints.mjs',
    ]) {
      const dst = path.join(tmpRoot, 'plantkit', rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(plantkitDir, rel), dst);
    }

    const mockFetchPath = path.join(tmpRoot, 'mock-fetch.mjs');
    fs.writeFileSync(mockFetchPath, `
const mode = process.env.MOCK_MODE || 'run1';
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('europepmc/webservices/rest/search')) {
    const isBackfill = u.includes('DOI%3A') || u.includes('DOI:');
    if (isBackfill) {
      return Response.json({ resultList: { result: [] } });
    }
    const base = {
      source: 'MED', id: '91001', pmid: '91001', pmcid: 'PMC91001',
      title: 'Arabidopsis MIK2-BAK1 receptor recognizes SCOOP peptide ligand',
      abstractText: 'Structural analysis of receptor-like kinase BAK1 and MIK2 binding SCOOP peptide in Arabidopsis.',
      firstPublicationDate: '2026-12-20', pubTypeList: { pubType: ['Journal Article'] },
    };
    const rows = mode === 'run1'
      ? [base, {
          source: 'MED', id: '91002', pmid: '91002', doi: '10.1038/s41477-026-91002-2',
          title: 'Root nodulation in soybean legume symbiosis',
          abstractText: 'Symbiotic nitrogen fixation and root nodule development in soybean.',
          firstPublicationDate: '2026-12-19', pubTypeList: { pubType: ['Journal Article'] },
        }]
      : [{
          ...base,
          doi: '10.1038/s41477-026-91001-1',
        }, {
          source: 'MED', id: '91003', pmid: '91003', doi: '10.1038/s41477-026-91003-3',
          title: 'Plant enzyme glycosyltransferase cryo-EM structure',
          abstractText: 'Cryo-EM structural basis of plant glycosyltransferase substrate specificity.',
          firstPublicationDate: '2026-12-21', pubTypeList: { pubType: ['Journal Article'] },
        }];
    return Response.json({ hitCount: rows.length, resultList: { result: rows } });
  }
  if (u.includes('fullTextXML')) {
    if (mode === 'run1') {
      return new Response('not found', { status: 404 });
    }
    return new Response('<article><body><sec><title>Results</title><p>Body text.</p></sec></body></article>', { status: 200 });
  }
  if (u.includes('eutils.ncbi.nlm.nih.gov')) {
    return new Response('bad request', { status: 400 });
  }
  throw new Error('Unexpected fetch in offline test: ' + u);
};
`);

    const runCollect = (extraArgs, mockMode) => {
      const res = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(mockFetchPath).href, path.join(tmpRoot, 'plantkit', 'pipeline', 'collect.mjs'), '--days', '30', '--end', '2026-12-29', '--profile', 'ci', '--sources', 'epmc,med', ...extraArgs],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            TEMP: runTmpDir,
            TMP: runTmpDir,
            TMPDIR: runTmpDir,
            MOCK_MODE: mockMode,
            GITHUB_STEP_SUMMARY: stepSummaryPath,
          },
        },
      );
      assert.equal(res.status, 0, res.stderr || res.stdout);
      const saved = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'plantkit', 'data', 'discovery.json'), 'utf8'));
      return { res, saved };
    };

    // Run 1: no previous snapshot -> baseline=false
    const r1 = runCollect([], 'run1');
    assert.deepEqual(r1.saved.runReport, {
      version: 1,
      baseline: false,
      added: null,
      removed: null,
      fulltextAdded: null,
      total: 2,
    });
    assert.equal(r1.saved.states.epmc.state, 'ok');
    assert.equal(r1.saved.states.epmc.count, 2);
    assert.equal(r1.saved.states.epmc.examined, 2);
    assert.equal(r1.saved.states.med.state, 'failed');
    assert.equal(r1.saved.states.med.count, 0);
    assert.equal(r1.saved.states.med.examined, 0);
    assert(r1.saved.states.med.error);

    // Run 2: 91001 gained DOI + fulltextAvailable (matched by PMID), 91003 added, 91002 retained via merge
    const r2 = runCollect([], 'run2');
    assert.deepEqual(r2.saved.runReport, {
      version: 1,
      baseline: true,
      added: 1,
      removed: 0,
      fulltextAdded: 1,
      total: 3,
    });
    assert.equal(r2.saved.states.epmc.state, 'ok');
    assert.equal(r2.saved.states.med.state, 'failed');
    assert.match(r2.res.stdout, /Run report: total=3, added=1, removed=0, fulltextAdded=1/);
    assert.match(r2.res.stdout, /epmc:ok\(2\/2\)/);
    assert.match(r2.res.stdout, /med:failed\(0\/0\)/);
    assert(!fs.readFileSync(stepSummaryPath, 'utf8').includes('HTTP 400'));

    // Run 3: --fresh ignores stored snapshot -> baseline=false
    const r3 = runCollect(['--fresh'], 'run2');
    assert.deepEqual(r3.saved.runReport, {
      version: 1,
      baseline: false,
      added: null,
      removed: null,
      fulltextAdded: null,
      total: 2,
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
