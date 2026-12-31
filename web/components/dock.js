(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var TABS = [
    { key: 'home', label: 'Home', icon: 'home' },
    { key: 'chats', label: 'Chats', icon: 'chats', badge: true },
    { key: 'create', label: 'Create', create: true },
    { key: 'reels', label: 'Reels', icon: 'reels' },
    { key: 'you', label: 'You', avatar: true }
  ];
  var INDEX = { home: 0, chats: 1, reels: 3, you: 4 };

  function badgeText(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || s === '0') return '';
    var n = Number(s);
    if (isFinite(n) && n > 99) return '99+';
    return s;
  }

  function tabInner(tab, active, unread) {
    if (tab.create) {
      return '<span class="orbit-c-dock__create" aria-hidden="true">' + K.icon('plus', 24) + '</span><span class="orbit-c-sr">Create</span>';
    }
    if (tab.avatar) {
      return '<span class="orbit-c-dock__icon-wrap" data-icon-wrap>' + K.avatar({ name: 'You', size: 'xs', tone: 1, initials: 'Y' }) + '</span><span class="orbit-c-dock__label">' + tab.label + '</span>';
    }
    var badge = tab.badge ? badgeText(unread) : '';
    return '<span class="orbit-c-dock__icon-wrap" data-icon-wrap>' + K.icon(tab.icon, 22, active ? 'orbit-c-icon--fill' : '') +
      (badge ? '<span class="orbit-c-dock__badge orbit-c-tnum" aria-label="' + K.esc(badge) + ' unread">' + K.esc(badge) + '</span>' : '') +
      '</span><span class="orbit-c-dock__label">' + tab.label + '</span>';
  }

  R.items.push({
    id: 'dock', name: 'Nav dock', group: 'Navigation', order: 420,
    tags: ['navigation', 'dock', 'tabs', 'glass', 'unread', 'mobile'],
    purpose: 'The compact floating glass dock: 56 px tall, r28, five destinations with Create as a 48 px cobalt circle in the middle, a sliding cobalt-tint pill under the active tab and an unread badge capped at 9+ on Chats.',
    controls: [
      { key: 'active', label: 'Active tab', type: 'select', options: [{ value: 'home', label: 'Home' }, { value: 'chats', label: 'Chats' }, { value: 'reels', label: 'Reels' }, { value: 'you', label: 'You' }], def: 'home' },
      { key: 'unread', label: 'Unread total', type: 'text', def: '3', maxlength: 4 }
    ],
    attributes: [
      ['class="orbit-c-dock"', 'nav', '56 px glass capsule r28 on --glass with 24 px blur, hairline border and e1; falls back to 96% solid without backdrop-filter.'],
      ['class="orbit-c-dock__indicator"', 'span', 'Cobalt-tint pill that slides between tab columns in 220 ms spring-snappy; driven by --dock-index.'],
      ['class="orbit-c-dock__item is-active"', 'button[aria-current="page"]', 'Active tab shows a filled glyph and cobalt 12/600 label; inactive tabs are outline glyphs in text-3.'],
      ['class="orbit-c-dock__create"', 'span', '48 px cobalt circle with a white plus; a 44 px+ hit button in the middle column, never a tab.'],
      ['class="orbit-c-dock__badge"', 'span', 'Unread total on Chats, capped at 9+ across tabs and 99+ for counts; includes an aria-label.']
    ],
    events: 'Clicking Home, Chats, Reels or You moves the pill, updates aria-current, swaps the glyph to filled and fires a light haptic tick. Create presses to open the Create sheet (vibrates here). Keyboard Tab and Enter work as native buttons.',
    tweak: 'Change active tab or unread total. For a different tab count update INDEX and --dock-index mapping; keep the Create button outside the indicator cycle. Swap the glass fill with --glass / --glass-solid.',
    tokens: ['--glass', '--glass-solid', '--glass-border', '--cobalt', '--cobalt-tint', '--e1', '--r-sheet', '--d3', '--spring-snappy'],
    source: 'Orbit dock recipe from the Soft Signal spec. Floating pill-tab pattern compared with Radix Navigation Menu (MIT) and Vaul/Emil Kowalski dock notes; custom glass capsule and icon swap.',
    compose: 'OrbitDock in :core:designsystem: Box(Modifier.padding(12.dp).height(56.dp).clip(RoundedCornerShape(28.dp)).background(glass).border(1.dp, glassBorder, shape)) with Row of 5 items, animateDpAsState indicator offset, NavigationBarItem semantics; shown only in compact width.',
    alternative: 'Web: this nav + CSS glass fallback, or Shoelace sl-tab-group restyled. Rust: Leptos/Yew component bound to the current route; CSS handles the pill.',
    render: function (p) {
      var active = INDEX[p.active] !== undefined ? p.active : 'home';
      var unread = p.unread;
      var items = TABS.map(function (tab) {
        var isActive = tab.key === active;
        var cls = 'orbit-c-dock__item' + (tab.create ? ' orbit-c-dock__item--create' : '') + (isActive ? ' is-active' : '');
        var attrs = 'type="button" class="' + cls + '" data-tab="' + tab.key + '" aria-label="' + (tab.key === 'chats' && badgeText(unread) ? 'Chats, ' + badgeText(unread) + ' unread' : tab.label) + '"' +
          (isActive ? ' aria-current="page"' : '') + (tab.create ? ' data-action="create"' : '');
        return '<button ' + attrs + '>' + tabInner(tab, isActive, unread) + '</button>';
      }).join('');
      return '<div class="orbit-c-dock-wrap"><nav class="orbit-c-dock" aria-label="Primary" data-active="' + active + '" style="--dock-index: ' + INDEX[active] + '">' +
        '<span class="orbit-c-dock__indicator" aria-hidden="true"></span>' + items + '</nav></div>';
    },
    mount: function (root, p, api) {
      var dock = root.querySelector('.orbit-c-dock');
      if (!dock) return;
      var buttons = Array.prototype.slice.call(dock.querySelectorAll('.orbit-c-dock__item'));
      dock.addEventListener('click', function (ev) {
        var btn = ev.target.closest('.orbit-c-dock__item');
        if (!btn) return;
        api.vibrate(8);
        if (btn.getAttribute('data-action') === 'create') {
          btn.classList.remove('is-pressed');
          void btn.offsetWidth;
          btn.classList.add('is-pressed');
          return;
        }
        var key = btn.getAttribute('data-tab');
        if (INDEX[key] === undefined) return;
        buttons.forEach(function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
          var wrap = b.querySelector('[data-icon-wrap]');
          if (wrap) {
            var tab = TABS.filter(function (t) { return t.key === b.getAttribute('data-tab'); })[0];
            if (tab && tab.icon) {
              var badge = wrap.querySelector('.orbit-c-dock__badge');
              wrap.innerHTML = K.icon(tab.icon, 22, on ? 'orbit-c-icon--fill' : '') + (badge ? badge.outerHTML : '');
            }
          }
        });
        dock.setAttribute('data-active', key);
        dock.style.setProperty('--dock-index', String(INDEX[key]));
        dock.dispatchEvent(new CustomEvent('orbit:navigate', { bubbles: true, detail: { tab: key } }));
      });
    }
  });
})();
