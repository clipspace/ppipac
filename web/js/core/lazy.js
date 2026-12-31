/**
 * core/lazy.js — lazy media, data-saver downgrades, media pools, lazy lists
 * and deferred tasks for slow connections.
 *
 *   initLazy(root, opts)            loads [data-src] / [data-srcset] / [data-bg] images
 *                                   when they approach the viewport (IntersectionObserver).
 *                                   Data saver: loads `data-src-low` / `data-low` first and
 *                                   upgrades to the full asset on tap (or when data saver
 *                                   is turned off). Emits orbit:lazy:load / :upgrade.
 *   upgradeLazyElement(el)          force the full-resolution source for one element
 *   createMediaPool(root, opts)     pauses offscreen/background <video data-autoplay>, disables
 *                                   autoplay + preload in data saver, pauses on page hide
 *   createLazyList(container, opts) appends long lists in batches as a sentinel scrolls
 *                                   into view (smaller batches in data saver)
 *   createObjectURL(blob) / revokeObjectURL / revokeAllObjectURLs   tracked blob URLs
 *   deferTask(fn, opts)             requestIdleCallback wrapper (non-critical work)
 *   loadOptionalModule(importer)    dynamic import skipped under data saver (pass force:true)
 *
 * Markup:
 *   <img data-src="hi.webp" data-src-low="lo.webp" alt="…" width="640" height="480">
 *   <div data-bg="hi.webp" data-bg-low="lo.webp"></div>   (CSS background)
 * In data saver, low-res loads immediately; a tap upgrades it to `data-src`/`data-bg`
 * unless `data-upgrade-on-tap="false"`.
 */

import { isDataSaver, dataSaverPolicy, onDataSaverChange } from './data-saver.js';
import { prefersReducedMotion } from './reduced-motion.js';
import { emit } from './dom.js';

/* ------------------------------------------------------------------ */
/* Blob URL registry (prevents leaks)                                  */
/* ------------------------------------------------------------------ */

const _objectUrls = new Set();

/** Create an object URL and remember it so it can be revoked later. */
export function createObjectURL(blob) {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
  const url = URL.createObjectURL(blob);
  _objectUrls.add(url);
  return url;
}

/** Revoke a single tracked object URL. */
export function revokeObjectURL(url) {
  if (!url) return;
  _objectUrls.delete(url);
  try { URL.revokeObjectURL(url); } catch (_) {}
}

/** Revoke every tracked object URL (call on teardown / route change). */
export function revokeAllObjectURLs() {
  _objectUrls.forEach((url) => { try { URL.revokeObjectURL(url); } catch (_) {} });
  _objectUrls.clear();
}

export function trackedObjectURLCount() {
  return _objectUrls.size;
}

/* ------------------------------------------------------------------ */
/* Lazy loading                                                        */
/* ------------------------------------------------------------------ */

function _resolveSources(el) {
  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  const isBg = el.hasAttribute('data-bg') || el.hasAttribute('data-bg-low');
  const high = el.getAttribute('data-src') || el.getAttribute('data-srcset') || el.getAttribute('data-bg') || '';
  const low = el.getAttribute('data-src-low') || el.getAttribute('data-low') || el.getAttribute('data-bg-low') || '';
  const placeholder = el.getAttribute('data-placeholder') || '';
  return { tag, isBg, high, low, placeholder, srcset: el.getAttribute('data-srcset') || '' };
}

function _applySource(el, src, { low = false, useSrcset = false } = {}) {
  if (!src) return;
  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  if (tag === 'img' || tag === 'source') {
    if (useSrcset) el.setAttribute('srcset', src);
    else el.setAttribute('src', src);
    if (tag === 'img') {
      if (!el.hasAttribute('decoding')) el.setAttribute('decoding', 'async');
      if (!el.hasAttribute('loading')) el.setAttribute('loading', 'lazy');
      el.setAttribute('fetchpriority', low ? 'low' : 'auto');
    }
  } else {
    el.style.backgroundImage = `url("${String(src).replace(/"/g, '\\"')}")`;
  }
  el.classList.toggle('is-low', !!low);
  el.classList.toggle('is-loaded', !low);
}

