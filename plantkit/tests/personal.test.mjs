import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import '../discovery.js';
import '../personal.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const discoveryPath = path.join(__dirname, '..', 'data', 'discovery.json');
const snapshot = JSON.parse(fs.readFileSync(discoveryPath, 'utf8'));

const D = globalThis.PlantDiscovery;
const P = globalThis.PlantPersonal;

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    _map: map
  };
}

test('STORAGE_KEY and exported API surface', () => {
  assert.equal(P.STORAGE_KEY, 'plantkit:profile:v1');
  for (const fn of [
    'parseRIS', 'parseBibTeX', 'parseIdentifiers', 'resolveSeedMetadata',
    'emptyProfile', 'loadProfile', 'saveProfile', 'addSeeds', 'removeSeed',
    'exportProfileJSON', 'importProfileJSON', 'setFeedback',
    'scoreForUser', 'rerankFeed', 'findSimilar'
  ]) {
    assert.equal(typeof P[fn], 'function', `Expected PlantPersonal.${fn} to be a function`);
  }
});

test('parseRIS parses multi-record Zotero RIS with multi-line continuations and BOM', () => {
  const ris = '\uFEFF' + [
    'TY  - JOUR',
    'TI  - Perception of SCOOP peptides by MIK2',
    '  and co-receptor BAK1 in Arabidopsis',
    'AU  - Xu, Shutong',
    'AU  - Zhang, Wei',
    'JO  - Nature Plants',
    'PY  - 2024/11/08/',
    'DO  - https://doi.org/10.1038/s41477-024-01836-3',
    'AN  - 39511418',
    'KW  - MIK2',
    'KW  - SCOOP peptide',
    'AB  - Plant phytocytokines SCOOPs trigger immunity via',
    '  the leucine-rich repeat receptor kinase MIK2',
    '  and co-receptor BAK1 complex assembly.',
    'UR  - https://pubmed.ncbi.nlm.nih.gov/39511418/',
    'ER  - ',
    '',
    'TY  - JOUR',
    'T1  - Substrate specificity of O-fucosyltransferase SPINDLY',
    'A1  - Sun, Lei',
    'T2  - Nature Communications',
    'Y1  - 2022/12/01',
    'DO  - 10.1038/s41467-022-35234-0',
    'N2  - Structural basis of SPINDLY catalyzing O-fucosylation',
    '  on intrinsically disordered substrate peptides.',
    'ER  -'
  ].join('\r\n');

  const seeds = P.parseRIS(ris);
  assert.equal(seeds.length, 2);

  assert.equal(seeds[0].doi, '10.1038/s41477-024-01836-3');
  assert.equal(seeds[0].pmid, '39511418');
  assert.equal(seeds[0].journal, 'Nature Plants');
  assert.equal(seeds[0].pubYear, '2024');
  assert.equal(seeds[0].date, '2024-11-08');
  assert.match(seeds[0].title, /MIK2 and co-receptor BAK1/);
  assert.match(seeds[0].abstractText, /complex assembly\./);
  assert.deepEqual(seeds[0].authors, ['Xu, Shutong', 'Zhang, Wei']);
  assert.deepEqual(seeds[0].keywords, ['MIK2', 'SCOOP peptide']);
  assert.ok(seeds[0].tokens.includes('scoop'));
  assert.ok(seeds[0].tokens.includes('mik2'));

  assert.equal(seeds[1].doi, '10.1038/s41467-022-35234-0');
  assert.equal(seeds[1].journal, 'Nature Communications');
  assert.equal(seeds[1].pubYear, '2022');
  assert.match(seeds[1].abstractText, /intrinsically disordered substrate peptides\./);
});

