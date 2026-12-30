import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createHttp} from '../pipeline/news/http.mjs';
import {adapters, collectNews} from '../pipeline/news/collect.mjs';
import {canonicalUrl, dedupe, normalizeItem, reportedDay} from '../pipeline/news/normalize.mjs';
import {parseAnnouncements, parseFeed, parseLinkedEvents} from '../pipeline/news/parse.mjs';
import {journalSources, parseJournal} from '../pipeline/news/sources/journals.mjs';
import {paperSources} from '../pipeline/news/sources/papers.mjs';
import {parseGithubReleases} from '../pipeline/news/sources/software-ai.mjs';
import {encodedSize, fitSnapshot, publicData, validDate, validItem, validSource} from '../pipeline/news/validate.mjs';

const now = Date.parse('2026-12-30T01:00:00Z');
const day = '2026-12-30', date = '2026-12-26';
const conf = (id, domain = id + '.example', collect) => ({id, name: id, group: 'domestic',
  url: 'https://' + domain + '/', ...(collect ? {collect} : {
    endpoints: [{url: 'https://' + domain + '/feed.xml', parse: response => parseFeed(response.text, response.url)}]
  })});
const article = (adapter, fields = {}) => normalizeItem({title: 'Verified new research announcement',
  date, url: adapter.url + 'news', ...fields}, adapter);
const hostPolicy = () => ({interval: 0, concurrency: 3});
const rss = title => '<rss><channel><item><title>' + title + '</title><link>https://lab.example/update</link>' +
  '<pubDate>Saturday, 26 December 2026 12:00:00 GMT</pubDate></item></channel></rss>';

test('HTTP aborts a timed-out response and retries only eligible failures at most twice', async () => {
  const received = [];
  const backoff = [];
  const http = createHttp({hostPolicy, wait: async ms => backoff.push(ms), fetch: async (url, {headers}) => {
    received.push(headers);
    return new Response(received.length < 3 ? '' : 'success', {status: received.length < 3 ? 503 : 200});
  }});
  assert.equal((await http('https://lab.example/feed', {etag: '"v1"'})).text, 'success');
  assert.equal(received.length, 3);
  assert.deepEqual(backoff, [400, 800]);
  assert.equal(received[0]['If-None-Match'], '"v1"');
  assert.match(received[0]['User-Agent'], /PlantKit/);

  for (const status of [403, 404, 503]) {
    let calls = 0;
    const request = createHttp({hostPolicy, wait: async () => {}, fetch: async () => {
      calls++;
      return new Response('', {status});
    }});
    await assert.rejects(request('https://lab.example/feed'), {message: 'HTTP ' + status});
    assert.equal(calls, status === 503 ? 3 : 1);
  }

  let signal;
  const timeout = createHttp({timeout: 10, retries: 0, hostPolicy, fetch: async (_, options) => {
    signal = options.signal;
    await delay(300, undefined, {signal});
    throw new Error('fetch should have aborted');
  }});
  await assert.rejects(timeout('https://lab.example/feed'), {name: 'AbortError'});
  assert(signal.aborted);
  assert.equal(signal.reason.name, 'TimeoutError');
});

