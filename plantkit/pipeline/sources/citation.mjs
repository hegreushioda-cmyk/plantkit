// Zero-dependency Citation-Graph & Semantic Recommendation collector (PlantKit v6).
// Uses ONLY the 6 curated plant/symbiotic Xu Lab seed papers.
import '../../discovery.js';

const D = globalThis.PlantDiscovery;
const UA = 'PlantKit/6.0 (public academic discovery; mailto:plantkit@example.org)';

export const CURATED_PLANT_SEEDS = [
  { id: 'W7213459713', doi: '10.1038/s41477-026-02377-7', area: 1, label: 'SCREW 小肽的识别 (Nat Plants 2026)' },
  { id: 'W7167047736', doi: '10.1038/s41467-026-75068-8', area: 2, label: '水稻 DELLA 周转重编程 (Nat Commun 2026)' },
  { id: 'W7164082050', doi: '10.1093/plcell/koag161', area: 0, label: 'NSP1–NSP2 与豆科结瘤 (Plant Cell 2026)' },
  { id: 'W4399632758', doi: '10.7554/elife.97196.4', s2Doi: '10.7554/elife.97196', area: 0, label: 'NopT 靶向结瘤因子受体 (eLife 2025)' },
  { id: 'W4404144108', doi: '10.1038/s41477-024-01836-3', area: 1, label: 'MIK2–BAK1 与 SCOOP 识别 (Nat Plants 2024)' },
  { id: 'W4310700279', doi: '10.1038/s41467-022-35234-0', area: 2, label: 'SPINDLY 底物特异性 (Nat Commun 2022)' },
];

// Exclude generic computational/structural software/method papers from bibliographic coupling seeds.
export const METHOD_STOP_RE = /alphafold|chimerax|chimera\b|phenix|coot\b|relion|cryosparc|pymol|ccp4|molprobity|charmm|gromacs|amber\b|openmm|imagej|fiji|clustal|mega\b|blast\b|deseq2|seurat|samtools|bowtie|pheatmap|ggplot|graphpad|prism|software|diffraction data|potential functions|canonical dynamics|macromolecular assembl|transformation of yeast|molecular dynamics|crystallograph|hkl-?2000|phaser|shelx|refmac|buster|xds\b|arp\/warp|auto-?proc/i;

export const PLANT_RE = /\b(?:plants?|arabidopsis|oryza|rice|wheat|triticum|maize|zea mays|soybean|glycine max|medicago|lotus|legumes?|rhizobi\w*|sinorhizobi\w*|bradyrhizobi\w*|nodul\w*|symbiosome\w*|nicotiana|tomato|solanum|cucumber|cotton|gossypium|brassica|barley|hordeum|spinach|fabaceae|poaceae|phytocytokine\w*|receptor[- ]like kinase\w*|lrr-?rlk\w*|rlks?|bak1|serk\d*|mik2|fls2|feronia|rht1|della|slr1|spindly|rubisco|chloroplast\w*|plastid\w*|phytosulfokine\w*|scoop\w*|screw\w*|ctnip\w*|ralf\w*|cle\d+|stomat\w*|phytohormon\w*|auxin|gibberellin|abscisic|jasmonat\w*|salicylat\w*|brassinosteroid|strigolacton\w*|powdery mildew|verticillium|magnaporthe|zymoseptoria|blumeria|puccinia|fucosyltransferase|o-fucosylation|chitinase\w*|nopt|nop[lpm]|nod factor)\b/i;

// Strong plant species/gene terms allowed to override non-plant abstract mentions (e.g. "solar radiation" in wheat).
const SPECIFIC_PLANT_TITLE_RE = /\b(?:arabidopsis|oryza|rice|wheat|triticum|maize|zea mays|soybean|glycine max|medicago|lotus japonicus|legumes?|rhizobi\w*|sinorhizobi\w*|bradyrhizobi\w*|nodul\w*|symbiosome\w*|nicotiana|solanum|barley|hordeum|brassica|bak1|serk\d*|mik2|fls2|feronia|rht1|della|slr1|spindly|scoop\w*|screw\w*|ctnip\w*|ralf\w*|nopt|nod factor|phytosulfokine\w*|receptor[- ]like kinase\w*|lrr-?rlk\w*)\b/i;

