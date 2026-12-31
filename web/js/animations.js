/**
 * animations.js — motion tokens, spring/tween engines, WAAPI helpers,
 * stagger, ripple, haptics, focus trap and scroll lock.
 *
 * Zero dependencies. ES module. All animation writes are transform/opacity;
 * nothing here reads layout inside a rAF loop (no layout thrash).
 *
 * Units: distances are CSS px, velocities are px/s, time is ms unless a
 * function name says otherwise (spring integration steps are in seconds).
 */

/* ------------------------------------------------------------------ */
/* Tokens                                                              */
/* ------------------------------------------------------------------ */

export const DUR = Object.freeze({
  instant: 0,
  fast: 120,
  quick: 160,
  base: 220,
  medium: 260,
  slow: 320,
  slower: 480,
});

export const EASE = Object.freeze({
  linear: 'linear',
  out: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  inOut: 'cubic-bezier(0.4, 0, 0.2, 1)',
  /** Overshooting spring-ish curve for pops, tabs, sheet entrances. */
  spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  /** Softer overshoot that never looks cartoonish. */
  softSpring: 'cubic-bezier(0.3, 1.25, 0.5, 1)',
  /** Fast start, long silky settle (Apple-like). */
  snap: 'cubic-bezier(0.16, 1, 0.3, 1)',
  bounce: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  emphasized: 'cubic-bezier(0.2, 0, 0, 1)',
});

/** Physics presets for `animateSpring`. */
export const SPRING = Object.freeze({
  /** Snappy UI settle for swipes and tabs. */
  snappy: Object.freeze({ stiffness: 520, damping: 38, mass: 1 }),
  /** Sheets and cards: soft arrival, little overshoot. */
  sheet: Object.freeze({ stiffness: 380, damping: 36, mass: 1 }),
  /** Calm settle, no bounce. */
  gentle: Object.freeze({ stiffness: 240, damping: 28, mass: 1 }),
  /** Playful pop with visible overshoot. */
  bouncy: Object.freeze({ stiffness: 480, damping: 24, mass: 1 }),
  /** Critically-damped-ish for rubber-band release. */
  settle: Object.freeze({ stiffness: 320, damping: 34, mass: 1 }),
});

