// Offline, fixed-date search-quality regression suite for PlantKit discovery.js.
// Zero third-party dependencies, no network calls, synthetic bibliographic records only.
import '../discovery.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const D = globalThis.PlantDiscovery;
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/search-quality.json', import.meta.url), 'utf8')
);
const FIXED_NOW = Date.parse(fixture.fixedNow);
const TODAY = D.dateKey(FIXED_NOW);

function diag(c, a) {
  const terms = (a.groups[0]?.matches || []).map(m => `${m.where}:${m.term}`).join(', ') || '(none)';
  return `sample=${c.id} (${c.b}/${c.c}${c.prev ? `, was ${c.prev}` : ''}) | title="${c.r.title}" | exp=${JSON.stringify(c.e)} | actual={area:${a.area},level:${a.level},priority:"${a.priority}",caution:${JSON.stringify(a.caution || null)},known:${a.known}} | terms=[${terms}]`;
}

function checkCase(c) {
  const a = D.assess(c.r), e = c.e;
  if (Object.hasOwn(e, 'known')) assert.equal(a.known, e.known, diag(c, a));
  if (Object.hasOwn(e, 'isLab')) assert.equal(D.isLab(c.r), e.isLab, diag(c, a));
  if (Object.hasOwn(e, 'area')) assert.equal(a.area, e.area, diag(c, a));
  if (Object.hasOwn(e, 'notArea')) assert.notEqual(a.area, e.notArea, `misassigned to area ${e.notArea}: ${diag(c, a)}`);
  if (Object.hasOwn(e, 'minLevel')) assert(a.level >= e.minLevel, `under-ranked: ${diag(c, a)}`);
  if (Object.hasOwn(e, 'maxLevel')) assert(a.level <= e.maxLevel, `over-ranked: ${diag(c, a)}`);
  if (Object.hasOwn(e, 'priority')) assert.equal(a.priority, e.priority, diag(c, a));
  if (Object.hasOwn(e, 'caution')) assert.equal(a.caution, e.caution, diag(c, a));
}

function pdbRaw(p) {
  const entities = [{
    entity_poly: { rcsb_entity_polymer_type: 'Polypeptide(L)' },
    rcsb_entity_source_organism: [{ ncbi_scientific_name: p.org, ncbi_taxonomy_id: p.taxid }],
  }];
  if (p.dnaTaxid) {
    entities.push({
      entity_poly: { rcsb_entity_polymer_type: 'Polydeoxyribonucleotide' },
      rcsb_entity_source_organism: [{ ncbi_scientific_name: p.dnaOrg, ncbi_taxonomy_id: p.dnaTaxid }],
    });
  }
  return {
    rcsb_id: '9SYN',
    struct: { title: p.title },
    rcsb_accession_info: { initial_release_date: '2026-12-20T00:00:00Z' },
    exptl: [{ method: p.method }],
    rcsb_entry_info: { resolution_combined: [p.res] },
    rcsb_primary_citation: { title: p.title, journal_abbrev: p.dnaTaxid ? 'To Be Published' : 'Nature' },
    polymer_entities: entities,
  };
}

test('fixture metadata is unique, tentative, and avoids anchor DOIs on positives', () => {
  assert.equal(fixture.reviewStatus, 'tentative');
  assert(D.iso(TODAY));
  const anchorDois = new Set([...D.anchors.map(a => a.doi), ...D.labExtraDois]);
  const anchorPmids = new Set(D.anchors.map(a => a.pmid).filter(Boolean));
  const ids = new Set();
  for (const c of fixture.cases) {
    assert(!ids.has(c.id), `duplicate id: ${c.id}`);
    ids.add(c.id);
    if (c.b === 'positive') {
      assert(!anchorDois.has(D.doi(c.r.doi)), `positive ${c.id} uses anchor DOI`);
      assert(!anchorPmids.has(String(c.r.pmid || '')), `positive ${c.id} uses anchor PMID`);
    }
  }
});

