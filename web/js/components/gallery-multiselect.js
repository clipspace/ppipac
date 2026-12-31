/**
 * components/gallery-multiselect.js — multi-photo picker: tap select, ordered
 * selection tray with drag reorder (+ Alt+Arrow), swipe preview lightbox, Done.
 *
 * Composes gestures/multi-select.js + gestures/drag-reorder.js +
 * components/lightbox.js.
 *
 *   const picker = attachGallery(el, {
 *     items: [{ id, src, thumb?, alt?, caption? }], max: 5,
 *     onDone(ids, items), onPreview(index, items),
 *   });
 *   picker.getSelected(); picker.clear(); picker.openPreview();
 *
 * Declarative:
 *   <div data-component="gallery-multiselect" data-max="5"
 *        data-gallery-items='[{"id":"a","src":"…","thumb":"…"}]'></div>
 *   (or children [data-gallery-item data-id data-src data-thumb data-alt])
 *
 * Events: orbit:gallery:change {ids, items, count, max}
 *         orbit:gallery:reorder {order, ids}
 *         orbit:gallery:limit {max, count}
 *         orbit:gallery:preview {index, count}
 *         orbit:gallery:done {ids, items}
 * Keyboard: tiles are buttons (Space/Enter toggles); tray uses Alt+←/→ reorder,
 *           Delete/Backspace removes the focused tray thumb.
 */
import { h, emit, num, uid, resolve } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { attach as attachMultiSelect } from '../gestures/multi-select.js';
import { attach as attachDragReorder } from '../gestures/drag-reorder.js';
import { openLightbox } from './lightbox.js';
import { icon } from './icons.js';

function normalizeItems(items) {
  return (items || []).map((item, i) => {
    if (typeof item === 'string') return { id: `photo-${i + 1}`, src: item, thumb: item, alt: `Photo ${i + 1}` };
    const id = String(item.id ?? `photo-${i + 1}`);
    return { ...item, id, src: item.src || item.thumb || '', thumb: item.thumb || item.src || '', alt: item.alt || item.caption || `Photo ${i + 1}` };
  }).filter((item) => item.src || item.thumb);
}