/** Reusable WAAPI keyframes. All transform/opacity only. */
export const KEYFRAMES = Object.freeze({
  fadeIn: Object.freeze([{ opacity: 0 }, { opacity: 1 }]),
  fadeOut: Object.freeze([{ opacity: 1 }, { opacity: 0 }]),
  popIn: Object.freeze([
    { opacity: 0, transform: 'scale(0.86)' },
    { opacity: 1, transform: 'scale(1)' },
  ]),
  popOut: Object.freeze([
    { opacity: 1, transform: 'scale(1)' },
    { opacity: 0, transform: 'scale(0.9)' },
  ]),
  listItem: Object.freeze([
    { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.985)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
  ]),
  slideUp: Object.freeze([
    { opacity: 0, transform: 'translate3d(0, 16px, 0)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ]),
  heartPop: Object.freeze([
    { opacity: 0, transform: 'scale(0.2)' },
    { opacity: 1, transform: 'scale(1.18)', offset: 0.32 },
    { opacity: 1, transform: 'scale(0.94)', offset: 0.58 },
    { opacity: 1, transform: 'scale(1)', offset: 0.74 },
    { opacity: 0, transform: 'scale(1.08) translate3d(0, -8px, 0)' },
  ]),
});

/* ------------------------------------------------------------------ */
/* Reduced motion                                                      */
/* ------------------------------------------------------------------ */

const _motionListeners = new Set();
let _motionOverride = 'system'; // 'system' | 'reduce' | 'full'
let _motionMq = null;

function _getMq() {
  if (_motionMq === null && typeof window !== 'undefined' && window.matchMedia) {
    _motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const notify = () => _motionListeners.forEach((fn) => { try { fn(prefersReducedMotion()); } catch (_) {} });
    if (_motionMq.addEventListener) _motionMq.addEventListener('change', notify);
    else if (_motionMq.addListener) _motionMq.addListener(notify);
  }
  return _motionMq;
}

/** True when the user asked for reduced motion (or an override is active). */
export function prefersReducedMotion() {
  if (_motionOverride === 'reduce') return true;
  if (_motionOverride === 'full') return false;
  return !!(_getMq() && _getMq().matches);
}

/**
 * Force a motion preference (handy for demos/tests).
 * @param {'system'|'reduce'|'full'} pref
 */
export function setMotionPreference(pref) {
  _motionOverride = pref === 'reduce' || pref === 'full' ? pref : 'system';
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (_motionOverride === 'system') root.removeAttribute('data-motion');
    else root.setAttribute('data-motion', _motionOverride);
  }
  const value = prefersReducedMotion();
  _motionListeners.forEach((fn) => { try { fn(value); } catch (_) {} });
  return value;
}

export function getMotionPreference() {
  return _motionOverride;
}

/** Subscribe to reduced-motion changes. Returns an unsubscribe function. */
export function onReducedMotionChange(fn) {
  _motionListeners.add(fn);
  return () => _motionListeners.delete(fn);
}

/* ------------------------------------------------------------------ */
/* Math                                                                */
/* ------------------------------------------------------------------ */

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, value) {
  return a === b ? 0 : (value - a) / (b - a);
}

export function distance(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * iOS-style rubber band: the further you pull past the edge, the harder it
 * resists, asymptotically approaching `dimension`.
 * @param {number} overshoot distance past the edge (>= 0)
 * @param {number} dimension viewport / container size
 * @param {number} constant 0.55 feels like UIKit
 */
export function rubberBand(overshoot, dimension, constant = 0.55) {
  const d = Math.abs(overshoot);
  if (!dimension || d === 0) return 0;
  const resisted = (1 - 1 / ((d * constant) / dimension + 1)) * dimension;
  return Math.sign(overshoot) * resisted;
}

export function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Resolve after two animation frames (layout has painted). */
export function nextFrame() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') return resolve();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** rAF-throttled wrapper. Returns a function with `.cancel()`. */
export function rafThrottle(fn) {
  let raf = 0;
  let lastArgs = null;
  const wrapped = (...args) => {
    lastArgs = args;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const a = lastArgs;
      lastArgs = null;
      fn(...a);
    });
  };
  wrapped.cancel = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastArgs = null;
  };
  return wrapped;
}

/* ------------------------------------------------------------------ */
/* Cubic-bezier easing                                                 */
/* ------------------------------------------------------------------ */

const _bezierCache = new Map();

/**
 * CSS cubic-bezier(x1, y1, x2, y2) → (t) => y, solved with Newton + bisection.
 */
export function cubicBezier(x1, y1, x2, y2) {
  if (x1 === y1 && x2 === y2) return (t) => t;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const dX = (t) => (3 * ax * t + 2 * bx) * t + cx;

  const solveX = (x) => {
    let t = x;
    for (let i = 0; i < 8; i += 1) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-6) return t;
      const d = dX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 24; i += 1) {
      const v = sampleX(t);
      if (Math.abs(v - x) < 1e-6) return t;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return t;
  };

  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : sampleY(solveX(t)));
}

/** Parse a CSS easing string (or pass a function through) → (t) => y. */
export function resolveEasing(easing = EASE.out) {
  if (typeof easing === 'function') return easing;
  if (easing === 'linear' || !easing) return (t) => clamp(t, 0, 1);
  if (_bezierCache.has(easing)) return _bezierCache.get(easing);
  const m = /^cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(easing);
  const fn = m ? cubicBezier(+m[1], +m[2], +m[3], +m[4]) : cubicBezier(0.2, 0.8, 0.2, 1);
  _bezierCache.set(easing, fn);
  return fn;
}

/* ------------------------------------------------------------------ */
/* Spring + tween engines                                              */
/* ------------------------------------------------------------------ */

/**
 * Fixed-substep spring integration (semi-implicit Euler). Stable for any
 * stiffness/damping we use and frame-rate independent.
 */
