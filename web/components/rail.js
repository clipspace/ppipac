(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var ITEMS = [
    { key: 'home', label: 'Home', icon: 'home' },
    { key: 'chats', label: 'Chats', icon: 'chats', badge: true },
    { key: 'create', label: 'Create', create: true },
    { key: 'reels', label: 'Reels', icon: 'reels' },
    { key: 'you', label: 'You', avatar: true }
  ];
  function badgeText(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || s === '0') return '';
    var n = Number(s);
    return isFinite(n) && n > 99 ? '99+' : s;
  }
  function itemInner(item, active, unread) {
    if (item.create) {
      return '<span class="orbit-c-rail__tile orbit-c-rail__tile--create" data-icon-wrap>' + K.icon('plus', 24) + '</span><span class="orbit-c-rail__label">Create</span>';
    }
    if (item.avatar) {
      return '<span class="orbit-c-rail__tile" data-icon-wrap>' + K.avatar({ name: 'You', size: 'xs', tone: 1, initials: 'Y' }) + '</span><span class="orbit-c-rail__label">You</span>';
    }
    var badge = item.badge ? badgeText(unread) : '';
    return '<span class="orbit-c-rail__tile" data-icon-wrap>' + K.icon(item.icon, 24, active ? 'orbit-c-icon--fill' : '') +
      (badge ? '<span class="orbit-c-rail__badge orbit-c-tnum" aria-label="' + K.esc(badge) + ' unread">' + K.esc(badge) + '</span>' : '') +
      '</span><span class="orbit-c-rail__label">' + item.label + '</span>';
  }
  R.items.push({
    id: 'rail', name: 'Nav rail', group: 'Navigation', order: 430,
    tags: ['navigation', 'rail', 'desktop', 'sidebar', 'settings', 'unread'],
    purpose: 'The 80 px desktop/tablet rail: Home, Chats, Create, Reels, You with Settings pinned at the bottom. The active item gets a cobalt-tint r16 tile behind a filled glyph and a 12/600 cobalt label.',
    controls: [
      { key: 'active', label: 'Active item', type: 'select', options: [{ value: 'home', label: 'Home' }, { value: 'chats', label: 'Chats' }, { value: 'reels', label: 'Reels' }, { value: 'you', label: 'You' }, { value: 'settings', label: 'Settings' }], def: 'chats' },
      { key: 'unread', label: 'Unread total', type: 'text', def: '3', maxlength: 4 }
    ],
    attributes: [
      ['class="orbit-c-rail"', 'nav', '80 px wide, 8 px side padding, 12 px top padding, hairline right edge in the shell.'],
      ['class="orbit-c-rail__item is-active"', 'button[aria-current="page"]', 'Active item: 48 x 48 px cobalt-tint r16 tile behind a filled glyph, cobalt 12/600 label.'],
      ['class="orbit-c-rail__tile--create"', 'span', '48 px cobalt circle with a white plus for Create; 44 px+ hit target.'],
      ['class="orbit-c-rail__badge"', 'span', 'Unread total on Chats capped at 9+ (rows show exact counts up to 99+); labelled for screen readers.']
    ],
    events: 'Clicking an item switches active state, updates aria-current, swaps its glyph to filled and fires a light haptic tick. Create opens the Create sheet; Settings is pinned at the bottom via flex spacer.',
    tweak: 'Change active item or unread total. Add items to ITEMS; keep tiles 48 px and labels 12 px. Hide the rail below 600 px and swap to the floating dock.',
    tokens: ['--surface', '--surface-2', '--cobalt-tint', '--cobalt-tint-text', '--cobalt', '--hairline', '--r-media', '--r-full', '--d2'],
    source: 'Orbit navigation rail recipe from the Soft Signal spec. Rail semantics pattern compared with Shoelace sl-tab-group vertical (MIT) and Material 3 NavigationRail; CSS custom.',
    compose: 'NavigationRail in :core:designsystem: NavigationRail(containerColor = surface, header = {}) with NavigationRailItem(icon = filled when selected, label = Text 12.sp, colors = cobaltText / text3, indicatorColor = cobaltTint shape RoundedCornerShape(16.dp)), Settings item in a Column with Spacer(weight 1f).',
    alternative: 'Web: this <nav class="orbit-c-rail">, or Shoelace sl-tab-group orientation="vertical". Rust: Leptos/Yew rail component with route-driven active class.',
    render: function (p) {
      var active = p.active || 'chats';
      function item(item) {
        var on = item.key === active;
        return '<button type="button" class="orbit-c-rail__item' + (on ? ' is-active' : '') + (item.create ? ' orbit-c-rail__item--create' : '') + '" data-rail="' + item.key + '"' +
          (item.create ? ' data-action="create"' : '') + ' aria-label="' + (item.key === 'chats' && badgeText(p.unread) ? 'Chats, ' + badgeText(p.unread) + ' unread' : item.label) + '"' +
          (on ? ' aria-current="page"' : '') + '>' + itemInner(item, on, p.unread) + '</button>';
      }
      var top = ITEMS.map(item).join('');
      var settings = item({ key: 'settings', label: 'Settings', icon: 'settings' });
      return '<nav class="orbit-c-rail" aria-label="Primary" data-active="' + active + '">' +
        top + '<span class="orbit-c-rail__spacer" aria-hidden="true"></span>' + settings + '</nav>';
    },
    mount: function (root, p, api) {
      var rail = root.querySelector('.orbit-c-rail');
      if (!rail) return;
      var buttons = Array.prototype.slice.call(rail.querySelectorAll('.orbit-c-rail__item'));
      var allItems = ITEMS.concat([{ key: 'settings', label: 'Settings', icon: 'settings' }]);
      rail.addEventListener('click', function (ev) {
        var btn = ev.target.closest('.orbit-c-rail__item');
        if (!btn) return;
        api.vibrate(8);
        if (btn.getAttribute('data-action') === 'create') return;
        var key = btn.getAttribute('data-rail');
        buttons.forEach(function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
          var item = allItems.filter(function (it) { return it.key === b.getAttribute('data-rail'); })[0];
          var wrap = b.querySelector('[data-icon-wrap]');
          if (item && item.icon && wrap) {
            var badge = wrap.querySelector('.orbit-c-rail__badge');
            wrap.innerHTML = K.icon(item.icon, 24, on ? 'orbit-c-icon--fill' : '') + (badge ? badge.outerHTML : '');
          }
        });
        rail.setAttribute('data-active', key);
        rail.dispatchEvent(new CustomEvent('orbit:navigate', { bubbles: true, detail: { tab: key } }));
      });
    }
  });
})();