test('host limiter spaces requests, frees failed slots and lets another host proceed', async () => {
  let time = 0;
  const starts = [];
  const active = new Map();
  const http = createHttp({clock: () => time, wait: async ms => { time += ms; },
    hostPolicy: () => ({interval: 20, concurrency: 1}), retries: 0, fetch: async url => {
      const {hostname} = new URL(url);
      assert.equal(active.get(hostname) || 0, 0);
      starts.push({url, time});
      active.set(hostname, 1);
      await new Promise(resolve => setImmediate(resolve));
      active.set(hostname, 0);
      return new Response('', {status: url.endsWith('/fail') ? 404 : 200});
    }});
  const results = await Promise.allSettled(['/fail', '/ok', '/next'].map(path => http('https://a.example' + path))
    .concat(http('https://b.example/ok')));
  assert.deepEqual(results.map(value => value.status), ['rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
  const a = starts.filter(x => x.url.includes('a.example'));
  assert(a[1].time - a[0].time >= 20 && a[2].time - a[1].time >= 20);
  assert.equal(starts[1].url, 'https://b.example/ok');
});

test('RSS, RDF, Atom, releases and dated HTML collect public plain text', () => {
  const base = 'https://lab.example/';
  const rssResult = parseFeed(rss('Plant &amp; microbes <![CDATA[<script>alert(1)</script><b>forum</b>]]>'), base);
  assert.equal(rssResult.items[0].title, 'Plant & microbes forum');
  assert.equal(rssResult.items[0].date, date);
  const rdf = parseFeed('<rdf:RDF><item><title>New structure</title><link>/pdb</link>' +
    '<dc:date>2026-12-27</dc:date><prism:doi>10.1111/example</prism:doi></item></rdf:RDF>', base);
  assert.equal(rdf.items[0].doi, '10.1111/example');
  const atom = parseFeed('<feed><entry><title>New analysis &amp;lt;img src=x onerror=alert(1)&amp;gt;</title>' +
    '<link rel="self" href="/feed/1"/><link rel="alternate" href="/paper?utm_medium=rss&amp;id=9"/>' +
    '<updated>2026-12-26T19:27:00Z</updated><summary>&lt;sec&gt;Public text&lt;/sec&gt;&lt;style&gt;hidden&lt;/style&gt;</summary></entry>' +
    '<entry><title>Unsafe</title><link href="javascript:alert(1)"/><updated>2026-12-26</updated></entry></feed>', base);
  assert.equal(atom.examined, 2);
  assert.equal(atom.dropped, 1);
  assert.deepEqual(atom.items.map(({title, url, date, summary}) => ({title, url, date, summary})),
    [{title: 'New analysis', url: base + 'paper?id=9', date: '2026-12-27', summary: 'Public text'}]);
  assert.throws(() => parseFeed('<html>Sign in to continue</html>', base), /format/);

  const release = {tag_name: 'v1.4.0', published_at: '2026-12-26T08:05:00Z',
    html_url: 'https://github.com/org/project/releases/tag/v1.4.0',
    body: '## Changes\n- Better mmCIF rendering\n- <script>bad()</script> Fix [viewer](https://lab.example)'};
  const gh = parseGithubReleases({text: JSON.stringify([release, {...release, draft: true}, {...release, prerelease: true}])},
    {name: 'Example', mark: 'example', use: '检查现有实验流程。'});
  assert.equal(gh.examined, 3);
  assert.equal(gh.items.length, 1);
  assert.equal(gh.items[0].version, '1.4.0');
  assert.equal(gh.items[0].publishedAt, release.published_at);
  assert.match(gh.items[0].summary, /Better mmCIF rendering.*Fix viewer/);
  assert.match(gh.items[0].impact, /密度图/);
  assert(!gh.items[0].summary.includes('bad()'));

  const html = '<li><a href="/info/102/13.htm" title="真实的通知 &amp; 说明">缩略标题</a>' +
    '<span>[2026.12.26]</span></li><li><a href="/info/102/15.htm">另一份科研通知</a><time>2026-02-30</time></li>' +
    '<script><a href="/info/102/16.htm">脚本里的伪通知</a><time>2026-12-30</time></script>';
  assert.deepEqual(parseAnnouncements(html, base, {path: /^\/info\//}), {
    items: [{title: '真实的通知 & 说明', url: base + 'info/102/13.htm', date}], examined: 2, dropped: 1
  });
  const ld = {'@graph': [{'@type': 'Event', name: 'Plant conference', url: '/program/1',
    startDate: '2027-06-10', endDate: '2027-06-12'}, {'@type': 'Event', name: 'Cancelled', url: '/program/2',
    startDate: '2027-06-10', eventStatus: 'https://schema.org/EventCancelled'}]};
  assert.equal(parseLinkedEvents('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>',
    base, 'Asia/Shanghai', /^\/program\//).items.length, 1);
});

test('transitive DOI, PMID, PDB and URL identity merge without deleting related distinct records', () => {
  const a = conf('alpha'), b = conf('beta'), c = conf('gamma');
  const paper = (adapter, fields) => article(adapter, {kind: 'paper', ...fields});
  const doi = paper(a, {doi: 'https://doi.org/10.1234/PLANT', url: a.url + 'article'});
  const pmid = paper(b, {pmid: '987654', url: b.url + 'record', title: 'A substantially different deposited title'});
  const both = paper(c, {doi: '10.1234/plant', pmid: '987654', url: c.url + 'paper'});
  const [merged] = dedupe([doi, pmid, both]);
  assert.equal(dedupe([doi, pmid, both]).length, 1);
  assert.equal(merged.doi, '10.1234/plant');
  assert.equal(merged.pmid, '987654');
  assert.deepEqual(new Set(merged.sourceIds), new Set(['alpha', 'beta', 'gamma']));

  const structure = (adapter, code) => article(adapter, {kind: 'structure', code});
  assert.equal(dedupe([structure(a, 'PDB_000024YN'), structure(b, '24yn')]).length, 1);
  assert.equal(dedupe([structure(a, '24YN'), structure(b, '24WN')]).length, 2);
  assert.equal(dedupe([structure(a, '24YN'), structure(a, '24WN')]).length, 2);
  const url1 = 'https://lab.example/notice?course_code=4441&utm_source=rss&issue=2026#program';
  const url2 = 'https://lab.example/notice?issue=2026&course_code=4441#program';
  assert.equal(canonicalUrl(url1), 'https://lab.example/notice?course_code=4441&issue=2026#program');
  assert.equal(dedupe([article(a, {url: url1}), article(b, {url: url2})]).length, 1);
  assert.notEqual(canonicalUrl(url1), canonicalUrl(url2.replace('4441', '4442')));
  assert.equal(dedupe([article(a, {url: url1}), article(b, {url: url2.replace('4441', '4442')})]).length, 2);
  const title = 'Research team discovers how plants respond to cold and prolonged water stress';
  const variant = 'Research team discovers how plants respond to heat and prolonged water stress';
  assert.equal(dedupe([article(a, {title}), article(b, {title: variant})]).length, 1);
  assert.equal(dedupe([paper(a, {title, doi: '10.1234/cold'}), paper(b, {title, doi: '10.1234/heat'})]).length, 2);
});

test('unavailable adapters are isolated, conditional checks retain data and total network failure preserves history', async () => {
  const good = conf('good', 'lab.example'), stale = conf('stale'), missing = conf('missing');
  const local = {...conf('local', 'local.example', () => ({items: [{title: 'Local paper', url: 'https://local.example/paper',
    date: day}], examined: 1})), local: true};
  const history = {checked: '2026-12-26', items: [article(stale), article(good, {date: '2026-07-01'}),
    article(good, {kind: 'calendar', status: '国内外学术会议', date: '2027-06-10',
      event: {start: '2027-06-10', kind: 'event', precision: 'day', zone: 'Asia/Shanghai'}}),
    article(good, {url: good.url + 'yesterday', kind: 'calendar', status: '国内外学术会议', date: '2026-12-26',
      event: {start: '2026-12-26', kind: 'event', precision: 'day', zone: 'Asia/Shanghai'}})],
    sources: [{id: stale.id, name: stale.name, group: stale.group, url: stale.url, state: 'ok', count: 1, examined: 1,
      checkedAt: '2026-12-26T00:00:00Z', lastSuccessAt: '2026-12-26T00:00:00Z', error: null}]};
  const sources = [good, stale, missing, local];
  const collect = options => collectNews({sources, now, http: {hostPolicy, retries: 0}, ...options});
  const run = await collect({previous: history, fetch: async url => url.includes('lab.example')
    ? new Response(rss('Real report'), {headers: {etag: '"new"'}}) : new Response('', {status: 404})});
  assert.equal(run.preserved, false);
  assert.equal(run.snapshot.states.good.state, 'ok');
  assert.equal(run.snapshot.states.stale.state, 'stale');
  assert.equal(run.snapshot.states.stale.lastSuccessAt, history.sources[0].lastSuccessAt);
  assert.equal(run.snapshot.states.missing.state, 'failed');
  assert(run.snapshot.items.some(item => item.date === '2027-06-10'));
  assert(!run.snapshot.items.some(item => item.date === '2026-07-01' || item.url.endsWith('yesterday')));
  const conditional = await collect({previous: run.snapshot, fetch: async (url, {headers}) => {
    if (!url.includes('lab.example')) return new Response('', {status: 404});
    assert.equal(headers['If-None-Match'], '"new"');
    return new Response(null, {status: 304});
  }});
  assert(conditional.snapshot.items.some(item => item.title === 'Real report'));
  assert.deepEqual(conditional.snapshot.states.good.cursor, run.snapshot.states.good.cursor);
  const broken = await collect({previous: run.snapshot, fetch: async () => { throw new TypeError('network unavailable'); }});
  assert.equal(broken.preserved, true);
  assert.deepEqual(broken.snapshot.items, run.snapshot.items);
  assert.equal(broken.snapshot.checked, run.snapshot.checked);
  assert.equal(broken.snapshot.states.good.state, 'stale');
  assert.equal(broken.snapshot.states.good.lastSuccessAt, run.snapshot.states.good.lastSuccessAt);
});

test('mixed endpoint results are partial and an adapter that hangs does not block healthy siblings', async () => {
  const good = conf('mixed', 'lab.example');
  good.endpoints.push({...good.endpoints[0], url: 'https://lab.example/bad.xml'});
  const stalled = conf('stall', 'stall.example', async () => {
    await delay(200);
    return {items: [], examined: 0};
  });
  const result = await collectNews({sources: [good, stalled], now, sourceTimeout: 30, http: {hostPolicy, retries: 0},
    fetch: async url => new Response(url.endsWith('bad.xml') ? '<html>invalid</html>' : rss('Real report'))});
  assert.equal(result.snapshot.states.mixed.state, 'partial');
  assert.equal(result.snapshot.states.stall.state, 'failed');
  assert.equal(result.snapshot.states.stall.error, '请求超时');
  assert.equal(result.snapshot.items.length, 1);
});

test('schema rejects invalid dates, unsafe URL and markup, and byte clipping keeps the baseline and upcoming activity', () => {
  const adapter = conf('lab');
  assert.equal(reportedDay('04-November-2026'), '2026-11-04');
  assert(validDate('2024-02-29'));
  assert(!validDate('2026-02-29'));
  assert(!validDate('2026-02-29T15:00:00Z'));
  assert(!validDate('2026-12-26T24:00:00Z'));
  assert.equal(article(adapter, {url: 'https://user:password@lab.example/x'}), null);
  assert.equal(article(adapter, {url: ''}), null);
  assert.equal(article(adapter, {url: 'https://lab.example/x?access_token=sensitive'}), null);
  assert.equal(article(adapter, {title: '<script>only HTML</script>'}), null);
  assert.equal(article(adapter, {date: '2026-02-30'}), null);
  assert.equal(article(adapter, {status: 'invented'}), null);
  assert.equal(article(adapter, {category: 'invented'}), null);
  assert(!publicData({a: [{api_key: 'x'}]}));
  assert(!publicData({a: '</fig>'}));
  assert(!validItem({...article(adapter), nested: {notes: 'x'}}));
  assert(!validSource({state: 'invented'}));
  const high = article({...adapter, priority: 6}, {title: '重点研究动态', url: adapter.url + 'high'});
  const low = article({...adapter, priority: 1}, {title: '低优先级动态', url: adapter.url + 'low', date: day});
  const event = article(adapter, {kind: 'calendar', status: '国内外学术会议', date: '2027-06-10',
    event: {start: '2027-06-10', end: '2027-06-12', kind: 'event', precision: 'day', zone: 'Asia/Shanghai'}});
  const base = {stories: [{title: '已核对的机构动态'}], items: []};
  const budget = encodedSize({...base, items: [event, high]});
  const fitted = fitSnapshot({...base, items: [low, high, event]}, budget);
  assert.deepEqual(fitted.items, [event, high]);
  assert.deepEqual(fitted.stories, base.stories);
  assert.equal(encodedSize(fitted), budget);
  assert.throws(() => fitSnapshot(base, 2), /baseline/);
});

test('baseline Oxford deadline is migrated before expiry even when every upstream fails', async () => {
  const oxford = {id: 'cal:oxford-funding', kind: 'deadline', type: '奖学金申请', title: 'Oxford DPhil',
    precision: 'day', start: '2027-01-06', zone: 'Europe/London', url: 'https://biology2.web.ox.ac.uk/dphil'};
  const dateOnly = {...oxford, id: 'cal:date-only', type: '会议摘要投稿截止'};
  const sources = [conf('broken', 'broken.example', () => { throw new Error('fixture outage'); })];
  const previous = {checked: day, events: [oxford, dateOnly]};
  const before = await collectNews({previous, sources, now: Date.parse('2027-01-06T11:59:00Z')});
  assert.equal(before.preserved, true);
  assert.equal(before.snapshot.events[0].precision, 'instant');
  assert.equal(before.snapshot.events[0].start, '2027-01-06T12:00:00Z');
  assert.equal(before.snapshot.events[0].zone, 'Europe/London');
  const after = await collectNews({previous: before.snapshot, sources, now: Date.parse('2027-01-06T12:01:00Z')});
  assert.deepEqual(after.snapshot.events, [dateOnly]);
});

test('Crossref preserves index fallback and distinguishes it from online publication', () => {
  const adapter = journalSources.find(source => source.id === 'new-phytologist');
  const row = {type: 'journal-article', title: ['A plant receptor study'], DOI: '10.1111/date-source',
    indexed: {'date-parts': [[2026, 12, 26]]}};
  const future = {'published-print': {'date-parts': [[2027, 1, 10]]}};
  const online = {'published-online': {'date-parts': [[2026, 12, 25]]}};
  const parse = fields => parseJournal({text: JSON.stringify({message: {items: [{...row, ...fields}]}})}, day).items[0];
  for (const fields of [{}, future, {...future, 'published-online': {'date-parts': [[2027, 1, 2]]}}]) {
    const raw = parse(fields);
    for (const item of [raw, normalizeItem(raw, adapter, day)]) {
      assert.equal(item.date, date);
      assert.equal(item.dateKind, '首次收录');
      assert.equal(item.firstIndexDate, date);
      assert.equal(item.firstPublicationDate, fields['published-print'] ? '2027-01-10' : undefined);
    }
  }
  const indexed = normalizeItem(parse(future), {...adapter, priority: 10}, day);
  const published = normalizeItem(parse({...future, ...online}), adapter, day);
  assert.equal(published.dateKind, '在线发表');
  assert.equal(published.electronicPublicationDate, '2026-12-25');
  assert.equal(published.firstPublicationDate, '2027-01-10');
  assert.equal(dedupe([indexed, {...indexed}])[0].dateKind, '首次收录');
  for (const items of [[indexed, published], [published, indexed]]) {
    const [merged] = dedupe(items);
    assert.equal(merged.dateKind, '在线发表');
    assert.equal(merged.firstIndexDate, date);
    assert.equal(merged.date, published.date);
  }
  const [merged] = dedupe([indexed, normalizeItem(parse(online), adapter, day)]);
  assert.equal(merged.dateKind, undefined);
  assert.equal(merged.date, published.date);
});

test('journal sources filter contents and recognize notices with metadata or titles', async () => {
  const adapter = journalSources.find(source => source.id === 'new-phytologist');
  const query = new URL(adapter.endpoints[0].url({start: date, today: day}));
  assert.ok(query.searchParams.get('select').split(',').includes('author'));
  const row = {type: 'journal-article', published: {'date-parts': [[2026, 12, 26]]}};
  const cases = [
    ['Issue Information'], ['Masthead'], ['Cover Image'], ['Front Matter'], ['Table of Contents'], ['Editorial Board'],
    ['Author Correction: A plant paper', '期刊更正'], ['Publisher Correction: A result', '期刊更正'],
    ['Corrigendum: A result', '期刊更正'], ['Erratum: A paper', '期刊更正'],
    ['Retraction: Incorrect result', '撤稿'], ['Retracted: Incorrect result', '撤稿'],
    ['Expression of Concern: A result', '关注声明'], ['News &amp; Views: Plant research', '编辑评论'],
    ['Commentary: Plant research', '编辑评论'], ['Spotlight: Plant research', '编辑评论'],
    ['Status provided by the publisher', '期刊更正', {'update-to': [{type: 'correction'}]}],
    ['Formal paper with a correction', '正式发表', {
      'updated-by': [{type: 'correction', DOI: '10.1111/nph.71843'}],
      author: [
        {given: 'Amira', family: 'Blake', affiliation: [{name: 'First University'}]},
        {given: 'Jun', family: 'Lee', ORCID: 'https://orcid.org/0000-0002-1234-567X',
          'is-corresponding': true, affiliation: [{name: 'Corresponding University'}]}
      ]
    }]
  ];
  const rows = cases.map(([title, , fields], index) =>
    ({...row, title: [title], DOI: '10.1111/test.' + index, ...fields}));
  const parsed = parseJournal({text: JSON.stringify({message: {items: rows}})}, day);
  assert.equal(parsed.examined, cases.length);
  assert.equal(parsed.dropped, 0);
  assert.deepEqual(parsed.items.map(item => item.status), cases.flatMap(([, status]) => status ? [status] : []));
  const original = normalizeItem(parsed.items.at(-1), adapter);
  assert.deepEqual(original.flags, ['原文有更正']);
  assert.equal(original.notice, '10.1111/nph.71843');
  assert.equal(original.authorString, 'Amira Blake, Jun Lee');
  assert.equal(original.affiliation, 'Corresponding University');
  assert.deepEqual(original.identities, [
    {name: 'Amira Blake', institution: 'First University'},
    {name: 'Jun Lee', orcid: '0000-0002-1234-567X', institution: 'Corresponding University'}
  ]);
  assert.equal(normalizeItem({...original, title: 'Issue Information'}, adapter), null);
  assert.ok(parsed.items.map(item => normalizeItem(item, adapter)).every(validItem));

  const nature = journalSources.find(source => source.id === 'nature-plants');
  const feed = '<rss><channel><item><title>Publication update</title><category>Expression of Concern</category>' +
    '<link>https://www.nature.com/articles/s41477-026-02521-3</link><pubDate>2026-12-26</pubDate></item>' +
    '<item><title>Masthead</title><link>https://www.nature.com/articles/contents</link>' +
    '<pubDate>2026-12-26</pubDate></item></channel></rss>';
  const prior = {items: [
    {...original, id: 'paper:legacy-contents', title: 'Issue Information'},
    {...original, id: 'paper:legacy-correction', title: 'Author Correction: a legacy paper', doi: '10.1111/legacy'}
  ]};
  const collected = await collectNews({sources: [nature], now, previous: prior, request: async url => {
    if (url.startsWith('https://api.openalex.org/')) return {text: '{"results":[]}'};
    if (url.startsWith('https://api.crossref.org/')) return {url, text: '{"message":{"items":[]}}'};
    return {url, text: feed};
  }});
  assert.equal(collected.snapshot.states[nature.id].state, 'ok');
  assert.deepEqual(collected.snapshot.items.map(item => item.status).sort(), ['关注声明', '期刊更正']);
});

test('journal abstracts and author bylines survive parsing and duplicate normalization', () => {
  const adapter = journalSources.find(source => source.id === 'nature-plants');
  const title = 'Arabidopsis leaf development';
  const abstract = 'We show that the Arabidopsis receptor controls the formation of new leaves.';
  const doi = '10.1038/s41477-026-02521-3';
  const row = {DOI: doi, title: [title], type: 'journal-article', published: {'date-parts': [[2026, 12, 26]]},
    abstract: '<jats:abstract><jats:title xml:lang="en">Abstract</jats:title><jats:p>' + abstract + '</jats:p></jats:abstract>'};
  const parsed = parseJournal({text: JSON.stringify({message: {items: [row]}})}, '2026-12-30').items[0];
  assert.equal(parsed.abstractText, abstract);
  assert.equal(parsed.summary, undefined);
  const feed = adapter.endpoints.find(endpoint => typeof endpoint.url === 'string');
  const rss = feed.parse({url: feed.url, text: '<rss><channel><item><title>' + title +
    '</title><link>https://www.nature.com/articles/s41477-026-02521-3</link><pubDate>2026-12-26</pubDate>' +
    '<description>Short teaser</description><content:encoded><![CDATA[<p>' + abstract +
    '</p>]]></content:encoded><dc:creator>Jun Lee</dc:creator><author><name>Ada Kim</name></author></item></channel></rss>'}).items[0];
  assert.equal(rss.abstractText, abstract);
  assert.equal(rss.authorString, 'Jun Lee, Ada Kim');
  const primary = normalizeItem({...parsed, abstractText: undefined}, {...adapter, priority: 5});
  const enriched = normalizeItem({...rss, abstractText: abstract.repeat(20)}, adapter);
  assert.equal(dedupe([primary, enriched])[0].abstractText, enriched.abstractText);
  assert.ok(enriched.abstractText.length <= 950);
});

test('CNS Crossref search keeps real journal names and excludes unrelated medical results', () => {
  const adapter = journalSources.find(source => source.id === 'cns-plant');
  const context = {start: '2026-12-16', today: '2026-12-30'};
  const endpoint = adapter.endpoints[0];
  const query = new URL(endpoint.url(context)).searchParams;
  assert.equal(query.get('rows'), '80');
  assert.match(query.get('filter'), /from-online-pub-date:2026-12-16,until-online-pub-date:2026-12-30/);
  assert.equal(query.get('filter').split(',').filter(value => value.startsWith('issn:')).length, 12);
  assert.match(query.get('select'), /abstract.*container-title/);
  const item = (index, journal, title, abstract) => ({
    DOI: '10.1234/cns-' + index, title: [title], 'container-title': [journal], abstract,
    type: 'journal-article', 'published-online': {'date-parts': [[2026, 12, 27]]}
  });
  const rows = [item(1, 'Nature', 'Arabidopsis light response'), item(2, 'Science', 'Coordination of cell division',
    '<jats:p>We measured chloroplast division.</jats:p>'),
  item(3, 'Cell', 'Nuclear signaling in human immunity', '<jats:p>Human cells respond to infection.</jats:p>')];
  const result = endpoint.parse({text: JSON.stringify({message: {items: rows}})}, context);
  assert.deepEqual(result.items.map(row => normalizeItem(row, adapter).source), ['Nature', 'Science']);
  const unrelated = endpoint.parse({text: JSON.stringify({message: {items: [rows[2]]}})}, context);
  assert.deepEqual(unrelated, {items: [], examined: 1, dropped: 0});
});

test('verified lab authors survive journal deduplication and the rolling date cutoff', async () => {
  const adapter = paperSources.find(source => source.id === 'europe-pmc');
  const journal = conf('journal', 'journal.example', () => ({examined: 1, items: [{
    title: 'Nodule receptor analysis', kind: 'paper', status: '正式发表', date, doi: '10.5555/lab-current',
    url: 'https://doi.org/10.5555/lab-current', identities: [{name: 'Shutong Xu', orcid: '0000-0002-9894-1735',
      institution: 'Huazhong Agricultural University'}]}]}));
  const authors = 'Xu S, Lee J';
  const discovery = {states: {epmc: {state: 'ok'}}, rows: [{
    doi: '10.5555/lab-current', title: 'Nodule receptor analysis', types: ['journal-article'], source: 'MED',
    sources: ['epmc', 'lab'], lab: true, journalTitle: 'Plant Journal', firstPublicationDate: date,
    authorString: authors, flags: ['正式发表', '原文有更正'], notice: '41000001',
    electronicPublicationDate: date, firstIndexDate: '2026-12-28'
  }, {
    doi: '10.1093/plcell/koag161', title: 'Nodule development', source: 'MED', sources: ['epmc'],
    journalTitle: 'The Plant Cell', firstPublicationDate: '2026-06-01', authorString: authors
  }]};
  const result = await collectNews({sources: [adapter, journal], now, discovery, request: async () => {
    throw new Error('fixture OpenAlex unavailable');
  }});
  assert.equal(result.snapshot.items.length, 2);
  const identity = {name: 'Shutong Xu', orcid: '0000-0002-9894-1735', institution: '华中农业大学'};
  for (const item of result.snapshot.items) {
    assert.deepEqual(item.identities, [identity]);
    assert.equal(item.affiliation, identity.institution);
    assert.equal(item.authorString, authors);
    assert.equal(item.lab, true);
  }
  const current = result.snapshot.items.find(item => item.doi === '10.5555/lab-current');
  assert.deepEqual(new Set(current.sourceIds), new Set(['journal', 'europe-pmc']));
  assert.ok(current.flags.includes('原文有更正'));
  assert.equal(current.status, '正式发表');
  assert.equal(current.notice, '41000001');
  assert.equal(current.electronicPublicationDate, date);
  assert.equal(current.firstIndexDate, '2026-12-28');
});

test('OpenAlex isolates failed DOI batches and enriches only the matching paper', async () => {
  const dois = Array.from({length: 26}, (_, i) => '10.5555/plant.' + i);
  const adapter = conf('test-journal', 'journal.example', () => ({examined: dois.length,
    items: dois.map((doi, i) => ({kind: 'paper', status: '正式发表', title: 'Plant paper ' + i, date, doi,
      url: 'https://doi.org/' + doi, authorString: i === 1 ? 'Publisher Author' : undefined}))}));
  const sizes = [];
  const result = await collectNews({sources: [adapter], now, request: async (url, {signal}) => {
    const target = new URL(url);
    assert.equal(target.origin, 'https://api.openalex.org');
    assert.equal(target.pathname, '/works');
    assert.equal(target.searchParams.get('select'), 'doi,authorships');
    assert.ok(signal instanceof AbortSignal);
    const batch = target.searchParams.get('filter').slice('doi:'.length).split('|');
    sizes.push(batch.length);
    if (batch.length === 1) throw new Error('This batch is unavailable');
    const authorships = [{author: {display_name: 'Leaf Researcher', orcid: 'https://orcid.org/0000-0002-1234-567X'},
      institutions: [{display_name: 'Plant University'}]}];
    return {text: JSON.stringify({results: [batch[0], batch[1], 'https://doi.org/' + dois[25]]
      .map(doi => ({doi, authorships}))})};
  }});
  assert.deepEqual(sizes, [25, 1]);
  assert.equal(result.snapshot.items.length, dois.length);
  const items = new Map(result.snapshot.items.map(item => [item.doi, item]));
  assert.equal(items.get(dois[0]).authorString, 'Leaf Researcher');
  assert.equal(items.get(dois[1]).authorString, 'Publisher Author');
  assert.equal(items.get(dois[1]).affiliation, 'Plant University');
  assert.deepEqual(items.get(dois[1]).identities, [
    {name: 'Leaf Researcher', orcid: '0000-0002-1234-567X', institution: 'Plant University'}
  ]);
  assert.equal(items.get(dois[25]).identities, undefined);
  assert.equal(result.snapshot.states[adapter.id].state, 'ok');
});

test('OpenAlex timeout leaves the paper and its publisher metadata available', async () => {
  const adapter = conf('journal', 'journal.example', () => ({examined: 1, items: [{
    kind: 'paper', title: 'Plant receptor research', date, doi: '10.5555/receptor',
    url: 'https://doi.org/10.5555/receptor', authorString: 'Publisher Author'
  }]}));
  let signal;
  const result = await collectNews({sources: [adapter], now, authorTimeout: 20, request: (_, options) => {
    signal = options.signal;
    return new Promise(() => {});
  }});
  assert.equal(signal.aborted, true);
  assert.equal(result.snapshot.items[0].authorString, 'Publisher Author');
  assert.equal(result.snapshot.states[adapter.id].state, 'ok');
});

test('daily workflow invokes the independent secret-free collector and checked snapshot has valid source health', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const workflow = read('../../.github/workflows/plantkit-daily.yml');
  assert.match(workflow, /node pipeline\/collect\.mjs[^]*Collect multi-source research news and calendar[^]*node pipeline\/news\/collect\.mjs --days "\$DAYS" --profile ci/);
  assert.match(workflow, /node pipeline\/news\/agent\.mjs --mode auto \|\| \{ echo "::warning::News agent Mode B failed, running Mode A fallback\."; node pipeline\/news\/agent\.mjs --mode a; \}/);
  assert.doesNotMatch(read('../pipeline/collect.mjs'), /from ['"][^'"]*\/news\//);
  const snapshot = JSON.parse(read('../data/news-snapshot.json'));
  assert(snapshot.items.length > 0);
  assert(snapshot.items.every(validItem));
  const addedSources = new Set(['plant-communications', 'jipb', 'plant-biotech-j', 'plant-journal', 'cns-plant']);
  for (const adapter of adapters) {
    const state = snapshot.states[adapter.id];
    if (!state && addedSources.has(adapter.id)) continue;
    assert.ok(state && validSource(state), adapter.id);
  }
  assert(snapshot.sources.filter(source => source.id).every(source =>
    JSON.stringify(source) === JSON.stringify(snapshot.states[source.id])));
});
