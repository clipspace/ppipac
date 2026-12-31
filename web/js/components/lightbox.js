/**
 * components/lightbox.js — zoomable photo lightbox with album pager + drag-close.
 *
 * Composes gestures/pinch-zoom.js + core/focus.js + core/spring.js.
 *
 *   const lb = openLightbox({
 *     items: [{ src, alt?, caption?, name?, time? }],
 *     index: 0, onClose(reason), onChange(index, item),
 *   });
 *   <img data-component="lightbox" data-lightbox-src="…">   // declarative image
 *   <div data-component="lightbox" data-lightbox-items='[…thumbnails or items…]'>…</div>
 *
 * Gestures: pinch 1–4x, double-tap 1↔2.5x at focal point, bounded pan,
 * horizontal album swipe at 1x (with FLIP-like slide settle), drag-down
 * dismiss at 1x (>96px or >900px/s), backdrop click, Esc.
 * Keyboard: ←/→ page, +/− zoom, 0 reset, Home/End, Esc close.
 * Events: orbit:lightbox:open {index,count}; orbit:lightbox:change {index,previous,item};
 *         orbit:lightbox:close {index,reason}; orbit:zoom:* from pinch-zoom.
 */
import { h, emit, clamp, markOverlay, resolve } from '../core/dom.js';
import { createFocusTrap, lockScroll, unlockScroll } from '../core/focus.js';
import { tween, EASING, MOTION } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { attach as attachPinchZoom } from '../gestures/pinch-zoom.js';
import { icon } from './icons.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function normalizeItems(items) {
  return (items || []).map((item, i) => {
    if (typeof item === 'string') return { src: item, alt: `Photo ${i + 1}` };
    if (item && item.thumb && !item.src) return { ...item, src: item.thumb };
    return { ...item };
  }).filter((item) => item && item.src);
}

/**
 * openLightbox({ items, index, onClose, onChange, ariaLabel })
 * Returns controller { el, close(reason), goTo(index, opts), get index, get isOpen }.
 */
