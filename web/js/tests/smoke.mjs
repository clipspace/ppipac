#!/usr/bin/env node
/**
 * web/js/tests/smoke.mjs — dependency-free Node smoke test for the Orbit engine.
 *
 *   node web/js/tests/smoke.mjs      (or: cd web/js && npm test)
 *
 * Verifies:
 *   - every module under core/, gestures/, components/ is reachable from orbit.js
 *   - orbit.js links cleanly and exposes its documented API
 *   - all components + gestures register through the registry
 *   - motion tokens match the Orbit spec (d1 90 → d5 420, detent 280, exit 180)
 *   - spring()/tween() integrate to their target, cancel cleanly, and jump
 *     instantly under reduced motion
 *   - registry.attachNow/detachNow is idempotent (attach twice → same object)
 *   - no module touches the network or imports third-party code
 *
 * No browser/DOM is required: the checks stop at pure logic + registry wiring.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// --- minimal rAF polyfill so spring/tween can be exercised in Node ---------
if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 8);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}
if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.bubbles = !!init.bubbles; }
  };
}

let passed = 0;
const failures = [];
function check(name, cond, info = '') {
  if (cond) { passed += 1; return; }
  failures.push(`${name}${info ? ` — ${info}` : ''}`);
  console.error(`FAIL  ${name}${info ? ` — ${info}` : ''}`);
}
function eq(name, actual, expected) {
  check(name, Object.is(actual, expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function approx(name, actual, expected, tolerance = 0.05) {
  check(name, Math.abs(actual - expected) <= tolerance, `expected ${expected} ± ${tolerance}, got ${actual}`);
}

// --- 1. static module inventory -------------------------------------------
const allModules = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p);
    else if (entry.endsWith('.js')) allModules.push(relative(root, p).replace(/\\/g, '/'));
  }
})(join(root, 'core'));
for (const sub of ['gestures', 'components']) {
  (function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (entry.endsWith('.js')) allModules.push(relative(root, p).replace(/\\/g, '/'));
    }
  })(join(root, sub));
}
check('module tree has core, gestures, components', allModules.length >= 25, `${allModules.length} modules`);

const reachable = new Set();
(function walkImports(rel, fromDir) {
  const abs = normalize(join(fromDir, rel));
  const relFromRoot = relative(root, abs).replace(/\\/g, '/');
  if (reachable.has(relFromRoot)) return;
  reachable.add(relFromRoot);
  const raw = readFileSync(abs, 'utf8');
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const re = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) walkImports(m[1], dirname(abs));
})('orbit.js', root);

const unreachable = allModules.filter((m) => !reachable.has(m));
check('every module is reachable from orbit.js', unreachable.length === 0, unreachable.join(', '));

for (const rel of allModules) {
  const src = readFileSync(join(root, rel), 'utf8');
  check(`${rel}: no network calls`, !/\bfetch\s*\(|XMLHttpRequest|WebSocket\s*\(/.test(src));
  check(`${rel}: no third-party imports`, !/from\s+['"](?!\.)/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
}

// --- 2. link the barrel ----------------------------------------------------
const orbit = await import('../orbit.js');
const expectedExports = [
  'initApp', 'init', 'destroy', 'observe', 'registry',
  'MOTION', 'EASING', 'SPRING_PRESETS', 'spring', 'tween', 'animate',
  'haptic', 'setHapticsEnabled', 'isHapticsEnabled', 'HAPTIC_PATTERNS',
  'prefersReducedMotion', 'setReducedMotion', 'onReducedMotionChange', 'motionDuration',
  'createFocusTrap', 'lockScroll', 'unlockScroll',
  'flip', 'flipLayout', 'heroEnter', 'heroExit',
  'openSheet', 'createSheet', 'openMenu', 'openReactionTray', 'REACTIONS',
  'toast', 'dismissToast', 'openPicker', 'openLightbox', 'openStoryViewer',
  'openLocationPicker',
  'icon', 'iconNames', 'gestures', 'components',
];
for (const name of expectedExports) check(`orbit.js exports ${name}`, typeof orbit[name] !== 'undefined');

// --- 3. motion tokens match the Orbit spec --------------------------------
eq('d1 tick', orbit.MOTION.d1, 90);
eq('d2 fast', orbit.MOTION.d2, 160);
eq('d3 base', orbit.MOTION.d3, 220);
eq('d4 slow', orbit.MOTION.d4, 320);
eq('d5 hero', orbit.MOTION.d5, 420);
eq('detent', orbit.MOTION.detent, 280);
eq('exit', orbit.MOTION.exit, 180);
check('standard easing curve', orbit.EASING.standard.includes('0.2') || orbit.EASING.standard.includes('.2'));
check('exit easing curve', orbit.EASING.exit.includes('0.4') || orbit.EASING.exit.includes('.4'));
check('spring presets include snappy + soft', !!orbit.SPRING_PRESETS.snappy && !!orbit.SPRING_PRESETS.soft);
check('haptic patterns light/medium/confirm', orbit.HAPTIC_PATTERNS.light === 8 && orbit.HAPTIC_PATTERNS.medium === 14 && orbit.HAPTIC_PATTERNS.confirm === 20);

// reduced motion helpers (DOM-bound override is exercised in lab.html)
check('motionDuration(320) > 0 without DOM', orbit.motionDuration(320) > 0);
check('prefersReducedMotion() is boolean in Node', orbit.prefersReducedMotion() === false);

// --- 4. spring + tween physics --------------------------------------------
let lastSpring = 0;
const sp = await orbit.spring({ from: 0, to: 100, stiffness: 700, damping: 0.9, onUpdate: (v) => { lastSpring = v; } }).promise;
approx('spring lands on target', sp, 100, 0.001);
approx('spring last onUpdate value', lastSpring, 100, 0.001);

const spReduced = await orbit.spring({ from: 0, to: 42, reducedMotion: true }).promise;
eq('spring jumps under reduced motion', spReduced, 42);

const cancelling = orbit.spring({ from: 0, to: 500, stiffness: 120, damping: 0.8 });
cancelling.cancel();
const cancelledValue = await cancelling.promise;
check('spring cancel resolves early', Number.isFinite(cancelledValue) && cancelledValue < 500, String(cancelledValue));

const tw = await orbit.tween({ from: 0, to: 1, duration: 30, easing: orbit.EASING.standard }).promise;
eq('tween completes at target', tw, 1);
const twReduced = await orbit.tween({ from: 0, to: 1, duration: 500, reducedMotion: true }).promise;
eq('tween jumps under reduced motion', twReduced, 1);

// --- 5. registry wiring ----------------------------------------------------
const components = orbit.registry.getRegistered('component');
const gestures = orbit.registry.getRegistered('gesture');
const expectedComponents = [
  'sheet', 'menu', 'toast', 'picker', 'lightbox', 'story-viewer', 'voice-recorder',
  'location-picker', 'upload-queue', 'gallery-multiselect', 'thread-panel', 'shortcuts',
  'command-palette', 'autocomplete', 'resizable-panes',
];
const expectedGestures = [
  'horizontal-swipe', 'swipe-reply', 'long-press', 'drag-sheet',
  'pinch-zoom', 'reels-snap', 'multi-select', 'drag-reorder',
];
for (const name of expectedComponents) check(`component registered: ${name}`, components.includes(name));
for (const name of expectedGestures) check(`gesture registered: ${name}`, gestures.includes(name));
check('no unexpected registrations', components.length === expectedComponents.length && gestures.length === expectedGestures.length, `components=${components.length}, gestures=${gestures.length}`);

// init() on empty/missing markup must be safe
eq('init(null) is safe', orbit.init(null), 0);
eq('destroy(null) is safe', orbit.destroy(null), 0);

// makeAttachable / attachNow idempotency with a fake element
const fake = { nodeType: 1, dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute() { return null; }, hasAttribute() { return false; }, querySelector() { return null; }, querySelectorAll() { return []; }, append() {}, contains() { return false; } };
const a1 = orbit.attachNow(fake, 'component', 'toast');
const a2 = orbit.attachNow(fake, 'component', 'toast');
check('attachNow is idempotent', a1 === a2 && a1 && typeof a1.destroy === 'function');
orbit.detachNow(fake, 'component', 'toast');

// icons (icon() needs a DOM; names are static)
check('icon() is exported', typeof orbit.icon === 'function');
check('iconNames() lists icons', orbit.iconNames().length >= 20);

// --- 6. data saver + policy ------------------------------------------------
for (const name of [
  'isDataSaver', 'connectionInfo', 'setDataSaver', 'toggleDataSaver', 'cycleDataSaver', 'dataSaverPolicy',
  'createNetClient', 'createCacheStore', 'createOfflineQueue', 'debounceAsync', 'retryWithBackoff',
  'compactJSON', 'initLazy', 'createLazyList', 'createMediaPool', 'compressImage', 'uploadCompressionPlan',
  'dataSaver', 'lazy', 'net', 'imageOptimize', 'destroyApp',
]) check(`orbit.js exports ${name}`, typeof orbit[name] !== 'undefined');

const memStore = (() => {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => Array.from(m.keys())[i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
  };
})();
const hadLocalStorage = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
if (!hadLocalStorage) {
  try { Object.defineProperty(globalThis, 'localStorage', { value: memStore, configurable: true, writable: true }); } catch (_) {}
}

try { orbit.setDataSaver('auto'); } catch (_) {}
const savedConstraint = orbit.setDataSaver(true);
check('setDataSaver(true) enables data saver', savedConstraint.enabled === true);
check('isDataSaver reflects manual override', orbit.isDataSaver() === true);
const persisted = globalThis.localStorage ? globalThis.localStorage.getItem('orbit-data-saver') : 'on';
check('override persisted under orbit-data-saver', persisted === 'on');
const policyOn = orbit.dataSaverPolicy();
check('policy: light animations in data saver', policyOn.lightAnimations === true && policyOn.animations === 'light');
check('policy: backdrop blur off', policyOn.backdropBlur === false);
check('policy: autoplay + preload off', policyOn.autoplayMedia === false && policyOn.preloadMedia === false);
check('policy: reduced concurrency', policyOn.maxConcurrentUploads === 1 && policyOn.maxConcurrentRequests === 2);
check('policy: smaller list batches', policyOn.listBatchSize === 6);
check('policy: fewer retries + longer timeout', policyOn.maxRetries === 1 && policyOn.requestTimeoutMs >= 15000);
check('policy: longer cache TTL', policyOn.cacheTtlMs > 300000);
check('policy: smaller uploads', policyOn.uploadMaxWidth === 720 && policyOn.uploadQuality === 0.5);
check('pickQuality uses low variant in data saver', orbit.pickQuality('hi.webp', 'lo.webp') === 'lo.webp');

const toggledOff = orbit.toggleDataSaver();
check('toggleDataSaver flips to off', toggledOff.enabled === false && toggledOff.mode === 'off');
check('pickQuality uses high variant when off', orbit.pickQuality('hi.webp', 'lo.webp') === 'hi.webp');
const policyOff = orbit.dataSaverPolicy();
check('policy off: full animations + autoplay', policyOff.animations === 'full' && policyOff.autoplayMedia === true && policyOff.backdropBlur === true);
check('policy off: standard upload', policyOff.uploadMaxWidth === 1280 && policyOff.uploadQuality === 0.75);
check('policy off: 3 concurrent uploads', policyOff.maxConcurrentUploads === 3);
const cycled = orbit.cycleDataSaver(); // off → auto
check('cycleDataSaver(off) → auto', cycled.mode === 'auto');
orbit.setDataSaver('auto');
try { globalThis.localStorage?.removeItem('orbit-data-saver'); } catch (_) {}
check('orbit:datasaver event name is documented', typeof orbit.dataSaver.onDataSaverChange === 'function');

// lazy batch math
const batchItems = Array.from({ length: 20 }, (_, i) => i);
const b1 = orbit.nextLazyBatch(batchItems, 0, 10, false);
check('lazy batch full size normally', b1.items.length === 10 && !b1.done);
const b2 = orbit.nextLazyBatch(batchItems, 0, 10, true);
check('lazy batch halved in data saver', b2.items.length === 5);
const b3 = orbit.nextLazyBatch(batchItems, 18, 10, false);
check('lazy batch marks done at end', b3.items.length === 2 && b3.done === true);
check('no DOM helpers are safe in Node', (() => {
  try {
    orbit.initLazy(null); orbit.createLazyList(null, {}); orbit.createMediaPool(null);
    return true;
  } catch (_) { return false; }
})());

// image compression plan + passthrough
const planSaver = orbit.uploadCompressionPlan({ enabled: true });
const planFull = orbit.uploadCompressionPlan({ enabled: false });
check('upload plan saver 720px q0.5', planSaver.maxWidth === 720 && planSaver.quality === 0.5 && planSaver.dataSaver === true);
check('upload plan normal 1280px q0.75', planFull.maxWidth === 1280 && planFull.quality === 0.75);
check('formatBytes', orbit.formatBytes(1840000) === '1.8 MB' && orbit.formatBytes(2048) === '2 KB');
const nonImage = await orbit.compressImage({ size: 100, type: 'text/plain', name: 'a.txt' });
check('compressImage passes non-images through', nonImage.skipped === true && nonImage.ratio === 1 && nonImage.reason === 'not-image');
check('canCompressImages is false in Node', orbit.canCompressImages() === false);

// --- 7. net.js: cache, coalescing, ETag, retry, timeout, offline queue ------
orbit.setDataSaver(false);
check('compactJSON removes whitespace', orbit.compactJSON({ a: 1, b: [1, 2] }) === '{"a":1,"b":[1,2]}');
check('queryString skips empty values', orbit.queryString({ a: 1, b: '', c: null, d: 'x y' }) === '?a=1&d=x%20y');

const cacheStore = orbit.createCacheStore({ storage: memStore, namespace: 'test.cache:', maxEntries: 3 });
cacheStore.set('k1', { body: { v: 1 }, etag: 'e1', ttl: 60000 });
check('cache store returns fresh entry', cacheStore.getFresh('k1').body.v === 1 && cacheStore.getFresh('k1').etag === 'e1');
cacheStore.set('k2', { body: { v: 2 }, ttl: 1 });
await new Promise((r) => setTimeout(r, 15));
check('cache store expires stale entry', cacheStore.getFresh('k2') === null);
check('cache store persists to storage', memStore.getItem('test.cache:k1') !== null);
cacheStore.touch('k1');
check('cache touch refreshes timestamp', Date.now() - cacheStore.get('k1').ts < 50);
cacheStore.set('k3', { body: 3 }); cacheStore.set('k4', { body: 4 });
check('cache store evicts past maxEntries', cacheStore.keys().length <= 3);
cacheStore.clear();
check('cache clear empties keys', cacheStore.keys().length === 0);

// coalescing + fresh cache hit
let netCalls = 0;
let lastInit = null;
const fakeFetchOk = async (url, init) => {
  netCalls += 1;
  lastInit = init;
  await new Promise((r) => setTimeout(r, 12));
  return {
    status: 200, ok: true,
    headers: { get: (h) => (h === 'ETag' ? '"v1"' : h === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify({ url, ok: true }),
  };
};
const netClient = orbit.createNetClient({
  baseUrl: 'https://api.test', fetchImpl: fakeFetchOk, storage: false,
  getPolicy: () => ({ enabled: false, requestTimeoutMs: 500, maxRetries: 2, retryBaseMs: 1, cacheTtlMs: 60000, maxConcurrentRequests: 6 }),
  sleep: () => Promise.resolve(), random: () => 0.5,
});
const [n1, n2, n3] = await Promise.all([netClient.get('/feed'), netClient.get('/feed'), netClient.get('/feed')]);
check('parallel identical GETs coalesce into 1 fetch', netCalls === 1, `calls=${netCalls}`);
check('coalesced results share payload', n1.data.url === 'https://api.test/feed' && n2.data.ok && n3.data.ok);
check('JSON body encoded compactly for POST', await (async () => {
  netClient.post('/echo', { a: 1, b: 'x' });
  await new Promise((r) => setTimeout(r, 5));
  return lastInit.body === '{"a":1,"b":"x"}' && lastInit.method === 'POST';
})());
    const callsBeforeCache = netCalls;
const cachedRes = await netClient.get('/feed');
check('second GET served from cache', netCalls === callsBeforeCache && cachedRes.fromCache === true);
await netClient.request('/feed', { cacheMode: 'reload' });
check('reload sends If-None-Match with stored ETag', lastInit.headers['If-None-Match'] === '"v1"');

// ETag 304 revalidation
const etagSeen = [];
let etagCalls = 0;
const etagClient = orbit.createNetClient({
  baseUrl: 'https://api.test',
  storage: false,
  fetchImpl: async (url, init) => {
    etagCalls += 1;
    if (init.headers['If-None-Match']) { etagSeen.push(init.headers['If-None-Match']); return { status: 304, ok: false, headers: { get: () => null } }; }
    return { status: 200, ok: true, headers: { get: (h) => (h === 'ETag' ? '"abc"' : null) }, text: async () => '{"items":[1]}' };
  },
  getPolicy: () => ({ enabled: false, requestTimeoutMs: 500, maxRetries: 0, cacheTtlMs: 0, maxConcurrentRequests: 6 }),
  sleep: () => Promise.resolve(),
});
const first = await etagClient.get('/list');
check('first ETag GET fills cache', first.fromCache === false && etagCalls === 1);
const second = await etagClient.get('/list');
check('expired cache revalidates with 304', second.revalidated === true && second.data.items[0] === 1 && etagSeen[0] === '"abc"');
check('304 revalidation uses 2 total fetches', etagCalls === 2);

// stale-if-error fallback
const staleClient = orbit.createNetClient({
  baseUrl: 'https://api.test', storage: false,
  fetchImpl: async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => '{"cached":true}' }),
  getPolicy: () => ({ enabled: false, requestTimeoutMs: 200, maxRetries: 0, cacheTtlMs: 0, maxConcurrentRequests: 6 }),
  sleep: () => Promise.resolve(),
});
await staleClient.get('/offlineable');
const staleRes = await staleClient.get('/offlineable').catch((e) => e);
// the same fetchImpl still succeeds; swap to a failing one for the fallback check
const staleClient2 = orbit.createNetClient({
  baseUrl: 'https://api.test', storage: false,
  fetchImpl: (() => { let firstCall = true; return async () => { if (firstCall) { firstCall = false; return { status: 200, ok: true, headers: { get: () => null }, text: async () => '{"cached":true}' }; } const e = new Error('offline'); e.retryable = true; throw e; }; })(),
  getPolicy: () => ({ enabled: false, requestTimeoutMs: 200, maxRetries: 0, cacheTtlMs: 0, maxConcurrentRequests: 6 }),
  sleep: () => Promise.resolve(),
});
await staleClient2.get('/x');
const staleFallback = await staleClient2.get('/x');
check('network failure falls back to stale cache', staleFallback.fromCache === true && staleFallback.stale === true && staleFallback.data.cached === true);
void staleRes;

// retry with backoff (injectable sleep)
const retryDelays = [];
let retryCount = 0;
const retryClient = orbit.createNetClient({
  baseUrl: 'https://api.test', storage: false, cache: false,
  fetchImpl: async () => {
    retryCount += 1;
    if (retryCount < 3) { const e = new Error('flaky'); e.retryable = true; throw e; }
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => '{"ok":true}' };
  },
  getPolicy: () => ({ enabled: false, requestTimeoutMs: 200, maxRetries: 2, retryBaseMs: 10, maxConcurrentRequests: 6 }),
  sleep: (ms) => { retryDelays.push(ms); return Promise.resolve(); },
  random: () => 0.5,
});
const retried = await retryClient.get('/flaky');
check('retryWithBackoff succeeds after 2 failures', retried.data.ok === true && retryCount === 3);
check('backoff delays grow', retryDelays.length === 2 && retryDelays[1] > retryDelays[0], retryDelays.join(','));
const retryCheck = await orbit.retryWithBackoff(async () => { throw Object.assign(new Error('nope'), { retryable: false }); }, { retries: 3, sleep: () => Promise.resolve() }).catch((e) => e);
check('non-retryable errors are not retried', retryCheck && retryCheck.message === 'nope');
let retryCalls = 0;
await orbit.retryWithBackoff(async () => { retryCalls += 1; if (retryCalls < 2) throw Object.assign(new Error('x'), { retryable: true }); return 'ok'; }, { retries: 2, baseMs: 1, sleep: () => Promise.resolve(), random: () => 0.5 });
check('retryWithBackoff standalone works', retryCalls === 2);

// timeout via AbortController
const timeoutClient = orbit.createNetClient({
  baseUrl: 'https://api.test', storage: false, cache: false,
  fetchImpl: (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
  }),
  getPolicy: () => ({ enabled: false, requestTimeoutMs: 20, maxRetries: 0, maxConcurrentRequests: 6 }),
  sleep: () => Promise.resolve(),
});
const timeoutErr = await timeoutClient.get('/slow').catch((e) => e);
check('timeout aborts with TimeoutError', timeoutErr && timeoutErr.code === 'timeout' && timeoutErr.isTimeout === true);

// debounceAsync (latest wins)
let debounceCalls = 0;
let debounceArg = null;
const debounced = orbit.debounceAsync(async (v) => { debounceCalls += 1; debounceArg = v; return v * 2; }, 8);
const p1 = debounced(1);
const p2 = debounced(2);
const p3 = debounced(3);
const p1Result = await p1;
const p2Result = await p2;
const dres = await p3;
check('debounceAsync collapses rapid calls to the latest', debounceArg === 3 && debounceCalls === 1 && dres === 6);
check('superseded debounce promises resolve undefined', p1Result === undefined && p2Result === undefined);
check('debounceAsync resolves with policy-driven delay', (() => { const d = orbit.debounceAsync(() => {}, () => 123); const ok = d.delay === 123; d.cancel(); return ok; })());

// offline queue
const queueStorage = orbit.createMemoryStorage();
const sent = [];
let failNext = true;
const events = [];
const queue = orbit.createOfflineQueue({
  storage: queueStorage, send: async (item) => {
    if (failNext) { failNext = false; throw Object.assign(new Error('offline'), { code: 'network' }); }
    sent.push(item.id);
  },
  onEvent: (type, detail) => events.push([type, detail]),
  autoFlush: false,
});
const q1 = queue.enqueue({ method: 'POST', url: 'https://api.test/messages', body: { text: 'hi' } });
const q2 = queue.enqueue({ method: 'PATCH', url: 'https://api.test/messages/2', body: { text: 'edit' } });
check('offline queue persists items', queue.size() === 2 && queueStorage.getItem('orbit-offline-queue') !== null);
const f1 = await queue.flush();
check('offline flush stops at first failure', f1.sent === 0 && f1.remaining === 2 && sent.length === 0);
check('offline queue keeps attempts count', queue.list()[0].attempts === 1);
const f2 = await queue.flush();
check('offline flush sends everything when online', f2.sent === 2 && f2.remaining === 0 && sent[0] === q1 && sent[1] === q2);
check('offline queue emits events', events.some(([t]) => t === 'orbit:net:offline-queued') && events.some(([t]) => t === 'orbit:net:flush-fail') && events.some(([t]) => t === 'orbit:net:flush-done'));
const q3 = queue.enqueue({ method: 'POST', url: 'https://api.test/x', body: {} });
check('offline queue remove/clear', queue.remove(q3) === 0 && queue.size() === 0);

// --- 8. api.js adapter: cache + ETag + coalescing + timeout + offline -------
await import('../api.js');
const OrbitAPI = globalThis.OrbitAPI;
check('api.js exposes OrbitAPI', !!OrbitAPI && typeof OrbitAPI.createHttpAdapter === 'function');
const apiMem = orbit.createMemoryStorage();
let apiCalls = 0;
let apiEtag = null;
const apiFetch = async (url, init) => {
  apiCalls += 1;
  if (init.headers['If-None-Match']) { apiEtag = init.headers['If-None-Match']; return { status: 304, ok: false, headers: { get: () => null } }; }
  await new Promise((r) => setTimeout(r, 8));
  return { status: 200, ok: true, headers: { get: (h) => (h === 'ETag' ? '"api-v1"' : null) }, text: async () => JSON.stringify({ items: [{ id: 'x' }], nextCursor: null }) };
};
const httpApi = OrbitAPI.createHttpAdapter({
  baseUrl: 'https://api.test/api/v1',
  fetchImpl: apiFetch,
  tokens: { get: () => ({ access: 't' }), set() {}, clear() {} },
  cache: { storage: apiMem, ttlMs: 60000 },
  sleep: () => Promise.resolve(), random: () => 0.5,
});
const [fa, fb, fc] = await Promise.all([httpApi.getFeed(), httpApi.getFeed(), httpApi.getFeed()]);
check('api.js coalesces parallel GETs', apiCalls === 1 && fa.items[0].id === 'x' && fb.items[0].id === fc.items[0].id);
const beforeCache = apiCalls;
await httpApi.getFeed();
check('api.js serves fresh cache without fetch', apiCalls === beforeCache);
const revalidated = await httpApi.request('GET', '/feed', { force: true });
check('api.js revalidates with ETag / 304', apiCalls === beforeCache + 1 && apiEtag === '"api-v1"' && revalidated.items[0].id === 'x');
check('api.js cacheStats', httpApi.cacheStats().entries >= 1);
httpApi.clearCache();
check('api.js clearCache empties entries', httpApi.cacheStats().entries === 0);

let apiRetryCalls = 0;
const retryApi = OrbitAPI.createHttpAdapter({
  baseUrl: 'https://api.test/api/v1', cache: false, sleep: () => Promise.resolve(), random: () => 0.5, retries: 2,
  fetchImpl: async () => {
    apiRetryCalls += 1;
    if (apiRetryCalls < 3) throw new TypeError('network down');
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => '{"ok":true}' };
  },
});
check('api.js retries retryable GET failures', (await retryApi.getMe()).ok === true && apiRetryCalls === 3);

const timeoutApi = OrbitAPI.createHttpAdapter({
  baseUrl: 'https://api.test/api/v1', cache: false, timeoutMs: 20, retries: 0, sleep: () => Promise.resolve(),
  fetchImpl: (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
  }),
});
const apiTimeoutErr = await timeoutApi.getMe().catch((e) => e);
check('api.js timeout produces ApiError code=timeout', apiTimeoutErr && apiTimeoutErr.code === 'timeout' && apiTimeoutErr.isTimeout === true);

const offlineApi = OrbitAPI.createHttpAdapter({
  baseUrl: 'https://api.test/api/v1', fetchImpl: apiFetch, cache: { storage: apiMem }, queueOffline: true,
  isOnline: () => false, tokens: { get: () => ({ access: 't' }), set() {}, clear() {} },
});
const queued = await offlineApi.sendMessage('chat-1', { clientId: 'c-1', body: 'queued over a tunnel' });
check('api.js queues mutations while offline', queued.queued === true && !!queued.id && offlineApi.offlineQueue.size() === 1);
offlineApi.clearCache();

// --- summary ---------------------------------------------------------------
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed, ${passed} passed.`);
  process.exit(1);
}
console.log(`Orbit engine smoke: ${passed} checks passed (${allModules.length} modules, ${components.length} components, ${gestures.length} gestures).`);
