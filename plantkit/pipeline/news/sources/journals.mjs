import {authorMetadata, doiOf, isJournalFurniture, orcidOf, paperStatus, plain, reportedDay} from '../normalize.mjs';
import {attribute, parseFeed} from '../parse.mjs';

const crossrefFields = 'DOI,title,type,abstract,published,published-online,published-print,indexed,author,update-to,updated-by';
const plantTerms = /\b(?:arabidopsis|oryza|zea mays|triticum|glycine max|nicotiana|medicago truncatula|lotus japonicus|solanum lycopersicum|marchantia polymorpha|physcomitrium patens|maize|wheat|soybeans?|rice (?:plants?|roots?|seedlings?|cultivars?|leaves)|chloroplast\w*|thylakoid\w*|photosynth\w*|photosystem\w*|stomat(?:a|al)|guard cells?|root nodul\w*|rhizobi\w*|phytocytokine\w*|abscisic acid|brassinosteroid\w*|jasmon(?:ate|ic acid)\w*|auxin\w*|gibberellin\w*|strigolactone\w*|plant (?:immunity|immune|defen[cs]e|pathogen\w*)|xylem|phloem|cotyledon\w*|hypocotyl\w*)\b/i;

const crossrefDate = part => {
  const values = part?.['date-parts']?.[0];
  return values?.length === 3 ? reportedDay(values.join('-')) : '';
};
export function parseJournal(response, today, plantOnly = false) {
  const rows = JSON.parse(response.text).message?.items;
  if (!Array.isArray(rows)) throw new Error('Unrecognized Crossref response');
  const articles = rows.filter(row => row.type === 'journal-article' && !isJournalFurniture(row.title?.[0]))
    .map(row => ({row, abstractText: plain(row.abstract?.replace(/<jats:title\b[^>]*>[\s\S]*?<\/jats:title>/gi, ' '), 1200) || undefined}))
    .filter(({row, abstractText}) => !plantOnly || plantTerms.test([plain(row.title?.[0]), abstractText].join(' ')));
  const items = articles.flatMap(({row, abstractText}) => {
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
    const paper = {kind: 'paper', doi, title, date, url: 'https://doi.org/' + doi, abstractText,
      ...(plantOnly && {source: plain(row['container-title']?.[0])}),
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

function journal(id, name, url, issn, feed = null, priority = 3) {
  return {id, name, url, group: 'journals', priority, endpoints: [{
    url({start, today}) {
      const query = new URLSearchParams({
        filter: 'from-online-pub-date:' + start + ',until-online-pub-date:' + today + ',type:journal-article',
        sort: 'published-online', order: 'desc', rows: '100',
        select: crossrefFields
      });
      return 'https://api.crossref.org/journals/' + issn + '/works?' + query;
    },
    parse: (response, {today}) => parseJournal(response, today)
  }, ...(feed ? [feed] : [])]};
}

const cnsIssns = ['1476-4687', '1095-9203', '0092-8674', '1546-1718', '1552-4469', '1545-9985',
  '2041-1723', '2375-2548', '1091-6490', '1931-3128', '0960-9822', '1460-2075'];
const cnsPlant = {id: 'cns-plant', name: 'CNS 综合顶刊植物突破', group: 'journals', priority: 5,
  url: 'https://www.nature.com/subjects/plant-sciences', endpoints: [{
    url({start, today}) {
      const query = new URLSearchParams({
        filter: ['from-online-pub-date:' + start, 'until-online-pub-date:' + today, 'type:journal-article',
          ...cnsIssns.map(issn => 'issn:' + issn)].join(','),
        'query.bibliographic': 'Arabidopsis rice maize wheat soybean plant chloroplast stomata nodulation rhizobia phytocytokine',
        rows: '80', select: crossrefFields + ',container-title'
      });
      return 'https://api.crossref.org/works?' + query;
    },
    parse: (response, {today}) => parseJournal(response, today, true)
  }]};

function publisherFeed(url, inferDoi = () => '') {
  return {url, parse(response) {
    const result = parseFeed(response.text, response.url);
    // Keep metadata aligned with parseFeed's validated entries, including repeated titles.
    const metadata = [];
    for (const [entry, , body] of response.text.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
      if (!parseFeed('<feed>' + entry + '</feed>', response.url).items.length) continue;
      const tags = [...body.matchAll(/<(category|dc:type|prism:genre)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/gi)]
        .map(([, , attrs, value]) => plain(attribute(attrs, 'term') || value)).filter(Boolean);
      const abstractText = [...body.matchAll(/<(description|content:encoded|summary)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
        .map(([, , value]) => plain(value, 1200)).sort((a, b) => b.length - a.length)
        .find(value => value.length >= 60);
      const authors = [...body.matchAll(/<(dc:creator|author)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
        .map(([, tag, value]) => plain(tag.toLowerCase() === 'author' ?
          value.match(/<name\b[^>]*>([\s\S]*?)<\/name\s*>/i)?.[1] : value)).filter(Boolean);
      metadata.push({tags, abstractText, authorString: plain([...new Set(authors)].join(', '), 1000) || undefined});
    }
    const items = result.items.flatMap((row, index) => {
      if (isJournalFurniture(row.title)) return [];
      const {tags, abstractText, authorString} = metadata[index];
      return [{...row, kind: 'paper', abstractText, authorString, summary: abstractText ? undefined : row.summary,
        status: paperStatus({...row, types: tags, status: '正式发表'}), doi: row.doi || inferDoi(row)}];
    });
    return {...result, items};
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
              related: [row.published], abstractText: plain(row.abstract, 1200) || undefined,
              authorString: plain(row.authors, 1000) || undefined,
              affiliation: plain(row.author_corresponding_institution, 180) || undefined});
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
  journal('nature-plants', 'Nature Plants', 'https://www.nature.com/nplants/', '2055-0278',
    publisherFeed('https://www.nature.com/nplants.rss', row =>
      doiOf(row.url.replace(/^https?:\/\/www\.nature\.com\/articles\//, '10.1038/'))), 4),
  journal('plant-cell', 'The Plant Cell', 'https://academic.oup.com/plcell', '1532-298X', null, 4),
  journal('molecular-plant', 'Molecular Plant', 'https://www.cell.com/molecular-plant/home', '1674-2052',
    publisherFeed('https://www.cell.com/molecular-plant/inpress.rss'), 4),
  journal('plant-communications', 'Plant Communications', 'https://www.cell.com/plant-communications/home', '2590-3462',
    publisherFeed('https://www.cell.com/plant-communications/inpress.rss'), 4),
  journal('jipb', 'Journal of Integrative Plant Biology', 'https://onlinelibrary.wiley.com/journal/17447909', '1744-7909', null, 4),
  journal('plant-biotech-j', 'Plant Biotechnology Journal', 'https://onlinelibrary.wiley.com/journal/14677652', '1467-7652', null, 4),
  journal('plant-journal', 'The Plant Journal', 'https://onlinelibrary.wiley.com/journal/1365313x', '1365-313X', null, 3),
  cnsPlant,
  journal('plant-physiology', 'Plant Physiology', 'https://academic.oup.com/plphys', '1532-2548',
    publisherFeed('https://academic.oup.com/rss/site_6323/advanceAccess_4080.xml'), 3),
  journal('new-phytologist', 'New Phytologist', 'https://nph.onlinelibrary.wiley.com/journal/14698137', '1469-8137', null, 3),
  biorxiv
];
