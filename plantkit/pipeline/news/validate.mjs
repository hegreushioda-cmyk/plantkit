import '../../calendar.js';
import '../../subscriptions.js';

const {PlantCalendar: calendar, PlantSubscriptions: subscriptions} = globalThis;
export const states = new Set(['ok', 'partial', 'failed', 'stale']);
export const groups = new Set(['papers', 'journals', 'databases', 'domestic', 'societies', 'software']);
export const kinds = {
  paper: ['正式发表', '预印本', '期刊更正', '编辑评论', '关注声明', '发表状态待核对'],
  structure: ['实验结构', '待发表结构'],
  news: ['数据库公告', '机构新闻', '学会公告', '科研通知'],
  tool: ['软件更新'],
  calendar: calendar.types
};
const forbidden = /^(?:note|notes|savedAt|reader|password|token|apiKey|api_key|credentials)$/i;
const unsafeText = /<\/?[a-z!?][^>]*>|&(?:amp;)*lt;\/?[a-z!?]|\bsk-(?:proj-)?[a-z\d_-]{20,}|\bgh[pousr]_[a-z0-9]{30,}|\bgithub_pat_[a-z0-9_]+|BEGIN [A-Z ]*PRIVATE KEY/i;

export function validDate(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(value)) return false;
  const day = value.slice(0, 10);
  const t = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day && Number.isFinite(Date.parse(value));
}

export function publicUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if ([...url.searchParams.keys()].some(key => forbidden.test(key) ||
      /^(?:access_token|refresh_token|authorization|client_secret|sig|signature|x-amz-)/i.test(key))) return null;
    return url;
  } catch { return null; }
}

export function publicData(value) {
  if (typeof value === 'string') return !unsafeText.test(value);
  if (Array.isArray(value)) return value.every(publicData);
  if (value && typeof value === 'object') {
    return Object.entries(value).every(([key, child]) => !forbidden.test(key) && !unsafeText.test(key) && publicData(child));
  }
  return true;
}

export function validItem(item) {
  if (!item || typeof item.id !== 'string' || !item.id || typeof item.title !== 'string' || !item.title.trim() ||
    typeof item.source !== 'string' || !item.source.trim() ||
    !Array.isArray(item.sourceIds) || !item.sourceIds.length || !item.sourceIds.every(id => /^[\w-]+$/.test(id)) ||
    !publicUrl(item.url) || !validDate(item.date) || (item.publishedAt !== undefined && !validDate(item.publishedAt)) ||
    !subscriptions.categories.includes(item.category) ||
    !Object.hasOwn(kinds, item.kind) || !kinds[item.kind].includes(item.status) ||
    !Array.isArray(item.directions) || !item.directions.every(direction => subscriptions.directions.includes(direction)) ||
    !publicData(item)) return false;
  if (item.kind === 'structure' && !/^(?:[1-9][a-z0-9]{3}|pdb_[a-z0-9]{8})$/i.test(item.code || '')) return false;
  if (item.kind !== 'calendar') return true;
  const event = item.event;
  if (!event || !['deadline', 'event'].includes(event.kind) || !['day', 'instant'].includes(event.precision) ||
    ![event.start, event.end || event.start].every(value => validDate(value) && (value.length === 10) === (event.precision === 'day')) ||
    Date.parse(event.end || event.start) < Date.parse(event.start) || !event.zone) return false;
  try { calendar.dayAt(0, event.zone); } catch { return false; }
  return true;
}

export function validSource(source) {
  return /^[\w-]+$/.test(source.id || '') && typeof source.name === 'string' && !!source.name.trim() &&
    !!publicUrl(source.url) && groups.has(source.group) && states.has(source.state) &&
    [source.count, source.examined].every(n => Number.isSafeInteger(n) && n >= 0) &&
    validDate(source.checkedAt) && (source.lastSuccessAt === null || validDate(source.lastSuccessAt)) &&
    (source.error === null || typeof source.error === 'string') && publicData(source);
}

export const encodedSize = value => Buffer.byteLength(JSON.stringify(value).replaceAll('<', '\\u003c'));
export const snapshotBudget = 512 * 1024;

export function fitSnapshot(snapshot, budget = snapshotBudget, sizeOf = encodedSize) {
  const {items = [], ...base} = snapshot;
  if (!Object.hasOwn(snapshot, 'items') && sizeOf(base) <= budget) return snapshot;
  const baseOrder = (a, b) =>
    Number(b.kind === 'calendar') - Number(a.kind === 'calendar') ||
    Number((b.priority || 0) >= 6) - Number((a.priority || 0) >= 6) ||
    b.date.localeCompare(a.date) ||
    (b.priority || 0) - (a.priority || 0) || a.id.localeCompare(b.id);
  const perSource = new Map();
  const quota = new Set();
  for (const item of [...items].sort(baseOrder)) {
    const key = item.sourceIds?.[0] || item.source || '';
    const count = perSource.get(key) || 0;
    if (count < 8) {
      quota.add(item);
      perSource.set(key, count + 1);
    }
  }
  const ranked = [...items].sort((a, b) =>
    Number(b.kind === 'calendar') - Number(a.kind === 'calendar') ||
    Number((b.priority || 0) >= 6) - Number((a.priority || 0) >= 6) ||
    Number(quota.has(b)) - Number(quota.has(a)) ||
    baseOrder(a, b));
  const result = {...base, items: []};
  let size = sizeOf(result);
  if (size > budget) throw new Error('News baseline and source metadata exceed byte budget');
  for (const item of ranked) {
    const next = size + encodedSize(item) + Number(result.items.length > 0);
    if (next > budget) continue;
    result.items.push(item);
    size = next;
  }
  return result;
}
