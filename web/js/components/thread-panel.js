/**
 * components/thread-panel.js — Slack-style thread side panel with resizable
 * width, autocomplete composer (mentions / slash), Enter send / Shift+Enter
 * newline and compact (modal) behaviour.
 *
 * Declarative:
 *   <button data-thread-open="design" data-thread-title="Thread" data-thread-subtitle="#design">3 replies</button>
 *   <aside class="orbit-thread" id="thread" data-component="thread-panel"
 *          data-thread-name="design" data-people='[…]' data-commands='[…]' hidden>
 *     <header>…<button data-thread-close>…</button></header>
 *     <div data-thread-body><ol data-thread-replies></ol><p data-thread-empty>…</p></div>
 *     <form data-thread-form>
 *       <textarea data-thread-input data-composer></textarea>
 *       <button type="submit">Send</button>
 *     </form>
 *   </aside>
 *
 * Composes components/resizable-panes.js + components/autocomplete.js.
 * On compact (<=720px) the panel becomes a modal: focus trap, scroll lock,
 * background inert via overlay marker; on desktop it slides in beside content.
 * Width handle: drag or ←/→, double-click resets; persisted in localStorage.
 * Keyboard: Enter sends, Shift+Enter newline, Esc closes, @ and / autocomplete.
 * Events (bubble from panel): orbit:thread:open {id,title}; orbit:thread:close {id,reason};
 *   orbit:thread:closed {id,reason}; orbit:thread:reply {id,text,reply}.
 */
import { h, emit, markOverlay, uid } from '../core/dom.js';
import { createFocusTrap, lockScroll, unlockScroll } from '../core/focus.js';
import { animate, MOTION, EASING } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { attach as attachResizable } from './resizable-panes.js';
import { attach as attachAutocomplete } from './autocomplete.js';
import { icon } from './icons.js';

const COMPACT = '(max-width: 720px)';

const DEFAULT_PEOPLE = [
  { id: 'mira', label: 'Mira Chen', insert: '@mira ', description: 'Product designer', icon: 'users' },
  { id: 'jonas', label: 'Jonas Weber', insert: '@jonas ', description: 'Engineering', icon: 'users' },
  { id: 'priya', label: 'Priya Nair', insert: '@priya ', description: 'Motion', icon: 'users' },
];
const DEFAULT_COMMANDS = [
  { id: '/gif', label: '/gif', insert: '/gif ', description: 'Send a GIF', icon: 'image' },
  { id: '/poll', label: '/poll', insert: '/poll ', description: 'Create a quick poll', icon: 'hash' },
  { id: '/remind', label: '/remind', insert: '/remind ', description: 'Set a reminder', icon: 'clock' },
  { id: '/topic', label: '/topic', insert: '/topic ', description: 'Set the channel topic', icon: 'chat' },
];

function readArray(value, fallback) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); if (Array.isArray(parsed)) return parsed; } catch { /* noop */ }
  }
  return fallback;
}

