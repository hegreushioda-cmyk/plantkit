// Node-only. Keep credentials and provider error bodies out of public snapshots.
import {setTimeout as wait} from 'node:timers/promises';

const reasons = new Set(['requests_per_second', 'broad_boolean_query', 'wide_or_filter',
  'semantic_search', 'daily_budget']);

export async function getOpenAlex(url, {signal, timeoutMs = 24000, retries = 1} = {}) {
  const target = new URL(url);
  if (target.origin !== 'https://api.openalex.org' || target.pathname !== '/works' ||
      target.username || target.password || target.searchParams.has('api_key')) {
    throw new Error('Unexpected OpenAlex endpoint');
  }
  const key = process.env.OPENALEX_API_KEY?.trim();
  const headers = {'User-Agent': 'PlantKit/8.0 (public academic discovery)'};
  if (key) headers.Authorization = 'Bearer ' + key;

  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    let delay = 1200 * 2 ** attempt;
    let res;
    try {
      res = await fetch(target, {
        headers, redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (res.ok) return await res.json();
    } catch {
      signal?.throwIfAborted();
      res = undefined;
    }
    const failure = new Error(res ? 'HTTP ' + res.status : timeout.aborted ? '请求超时' : 'OpenAlex request failed');
    if (res?.status === 429) {
      const body = await res.json().catch(() => null);
      const reason = reasons.has(body?.reason) ? body.reason : 'unknown';
      const seconds = Number(res.headers.get('retry-after'));
      if (Number.isFinite(seconds)) delay = Math.max(delay, seconds * 1000);
      console.warn('OpenAlex HTTP 429:', reason);
      if (reason === 'daily_budget' || delay > 30000) throw failure;
    } else if (res && res.status < 500 && res.status !== 408) {
      throw failure;
    }
    if (attempt >= retries) throw failure;
    await wait(delay, undefined, {signal});
  }
}
