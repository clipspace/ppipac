/**
 * gestures/horizontal-swipe.js — tab/screen pager swipe + edge-back.
 *
 * data-gesture="horizontal-swipe"
 *   data-mode="pager" | "edge-back"   (default pager)
 *   Pager: track = [data-swipe-track] (or the element), panels = its children
 *          optional indicator = [data-swipe-indicator]
 *   Edge-back: optional behind = [data-swipe-behind]
 *   data-index, data-commit-ratio="0.25", data-commit-velocity="450",
 *   data-edge-zone="48", data-mouse-drag="true", data-keys="true"
 *
 * Events (bubbling CustomEvents):
 *   orbit:swipe:start  { index, mode }
 *   orbit:swipe:move   { index, dx, progress, mode }
 *   orbit:swipe:change { index, previous, direction, source }
 *   orbit:swipe:end    { index, changed, mode }
 *   orbit:swipe:edge-back { cancelled: false }
 *   orbit:swipe:cancel { mode }
 */
import { onPointerDrag } from '../core/pointer.js';
import { emit, clamp, num } from '../core/dom.js';
import { tween, EASING, MOTION } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';

export const attach = makeAttachable('horizontal-swipe', (el, options = {}) => {
  const mode = options.mode || el.dataset.mode || 'pager';
  if (mode === 'edge-back') return attachEdgeBack(el, options);
  return attachPager(el, options);
});

function resolveIndicator(el, options) {
  if (options.indicator) {
    if (typeof options.indicator !== 'string') return options.indicator;
    return document.querySelector(options.indicator) || el.querySelector(options.indicator);
  }
  if (options.indicatorSelector) return document.querySelector(options.indicatorSelector);
  return el.querySelector('[data-swipe-indicator]');
}

