import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import '../discovery.js';
import '../topics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.join(__dirname, '..', 'data', 'discovery.json');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));

const D = globalThis.PlantDiscovery;
const T = globalThis.PlantTopics;

function makeMemoryStorage() {
  const map = new Map();
  let getCalls = 0;
  let setCalls = 0;
  return {
    getItem(k) { getCalls++; return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { setCalls++; map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    _map: map,
    get stats() { return { getCalls, setCalls }; }
  };
}

function makeNodRow(overrides = {}) {
  return {
    source: 'MED',
    id: '100001',
    doi: '10.1000/nod.1',
    title: 'NSP1 and NSP2 regulate root nodulation in legume',
    abstractText: 'Medicago truncatula symbiotic nitrogen fixation and nodule development via Nod factor signaling.',
    journalTitle: 'Plant Cell',
    firstPublicationDate: '2026-12-28',
    ...overrides
  };
}

function makeSignalRow(overrides = {}) {
  return {
    source: 'MED',
    id: '200001',
    doi: '10.1000/sig.1',
    title: 'SCOOP peptide perception by MIK2 and BAK1 co-receptor in Arabidopsis',
    abstractText: 'Plant immunity receptor kinase MIK2 and co-receptor BAK1 complex assembly upon peptide ligand binding.',
    journalTitle: 'Nature Plants',
    firstPublicationDate: '2026-12-27',
    ...overrides
  };
}

function makeEnzymeRow(overrides = {}) {
  return {
    source: 'MED',
    id: '300001',
    doi: '10.1000/enz.1',
    title: 'Cryo-EM structure of Arabidopsis glycosyltransferase reveals catalytic specificity',
    abstractText: 'Plant enzyme active site structural insights and substrate recognition during catalysis.',
    journalTitle: 'Nature Communications',
    firstPublicationDate: '2026-12-26',
    ...overrides
  };
}

test('PlantTopics exports expected API surface and independent storage key', () => {
  assert.equal(typeof T, 'object');
  assert.equal(T.STORAGE_KEY, 'plantkit:topics:read:v1');
  assert.notEqual(T.STORAGE_KEY, 'plantkit:seen:v1');
  assert.notEqual(T.STORAGE_KEY, 'plantkit:profile:v1');
  assert.equal(typeof T.week, 'function');
  assert.equal(typeof T.createTracker, 'function');
  assert.equal(typeof T.markdown, 'function');
});

test('week returns exactly three ordered groups within Beijing 7-day updated window', () => {
  const end = '2026-12-29';
  const rows = [
    makeNodRow({ doi: '10.1000/nod.start', firstPublicationDate: '2026-12-23' }), // boundary in
    makeNodRow({ doi: '10.1000/nod.before', firstPublicationDate: '2026-12-22' }), // boundary out
    makeNodRow({ doi: '10.1000/nod.end', firstPublicationDate: '2026-12-29' }), // boundary in
    makeNodRow({ doi: '10.1000/nod.future', firstPublicationDate: '2026-12-30' }), // future out
    makeNodRow({
      doi: '10.1000/nod.rev-in',
      firstPublicationDate: '2026-11-01',
      revisionDate: '2026-12-25'
    }), // updated in
    makeNodRow({
      doi: '10.1000/nod.rev-future',
      firstPublicationDate: '2026-12-25',
      revisionDate: '2026-12-30'
    }), // updated after end -> out
    makeNodRow({
      doi: '10.1000/nod.epdate',
      firstPublicationDate: '',
      electronicPublicationDate: '2026-12-24'
    }), // updated falls back to electronicPublicationDate
    makeNodRow({
      doi: '10.1000/nod.edat-only',
      firstPublicationDate: '',
      pubmedEntryDate: '2026-12-28'
    }), // entered is NOT updated
    makeNodRow({
      doi: '10.1000/nod.index-only',
      firstPublicationDate: '',
      firstIndexDate: '2026-12-28'
    }), // indexed is NOT updated
    makeNodRow({
      doi: '10.1000/nod.bad-date',
      firstPublicationDate: '2026-02-30'
    }) // invalid calendar date
  ];

  const groups = T.week(rows, end);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.map(g => g.area), [0, 1, 2]);
  assert.deepEqual(
    groups[0].items.map(x => x.row.doi),
    ['10.1000/nod.end', '10.1000/nod.rev-in', '10.1000/nod.epdate', '10.1000/nod.start']
  );
  assert.deepEqual(groups[1].items, []);
  assert.deepEqual(groups[2].items, []);

  // Invalid end or empty rows returns 3 empty groups safely
  assert.deepEqual(T.week(rows, '2026-02-30').map(g => ({ area: g.area, n: g.items.length })), [
    { area: 0, n: 0 }, { area: 1, n: 0 }, { area: 2, n: 0 }
  ]);
  assert.deepEqual(T.week(null, end).map(g => ({ area: g.area, n: g.items.length })), [
    { area: 0, n: 0 }, { area: 1, n: 0 }, { area: 2, n: 0 }
  ]);
});

test('week uses default Beijing dateKey when end is omitted', () => {
  const realNow = Date.now;
  try {
    // 2026-12-28T16:30:00Z is already 2026-12-29T00:30:00+08:00 in Beijing time.
    Date.now = () => Date.parse('2026-12-28T16:30:00Z');
    const groups = T.week([
      makeNodRow({ doi: '10.1000/bj.in', firstPublicationDate: '2026-12-29' }),
      makeNodRow({ doi: '10.1000/bj.start', firstPublicationDate: '2026-12-23' }),
      makeNodRow({ doi: '10.1000/bj.out', firstPublicationDate: '2026-12-22' })
    ]);
    assert.deepEqual(groups[0].items.map(i => i.row.doi), ['10.1000/bj.in', '10.1000/bj.start']);
  } finally {
    Date.now = realNow;
  }
});

test('week excludes cautions, unpublished PDB, and level < 2, while protecting anchors and sorting', () => {
  const end = '2026-12-29';
  const anchor = D.anchors[0]; // area 0, doi 10.1093/plcell/koag161
  const rows = [
    // Level 2 (all signal facets hit in abstract only, no coreTitle or title profile term) newer date
    makeNodRow({
      doi: '10.1000/nod.l2-new',
      title: 'Comparative physiology in soybean',
      abstractText: 'Study of root nodulation and symbiotic nitrogen fixation in soybean.',
      firstPublicationDate: '2026-12-29'
    }),
    // Level 3 older date -> must sort BEFORE Level 2 newer date
    makeNodRow({
      doi: '10.1000/nod.l3-old',
      firstPublicationDate: '2026-12-23'
    }),
    // Level 1 adjacent (direct term in title, no secondary facet) -> excluded
    {
      source: 'MED',
      id: '900001',
      doi: '10.1000/nod.l1',
      title: 'Brief note on nodulation',
      abstractText: 'Unrelated soil survey without secondary facets.',
      firstPublicationDate: '2026-12-28'
    },
    // Representative anchor with minimal text (raw signal < 2) -> protected at level 3
    {
      source: 'MED',
      id: anchor.pmid,
      doi: anchor.doi,
      pmid: anchor.pmid,
      title: 'Short anchor placeholder title',
      abstractText: '',
      firstPublicationDate: '2026-12-27'
    },
    // Anchor outside the 7-day window -> must NOT appear in week report
    {
      source: 'MED',
      id: D.anchors[1].pmid,
      doi: D.anchors[1].doi,
      pmid: D.anchors[1].pmid,
      title: 'SCREW peptide perception in Arabidopsis',
      abstractText: 'Older anchor outside window.',
      firstPublicationDate: '2026-09-17'
    },
    // Cautions -> excluded
    makeNodRow({ doi: '10.1000/nod.erratum', flags: ['更正'], firstPublicationDate: '2026-12-28' }),
    makeNodRow({ doi: '10.1000/nod.retracted', is_retracted: true, firstPublicationDate: '2026-12-28' }),
    makeNodRow({ doi: '10.1000/nod.eoc', types: ['Expression of Concern'], firstPublicationDate: '2026-12-28' }),
    makeNodRow({
      doi: '10.1000/nod.has-err',
      commentCorrectionList: { commentCorrection: [{ type: 'Erratum in' }] },
      firstPublicationDate: '2026-12-28'
    }),
    // Unpublished PDB -> excluded
    {
      source: 'PDB',
      id: '9ABC',
      tbp: true,
      flags: ['待发表'],
      title: 'Cryo-EM structure of Arabidopsis glycosyltransferase active site',
      abstractText: 'Plant enzyme catalytic mechanism and substrate specificity.',
      firstPublicationDate: '2026-12-28'
    },
    // Published PDB with valid DOI -> included
    {
      source: 'PDB',
      id: '9XYZ',
      doi: '10.1000/pdb.pub',
      tbp: false,
      flags: ['正式发表'],
      title: 'Cryo-EM structure of Arabidopsis glycosyltransferase reveals catalytic specificity',
      abstractText: 'Plant enzyme active site structural insights and substrate recognition.',
      firstPublicationDate: '2026-12-28'
    }
  ];

  // Verify fixture signal levels match intended test cases
  assert.equal(D.signals(rows[0])[0].level, 2);
  assert.equal(D.signals(rows[1])[0].level, 3);
  assert.equal(D.signals(rows[2])[0].level, 1);
  // Confirm raw signal for placeholder anchor is indeed < 2
  assert.ok(D.signals(rows[3])[0].level < 2);
  assert.equal(D.assess(rows[3]).known, true);
  assert.equal(D.assess(rows[3]).level, 3);

  const groups = T.week(rows, end);
  assert.deepEqual(
    groups[0].items.map(i => ({ doi: i.row.doi, level: i.level })),
    [
      { doi: anchor.doi, level: 3 },
      { doi: '10.1000/nod.l3-old', level: 3 },
      { doi: '10.1000/nod.l2-new', level: 2 }
    ]
  );
  assert.deepEqual(groups[1].items, []);
  assert.deepEqual(groups[2].items.map(i => i.row.doi), ['10.1000/pdb.pub']);
});

test('week supports multi-area membership, per-group D.identity dedup, and deduplicated evidence', () => {
  const end = '2026-12-29';
  const multi = {
    source: 'MED',
    id: '500001',
    doi: '10.1000/multi.1',
    title: 'Cryo-EM structure of Arabidopsis BAK1 co-receptor and glycosyltransferase',
    abstractText: 'SCOOP peptide ligand binding to BAK1 co-receptor complex assembly and plant enzyme catalytic active site substrate specificity fucosylation.',
    firstPublicationDate: '2026-12-28'
  };
  const dupOlder = makeSignalRow({
    doi: 'https://doi.org/10.1000/SIG.1',
    id: '200001-dup',
    firstPublicationDate: '2026-12-24'
  });
  const dupNewer = makeSignalRow({
    doi: '10.1000/sig.1',
    id: '200001',
    firstPublicationDate: '2026-12-29'
  });
  // Synthetic matched fallback with duplicate term in title and abstract plus invalid where
  const matchedRow = {
    source: 'CROSSREF',
    id: '600001',
    doi: '10.1000/matched.1',
    title: 'Nodulation in soybean',
    abstractText: '',
    firstPublicationDate: '2026-12-25',
    matched: [{
      area: 0,
      level: 2,
      matches: [
        { n: 0, label: 'a', term: 'nodulation', where: '摘要' },
        { n: 0, label: 'a', term: 'Nodulation', where: '题名' },
        { n: 1, label: 'b', term: 'soybean', where: '题名' },
        { n: 2, label: 'c', term: 'ignored', where: '正文' }
      ]
    }]
  };

  const groups = T.week([multi, dupOlder, dupNewer, matchedRow], end);

  // multi belongs to both area 1 and area 2
  assert.ok(groups[1].items.some(i => i.row.doi === '10.1000/multi.1'));
  assert.ok(groups[2].items.some(i => i.row.doi === '10.1000/multi.1'));

  // dupOlder and dupNewer deduped by D.identity inside area 1, keeping newer
  const sigMatches = groups[1].items.filter(i => D.identity(i.row) === '10.1000/sig.1');
  assert.equal(sigMatches.length, 1);
  assert.equal(sigMatches[0].row.firstPublicationDate, '2026-12-29');

  // Evidence strictly {term, where}, deduplicated with title preferred over abstract
  for (const g of groups) {
    for (const item of g.items) {
      const seenTerms = new Set();
      for (const ev of item.evidence) {
        assert.deepEqual(Object.keys(ev).sort(), ['term', 'where']);
        assert.ok(ev.where === '题名' || ev.where === '摘要');
        const key = ev.term.toLowerCase();
        assert.ok(!seenTerms.has(key), `Duplicate evidence term: ${ev.term}`);
        seenTerms.add(key);
      }
    }
  }

  const matchedItem = groups[0].items.find(i => i.row.doi === '10.1000/matched.1');
  assert.ok(matchedItem);
  assert.deepEqual(matchedItem.evidence, [
    { term: 'Nodulation', where: '题名' },
    { term: 'soybean', where: '题名' }
  ]);
});

test('week runs cleanly on real discovery.json snapshot offline', () => {
  const before = JSON.stringify(snapshot.rows);
  const groups = T.week(snapshot.rows, snapshot.end);
  assert.equal(JSON.stringify(snapshot.rows), before);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.map(g => g.area), [0, 1, 2]);

  for (const g of groups) {
    const ids = new Set();
    for (let i = 0; i < g.items.length; i++) {
      const item = g.items[i];
      const id = D.identity(item.row);
      assert.ok(!ids.has(id), `Duplicate id ${id} in area ${g.area}`);
      ids.add(id);
      assert.ok(item.level >= 2);
      assert.ok(!D.assess(item.row).caution);
      assert.ok(!(item.row.source === 'PDB' && item.row.tbp));
      if (i > 0) {
        const prev = g.items[i - 1];
        const prevDate = D.dateOf(prev.row, 'updated');
        const curDate = D.dateOf(item.row, 'updated');
        assert.ok(prev.level > item.level || (prev.level === item.level && prevDate >= curDate));
      }
    }
  }
});