export const attach = makeAttachable('gallery-multiselect', (el, options = {}) => {
  if (!el) return { destroy() {} };
  let rawItems = options.items ?? options.galleryItems;
  if (typeof rawItems === 'string') { try { rawItems = JSON.parse(rawItems); } catch { rawItems = null; } }
  if (!Array.isArray(rawItems)) {
    const raw = el.dataset.galleryItems;
    if (raw) { try { rawItems = JSON.parse(raw); } catch { rawItems = null; } }
  }
  let items = normalizeItems(rawItems);
  if (!items.length) {
    items = Array.from(el.querySelectorAll('[data-gallery-item]')).map((node, i) => ({
      id: String(node.dataset.id || `photo-${i + 1}`),
      src: node.dataset.src || node.getAttribute('href') || '',
      thumb: node.dataset.thumb || node.dataset.src || node.getAttribute('href') || '',
      alt: node.dataset.alt || `Photo ${i + 1}`,
      caption: node.dataset.caption || '',
    })).filter((item) => item.src || item.thumb);
  }
  const max = Math.max(1, num(options.max ?? el.dataset.max, 6));
  const byId = new Map(items.map((item) => [item.id, item]));
  const multiId = uid('gallery-grid');

  el.classList.add('orbit-gallery');
  el.textContent = '';

  const countEl = h('span', { class: 'orbit-gallery__count', 'aria-live': 'polite', text: '0 selected' });
  const clearBtn = h('button', { type: 'button', class: 'orbit-text-btn', 'data-gallery-clear': '' }, 'Clear');
  const previewBtn = h('button', { type: 'button', class: 'orbit-text-btn', 'data-gallery-preview': '' }, icon('eye', { size: 16 }), h('span', { text: 'Preview' }));
  const head = h('div', { class: 'orbit-gallery__head' },
    h('div', { class: 'orbit-gallery__title' }, h('span', { text: 'Choose photos' }), countEl),
    h('div', { class: 'orbit-gallery__head-actions' }, previewBtn, clearBtn),
  );

  const grid = h('div', { class: 'orbit-gallery__grid', id: multiId, role: 'group', 'aria-label': 'Photo library' });
  items.forEach((item, index) => {
    const check = h('span', { class: 'orbit-gallery__check', 'aria-hidden': 'true' }, icon('check', { size: 14 }));
    const tile = h('button', {
      type: 'button',
      class: 'orbit-gallery__tile',
      'data-select-item': '',
      'data-id': item.id,
      'aria-pressed': 'false',
      'aria-label': `${item.alt || 'Photo'}${item.caption ? ': ' + item.caption : ''}`,
      'data-index': String(index),
    },
      h('img', { class: 'orbit-gallery__img', src: item.thumb || item.src, alt: '', draggable: 'false', loading: 'lazy' }),
      check,
    );
    grid.append(tile);
  });

  const trayEmpty = h('p', { class: 'orbit-gallery__empty', text: 'Tap photos to add them here. Drag the tray to reorder.' });
  const tray = h('div', { class: 'orbit-gallery__tray', role: 'list', 'aria-label': 'Selected photos in order' });
  const trayWrap = h('div', { class: 'orbit-gallery__tray-wrap' },
    h('div', { class: 'orbit-gallery__tray-head' },
      h('span', { class: 'orbit-gallery__tray-title', text: 'Selected order' }),
      h('span', { class: 'orbit-gallery__tray-hint', text: 'drag to reorder · Alt+←/→' }),
    ),
    tray, trayEmpty,
  );

  const doneBtn = h('button', { type: 'button', class: 'orbit-btn orbit-btn--primary orbit-gallery__done', 'data-gallery-done': '', disabled: true, text: 'Send 0 photos' });
  const foot = h('div', { class: 'orbit-gallery__foot' },
    h('span', { class: 'orbit-gallery__hint', text: 'Tap to select · double-tap to preview' }),
    doneBtn,
  );

  el.append(head, grid, trayWrap, foot);

  const state = { ids: [], preview: null };

  function selectedItems() { return state.ids.map((id) => byId.get(id)).filter(Boolean); }

  function syncUi({ animateLimit = false } = {}) {
    const count = state.ids.length;
    countEl.textContent = `${count} / ${max} selected`;
    doneBtn.disabled = count === 0;
    doneBtn.textContent = count === 0 ? 'Send photos' : `Send ${count} photo${count === 1 ? '' : 's'}`;
    clearBtn.disabled = count === 0;
    trayEmpty.hidden = count > 0;
    tray.hidden = count === 0;

    // Rebuild the ordered tray (drag-reorder reads children dynamically).
    tray.textContent = '';
    state.ids.forEach((id, index) => {
      const item = byId.get(id);
      if (!item) return;
      const remove = h('button', {
        type: 'button', class: 'orbit-gallery__thumb-remove', 'aria-label': `Remove ${item.alt || 'photo'} from selection`,
      }, icon('close', { size: 12 }));
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        const tile = grid.querySelector(`[data-select-item][data-id="${CSS.escape(id)}"]`);
        tile?.click();
      });
      const thumb = h('div', {
        class: 'orbit-gallery__thumb',
        'data-reorder-item': '',
        'data-id': id,
        role: 'listitem',
        tabindex: '0',
        'aria-label': `${item.alt || 'Photo'}, position ${index + 1} of ${count}. Alt plus arrow keys to reorder, Delete to remove.`,
      },
        h('img', { src: item.thumb || item.src, alt: '', draggable: 'false' }),
        h('span', { class: 'orbit-gallery__thumb-order', text: String(index + 1) }),
        remove,
      );
      tray.append(thumb);
    });
    emit(el, 'orbit:gallery:change', { ids: state.ids.slice(), items: selectedItems(), count, max });
  }

  let multi = null;
  let reorder = null;

  multi = attachMultiSelect(grid, {
    itemSelector: '[data-select-item]',
    max,
    value: options.value,
    onChange: (detail) => {
      state.ids = detail.selected.slice();
      syncUi();
      if (detail.id) haptic('light');
    },
  });
  state.ids = multi.getSelected();

  // Limit feedback: emit + shake (no shake under reduced motion).
  grid.addEventListener('orbit:multi-select:limit', (event) => {
    emit(el, 'orbit:gallery:limit', { max, count: state.ids.length, item: event.detail?.item });
    const tile = event.detail?.item;
    if (tile && typeof tile.animate === 'function') {
      tile.animate([
        { transform: 'translateX(0)' }, { transform: 'translateX(-4px)' },
        { transform: 'translateX(4px)' }, { transform: 'translateX(0)' },
      ], { duration: 240, easing: 'ease-out' });
    }
  });

  // Drag reorder for the selected tray.
  reorder = attachDragReorder(tray, {
    itemSelector: '[data-reorder-item]',
    axis: 'x',
    liftDelay: 180,
  });
  tray.addEventListener('orbit:reorder:change', (event) => {
    const order = (event.detail?.order || []).slice();
    if (!order.length) return;
    state.ids = order;
    multi.setSelected(order, { silent: true });
    // Update order badges + aria labels in place (DOM already reordered).
    Array.from(tray.children).forEach((child, i) => {
      const badge = child.querySelector('.orbit-gallery__thumb-order');
      if (badge) badge.textContent = String(i + 1);
      const item = byId.get(child.dataset.id);
      child.setAttribute('aria-label', `${item?.alt || 'Photo'}, position ${i + 1} of ${order.length}. Alt plus arrow keys to reorder, Delete to remove.`);
    });
    emit(el, 'orbit:gallery:reorder', { order: order.slice(), ids: order.slice() });
    emit(el, 'orbit:gallery:change', { ids: state.ids.slice(), items: selectedItems(), count: state.ids.length, max });
  });
  tray.addEventListener('orbit:reorder:end', (event) => {
    if (event.detail?.changed) haptic('light');
  });

  // Keyboard remove on tray thumbs.
  tray.addEventListener('keydown', (event) => {
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const thumb = event.target.closest?.('[data-reorder-item]');
    if (!thumb) return;
    event.preventDefault();
    const tile = grid.querySelector(`[data-select-item][data-id="${CSS.escape(thumb.dataset.id)}"]`);
    tile?.click();
    // Focus next thumb or the grid after removal.
    requestAnimationFrame(() => {
      (tray.querySelector('[data-reorder-item]') || grid.querySelector('[data-select-item]'))?.focus();
    });
  });

  /* ------------------------------- preview ------------------------------- */
  function previewItemsFor(startId) {
    const selected = selectedItems();
    if (startId && selected.some((item) => item.id === startId)) {
      return { list: selected, index: selected.findIndex((item) => item.id === startId) };
    }
    if (!selected.length) {
      const idx = Math.max(0, items.findIndex((item) => item.id === startId));
      return { list: items, index: idx };
    }
    return { list: selected, index: 0 };
  }

  function openPreview(startId = null) {
    const { list, index } = previewItemsFor(startId);
    if (!list.length) return null;
    const payload = list.map((item) => ({
      src: item.src || item.thumb,
      alt: item.alt,
      caption: item.caption || item.alt || '',
      name: options.name || 'Photo library',
      time: `${list.indexOf(item) + 1} of ${list.length}`,
    }));
    emit(el, 'orbit:gallery:preview', { index, count: list.length, startId });
    state.preview = openLightbox({
      items: payload,
      index,
      ariaLabel: 'Photo preview',
      onChange: (i, item) => emit(el, 'orbit:gallery:preview-change', { index: i, item }),
      onClose: (reason) => { state.preview = null; emit(el, 'orbit:gallery:preview-close', { reason }); },
    });
    return state.preview;
  }

  function onGridDblClick(event) {
    const tile = event.target.closest?.('[data-select-item]');
    if (!tile) return;
    event.preventDefault();
    openPreview(tile.dataset.id);
  }

  function onClear() {
    multi.clear();
    syncUi();
  }

  function onDone() {
    if (!state.ids.length) return;
    const list = selectedItems();
    haptic('confirm');
    emit(el, 'orbit:gallery:done', { ids: state.ids.slice(), items: list });
    options.onDone?.(state.ids.slice(), list);
  }

  function onPreviewClick() { openPreview(null); }

  grid.addEventListener('dblclick', onGridDblClick);
  clearBtn.addEventListener('click', onClear);
  previewBtn.addEventListener('click', onPreviewClick);
  doneBtn.addEventListener('click', onDone);

  syncUi();

  return {
    getSelected() { return state.ids.slice(); },
    get selected() { return state.ids.slice(); },
    getItems() { return items.slice(); },
    clear() { onClear(); },
    select(id) {
      const tile = grid.querySelector(`[data-select-item][data-id="${CSS.escape(String(id))}"]`);
      if (tile && tile.dataset.selected !== 'true') tile.click();
    },
    openPreview,
    destroy() {
      onPreviewClick && grid.removeEventListener('dblclick', onGridDblClick);
      clearBtn.removeEventListener('click', onClear);
      previewBtn.removeEventListener('click', onPreviewClick);
      doneBtn.removeEventListener('click', onDone);
      attachMultiSelect.detach(grid);
      attachDragReorder.detach(tray);
      state.preview?.close?.('destroy');
      el.textContent = '';
      el.classList.remove('orbit-gallery');
      multi = null;
      reorder = null;
    },
  };
});

export default { attach };
