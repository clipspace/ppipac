/**
 * core/data-saver.js — low-data mode + connection awareness.
 *
 * Resolution order:
 *   1. manual override persisted in localStorage under `orbit-data-saver`
 *      ('on' | 'off' | 'auto'; default 'auto')
 *   2. Network Information API: navigator.connection.saveData === true
 *   3. navigator.connection.effectiveType in slow-2g / 2g / 3g
 *
 * While enabled, every engine module reads `dataSaverPolicy()` and adapts:
 * light animations, no backdrop blur, no autoplay/preload, smaller lazy-list
 * batches, fewer concurrent requests/uploads, smaller compressed images and
 * longer cache TTL. The <html> element mirrors the state:
 *   data-data-saver="on|off"  data-effective-type="…"  data-connection-save-data="true|false"
 *
 * Events (on document + html): `orbit:datasaver` {enabled, mode, reason, info, policy}
 *
 * API: isDataSaver(), connectionInfo(), getDataSaverMode(), setDataSaver(v),
 *      toggleDataSaver(), onDataSaverChange(cb), dataSaverPolicy(),
 *      pickQuality(high, low), applyDataSaverAttributes().
 *
 * Data attributes (optional auto-init on any element):
 *   data-data-saver-toggle → click cycles auto → on → off
 *   data-data-saver-status → text updated to "On · 3g" / "Off · 4g" / "Auto · 4g"
 */

import { emit } from './dom.js';

export const DATA_SAVER_KEY = 'orbit-data-saver';
export const SLOW_EFFECTIVE_TYPES = Object.freeze(['slow-2g', '2g', '3g']);

const listeners = new Set();
let memoryMode = null; // fallback when localStorage is unavailable (Node / privacy mode)
let initialized = false;
let lastEnabled = null;
let networkHandler = null;
let clickHandler = null;

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; }
}

function readStoredMode() {
  try {
    const store = storage();
    const raw = store ? store.getItem(DATA_SAVER_KEY) : memoryMode;
    if (raw === 'on' || raw === 'off' || raw === 'auto') return raw;
  } catch (_) {}
  return 'auto';
}

function writeStoredMode(mode) {
  memoryMode = mode;
  try {
    const store = storage();
    if (!store) return;
    if (mode === 'auto') store.removeItem(DATA_SAVER_KEY);
    else store.setItem(DATA_SAVER_KEY, mode);
  } catch (_) {}
}

function getConnection() {
  try {
    if (typeof navigator === 'undefined') return null;
    return navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
  } catch (_) { return null; }
}

/** Raw Network Information API snapshot (works without the API too). */
export function connectionSnapshot() {
  const c = getConnection();
  const effectiveType = (c && c.effectiveType) || '4g';
  const saveData = !!(c && c.saveData);
  const downlink = c && typeof c.downlink === 'number' ? c.downlink : null;
  const rtt = c && typeof c.rtt === 'number' ? c.rtt : null;
  return {
    supported: !!c,
    saveData,
    effectiveType,
    downlink,
    rtt,
    slow: SLOW_EFFECTIVE_TYPES.includes(effectiveType),
  };
}

/** Current manual mode: 'auto' | 'on' | 'off'. */
export function getDataSaverMode() {
  return readStoredMode();
}

/**
 * Full state: WHY data saver is on/off plus raw connection data.
 * @returns {{supported:boolean, saveData:boolean, effectiveType:string, slow:boolean,
 *   enabled:boolean, mode:'auto'|'on'|'off', reason:string}}
 */
export function connectionInfo() {
  const snap = connectionSnapshot();
  const mode = getDataSaverMode();
  let enabled;
  let reason;
  if (mode === 'on') { enabled = true; reason = 'manual-on'; }
  else if (mode === 'off') { enabled = false; reason = 'manual-off'; }
  else if (snap.saveData) { enabled = true; reason = 'save-data'; }
  else if (snap.slow) { enabled = true; reason = `effective-type:${snap.effectiveType}`; }
  else { enabled = false; reason = 'fast'; }
  return { ...snap, enabled, mode, reason };
}

/** True when low-data mode is active (manual override or slow connection). */
export function isDataSaver() {
  return connectionInfo().enabled;
}

/** Mirror the state onto <html> so CSS can drop blur/animations/shadows. */
export function applyDataSaverAttributes() {
  if (typeof document === 'undefined') return connectionInfo();
  const info = connectionInfo();
  const root = document.documentElement;
  if (root) {
    root.setAttribute('data-data-saver', info.enabled ? 'on' : 'off');
    root.setAttribute('data-effective-type', info.effectiveType);
    root.setAttribute('data-connection-save-data', String(info.saveData));
  }
  document.querySelectorAll('[data-data-saver-status]').forEach((el) => {
    const label = info.mode === 'auto' ? 'Auto' : info.mode === 'on' ? 'On' : 'Off';
    el.textContent = `Data saver: ${label} · ${info.effectiveType}`;
  });
  document.querySelectorAll('[data-data-saver-toggle]').forEach((el) => {
    el.setAttribute('aria-pressed', String(info.enabled));
    if (el.dataset.dataSaverLabel !== 'static') {
      const label = info.mode === 'auto' ? 'Auto' : info.mode === 'on' ? 'On' : 'Off';
      const text = el.querySelector('[data-data-saver-toggle-label]') || el;
      text.textContent = `Data saver: ${label}`;
    }
  });
  return info;
}

