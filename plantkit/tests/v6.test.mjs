import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  validate, assemble, cached,
  promptVersion, fulltextPromptVersion, fulltextHash
} from '../pipeline/analyze.mjs';
import {CURATED_PLANT_SEEDS, isPlantRelevant, isDomainCouplingRef} from '../pipeline/sources/citation.mjs';
import {assessPlantFit, BIORXIV_EXTRA_CATEGORIES, SECONDARY_JOURNALS} from '../pipeline/sources/preprints.mjs';
import {parseJatsFullText} from '../pipeline/pmc-fulltext.mjs';

const D = globalThis.PlantDiscovery;
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const data = JSON.parse(read('data/discovery.json'));
const cache = JSON.parse(read('data/digests.json'));

test('v6 schema backward-compatibility, source profiles, and Xu Lab seed coverage', () => {
  for (const k of ['pdb', 'cite', 'sem', 'ppr_ext', 'cross_sec']) {
    assert(Object.hasOwn(D.sourceNames, k), 'Missing sourceName: ' + k);
  }
  assert(!D.browserSourceOrder.includes('med'), 'browserSourceOrder should skip med locally');
  assert(D.browserSourceOrder.includes('pdb'), 'browserSourceOrder should include pdb');
  assert(D.labQuery.includes('10.7554/elife.97196'), 'labQuery missing eLife 2025 Xu Lab seed');

  // v5-shaped record (no v6 fields) passes norm/merge/assess cleanly
  const v5 = {
    source: 'EPMC', id: '999999', doi: '10.1038/s41477-026-00001-1',
    title: 'Arabidopsis MIK2-BAK1 receptor recognizes SCOOP peptide ligand',
    abstractText: 'Structural analysis of receptor-like kinase BAK1 and MIK2 binding SCOOP peptide in Arabidopsis.',
    firstPublicationDate: '2026-12-20', types: ['Journal Article']
  };
  const n = D.norm(v5, 'epmc');
  assert(n && !n.pdbEntries && !n.expansionChannels && !n.fulltextAvailable);
  assert.equal(D.merge([n]).length, 1);
  assert.equal(D.assess(n).level, 3);
  assert.equal(D.merge(data.rows).length, data.rows.length);
});

test('citation expansion and citation counts never alter assess().level', () => {
  const sample = data.rows.find(r => !D.isLab(r) && D.assess(r).level >= 2);
  assert(sample);
  const baseLevel = D.assess({ ...sample, citedByCount: 0 }).level;
  const boosted = {
    ...sample,
    citedByCount: 99999,
    expansionChannels: ['citation_forward', 'biblio_coupling', 'semantic_rec'],
    expansionReason: '引用课题组论文 · 与课题组共享核心参考文献 · 语义相近推荐',
    seedMatches: ['10.1038/s41477-026-02377-7', '10.1038/s41467-026-75068-8', '10.7554/elife.97196'],
    discoveryOrigin: 'citation',
    discoveryOrigins: ['citation'],
  };
  assert.equal(D.assess(boosted).level, baseLevel);
});