function _integrateSpring(state, dtSeconds, stiffness, damping, mass) {
  let remaining = Math.min(dtSeconds, 0.064);
  const h = 1 / 240;
  let { value, velocity } = state;
  while (remaining > 0) {
    const step = Math.min(h, remaining);
    remaining -= step;
    const accel = (-stiffness * (value - state.target) - damping * velocity) / mass;
    velocity += accel * step;
    value += velocity * step;
  }
  state.value = value;
  state.velocity = velocity;
  return state;
}

/**
 * Animate a number to a target with a real spring.
 *
 * @param {object} opts
 * @param {number} [opts.from=0]
 * @param {number} [opts.to=1]
 * @param {number} [opts.velocity=0] initial velocity in units/s (px/s for px)
 * @param {number} [opts.stiffness=SPRING.sheet.stiffness]
 * @param {number} [opts.damping=SPRING.sheet.damping]
 * @param {number} [opts.mass=1]
 * @param {(value:number, velocity:number)=>void} [opts.onUpdate]
 * @param {(value:number)=>void} [opts.onComplete]
 * @param {number} [opts.restDelta] defaults to 0.1% of travel
 * @param {number} [opts.restSpeed] defaults to 1% of travel per second
 * @param {boolean} [opts.immediate] jump straight to `to` (also when reduced motion)
 * @returns {{promise: Promise<number>, cancel: () => void, finish: () => void, value: () => number}}
 */
export function animateSpring({
  from = 0,
  to = 1,
  velocity = 0,
  stiffness = SPRING.sheet.stiffness,
  damping = SPRING.sheet.damping,
  mass = 1,
  onUpdate,
  onComplete,
  restDelta,
  restSpeed,
  immediate = false,
} = {}) {
  const travel = Math.max(1, Math.abs(to - from));
  const delta = restDelta ?? 0.001 * travel;
  const speed = restSpeed ?? 0.01 * travel;
  let state = { value: from, velocity, target: to };
  let raf = 0;
  let last = 0;
  let done = false;
  let started = false;
  let maxTimer = 0;
  let resolvePromise;

  const promise = new Promise((resolve) => { resolvePromise = resolve; });

  const cleanup = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (maxTimer) clearTimeout(maxTimer);
    maxTimer = 0;
  };

  const settle = (value, silent = false) => {
    if (done) return;
    done = true;
    cleanup();
    state.value = value;
    state.velocity = 0;
    if (!silent && value !== from) {
      try { onUpdate?.(value, 0); } catch (err) { console.error(err); }
    }
    try { onComplete?.(value); } catch (err) { console.error(err); }
    resolvePromise(value);
  };

  if (immediate || prefersReducedMotion() || (Math.abs(to - from) < delta && Math.abs(velocity) < speed)) {
    if (immediate || prefersReducedMotion()) {
      state.value = to;
      state.velocity = 0;
      try { onUpdate?.(to, 0); } catch (err) { console.error(err); }
      try { onComplete?.(to); } catch (err) { console.error(err); }
      resolvePromise(to);
      done = true;
      return {
        promise,
        cancel() {},
        finish() {},
        value: () => state.value,
      };
    }
  }

  try { onUpdate?.(from, velocity); } catch (err) { console.error(err); }

  const tick = (t) => {
    if (done) return;
    if (!started) {
      started = true;
      last = t;
    }
    const dt = Math.min(Math.max((t - last) / 1000, 0), 0.064);
    last = t;
    if (dt > 0) _integrateSpring(state, dt, stiffness, damping, mass);
    const atRest = Math.abs(state.value - to) < delta && Math.abs(state.velocity) < speed;
    if (atRest) {
      // Land on the exact target (never leave a 0.2px residue).
      state.value = to;
      try { onUpdate?.(to, 0); } catch (err) { console.error(err); }
      settle(to, true);
      return;
    }
    try { onUpdate?.(state.value, state.velocity); } catch (err) { console.error(err); }
    raf = requestAnimationFrame(tick);
  };

  raf = requestAnimationFrame(tick);
  // Safety net: never hang a UI state waiting for a spring.
  maxTimer = setTimeout(() => settle(to), 4000);

  return {
    promise,
    cancel() {
      if (done) return;
      done = true;
      cleanup();
      resolvePromise(state.value);
    },
    finish() {
      settle(to);
    },
    value: () => state.value,
  };
}