test('parseBibTeX handles nested LaTeX braces, quoted values, @string, and multi-line abstracts', () => {
  const bib = `
@comment{Exported from Zotero}
@string{natplants = "Nature Plants"}

@article{xu2024mik2,
  title = {{Structural} basis of {SCOOP} perception by {\\textit{Arabidopsis}} {MIK2--BAK1}},
  author = {Xu, Shutong and {Plant {Signaling} Consortium} and Garc{\\'i}a, Jos{\\'e}},
  journal = natplants,
  year = 2024,
  doi = {10.1038/s41477-024-01836-3},
  keywords = {SCOOP, MIK2; BAK1},
  abstract = {We resolved the cryo-EM structure of the {MIK2}--{BAK1} receptor
    complex bound to {SCOOP12} peptide at 2.7~\\AA resolution (95\\% completeness \& high specificity).}
}

@inproceedings{lin2026nod,
  title = "Nodule {NSP1--NSP2} transcriptional control in legumes",
  author = "Lin, Mei and Chen, Tao",
  booktitle = "Symbiosis \\& Nitrogen Fixation Symposium",
  year = "2026",
  doi = "doi:10.1093/plcell/koag161",
  pmid = {42262896}
}
`;

  const seeds = P.parseBibTeX(bib);
  assert.equal(seeds.length, 2);

  assert.equal(seeds[0].doi, '10.1038/s41477-024-01836-3');
  assert.equal(seeds[0].journal, 'Nature Plants');
  assert.equal(seeds[0].pubYear, '2024');
  assert.match(seeds[0].title, /SCOOP perception by Arabidopsis MIK2–BAK1/);
  assert.ok(seeds[0].authors.includes('Shutong Xu'));
  assert.ok(seeds[0].authors.includes('José García'));
  assert.match(seeds[0].abstractText, /95% completeness & high specificity/);
  assert.deepEqual(seeds[0].keywords, ['SCOOP', 'MIK2', 'BAK1']);

  assert.equal(seeds[1].doi, '10.1093/plcell/koag161');
  assert.equal(seeds[1].pmid, '42262896');
  assert.equal(seeds[1].journal, 'Symbiosis & Nitrogen Fixation Symposium');
});

test('parseIdentifiers extracts DOIs, PMIDs, PMCIDs, and URLs without bogus DOI-substring PMIDs', () => {
  const text = `
    See https://doi.org/10.1038/s41477-024-01836-3.
    Also check doi: 10.1038/s41467-022-35234-0, and https://dx.doi.org/10.1093/plcell/koag161;
    PubMed link: https://pubmed.ncbi.nlm.nih.gov/39511418/
    Explicit PMID: 42754653
    PMC: https://pmc.ncbi.nlm.nih.gov/articles/PMC11649560/
    36456586
    10.1038/s41477-024-01836-3
    123456789012345
  `;
  const ids = P.parseIdentifiers(text);
  const dois = ids.filter(x => x.doi).map(x => x.doi);
  const pmids = ids.filter(x => x.pmid && !x.doi).map(x => x.pmid);
  const pmcids = ids.filter(x => x.pmcid && !x.doi).map(x => x.pmcid);

  assert.deepEqual(dois.sort(), [
    '10.1038/s41467-022-35234-0',
    '10.1038/s41477-024-01836-3',
    '10.1093/plcell/koag161'
  ]);
  assert.deepEqual(pmids.sort(), ['36456586', '39511418', '42754653']);
  assert.deepEqual(pmcids, ['PMC11649560']);
});

test('resolveSeedMetadata batches bare DOIs in chunks <= 25 and fails soft', async () => {
  const bare = Array.from({ length: 28 }, (_, i) => ({
    doi: `10.1000/test.${i + 1}`,
    title: i === 0 ? 'User Custom Title' : ''
  }));
  const urls = [];
  const fakeFetch = async (url) => {
    urls.push(url);
    assert.match(url, /select=id%2Cdoi%2Ctitle%2Cpublication_date%2Cprimary_location%2Cauthorships%2Cabstract_inverted_index%2Cids|select=id,doi,title/);
    if (urls.length === 2) {
      throw new Error('Network down');
    }
    return {
      ok: true,
      async json() {
        return {
          results: [{
            id: 'https://openalex.org/W1',
            doi: 'https://doi.org/10.1000/test.1',
            title: 'OpenAlex Title Should Not Overwrite',
            publication_date: '2026-05-10',
            primary_location: { source: { display_name: 'Nature Plants' } },
            authorships: [{ author: { display_name: 'Shutong Xu' } }],
            abstract_inverted_index: { Plant: [0], peptide: [1], receptor: [2], signaling: [3] },
            ids: { pmid: 'https://pubmed.ncbi.nlm.nih.gov/39511418' }
          }]
        };
      }
    };
  };

  const res = await P.resolveSeedMetadata(bare, fakeFetch);
  assert.equal(urls.length, 2); // 25 + 3
  assert.equal(res.resolved, 1);
  assert.equal(res.failed, 3);
  assert.equal(res.errors.length, 1);
  assert.equal(res.seeds[0].title, 'User Custom Title');
  assert.equal(res.seeds[0].abstractText, 'Plant peptide receptor signaling');
  assert.deepEqual(res.seeds[0].authors, ['Shutong Xu']);
  assert.equal(res.seeds[0].pmid, '39511418');
  assert.equal(res.seeds[0].journal, 'Nature Plants');
});

