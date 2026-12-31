/**
 * core/net.js — tiny network toolkit for slow links.
 *
 *   createCacheStore({namespace, maxEntries, storage})   TTL cache (+ ETag/Last-Modified)
 *   createNetClient({baseUrl, fetchImpl, cache, ...})     GET cache + ETag revalidation +
 *                                                         in-flight coalescing + timeout +
 *                                                         exponential backoff + stale fallback
 *   createOfflineQueue({storage, send, ...})              persisted mutation queue, flushes on 'online'
 *   createCoalescer()                                     dedupe identical in-flight promises
 *   debounceAsync(fn, ms|policyFn)                        search / autocomplete / typing
 *   retryWithBackoff(fn, opts)                            retries retryable errors with jitter
 *   compactJSON(value)                                    whitespace-free JSON bodies
 *
 * No dependencies; safe in Node (inject fetchImpl / storage / sleep / random).
 */

import { isDataSaver, dataSaverPolicy } from './data-saver.js';
import { emit } from './dom.js';

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

/** Compact JSON (no whitespace). Undefined-safe. */
export function compactJSON(value) {
  return JSON.stringify(value === undefined ? null : value);
}

/** Build `?a=1&b=2` skipping null/undefined/'' values. */
export function queryString(params) {
  if (!params) return '';
  const parts = [];
  for (const key of Object.keys(params)) {
    const v = params[key];
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/** In-memory Storage-compatible fallback for Node / privacy modes. */
export function createMemoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
  };
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      const probe = '__orbit_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch (_) {}
  return createMemoryStorage();
}

function emitNet(event, detail) {
  if (typeof document !== 'undefined') emit(document, event, detail);
}

/* ------------------------------------------------------------------ */
/* Cache store                                                         */
/* ------------------------------------------------------------------ */

/**
 * Create a small TTL cache with optional localStorage persistence.
 * Entries: { body, etag, lastModified, ts, ttl, status }.
 *
 * @param {object} [opts]
 * @param {string} [opts.namespace='orbit.net.cache:']
 * @param {number} [opts.maxEntries=60]
 * @param {Storage|null} [opts.storage=null] pass an explicit Storage (or false to disable persistence)
 * @param {number} [opts.maxBytes=800000]
 */