/**
 * rAF tween with a JS easing function/string. Use for deterministic
 * durations (progress bars, opacity fades); use `animateSpring` for motion
 * that should react to release velocity.
 */
export function animateValue({
  from = 0,
  to = 1,
  duration = DUR.base,
  easing = EASE.out,
  onUpdate,
  onComplete,
  immediate = false,
} = {}) {
  const ease = resolveEasing(easing);
  let raf = 0;
  let done = false;
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });

  const finish = () => {
    if (done) return;
    done = true;
    if (raf) cancelAnimationFrame(raf);
    try { onUpdate?.(to, 1); } catch (err) { console.error(err); }
    try { onComplete?.(to); } catch (err) { console.error(err); }
    resolvePromise(to);
  };

  if (immediate || prefersReducedMotion() || duration <= 0) {
    try { onUpdate?.(to, 1); } catch (err) { console.error(err); }
    try { onComplete?.(to); } catch (err) { console.error(err); }
    resolvePromise(to);
    done = true;
    return { promise, cancel() {}, finish() {} };
  }

  try { onUpdate?.(from, 0); } catch (err) { console.error(err); }
  let start = 0;
  const tick = (t) => {
    if (done) return;
    if (!start) start = t;
    const raw = Math.min((t - start) / duration, 1);
    const value = from + (to - from) * ease(raw);
    if (raw >= 1) {
      try { onUpdate?.(to, 1); } catch (err) { console.error(err); }
      done = true;
      raf = 0;
      try { onComplete?.(to); } catch (err) { console.error(err); }
      resolvePromise(to);
      return;
    }
    try { onUpdate?.(value, raw); } catch (err) { console.error(err); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return {
    promise,
    cancel() {
      if (done) return;
      done = true;
      if (raf) cancelAnimationFrame(raf);
      resolvePromise();
    },
    finish,
  };
}

/* ------------------------------------------------------------------ */
/* WAAPI helpers                                                       */
/* ------------------------------------------------------------------ */

/**
 * Safe wrapper around Element.animate().
 * Respects reduced motion (returns null, callers keep final DOM state).
 *
 * @param {Element} el
 * @param {Keyframe[]|PropertyIndexedKeyframes} keyframes
 * @param {object} [opts]
 * @returns {Animation|null}
 */
export function animate(el, keyframes, {
  duration = DUR.base,
  easing = EASE.out,
  delay = 0,
  fill = 'both',
  iterations = 1,
  direction = 'normal',
  composite = 'replace',
  reduce = true,
  id,
} = {}) {
  if (!el || typeof el.animate !== 'function') return null;
  if (reduce && prefersReducedMotion()) return null;
  try {
    const anim = el.animate(keyframes, {
      duration,
      easing,
      delay,
      fill,
      iterations,
      direction,
      composite,
      ...(id ? { id } : {}),
    });
    return anim;
  } catch (_) {
    return null;
  }
}

/** Await an Animation safely (null → resolves immediately). */
export function whenFinished(anim) {
  if (!anim) return Promise.resolve();
  try {
    return anim.finished.catch(() => {});
  } catch (_) {
    return Promise.resolve();
  }
}

export function cancelAnimations(el) {
  if (!el || typeof el.getAnimations !== 'function') return;
  el.getAnimations().forEach((a) => {
    try { a.cancel(); } catch (_) {}
  });
}

export function fadeIn(el, opts = {}) {
  return animate(el, KEYFRAMES.fadeIn, { duration: DUR.base, easing: EASE.out, ...opts });
}

export function fadeOut(el, opts = {}) {
  return animate(el, KEYFRAMES.fadeOut, { duration: DUR.quick, easing: EASE.out, ...opts });
}

export function popIn(el, opts = {}) {
  return animate(el, KEYFRAMES.popIn, { duration: DUR.medium, easing: EASE.spring, ...opts });
}

/** Button press scale using WAAPI (for elements that should not rely on :active). */
export function press(el, { scale = 0.94, duration = DUR.quick } = {}) {
  return animate(
    el,
    [{ transform: 'scale(1)' }, { transform: `scale(${scale})` }, { transform: 'scale(1)' }],
    { duration: duration * 2, easing: EASE.softSpring },
  );
}

/** Error / "nope" shake. */
export function shake(el, { amplitude = 7, duration = 320 } = {}) {
  return animate(
    el,
    [
      { transform: 'translate3d(0,0,0)' },
      { transform: `translate3d(${-amplitude}px,0,0)` },
      { transform: `translate3d(${amplitude * 0.8}px,0,0)` },
      { transform: `translate3d(${-amplitude * 0.5}px,0,0)` },
      { transform: 'translate3d(0,0,0)' },
    ],
    { duration, easing: EASE.out },
  );
}

/* ------------------------------------------------------------------ */
/* Stagger + scroll reveal                                             */
/* ------------------------------------------------------------------ */

/**
 * Staggered entrance for a list of elements using WAAPI delays.
 * @param {Iterable<Element>} elements
 * @param {object} [opts]
 * @returns {Animation[]}
 */
export function staggerIn(elements, {
  keyframes = KEYFRAMES.listItem,
  duration = DUR.medium,
  delay = 36,
  easing = EASE.out,
  maxDelay = 360,
  fill = 'backwards',
  from = 'start',
  reduce = true,
} = {}) {
  const list = Array.from(elements || []).filter(Boolean);
  if (!list.length || (reduce && prefersReducedMotion())) return [];
  if (from === 'end') list.reverse();
  const anims = [];
  list.forEach((el, i) => {
    const anim = animate(el, keyframes, {
      duration,
      delay: Math.min(i * delay, maxDelay),
      easing,
      fill,
      reduce,
    });
    if (anim) anims.push(anim);
  });
  return anims;
}

/**
 * Animate elements once when they scroll into view.
 * @param {Element|Document} root
 * @param {object} [opts]
 * @returns {() => void} disconnect
 */
export function revealOnScroll(root = document, {
  selector = '[data-reveal]',
  threshold = 0.12,
  rootMargin = '0px 0px -8% 0px',
  keyframes = KEYFRAMES.slideUp,
  duration = DUR.slow,
  delay = 0,
  once = true,
  onReveal,
} = {}) {
  const scope = root || document;
  const els = Array.from(scope.querySelectorAll(selector));
  if (!els.length) return () => {};
  if (prefersReducedMotion() || typeof IntersectionObserver !== 'function') {
    els.forEach((el) => el.classList.add('is-revealed'));
    return () => {};
  }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      const extra = Number(el.dataset.revealDelay || 0);
      animate(el, keyframes, {
        duration,
        delay: delay + extra,
        easing: EASE.out,
        fill: 'backwards',
      });
      el.classList.add('is-revealed');
      onReveal?.(el);
      if (once) io.unobserve(el);
    });
  }, { threshold, rootMargin });
  els.forEach((el) => io.observe(el));
  return () => io.disconnect();
}