test('profile persistence, seed dedup/merge, JSON roundtrip, and reversible feedback', () => {
  const storage = makeMemoryStorage();
  let profile = P.emptyProfile();

  const added1 = P.addSeeds(profile, [
    { doi: '10.1038/s41477-024-01836-3', title: '' },
    { doi: '10.1038/s41477-024-01836-3', title: 'MIK2–BAK1 SCOOP perception', abstractText: 'Plant SCOOP peptide receptor complex.' },
    { pmid: '36456586', title: 'SPINDLY substrate specificity' }
  ]);
  profile = added1.profile;
  assert.equal(added1.added, 2);
  assert.equal(added1.merged, 1);
  assert.equal(profile.seeds.length, 2);
  assert.equal(profile.seeds[0].title, 'MIK2–BAK1 SCOOP perception');

  const sampleRow = {
    source: 'MED', id: '999001', doi: '10.1038/test-like',
    title: 'Novel RALF peptide triggers FERONIA receptor assembly',
    abstractText: 'RALF peptide binding regulates receptor kinase signaling.'
  };
  profile = P.setFeedback(profile, sampleRow, 'like');
  const key = D.identity(sampleRow);
  assert.equal(profile.feedback[key].state, 'like');
  assert.ok(profile.feedback[key].tokens.includes('ralf'));

  // Invalid state rejected so "opened" is never conflated with "liked".
  assert.throws(() => P.setFeedback(profile, sampleRow, 'opened'), TypeError);

  assert.equal(P.saveProfile(storage, profile), true);
  const loaded = P.loadProfile(storage);
  assert.equal(loaded.seeds.length, 2);
  assert.equal(loaded.feedback[key].state, 'like');

  const exported = P.exportProfileJSON(loaded);
  const imported = P.importProfileJSON(exported);
  assert.deepEqual(imported.seeds.map(s => s.id), loaded.seeds.map(s => s.id));
  assert.equal(imported.feedback[key].state, 'like');

  // Corrupt storage fails soft to emptyProfile
  storage.setItem(P.STORAGE_KEY, '{broken json');
  assert.equal(P.loadProfile(storage).seeds.length, 0);

  // Reversible feedback removal & seed removal
  const cleared = P.setFeedback(loaded, sampleRow, null);
  assert.equal(cleared.feedback[key], undefined);
  const removed = P.removeSeed(cleared, '10.1038/s41477-024-01836-3');
  assert.equal(removed.seeds.length, 1);
});

