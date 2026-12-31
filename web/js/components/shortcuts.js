/**
 * components/shortcuts.js — desktop keyboard shortcuts + help sheet.
 *
 * Attach to a root element (document.documentElement or <body>):
 *   <body data-component="shortcuts" data-shortcuts-extra='{"mod+shift+p":"Palette"}'>
 *
 * Defaults (Slack-like; all skipped while typing unless noted):
 *   Cmd/Ctrl+K, /      search → opens the attached command-palette
 *   ?                  this help sheet
 *   Esc                emits orbit:shortcuts:escape (overlays handle their own)
 *   ↑ / ↓, j / k       emits orbit:shortcuts:navigate {direction}
 *   Enter              emits orbit:shortcuts:open (when not on a button/link)
 *   R / E              emits orbit:shortcuts:reply / :react
 *   Space              emits orbit:shortcuts:space (contextual: reels/story)
 *   Enter / Shift+Enter in a [data-composer] → handled by thread-panel.
 *   Extra combos: options.extra { 'mod+shift+p': fn } or data-shortcuts-extra
 *   JSON map (fires handler if function, otherwise emits :action).
 *
 * Events (bubble from root): orbit:shortcuts:search {source, opened},
 *   orbit:shortcuts:navigate {direction, source}, orbit:shortcuts:open {target},
 *   orbit:shortcuts:reply, :react, :escape, :help-open, :help-close,
 *   orbit:shortcuts:action {combo}
 */
