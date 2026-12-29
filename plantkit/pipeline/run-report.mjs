// Pure aggregate run-report comparison against the previous persisted snapshot.
// No I/O, no network, no titles/IDs/errors/credentials persisted to the report.
import '../discovery.js';

const D = globalThis.PlantDiscovery;

export const RUN_REPORT_VERSION = 1;

const VALID_STATES = new Set(['ok', 'partial', 'failed']);

function normText(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function normPmid(value) {
  return normText(value).match(/^\d{4,10}$/)?.[0] || '';
}

function normPmcid(value) {
  return normText(value).toUpperCase().match(/^PMC\d+$/)?.[0] || '';
}

function rowFlags(row) {
  return Array.isArray(row?.flags) ? row.flags : [];
}

function extractRecord(row) {
  const doi = D.validDoi(row?.doi);
  const pmid = normPmid(row?.pmid);
  const pmcid = normPmcid(row?.pmcid);
  const sourceRaw = typeof row?.source === 'string' ? row.source.trim() : '';
  const idRaw = normText(row?.id);
  const srcKey = sourceRaw && idRaw ? `src:${sourceRaw.toUpperCase()}:${idRaw}` : '';

  const rawIdentity = D.identity(row || {});
  const identityKey = doi && rawIdentity === doi
    ? `doi:${doi}`
    : pmid && rawIdentity === `pmid:${pmid}`
      ? `pmid:${pmid}`
      : srcKey && rawIdentity === `${row.source}:${row.id}`
        ? srcKey
        : '';

  const flags = rowFlags(row);
  return {
    doi,
    doiKey: doi ? `doi:${doi}` : '',
    identityKey,
    pmidKey: pmid ? `pmid:${pmid}` : '',
    pmcKey: pmcid ? `pmc:${pmcid}` : '',
    srcKey,
    isPreprint: flags.includes('预印本'),
    isPublished: flags.includes('正式发表'),
    fulltextAvailable: row?.fulltextAvailable === true,
  };
}

function isCompatible(prev, curr) {
  if (prev.doi && curr.doi && prev.doi !== curr.doi) return false;
  if ((prev.isPreprint && curr.isPublished) || (prev.isPublished && curr.isPreprint)) return false;
  return true;
}

const MATCH_TIERS = ['doiKey', 'identityKey', 'pmidKey', 'pmcKey', 'srcKey'];

/**
 * Compare final retained records against the previous persisted snapshot.
 * Returns only aggregate numeric counts safe for public web persistence.
 */
export function buildRunReport(previousRows, currentRows, options = {}) {
  const current = Array.isArray(currentRows) ? currentRows.filter(r => r && typeof r === 'object') : [];
  const hasBaseline = !options.fresh && Array.isArray(previousRows);
  if (!hasBaseline) {
    return {
      version: RUN_REPORT_VERSION,
      baseline: false,
      added: null,
      removed: null,
      fulltextAdded: null,
      total: current.length,
    };
  }

  const previous = previousRows.filter(r => r && typeof r === 'object');
  const prevRecs = previous.map(extractRecord);
  const currRecs = current.map(extractRecord);

  const prevMatched = new Array(prevRecs.length).fill(false);
  const currMatched = new Int32Array(currRecs.length).fill(-1);

  for (const field of MATCH_TIERS) {
    const index = new Map();
    for (let i = 0; i < prevRecs.length; i++) {
      if (prevMatched[i]) continue;
      const key = prevRecs[i][field];
      if (!key) continue;
      let bucket = index.get(key);
      if (!bucket) {
        bucket = [];
        index.set(key, bucket);
      }
      bucket.push(i);
    }

    for (let j = 0; j < currRecs.length; j++) {
      if (currMatched[j] !== -1) continue;
      const key = currRecs[j][field];
      if (!key) continue;
      const candidates = index.get(key);
      if (!candidates) continue;
      for (const i of candidates) {
        if (prevMatched[i]) continue;
        if (!isCompatible(prevRecs[i], currRecs[j])) continue;
        prevMatched[i] = true;
        currMatched[j] = i;
        break;
      }
    }
  }

  let added = 0;
  let fulltextAdded = 0;
  for (let j = 0; j < currRecs.length; j++) {
    const i = currMatched[j];
    if (i === -1) {
      added++;
    } else if (!prevRecs[i].fulltextAvailable && currRecs[j].fulltextAvailable) {
      fulltextAdded++;
    }
  }

  let removed = 0;
  for (let i = 0; i < prevRecs.length; i++) {
    if (!prevMatched[i]) removed++;
  }

  return {
    version: RUN_REPORT_VERSION,
    baseline: true,
    added,
    removed,
    fulltextAdded,
    total: current.length,
  };
}

function safeCount(value) {
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

/**
 * Format a concise, non-sensitive summary string for CI logs and step summaries.
 * Never emits raw error text, record lists, identifiers, or credentials.
 */
export function formatRunSummary(runReport, states) {
  const total = safeCount(runReport?.total);
  const deltaLine = runReport?.baseline
    ? `Run report: total=${total}, added=${safeCount(runReport.added)}, removed=${safeCount(runReport.removed)}, fulltextAdded=${safeCount(runReport.fulltextAdded)} (vs previous snapshot)`
    : `Run report: total=${total}, baseline=none (added=n/a, removed=n/a, fulltextAdded=n/a)`;

  if (!states || typeof states !== 'object') return deltaLine;

  const parts = [];
  for (const [key, st] of Object.entries(states)) {
    if (!Object.hasOwn(D.sourceNames, key) || !st || typeof st !== 'object') continue;
    const status = VALID_STATES.has(st.state) ? st.state : 'unknown';
    parts.push(`${key}:${status}(${safeCount(st.count)}/${safeCount(st.examined)})`);
  }
  if (!parts.length) return deltaLine;
  return `${deltaLine}\nSources (fetched count/examined, not net library additions): ${parts.join(' ')}`;
}