test('PDB classification blocks Nonea misannotations, groups 30 entries, tightens NMR 22ZZ, and merges TBP', () => {
  // Synthetic Nonea (taxid 203745) DNA-only misannotation must be rejected
  const noneaRaw = {
    rcsb_id: '9TST',
    struct: { title: 'Crystal structure of human topoisomerase II-DNA cleavage complex' },
    rcsb_accession_info: { initial_release_date: '2026-12-23T00:00:00Z' },
    exptl: [{ method: 'X-RAY DIFFRACTION' }],
    rcsb_entry_info: { resolution_combined: [2.5] },
    rcsb_primary_citation: { title: 'Human Topo II DNA complex', journal_abbrev: 'To Be Published' },
    polymer_entities: [
      {
        entity_poly: { rcsb_entity_polymer_type: 'Polypeptide(L)' },
        rcsb_polymer_entity: { pdbx_description: 'DNA topoisomerase 2-alpha' },
        rcsb_entity_source_organism: [{ ncbi_scientific_name: 'Homo sapiens', ncbi_taxonomy_id: 9606 }],
      },
      {
        entity_poly: { rcsb_entity_polymer_type: 'Polydeoxyribonucleotide' },
        rcsb_polymer_entity: { pdbx_description: 'DNA oligonucleotide' },
        rcsb_entity_source_organism: [{ ncbi_scientific_name: 'Nonea', ncbi_taxonomy_id: 203745 }],
      },
    ],
  };
  const nonea = D.pdbClassifyEntry(noneaRaw, 'plant');
  assert.equal(nonea.category, '物种误标排除');
  assert.equal(nonea.relevant, false);
  assert.equal(D.pdbGroupRows([nonea]).length, 0);

  // NMR 22ZZ chloroplast sunscreening condensate must NOT be misclassified as receptor/signaling
  const nmr22zz = D.pdbClassifyEntry({
    rcsb_id: '22ZZ',
    struct: { title: 'Chloroplast sunscreening by protein condensates confers high-light tolerance.' },
    struct_keywords: { pdbx_keywords: 'SIGNALING PROTEIN', text: 'signaling, plant' },
    rcsb_accession_info: { initial_release_date: '2026-12-02T00:00:00Z' },
    exptl: [{ method: 'SOLUTION NMR' }],
    rcsb_primary_citation: { title: 'Chloroplast sunscreening by protein condensates confers high-light tolerance.', pdbx_database_id_DOI: '10.1016/j.cell.2026.05.042', journal_abbrev: 'Cell' },
    polymer_entities: [{
      entity_poly: { rcsb_entity_polymer_type: 'Polypeptide(L)' },
      rcsb_entity_source_organism: [{ ncbi_scientific_name: 'Arabidopsis thaliana', ncbi_taxonomy_id: 3702 }],
    }],
  }, 'plant');
  assert.equal(nmr22zz.method, 'NMR');
  assert.notEqual(nmr22zz.category, '植物受体与信号复合物');

  // 30 structures sharing one DOI collapse into 1 grouped record
  const thirty = Array.from({ length: 30 }, (_, i) => D.pdbClassifyEntry({
    rcsb_id: '9P' + String(i).padStart(2, '0').replace(/0/g, 'A'),
    struct: { title: 'Crystal structure of tetraketide synthase ' + i },
    rcsb_accession_info: { initial_release_date: '2026-12-09T00:00:00Z' },
    exptl: [{ method: 'X-RAY DIFFRACTION' }],
    rcsb_entry_info: { resolution_combined: [1.5 + i * 0.05] },
    rcsb_primary_citation: {
      title: 'Crystal structures of tetraketide synthase reveal partitioning in cannabinoid biosynthesis',
      pdbx_database_id_DOI: '10.1038/s41467-026-79495-5',
      journal_abbrev: 'Nat Commun',
    },
    polymer_entities: [{
      entity_poly: { rcsb_entity_polymer_type: 'Polypeptide(L)' },
      rcsb_entity_source_organism: [{ ncbi_scientific_name: 'Cannabis sativa', ncbi_taxonomy_id: 3483 }],
      uniprots: [{ rcsb_uniprot_container_identifiers: { uniprot_id: 'F1LKH8' } }],
    }],
  }, 'plant'));
  const grouped = D.pdbGroupRows(thirty);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].pdbEntries.length, 30);
  assert.equal(grouped[0].pdbEntries[0].resolution, 1.5);
  assert.equal(grouped[0].pdbEntries[0].method, 'X-RAY');

  // TBP row merges cleanly when matching paper DOI later arrives
  const tbpEntry = D.pdbClassifyEntry({
    rcsb_id: '9PT6',
    struct: { title: 'Cryo-EM structure of the flax M resistosome immune complex' },
    rcsb_accession_info: { initial_release_date: '2026-12-23T00:00:00Z' },
    exptl: [{ method: 'ELECTRON MICROSCOPY' }],
    rcsb_entry_info: { resolution_combined: [2.7] },
    rcsb_primary_citation: { title: 'Cryo-EM structure of the flax M resistosome immune complex', journal_abbrev: 'To Be Published' },
    polymer_entities: [{
      entity_poly: { rcsb_entity_polymer_type: 'Polypeptide(L)' },
      rcsb_entity_source_organism: [{ ncbi_scientific_name: 'Linum usitatissimum', ncbi_taxonomy_id: 4006 }],
    }],
  }, 'plant');
  const [tbpRow] = D.pdbGroupRows([tbpEntry]);
  assert.equal(tbpRow.source, 'PDB');
  assert.equal(tbpRow.id, '9PT6');
  assert.equal(tbpRow.tbp, true);

  const laterPaper = D.norm({
    source: 'EPMC', id: '987654', doi: '10.1038/s41477-027-99999-9',
    title: 'Cryo-EM structure of the flax M resistosome immune complex',
    abstractText: 'Cryo-EM structure of the flax M resistosome reveals plant immune activation.',
    authorString: 'Smith J, Doe A', journalTitle: 'Nature Plants',
    pubYear: '2027', firstPublicationDate: '2027-01-10', types: ['Journal Article'],
  }, 'epmc');
  const merged = D.merge([tbpRow, laterPaper]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].doi, '10.1038/s41477-027-99999-9');
  assert.equal(merged[0].pdbEntries[0].pdbId, '9PT6');
  assert(!merged[0].tbp);
  assert(!merged[0].flags.includes('待发表'));
});

