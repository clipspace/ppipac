/**
 * components/picker.js — single-choice picker sheet built on components/sheet.js.
 *
 * Imperative:
 *   openPicker({ title, subtitle, options: [{ id, label, description?, icon? }],
 *                value, onSelect(option), onClose(reason) });
 *
 * Declarative trigger:
 *   <button data-component="picker" data-title="Theme"
 *           data-picker-options='[{"id":"light","label":"Light"},…]'
 *           data-picker-value="light">Light</button>
 *   Updates data-value on select and emits orbit:picker:change on the trigger.
 *
 * Events on the sheet: orbit:picker:change { value, option } (bubbles).
 * Keyboard: ↑/↓/Home/End roving focus, Enter/Space pick, Esc closes.
 */
import { h, emit } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { createSheet } from './sheet.js';
import { icon } from './icons.js';

function normalizeOptions(raw) {
  if (Array.isArray(raw)) {
    return raw.map((o, i) => (typeof o === 'string'
      ? { id: o, label: o }
      : { id: String(o.id ?? o.value ?? i), label: o.label ?? String(o.id ?? ''), description: o.description, icon: o.icon, disabled: o.disabled }));
  }
  return [];
}

/**
 * Build and open a picker sheet. Returns the sheet controller (with .close()).
 */
export function openPicker(options = {}) {
  const items = normalizeOptions(options.options);
  let currentValue = options.value != null ? String(options.value) : (items[0] ? String(items[0].id) : null);

  const list = h('div', {
    class: 'orbit-picker__list',
    role: 'listbox',
    'aria-label': options.title || 'Choose an option',
    'aria-orientation': 'vertical',
  });
  const buttons = [];

  function syncSelected() {
    buttons.forEach((btn) => {
      const on = btn.dataset.value === currentValue;
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.dataset.selected = on ? 'true' : 'false';
      btn.setAttribute('tabindex', on ? '0' : '-1');
    });
  }

  function choose(option) {
    if (option.disabled) return;
    currentValue = String(option.id);
    syncSelected();
    haptic('confirm');
    if (options.emitEvent !== false) emit(sheet.el, 'orbit:picker:change', { value: currentValue, option });
    options.onSelect?.(option);
    sheet.close('select');
  }

  items.forEach((option) => {
    const btn = h('button', {
      type: 'button',
      class: 'orbit-picker__option',
      role: 'option',
      'data-value': String(option.id),
      'aria-selected': String(option.id) === currentValue ? 'true' : 'false',
      disabled: !!option.disabled,
    },
    h('span', { class: 'orbit-picker__icon', 'aria-hidden': 'true' },
      typeof option.icon === 'string' && option.icon.length <= 2 ? option.icon : (option.icon ? icon(option.icon, { size: 20 }) : '')),
    h('span', { class: 'orbit-picker__text' },
      h('span', { class: 'orbit-picker__label', text: option.label }),
      option.description ? h('span', { class: 'orbit-picker__desc', text: option.description }) : null,
    ),
    h('span', { class: 'orbit-picker__check', 'aria-hidden': 'true' }, icon('check', { size: 18 })),
    );
    btn.addEventListener('click', () => choose(option));
    buttons.push(btn);
    list.append(btn);
  });

  list.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const enabled = buttons.filter((b) => !b.disabled);
    if (!enabled.length) return;
    event.preventDefault();
    const current = enabled.indexOf(document.activeElement);
    let next = current;
    if (event.key === 'ArrowDown') next = (current + 1 + enabled.length) % enabled.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    enabled[next].focus({ preventScroll: true });
  });

  const content = h('div', { class: 'orbit-picker' },
    options.search ? h('p', { class: 'orbit-picker__hint', text: options.search }) : null,
    list,
  );

  const sheet = createSheet({
    title: options.title || 'Choose',
    subtitle: options.subtitle,
    content,
    detents: options.detents || [0.55, 0.9],
    detent: options.detent ?? 0.9,
    initialFocus: '.orbit-picker__option[aria-selected="true"]',
    className: 'orbit-picker-sheet',
    id: options.id,
    onClose: (reason) => options.onClose?.(reason),
  });
  sheet.open({ detent: options.detent ?? 0.9 });
  const selected = buttons.find((b) => b.getAttribute('aria-selected') === 'true') || buttons[0];
  requestAnimationFrame(() => { if (selected && !selected.disabled) selected.focus({ preventScroll: true }); });
  emit(sheet.el, 'orbit:picker:open', { value: currentValue, count: items.length });
  return sheet;
}

/* --------------------------- declarative trigger -------------------------- */

export const attach = makeAttachable('picker', (el, options = {}) => {
  let items = options.pickerOptions ?? options.options;
  if (typeof items === 'string') {
    try { items = JSON.parse(items); } catch { items = []; }
  }
  if (!Array.isArray(items)) {
    const raw = el.dataset.pickerOptions;
    if (raw) { try { items = JSON.parse(raw); } catch { items = []; } }
  }
  items = normalizeOptions(items || []);
  if (!el.hasAttribute('aria-haspopup')) el.setAttribute('aria-haspopup', 'listbox');

  function onClick(event) {
    event.preventDefault();
    if (!items.length) return;
    openPicker({
      title: options.title || el.dataset.title || 'Choose',
      subtitle: options.subtitle || el.dataset.subtitle,
      options: items,
      value: el.dataset.value ?? options.value ?? options.pickerValue ?? el.dataset.pickerValue,
      detents: options.detents || el.dataset.detents,
      id: options.sheetId || `${el.id || 'picker'}-sheet`,
      emitEvent: false,
      onSelect: (option) => {
        el.dataset.value = String(option.id);
        if (el.dataset.pickerUpdate === 'true' || options.updateLabel) el.textContent = option.label;
        el.dispatchEvent(new CustomEvent('orbit:picker:change', {
          detail: { value: String(option.id), option },
          bubbles: true,
          composed: true,
        }));
      },
    });
  }
  el.addEventListener('click', onClick);
  return {
    destroy() { el.removeEventListener('click', onClick); },
  };
});

export default { attach, openPicker };
