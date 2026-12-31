/**
 * components/story-viewer.js — full-bleed stories with progress bars, tap
 * zones, hold-to-pause, swipe-down dismiss and reply pill.
 *
 *   openStoryViewer({
 *     stories: [{ id, name, avatar?, time?, items: [{ src, caption?, durMs=5000 }] }],
 *     startIndex: 0, startItem: 0,
 *     onReply(text, { group, item, groupIndex, itemIndex }),
 *     onClose(reason), onSeen(group, item),
 *   });
 *   // A flat array of items [{ src, caption, durMs }] is wrapped in one story.
 *
 * Declarative trigger:
 *   <button data-component="story-viewer" data-story='{"name":"Mira","items":[…] }'>…</button>
 *   or data-stories='[ { group }, … ]' on an element containing [data-story-group].
 *
 * Gestures: tap left third = previous, right third = next, centre = pause;
 * press-and-hold pauses; swipe down dismisses (>96px or >600px/s); reply pill.
 * Keyboard: ←/→ items, Space pause, Esc close.
 * Reduced motion: manual taps only, static bars, no slide/parallax animation.
 * Events: orbit:story:open {groupIndex,itemIndex}; orbit:story:change {…,source};
 *         orbit:story:pause {paused}; orbit:story:reply {text,group,item};
 *         orbit:story:close {reason}; orbit:story:seen {…}.
 */
import { h, emit, clamp, markOverlay, uid, num } from '../core/dom.js';
import { createFocusTrap, lockScroll, unlockScroll } from '../core/focus.js';
import { tween, EASING, MOTION, animate } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const AVATAR_COLORS = ['#2F5D62', '#7A4E3A', '#4E4F9A', '#8A5A2B', '#3F6B4A', '#5B4B6E'];
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function normalizeStories(stories) {
  let list = stories;
  if (!list) return [];
  if (!Array.isArray(list)) list = [list];
  if (!list.length) return [];
  const first = list[0];
  // Flat item list: [{ src, caption }]
  if (first && (first.src || first.url) && !Array.isArray(first.items)) {
    return [{ id: 'story', name: 'Stories', items: list.map((it) => ({ ...it, src: it.src || it.url })) }];
  }
  return list.map((group, gi) => ({
    id: group.id || `story-${gi}`,
    name: group.name || 'Story',
    handle: group.handle || '',
    avatar: group.avatar || null,
    time: group.time || 'now',
    items: (group.items || []).map((it, ii) => ({
      id: it.id || `item-${gi}-${ii}`,
      src: it.src || it.url || '',
      kind: it.kind || 'image',
      poster: it.poster || null,
      caption: it.caption || '',
      durMs: num(it.durMs, 5000),
      seen: !!it.seen,
    })),
  })).filter((g) => g.items.length);
}

/**
 * openStoryViewer(options) -> controller { el, close(reason), next(), prev(), get isOpen }.
 */
