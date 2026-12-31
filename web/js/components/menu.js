/**
 * components/menu.js — context/action menus + long-press reaction tray.
 *
 * Imperative:
 *   const menu = openMenu({ anchor, x, y, title, items: [{ id, label, icon?, danger?, disabled?, checked?, shortcut? }], onSelect });
 *   openReactionTray({ anchor, x, y, reactions?, onPick });
 *
 * Declarative trigger:
 *   <button data-component="menu" data-menu-items='[{"id":"pin","label":"Pin"},…]'
 *           data-menu-trigger="click|context">Actions</button>
 *   or children: <span data-menu-item data-id="pin">Pin</span> (hidden template list)
 *
 * Events:
 *   orbit:menu:open   { items }
 *   orbit:menu:select { id, label, item, index }
 *   orbit:menu:close  { reason }
 *   orbit:reaction:pick { emoji, index }
 *   orbit:reaction:close { reason }
 *
 * Keyboard: ↑/↓/Home/End roving, Enter/Space select, Esc close, outside click
 * closes; focus returns to the trigger. role=menu / role=menuitem.
 */
import { h, emit, clamp, resolve, markOverlay } from '../core/dom.js';
import { createFocusTrap } from '../core/focus.js';
import { haptic } from '../core/haptic.js';
import { animate, MOTION, EASING } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const REACTIONS = [
  { emoji: '❤️', label: 'Love' },
  { emoji: '😂', label: 'Haha' },
  { emoji: '😮', label: 'Wow' },
  { emoji: '😢', label: 'Sad' },
  { emoji: '🙏', label: 'Thanks' },
  { emoji: '🔥', label: 'Fire' },
];

const openLayers = new Set();

function positionFloating(el, { anchor, x, y, offset = 8, align = 'start', margin = 8 } = {}) {
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const rect = el.getBoundingClientRect();
  let left;
  let top;
  if (anchor && anchor.getBoundingClientRect) {
    const a = anchor.getBoundingClientRect();
    if (align === 'center') left = a.left + a.width / 2 - rect.width / 2;
    else left = align === 'end' ? a.right - rect.width : a.left;
    top = a.bottom + offset;
    if (top + rect.height > vh - margin) top = a.top - rect.height - offset;
    if (top < margin) top = clamp(a.bottom + offset, margin, Math.max(margin, vh - rect.height - margin));
  } else {
    left = x ?? margin;
    top = (y ?? margin) + 2;
    if (left + rect.width > vw - margin) left = (x ?? margin) - rect.width;
    if (top + rect.height > vh - margin) top = (y ?? margin) - rect.height - 4;
  }
  left = clamp(left, margin, Math.max(margin, vw - rect.width - margin));
  top = clamp(top, margin, Math.max(margin, vh - rect.height - margin));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function isInteractiveTarget(target) {
  return !!target?.closest?.('.orbit-menu, .orbit-tray, [data-orbit-menu]');
}

/**
 * Shared floating layer lifecycle: append, trap, outside click, Escape.
 */
function mountLayer(el, { onClose, initialFocus, role = 'menu' } = {}) {
  el.setAttribute('role', role);
  el.style.visibility = 'hidden';
  document.body.append(el);
  markOverlay(el, true);
  openLayers.add(el);

  let closed = false;
  let trap = null;

  function close(reason = 'api') {
    if (closed) return;
    closed = true;
    openLayers.delete(el);
    markOverlay(el, false);
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('resize', onReposition);
    window.removeEventListener('scroll', onReposition, true);
    if (trap) { trap.deactivate({ restore: true, skipRestore: reason === 'outside' ? false : false }); trap = null; }
    el.remove();
    onClose?.(reason);
  }

  function onOutside(event) {
    if (el.contains(event.target)) return;
    close('outside');
  }

  function onKeydown(event) {
    if (closed) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close('escape');
    }
  }

  const onReposition = () => { if (el._orbitReposition) el._orbitReposition(); };

  trap = createFocusTrap(el, {
    initialFocus,
    returnFocus: true,
    onEscape: () => close('escape'),
  });

  el.addEventListener('keydown', onKeydown);

  return {
    reveal() {
      el.style.visibility = '';
      if (!prefersReducedMotion()) {
        el.animate(
          [{ opacity: 0, transform: 'scale(.94) translateY(4px)' }, { opacity: 1, transform: 'none' }],
          { duration: MOTION.d2, easing: EASING.snappy, fill: 'both' },
        ).finished?.catch?.(() => {});
      }
      if (trap) trap.activate();
      requestAnimationFrame(() => {
        document.addEventListener('pointerdown', onOutside, true);
      });
    },
    close,
    get closed() { return closed; },
    el,
  };
}

/**
 * openMenu({ items, anchor?, x?, y?, title?, onSelect?, align?, className?, label? })
 * Returns controller { close(reason), el, get isOpen }.
 */