test('tracker starts all unread, tracks areas independently, and stays isolated from seen/profile', () => {
  const storage = makeMemoryStorage();
  storage.setItem('plantkit:seen:v1', JSON.stringify({ lastVisit: '2026-12-29T00:00:00Z', ids: ['10.1000/seen'] }));
  storage.setItem('plantkit:profile:v1', JSON.stringify({ version: 1, seeds: [{ id: 's1' }] }));

  const r1 = makeNodRow({ title: 'Secret Title Should Never Be Saved', abstractText: 'Full text body never saved' });
  const r2 = makeSignalRow({ notes: 'Private note never saved' });
  const r3 = makeEnzymeRow();

  const tracker = T.createTracker(storage);
  for (const area of [0, 1, 2]) {
    assert.equal(tracker.isRead(area, r1), false);
    assert.equal(tracker.isRead(area, r2), false);
    assert.equal(tracker.isRead(area, r3), false);
  }

  tracker.markRead(0, r1);
  assert.equal(tracker.isRead(0, r1), true);
  assert.equal(tracker.isRead(1, r1), false);
  assert.equal(tracker.isRead(2, r1), false);

  const writesBeforeMarkAll = storage.stats.setCalls;
  tracker.markAll(1, [r1, r2]);
  assert.equal(storage.stats.setCalls, writesBeforeMarkAll + 1); // single batched write
  assert.equal(tracker.isRead(1, r1), true);
  assert.equal(tracker.isRead(1, r2), true);
  assert.equal(tracker.isRead(1, r3), false); // unpassed row remains unread
  assert.equal(tracker.isRead(0, r2), false); // other areas untouched
  assert.equal(tracker.isRead(2, r1), false);
  assert.equal(tracker.isRead(2, r2), false);

  // Invalid areas and anonymous rows are safe no-ops
  assert.equal(tracker.isRead(-1, r1), false);
  assert.equal(tracker.isRead(3, r1), false);
  assert.equal(tracker.isRead(1.5, r1), false);
  assert.equal(tracker.isRead('0', r1), false);
  assert.equal(tracker.isRead(0, {}), false);
  assert.equal(tracker.isRead(0, null), false);
  tracker.markRead(99, r3);
  tracker.markRead(0, {});
  tracker.markAll(0, []);
  tracker.markAll(99, [r3]);

  // Privacy: no titles, abstracts, notes, or extra keys stored
  const raw = storage.getItem(T.STORAGE_KEY);
  assert.ok(raw);
  assert.ok(!raw.includes('Secret Title'));
  assert.ok(!raw.includes('Full text body'));
  assert.ok(!raw.includes('Private note'));
  const parsed = JSON.parse(raw);
  assert.deepEqual(Object.keys(parsed).sort(), ['areas', 'version']);
  assert.equal(parsed.version, 1);
  assert.deepEqual(Object.keys(parsed.areas).sort(), ['0', '1', '2']);

  // Reload persistence
  const reloaded = T.createTracker(storage);
  assert.equal(reloaded.isRead(0, r1), true);
  assert.equal(reloaded.isRead(0, r2), false);
  assert.equal(reloaded.isRead(1, r1), true);
  assert.equal(reloaded.isRead(1, r2), true);
  assert.equal(reloaded.isRead(2, r1), false);

  // Unrelated storage keys untouched
  assert.equal(storage.getItem('plantkit:seen:v1'), JSON.stringify({ lastVisit: '2026-12-29T00:00:00Z', ids: ['10.1000/seen'] }));
  assert.equal(storage.getItem('plantkit:profile:v1'), JSON.stringify({ version: 1, seeds: [{ id: 's1' }] }));
});