test('rerankFeed is deterministic, preserves assess().level, hides dismissed, and reserves 15%-20% exploration slots', () => {
  const rows = [
    // Direction 1: receptor/peptide (matches user seed strongly)
    ...Array.from({ length: 7 }, (_, i) => ({
      source: 'MED', id: `sig-${i}`, doi: `10.1000/sig.${i}`,
      title: `SCOOP${i + 1} peptide perception by MIK2 and BAK1 receptor-like kinase`,
      abstractText: `Arabidopsis plant immunity study on SCOOP peptide ligands, MIK2 receptor, and BAK1 co-receptor complex assembly.`,
      firstPublicationDate: `2026-12-${String(20 - i).padStart(2, '0')}`
    })),
    // Direction 0: biological nitrogen fixation (under-represented in user profile!)
    {
      source: 'MED', id: 'nod-1', doi: '10.1000/nod.1',
      title: 'NSP1 and NSP2 coordinate root nodule development and symbiotic nitrogen fixation in legume',
      abstractText: 'Medicago truncatula root nodulation, Nod factor signaling, and symbiosome formation.',
      firstPublicationDate: '2026-12-22'
    },
    // Direction 2: enzyme structure (also under-represented in user profile!)
    {
      source: 'MED', id: 'enz-1', doi: '10.1000/enz.1',
      title: 'Cryo-EM structure of Arabidopsis O-fucosyltransferase SPINDLY reveals substrate recognition',
      abstractText: 'Structural basis of enzyme active site catalysis and substrate specificity in plant cells.',
      firstPublicationDate: '2026-12-21'
    },
    // Paper to dismiss (also contains "receptor" — tests contrastive negative guard!)
    {
      source: 'MED', id: 'dis-1', doi: '10.1000/dis.1',
      title: 'Offtopic zebrafish receptor assay with unrelated fluorophore dye',
      abstractText: 'Zebrafish receptor screen using fluorophore dye calibration.',
      firstPublicationDate: '2026-12-23'
    }
  ];

  const levelsBefore = new Map(rows.map(r => [D.identity(r), D.assess(r).level]));

  let profile = P.emptyProfile();
  profile = P.addSeeds(profile, [{
    doi: '10.1038/s41477-024-01836-3',
    title: 'MIK2–BAK1 complex recognizes SCOOP peptide',
    abstractText: 'Arabidopsis receptor kinase MIK2 and co-receptor BAK1 recognize SCOOP peptides.'
  }]).profile;
  profile = P.setFeedback(profile, rows.find(r => r.id === 'dis-1'), 'dismiss');

  const res1 = P.rerankFeed(rows, profile, { enabled: true, limit: 8, exploreRatio: 0.2, hideDismissed: true });
  const res2 = P.rerankFeed(rows, profile, { enabled: true, limit: 8, exploreRatio: 0.2, hideDismissed: true });

  // Deterministic ordering
  assert.deepEqual(res1.rows.map(D.identity), res2.rows.map(D.identity));
  assert.deepEqual([...res1.exploredIds], [...res2.exploredIds]);

  // Dismissed hidden
  assert.equal(res1.hiddenDismissedCount, 1);
  assert.ok(!res1.rows.some(r => r.id === 'dis-1'));

  // Anti-filter-bubble: Top 8 with 0.2 ratio reserves 2 exploratory slots
  assert.equal(res1.rows.length, 8);
  assert.equal(res1.exploredIds.size, 2);
  // Slot 0 is never displaced by exploration
  assert.ok(!res1.exploredIds.has(D.identity(res1.rows[0])));
  // Under-represented directions surfaced in exploration slots!
  assert.ok(res1.exploredIds.has('10.1000/nod.1'));
  assert.ok(res1.exploredIds.has('10.1000/enz.1'));

  // Strict PlantDiscovery.assess(r).level invariance
  for (const r of rows) {
    assert.equal(D.assess(r).level, levelsBefore.get(D.identity(r)));
  }

  // Contrastive negative guard: "receptor" is NOT penalized on seed-endorsed paper
  const sigScore = P.scoreForUser(rows[0], profile);
  assert.equal(sigScore.penalty, 0);
  assert.ok(sigScore.boost > 0);
  assert.ok(sigScore.matchedSeeds.length >= 1);

  // When disabled, returns raw default-sorted feed without hiding dismissed
  const disabled = P.rerankFeed(rows, profile, { enabled: false, limit: 10 });
  assert.equal(disabled.hiddenDismissedCount, 0);
  assert.equal(disabled.exploredIds.size, 0);
  assert.equal(disabled.rows.length, rows.length);
});

test('local findSimilar runs fast on real discovery.json rows and excludes target', async (t) => {
  const target = snapshot.rows.find(r => r.doi === '10.1038/s41477-024-01836-3') ||
                 snapshot.rows.find(r => D.assess(r).level >= 2 && r.abstractText);
  assert.ok(target, 'Expected a real target row in discovery.json');

  const t0 = performance.now();
  const coldHits = await P.findSimilar(target, snapshot.rows, { online: false, limit: 6 });
  const coldMs = performance.now() - t0;

  const t1 = performance.now();
  const hits = await P.findSimilar(target, snapshot.rows, { online: false, limit: 6 });
  const warmMs = performance.now() - t1;

  t.diagnostic(`local findSimilar (${snapshot.rows.length} rows): cold=${coldMs.toFixed(1)}ms, warm=${warmMs.toFixed(1)}ms`);
  assert.ok(coldMs < 500, `Expected cold local findSimilar < 500ms, got ${coldMs.toFixed(1)}ms`);
  assert.ok(warmMs < 20, `Expected warm local findSimilar < 20ms, got ${warmMs.toFixed(1)}ms`);
  assert.deepEqual(coldHits.map(h => D.identity(h.row)), hits.map(h => D.identity(h.row)));
  assert.ok(hits.length > 0, 'Expected at least 1 local similar paper');
  assert.ok(hits.length <= 6);
  for (const h of hits) {
    assert.equal(h.source, 'local');
    assert.notEqual(D.identity(h.row), D.identity(target));
    assert.ok(h.score > 0);
    assert.ok(h.reason.length > 0);
  }
});

