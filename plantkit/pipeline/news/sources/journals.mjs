import {authorMetadata, doiOf, isJournalFurniture, orcidOf, paperStatus, plain, reportedDay} from '../normalize.mjs';
import {attribute, parseFeed} from '../parse.mjs';

const natureUrl = 'https://www.nature.com/nplants.rss';
const naturePlants = {id: 'nature-plants', name: 'Nature Plants', url: 'https://www.nature.com/nplants/',
  group: 'journals', priority: 3, endpoints: [publisherFeed(natureUrl, row =>
    doiOf(row.url.replace(/^https?:\/\/www\.nature\.com\/articles\//, '10.1038/')))]};

const crossrefDate = part => {
  const values = part?.['date-parts']?.[0];
  return values?.length === 3 ? reportedDay(values.join('-')) : '';
};
export function parseJournal(response, today) {
  const rows = JSON.parse(response.text).message?.items;
  if (!Array.isArray(rows)) throw new Error('Unrecognized Crossref response');
  const articles = rows.filter(row => row.type === 'journal-article' && !isJournalFurniture(row.title?.[0]));
  const items = articles.flatMap(row => {
    const doi = doiOf(row.DOI), title = plain(row.title?.[0]);
    const onlineDate = crossrefDate(row['published-online']);
    const publishedDate = crossrefDate(row.published);
    const printDate = crossrefDate(row['published-print']);
    const indexedDate = crossrefDate(row.indexed);
    const publicationDate = [onlineDate, publishedDate, printDate].find(day => day && day <= today);
    const date = publicationDate || (indexedDate <= today ? indexedDate : '');
    const futureIssue = [publishedDate, printDate].find(day => day > today);
    const onlineBeforeIssue = publicationDate && publicationDate === onlineDate && futureIssue;
    if (!title || !doi || !date) return [];
    const types = [...(row.types || []), ...(row['update-to'] || []).map(update => update.type)];
    const updates = row['updated-by'] || [];
    const correction = updates.find(update => /correction|erratum|corrigendum/i.test(update.type) && doiOf(update.DOI));
    const warning = updates.find(update => /retraction|withdrawal|expression[ -]of[ -]concern/i.test(update.type));
    if (warning) types.push(warning.type.replaceAll('-', ' '));
    const notice = warning?.DOI || correction?.DOI;
    const authors = (row.author || []).map(author => ({
      name: plain([author.given, author.family].filter(Boolean).join(' ') || author.name, 140),
      orcid: orcidOf(author.ORCID),
      institution: (author.affiliation || []).map(entry => plain(entry.name, 180)).find(Boolean),
      corresponding: author['is-corresponding'] === true || author.sequence === 'corresponding'
    }));
    const affiliation = authors.find(author => author.corresponding && author.institution)?.institution ||
      authors.find(author => author.institution)?.institution;
    const paper = {kind: 'paper', doi, title, date, url: 'https://doi.org/' + doi,
      ...(!publicationDate && {firstIndexDate: indexedDate, dateKind: '首次收录'}),
      ...(onlineBeforeIssue && {electronicPublicationDate: onlineDate,
        firstPublicationDate: printDate || publishedDate, dateKind: '在线发表'}),
      ...(!publicationDate && futureIssue && {firstPublicationDate: futureIssue}),
      status: paperStatus({...row, types, title, status: '正式发表'}),
      ...(correction && {flags: ['原文有更正']}),
      ...(notice && {notice})};
    return [authorMetadata(paper, authors.filter(author => author.orcid || author.institution),
      authors.map(author => author.name).filter(Boolean).join(', '), affiliation)];
  });
  return {items, examined: rows.length, dropped: articles.length - items.length};
}

function journal(id, name, url, issn, feedUrl) {
  return {id, name, url, group: 'journals', priority: 3, endpoints: [{
    url({start, today}) {
      const query = new URLSearchParams({
        filter: 'from-online-pub-date:' + start + ',until-online-pub-date:' + today + ',type:journal-article',
        sort: 'published-online', order: 'desc', rows: '100',
        select: 'DOI,title,type,published,published-online,published-print,indexed,author,update-to,updated-by'
      });
      return 'https://api.crossref.org/journals/' + issn + '/works?' + query;
    },
    parse: (response, {today}) => parseJournal(response, today)
  }, ...(feedUrl ? [publisherFeed(feedUrl)] : [])]};
}

function publisherFeed(url, inferDoi = () => '') {
  return {url, parse(response) {
    const result = parseFeed(response.text, response.url);
    const types = new Map();
    for (const [, , body] of response.text.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
      const title = plain(body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]);
      const tags = [...body.matchAll(/<(category|dc:type|prism:genre)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/gi)]
        .map(([, , attrs, value]) => plain(attribute(attrs, 'term') || value)).filter(Boolean);
      if (title && tags.length) types.set(title, tags);
    }
    return {...result, items: result.items.filter(row => !isJournalFurniture(row.title)).map(row =>
      ({...row, kind: 'paper', status: paperStatus({...row, types: types.get(row.title), status: '正式发表'}), doi: row.doi || inferDoi(row)}))};
  }};
}

const biorxiv = {id: 'biorxiv-plant', name: 'bioRxiv · Plant Biology', group: 'journals', priority: 2,
  url: 'https://www.biorxiv.org/collection/plant-biology',
  async collect({request, start, today}) {
    const items = [];
    let cursor = 0, total = 0, dropped = 0;
    try {
      do {
        const result = await request('https://api.biorxiv.org/details/biorxiv/' + start + '/' + today +
          '/' + cursor + '?category=plant_biology', {accept: 'application/json'});
        const {messages, collection} = JSON.parse(result.text);
        total = Number(messages?.[0]?.total);
        if (!Array.isArray(collection) || messages?.[0]?.status !== 'ok' || !Number.isSafeInteger(total) || total < 0) {
          throw new Error('Unrecognized bioRxiv response');
        }
        if (!collection.length && cursor < total) throw new Error('Incomplete bioRxiv pagination');
        for (const row of collection) {
          const doi = doiOf(row.doi);
          const date = reportedDay(row.date);
          if (!doi || !date || !plain(row.title) || row.category?.toLowerCase() !== 'plant biology') {
            dropped++;
            continue;
          }
          if (row.version === '1' || !row.version || !items.some(item => item.doi === doi)) {
            items.push({kind: 'paper', status: '预印本', doi, title: row.title, date, url: 'https://doi.org/' + doi,
              related: [row.published]});
          }
        }
        cursor += collection.length;
      } while (cursor < total && cursor < 400);
    } catch (error) {
      if (!cursor) throw error;
      return {items, examined: cursor, dropped, partial: true, error: 'bioRxiv 后续分页不可用'};
    }
    return {items, examined: cursor, dropped, partial: cursor < total,
      error: cursor < total ? 'bioRxiv 分页达到本次上限' : null};
  }};

export const journalSources = [
  naturePlants,
  journal('plant-cell', 'The Plant Cell', 'https://academic.oup.com/plcell', '1532-298X'),
  {id: 'molecular-plant', name: 'Molecular Plant', url: 'https://www.cell.com/molecular-plant/home', group: 'journals', priority: 3,
    endpoints: [publisherFeed('https://www.cell.com/molecular-plant/inpress.rss')]},
  journal('plant-physiology', 'Plant Physiology', 'https://academic.oup.com/plphys', '1532-2548',
    'https://academic.oup.com/rss/site_6323/advanceAccess_4080.xml'),
  journal('new-phytologist', 'New Phytologist', 'https://nph.onlinelibrary.wiley.com/journal/14698137', '1469-8137'),
  biorxiv
];
