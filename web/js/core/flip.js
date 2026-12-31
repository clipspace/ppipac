/**
 * core/flip.js — FLIP layout transitions and shared-element (hero) moves.
 *
 *   flip(elements, mutate, opts)        positional/size FLIP after a DOM change
 *   flipLayout(container, selector, mutate, opts)
 *   heroEnter(fromEl, toEl, opts)       shared-element open (thumb -> detail)
 *   heroExit(fromEl, toEl, opts)        shared-element close (detail -> thumb)
 *
 * Reduced motion: no transforms, optional <=120ms opacity fade.
 */
import { MOTION, EASING } from './spring.js';
import { prefersReducedMotion } from './reduced-motion.js';

function rectOf(el) {
  return el.getBoundingClientRect();
}

function sameRect(a, b) {
  return Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

/**
 * Measure first, run `mutate` (sync or Promise), then invert + play.
 * Returns Promise that resolves when all FLIP animations finish.
 */
export function flip(elements, mutate, opts = {}) {
  const { duration = MOTION.d4, easing = EASING.soft } = opts;
  const els = Array.from(elements || []).filter((el) => el && el.getBoundingClientRect);
  const first = els.map(rectOf);
  const reduced = prefersReducedMotion();

  const play = () => {
    const animations = [];
    els.forEach((el, i) => {
      const a = first[i];
      const b = rectOf(el);
      if (sameRect(a, b) || reduced) return;
      if (typeof el.animate !== 'function') return;
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      const sx = a.width / (b.width || 1);
      const sy = a.height / (b.height || 1);
      const anim = el.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: 'top left' },
        { transform: 'translate(0, 0) scale(1, 1)', transformOrigin: 'top left' },
      ], { duration, easing, fill: 'both' });
      animations.push(anim.finished.catch(() => {}).finally(() => {
        try { anim.cancel(); } catch { /* noop */ }
      }));
    });
    if (!animations.length) return Promise.resolve();
    return Promise.all(animations).then(() => undefined);
  };

  const result = typeof mutate === 'function' ? mutate() : undefined;
  if (result && typeof result.then === 'function') return result.then(play);
  return play();
}

export function flipLayout(container, selector, mutate, opts = {}) {
  const root = typeof container === 'string' ? document.querySelector(container) : container;
  if (!root) return Promise.resolve();
  return flip(root.querySelectorAll(selector), mutate, opts);
}

/** Shared-element open: animate `toEl` from `fromEl`'s rect to its own rect. */
export function heroEnter(fromEl, toEl, opts = {}) {
  const { duration = MOTION.d4 } = opts;
  if (!fromEl || !toEl) return Promise.resolve();
  const from = rectOf(fromEl);
  const to = rectOf(toEl);
  if (prefersReducedMotion() || typeof toEl.animate !== 'function') {
    if (prefersReducedMotion() && typeof toEl.animate === 'function') {
      const fade = toEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
      return fade.finished.catch(() => {});
    }
    return Promise.resolve();
  }
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;
  const toCx = to.left + to.width / 2;
  const toCy = to.top + to.height / 2;
  const sx = from.width / (to.width || 1);
  const sy = from.height / (to.height || 1);
  let radius = '0px';
  try { radius = getComputedStyle(fromEl).borderRadius || '0px'; } catch { /* noop */ }
  const anim = toEl.animate([
    {
      transform: `translate(${fromCx - toCx}px, ${fromCy - toCy}px) scale(${sx}, ${sy})`,
      borderRadius: radius,
      opacity: 0.65,
    },
    { transform: 'translate(0, 0) scale(1, 1)', opacity: 1 },
  ], { duration, easing: EASING.soft, fill: 'both' });
  return anim.finished.catch(() => {}).finally(() => {
    try { anim.cancel(); } catch { /* noop */ }
  });
}

/** Shared-element close: animate `fromEl` toward `toEl`'s rect and fade out. */
export function heroExit(fromEl, toEl, opts = {}) {
  const { duration = MOTION.d2 } = opts;
  if (!fromEl || !toEl) return Promise.resolve();
  const from = rectOf(fromEl);
  const to = rectOf(toEl);
  if (prefersReducedMotion() || typeof fromEl.animate !== 'function') {
    if (typeof fromEl.animate === 'function') {
      const fade = fromEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear' });
      return fade.finished.catch(() => {});
    }
    return Promise.resolve();
  }
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;
  const toCx = to.left + to.width / 2;
  const toCy = to.top + to.height / 2;
  const sx = to.width / (from.width || 1);
  const sy = to.height / (from.height || 1);
  let radius = '0px';
  try { radius = getComputedStyle(toEl).borderRadius || '0px'; } catch { /* noop */ }
  const anim = fromEl.animate([
    { transform: 'translate(0, 0) scale(1, 1)', opacity: 1 },
    {
      transform: `translate(${toCx - fromCx}px, ${toCy - fromCy}px) scale(${sx}, ${sy})`,
      borderRadius: radius,
      opacity: 0.2,
    },
  ], { duration, easing: EASING.exit, fill: 'both' });
  return anim.finished.catch(() => {}).finally(() => {
    try { anim.cancel(); } catch { /* noop */ }
  });
}