export function openMenu(options = {}) {
  const items = (options.items || []).filter(Boolean);
  const menu = h('div', {
    class: `orbit-menu ${options.className || ''}`.trim(),
    'data-orbit-menu': '',
    'aria-label': options.label || options.title || 'Menu',
  });
  if (options.title) menu.append(h('div', { class: 'orbit-menu__title', text: options.title }));
  const list = h('div', { class: 'orbit-menu__list' });
  const buttons = [];
  let activeIndex = -1;

  function focusItem(index) {
    const enabled = buttons.filter((b) => !b.disabled);
    if (!enabled.length) return;
    const next = clamp(index, 0, enabled.length - 1);
    buttons.forEach((b) => b.setAttribute('tabindex', '-1'));
    enabled[next].setAttribute('tabindex', '0');
    enabled[next].focus({ preventScroll: true });
    activeIndex = buttons.indexOf(enabled[next]);
  }

  function choose(item, index, event) {
    if (item.disabled) return;
    haptic('light');
    emit(menu, 'orbit:menu:select', { id: item.id ?? item.label, label: item.label, item, index });
    const result = options.onSelect?.(item, index, event);
    layer.close('select');
    return result;
  }

  items.forEach((item, index) => {
    const btn = h('button', {
      type: 'button',
      class: `orbit-menu__item ${item.danger ? 'is-danger' : ''}`.trim(),
      role: 'menuitem',
      tabindex: '-1',
      disabled: !!item.disabled,
      'aria-disabled': item.disabled ? 'true' : null,
      'data-id': item.id ?? '',
    },
    item.icon ? h('span', { class: 'orbit-menu__icon' }, typeof item.icon === 'string' && item.icon.length <= 2 ? item.icon : icon(item.icon, { size: 18 })) : null,
    h('span', { class: 'orbit-menu__label', text: item.label }),
    item.checked ? h('span', { class: 'orbit-menu__check', 'aria-hidden': 'true' }, icon('check', { size: 16 })) : null,
    item.shortcut ? h('span', { class: 'orbit-menu__shortcut', text: item.shortcut }) : null);
    btn.addEventListener('click', (event) => choose(item, index, event));
    buttons.push(btn);
    list.append(btn);
  });
  menu.append(list);

  let layer;
  function onMenuKeydown(event) {
    if (!buttons.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const enabledIdx = buttons.map((b, i) => (b.disabled ? -1 : i)).filter((i) => i >= 0);
      if (!enabledIdx.length) return;
      const pos = enabledIdx.indexOf(activeIndex);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const nextPos = (pos + step + enabledIdx.length) % enabledIdx.length;
      focusItem(enabledIdx[nextPos]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusItem(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusItem(buttons.length - 1);
    }
  }
  menu.addEventListener('keydown', onMenuKeydown);

  layer = mountLayer(menu, {
    onClose: (reason) => {
      options.onClose?.(reason);
      emit(options.trigger || document, 'orbit:menu:close', { reason });
      options.trigger?.setAttribute?.('aria-expanded', 'false');
    },
  });
  menu._orbitReposition = () => positionFloating(menu, options);

  menu._orbitReposition = () => positionFloating(menu, options);
  positionFloating(menu, options);
  layer.reveal();
  options.trigger?.setAttribute?.('aria-expanded', 'true');
  const firstEnabled = buttons.findIndex((b) => !b.disabled);
  if (firstEnabled >= 0) {
    // Defer so the trap can take focus first, then land on the first item.
    requestAnimationFrame(() => { if (!layer.closed) focusItem(firstEnabled); });
  }
  emit(options.trigger || document, 'orbit:menu:open', { items });
  return {
    el: menu,
    close: (reason = 'api') => layer.close(reason),
    get isOpen() { return !layer.closed; },
  };
}

/**
 * openReactionTray({ anchor?, x?, y?, reactions?, onPick?, label? })
 * reaction entries: string emoji or { emoji, label }.
 */
export function openReactionTray(options = {}) {
  const reactions = (options.reactions || REACTIONS).map((r) =>
    typeof r === 'string' ? { emoji: r, label: r } : r);
  const tray = h('div', {
    class: 'orbit-tray',
    'data-orbit-tray': '',
    role: 'menu',
    'aria-label': options.label || 'Reactions',
    'aria-orientation': 'horizontal',
  });
  const buttons = [];
  let layer;
  let active = -1;

  function focusAt(index) {
    const n = buttons.length;
    if (!n) return;
    active = ((index % n) + n) % n;
    buttons.forEach((b, i) => b.setAttribute('tabindex', i === active ? '0' : '-1'));
    buttons[active].focus({ preventScroll: true });
  }

  reactions.forEach((reaction, index) => {
    const emoji = typeof reaction === 'string' ? reaction : reaction.emoji;
    const label = typeof reaction === 'string' ? reaction : (reaction.label || reaction.emoji);
    const btn = h('button', {
      type: 'button', class: 'orbit-tray__btn', role: 'menuitem',
      tabindex: '-1', 'aria-label': label, 'data-emoji': emoji, title: label,
    }, h('span', { class: 'orbit-tray__emoji', 'aria-hidden': 'true', text: emoji }));
    btn.addEventListener('click', () => {
      haptic('light');
      emit(tray, 'orbit:reaction:pick', { emoji, label, index });
      options.onPick?.(emoji, reaction, index);
      layer.close('pick');
    });
    buttons.push(btn);
    tray.append(btn);
  });

  if (options.more !== false) {
    const more = h('button', {
      type: 'button', class: 'orbit-tray__btn orbit-tray__more', role: 'menuitem',
      tabindex: '-1', 'aria-label': 'More reactions',
    }, icon('plus', { size: 18 }));
    more.addEventListener('click', () => {
      options.onMore?.();
      layer.close('more');
    });
    buttons.push(more);
    tray.append(more);
  }

  tray.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') { event.preventDefault(); focusAt(active + 1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); focusAt(active - 1); }
    else if (event.key === 'Home') { event.preventDefault(); focusAt(0); }
    else if (event.key === 'End') { event.preventDefault(); focusAt(buttons.length - 1); }
  });

  layer = mountLayer(tray, {
    onClose: (reason) => {
      options.onClose?.(reason);
      emit(document, 'orbit:reaction:close', { reason });
    },
  });
  positionFloating(tray, { ...options, offset: options.offset ?? 10, align: options.align || 'center' });
  tray._orbitReposition = () => positionFloating(tray, { ...options, offset: options.offset ?? 10, align: options.align || 'center' });
  layer.reveal();
  haptic('medium');
  requestAnimationFrame(() => {
    if (layer.closed) return;
    focusAt(0);
    if (!prefersReducedMotion()) {
      animate(tray, [
        { transform: 'scale(.72) translateY(8px)', opacity: 0 },
        { transform: 'scale(1.06) translateY(0)', opacity: 1, offset: 0.65 },
        { transform: 'scale(1) translateY(0)', opacity: 1 },
      ], { duration: MOTION.d5, easing: EASING.snappy, fill: 'none' });
      buttons.forEach((b, i) => {
        animate(b.firstElementChild || b, [
          { transform: 'scale(.4)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' },
        ], { duration: MOTION.d5 - 60, easing: EASING.snappy, delay: i * 22, fill: 'none' });
      });
    }
  });
  emit(options.trigger || document, 'orbit:reaction:open', { reactions });
  return { el: tray, close: (reason = 'api') => layer.close(reason) };
}

