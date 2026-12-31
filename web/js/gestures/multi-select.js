/**
 * gestures/multi-select.js — tap/click multi-selection with Shift range + max.
 *
 * Attach to a grid/list container whose items match `data-select-item`
 * (default) or `data-selector`. Works with buttons or any focusable element.
 *
 *   data-gesture="multi-select"  data-max="6"
 *   data-item-selector="[data-select-item]"  data-value='["a","b"]'
 *   Items: data-id="photo-1" (falls back to id, then a generated id)
 *          data-selected="true" preselects an item.
 *   Selection order = click order (Set insertion order).
 *
 * Events:
 *   orbit:multi-select:change { selected, count, id, active, item }
 *   orbit:multi-select:limit  { max, count, item, id }
 *
 * Controller: getSelected(), clear(), selectAll(), refresh(), destroy().
 */
import { emit, clamp, num, uid } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';

export const attach = makeAttachable('multi-select', (container, options = {}) => {
  const itemSelector = options.itemSelector || options.selector || '[data-select-item]';
  const max = Math.max(1, num(options.max, 9999));
  const selected = new Set();
  const items = () => Array.from(container.querySelectorAll(itemSelector));

  function idOf(el) {
    if (!el.dataset.orbitId) {
      const explicit = el.dataset.id || el.dataset.selectId || el.id;
      el.dataset.orbitId = explicit || uid('sel');
    }
    return el.dataset.orbitId;
  }

  function syncItem(el) {
    const on = selected.has(idOf(el));
    el.dataset.selected = on ? 'true' : 'false';
    if (el.matches('button, [role="button"]')) el.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (el.hasAttribute('aria-checked')) el.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  function emitChange(item, id, active) {
    const detail = {
      selected: Array.from(selected),
      count: selected.size,
      max,
      id,
      active,
      item,
    };
    emit(container, 'orbit:multi-select:change', detail);
    options.onChange?.(detail);
  }

  /** Public: set the selection to an ordered list of ids. */
  function setSelected(ids, { silent = true } = {}) {
    selected.clear();
    const known = new Set(items().map(idOf));
    for (const raw of ids || []) {
      const id = String(raw);
      if (!known.has(id)) continue;
      if (selected.size >= max) break;
      selected.add(id);
    }
    syncAll();
    if (!silent) emitChange(null, null, false);
  }

  function syncAll() { items().forEach(syncItem); }

  // Initial selection: options.value wins, then data-selected markup.
  if (Array.isArray(options.value)) {
    setSelected(options.value, { silent: true });
  } else {
    const initial = [];
    items().forEach((el) => {
      const id = idOf(el);
      if (el.dataset.selected === 'true' || el.getAttribute('aria-pressed') === 'true') initial.push(id);
    });
    setSelected(initial, { silent: true });
  }

  let lastId = null;

  function toggle(el, { range = false } = {}) {
    const id = idOf(el);
    const adding = !selected.has(id);
    if (adding && selected.size >= max) {
      haptic('light');
      const detail = { max, count: selected.size, item: el, id };
      emit(container, 'orbit:multi-select:limit', detail);
      options.onLimit?.(detail);
      return false;
    }
    if (range && lastId && lastId !== id) {
      const all = items();
      const ids = all.map(idOf);
      const a = ids.indexOf(lastId);
      const b = ids.indexOf(id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        if (adding) {
          for (let i = lo; i <= hi && selected.size < max; i++) selected.add(ids[i]);
        } else {
          for (let i = lo; i <= hi; i++) selected.delete(ids[i]);
        }
        selected.add(id);
        syncAll();
        lastId = id;
        haptic('light');
        emitChange(el, id, selected.has(id));
        return true;
      }
    }
    if (adding) selected.add(id);
    else selected.delete(id);
    lastId = id;
    syncItem(el);
    haptic('light');
    emitChange(el, id, adding);
    return true;
  }

  function resolveItem(target) {
    if (!target || !target.closest) return null;
    const item = target.closest(itemSelector);
    if (!item || !container.contains(item)) return null;
    return item;
  }

  function onClick(event) {
    const item = resolveItem(event.target);
    if (!item) return;
    if (event.target.closest?.('[data-select-ignore]')) return;
    if (item.hasAttribute('disabled') || item.getAttribute('aria-disabled') === 'true') return;
    if (options.canSelect && !options.canSelect(item, selected)) return;
    toggle(item, { range: event.shiftKey });
  }

  function onKeydown(event) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    const item = resolveItem(event.target);
    if (!item) return;
    if (event.target.matches('button, a, input, textarea, select')) return; // native click handles it
    event.preventDefault();
    toggle(item, { range: event.shiftKey });
  }

  const onKeyUp = (event) => {
    // Prevent Space from scrolling the page on non-button tiles.
    if (event.key === ' ' && resolveItem(event.target) && !event.target.matches('button, a, input, textarea, select')) {
      event.preventDefault();
    }
  };

  // Make non-interactive tiles keyboard reachable.
  items().forEach((el) => {
    if (!el.matches('button, a, input, select, textarea, [tabindex]')) el.setAttribute('tabindex', '0');
  });

  container.addEventListener('click', onClick);
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('keyup', onKeyUp);

  return {
    getSelected() { return Array.from(selected); },
    get count() { return selected.size; },
    setSelected,
    clear() {
      if (!selected.size) return;
      selected.clear();
      syncAll();
      emitChange(null, null, false);
    },
    selectAll() {
      for (const el of items()) {
        if (selected.size >= max) break;
        selected.add(idOf(el));
      }
      syncAll();
      emitChange(null, null, false);
    },
    refresh() {
      items().forEach((el) => {
        idOf(el);
        if (!el.matches('button, a, input, select, textarea, [tabindex]')) el.setAttribute('tabindex', '0');
      });
      syncAll();
    },
    destroy() {
      container.removeEventListener('click', onClick);
      container.removeEventListener('keydown', onKeydown);
      container.removeEventListener('keyup', onKeyUp);
    },
  };
});

export function clampRange(value, min, max) { return clamp(value, min, max); }
