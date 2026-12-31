/**
 * gestures/drag-sheet.js — bottom-sheet detent drag with spring settle.
 *
 * Attach to a drag handle (or header):
 *   data-gesture="drag-sheet"
 *   data-sheet="#sheet-id" | data-sheet-selector=".orbit-sheet"
 *   data-scrim="#scrim-id"
 *   data-detents="0.45,0.92"  data-index="1"
 *   data-dismiss-velocity="700"  data-dismiss-fraction="0.35"
 *
 * The sheet is bottom-anchored; `detents` are fractions of the viewport
 * height that stay visible (0.45 = half sheet, 0.92 = near full).
 * Dismiss when velocity > 700px/s downward, dragged down > 35% of the sheet,
 * or visible height < 35%.
 *
 * Controller: openAt(i), setIndex(i), close(), sync(), index, translate.
 * Events: orbit:drag-sheet:{start,move,detent,dismiss,cancel,end}
 */
import { onPointerDrag } from '../core/pointer.js';
import { emit, clamp, num, resolve } from '../core/dom.js';
import { tween, EASING, MOTION } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';

function parseDetents(value, fallback = [0.45, 0.92]) {
  let list = value;
  if (typeof list === 'string') list = list.split(',').map((s) => Number(s.trim()));
  if (!Array.isArray(list) || !list.length) list = fallback;
  return list.map((n) => clamp(Number(n) || 0, 0.1, 1)).sort((a, b) => a - b);
}