/* --------------------------- declarative trigger -------------------------- */

function readMenuItems(el, options) {
  if (Array.isArray(options.items)) return options.items;
  if (Array.isArray(el._orbitMenuItems)) return el._orbitMenuItems;
  const raw = el.dataset.menuItems;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* fall through */ }
  }
  const nodes = Array.from(el.querySelectorAll('[data-menu-item]'));
  if (nodes.length) {
    return nodes.map((node, i) => ({
      id: node.dataset.id || node.dataset.menuItem || `item-${i}`,
      label: node.dataset.label || node.textContent.trim(),
      danger: node.hasAttribute('data-danger'),
      disabled: node.hasAttribute('data-disabled'),
      checked: node.hasAttribute('data-checked'),
      shortcut: node.dataset.shortcut || undefined,
    }));
  }
  return [];
}

export const attach = makeAttachable('menu', (el, options = {}) => {
  const triggerMode = options.trigger || el.dataset.menuTrigger || 'click';
  if (options.items == null) {
    const datasetRaw = el.dataset.menuItems;
    if (datasetRaw) {
      try { el._orbitMenuItems = JSON.parse(datasetRaw); } catch { el._orbitMenuItems = []; }
    }
  }
  if (!el.hasAttribute('aria-haspopup')) el.setAttribute('aria-haspopup', 'menu');
  if (!el.hasAttribute('aria-expanded')) el.setAttribute('aria-expanded', 'false');
  let current = null;

  function open(event) {
    const items = readMenuItems(el, options);
    if (!items.length) return;
    const fromPointer = event && (triggerMode === 'context' || event.type === 'contextmenu');
    const coords = fromPointer
      ? { x: event.clientX, y: event.clientY }
      : { anchor: el, align: options.align || 'start' };
    current = openMenu({
      ...coords,
      items,
      title: options.title,
      trigger: el,
      onSelect: (item, index, ev) => {
        emit(el, 'orbit:menu:select', { id: item.id ?? item.label, label: item.label, item, index });
        options.onSelect?.(item, index, ev);
      },
      onClose: (reason) => {
        current = null;
        options.onClose?.(reason);
      },
    });
  }

  function onClick(event) {
    if (triggerMode !== 'click') return;
    if (current) return;
    event.preventDefault();
    open(event);
  }
  function onContext(event) {
    if (triggerMode !== 'context') return;
    event.preventDefault();
    open(event);
  }

  el.addEventListener('click', onClick);
  el.addEventListener('contextmenu', onContext);
  return {
    open: () => open(),
    close: () => current?.close('api'),
    get isOpen() { return !!current?.isOpen; },
    destroy() {
      current?.close('destroy');
      el.removeEventListener('click', onClick);
      el.removeEventListener('contextmenu', onContext);
    },
  };
});

export { REACTIONS };
export default { attach, openMenu, openReactionTray };
