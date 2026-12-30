import {canonicalUrl, plain, reportedDay} from '../normalize.mjs';
import {attribute, parseAnnouncements, parseFeed} from '../parse.mjs';

const rcsb = {
  id: 'rcsb-pdb', name: 'RCSB PDB', group: 'databases', url: 'https://www.rcsb.org/', priority: 4, local: true,
  collect({discovery}) {
    const upstream = discovery.states?.pdb;
    if (!upstream || upstream.state === 'failed') throw new Error('上游结构采集不可用');
    const items = (discovery.rows || []).flatMap(row => (row.pdbEntries || []).flatMap(entry => {
      if (!entry.pdbId || !entry.releaseDate) return [];
      return [{kind: 'structure', code: entry.pdbId, date: entry.releaseDate,
        title: entry.title || row.title, url: 'https://www.rcsb.org/structure/' + entry.pdbId,
        status: row.flags?.includes('正式发表') ? '实验结构' : '待发表结构',
        method: entry.method, resolution: entry.resolution, species: row.organisms?.join('、'), doi: row.doi}];
    }));
    return {items, examined: items.length, fetchedAt: upstream.at,
      partial: upstream.state === 'partial', error: upstream.state === 'partial' ? '上游结构采集部分可用' : null};
  }
};

function announcement(result) {
  return {...result, items: result.items.map(row => ({...row, status: '数据库公告', category: '科研进展',
    directions: ['蛋白质结构生物学']}))};
}

export function parseWwPdb(response) {
  const items = [];
  for (const [, dateMarkup, fragment, titleMarkup] of response.text.matchAll(
    /<td\b[^>]*class=['"]date['"][^>]*>([\s\S]*?)<\/td>\s*<td\b[^>]*>\s*<a\b[^>]*href=['"]#([\w-]+)['"][^>]*>([\s\S]*?)<\/a>\s*<\/td>/gi)) {
    const title = plain(titleMarkup);
    const usDate = plain(dateMarkup).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const date = usDate ? reportedDay([usDate[3], usDate[1], usDate[2]].join('-')) : reportedDay(dateMarkup);
    if (title && date) items.push({title, date, url: response.url + '#' + fragment});
  }
  if (!items.length) throw new Error('wwPDB news index has no dated entries');
  return announcement({items, examined: items.length});
}

function parseUniProt(response) {
  const version = response.headers.get('x-uniprot-release');
  const date = reportedDay(response.headers.get('x-uniprot-release-date'));
  if (!/^\d{4}_\d{2}$/.test(version || '') || !date) throw new Error('UniProt release headers are missing');
  return announcement({items: [{title: 'UniProt ' + version, date,
    url: 'https://www.uniprot.org/release-notes/' + version,
    summary: 'UniProt REST API 当前公布的数据库版本。对比蛋白注释或批量结果时，可记录该发行版。'}], examined: 1});
}

function parseEbiNews(response) {
  const cards = [...response.text.matchAll(/<article\b[^>]*class="[^"]*\bvf-summary--news\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)];
  if (!cards.length) throw new Error('EMBL-EBI news index has no recognized entries');
  const items = cards.flatMap(([, card]) => {
    const link = card.match(/<a\b([^>]*\bclass="vf-summary__link"[^>]*)>([\s\S]*?)<\/a>/i);
    const date = reportedDay(card.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i)?.[1]);
    const url = canonicalUrl(attribute(link?.[1] || '', 'href'), response.url);
    const title = plain(link?.[2]);
    return title && date && url ? [{title, date, url}] : [];
  });
  const scoped = items.filter(item => /UniProt|InterPro|Ensembl|AlphaFold|PDBe|PDB|data bank|database|plant|genom|bioinformat/i.test(item.title));
  return announcement({items: scoped, examined: cards.length, dropped: cards.length - items.length});
}

export const databaseSources = [
  rcsb,
  {id: 'wwpdb', name: 'wwPDB News', group: 'databases', priority: 4, url: 'https://www.wwpdb.org/news/news',
    async collect({today, request}) {
      try { return parseWwPdb(await request('https://www.wwpdb.org/news/news?year=' + today.slice(0, 4))); }
      catch {
        const response = await request('https://www.wwpdb.org/news_rss.xml');
        const data = parseFeed(response.text, response.url);
        return announcement({...data, items: data.items.map(item=>({...item,
          url: item.url.replace(/^http:\/\/(?=(?:www\.)?wwpdb\.org\/)/i, 'https://')}))});
      }
    }},
  {id: 'uniprot', name: 'UniProt', group: 'databases', priority: 4, url: 'https://www.uniprot.org/release-notes',
    endpoints: [{url: 'https://rest.uniprot.org/uniprotkb/search?query=reviewed:true&fields=accession&format=tsv&size=1', parse: parseUniProt}]},
  {id: 'pdbe', name: 'PDBe', group: 'databases', priority: 4, url: 'https://www.ebi.ac.uk/pdbe/news',
    endpoints: [{url: 'https://www.ebi.ac.uk/pdbe/news', parse(response) {
      const result = parseAnnouncements(response.text, response.url, {path: /^\/pdbe\/news\/[\w-]+$/, include: title => title !== 'Read more'});
      return announcement(result);
    }}]},
  {id: 'embl-ebi', name: 'EMBL-EBI', group: 'databases', priority: 4, url: 'https://www.ebi.ac.uk/about/news/',
    endpoints: [{url: ({today}) => 'https://www.ebi.ac.uk/about/news/' + today.slice(0, 4) + '/', parse: parseEbiNews}]}
];