test('online findSimilar excludes software references and fails soft on network errors', async () => {
  const target = {
    source: 'MED', id: '39511418', doi: '10.1038/s41477-024-01836-3',
    title: 'MIK2–BAK1 recognizes SCOOP peptide',
    abstractText: 'Structural basis of SCOOP peptide perception by MIK2 and BAK1 receptor.'
  };
  const fakeFetch = async (url) => {
    if (url.includes('/works/https://doi.org/')) {
      return {
        ok: true,
        async json() {
          return {
            id: 'https://openalex.org/W100',
            related_works: [
              'https://openalex.org/W201',
              'https://openalex.org/W202',
              'https://openalex.org/W203',
              'https://openalex.org/W204'
            ]
          };
        }
      };
    }
    return {
      ok: true,
      async json() {
        return {
          results: [
            { id: 'https://openalex.org/W201', doi: 'https://doi.org/10.1038/af', title: 'Highly accurate protein structure prediction with AlphaFold', type: 'article', publication_date: '2021-07-15' },
            { id: 'https://openalex.org/W202', doi: 'https://doi.org/10.1107/coot', title: 'Features and development of Coot', type: 'article', publication_date: '2010-04-01' },
            { id: 'https://openalex.org/W203', doi: 'https://doi.org/10.1107/phenix', title: 'Macromolecular structure determination using X-rays, neutrons and electrons: recent developments in Phenix', type: 'article', publication_date: '2019-10-01' },
            { id: 'https://openalex.org/W204', doi: 'https://doi.org/10.1038/s41477-026-99999-z', title: 'Structural basis of novel phytocytokine peptide recognition by plant receptor kinase', type: 'article', publication_date: '2026-09-17', primary_location: { source: { display_name: 'Nature Plants' } } }
          ]
        };
      }
    };
  };

  const hits = await P.findSimilar(target, snapshot.rows, { fetchFn: fakeFetch, online: true, limit: 8 });
  const oaHits = hits.filter(h => h.source === 'openalex');
  assert.equal(oaHits.length, 1);
  assert.equal(oaHits[0].row.doi, '10.1038/s41477-026-99999-z');
  assert.equal(oaHits[0].reason, 'OpenAlex 共引/主题相近');

  // Fail soft on network failure
  const fallback = await P.findSimilar(target, snapshot.rows, {
    fetchFn: async () => { throw new Error('offline'); },
    online: true,
    limit: 5
  });
  assert.ok(fallback.length > 0);
  assert.ok(fallback.every(h => h.source === 'local'));
});

test('live OpenAlex findSimilar probe on anchor DOI (fails soft if offline)', async (t) => {
  const target = {
    source: 'MED',
    id: '39511418',
    doi: '10.1038/s41477-024-01836-3',
    title: 'Mechanistic insights into the perception of phytocytokine SCOOP peptides by MIK2–BAK1',
    abstractText: 'Plant phytocytokines SCOOP peptides are perceived by the LRR receptor kinase MIK2 and co-receptor BAK1.'
  };
  let networkOk = false;
  const probeFetch = async (url, init) => {
    const res = await fetch(url, init);
    if (res.ok) networkOk = true;
    return res;
  };
  const hits = await P.findSimilar(target, snapshot.rows, { fetchFn: probeFetch, online: true, limit: 8, timeoutMs: 12000 });
  assert.ok(hits.length > 0, 'Expected at least local hits');
  if (!networkOk) {
    t.diagnostic('Live OpenAlex unreachable — verified graceful fallback to local hits.');
    return;
  }
  const oaHits = hits.filter(h => h.source === 'openalex');
  t.diagnostic(`Live OpenAlex hits: ${oaHits.length} | total: ${hits.length}`);
  for (const h of oaHits.slice(0, 4)) {
    t.diagnostic(`  [OA] ${h.row.doi || h.row.id} | ${h.row.title}`);
  }
  assert.ok(oaHits.length >= 1, 'Expected at least 1 live OpenAlex similar work');
  for (const h of oaHits) {
    assert.ok(!P.SOFTWARE_REF_RE.test(h.row.title), `Unexpected software ref leaked: ${h.row.title}`);
  }
});