function attachPager(el, options) {
  const track = (options.track && el.querySelector(options.track)) ||
    el.querySelector('[data-swipe-track]') || el;
  const panelSelector = options.panelSelector || null;
  const panels = panelSelector
    ? Array.from(track.querySelectorAll(panelSelector))
    : Array.from(track.children).filter((n) => n.nodeType === 1 && !n.hasAttribute('data-swipe-ignore'));
  const indicator = resolveIndicator(el, options);
  const commitRatio = num(options.commitRatio, 0.25);
  const commitVelocity = num(options.commitVelocity, 450);
  const edgeResistance = num(options.edgeResistance, 0.35);
  const lockThreshold = num(options.lockThreshold, 8);
  const mouseDrag = options.mouseDrag !== false && options.mouseDrag !== 'false';
  const keys = options.keys !== false && options.keys !== 'false';
  const inertPanels = options.inert !== false && options.inert !== 'false';
  const maxIndex = Math.max(0, panels.length - 1);

  let index = clamp(Math.round(num(options.index ?? el.dataset.index, 0)), 0, maxIndex);
  let width = 0;
  let dragging = false;
  let anim = null;
  let offset = 0;
  let previousIndex = index;

  function measure() { width = el.getBoundingClientRect().width || 1; }
  function setOffset(px) {
    offset = px;
    track.style.transform = `translate3d(${px}px, 0, 0)`;
  }
  function setIndicator(i) {
    if (!indicator) return;
    indicator.style.transform = `translate3d(${i * 100}%, 0, 0)`;
    indicator.dataset.index = String(i);
  }
  function syncPanels() {
    if (!inertPanels) return;
    panels.forEach((panel, i) => {
      const active = i === index;
      panel.toggleAttribute('inert', !active);
      if (active) panel.removeAttribute('aria-hidden');
      else panel.setAttribute('aria-hidden', 'true');
    });
  }
  function positionFor(i) { return -i * width; }

  function snapTo(target, { animate = true, source = 'api', velocity = 0 } = {}) {
    const next = clamp(target, 0, maxIndex);
    const prev = index;
    index = next;
    const changed = prev !== next;
    measure();
    if (anim) { anim.cancel(); anim = null; }
    const from = offset;
    const to = positionFor(next);
    syncPanels();
    setIndicator(next);
    el.dataset.index = String(next);
    if (changed || source === 'api') {
      emit(el, 'orbit:swipe:change', { index: next, previous: prev, direction: next > prev ? 1 : next < prev ? -1 : 0, source });
    }
    if (changed && source !== 'api') haptic('light');
    if (!animate || prefersReducedMotion() || Math.abs(to - from) < 0.5) {
      setOffset(to);
      emit(el, 'orbit:swipe:end', { index: next, changed, mode: 'pager' });
      return Promise.resolve();
    }
    // Velocity can shorten/lengthen the detent a little; keep 280ms detent base.
    anim = tween({
      from, to, duration: MOTION.detent, easing: EASING.snappy,
      onUpdate: (v) => setOffset(v),
      onComplete: () => {
        anim = null;
        emit(el, 'orbit:swipe:end', { index: next, changed, mode: 'pager' });
      },
    });
    return anim.promise;
  }

  let dragStartOffset = 0;
  let dragStartIndex = 0;
  const detachDrag = onPointerDrag(el, {
    start() {
      measure();
      if (anim) { anim.cancel(); anim = null; }
      dragging = true;
      dragStartIndex = index;
      dragStartOffset = positionFor(index);
      setOffset(dragStartOffset);
      el.classList.add('is-swiping');
      el.dataset.swiping = 'true';
      emit(el, 'orbit:swipe:start', { index, mode: 'pager' });
    },
    move(info) {
      if (!dragging) return;
      let dx = info.dx;
      const atEdge = (index === 0 && dx > 0) || (index === maxIndex && dx < 0);
      if (atEdge) dx *= edgeResistance;
      setOffset(dragStartOffset + dx);
      emit(el, 'orbit:swipe:move', {
        index, dx, progress: width ? dx / width : 0, mode: 'pager',
      });
    },
    end(info) {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('is-swiping');
      delete el.dataset.swiping;
      const dx = info.dx;
      let target = dragStartIndex;
      if (dx < -width * commitRatio || info.vx < -commitVelocity) target = dragStartIndex + 1;
      else if (dx > width * commitRatio || info.vx > commitVelocity) target = dragStartIndex - 1;
      target = clamp(target, 0, maxIndex);
      snapTo(target, { animate: true, source: 'swipe', velocity: info.vx });
    },
    cancel() {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('is-swiping');
      delete el.dataset.swiping;
      emit(el, 'orbit:swipe:cancel', { mode: 'pager', index });
      snapTo(dragStartIndex, { animate: true, source: 'cancel' });
    },
    lock(info) {
      return true;
    },
  }, {
    lockAxis: 'x',
    lockThreshold,
    filter: (event) => {
      if (!mouseDrag && event.pointerType === 'mouse') return false;
      if (event.target.closest?.('input, textarea, select, [data-swipe-ignore]')) return false;
      return true;
    },
  });

  function onKeydown(event) {
    if (!keys) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let target = null;
    if (event.key === 'ArrowRight') target = index + 1;
    else if (event.key === 'ArrowLeft') target = index - 1;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = maxIndex;
    if (target === null) return;
    event.preventDefault();
    snapTo(target, { animate: true, source: 'key' });
  }

  const onResize = () => {
    measure();
    if (!dragging) setOffset(positionFor(index));
  };

  if (keys) {
    if (!el.hasAttribute('tabindex') && !el.matches('button, a, input, textarea, select, [contenteditable="true"]')) {
      el.setAttribute('tabindex', '0');
    }
    el.addEventListener('keydown', onKeydown);
  }
  window.addEventListener('resize', onResize);
  measure();
  setOffset(positionFor(index));
  setIndicator(index);
  syncPanels();
  el.dataset.index = String(index);

  return {
    goTo: (i, opts) => snapTo(i, { animate: opts?.animate !== false, source: opts?.source || 'api' }),
    next: (opts) => snapTo(index + 1, { animate: opts?.animate !== false, source: opts?.source || 'api' }),
    prev: (opts) => snapTo(index - 1, { animate: opts?.animate !== false, source: opts?.source || 'api' }),
    get index() { return index; },
    get count() { return panels.length; },
    update() { onResize(); },
    destroy() {
      detachDrag();
      if (anim) anim.cancel();
      window.removeEventListener('resize', onResize);
      el.removeEventListener('keydown', onKeydown);
      el.classList.remove('is-swiping');
      delete el.dataset.swiping;
      track.style.transform = '';
      if (indicator) indicator.style.transform = '';
    },
  };
}