export function createCacheStore({
  namespace = 'orbit.net.cache:',
  maxEntries = 60,
  storage = null,
  maxBytes = 800000,
} = {}) {
  const store = storage === false ? null : (storage || defaultStorage());
  const memory = new Map(); // key -> entry (also mirror of persisted entries)
  let writes = 0;
  let hits = 0;
  let misses = 0;

  const readPersisted = (key) => {
    if (!store) return null;
    try {
      const raw = store.getItem(namespace + key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (!entry || typeof entry.ts !== 'number') return null;
      return entry;
    } catch (_) { return null; }
  };
  const writePersisted = (key, entry) => {
    if (!store) return;
    try { store.setItem(namespace + key, JSON.stringify(entry)); } catch (_) { /* quota — skip persisting */ }
  };
  const removePersisted = (key) => {
    if (!store) return;
    try { store.removeItem(namespace + key); } catch (_) {}
  };
  const keysPersisted = () => {
    if (!store) return [];
    const out = [];
    try {
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (k && k.startsWith(namespace)) out.push(k.slice(namespace.length));
      }
    } catch (_) {}
    return out;
  };
  const evict = () => {
    const keys = new Set([...memory.keys(), ...keysPersisted()]);
    if (keys.size <= maxEntries) return;
    const entries = Array.from(keys).map((k) => ({ k, entry: memory.get(k) || readPersisted(k) }));
    entries.sort((a, b) => ((a.entry && a.entry.ts) || 0) - ((b.entry && b.entry.ts) || 0));
    const removeCount = keys.size - maxEntries;
    for (let i = 0; i < removeCount; i += 1) {
      const k = entries[i].k;
      memory.delete(k);
      removePersisted(k);
    }
  };

  return {
    namespace,
    /** Read an entry regardless of freshness. */
    get(key) {
      const k = String(key);
      let entry = memory.get(k) || readPersisted(k);
      if (!entry) { misses += 1; return null; }
      if (!memory.has(k)) memory.set(k, entry);
      return entry;
    },
    /** Read only if still fresh (ts + ttl > now). */
    getFresh(key, now = Date.now()) {
      const entry = this.get(key);
      if (!entry) return null;
      const ttl = typeof entry.ttl === 'number' ? entry.ttl : 300000;
      if (!(ttl > 0) || now - entry.ts >= ttl) return null;
      hits += 1;
      return entry;
    },
    /** Store a response body with metadata. */
    set(key, { body, etag = '', lastModified = '', ttl, status = 200, ts = Date.now() }) {
      const k = String(key);
      const entry = { body, etag, lastModified, ts, ttl: typeof ttl === 'number' ? ttl : 300000, status };
      let size = 0;
      try { size = JSON.stringify(entry).length; } catch (_) { size = 0; }
      if (size > maxBytes) return null; // never cache a single huge payload
      memory.set(k, entry);
      writes += 1;
      writePersisted(k, entry);
      evict();
      return entry;
    },
    /** Refresh the timestamp (after a 304 Not Modified). */
    touch(key, now = Date.now()) {
      const entry = this.get(key);
      if (!entry) return null;
      entry.ts = now;
      memory.set(String(key), entry);
      writePersisted(String(key), entry);
      return entry;
    },
    delete(key) {
      memory.delete(String(key));
      removePersisted(String(key));
    },
    clear() {
      memory.clear();
      keysPersisted().forEach((k) => removePersisted(k));
    },
    keys() { return Array.from(new Set([...memory.keys(), ...keysPersisted()])); },
    stats() { return { keys: this.keys().length, hits, misses, writes }; },
  };
}

/* ------------------------------------------------------------------ */
/* Coalescer                                                           */
/* ------------------------------------------------------------------ */

/** Dedupe identical in-flight async work by key. */
export function createCoalescer({ onCoalesce } = {}) {
  const inflight = new Map();
  return {
    /**
     * @param {string} key
     * @param {() => Promise<any>} task
     */
    run(key, task) {
      if (inflight.has(key)) {
        try { onCoalesce?.(key); } catch (_) {}
        emitNet('orbit:net:coalesced', { key });
        return inflight.get(key);
      }
      const p = Promise.resolve()
        .then(task)
        .finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
      inflight.set(key, p);
      return p;
    },
    has(key) { return inflight.has(key); },
    get size() { return inflight.size; },
  };
}

/* ------------------------------------------------------------------ */
/* Debounce (async, latest wins)                                       */
/* ------------------------------------------------------------------ */

/**
 * Debounce an async function. `ms` may be a number or a function returning ms
 * (e.g. `() => dataSaverPolicy().debounceMs`). The returned promise resolves
 * with the last invocation's result (or undefined if cancelled).
 *
 * @template A, R
 * @param {(…args: A[]) => Promise<R>|R} fn
 * @param {number|(() => number)} [ms=200]
 */
export function debounceAsync(fn, ms = 200) {
  let timer = 0;
  let lastArgs = null;
  let lastResolve = null;
  let lastReject = null;
  let seq = 0;

  const delay = () => (typeof ms === 'function' ? ms() : ms);

  const run = () => {
    timer = 0;
    const args = lastArgs;
    const resolve = lastResolve;
    const reject = lastReject;
    lastArgs = null;
    lastResolve = null;
    lastReject = null;
    if (!args) return;
    Promise.resolve().then(() => fn(...args)).then(resolve, reject);
  };

  function debounced(...args) {
    lastArgs = args;
    seq += 1;
    if (timer) clearTimeout(timer);
    return new Promise((resolve, reject) => {
      // Superseded calls resolve with undefined (never an unhandled rejection).
      if (lastResolve) lastResolve(undefined);
      lastResolve = resolve;
      lastReject = reject;
      timer = setTimeout(run, Math.max(0, delay()));
    });
  }
  debounced.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = 0;
    lastArgs = null;
    if (lastResolve) lastResolve(undefined);
    lastResolve = null;
    lastReject = null;
  };
  debounced.flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    run();
  };
  debounced.pending = () => !!timer;
  Object.defineProperty(debounced, 'delay', { get: () => delay(), enumerable: true });
  return debounced;
}