test('non-anchor positives cover all 3 research areas including former low-ranked cases', () => {
  const positives = fixture.cases.filter(c => c.b === 'positive');
  const areas = new Set();
  for (const c of positives) {
    const sig = D.signals(c.r);
    assert.equal(sig.length, 3, c.id);
    checkCase(c);
    areas.add(c.e.area);
  }
  assert.deepEqual([...areas].sort(), [0, 1, 2]);
});

test('multi-domain plant studies are not suppressed by non-plant or software co-mentions', () => {
  const multi = fixture.cases.filter(c => c.b === 'multidomain');
  assert(multi.length >= 5);
  for (const c of multi) checkCase(c);
});

test('negatives, short-word collisions, non-target organisms, negation, and software articles', () => {
  const list = fixture.cases.filter(c => c.b === 'negative' || c.b === 'boundary');
  assert(list.length >= 20);
  for (const c of list) checkCase(c);
});

test('correction notices, corrected originals, retractions, concerns, and commentaries stay distinct', () => {
  const list = fixture.cases.filter(c => c.b === 'caution');
  assert.equal(list.length, 5);
  for (const c of list) checkCase(c);
});

test('ingestion classifiers reject dataset, software, Zenodo, and PDB noise', () => {
  for (const c of fixture.oaIngest) {
    const row = D.oaRow(c.in);
    if (c.expectNull) assert.equal(row, null, `D.oaRow should reject ${c.id}`);
    else {
      assert(row, `D.oaRow should accept ${c.id}`);
      assert.equal(row.abstractText, c.expectAbstract);
    }
  }
  for (const p of fixture.pdbNoise) {
    const entry = D.pdbClassifyEntry(pdbRaw(p), 'plant');
    assert.equal(entry.category, p.cat, p.id);
    assert.equal(entry.relevant, false, p.id);
    assert.equal(D.pdbGroupRows([entry]).length, 0, p.id);
  }
  const bioV2 = D.bioRow({
    doi: '10.1101/2026.12.20.999999',
    version: '2',
    date: '2026-12-25',
    title: 'Synthetic plant peptide study',
    abstract: 'Synthetic abstract.',
  });
  assert.equal(bioV2.revisionDate, '2026-12-25');
  assert.equal(bioV2.firstPublicationDate, undefined);
});

test('fixed-date rolling time windows, 24h overlap, invalid dates, and field separation', () => {
  const at = (offset, field = 'firstPublicationDate') => ({ [field]: D.shift(TODAY, offset) });
  for (const days of [7, 30, 90]) {
    const range = { from: D.shift(TODAY, 1 - days), to: TODAY };
    assert.equal(D.ageMatch(at(1 - days), 'published', range, FIXED_NOW), true, `${days}d start`);
    assert.equal(D.ageMatch(at(-days), 'published', range, FIXED_NOW), false, `${days}d outside`);
    assert.equal(D.ageMatch(at(1), 'published', range, FIXED_NOW), false, `${days}d future`);
  }
  assert.equal(D.ageMatch(at(0), 'published', { hours: 24 }, FIXED_NOW), true);
  assert.equal(D.ageMatch(at(-1), 'published', { hours: 24 }, FIXED_NOW), true);
  assert.equal(D.ageMatch(at(-2), 'published', { hours: 24 }, FIXED_NOW), false);
  assert.equal(D.ageMatch(at(1), 'published', { hours: 24 }, FIXED_NOW), false);
  assert.equal(D.iso('2026-02-30'), '');
  assert.equal(D.dateOf({ revisionDate: TODAY }, 'published'), '');
  assert.equal(D.dateOf({ revisionDate: TODAY }, 'updated'), TODAY);
  assert.equal(D.dateOf({ firstIndexDate: TODAY }, 'entered'), '');
  assert.equal(D.dateOf({ electronicPublicationDate: '2026-12-20', pubmedEntryDate: '2026-12-24' }, 'online'), '2026-12-20');
  assert.equal(D.dateOf({ electronicPublicationDate: '2026-12-20', pubmedEntryDate: '2026-12-24' }, 'entered'), '2026-12-24');
});