import { h, emit, isTypingTarget, hasOpenOverlay, markOverlay, resolve } from '../core/dom.js';
import { createFocusTrap, lockScroll, unlockScroll } from '../core/focus.js';
import { animate, MOTION, EASING } from '../core/spring.js';
import { prefersReducedMotion } from '../core/reduced-motion.js';
import { getController, makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

export const DEFAULT_SHORTCUTS = [
  { keys: ['mod', 'K'], label: 'Search people, chats and commands' },
  { keys: ['/'], label: 'Quick search outside a text field' },
  { keys: ['↑', '↓'], label: 'Move through a list or results (also j / k)' },
  { keys: ['Enter'], label: 'Open the focused item or send a reply' },
  { keys: ['Shift', 'Enter'], label: 'Insert a new line in a reply' },
  { keys: ['esc'], label: 'Close an overlay, thread or menu' },
  { keys: ['R'], label: 'Reply to the focused conversation' },
  { keys: ['E'], label: 'Add a reaction to the focused message' },
  { keys: ['Space'], label: 'Pause the current reel or story' },
  { keys: ['?'], label: 'Show this shortcut sheet' },
  { keys: ['Alt', '←/→'], label: 'Reorder selected photos or resize panes' },
];

const KEY_LABELS = {
  mod: '⌘/Ctrl', ctrl: 'Ctrl', meta: '⌘', shift: 'Shift', alt: 'Alt', esc: 'Esc',
  up: '↑', down: '↓', left: '←', right: '→', enter: '↵', space: 'Space',
};

function parseCombo(combo) {
  const parts = String(combo).toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() || '';
  const mods = { mod: false, ctrl: false, meta: false, shift: false, alt: false };
  for (const part of parts) {
    if (part === 'cmd' || part === 'command') mods.meta = true;
    else if (part === 'option') mods.alt = true;
    else if (part in mods) mods[part] = true;
  }
  return { key, mods };
}

function comboFromEvent(event) {
  const parts = [];
  const mod = event.metaKey || event.ctrlKey;
  if (mod) parts.push('mod');
  if (event.altKey) parts.push('alt');
  if (event.shiftKey) parts.push('shift');
  parts.push(String(event.key || '').toLowerCase());
  return parts.join('+');
}

function matchesCombo(event, combo) {
  const { key, mods } = parseCombo(combo);
  const wantCtrl = mods.ctrl;
  const wantMeta = mods.meta;
  const wantMod = mods.mod;
  if (wantMod) {
    if (!(event.metaKey || event.ctrlKey)) return false;
  } else {
    if (event.ctrlKey !== wantCtrl) return false;
    if (event.metaKey !== wantMeta) return false;
  }
  if (event.shiftKey !== mods.shift) return false;
  if (event.altKey !== mods.alt) return false;
  const k = String(event.key || '').toLowerCase();
  return k === key || (key === 'esc' && k === 'escape') || (key === 'space' && k === ' ');
}

function kbd(text) { return h('kbd', { class: 'orbit-kbd', text }); }

export const attach = makeAttachable('shortcuts', (root, options = {}) => {
  const target = root && root.nodeType === 1 ? root : document.documentElement;
  const extra = new Map();
  if (options.extra && typeof options.extra === 'object') {
    for (const [combo, handler] of Object.entries(options.extra)) extra.set(combo.toLowerCase(), handler);
  }
  for (const key of Object.keys(options)) {
    if (/^shortcutsExtra/.test(key) && options[key] && typeof options[key] === 'object') {
      for (const [combo, handler] of Object.entries(options[key])) extra.set(combo.toLowerCase(), handler);
    }
  }
  const rawExtra = root?.dataset?.shortcutsExtra;
  if (rawExtra) {
    try {
      const parsed = JSON.parse(rawExtra);
      for (const [combo, handler] of Object.entries(parsed || {})) extra.set(combo.toLowerCase(), handler);
    } catch { /* ignore malformed JSON */ }
  }
  const helpItems = [
    ...DEFAULT_SHORTCUTS,
    ...(Array.isArray(options.helpItems) ? options.helpItems : []),
    ...Array.from(extra.keys()).map((combo) => ({
      keys: combo.split('+').map((k) => KEY_LABELS[k] || (k.length === 1 ? k.toUpperCase() : k)),
      label: typeof extra.get(combo) === 'string' ? extra.get(combo) : 'Custom shortcut',
    })),
  ];

  let helpOverlay = null;
  let helpTrap = null;
  let helpOpen = false;

  function findPalette() {
    let el = null;
    if (options.palette) el = resolve(options.palette);
    if (!el) el = document.querySelector('[data-component~="command-palette"]');
    if (!el) return null;
    return getController(el, 'component', 'command-palette');
  }

  function openSearch(source) {
    const palette = findPalette();
    if (palette?.open) {
      palette.open({ source });
      emit(target, 'orbit:shortcuts:search', { source, opened: true });
      return true;
    }
    emit(target, 'orbit:shortcuts:search', { source, opened: false });
    return false;
  }

  function buildHelp() {
    const overlay = h('div', {
      class: 'orbit-shortcuts-help', role: 'dialog', 'aria-modal': 'true',
      'aria-label': 'Keyboard shortcuts', hidden: true,
    });
    const scrim = h('div', { class: 'orbit-shortcuts-help__scrim', 'data-help-close': '' });
    const closeBtn = h('button', { type: 'button', class: 'orbit-icon-btn orbit-shortcuts-help__close', 'data-help-close': '', 'aria-label': 'Close shortcut help' }, icon('close', { size: 20 }));
    const rows = helpItems.map((item) => h('div', { class: 'orbit-shortcuts-help__row' },
      h('span', { class: 'orbit-shortcuts-help__label', text: item.label }),
      h('span', { class: 'orbit-shortcuts-help__keys' }, (item.keys || []).map((k) => kbd(KEY_LABELS[k] || (String(k).length === 1 ? k.toUpperCase() : k)))),
    ));
    const panel = h('div', { class: 'orbit-shortcuts-help__panel' },
      h('header', { class: 'orbit-shortcuts-help__head' },
        h('div', {},
          h('h2', { class: 'orbit-shortcuts-help__title', text: 'Keyboard shortcuts' }),
          h('p', { class: 'orbit-shortcuts-help__sub', text: 'Press ? any time outside a text field to reopen this sheet.' }),
        ),
        closeBtn,
      ),
      h('div', { class: 'orbit-shortcuts-help__rows' }, rows),
    );
    overlay.append(scrim, panel);
    document.body.append(overlay);
    overlay.addEventListener('click', (event) => {
      if (event.target.closest?.('[data-help-close]')) closeHelp('close');
    });
    return { overlay, panel, closeBtn };
  }

  function openHelp() {
    if (helpOpen) return;
    if (!helpOverlay) helpOverlay = buildHelp();
    helpOpen = true;
    const { overlay, panel, closeBtn } = helpOverlay;
    overlay.hidden = false;
    markOverlay(overlay, true);
    lockScroll();
    helpTrap = createFocusTrap(overlay, {
      initialFocus: closeBtn,
      returnFocus: true,
      onEscape: () => closeHelp('escape'),
    });
    helpTrap.activate();
    if (prefersReducedMotion()) {
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'linear' });
    } else {
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.d2, easing: EASING.standard, fill: 'none' });
      animate(panel, [
        { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(.98)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ], { duration: MOTION.d3, easing: EASING.snappy, fill: 'none' });
    }
    emit(target, 'orbit:shortcuts:help-open', { count: helpItems.length });
  }

  function closeHelp(reason = 'api') {
    if (!helpOpen || !helpOverlay) return;
    helpOpen = false;
    const { overlay } = helpOverlay;
    markOverlay(overlay, false);
    unlockScroll();
    if (helpTrap) { helpTrap.deactivate({ restore: true }); helpTrap = null; }
    const finish = () => { if (!helpOpen) overlay.hidden = true; };
    if (prefersReducedMotion()) {
      const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      a.finished.catch(() => {}).then(finish);
      setTimeout(finish, 160);
    } else {
      try {
        const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.exit, easing: EASING.exit, fill: 'forwards' });
        a.finished.catch(() => {}).then(finish);
        setTimeout(finish, MOTION.exit + 80);
      } catch { finish(); }
    }
    emit(target, 'orbit:shortcuts:help-close', { reason });
  }

  function onKeydown(event) {
    if (event.defaultPrevented) return;
    if (helpOpen) return; // focus trap handles Escape inside the help sheet
    const key = event.key;
    const lower = String(key || '').toLowerCase();
    const mod = event.metaKey || event.ctrlKey;

    // Custom combos (work anywhere, exact modifiers).
    if (extra.size) {
      for (const [combo, handler] of extra) {
        if (!matchesCombo(event, combo)) continue;
        event.preventDefault();
        emit(target, 'orbit:shortcuts:action', { combo, key, label: typeof handler === 'string' ? handler : undefined });
        if (typeof handler === 'function') handler(event);
        return;
      }
    }

    // Cmd/Ctrl+K works even inside text fields.
    if (mod && !event.altKey && !event.shiftKey && lower === 'k') {
      event.preventDefault();
      openSearch('mod+k');
      return;
    }

    if (key === 'Escape' || key === 'Esc') {
      emit(target, 'orbit:shortcuts:escape', { target: event.target, defaultPrevented: event.defaultPrevented });
      return;
    }

    const typing = isTypingTarget(event.target);
    if (typing || mod || event.altKey) return;
    if (hasOpenOverlay()) return;

    if (key === '?') {
      event.preventDefault();
      openHelp();
      return;
    }
    if (key === '/') {
      event.preventDefault();
      openSearch('/');
      return;
    }
    if (key === 'ArrowDown' || lower === 'j') {
      event.preventDefault();
      emit(target, 'orbit:shortcuts:navigate', { direction: 1, source: lower === 'j' ? 'j' : 'ArrowDown' });
      return;
    }
    if (key === 'ArrowUp' || lower === 'k') {
      event.preventDefault();
      emit(target, 'orbit:shortcuts:navigate', { direction: -1, source: lower === 'k' ? 'k' : 'ArrowUp' });
      return;
    }
    if (key === 'Enter') {
      if (event.target.closest?.('button, a, input, select, textarea, [role="button"], [role="option"], [role="menuitem"]')) return;
      emit(target, 'orbit:shortcuts:open', { target: event.target });
      return;
    }
    if (lower === 'r') {
      emit(target, 'orbit:shortcuts:reply', { target: event.target });
      return;
    }
    if (lower === 'e') {
      emit(target, 'orbit:shortcuts:react', { target: event.target });
      return;
    }
    if (key === ' ' || key === 'Spacebar') {
      emit(target, 'orbit:shortcuts:space', { target: event.target });
    }
  }

  target.addEventListener('keydown', onKeydown);

  return {
    openHelp,
    closeHelp,
    openSearch,
    helpItems: () => helpItems.slice(),
    get helpOpen() { return helpOpen; },
    destroy() {
      target.removeEventListener('keydown', onKeydown);
      if (helpOpen) closeHelp('destroy');
      helpOverlay?.overlay.remove();
      helpOverlay = null;
    },
  };
});

export default { attach, DEFAULT_SHORTCUTS };