export const NON_PLANT_ONLY_RE = /\b(?:alzheimer|glioma|hepatocellular|kidney|renal|liver endothelial|human sipa1l2|influenza|hiv-1|tcr-?pmhc|ig[gm]1 fc|vaccine|acinetobacter|abaucin|mycobacteriophage|antiphage|bacillus megaterium|bacillus thuringiensis|fijivirus|gaas nanoparticle|cubic bn|bbb permeability|nanoscale channel|block copolymer|solar cell|ammonia borane|olefins?|grr1|mraz|yicc|fungal\s+scf)\b/i;

// Guard order: check NON_PLANT_ONLY_RE BEFORE PLANT_RE unless a core plant species/gene appears in the title.
export function isPlantRelevant(title, abstract = '') {
  const t = String(title || '');
  const text = `${t} ${abstract || ''}`;
  if (NON_PLANT_ONLY_RE.test(text) && !SPECIFIC_PLANT_TITLE_RE.test(t)) return false;
  return PLANT_RE.test(text);
}

export function isDomainCouplingRef(ref) {
  if (!ref?.title || METHOD_STOP_RE.test(ref.title)) return false;
  const cc = ref.cited_by_count || 0;
  if (cc < 15 || cc > 2500) return false;
  const field = ref.primary_topic?.field?.display_name || '';
  const sub = ref.primary_topic?.subfield?.display_name || '';
  return /Plant Science|Agricultural|Botany|Microbiology/i.test(`${field} ${sub}`) || PLANT_RE.test(ref.title);
}

function reconstructAbstract(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const words = [];
  for (const [word, positions] of Object.entries(inv)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 15000) words[pos] = word;
    }
  }
  return words.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

async function fetchJson(url, { method, headers, body, signal, timeoutMs = 24000, retries = 2 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(onAbort, timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'User-Agent': UA, ...(headers || {}) },
        body,
        signal: abort.signal,
        referrerPolicy: 'no-referrer',
      });
      if (res.ok) return await res.json();
      lastErr = new Error(`HTTP ${res.status}`);
      if (res.status === 429 && i < retries) {
        await new Promise(r => setTimeout(r, 2500 * (i + 1)));
        continue;
      }
      if (res.status < 500 && res.status !== 408) throw lastErr;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (i < retries) await new Promise(r => setTimeout(r, 1200 * 2 ** i));
  }
  throw lastErr || new Error('Request failed');
}

function toRecord({ sourceCode, sourceTag, id, doi, pmid, pmcid, title, abstractText, authorString, journalTitle, date, isPreprint, isReview, isRetracted, isOpenAccess, oaUrl, channel, seedDois }) {
  const types = isPreprint ? ['preprint'] : isReview ? ['article', 'review'] : ['article'];
  const rec = D.norm({
    source: isPreprint ? 'PPR' : sourceCode,
    id: id || doi,
    doi,
    pmid,
    pmcid,
    title,
    abstractText,
    authorString,
    journalTitle,
    pubYear: date?.slice(0, 4),
    firstPublicationDate: date,
    publishedDate: date,
    types,
    is_retracted: isRetracted,
    isOpenAccess,
    oaUrl,
    discoveryOrigin: 'citation',
    discoveryOrigins: ['citation'],
    expansionChannels: [channel],
    expansionReason: D.expansionReasonFrom([channel]),
    seedMatches: D.unique((seedDois || []).map(s => D.validDoi(s) || s)),
    dateSource: sourceTag,
  }, sourceTag);
  return rec;
}

