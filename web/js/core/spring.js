/**
 * core/spring.js — motion tokens + spring / tween / WAAPI helpers.
 *
 * Tokens mirror the Orbit "Soft Signal" spec:
 *   d1 90 tick | d2 160 fast | d3 220 spring-snappy | d4 320 spring-soft
 *   d5 420 hero | detent 280 settle | exit 180
 * Animations only write transform/opacity. Under reduced motion:
 *   - spring()/tween() jump straight to the final value
 *   - animate() collapses to an opacity crossfade <=120ms
 */
import { prefersReducedMotion } from './reduced-motion.js';

export const MOTION = Object.freeze({
  d1: 90,
  d2: 160,
  d3: 220,
  d4: 320,
  d5: 420,
  detent: 280,
  exit: 180,
});

export const EASING = Object.freeze({
  standard: 'cubic-bezier(.2,.8,.2,1)',
  exit: 'cubic-bezier(.4,0,1,1)',
  snappy: 'cubic-bezier(.34,1.25,.64,1)',
  soft: 'cubic-bezier(.22,1.15,.36,1)',
  linear: 'linear',
});

/** Damping ratio d + stiffness k from the spec; c = 2*d*sqrt(k*m). */
export const SPRING_PRESETS = Object.freeze({
  snappy: Object.freeze({ stiffness: 700, damping: 0.9, mass: 1 }),
  soft: Object.freeze({ stiffness: 420, damping: 0.82, mass: 1 }),
  sheet: Object.freeze({ stiffness: 520, damping: 0.9, mass: 1 }),
  gentle: Object.freeze({ stiffness: 300, damping: 1, mass: 1 }),
});

const easeFns = {
  [EASING.linear]: (t) => t,
  [EASING.standard]: cubicBezier(0.2, 0.8, 0.2, 1),
  [EASING.exit]: cubicBezier(0.4, 0, 1, 1),
  [EASING.snappy]: cubicBezier(0.34, 1.25, 0.64, 1),
  [EASING.soft]: cubicBezier(0.22, 1.15, 0.36, 1),
};
const easeCache = new Map(Object.entries(easeFns));

function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const dx = sampleX(t) - x;
      if (Math.abs(dx) < 1e-5) break;
      const d = sampleDX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= dx / d;
    }
    return sampleY(Math.min(1, Math.max(0, t)));
  };
}

function resolveEase(easing) {
  if (typeof easing === 'function') return easing;
  if (easeCache.has(easing)) return easeCache.get(easing);
  return easeFns[EASING.standard];
}

/**
 * Spring a scalar from `from` to `to`.
 * opts: { from, to, velocity (units/s), stiffness, damping (ratio), mass,
 *         restDelta, restSpeed, onUpdate(value, velocity), onComplete,
 *         reducedMotion }
 * Returns { promise, cancel(), finish() }.
 */
export function spring(opts = {}) {
  const {
    from = 0,
    to = 1,
    velocity = 0,
    stiffness = 700,
    damping = 0.9,
    mass = 1,
    restDelta = 0.001,
    restSpeed = 2,
    onUpdate,
    onComplete,
    reducedMotion = prefersReducedMotion(),
  } = opts;

  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  let cancelled = false;
  let frame = 0;
  let done = false;

  if (reducedMotion) {
    onUpdate?.(to, 0);
    onComplete?.();
    resolvePromise(to);
    return { promise, cancel() {}, finish() {} };
  }

  let x = from;
  let v = velocity;
  let last = 0;
  const c = 2 * damping * Math.sqrt(stiffness * mass);

  function finish() {
    if (done) return;
    done = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (cancelled) { resolvePromise(x); return; }
    onUpdate?.(to, 0);
    onComplete?.();
    resolvePromise(to);
  }

  function step(now) {
    if (cancelled || done) return;
    if (!last) last = now;
    const dt = Math.min(Math.max((now - last) / 1000, 0), 1 / 30);
    last = now;
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = (-stiffness * (x - to) - c * v) / mass;
      v += a * h;
      x += v * h;
    }
    onUpdate?.(x, v);
    if (Math.abs(x - to) < restDelta && Math.abs(v) < restSpeed) {
      finish();
      return;
    }
    frame = requestAnimationFrame(step);
  }
  frame = requestAnimationFrame(step);

  return {
    promise,
    cancel() {
      if (done) return;
      cancelled = true;
      done = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      resolvePromise(x);
    },
    finish,
  };
}

