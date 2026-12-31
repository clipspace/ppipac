/**
 * gestures.js — unified PointerEvent gesture recognizers.
 *
 * Everything works with touch, pen and mouse through PointerEvent, uses
 * passive listeners unless preventDefault is truly required, and never
 * reads layout inside a move loop.
 *
 * Units: distances in CSS px, velocity in px/s, time in ms.
 *
 * Recognizers:
 *   onDrag(el, handlers, opts)          raw drag with axis lock + slop
 *   onSwipe(el, handlers, opts)         directional swipe w/ threshold + velocity + edge zone
 *   onTap(el, cb, opts)                 tap / click-equivalent for pointer
 *   onDoubleTap(el, cb, opts)           double tap (optionally reporting single taps)
 *   onLongPress(el, cb, opts)           press-and-hold + right-click / context menu
 *   dragToDismiss(el, handlers, opts)   sheet / viewer drag-to-dismiss math
 *   createZoomPan(target, opts)         pinch zoom, pan, wheel zoom, double-tap zoom
 *   createPullToRefresh(el, opts)       pull-down refresh state machine
 */

import {
  clamp,
  rubberBand,
  animateSpring,
  animateValue,
  DUR,
  EASE,
  SPRING,
  prefersReducedMotion,
  haptic,
  now,
} from './animations.js';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

export function isCoarsePointer() {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  } catch (_) {
    return false;
  }
}

export function supportsPointer() {
  return typeof window !== 'undefined' && 'PointerEvent' in window;
}

function _matchesPointerType(option, pointerType) {
  if (!option || option === 'all' || option === 'any') return true;
  if (Array.isArray(option)) return option.includes(pointerType);
  return option === pointerType;
}

function _closestInteractive(target, el) {
  if (!(target instanceof Element)) return null;
  return target.closest('a, button, input, textarea, select, [contenteditable="true"], [data-gesture-ignore]');
}

/** Remember to swallow the click that follows a drag so buttons don't fire. */
function _swallowNextClick() {
  let timer = 0;
  const onClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    cleanup();
  };
  const cleanup = () => {
    window.removeEventListener('click', onClick, true);
    if (timer) clearTimeout(timer);
    timer = 0;
  };
  timer = setTimeout(cleanup, 80);
  window.addEventListener('click', onClick, true);
}

/**
 * Velocity tracker over a sliding time window. `velocity()` returns px/s.
 */
export function velocityTracker(windowMs = 100) {
  let samples = [];
  let last = { vx: 0, vy: 0 };
  const add = (x, y, t = now()) => {
    samples.push({ x, y, t });
    const cutoff = t - windowMs;
    while (samples.length > 2 && samples[0].t < cutoff) samples.shift();
  };
  const reset = () => {
    samples = [];
    last = { vx: 0, vy: 0 };
  };
  const velocity = () => {
    if (samples.length < 2) return last;
    const a = samples[0];
    const b = samples[samples.length - 1];
    const dt = (b.t - a.t) / 1000;
    if (dt < 0.008) return last;
    last = {
      vx: (b.x - a.x) / dt,
      vy: (b.y - a.y) / dt,
    };
    return last;
  };
  return { add, reset, velocity };
}

/* ------------------------------------------------------------------ */
/* onDrag — low-level single-pointer drag                              */
/* ------------------------------------------------------------------ */

/**
 * @param {Element} el
 * @param {object} handlers {onStart, onMove, onEnd, onCancel}
 * @param {object} [opts]
 * @param {'both'|'x'|'y'} [opts.axis='both']
 * @param {number} [opts.slop=6] px before the drag is recognized
 * @param {'all'|'mouse'|'touch'|'pen'} [opts.pointerTypes='all']
 * @param {(ev: PointerEvent) => boolean} [opts.filter] return false to ignore
 * @param {string|null} [opts.touchAction] applied to el while recognizer lives
 * @param {boolean} [opts.preventDefault=false]
 * @param {number} [opts.button=0]
 * @param {boolean} [opts.capture=false] setPointerCapture on the element
 * @returns {{destroy: () => void, cancel: () => void, isDragging: () => boolean}}
 */