function notify(info) {
  const policy = dataSaverPolicy(info);
  if (typeof document !== 'undefined') {
    applyDataSaverAttributes();
    emit(document.documentElement || document, 'orbit:datasaver', { enabled: info.enabled, mode: info.mode, reason: info.reason, info, policy });
    emit(document, 'orbit:datasaver', { enabled: info.enabled, mode: info.mode, reason: info.reason, info, policy });
  }
  listeners.forEach((cb) => { try { cb(info.enabled, info, policy); } catch (err) { console.error(err); } });
}

/**
 * Set the manual override.
 * @param {boolean|'auto'|'on'|'off'} value
 * @returns {ReturnType<typeof connectionInfo>} current info (with `.enabled`)
 */
export function setDataSaver(value) {
  let mode;
  if (value === true || value === 'on') mode = 'on';
  else if (value === false || value === 'off') mode = 'off';
  else mode = 'auto';
  writeStoredMode(mode);
  const info = connectionInfo();
  lastEnabled = info.enabled;
  notify(info);
  return info;
}

/** Flip the effective state: enabled → off, disabled → on. */
export function toggleDataSaver() {
  return setDataSaver(!isDataSaver());
}

/** Cycle auto → on → off → auto (used by tiny UI hooks). */
export function cycleDataSaver() {
  const mode = getDataSaverMode();
  return setDataSaver(mode === 'auto' ? 'on' : mode === 'on' ? 'off' : 'auto');
}

/** Subscribe to state changes. Returns an unsubscribe function. */
export function onDataSaverChange(callback) {
  if (typeof callback !== 'function') return () => {};
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/**
 * Policy object consumed by lazy loading, net client, uploads and the lab.
 * Re-read it at call time — toggling data saver takes effect immediately.
 */
export function dataSaverPolicy(info = connectionInfo()) {
  const on = !!info.enabled;
  return {
    enabled: on,
    mode: info.mode,
    reason: info.reason,
    effectiveType: info.effectiveType,
    animations: on ? 'light' : 'full',
    lightAnimations: on,
    backdropBlur: !on,
    autoplayMedia: !on,
    preloadMedia: !on,
    imageQuality: on ? 'low' : 'high',
    maxConcurrentUploads: on ? 1 : 3,
    maxConcurrentRequests: on ? 2 : 6,
    requestTimeoutMs: on ? 20000 : 15000,
    maxRetries: on ? 1 : 3,
    retryBaseMs: on ? 600 : 300,
    debounceMs: on ? 420 : 180,
    lazyRootMargin: on ? '250px' : '500px',
    listBatchSize: on ? 6 : 12,
    cacheTtlMs: on ? 900000 : 300000,
    uploadQuality: on ? 0.5 : 0.75,
    uploadMaxWidth: on ? 720 : 1280,
    backgroundBlur: !on,
  };
}

/** Pick the low variant only when data saver is on. */
export function pickQuality(high, low) {
  return isDataSaver() && low != null ? low : high;
}

/** Initialise once: mirrors attributes, listens to connection changes and toggles. */
export function initDataSaver() {
  if (initialized) return connectionInfo();
  initialized = true;
  const info = applyDataSaverAttributes();
  lastEnabled = info.enabled;
  const c = getConnection();
  if (c && typeof c.addEventListener === 'function') {
    networkHandler = () => {
      const next = applyDataSaverAttributes();
      if (next.enabled !== lastEnabled) {
        lastEnabled = next.enabled;
        notify(next);
      } else {
        listeners.forEach((cb) => { try { cb(next.enabled, next, dataSaverPolicy(next)); } catch (_) {} });
      }
    };
    try { c.addEventListener('change', networkHandler); } catch (_) {}
  }
  if (typeof document !== 'undefined' && !clickHandler) {
    clickHandler = (event) => {
      const t = event.target && event.target.closest ? event.target.closest('[data-data-saver-toggle]') : null;
      if (!t) return;
      event.preventDefault();
      cycleDataSaver();
    };
    document.addEventListener('click', clickHandler);
  }
  return info;
}

/** Remove listeners (mostly for tests / SPA teardown). */
export function destroyDataSaver() {
  const c = getConnection();
  if (c && networkHandler && typeof c.removeEventListener === 'function') {
    try { c.removeEventListener('change', networkHandler); } catch (_) {}
  }
  if (typeof document !== 'undefined' && clickHandler) document.removeEventListener('click', clickHandler);
  listeners.clear();
  networkHandler = null;
  clickHandler = null;
  initialized = false;
}

// Auto-init in the browser (attribute mirror + connection listener + toggle hook).
if (typeof document !== 'undefined') initDataSaver();