export async function collectOpenAlexCitations({ start, end, seeds = CURATED_PLANT_SEEDS, signal } = {}) {
  const seedMap = new Map(seeds.map(s => [s.id, s]));
  const rows = [];
  let examined = 0;
  let fwdCount = 0;
  let bibCount = 0;
  let partialError = null;

  // 1. Forward citations (`cites:`) from curated plant Xu Lab seeds
  try {
    const fwdParams = new URLSearchParams({
      filter: `cites:${seeds.map(s => s.id).join('|')},from_publication_date:${start},to_publication_date:${end},type:article|review|preprint`,
      per_page: '100',
      sort: 'publication_date:desc',
      select: 'id,doi,title,publication_date,primary_location,authorships,abstract_inverted_index,type,is_retracted,ids,open_access,referenced_works',
    });
    const fwdData = await fetchJson(`https://api.openalex.org/works?${fwdParams}`, { signal });
    const works = fwdData.results || [];
    examined += works.length;
    for (const w of works) {
      const abs = reconstructAbstract(w.abstract_inverted_index);
      const matchedSeedDois = (w.referenced_works || [])
        .map(u => u.split('/').pop())
        .filter(id => seedMap.has(id))
        .map(id => seedMap.get(id).s2Doi || seedMap.get(id).doi);
      if (!matchedSeedDois.length || !isPlantRelevant(w.title, abs)) continue;
      const src = w.primary_location?.source;
      const isPreprint = w.type === 'preprint' || /biorxiv|research square|medrxiv|preprints\.org/i.test(src?.display_name || '');
      const rec = toRecord({
        sourceCode: 'OA',
        sourceTag: 'cite',
        id: w.id?.split('/').pop(),
        doi: w.doi,
        pmid: w.ids?.pmid?.match(/(\d+)\/?$/)?.[1],
        pmcid: w.ids?.pmcid?.match(/PMC\d+/i)?.[0],
        title: w.title,
        abstractText: abs,
        authorString: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean).join(', '),
        journalTitle: src?.display_name || '',
        date: w.publication_date,
        isPreprint,
        isReview: w.type === 'review',
        isRetracted: w.is_retracted,
        isOpenAccess: w.open_access?.is_oa ? 'Y' : 'N',
        oaUrl: /^https:\/\/[^?#@\s]+$/i.test(w.open_access?.oa_url || '') ? w.open_access.oa_url : undefined,
        channel: 'citation_forward',
        seedDois: matchedSeedDois,
      });
      if (rec) { rows.push(rec); fwdCount++; }
    }
  } catch (e) {
    if (signal?.aborted) throw e;
    partialError = e.message;
  }

  // 2. Software-ref-filtered bibliographic coupling
  try {
    const seedMeta = await fetchJson(`https://api.openalex.org/works?filter=ids.openalex:${seeds.map(s => s.id).join('|')}&per_page=10&select=id,referenced_works`, { signal });
    const refToSeeds = new Map();
    for (const sw of seedMeta.results || []) {
      const sid = sw.id.split('/').pop();
      for (const ru of sw.referenced_works || []) {
        const rid = ru.split('/').pop();
        if (!refToSeeds.has(rid)) refToSeeds.set(rid, []);
        refToSeeds.get(rid).push(sid);
      }
    }
    const candidateRefIds = [...refToSeeds.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 100)
      .map(([id]) => id);
    const refMetaList = [];
    for (let i = 0; i < candidateRefIds.length; i += 50) {
      const chunk = candidateRefIds.slice(i, i + 50);
      const r = await fetchJson(`https://api.openalex.org/works?filter=ids.openalex:${chunk.join('|')}&per_page=50&select=id,title,publication_year,cited_by_count,primary_topic`, { signal });
      refMetaList.push(...(r.results || []));
    }
    const domainRefs = refMetaList
      .filter(isDomainCouplingRef)
      .sort((a, b) => (refToSeeds.get(b.id.split('/').pop())?.length || 0) - (refToSeeds.get(a.id.split('/').pop())?.length || 0) || (b.cited_by_count || 0) - (a.cited_by_count || 0))
      .slice(0, 25);
    const domainRefIds = new Set(domainRefs.map(w => w.id.split('/').pop()));

    if (domainRefIds.size >= 3) {
      const bibParams = new URLSearchParams({
        filter: `cites:${[...domainRefIds].join('|')},from_publication_date:${start},to_publication_date:${end},type:article|review|preprint`,
        per_page: '100',
        sort: 'publication_date:desc',
        select: 'id,doi,title,publication_date,primary_location,authorships,abstract_inverted_index,type,is_retracted,ids,open_access,referenced_works',
      });
      const bibData = await fetchJson(`https://api.openalex.org/works?${bibParams}`, { signal });
      const bibWorks = bibData.results || [];
      examined += bibWorks.length;
      for (const w of bibWorks) {
        const sharedRefIds = (w.referenced_works || [])
          .map(u => u.split('/').pop())
          .filter(id => domainRefIds.has(id));
        if (sharedRefIds.length < 2) continue;
        const abs = reconstructAbstract(w.abstract_inverted_index);
        if (!isPlantRelevant(w.title, abs)) continue;
        const matchedSeedDois = [];
        for (const rid of sharedRefIds.slice(0, 4)) {
          for (const sid of (refToSeeds.get(rid) || []).slice(0, 2)) {
            const seed = seedMap.get(sid);
            if (seed) matchedSeedDois.push(seed.s2Doi || seed.doi);
          }
        }
        const src = w.primary_location?.source;
        const isPreprint = w.type === 'preprint' || /biorxiv|research square|medrxiv|preprints\.org/i.test(src?.display_name || '');
        const rec = toRecord({
          sourceCode: 'OA',
          sourceTag: 'cite',
          id: w.id?.split('/').pop(),
          doi: w.doi,
          pmid: w.ids?.pmid?.match(/(\d+)\/?$/)?.[1],
          pmcid: w.ids?.pmcid?.match(/PMC\d+/i)?.[0],
          title: w.title,
          abstractText: abs,
          authorString: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean).join(', '),
          journalTitle: src?.display_name || '',
          date: w.publication_date,
          isPreprint,
          isReview: w.type === 'review',
          isRetracted: w.is_retracted,
          isOpenAccess: w.open_access?.is_oa ? 'Y' : 'N',
          oaUrl: /^https:\/\/[^?#@\s]+$/i.test(w.open_access?.oa_url || '') ? w.open_access.oa_url : undefined,
          channel: 'biblio_coupling',
          seedDois: matchedSeedDois,
        });
        if (rec) { rows.push(rec); bibCount++; }
      }
    }
  } catch (e) {
    if (signal?.aborted) throw e;
    partialError = partialError ? `${partialError}; ${e.message}` : e.message;
  }

  const merged = D.merge(rows);
  const state = partialError ? (merged.length ? 'partial' : 'failed') : 'ok';
  return {
    state,
    count: merged.length,
    examined,
    fwdCount,
    bibCount,
    ...(partialError ? { error: partialError } : {}),
    rows: merged,
  };
}