export const attach = makeAttachable('drag-sheet', (handle, options = {}) => {
  const sheet = resolve(options.sheet || options.sheetSelector ||
    (handle.dataset.sheet ? (handle.dataset.sheet.startsWith('#') || handle.dataset.sheet.includes(' ')
      ? handle.dataset.sheet : `#${handle.dataset.sheet}`) : null)) ||
    handle.closest('[data-drag-sheet-panel], .orbit-sheet') || handle.parentElement;
  if (!sheet) return { destroy() {} };
  const scrim = resolve(options.scrim || options.scrimSelector || handle.dataset.scrim ||
    (handle.dataset.scrimId ? `#${handle.dataset.scrimId}` : null)) ||
    sheet.parentElement?.querySelector('[data-sheet-scrim], [data-drag-sheet-scrim]') || null;

  const detents = parseDetents(options.detents ?? handle.dataset.detents);
  const dismissVelocity = num(options.dismissVelocity, 700);
  const dismissFraction = num(options.dismissFraction, 0.35);
  const lockThreshold = num(options.lockThreshold, 4);
  let index = clamp(Math.round(num(options.index ?? handle.dataset.index, detents.length - 1)), 0, detents.length - 1);

  let viewportH = 0;
  let sheetH = 0;
  let t = 0;              // current translateY(px)
  let anim = null;
  let hidden = true;
  let dragState = null;
  let destroyed = false;

  function measure() {
    viewportH = window.innerHeight || document.documentElement.clientHeight || 1;
    sheetH = sheet.offsetHeight || Math.round(viewportH * detents[detents.length - 1]);
  }
  function translateFor(i) {
    const visible = Math.min(sheetH, viewportH * detents[i]);
    return Math.max(0, sheetH - visible);
  }
  function progressFor(translate) {
    if (!sheetH) return 0;
    return clamp(1 - translate / sheetH, 0, 1);
  }
  function apply(translate) {
    t = translate;
    sheet.style.transform = `translate3d(0, ${translate}px, 0)`;
    const progress = progressFor(translate);
    if (scrim) {
      scrim.style.opacity = String(progress);
      scrim.style.pointerEvents = hidden || progress <= 0.001 ? 'none' : '';
    }
    sheet.dataset.detentProgress = progress.toFixed(3);
    updateAria(progress);
  }
  function updateAria(progress) {
    if (handle.getAttribute('role') === 'slider') {
      handle.setAttribute('aria-valuenow', progress.toFixed(2));
    }
  }
  function setIndexDom() {
    sheet.dataset.detent = String(detents[index]);
    sheet.dataset.detentIndex = String(index);
  }
  function stopAnim() {
    if (anim) { anim.cancel(); anim = null; }
  }
  function animateTo(targetT, { duration = MOTION.detent, easing = EASING.soft, onDone } = {}) {
    stopAnim();
    const from = t;
    if (prefersReducedMotion() || Math.abs(targetT - from) < 0.5) {
      apply(targetT);
      onDone?.();
      return Promise.resolve();
    }
    anim = tween({
      from, to: targetT, duration, easing,
      onUpdate: (v) => apply(v),
      onComplete: () => { anim = null; onDone?.(); },
    });
    return anim.promise;
  }

  function openAt(i = detents.length - 1, opts = {}) {
    if (destroyed) return Promise.resolve();
    const { animate = true } = opts;
    stopAnim();
    index = clamp(Math.round(i), 0, detents.length - 1);
    setIndexDom();
    measure();
    hidden = false;
    if (prefersReducedMotion() || !animate) {
      apply(translateFor(index));
      return Promise.resolve();
    }
    // Start from below the screen when opening from hidden.
    if (t <= 0 || Math.abs(t - sheetH) < 1) t = sheetH;
    apply(t);
    return animateTo(translateFor(index), { duration: MOTION.d4, easing: EASING.soft });
  }

  function setIndex(i, opts = {}) {
    const { animate = true, velocity = 0, silent = false } = opts;
    const next = clamp(Math.round(i), 0, detents.length - 1);
    return settleAt(next, { animate, velocity, silent });
  }

  function settleAt(next, { animate = true, velocity = 0, silent = false } = {}) {
    stopAnim();
    const previous = index;
    index = next;
    setIndexDom();
    measure();
    const target = translateFor(index);
    const changed = previous !== index;
    if (changed && !silent) {
      haptic('medium');
      emit(sheet, 'orbit:drag-sheet:detent', { index, detent: detents[index], translate: target, previous });
    }
    if (!animate || prefersReducedMotion()) {
      apply(target);
      emit(sheet, 'orbit:drag-sheet:end', { index, dismissed: false });
      return Promise.resolve();
    }
    return animateTo(target, {
      duration: MOTION.detent,
      easing: EASING.soft,
      onDone: () => {
        emit(sheet, 'orbit:drag-sheet:end', { index, dismissed: false, velocity });
      },
    });
  }

  function close(opts = {}) {
    const { animate = true, silent = false, velocity = 0 } = opts;
    stopAnim();
    const wasHidden = hidden;
    hidden = true;
    measure();
    const finish = () => {
      apply(sheetH);
      if (!silent) {
        emit(sheet, 'orbit:drag-sheet:dismiss', { velocity, index });
        emit(sheet, 'orbit:drag-sheet:end', { index, dismissed: true, velocity });
      }
    };
    if (!animate || prefersReducedMotion() || wasHidden) {
      finish();
      return Promise.resolve();
    }
    return animateTo(sheetH, {
      duration: MOTION.exit,
      easing: EASING.exit,
      onDone: finish,
    });
  }

  function sync() {
    if (hidden) return;
    measure();
    stopAnim();
    apply(translateFor(index));
  }

  /* ------------------------------- dragging ------------------------------ */
  function onDragStart(info) {
    stopAnim();
    measure();
    dragState = {
      startT: t,
      startIndex: index,
      startVisible: sheetH - t,
      startY: info.startY,
      lastDy: 0,
      moved: false,
    };
    sheet.classList.add('is-dragging');
    sheet.style.willChange = 'transform';
    emit(sheet, 'orbit:drag-sheet:start', { index, translate: t });
  }

  function onDragMove(info) {
    if (!dragState) return;
    const dy = info.dy;
    dragState.lastDy = dy;
    if (Math.abs(dy) > 2) dragState.moved = true;
    let next = dragState.startT + dy;
    const maxT = Math.max(0, translateFor(detents.length - 1));
    if (next < maxT) next = maxT + (next - maxT) * 0.3;        // rubber above max detent
    if (next > sheetH) next = sheetH + (next - sheetH) * 0.2;   // rubber below hidden
    apply(next);
    emit(sheet, 'orbit:drag-sheet:move', {
      index,
      translate: next,
      progress: progressFor(next),
      dy,
      velocity: info.vy,
    });
  }

  function onDragEnd(info) {
    if (!dragState) return;
    const state = dragState;
    dragState = null;
    sheet.classList.remove('is-dragging');
    sheet.style.willChange = '';
    emit(sheet, 'orbit:drag-sheet:release', { translate: t, velocity: info.vy, dy: state.lastDy });
    if (!state.moved && Math.abs(state.lastDy) < 2) {
      // A plain tap on the handle: no-op, return to current detent.
      settleAt(state.startIndex, { animate: true, velocity: 0, silent: true });
      return;
    }
    measure();
    const visible = sheetH - t;
    const draggedDown = t - state.startT;
    const shouldDismiss = info.vy > dismissVelocity ||
      draggedDown > sheetH * dismissFraction ||
      visible < viewportH * Math.min(dismissFraction, 0.35) ||
      sheetH - t < sheetH * 0.35;
    if (shouldDismiss) {
      hidden = true;
      haptic('medium');
      animateTo(sheetH, {
        duration: MOTION.exit,
        easing: EASING.exit,
        onDone: () => {
          emit(sheet, 'orbit:drag-sheet:dismiss', { velocity: info.vy, index });
          emit(sheet, 'orbit:drag-sheet:end', { index, dismissed: true, velocity: info.vy });
        },
      });
      return;
    }
    // Pick the nearest detent, biased by fling velocity.
    let best = 0;
    let bestDist = Infinity;
    detents.forEach((d, i) => {
      const dist = Math.abs(translateFor(i) - t) - (i > state.startIndex ? Math.max(0, -info.vy) * 0.05 : 0) -
        (i < state.startIndex ? Math.max(0, info.vy) * 0.05 : 0);
      if (dist < bestDist) { bestDist = dist; best = i; }
    });
    settleAt(best, { animate: true, velocity: info.vy });
  }

  function onDragCancel() {
    if (!dragState) return;
    const state = dragState;
    dragState = null;
    sheet.classList.remove('is-dragging');
    sheet.style.willChange = '';
    emit(sheet, 'orbit:drag-sheet:cancel', { index: state.startIndex });
    settleAt(state.startIndex, { animate: true, velocity: 0, silent: true });
  }

  const detachDrag = onPointerDrag(handle, {
    start: onDragStart,
    move: onDragMove,
    end: onDragEnd,
    cancel: onDragCancel,
  }, {
    lockAxis: 'y',
    lockThreshold,
    filter: (event) => {
      if (event.target.closest?.('button, a, input, textarea, select, [data-drag-sheet-ignore]')) return false;
      return true;
    },
  });

  /* ------------------------------- keyboard ------------------------------ */
  const isPlainHandle = !handle.matches('button, a, input, select, textarea, [tabindex]');
  if (isPlainHandle) handle.setAttribute('tabindex', '0');
  if (!handle.hasAttribute('role')) handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-valuemin', '0');
  handle.setAttribute('aria-valuemax', '1');
  if (!handle.hasAttribute('aria-label')) handle.setAttribute('aria-label', 'Drag sheet');

  function onKeydown(event) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const dir = event.key === 'ArrowUp' ? 1 : -1;
      setIndex(index + dir, { animate: true });
    } else if (event.key === 'Home') {
      event.preventDefault();
      setIndex(0, { animate: true });
    } else if (event.key === 'End') {
      event.preventDefault();
      setIndex(detents.length - 1, { animate: true });
    }
  }
  handle.addEventListener('keydown', onKeydown);

  const onResize = () => {
    if (dragState) return;
    if (!hidden) { measure(); apply(translateFor(index)); }
  };
  window.addEventListener('resize', onResize);

  // Initial state: hidden until open() is called, but sync the DOM attribute.
  measure();
  apply(sheetH);
  setIndexDom();

  return {
    openAt,
    setIndex,
    close,
    sync,
    handleDrag: null,
    get index() { return index; },
    get translate() { return t; },
    get hidden() { return hidden; },
    get maxTranslate() { return translateFor(detents.length - 1); },
    get detents() { return detents.slice(); },
    destroy() {
      destroyed = true;
      stopAnim();
      detachDrag();
      handle.removeEventListener('keydown', onKeydown);
      window.removeEventListener('resize', onResize);
      sheet.classList.remove('is-dragging');
      sheet.style.willChange = '';
    },
  };
});
