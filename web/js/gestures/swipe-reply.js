/**
 * gestures/swipe-reply.js — swipe a text bubble to arm a reply.
 *
 * Attach to a bubble or a message list containing [data-swipe-reply-item].
 * Media bubbles are excluded automatically:
 *   [data-no-swipe-reply], [data-kind="image|album|reel|media"], [data-type="media"]
 *
 * data-gesture="swipe-reply"
 *   data-arm-distance="72"  data-max-translate="96"  data-resistance="0.45"
 *
 * Events:
 *   orbit:swipe-reply:start    { item, dx }
 *   orbit:swipe-reply:progress { item, dx, translate, progress, armed }
 *   orbit:swipe-reply:armed    { item, armed }        (once per crossing)
 *   orbit:swipe-reply:release  { item, armed, dx }
 *   orbit:swipe-reply:arm      { item, dx }           (committed reply)
 *   orbit:swipe-reply:cancel   { item }
 */
import { onPointerDrag } from '../core/pointer.js';
import { emit, clamp, num } from '../core/dom.js';
import { tween, EASING, MOTION } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';

export const DEFAULT_EXCLUDE = [
  '[data-no-swipe-reply]',
  '[data-kind="image"]', '[data-kind="album"]', '[data-kind="reel"]', '[data-kind="media"]',
  '[data-type="media"]',
].join(', ');

export const attach = makeAttachable('swipe-reply', (el, options = {}) => {
  const armDistance = num(options.armDistance, 72);
  const maxTranslate = num(options.maxTranslate, 96);
  const resistance = num(options.resistance, 0.45);
  const lockThreshold = num(options.lockThreshold, 8);
  const excludeSelector = options.excludeSelector || DEFAULT_EXCLUDE;
  const itemSelector = options.itemSelector || '[data-swipe-reply-item]';
  const delegated = !!el.querySelector(itemSelector);
  const excludeInteractive = options.allowInteractive !== true;

  if (!delegated && el.matches?.(excludeSelector)) {
    el.dataset.swipeReplyDisabled = 'true';
    return { disabled: true, destroy() { delete el.dataset.swipeReplyDisabled; } };
  }

  let current = null;
  let springBack = null;

  function resolveItem(target) {
    if (!target || !target.closest) return null;
    if (!delegated) return el;
    const item = target.closest(itemSelector);
    if (!item || !el.contains(item)) return null;
    return item;
  }

  function isExcluded(target) {
    if (target.closest?.(excludeSelector)) return true;
    if (excludeInteractive && target.closest?.('button, a, input, textarea, select, [data-swipe-ignore]')) return true;
    // Direct attach: media nested inside the bubble still counts as media.
    if (!delegated && el.querySelector('img, video, [data-media]')) {
      const inMedia = target.closest('img, video, [data-media], [data-kind="image"], [data-kind="album"], [data-kind="reel"]');
      if (inMedia) return true;
    }
    return false;
  }

  function setVisual(item, dx) {
    const icon = item.querySelector('[data-swipe-reply-icon]');
    const sig = getComputedStyle(item).direction === 'rtl' ? -1 : 1;
    const raw = Math.max(0, dx) * sig;
    const armed = Math.abs(raw) >= armDistance;
    if (prefersReducedMotion()) {
      item.dataset.replyArmed = armed ? 'true' : 'false';
      if (icon) { icon.style.opacity = ''; icon.style.transform = ''; }
      return { translate: 0, armed, raw };
    }
    const abs = Math.abs(raw);
    const translateAbs = abs <= maxTranslate
      ? abs
      : maxTranslate + (abs - maxTranslate) * resistance;
    const capped = Math.min(translateAbs, maxTranslate + 24);
    item.style.transform = `translate3d(${sig * capped}px, 0, 0)`;
    if (icon) {
      const p = clamp(abs / armDistance, 0, 1.1);
      icon.style.opacity = String(clamp(p, 0, 1));
      icon.style.transform = `scale(${0.6 + 0.4 * p})`;
    }
    item.dataset.replyArmed = armed ? 'true' : 'false';
    return { translate: capped, armed, raw: abs };
  }

  function clearVisual(item) {
    if (!item) return;
    item.style.transform = '';
    item.style.willChange = '';
    delete item.dataset.replyArmed;
    const icon = item.querySelector('[data-swipe-reply-icon]');
    if (icon) { icon.style.opacity = ''; icon.style.transform = ''; }
  }

  function springToRest(item, fromTranslate) {
    if (springBack) { springBack.cancel(); springBack = null; }
    const sig = getComputedStyle(item).direction === 'rtl' ? -1 : 1;
    if (prefersReducedMotion() || Math.abs(fromTranslate) < 0.5) {
      clearVisual(item);
      return;
    }
    springBack = tween({
      from: fromTranslate, to: 0, duration: MOTION.d3, easing: EASING.snappy,
      onUpdate: (v) => { item.style.transform = `translate3d(${sig * v}px, 0, 0)`; },
      onComplete: () => { springBack = null; clearVisual(item); },
    });
  }

  const detachDrag = onPointerDrag(el, {
    start(info) {
      const item = resolveItem(info.target);
      if (!item) { current = null; return; }
      if (springBack) { springBack.cancel(); springBack = null; }
      current = { item, armed: false, translate: 0, dx: 0 };
      item.style.willChange = 'transform';
      emit(item, 'orbit:swipe-reply:start', { item, dx: 0 });
    },
    move(info) {
      if (!current) return;
      const { item } = current;
      const dx = Math.max(0, info.dx);
      const visual = setVisual(item, dx);
      const nowArmed = visual.armed;
      if (nowArmed !== current.armed && nowArmed) {
        haptic('medium');
        emit(item, 'orbit:swipe-reply:armed', { item, armed: true });
      } else if (nowArmed !== current.armed && !nowArmed) {
        emit(item, 'orbit:swipe-reply:armed', { item, armed: false });
      }
      current.armed = nowArmed;
      current.translate = visual.translate;
      current.dx = dx;
      emit(item, 'orbit:swipe-reply:progress', {
        item, dx,
        translate: visual.translate,
        progress: clamp(visual.raw / armDistance, 0, 1),
        armed: nowArmed,
      });
    },
    end(info) {
      if (!current) return;
      const { item, armed, translate, dx } = current;
      current = null;
      springToRest(item, translate);
      emit(item, 'orbit:swipe-reply:release', { item, armed, dx: Math.max(0, info.dx) });
      if (armed) emit(item, 'orbit:swipe-reply:arm', { item, dx: Math.max(0, info.dx) });
    },
    cancel() {
      if (!current) return;
      const { item, translate } = current;
      current = null;
      springToRest(item, translate);
      emit(item, 'orbit:swipe-reply:cancel', { item });
    },
  }, {
    lockAxis: 'x',
    lockThreshold,
    filter: (event) => {
      if (!resolveItem(event.target)) return false;
      if (isExcluded(event.target)) return false;
      return true;
    },
  });

  return {
    destroy() {
      detachDrag();
      if (springBack) springBack.cancel();
      if (current) clearVisual(current.item);
      current = null;
      el.querySelectorAll?.('[data-swipe-reply-item]').forEach(clearVisual);
      if (!delegated) clearVisual(el);
    },
  };
});
