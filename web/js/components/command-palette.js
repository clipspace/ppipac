/**
 * components/command-palette.js — Slack-style Cmd/Ctrl+K search palette.
 *
 *   <div data-component="command-palette" data-palette-items='[
 *          {"id":"mira","label":"Mira Chen","section":"People","description":"@mira","icon":"users"},
 *          {"id":"design","label":"#design","section":"Chats","description":"Channel"},
 *          {"id":"gif","label":"/gif","section":"Commands","description":"Send a GIF","icon":"hash"}
 *        ]'></div>
 *   // or children <span data-palette-item data-id data-section data-label data-description data-icon>
 *
 * Cmd/Ctrl+K (see components/shortcuts.js) opens the first attached palette.
 * Keyboard: type to filter, ↑/↓/Home/End navigate, Enter select, Esc close.
 * Events (on the overlay): orbit:palette:open {count}; orbit:palette:close {reason};
 *   orbit:palette:select {id, item, index, query}
 * API: controller.open(), close(), toggle(), setItems(items), isOpen, el.
 */
import { h, emit, clamp, markOverlay, uid } from '../core/dom.js';
import { createFocusTrap, lockScroll, unlockScroll } from '../core/focus.js';
import { haptic } from '../core/haptic.js';
import { animate, MOTION, EASING } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const DEFAULT_ITEMS = [
  { id: 'jump-mira', label: 'Mira Chen', section: 'People', description: '@mira · Product designer', icon: 'users' },
  { id: 'jump-jonas', label: 'Jonas Weber', section: 'People', description: '@jonas · Engineering', icon: 'users' },
  { id: 'jump-priya', label: 'Priya Nair', section: 'People', description: '@priya · Motion', icon: 'users' },
  { id: 'chat-design', label: '#design-review', section: 'Chats', description: '12 new messages', icon: 'hash' },
  { id: 'chat-launch', label: '#launch-planning', section: 'Chats', description: 'Channel · 8 members', icon: 'hash' },
  { id: 'cmd-gif', label: '/gif', section: 'Commands', description: 'Send a GIF', icon: 'image' },
  { id: 'cmd-remind', label: '/remind', section: 'Commands', description: 'Set a reminder in this chat', icon: 'clock' },
  { id: 'cmd-topic', label: '/topic', section: 'Commands', description: 'Set the channel topic', icon: 'chat' },
];

function normalizePaletteItems(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(Boolean).map((item, i) => (typeof item === 'string'
    ? { id: item, label: item, section: 'Results' }
    : {
      ...item,
      id: String(item.id ?? item.label ?? i),
      label: item.label || item.name || String(item.id ?? i),
      section: item.section || item.group || 'Results',
      description: item.description || item.desc || '',
      keywords: item.keywords || '',
    }));
}