test('citation seeds, NON_PLANT_ONLY_RE guard order, software stop-list, and preprint plant-fit', () => {
  assert.equal(CURATED_PLANT_SEEDS.length, 6);
  assert(CURATED_PLANT_SEEDS.some(s => s.s2Doi === '10.7554/elife.97196'));

  // NON_PLANT_ONLY_RE checked BEFORE PLANT_RE unless core plant species/gene is in title
  assert.equal(isPlantRelevant('Structural mechanism of fungal Grr1 ubiquitination', 'Unlike Arabidopsis DELLA complexes, Grr1 acts in yeast.'), false);
  assert.equal(isPlantRelevant('Influenza neuraminidase inhibition assay', 'Tested alongside plant flavonoid controls.'), false);
  assert.equal(isPlantRelevant('Alzheimer disease signaling pathway', 'Mentions Arabidopsis homolog briefly.'), false);
  assert.equal(isPlantRelevant('HIV-1 vaccine design using plant-derived nanoparticles', 'Expressed in Nicotiana leaves.'), false);
  assert.equal(isPlantRelevant('Expanding the RHT1 DELLA allelic series in wheat', 'Field trials across solar radiation gradients.'), true);
  assert.equal(isPlantRelevant('A spatiotemporal map of Medicago truncatula nodulation', 'Flavonoids induce rhizobial nod genes.'), true);

  // Software/method refs excluded from bibliographic coupling
  for (const title of ['Highly accurate protein structure prediction with AlphaFold', 'PHENIX: comprehensive Python system', 'Features and development of Coot', 'CHARMM36m force field']) {
    assert.equal(isDomainCouplingRef({ title, cited_by_count: 500, primary_topic: { field: { display_name: 'Plant Science' } } }), false, title);
  }
  assert.equal(isDomainCouplingRef({ title: 'Structural basis for flg22-induced activation of FLS2-BAK1', cited_by_count: 927, primary_topic: { field: { display_name: 'Plant Science' } } }), true);

  // Preprints config skips zero-yield molecular_biology, uses from-pub-date for Elsevier/Springer
  assert.deepEqual(BIORXIV_EXTRA_CATEGORIES, ['biochemistry', 'biophysics', 'microbiology']);
  for (const key of ['structure', 'abiotech', 'jbc']) {
    assert.equal(SECONDARY_JOURNALS.find(j => j.key === key)?.dateFilter, 'pub', key);
  }
  // Single-mention FP in general journal blocked
  assert.equal(assessPlantFit({
    title: 'Suppression of loss of the FabH synthase III in Enterococcus faecalis',
    abstractText: 'Unlike chloroplasts, Enterococcus relies on FabF.',
  }, 'general').plantRelevant, false);
  // Plant journal article kept
  assert.equal(assessPlantFit({
    title: 'A chitosan receptor system expands fungal glycan recognition beyond chitin',
    abstractText: 'Signaling mechanism characterized in rice.',
  }, 'plant').plantRelevant, true);
});