/* ------------------------------------------------------------------ */
/* Ripple                                                              */
/* ------------------------------------------------------------------ */

/**
 * Spawn a material-style ripple inside `target` at the pointer position.
 * The span is removed automatically when the animation finishes.
 */
export function ripple(target, event, { color, duration = 520, opacity = 0.28 } = {}) {
  if (!target || prefersReducedMotion()) return null;
  if (event && event.button != null && event.button !== 0) return null;
  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = event && Number.isFinite(event.clientX) ? event.clientX - rect.left : rect.width / 2;
  const y = event && Number.isFinite(event.clientY) ? event.clientY - rect.top : rect.height / 2;
  const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
  const size = radius * 2;

  const cs = getComputedStyle(target);
  if (cs.position === 'static') target.style.position = 'relative';
  const needsClip = cs.overflow === 'visible' && cs.overflowX === 'visible' && cs.overflowY === 'visible';
  if (needsClip) target.style.overflow = 'hidden';

  const span = document.createElement('span');
  span.className = 'mk-ripple';
  span.setAttribute('aria-hidden', 'true');
  Object.assign(span.style, {
    position: 'absolute',
    left: `${x - radius}px`,
    top: `${y - radius}px`,
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: '50%',
    pointerEvents: 'none',
    background: color || 'currentColor',
    opacity: '0',
    transform: 'scale(0.1)',
    willChange: 'transform, opacity',
  });
  target.appendChild(span);
  const anim = span.animate(
    [
      { transform: 'scale(0.1)', opacity },
      { transform: 'scale(1)', opacity: 0 },
    ],
    { duration, easing: EASE.out, fill: 'forwards' },
  );
  const remove = () => span.remove();
  anim.finished.then(remove, remove);
  return span;
}