/* ------------------------------------------------------------------ */
/* Retry with exponential backoff                                      */
/* ------------------------------------------------------------------ */

/** Default retryability test for Orbit API errors. */
export function isRetryableError(error) {
  if (!error) return true;
  if (error.name === 'AbortError' && error.retryable !== true) return false;
  if (error.retryable === false) return false;
  if (typeof error.status === 'number') return error.status === 0 || error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500;
  return true;
}

/**
 * Retry `fn(attempt)` with exponential backoff + jitter.
 * @template T
 * @param {(attempt: number) => Promise<T>} fn attempt starts at 0
 * @param {object} [opts]
 * @returns {Promise<T>}
 */
export async function retryWithBackoff(fn, {
  retries = 3,
  baseMs = 300,
  maxMs = 8000,
  factor = 2,
  jitter = 0.2,
  shouldRetry = isRetryableError,
  onRetry,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random = Math.random,
} = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error, attempt)) throw error;
      const raw = Math.min(maxMs, baseMs * Math.pow(factor, attempt));
      const jittered = jitter ? Math.round(raw * (1 - jitter + random() * jitter * 2)) : raw;
      const delayMs = Math.max(0, jittered);
      attempt += 1;
      try { onRetry?.(error, attempt, delayMs); } catch (_) {}
      emitNet('orbit:net:retry', { attempt, delayMs, error: error && (error.code || error.message) });
      await sleep(delayMs);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Request client                                                      */
/* ------------------------------------------------------------------ */

