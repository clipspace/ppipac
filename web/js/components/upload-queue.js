/**
 * components/upload-queue.js — upload rows with progress, retry, cancel.
 *
 *   const q = attach(container, { simulate: true, onComplete(item) {} });
 *   q.add({ name: 'IMG_2041.jpg', size: 1_840_000, thumb: '…', failFirst: true });
 *   q.retry(id); q.remove(id); q.clear();
 *
 * Declarative host: <div data-component="upload-queue" data-simulate="true"></div>
 *
 * Simulated uploads advance over ~1.6–2.4s (transform-only scaleX bar);
 * pass `uploader(item, { onProgress, signal }) => Promise` for real XHR/fetch
 * uploads. `failFirst: true` fails once at 62% so the Retry state is testable.
 *
 * Events (bubble from the row): orbit:upload:add {id,item};
 *   orbit:upload:progress {id,item,progress}; orbit:upload:done {id,item};
 *   orbit:upload:error {id,item,message}; orbit:upload:retry {id,item};
 *   orbit:upload:remove {id,item}
 * ARIA: each track is role=progressbar with aria-valuenow + live status text.
 */
import { h, emit, clamp, num, uid } from '../core/dom.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const fmtSize = (bytes) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
const hashString = (str) => {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return Math.abs(h);
};