/**
 * Timed tween with the Orbit easing curves. reducedMotion -> jump to `to`.
 * opts: { from, to, duration, easing, delay, onUpdate(value, progress), onComplete }
 */
export function tween(opts = {}) {
  const {
    from = 0,
    to = 1,
    duration = MOTION.detent,
    easing = EASING.standard,
    delay = 0,
    onUpdate,
    onComplete,
    reducedMotion = prefersReducedMotion(),
  } = opts;

  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  let cancelled = false;
  let frame = 0;
  let start = 0;
  let delayTimer = 0;

  if (reducedMotion || duration <= 0) {
    onUpdate?.(to, 1);
    onComplete?.();
    resolvePromise(to);
    return { promise, cancel() {}, finish() {} };
  }

  const ease = resolveEase(easing);

  function finish() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (cancelled) { resolvePromise(from); return; }
    onUpdate?.(to, 1);
    onComplete?.();
    resolvePromise(to);
  }

  function step(now) {
    if (cancelled) return;
    if (!start) start = now;
    const raw = Math.min(1, (now - start) / duration);
    const value = from + (to - from) * ease(raw);
    onUpdate?.(value, raw);
    if (raw >= 1) { finish(); return; }
    frame = requestAnimationFrame(step);
  }

  function begin() {
    if (cancelled) return;
    start = 0;
    frame = requestAnimationFrame(step);
  }

  if (delay > 0) delayTimer = setTimeout(begin, delay);
  else begin();

  return {
    promise,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      clearTimeout(delayTimer);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      resolvePromise(from);
    },
    finish() {
      if (cancelled) return;
      clearTimeout(delayTimer);
      finish();
    },
  };
}

/**
 * WAAPI wrapper. In reduced motion the keyframes collapse to a <=120ms
 * opacity crossfade (non-opacity properties are dropped).
 * Returns { finished: Promise, cancel(), animation }.
 */
export function animate(el, keyframes, opts = {}) {
  const {
    duration = MOTION.d3,
    easing = EASING.standard,
    delay = 0,
    fill = 'both',
    reducedMotion = prefersReducedMotion(),
  } = opts;
  if (!el || typeof el.animate !== 'function') {
    return { finished: Promise.resolve(), cancel() {}, animation: null };
  }
  let frames = keyframes;
  let timing = { duration, easing, delay, fill };
  if (reducedMotion) {
    const startOpacity = keyframes[0]?.opacity ?? 0;
    const endOpacity = keyframes[keyframes.length - 1]?.opacity ?? 1;
    frames = [{ opacity: startOpacity }, { opacity: endOpacity }];
    timing = { duration: Math.min(120, duration), easing: 'linear', delay: 0, fill };
  }
  let animation;
  try {
    animation = el.animate(frames, timing);
  } catch {
    return { finished: Promise.resolve(), cancel() {}, animation: null };
  }
  const finished = animation.finished.catch(() => {}).finally(() => {
    if (fill === 'both' || fill === 'forwards') {
      try { animation.cancel(); } catch { /* noop */ }
    }
  });
  return {
    finished,
    cancel() { try { animation.cancel(); } catch { /* noop */ } },
    animation,
  };
}

/** Apply a spring to transform translateY of an element (helper for demos). */
export function springValue(from, to, opts = {}) {
  return spring({ from, to, ...opts });
}