/**
 * Delegated ripple for buttons/accented rows.
 * @returns {() => void} detach
 */
export function attachRipples(root = document, {
  selector = '[data-ripple], .btn, .icon-btn, .segmented__opt, .chat-row, .act-like, .rail-btn',
  opacity = 0.16,
} = {}) {
  const onDown = (event) => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (!target || !root.contains(target)) return;
    if (target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    if (target.closest('[data-no-ripple]')) return;
    ripple(target, event, { opacity });
  };
  root.addEventListener('pointerdown', onDown, { passive: true });
  return () => root.removeEventListener('pointerdown', onDown);
}

/* ------------------------------------------------------------------ */
/* Haptics                                                             */
/* ------------------------------------------------------------------ */

export const HAPTIC = Object.freeze({
  selection: 6,
  light: 8,
  medium: 14,
  heavy: 22,
  success: Object.freeze([8, 26, 12]),
  warning: Object.freeze([14, 40, 14]),
});

let _hapticsEnabled = true;

export function setHaptics(enabled) {
  _hapticsEnabled = !!enabled;
}

export function hapticsEnabled() {
  return _hapticsEnabled;
}

/**
 * Fire a vibration where supported (Android Chrome / some PWAs).
 * Accepts a preset name, a number (ms) or a pattern array. Never throws.
 */
export function haptic(pattern = 'light') {
  if (!_hapticsEnabled) return false;
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav || typeof nav.vibrate !== 'function') return false;
    const value = typeof pattern === 'string' ? HAPTIC[pattern] ?? HAPTIC.light : pattern;
    return nav.vibrate(value);
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Scroll lock                                                         */
/* ------------------------------------------------------------------ */

let _scrollLocks = 0;
let _scrollSaved = null;

/**
 * Lock page scroll while overlays are open. Nested-safe.
 * Returns an idempotent unlock function.
 */