test('dual digest provenance accepts xu-abstract-1 and xu-fulltext-1 and rejects mismatches', () => {
  const anchor = data.rows.find(r => D.isLab(r) && r.pmcid && r.abstractText && cache[D.identity(r)]?.promptVersion === promptVersion);
  assert(anchor, 'Need a PMC lab paper with cached abstract digest');
  const absDigest = cache[D.identity(anchor)];
  assert.equal(absDigest.promptVersion, promptVersion);
  assert.equal(validate(absDigest, anchor, absDigest.model), absDigest);

  // Mixing 基于全文 on xu-abstract-1 must throw
  assert.throws(() => validate({ ...absDigest, analysisScope: '基于全文' }, anchor, absDigest.model));

  // Valid xu-fulltext-1 digest passes
  const ftText = '## Abstract\nSample\n## Results\nStructure determined at 2.3 A.';
  const ftOut = {
    titleZh: absDigest.titleZh, oneLiner: absDigest.oneLiner, background: absDigest.background,
    problemSolved: absDigest.problemSolved, methods: absDigest.methods, keyFindings: absDigest.keyFindings,
    potentialNovelty: absDigest.potentialNovelty, limitations: '正文未提供田间验证数据。',
    area: absDigest.area, relevanceGrade: absDigest.relevanceGrade, relevanceBasis: absDigest.relevanceBasis,
    priority: absDigest.priority, whyWatch: absDigest.whyWatch, labConnection: absDigest.labConnection,
    keyFigures: '图1展示复合物冷冻电镜三维结构，图2验证关键残基突变体结合亲和力。',
  };
  const ftDigest = assemble(anchor, ftOut, absDigest.model, { fulltext: { pmcid: anchor.pmcid, text: ftText, figureCount: 6 } });
  assert.equal(ftDigest.promptVersion, fulltextPromptVersion);
  assert.equal(ftDigest.analysisScope, '基于全文');
  assert.equal(ftDigest.fulltextHash, fulltextHash(ftText));
  assert.equal(validate(ftDigest, anchor, absDigest.model, { expectedFulltextHash: ftDigest.fulltextHash }), ftDigest);
  assert(cached({ [D.identity(anchor)]: ftDigest }, anchor, absDigest.model, { expectedFulltextHash: ftDigest.fulltextHash }));

  // Stale fulltextHash, wrong scope, missing pmcid, bad figureCount must throw
  assert.throws(() => validate(ftDigest, anchor, absDigest.model, { expectedFulltextHash: '0'.repeat(64) }));
  assert.throws(() => validate({ ...ftDigest, analysisScope: '基于摘要' }, anchor, absDigest.model));
  assert.throws(() => validate(ftDigest, { ...anchor, pmcid: '' }, absDigest.model));
  assert.throws(() => validate({ ...ftDigest, figureCount: -1 }, anchor, absDigest.model));
});

