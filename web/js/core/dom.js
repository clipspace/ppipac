/**
 * core/dom.js — tiny DOM helpers shared by every Orbit module.
 * No dependencies. ES module.
 */

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const uid = (prefix = 'orbit') =>
  `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

/** Dispatch a bubbling, composed CustomEvent. */
export function emit(target, type, detail = {}) {
  if (!target || typeof target.dispatchEvent !== 'function') return;
  target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
}

/** addEventListener that returns an unsubscribe function. */
export function on(target, type, handler, options) {
  target.addEventListener(type, handler, options);
  return () => target.removeEventListener(type, handler, options);
}

/** Resolve a selector string, element, or null. */
export function resolve(target, root = document) {
  if (!target) return null;
  if (typeof target !== 'string') return target;
  return root.querySelector(target) || document.querySelector(target);
}

/**
 * Hyperscript helper: h('button', { class: 'btn', onClick: fn }, 'Send').
 * Supports class, style object, dataset object, text, onXxx handlers, booleans.
 */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class' || key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key === 'dataset' && typeof value === 'object') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  append(node, children);
  return node;
}

export function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    parent.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return parent;
}

/** True when the event target is a text-entry surface. */
export function isTypingTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

/** True when an element is visibly rendered (not hidden / display:none). */
export function isVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.closest('[hidden]')) return false;
  const style = getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/** Read a numeric CSS/data value with fallback. */
export function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Short human-readable detail summary for the lab event log. */
export function describeDetail(detail) {
  if (detail == null) return '';
  if (typeof detail !== 'object') return String(detail);
  const out = {};
  for (const [k, v] of Object.entries(detail)) {
    if (v == null) continue;
    if (v.nodeType || typeof v === 'function') continue;
    if (Array.isArray(v)) out[k] = `[${v.length}]`;
    else if (typeof v === 'object') out[k] = '{…}';
    else out[k] = v;
  }
  try { return JSON.stringify(out).slice(0, 140); } catch { return ''; }
}

/** Marker class for open overlays so global shortcuts can stand down. */
export const OVERLAY_ATTR = 'data-orbit-overlay';
export function markOverlay(el, open) {
  if (!el) return;
  if (open) el.setAttribute(OVERLAY_ATTR, 'open');
  else el.removeAttribute(OVERLAY_ATTR);
}
export function hasOpenOverlay() {
  return !!document.querySelector(`[${OVERLAY_ATTR}="open"]`);
}
