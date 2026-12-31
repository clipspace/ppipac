/**
 * components/autocomplete.js — Slack-style @mention / /slash autocomplete
 * for textarea and text inputs, fully keyboard navigable.
 *
 *   import { attach } from './components/autocomplete.js';
 *   attach(textarea, {
 *     people: [{ id: 'mira', label: 'Mira Chen', insert: '@mira ', description: 'Product' }],
 *     commands: [{ id: 'gif', label: '/gif', insert: '/gif ', description: 'Send a GIF' }],
 *   });
 *
 * Declarative:
 *   <textarea data-component="autocomplete" data-people='[…]' data-commands='[…]'>
 *
 * Trigger: '@' or '/' at a word boundary before the caret, then any query.
 * Keys: ↑/↓ navigate, Enter/Tab insert, Esc dismiss. Click/tap inserts.
 * ARIA: input gets role=combobox, aria-autocomplete=list, aria-expanded,
 *       aria-controls, aria-activedescendant; list role=listbox, options.
 * Events: orbit:autocomplete:open {trigger, query, count}
 *         orbit:autocomplete:close {reason}
 *         orbit:autocomplete:select {trigger, query, item}
 */
import { h, emit, resolve, uid, clamp } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const TRIGGERS = {
  '@': { name: 'people', defaultItems: [] },
  '/': { name: 'commands', defaultItems: [] },
};

function findTrigger(text, caret) {
  const before = text.slice(0, caret);
  const match = /(^|\s)([@/])([\w.-]*)$/.exec(before);
  if (!match) return null;
  const trigger = match[2];
  const query = match[3] || '';
  const start = caret - query.length - 1;
  return { trigger, query, start, end: caret };
}

function normalizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, i) => {
    if (typeof item === 'string') return { id: item, label: item, insert: item };
    const label = item.label ?? item.name ?? item.id ?? String(i);
    const id = String(item.id ?? label);
    const insert = item.insert ?? (id.startsWith('/') || id.startsWith('@') ? `${id} ` : `${label} `);
    return { ...item, id, label, insert };
  });
}