test('JATS XML parser handles nested sections, figures, tables, review fallback, PDB IDs, and missing body', () => {
  const xml = `<!DOCTYPE article><article>
    <front><article-meta>
      <title-group><article-title>Crystal structure of <italic>Arabidopsis</italic> receptor &amp; ligand</article-title></title-group>
      <abstract><p>Reveals binding mechanism (PDB: 9X5F, PDB 2025).</p></abstract>
    </article-meta></front>
    <body>
      <sec><title>Overview</title><p>Background prose.</p>
        <sec><title>Subtopic A</title><p>Nested detail with PDB ID 7Y4I.</p></sec>
      </sec>
      <fig id="f1"><label>Fig. 1</label><caption><title>Overall fold.</title><p>Cryo-EM density at 2.3 &#197;.</p></caption></fig>
      <table-wrap id="t1"><label>Table 1</label><caption><p>Data collection statistics.</p></caption></table-wrap>
    </body>
  </article>`;
  const parsed = parseJatsFullText(xml, 'PMC999999');
  assert.equal(parsed.hasBody, true);
  assert.equal(parsed.title, 'Crystal structure of Arabidopsis receptor & ligand');
  assert(parsed.abstractText.includes('binding mechanism'));
  assert.equal(parsed.sectionCount, 1);
  assert.equal(parsed.sectionSummary[0].role, 'other');
  assert.equal(parsed.sectionSummary[0].subCount, 1);
  assert.equal(parsed.figureCount, 1);
  assert.equal(parsed.figures[0].label, 'Fig. 1');
  assert(parsed.figures[0].caption.includes('2.3 Å'));
  assert.equal(parsed.tableCount, 1);
  assert.deepEqual(parsed.pdbIdsInText.sort(), ['7Y4I', '9X5F']);
  assert(parsed.digestInput.text.includes('Overview'));
  assert(parsed.digestInput.text.includes('Fig. 1'));

  const noBody = parseJatsFullText('<article><front><article-meta><title-group><article-title>No body</article-title></title-group></article-meta></front></article>', 'PMC1');
  assert.equal(noBody.hasBody, false);
  assert.equal(noBody.sectionCount, 0);
  assert.equal(noBody.figureCount, 0);
});

test('EDAT honesty preserved when PubMed fails and Europe PMC returns firstIndexDate', () => {
  const row = { firstIndexDate: data.end, electronicPublicationDate: data.end };
  assert.equal(D.dateOf(row, 'entered'), '');
  assert.equal(D.entryUnavailable('entered', { state: 'failed' }, [row]), true);
  assert.equal(D.entryUnavailable('entered', { state: 'failed' }, [{ pubmedEntryDate: data.end }]), false);
});

test('bundle size < 2.5 MB, synced single-file output, zero raw XML, and all cached digests preserved', () => {
  const distBuf = readFileSync(new URL('../dist/index.html', import.meta.url));
  const singleBuf = readFileSync(new URL('../../植研集.html', import.meta.url));
  assert(distBuf.equals(singleBuf), 'dist/index.html and ../植研集.html must match byte-for-byte');
  assert(distBuf.byteLength < 2.5 * 1024 * 1024, `Bundle too large: ${distBuf.byteLength} bytes`);

  const rawDisc = read('data/discovery.json');
  assert(!/<article[\s>]|<table-wrap[\s>]|<sec[\s>]|<\/fig>/i.test(rawDisc), 'Raw JATS XML must not be stored in discovery.json');
  assert(!/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{30,}|BEGIN [A-Z ]*PRIVATE KEY/i.test(rawDisc));

  const expectedDigests = {};
  for (const r of data.rows) {
    const key = D.identity(r);
    const d = cache[key];
    if (d && cached(cache, r, d.model)) expectedDigests[key] = d;
  }
  const validDigests = Object.keys(expectedDigests).length;
  const embedded = JSON.parse(distBuf.toString().match(/const discoveryData=(.+);\n/)[1]);
  assert.deepEqual(embedded.digests, expectedDigests);
  if (process.env.PLANTKIT_ALLOW_PARTIAL_DIGESTS === '1') {
    assert(validDigests >= 4, `Expected >= 4 preserved valid digests in CI, got ${validDigests}`);
  } else {
    assert(validDigests >= 52, `Expected >= 52 preserved valid digests, got ${validDigests}`);
    assert.equal(validDigests, Object.keys(cache).length);
    assert.deepEqual(embedded.digests, cache);
  }
});