export function lockScroll() {
  if (typeof document === 'undefined') return () => {};
  if (_scrollLocks === 0) {
    const html = document.documentElement;
    const body = document.body;
    const sbw = Math.max(0, window.innerWidth - html.clientWidth);
    _scrollSaved = {
      htmlOverflow: html.style.overflow,
      htmlPaddingRight: html.style.paddingRight,
      bodyOverflow: body.style.overflow,
      bodyPaddingRight: body.style.paddingRight,
      scrollbarWidth: sbw,
    };
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (sbw > 0) {
      const current = parseFloat(getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${current + sbw}px`;
    }
  }
  _scrollLocks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    _scrollLocks = Math.max(0, _scrollLocks - 1);
    if (_scrollLocks === 0 && _scrollSaved && typeof document !== 'undefined') {
      const { htmlOverflow, htmlPaddingRight, bodyOverflow, bodyPaddingRight } = _scrollSaved;
      document.documentElement.style.overflow = htmlOverflow;
      document.documentElement.style.paddingRight = htmlPaddingRight;
      document.body.style.overflow = bodyOverflow;
      document.body.style.paddingRight = bodyPaddingRight;
      _scrollSaved = null;
    }
  };
}

/* ------------------------------------------------------------------ */
/* Inert helper                                                        */
/* ------------------------------------------------------------------ */

const _inertCounts = new WeakMap();

/** Mark an element inert/aria-hidden without clobbering previous state. */
export function setInert(el, on = true) {
  if (!el) return;
  const id = el;
  const prev = _inertCounts.get(id) || { count: 0, hadInert: 'inert' in el, inert: !!el.inert, aria: el.getAttribute('aria-hidden') };
  _inertCounts.set(id, prev);
  if (on) {
    prev.count += 1;
    if ('inert' in el) el.inert = true;
    el.setAttribute('aria-hidden', 'true');
  } else {
    prev.count = Math.max(0, prev.count - 1);
    if (prev.count === 0) {
      if ('inert' in el) el.inert = prev.inert;
      if (prev.aria == null) el.removeAttribute('aria-hidden');
      else el.setAttribute('aria-hidden', prev.aria);
      _inertCounts.delete(id);
    }
  }
}

/** Collect visible, focusable descendants in DOM order. */
export function focusable(root) {
  if (!root) return [];
  const selector = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'iframe',
    'audio[controls]',
    'video[controls]',
    '[contenteditable]:not([contenteditable="false"])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(root.querySelectorAll(selector)).filter((el) => {
    if (el.hasAttribute('inert') || el.closest('[inert]')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0 || el === document.activeElement;
  });
}

/**
 * Trap focus inside a container (dialog, sheet, lightbox).
 *
 * @param {Element} container
 * @param {object} [opts]
 * @param {() => void} [opts.onEscape]
 * @param {Element|string|(() => Element|null)} [opts.initialFocus]
 * @param {boolean} [opts.returnFocus=true]
 * @param {boolean} [opts.autoFocus=true]
 * @returns {{release: (restore?: boolean) => void, focusFirst: () => void, refresh: () => void}}
 */
export function createFocusTrap(container, {
  onEscape,
  initialFocus,
  returnFocus = true,
  autoFocus = true,
} = {}) {
  const previous = typeof document !== 'undefined' ? document.activeElement : null;
  let released = false;

  const resolveInitial = () => {
    if (typeof initialFocus === 'function') return initialFocus();
    if (typeof initialFocus === 'string') return container.querySelector(initialFocus);
    return initialFocus || null;
  };

  const focusFirst = () => {
    const explicit = resolveInitial();
    if (explicit && typeof explicit.focus === 'function' && container.contains(explicit)) {
      explicit.focus({ preventScroll: true });
      return;
    }
    const items = focusable(container);
    if (items.length) {
      items[0].focus({ preventScroll: true });
      return;
    }
    if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
    container.focus({ preventScroll: true });
  };

  const onKeydown = (event) => {
    if (released) return;
    if (event.key === 'Escape') {
      if (onEscape) {
        event.preventDefault();
        event.stopPropagation();
        onEscape(event);
      }
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusable(container);
    if (!items.length) {
      event.preventDefault();
      focusFirst();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !container.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (active === last || !container.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  const onFocusIn = (event) => {
    if (released) return;
    if (container.contains(event.target)) return;
    focusFirst();
  };

  container.addEventListener('keydown', onKeydown);
  document.addEventListener('focusin', onFocusIn);

  if (autoFocus) {
    // Defer so entrance layout exists and CSS display is applied.
    requestAnimationFrame(() => {
      if (!released) focusFirst();
    });
  }

  return {
    focusFirst,
    refresh() {},
    release(restore = returnFocus) {
      if (released) return;
      released = true;
      container.removeEventListener('keydown', onKeydown);
      document.removeEventListener('focusin', onFocusIn);
      if (restore && previous && typeof previous.focus === 'function' && previous.isConnected) {
        try { previous.focus({ preventScroll: true }); } catch (_) {}
      }
    },
  };
}
