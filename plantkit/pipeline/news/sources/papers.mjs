import '../../../discovery.js';
import {doiOf, isJournalFurniture, paperStatus, reportedDay} from '../normalize.mjs';

const discovery = globalThis.PlantDiscovery;
const labIdentity = {name: 'Shutong Xu', orcid: '0000-0002-9894-1735', institution: '华中农业大学'};

export function discoveryDate(row, today) {
  return [discovery.dateOf(row), row.electronicPublicationDate, row.firstIndexDate]
    .map(reportedDay).find(date => date && date <= today);
}

function discoveryPaper(row, today) {
  const flags = [...new Set([...(row.flags || []), ...discovery.typesOf(row)])];
  if (isJournalFurniture(row.title) || (row.source === 'PDB' && !row.doi && !row.pmid)) return null;
  const doi = doiOf(row.doi);
  const url = doi ? 'https://doi.org/' + doi : row.pmid ? 'https://pubmed.ncbi.nlm.nih.gov/' + row.pmid + '/' : row.oaUrl;
  const date = discoveryDate(row, today);
  if (!url || !date) return null;
  const lab = discovery.isLab(row);
  const {authorString, notice, electronicPublicationDate, firstIndexDate, related} = row;
  return {kind: 'paper', doi, pmid: row.pmid, title: row.title, source: row.journalTitle, url, date,
    status: paperStatus({...row, flags}), authorString, lab, flags, notice, electronicPublicationDate, firstIndexDate, related,
    identities: [...(lab ? [labIdentity] : []), ...(row.identities || [])],
    affiliation: lab ? labIdentity.institution : row.affiliation};
}

function bridge(id, key, name, url) {
  return {id, name, url, group: 'papers', priority: 0, local: true,
    collect({discovery: snapshot, today}) {
      const state = snapshot.states?.[key];
      if (!state) throw new Error('本地文献快照缺少来源状态');
      if (state.state === 'failed') throw new Error('上游文献采集失败');
      const rows = (snapshot.rows || []).filter(row => row.sources?.includes(key));
      return {items: rows.map(row => discoveryPaper(row, today)).filter(Boolean),
        examined: state.examined ?? rows.length, fetchedAt: state.at,
        partial: state.state === 'partial', error: state.state === 'partial' ? '上游文献采集部分可用' : null};
    }};
}

export const paperSources = [
  bridge('europe-pmc', 'epmc', 'Europe PMC', 'https://europepmc.org/'),
  bridge('pubmed', 'med', 'PubMed', 'https://pubmed.ncbi.nlm.nih.gov/'),
  bridge('openalex', 'oa', 'OpenAlex', 'https://openalex.org/'),
  bridge('crossref', 'cross', 'Crossref', 'https://www.crossref.org/'),
  bridge('biorxiv-discovery', 'bio', 'bioRxiv 文献快照', 'https://www.biorxiv.org/')
];