function attachEdgeBack(el, options) {
  const edgeZone = num(options.edgeZone, 48);
  const edgeInset = num(options.edgeInset, 0);
  const commitRatio = num(options.commitRatio, 0.35);
  const commitVelocity = num(options.commitVelocity, 500);
  const behind = (options.behind && (typeof options.behind === 'string' ? document.querySelector(options.behind) : options.behind)) ||
    el.querySelector('[data-swipe-behind]');
  const lockThreshold = num(options.lockThreshold, 8);

  let width = 0;
  let dragging = false;
  let anim = null;
  let startLeft = 0;

  function apply(dx) {
    const progress = clamp(dx / (width || 1), 0, 1);
    el.style.transform = `translate3d(${dx}px, 0, 0)`;
    if (behind) {
      behind.style.transform = `translate3d(${-(1 - progress) * 0.3 * width}px, 0, 0)`;
    }
    return progress;
  }
  function reset() {
    el.style.transform = '';
    if (behind) behind.style.transform = '';
  }
  function animateTo(to, duration, easing) {
    if (anim) anim.cancel();
    const from = startLeft;
    if (prefersReducedMotion() || Math.abs(to - from) < 0.5) {
      startLeft = to;
      apply(to);
      return Promise.resolve();
    }
    anim = tween({
      from, to, duration, easing,
      onUpdate: (v) => { startLeft = v; apply(v); },
      onComplete: () => { anim = null; },
    });
    return anim.promise;
  }

  const detachDrag = onPointerDrag(el, {
    start(info) {
      const rect = el.getBoundingClientRect();
      width = rect.width || 1;
      dragging = true;
      startLeft = 0;
      if (anim) { anim.cancel(); anim = null; }
      el.classList.add('is-edge-swiping');
      emit(el, 'orbit:swipe:start', { index: 0, mode: 'edge-back' });
      emit(el, 'orbit:swipe:move', { index: 0, dx: 0, progress: 0, mode: 'edge-back' });
    },
    move(info) {
      if (!dragging) return;
      const dx = Math.max(0, info.dx);
      startLeft = dx;
      const progress = prefersReducedMotion() ? dx / width : apply(dx);
      emit(el, 'orbit:swipe:move', { index: 0, dx, progress, mode: 'edge-back' });
    },
    end(info) {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('is-edge-swiping');
      const dx = Math.max(0, info.dx);
      const progress = width ? dx / width : 0;
      const complete = progress > commitRatio || info.vx > commitVelocity || prefersReducedMotion() && dx > 72;
      if (complete) {
        const from = prefersReducedMotion() ? 0 : startLeft;
        animateTo(width, MOTION.d3, EASING.standard).then(() => {
          emit(el, 'orbit:swipe:edge-back', { cancelled: false, mode: 'edge-back' });
          emit(el, 'orbit:swipe:end', { index: 0, changed: true, mode: 'edge-back' });
          reset();
          startLeft = 0;
        });
        if (prefersReducedMotion()) { startLeft = from; }
      } else {
        animateTo(0, MOTION.d4, EASING.soft).then(() => {
          emit(el, 'orbit:swipe:cancel', { mode: 'edge-back', index: 0 });
          emit(el, 'orbit:swipe:end', { index: 0, changed: false, mode: 'edge-back' });
          reset();
          startLeft = 0;
        });
      }
    },
    cancel() {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('is-edge-swiping');
      animateTo(0, MOTION.d4, EASING.soft).then(() => {
        emit(el, 'orbit:swipe:cancel', { mode: 'edge-back', index: 0 });
        reset();
        startLeft = 0;
      });
    },
  }, {
    lockAxis: 'x',
    lockThreshold,
    filter: (event) => {
      if (options.mouseDrag === false) return false;
      const rect = el.getBoundingClientRect();
      const x = event.clientX - rect.left;
      if (x < edgeInset || x > edgeZone) return false;
      if (event.target.closest?.('input, textarea, select, button, a, [data-swipe-ignore]')) return false;
      return true;
    },
  });

  return {
    destroy() {
      detachDrag();
      if (anim) anim.cancel();
      el.classList.remove('is-edge-swiping');
      reset();
    },
  };
}
