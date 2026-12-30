import {canonicalUrl, plain, reportedDay} from '../normalize.mjs';
import {attribute, parseFeed, parseLinkedEvents} from '../parse.mjs';

const societyNews = result => ({...result, items: result.items.map(row => ({...row, status: '学会公告'}))});

function parseIsmpmi(response) {
  const records = [...response.text.matchAll(/<time\b[^>]*>([\s\S]*?)<\/time>([\s\S]*?)(?=<time\b|$)/gi)];
  const items = records.flatMap(([, time, body]) => {
    const date = reportedDay(time);
    const title = plain(body.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    const href = [...body.matchAll(/<a\b([^>]*)>/gi)].map(([, tag]) => attribute(tag, 'href')).find(link =>
      /^https:\/\/ismpmi\.org\/announcements\/[\w-]+\/?$/.test(link));
    return date && title && href ? [{date, title, url: href}] : [];
  });
  if (!items.length) throw new Error('IS-MPMI announcements have no dated entries');
  return societyNews({items, examined: records.length, dropped: records.length - items.length});
}

function sebiDates(value) {
  const text = plain(value);
  const pair = text.match(/^(\d{1,2})(?: ([A-Za-z]+))?\s*[–—-]\s*(\d{1,2}) ([A-Za-z]+) (\d{4})$/);
  if (!pair) return [reportedDay(text)];
  const [, first, month, last, lastMonth, year] = pair;
  return [reportedDay(first + ' ' + (month || lastMonth) + ' ' + year), reportedDay(last + ' ' + lastMonth + ' ' + year)];
}

function parseSeb(response) {
  const path = /^\/events\/ems-event-calendar\/[\w-]+\.html$/;
  const linked = parseLinkedEvents(response.text, response.url, 'Europe/London', path);
  if (linked.items.length) return linked;
  const cards = [...response.text.matchAll(/<div\b[^>]*class="[^"]*\barticle-date\b[^"]*"[^>]*>([\s\S]*?)<\/div>[\s\S]*?<h4\b[^>]*class="article-title"[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  const items = cards.flatMap(([, date, attrs, markup]) => {
    const title = plain(markup), url = canonicalUrl(attribute(attrs, 'href'), response.url);
    const [start, end] = sebiDates(date);
    if (!start || !title || !url || !path.test(new URL(url).pathname)) return [];
    return [{kind: 'calendar', status: '国内外学术会议', title, url, date: start,
      event: {kind: 'event', precision: 'day', start, end, zone: 'Europe/London'}}];
  });
  if (!items.length && !/No (?:upcoming )?events (?:found|available)/i.test(plain(response.text, 30000))) {
    throw new Error('SEB calendar has no recognized entries');
  }
  return {items, examined: cards.length, dropped: cards.length - items.length};
}

export const societySources = [
  {id: 'aspb', name: 'ASPB', group: 'societies', url: 'https://aspb.org/meetings-events/', priority: 4,
    endpoints: [{url: 'https://blog.aspb.org/feed/', parse: response => societyNews(parseFeed(response.text, response.url))}]},
  {id: 'ismpmi', name: 'IS-MPMI', group: 'societies', url: 'https://ismpmi.org/announcements/', priority: 4,
    endpoints: [{url: 'https://ismpmi.org/announcements/', parse: parseIsmpmi}]},
  {id: 'seb', name: 'Society for Experimental Biology (SEB)', group: 'societies',
    url: 'https://www.sebiology.org/events/ems-event-calendar.html', priority: 5, endpoints: [{
      url: 'https://www.sebiology.org/events/ems-event-calendar.html', parse: parseSeb
    }]}
];