export const attach = makeAttachable('command-palette', (host, options = {}) => {
  if (!host) return { open() {}, close() {}, destroy() {} };
  let raw = options.paletteItems ?? options.items;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
  if (!Array.isArray(raw)) {
    const dataRaw = host.dataset.paletteItems;
    if (dataRaw) { try { raw = JSON.parse(dataRaw); } catch { raw = null; } }
  }
  let items = normalizePaletteItems(raw);
  if (!items.length) {
    const nodes = Array.from(host.querySelectorAll('[data-palette-item]'));
    if (nodes.length) {
      items = nodes.map((node, i) => ({
        id: node.dataset.id || `item-${i}`,
        label: node.dataset.label || node.textContent.trim(),
        section: node.dataset.section || 'Results',
        description: node.dataset.description || '',
        icon: node.dataset.icon || undefined,
      }));
    }
  }
  if (!items.length) items = DEFAULT_ITEMS.slice();

  let open = false;
  let closing = false;
  let filtered = [];
  let activeIndex = 0;
  let trap = null;
  let previousFocus = null;
  const listId = uid('orbit-palette-list');

  const overlay = h('div', {
    class: 'orbit-palette',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Search and commands',
    hidden: true,
  });
  const scrim = h('div', { class: 'orbit-palette__scrim', 'data-palette-scrim': '' });
  const input = h('input', {
    class: 'orbit-palette__input', type: 'text', placeholder: 'Search people, chats, commands…',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': listId,
    'aria-autocomplete': 'list', 'aria-label': 'Search', autocomplete: 'off', spellcheck: 'false',
    enterkeyhint: 'go',
  });
  const clearBtn = h('button', { type: 'button', class: 'orbit-palette__clear', 'aria-label': 'Clear search', hidden: true }, icon('close', { size: 16 }));
  const searchRow = h('div', { class: 'orbit-palette__search' },
    icon('search', { size: 20 }),
    input,
    clearBtn,
    h('kbd', { class: 'orbit-kbd orbit-palette__esc', text: 'Esc' }),
  );
  const list = h('div', { class: 'orbit-palette__list', id: listId, role: 'listbox', 'aria-label': 'Results' });
  const foot = h('div', { class: 'orbit-palette__foot' },
    h('span', {}, h('kbd', { class: 'orbit-kbd', text: '↑' }), h('kbd', { class: 'orbit-kbd', text: '↓' }), ' navigate'),
    h('span', {}, h('kbd', { class: 'orbit-kbd', text: '↵' }), ' open'),
    h('span', {}, h('kbd', { class: 'orbit-kbd', text: 'esc' }), ' close'),
  );
  const panel = h('div', { class: 'orbit-palette__panel' }, searchRow, list, foot);
  overlay.append(scrim, panel);
  document.body.append(overlay);

  function sectionOf(itemsList) {
    const groups = new Map();
    itemsList.forEach((item) => {
      if (!groups.has(item.section)) groups.set(item.section, []);
      groups.get(item.section).push(item);
    });
    return groups;
  }

  function render() {
    const q = input.value.trim().toLowerCase();
    filtered = items.filter((item) => {
      if (!q) return true;
      return `${item.label} ${item.description} ${item.section} ${item.keywords}`.toLowerCase().includes(q);
    });
    activeIndex = clamp(activeIndex, 0, Math.max(0, filtered.length - 1));
    list.textContent = '';
    clearBtn.hidden = !input.value;
    if (!filtered.length) {
      list.append(h('div', { class: 'orbit-palette__empty' },
        h('p', { class: 'orbit-palette__empty-title', text: `No results for “${input.value.trim()}”` }),
        h('p', { class: 'orbit-palette__empty-body', text: 'Try a person, channel or slash command.' }),
      ));
      input.removeAttribute('aria-activedescendant');
      return;
    }
    const groups = sectionOf(filtered);
    let flatIndex = -1;
    for (const [section, sectionItems] of groups) {
      list.append(h('div', { class: 'orbit-palette__section', role: 'presentation', text: section }));
      for (const item of sectionItems) {
        flatIndex += 1;
        const index = flatIndex;
        const option = h('div', {
          class: 'orbit-palette__option',
          id: `${listId}-opt-${index}`,
          role: 'option',
          'aria-selected': index === activeIndex ? 'true' : 'false',
          'data-index': String(index),
          'data-id': item.id,
        },
          h('span', { class: 'orbit-palette__option-icon' }, icon(item.icon || (item.section === 'People' ? 'users' : item.section === 'Chats' ? 'hash' : 'search'), { size: 18 })),
          h('span', { class: 'orbit-palette__option-text' },
            h('span', { class: 'orbit-palette__option-label', text: item.label }),
            item.description ? h('span', { class: 'orbit-palette__option-desc', text: item.description }) : null,
          ),
          h('span', { class: 'orbit-palette__option-enter', 'aria-hidden': 'true' }, '↵'),
        );
        option.addEventListener('pointermove', () => { if (activeIndex !== index) { activeIndex = index; syncActive(); } });
        option.addEventListener('pointerdown', (event) => event.preventDefault());
        option.addEventListener('click', () => selectIndex(index));
        list.append(option);
      }
    }
    syncActive();
  }

  function syncActive() {
    const options = Array.from(list.querySelectorAll('.orbit-palette__option'));
    options.forEach((opt, i) => {
      const on = i === activeIndex;
      opt.setAttribute('aria-selected', on ? 'true' : 'false');
      opt.classList.toggle('is-active', on);
      if (on) {
        input.setAttribute('aria-activedescendant', opt.id);
        opt.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }

  function selectIndex(index) {
    const item = filtered[index];
    if (!item) return;
    haptic('light');
    const query = input.value.trim();
    emit(overlay, 'orbit:palette:select', { id: item.id, item, index, query });
    const result = options.onSelect?.(item, index, query);
    item.onSelect?.(item, index, query);
    close('select');
    return result;
  }

  function onInput() {
    activeIndex = 0;
    render();
    emit(overlay, 'orbit:palette:query', { query: input.value, count: filtered.length });
  }

  function onKeydown(event) {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length) { activeIndex = (activeIndex + 1) % filtered.length; syncActive(); }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length) { activeIndex = (activeIndex - 1 + filtered.length) % filtered.length; syncActive(); }
    } else if (event.key === 'Home') {
      event.preventDefault();
      activeIndex = 0; syncActive();
    } else if (event.key === 'End') {
      event.preventDefault();
      activeIndex = Math.max(0, filtered.length - 1); syncActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selectIndex(activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close('escape');
    } else if (event.key === 'Tab') {
      // Keep focus in the search field; the palette has no other tab stops.
      event.preventDefault();
    }
  }

  function openPalette(opts = {}) {
    if (open || closing) return;
    open = true;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlay.hidden = false;
    markOverlay(overlay, true);
    lockScroll();
    input.value = '';
    activeIndex = 0;
    render();
    trap = createFocusTrap(overlay, {
      initialFocus: input,
      returnFocus: false,
      onEscape: () => close('escape'),
    });
    trap.activate();
    input.focus({ preventScroll: true });
    if (prefersReducedMotion()) {
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
    } else {
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.d2, easing: EASING.standard, fill: 'none' });
      animate(panel, [
        { opacity: 0, transform: 'translate3d(0, -10px, 0) scale(.97)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ], { duration: MOTION.d3, easing: EASING.snappy, fill: 'none' });
    }
    emit(overlay, 'orbit:palette:open', { count: items.length, source: opts.source || 'api' });
  }

  function close(reason = 'api') {
    if (!open || closing) return;
    closing = true;
    open = false;
    if (trap) { trap.deactivate({ restore: false }); trap = null; }
    markOverlay(overlay, false);
    unlockScroll();
    emit(overlay, 'orbit:palette:close', { reason });
    options.onClose?.(reason);
    const finish = () => {
      closing = false;
      if (!open) overlay.hidden = true;
      if (previousFocus && previousFocus.isConnected) {
        try { previousFocus.focus({ preventScroll: true }); } catch { /* noop */ }
      }
      previousFocus = null;
    };
    if (prefersReducedMotion()) {
      const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, 160);
      return;
    }
    try {
      const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.exit, easing: EASING.exit, fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, MOTION.exit + 80);
    } catch { finish(); }
  }

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeydown);
  clearBtn.addEventListener('click', () => { input.value = ''; activeIndex = 0; render(); input.focus(); });
  scrim.addEventListener('click', () => close('backdrop'));
  overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) close('backdrop'); });

  return {
    el: overlay,
    panel,
    open: openPalette,
    close,
    toggle: () => (open ? close('toggle') : openPalette()),
    setItems(next, { silent = true } = {}) {
      items = normalizePaletteItems(next);
      if (open) render();
      if (!silent) emit(host, 'orbit:palette:items', { count: items.length });
    },
    getItems() { return items.slice(); },
    get isOpen() { return open; },
    destroy() {
      if (open) close('destroy');
      overlay.remove();
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeydown);
    },
  };
});

export default { attach };