test('tracker handles corrupt data, size limits, disabled storage, and throwing storage safely', () => {
  // Corrupt JSON, wrong version, bad shapes, injected title-like strings
  for (const bad of [
    '{not json',
    'null',
    '[]',
    JSON.stringify({ version: 2, areas: { 0: ['10.1000/a'] } }),
    JSON.stringify({ version: 1, areas: 'oops' }),
    JSON.stringify({ version: 1, areas: { 0: ['10.1000/ok', 'A title with spaces', 123, 'bad\nid'] }, title: 'leak' }),
    'x'.repeat(200 * 1024)
  ]) {
    const st = makeMemoryStorage();
    st.setItem(T.STORAGE_KEY, bad);
    const tr = T.createTracker(st);
    assert.equal(tr.isRead(0, { doi: '10.1000/a' }), false);
    if (bad.includes('10.1000/ok')) {
      assert.equal(tr.isRead(0, { doi: '10.1000/ok' }), true);
      assert.equal(tr.isRead(0, { doi: 'A title with spaces' }), false);
    }
  }

  // Size limit enforcement (per-area cap)
  const capStorage = makeMemoryStorage();
  const capTracker = T.createTracker(capStorage);
  const manyRows = Array.from({ length: 650 }, (_, i) => ({ doi: `10.1000/bulk.${i}` }));
  capTracker.markAll(0, manyRows);
  const stored = JSON.parse(capStorage.getItem(T.STORAGE_KEY));
  assert.ok(stored.areas['0'].length <= 500);
  assert.equal(capTracker.isRead(0, manyRows[0]), false); // oldest evicted
  assert.equal(capTracker.isRead(0, manyRows[649]), true); // newest kept

  // Total byte cap enforcement with long IDs
  const byteStorage = makeMemoryStorage();
  const byteTracker = T.createTracker(byteStorage);
  const longRows = Array.from({ length: 450 }, (_, i) => ({
    doi: `10.1000/${String(i).padStart(4, '0')}.${'a'.repeat(170)}`
  }));
  byteTracker.markAll(0, longRows);
  const byteRaw = byteStorage.getItem(T.STORAGE_KEY);
  assert.ok(new TextEncoder().encode(byteRaw).length <= 64 * 1024);

  // Disabled storage (null) works in-memory without touching globalThis.localStorage
  const memOnly = T.createTracker(null);
  const row = makeNodRow();
  assert.equal(memOnly.isRead(0, row), false);
  memOnly.markRead(0, row);
  assert.equal(memOnly.isRead(0, row), true);

  // Throwing getItem/setItem (QuotaExceededError / SecurityError)
  const broken = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); }
  };
  const fallback = T.createTracker(broken);
  assert.equal(fallback.isRead(2, row), false);
  fallback.markRead(2, row);
  assert.equal(fallback.isRead(2, row), true);

  // Throwing globalThis.localStorage getter when storage is omitted
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('SecurityError: blocked'); }
    });
    const safe = T.createTracker();
    safe.markRead(1, row);
    assert.equal(safe.isRead(1, row), true);
  } finally {
    if (prevDesc) Object.defineProperty(globalThis, 'localStorage', prevDesc);
    else delete globalThis.localStorage;
  }
});

