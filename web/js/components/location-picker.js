/**
 * components/location-picker.js — share a place: static map preview, search,
 * nearby list, optional "Use my location" (browser geolocation, graceful fallback).
 *
 *   openLocationPicker({ title, places, onPick(place, { source }), onClose(reason) });
 *
 * Declarative trigger:
 *   <button data-component="location-picker" data-places='[{…}]'>Share location</button>
 *
 * Composes components/sheet.js. No map SDK, no network: the map is a styled
 * local preview with real <button> pins (keyboard + screen reader friendly).
 *
 * Events (on the sheet root): orbit:location:pick { place, source }
 *         orbit:location:error { reason }   (geolocation denied/unavailable)
 * Keyboard: type to filter, ↑/↓ move through options, Enter pick, Esc close.
 */
import { h, emit, clamp, uid } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { createSheet } from './sheet.js';
import { icon } from './icons.js';

export const DEFAULT_PLACES = [
  { id: 'cafe-lumen', name: 'Café Lumen', address: '12 Marlow Street', category: 'Café', distance: '350 m', x: 28, y: 42 },
  { id: 'riverside-park', name: 'Riverside Park', address: 'South bank, by the bridge', category: 'Park', distance: '700 m', x: 68, y: 30 },
  { id: 'central-market', name: 'Central Market', address: '1 Market Square', category: 'Market', distance: '1.1 km', x: 52, y: 66 },
  { id: 'station-north', name: 'North Station', address: 'Platform 4, North Line', category: 'Transit', distance: '1.4 km', x: 18, y: 74 },
  { id: 'gallery-nine', name: 'Gallery Nine', address: '9 Foundry Lane', category: 'Gallery', distance: '1.8 km', x: 80, y: 58 },
];

function normalizePlaces(places) {
  if (Array.isArray(places) && places.length) {
    return places.map((p, i) => (typeof p === 'string'
      ? { id: p, name: p, address: '', category: 'Place', distance: '', x: 15 + (i * 17) % 70, y: 20 + (i * 23) % 60 }
      : {
        id: String(p.id ?? p.name ?? i),
        name: p.name || p.label || 'Place',
        address: p.address || p.description || '',
        category: p.category || 'Place',
        distance: p.distance || '',
        x: typeof p.x === 'number' ? clamp(p.x, 8, 92) : 20 + (i * 19) % 64,
        y: typeof p.y === 'number' ? clamp(p.y, 10, 90) : 18 + (i * 29) % 64,
        live: !!p.live,
      }));
  }
  return DEFAULT_PLACES.map((p) => ({ ...p }));
}

/**
 * Open the location picker sheet. Returns the sheet controller.
 */
