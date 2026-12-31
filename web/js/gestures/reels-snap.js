/**
 * gestures/reels-snap.js — vertical reels pager: snap, tap, double-tap like,
 * long-press pause and progress scrubbing.
 *
 * Attach to the scroll-snap container:
 *   data-gesture="reels-snap"  data-item-selector="[data-reel]"
 *   CSS: scroll-snap-type: y mandatory; items scroll-snap-align: start;
 *        each item height: 100%. `[data-reel-progress]` is the scrub bar.
 *
 * Events:
 *   orbit:reels:change     { index, previous, item, source }
 *   orbit:reels:snap       { index, item }
 *   orbit:reels:tap        { index, item, x, y }
 *   orbit:reels:like       { index, item, x, y }        (double tap)
 *   orbit:reels:hold       { index, item, holding, released?, cancelled? }
 *   orbit:reels:seek       { index, item, ratio }
 *   orbit:reels:seek-end   { index, item, ratio }
 *   orbit:reels:toggle-play { index, item }             (keyboard Space)
 *
 * Controller: scrollToIndex(i, {behavior}), next(), prev(), index, destroy().
 */
import { emit, clamp, num } from '../core/dom.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { raf, caf } from '../core/raf.js';
import { makeAttachable } from '../core/registry.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const INTERACTIVE = 'button, a, input, textarea, select, [data-reel-no-tap], [data-reel-progress]';