test('deduplication, caution survival, enrichment dates, and version links in D.merge', () => {
  const baseDoi = '10.9999/synthetic.plantkit.merge-01';
  const title = 'Transcriptional regulation of legume root nodule morphogenesis';
  const abstractText = 'Symbiotic nitrogen fixation involves NSP1 and NIN in Medicago truncatula root nodules.';

  const merged = D.merge([
    { source: 'EPMC', id: '10001', doi: baseDoi.toUpperCase(), pmid: '55500001', title, abstractText, firstPublicationDate: '2026-12-18', sources: ['epmc'], flags: ['正式发表'] },
    { source: 'OA', id: 'W10001', doi: 'https://doi.org/' + baseDoi, title, firstPublicationDate: '2026-12-12', sources: ['oa'], flags: ['正式发表'] },
    { source: 'MED', id: '55500001', pmid: '55500001', title, sources: ['med'], flags: ['原文有更正'] },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].firstPublicationDate, '2026-12-12');
  assert.deepEqual([...new Set(merged[0].sources)].sort(), ['epmc', 'med', 'oa']);
  assert.equal(D.assess(merged[0]).caution, '原文有更正');
  assert.equal(D.assess(merged[0]).priority, '先核对记录');

  assert.equal(D.merge([
    { source: 'PPR', id: 'pre-no-doi', title, abstractText, flags: ['预印本'], sources: ['bio'] },
    { source: 'EPMC', id: 'pub-no-doi', title, abstractText, flags: ['正式发表'], sources: ['epmc'] },
  ]).length, 2);

  const preDoi = '10.1101/2026.12.01.999991';
  const pubDoi = '10.9999/synthetic.plantkit.pub-999991';
  const preRow = { source: 'PPR', id: preDoi, doi: preDoi, title, abstractText, authorString: 'Zhang W', flags: ['预印本'], sources: ['bio'] };
  const pubRow = { source: 'EPMC', id: '999991', doi: pubDoi, title: title.toUpperCase(), abstractText, authorString: 'Zhang W', flags: ['正式发表'], sources: ['epmc'] };
  const inferred = D.merge([preRow, pubRow]);
  assert.equal(inferred.length, 2);
  assert.deepEqual(inferred[0].inferredRelated, [pubDoi]);
  assert.deepEqual(inferred[1].inferredRelated, [preDoi]);

  const explicit = D.merge([{ ...preRow, related: [pubDoi] }, pubRow]);
  assert(!explicit.some(r => r.inferredRelated));
  assert.deepEqual(explicit[0].related, [pubDoi]);
  assert.deepEqual(explicit[1].related, [preDoi]);

  const enriched = D.merge([
    { source: 'EPMC', id: '999992', doi: '10.9999/synthetic.plantkit.enrich-01', title: 'Cryo-EM structure of an Arabidopsis glycosyltransferase', firstPublicationDate: '2026-12-10', sources: ['epmc'], flags: ['正式发表'] },
    { source: 'PDB', id: '9SYN', doi: '10.9999/synthetic.plantkit.enrich-01', title: 'Cryo-EM structure of an Arabidopsis glycosyltransferase', firstPublicationDate: '2026-12-22', sources: ['pdb'], flags: [], pdbEntries: [{ pdbId: '9SYN', method: 'EM', resolution: 2.6, releaseDate: '2026-12-22' }] },
  ]);
  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].firstPublicationDate, '2026-12-10');
  assert.equal(enriched[0].pdbEntries[0].pdbId, '9SYN');
});

test('citation counts and expansion metadata do not alter assess() relevance level', () => {
  const sample = fixture.cases.find(c => c.id === 'pos-a1-pep').r;
  const low = D.assess({ ...sample, citedByCount: 0 });
  const high = D.assess({
    ...sample,
    citedByCount: 99999,
    expansionChannels: ['citation_forward', 'biblio_coupling', 'semantic_rec'],
    discoveryOrigin: 'citation',
    discoveryOrigins: ['citation'],
  });
  assert.equal(high.level, low.level);
  assert.equal(high.area, low.area);
});
