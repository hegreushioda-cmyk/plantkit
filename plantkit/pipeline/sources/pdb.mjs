// Zero-dependency RCSB PDB Search v2 + GraphQL collector for PlantKit v6.
// Shares classification & grouping logic directly with discovery.js.
import '../../discovery.js';

const D = globalThis.PlantDiscovery;

const SEARCH_URL = 'https://search.rcsb.org/rcsbsearch/v2/query';
const GQL_URL = 'https://data.rcsb.org/graphql';

export const GQL_QUERY = `query ($ids: [String!]!) {
  entries(entry_ids: $ids) {
    rcsb_id
    struct { title }
    struct_keywords { pdbx_keywords text }
    rcsb_accession_info { initial_release_date deposit_date }
    exptl { method }
    rcsb_entry_info {
      resolution_combined
      experimental_method
      polymer_entity_count_protein
      molecular_weight
    }
    rcsb_primary_citation {
      title
      pdbx_database_id_DOI
      pdbx_database_id_PubMed
      journal_abbrev
      year
    }
    rcsb_entry_container_identifiers {
      assembly_ids
      pubmed_id
    }
    polymer_entities {
      rcsb_id
      rcsb_polymer_entity { pdbx_description }
      entity_poly { rcsb_entity_polymer_type }
      rcsb_entity_source_organism { ncbi_scientific_name ncbi_taxonomy_id }
      uniprots {
        rcsb_id
        rcsb_uniprot_container_identifiers { uniprot_id }
      }
    }
  }
}`;

function dateRangeNode(start, end) {
  return {
    type: 'terminal',
    service: 'text',
    parameters: {
      attribute: 'rcsb_accession_info.initial_release_date',
      operator: 'range',
      value: {
        from: `${start}T00:00:00Z`,
        to: `${end}T23:59:59Z`,
        include_lower: true,
        include_upper: true,
      },
    },
  };
}

export function makePlantSearchQuery(start, end, rows = 1000) {
  return {
    query: {
      type: 'group',
      logical_operator: 'and',
      nodes: [
        {
          type: 'terminal',
          service: 'text',
          parameters: {
            attribute: 'rcsb_entity_source_organism.taxonomy_lineage.id',
            operator: 'exact_match',
            value: '33090',
          },
        },
        dateRangeNode(start, end),
      ],
    },
    return_type: 'entry',
    request_options: {
      paginate: { start: 0, rows },
      sort: [{ sort_by: 'rcsb_accession_info.initial_release_date', direction: 'desc' }],
    },
  };
}

export function makeSymbiosisSearchQuery(start, end, rows = 200) {
  return {
    query: {
      type: 'group',
      logical_operator: 'and',
      nodes: [
        dateRangeNode(start, end),
        {
          type: 'terminal',
          service: 'full_text',
          parameters: {
            value: 'nitrogenase OR nodulation OR "nod factor" OR symbiosome OR leghemoglobin OR bacteroid OR "root nodule" OR nodulin',
          },
        },
      ],
    },
    return_type: 'entry',
    request_options: {
      paginate: { start: 0, rows },
      sort: [{ sort_by: 'rcsb_accession_info.initial_release_date', direction: 'desc' }],
    },
  };
}

async function postJson(url, body, { signal, timeoutMs = 24000, retries = 2, allow204 = false } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(onAbort, timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: abort.signal,
        referrerPolicy: 'no-referrer',
      });
      if (res.status === 204 && allow204) return null;
      if (res.ok) return await res.json();
      lastErr = new Error(`RCSB HTTP ${res.status}`);
      if (res.status < 500 && res.status !== 429 && res.status !== 408) throw lastErr;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (i < retries) await new Promise(r => setTimeout(r, 1000 * 2 ** i));
  }
  throw lastErr || new Error('RCSB request failed');
}

export async function collectPdbStructures({ start, end, full = true, signal, includeSymbiosis = true } = {}) {
  const [plantRes, symRes] = await Promise.all([
    postJson(SEARCH_URL, makePlantSearchQuery(start, end, full ? 1000 : 250), { signal, allow204: true }),
    includeSymbiosis && full
      ? postJson(SEARCH_URL, makeSymbiosisSearchQuery(start, end, 200), { signal, allow204: true })
      : Promise.resolve(null),
  ]);
  const plantIds = (plantRes?.result_set || []).map(r => r.identifier);
  const symIds = (symRes?.result_set || []).map(r => r.identifier);
  const plantSet = new Set(plantIds);
  const allIds = D.unique([...plantIds, ...symIds]);

  const rawEntries = [];
  for (let i = 0; i < allIds.length; i += 100) {
    const json = await postJson(GQL_URL, { query: GQL_QUERY, variables: { ids: allIds.slice(i, i + 100) } }, { signal });
    if (json?.errors?.length) throw new Error(`RCSB GraphQL error: ${json.errors[0].message}`);
    rawEntries.push(...(json?.data?.entries || []));
  }

  const classified = rawEntries
    .map(raw => D.pdbClassifyEntry(raw, plantSet.has(raw.rcsb_id) ? 'plant' : 'symbiosis'))
    .filter(Boolean);
  const misannotatedExcluded = classified.filter(e => e.category === '物种误标排除').length;
  const rows = D.pdbGroupRows(classified);

  return {
    state: 'ok',
    complete: true,
    examined: classified.length,
    count: rows.length,
    misannotatedExcluded,
    rows,
    classified,
  };
}

export default {
  id: 'pdb',
  label: 'RCSB PDB',
  browserSafe: true,
  defaultInBrowser: true,
  origin: 'pdb',
  async run(ctx) {
    const res = await collectPdbStructures({ start: ctx.start, end: ctx.end, full: ctx.full, signal: ctx.signal });
    ctx.push(res.rows);
    return res.complete;
  },
};
