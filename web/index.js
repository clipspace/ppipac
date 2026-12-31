/* Orbit showcase entry — landing glue + clickable app shell.
   Reuses the puzzle component modules in components/*.js (render + mount) and the
   .orbit-c-* rules from catalog.css. No dependencies, no build step, no network. */
(function () {
  'use strict';

  var K = window.OrbitKit;
  var REG = {};
  ((window.OrbitCatalog && window.OrbitCatalog.items) || []).forEach(function (d) { REG[d.id] = d; });

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function icon(name, size) { return K.icon(name, size || 20); }

  var rootEl = document.documentElement;
  var shellFrame = $('#shell-frame');
  var railSlot = $('#rail-slot');
  var dockSlot = $('#dock-slot');
  var listPane = $('#list-pane');
  var mainPane = $('#main-pane');
  var overlayRoot = $('#overlay-root');
  var toastEl = $('#toast');
  var siteBar = $('#site-bar');
  var pageMain = $('#top');

  var STORE_KEY = 'orbit-entry-prefs-v1';
  var PLACEHOLDER = {
    light: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23E4E8EE'/%3E%3Ccircle cx='32' cy='25' r='5' fill='none' stroke='%238A94A3' stroke-width='2'/%3E%3Cpath d='M15 48l10-11 7 7 8-9 11 13' fill='none' stroke='%238A94A3' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E",
    dark: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23232B36'/%3E%3Ccircle cx='32' cy='25' r='5' fill='none' stroke='%236B7889' stroke-width='2'/%3E%3Cpath d='M15 48l10-11 7 7 8-9 11 13' fill='none' stroke='%236B7889' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"
  };
  var REC_WAVE = [34, 58, 82, 46, 70, 96, 40, 64, 86, 50, 74, 36, 62, 90, 44, 68, 54, 80, 42, 66];

  /* ---------------- preferences ---------------- */
  var prefs = { theme: 'light', saver: false };
  try {
    var stored = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {};
    if (stored.theme === 'light' || stored.theme === 'dark' || stored.theme === 'system') prefs.theme = stored.theme;
    prefs.saver = !!stored.saver;
  } catch (e) { /* optional */ }
  function savePrefs() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ theme: prefs.theme, saver: prefs.saver })); } catch (e) { /* optional */ }
  }

  var state = {
    view: 'chats',
    pane: 'list',
    demo: 'live',
    activeChat: 'mira',
    chatFilter: 'all',
    query: '',
    feedTab: 'for-you',
    profileTab: 'Posts',
    reelIndex: 0,
    callPeer: 'Mira Kovář',
    callState: 'active',
    returnView: 'chats',
    saver: prefs.saver,
    themeChoice: prefs.theme
  };

  var profile = {
    name: 'Mira Kovář',
    handle: '@mira',
    bio: 'Lake swimmer, slow coffee, weekend paddles. Chasing good light around Czechia.'
  };

  var rec = { active: false, paused: false, elapsed: 0, timer: null, chatId: null };
  var toastTimer = null;
  var overlayState = { kind: null, lastFocus: null };

  var REELS = [
    { poster: 'paddle', handle: '@mira', caption: 'Evening paddle at golden hour. No filter, just the lake.', likes: '1,204' },
    { poster: 'waves', handle: '@tomas', caption: 'Five minutes of nothing but waves.', likes: '860' },
    { poster: 'golden', handle: '@anna', caption: 'The light through the trees today.', likes: '2,471' },
    { poster: 'falls', handle: '@david', caption: 'Found this waterfall on the way home.', likes: '1,038' }
  ];
  var CALL_LOG = [
    { name: 'Mira Kovář', direction: 'missed', duration: '', time: '14:05' },
    { name: 'Tomáš Novák', direction: 'out', duration: '4 min', time: '11:20' },
    { name: 'Anna Dvořáková', direction: 'in', duration: '1 min', time: 'Yesterday' },
    { name: 'Klub čtenářů', direction: 'missed', duration: '', time: 'Yesterday' }
  ];

  function bubbleState(o) {
    return Object.assign({ direction: 'in', content: 'text', status: 'none', reaction: 'none', tail: 'last', text: '', time: '14:32' }, o);
  }
  function chatList() {
    return [
      {
        id: 'mira', name: 'Mira Kovář', tone: 1, kind: 'dm', unread: 0, pinned: true, muted: false, online: true,
        baseStatus: 'online', time: '14:36', preview: 'Vote for Saturday and bring the blue blanket.', previewKind: 'text', typing: true,
        messages: [
          { kind: 'date', text: 'Today' },
          { kind: 'bubble', p: bubbleState({ direction: 'in', tail: 'middle', text: 'Slides or it didn’t happen. The lake was unreal.', time: '14:32' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'out', content: 'reply', status: 'read', tail: 'middle', text: 'Told you. Best paddle of the year.', time: '14:33' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'in', content: 'album', tail: 'middle', text: 'From yesterday', time: '14:34' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'out', content: 'reel', status: 'delivered', tail: 'middle', text: 'Evening paddle, no filter', time: '14:35' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'in', reaction: 'heart+2', tail: 'single', text: 'Vote for Saturday and bring the blue blanket.', time: '14:36' }) },
          { kind: 'poll', p: { question: 'Where should we go Saturday?', state: 'open', multiple: false } },
          { kind: 'voice', out: false, p: { state: 'paused', progress: 32, duration: '0:12', speed: '1' } },
          { kind: 'location', p: { place: 'Lakeside pier', address: 'Rybniční 12, Český Krumlov', variant: 'chat' } }
        ]
      },
      {
        id: 'tomas', name: 'Tomáš Novák', tone: 2, kind: 'dm', unread: 1, pinned: false, muted: false, online: true,
        baseStatus: 'online', time: '11:21', preview: '', previewKind: 'media', typing: false,
        messages: [
          { kind: 'date', text: 'Today' },
          { kind: 'bubble', p: bubbleState({ direction: 'in', content: 'media', tail: 'middle', text: 'Farmers market haul', time: '11:18' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'in', tail: 'single', text: 'Nine tomorrow? They have the good pastries.', time: '11:20' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'out', status: 'delivered', tail: 'last', text: 'Nine works. I’ll bring the tote bags.', time: '11:21' }) }
        ]
      },
      {
        id: 'anna', name: 'Anna Dvořáková', tone: 3, kind: 'dm', unread: 2, pinned: false, muted: false, online: false,
        baseStatus: 'last seen', time: '10:04', preview: 'Hi Anna, welcome to Orbit!', previewKind: 'draft', typing: false,
        messages: []
      },
      {
        id: 'klub', name: 'Klub čtenářů', tone: 5, kind: 'group', unread: 4, pinned: false, muted: true, online: true,
        baseStatus: 'online', time: '09:12', preview: 'Next pick: The Snow Leopard', previewKind: 'text', typing: false,
        messages: [
          { kind: 'date', text: 'Today' },
          { kind: 'bubble', p: bubbleState({ direction: 'in', tail: 'middle', text: 'February pick is “The Snow Leopard”. Chapters one to four by Sunday.', time: '09:05' }) },
          { kind: 'bubble', p: bubbleState({ direction: 'out', status: 'read', tail: 'last', text: 'Voting for the short one. February is busy.', time: '09:12' }) }
        ]
      },
      {
        id: 'david', name: 'David Horák', tone: 4, kind: 'dm', unread: 0, pinned: false, muted: false, online: false,
        baseStatus: 'last seen', time: 'Yesterday', preview: '', previewKind: 'voice', typing: false,
        messages: [
          { kind: 'date', text: 'Yesterday' },
          { kind: 'bubble', p: bubbleState({ direction: 'in', tail: 'middle', text: 'Voice note from the lake, listen when you can.', time: '18:01' }) },
          { kind: 'voice', out: false, p: { state: 'unplayed', progress: 0, duration: '0:08', speed: '1' } },
          { kind: 'bubble', p: bubbleState({ direction: 'out', status: 'read', tail: 'last', text: 'Thanks! Call me when you’re free.', time: '18:02' }) }
        ]
      }
    ];
  }
  var chats = chatList();

  /* ---------------- helpers ---------------- */
  function activeChat() {
    return chats.filter(function (c) { return c.id === state.activeChat; })[0] || chats[0];
  }
  function isMobile() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 900px)').matches);
  }
  function prefersReduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function vibrate(ms) {
    if (prefersReduced()) return;
    try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) { /* ignore */ }
  }
  function showToast(msg) {
    if (!toastEl || !msg) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2400);
  }
  function nowTime() {
    var d = new Date();
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }
  function unreadTotal() {
    return chats.reduce(function (sum, c) { return sum + (Number(c.unread) || 0); }, 0);
  }
  function hydrateIcons(scope) {
    $$('[data-icon]', scope).forEach(function (el) {
      if (el.getAttribute('data-icon-done') === '1') return;
      el.innerHTML = K.icon(el.getAttribute('data-icon'), 20);
      el.setAttribute('data-icon-done', '1');
    });
  }

  /* ---------------- region cleanup + component mount API ---------------- */
  var cleanups = new WeakMap();
  function cleanup(region) {
    var arr = cleanups.get(region);
    if (!arr) return;
    arr.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
    arr.length = 0;
  }
  function apiFor(region) {
    var arr = cleanups.get(region);
    if (!arr) { arr = []; cleanups.set(region, arr); }
    return {
      vibrate: vibrate,
      prefersReduced: prefersReduced,
      toast: function (msg) {
        if (msg === 'Message sent' && state.demo === 'offline') return;
        showToast(msg);
      },
      onCleanup: function (fn) { if (typeof fn === 'function') arr.push(fn); },
      after: function (fn) { if (typeof fn === 'function') arr.push(fn); },
      rerender: function () {}
    };
  }

  /* ---------------- theme ---------------- */
  function resolvedTheme() {
    if (state.themeChoice === 'system') {
      return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    return state.themeChoice === 'dark' ? 'dark' : 'light';
  }
  function applyTheme(choice, silent) {
    state.themeChoice = (choice === 'dark' || choice === 'system') ? choice : 'light';
    prefs.theme = state.themeChoice;
    var resolved = resolvedTheme();
    rootEl.setAttribute('data-theme', resolved);
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0E1116' : '#F5F6F8');
    var toggle = $('#theme-toggle');
    if (toggle) {
      toggle.innerHTML = K.icon(resolved === 'dark' ? 'sun' : 'moon', 20);
      toggle.setAttribute('aria-label', resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      toggle.setAttribute('title', resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    }
    savePrefs();
    if (state.saver) refreshImages();
  }
  function toggleTheme() {
    applyTheme(resolvedTheme() === 'dark' ? 'light' : 'dark');
    if (state.view === 'settings') renderMain();
    vibrate(8);
  }

  /* ---------------- data saver ---------------- */
  function placeholderUri() {
    return rootEl.getAttribute('data-theme') === 'dark' ? PLACEHOLDER.dark : PLACEHOLDER.light;
  }
  function saverize(scope) {
    if (!state.saver || !scope) return;
    $$('img', scope).forEach(function (img) {
      if (img.hasAttribute('data-saver-skip')) return;
      if (!img.hasAttribute('data-orig-src')) {
        var orig = img.getAttribute('src');
        if (orig && orig.indexOf('data:image/svg+xml') !== 0) img.setAttribute('data-orig-src', orig);
      }
      img.classList.add('is-placeholder');
      img.setAttribute('src', placeholderUri());
    });
  }
  function restoreImages(scope) {
    $$('img[data-orig-src]', scope || document).forEach(function (img) {
      img.setAttribute('src', img.getAttribute('data-orig-src'));
      img.removeAttribute('data-orig-src');
      img.classList.remove('is-placeholder');
    });
  }
  function refreshImages() {
    if (state.saver) {
      saverize(document);
    } else {
      restoreImages(document);
    }
    updateSaverNote();
  }
  function updateSaverNote() {
    var note = $('#saver-note');
    if (note) {
      if (state.saver) {
        var count = $$('img[data-orig-src]').length;
        note.textContent = 'Data saver on: ' + count + (count === 1 ? ' photo is a' : ' photos are') + ' lightweight placeholder' + (count === 1 ? '.' : 's.');
        note.hidden = false;
      } else {
        note.hidden = true;
        note.textContent = '';
      }
    }
    var btn = $('#saver-toggle');
    if (btn) btn.setAttribute('aria-checked', state.saver ? 'true' : 'false');
  }
  function setSaver(on, announce) {
    state.saver = !!on;
    prefs.saver = state.saver;
    rootEl.setAttribute('data-saver', state.saver ? 'true' : 'false');
    savePrefs();
    refreshImages();
    var sw = mainPane.querySelector('[data-setting="saver"]');
    if (sw) sw.checked = state.saver;
    if (announce) {
      showToast(state.saver ? 'Data saver on. Photos replaced with placeholders.' : 'Data saver off. Photos restored.');
      vibrate(8);
    }
  }

  /* ---------------- demo states ---------------- */
  function setDemo(value) {
    state.demo = value === 'loading' || value === 'empty' || value === 'offline' ? value : 'live';
    stopRecording(true);
    if (state.view !== 'chats') {
      state.view = 'chats';
      state.pane = isMobile() ? 'list' : 'list';
    }
    if (isMobile() && (state.demo === 'loading' || state.demo === 'empty')) state.pane = 'list';
    renderShell();
    if (state.demo === 'offline') showToast('Offline. Showing saved chats.');
    else if (state.demo === 'live') showToast('Back online.');
  }

  /* ---------------- chat list rendering ---------------- */
  function chatRowHtml(c, selected) {
    return REG['chat-row'].render({
      name: c.name,
      preview: c.preview,
      previewKind: c.previewKind,
      unread: String(c.id === state.activeChat ? c.unread : c.unread),
      time: c.time,
      state: selected ? 'selected' : 'default',
      kind: c.kind,
      pinned: c.pinned,
      muted: c.muted,
      online: c.online
    });
  }
  function listChip(filter, label) {
    var on = state.chatFilter === filter;
    return '<button class="orbit-c-chip orbit-c-chip--filter' + (on ? ' orbit-c-chip--selected' : '') + '" type="button" data-chat-filter="' + filter + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
  }
  function noResultsHtml() {
    return '<div class="orbit-c-empty" data-list-no-results hidden>' +
      '<span class="orbit-c-empty__art" aria-hidden="true">' + icon('search', 28) + '</span>' +
      '<h3 class="orbit-c-empty__title">No chats match “<span data-no-results-q></span>”</h3>' +
      '<p class="orbit-c-empty__body">Try a shorter name or clear the filters.</p>' +
      '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-btn--sm orbit-c-empty__action" type="button" data-action="clear-list-filter">Clear filters</button>' +
      '</div>';
  }
  function renderList(api) {
    cleanup(listPane);
    if (state.view !== 'chats') { listPane.innerHTML = ''; return; }
    var html = '<div class="list-head"><div class="list-head__row"><h1 class="list-title">Chats</h1><div class="list-actions">' +
      '<button class="orbit-c-icon-btn" type="button" data-action="open-calls" aria-label="Calls" data-tip="Calls">' + icon('phone', 22) + '</button>' +
      '<button class="orbit-c-icon-btn orbit-c-icon-btn--solid" type="button" data-action="open-create" aria-label="New chat or create" data-tip="New chat">' + icon('plus', 22) + '</button>' +
      '</div></div>';

    if (state.demo === 'loading') {
      html += '</div><div class="list-skeleton">' + REG['skeleton'].render({ variant: 'chat-list', count: '5' }) + '</div>';
      listPane.innerHTML = html;
      return;
    }
    if (state.demo === 'empty') {
      html += '</div><div class="list-empty">' + REG['empty-state'].render({ preset: 'chats' }) + '</div>';
      listPane.innerHTML = html;
      var emptyBtns = $$('.list-empty .orbit-c-empty button', listPane);
      emptyBtns.forEach(function (b) {
        b.setAttribute('data-action', b.textContent.trim().indexOf('Start') === 0 ? 'open-create' : 'open-search');
      });
      return;
    }

    html += '<div data-list-search>' + REG['search'].render({ value: state.query, placeholder: 'Search chats and people', state: 'default' }) + '</div></div>';
    if (state.demo === 'offline') {
      html += '<div class="list-banner">' + REG['offline-banner'].render({ message: 'Offline. Showing saved chats.', action: 'Retry', mode: 'offline' }) + '</div>';
    }
    html += '<div class="list-chips" role="group" aria-label="Filter chats">' + listChip('all', 'All chats') + listChip('unread', 'Unread') + listChip('groups', 'Groups') + '</div>';
    html += '<div class="chat-list" role="list" aria-label="Conversations" data-chat-list>' +
      chats.map(function (c) {
        return '<div class="chat-row-slot" role="listitem" data-chat-id="' + c.id + '">' + chatRowHtml(c, c.id === state.activeChat) + '</div>';
      }).join('') + noResultsHtml() + '</div>';
    html += '<p class="list-status">Local demo data, no network calls.</p>';
    listPane.innerHTML = html;

    var searchSlot = listPane.querySelector('[data-list-search]');
    if (searchSlot) {
      var sState = { value: state.query, placeholder: 'Search chats and people', state: 'default' };
      REG['search'].mount(searchSlot, sState, api);
    }
    applyListFilterDom();
    saverize(listPane);
  }
  function applyListFilterDom() {
    var list = listPane.querySelector('[data-chat-list]');
    if (!list) return;
    var q = (state.query || '').trim().toLowerCase();
    var visible = 0;
    $$('.chat-row-slot', list).forEach(function (slot) {
      var id = slot.getAttribute('data-chat-id');
      var c = chats.filter(function (x) { return x.id === id; })[0];
      if (!c) return;
      var okFilter = state.chatFilter === 'all' ||
        (state.chatFilter === 'unread' && c.unread > 0) ||
        (state.chatFilter === 'groups' && c.kind === 'group');
      var hay = (c.name + ' ' + c.preview).toLowerCase();
      var okQ = !q || hay.indexOf(q) >= 0;
      var ok = okFilter && okQ;
      slot.hidden = !ok;
      if (ok) visible += 1;
    });
    var noRes = list.querySelector('[data-list-no-results]');
    if (noRes) {
      noRes.hidden = visible > 0;
      var qEl = noRes.querySelector('[data-no-results-q]');
      if (qEl) qEl.textContent = state.query.trim() || 'your filters';
    }
  }
  function focusListSearch() {
    var input = listPane.querySelector('.orbit-c-search__input');
    if (input) input.focus();
  }

  /* ---------------- rail + dock ---------------- */
  function railActive() {
    if (state.view === 'home') return 'home';
    if (state.view === 'reels') return 'reels';
    if (state.view === 'you') return 'you';
    if (state.view === 'settings') return 'settings';
    return 'chats';
  }
  function dockActive() {
    if (state.view === 'home') return 'home';
    if (state.view === 'reels') return 'reels';
    if (state.view === 'you' || state.view === 'settings') return 'you';
    return 'chats';
  }
  function renderRailDock() {
    cleanup(railSlot);
    cleanup(dockSlot);
    var apiRail = apiFor(railSlot);
    var apiDock = apiFor(dockSlot);
    var unread = String(unreadTotal());
    var railState = { active: railActive(), unread: unread };
    railSlot.innerHTML = REG['rail'].render(railState);
    REG['rail'].mount(railSlot, railState, apiRail);
    var dockState = { active: dockActive(), unread: unread };
    dockSlot.innerHTML = REG['dock'].render(dockState);
    REG['dock'].mount(dockSlot, dockState, apiDock);
  }

  /* ---------------- conversation ---------------- */
  function newChatHtml(chat) {
    var first = chat.name.split(' ')[0];
    var ice = ['Hi ' + first + ', good to see you here!', 'Coffee this week?', 'What are you reading lately?'];
    return '<div class="empty-chat"><div class="orbit-c-empty">' +
      '<span class="orbit-c-empty__art" aria-hidden="true">' + icon('comment', 28) + '</span>' +
      '<h3 class="orbit-c-empty__title">Say hi to ' + esc(first) + '</h3>' +
      '<p class="orbit-c-empty__body">This is the start of your conversation with ' + esc(first) + '. Pick an icebreaker or write your own.</p>' +
      '</div><div class="icebreakers">' +
      ice.map(function (t) { return '<button class="orbit-c-chip orbit-c-chip--filter" type="button" data-icebreaker="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') +
      '</div></div>';
  }
  function messageHtml(m) {
    if (m.kind === 'date') return '';
    if (m.kind === 'bubble') return REG['chat-bubble'].render(m.p);
    if (m.kind === 'poll') return REG['poll-card'].render(m.p);
    if (m.kind === 'location') return REG['location-card'].render(m.p);
    if (m.kind === 'voice') return REG['voice-note'].render(m.p);
    return '';
  }
  function renderConversation(api) {
    var chat = activeChat();
    if (!chat) return;

    if (state.demo === 'loading') {
      mainPane.innerHTML = '<div class="conv"><div class="conv-top" data-topbar-slot></div><div class="conv-skeleton">' +
        REG['skeleton'].render({ variant: 'bubbles', count: '3' }) + '</div></div>';
      var topLoad = mainPane.querySelector('[data-topbar-slot]');
      topLoad.innerHTML = REG['top-bar'].render({ title: chat.name, status: chat.baseStatus, collapsed: false, call: true, info: true });
      return;
    }
    if (state.demo === 'empty') {
      mainPane.innerHTML = '<div class="view"><div class="view__inner"><div class="orbit-c-empty">' +
        '<span class="orbit-c-empty__art" aria-hidden="true">' + icon('chats', 28) + '</span>' +
        '<h3 class="orbit-c-empty__title">Pick a chat</h3>' +
        '<p class="orbit-c-empty__body">Choose a conversation from the list or start a new one. Saved chats stay readable while offline.</p>' +
        '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-empty__action" type="button" data-action="open-create">Start a chat</button>' +
        '</div></div></div>';
      return;
    }

    var offline = state.demo === 'offline';
    var showTyping = !!chat.typing && !offline;
    var html = '<div class="conv" data-chat="' + esc(chat.id) + '">';
    html += '<div class="conv-top" data-topbar-slot></div>';
    if (offline) html += '<div class="conv-banner" data-offline-slot></div>';

    if (!chat.messages.length) {
      html += newChatHtml(chat);
    } else {
      html += '<div class="chat-stream" id="chat-stream" role="log" aria-label="Messages with ' + esc(chat.name) + '">';
      chat.messages.forEach(function (m, i) {
        if (m.kind === 'date') {
          html += '<div class="stream-date" role="separator">' + esc(m.text) + '</div>';
        } else {
          html += '<div class="stream-item' + (m.out ? ' stream-item--out' : '') + '" data-msg-index="' + i + '">' + messageHtml(m) + '</div>';
        }
      });
      if (showTyping) {
        html += '<div class="stream-item stream-item--typing"><div class="orbit-c-msg orbit-c-msg--in"><div class="orbit-c-bubble-row">' +
          REG['typing-bubble'].render({ variant: 'bubble', label: 'typing…' }) + '</div></div></div>';
      }
      html += '</div>';
    }
    html += '<div class="composer-dock" data-composer-slot></div></div>';
    mainPane.innerHTML = html;

    var topSlot = mainPane.querySelector('[data-topbar-slot]');
    if (topSlot) {
      topSlot.innerHTML = REG['top-bar'].render({
        title: chat.name,
        status: showTyping ? 'typing' : chat.baseStatus,
        collapsed: false,
        call: true,
        info: true
      });
      REG['top-bar'].mount(topSlot, { title: chat.name, status: showTyping ? 'typing' : chat.baseStatus }, api);
    }
    if (offline) {
      var bannerSlot = mainPane.querySelector('[data-offline-slot]');
      if (bannerSlot) bannerSlot.innerHTML = REG['offline-banner'].render({ message: 'Offline. Showing saved chats.', action: 'Retry', mode: 'offline' });
    }

    chat.messages.forEach(function (m, i) {
      if (m.kind === 'date') return;
      var item = mainPane.querySelector('.stream-item[data-msg-index="' + i + '"]');
      if (!item) return;
      if (m.kind === 'bubble' && REG['chat-bubble'].mount) REG['chat-bubble'].mount(item, m.p, api);
      else if (m.kind === 'poll' && REG['poll-card'].mount) REG['poll-card'].mount(item, m.p, api);
      else if (m.kind === 'voice' && REG['voice-note'].mount) REG['voice-note'].mount(item, m.p, api);
      else if (m.kind === 'location' && REG['location-card'].mount) REG['location-card'].mount(item, m.p, api);
    });

    var compSlot = mainPane.querySelector('[data-composer-slot]');
    if (compSlot) {
      compSlot.innerHTML = '<div data-rec-slot></div><div data-composer-root></div>';
      var composerRoot = compSlot.querySelector('[data-composer-root]');
      var cState = { state: 'empty', text: '', replyName: chat.name.split(' ')[0], placeholder: 'Message' };
      composerRoot.innerHTML = REG['composer'].render(cState);
      if (REG['composer'].mount) REG['composer'].mount(composerRoot, cState, api);
      var mic = composerRoot.querySelector('.orbit-c-composer__camera');
      if (mic) {
        mic.setAttribute('aria-label', 'Record voice note');
        mic.setAttribute('title', 'Record voice note');
        mic.innerHTML = icon('mic', 24);
      }
    }
    var stream = mainPane.querySelector('#chat-stream');
    if (stream) stream.scrollTop = stream.scrollHeight;
  }

  function scrollChatToBottom() {
    var stream = mainPane.querySelector('#chat-stream');
    if (stream) stream.scrollTop = stream.scrollHeight;
  }
  function appendMessageToActive(m) {
    stopRecording(true);
    var chat = activeChat();
    if (!chat) return;
    if (state.view !== 'chats') state.view = 'chats';
    if (isMobile()) state.pane = 'chat';
    if (!chat.typing) chat.typing = false;
    chat.messages.push(m);
    chat.typing = false;
    chat.time = nowTime();
    if (m.kind === 'bubble') {
      var p = m.p;
      if (p.direction === 'out') {
        if (p.content === 'media') { chat.preview = ''; chat.previewKind = 'media'; }
        else if (p.content === 'reel') { chat.preview = p.text || 'Reel'; chat.previewKind = 'text'; }
        else { chat.preview = 'You: ' + (p.text || 'Message'); chat.previewKind = 'text'; }
      } else {
        chat.preview = p.text || 'Message';
        chat.previewKind = 'text';
      }
    } else if (m.kind === 'poll') {
      chat.preview = 'Poll: ' + m.p.question;
      chat.previewKind = 'text';
    } else if (m.kind === 'location') {
      chat.preview = 'Location: ' + m.p.place;
      chat.previewKind = 'text';
    } else if (m.kind === 'voice') {
      chat.preview = '';
      chat.previewKind = 'voice';
    }
    chat.unread = 0;
    renderShell();
    scrollChatToBottom();
  }

  /* ---------------- recording pill ---------------- */
  function recWaveHtml() {
    return REC_WAVE.map(function (h, i) {
      return '<i style="--h:' + h + '%;--i:' + i + '"></i>';
    }).join('');
  }
  function paintRecPill() {
    var slot = mainPane.querySelector('[data-rec-slot]');
    if (!slot) return;
    if (!rec.active) { slot.innerHTML = ''; return; }
    slot.innerHTML = '<div class="rec-pill' + (rec.paused ? ' is-paused' : '') + '" role="group" aria-label="Voice recording">' +
      '<span class="rec-dot" aria-hidden="true"></span>' +
      '<span class="rec-time orbit-c-tnum" data-rec-time>' + fmtTime(rec.elapsed) + '</span>' +
      '<span class="rec-label">' + (rec.paused ? 'Paused' : 'Recording') + '</span>' +
      '<span class="rec-wave" aria-hidden="true">' + recWaveHtml() + '</span>' +
      '<button class="rec-btn" type="button" data-rec="pause" aria-label="' + (rec.paused ? 'Resume recording' : 'Pause recording') + '" aria-pressed="' + (rec.paused ? 'true' : 'false') + '">' + icon(rec.paused ? 'play' : 'pause', 20) + '</button>' +
      '<button class="rec-btn" type="button" data-rec="cancel" aria-label="Cancel recording">' + icon('close', 20) + '</button>' +
      '<button class="rec-btn rec-btn--send" type="button" data-rec="send" aria-label="Send voice note">' + icon('send', 18) + '</button>' +
      '</div>';
  }
  function startRecTimer() {
    if (rec.timer) window.clearInterval(rec.timer);
    rec.timer = window.setInterval(function () {
      if (!rec.active || rec.paused) return;
      rec.elapsed += 1;
      var t = mainPane.querySelector('[data-rec-time]');
      if (t) t.textContent = fmtTime(rec.elapsed);
    }, 1000);
  }
  function startRecording() {
    if (rec.active) return;
    var chat = activeChat();
    if (!chat) return;
    rec.active = true;
    rec.paused = false;
    rec.elapsed = 0;
    rec.chatId = chat.id;
    paintRecPill();
    startRecTimer();
    var input = mainPane.querySelector('.orbit-c-composer__input');
    if (input) input.disabled = true;
    var mic = mainPane.querySelector('.orbit-c-composer__camera');
    if (mic) mic.disabled = true;
    showToast('Recording voice note.');
    vibrate(8);
  }
  function stopRecording(clear) {
    if (rec.timer) { window.clearInterval(rec.timer); rec.timer = null; }
    rec.active = false;
    rec.paused = false;
    rec.elapsed = 0;
    rec.chatId = null;
    if (clear) {
      var slot = mainPane.querySelector('[data-rec-slot]');
      if (slot) slot.innerHTML = '';
      var input = mainPane.querySelector('.orbit-c-composer__input');
      if (input) input.disabled = false;
      var mic = mainPane.querySelector('.orbit-c-composer__camera');
      if (mic) mic.disabled = false;
    }
  }
  function handleRecAction(action) {
    if (!rec.active) return;
    if (action === 'pause') {
      rec.paused = !rec.paused;
      paintRecPill();
      vibrate(8);
    } else if (action === 'cancel') {
      stopRecording(true);
      showToast('Recording discarded.');
      vibrate(8);
    } else if (action === 'send') {
      var dur = fmtTime(Math.max(1, rec.elapsed));
      stopRecording(true);
      appendMessageToActive({ kind: 'voice', out: true, p: { state: 'paused', progress: 0, duration: dur, speed: '1' } });
      showToast('Voice note sent.');
      vibrate(8);
    }
  }

  /* ---------------- home view ---------------- */
  function renderHome(api) {
    var chips = '<button class="orbit-c-chip orbit-c-chip--filter' + (state.feedTab === 'for-you' ? ' orbit-c-chip--selected' : '') + '" type="button" data-feed-tab="for-you" aria-pressed="' + (state.feedTab === 'for-you' ? 'true' : 'false') + '">For you</button>' +
      '<button class="orbit-c-chip orbit-c-chip--filter' + (state.feedTab === 'following' ? ' orbit-c-chip--selected' : '') + '" type="button" data-feed-tab="following" aria-pressed="' + (state.feedTab === 'following' ? 'true' : 'false') + '">Following</button>';
    var html = '<div class="view view--home"><div class="view__inner">' +
      '<div class="view-head"><h2 class="view-title">Home</h2><span class="view-head__spacer"></span>' +
      '<button class="orbit-c-icon-btn" type="button" data-action="open-search" aria-label="Search Orbit" data-tip="Search">' + icon('search', 22) + '</button></div>' +
      '<div data-stories-slot></div>' +
      '<div class="feed-chips" role="group" aria-label="Feed filter">' + chips + '</div>' +
      (state.feedTab === 'following' ? '<div data-feed-slot></div>' : '<div class="post-wrap" data-feed-slot></div><p class="feed-end">You’re all caught up.</p>') +
      '</div></div>';
    mainPane.innerHTML = html;
    var storiesSlot = mainPane.querySelector('[data-stories-slot]');
    if (storiesSlot) {
      var stState = { state: 'mixed', own: true };
      storiesSlot.innerHTML = REG['story-tray'].render(stState);
      REG['story-tray'].mount(storiesSlot, stState, api);
    }
    var feedSlot = mainPane.querySelector('[data-feed-slot]');
    if (feedSlot) {
      if (state.feedTab === 'following') {
        feedSlot.innerHTML = REG['empty-state'].render({ preset: 'feed' });
        var btn = feedSlot.querySelector('.orbit-c-empty__action');
        if (btn) btn.setAttribute('data-action', 'open-search');
      } else {
        var post = { author: 'Mira Kovář', caption: 'Morning light on the lake. Saved you a seat by the pier, bring the blue blanket.', media: 'carousel', liked: false, saved: false, likes: '128', clamped: true };
        feedSlot.innerHTML = REG['media-card'].render(post);
        REG['media-card'].mount(feedSlot, post, api);
      }
    }
  }

  /* ---------------- reels view ---------------- */
  function renderReels(api) {
    var idx = ((state.reelIndex % REELS.length) + REELS.length) % REELS.length;
    var r = REELS[idx];
    mainPane.innerHTML = '<div class="view view--reels"><div class="view__inner">' +
      '<div class="view-head"><h2 class="view-title">Reels</h2><span class="view-head__spacer"></span>' +
      '<a class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm" href="prototypes/stories-reels.html">Open prototype</a></div>' +
      '<div class="reels-wrap" data-reel-slot></div>' +
      '<div class="reels-nav">' +
      '<button class="orbit-c-icon-btn orbit-c-icon-btn--surface" type="button" data-reels="prev" aria-label="Previous reel">' + icon('chevron-left', 20) + '</button>' +
      '<span class="reels-count" aria-live="polite">' + (idx + 1) + ' / ' + REELS.length + '</span>' +
      '<button class="orbit-c-icon-btn orbit-c-icon-btn--surface" type="button" data-reels="next" aria-label="Next reel">' + icon('chevron-right', 20) + '</button>' +
      '</div>' +
      '<p class="view-lead">Tap the reel to play or pause, use the heart, bookmark and mute buttons, or open the prototype for the full vertical pager and its feed companion.</p>' +
      '</div></div>';
    var slot = mainPane.querySelector('[data-reel-slot]');
    if (slot) {
      var rs = { poster: r.poster, paused: false, liked: false, saved: false, muted: true, handle: r.handle, caption: r.caption, likes: r.likes };
      slot.innerHTML = REG['reel-shell'].render(rs);
      REG['reel-shell'].mount(slot, rs, api);
    }
  }

  /* ---------------- profile view ---------------- */
  function profileGalleryState() {
    if (state.profileTab === 'Reels') return { columns: '3', count: '6', badges: true, overlays: true };
    if (state.profileTab === 'Saved') return { columns: '3', count: '3', badges: true, overlays: true };
    return { columns: '3', count: '9', badges: true, overlays: true };
  }
  function renderProfileGallery(api) {
    var slot = mainPane.querySelector('[data-profile-gallery]');
    if (!slot) return;
    var gs = profileGalleryState();
    slot.innerHTML = REG['gallery-grid'].render(gs);
    REG['gallery-grid'].mount(slot, gs, api);
    saverize(slot);
    updateSaverNote();
  }
  function renderProfile(api) {
    var idx = state.profileTab === 'Reels' ? 'Second' : state.profileTab === 'Saved' ? 'Third' : 'First';
    mainPane.innerHTML = '<div class="view view--profile"><div class="view__inner">' +
      '<div class="view-head"><h2 class="view-title">You</h2><span class="view-head__spacer"></span>' +
      '<button class="orbit-c-icon-btn" type="button" data-action="open-settings" aria-label="Open settings" data-tip="Settings">' + icon('settings', 22) + '</button></div>' +
      '<div class="profile-head">' +
      K.avatar({ name: profile.name, size: 'hero', tone: 1, ring: 'own' }) +
      '<h3 class="profile-name">' + esc(profile.name) + '</h3>' +
      '<p class="profile-handle">' + esc(profile.handle) + '</p>' +
      '<p class="profile-bio">' + esc(profile.bio) + '</p>' +
      '<ul class="profile-stats" aria-label="Profile stats">' +
      '<li><strong>128</strong><span>posts</span></li><li><strong>1.2k</strong><span>followers</span></li><li><strong>248</strong><span>following</span></li>' +
      '</ul>' +
      '<div class="profile-actions">' +
      '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-btn--sm" type="button" data-action="edit-profile">Edit profile</button>' +
      '<button class="profile-action" type="button" data-action="share-profile">Share</button>' +
      '<button class="profile-action" type="button" data-action="open-settings">' + icon('settings', 18) + '<span>Settings</span></button>' +
      '</div></div>' +
      '<div class="profile-tabs" data-profile-tabs></div>' +
      '<div class="profile-gallery" data-profile-gallery></div>' +
      '</div></div>';
    var tabsSlot = mainPane.querySelector('[data-profile-tabs]');
    if (tabsSlot) {
      var segState = { preset: 'profile', index: idx, size: 'compact' };
      tabsSlot.innerHTML = REG['segmented'].render(segState);
      REG['segmented'].mount(tabsSlot, segState, api);
    }
    renderProfileGallery(api);
  }

  /* ---------------- settings view ---------------- */
  function insetRowHtml(r) {
    var tmp = document.createElement('div');
    tmp.innerHTML = REG['settings-row'].render(Object.assign({}, r, { group: '' }));
    var inset = tmp.querySelector('.orbit-c-inset');
    return inset ? inset.innerHTML : tmp.innerHTML;
  }
  function insetGroup(title, rows, key) {
    var html = rows.map(function (r, i) {
      var row = insetRowHtml(r);
      var uid = 'cat-set-' + key + '-' + i;
      row = row.replace(/id="cat-settings-toggle"/g, 'id="' + uid + '"').replace(/for="cat-settings-toggle"/g, 'for="' + uid + '"');
      return row;
    }).join('');
    return '<section class="settings-group" data-group="' + key + '">' +
      (title ? '<p class="orbit-c-inset-group__title">' + esc(title) + '</p>' : '') +
      '<div class="orbit-c-inset">' + html + '</div></section>';
  }
  function renderSettings(api) {
    var themeIdx = state.themeChoice === 'dark' ? 'Second' : state.themeChoice === 'system' ? 'Third' : 'First';
    var html = '<div class="view view--settings"><div class="view__inner">' +
      '<div class="view-head"><button class="view-back" type="button" data-action="view-back" aria-label="Back">' + icon('arrow-left', 22) + '</button><h2 class="view-title">Settings</h2></div>' +
      '<div class="settings-stack">' +
      insetGroup('Account', [
        { label: 'Name', value: profile.name, type: 'chevron', icon: 'user' },
        { label: 'Handle', value: profile.handle, type: 'chevron', icon: 'contact' },
        { label: 'Server', value: 'Self-hosted, online', type: 'chevron', icon: 'lock' }
      ], 'account') +
      '<section class="settings-group" data-group="appearance">' +
      '<p class="orbit-c-inset-group__title">Appearance</p>' +
      '<div class="settings-appearance"><span class="settings-appearance__label">Theme</span><div data-appearance-slot></div></div>' +
      '<p class="settings-note">System follows your device setting. Data saver swaps photos for lightweight SVG placeholders.</p>' +
      '</section>' +
      insetGroup('Privacy & security', [
        { label: 'Read receipts', value: '', type: 'toggle', icon: 'eye', on: true },
        { label: 'Story replies', value: 'Everyone', type: 'chevron', icon: 'chats' },
        { label: 'Blocked accounts', value: '2', type: 'chevron', icon: 'lock' }
      ], 'privacy') +
      insetGroup('Chats & media', [
        { label: 'Data saver', value: '', type: 'toggle', icon: 'download', on: state.saver },
        { label: 'Auto-download photos', value: 'Wi-Fi only', type: 'chevron', icon: 'image' }
      ], 'chats') +
      insetGroup('', [
        { label: 'Sign out', value: '', type: 'danger', icon: 'trash' }
      ], 'danger') +
      '</div></div></div>';
    mainPane.innerHTML = html;

    var appSlot = mainPane.querySelector('[data-appearance-slot]');
    if (appSlot) {
      var segState = { preset: 'appearance', index: themeIdx, size: 'compact' };
      appSlot.innerHTML = REG['segmented'].render(segState);
      REG['segmented'].mount(appSlot, segState, api);
    }
    var privacySw = mainPane.querySelector('[data-group="privacy"] input.orbit-c-switch');
    if (privacySw) privacySw.setAttribute('data-setting', 'read-receipts');
    var saverSw = mainPane.querySelector('[data-group="chats"] input.orbit-c-switch');
    if (saverSw) {
      saverSw.setAttribute('data-setting', 'saver');
      saverSw.checked = state.saver;
    }
  }

  /* ---------------- calls view ---------------- */
  function renderCalls(api) {
    var html = '<div class="view view--calls"><div class="view__inner">' +
      '<div class="view-head"><button class="view-back" type="button" data-action="view-back" aria-label="Back">' + icon('arrow-left', 22) + '</button><h2 class="view-title">Calls</h2></div>' +
      '<p class="view-lead">Recent calls and an active call card. Mute, speaker, end, close and retry all respond. There is no fake video.</p>' +
      '<div class="calls-grid"><div class="call-list" role="list" aria-label="Recent calls" data-call-list></div>' +
      '<div class="call-stage-wrap" data-call-stage></div></div>' +
      '</div></div>';
    mainPane.innerHTML = html;
    var list = mainPane.querySelector('[data-call-list]');
    if (list) {
      list.innerHTML = CALL_LOG.map(function (c) {
        return '<div role="listitem" data-call-row="' + esc(c.name) + '">' + REG['call-log-row'].render({
          direction: c.direction, peer: c.name, duration: c.duration || '0 min', time: c.time
        }) + '</div>';
      }).join('');
    }
    var stage = mainPane.querySelector('[data-call-stage]');
    if (stage) {
      var cs = { state: state.callState || 'active', direction: 'outgoing', peer: state.callPeer || 'Mira Kovář', duration: '02:14' };
      stage.innerHTML = REG['call-screen'].render(cs);
      REG['call-screen'].mount(stage, cs, api);
    }
  }

  /* ---------------- main rendering ---------------- */
  function renderMain() {
    cleanup(mainPane);
    var api = apiFor(mainPane);
    if (state.view === 'chats') renderConversation(api);
    else if (state.view === 'home') renderHome(api);
    else if (state.view === 'reels') renderReels(api);
    else if (state.view === 'you') renderProfile(api);
    else if (state.view === 'settings') renderSettings(api);
    else if (state.view === 'calls') renderCalls(api);
    saverize(mainPane);
    updateSaverNote();
  }
  function renderShell() {
    stopRecording(true);
    if (state.view !== 'chats' && state.view !== 'calls' && state.view !== 'settings' && state.view !== 'you' && state.view !== 'home' && state.view !== 'reels') state.view = 'chats';
    shellFrame.setAttribute('data-view', state.view);
    shellFrame.setAttribute('data-pane', state.pane);
    shellFrame.setAttribute('data-demo', state.demo);
    renderRailDock();
    if (state.view === 'chats') renderList(apiFor(listPane));
    else { cleanup(listPane); listPane.innerHTML = ''; }
    renderMain();
    hydrateIcons(shellFrame);
  }

  /* ---------------- navigation ---------------- */
  function openView(view) {
    if (view === state.view) {
      if (view === 'chats' && isMobile()) { state.pane = 'list'; renderShell(); }
      return;
    }
    if (state.view !== view) state.returnView = state.view;
    if (view === 'settings' || view === 'calls') state.returnView = state.view === 'chats' ? 'chats' : state.view;
    state.view = view;
    if (view === 'chats') state.pane = isMobile() ? 'list' : 'list';
    renderShell();
    mainPane.scrollTop = 0;
  }
  function handleNav(tab) {
    stopRecording(true);
    if (tab === 'create') { openOverlay('create'); return; }
    if (tab === 'home' || tab === 'reels' || tab === 'you' || tab === 'settings') {
      if (state.view !== tab) state.returnView = state.view;
      state.view = tab;
      renderShell();
      return;
    }
    if (tab === 'chats') {
      state.view = 'chats';
      if (isMobile()) state.pane = 'list';
      renderShell();
    }
  }
  function handleViewBack() {
    if (state.view === 'settings') {
      state.view = state.returnView && state.returnView !== 'settings' ? state.returnView : 'you';
      renderShell();
    } else if (state.view === 'calls') {
      state.view = 'chats';
      if (isMobile()) state.pane = 'chat';
      renderShell();
    } else if (state.view === 'chats' && isMobile()) {
      state.pane = 'list';
      renderShell();
    } else {
      state.view = 'chats';
      renderShell();
    }
  }
  function openCalls(peer) {
    stopRecording(true);
    state.returnView = 'chats';
    state.callPeer = peer || activeChat().name;
    state.callState = 'active';
    state.view = 'calls';
    state.pane = isMobile() ? 'chat' : 'list';
    renderShell();
    showToast('Call with ' + state.callPeer + ' opened.');
  }
  function selectChat(id) {
    var c = chats.filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    stopRecording(true);
    if (c.unread) c.unread = 0;
    state.activeChat = id;
    state.view = 'chats';
    state.pane = 'chat';
    renderShell();
    mainPane.focus({ preventScroll: true });
    vibrate(8);
  }
  function handleAction(action) {
    if (!action) return;
    if (action === 'open-create') { openOverlay('create'); vibrate(8); }
    else if (action === 'open-search') { openOverlay('search'); vibrate(8); }
    else if (action === 'open-calls') { openCalls(activeChat() ? activeChat().name : 'Mira Kovář'); vibrate(8); }
    else if (action === 'edit-profile') { openOverlay('edit'); vibrate(8); }
    else if (action === 'share-profile') { showToast('Profile link copied (demo).'); vibrate(8); }
    else if (action === 'open-settings') { state.returnView = state.view === 'settings' ? 'you' : state.view; state.view = 'settings'; renderShell(); vibrate(8); }
    else if (action === 'view-back') { handleViewBack(); vibrate(8); }
    else if (action === 'clear-list-filter') {
      state.query = '';
      state.chatFilter = 'all';
      renderList(apiFor(listPane));
      focusListSearch();
      vibrate(8);
    }
  }

  /* ---------------- overlay infrastructure ---------------- */
  function sheetShell(title, bodyHtml, footHtml) {
    return '<div class="overlay" role="presentation">' +
      '<div class="overlay__scrim" data-overlay-close></div>' +
      '<div class="overlay__sheet-wrap"><section class="orbit-c-sheet" role="dialog" aria-modal="true" aria-labelledby="ov-title">' +
      '<span class="orbit-c-sheet__handle" aria-hidden="true"></span>' +
      '<header class="orbit-c-sheet__head"><h2 class="orbit-c-sheet__title" id="ov-title">' + esc(title) + '</h2>' +
      '<button class="orbit-c-icon-btn orbit-c-sheet__close" type="button" aria-label="Close" data-overlay-close>' + icon('close', 20) + '</button></header>' +
      '<div class="orbit-c-sheet__body"><div class="overlay-body">' + bodyHtml + '</div></div>' +
      (footHtml || '') +
      '</section></div></div>';
  }
  function tileHtml(action, iconName, label) {
    return '<button class="orbit-c-attachment__tile" type="button" data-create="' + action + '">' + icon(iconName, 24) + '<span>' + label + '</span></button>';
  }
  function createBody() {
    return '<p class="overlay-lead">Pick what to make. The chat actions add a card to the open conversation.</p>' +
      '<div class="orbit-c-attachment__tiles sheet-tiles-wrap">' +
      tileHtml('post', 'image', 'Post') + tileHtml('reel', 'reels', 'Reel') + tileHtml('story', 'camera', 'Story') +
      tileHtml('poll', 'poll', 'Poll') + tileHtml('voice', 'mic', 'Voice') + tileHtml('location', 'location', 'Location') +
      '</div>';
  }
  function attachmentBody() {
    return '<p class="overlay-lead">Share something with ' + esc(activeChat().name) + '.</p>' +
      '<div class="orbit-c-attachment__tiles sheet-tiles-wrap">' +
      tileHtml('photo', 'image', 'Photo') + tileHtml('camera', 'camera', 'Camera') + tileHtml('reel', 'reels', 'Reel') +
      tileHtml('poll', 'poll', 'Poll') + tileHtml('voice', 'mic', 'Voice') + tileHtml('location', 'location', 'Location') +
      tileHtml('doc', 'doc', 'Document') + tileHtml('contact', 'contact', 'Contact') +
      '</div>';
  }
  function searchData() {
    return [
      { section: 'People', items: [
        { title: 'Mira Kovář', subtitle: '@mira', leading: 'avatar', trailing: 'chevron', target: 'chat:mira' },
        { title: 'Tomáš Novák', subtitle: '@tomas', leading: 'avatar', trailing: 'follow', target: 'person:tomas' },
        { title: 'Klub čtenářů', subtitle: 'Group, 12 members', leading: 'icon', trailing: 'chevron', target: 'chat:klub' }
      ] },
      { section: 'Posts', items: [
        { title: 'Morning light on the lake', subtitle: 'Post by Mira, 128 likes', leading: 'photo', trailing: 'chevron', target: 'view:home' }
      ] },
      { section: 'Reels', items: [
        { title: 'Evening paddle, no filter', subtitle: 'Reel by Mira, 1,204 likes', leading: 'photo', trailing: 'chevron', target: 'view:reels' }
      ] }
    ];
  }
  function searchResultsHtml() {
    return searchData().map(function (group) {
      var rows = group.items.map(function (it) {
        var search = (group.section + ' ' + it.title + ' ' + it.subtitle).toLowerCase();
        var row = REG['list-row'].render({
          leading: it.leading, title: it.title, subtitle: it.subtitle, trailing: it.trailing, selected: false
        });
        return '<div class="search-result" data-search="' + esc(search) + '" data-target="' + esc(it.target) + '">' + row + '</div>';
      }).join('');
      return '<section class="search-group" data-search-section>' +
        '<p class="search-section">' + esc(group.section) + '</p>' + rows + '</section>';
    }).join('') +
      '<div class="search-empty" data-search-empty hidden><p class="search-empty__title">No results for “<span data-search-q></span>”</p><p class="search-empty__body">Try a different name, keyword or handle.</p></div>';
  }
  function searchBody() {
    return REG['search'].render({ value: '', placeholder: 'Search people, chats, posts and reels', state: 'default' }) +
      '<div class="search-results" data-search-results>' + searchResultsHtml() + '</div>';
  }
  function infoBody() {
    var chat = activeChat();
    var muteId = 'ov-info-mute';
    return '<div class="overlay-title-row">' + K.avatar({ name: chat.name, size: 'xl', tone: chat.tone || 1, online: !!chat.online }) +
      '<div class="overlay-title-row__who"><p class="overlay-title-row__name">' + esc(chat.name) + '</p>' +
      '<p class="overlay-title-row__meta">' + (chat.kind === 'group' ? 'Group, 12 members' : (chat.online ? 'Online' : 'Last seen recently')) + '</p></div></div>' +
      '<div class="orbit-c-sheet__options">' +
      '<label class="orbit-c-sheet__row" for="' + muteId + '"><span class="orbit-c-sheet__option-icon">' + icon('mute', 20) + '</span>' +
      '<span class="orbit-c-sheet__option-label">Mute notifications</span>' +
      '<input class="orbit-c-switch" id="' + muteId + '" type="checkbox" role="switch"' + (chat.muted ? ' checked' : '') + '></label>' +
      '<button class="orbit-c-sheet__row" type="button" data-info-action="search"><span class="orbit-c-sheet__option-icon">' + icon('search', 20) + '</span><span class="orbit-c-sheet__option-label">Search in chat</span><span class="orbit-c-sheet__chev">' + icon('chevron-right', 18) + '</span></button>' +
      '<button class="orbit-c-sheet__row" type="button" data-info-action="media"><span class="orbit-c-sheet__option-icon">' + icon('image', 20) + '</span><span class="orbit-c-sheet__option-label">Shared media</span><span class="orbit-c-sheet__chev">' + icon('chevron-right', 18) + '</span></button>' +
      '<button class="orbit-c-sheet__row is-danger" type="button" data-info-action="block"><span class="orbit-c-sheet__option-icon">' + icon('lock', 20) + '</span><span class="orbit-c-sheet__option-label">Block ' + esc(chat.name.split(' ')[0]) + '</span></button>' +
      '</div>';
  }
  function editBody() {
    return '<div class="orbit-c-field"><label class="orbit-c-field__label" for="ov-name">Name</label><div class="orbit-c-field__box">' +
      '<input class="orbit-c-field__input" id="ov-name" type="text" value="' + esc(profile.name) + '" maxlength="30" autocomplete="off"></div></div>' +
      '<div class="orbit-c-field"><label class="orbit-c-field__label" for="ov-handle">Handle</label><div class="orbit-c-field__box">' +
      '<input class="orbit-c-field__input" id="ov-handle" type="text" value="' + esc(profile.handle) + '" maxlength="20" autocomplete="off"></div></div>' +
      '<div class="orbit-c-field"><label class="orbit-c-field__label" for="ov-bio">Bio</label><div class="orbit-c-field__box">' +
      '<input class="orbit-c-field__input" id="ov-bio" type="text" value="' + esc(profile.bio) + '" maxlength="110" autocomplete="off"></div></div>';
  }
  function editFoot() {
    return '<footer class="orbit-c-sheet__foot"><button class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm" type="button" data-overlay-close>Cancel</button>' +
      '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-btn--sm" type="button" data-edit-save>Save profile</button></footer>';
  }
  function confirmBody() {
    return '<p class="overlay-lead">You’ll need to sign in again on this device. Drafts and saved posts stay on your account.</p>';
  }
  function confirmFoot() {
    return '<footer class="orbit-c-sheet__foot"><button class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm" type="button" data-overlay-close>Cancel</button>' +
      '<button class="orbit-c-btn orbit-c-btn--danger orbit-c-btn--sm" type="button" data-confirm-ok>Sign out</button></footer>';
  }

  function focusableIn(el) {
    return $$('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', el)
      .filter(function (n) { return n.offsetParent !== null || n === document.activeElement; });
  }
  function openOverlay(kind, payload) {
    payload = payload || {};
    if (overlayState.kind) closeOverlay(false);
    overlayState.kind = kind;
    overlayState.lastFocus = document.activeElement && document.activeElement.focus ? document.activeElement : null;
    var html = '';
    if (kind === 'create') html = sheetShell('Create', createBody());
    else if (kind === 'attachment') html = sheetShell('Share', attachmentBody());
    else if (kind === 'search') html = sheetShell('Search', searchBody());
    else if (kind === 'info') html = sheetShell('Chat info', infoBody());
    else if (kind === 'edit') html = sheetShell('Edit profile', editBody(), editFoot());
    else if (kind === 'confirm') html = sheetShell('Sign out of Orbit?', confirmBody(), confirmFoot());
    else if (kind === 'story') {
      html = '<div class="overlay--story" role="dialog" aria-modal="true" aria-label="Story viewer">' +
        '<div class="overlay--story__panel" data-story-slot></div></div>';
    } else if (kind === 'lightbox') {
      var isSaver = state.saver;
      var lbSrc = isSaver ? (payload.placeholder || '') : (payload.src || '');
      html = '<div class="overlay--lightbox" role="dialog" aria-modal="true" aria-label="Photo viewer">' +
        '<button class="lightbox__close" type="button" aria-label="Close photo" data-overlay-close>' + icon('close', 22) + '</button>' +
        '<img class="lightbox__img" src="' + esc(lbSrc) + '" alt="' + esc(payload.alt || 'Photo') + '" data-saver-skip>' +
        '<p class="lightbox__cap">' + esc(isSaver ? 'Photo hidden by data saver. Turn it off to load the full image.' : (payload.alt || 'Photo')) + '</p></div>';
    }
    overlayRoot.innerHTML = html;
    overlayRoot.setAttribute('data-kind', kind);
    pageMain.inert = true;
    siteBar.inert = true;
    rootEl.classList.add('overlay-open');

    var api = apiFor(overlayRoot);
    if (kind === 'search') {
      var input = overlayRoot.querySelector('.orbit-c-search__input');
      if (input) input.id = 'overlay-search-input';
      var sState = { value: '', placeholder: 'Search people, chats, posts and reels', state: 'default' };
      REG['search'].mount(overlayRoot, sState, api);
      filterSearch('');
    } else if (kind === 'story') {
      var slot = overlayRoot.querySelector('[data-story-slot]');
      var svState = { state: 'active', index: String(payload.index || '1'), paused: false, name: payload.name || 'Mira Kovář', time: payload.time || '3 h', caption: payload.caption || 'Golden hour, finally.' };
      slot.innerHTML = REG['story-viewer'].render(svState);
      REG['story-viewer'].mount(slot, svState, api);
      saverize(slot);
      var closeInside = slot.querySelector('.orbit-c-story__icon-btn');
      if (closeInside) closeInside.focus();
      return;
    }

    var focusTarget = null;
    if (kind === 'search') focusTarget = overlayRoot.querySelector('.orbit-c-search__input');
    else if (kind === 'edit') focusTarget = overlayRoot.querySelector('#ov-name');
    else if (kind === 'confirm') focusTarget = overlayRoot.querySelector('.orbit-c-sheet__close') || overlayRoot.querySelector('[data-overlay-close]');
    else focusTarget = overlayRoot.querySelector('.orbit-c-sheet__close') || overlayRoot.querySelector('[data-overlay-close]');
    if (focusTarget) focusTarget.focus();
    updateSaverNote();
  }
  function closeOverlay(restoreFocus) {
    if (!overlayState.kind) return;
    var kind = overlayState.kind;
    cleanup(overlayRoot);
    overlayRoot.innerHTML = '';
    overlayRoot.removeAttribute('data-kind');
    overlayState.kind = null;
    pageMain.inert = false;
    siteBar.inert = false;
    rootEl.classList.remove('overlay-open');
    var last = overlayState.lastFocus;
    overlayState.lastFocus = null;
    if (restoreFocus !== false && last && document.contains(last) && last.focus) {
      try { last.focus({ preventScroll: true }); } catch (e) { last.focus(); }
    }
  }
  function openStoryOverlay(trigger) {
    openOverlay('story', { index: '1', name: 'Mira Kovář', time: '3 h', caption: 'Golden hour, finally.' });
    if (trigger) overlayState.lastFocus = trigger;
  }
  function openLightbox(img) {
    if (!img) return;
    var alt = img.getAttribute('alt') || 'Photo';
    var orig = img.getAttribute('data-orig-src') || img.getAttribute('src') || '';
    openOverlay('lightbox', { src: orig, alt: alt, placeholder: img.getAttribute('src') || placeholderUri() });
  }

  /* ---------------- create / attach actions ---------------- */
  function ensureChatsView(id) {
    if (id) state.activeChat = id;
    state.view = 'chats';
    if (isMobile()) state.pane = 'chat';
    renderShell();
  }
  function handleCreateAction(action) {
    if (!action) return;
    vibrate(8);
    if (action === 'post') {
      closeOverlay(false);
      state.view = 'home'; state.pane = 'chat'; state.feedTab = 'for-you';
      renderShell();
      showToast('New post draft opened in Home.');
    } else if (action === 'reel') {
      closeOverlay(false);
      state.view = 'reels'; state.pane = 'chat';
      renderShell();
      showToast('Reel editor opened.');
    } else if (action === 'story') {
      closeOverlay(false);
      openStoryOverlay(null);
      showToast('Story preview opened.');
    } else if (action === 'poll') {
      closeOverlay(false);
      appendMessageToActive({ kind: 'poll', p: { question: 'Where should we go Saturday?', state: 'open', multiple: false } });
      showToast('Poll added to the chat.');
    } else if (action === 'location') {
      closeOverlay(false);
      appendMessageToActive({ kind: 'location', p: { place: 'Lakeside pier', address: 'Rybniční 12, Český Krumlov', variant: 'chat' } });
      showToast('Location added to the chat.');
    } else if (action === 'voice') {
      closeOverlay(false);
      ensureChatsView(activeChat().id);
      var chat = activeChat();
      if (chat.messages.length === 0) { showToast('Type a message first, then record a voice note.'); return; }
      startRecording();
    } else if (action === 'photo') {
      closeOverlay(false);
      appendMessageToActive({ kind: 'bubble', p: bubbleState({ direction: 'out', content: 'media', status: state.demo === 'offline' ? 'sending' : 'delivered', tail: 'last', text: 'From your gallery', time: nowTime() }) });
      showToast('Photo added to the chat.');
    } else if (action === 'camera') {
      closeOverlay(true);
      showToast('Camera capture is not part of this static showcase.');
    } else if (action === 'doc' || action === 'contact') {
      closeOverlay(true);
      showToast((action === 'doc' ? 'Document' : 'Contact') + ' picker is not part of this static showcase.');
    }
  }

  /* ---------------- search overlay ---------------- */
  function filterSearch(q) {
    q = (q || '').trim().toLowerCase();
    var results = overlayRoot.querySelector('[data-search-results]');
    if (!results) return;
    var visible = 0;
    $$('.search-result', results).forEach(function (el) {
      var hay = el.getAttribute('data-search') || '';
      var ok = !q || hay.indexOf(q) >= 0;
      el.hidden = !ok;
      if (ok) visible += 1;
    });
    $$('[data-search-section]', results).forEach(function (sec) {
      var any = $$('.search-result', sec).some(function (el) { return !el.hidden; });
      sec.hidden = !any;
    });
    var empty = results.querySelector('[data-search-empty]');
    if (empty) {
      empty.hidden = !(q && visible === 0);
      var qEl = empty.querySelector('[data-search-q]');
      if (qEl) qEl.textContent = q;
    }
  }
  function navigateSearchResult(el) {
    var target = el.getAttribute('data-target') || '';
    if (target.indexOf('chat:') === 0) {
      var id = target.slice(5);
      closeOverlay(false);
      stopRecording(true);
      state.activeChat = id;
      state.view = 'chats';
      state.pane = isMobile() ? 'chat' : 'list';
      var c = chats.filter(function (x) { return x.id === id; })[0];
      if (c) c.unread = 0;
      renderShell();
      mainPane.focus({ preventScroll: true });
      vibrate(8);
    } else if (target.indexOf('view:') === 0) {
      closeOverlay(false);
      state.view = target.slice(5);
      state.pane = 'chat';
      renderShell();
    } else {
      closeOverlay(true);
      showToast('That profile opens in the prototype.');
    }
  }
  function saveProfileEdits() {
    var name = $('#ov-name', overlayRoot);
    var handle = $('#ov-handle', overlayRoot);
    var bio = $('#ov-bio', overlayRoot);
    if (name && name.value.trim()) profile.name = name.value.trim();
    if (handle && handle.value.trim()) profile.handle = handle.value.trim().indexOf('@') === 0 ? handle.value.trim() : '@' + handle.value.trim();
    if (bio) profile.bio = bio.value.trim();
    closeOverlay(false);
    if (state.view === 'you') renderMain();
    showToast('Profile saved.');
    vibrate(8);
  }

  /* ---------------- event handlers ---------------- */
  function onRailOrDockClick(ev) {
    var t = ev.target;
    if (!(t instanceof Element)) return;
    if (t.closest('[data-action="create"]')) {
      openOverlay('create');
      vibrate(8);
    }
  }
  function onListClick(ev) {
    var t = ev.target;
    if (!(t instanceof Element)) return;
    var actionEl = t.closest('[data-action]');
    if (actionEl) { handleAction(actionEl.getAttribute('data-action')); return; }
    var retry = t.closest('.orbit-c-offline__retry');
    if (retry) { setDemo('live'); return; }
    var chip = t.closest('[data-chat-filter]');
    if (chip) {
      state.chatFilter = chip.getAttribute('data-chat-filter');
      $$('[data-chat-filter]', listPane).forEach(function (b) {
        var on = b === chip;
        b.classList.toggle('orbit-c-chip--selected', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      applyListFilterDom();
      vibrate(8);
      return;
    }
    var slot = t.closest('.chat-row-slot');
    if (slot) {
      selectChat(slot.getAttribute('data-chat-id'));
    }
  }
  function onListInput(ev) {
    var t = ev.target;
    if (t && t.matches && t.matches('.orbit-c-search__input')) {
      state.query = t.value || '';
      applyListFilterDom();
    }
  }
  function onMainClick(ev) {
    var t = ev.target;
    if (!(t instanceof Element)) return;
    var recBtn = t.closest('[data-rec]');
    if (recBtn) { handleRecAction(recBtn.getAttribute('data-rec')); return; }

    var actionEl = t.closest('[data-action]');
    if (actionEl) { handleAction(actionEl.getAttribute('data-action')); return; }

    var tb = t.closest('.orbit-c-chat-topbar__btn');
    if (tb) {
      var label = tb.getAttribute('aria-label') || '';
      if (label.indexOf('Back') === 0) {
        state.pane = 'list';
        shellFrame.setAttribute('data-pane', 'list');
        renderShell();
        var firstRow = listPane.querySelector('.orbit-c-chat-row');
        if (firstRow) firstRow.focus();
      } else if (label.indexOf('Chat info') === 0) {
        openOverlay('info');
      } else if (label.indexOf('Call') === 0) {
        openCalls(activeChat().name);
      }
      return;
    }
    if (t.closest('.orbit-c-offline__retry')) { setDemo('live'); return; }

    var ice = t.closest('[data-icebreaker]');
    if (ice) {
      var input = mainPane.querySelector('.orbit-c-composer__input');
      if (input && !input.disabled) {
        input.value = ice.getAttribute('data-icebreaker');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
        vibrate(8);
      }
      return;
    }
    var attachBtn = t.closest('.orbit-c-composer__icon');
    if (attachBtn && attachBtn.getAttribute('aria-label') === 'Add attachment') {
      openOverlay('attachment');
      vibrate(8);
      return;
    }
    var micBtn = t.closest('.orbit-c-composer__camera');
    if (micBtn) { if (!micBtn.disabled) startRecording(); return; }
    if (t.closest('.orbit-c-reel__chat')) {
      state.view = 'chats'; state.activeChat = 'mira'; state.pane = 'chat';
      renderShell();
      return;
    }
    var reelNav = t.closest('[data-reels]');
    if (reelNav) {
      var dir = reelNav.getAttribute('data-reels');
      state.reelIndex = (state.reelIndex + (dir === 'next' ? 1 : -1) + REELS.length) % REELS.length;
      renderMain();
      vibrate(8);
      return;
    }
    var callRow = t.closest('[data-call-row]');
    if (callRow) {
      state.callPeer = callRow.getAttribute('data-call-row');
      state.callState = 'active';
      renderMain();
      showToast('Call with ' + state.callPeer + ' started.');
      vibrate(8);
      return;
    }
    var ring = t.closest('.orbit-c-story-ring-btn');
    if (ring) {
      if (ring.getAttribute('data-state') === 'own') openOverlay('create');
      else openStoryOverlay(ring);
      vibrate(8);
      return;
    }
    var feedChip = t.closest('[data-feed-tab]');
    if (feedChip) {
      state.feedTab = feedChip.getAttribute('data-feed-tab');
      renderMain();
      vibrate(8);
      return;
    }
    var tile = t.closest('.orbit-c-gallery__tile');
    if (tile) {
      var img = tile.querySelector('img');
      if (img) openLightbox(img);
      vibrate(8);
      return;
    }
    var settingRow = t.closest('.orbit-c-settings-row');
    if (settingRow) {
      if (settingRow.querySelector('input.orbit-c-switch')) return;
      var text = settingRow.querySelector('.orbit-c-settings-row__label');
      var name = text ? text.textContent.trim() : '';
      if (name === 'Sign out') openOverlay('confirm');
      else if (name === 'Name' || name === 'Handle') openOverlay('edit');
      else showToast(name + ' is read-only in this showcase.');
      vibrate(8);
      return;
    }
  }
  function onMainChange(ev) {
    var t = ev.target;
    if (!(t instanceof Element)) return;
    if (t.matches('input[data-setting="saver"]')) {
      setSaver(t.checked, true);
      return;
    }
    if (t.matches('input[data-setting="read-receipts"]')) {
      showToast(t.checked ? 'Read receipts on.' : 'Read receipts off.');
      vibrate(8);
      return;
    }
    if (t.matches('.orbit-c-segmented input[type="radio"]')) {
      if (state.view === 'settings') {
        var choice = String(t.value || '').toLowerCase();
        applyTheme(choice === 'dark' ? 'dark' : choice === 'system' ? 'system' : 'light');
        renderMain();
        vibrate(8);
      } else if (state.view === 'you') {
        state.profileTab = t.value === 'Reels' ? 'Reels' : t.value === 'Saved' ? 'Saved' : 'Posts';
        renderProfileGallery(apiFor(mainPane));
        vibrate(8);
      }
    }
  }
  function onMainSend(ev) {
    var text = ev.detail && ev.detail.text ? String(ev.detail.text).trim() : '';
    if (!text) return;
    var chat = activeChat();
    var offline = state.demo === 'offline';
    appendMessageToActive({
      kind: 'bubble',
      p: bubbleState({
        direction: 'out', content: 'text', status: offline ? 'sending' : 'delivered',
        tail: 'last', text: text, time: nowTime()
      })
    });
    if (offline) showToast('Offline. Message queued until you reconnect.');
    else if (!chat.typing) showToast('Message sent.');
  }
  function onOverlayClick(ev) {
    var t = ev.target;
    if (!(t instanceof Element)) return;
    var kind = overlayState.kind;
    if (kind === 'story') {
      if (t.closest('[data-act="close"]')) { closeOverlay(true); return; }
      if (t.classList.contains('overlay--story')) { closeOverlay(true); return; }
      return;
    }
    if (t.closest('[data-overlay-close]')) { closeOverlay(true); return; }
    if (t.classList.contains('overlay__scrim')) { closeOverlay(true); return; }
    if (kind === 'lightbox') {
      if (t.classList.contains('overlay--lightbox')) closeOverlay(true);
      return;
    }
    if (kind === 'search') {
      var follow = t.closest('.orbit-c-list-row__follow');
      if (follow) {
        var on = follow.getAttribute('aria-pressed') === 'true';
        follow.setAttribute('aria-pressed', on ? 'false' : 'true');
        follow.classList.toggle('is-following', !on);
        follow.textContent = on ? 'Follow' : 'Following';
        vibrate(8);
        return;
      }
      var result = t.closest('.search-result');
      if (result) { navigateSearchResult(result); return; }
    }
    var createBtn = t.closest('[data-create]');
    if (createBtn) { handleCreateAction(createBtn.getAttribute('data-create')); return; }
    var infoBtn = t.closest('[data-info-action]');
    if (infoBtn) {
      var action = infoBtn.getAttribute('data-info-action');
      if (action === 'search') { closeOverlay(false); openOverlay('search'); }
      else if (action === 'media') { closeOverlay(false); state.view = 'you'; state.pane = 'chat'; renderShell(); showToast('Shared media lives in your gallery.'); }
      else if (action === 'block') { closeOverlay(true); showToast('Blocked in this demo only.'); }
      vibrate(8);
      return;
    }
    if (t.closest('[data-edit-save]')) { saveProfileEdits(); return; }
    if (t.closest('[data-confirm-ok]')) {
      closeOverlay(false);
      showToast('Signed out. This showcase stays signed in.');
      return;
    }
  }
  function onOverlayInput(ev) {
    var t = ev.target;
    if (t && t.matches && t.matches('.orbit-c-search__input')) filterSearch(t.value || '');
  }
  function onOverlayChange(ev) {
    var t = ev.target;
    if (t && t.id === 'ov-info-mute') {
      var chat = activeChat();
      chat.muted = !!t.checked;
      if (state.view === 'chats') renderList(apiFor(listPane));
      showToast(chat.muted ? 'Notifications muted for this chat.' : 'Notifications unmuted.');
      vibrate(8);
    }
  }
  function onDocKeydown(ev) {
    if (overlayState.kind) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeOverlay(true);
        return;
      }
      if (ev.key === 'Tab') {
        var container = overlayRoot.querySelector('.orbit-c-sheet, .overlay--story__panel, .overlay--lightbox');
        if (!container) return;
        var f = focusableIn(container);
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        var active = document.activeElement;
        if (ev.shiftKey && (active === first || !container.contains(active))) {
          ev.preventDefault(); last.focus();
        } else if (!ev.shiftKey && (active === last || !container.contains(active))) {
          ev.preventDefault(); first.focus();
        }
      }
    }
  }

  /* ---------------- init ---------------- */
  function init() {
    if (!K || !REG['chat-bubble']) return;
    hydrateIcons(document);
    applyTheme(state.themeChoice, true);
    rootEl.setAttribute('data-saver', state.saver ? 'true' : 'false');
    $('#saver-toggle').addEventListener('click', function () { setSaver(!state.saver, true); });
    $('#theme-toggle').addEventListener('click', toggleTheme);
    $('#demo-state').addEventListener('change', function (e) { setDemo(e.target.value); });
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onScheme = function () { if (state.themeChoice === 'system') { applyTheme('system', true); if (state.view === 'settings') renderMain(); } };
      if (mq.addEventListener) mq.addEventListener('change', onScheme);
      else if (mq.addListener) mq.addListener(onScheme);
    }

    railSlot.addEventListener('orbit:navigate', function (e) { handleNav(e.detail && e.detail.tab); });
    dockSlot.addEventListener('orbit:navigate', function (e) { handleNav(e.detail && e.detail.tab); });
    railSlot.addEventListener('click', onRailOrDockClick);
    dockSlot.addEventListener('click', onRailOrDockClick);

    listPane.addEventListener('click', onListClick);
    listPane.addEventListener('input', onListInput);
    mainPane.addEventListener('click', onMainClick);
    mainPane.addEventListener('change', onMainChange);
    mainPane.addEventListener('orbit:send', onMainSend);
    overlayRoot.addEventListener('click', onOverlayClick);
    overlayRoot.addEventListener('input', onOverlayInput);
    overlayRoot.addEventListener('change', onOverlayChange);
    document.addEventListener('keydown', onDocKeydown);

    $('#demo-state').value = state.demo;
    renderShell();
    if (state.saver) saverize(document);
    hydrateIcons(document);
    updateSaverNote();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
