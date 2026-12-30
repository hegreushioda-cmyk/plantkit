import {canonicalUrl, decodeEntities, doiOf, plain, reportedDay} from './normalize.mjs';
import {validDate} from './validate.mjs';

export function attribute(tag, name) {
  const match = tag.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]) : '';
}
const field = (xml, name) => xml.match(new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '\\s*>', 'i'))?.[1] || '';
const withoutScripts = html => html.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, ' ');

export function parseFeed(xml, base) {
  if (!/<(?:rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error('Unsupported feed format');
  const items = [], records = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)];
  if (!records.length && /<(?:item|entry)\b/i.test(xml)) throw new Error('Malformed feed entries');
  let dropped = 0;
  for (const [, , body] of records) {
    const links = [...body.matchAll(/<link\b[^>]*>/gi)].map(match => match[0]);
    const alternate = links.find(tag => (!attribute(tag, 'rel') || attribute(tag, 'rel') === 'alternate') && attribute(tag, 'href'));
    const title = plain(field(body, 'title'));
    const href = attribute(alternate || '', 'href') || plain(field(body, 'link'), 1200);
    const url = canonicalUrl(href, base);
    const date = ['pubDate', 'published', 'dc:date', 'updated', 'date'].map(name => reportedDay(field(body, name))).find(Boolean);
    const doi = doiOf(plain(field(body, 'prism:doi') || field(body, 'dc:identifier'))) ||
      plain(field(body, 'dc:source')).match(/doi:\s*(10\.\S+)/i)?.[1];
    const summary = plain(field(body, 'description') || field(body, 'summary') || field(body, 'content') || field(body, 'content:encoded'));
    if (!title || !href || !url || !date) { dropped++; continue; }
    items.push({title, url, date, doi, summary});
  }
  return {items, examined: records.length, dropped};
}

export function parseAnnouncements(html, base, {path, titleAttribute = 'title', dateBefore = false,
  include = () => true, dateFromPath = () => ''}) {
  const clean = withoutScripts(html);
  const rows = [...clean.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)].flatMap(match => {
    const href = attribute(match[1], 'href');
    const url = href && canonicalUrl(href, base);
    if (!url || new URL(url).hostname !== new URL(base).hostname || !path.test(new URL(url).pathname)) return [];
    const title = plain(attribute(match[1], titleAttribute) || match[2], 350);
    return title.length >= 5 && include(title) ? [{url, title, index: match.index, end: match.index + match[0].length}] : [];
  });
  if (!rows.length) throw new Error('Announcement listing has no recognized entries');
  const items = [];
  let dropped = 0;
  for (let i = 0; i < rows.length; i++) {
    const {title, url, index, end} = rows[i];
    const nearby = dateBefore ? clean.slice(Math.max(rows[i - 1]?.end || 0, index - 320), index) :
      clean.slice(end, Math.min(rows[i + 1]?.index || clean.length, end + 600));
    const readable = plain(nearby);
    const formatted = [...readable.matchAll(/\b\d{4}[-./年]\d{1,2}[-./月]\d{1,2}(?:日|\b)/g)].map(match => match[0]);
    const reversed = readable.match(/\b(\d{1,2})\s+(\d{4}[-.]\d{1,2})\b/);
    const date = (dateBefore ? formatted.reverse() : formatted).map(reportedDay).find(Boolean) ||
      (reversed && reportedDay(reversed[2] + '-' + reversed[1])) || dateFromPath(new URL(url).pathname);
    if (!date) { dropped++; continue; }
    items.push({title, url, date});
  }
  return {items, examined: rows.length, dropped};
}

export function parseLinkedEvents(html, base, zone, path) {
  const candidates = [];
  const read = value => {
    if (Array.isArray(value)) { value.forEach(read); return; }
    if (!value || typeof value !== 'object') return;
    const types = [value['@type']].flat();
    if (types.some(type => /(?:^|\/)(?:Event|EducationEvent|BusinessEvent)$/i.test(type))) candidates.push(value);
    for (const key of ['@graph', 'itemListElement', 'item', 'event', 'mainEntity']) read(value[key]);
  };
  for (const [, attrs, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (attribute(attrs, 'type') !== 'application/ld+json') continue;
    try { read(JSON.parse(script)); } catch {}
  }
  const items = [];
  for (const row of candidates) {
    const start = row.startDate, end = row.endDate, precision = start?.length === 10 ? 'day' : 'instant';
    const url = row.url && canonicalUrl(row.url, base);
    if (!url || new URL(url).hostname !== new URL(base).hostname || !path.test(new URL(url).pathname) ||
      !validDate(start) || (end && !validDate(end)) || !plain(row.name) ||
      /EventCancelled|EventPostponed/i.test(row.eventStatus || '')) continue;
    items.push({kind: 'calendar', title: row.name, url, date: reportedDay(start), summary: row.description,
      status: '国内外学术会议', event: {kind: 'event', precision, start, end, zone}});
  }
  return {items, examined: candidates.length, dropped: candidates.length - items.length};
}
