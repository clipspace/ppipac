/**
 * components/resizable-panes.js — drag + keyboard resize handle for a pane.
 *
 *   <aside id="sidebar">…</aside><div data-component="resizable-panes" data-target="#sidebar"
 *        data-side="left" data-min="180" data-max="360" data-initial="240"></div>
 *   <main>…</main>
 *
 * Options: target (selector/el), side: 'left'|'right'|'top'|'bottom',
 *          min=180, max=520, initial=280, step=16, keyboard=true, persistKey?
 * `side` is where the pane sits relative to the handle. Dragging the handle
 * grows the pane when moving away from the pane's edge.
 *
 * Events: orbit:resize:start {size}, orbit:resize:move {size},
 *         orbit:resize:end {size}, orbit:resize:reset {size}
 * ARIA: role="separator", aria-orientation, aria-valuenow/min/max.
 * Double-click resets to `initial`; Home/End jump to min/max.
 */
import { emit, clamp, num, resolve } from '../core/dom.js';
import { onPointerDrag } from '../core/pointer.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';

export const attach = makeAttachable('resizable-panes', (handle, options = {}) => {
  const target = resolve(options.target || options.targetSelector || handle.dataset.target) ||
    (handle.previousElementSibling?.matches?.('aside, nav, section, div') ? handle.previousElementSibling : null) ||
    handle.nextElementSibling;
  if (!target) return { destroy() {} };

  const sideRaw = options.side || handle.dataset.side || 'left';
  const vertical = sideRaw === 'top' || sideRaw === 'bottom';
  const horizontal = !vertical;
  const min = num(options.min ?? handle.dataset.min, 180);
  const max = num(options.max ?? handle.dataset.max, 520);
  const initialRaw = num(options.initial ?? handle.dataset.initial, 280);
  const initial = clamp(initialRaw, min, max);
  const step = num(options.step, 16);
  const persistKey = options.persistKey || handle.dataset.persistKey || null;
  const keyboard = options.keyboard !== false && options.keyboard !== 'false';
  const axis = vertical ? 'y' : 'x';
  // Dragging away from the pane's anchored edge grows it.
  const growSign = sideRaw === 'left' || sideRaw === 'top' ? 1 : -1;

  let size = initial;
  let startSize = size;
  let dragging = false;

  function readPersisted() {
    if (!persistKey) return null;
    try {
      const raw = localStorage.getItem(`orbit:resize:${persistKey}`);
      const v = Number(raw);
      return Number.isFinite(v) && v > 0 ? clamp(v, min, max) : null;
    } catch { return null; }
  }
  function persist() {
    if (!persistKey) return;
    try { localStorage.setItem(`orbit:resize:${persistKey}`, String(Math.round(size))); } catch { /* noop */ }
  }

  function apply(next, { silent = true } = {}) {
    size = clamp(next, min, max);
    if (horizontal) {
      target.style.width = `${Math.round(size)}px`;
      target.style.flex = `0 0 ${Math.round(size)}px`;
      target.style.minWidth = '0';
    } else {
      target.style.height = `${Math.round(size)}px`;
      target.style.flex = `0 0 ${Math.round(size)}px`;
      target.style.minHeight = '0';
    }
    handle.setAttribute('aria-valuenow', String(Math.round(size)));
    handle.setAttribute('aria-valuetext', `${Math.round(size)} pixels`);
    handle.dataset.size = String(Math.round(size));
    if (!silent) emit(handle, 'orbit:resize:move', { size, target });
  }

  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
  handle.setAttribute('aria-valuemin', String(min));
  handle.setAttribute('aria-valuemax', String(max));
  if (!handle.hasAttribute('tabindex')) handle.setAttribute('tabindex', '0');
  if (!handle.hasAttribute('aria-label')) handle.setAttribute('aria-label', 'Resize pane');

  const persisted = readPersisted();
  apply(persisted ?? initial);

  const detachDrag = onPointerDrag(handle, {
    start() {
      dragging = true;
      startSize = size;
      handle.classList.add('is-resizing');
      handle.style.willChange = 'auto';
      emit(handle, 'orbit:resize:start', { size, target });
    },
    move(info) {
      if (!dragging) return;
      const delta = (axis === 'x' ? info.dx : info.dy) * growSign;
      apply(startSize + delta, { silent: false });
    },
    end(info) {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('is-resizing');
      handle.style.willChange = '';
      if (info.axis) haptic('light');
      persist();
      emit(handle, 'orbit:resize:end', { size, target });
    },
    cancel() {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('is-resizing');
      handle.style.willChange = '';
      apply(startSize);
      emit(handle, 'orbit:resize:end', { size, target, cancelled: true });
    },
  }, {
    lockAxis: axis,
    lockThreshold: 2,
    filter: (event) => (event.pointerType === 'mouse' ? event.button === 0 : true),
  });

  function reset() {
    apply(initial);
    persist();
    emit(handle, 'orbit:resize:reset', { size, target });
  }

  function onDblClick() { reset(); }

  function onKeydown(event) {
    if (!keyboard) return;
    const decKey = vertical ? 'ArrowUp' : 'ArrowLeft';
    const incKey = vertical ? 'ArrowDown' : 'ArrowRight';
    const amount = event.shiftKey ? step * 3 : step;
    let next = null;
    if (event.key === decKey) next = size - amount * growSign;
    else if (event.key === incKey) next = size + amount * growSign;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    else if (event.key === 'Enter') { reset(); event.preventDefault(); return; }
    if (next === null) return;
    event.preventDefault();
    apply(next);
    persist();
    haptic('light');
    emit(handle, 'orbit:resize:move', { size, target, source: 'keyboard' });
    emit(handle, 'orbit:resize:end', { size, target, source: 'keyboard' });
  }

  const onWindowResize = () => {
    // If the viewport shrinks below max, keep the pane usable via CSS max-width;
    // our stored size stays, but clamp the applied size for layout safety.
    if (!dragging) apply(clamp(size, min, max));
  };

  handle.addEventListener('dblclick', onDblClick);
  handle.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', onWindowResize);

  return {
    get size() { return size; },
    set(next, opts) { apply(next); persist(); if (opts?.animate === false) void 0; },
    reset,
    target,
    destroy() {
      detachDrag();
      handle.removeEventListener('dblclick', onDblClick);
      handle.removeEventListener('keydown', onKeydown);
      window.removeEventListener('resize', onWindowResize);
      handle.classList.remove('is-resizing');
    },
  };
});

export default { attach };
