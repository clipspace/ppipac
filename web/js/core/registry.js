/**
 * core/registry.js — data-attribute auto-init + idempotent attach/detach.
 *
 * Modules export `attach(el, options)` built with makeAttachable(), so calling
 * attach twice on the same element never double-binds. The registry maps
 *   data-component="sheet menu"     -> components/sheet.js, components/menu.js
 *   data-gesture="swipe-reply ..."  -> gestures/swipe-reply.js, ...
 *
 * Options come from data-* attributes (camelCased):
 *   data-detents="0.45,0.92"  -> { detents: '0.45,0.92' }
 *   data-max="4"              -> { max: 4 }
 *   data-canvas='{"a":1}'     -> { canvas: { a: 1 } }
 *
 * Events: orbit:attached / orbit:detached (bubbles, detail {kind, name}).
 * Tolerant: unknown names are ignored, a throwing module never blocks others,
 * missing markup is fine.
 */
import { emit } from './dom.js';

const factories = { component: new Map(), gesture: new Map() };
/** el -> Map<"kind:name", {kind, name, attach, controller}> */
const bound = new WeakMap();
const observed = new WeakSet();

function parseValue(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (raw === '') return '';
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  const first = raw[0];
  if (first === '{' || first === '[') {
    try { return JSON.parse(raw); } catch { /* keep string */ }
  }
  return raw;
}

/** Collect data-* attributes as camelCase options. */
export function datasetOptions(el, { skip = [] } = {}) {
  const out = {};
  if (!el?.dataset) return out;
  const ignore = new Set(['component', 'gesture', ...skip]);
  for (const [key, value] of Object.entries(el.dataset)) {
    if (ignore.has(key)) continue;
    out[key] = parseValue(value);
  }
  return out;
}

/**
 * makeAttachable(key, factory): wraps factory(el, options) with a WeakMap
 * cache so repeated attach() calls return the same controller.
 * The returned attach function has `.detach(el)` and `.has(el)`.
 */
export function makeAttachable(key, factory) {
  const cache = new WeakMap();
  function attach(el, options = {}) {
    if (!el || el.nodeType !== 1) throw new TypeError(`[orbit:${key}] attach() needs an element`);
    if (cache.has(el)) return cache.get(el);
    const controller = factory(el, options) || {};
    controller.el = el;
    if (typeof controller.destroy !== 'function') controller.destroy = () => {};
    cache.set(el, controller);
    return controller;
  }
  attach.detach = (el) => {
    if (!el) return;
    const controller = cache.get(el);
    if (!controller) return;
    cache.delete(el);
    try { controller.destroy(); } catch (error) {
      console.warn(`[orbit:${key}] destroy failed`, error);
    }
  };
  attach.has = (el) => cache.has(el);
  attach.key = key;
  return attach;
}

export function registerComponent(name, attach) {
  factories.component.set(name, attach);
  return attach;
}

export function registerGesture(name, attach) {
  factories.gesture.set(name, attach);
  return attach;
}

export function getRegistered(kind) {
  return Array.from(factories[kind].keys());
}

function tokens(value) {
  return String(value || '').split(/\s+/).map((s) => s.trim()).filter(Boolean);
}

function bind(el, kind, name, attach, extraOptions = {}) {
  let map = bound.get(el);
  if (!map) { map = new Map(); bound.set(el, map); }
  const key = `${kind}:${name}`;
  if (map.has(key)) return { controller: map.get(key).controller, created: false };
  let controller;
  try {
    const options = { ...datasetOptions(el), ...extraOptions };
    controller = attach(el, options);
    emit(el, 'orbit:attached', { kind, name, target: el });
  } catch (error) {
    console.warn(`[orbit] failed to attach ${key}`, error);
    controller = { el, destroy() {} };
    emit(el, 'orbit:error', { kind, name, error });
  }
  map.set(key, { kind, name, attach, controller });
  return { controller, created: true };
}