function nowLabel() {
  try {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch { return 'now'; }
}

function isCompactPanel(panel) {
  const attr = panel.dataset.compact;
  if (attr === 'true') return true;
  if (attr === 'false') return false;
  try { return window.matchMedia(COMPACT).matches; } catch { return false; }
}

export const attach = makeAttachable('thread-panel', (panel, options = {}) => {
  if (!panel) return { destroy() {} };
  const titleEl = panel.querySelector('[data-thread-title], .orbit-thread__title');
  const subEl = panel.querySelector('[data-thread-sub]');
  const bodyEl = panel.querySelector('[data-thread-body]');
  const repliesEl = panel.querySelector('[data-thread-replies]');
  const emptyEl = panel.querySelector('[data-thread-empty]');
  const form = panel.querySelector('[data-thread-form]');
  const input = panel.querySelector('[data-thread-input]');
  const closeBtns = Array.from(panel.querySelectorAll('[data-thread-close]'));

  let open = false;
  let closing = false;
  let compact = false;
  let trap = null;
  let trigger = null;
  let activeId = panel.dataset.threadName || panel.dataset.threadId || null;
  let previousTrigger = null;
  let resizable = null;
  let resizeHandle = null;
  let ac = null;

  panel.hidden = true;
  panel.dataset.state = 'closed';
  if (!panel.hasAttribute('role')) panel.setAttribute('role', 'complementary');
  if (!panel.hasAttribute('aria-label') && !panel.hasAttribute('aria-labelledby')) panel.setAttribute('aria-label', 'Thread');

  /* ------------------------------ resize -------------------------------- */
  if (options.resizable !== false && options.resizable !== 'false') {
    resizeHandle = panel.querySelector('[data-thread-resize]');
    if (!resizeHandle) {
      resizeHandle = h('div', { class: 'orbit-thread__resize', 'data-thread-resize': '' });
      panel.prepend(resizeHandle);
    }
    resizable = attachResizable(resizeHandle, {
      target: panel,
      side: 'right',
      min: 280,
      max: 560,
      initial: options.width || 380,
      persistKey: 'orbit-thread-width',
    });
  }

  /* --------------------------- autocomplete ----------------------------- */
  if (input) {
    const people = readArray(options.people ?? panel.dataset.people, DEFAULT_PEOPLE);
    const commands = readArray(options.commands ?? panel.dataset.commands, DEFAULT_COMMANDS);
    ac = attachAutocomplete(input, { people, commands });
  }

  function autosize() {
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(150, Math.max(44, input.scrollHeight))}px`;
  }

  /* ------------------------------ replies ------------------------------- */
  let replyCount = repliesEl ? repliesEl.children.length : 0;

  function updateEmpty() {
    if (!emptyEl) return;
    emptyEl.hidden = replyCount > 0;
  }
  updateEmpty();

  function addReply(text, { source = 'composer', author = 'You', time = nowLabel() } = {}) {
    const body = String(text || '').trim();
    if (!body) return null;
    if (!repliesEl) return null;
    const reply = {
      id: uid('reply'), author, time, text: body, threadId: activeId,
    };
    const li = h('li', { class: 'orbit-thread__reply', 'data-thread-reply': '', 'data-reply-id': reply.id },
      h('span', { class: 'orbit-thread__reply-avatar', 'aria-hidden': 'true', text: author.charAt(0).toUpperCase() }),
      h('div', { class: 'orbit-thread__reply-main' },
        h('div', { class: 'orbit-thread__reply-meta' },
          h('strong', { class: 'orbit-thread__reply-author', text: author }),
          h('span', { class: 'orbit-thread__reply-time', text: time }),
        ),
        h('p', { class: 'orbit-thread__reply-text', text: body }),
      ),
    );
    repliesEl.append(li);
    replyCount += 1;
    updateEmpty();
    if (bodyEl) {
      try { bodyEl.scrollTo({ top: bodyEl.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }
      catch { bodyEl.scrollTop = bodyEl.scrollHeight; }
    }
    haptic('confirm');
    emit(panel, 'orbit:thread:reply', { id: activeId, text: body, reply, source });
    options.onReply?.(body, { threadId: activeId, reply });
    return reply;
  }

  function send() {
    if (!input) return;
    const text = input.value;
    if (!text.trim()) { input.focus(); return; }
    input.value = '';
    autosize();
    addReply(text, { source: 'composer' });
  }

  function onFormSubmit(event) {
    event.preventDefault();
    if (ac?.isOpen) return;
    send();
  }

  function onInputKeydown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      if (event.defaultPrevented || ac?.isOpen()) return; // autocomplete handled Enter
      event.preventDefault();
      send();
      return;
    }
    if (event.key === 'Escape' && !ac?.isOpen()) {
      if (!compact) {
        event.preventDefault();
        event.stopPropagation();
        closePanel('escape');
      }
    }
  }

  function onInputEvent() { autosize(); }

  if (form) form.addEventListener('submit', onFormSubmit);
  if (input) {
    input.addEventListener('keydown', onInputKeydown);
    input.addEventListener('input', onInputEvent);
  }
  closeBtns.forEach((btn) => btn.addEventListener('click', () => closePanel('button')));

  /* ------------------------------- open/close --------------------------- */
  function paintHeader({ title, subtitle, id } = {}) {
    if (id != null) activeId = String(id);
    if (title && titleEl) titleEl.textContent = title;
    if (subtitle && subEl) subEl.textContent = subtitle;
    panel.dataset.threadId = activeId || '';
  }

  function openPanel(opts = {}) {
    if (open || closing) return api;
    open = true;
    closing = false;
    compact = isCompactPanel(panel);
    trigger = opts.trigger || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    previousTrigger?.setAttribute('aria-expanded', 'false');
    previousTrigger = trigger;
    if (trigger?.setAttribute) trigger.setAttribute('aria-expanded', 'true');
    paintHeader(opts);
    panel.hidden = false;
    panel.dataset.state = 'open';
    panel.classList.add('is-open');
    if (compact) {
      lockScroll();
      compactLocked = true;
      markOverlay(panel, true);
      trap = createFocusTrap(panel, {
        initialFocus: input || closeBtns[0] || panel,
        returnFocus: true,
        onEscape: () => closePanel('escape'),
      });
      trap.activate();
    } else if (input && options.focusInput !== false) {
      requestAnimationFrame(() => { if (open) input.focus({ preventScroll: true }); });
    }
    if (prefersReducedMotion()) {
      animate(panel, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear', fill: 'none' });
    } else {
      panel.animate([
        { transform: 'translate3d(100%, 0, 0)', opacity: 0.4 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      ], { duration: MOTION.d4, easing: EASING.soft, fill: 'none' });
    }
    if (input) requestAnimationFrame(autosize);
    emit(panel, 'orbit:thread:open', {
      id: activeId, title: titleEl?.textContent || '', compact, trigger,
    });
    return api;
  }

  function closePanel(reason = 'api') {
    if (!open || closing) return api;
    closing = true;
    open = false;
    emit(panel, 'orbit:thread:close', { id: activeId, reason });
    const finish = () => {
      if (closing === true && panel.dataset.state === 'closing') {
        panel.hidden = true;
        panel.dataset.state = 'closed';
        panel.classList.remove('is-open');
        if (trap) { trap.deactivate({ restore: true }); trap = null; }
        unlockScrollIfCompact();
        markOverlay(panel, false);
        previousTrigger?.setAttribute('aria-expanded', 'false');
        if (!compact && trigger && trigger.isConnected) {
          try { trigger.focus({ preventScroll: true }); } catch { /* noop */ }
        }
        closing = false;
        trigger = null;
        emit(panel, 'orbit:thread:closed', { id: activeId, reason });
        options.onClose?.(reason);
      }
    };
    panel.dataset.state = 'closing';
    if (prefersReducedMotion()) {
      const a = panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, 160);
    } else {
      try {
        const a = panel.animate([
          { transform: 'translate3d(0, 0, 0)' },
          { transform: 'translate3d(100%, 0, 0)' },
        ], { duration: MOTION.exit, easing: EASING.exit, fill: 'forwards' });
        a.finished.catch(() => {}).then(finish);
        setTimeout(finish, MOTION.exit + 80);
      } catch { finish(); }
    }
    return api;
  }

  let compactLocked = false;
  function unlockScrollIfCompact() {
    if (compactLocked) { unlockScroll(); compactLocked = false; }
  }

  function onPanelKeydown(event) {
    if (event.key === 'Escape' && open && !compact && !ac?.isOpen()) {
      if (event.defaultPrevented) return;
      event.preventDefault();
      closePanel('escape');
    }
  }
  panel.addEventListener('keydown', onPanelKeydown);

  /* --------------------------- trigger wiring --------------------------- */
  function matchesTrigger(triggerEl) {
    const value = triggerEl.getAttribute('data-thread-open');
    if (!value) return true;
    const ids = [panel.id, panel.dataset.threadId, panel.dataset.threadName, 'thread'].filter(Boolean);
    return ids.some((id) => value === id || value === '#' + id);
  }

  function onDocClick(event) {
    if (open) return;
    const triggerEl = event.target.closest?.('[data-thread-open]');
    if (!triggerEl) return;
    if (!matchesTrigger(triggerEl)) return;
    event.preventDefault();
    openPanel({
      trigger: triggerEl,
      id: triggerEl.getAttribute('data-thread-open') || activeId,
      title: triggerEl.dataset.threadTitle || undefined,
      subtitle: triggerEl.dataset.threadSubtitle || undefined,
    });
  }
  document.addEventListener('click', onDocClick);

  const api = {
    el: panel,
    open: openPanel,
    close: closePanel,
    toggle: () => (open ? closePanel('toggle') : openPanel()),
    send,
    addReply,
    setThread(t) { paintHeader(t); },
    get isOpen() { return open; },
    get input() { return input; },
    destroy() {
      document.removeEventListener('click', onDocClick);
      panel.removeEventListener('keydown', onPanelKeydown);
      if (form) form.removeEventListener('submit', onFormSubmit);
      if (input) {
        input.removeEventListener('keydown', onInputKeydown);
        input.removeEventListener('input', onInputEvent);
      }
      if (open) { open = false; closing = false; panel.hidden = true; }
      if (trap) { trap.deactivate({ restore: false }); trap = null; }
      markOverlay(panel, false);
      unlockScrollIfCompact();
      if (resizable && resizeHandle) { attachResizable.detach(resizeHandle); resizable = null; }
      if (input) attachAutocomplete.detach(input);
      ac = null;
    },
  };
  return api;
});

export default { attach };