test('markdown exports group-meeting summary, allows subsets, escapes malicious titles, and drops unsafe links', () => {
  const end = '2026-12-29';
  const nod = makeNodRow({
    doi: '10.1016/S0092-8674(00)81563-9',
    title: 'NSP1 <script>alert(1)</script> [click](javascript:alert(1)) ![x](https://evil.example/p.png)\n# Fake Heading\n| col |&#10;line2&#9999999;',
    firstPublicationDate: '2026-12-28'
  });
  const badUrlRow = makeSignalRow({
    doi: 'not a valid doi',
    pmid: '',
    pmcid: '',
    oaUrl: 'javascript:alert(1)',
    title: 'SCOOP peptide perception <img src=x onerror=alert(1)>'
  });
  const dataUrlRow = makeSignalRow({
    doi: '',
    pmid: '',
    pmcid: '',
    oaUrl: 'data:text/html,<script>alert(1)</script>',
    title: 'Another SCOOP peptide study'
  });
  const httpFallback = makeEnzymeRow({
    doi: '',
    pmid: '',
    pmcid: '',
    oaUrl: 'http://insecure.example/paper.pdf',
    title: 'Plant glycosyltransferase structure'
  });
  const credUrlRow = makeEnzymeRow({
    id: '300002',
    doi: '',
    pmid: '',
    pmcid: '',
    oaUrl: 'https://user:pass@example.com/secret',
    title: 'Another plant enzyme'
  });
  const pmidFallback = makeSignalRow({
    doi: '',
    pmid: '39511418',
    title: 'MIK2–BAK1 signaling'
  });

  const groups = [
    {
      area: 0,
      items: [{
        row: nod,
        level: 3,
        evidence: [
          { term: 'nodulation', where: '题名' },
          { term: 'Nodulation', where: '摘要' },
          { term: 'legume', where: '摘要' }
        ]
      }]
    },
    {
      area: 1,
      items: [
        { row: badUrlRow, level: 2, evidence: [{ term: 'SCOOP', where: '题名' }] },
        { row: dataUrlRow, level: 2, evidence: [] },
        { row: pmidFallback, level: 3, evidence: [] }
      ]
    },
    {
      area: 2,
      items: [
        { row: httpFallback, level: 2, evidence: [{ term: 'glycosyltransferase', where: '题名' }] },
        { row: credUrlRow, level: 2, evidence: [] }
      ]
    }
  ];

  const md = T.markdown(groups, end);
  // Time window and topic headings
  assert.match(md, /2026-12-23 至 2026-12-29/);
  assert.match(md, /已选文献：6 篇/);
  assert.ok(md.includes(`## ${D.areas[0]}（1 篇）`));
  assert.ok(md.includes(`## ${D.areas[1]}（3 篇）`));
  assert.ok(md.includes(`## ${D.areas[2]}（2 篇）`));

  // Dates & evidence
  assert.ok(md.includes('2026-12-28 · 高相关'));
  assert.ok(md.includes('nodulation（题名）、legume（摘要）'));
  assert.ok(!md.includes('Nodulation（摘要）')); // deduplicated
  assert.ok(md.includes('暂无命中的题名/摘要证据'));

  // Malicious title neutralized (no active HTML, no injected link/image/heading/table)
  assert.ok(!md.includes('<script'));
  assert.ok(!md.includes('<img'));
  assert.ok(!md.includes('onerror='));
  assert.ok(!md.includes('\n# Fake Heading'));
  assert.ok(!md.includes('[click](javascript:'));
  assert.ok(!md.includes('![x](https://evil.example/p.png)'));
  assert.ok(md.includes('\\[click\\]\\(javascript:alert\\(1\\)\\)'));

  // Valid DOI with parentheses safely percent-encoded
  assert.ok(md.includes('https://doi.org/10.1016/s0092-8674%2800%2981563-9'));
  // PMID fallback works
  assert.ok(md.includes('https://pubmed.ncbi.nlm.nih.gov/39511418/'));
  // Unsafe URLs dropped
  assert.ok(!md.includes('](javascript:'));
  assert.ok(!md.includes('](data:'));
  assert.ok(!md.includes('http://insecure.example'));
  assert.ok(!md.includes('user:pass@example.com'));
  assert.ok(md.includes('未提供有效 DOI 或安全链接'));

  // Partial subset export (only 1 selected topic & 1 selected item)
  const partial = T.markdown([{ area: 1, items: [groups[1].items[2]] }], end);
  assert.match(partial, /已选文献：1 篇/);
  assert.ok(partial.includes(`## ${D.areas[1]}（1 篇）`));
  assert.ok(!partial.includes(`## ${D.areas[0]}`));
  assert.ok(!partial.includes(`## ${D.areas[2]}`));

  // Empty & invalid end never fabricate dates or entries
  const emptyMd = T.markdown([], '2026-02-30');
  assert.ok(emptyMd.includes('日期待核'));
  assert.ok(emptyMd.includes('已选文献：0 篇'));
  assert.ok(emptyMd.includes('本期暂无入选文献'));

  // Passed empty groups keep their heading with an honest empty notice; omitted groups stay absent
  const mixedEmpty = T.markdown([
    { area: 0, items: [] },
    { area: 2, items: [{ row: pmidFallback, level: 3, evidence: [] }] }
  ], end);
  assert.ok(mixedEmpty.includes(`## ${D.areas[0]}（0 篇）`));
  assert.ok(mixedEmpty.includes('本期暂无入选文献。'));
  assert.ok(mixedEmpty.includes(`## ${D.areas[2]}（1 篇）`));
  assert.ok(!mixedEmpty.includes(`## ${D.areas[1]}`));
});

