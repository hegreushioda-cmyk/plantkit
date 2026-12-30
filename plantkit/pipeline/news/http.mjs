const transient = status => status === 408 || status === 429 || status >= 500;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const policy = host => host === 'api.github.com' || host === 'api.crossref.org' || host.endsWith('.cn')
  ? {interval: 700, concurrency: 1}
  : {interval: 350, concurrency: 2};

export function createHttp({
  fetch: fetcher = globalThis.fetch, timeout = 13_000, retries = 2, backoff = 400,
  clock = Date.now, wait = sleep, hostPolicy = policy, maxBytes = 4 * 1024 * 1024
} = {}) {
  const hosts = new Map();

  async function schedule(host, work) {
    const limits = hostPolicy(host);
    if (!hosts.has(host)) hosts.set(host, {queue: [], active: 0, next: 0, draining: false});
    const state = hosts.get(host);
    async function drain() {
      if (state.draining) return;
      state.draining = true;
      try {
        while (state.queue.length && state.active < limits.concurrency) {
          const delay = state.next - clock();
          if (delay > 0) await wait(delay);
          const entry = state.queue.shift();
          state.next = clock() + limits.interval;
          state.active++;
          Promise.resolve().then(entry.work).then(entry.resolve, entry.reject).finally(() => {
            state.active--;
            void drain();
          });
        }
      } finally {
        state.draining = false;
      }
    }
    return new Promise((resolve, reject) => {
      state.queue.push({work, resolve, reject});
      void drain();
    });
  }

  return async function request(url, {etag, lastModified, signal, accept = '*/*'} = {}) {
    const host = new URL(url).hostname;
    const headers = {'User-Agent': 'PlantKit-News/1.0 (public research news collector)', Accept: accept};
    if (etag) headers['If-None-Match'] = etag;
    if (lastModified) headers['If-Modified-Since'] = lastModified;
    for (let attempt = 0; ; attempt++) {
      try {
        return await schedule(host, async () => {
          const deadline = AbortSignal.timeout(timeout);
          const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
          abort.throwIfAborted();
          const response = await fetcher(url, {headers, signal: abort});
          if (response.status !== 304 && !response.ok) {
            const retryAfter = response.headers.get('Retry-After');
            await response.body?.cancel();
            const error = new Error('HTTP ' + response.status);
            error.retryable = transient(response.status);
            if (retryAfter) error.delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - clock();
            throw error;
          }
          const meta = {
            url: response.url || url, headers: response.headers,
            etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified')
          };
          if (response.status === 304) return {...meta, unchanged: true};
          if (Number(response.headers.get('content-length')) > maxBytes) {
            await response.body?.cancel();
            throw new Error('Response exceeds size limit');
          }
          const chunks = [];
          let size = 0;
          const body = response.body?.getReader();
          if (body) {
            try {
              for (;;) {
                const {done, value} = await body.read();
                if (done) break;
                size += value.byteLength;
                if (size > maxBytes) {
                  await body.cancel();
                  throw new Error('Response exceeds size limit');
                }
                chunks.push(value);
              }
            } finally {
              body.releaseLock();
            }
          }
          const bytes = Buffer.concat(chunks, size);
          const charset = response.headers.get('content-type')?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ||
            bytes.subarray(0, 8192).toString('latin1').match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8';
          const encoding = /^(?:gb2312|gbk|gb18030)$/i.test(charset) ? 'gb18030' : charset;
          let decoder;
          try { decoder = new TextDecoder(encoding); } catch { decoder = new TextDecoder(); }
          return {...meta, text: decoder.decode(bytes)};
        });
      } catch (error) {
        signal?.throwIfAborted();
        const certificateError = /CERT|ISSUER|TLS|SSL/.test(error.cause?.code || '');
        const canRetry = error.retryable ?? (!certificateError && ['TimeoutError', 'AbortError', 'TypeError'].includes(error.name));
        const delay = Math.max(backoff * 2 ** attempt, Number.isFinite(error.delay) ? error.delay : 0);
        if (!canRetry || attempt >= Math.min(2, retries) || delay > 13_000) throw error;
        await wait(delay);
      }
    }
  };
}