export const attach = makeAttachable('reels-snap', (scroller, options = {}) => {
  const itemSelector = options.itemSelector || '[data-reel]';
  const holdDelay = num(options.holdDelay, 380);
  const doubleTapMs = num(options.doubleTapMs, 300);
  const tapDelay = num(options.tapDelay, 220);
  const snapIdle = num(options.snapIdle, 140);
  let active = 0;
  let scrollFrame = 0;
  let settleTimer = 0;
  let destroyed = false;
  let tapState = null;
  let holdTimer = 0;
  let holding = null;
  let tapTimer = 0;
  let lastTap = null;
  let scrub = null;
  let windowBound = false;

  function list() {
    return Array.from(scroller.querySelectorAll(itemSelector));
  }

  function setActive(next, source = 'scroll') {
    const arr = list();
    if (!arr.length) return;
    const i = clamp(next, 0, arr.length - 1);
    const previous = active;
    active = i;
    arr.forEach((item, idx) => {
      item.dataset.reelIndex = String(idx);
      if (idx === i) item.dataset.active = 'true';
      else delete item.dataset.active;
    });
    if (previous !== i || source === 'init') {
      emit(scroller, 'orbit:reels:change', { index: i, previous, item: arr[i], source });
    }
  }

  function nearestIndex() {
    const arr = list();
    if (!arr.length) return 0;
    const rootRect = scroller.getBoundingClientRect();
    let best = 0;
    let bestDist = Infinity;
    arr.forEach((item, i) => {
      const r = item.getBoundingClientRect();
      const dist = Math.abs(r.top - rootRect.top);
      if (dist < bestDist) { bestDist = dist; best = i; }
    });
    return best;
  }

  function onScroll() {
    if (scrollFrame) return;
    scrollFrame = raf(() => {
      scrollFrame = 0;
      const arr = list();
      if (!arr.length) return;
      const idx = nearestIndex();
      if (idx !== active) setActive(idx, 'scroll');
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = 0;
        const settled = nearestIndex();
        if (settled !== active) setActive(settled, 'scroll');
        const item = list()[active];
        haptic('light');
        emit(scroller, 'orbit:reels:snap', { index: active, item });
      }, snapIdle);
    });
  }

  function scrollToIndex(i, opts = {}) {
    const arr = list();
    if (!arr.length) return;
    const target = clamp(Math.round(i), 0, arr.length - 1);
    const item = arr[target];
    const delta = item.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    let behavior = opts.behavior || 'smooth';
    if (prefersReducedMotion()) behavior = 'auto';
    try {
      scroller.scrollTo({ top: scroller.scrollTop + delta, behavior });
    } catch {
      scroller.scrollTop += delta;
    }
    if (behavior === 'auto') {
      setActive(target, 'api');
    }
  }

  /* ------------------------------ keyboard ------------------------------- */
  function onKeydown(event) {
    const arr = list();
    if (!arr.length) return;
    const target = event.target;
    if (target.closest?.('[data-reel-progress]')) return; // scrub bar handles its own keys
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'j' || event.key === 'PageDown') {
      event.preventDefault();
      scrollToIndex(active + (event.key === 'PageDown' ? 2 : 1));
    } else if (event.key === 'ArrowUp' || event.key === 'k' || event.key === 'PageUp') {
      event.preventDefault();
      scrollToIndex(active - (event.key === 'PageUp' ? 2 : 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      scrollToIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      scrollToIndex(arr.length - 1);
    } else if (event.key === ' ' || event.key === 'Spacebar') {
      if (target.closest?.('button, a, input, textarea, select')) return;
      event.preventDefault();
      emit(scroller, 'orbit:reels:toggle-play', { index: active, item: arr[active] });
    }
  }

  /* ------------------------------ progress ------------------------------- */
  function ratioFromEvent(bar, rect, event) {
    return clamp((event.clientX - rect.left) / (rect.width || 1), 0, 1);
  }

  function emitSeek(type, state, ratio) {
    const arr = list();
    const item = arr[state.index];
    state.bar.setAttribute('aria-valuenow', ratio.toFixed(2));
    state.bar.setAttribute('aria-valuetext', `${Math.round(ratio * 100)}%`);
    const detail = { index: state.index, item, ratio };
    if (type === 'orbit:reels:seek-end') detail.final = true;
    emit(state.bar, type, detail);
  }

  function onScrubMove(event) {
    if (!scrub || event.pointerId !== scrub.pointerId) return;
    const ratio = ratioFromEvent(scrub.bar, scrub.rect, event);
    scrub.ratio = ratio;
    emitSeek('orbit:reels:seek', scrub, ratio);
  }
  function onScrubUp(event) {
    if (!scrub || event.pointerId !== scrub.pointerId) return;
    const state = scrub;
    scrub = null;
    window.removeEventListener('pointermove', onScrubMove);
    window.removeEventListener('pointerup', onScrubUp, true);
    window.removeEventListener('pointercancel', onScrubUp, true);
    state.item?.classList.remove('is-scrubbing');
    emitSeek('orbit:reels:seek-end', state, state.ratio);
  }

  function startScrub(event, bar) {
    const item = bar.closest(itemSelector);
    const arr = list();
    const index = arr.indexOf(item);
    if (index < 0) return;
    const rect = bar.getBoundingClientRect();
    scrub = {
      bar, item, index, rect, ratio: 0,
      pointerId: event.pointerId,
    };
    item.classList.add('is-scrubbing');
    window.addEventListener('pointermove', onScrubMove);
    window.addEventListener('pointerup', onScrubUp, true);
    window.addEventListener('pointercancel', onScrubUp, true);
    emitSeek('orbit:reels:seek-start', scrub, 0);
    const ratio = ratioFromEvent(bar, rect, event);
    scrub.ratio = ratio;
    emitSeek('orbit:reels:seek', scrub, ratio);
  }

  function onProgressKeydown(event) {
    const bar = event.target.closest?.('[data-reel-progress]');
    if (!bar) return;
    const item = bar.closest(itemSelector);
    const index = list().indexOf(item);
    if (index < 0) return;
    const current = clamp(num(bar.getAttribute('aria-valuenow'), 0), 0, 1);
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current + 0.05;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current - 0.05;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const ratio = clamp(next, 0, 1);
    const state = { bar, item, index, ratio };
    emitSeek('orbit:reels:seek', state, ratio);
    emitSeek('orbit:reels:seek-end', state, ratio);
  }

  /* --------------------------- tap / hold / like ------------------------- */
  function clearHoldTimer() {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = 0;
  }
  function clearTapTimer() {
    if (tapTimer) clearTimeout(tapTimer);
    tapTimer = 0;
  }
  function detachWindow() {
    if (!windowBound) return;
    windowBound = false;
    window.removeEventListener('pointermove', onWindowMove);
    window.removeEventListener('pointerup', onWindowUp, true);
    window.removeEventListener('pointercancel', onWindowCancel, true);
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.isPrimary === false) return;
    if (scrub) return;

    const bar = event.target.closest?.('[data-reel-progress]');
    if (bar) {
      event.preventDefault();
      startScrub(event, bar);
      return;
    }
    if (event.target.closest?.(INTERACTIVE)) return;
    const item = event.target.closest?.(itemSelector);
    if (!item) return;
    const index = list().indexOf(item);
    if (index < 0) return;

    detachWindow();
    clearHoldTimer();
    clearTapTimer();
    tapState = {
      pointerId: event.pointerId,
      x: event.clientX, y: event.clientY,
      t: now(), item, index,
      cancelled: false, longPressed: false,
    };
    windowBound = true;
    window.addEventListener('pointermove', onWindowMove, { passive: true });
    window.addEventListener('pointerup', onWindowUp, true);
    window.addEventListener('pointercancel', onWindowCancel, true);

    holdTimer = setTimeout(() => {
      holdTimer = 0;
      if (!tapState || tapState.cancelled) return;
      tapState.longPressed = true;
      holding = tapState;
      emit(item, 'orbit:reels:hold', { index: tapState.index, item, holding: true });
    }, holdDelay);
  }

  function cancelTapState() {
    clearHoldTimer();
    clearTapTimer();
    if (tapState) tapState.cancelled = true;
    tapState = null;
    holding = null;
    lastTap = null;
  }

  function onWindowMove(event) {
    if (!tapState || event.pointerId !== tapState.pointerId) return;
    if (Math.hypot(event.clientX - tapState.x, event.clientY - tapState.y) > 10) {
      clearHoldTimer();
      if (holding) {
        const { item, index, item: it } = holding;
        emit(item, 'orbit:reels:hold', { index, item: it, holding: false, cancelled: true });
        holding = null;
      }
      tapState.cancelled = true;
    }
  }

  function onWindowUp(event) {
    if (!tapState || event.pointerId !== tapState.pointerId) return;
    const state = tapState;
    tapState = null;
    windowBound = false;
    window.removeEventListener('pointermove', onWindowMove);
    window.removeEventListener('pointerup', onWindowUp, true);
    window.removeEventListener('pointercancel', onWindowCancel, true);
    clearHoldTimer();

    if (holding) {
      const h = holding;
      holding = null;
      emit(state.item, 'orbit:reels:hold', {
        index: state.index, item: state.item, holding: false, released: true,
      });
      state.longPressed = true;
    }
    if (state.cancelled || state.longPressed) return;

    const elapsed = now() - state.t;
    const moved = Math.hypot(event.clientX - state.x, event.clientY - state.y);
    if (elapsed > 420 || moved > 10) return;

    const t = now();
    if (
      lastTap &&
      t - lastTap.t <= doubleTapMs &&
      lastTap.index === state.index &&
      Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 32
    ) {
      lastTap = null;
      clearTapTimer();
      haptic('medium');
      emit(state.item, 'orbit:reels:like', {
        index: state.index, item: state.item, x: event.clientX, y: event.clientY,
      });
      return;
    }
    lastTap = { t, x: event.clientX, y: event.clientY, index: state.index };
    clearTapTimer();
    tapTimer = setTimeout(() => {
      tapTimer = 0;
      emit(state.item, 'orbit:reels:tap', {
        index: state.index, item: state.item, x: state.x, y: state.y,
      });
    }, tapDelay);
  }

  function onWindowCancel(event) {
    if (!tapState || event.pointerId !== tapState.pointerId) return;
    clearHoldTimer();
    if (holding) {
      emit(tapState.item, 'orbit:reels:hold', {
        index: tapState.index, item: tapState.item, holding: false, cancelled: true,
      });
    }
    holding = null;
    tapState = null;
    detachWindow();
  }

  /* -------------------------------- setup -------------------------------- */
  function prepareBars() {
    list().forEach((item) => {
      item.querySelectorAll('[data-reel-progress]').forEach((bar) => {
        if (!bar.hasAttribute('tabindex')) bar.setAttribute('tabindex', '0');
        if (!bar.hasAttribute('role')) bar.setAttribute('role', 'slider');
        bar.setAttribute('aria-orientation', 'horizontal');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '1');
        if (!bar.hasAttribute('aria-valuenow')) bar.setAttribute('aria-valuenow', '0');
        if (!bar.hasAttribute('aria-label')) bar.setAttribute('aria-label', 'Seek reel');
      });
    });
  }

  const isFocusable = scroller.matches('button, a, input, select, textarea, [tabindex]');
  if (!isFocusable) scroller.setAttribute('tabindex', '0');
  scroller.addEventListener('scroll', onScroll, { passive: true });
  scroller.addEventListener('keydown', onKeydown);
  scroller.addEventListener('keydown', onProgressKeydown, true);
  scroller.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('resize', onScroll);
  prepareBars();
  setActive(nearestIndex(), 'init');

  return {
    scrollToIndex,
    next: (opts) => scrollToIndex(active + 1, opts),
    prev: (opts) => scrollToIndex(active - 1, opts),
    refresh() { prepareBars(); setActive(nearestIndex(), 'refresh'); },
    get index() { return active; },
    get count() { return list().length; },
    destroy() {
      destroyed = true;
      if (scrollFrame) caf(scrollFrame);
      clearTimeout(settleTimer);
      clearTapTimer();
      clearHoldTimer();
      detachWindow();
      if (scrub) {
        window.removeEventListener('pointermove', onScrubMove);
        window.removeEventListener('pointerup', onScrubUp, true);
        window.removeEventListener('pointercancel', onScrubUp, true);
        scrub = null;
      }
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('keydown', onKeydown);
      scroller.removeEventListener('keydown', onProgressKeydown, true);
      scroller.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onScroll);
      if (!isFocusable) scroller.removeAttribute('tabindex');
      list().forEach((item) => { delete item.dataset.active; });
    },
  };
});
