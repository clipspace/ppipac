/**
 * core/focus.js — focus trap, focus restore, overlay-safe stacking and scroll lock.
 *
 * Multiple overlays can stack (sheet → menu → dialog). Only the top-most trap
 * handles Tab/Escape; closing it restores focus to the element that opened it.
 */

const FOCUSABLE = [
  'a[href]', 'area[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', 'iframe', 'summary',
  '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]',
].join(',');

export function getFocusable(root = document) {
  if (!root || !root.querySelectorAll) return [];
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter((el) => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden], [inert]')) return false;
    if (el.tabIndex < 0) return false;
    return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
  });
}

export function focusFirst(root, fallback = null) {
  const items = getFocusable(root);
  const target = items[0] || (fallback && fallback.focus ? fallback : null) || root;
  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
    return true;
  }
  return false;
}

const trapStack = [];

/**
 * createFocusTrap(container, { initialFocus, returnFocus=true, autoFocus=true, onEscape, returnFocusTarget })
 * `returnFocusTarget` (element or function) is captured before activation when
 * the trigger may be made inert while the overlay is open (e.g. bottom sheets).
 * Returns { activate(), deactivate({restore}), active, container }.
 */
export function createFocusTrap(container, options = {}) {
  const {
    initialFocus = null,
    returnFocus = true,
    autoFocus = true,
    onEscape = null,
    returnFocusTarget = null,
  } = options;
  let active = false;
  let previous = null;

  function topmost() {
    return trapStack[trapStack.length - 1] === trap;
  }

  function focusInitial() {
    let target = null;
    if (initialFocus && initialFocus.nodeType === 1) target = initialFocus;
    else if (typeof initialFocus === 'string') target = container.querySelector(initialFocus);
    if (target && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
      return;
    }
    // Prefer the first focusable control; fall back to the container itself.
    const items = getFocusable(container);
    if (items[0]) items[0].focus({ preventScroll: true });
    else {
      if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
      container.focus({ preventScroll: true });
    }
  }

  function onKeydown(event) {
    if (!active || !topmost()) return;
    if (event.key === 'Escape') {
      if (onEscape && !event.defaultPrevented) {
        event.preventDefault();
        onEscape(event);
      }
      return;
    }
    if (event.key !== 'Tab') return;
    const items = getFocusable(container);
    if (!items.length) {
      event.preventDefault();
      container.focus?.({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement;
    if (event.shiftKey) {
      if (current === first || !container.contains(current)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (current === last || !container.contains(current)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function onFocusIn(event) {
    if (!active || !topmost()) return;
    if (!container.contains(event.target)) {
      // Pull focus back if it escapes (e.g. programmatic focus outside).
      const items = getFocusable(container);
      (items[0] || container).focus?.({ preventScroll: true });
    }
  }

  const trap = {
    container,
    get active() { return active; },
    activate() {
      if (active) return trap;
      active = true;
      const explicit = typeof returnFocusTarget === 'function' ? returnFocusTarget() : returnFocusTarget;
      if (explicit instanceof HTMLElement && explicit.isConnected) previous = explicit;
      else previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      trapStack.push(trap);
      document.addEventListener('keydown', onKeydown);
      document.addEventListener('focusin', onFocusIn);
      if (autoFocus) focusInitial();
      return trap;
    },
    deactivate({ restore = true } = {}) {
      if (!active) return;
      active = false;
      const idx = trapStack.indexOf(trap);
      if (idx >= 0) trapStack.splice(idx, 1);
      document.removeEventListener('keydown', onKeydown);
      document.removeEventListener('focusin', onFocusIn);
      if (restore && returnFocus && previous && previous.isConnected) {
        try { previous.focus({ preventScroll: true }); } catch { /* noop */ }
      }
      previous = null;
    },
  };
  return trap;
}

/** Make the rest of the page inert while an overlay is open. */
export function inertBackground(activeElement, inert = true) {
  if (!activeElement || !activeElement.parentElement) return () => {};
  const siblings = Array.from(activeElement.parentElement.children).filter(
    (el) => el !== activeElement && !el.hasAttribute('data-orbit-keep-live'),
  );
  const touched = [];
  for (const el of siblings) {
    if (inert) {
      if (!el.inert) {
        el.inert = true;
        el.setAttribute('aria-hidden', 'true');
        touched.push(el);
      }
    }
  }
  return () => {
    for (const el of touched) {
      el.inert = false;
      // Only remove aria-hidden if we were the ones adding it.
      if (el.getAttribute('aria-hidden') === 'true') el.removeAttribute('aria-hidden');
    }
  };
}

/* ------------------------------ scroll lock ------------------------------ */

let lockCount = 0;
let savedOverflow = '';
let savedPadding = '';

export function lockScroll() {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) {
    const root = document.documentElement;
    savedOverflow = root.style.overflow;
    savedPadding = root.style.paddingRight;
    const scrollbar = window.innerWidth - root.clientWidth;
    root.style.overflow = 'hidden';
    if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
  }
  lockCount += 1;
}

export function unlockScroll() {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) return;
  lockCount -= 1;
  if (lockCount === 0) {
    const root = document.documentElement;
    root.style.overflow = savedOverflow;
    root.style.paddingRight = savedPadding;
  }
}

export function isScrollLocked() {
  return lockCount > 0;
}
