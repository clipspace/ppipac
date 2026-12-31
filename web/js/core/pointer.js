/**
 * core/pointer.js — unified pointer drag + tap recognizers.
 *
 * Pointer Events only (touch, pen, mouse). Moves are coalesced to rAF.
 * Direction lock after `lockThreshold` px; `lockAxis: 'x' | 'y'` aborts the
 * gesture when the initial direction is on the other axis (so vertical scroll
 * wins without ever calling preventDefault).
 *
 * Returns an unsubscribe function from onPointerDrag/onTap.
 */
import { raf, caf } from './raf.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function velocityFromSamples(samples, x, y, t) {
  const first = samples[0];
  const last = samples[samples.length - 1];
  const dt = Math.max(t - first.t, 1);
  const window = Math.min(dt, 100);
  // Recent window only (last ~100ms) for fling velocity.
  let ref = first;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (t - samples[i].t > window || samples[i].t - samples[0].t < 0) { ref = samples[i]; break; }
  }
  if (t - ref.t > window + 20) ref = last;
  const ddt = Math.max(t - ref.t, 8);
  return {
    vx: ((x - ref.x) / ddt) * 1000,
    vy: ((y - ref.y) / ddt) * 1000,
  };
}

/**
 * onPointerDrag(el, { start, move, lock, end, cancel }, opts)
 * handlers receive a snapshot:
 *   { x, y, dx, dy, vx, vy, startX, startY, axis, pointerType, target, event, elapsed }
 * opts: { lockAxis, lockThreshold=8, filter, capture=true, ignoreNonPrimary=true }
 */
export function onPointerDrag(el, handlers = {}, opts = {}) {
  if (!el) return () => {};
  const {
    lockAxis = null,
    lockThreshold = 8,
    filter = null,
    capture = true,
    ignoreNonPrimary = true,
  } = opts;

  let state = null;
  let frame = 0;
  let pending = null;
  let moveHandler = null;

  function snapshot(extra = {}) {
    const t = now();
    const { vx, vy } = velocityFromSamples(state.samples, state.x, state.y, t);
    return {
      x: state.x, y: state.y,
      dx: state.x - state.startX,
      dy: state.y - state.startY,
      vx, vy,
      startX: state.startX, startY: state.startY,
      axis: state.axis,
      pointerType: state.pointerType,
      target: state.target,
      event: state.lastEvent,
      elapsed: t - state.startTime,
      ...extra,
    };
  }

  function pushSample() {
    const t = now();
    state.samples.push({ x: state.x, y: state.y, t });
    while (state.samples.length > 12) state.samples.shift();
    const cutoff = t - 140;
    while (state.samples.length > 2 && state.samples[0].t < cutoff) state.samples.shift();
  }

  function flushMove() {
    frame = 0;
    if (!state || !pending || state.abandoned || !state.locked) return;
    pushSample();
    handlers.move?.(snapshot());
  }

  function onMove(event) {
    if (!state || (event.pointerId !== undefined && event.pointerId !== state.pointerId)) return;
    state.lastEvent = event;
    state.x = event.clientX;
    state.y = event.clientY;
    const dx = state.x - state.startX;
    const dy = state.y - state.startY;

    if (!state.locked) {
      if (Math.hypot(dx, dy) < lockThreshold) return;
      const axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (lockAxis && axis !== lockAxis) {
        state.abandoned = true;
        cleanup();
        return;
      }
      state.axis = axis;
      state.locked = true;
      pushSample();
      const snap = snapshot();
      if (handlers.lock?.(snap) === false) {
        state.abandoned = true;
        cleanup();
        return;
      }
    }
    pending = true;
    if (!frame) frame = raf(flushMove);
  }

  function onUp(event) {
    if (!state || (event.pointerId !== undefined && event.pointerId !== state.pointerId)) return;
    if (frame) { caf(frame); frame = 0; }
    if (pending && state.locked && !state.abandoned) {
      pending = null;
      state.lastEvent = event;
      state.x = event.clientX;
      state.y = event.clientY;
      pushSample();
      const snap = snapshot({ cancelled: false });
      cleanup();
      handlers.end?.(snap);
      return;
    }
    pending = null;
    const wasAbandoned = state.abandoned || !state.locked;
    cleanup();
    if (!wasAbandoned) handlers.end?.(snapshot({ cancelled: false }));
  }

  function onCancel(event) {
    if (!state || (event.pointerId !== undefined && event.pointerId !== state.pointerId)) return;
    const snap = state.locked ? snapshot({ cancelled: true, event }) : null;
    if (frame) { caf(frame); frame = 0; }
    pending = null;
    cleanup();
    if (snap) handlers.cancel?.(snap);
  }

  function cleanup() {
    if (frame) { caf(frame); frame = 0; }
    pending = null;
    if (state) {
      try {
        if (capture && state.captured && el.hasPointerCapture?.(state.pointerId)) {
          el.releasePointerCapture(state.pointerId);
        }
      } catch { /* noop */ }
    }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    state = null;
    moveHandler = null;
  }

  function onDown(event) {
    if (state) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (ignoreNonPrimary && event.isPrimary === false) return;
    if (filter && !filter(event)) return;
    const t = now();
    state = {
      pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY,
      startTime: t,
      lastEvent: event,
      target: event.target,
      pointerType: event.pointerType || 'mouse',
      samples: [{ x: event.clientX, y: event.clientY, t }],
      locked: lockAxis === null,
      axis: lockAxis,
      abandoned: false,
      captured: false,
    };
    if (capture) {
      try {
        el.setPointerCapture?.(event.pointerId);
        state.captured = true;
      } catch { /* noop */ }
    }
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);

    moveHandler = onMove;
    if (state.locked) {
      handlers.start?.(snapshot());
    } else {
      handlers.start?.(snapshot());
    }
  }

  el.addEventListener('pointerdown', onDown);
  return () => {
    el.removeEventListener('pointerdown', onDown);
    if (moveHandler) window.removeEventListener('pointermove', moveHandler);
    cleanup();
  };
}

/**
 * onTap(el, handler, { threshold=8, time=400, filter })
 * Fires on pointerup when the pointer moved < threshold and pressed < time.
 */
export function onTap(el, handler, opts = {}) {
  const { threshold = 8, time = 400, filter = null } = opts;
  let start = null;
  function down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) return;
    if (filter && !filter(e)) return;
    start = { x: e.clientX, y: e.clientY, t: now(), target: e.target, pointerId: e.pointerId };
  }
  function up(e) {
    if (!start || e.pointerId !== start.pointerId) return;
    const s = start;
    start = null;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > threshold) return;
    if (now() - s.t > time) return;
    handler({ x: e.clientX, y: e.clientY, target: s.target, event: e });
  }
  function cancel() { start = null; }
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', cancel);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', cancel);
  };
}

/** Current velocity helper for custom multi-pointer handlers (pinch, reels). */
export function createVelocityTracker() {
  const samples = [];
  return {
    add(x, y, t = now()) {
      samples.push({ x, y, t });
      const cutoff = t - 120;
      while (samples.length > 2 && samples[0].t < cutoff) samples.shift();
    },
    velocity(t = now()) {
      if (samples.length < 2) return { vx: 0, vy: 0 };
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(t - first.t, 8);
      return { vx: ((last.x - first.x) / dt) * 1000, vy: ((last.y - first.y) / dt) * 1000 };
    },
    reset() { samples.length = 0; },
  };
}
