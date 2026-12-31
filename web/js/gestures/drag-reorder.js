/**
 * gestures/drag-reorder.js — pointer drag reorder for lists and grids.
 *
 * Attach to a container whose direct children match `[data-reorder-item]`.
 * Press-and-hold lifts (260ms) or drag immediately from a handle:
 *   data-gesture="drag-reorder"
 *   data-item-selector="[data-reorder-item]"
 *   data-handle-selector="[data-reorder-handle]"  (optional)
 *   data-axis="x" | "y" | "grid"                  (default grid/auto)
 *   data-lift-delay="260"
 * Keyboard: focus an item and press Alt+Arrow to move it.
 * Touch: add CSS touch-action:none on handles or items (lab does this).
 *
 * Events:
 *   orbit:reorder:start  { id, item, index, count }
 *   orbit:reorder:move   { id, item, from, to }
 *   orbit:reorder:change { order, ids, from, to, id, item, source }
 *   orbit:reorder:end    { order, changed, cancelled?, source }
 *   orbit:reorder:cancel { id, item, index }
 *
 * Controller: getOrder(), destroy().
 */
import { emit, clamp, num, uid } from '../core/dom.js';
import { tween, EASING, MOTION } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { raf, caf } from '../core/raf.js';
import { makeAttachable } from '../core/registry.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export const attach = makeAttachable('drag-reorder', (container, options = {}) => {
  const itemSelector = options.itemSelector || '[data-reorder-item]';
  const handleSelector = options.handleSelector || null;
  const liftDelay = num(options.liftDelay, handleSelector ? 0 : 260);
  const lockThreshold = num(options.lockThreshold, 8);
  const axis = options.axis || 'grid'; // 'x' | 'y' | 'grid'

  let pending = null;
  let drag = null;
  let liftTimer = 0;
  let moveFrame = 0;
  let pendingMove = null;
  let windowBound = false;
  let suppressClickUntil = 0;
  let destroyed = false;

  function items() {
    return Array.from(container.children).filter((el) => el.matches(itemSelector));
  }
  function idOf(el) {
    if (!el.dataset.orbitId) {
      el.dataset.orbitId = el.dataset.id || el.dataset.reorderId || el.id || uid('ri');
    }
    return el.dataset.orbitId;
  }
  function orderIds(order = items()) { return order.map(idOf); }

  /* ------------------------------ lift / drag ---------------------------- */
  function bindWindow() {
    if (windowBound) return;
    windowBound = true;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onKeydown, true);
  }
  function unbindWindow() {
    if (!windowBound) return;
    windowBound = false;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('keydown', onKeydown, true);
  }

  function onDown(event) {
    if (destroyed) return;
    if (drag || pending) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.isPrimary === false) return;
    const item = event.target.closest?.(itemSelector);
    if (!item || item.parentElement !== container) return;
    const handle = handleSelector ? event.target.closest(handleSelector) : null;
    if (handleSelector && (!handle || !item.contains(handle))) return;
    if (!handle) {
      if (event.target.closest?.('[data-no-reorder], [data-reorder-ignore]')) return;
      const interactive = event.target.closest('button, a, input, textarea, select');
      if (interactive && interactive !== item) return;
    }
    pending = {
      item, pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY,
      handle: !!handle,
    };
    bindWindow();
    if (handle) {
      if (event.cancelable) event.preventDefault();
      liftPending();
    } else {
      liftTimer = setTimeout(() => {
        liftTimer = 0;
        if (pending && !drag) liftPending();
      }, liftDelay);
    }
  }

  function clearLiftTimer() {
    if (liftTimer) clearTimeout(liftTimer);
    liftTimer = 0;
  }

  function liftPending() {
    if (!pending) return;
    const p = pending;
    clearLiftTimer();
    const order = items();
    const origIndex = order.indexOf(p.item);
    if (origIndex < 0) { pending = null; unbindWindow(); return; }
    pending = null;
    const slotRects = order.map((el) => el.getBoundingClientRect());
    const siblings = new Map();
    for (const el of order) {
      if (el === p.item) continue;
      siblings.set(el, {
        transform: el.style.transform,
        transition: el.style.transition,
        willChange: el.style.willChange,
      });
    }
    drag = {
      item: p.item,
      pointerId: p.pointerId,
      startX: p.startX, startY: p.startY,
      lastDx: 0, lastDy: 0,
      order, slotRects, siblings, origIndex,
      targetIndex: origIndex,
      newOrder: order.slice(),
      origRect: slotRects[origIndex],
      itemStyle: {
        transform: p.item.style.transform,
        transition: p.item.style.transition,
        willChange: p.item.style.willChange,
      },
      anim: null,
    };
    p.item.classList.add('is-reordering');
    p.item.dataset.reordering = 'true';
    p.item.style.willChange = 'transform';
    suppressClickUntil = now() + 600;
    haptic('medium');
    emit(container, 'orbit:reorder:start', {
      id: idOf(p.item), item: p.item, index: origIndex, count: order.length,
    });
  }

  function onMove(event) {
    if (pending && event.pointerId === pending.pointerId) {
      if (Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) > lockThreshold) {
        clearLiftTimer();
        pending = null;
        if (!drag) unbindWindow();
      }
      return;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.cancelable) event.preventDefault();
    pendingMove = { x: event.clientX, y: event.clientY };
    if (!moveFrame) {
      moveFrame = raf(() => {
        moveFrame = 0;
        if (drag && pendingMove) processMove(pendingMove.x, pendingMove.y);
      });
    }
  }

  function processMove(pointerX, pointerY) {
    if (!drag) return;
    const { item, order, slotRects, origIndex, startX, startY, itemStyle } = drag;
    let dx = pointerX - startX;
    let dy = pointerY - startY;
    drag.lastDx = dx;
    drag.lastDy = dy;
    const base = itemStyle.transform && itemStyle.transform !== 'none' ? `${itemStyle.transform} ` : '';
    item.style.transform = `${base}translate3d(${dx}px, ${dy}px, 0)`;

    // Count how many siblings the pointer has passed in flow order.
    let count = 0;
    for (let i = 0; i < order.length; i++) {
      if (i === origIndex) continue;
      const r = slotRects[i];
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let after;
      if (axis === 'y') after = pointerY > cy;
      else if (axis === 'x') after = pointerX > cx;
      else {
        const rowTolerance = r.height * 0.35;
        after = pointerY > cy + rowTolerance ||
          (Math.abs(pointerY - cy) <= rowTolerance && pointerX > cx);
      }
      if (after) count += 1;
    }
    const target = clamp(count, 0, order.length - 1);
    if (target !== drag.targetIndex) {
      drag.targetIndex = target;
      applySiblings();
      haptic('light');
      emit(container, 'orbit:reorder:move', {
        id: idOf(item), item, from: origIndex, to: target,
      });
    }
  }

  function applySiblings() {
    if (!drag) return;
    const { order, slotRects, origIndex, targetIndex, item, siblings } = drag;
    const without = order.filter((_, i) => i !== origIndex);
    const newOrder = [...without.slice(0, targetIndex), item, ...without.slice(targetIndex)];
    drag.newOrder = newOrder;
    const reduced = prefersReducedMotion();
    order.forEach((el, oldIdx) => {
      if (el === item) return;
      const newIdx = newOrder.indexOf(el);
      const from = slotRects[oldIdx];
      const to = slotRects[newIdx];
      const shiftX = to.left - from.left;
      const shiftY = to.top - from.top;
      el.style.transition = reduced ? 'none' : 'transform 160ms cubic-bezier(.2,.8,.2,1)';
      el.style.willChange = 'transform';
      el.style.transform = `translate3d(${shiftX}px, ${shiftY}px, 0)`;
    });
  }

  function restoreSibling(el, d) {
    const prev = d.siblings.get(el);
    if (!prev) return;
    el.style.transform = '';
    el.style.transition = prev.transition || '';
    el.style.willChange = prev.willChange || '';
    if (prev.transform && prev.transform !== 'none') el.style.transform = prev.transform;
  }

  function restoreItemStyles(item, d) {
    item.style.transform = '';
    item.style.transition = d.itemStyle.transition || '';
    item.style.willChange = d.itemStyle.willChange || '';
    if (d.itemStyle.transform && d.itemStyle.transform !== 'none') item.style.transform = d.itemStyle.transform;
    item.classList.remove('is-reordering');
    delete item.dataset.reordering;
  }

  function reorderDom(newOrder) {
    const all = items();
    const marker = document.createComment('orbit-reorder');
    if (all.length) all[all.length - 1].after(marker);
    else container.append(marker);
    for (const el of newOrder) container.insertBefore(el, marker);
    marker.remove();
  }

  function finishDrop(event) {
    if (!drag) return;
    if (moveFrame) { caf(moveFrame); moveFrame = 0; }
    if (pendingMove) { processMove(pendingMove.x, pendingMove.y); pendingMove = null; }
    const d = drag;
    drag = null;
    suppressClickUntil = now() + 350;
    unbindWindow();
    const { item, order, origIndex, targetIndex, newOrder } = d;
    const changed = targetIndex !== origIndex;
    const reduced = prefersReducedMotion();

    if (!changed) {
      order.forEach((el) => { if (el !== item) restoreSibling(el, d); });
      const fromDx = d.lastDx;
      const fromDy = d.lastDy;
      const done = () => {
        restoreItemStyles(item, d);
        emit(container, 'orbit:reorder:end', {
          order: orderIds(), changed: false, source: 'pointer',
        });
      };
      if (reduced || Math.hypot(fromDx, fromDy) < 1) { done(); return; }
      d.anim = tween({
        from: 0, to: 1, duration: MOTION.d3, easing: EASING.snappy,
        onUpdate: (p) => {
          item.style.transform = `translate3d(${fromDx * (1 - p)}px, ${fromDy * (1 - p)}px, 0)`;
        },
        onComplete: done,
      });
      return;
    }

    // Visual position of the dragged item before the DOM reorder.
    const visualLeft = d.origRect.left + d.lastDx;
    const visualTop = d.origRect.top + d.lastDy;
    reorderDom(newOrder);
    // Siblings now sit in their target layout slots: clear their preview shift.
    order.forEach((el) => { if (el !== item) restoreSibling(el, d); });
    // Keep the dragged item visually where the pointer left it, then settle.
    const newRect = item.getBoundingClientRect();
    const dx = visualLeft - newRect.left;
    const dy = visualTop - newRect.top;
    item.style.transition = 'none';
    item.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    // Force style flush so the tween starts from the measured visual position.
    void item.offsetWidth;
    const ids = orderIds(newOrder);
    const emitChange = () => {
      emit(container, 'orbit:reorder:change', {
        order: ids, ids, from: origIndex, to: targetIndex,
        id: idOf(item), item, source: 'pointer',
      });
    };
    const done = () => {
      restoreItemStyles(item, d);
      emitChange();
      emit(container, 'orbit:reorder:end', { order: ids, changed: true, source: 'pointer' });
    };
    if (reduced || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) { done(); return; }
    d.anim = tween({
      from: 0, to: 1, duration: MOTION.d3, easing: EASING.snappy,
      onUpdate: (p) => {
        item.style.transform = `translate3d(${dx * (1 - p)}px, ${dy * (1 - p)}px, 0)`;
      },
      onComplete: done,
    });
  }

  function cancelDrag(reason = 'cancel') {
    clearLiftTimer();
    if (moveFrame) { caf(moveFrame); moveFrame = 0; }
    pendingMove = null;
    if (pending) {
      pending = null;
      unbindWindow();
      return;
    }
    if (!drag) { unbindWindow(); return; }
    const d = drag;
    drag = null;
    unbindWindow();
    if (d.anim) d.anim.cancel();
    const { item, order } = d;
    order.forEach((el) => { if (el !== item) restoreSibling(el, d); });
    const fromDx = d.lastDx;
    const fromDy = d.lastDy;
    const done = () => {
      restoreItemStyles(item, d);
      emit(container, 'orbit:reorder:cancel', { id: idOf(item), item, index: d.origIndex, reason });
      emit(container, 'orbit:reorder:end', { order: orderIds(), changed: false, cancelled: true, source: 'pointer' });
    };
    if (prefersReducedMotion() || Math.hypot(fromDx, fromDy) < 1) { done(); return; }
    d.anim = tween({
      from: 0, to: 1, duration: MOTION.d3, easing: EASING.snappy,
      onUpdate: (p) => {
        item.style.transform = `translate3d(${fromDx * (1 - p)}px, ${fromDy * (1 - p)}px, 0)`;
      },
      onComplete: done,
    });
  }

  function onUp(event) {
    if (pending && event.pointerId === pending.pointerId) {
      clearLiftTimer();
      pending = null;
      unbindWindow();
      return;
    }
    if (drag && event.pointerId === drag.pointerId) finishDrop(event);
  }
  function onCancel(event) {
    if (pending && event.pointerId === pending.pointerId) { cancelDrag('pointercancel'); return; }
    if (drag && event.pointerId === drag.pointerId) cancelDrag('pointercancel');
  }
  function onKeydown(event) {
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      event.stopPropagation();
      cancelDrag('escape');
    }
  }

  /* ------------------------------ click guard ---------------------------- */
  function onClickCapture(event) {
    if (now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /* -------------------------------- keyboard ----------------------------- */
  function onKeyMove(event) {
    if (!event.altKey) return;
    const item = event.target.closest?.(itemSelector);
    if (!item || item.parentElement !== container) return;
    let dir = 0;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') dir = -1;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') dir = 1;
    if (!dir) return;
    event.preventDefault();
    const order = items();
    const from = order.indexOf(item);
    const to = from + dir;
    if (to < 0 || to >= order.length) return;
    const other = order[to];
    if (dir < 0) container.insertBefore(item, other);
    else container.insertBefore(item, other.nextSibling);
    item.focus({ preventScroll: true });
    haptic('light');
    const ids = orderIds();
    emit(container, 'orbit:reorder:change', {
      order: ids, ids, from, to, id: idOf(item), item, source: 'keyboard',
    });
    emit(container, 'orbit:reorder:end', { order: ids, changed: true, source: 'keyboard' });
  }

  container.addEventListener('pointerdown', onDown);
  container.addEventListener('click', onClickCapture, true);
  container.addEventListener('keydown', onKeyMove);

  return {
    getOrder() {
      const order = items();
      return order.map((el) => ({ id: idOf(el), el }));
    },
    refresh() { items().forEach(idOf); },
    destroy() {
      destroyed = true;
      clearLiftTimer();
      if (moveFrame) caf(moveFrame);
      if (drag?.anim) drag.anim.cancel();
      unbindWindow();
      if (drag) {
        drag.order.forEach((el) => { if (el !== drag.item) restoreSibling(el, drag); });
        restoreItemStyles(drag.item, drag);
        drag = null;
      }
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('click', onClickCapture, true);
      container.removeEventListener('keydown', onKeyMove);
    },
  };
});