export function onDrag(el, handlers = {}, opts = {}) {
  const {
    axis = 'both',
    slop = 6,
    pointerTypes = 'all',
    filter = null,
    touchAction = null,
    preventDefault = false,
    button = 0,
    capture = false,
  } = opts;
  const h = handlers || {};
  let destroyed = false;
  let active = null; // {pointerId, startX, startY, x, y, target, started, lockedAxis, tracker, startT}
  let previousTouchAction = null;

  if (touchAction && el && el.style) {
    previousTouchAction = el.style.touchAction;
    el.style.touchAction = touchAction;
  }

  const onDown = (event) => {
    if (destroyed || active) return;
    if (pointerTypes === 'mouse' && event.pointerType !== 'mouse') return;
    if (pointerTypes !== 'all' && pointerTypes !== 'mouse' && event.pointerType === 'mouse') return;
    if (!_matchesPointerType(pointerTypes, event.pointerType)) return;
    if (event.button != null && event.button !== button) return;
    if (!event.isPrimary) return;
    if (filter && filter(event) === false) return;
    active = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      target: event.target,
      started: false,
      lockedAxis: axis === 'both' ? null : axis,
      tracker: velocityTracker(100),
      startT: now(),
      pointerType: event.pointerType || 'mouse',
    };
    active.tracker.add(event.clientX, event.clientY);
    window.addEventListener('pointermove', onMove, preventDefault ? { passive: false } : { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });
    if (capture) {
      try { el.setPointerCapture(event.pointerId); } catch (_) {}
    }
  };

  const buildCtx = (event) => {
    const dx = active.x - active.startX;
    const dy = active.y - active.startY;
    const v = active.tracker.velocity();
    return {
      dx,
      dy,
      x: active.x,
      y: active.y,
      startX: active.startX,
      startY: active.startY,
      vx: v.vx,
      vy: v.vy,
      pointerId: active.pointerId,
      pointerType: active.pointerType,
      target: active.target,
      axis: active.lockedAxis || (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'),
      event,
      elapsed: now() - active.startT,
    };
  };

  const onMove = (event) => {
    if (!active || event.pointerId !== active.pointerId) {
      if (active && event.pointerType !== 'mouse') {
        // A second finger touched down: this is a pinch, not a drag.
        _abort(event);
      }
      return;
    }
    active.x = event.clientX;
    active.y = event.clientY;
    active.tracker.add(active.x, active.y);

    if (!active.started) {
      const dx = active.x - active.startX;
      const dy = active.y - active.startY;
      const primary = axis === 'x' ? Math.abs(dx) : axis === 'y' ? Math.abs(dy) : Math.hypot(dx, dy);
      if (primary < slop) return;
      active.started = true;
      if (axis === 'both' && !active.lockedAxis) {
        active.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      }
      if (preventDefault && event.cancelable) event.preventDefault();
      try { h.onStart?.(buildCtx(event)); } catch (err) { console.error(err); }
      if (!active) return;
    }
    if (preventDefault && event.cancelable) event.preventDefault();
    try { h.onMove?.(buildCtx(event)); } catch (err) { console.error(err); }
  };

  const detach = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };

  const onUp = (event) => {
    if (!active || event.pointerId !== active.pointerId) return;
    const ctx = active;
    const started = ctx.started;
    if (started) {
      // One last sample at the release point.
      ctx.x = event.clientX;
      ctx.y = event.clientY;
      ctx.tracker.add(event.clientX, event.clientY);
      const final = buildCtx(event);
      active = null;
      detach();
      _swallowNextClick();
      try { h.onEnd?.(final); } catch (err) { console.error(err); }
    } else {
      active = null;
      detach();
    }
  };

  function _abort(event) {
    if (!active) return;
    const ctx = active;
    active = null;
    detach();
    if (ctx.started) {
      try { h.onCancel?.(buildCtx(event)); } catch (err) { console.error(err); }
      _swallowNextClick();
    }
  }

  const onCancel = (event) => {
    if (!active || event.pointerId !== active.pointerId) return;
    _abort(event);
  };

  el.addEventListener('pointerdown', onDown, { passive: true });

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      _abort({ pointerId: active?.pointerId, clientX: active?.x || 0, clientY: active?.y || 0 });
      el.removeEventListener('pointerdown', onDown);
      if (touchAction && el.style) el.style.touchAction = previousTouchAction ?? '';
    },
    cancel() {
      _abort({ pointerId: active?.pointerId, clientX: active?.x || 0, clientY: active?.y || 0 });
    },
    isDragging: () => !!(active && active.started),
  };
}

/* ------------------------------------------------------------------ */
/* onSwipe — directional swipe with threshold, velocity, edge zone     */
/* ------------------------------------------------------------------ */

function _parseDirs(dir) {
  if (!dir || dir === 'both' || dir === 'any') return null;
  return Array.isArray(dir) ? new Set(dir) : new Set([dir]);
}

/**
 * @param {Element} el
 * @param {object} handlers {onStart, onMove, onEnd, onCancel} — receive a swipe context
 * @param {object} [opts]
 * @param {'x'|'y'|'both'} [opts.axis='x']
 * @param {'both'|'left'|'right'|'up'|'down'|string[]} [opts.dir='both']
 * @param {number} [opts.threshold=56] px needed to commit
 * @param {number} [opts.velocity=500] px/s needed to commit
 * @param {number|null} [opts.edge=null] start only within N px of the element edge (axis x)
 * @param {'left'|'right'|'both'} [opts.edgeSide='both']
 * @param {number} [opts.slop=8]
 * @param {string|null} [opts.touchAction=null]
 * @param {(ev: PointerEvent) => boolean} [opts.filter]
 * @param {boolean} [opts.preventDefault=false]
 * @param {'all'|'mouse'|'touch'|'pen'} [opts.pointerTypes='all']
 */
export function onSwipe(el, handlers = {}, opts = {}) {
  const {
    axis = 'x',
    dir = 'both',
    threshold = 56,
    velocity = 500,
    edge = null,
    edgeSide = 'both',
    slop = 8,
    touchAction = null,
    filter = null,
    preventDefault = false,
    pointerTypes = 'all',
  } = opts;
  const allowed = _parseDirs(dir);
  const h = handlers || {};

  const envelope = (ctx) => {
    const ax = axis === 'both' ? ctx.axis : axis;
    const d = ax === 'y' ? ctx.dy : ctx.dx;
    const v = ax === 'y' ? ctx.vy : ctx.vx;
    let direction = null;
    if (ax === 'y') direction = d < 0 ? 'up' : d > 0 ? 'down' : null;
    else direction = d < 0 ? 'left' : d > 0 ? 'right' : null;
    const sign = ax === 'y' ? Math.sign(ctx.dy) : Math.sign(ctx.dx);
    const signedV = v * (sign || 0) || v;
    const absD = Math.abs(d);
    const dirAllowed = !allowed || !direction || allowed.has(direction);
    const progress = clamp(absD / threshold, 0, 1);
    return {
      ...ctx,
      swipeAxis: ax,
      delta: d,
      absDelta: absD,
      direction,
      allowed: dirAllowed,
      progress,
      signedVelocity: signedV,
      velocity: v,
      committed: !!dirAllowed && (absD >= threshold || (sign !== 0 && signedV >= velocity)),
    };
  };

  const edgeFilter = (event) => {
    if (edge != null) {
      const rect = el.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const nearLeft = x <= edge;
      const nearRight = x >= rect.width - edge;
      if (edgeSide === 'left' && !nearLeft) return false;
      if (edgeSide === 'right' && !nearRight) return false;
      if (edgeSide === 'both' && !nearLeft && !nearRight) return false;
    }
    if (filter) return filter(event) !== false;
    return true;
  };

  let dragging = false;
  let rejected = false;
  const drag = onDrag(el, {
    onStart(ctx) {
      const env = envelope(ctx);
      // Reject swipes that start in the wrong direction for this recognizer.
      if (allowed && env.direction && !allowed.has(env.direction)) {
        rejected = true;
        drag.cancel();
        return;
      }
      dragging = true;
      try { h.onStart?.(env); } catch (err) { console.error(err); }
    },
    onMove(ctx) {
      if (!dragging || rejected) return;
      try { h.onMove?.(envelope(ctx)); } catch (err) { console.error(err); }
    },
    onEnd(ctx) {
      if (!dragging || rejected) { rejected = false; return; }
      dragging = false;
      try { h.onEnd?.(envelope(ctx)); } catch (err) { console.error(err); }
    },
    onCancel(ctx) {
      if (!dragging || rejected) { rejected = false; return; }
      dragging = false;
      try { h.onCancel?.(envelope(ctx)); } catch (err) { console.error(err); }
    },
  }, { axis, slop, pointerTypes, filter: edgeFilter, touchAction, preventDefault });

  return drag;
}

