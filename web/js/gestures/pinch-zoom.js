/**
 * gestures/pinch-zoom.js — pinch / wheel / double-tap zoom + bounded pan.
 *
 * Attach to a viewport element that contains a stage
 * ([data-zoom-stage], first child, or options.stage):
 *
 *   data-gesture="pinch-zoom"  data-max-scale="4"  data-double-tap-scale="2.5"
 *   data-min-scale="1"  data-wheel="true"  data-double-tap="true"
 *
 * Transform: translate3d(x,y,0) scale(s) with transform-origin 0 0.
 * Pan is bounded so the media never leaves the viewport.
 *
 * At scale 1 single-pointer drags are NOT applied; they emit
 *   orbit:zoom:drag { phase: 'start'|'move'|'end', dx, dy, vx, vy, cancelled }
 * so a lightbox can page horizontally or drag-close vertically.
 *
 * Other events:
 *   orbit:zoom:change { scale, x, y }
 *   orbit:zoom:snap { scale, x, y }
 *   orbit:zoom:double-tap { scale, toggled }
 *   orbit:zoom:pinch-start / pinch / pinch-end
 *   orbit:zoom:tap { x, y, target }
 *
 * Controller: zoomTo(scale,{fx,fy,animate}), zoomBy(delta, opts), toggle(fx,fy),
 *             reset({animate}), getState(), destroy().
 */