export function openStoryViewer(options = {}) {
  const groups = normalizeStories(options.stories);
  if (!groups.length) return { close() {}, next() {}, prev() {}, isOpen: false };
  let groupIndex = clamp(Math.round(options.startIndex ?? options.groupIndex ?? 0), 0, groups.length - 1);
  let itemIndex = clamp(Math.round(options.startItem ?? options.itemIndex ?? 0), 0, groups[groupIndex].items.length - 1);

  let open = true;
  let closing = false;
  let trap = null;
  let paused = false;        // manual pause via centre tap / Space
  let holding = false;       // hold-to-pause while pointer is down
  let rafId = 0;
  let elapsed = 0;
  let lastTs = 0;
  let currentDur = 5000;
  let barFills = [];
  let barsWrap = null;
  const reduce = prefersReducedMotion();

  /* ------------------------------- DOM ----------------------------------- */
  const overlay = h('div', {
    class: 'orbit-story',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Stories',
    tabindex: '-1',
  });
  const backdrop = h('div', { class: 'orbit-story__backdrop', 'aria-hidden': 'true' });
  const frame = h('div', { class: 'orbit-story__frame' });

  const bars = h('div', { class: 'orbit-story__bars', 'aria-hidden': 'true' });
  const avatar = h('span', { class: 'orbit-story__avatar', 'aria-hidden': 'true' });
  const avatarImg = h('img', { class: 'orbit-story__avatar-img', alt: '', draggable: 'false' });
  avatar.append(avatarImg);
  const nameEl = h('strong', { class: 'orbit-story__name' });
  const timeEl = h('span', { class: 'orbit-story__time' });
  const closeBtn = h('button', { type: 'button', class: 'orbit-story__close', 'aria-label': 'Close stories', 'data-story-close': '' }, icon('close', { size: 22 }));
  const top = h('header', { class: 'orbit-story__top' },
    h('div', { class: 'orbit-story__who' }, avatar, h('div', { class: 'orbit-story__who-text' }, nameEl, timeEl)),
    closeBtn,
  );

  const media = h('div', { class: 'orbit-story__media', 'data-story-surface': '' });
  const mediaInner = h('div', { class: 'orbit-story__media-inner' });
  const img = h('img', { class: 'orbit-story__img', alt: '', draggable: 'false', decoding: 'async' });
  const errorBox = h('div', { class: 'orbit-story__error', hidden: true }, icon('image', { size: 28 }), h('span', { text: 'Story unavailable' }));
  const pauseBadge = h('div', { class: 'orbit-story__pause', hidden: true, 'aria-hidden': 'true' }, icon('pause', { size: 30 }));
  const captionEl = h('p', { class: 'orbit-story__caption' });
  mediaInner.append(img, errorBox, pauseBadge);
  media.append(mediaInner, captionEl);

  const replyInput = h('input', {
    class: 'orbit-story__reply-input', type: 'text', placeholder: 'Reply to story',
    'aria-label': 'Reply to story', autocomplete: 'off', enterkeyhint: 'send',
  });
  const replySend = h('button', { type: 'submit', class: 'orbit-story__reply-send', 'aria-label': 'Send reply' }, icon('send', { size: 18 }));
  const replyForm = h('form', { class: 'orbit-story__reply', 'data-story-reply': '' }, replyInput, replySend);

  frame.append(bars, top, media, replyForm);
  const prevBtn = h('button', { type: 'button', class: 'orbit-story__side orbit-story__side--prev', 'aria-label': 'Previous story', 'data-story-prev': '' }, icon('chevronLeft', { size: 26 }));
  const nextBtn = h('button', { type: 'button', class: 'orbit-story__side orbit-story__side--next', 'aria-label': 'Next story', 'data-story-next': '' }, icon('chevronRight', { size: 26 }));
  const statusEl = h('span', { class: 'orbit-story__status', 'aria-live': 'polite' });
  overlay.append(backdrop, prevBtn, frame, nextBtn, statusEl);
  document.body.append(overlay);
  lockScroll();
  markOverlay(overlay, true);

  /* ---------------------------- state helpers ---------------------------- */
  const currentGroup = () => groups[groupIndex];
  const currentItem = () => currentGroup().items[itemIndex];
  const isPaused = () => paused || holding;

  function stopTicker() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function syncPauseUi() {
    const p = isPaused();
    pauseBadge.hidden = !p;
    overlay.dataset.paused = p ? 'true' : 'false';
    if (!reduce && open && !closing) {
      if (p) stopTicker();
      else startTicker();
    }
  }

  function updateBarPosition() {
    barFills.forEach((fill, i) => {
      if (i < itemIndex) fill.style.transform = 'scaleX(1)';
      else if (i > itemIndex) fill.style.transform = 'scaleX(0)';
      else fill.style.transform = reduce ? 'scaleX(1)' : `scaleX(${clamp(elapsed / currentDur, 0, 1)})`;
    });
  }

  function buildBars() {
    bars.textContent = '';
    barFills = [];
    currentGroup().items.forEach((item, i) => {
      const fill = h('span', { class: 'orbit-story__bar-fill' });
      const bar = h('span', { class: 'orbit-story__bar', 'data-story-bar': String(i) }, fill);
      bars.append(bar);
      barFills.push(fill);
    });
    updateBarPosition();
  }

  function tick(ts) {
    rafId = 0;
    if (!open || closing) return;
    if (isPaused()) { lastTs = ts; return; }
    if (!lastTs) lastTs = ts;
    const dt = Math.min(ts - lastTs, 100);
    lastTs = ts;
    elapsed += dt;
    if (elapsed >= currentDur) {
      elapsed = currentDur;
      updateBarPosition();
      next(true);
      return;
    }
    updateBarPosition();
    rafId = requestAnimationFrame(tick);
  }

  function startTicker() {
    if (reduce || rafId || !open || closing) return;
    lastTs = 0;
    rafId = requestAnimationFrame(tick);
  }

  function paintMeta() {
    const group = currentGroup();
    const item = currentItem();
    nameEl.textContent = group.name;
    timeEl.textContent = group.time || '';
    if (group.avatar) {
      avatarImg.src = group.avatar;
      avatarImg.hidden = false;
      avatar.textContent = '';
      avatar.append(avatarImg);
    } else {
      avatarImg.removeAttribute('src');
      avatarImg.hidden = true;
      avatar.textContent = group.name.trim().charAt(0).toUpperCase();
      avatar.style.background = AVATAR_COLORS[groupIndex % AVATAR_COLORS.length];
    }
    captionEl.textContent = item.caption || '';
    captionEl.hidden = !item.caption;
    statusEl.textContent = `${group.name}, story ${itemIndex + 1} of ${group.items.length}${item.caption ? `: ${item.caption}` : ''}`;
    replyInput.placeholder = `Reply to ${group.name}`;
    replyInput.setAttribute('aria-label', `Reply to ${group.name}`);
    overlay.dataset.group = String(groupIndex);
    overlay.dataset.item = String(itemIndex);
    img.alt = item.caption || `${group.name} story`;
  }

  function loadItem({ direction = 1, source = 'api', animateIn = true } = {}) {
    stopTicker();
    const group = currentGroup();
    const item = currentItem();
    paused = false;
    holding = false;
    elapsed = 0;
    currentDur = Math.max(300, num(item.durMs, 5000));
    errorBox.hidden = true;
    img.hidden = false;
    img.onerror = onImgError;
    img.src = item.src;
    paintMeta();
    buildBars();
    syncPauseUi();
    if (!item.seen) {
      item.seen = true;
      emit(overlay, 'orbit:story:seen', {
        group, item, groupIndex, itemIndex, storyId: group.id, itemId: item.id,
      });
      options.onSeen?.(group, item, { groupIndex, itemIndex });
    }
    if (animateIn) {
      if (reduce) {
        animate(mediaInner, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear', fill: 'none' });
      } else {
        const fromX = source === 'prev' ? '-8%' : source === 'next' ? '8%' : '0%';
        animate(mediaInner, [
          { opacity: 0, transform: `translate3d(${fromX}, 0, 0) scale(1.015)` },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ], { duration: MOTION.d4, easing: EASING.soft, fill: 'none' });
      }
    }
    if (!isPaused()) startTicker();
  }

  function onImgError() {
    errorBox.hidden = false;
    img.hidden = true;
  }

  function emitChange(source, direction) {
    emit(overlay, 'orbit:story:change', {
      groupIndex, itemIndex, group: currentGroup(), item: currentItem(), source, direction,
      groupCount: groups.length, itemCount: currentGroup().items.length,
    });
  }

  function next(auto = false, source = auto ? 'auto' : 'next') {
    if (!open || closing) return;
    const group = currentGroup();
    if (itemIndex < group.items.length - 1) {
      itemIndex += 1;
      loadItem({ direction: 1, source: 'next' });
      haptic('light');
      emitChange(source, 1);
    } else if (groupIndex < groups.length - 1) {
      groupIndex += 1;
      itemIndex = 0;
      loadItem({ direction: 1, source: 'next' });
      haptic('light');
      emitChange(source, 1);
    } else {
      close(auto ? 'ended' : 'next-end');
    }
  }

  function prev(source = 'prev') {
    if (!open || closing) return;
    const group = currentGroup();
    if (itemIndex > 0) {
      itemIndex -= 1;
      loadItem({ direction: -1, source: 'prev' });
      haptic('light');
      emitChange(source, -1);
    } else if (groupIndex > 0) {
      groupIndex -= 1;
      itemIndex = currentGroup().items.length - 1;
      loadItem({ direction: -1, source: 'prev' });
      haptic('light');
      emitChange(source, -1);
    } else {
      elapsed = 0;
      updateBarPosition();
      if (!isPaused()) startTicker();
    }
  }

  function setPaused(value, source = 'api') {
    if (paused === value) return;
    paused = value;
    syncPauseUi();
    emit(overlay, 'orbit:story:pause', { paused: isPaused(), source });
  }

  function togglePause(source = 'tap') {
    setPaused(!paused, source);
  }

  /* ------------------------------ pointer -------------------------------- */
  let press = null;
  let holdTimer = 0;
  let returning = null;

  function setFrameTransform(y, scale = 1) {
    frame.style.transform = y === 0 && scale === 1 ? '' : `translate3d(0, ${y}px, 0) scale(${scale})`;
    if (y === 0) backdrop.style.opacity = '';
    else backdrop.style.opacity = String(clamp(1 - y / 600, 0.4, 1));
    overlay.classList.toggle('is-dismissing', y > 0);
  }

  function clearHold() {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = 0;
  }

  function onPointerDown(event) {
    if (closing || !open) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target.closest?.('.orbit-story__reply, button, input, [data-story-no-tap]')) return;
    if (returning) { returning.cancel(); returning = null; }
    clearHold();
    press = {
      pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY,
      lastX: event.clientX, lastY: event.clientY,
      startT: now(), lastT: now(),
      vx: 0, vy: 0,
      axis: null, dragging: false, held: false, cancelled: false,
      surface: media,
    };
    holdTimer = setTimeout(() => {
      holdTimer = 0;
      if (!press || press.cancelled || press.moved) return;
      press.held = true;
      holding = true;
      syncPauseUi();
    }, 180);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
  }

  function onPointerMove(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    const dx = event.clientX - press.startX;
    const dy = event.clientY - press.startY;
    const t = now();
    const dt = Math.max(t - press.lastT, 8);
    press.vx = ((event.clientX - press.lastX) / dt) * 1000;
    press.vy = ((event.clientY - press.lastY) / dt) * 1000;
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    press.lastT = t;
    if (Math.hypot(dx, dy) > 10) press.moved = true;

    if (!press.axis && Math.hypot(dx, dy) > 10) {
      press.axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
      if (press.axis === 'y' && dy > 0) {
        press.dragging = true;
        clearHold();
        holding = false;
        syncPauseUi();
      }
    }
    if (press.dragging && press.axis === 'y') {
      const y = Math.max(0, dy);
      if (reduce) {
        frame.style.transform = '';
        backdrop.style.opacity = String(clamp(1 - y / 600, 0.4, 1));
      } else {
        setFrameTransform(y, 1 - Math.min(y / 2600, 0.06));
      }
      emit(overlay, 'orbit:story:drag', { dy: y, progress: clamp(y / 300, 0, 1) });
    }
  }

  function unbindPointer() {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
  }

  function onPointerUp(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    const p = press;
    press = null;
    clearHold();
    unbindPointer();
    if (holding) {
      holding = false;
      syncPauseUi();
    }
    if (p.held && !p.dragging) return; // hold-to-pause release does not navigate

    if (p.dragging) {
      const dy = Math.max(0, event.clientY - p.startY);
      if (dy > 96 || p.vy > 600) {
        close('swipe');
        return;
      }
      // Spring back.
      const startY = dy;
      overlay.classList.remove('is-dismissing');
      if (reduce || startY < 1) {
        setFrameTransform(0, 1);
        return;
      }
      returning = tween({
        from: startY, to: 0, duration: MOTION.d3, easing: EASING.snappy,
        onUpdate: (v) => setFrameTransform(v, 1 - Math.min(v / 2600, 0.06)),
        onComplete: () => { returning = null; setFrameTransform(0, 1); },
      });
      return;
    }
    if (p.cancelled || p.moved) return;
    const elapsedTap = now() - p.startT;
    if (elapsedTap > 600) return;
    // Tap zones: left third prev, centre pause, right third next.
    const rect = media.getBoundingClientRect();
    const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0.5;
    if (ratio < 1 / 3) prev('tap');
    else if (ratio > 2 / 3) next(false, 'tap');
    else togglePause('tap');
  }

  function onPointerCancel(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    press = null;
    clearHold();
    unbindPointer();
    if (holding) { holding = false; syncPauseUi(); }
    setFrameTransform(0, 1);
  }

  /* ------------------------------ keyboard ------------------------------- */
  function onKeydown(event) {
    if (closing || !open) return;
    const typing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      next(false, 'key');
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      prev('key');
    } else if (event.key === ' ' || event.key === 'Spacebar') {
      if (typing) return;
      event.preventDefault();
      togglePause('key');
    }
  }

  /* ------------------------------- reply --------------------------------- */
  function onSubmit(event) {
    event.preventDefault();
    const text = replyInput.value.trim();
    if (!text) { replyInput.focus(); return; }
    const group = currentGroup();
    const item = currentItem();
    haptic('confirm');
    emit(overlay, 'orbit:story:reply', {
      text, group, item, groupIndex, itemIndex, groupId: group.id, itemId: item.id,
    });
    options.onReply?.(text, { group, item, groupIndex, itemIndex });
    replyInput.value = '';
  }

  /* ------------------------------- closing ------------------------------- */
  function close(reason = 'api') {
    if (closing || !open) return;
    closing = true;
    open = false;
    stopTicker();
    clearHold();
    unbindPointer();
    if (returning) { returning.cancel(); returning = null; }
    document.removeEventListener('keydown', onKeydown);
    const finish = () => {
      if (overlay.dataset.orbitClosed === 'true') return;
      overlay.dataset.orbitClosed = 'true';
      markOverlay(overlay, false);
      if (trap) { trap.deactivate({ restore: true }); trap = null; }
      unlockScroll();
      overlay.remove();
      emit(document, 'orbit:story:close', { reason, groupIndex, itemIndex });
      options.onClose?.(reason);
    };
    const finishOnce = () => { finish(); };
    if (reduce) {
      const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      a.finished.catch(() => {}).then(finishOnce);
      setTimeout(finishOnce, 170);
      return;
    }
    try {
      const a = overlay.animate([
        { opacity: 1, transform: 'translate3d(0,0,0)' },
        { opacity: 0, transform: `translate3d(0, ${reason === 'swipe' ? '80px' : '18px'}, 0)` },
      ], { duration: MOTION.exit, easing: EASING.exit, fill: 'forwards' });
      a.finished.catch(() => {}).then(finishOnce);
      setTimeout(finishOnce, MOTION.exit + 90);
    } catch { finishOnce(); }
  }

  /* ------------------------------- wiring -------------------------------- */
  media.addEventListener('pointerdown', onPointerDown);
  media.addEventListener('contextmenu', (event) => event.preventDefault());
  replyForm.addEventListener('pointerdown', (event) => event.stopPropagation());
  replyForm.addEventListener('submit', onSubmit);
  replyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); replyInput.blur(); }
  });
  closeBtn.addEventListener('click', () => close('close-button'));
  prevBtn.addEventListener('click', () => prev('button'));
  nextBtn.addEventListener('click', () => next(false, 'button'));
  overlay.addEventListener('click', (event) => { if (event.target === overlay || event.target === backdrop) close('backdrop'); });
  document.addEventListener('keydown', onKeydown);

  trap = createFocusTrap(overlay, {
    initialFocus: closeBtn,
    returnFocus: true,
    onEscape: () => close('escape'),
  });

  paintMeta();
  loadItem({ source: 'open', animateIn: !reduce });
  overlay.dataset.state = 'open';
  trap.activate();
  if (reduce) {
    overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
  } else {
    overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.d3, easing: EASING.standard });
    frame.animate([
      { transform: 'scale(.96) translateY(12px)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ], { duration: MOTION.d4, easing: EASING.soft, fill: 'none' });
  }
  emit(overlay, 'orbit:story:open', {
    groupIndex, itemIndex, groupCount: groups.length,
    itemCount: currentGroup().items.length, group: currentGroup(), item: currentItem(),
  });

  return {
    el: overlay,
    close,
    next: () => next(false, 'api'),
    prev: () => prev('api'),
    togglePause,
    goTo(g, i = 0) {
      groupIndex = clamp(g, 0, groups.length - 1);
      itemIndex = clamp(i, 0, currentGroup().items.length - 1);
      loadItem({ source: 'next' });
      emitChange('api', 1);
    },
    get isOpen() { return open && !closing; },
    get groupIndex() { return groupIndex; },
    get itemIndex() { return itemIndex; },
  };
}

/* --------------------------- declarative triggers -------------------------- */
export const attach = makeAttachable('story-viewer', (el, options = {}) => {
  const readJson = (raw) => {
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch { return null; }
  };
  let stories = readJson(options.stories ?? options.story ?? el.dataset.stories ?? el.dataset.story);
  if (!stories) {
    const nodes = Array.from(el.querySelectorAll('[data-story-group]'));
    if (nodes.length) {
      stories = nodes.map((node) => {
        const parsed = readJson(node.dataset.storyGroup);
        if (parsed) return parsed;
        const items = Array.from(node.querySelectorAll('[data-story-item]')).map((it) => ({
          src: it.dataset.src || it.getAttribute('href') || '',
          caption: it.dataset.caption || '',
          durMs: it.dataset.durMs ? Number(it.dataset.durMs) : 5000,
        }));
        return { name: node.dataset.name || 'Story', avatar: node.dataset.avatar || null, items };
      });
    }
  }
  let current = null;
  if (!el.hasAttribute('aria-haspopup')) el.setAttribute('aria-haspopup', 'dialog');

  function open(event) {
    event?.preventDefault?.();
    const groupNode = event?.target?.closest?.('[data-story-group]');
    let startIndex = 0;
    if (groupNode && Array.isArray(stories)) {
      const nodes = Array.from(el.querySelectorAll('[data-story-group]'));
      startIndex = Math.max(0, nodes.indexOf(groupNode));
    }
    // Re-read single-story triggers each time in case data changed.
    const dynamic = !Array.isArray(stories) ? readJson(el.dataset.story) : null;
    current = openStoryViewer({
      stories: stories || dynamic,
      startIndex: options.startIndex ?? startIndex,
      onReply: options.onReply,
      onClose: (reason) => { current = null; options.onClose?.(reason); },
      onSeen: options.onSeen,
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

export default { attach, openStoryViewer };