/* ------------------------------------------------------------------ */
/* Tap / double tap / long press                                       */
/* ------------------------------------------------------------------ */

/**
 * Tap recognizer built on pointer events (no 300ms click delay).
 * @returns {{destroy: () => void}}
 */
export function onTap(el, cb, {
  maxMove = 10,
  maxDuration = 600,
  pointerTypes = 'all',
  filter = null,
} = {}) {
  let active = null;
  const onDown = (event) => {
    if (!_matchesPointerType(pointerTypes, event.pointerType)) return;
    if (event.button != null && event.button !== 0) return;
    if (!event.isPrimary) return;
    if (filter && filter(event) === false) return;
    active = { id: event.pointerId, x: event.clientX, y: event.clientY, t: now(), target: event.target };
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
  };
  const onMove = (event) => {
    if (!active || event.pointerId !== active.id) return;
    if (Math.hypot(event.clientX - active.x, event.clientY - active.y) > maxMove) cancel();
  };
  const onUp = (event) => {
    if (!active || event.pointerId !== active.id) return;
    const ctx = active;
    cancel();
    if (Math.hypot(event.clientX - ctx.x, event.clientY - ctx.y) > maxMove) return;
    if (now() - ctx.t > maxDuration) return;
    cb?.({
      x: event.clientX,
      y: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      target: ctx.target,
      pointerType: event.pointerType,
      event,
    });
  };
  const onCancel = (event) => {
    if (active && event.pointerId === active.id) cancel();
  };
  const cancel = () => {
    active = null;
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('pointermove', onMove);
  };
  el.addEventListener('pointerdown', onDown, { passive: true });
  return {
    destroy() {
      cancel();
      el.removeEventListener('pointerdown', onDown);
    },
  };
}

/**
 * Double-tap recognizer. When `opts.onTap` is provided, single taps are
 * reported after `delay` ms so double taps never trigger a single action.
 *
 * @param {Element} el
 * @param {(ctx: {x:number,y:number,target:EventTarget,event:PointerEvent}) => void} cb double tap
 * @param {object} [opts] {onTap, delay=280, maxMove=12, maxDuration=320, filter}
 * @returns {{destroy: () => void, cancelPending: () => void}}
 */
export function onDoubleTap(el, cb, {
  onTap: onSingle = null,
  delay = 280,
  maxMove = 12,
  maxDuration = 320,
  pointerTypes = 'all',
  filter = null,
} = {}) {
  let active = null;
  let pending = null; // {x, y, target, event, timer}
  let suppressTap = false;

  const clearPending = (fire = false) => {
    if (!pending) return;
    clearTimeout(pending.timer);
    const p = pending;
    pending = null;
    if (fire && onSingle) onSingle({ x: p.x, y: p.y, target: p.target, event: p.event });
  };

  const onDown = (event) => {
    if (!_matchesPointerType(pointerTypes, event.pointerType)) return;
    if (event.button != null && event.button !== 0) return;
    if (!event.isPrimary) {
      suppressTap = true;
      return;
    }
    if (filter && filter(event) === false) return;
    active = { id: event.pointerId, x: event.clientX, y: event.clientY, t: now(), target: event.target };
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
  };
  const onMove = (event) => {
    if (!active || event.pointerId !== active.id) return;
    if (Math.hypot(event.clientX - active.x, event.clientY - active.y) > maxMove) {
      cancelActive();
      suppressTap = true;
    }
  };
  const cancelActive = () => {
    active = null;
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('pointermove', onMove);
  };
  const onCancel = (event) => {
    if (active && event.pointerId === active.id) {
      cancelActive();
      suppressTap = true;
    }
  };
  const onUp = (event) => {
    if (!active || event.pointerId !== active.id) return;
    const ctx = active;
    cancelActive();
    if (suppressTap) {
      suppressTap = false;
      return;
    }
    const dist = Math.hypot(event.clientX - ctx.x, event.clientY - ctx.y);
    if (dist > maxMove || now() - ctx.t > maxDuration) {
      clearPending(false);
      return;
    }
    const point = { x: event.clientX, y: event.clientY, target: ctx.target, event };
    if (pending) {
      const near = Math.hypot(point.x - pending.x, point.y - pending.y) <= 32;
      if (near) {
        clearPending(false);
        try { cb?.(point); } catch (err) { console.error(err); }
        return;
      }
      clearPending(true);
    }
    if (onSingle) {
      const entry = { ...point, timer: 0 };
      pending = entry;
      pending.timer = setTimeout(() => {
        if (pending === entry) {
          pending = null;
          try { onSingle({ x: entry.x, y: entry.y, target: entry.target, event: entry.event }); } catch (err) { console.error(err); }
        }
      }, delay);
    } else {
      // No single-tap consumer: remember the tap for `delay` to catch a second one.
      const entry = { ...point, timer: 0 };
      pending = entry;
      pending.timer = setTimeout(() => { if (pending === entry) pending = null; }, delay);
    }
  };

  el.addEventListener('pointerdown', onDown, { passive: true });
  return {
    destroy() {
      cancelActive();
      clearPending(false);
      el.removeEventListener('pointerdown', onDown);
    },
    cancelPending() { clearPending(false); },
  };
}