import { emit, clamp, num, resolve } from '../core/dom.js';
import { tween, EASING, MOTION } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { createVelocityTracker } from '../core/pointer.js';
import { makeAttachable } from '../core/registry.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export const attach = makeAttachable('pinch-zoom', (viewport, options = {}) => {
  const stage = resolve(options.stage, viewport) ||
    viewport.querySelector('[data-zoom-stage]') || viewport.firstElementChild;
  if (!stage) return { destroy() {} };

  const minScale = num(options.minScale, 1);
  const maxScale = num(options.maxScale, 4);
  const doubleTapScale = num(options.doubleTapScale, 2.5);
  const wheelEnabled = options.wheel !== false && options.wheel !== 'false';
  const wheelPlain = options.wheelPlain === true || options.wheelPlain === 'true';
  const doubleTapEnabled = options.doubleTap !== false && options.doubleTap !== 'false';
  const doubleTapMs = num(options.doubleTapMs, 280);
  const lockThreshold = num(options.lockThreshold, 8);

  let scale = 1;
  let x = 0;
  let y = 0;
  let anim = null;
  let destroyed = false;

  const prevTransformOrigin = stage.style.transformOrigin;
  const prevTouchAction = viewport.style.touchAction;
  const prevUserSelect = stage.style.userSelect;
  const prevWillChange = stage.style.willChange;
  stage.style.transformOrigin = '0 0';
  viewport.style.touchAction = 'none';
  stage.style.userSelect = 'none';
  stage.querySelectorAll?.('img').forEach((img) => { img.draggable = false; });

  const pointers = new Map();
  let pan = null;
  let pinch = null;
  let tapCandidate = null;
  let lastTap = null;
  let tapTimer = 0;
  let dragEmitted = false;
  let gestureChanged = false;
  const tracker = createVelocityTracker();

  function metrics() {
    const vw = viewport.clientWidth || viewport.getBoundingClientRect().width || 1;
    const vh = viewport.clientHeight || viewport.getBoundingClientRect().height || 1;
    const sw = stage.offsetWidth || vw;
    const sh = stage.offsetHeight || vh;
    return { vw, vh, sw, sh };
  }

  function clampPan(nextScale = scale, nx = x, ny = y) {
    const { vw, vh, sw, sh } = metrics();
    const scaledW = sw * nextScale;
    const scaledH = sh * nextScale;
    let cx = nx;
    let cy = ny;
    if (scaledW <= vw) cx = (vw - scaledW) / 2;
    else cx = clamp(cx, vw - scaledW, 0);
    if (scaledH <= vh) cy = (vh - scaledH) / 2;
    else cy = clamp(cy, vh - scaledH, 0);
    return { x: cx, y: cy };
  }

  function apply(nextScale = scale, nx = x, ny = y, extra = {}) {
    scale = clamp(nextScale, minScale, maxScale);
    const c = clampPan(scale, nx, ny);
    x = c.x;
    y = c.y;
    stage.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    emit(viewport, 'orbit:zoom:change', { scale, x, y, ...extra });
  }

  function stopAnim() {
    if (anim) { anim.cancel(); anim = null; }
  }

  function willChange(on) {
    stage.style.willChange = on ? 'transform' : prevWillChange;
  }

  /** Compute target pan for zooming to `newScale` around focal (fx, fy) local to viewport. */
  function targetFor(newScale, fx, fy) {
    const s = clamp(newScale, minScale, maxScale);
    const contentX = (fx - x) / scale;
    const contentY = (fy - y) / scale;
    let nx = fx - contentX * s;
    let ny = fy - contentY * s;
    if (s <= minScale + 1e-4) {
      const { vw, vh, sw, sh } = metrics();
      nx = (vw - sw * s) / 2;
      ny = (vh - sh * s) / 2;
    }
    const c = clampPan(s, nx, ny);
    return { scale: s, x: c.x, y: c.y };
  }

  function animateTo(target, { duration = 260, easing = EASING.soft, hapticOnDone = true, snapEvent = true } = {}) {
    stopAnim();
    const from = { scale, x, y };
    const finish = () => {
      anim = null;
      emit(viewport, 'orbit:zoom:snap', { scale, x, y });
      if (hapticOnDone && Math.abs(scale - from.scale) > 0.01) haptic('light');
    };
    if (prefersReducedMotion() || duration <= 0 ||
        (Math.abs(target.scale - from.scale) < 0.001 && Math.abs(target.x - from.x) < 0.5 && Math.abs(target.y - from.y) < 0.5)) {
      apply(target.scale, target.x, target.y);
      if (snapEvent) finish();
      return Promise.resolve();
    }
    willChange(true);
    anim = tween({
      from: 0, to: 1, duration, easing,
      onUpdate: (p) => {
        const s = from.scale + (target.scale - from.scale) * p;
        const nx = from.x + (target.x - from.x) * p;
        const ny = from.y + (target.y - from.y) * p;
        apply(s, nx, ny);
      },
      onComplete: () => {
        anim = null;
        willChange(false);
        apply(target.scale, target.x, target.y);
        if (snapEvent) finish();
      },
    });
    return anim.promise;
  }

  function focalFromClient(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    return { fx: clientX - rect.left, fy: clientY - rect.top };
  }

  function defaultFocal() {
    const { vw, vh } = metrics();
    return { fx: vw / 2, fy: vh / 2 };
  }

  function zoomTo(newScale, opts = {}) {
    const { fx, fy } = opts;
    const focal = fx == null || fy == null ? defaultFocal() : { fx, fy };
    const target = targetFor(newScale, focal.fx, focal.fy);
    return animateTo(target, { duration: opts.animate === false ? 0 : (opts.duration ?? 260) });
  }

  function zoomBy(delta, opts = {}) {
    return zoomTo(scale * delta, opts);
  }

  function toggle(fx, fy) {
    const focal = fx == null || fy == null ? defaultFocal() : { fx, fy };
    if (scale > minScale * 1.05) return zoomTo(minScale, focal);
    return zoomTo(doubleTapScale, focal);
  }

  function reset(opts = {}) {
    return zoomTo(minScale, { ...defaultFocal(), ...opts });
  }

  /* ------------------------------- pointers ------------------------------ */
  function localPoint(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, clientX: event.clientX, clientY: event.clientY };
  }

  function onPointerDown(event) {
    if (destroyed) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target.closest?.('button, a, input, [data-zoom-ignore]')) return;
    stopAnim();
    const p = localPoint(event);
    pointers.set(event.pointerId, p);
    try { viewport.setPointerCapture?.(event.pointerId); } catch { /* noop */ }

    if (pointers.size === 1) {
      tapCandidate = {
        pointerId: event.pointerId, x: event.clientX, y: event.clientY, t: now(),
        target: event.target, pointerType: event.pointerType || 'mouse',
      };
      dragEmitted = false;
      gestureChanged = false;
      tracker.reset();
      tracker.add(p.x, p.y);
      pan = {
        pointerId: event.pointerId,
        startX: p.x, startY: p.y,
        startClientX: event.clientX, startClientY: event.clientY,
        startTx: x, startTy: y,
        moved: false,
      };
      if (scale <= minScale + 0.01) {
        dragEmitted = true;
        emit(viewport, 'orbit:zoom:drag', { phase: 'start', dx: 0, dy: 0, vx: 0, vy: 0, cancelled: false, state: { scale, x, y } });
      }
    } else if (pointers.size === 2) {
      tapCandidate = null;
      pan = null;
      const pts = Array.from(pointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      pinch = {
        startDist: Math.hypot(dx, dy) || 1,
        startScale: scale,
        startTx: x, startTy: y,
        midX, midY,
        contentX: (midX - x) / scale,
        contentY: (midY - y) / scale,
      };
      gestureChanged = true;
      willChange(true);
      emit(viewport, 'orbit:zoom:pinch-start', { scale, pointers: pointers.size });
    }
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId)) return;
    const p = localPoint(event);
    pointers.set(event.pointerId, p);

    if (pointers.size >= 2 && pinch) {
      event.preventDefault();
      const pts = Array.from(pointers.values()).slice(0, 2);
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const dist = Math.hypot(dx, dy) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const newScale = clamp(pinch.startScale * (dist / pinch.startDist), minScale, maxScale);
      const nx = midX - pinch.contentX * newScale;
      const ny = midY - pinch.contentY * newScale;
      apply(newScale, nx, ny);
      emit(viewport, 'orbit:zoom:pinch', { scale, x, y });
      return;
    }

    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = p.x - pan.startX;
    const dy = p.y - pan.startY;
    if (Math.hypot(dx, dy) > lockThreshold) pan.moved = true;
    tracker.add(p.x, p.y);

    if (tapCandidate && Math.hypot(event.clientX - tapCandidate.x, event.clientY - tapCandidate.y) > lockThreshold) {
      tapCandidate = null;
    }

    if (scale > minScale + 0.01) {
      event.preventDefault();
      apply(scale, pan.startTx + dx, pan.startTy + dy);
    } else if (dragEmitted) {
      const v = tracker.velocity();
      emit(viewport, 'orbit:zoom:drag', {
        phase: 'move', dx: event.clientX - pan.startClientX, dy: event.clientY - pan.startClientY,
        vx: v.vx, vy: v.vy, cancelled: false, state: { scale, x, y },
      });
    }
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) return;
    const p = localPoint(event);
    tracker.add(p.x, p.y);
    const wasPinching = pointers.size >= 2 && !!pinch;
    pointers.delete(event.pointerId);

    if (wasPinching) {
      if (pointers.size >= 2) {
        // still pinching with the remaining pair
        const pts = Array.from(pointers.values()).slice(0, 2);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        pinch = {
          startDist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1,
          startScale: scale, startTx: x, startTy: y, midX, midY,
          contentX: (midX - x) / scale, contentY: (midY - y) / scale,
        };
        return;
      }
      pinch = null;
      pan = null;
      tapCandidate = null;
      willChange(false);
      // Snap back to 1x if pinched below minimum tolerance.
      if (scale < minScale + 0.02) {
        animateTo(targetFor(minScale, 0, 0), { duration: MOTION.d3 });
      } else {
        const c = clampPan();
        apply(scale, c.x, c.y);
        if (Math.abs(scale - 1) > 0.01) haptic('light');
        emit(viewport, 'orbit:zoom:snap', { scale, x, y });
      }
      if (pointers.size === 1) {
        // resume pan with the finger that is still down
        const [id, pt] = Array.from(pointers.entries())[0];
        pan = {
          pointerId: id, startX: pt.x, startY: pt.y,
          startClientX: pt.clientX, startClientY: pt.clientY,
          startTx: x, startTy: y, moved: false,
        };
        dragEmitted = scale <= minScale + 0.01;
      }
      emit(viewport, 'orbit:zoom:pinch-end', { scale, x, y });
      return;
    }

    const wasPan = pan && pan.pointerId === event.pointerId;
    if (wasPan && scale <= minScale + 0.01 && dragEmitted) {
      const v = tracker.velocity();
      emit(viewport, 'orbit:zoom:drag', {
        phase: 'end', dx: event.clientX - pan.startClientX,
        dy: event.clientY - pan.startClientY,
        vx: v.vx, vy: v.vy, cancelled: false, state: { scale, x, y },
      });
    }
    pan = null;
    dragEmitted = false;

    // Tap / double-tap (non-mouse; mouse uses dblclick).
    const candidate = tapCandidate;
    tapCandidate = null;
    if (candidate && candidate.pointerId === event.pointerId && pointers.size === 0) {
      const moved = Math.hypot(event.clientX - candidate.x, event.clientY - candidate.y);
      const elapsed = now() - candidate.t;
      if (moved <= lockThreshold && elapsed < 320 && candidate.pointerType !== 'mouse' && doubleTapEnabled) {
        const t = now();
        if (lastTap && t - lastTap.t <= doubleTapMs && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 32) {
          lastTap = null;
          clearTimeout(tapTimer);
          tapTimer = 0;
          const { fx, fy } = focalFromClient(event.clientX, event.clientY);
          toggle(fx, fy);
          emit(viewport, 'orbit:zoom:double-tap', { scale: scale > minScale * 1.05 ? minScale : doubleTapScale, toggled: true });
        } else {
          lastTap = { t, x: event.clientX, y: event.clientY };
          clearTimeout(tapTimer);
          tapTimer = setTimeout(() => {
            tapTimer = 0;
            banishTap(candidate, event);
          }, doubleTapMs);
        }
      }
    }
    if (pointers.size === 0) willChange(false);
  }

  function banishTap(candidate, event) {
    if (destroyed) return;
    const { fx, fy } = focalFromClient(candidate.x, candidate.y);
    emit(viewport, 'orbit:zoom:tap', {
      x: fx, y: fy, clientX: candidate.x, clientY: candidate.y,
      target: candidate.target, originalEvent: event,
    });
  }

  function onPointerCancel(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pinch && pointers.size < 2) {
      pinch = null;
      pan = null;
      willChange(false);
      const c = clampPan();
      apply(scale, c.x, c.y);
      emit(viewport, 'orbit:zoom:pinch-end', { scale, x, y, cancelled: true });
    }
    if (pan && pan.pointerId === event.pointerId) {
      if (dragEmitted) {
        emit(viewport, 'orbit:zoom:drag', { phase: 'end', dx: 0, dy: 0, vx: 0, vy: 0, cancelled: true, state: { scale, x, y } });
      }
      pan = null;
      dragEmitted = false;
    }
    if (pointers.size === 0) {
      tapCandidate = null;
      willChange(false);
    }
  }

  function onDblClick(event) {
    if (!doubleTapEnabled) return;
    if (event.target.closest?.('button, a, input, [data-zoom-ignore]')) return;
    event.preventDefault();
    const { fx, fy } = focalFromClient(event.clientX, event.clientY);
    const wasZoomed = scale > minScale * 1.05;
    toggle(fx, fy);
    emit(viewport, 'orbit:zoom:double-tap', { scale: wasZoomed ? minScale : doubleTapScale, toggled: true });
  }

  function onWheel(event) {
    if (!wheelEnabled) return;
    if (!(event.ctrlKey || event.metaKey || wheelPlain)) return;
    event.preventDefault();
    stopAnim();
    const { fx, fy } = focalFromClient(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0025));
    const target = targetFor(scale * factor, fx, fy);
    apply(target.scale, target.x, target.y);
    clearTimeout(onWheel._timer);
    onWheel._timer = setTimeout(() => {
      emit(viewport, 'orbit:zoom:snap', { scale, x, y });
    }, 140);
  }

  function onDragStart(event) { event.preventDefault(); }

  viewport.addEventListener('pointerdown', onPointerDown);
  viewport.addEventListener('pointermove', onPointerMove);
  viewport.addEventListener('pointerup', onPointerUp);
  viewport.addEventListener('pointercancel', onPointerCancel);
  viewport.addEventListener('dblclick', onDblClick);
  viewport.addEventListener('wheel', onWheel, { passive: false });
  viewport.addEventListener('dragstart', onDragStart);
  const onResize = () => {
    if (!destroyed) {
      const c = clampPan();
      apply(scale, c.x, c.y);
    }
  };
  window.addEventListener('resize', onResize);

  // Normalize initial position for the current scale.
  apply(scale, x, y);

  return {
    stage,
    zoomTo,
    zoomBy,
    toggle,
    reset,
    getState() { return { scale, x, y }; },
    destroy() {
      destroyed = true;
      stopAnim();
      clearTimeout(tapTimer);
      clearTimeout(onWheel._timer);
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      viewport.removeEventListener('pointerup', onPointerUp);
      viewport.removeEventListener('pointercancel', onPointerCancel);
      viewport.removeEventListener('dblclick', onDblClick);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('resize', onResize);
      stage.style.transformOrigin = prevTransformOrigin;
      stage.style.transform = '';
      stage.style.userSelect = prevUserSelect;
      stage.style.willChange = prevWillChange;
      viewport.style.touchAction = prevTouchAction;
      pointers.clear();
    },
  };
});
