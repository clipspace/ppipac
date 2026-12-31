/**
 * gestures/swipe-reply.js — swipe a text bubble sideways to arm a reply.
 *
 * Attach to a bubble or a message list containing [data-swipe-reply-item].
 * Direction: incoming bubbles swipe right (LTR), outgoing bubbles swipe left
 * ([data-side="out"] or options.outgoingSelector); RTL mirrors automatically.
 * Media bubbles are excluded automatically:
 *   [data-no-swipe-reply], [data-kind="image|album|reel|media"], [data-type="media"]
 *
 * data-gesture="swipe-reply"
 *   data-arm-distance="72"  data-max-translate="96"  data-resistance="0.45"
 *   data-outgoing-selector='[data-side="out"]'
 *
 * Optional reply glyph: [data-swipe-reply-icon] inside the item or its row;
 * its opacity/scale follow drag progress (0 → 1.1 at the arm threshold).
 *
 * Events (emitted on the item, bubbling to the list):
 *   orbit:swipe-reply:start    { item, dx }
 *   orbit:swipe-reply:progress { item, dx, translate, progress, armed, direction }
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

export const DEFAULT_OUTGOING = '[data-side="out"], [data-side="outgoing"], .orbit-msg--out, .lab-msg--out';

export const attach = makeAttachable('swipe-reply', (el, options = {}) => {
  const armDistance = num(options.armDistance, 72);
  const maxTranslate = num(options.maxTranslate, 96);
  const resistance = num(options.resistance, 0.45);
  const lockThreshold = num(options.lockThreshold, 8);
  const excludeSelector = options.excludeSelector || DEFAULT_EXCLUDE;
  const outgoingSelector = options.outgoingSelector || DEFAULT_OUTGOING;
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

  /** +1 = swipe right (incoming LTR), -1 = swipe left (outgoing or RTL mirror). */
  function directionFor(item) {
    const outgoing = !!(item.matches?.(outgoingSelector) || item.closest?.(outgoingSelector));
    let dir = outgoing ? -1 : 1;
    try {
      if (getComputedStyle(item).direction === 'rtl') dir *= -1;
    } catch { /* noop */ }
    return dir;
  }

  function iconFor(item) {
    const own = item.querySelector?.('[data-swipe-reply-icon]');
    if (own) return own;
    if (delegated) return item.parentElement?.querySelector?.('[data-swipe-reply-icon]') || null;
    return null;
  }

  function setVisual(item, rawIn, sign) {
    const icon = iconFor(item);
    const raw = Math.max(0, rawIn);
    const armed = raw >= armDistance;
    if (prefersReducedMotion()) {
      item.dataset.replyArmed = armed ? 'true' : 'false';
      if (icon) { icon.style.opacity = ''; icon.style.transform = ''; }
      return { translate: 0, armed, raw };
    }
    const translateAbs = raw <= maxTranslate
      ? raw
      : maxTranslate + (raw - maxTranslate) * resistance;
    const capped = Math.min(translateAbs, maxTranslate + 24);
    item.style.transform = `translate3d(${sign * capped}px, 0, 0)`;
    if (icon) {
      const p = clamp(raw / armDistance, 0, 1.1);
      icon.style.opacity = String(clamp(p, 0, 1));
      icon.style.transform = `scale(${(0.6 + 0.4 * p).toFixed(3)})`;
    }
    item.dataset.replyArmed = armed ? 'true' : 'false';
    return { translate: capped, armed, raw };
  }

  function clearVisual(item) {
    if (!item) return;
    item.style.transform = '';
    item.style.willChange = '';
    delete item.dataset.replyArmed;
    const icon = iconFor(item);
    if (icon) { icon.style.opacity = ''; icon.style.transform = ''; }
  }

  function springToRest(item, fromTranslate, sign) {
    if (springBack) { springBack.cancel(); springBack = null; }
    if (prefersReducedMotion() || Math.abs(fromTranslate) < 0.5) {
      clearVisual(item);
      return;
    }
    springBack = tween({
      from: fromTranslate, to: 0, duration: MOTION.d3, easing: EASING.snappy,
      onUpdate: (v) => {
        item.style.transform = `translate3d(${sign * v}px, 0, 0)`;
        const icon = iconFor(item);
        if (icon) icon.style.opacity = String(clamp(v / armDistance, 0, 1));
      },
      onComplete: () => { springBack = null; clearVisual(item); },
    });
  }

  const detachDrag = onPointerDrag(el, {
    start(info) {
      const item = resolveItem(info.target);
      if (!item) { current = null; return; }
      if (springBack) { springBack.cancel(); springBack = null; }
      const sign = directionFor(item);
      current = { item, armed: false, translate: 0, dx: 0, sign };
      item.style.willChange = 'transform';
      emit(item, 'orbit:swipe-reply:start', { item, dx: 0, direction: sign });
    },
    move(info) {
      if (!current) return;
      const { item, sign } = current;
      const dx = info.dx;
      const raw = Math.max(0, dx * sign);
      const visual = setVisual(item, raw, sign);
      const nowArmed = visual.armed;
      if (nowArmed !== current.armed && nowArmed) {
        haptic('medium');
        emit(item, 'orbit:swipe-reply:armed', { item, armed: true });
      } else if (nowArmed !== current.armed && !nowArmed) {
        emit(item, 'orbit:swipe-reply:armed', { item, armed: false });
      }
      current.armed = nowArmed;
      current.translate = visual.translate;
      current.dx = raw;
      emit(item, 'orbit:swipe-reply:progress', {
        item, dx,
        translate: visual.translate,
        progress: clamp(visual.raw / armDistance, 0, 1),
        armed: nowArmed,
        direction: sign,
      });
    },
    end(info) {
      if (!current) return;
      const { item, armed, translate, dx, sign } = current;
      current = null;
      springToRest(item, translate, sign);
      emit(item, 'orbit:swipe-reply:release', { item, armed, dx, direction: sign });
      if (armed) emit(item, 'orbit:swipe-reply:arm', { item, dx, direction: sign });
    },
    cancel() {
      if (!current) return;
      const { item, translate, sign } = current;
      current = null;
      springToRest(item, translate, sign);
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