function makeAbortError(message = 'Request aborted.') {
  if (typeof DOMException === 'function') return new DOMException(message, 'AbortError');
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function makeTimeoutError(ms) {
  const err = new Error(`Request timed out after ${ms} ms.`);
  err.name = 'TimeoutError';
  err.code = 'timeout';
  err.retryable = true;
  err.isTimeout = true;
  return err;
}

/**
 * Create a fetch wrapper with cache, ETag revalidation, coalescing, timeout,
 * retry and stale-if-error fallback.
 *
 * @param {object} [opts]
 * @param {string} [opts.baseUrl='']
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {ReturnType<typeof createCacheStore>} [opts.cache]
 * @param {Storage|false} [opts.storage]
 * @param {string} [opts.namespace]
 * @param {number} [opts.defaultTimeoutMs=15000]
 * @param {number} [opts.defaultRetries=2]
 * @param {number} [opts.retryBaseMs=300]
 * @param {number} [opts.retryMaxMs=8000]
 * @param {number} [opts.cacheTtlMs=300000]
 * @param {() => object} [opts.getPolicy] defaults to `dataSaverPolicy`
 * @param {number} [opts.maxConcurrent=6] in data saver the policy lowers it
 * @param {Function} [opts.sleep] injectable for tests
 * @param {Function} [opts.random] injectable for tests
 */
export function createNetClient({
  baseUrl = '',
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  cache = null,
  storage = null,
  namespace = 'orbit.net.cache:',
  defaultTimeoutMs = 15000,
  defaultRetries = 2,
  retryBaseMs = 300,
  retryMaxMs = 8000,
  cacheTtlMs = undefined,
  getPolicy = () => dataSaverPolicy(),
  sleep,
  random,
} = {}) {
  const store = cache || createCacheStore({ namespace, storage: storage === false ? false : (storage || defaultStorage()) });
  const coalescer = createCoalescer();
  let active = 0;
  const waiters = [];

  const acquireSlot = async (limit) => {
    if (limit <= 0 || active < limit) { active += 1; return; }
    await new Promise((resolve) => waiters.push(resolve));
    active += 1;
  };
  const releaseSlot = () => {
    active = Math.max(0, active - 1);
    const next = waiters.shift();
    if (next) next();
  };

  function buildUrl(path, query) {
    const url = /^https?:\/\//i.test(path) ? path : `${baseUrl}${path}`;
    return url + queryString(query);
  }

  /**
   * @param {string} path
   * @param {object} [opts]
   * @param {'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'HEAD'} [opts.method='GET']
   * @param {object} [opts.query]
   * @param {object} [opts.headers]
   * @param {any} [opts.body] JSON-encoded with compactJSON
   * @param {FormData} [opts.formData]
   * @param {AbortSignal} [opts.signal]
   * @param {number} [opts.timeoutMs]
   * @param {number} [opts.retries]
   * @param {'default'|'no-store'|'reload'|'force'} [opts.cacheMode='default']
   * @param {string} [opts.cacheKey]
   * @param {boolean} [opts.coalesce=true]
   * @param {boolean} [opts.retryUnsafe=false] retry non-GET errors too
   * @param {'auto'|'json'|'text'|'blob'} [opts.responseType='auto']
   * @returns {Promise<{ok:boolean, status:number, data:any, fromCache:boolean, stale:boolean, etag:string, cachedAt:number}>}
   */
  async function request(path, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const isGet = method === 'GET' || method === 'HEAD';
    const url = buildUrl(path, opts.query);
    const policy = (typeof getPolicy === 'function' ? getPolicy() : getPolicy) || {};
    const saver = policy && policy.enabled !== undefined ? !!policy.enabled : isDataSaver();
    const timeoutMs = opts.timeoutMs ?? policy.requestTimeoutMs ?? defaultTimeoutMs;
    const retries = opts.retries ?? policy.maxRetries ?? defaultRetries;
    const baseDelay = policy.retryBaseMs ?? retryBaseMs;
    const ttl = opts.ttlMs ?? cacheTtlMs ?? policy.cacheTtlMs ?? 300000;
    const cacheMode = opts.cacheMode || 'default';
    const cacheable = isGet && cacheMode !== 'no-store' && opts.cache !== false;
    const key = opts.cacheKey || url;
    const force = cacheMode === 'reload' || cacheMode === 'force';

    const cached = cacheable ? store.get(key) : null;
    if (cacheable && cached && !force) {
      const entryTtl = typeof cached.ttl === 'number' ? cached.ttl : ttl;
      if (entryTtl > 0 && Date.now() - cached.ts < entryTtl) {
        emitNet('orbit:net:cache-hit', { key, fresh: true });
        return { ok: true, status: cached.status || 200, data: cached.body, fromCache: true, stale: false, etag: cached.etag || '', cachedAt: cached.ts };
      }
    }

    const run = async () => {
      if (!fetchImpl) {
        const err = new Error('fetch is not available.');
        err.retryable = false;
        throw err;
      }
      const limit = policy.maxConcurrentRequests ?? 6;
      await acquireSlot(limit);
      try {
        return await retryWithBackoff(async () => {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          let timedOut = false;
          let timer = 0;
          const external = opts.signal;
          const onExternalAbort = () => { try { controller?.abort(); } catch (_) {} };
          if (external) {
            if (external.aborted) throw makeAbortError();
            external.addEventListener?.('abort', onExternalAbort, { once: true });
          }
          if (controller && timeoutMs > 0) {
            timer = setTimeout(() => { timedOut = true; try { controller.abort(); } catch (_) {} }, timeoutMs);
          }
          try {
            const headers = { Accept: 'application/json', ...(opts.headers || {}) };
            let body;
            if (opts.formData) body = opts.formData;
            else if (opts.body !== undefined) {
              headers['Content-Type'] = headers['Content-Type'] || 'application/json';
              body = typeof opts.body === 'string' ? opts.body : compactJSON(opts.body);
            }
            if (cacheable && cached?.etag) headers['If-None-Match'] = cached.etag;
            if (cacheable && cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;

            const res = await fetchImpl(url, { method, headers, body, signal: controller ? controller.signal : external, credentials: opts.credentials });
            if (res.status === 304 && cached) {
              store.touch(key);
              emitNet('orbit:net:revalidated', { key, status: 304 });
              return { ok: true, status: cached.status || 200, data: cached.body, fromCache: true, stale: false, revalidated: true, etag: cached.etag || '', cachedAt: Date.now() };
            }
            if (!res.ok) {
              let payload = null;
              try { const text = await res.text(); payload = text ? JSON.parse(text) : null; } catch (_) {}
              const apiErr = payload && payload.error ? payload.error : null;
              const err = new Error((apiErr && apiErr.message) || `Request failed (${res.status}).`);
              err.name = 'HttpError';
              err.status = res.status;
              err.code = (apiErr && apiErr.code) || `http_${res.status}`;
              err.retryable = apiErr && typeof apiErr.retryable === 'boolean' ? apiErr.retryable : (res.status === 408 || res.status === 425 || res.status === 429 || res.status >= 500);
              err.body = payload;
              err.retryAfter = res.headers?.get?.('Retry-After') || null;
              throw err;
            }
            const mode = opts.responseType || 'auto';
            let data = null;
            if (mode === 'blob') data = await res.blob();
            else if (mode === 'text') data = await res.text();
            else {
              const text = await res.text();
              if (!text) data = null;
              else if (mode === 'json' || /json/i.test(res.headers?.get?.('content-type') || '') || /^[\[{]/.test(text.trim())) {
                try { data = JSON.parse(text); } catch (_) { data = text; }
              } else data = text;
            }
            const etag = res.headers?.get?.('ETag') || '';
            const lastModified = res.headers?.get?.('Last-Modified') || '';
            if (cacheable) {
              store.set(key, { body: data, etag, lastModified, ttl, status: res.status });
            }
            return { ok: true, status: res.status, data, fromCache: false, stale: false, etag, cachedAt: Date.now() };
          } catch (error) {
            if (timedOut) throw makeTimeoutError(timeoutMs);
            if (external && external.aborted) { const a = makeAbortError(); a.retryable = false; throw a; }
            if (error && error.name === 'AbortError') { error.retryable = false; throw error; }
            if (error && error.name === 'TypeError' && !error.status) { error.retryable = true; error.code = 'network'; }
            throw error;
          } finally {
            if (timer) clearTimeout(timer);
            if (external) external.removeEventListener?.('abort', onExternalAbort);
          }
        }, {
          retries: isGet || opts.retryUnsafe ? retries : 0,
          baseMs: baseDelay,
          maxMs: retryMaxMs,
          sleep,
          random,
        });
      } finally {
        releaseSlot();
      }
    };

    const coalesce = isGet && opts.coalesce !== false && !force;
    let promise;
    if (coalesce) {
      promise = coalescer.run(`${method} ${url}`, run);
    } else {
      promise = run();
    }

    try {
      return await promise;
    } catch (error) {
      // Stale-if-error / offline fallback for GETs.
      if (cacheable && cached) {
        emitNet('orbit:net:stale', { key, error: error && (error.code || error.message) });
        return { ok: true, status: cached.status || 200, data: cached.body, fromCache: true, stale: true, etag: cached.etag || '', cachedAt: cached.ts };
      }
      throw error;
    }
  }

  return {
    request,
    get(path, opts) { return request(path, { ...opts, method: 'GET' }); },
    post(path, body, opts) { return request(path, { ...opts, method: 'POST', body }); },
    put(path, body, opts) { return request(path, { ...opts, method: 'PUT', body }); },
    patch(path, body, opts) { return request(path, { ...opts, method: 'PATCH', body }); },
    delete(path, opts) { return request(path, { ...opts, method: 'DELETE' }); },
    cache: store,
    clearCache() { store.clear(); },
    stats() { return { cache: store.stats(), active, waiting: waiters.length, inflight: coalescer.size }; },
    preload(path, opts) { return request(path, { ...opts, coalesce: true }).catch(() => null); },
  };
}

/* ------------------------------------------------------------------ */
/* Offline mutation queue                                              */
/* ------------------------------------------------------------------ */

/**
 * Persisted FIFO queue for mutations made while offline.
 * @param {object} [opts]
 * @param {Storage|false} [opts.storage]
 * @param {string} [opts.key='orbit-offline-queue']
 * @param {number} [opts.max=50]
 * @param {(item: object) => Promise<any>} opts.send
 * @param {boolean} [opts.autoFlush=true]
 * @param {object} [opts.onEvent] optional event hook ({type, detail})
 */
export function createOfflineQueue({
  storage = defaultStorage(),
  key = 'orbit-offline-queue',
  max = 50,
  send,
  autoFlush = true,
  onEvent,
} = {}) {
  const store = storage === false ? createMemoryStorage() : storage;
  let flushing = false;
  let lastError = null;

  const read = () => {
    try {
      const raw = store.getItem(key);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  };
  const write = (list) => {
    try { store.setItem(key, JSON.stringify(list)); } catch (_) {}
  };
  const fire = (type, detail) => {
    try { onEvent?.(type, detail); } catch (_) {}
    emitNet(type, detail);
  };

  const queue = {
    key,
    list() { return read(); },
    size() { return read().length; },
    /** Add a mutation; returns its generated id. Oldest items are dropped past `max`. */
    enqueue(item) {
      const list = read();
      const entry = {
        id: item.id || `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        method: (item.method || 'POST').toUpperCase(),
        url: item.url || item.path || '',
        headers: item.headers || {},
        body: item.body === undefined ? null : item.body,
        createdAt: Date.now(),
        attempts: 0,
        ...item,
      };
      list.push(entry);
      while (list.length > max) list.shift();
      write(list);
      fire('orbit:net:offline-queued', { id: entry.id, queueSize: list.length });
      return entry.id;
    },
    remove(id) {
      const list = read().filter((x) => x.id !== id);
      write(list);
      return list.length;
    },
    clear() { write([]); },
    /**
     * Send queued items in order. Stops at the first network failure and
     * keeps the remaining items for the next `online` event.
     */
    async flush() {
      if (flushing) return { sent: 0, remaining: read().length, busy: true };
      if (typeof send !== 'function') return { sent: 0, remaining: read().length };
      flushing = true;
      let sent = 0;
      try {
        let list = read();
        fire('orbit:net:flush-start', { queueSize: list.length });
        while (list.length) {
          const item = list[0];
          try {
            await send(item);
          } catch (error) {
            lastError = error;
            item.attempts = (item.attempts || 0) + 1;
            list[0] = item;
            write(list);
            fire('orbit:net:flush-fail', { id: item.id, error: error && (error.code || error.message), remaining: list.length });
            break;
          }
          sent += 1;
          list = list.slice(1);
          write(list);
          fire('orbit:net:flush-item', { id: item.id, remaining: list.length });
        }
        fire('orbit:net:flush-done', { sent, remaining: list.length });
        return { sent, remaining: list.length, error: lastError };
      } finally {
        flushing = false;
      }
    },
    get flushing() { return flushing; },
    destroy() {
      if (typeof window !== 'undefined' && onlineHandler) window.removeEventListener('online', onlineHandler);
      onlineHandler = null;
    },
  };

  let onlineHandler = null;
  if (autoFlush && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    onlineHandler = () => {
      fire('orbit:net:online', { queueSize: read().length });
      queue.flush();
    };
    window.addEventListener('online', onlineHandler);
  }
  return queue;
}
