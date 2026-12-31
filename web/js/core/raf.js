/**
 * core/raf.js — rAF scheduling + coalescing helpers.
 * One animation clock for drag moves, scroll handlers and tweens.
 */

export function raf(callback) {
  return requestAnimationFrame(callback);
}

export function caf(id) {
  if (id) cancelAnimationFrame(id);
}

export function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Coalesce calls into one rAF; the latest arguments win.
 * Returns a function with `.cancel()` and `.flush()`.
 */
export function rafThrottle(fn) {
  let frame = 0;
  let lastArgs = null;
  let lastThis = null;
  const wrapped = function (...args) {
    lastArgs = args;
    lastThis = this;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const argsNow = lastArgs;
      const thisNow = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(thisNow, argsNow);
    });
  };
  wrapped.cancel = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastArgs = null;
  };
  wrapped.flush = () => {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    const argsNow = lastArgs;
    const thisNow = lastThis;
    lastArgs = null;
    lastThis = null;
    fn.apply(thisNow, argsNow);
  };
  return wrapped;
}

/**
 * Lightweight ticker for per-frame animation (progress bars, waveform levels).
 * callback(dtMs, elapsedMs). Returns { stop() }.
 */
export function createTicker(callback, { fps = 0 } = {}) {
  let id = 0;
  let last = 0;
  let elapsed = 0;
  let stopped = false;
  const minDelta = fps > 0 ? 1000 / fps : 0;

  function frame(now) {
    if (stopped) return;
    if (!last) last = now;
    let dt = now - last;
    if (dt < 0) dt = 0;
    if (dt >= minDelta) {
      last = now;
      elapsed += dt;
      callback(dt, elapsed);
    }
    id = requestAnimationFrame(frame);
  }
  id = requestAnimationFrame(frame);
  return {
    stop() {
      stopped = true;
      if (id) cancelAnimationFrame(id);
      id = 0;
    },
    get running() { return !stopped; },
  };
}