function initElement(el, extra = {}) {
  if (!el || el.nodeType !== 1) return 0;
  let created = 0;
  if (el.hasAttribute('data-component')) {
    for (const name of tokens(el.getAttribute('data-component'))) {
      const attach = factories.component.get(name);
      if (attach && bind(el, 'component', name, attach, extra[name] || {}).created) created += 1;
    }
  }
  if (el.hasAttribute('data-gesture')) {
    for (const name of tokens(el.getAttribute('data-gesture'))) {
      const attach = factories.gesture.get(name);
      if (attach && bind(el, 'gesture', name, attach, extra[name] || {}).created) created += 1;
    }
  }
  return created;
}

/**
 * init(root, overrides?) — attach every known data-component / data-gesture
 * inside root (and root itself). Idempotent. `overrides` maps name -> options.
 * Returns the number of newly attached controllers.
 */
export function init(root = document, overrides = {}) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  let count = 0;
  if (root.nodeType === 1) count += initElement(root, overrides);
  for (const el of root.querySelectorAll('[data-component], [data-gesture]')) {
    count += initElement(el, overrides);
  }
  return count;
}

/** Detach every registered controller on `el` and its descendants. */
export function destroy(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  const targets = [];
  if (root.nodeType === 1) targets.push(root);
  targets.push(...root.querySelectorAll('[data-component], [data-gesture]'));
  let detached = 0;
  for (const el of targets) {
    const map = bound.get(el);
    if (!map) continue;
    for (const [key, entry] of Array.from(map.entries())) {
      map.delete(key);
      try {
        if (typeof entry.attach.detach === 'function') entry.attach.detach(el);
        else entry.controller.destroy?.();
      } catch (error) {
        console.warn(`[orbit] failed to detach ${key}`, error);
      }
      emit(el, 'orbit:detached', { kind: entry.kind, name: entry.name, target: el });
      detached += 1;
    }
    bound.delete(el);
  }
  return detached;
}

/** Look up the controller attached via the registry on el. */
export function getController(el, kind, name) {
  return bound.get(el)?.get(`${kind}:${name}`)?.controller || null;
}

/** Convenience: attach one controller programmatically through its factory. */
export function attachNow(el, kind, name, options = {}) {
  const attach = factories[kind]?.get(name);
  if (!attach) throw new Error(`[orbit] unknown ${kind} "${name}"`);
  const { controller } = bind(el, kind, name, attach, options);
  return controller;
}

/** Remove a single bound controller from el. */
export function detachNow(el, kind, name) {
  const map = bound.get(el);
  const key = `${kind}:${name}`;
  const entry = map?.get(key);
  if (!entry) return false;
  map.delete(key);
  if (typeof entry.attach.detach === 'function') entry.attach.detach(el);
  else entry.controller.destroy?.();
  emit(el, 'orbit:detached', { kind, name, target: el });
  return true;
}

/**
 * observe(root) — watch for dynamically added [data-component]/[data-gesture]
 * nodes and auto-attach them. Idempotent per root.
 */
export function observe(root = document.body) {
  if (!root || typeof MutationObserver === 'undefined' || observed.has(root)) return () => {};
  observed.add(root);
  let queued = false;
  const added = new Set();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.('[data-component], [data-gesture]')) added.add(node);
        node.querySelectorAll?.('[data-component], [data-gesture]').forEach((el) => added.add(el));
      }
    }
    if (!added.size || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const nodes = Array.from(added);
      added.clear();
      for (const el of nodes) {
        if (el.isConnected) initElement(el);
      }
    });
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    observed.delete(root);
  };
}

/** List everything currently attached below root (for docs/debug). */
export function listAttached(root = document) {
  const out = [];
  if (root.nodeType === 1 && bound.has(root)) {
    for (const entry of bound.get(root).values()) out.push({ el: root, kind: entry.kind, name: entry.name });
  }
  root.querySelectorAll?.('[data-component], [data-gesture]').forEach((el) => {
    const map = bound.get(el);
    if (!map) return;
    for (const entry of map.values()) out.push({ el, kind: entry.kind, name: entry.name });
  });
  return out;
}
