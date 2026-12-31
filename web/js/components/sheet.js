/**
 * components/sheet.js — bottom sheet with detents, drag-to-dismiss, focus trap.
 *
 * Declarative:
 *   <div class="orbit-sheet-root" data-component="sheet" id="my-sheet"
 *        data-detents="0.45,0.92" data-detent="0.92" hidden>
 *     <div class="orbit-sheet-scrim" data-sheet-scrim></div>
 *     <section class="orbit-sheet" role="dialog" aria-modal="true" aria-labelledby="...">
 *       <div class="orbit-sheet__handle" data-sheet-handle><span></span></div>
 *       <header>...<button data-sheet-close>…</button></header>
 *       <div class="orbit-sheet__body">…</div>
 *     </section>
 *   </div>
 *   <button data-sheet-open="my-sheet">Open</button>
 *
 * Imperative:
 *   const sheet = createSheet({ title, content, actions, detents, detent });
 *   sheet.open(); sheet.close(); sheet.toggle();
 *   openSheet({ title, content });   // fire-and-forget
 *
 * Behaviour: spring-soft enter / exit, scrim tracks drag, Escape/scrim close,
 * focus trap + restore, scroll lock, background inert, haptics on detent.
 * Events on the root: orbit:sheet:open / orbit:sheet:close (started) /
 *                    orbit:sheet:closed (animation done)  detail { id, sheet }
 */
import { h, emit, markOverlay, num, uid, resolve } from '../core/dom.js';
import { createFocusTrap, lockScroll, unlockScroll } from '../core/focus.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { attach as attachDragSheet } from '../gestures/drag-sheet.js';
import { icon } from './icons.js';

let sheetSeq = 0;

function parseDetents(value, fallback = [0.45, 0.92]) {
  let list = value;
  if (typeof list === 'string') list = list.split(',').map((s) => Number(s.trim()));
  if (!Array.isArray(list) || !list.length) list = fallback;
  const clean = list.map((n) => Math.min(1, Math.max(0.1, Number(n) || 0))).sort((a, b) => a - b);
  return clean.length ? clean : fallback.slice();
}

function detentIndexFor(detents, value) {
  const wanted = num(value, detents[detents.length - 1]);
  let best = detents.length - 1;
  let bestDist = Infinity;
  detents.forEach((d, i) => {
    const dist = Math.abs(d - wanted);
    if (dist < bestDist) { bestDist = dist; best = i; }
  });
  return best;
}

function buildSheetDom(options) {
  const id = options.id || uid('orbit-sheet');
  const titleId = `${id}-title`;
  const detents = parseDetents(options.detents);
  const root = h('div', {
    class: `orbit-sheet-root ${options.className || ''}`.trim(),
    id,
    'data-sheet-root': '',
    'data-orbit-sheet': '',
    hidden: true,
  });
  const scrim = h('div', { class: 'orbit-sheet-scrim', 'data-sheet-scrim': '', 'aria-hidden': 'true' });
  const sheet = h('section', {
    class: 'orbit-sheet',
    role: options.role || 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  });
  const handle = h('div', { class: 'orbit-sheet__handle', 'data-sheet-handle': '' }, h('span'));
  const closeBtn = h('button', {
    class: 'orbit-icon-btn orbit-sheet__close', type: 'button',
    'data-sheet-close': '', 'aria-label': options.closeLabel || 'Close',
  }, icon('close', { size: 20 }));
  const header = h('header', { class: 'orbit-sheet__header' },
    h('div', { class: 'orbit-sheet__heading' },
      h('h2', { class: 'orbit-sheet__title', id: titleId, text: options.title || 'Sheet' }),
      options.subtitle ? h('p', { class: 'orbit-sheet__subtitle', text: options.subtitle }) : null,
    ),
    closeBtn,
  );
  const body = h('div', { class: 'orbit-sheet__body' });
  if (options.content != null) {
    if (options.content.nodeType) body.append(options.content);
    else body.append(h('p', { class: 'orbit-sheet__text', text: String(options.content) }));
  }
  sheet.append(handle, header, body);
  if (options.actions?.length) {
    const footer = h('footer', { class: 'orbit-sheet__actions' });
    for (const action of options.actions) {
      const btn = h('button', {
        type: 'button',
        class: `orbit-btn ${action.kind === 'primary' ? 'orbit-btn--primary' : action.kind === 'danger' ? 'orbit-btn--danger' : 'orbit-btn--secondary'}`,
        text: action.label,
      });
      btn.addEventListener('click', () => action.onClick?.(api));
      footer.append(btn);
    }
    sheet.append(footer);
  }
  root.append(scrim, sheet);
  return { root, sheet, scrim, handle, body, closeBtn, id, detents };
}