/**
 * Long-press (press and hold) + right-click / context-menu recognizer.
 * Calls `cb({x, y, clientX, clientY, target, source, event, pointerType})`.
 *
 * @param {Element} el
 * @param {Function} cb
 * @param {object} [opts]
 * @param {number} [opts.delay=450]
 * @param {number} [opts.moveTolerance=10]
 * @param {boolean} [opts.contextMenu=true] also react to contextmenu (mouse right-click / keyboard)
 * @param {string|null} [opts.hapticPattern=null] haptic preset to fire when triggered
 * @param {(ev: Event) => boolean} [opts.filter]
 * @param {'all'|'mouse'|'touch'|'pen'} [opts.pointerTypes='all']
 * @returns {{destroy: () => void, cancel: () => void}}
 */
export function onLongPress(el, cb, {
  delay = 450,
  moveTolerance = 10,
  contextMenu = true,
  hapticPattern = null,
  filter = null,
  pointerTypes = 'all',
} = {}) {
  let timer = 0;
  let active = null;
  let firedAt = 0;
  let firedByTouch = false;
  let swallowClickUntil = 0;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = 0;
    active = null;
    window.removeEventListener('pointermove', onMove, { passive: true });
    window.removeEventListener('pointerup', onUp, { passive: true });
    window.removeEventListener('pointercancel', onCancel, { passive: true });
  };

  const fire = (event, source) => {
    const point = active || { startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, target: event.target, pointerType: 'mouse' };
    firedAt = now();
    firedByTouch = source === 'pointer' && point.pointerType !== 'mouse';
    swallowClickUntil = firedAt + 500;
    if (hapticPattern) haptic(hapticPattern);
    cb?.({
      x: point.x,
      y: point.y,
      clientX: point.x,
      clientY: point.y,
      startX: point.startX,
      startY: point.startY,
      target: point.target,
      pointerType: point.pointerType,
      source,
      event,
    });
  };

  const onMove = (event) => {
    if (!active || event.pointerId !== active.id) return;
    active.x = event.clientX;
    active.y = event.clientY;
    if (Math.hypot(event.clientX - active.startX, event.clientY - active.startY) > moveTolerance) cancel();
  };
  const onUp = (event) => {
    if (active && event.pointerId === active.id) cancel();
  };
  const onCancel = (event) => {
    if (active && event.pointerId === active.id) cancel();
  };

  const onDown = (event) => {
    if (!_matchesPointerType(pointerTypes, event.pointerType)) return;
    if (event.button != null && event.button !== 0) return;
    if (!event.isPrimary) return;
    if (filter && filter(event) === false) return;
    if (firedAt && now() - firedAt < 350) return;
    cancel();
    active = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      target: event.target,
      pointerType: event.pointerType || 'mouse',
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });
    timer = setTimeout(() => {
      if (!active) return;
      const a = active;
      timer = 0;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      // Keep `active` briefly so contextmenu can reuse the coordinates, then clear.
      fire(event, 'pointer');
      active = null;
      void a;
    }, delay);
  };

  const onContextMenu = (event) => {
    const t = now();
    if (firedAt && t - firedAt < 700 && firedByTouch) {
      // Android fires contextmenu after a long-press; the sheet is already open.
      event.preventDefault();
      return;
    }
    if (t < swallowClickUntil) {
      event.preventDefault();
      return;
    }
    if (filter && filter(event) === false) return;
    if (!contextMenu) return;
    event.preventDefault();
    // Keyboard menu key / right click: position at pointer, or fall back to element center.
    if (event.clientX === 0 && event.clientY === 0 && el.getBoundingClientRect) {
      const r = el.getBoundingClientRect();
      active = {
        startX: r.left + r.width / 2,
        startY: r.top + r.height / 2,
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        target: el,
        pointerType: 'mouse',
      };
    } else {
      active = {
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        target: event.target,
        pointerType: 'mouse',
      };
    }
    firedByTouch = false;
    fire(event, 'contextmenu');
    active = null;
  };

  // Swallow the synthetic click that follows a long-press.
  const onClickCapture = (event) => {
    if (now() < swallowClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  el.addEventListener('pointerdown', onDown, { passive: true });
  el.addEventListener('contextmenu', onContextMenu);
  el.addEventListener('click', onClickCapture, true);

  return {
    destroy() {
      cancel();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('click', onClickCapture, true);
    },
    cancel,
  };
}

/* ------------------------------------------------------------------ */
/* dragToDismiss — sheets, viewers                                     */
/* ------------------------------------------------------------------ */

/**
 * Drag along one axis to dismiss. Movement in the dismiss direction is 1:1,
 * movement the other way is rubber-banded. Calls `onRelease` with a
 * `dismissed` flag driven by both distance ratio and release velocity.
 *
 * @param {Element} el
 * @param {object} handlers {onStart, onDrag, onRelease, onCancel}
 * @param {object} [opts]
 * @param {'y'|'x'} [opts.axis='y'] dismiss direction: down (y) or right (x)
 * @param {number} [opts.threshold=0.28] fraction of size needed to dismiss
 * @param {number} [opts.velocity=600] px/s needed to dismiss
 * @param {number|(() => number)} [opts.size] measured at drag start
 * @param {number} [opts.rubber=0.55]
 * @param {string|null} [opts.touchAction=null]
 * @param {(ev: PointerEvent) => boolean} [opts.filter]
 */
export function dragToDismiss(el, handlers = {}, opts = {}) {
  const {
    axis = 'y',
    threshold = 0.28,
    velocity = 600,
    size: sizeOpt = null,
    rubber = 0.55,
    touchAction = null,
    filter = null,
  } = opts;
  const h = handlers || {};
  let activeSize = 0;

  const measure = () => {
    if (typeof sizeOpt === 'function') return Math.max(1, sizeOpt());
    if (typeof sizeOpt === 'number') return Math.max(1, sizeOpt);
    if (axis === 'y') return Math.max(1, el.offsetHeight || el.getBoundingClientRect().height || 1);
    return Math.max(1, el.offsetWidth || el.getBoundingClientRect().width || 1);
  };

  const toState = (ctx) => {
    const raw = axis === 'y' ? ctx.dy : ctx.dx;
    const v = axis === 'y' ? ctx.vy : ctx.vx;
    const offset = raw >= 0 ? raw : rubberBand(raw, activeSize, rubber);
    const progress = clamp(offset / activeSize, 0, 1);
    const canDismiss = raw >= 0;
    const dismissed = canDismiss && (offset >= threshold * activeSize || v >= velocity);
    return { ...ctx, raw, offset, progress, velocity: v, dismissed };
  };

  return onDrag(el, {
    onStart(ctx) {
      activeSize = measure();
      try { h.onStart?.(toState(ctx)); } catch (err) { console.error(err); }
    },
    onMove(ctx) { try { h.onDrag?.(toState(ctx)); } catch (err) { console.error(err); } },
    onEnd(ctx) { try { h.onRelease?.(toState(ctx)); } catch (err) { console.error(err); } },
    onCancel(ctx) { try { h.onCancel?.(toState(ctx)); } catch (err) { console.error(err); } },
  }, { axis, slop: 5, filter, touchAction, capture: false });
}

/* ------------------------------------------------------------------ */
/* createZoomPan — pinch zoom, pan, wheel zoom, double-tap zoom        */
/* ------------------------------------------------------------------ */

/**
 * Transform controller for a full-bleed zoomable surface (media viewer,
 * inline feed media). It owns state `{scale, x, y}` (x/y are translation of
 * the content centre relative to the viewport centre) and reports changes
 * via `onChange(state, meta)`; the caller applies the CSS transform.
 *
 * @param {Element} target
 * @param {object} [opts]
 * @param {number} [opts.min=1]
 * @param {number} [opts.max=4]
 * @param {number} [opts.doubleTapScale=2.5]
 * @param {boolean} [opts.doubleTap=true]
 * @param {boolean} [opts.pan=true] single-finger pan while zoomed
 * @param {boolean} [opts.wheel=true] ctrl/trackpad-pinch wheel zoom
 * @param {boolean} [opts.wheelAlways=false] plain wheel also zooms
 * @param {boolean} [opts.inertia=true]
 * @param {Element|(() => {width:number,height:number})|null} [opts.viewport=null]
 * @param {string} [opts.restTouchAction='pan-y'] touch-action at scale 1
 * @param {string} [opts.zoomTouchAction='none'] touch-action while zoomed
 * @param {(state, meta) => void} [opts.onChange]
 * @param {(state, meta) => void} [opts.onStart]
 * @param {(state, meta) => void} [opts.onEnd]
 * @param {(ev: PointerEvent) => boolean} [opts.filter]
 */
export function createZoomPan(target, opts = {}) {
  const {
    min = 1,
    max = 4,
    doubleTapScale = 2.5,
    doubleTap = true,
    pan = true,
    wheel = true,
    wheelAlways = false,
    inertia = true,
    viewport = null,
    restTouchAction = 'pan-y',
    zoomTouchAction = 'none',
    onChange,
    onStart,
    onEnd,
    filter = null,
  } = opts;

  const state = { scale: 1, x: 0, y: 0 };
  const pointers = new Map();
  let mode = null; // 'pinch' | 'pan' | 'tap' | null
  let pinchStart = null;
  let panStart = null;
  let tapStart = null;
  let lastTap = null;
  let anim = null;
  let wheelTimer = 0;
  let destroyed = false;
  let lastMeta = { kind: 'init', animating: false };
  let tracker = velocityTracker(90);
  const prevTouchAction = target.style.touchAction;

  const applyTouchAction = () => {
    target.style.touchAction = state.scale > min + 0.001 ? zoomTouchAction : restTouchAction;
  };

  /** Viewport (untransformed) size — never the transformed target's own rect. */
  const viewportEl = () => {
    if (viewport && viewport.getBoundingClientRect) return viewport;
    if (typeof viewport === 'function') return null;
    return target.parentElement || target;
  };

  const viewportSize = () => {
    if (typeof viewport === 'function') return viewport();
    const el = viewportEl();
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) return { width: r.width, height: r.height };
    }
    return { width: target.clientWidth || 1, height: target.clientHeight || 1 };
  };

  const clampPan = (x, y, scale) => {
    const { width, height } = viewportSize();
    const maxX = Math.max(0, (width * (scale - 1)) / 2);
    const maxY = Math.max(0, (height * (scale - 1)) / 2);
    return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
  };

  const emit = (meta) => {
    lastMeta = meta;
    try { onChange?.({ ...state }, meta); } catch (err) { console.error(err); }
  };

  const stopAnim = () => {
    if (anim) {
      anim.cancel();
      anim = null;
    }
  };

  /** Animate to a target state (used by double-tap, reset, wheel settle). */
  const animateTo = (next, { duration = DUR.medium, easing = EASE.softSpring, kind = 'anim' } = {}) => {
    stopAnim();
    const from = { ...state };
    const to = { scale: clamp(next.scale, min, max), x: next.x, y: next.y };
    const useImmediate = prefersReducedMotion() || duration <= 0;
    if (useImmediate) {
      state.scale = to.scale;
      state.x = to.x;
      state.y = to.y;
      applyTouchAction();
      emit({ kind, animating: false });
      try { onEnd?.({ ...state }, { kind }); } catch (_) {}
      return;
    }
    try { onStart?.({ ...state }, { kind }); } catch (_) {}
    anim = animateValue({
      from: 0,
      to: 1,
      duration,
      easing,
      onUpdate(t) {
        state.scale = from.scale + (to.scale - from.scale) * t;
        const rawX = from.x + (to.x - from.x) * t;
        const rawY = from.y + (to.y - from.y) * t;
        if (state.scale > min + 0.001) {
          const c = clampPan(rawX, rawY, state.scale);
          state.x = c.x;
          state.y = c.y;
        } else {
          state.x = rawX;
          state.y = rawY;
        }
        emit({ kind, animating: true });
      },
      onComplete() {
        anim = null;
        state.scale = to.scale;
        state.x = to.x;
        state.y = to.y;
        applyTouchAction();
        emit({ kind, animating: false });
        try { onEnd?.({ ...state }, { kind }); } catch (_) {}
      },
    });
  };

  const zoomAround = (nextScale, px, py, viewportCenter) => {
    // Content point under (px,py) stays fixed while scaling.
    const s0 = state.scale || 1;
    const s1 = clamp(nextScale, min, max);
    const cx = px - viewportCenter.cx;
    const cy = py - viewportCenter.cy;
    const fx = (cx - state.x) / s0;
    const fy = (cy - state.y) / s0;
    let nx = cx - fx * s1;
    let ny = cy - fy * s1;
    if (s1 <= min + 0.0001) {
      nx = 0;
      ny = 0;
    } else {
      const c = clampPan(nx, ny, s1);
      nx = c.x;
      ny = c.y;
    }
    return { scale: s1, x: nx, y: ny };
  };

  const centerOfViewport = () => {
    const el = viewportEl();
    const r = el.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, left: r.left, top: r.top };
  };

  /* ---------------- pointer handling ---------------- */

  const onPointerDown = (event) => {
    if (destroyed) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (filter && filter(event) === false) return;
    stopAnim();
    try { target.setPointerCapture(event.pointerId); } catch (_) {}
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, t: now() });
    if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const vc = centerOfViewport();
      mode = 'pinch';
      tapStart = null;
      pinchStart = {
        dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        scale: state.scale,
        x: state.x,
        y: state.y,
        // midpoint relative to viewport centre
        mx: mid.x - vc.cx,
        my: mid.y - vc.cy,
      };
      try { onStart?.({ ...state }, { kind: 'pinch' }); } catch (_) {}
    } else if (pointers.size === 1) {
      const vc = centerOfViewport();
      const p = pointers.get(event.pointerId);
      tracker = velocityTracker(90);
      tracker.add(event.clientX, event.clientY);
      tapStart = { id: event.pointerId, x: event.clientX, y: event.clientY, t: now(), moved: false };
      if (state.scale > min + 0.001 && pan) {
        mode = 'pan';
        panStart = { x: state.x, y: state.y, px: event.clientX, py: event.clientY };
        try { onStart?.({ ...state }, { kind: 'pan' }); } catch (_) {}
      } else {
        mode = state.scale > min + 0.001 ? 'pan' : 'idle';
        panStart = { x: state.x, y: state.y, px: event.clientX, py: event.clientY };
        void vc;
      }
    }
  };

  const onPointerMove = (event) => {
    if (destroyed) return;
    const p = pointers.get(event.pointerId);
    if (!p) return;
    p.x = event.clientX;
    p.y = event.clientY;

    if (pointers.size >= 2 && mode === 'pinch' && pinchStart) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const vc = centerOfViewport();
      const mx = mid.x - vc.cx;
      const my = mid.y - vc.cy;
      const nextScale = clamp(pinchStart.scale * (dist / pinchStart.dist), min, max);
      // Keep the content point under the initial midpoint under the current midpoint.
      const k = nextScale / pinchStart.scale;
      let nx = mx - k * (pinchStart.mx - pinchStart.x);
      let ny = my - k * (pinchStart.my - pinchStart.y);
      if (nextScale <= min + 0.0001) {
        nx = 0;
        ny = 0;
      } else {
        const c = clampPan(nx, ny, nextScale);
        nx = c.x;
        ny = c.y;
      }
      state.scale = nextScale;
      state.x = nx;
      state.y = ny;
      applyTouchAction();
      emit({ kind: 'pinch', pointers: 2, distance: dist });
      return;
    }

    if (pointers.size === 1 && mode === 'pan' && panStart) {
      const dx = event.clientX - panStart.px;
      const dy = event.clientY - panStart.py;
      tracker.add(event.clientX, event.clientY);
      if (tapStart && Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) > 10) tapStart.moved = true;
      const c = clampPan(panStart.x + dx, panStart.y + dy, state.scale);
      state.x = c.x;
      state.y = c.y;
      emit({ kind: 'pan', pointers: 1 });
      return;
    }

    if (pointers.size === 1 && tapStart && !tapStart.moved) {
      if (Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) > 10) {
        tapStart.moved = true;
        // At scale 1 we don't pan, but report the gesture so callers can chain it.
      }
    }
  };

  const finishPointer = (event, cancelled) => {
    const p = pointers.get(event.pointerId);
    if (!p) return;
    pointers.delete(event.pointerId);
    try { target.releasePointerCapture(event.pointerId); } catch (_) {}

    if (mode === 'pinch') {
      if (pointers.size === 1) {
        // Continue as pan with the remaining finger (re-anchor).
        const [rem] = Array.from(pointers.values());
        mode = state.scale > min + 0.001 ? 'pan' : 'idle';
        panStart = { x: state.x, y: state.y, px: rem.x, py: rem.y };
        tracker = velocityTracker(90);
        tracker.add(rem.x, rem.y);
        tapStart = null;
        try { onStart?.({ ...state }, { kind: 'pan' }); } catch (_) {}
        return;
      }
      if (pointers.size === 0) {
        const wasMode = mode;
        mode = null;
        pinchStart = null;
        finishGesture(cancelled, 'pinch', 0, 0);
        void wasMode;
      }
      return;
    }

    if (pointers.size > 0) return;

    // Single pointer lifted.
    const wasMode = mode;
    mode = null;
    const isTap = !cancelled && tapStart && !tapStart.moved && now() - tapStart.t <= 320;
    const tap = tapStart;
    tapStart = null;
    panStart = null;

    if (isTap) {
      handleTap(tap, event);
      if (wasMode === 'pan') finishGesture(cancelled, 'pan', 0, 0);
      return;
    }
    if (wasMode === 'pan' || wasMode === 'idle') {
      // At scale 1, a quick tap was handled above; here we finish pan/pinch.
      if (wasMode === 'pan') {
        const v = cancelled ? { vx: 0, vy: 0 } : tracker.velocity();
        finishGesture(cancelled, 'pan', v.vx, v.vy);
      }
    }
  };

  const handleTap = (tap, event) => {
    if (!doubleTap) return;
    const t = now();
    if (lastTap && t - lastTap.t <= 300 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) <= 36) {
      lastTap = null;
      const vc = centerOfViewport();
      if (state.scale > min + 0.05) {
        animateTo({ scale: min, x: 0, y: 0 }, { duration: DUR.medium, easing: EASE.softSpring, kind: 'doubletap' });
      } else {
        const next = zoomAround(doubleTapScale, tap.x, tap.y, vc);
        animateTo(next, { duration: DUR.medium, easing: EASE.softSpring, kind: 'doubletap' });
      }
      return;
    }
    lastTap = { x: tap.x, y: tap.y, t };
    void event;
  };

  const finishGesture = (cancelled, kind, vx, vy) => {
    lastTap = lastTap && now() - lastTap.t <= 300 ? lastTap : null;
    if (!cancelled && kind === 'pan' && inertia && state.scale > min + 0.001) {
      const vc = centerOfViewport();
      void vc;
      const { width, height } = viewportSize();
      const decay = 0.18; // seconds of projected travel
      const projectedX = state.x + vx * decay;
      const projectedY = state.y + vy * decay;
      const c = clampPan(projectedX, projectedY, state.scale);
      if (Math.abs(c.x - state.x) > 1 || Math.abs(c.y - state.y) > 1) {
        emit({ kind: 'pan', animating: false });
        animateTo({ scale: state.scale, x: c.x, y: c.y }, { duration: DUR.slow, easing: EASE.out, kind: 'inertia' });
        void width;
        void height;
        return;
      }
    }
    if (state.scale <= min + 0.01) {
      if (Math.abs(state.x) > 0.5 || Math.abs(state.y) > 0.5 || Math.abs(state.scale - min) > 0.002) {
        animateTo({ scale: min, x: 0, y: 0 }, { duration: DUR.quick, easing: EASE.out, kind: 'settle' });
        return;
      }
      state.scale = min;
      state.x = 0;
      state.y = 0;
    } else {
      const c = clampPan(state.x, state.y, state.scale);
      if (c.x !== state.x || c.y !== state.y) {
        state.x = c.x;
        state.y = c.y;
        emit({ kind, animating: false });
      }
    }
    applyTouchAction();
    emit({ kind, animating: false });
    try { onEnd?.({ ...state }, { kind, velocityX: vx, velocityY: vy }); } catch (_) {}
  };

  const onPointerUp = (event) => finishPointer(event, false);
  const onPointerCancel = (event) => finishPointer(event, true);

  /* ---------------- wheel ---------------- */

  const onWheel = (event) => {
    if (destroyed || !wheel) return;
    const zoomIntent = event.ctrlKey || event.metaKey || wheelAlways;
    if (!zoomIntent) return;
    event.preventDefault();
    stopAnim();
    const vc = centerOfViewport();
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0022));
    const nextScale = clamp(state.scale * factor, min, max);
    if (Math.abs(nextScale - state.scale) > 0.0001 || (nextScale <= min + 0.01 && (state.x || state.y))) {
      const next = zoomAround(nextScale, event.clientX, event.clientY, vc);
      state.scale = next.scale;
      state.x = next.x;
      state.y = next.y;
      applyTouchAction();
      emit({ kind: 'wheel', pointers: 0 });
    }
    if (wheelTimer) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      wheelTimer = 0;
      if (state.scale <= min + 0.01) {
        animateTo({ scale: min, x: 0, y: 0 }, { duration: DUR.quick, easing: EASE.out, kind: 'wheel' });
      } else {
        const c = clampPan(state.x, state.y, state.scale);
        if (c.x !== state.x || c.y !== state.y) {
          animateTo({ scale: state.scale, x: c.x, y: c.y }, { duration: DUR.quick, easing: EASE.out, kind: 'wheel' });
        } else {
          emit({ kind: 'wheel', animating: false });
          try { onEnd?.({ ...state }, { kind: 'wheel' }); } catch (_) {}
        }
      }
    }, 120);
  };

  target.addEventListener('pointerdown', onPointerDown, { passive: true });
  target.addEventListener('pointermove', onPointerMove, { passive: true });
  target.addEventListener('pointerup', onPointerUp, { passive: true });
  target.addEventListener('pointercancel', onPointerCancel, { passive: true });
  target.addEventListener('wheel', onWheel, { passive: false });
  applyTouchAction();
  setTimeout(() => { if (!destroyed) emit({ kind: 'init', animating: false }); }, 0);

  return {
    getState: () => ({ ...state }),
    isZoomed: () => state.scale > min + 0.01,
    /** Programmatic zoom around a client point (defaults to viewport centre). */
    zoomTo(scale, { x, y, animate = true, kind = 'api' } = {}) {
      const vc = centerOfViewport();
      const px = x ?? vc.cx + state.x; // centre of current view by default
      const py = y ?? vc.cy + state.y;
      const next = zoomAround(clamp(scale, min, max), px, py, vc);
      if (animate) animateTo(next, { kind });
      else {
        stopAnim();
        state.scale = next.scale;
        state.x = next.x;
        state.y = next.y;
        applyTouchAction();
        emit({ kind, animating: false });
      }
      return { ...state };
    },
    reset(animate = true) {
      if (animate) animateTo({ scale: min, x: 0, y: 0 }, { kind: 'reset' });
      else {
        stopAnim();
        state.scale = min;
        state.x = 0;
        state.y = 0;
        applyTouchAction();
        emit({ kind: 'reset', animating: false });
      }
    },
    /** Force a state without animation (e.g. after slide change). */
    set(next = {}) {
      stopAnim();
      state.scale = clamp(next.scale ?? state.scale, min, max);
      const c = state.scale > min + 0.001 ? clampPan(next.x ?? state.x, next.y ?? state.y, state.scale) : { x: 0, y: 0 };
      state.x = c.x;
      state.y = c.y;
      applyTouchAction();
      emit({ kind: 'set', animating: false });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopAnim();
      if (wheelTimer) clearTimeout(wheelTimer);
      target.removeEventListener('pointerdown', onPointerDown);
      target.removeEventListener('pointermove', onPointerMove);
      target.removeEventListener('pointerup', onPointerUp);
      target.removeEventListener('pointercancel', onPointerCancel);
      target.removeEventListener('wheel', onWheel);
      target.style.touchAction = prevTouchAction;
      pointers.clear();
    },
    get meta() { return lastMeta; },
  };
}

