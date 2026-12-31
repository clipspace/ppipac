/**
 * components/toast.js — snackbars with action, auto-dismiss and swipe dismiss.
 *
 *   import { toast, dismissToast, attach as attachToasts } from './components/toast.js';
 *   toast('Chat archived', { action: { label: 'Undo', onClick: restore } });
 *   toast("Couldn't send. Check your connection.", { type: 'danger' });
 *
 * Declarative host (optional):
 *   <div data-component="toast" aria-live="polite"></div>
 * Without one, a fixed .orbit-toast-host is created lazily in <body>.
 *
 * Options: { type: 'info'|'success'|'danger', action: { label, onClick },
 *            duration: 4000, id, dismissible: true }
 * Events: orbit:toast:show {id,type,message}; orbit:toast:action {id,label};
 *         orbit:toast:dismiss {id,reason}
 * Swipe left/right horizontally to dismiss; hover/focus pauses the timer.
 */
import { h, emit, uid } from '../core/dom.js';
import { onPointerDrag } from '../core/pointer.js';
import { tween, EASING, MOTION, animate } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const MAX_VISIBLE = 3;
let host = null;
let hostOwned = false;
const visible = new Map(); // id -> controller

function ensureHost() {
  if (host && host.isConnected) return host;
  const existing = document.querySelector('.orbit-toast-host[data-orbit-toast-host]');
  if (existing) {
    host = existing;
    hostOwned = false;
  } else {
    host = h('div', {
      class: 'orbit-toast-host',
      'data-orbit-toast-host': '',
      'aria-live': 'polite',
      'aria-atomic': 'false',
      role: 'region',
      'aria-label': 'Notifications',
    });
    document.body.append(host);
    hostOwned = true;
  }
  return host;
}

function dismissToast(idOrEl, reason = 'api') {
  let id = idOrEl;
  if (idOrEl && idOrEl.nodeType === 1) {
    id = idOrEl.dataset.toastId;
  }
  const entry = visible.get(id);
  if (!entry) return false;
  visible.delete(id);
  entry.close(reason);
  return true;
}

function removeAll() {
  for (const id of Array.from(visible.keys())) dismissToast(id, 'clear');
}

function toast(message, options = {}) {
  const {
    type = 'info',
    action = null,
    duration = 4000,
    dismissible = true,
    icon: iconName = null,
  } = options;
  const id = options.id || uid('toast');
  const parent = ensureHost();

  // Cap the stack: dismiss the oldest toast first.
  if (visible.size >= MAX_VISIBLE) {
    const oldest = visible.keys().next().value;
    dismissToast(oldest, 'overflow');
  }

  const el = h('div', {
    class: `orbit-toast orbit-toast--${type}`,
    'data-toast-id': id,
    role: type === 'danger' ? 'alert' : 'status',
    'aria-live': type === 'danger' ? 'assertive' : 'polite',
  });
  if (iconName) el.append(h('span', { class: 'orbit-toast__icon' }, icon(iconName, { size: 18 })));
  const label = h('span', { class: 'orbit-toast__label', text: message });
  el.append(label);

  let actionBtn = null;
  if (action?.label) {
    actionBtn = h('button', { type: 'button', class: 'orbit-toast__action', text: action.label });
    actionBtn.addEventListener('click', () => {
      emit(el, 'orbit:toast:action', { id, label: action.label });
      action.onClick?.();
      dismissToast(id, 'action');
    });
    el.append(actionBtn);
  }
  let closeBtn = null;
  if (dismissible) {
    closeBtn = h('button', { type: 'button', class: 'orbit-toast__close', 'aria-label': 'Dismiss' },
      icon('close', { size: 16 }));
    closeBtn.addEventListener('click', () => dismissToast(id, 'button'));
    el.append(closeBtn);
  }

  parent.append(el);
  haptic(type === 'danger' ? 'light' : 'light');

  let closed = false;
  let timer = 0;
  let remaining = duration;
  let startedAt = 0;
  let anim = null;
  let detachDrag = null;

  function startTimer() {
    if (!duration || duration <= 0 || closed) return;
    startedAt = performance.now();
    timer = setTimeout(() => dismissToast(id, 'timeout'), remaining);
  }
  function pauseTimer() {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    remaining = Math.max(500, remaining - (performance.now() - startedAt));
  }
  function resumeTimer() { if (!timer && remaining > 0) startTimer(); }

  function close(reason) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    timer = 0;
    detachDrag?.();
    el.removeEventListener('pointerenter', pauseTimer);
    el.removeEventListener('pointerleave', resumeTimer);
    el.removeEventListener('focusin', pauseTimer);
    el.removeEventListener('focusout', resumeTimer);
    emit(el, 'orbit:toast:dismiss', { id, reason });
    const finish = () => el.remove();
    if (prefersReducedMotion()) {
      const a = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, 160);
      return;
    }
    try {
      const a = el.animate([
        { opacity: 1, transform: 'translate3d(0,0,0)' },
        { opacity: 0, transform: 'translate3d(0,10px,0)' },
      ], { duration: MOTION.exit, easing: EASING.exit, fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, MOTION.exit + 80);
    } catch { finish(); }
  }

  // Entrance
  if (prefersReducedMotion()) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
  } else {
    animate(el, [
      { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(.97)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
    ], { duration: MOTION.d2, easing: EASING.snappy, fill: 'none' });
  }

  // Swipe dismiss
  detachDrag = onPointerDrag(el, {
    start() { pauseTimer(); },
    move(info) {
      el.style.transform = `translate3d(${info.dx}px, 0, 0)`;
      el.style.opacity = String(Math.max(0.35, 1 - Math.abs(info.dx) / 220));
    },
    end(info) {
      if (Math.abs(info.dx) > 72 || Math.abs(info.vx) > 500) {
        dismissToast(id, 'swipe');
        return;
      }
      tween({
        from: info.dx, to: 0, duration: MOTION.d3, easing: EASING.snappy,
        onUpdate: (v) => { el.style.transform = `translate3d(${v}px,0,0)`; el.style.opacity = '1'; },
        onComplete: () => { el.style.transform = ''; el.style.opacity = ''; resumeTimer(); },
      });
    },
    cancel() {
      el.style.transform = '';
      el.style.opacity = '';
      resumeTimer();
    },
  }, {
    lockAxis: 'x',
    lockThreshold: 6,
    filter: (event) => !event.target.closest?.('button, a'),
  });

  el.addEventListener('pointerenter', pauseTimer);
  el.addEventListener('pointerleave', resumeTimer);
  el.addEventListener('focusin', pauseTimer);
  el.addEventListener('focusout', resumeTimer);
  startTimer();

  visible.set(id, { el, close, id });
  emit(el, 'orbit:toast:show', { id, type, message });
  return id;
}

/** Declarative host: <div data-component="toast">. */
export const attach = makeAttachable('toast', (el) => {
  const previousHost = host;
  const previousOwned = hostOwned;
  el.classList.add('orbit-toast-host');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'false');
  if (!el.hasAttribute('role')) el.setAttribute('role', 'region');
  if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', 'Notifications');
  el.dataset.orbitToastHost = 'true';
  host = el;
  hostOwned = false;
  return {
    show: (message, opts) => toast(message, opts),
    dismiss: (id, reason) => dismissToast(id, reason),
    clear: removeAll,
    destroy() {
      removeAll();
      if (host === el) {
        host = previousHost;
        hostOwned = previousOwned;
      }
      delete el.dataset.orbitToastHost;
    },
  };
});

export { toast, dismissToast, removeAll };
export default { toast, dismissToast, removeAll, attach };