export async function collectSemanticRecs({ start, end, seeds = CURATED_PLANT_SEEDS, signal } = {}) {
  const s2SeedIds = seeds.map(s => `DOI:${(s.s2Doi || s.doi).replace(/\.\d+$/, '')}`);
  const s2SeedDois = seeds.map(s => s.s2Doi || s.doi);
  try {
    const data = await fetchJson(
      'https://api.semanticscholar.org/recommendations/v1/papers/?fields=title,abstract,year,publicationDate,externalIds,venue,authors,publicationTypes,openAccessPdf&limit=60',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positivePaperIds: s2SeedIds, negativePaperIds: [] }),
        signal,
        retries: 2,
      }
    );
    const recs = data.recommendedPapers || [];
    const rows = [];
    for (const p of recs) {
      const pubDate = (p.publicationDate || '').slice(0, 10);
      if (!pubDate || pubDate < start || pubDate > end) continue;
      if (!isPlantRelevant(p.title, p.abstract || '')) continue;
      const types = p.publicationTypes || [];
      const isPreprint = /biorxiv|research square|medrxiv|preprints\.org/i.test(p.venue || '') ||
        /^10\.(?:1101|64898|21203|20944)\//i.test(p.externalIds?.DOI || '');
      const rec = toRecord({
        sourceCode: 'S2',
        sourceTag: 'sem',
        id: p.paperId,
        doi: p.externalIds?.DOI,
        pmid: p.externalIds?.PubMed,
        pmcid: p.externalIds?.PubMedCentral ? `PMC${p.externalIds.PubMedCentral}` : undefined,
        title: p.title,
        abstractText: p.abstract || '',
        authorString: (p.authors || []).map(a => a.name).filter(Boolean).join(', '),
        journalTitle: p.venue || '',
        date: pubDate,
        isPreprint,
        isReview: types.includes('Review'),
        isOpenAccess: p.openAccessPdf?.url ? 'Y' : undefined,
        oaUrl: /^https:\/\/[^?#@\s]+$/i.test(p.openAccessPdf?.url || '') ? p.openAccessPdf.url : undefined,
        channel: 'semantic_rec',
        seedDois: s2SeedDois,
      });
      if (rec) rows.push(rec);
    }
    return { state: 'ok', count: rows.length, examined: recs.length, rows };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { state: 'failed', count: 0, examined: 0, error: e.message, rows: [] };
  }
}

export default {
  id: 'cite',
  label: '引用追踪',
  browserSafe: false,
  defaultInBrowser: false,
  origin: 'citation',
  async run(ctx) {
    const res = await collectOpenAlexCitations({ start: ctx.start, end: ctx.end, signal: ctx.signal });
    ctx.push(res.rows);
    return res.state === 'ok';
  },
};