export function openLocationPicker(options = {}) {
  const places = normalizePlaces(options.places);
  const allowLive = options.allowLive !== false && options.allowLive !== 'false';
  const listId = uid('orbit-loc-list');
  const searchId = uid('orbit-loc-search');
  let visible = places.slice();

  const map = h('div', { class: 'orbit-loc__map', role: 'group', 'aria-label': 'Map preview' });
  const you = h('span', { class: 'orbit-loc__you', 'aria-hidden': 'true', title: 'Approximate area' });
  map.append(you);

  const searchLabel = h('label', { class: 'sr-only', for: searchId, text: 'Search places' });
  const input = h('input', {
    id: searchId, class: 'orbit-loc__input', type: 'search', placeholder: 'Search places',
    autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': listId,
    'aria-autocomplete': 'list',
  });
  const searchWrap = h('div', { class: 'orbit-loc__search' }, icon('search', { size: 18 }), input);
  const liveBtn = allowLive
    ? h('button', { type: 'button', class: 'orbit-btn orbit-btn--secondary orbit-loc__live', 'data-loc-live': '' }, icon('mapPin', { size: 18 }), h('span', { text: 'Use my location' }))
    : null;
  const status = h('p', { class: 'orbit-loc__status', role: 'status', 'aria-live': 'polite' });
  const list = h('div', { class: 'orbit-loc__list', id: listId, role: 'listbox', 'aria-label': 'Nearby places' });
  const content = h('div', { class: 'orbit-loc' },
    map,
    h('div', { class: 'orbit-loc__controls' }, searchWrap, liveBtn),
    status,
    list,
  );

  let sheet = null;
  let pins = [];
  let optionButtons = [];
  let activeIndex = 0;

  function pinIcon() { return icon('mapPin', { size: 16 }); }

  function buildPins() {
    pins.forEach((p) => p.remove());
    pins = places.map((place) => {
      const pin = h('button', {
        type: 'button', class: `orbit-loc__pin ${place.live ? 'is-live' : ''}`.trim(),
        style: { left: `${place.x}%`, top: `${place.y}%` },
        'aria-label': `${place.name}${place.address ? ', ' + place.address : ''}`,
        'data-place-id': place.id, title: place.name,
      }, pinIcon());
      pin.addEventListener('click', () => pick(place, 'map'));
      map.append(pin);
      return pin;
    });
  }

  function syncPins(selectedId) {
    pins.forEach((pin) => {
      const on = pin.dataset.placeId === selectedId;
      pin.classList.toggle('is-selected', on);
      pin.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function buildList() {
    list.textContent = '';
    optionButtons = [];
    if (!visible.length) {
      list.append(h('p', { class: 'orbit-loc__empty', text: input.value.trim() ? `No places match “${input.value.trim()}”.` : 'No nearby places.' }));
      input.removeAttribute('aria-activedescendant');
      return;
    }
    visible.forEach((place, i) => {
      const btn = h('button', {
        type: 'button', class: 'orbit-loc__option', role: 'option',
        id: `${listId}-opt-${i}`, 'aria-selected': 'false', 'data-place-id': place.id,
      },
        h('span', { class: 'orbit-loc__option-icon', 'aria-hidden': 'true' }, icon(place.live ? 'location' : 'mapPin', { size: 18 })),
        h('span', { class: 'orbit-loc__option-text' },
          h('span', { class: 'orbit-loc__option-name', text: place.name }),
          h('span', { class: 'orbit-loc__option-addr', text: [place.category, place.address].filter(Boolean).join(' · ') }),
        ),
        h('span', { class: 'orbit-loc__option-dist', text: place.distance || '' }),
      );
      btn.addEventListener('click', () => pick(place, 'list'));
      btn.addEventListener('pointerenter', () => syncPins(place.id));
      btn.addEventListener('focus', () => { syncPins(place.id); setActive(i); });
      btn.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const dir = event.key === 'ArrowDown' ? 1 : -1;
          const next = (i + dir + optionButtons.length) % optionButtons.length;
          optionButtons[next].focus();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          sheet?.close('escape');
        }
      });
      optionButtons.push(btn);
      list.append(btn);
    });
    activeIndex = clamp(activeIndex, 0, optionButtons.length - 1);
    setActive(activeIndex);
  }

  function setActive(index) {
    activeIndex = index;
    optionButtons.forEach((btn, i) => {
      const on = i === index;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('tabindex', on ? '0' : '-1');
    });
    const active = optionButtons[index];
    if (active) input.setAttribute('aria-activedescendant', active.id);
  }

  function pick(place, source) {
    if (!place) return;
    syncPins(place.id);
    haptic('confirm');
    if (options.emitEvent !== false) emit(sheet.el, 'orbit:location:pick', { place, source });
    options.onPick?.(place, { source });
    sheet.close('pick');
  }

  function filterPlaces() {
    const q = input.value.trim().toLowerCase();
    visible = places.filter((p) => {
      if (!q) return true;
      return `${p.name} ${p.address} ${p.category}`.toLowerCase().includes(q);
    });
    activeIndex = 0;
    buildList();
  }

  input.addEventListener('input', filterPlaces);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      optionButtons[0]?.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const place = visible[activeIndex] || visible[0];
      if (place) pick(place, 'search');
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      sheet?.close('escape');
    }
  });

  function emitLocError(reason) {
    status.textContent = 'Location permission unavailable — pick a place from the list.';
    status.dataset.state = 'error';
    emit(sheet.el, 'orbit:location:error', { reason });
    options.onError?.(reason);
  }

  if (liveBtn) {
    liveBtn.addEventListener('click', () => {
      if (!navigator.geolocation?.getCurrentPosition) {
        emitLocError('unsupported');
        return;
      }
      const label = liveBtn.querySelector('span');
      const prevLabel = label.textContent;
      label.textContent = 'Locating…';
      liveBtn.disabled = true;
      status.textContent = 'Checking your location…';
      status.dataset.state = 'pending';
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        liveBtn.disabled = false;
        label.textContent = prevLabel;
        emitLocError('timeout');
      }, 9000);
      navigator.geolocation.getCurrentPosition((pos) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        liveBtn.disabled = false;
        label.textContent = prevLabel;
        const { latitude, longitude } = pos.coords || {};
        const livePlace = {
          id: 'live-location',
          name: 'Your current location',
          address: `Near ${Number(latitude).toFixed(3)}, ${Number(longitude).toFixed(3)}`,
          category: 'Live',
          distance: 'Now',
          x: 50, y: 50, live: true,
        };
        const existing = places.findIndex((p) => p.live);
        if (existing >= 0) places.splice(existing, 1);
        places.unshift(livePlace);
        input.value = '';
        filterPlaces();
        buildPins();
        syncPins(livePlace.id);
        status.textContent = '';
        status.dataset.state = '';
        haptic('confirm');
        if (options.emitEvent !== false) emit(sheet.el, 'orbit:location:pick', { place: livePlace, source: 'live' });
        options.onPick?.(livePlace, { source: 'live' });
        sheet.close('pick');
      }, (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        liveBtn.disabled = false;
        label.textContent = prevLabel;
        emitLocError(error?.code === 1 ? 'denied' : 'unavailable');
      }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
    });
  }

  buildPins();
  buildList();
  syncPins('');

  sheet = createSheet({
    title: options.title || 'Share location',
    subtitle: options.subtitle || 'Pick a place or use your current location.',
    content,
    detents: options.detents || [0.66, 0.94],
    detent: options.detent ?? 0.94,
    initialFocus: '.orbit-loc__input',
    id: options.id || uid('orbit-location-sheet'),
    className: 'orbit-loc-sheet',
    onClose: (reason) => options.onClose?.(reason),
  });
  sheet.open({ detent: options.detent ?? 0.94 });
  emit(sheet.el, 'orbit:location:open', { count: places.length, allowLive });
  return sheet;
}

/* --------------------------- declarative trigger -------------------------- */
export const attach = makeAttachable('location-picker', (el, options = {}) => {
  let places = options.places ?? el.dataset.places;
  if (typeof places === 'string') {
    try { places = JSON.parse(places); } catch { places = null; }
  }
  if (!Array.isArray(places)) places = null;
  if (!el.hasAttribute('aria-haspopup')) el.setAttribute('aria-haspopup', 'dialog');

  function onClick(event) {
    event.preventDefault();
    openLocationPicker({
      title: options.title || el.dataset.title || 'Share location',
      places: places || undefined,
      allowLive: options.allowLive !== false && el.dataset.allowLive !== 'false',
      emitEvent: false,
      onPick: (place, meta) => {
        el.dataset.value = place.name;
        if (el.dataset.locationUpdate === 'true') el.textContent = place.name;
        emit(el, 'orbit:location:pick', { place, ...meta });
        options.onPick?.(place, meta);
      },
      onError: options.onError,
      onClose: options.onClose,
    });
  }
  el.addEventListener('click', onClick);
  return { destroy() { el.removeEventListener('click', onClick); } };
});

export default { attach, openLocationPicker };