/* ------------------------------------------------------------------ */
/* createPullToRefresh                                                 */
/* ------------------------------------------------------------------ */

/**
 * Pull-down-to-refresh state machine for a scroll container at scrollTop 0.
 * The caller renders the indicator and drives it from `onPull`/`onState`.
 *
 * States: 'idle' → 'pulling' → 'ready' → 'refreshing' → 'idle'
 *
 * @param {Element} el scroll container
 * @param {object} opts
 * @param {() => Promise<any>|any} [opts.onRefresh]
 * @param {number} [opts.threshold=72] pull distance that arms refresh
 * @param {number} [opts.max=120] max visual pull distance
 * @param {number} [opts.resistance=0.55]
 * @param {(s: {distance:number, progress:number, ready:boolean, state:string}) => void} [opts.onPull]
 * @param {(state: string, info: object) => void} [opts.onState]
 * @param {(ev: PointerEvent) => boolean} [opts.filter]
 * @returns {{destroy: () => void, isRefreshing: () => boolean}}
 */
export function createPullToRefresh(el, {
  onRefresh,
  threshold = 72,
  max = 120,
  resistance = 0.55,
  onPull,
  onState,
  filter = null,
} = {}) {
  let state = 'idle';
  let distance = 0;
  let armed = false;
  let refreshing = false;
  let collapseAnim = null;
  let destroyed = false;

  const emitPull = () => {
    const progress = clamp(distance / threshold, 0, 1);
    const info = { distance, progress, ready: progress >= 1, state };
    try { onPull?.(info); } catch (err) { console.error(err); }
  };
  const setState = (next, info = {}) => {
    if (state === next) return;
    state = next;
    try { onState?.(next, { distance, progress: clamp(distance / threshold, 0, 1), ...info }); } catch (err) { console.error(err); }
  };

  const collapse = (from) => {
    if (collapseAnim) collapseAnim.cancel();
    collapseAnim = animateValue({
      from,
      to: 0,
      duration: DUR.base,
      easing: EASE.out,
      onUpdate(v) {
        distance = v;
        emitPull();
      },
      onComplete() {
        collapseAnim = null;
        distance = 0;
        armed = false;
        emitPull();
        setState('idle');
      },
    });
  };

  const drag = onDrag(el, {
    onStart() {
      if (refreshing || collapseAnim) return;
      armed = false;
      distance = 0;
      setState('pulling');
    },
    onMove(ctx) {
      if (refreshing || collapseAnim) return;
      if (el.scrollTop > 0 || ctx.dy <= 0) {
        if (distance > 0) {
          distance = 0;
          emitPull();
          setState('pulling');
        }
        return;
      }
      // Rubber-band: pulls get heavier as you approach `max`.
      distance = Math.min(rubberBand(ctx.dy, max * 2.2, resistance), max);
      emitPull();
      const ready = distance >= threshold;
      if (ready && !armed) {
        armed = true;
        setState('ready');
        haptic('light');
      } else if (!ready && armed) {
        armed = false;
        setState('pulling');
      }
    },
    onEnd(ctx) {
      if (refreshing || collapseAnim) return;
      const ready = distance >= threshold || (distance >= threshold * 0.6 && ctx.vy > 900);
      if (!ready) {
        collapse(distance);
        return;
      }
      refreshing = true;
      armed = false;
      distance = threshold;
      emitPull();
      setState('refreshing');
      haptic('success');
      let result;
      try { result = onRefresh?.(); } catch (err) { result = Promise.reject(err); }
      Promise.resolve(result).catch((err) => console.error(err)).then(() => {
        if (destroyed) return;
        refreshing = false;
        // Brief hold at threshold so the spinner doesn't flash away.
        collapse(distance);
      });
    },
    onCancel() {
      if (refreshing || collapseAnim) return;
      collapse(distance);
    },
  }, {
    axis: 'y',
    slop: 8,
    preventDefault: true,
    filter(ev) {
      if (el.scrollTop > 0) return false;
      const target = ev.target;
      if (target instanceof Element && target.closest('input, textarea, select, [data-no-ptr]')) return false;
      if (filter) return filter(ev) !== false;
      return true;
    },
  });

  // Prevent the browser's own pull-to-refresh / overscroll from fighting us.
  const prevOverscroll = el.style.overscrollBehaviorY;
  if (!prevOverscroll) el.style.overscrollBehaviorY = 'contain';

  return {
    destroy() {
      destroyed = true;
      drag.destroy();
      if (collapseAnim) collapseAnim.cancel();
      el.style.overscrollBehaviorY = prevOverscroll;
    },
    isRefreshing: () => refreshing,
  };
}

/* Re-export a couple of animation primitives that pair with gestures. */
export { SPRING, animateSpring, animateValue };