/**
 * Load one lazy element immediately (skips waiting for the observer).
 * @param {Element} el
 * @param {object} [opts]
 * @param {boolean} [opts.dataSaver] defaults to live data-saver state
 * @returns {{src:string, low:boolean, deferred:string}}
 */
export function loadLazyElement(el, { dataSaver = isDataSaver() } = {}) {
  if (!el || el.nodeType !== 1) return null;
  const prev = el.dataset ? el.__orbitLazy : null;
  if (prev && prev.loading) return prev;
  const info = _resolveSources(el);
  if (!info.high && !info.low) return null;
  const wantLow = !!dataSaver && !!info.low && info.low !== info.high && info.high;
  const chosen = wantLow ? info.low : (info.high || info.low);
  const deferred = wantLow ? info.high : '';
  _applySource(el, chosen, { low: wantLow, useSrcset: !info.isBg && info.srcset && chosen === info.srcset });
  if (el.style && info.placeholder) el.style.backgroundColor = info.placeholder;
  const state = { loading: true, src: chosen, low: wantLow, deferred, loadedAt: Date.now(), retries: 0 };
  el.__orbitLazy = state;
  el.dataset.lazyState = wantLow ? 'low' : 'loaded';
  el.removeAttribute('data-src');
  el.removeAttribute('data-bg');
  if (wantLow) el.dataset.deferredSrc = deferred;
  emit(el, 'orbit:lazy:load', { src: chosen, low: wantLow, deferred });
  if (wantLow && el.getAttribute('data-upgrade-on-tap') !== 'false' && !el.__orbitLazyUpgrade) {
    el.__orbitLazyUpgrade = true;
    el.classList.add('is-upgradeable');
    el.addEventListener('click', () => upgradeLazyElement(el), { once: true });
  }
  return state;
}

/**
 * Swap a data-saver low-res element to its full-resolution source.
 * @param {Element} el
 * @param {object} [opts]
 * @param {boolean} [opts.force=true] upgrade even without a deferred source marker
 */
export function upgradeLazyElement(el, { force = true } = {}) {
  if (!el || el.nodeType !== 1) return false;
  const state = el.__orbitLazy;
  const deferred = (state && state.deferred) || el.getAttribute('data-deferred-src') || '';
  if (!deferred || (!force && state && !state.low)) return false;
  const info = _resolveSources(el);
  _applySource(el, deferred, { low: false, useSrcset: !info.isBg && deferred === info.srcset });
  if (state) { state.low = false; state.src = deferred; state.deferred = ''; }
  el.dataset.lazyState = 'upgraded';
  el.classList.remove('is-upgradeable');
  delete el.dataset.deferredSrc;
  emit(el, 'orbit:lazy:upgrade', { src: deferred });
  return true;
}

/**
 * Observe all lazy elements inside `root` and load them near the viewport.
 * Falls back to loading everything immediately when IntersectionObserver is
 * unavailable. In data saver the root margin is smaller to save bandwidth.
 *
 * @param {ParentNode} [root=document]
 * @param {object} [opts]
 * @param {string} [opts.selector]
 * @param {string} [opts.rootMargin] default from dataSaverPolicy
 * @param {number} [opts.threshold=0.01]
 * @param {boolean} [opts.dataSaver=true] honour low-data mode
 * @param {() => void} [opts.onLoad]
 * @returns {{refresh: Function, destroy: Function, loaded: () => number}}
 */
