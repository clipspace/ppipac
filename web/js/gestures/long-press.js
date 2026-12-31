/**
 * gestures/long-press.js — 320ms press-and-hold + right-click + keyboard context.
 *
 * data-gesture="long-press"
 *   data-duration="320"  data-move-tolerance="8"  data-contextmenu="true"
 *   data-selector="[data-bubble]"   (optional delegation)
 *   data-ignore-selector="button, a"
 *
 * Events:
 *   orbit:long-press { x, y, clientX, clientY, target, source: 'pointer'|'context'|'keyboard', originalEvent }
 *   orbit:long-press:cancel { reason }
 */
import { emit, num } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';

export const attach = makeAttachable('long-press', (el, options = {}) => {
  const duration = num(options.duration, 320);
  const tolerance = num(options.moveTolerance, 8);
  const selector = options.selector || null;
  const ignoreSelector = options.ignoreSelector || 'input, textarea, select, [data-long-press-ignore]';
  const useContextMenu = options.contextmenu !== false && options.contextmenu !== 'false';

  let timer = 0;
  let press = null;
  let lastFireAt = 0;
  let lastPointerType = 'mouse';

  function targetFor(node) {
    if (!selector) return el;
    const found = node?.closest?.(selector);
    return found && el.contains(found) ? found : null;
  }

  function cancelTimer(reason = null) {
    if (timer) clearTimeout(timer);
    timer = 0;
    if (press && reason) {
      emit(press.target, 'orbit:long-press:cancel', { reason, target: press.target });
    }
    press = null;
  }

  function fire(target, event, source) {
    let x; let y;
    if (event && typeof event.clientX === 'number' && source !== 'keyboard') {
      x = event.clientX; y = event.clientY;
    } else {
      const rect = target.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
    lastFireAt = performance.now();
    haptic('medium');
    emit(target, 'orbit:long-press', {
      x, y, clientX: x, clientY: y,
      target, source,
      originalEvent: event || null,
    });
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.isPrimary === false) return;
    const target = targetFor(event.target);
    if (!target) return;
    if (event.target.closest?.(ignoreSelector)) return;
    cancelTimer('restarted');
    press = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      target,
      pointerType: event.pointerType || 'mouse',
      event,
    };
    lastPointerType = press.pointerType;
    timer = setTimeout(() => {
      timer = 0;
      if (!press) return;
      const { target: t, event: e } = press;
      press = null;
      fire(t, e, 'pointer');
    }, duration);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
  }

  function onPointerMove(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > tolerance) {
      cancelTimer('moved');
    }
  }

  function onPointerUp(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    cancelTimer(null);
    removeWindow();
  }

  function onPointerCancel(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    cancelTimer('pointercancel');
    removeWindow();
  }

  function removeWindow() {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
  }

  function onContextMenu(event) {
    if (!useContextMenu) return;
    if (performance.now() - lastFireAt < 600) { event.preventDefault(); return; }
    const target = targetFor(event.target);
    if (!target) return;
    if (event.target.closest?.(ignoreSelector)) return;
    event.preventDefault();
    if (lastPointerType !== 'mouse' && event.pointerType !== 'mouse' && 'ontouchstart' in window) {
      // Long-press already covers touch; still allow external mouse right-click.
    }
    fire(target, event, 'context');
  }

  function onKeydown(event) {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const target = targetFor(event.target);
    if (!target) return;
    if (event.target.closest?.(ignoreSelector)) return;
    event.preventDefault();
    fire(target, event, 'keyboard');
  }

  el.addEventListener('pointerdown', onPointerDown);
  if (useContextMenu) el.addEventListener('contextmenu', onContextMenu);
  el.addEventListener('keydown', onKeydown);

  return {
    cancel() { cancelTimer('api'); removeWindow(); },
    destroy() {
      cancelTimer(null);
      removeWindow();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('keydown', onKeydown);
    },
  };
});