export function openLightbox(options = {}) {
  const items = normalizeItems(options.items);
  if (!items.length) return { close() {}, goTo() {}, isOpen: false };
  let index = clamp(Math.round(options.index || 0), 0, items.length - 1);
  let closing = false;
  let destroyed = false;
  let trap = null;
  const zoomCtrls = [];
  const viewports = [];

  const overlay = h('div', {
    class: 'orbit-lightbox',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': options.ariaLabel || 'Photo viewer',
    tabindex: '-1',
  });
  const backdrop = h('div', { class: 'orbit-lightbox__backdrop', 'data-lb-backdrop': '' });
  const who = h('div', { class: 'orbit-lightbox__who' });
  const whoAvatar = h('span', { class: 'orbit-lightbox__avatar', 'aria-hidden': 'true' });
  const whoName = h('strong', { class: 'orbit-lightbox__name' });
  const whoTime = h('span', { class: 'orbit-lightbox__time' });
  who.append(whoAvatar, h('div', { class: 'orbit-lightbox__who-text' }, whoName, whoTime));

  const zoomOutBtn = h('button', { type: 'button', class: 'orbit-lightbox__tool', 'data-lb-zoom-out': '', 'aria-label': 'Zoom out' }, icon('minus', { size: 20 }));
  const zoomInBtn = h('button', { type: 'button', class: 'orbit-lightbox__tool', 'data-lb-zoom-in': '', 'aria-label': 'Zoom in' }, icon('plus', { size: 20 }));
  const closeBtn = h('button', { type: 'button', class: 'orbit-lightbox__tool orbit-lightbox__close', 'data-lb-close': '', 'aria-label': 'Close viewer' }, icon('close', { size: 22 }));
  const top = h('header', { class: 'orbit-lightbox__top' }, who, h('div', { class: 'orbit-lightbox__tools' }, zoomOutBtn, zoomInBtn, closeBtn));

  const track = h('div', { class: 'orbit-lightbox__track', 'data-lb-track': '' });
  const slides = items.map((item, i) => {
    const img = h('img', {
      class: 'orbit-lightbox__img', src: item.src, alt: item.alt || item.caption || `Photo ${i + 1}`,
      draggable: 'false', decoding: 'async',
    });
    const errorBox = h('div', { class: 'orbit-lightbox__error', hidden: true, text: "Couldn't load this photo." });
    img.addEventListener('error', () => { errorBox.hidden = false; img.hidden = true; });
    const zoomStage = h('div', { class: 'orbit-lightbox__zoom', 'data-zoom-stage': '' }, img, errorBox);
    const viewport = h('div', { class: 'orbit-lightbox__viewport', 'data-lb-viewport': '', 'data-lb-zoom': '' }, zoomStage);
    const slide = h('div', { class: 'orbit-lightbox__slide', 'data-lb-slide': '', 'aria-hidden': 'true' }, viewport);
    viewports.push(viewport);
    track.append(slide);
    return slide;
  });

  const prevBtn = h('button', { type: 'button', class: 'orbit-lightbox__arrow orbit-lightbox__arrow--prev', 'data-lb-prev': '', 'aria-label': 'Previous photo' }, icon('chevronLeft', { size: 26 }));
  const nextBtn = h('button', { type: 'button', class: 'orbit-lightbox__arrow orbit-lightbox__arrow--next', 'data-lb-next': '', 'aria-label': 'Next photo' }, icon('chevronRight', { size: 26 }));
  const stage = h('div', { class: 'orbit-lightbox__stage', 'data-lb-stage': '' }, prevBtn, track, nextBtn);

  const caption = h('p', { class: 'orbit-lightbox__caption' });
  const counter = h('span', { class: 'orbit-lightbox__counter', 'aria-live': 'polite' });
  const bottom = h('footer', { class: 'orbit-lightbox__bottom' }, caption, counter);

  overlay.append(backdrop, top, stage, bottom);
  document.body.append(overlay);
  lockScroll();
  markOverlay(overlay, true);

  /* ------------------------------ helpers -------------------------------- */
  function stageWidth() {
    return stage.getBoundingClientRect().width || window.innerWidth || 1;
  }
  function restingTransform(i = index) {
    return `translate3d(${-i * 100}%, 0, 0)`;
  }
  function setTrack(i, px = 0, py = 0) {
    if (px === 0 && py === 0) {
      track.style.transform = restingTransform(i);
    } else {
      track.style.transform = `translate3d(calc(${-i * 100}% + ${px}px), ${py}px, 0)`;
    }
  }
  function resetDragVisuals() {
    backdrop.style.opacity = '';
    top.style.opacity = '';
    bottom.style.opacity = '';
    overlay.classList.remove('is-dragging');
  }
  function syncMeta() {
    const item = items[index];
    const name = item.name || item.author || options.title || '';
    who.hidden = !name && !item.time;
    whoName.textContent = name || '';
    whoTime.textContent = item.time || '';
    whoAvatar.textContent = name ? name.trim().charAt(0).toUpperCase() : '';
    whoAvatar.hidden = !name;
    caption.textContent = item.caption || '';
    caption.hidden = !item.caption;
    counter.textContent = `${index + 1} / ${items.length}`;
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
      slide.toggleAttribute('inert', !active);
    });
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === items.length - 1;
    overlay.dataset.index = String(index);
  }
  function activeZoom() { return zoomCtrls[index]; }

  let anim = null;
  function stopAnim() { if (anim) { anim.cancel(); anim = null; } }

  function goTo(target, opts = {}) {
    if (destroyed || closing) return;
    const next = clamp(Math.round(target), 0, items.length - 1);
    const previous = index;
    const { source = 'api', animate: shouldAnimate = true } = opts;
    if (next === previous) { setTrack(index, 0, 0); return; }
    // Reset zoom on the outgoing slide.
    zoomCtrls[previous]?.reset({ animate: false });
    index = next;
    syncMeta();
    haptic('light');
    stopAnim();
    const width = stageWidth();
    const fromX = -previous * width + (opts.dx || 0);
    const toX = -next * width;
    const finish = () => {
      anim = null;
      setTrack(index, 0, 0);
    };
    if (!shouldAnimate || prefersReducedMotion()) {
      finish();
    } else {
      anim = tween({
        from: fromX, to: toX, duration: MOTION.detent, easing: EASING.snappy,
        onUpdate: (x) => { track.style.transform = `translate3d(${x}px, 0, 0)`; },
        onComplete: finish,
      });
    }
    emit(overlay, 'orbit:lightbox:change', { index, previous, item: items[index], source });
    options.onChange?.(index, items[index]);
  }

  /* ------------------------------ zoom wiring ----------------------------- */
  viewports.forEach((viewport) => {
    const ctrl = attachPinchZoom(viewport, {
      stage: viewport.querySelector('[data-zoom-stage]'),
      minScale: 1, maxScale: 4, doubleTapScale: 2.5,
    });
    zoomCtrls.push(ctrl);
  });

  let drag = null;
  let dragTimer = 0;

  function onZoomDrag(event) {
    const ctrl = activeZoom();
    if (closing || !ctrl || ctrl.getState().scale > 1.01) return;
    const d = event.detail;
    if (d.phase === 'end') {
      if (drag) finishZoomDrag(d);
      return;
    }
    if (d.phase === 'start') {
      stopAnim();
      drag = {
        index, axis: null, startT: now(),
        startX: d.dx, startY: d.dy,
        lastDx: 0, lastDy: 0, vx: 0, vy: 0,
      };
      return;
    }
    if (!drag) return;
    drag.lastDx = d.dx;
    drag.lastDy = d.dy;
    drag.vx = d.vx;
    drag.vy = d.vy;
    if (!drag.axis) {
      if (Math.hypot(d.dx, d.dy) < 8) return;
      drag.axis = Math.abs(d.dx) >= Math.abs(d.dy) ? 'x' : 'y';
    }
    if (drag.axis === 'x') {
      const atEdge = (drag.index === 0 && d.dx > 0) || (drag.index === items.length - 1 && d.dx < 0);
      const dx = atEdge ? d.dx * 0.3 : d.dx;
      track.style.transform = `translate3d(calc(${-drag.index * 100}% + ${dx}px), 0, 0)`;
      overlay.classList.add('is-paging');
    } else {
      const dy = Math.max(-40, d.dy);
      const progress = clamp(Math.abs(dy) / 320, 0, 1);
      if (dy < 0) {
        track.style.transform = restingTransform(drag.index);
      } else {
        track.style.transform = `translate3d(${-drag.index * 100}%, ${dy}px, 0)`;
        backdrop.style.opacity = String(1 - progress * 0.7);
        top.style.opacity = String(1 - progress);
        bottom.style.opacity = String(1 - progress);
      }
      overlay.classList.add('is-dragging');
    }
    if (d.phase === 'move') {
      emit(overlay, 'orbit:lightbox:drag', { dx: d.dx, dy: d.dy, axis: drag.axis, index: drag.index });
    }
  }

  function finishZoomDrag(d) {
    const state = drag;
    drag = null;
    overlay.classList.remove('is-dragging', 'is-paging');
    if (!state || !state.axis || d.cancelled) {
      settleBack(state || { index });
      return;
    }
    if (state.axis === 'x') {
      const width = stageWidth();
      const dx = d.dx;
      const vx = d.vx || 0;
      let target = state.index;
      if ((dx < -width * 0.25 || vx < -450) && state.index < items.length - 1) target = state.index + 1;
      else if ((dx > width * 0.25 || vx > 450) && state.index > 0) target = state.index - 1;
      if (target !== state.index) {
        goTo(target, { source: 'swipe', dx });
      } else {
        settleBack(state, dx);
      }
    } else {
      const dy = Math.max(0, d.dy);
      const vy = d.vy || 0;
      if (dy > 96 || vy > 900) {
        close('swipe');
      } else {
        settleBack(state, 0, Math.max(0, d.dy));
      }
    }
  }

  function settleBack(state, dx = 0, dy = 0) {
    resetDragVisuals();
    const width = stageWidth();
    const fromX = -state.index * width + (dx || 0);
    const fromY = dy || 0;
    const toX = -state.index * width;
    const startProgress = clamp(Math.abs(fromY) / 320, 0, 1);
    if (prefersReducedMotion() || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) {
      setTrack(state.index, 0, 0);
      return;
    }
    stopAnim();
    anim = tween({
      from: 0, to: 1, duration: MOTION.d3, easing: EASING.snappy,
      onUpdate: (p) => {
        const x = fromX + (toX - fromX) * p;
        const y = fromY * (1 - p);
        track.style.transform = y === 0 && p === 1
          ? restingTransform(state.index)
          : `translate3d(${x}px, ${y}px, 0)`;
        if (fromY) {
          const k = (1 - p) * startProgress;
          backdrop.style.opacity = String(1 - k * 0.7);
          top.style.opacity = String(1 - k);
          bottom.style.opacity = String(1 - k);
        }
      },
      onComplete: () => {
        anim = null;
        resetDragVisuals();
        setTrack(state.index, 0, 0);
      },
    });
  }

  /* -------------------------------- closing ------------------------------- */
  function close(reason = 'api') {
    if (closing || destroyed) return;
    closing = true;
    stopAnim();
    clearTimeout(dragTimer);
    document.removeEventListener('keydown', onKeydown);
    const finish = () => {
      if (destroyed) return;
      destroyed = true;
      markOverlay(overlay, false);
      zoomCtrls.forEach((ctrl) => { try { ctrl.destroy(); } catch { /* noop */ } });
      for (const vp of viewports) attachPinchZoom.detach(vp);
      if (trap) { trap.deactivate({ restore: true }); trap = null; }
      unlockScroll();
      overlay.remove();
      emit(document, 'orbit:lightbox:close', { index, reason, item: items[index] });
      options.onClose?.(reason);
    };
    if (prefersReducedMotion()) {
      overlay.classList.add('is-closing');
      const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, 160);
      return;
    }
    try {
      const a = overlay.animate([
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(.97)' },
      ], { duration: MOTION.exit, easing: EASING.exit, fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, MOTION.exit + 90);
    } catch { finish(); }
  }

  /* ------------------------------- listeners ------------------------------ */
  function onKeydown(event) {
    if (closing || destroyed) return;
    const ctrl = activeZoom();
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (index > 0) goTo(index - 1, { source: 'key' });
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (index < items.length - 1) goTo(index + 1, { source: 'key' });
    } else if (event.key === 'Home') {
      event.preventDefault();
      goTo(0, { source: 'key' });
    } else if (event.key === 'End') {
      event.preventDefault();
      goTo(items.length - 1, { source: 'key' });
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      ctrl?.zoomBy(1.5);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      ctrl?.zoomBy(1 / 1.5);
    } else if (event.key === '0') {
      event.preventDefault();
      ctrl?.reset();
    }
  }

  overlay.addEventListener('orbit:zoom:drag', onZoomDrag);
  overlay.addEventListener('orbit:zoom:change', (event) => {
    overlay.toggleAttribute('data-zoomed', event.detail.scale > 1.01);
  });

  prevBtn.addEventListener('click', () => goTo(index - 1, { source: 'button' }));
  nextBtn.addEventListener('click', () => goTo(index + 1, { source: 'button' }));
  zoomInBtn.addEventListener('click', () => activeZoom()?.zoomBy(1.5));
  zoomOutBtn.addEventListener('click', () => activeZoom()?.zoomBy(1 / 1.5));
  closeBtn.addEventListener('click', () => close('button'));
  overlay.addEventListener('click', (event) => {
    if (event.target === backdrop || event.target === overlay) close('backdrop');
  });
  overlay.addEventListener('dblclick', (event) => {
    if (event.target.closest?.('button')) event.preventDefault();
  });
  document.addEventListener('keydown', onKeydown);

  trap = createFocusTrap(overlay, {
    initialFocus: closeBtn,
    returnFocus: true,
    onEscape: () => close('escape'),
  });

  setTrack(index, 0, 0);
  syncMeta();
  trap.activate();
  if (!prefersReducedMotion()) {
    overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.d2, easing: EASING.standard });
    emit(overlay, 'orbit:lightbox:open', { index, count: items.length, item: items[index] });
  } else {
    overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
    emit(overlay, 'orbit:lightbox:open', { index, count: items.length, item: items[index] });
  }

  return {
    el: overlay,
    close,
    goTo,
    get index() { return index; },
    get isOpen() { return !closing && !destroyed; },
    getZoom() { return activeZoom()?.getState() || { scale: 1, x: 0, y: 0 }; },
  };
}