export function initLazy(root = document, {
  selector = '[data-src], [data-srcset], [data-bg], [data-lazy]',
  rootMargin = null,
  threshold = 0.01,
  dataSaver = true,
  onLoad = null,
} = {}) {
  const noop = { refresh() {}, destroy() {}, loaded: () => 0 };
  if (!root || typeof root.querySelectorAll !== 'function') return noop;
  const els = new Set();
  const state = { count: 0, destroyed: false };
  let io = null;
  let offDataSaver = null;

  const marginFor = () => rootMargin || (dataSaver ? dataSaverPolicy().lazyRootMargin : '500px');
  const currentMargin = marginFor();

  const load = (el) => {
    const res = loadLazyElement(el, { dataSaver: dataSaver ? isDataSaver() : false });
    if (io) io.unobserve(el);
    if (res) {
      state.count += 1;
      try { onLoad?.(el, res); } catch (err) { console.error(err); }
    }
  };

  const collect = () => {
    const add = (el) => {
      if (!el || els.has(el)) return;
      els.add(el);
      state.count = 0;
      if (io) io.observe(el);
      else load(el);
    };
    if (root.nodeType === 1 && root.matches?.(selector)) add(root);
    root.querySelectorAll(selector).forEach(add);
  };

  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) load(entry.target); });
    }, { rootMargin: currentMargin, threshold });
  }

  if (dataSaver) {
    offDataSaver = onDataSaverChange((enabled) => {
      if (state.destroyed || enabled) return;
      // Data saver turned off: upgrade every low-res element already shown.
      els.forEach((el) => { if (el.__orbitLazy && el.__orbitLazy.low) upgradeLazyElement(el); });
    });
  }

  collect();

  return {
    refresh() { collect(); },
    loaded: () => state.count,
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      if (io) { io.disconnect(); io = null; }
      if (offDataSaver) { offDataSaver(); offDataSaver = null; }
      els.clear();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Media pool (videos)                                                 */
/* ------------------------------------------------------------------ */

/**
 * Keep only on-screen, visible-tab videos playing.
 *   - data saver or reduced motion → no autoplay, preload="none"
 *   - offscreen / page hidden → pause()
 *   - `orbit:datasaver` turning on → pause everything immediately
 *
 * @param {ParentNode} [root=document]
 * @param {object} [opts]
 * @param {string} [opts.selector='video[data-autoplay], video[data-media-pool]']
 * @param {boolean} [opts.autoplay=true] respect `data-autoplay="false"`
 * @param {number} [opts.threshold=0.35]
 * @returns {{refresh: Function, pauseAll: Function, play: (el: HTMLVideoElement) => Promise<void>, videos: () => HTMLVideoElement[], destroy: Function}}
 */
export function createMediaPool(root = document, {
  selector = 'video[data-autoplay], video[data-media-pool]',
  autoplay = true,
  threshold = 0.35,
} = {}) {
  const noop = { refresh() {}, pauseAll() {}, play: () => Promise.resolve(), videos: () => [], destroy() {} };
  if (!root || typeof root.querySelectorAll !== 'function') return noop;
  const videos = new Set();
  const visible = new Set();
  let io = null;
  let destroyed = false;

  const policy = () => dataSaverPolicy();
  const canAutoplay = (el) => autoplay && el.getAttribute('data-autoplay') !== 'false'
    && policy().autoplayMedia && !prefersReducedMotion();

  const safePause = (el) => {
    try { if (!el.paused) el.pause(); } catch (_) {}
  };
  const safePlay = (el) => {
    if (!el || typeof el.play !== 'function') return Promise.resolve();
    if (!canAutoplay(el) && !el.__orbitUserPlay) return Promise.resolve();
    try {
      const res = el.play();
      if (res && typeof res.catch === 'function') return res.catch(() => {});
    } catch (_) {}
    return Promise.resolve();
  };

  const configure = (el) => {
    const p = policy();
    if (!el.hasAttribute('playsinline')) el.setAttribute('playsinline', '');
    if (!p.preloadMedia) {
      if (el.preload !== 'none') el.preload = 'none';
    } else if (!p.autoplayMedia) {
      if (el.preload === 'auto' || !el.preload) el.preload = 'metadata';
    }
    if (!p.autoplayMedia) {
      el.autoplay = false;
      safePause(el);
    }
  };

  const sync = () => {
    if (destroyed) return;
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    videos.forEach((el) => {
      const onScreen = visible.has(el) && !hidden;
      if (!onScreen) { el.__orbitUserPlay = false; safePause(el); }
      else if (canAutoplay(el)) safePlay(el);
    });
  };

  const onVisibility = () => sync();
  const onDataSaver = (enabled) => {
    if (enabled) {
      videos.forEach((el) => { configure(el); safePause(el); });
    } else {
      videos.forEach((el) => configure(el));
      sync();
    }
  };

  const collect = () => {
    if (destroyed) return;
    root.querySelectorAll(selector).forEach((el) => {
      if (videos.has(el)) return;
      videos.add(el);
      configure(el);
      if (io) io.observe(el);
      else visible.add(el);
    });
    sync();
  };

  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      });
      sync();
    }, { threshold });
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  const offSaver = onDataSaverChange(onDataSaver);

  collect();

  return {
    refresh() { collect(); },
    videos: () => Array.from(videos),
    /** Explicit user-initiated play (allowed in data saver after a tap). */
    play(el) {
      if (!el) return Promise.resolve();
      el.__orbitUserPlay = true;
      try {
        const res = el.play();
        return res && typeof res.then === 'function' ? res.catch(() => {}) : Promise.resolve();
      } catch (_) { return Promise.resolve(); }
    },
    pauseAll() { videos.forEach((el) => { el.__orbitUserPlay = false; safePause(el); }); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      videos.forEach((el) => { safePause(el); el.__orbitUserPlay = false; });
      videos.clear();
      visible.clear();
      if (io) { io.disconnect(); io = null; }
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      offSaver();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Lazy list                                                           */
/* ------------------------------------------------------------------ */

/**
 * Compute the next slice for a lazy list (pure — exported for tests).
 * @param {Array} items
 * @param {number} start
 * @param {number} batchSize
 * @param {boolean} [dataSaver=false]
 */
export function nextLazyBatch(items, start, batchSize, dataSaver = false) {
  const size = dataSaver ? Math.max(1, Math.ceil(batchSize / 2)) : Math.max(1, batchSize);
  return { items: items.slice(start, start + size), start, end: Math.min(items.length, start + size), done: start + size >= items.length };
}

/**
 * Append-only lazy list: renders `batchSize` items at a time as a sentinel
 * enters the viewport. In data saver the batch size is halved.
 *
 * @param {HTMLElement} container element that receives rendered items (sentinel is appended)
 * @param {object} opts
 * @param {Array} [opts.items=[]]
 * @param {(item:any, index:number) => Node|string} opts.renderItem
 * @param {number} [opts.batchSize=12]
 * @param {Element|null} [opts.root=null] IntersectionObserver root (null = viewport)
 * @param {string} [opts.rootMargin] defaults to dataSaverPolicy().lazyRootMargin
 * @param {boolean} [opts.dataSaver=true]
 * @param {Function} [opts.onBatch]
 * @param {Function} [opts.onDone]
 */
export function createLazyList(container, {
  items = [],
  renderItem,
  batchSize = 12,
  root = null,
  rootMargin = null,
  dataSaver = true,
  onBatch = null,
  onDone = null,
  sentinelClass = 'orbit-lazy-list__sentinel',
} = {}) {
  const noop = { rendered: 0, loadMore() {}, reset() {}, refresh() {}, destroy() {} };
  if (!container || typeof renderItem !== 'function') return noop;
  let list = items.slice();
  let next = 0;
  let rendered = 0;
  let done = list.length === 0;
  let io = null;
  let destroyed = false;

  const sentinel = document.createElement('div');
  sentinel.className = sentinelClass;
  sentinel.setAttribute('aria-hidden', 'true');
  sentinel.style.cssText = 'height:1px;width:100%;pointer-events:none;';
  container.appendChild(sentinel);

  const sizeNow = () => {
    if (dataSaver && isDataSaver()) return Math.max(1, Math.ceil(batchSize / 2));
    return Math.max(1, batchSize);
  };

  const loadMore = () => {
    if (destroyed || done) return 0;
    const size = sizeNow();
    const slice = list.slice(next, next + size);
    if (!slice.length) { done = true; return 0; }
    const frag = document.createDocumentFragment();
    slice.forEach((item, i) => {
      const node = renderItem(item, next + i);
      if (node == null) return;
      frag.appendChild(node.nodeType ? node : document.createTextNode(String(node)));
    });
    container.insertBefore(frag, sentinel);
    const start = next;
    next += slice.length;
    rendered += slice.length;
    const isDone = next >= list.length;
    if (isDone) done = true;
    if (io && isDone) io.disconnect();
    try { onBatch?.({ start, count: slice.length, total: list.length, done: isDone }); } catch (err) { console.error(err); }
    emit(container, 'orbit:lazy-list:batch', { start, count: slice.length, total: list.length, done: isDone });
    if (isDone) {
      sentinel.style.display = 'none';
      try { onDone?.({ total: list.length }); } catch (err) { console.error(err); }
      emit(container, 'orbit:lazy-list:done', { total: list.length });
    }
    return slice.length;
  };

  if (typeof IntersectionObserver === 'function') {
    const margin = rootMargin || (dataSaver ? dataSaverPolicy().lazyRootMargin : '500px');
    io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMore();
    }, { root, rootMargin: margin, threshold: 0 });
    io.observe(sentinel);
  }

  // Always paint the first batch immediately (reduced motion / no IO friendly).
  loadMore();

  return {
    get rendered() { return rendered; },
    get total() { return list.length; },
    get done() { return done; },
    loadMore,
    refresh() { if (io && !done) { io.disconnect(); io.observe(sentinel); } },
    reset(newItems = []) {
      if (destroyed) return;
      list = Array.isArray(newItems) ? newItems.slice() : [];
      next = 0;
      rendered = 0;
      done = false;
      Array.from(container.children).forEach((n) => { if (n !== sentinel) n.remove(); });
      sentinel.style.display = '';
      if (io) { io.disconnect(); io.observe(sentinel); }
      loadMore();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (io) { io.disconnect(); io = null; }
      sentinel.remove();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Idle / deferred work                                                */
/* ------------------------------------------------------------------ */

/**
 * Run non-critical work when the main thread is idle (deferred longer or
 * skipped under data saver unless `force`).
 * @param {() => void} fn
 * @param {object} [opts]
 * @param {number} [opts.timeout=1500]
 * @param {boolean} [opts.respectDataSaver=true]
 * @returns {() => void} cancel
 */
export function deferTask(fn, { timeout = 1500, respectDataSaver = true } = {}) {
  if (typeof fn !== 'function') return () => {};
  if (respectDataSaver && isDataSaver()) return () => {};
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(() => { try { fn(); } catch (err) { console.error(err); } }, { timeout });
    return () => { try { cancelIdleCallback(id); } catch (_) {} };
  }
  const id = setTimeout(() => { try { fn(); } catch (err) { console.error(err); } }, 1);
  return () => clearTimeout(id);
}

/**
 * Dynamic import for optional, non-critical modules. Skipped under data saver
 * unless `force:true`; emits `orbit:lazy:module` on load / skip.
 * @param {() => Promise<any>} importer
 * @param {{force?: boolean}} [opts]
 */
export function loadOptionalModule(importer, { force = false } = {}) {
  if (!force && isDataSaver()) {
    emit(typeof document !== 'undefined' ? document : null, 'orbit:lazy:module', { loaded: false, reason: 'data-saver' });
    return Promise.resolve(null);
  }
  return Promise.resolve().then(importer).then((mod) => {
    emit(typeof document !== 'undefined' ? document : null, 'orbit:lazy:module', { loaded: true, reason: null });
    return mod;
  });
}