export const attach = makeAttachable('upload-queue', (el, options = {}) => {
  if (!el) return { destroy() {} };
  el.classList.add('orbit-uploads');
  const list = h('ul', { class: 'orbit-uploads__list', 'aria-label': 'Uploads' });
  el.append(list);
  const uploader = typeof options.uploader === 'function' ? options.uploader : null;
  const items = new Map(); // id -> { id, item, li, state, timers, controller, progress, retried }

  function rowFor(entry) {
    const { id, item } = entry;
    const thumb = h('span', { class: 'orbit-upload__thumb', 'aria-hidden': 'true' });
    if (item.thumb) thumb.append(h('img', { src: item.thumb, alt: '', draggable: 'false' }));
    else thumb.append(icon(item.kind === 'image' ? 'image' : 'upload', { size: 18 }));

    const pct = h('span', { class: 'orbit-upload__pct', text: '0%' });
    const name = h('span', { class: 'orbit-upload__name', text: item.name || 'Upload' });
    const size = item.size ? h('span', { class: 'orbit-upload__size', text: fmtSize(item.size) }) : null;
    const bar = h('span', { class: 'orbit-upload__bar' });
    const track = h('span', {
      class: 'orbit-upload__track', role: 'progressbar',
      'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0',
      'aria-label': `Uploading ${item.name || 'file'}`,
    }, bar);
    const status = h('span', { class: 'orbit-upload__status', 'aria-live': 'polite', text: 'Waiting…' });
    const retryBtn = h('button', {
      type: 'button', class: 'orbit-upload__action orbit-upload__retry', 'aria-label': `Retry ${item.name || 'upload'}`, hidden: true,
    }, icon('retry', { size: 16 }), h('span', { text: 'Retry' }));
    const removeBtn = h('button', {
      type: 'button', class: 'orbit-upload__action orbit-upload__remove', 'aria-label': `Remove ${item.name || 'upload'}`,
    }, icon('close', { size: 16 }));

    const li = h('li', { class: 'orbit-upload', 'data-upload-id': id, 'data-state': 'queued' },
      thumb,
      h('div', { class: 'orbit-upload__meta' },
        h('div', { class: 'orbit-upload__top' }, name, size, pct),
        track,
        h('div', { class: 'orbit-upload__bottom' }, status, retryBtn),
      ),
      removeBtn,
    );

    retryBtn.addEventListener('click', () => retry(id));
    removeBtn.addEventListener('click', () => remove(id));
    return { li, bar, track, pct, status, retryBtn, removeBtn };
  }

  function setProgress(entry, progress, state) {
    const p = clamp(progress, 0, 1);
    entry.progress = p;
    const { bar, track, pct } = entry.ui;
    bar.style.transform = `scaleX(${p.toFixed(3)})`;
    track.setAttribute('aria-valuenow', String(Math.round(p * 100)));
    pct.textContent = `${Math.round(p * 100)}%`;
    if (state) {
      entry.state = state;
      entry.li.dataset.state = state;
    }
  }

  function stopWork(entry) {
    if (entry.timer) { clearInterval(entry.timer); entry.timer = 0; }
    if (entry.controller) { try { entry.controller.abort(); } catch { /* noop */ } entry.controller = null; }
  }

  function start(entry, { isRetry = false } = {}) {
    if (entry.state === 'uploading' || entry.state === 'done') return;
    stopWork(entry);
    entry.state = 'uploading';
    entry.li.dataset.state = 'uploading';
    entry.ui.retryBtn.hidden = true;
    entry.ui.status.textContent = 'Uploading…';
    entry.ui.track.classList.remove('is-error');
    setProgress(entry, 0, 'uploading');
    if (isRetry) emit(entry.li, 'orbit:upload:retry', { id: entry.id, item: entry.item });

    const failThisRun = !!entry.item.failFirst && !entry.retried;
    entry.retried = true;

    if (uploader) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      entry.controller = controller;
      Promise.resolve()
        .then(() => uploader(entry.item, {
          onProgress: (p) => {
            if (entry.state !== 'uploading') return;
            setProgress(entry, p, 'uploading');
            emit(entry.li, 'orbit:upload:progress', { id: entry.id, item: entry.item, progress: entry.progress });
          },
          signal: controller?.signal,
        }))
        .then(() => {
          if (entry.state !== 'uploading') return;
          if (failThisRun) { fail(entry, 'Upload failed. Check your connection.'); return; }
          succeed(entry);
        })
        .catch((error) => {
          if (entry.state !== 'uploading') return;
          fail(entry, error?.message || 'Upload failed. Check your connection.');
        });
      return;
    }

    // Simulated upload — deterministic, cancelable, no network.
    const duration = num(entry.item.durationMs, 1500 + (hashString(String(entry.item.name || entry.id)) % 900));
    const startedAt = performance.now();
    const failAt = 0.62;
    entry.timer = setInterval(() => {
      if (entry.state !== 'uploading') { clearInterval(entry.timer); entry.timer = 0; return; }
      const p = clamp((performance.now() - startedAt) / duration, 0, 1);
      setProgress(entry, p, 'uploading');
      emit(entry.li, 'orbit:upload:progress', { id: entry.id, item: entry.item, progress: p });
      if (failThisRun && p >= failAt) {
        clearInterval(entry.timer);
        entry.timer = 0;
        fail(entry, 'Upload failed. Check your connection.');
        return;
      }
      if (p >= 1) {
        clearInterval(entry.timer);
        entry.timer = 0;
        succeed(entry);
      }
    }, 60);
  }

  function fail(entry, message) {
    stopWork(entry);
    entry.state = 'error';
    entry.li.dataset.state = 'error';
    entry.ui.track.classList.add('is-error');
    entry.ui.status.textContent = message;
    entry.ui.retryBtn.hidden = false;
    haptic('light');
    emit(entry.li, 'orbit:upload:error', { id: entry.id, item: entry.item, message });
  }

  function succeed(entry) {
    stopWork(entry);
    setProgress(entry, 1, 'done');
    entry.ui.status.textContent = 'Uploaded';
    entry.ui.retryBtn.hidden = true;
    entry.ui.removeBtn.setAttribute('aria-label', `Remove ${entry.item.name || 'upload'}`);
    haptic('confirm');
    emit(entry.li, 'orbit:upload:done', { id: entry.id, item: entry.item });
    options.onComplete?.(entry.item, entry.id);
  }

  function add(rawItem = {}) {
    const item = typeof rawItem === 'string' ? { name: rawItem } : { ...rawItem };
    const id = item.id || uid('up');
    if (items.has(id)) return id;
    const entry = { id, item, state: 'queued', progress: 0, timer: 0, controller: null, retried: false, ui: null, li: null };
    entry.ui = rowFor(entry);
    entry.li = entry.ui.li;
    entry.li.dataset.state = 'queued';
    items.set(id, entry);
    list.append(entry.li);
    emit(entry.li, 'orbit:upload:add', { id, item });
    if (options.autoStart !== false) start(entry);
    return id;
  }

  function get(id) { return items.get(id) || null; }

  function retry(id) {
    const entry = items.get(id);
    if (!entry || entry.state === 'uploading' || entry.state === 'done') return;
    start(entry, { isRetry: true });
  }

  function remove(id) {
    const entry = items.get(id);
    if (!entry) return;
    stopWork(entry);
    items.delete(id);
    emit(entry.li, 'orbit:upload:remove', { id, item: entry.item, state: entry.state });
    entry.li.remove();
  }

  function clear() {
    for (const id of Array.from(items.keys())) remove(id);
  }

  return {
    add,
    retry,
    remove,
    clear,
    get: (id) => (get(id) ? { ...get(id).item, state: get(id).state, progress: get(id).progress } : null),
    get entries() {
      return Array.from(items.values()).map((e) => ({ id: e.id, item: e.item, state: e.state, progress: e.progress }));
    },
    destroy() {
      for (const id of Array.from(items.keys())) {
        const entry = items.get(id);
        stopWork(entry);
        items.delete(id);
      }
      list.remove();
    },
  };
});

export default { attach };