test('week reuses assessed.groups without extra D.signals calls', () => {
  const realSignals = D.signals;
  const realAssess = D.assess;
  let signalCalls = 0;
  let assessCalls = 0;
  try {
    D.signals = row => {
      signalCalls++;
      return realSignals(row);
    };
    D.assess = row => {
      assessCalls++;
      return realAssess(row);
    };
    const rows = [makeNodRow(), makeSignalRow()];
    const groups = T.week(rows, '2026-12-29');
    assert.equal(assessCalls, 2);
    assert.equal(signalCalls, 0);
    assert.equal(groups[0].items.length, 1);
    assert.equal(groups[1].items.length, 1);
  } finally {
    D.signals = realSignals;
    D.assess = realAssess;
  }
});

test('markdown deduplicates total count across topics and uses canonical PMC URL', () => {
  const end = '2026-12-29';
  const crossRow = makeSignalRow({
    doi: '10.1000/cross.1',
    title: 'Cross-topic receptor glycosyltransferase study',
    firstPublicationDate: '2026-12-28'
  });
  const pmcOnlyRow = {
    source: 'MED',
    id: 'pmc-only-1',
    doi: '',
    pmid: '',
    pmcid: 'pmc11649560',
    title: 'PMC-only plant enzyme study',
    journalTitle: 'Plant Journal',
    firstPublicationDate: '2026-12-27'
  };

  const md = T.markdown([
    {
      area: 1,
      items: [{ row: crossRow, level: 3, evidence: [{ term: 'BAK1', where: '题名' }] }]
    },
    {
      area: 2,
      items: [
        { row: { ...crossRow }, level: 2, evidence: [{ term: 'glycosyltransferase', where: '题名' }] },
        { row: pmcOnlyRow, level: 2, evidence: [{ term: 'enzyme', where: '题名' }] }
      ]
    }
  ], end);

  // Same identity in 2 groups counts as 1 unique paper (total 2 unique, 3 displayed entries)
  assert.ok(md.includes('已选文献：2 篇（存在跨专题重复展示，共 3 条）'));
  assert.ok(md.includes(`## ${D.areas[1]}（1 篇）`));
  assert.ok(md.includes(`## ${D.areas[2]}（2 篇）`));
  assert.ok(md.includes('BAK1（题名）'));
  assert.ok(md.includes('glycosyltransferase（题名）'));

  // Canonical PMCID URL
  assert.ok(md.includes('[PMC11649560](https://pmc.ncbi.nlm.nih.gov/articles/PMC11649560/)'));
  assert.ok(!md.includes('europepmc.org/article/PMC/'));
});