export const attach = makeAttachable('autocomplete', (input, options = {}) => {
  if (!input) return { destroy() {} };
  const readJson = (value, fallback) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : fallback; } catch { return fallback; }
    }
    return fallback;
  };
  const people = normalizeItems(options.people ?? readJson(options.peopleJson, readJson(input.dataset.people, [])));
  const commands = normalizeItems(options.commands ?? readJson(options.commandsJson, readJson(input.dataset.commands, [])));
  const sources = {
    '@': options['@'] ?? options.mentions ?? people,
    '/': options['/'] ?? options.slashes ?? commands,
  };

  const listId = uid('orbit-ac');
  const list = h('div', { class: 'orbit-autocomplete', id: listId, role: 'listbox', hidden: true });
  document.body.append(list);

  let open = false;
  let items = [];
  let activeIndex = 0;
  let context = null;
  let selectedByPointer = false;

  function position() {
    const rect = input.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    let top = rect.top - listRect.height - 8;
    if (top < 8) top = rect.bottom + 8;
    let left = clamp(rect.left, 8, Math.max(8, vw - listRect.width - 8));
    // Keep the popup within the viewport horizontally.
    if (listRect.width > vw - 16) left = 8;
    list.style.left = `${Math.round(left)}px`;
    list.style.top = `${Math.round(top)}px`;
  }

  function render() {
    list.textContent = '';
    if (!items.length) {
      list.append(h('div', { class: 'orbit-autocomplete__empty', role: 'presentation', text: 'No matches' }));
      return;
    }
    items.forEach((item, index) => {
      const option = h('div', {
        class: 'orbit-autocomplete__option',
        id: `${listId}-opt-${index}`,
        role: 'option',
        'aria-selected': index === activeIndex ? 'true' : 'false',
        'data-index': String(index),
        'data-id': item.id,
      },
        h('span', { class: 'orbit-autocomplete__icon' }, typeof item.icon === 'string' && item.icon.length <= 2 ? item.icon : icon(item.icon || (item.id?.startsWith('/') ? 'hash' : 'users'), { size: 16 })),
        h('span', { class: 'orbit-autocomplete__text' },
          h('span', { class: 'orbit-autocomplete__label', text: item.label }),
          item.description ? h('span', { class: 'orbit-autocomplete__desc', text: item.description }) : null,
        ),
        item.hint ? h('span', { class: 'orbit-autocomplete__hint', text: item.hint }) : null,
      );
      option.addEventListener('pointerdown', (event) => {
        // Keep focus in the input.
        event.preventDefault();
      });
      option.addEventListener('click', () => selectIndex(index));
      option.addEventListener('pointerenter', () => { /* hover does not steal keyboard selection */ });
      list.append(option);
    });
    syncActive();
  }

  function syncActive() {
    Array.from(list.children).forEach((child, index) => {
      if (!child.hasAttribute('role') || child.getAttribute('role') !== 'option') return;
      const on = index === activeIndex;
      child.setAttribute('aria-selected', on ? 'true' : 'false');
      child.classList.toggle('is-active', on);
    });
    const active = list.querySelector(`#${CSS.escape(`${listId}-opt-${activeIndex}`)}`);
    if (active) {
      input.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView?.({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function close(reason = 'api') {
    if (!open) return;
    open = false;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    context = null;
    items = [];
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
    emit(input, 'orbit:autocomplete:close', { reason });
  }

  function openPopup(ctx) {
    const source = sources[ctx.trigger] || [];
    const q = ctx.query.toLowerCase();
    const filtered = source.filter((item) => {
      if (selectedByPointer) return true;
      const haystack = `${item.label} ${item.id} ${item.description || ''} ${(item.keywords || []).join(' ')}`.toLowerCase();
      return !q || haystack.includes(q);
    });
    context = ctx;
    items = filtered;
    activeIndex = 0;
    if (!items.length) {
      if (!open) return;
      render();
      position();
      return;
    }
    if (!open) {
      open = true;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
      emit(input, 'orbit:autocomplete:open', { trigger: ctx.trigger, query: ctx.query, count: items.length });
    }
    render();
    position();
  }

  function selectIndex(index) {
    if (!context || !items[index]) return;
    const item = items[index];
    const { start, end, trigger, query } = context;
    const value = input.value;
    const insert = item.insert ?? item.label;
    const nextValue = value.slice(0, start) + insert + value.slice(end);
    input.value = nextValue;
    const caret = start + insert.length;
    try { input.setSelectionRange(caret, caret); } catch { /* noop */ }
    haptic('light');
    emit(input, 'orbit:autocomplete:select', { trigger, query, item });
    input.dispatchEvent(new Event('input', { bubbles: true }));
    close('select');
  }

  function onInput() {
    const caret = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    const ctx = findTrigger(input.value, caret);
    if (!ctx || !sources[ctx.trigger]?.length) {
      if (open) close('no-match');
      return;
    }
    openPopup(ctx);
  }

  function onKeydown(event) {
    if (!open) return;
    let handled = false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (items.length) { activeIndex = (activeIndex + 1) % items.length; syncActive(); }
      handled = true;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length) { activeIndex = (activeIndex - 1 + items.length) % items.length; syncActive(); }
      handled = true;
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      if (!items.length) return;
      event.preventDefault();
      event.stopPropagation();
      selectIndex(activeIndex);
      handled = true;
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close('escape');
      handled = true;
    } else if (event.key === 'Home' && items.length) {
      event.preventDefault();
      activeIndex = 0;
      syncActive();
      handled = true;
    } else if (event.key === 'End' && items.length) {
      event.preventDefault();
      activeIndex = items.length - 1;
      syncActive();
      handled = true;
    }
    if (handled) event.stopImmediatePropagation();
  }

  function onKeyup(event) {
    // Update query when the caret moves with arrows (but not when navigating list).
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) && !event.altKey) {
      onInput();
    }
  }

  function onBlur() {
    // Delay so option click / pointerdown completes.
    setTimeout(() => { if (document.activeElement !== input) close('blur'); }, 120);
  }

  function onCaretChange() { if (open) onInput(); }

  // ARIA combobox setup
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeydown);
  input.addEventListener('keyup', onKeyup);
  input.addEventListener('blur', onBlur);
  input.addEventListener('click', onCaretChange);

  return {
    close,
    isOpen: () => open,
    items: () => items.slice(),
    selectIndex,
    destroy() {
      close('destroy');
      list.remove();
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeydown);
      input.removeEventListener('keyup', onKeyup);
      input.removeEventListener('blur', onBlur);
      input.removeEventListener('click', onCaretChange);
    },
  };
});

export default { attach };