/**
 * Attach sheet behaviour to a root element. Works for declarative markup or
 * DOM built by createSheet().
 */
export const attach = makeAttachable('sheet', (root, options = {}) => {
  if (!root) return { destroy() {} };
  if (root.dataset.orbitSheetComponent === 'true') return root.__orbitSheet || { destroy() {} };
  root.dataset.orbitSheetComponent = 'true';

  const id = options.id || root.id || uid('orbit-sheet');
  if (!root.id) root.id = id;
  const sheet = resolve(options.sheet, root) || root.querySelector('.orbit-sheet, [data-sheet-panel]') || root;
  const scrim = root.querySelector('[data-sheet-scrim]') || null;
  let handle = root.querySelector('[data-sheet-handle]');
  if (!handle) {
    handle = h('div', { class: 'orbit-sheet__handle', 'data-sheet-handle': '', 'aria-hidden': 'true' }, h('span'));
    sheet.prepend(handle);
  }
  const detents = parseDetents(options.detents ?? root.dataset.detents);
  const detentValue = options.detent ?? root.dataset.detent;
  const initialIndex = detentIndexFor(detents, detentValue);
  const closeOnScrim = options.scrimClose !== false && options.scrimClose !== 'false';

  let open = false;
  let closing = false;
  let inerted = [];
  let trap = null;
  let drag = null;
  let destroyed = false;
  let restoreFocus = null;

  // Make sure diaglog semantics exist even on hand-written markup.
  if (!sheet.hasAttribute('role')) sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  if (!sheet.hasAttribute('tabindex')) sheet.setAttribute('tabindex', '-1');

  root.hidden = true;

  function inertSiblings() {
    inerted = [];
    for (const el of Array.from(document.body.children)) {
      if (el === root || el === scriptOrStyle(el) || el.contains(root) || el.hasAttribute('data-orbit-keep-live') || el.matches('script, style, link, template')) continue;
      if (el.inert) continue;
      el.inert = true;
      el.setAttribute('aria-hidden', 'true');
      inerted.push(el);
    }
  }
  function scriptOrStyle(el) {
    return el.matches?.('script, style, link, template') ? el : null;
  }
  function restoreInert() {
    for (const el of inerted) {
      el.inert = false;
      el.removeAttribute('aria-hidden');
    }
    inerted = [];
  }

  function ensureDrag() {
    if (drag) return drag;
    drag = attachDragSheet(handle, {
      sheet, scrim, detents, index: initialIndex, detent: detentValue,
    });
    return drag;
  }

  function onDismissEvent() {
    // drag-sheet emits dismiss after animating to hidden.
    finalizeClosed();
  }

  function onDetentEvent() {
    if (open) haptic('medium');
  }

  function finalizeClosed() {
    if (!open && !closing) return;
    open = false;
    closing = false;
    root.hidden = true;
    root.classList.remove('is-open');
    root.dataset.state = 'closed';
    markOverlay(root, false);
    restoreInert();
    if (trap) { trap.deactivate({ restore: true }); trap = null; }
    unlockScroll();
    emit(root, 'orbit:sheet:closed', { id, sheet });
    options.onClose?.();
    if (options.dispose) root.remove();
  }

  function openSheetFn(opts = {}) {
    if (destroyed || open) return api;
    open = true;
    closing = false;
    root.hidden = false;
    root.classList.add('is-open');
    root.dataset.state = 'open';
    const index = opts.index != null ? opts.index : opts.detent != null ? detentIndexFor(detents, opts.detent) : initialIndex;
    // Capture the trigger before inerting siblings (inerting can blur it).
    restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockScroll();
    markOverlay(root, true);
    inertSiblings();
    trap = createFocusTrap(sheet, {
      initialFocus: options.initialFocus || null,
      returnFocus: true,
      returnFocusTarget: restoreFocus,
      onEscape: () => api.close('escape'),
    });
    // Lazily create drag-sheet once the sheet is visible (needs layout).
    const d = ensureDrag();
    d.openAt(index, { animate: true });
    root.addEventListener('orbit:drag-sheet:dismiss', onDismissEvent);
    trap.activate();
    emit(root, 'orbit:sheet:open', { id, sheet, index });
    return api;
  }

  function closeSheetFn(reason = 'api') {
    if (destroyed || !open || closing) return api;
    closing = true;
    root.dataset.state = 'closing';
    emit(root, 'orbit:sheet:close', { id, sheet, reason });
    const d = ensureDrag();
    d.close({ animate: true });
    return api;
  }

  function onScrimClick() {
    if (closeOnScrim) closeSheetFn('scrim');
  }
  function onClickInside(event) {
    if (event.target.closest?.('[data-sheet-close]')) {
      event.preventDefault();
      closeSheetFn('button');
    }
  }
  function onDocClick(event) {
    if (open) {
      // Allow opening another sheet from a trigger inside? close not needed.
      return;
    }
    const trigger = event.target.closest?.('[data-sheet-open]');
    if (!trigger) return;
    const value = trigger.getAttribute('data-sheet-open');
    if (!value) return;
    if (value === id || value === '#' + id || (root.dataset.sheetId && (value === root.dataset.sheetId || value === '#' + root.dataset.sheetId))) {
      event.preventDefault();
      api.open();
    }
  }
  const onKeydownCapture = (event) => {
    if (event.key === 'Escape' && open && !closing) {
      // Focus trap also handles Escape when focus is inside; this covers focus outside.
      if (!sheet.contains(document.activeElement)) {
        event.preventDefault();
        api.close('escape');
      }
    }
  };

  root.addEventListener('click', onClickInside);
  scrim?.addEventListener('click', onScrimClick);
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKeydownCapture);
  root.addEventListener('orbit:drag-sheet:dismiss', onDismissEvent);

  const api = {
    el: root,
    sheet,
    id,
    open: openSheetFn,
    close: closeSheetFn,
    toggle() { return open ? closeSheetFn('toggle') : openSheetFn(); },
    get isOpen() { return open; },
    destroy() {
      destroyed = true;
      if (open) finalizeClosed();
      root.removeEventListener('click', onClickInside);
      scrim?.removeEventListener('click', onScrimClick);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeydownCapture);
      root.removeEventListener('orbit:drag-sheet:dismiss', onDismissEvent);
      if (drag) { drag.destroy?.(); attachDragSheet.detach(handle); drag = null; }
      delete root.dataset.orbitSheetComponent;
      if (root.__orbitSheet === api) delete root.__orbitSheet;
    },
  };
  root.__orbitSheet = api;
  return api;
});

/** Build + attach a new sheet appended to document.body (still requires .open()). */
export function createSheet(options = {}) {
  const dom = buildSheetDom(options);
  document.body.append(dom.root);
  const controller = attach(dom.root, {
    ...options,
    id: dom.id,
    detents: dom.detents,
    dispose: options.dispose !== false,
  });
  return controller;
}

/** Convenience: create a sheet and open it immediately. */
export function openSheet(options = {}) {
  const controller = createSheet(options);
  controller.open();
  return controller;
}

export default { attach, createSheet, openSheet };