/* --------------------------- declarative opener --------------------------- */

export const attach = makeAttachable('lightbox', (el, options = {}) => {
  let items = options.lightboxItems ?? options.items;
  if (typeof items === 'string') { try { items = JSON.parse(items); } catch { items = null; } }
  if (!Array.isArray(items)) {
    const raw = el.dataset.lightboxItems;
    if (raw) { try { items = JSON.parse(raw); } catch { items = null; } }
  }
  if (!Array.isArray(items)) items = [];
  if (el.dataset.lightboxSrc) items = [{ src: el.dataset.lightboxSrc, alt: el.dataset.lightboxAlt || el.getAttribute('aria-label') || 'Photo' }, ...items];
  // Image triggers open a single photo; container triggers collect [data-lightbox-item] children.
  const isImageTrigger = el.matches('img, [data-lightbox-src]');
  const childItems = () => Array.from(el.querySelectorAll('[data-lightbox-item]')).map((node) => ({
    src: node.dataset.lightboxSrc || node.getAttribute('href') || node.dataset.src || '',
    alt: node.dataset.lightboxAlt || node.getAttribute('aria-label') || '',
    caption: node.dataset.lightboxCaption || '',
  })).filter((item) => item.src);
  if (!el.hasAttribute('aria-haspopup') && !isImageTrigger) el.setAttribute('aria-haspopup', 'dialog');
  let current = null;

  function open(event) {
    event?.preventDefault?.();
    let startIndex = 0;
    let list = Array.isArray(items) && items.length ? items.slice() : childItems();
    if (!list.length) return;
    if (options.itemSelector || event?.target?.closest?.('[data-lightbox-item]')) {
      const trigger = event?.target?.closest?.('[data-lightbox-item]');
      if (trigger) {
        const all = childItems();
        if (all.length) { list = all; startIndex = Math.max(0, all.findIndex((it) => it.src === (trigger.dataset.lightboxSrc || trigger.getAttribute('href') || trigger.dataset.src))); }
      }
    }
    current = openLightbox({
      items: list,
      index: options.index ?? startIndex,
      ariaLabel: options.ariaLabel || el.dataset.lightboxLabel,
      onChange: options.onChange,
      onClose: (reason) => { current = null; options.onClose?.(reason); },
    });
  }

  el.addEventListener('click', open);
  return {
    open: () => open(),
    close: () => current?.close('api'),
    get isOpen() { return !!current?.isOpen; },
    destroy() { el.removeEventListener('click', open); current?.close('destroy'); },
  };
});

export default { attach, openLightbox };
