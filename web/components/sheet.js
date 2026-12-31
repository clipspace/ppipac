(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });

  function filtersBody() {
    var opts = [
      { icon: 'chats', label: 'Unread only', sub: 'Hide chats you have already read', on: true },
      { icon: 'users', label: 'Groups', sub: 'Only group conversations', on: false },
      { icon: 'pin', label: 'Pinned', sub: 'Keep pinned chats at the top', on: true }
    ];
    return '<div class="orbit-c-sheet__options">' + opts.map(function (o, i) {
      return '<button class="orbit-c-sheet__option' + (o.on ? ' is-selected' : '') + '" type="button" aria-pressed="' + (o.on ? 'true' : 'false') + '" data-option="' + i + '">' +
        '<span class="orbit-c-sheet__option-icon">' + K.icon(o.icon, 20) + '</span>' +
        '<span class="orbit-c-sheet__option-text"><span class="orbit-c-sheet__option-label">' + o.label + '</span><span class="orbit-c-sheet__option-sub">' + o.sub + '</span></span>' +
        '<span class="orbit-c-sheet__option-check" aria-hidden="true">' + K.icon('check', 16) + '</span>' +
        '</button>';
    }).join('') + '</div>';
  }
  function shareBody() {
    var people = [{ n: 'Mira Kovář', t: 1, on: true }, { n: 'Tomáš Novák', t: 2, on: false }, { n: 'Anna Dvořáková', t: 3, on: false }];
    return '<div class="orbit-c-sheet__people">' + people.map(function (u, i) {
      return '<button class="orbit-c-sheet__person' + (u.on ? ' is-selected' : '') + '" type="button" aria-pressed="' + (u.on ? 'true' : 'false') + '" data-option="' + i + '">' +
        K.avatar({ name: u.n, size: 'md', tone: u.t }) +
        '<span class="orbit-c-sheet__option-label">' + u.n + '</span>' +
        '<span class="orbit-c-sheet__option-check" aria-hidden="true">' + K.icon('check', 16) + '</span>' +
        '</button>';
    }).join('') +
      '<button class="orbit-c-sheet__person" type="button" data-option="copy">' +
        '<span class="orbit-c-sheet__option-icon">' + K.icon('doc', 20) + '</span><span class="orbit-c-sheet__option-label">Copy link</span>' +
        '<span class="orbit-c-sheet__option-check" aria-hidden="true">' + K.icon('check', 16) + '</span></button>' +
      '</div>';
  }
  function infoBody() {
    var rows = [
      { icon: 'mute', label: 'Mute notifications' },
      { icon: 'search', label: 'Search in chat' },
      { icon: 'image', label: 'Shared media' },
      { icon: 'trash', label: 'Delete chat', danger: true }
    ];
    return '<div class="orbit-c-sheet__options">' + rows.map(function (r, i) {
      return '<button class="orbit-c-sheet__row' + (r.danger ? ' is-danger' : '') + '" type="button" data-option="' + i + '">' +
        '<span class="orbit-c-sheet__option-icon">' + K.icon(r.icon, 20) + '</span><span class="orbit-c-sheet__option-label">' + r.label + '</span>' +
        (r.danger ? '' : '<span class="orbit-c-sheet__chev" aria-hidden="true">' + K.icon('chevron-right', 18) + '</span>') +
        '</button>';
    }).join('') + '</div>';
  }

  R.items.push({
    id: 'sheet', name: 'Bottom sheet', group: 'Overlays', order: 350,
    tags: ['sheet', 'filter', 'share', 'info', 'detent', 'scrim', 'modal'],
    purpose: 'A r28 bottom sheet with a drag handle, scrim, detent control (.45 or .92) and three content recipes: chat filters, share targets and chat info actions. Focus moves to the close button on open and back to the trigger on dismiss.',
    controls: [
      { key: 'title', label: 'Title', type: 'text', def: 'Filter chats', maxlength: 24 },
      { key: 'content', label: 'Content', type: 'select', options: [{ value: 'filters', label: 'Filters' }, { value: 'share', label: 'Share' }, { value: 'info', label: 'Chat info' }], def: 'filters' },
      { key: 'detent', label: 'Detent', type: 'select', options: [{ value: '45', label: '45% (peek)' }, { value: '92', label: '92% (tall)' }], def: '45' }
    ],
    attributes: [
      ['class="orbit-c-sheet"', 'role="dialog" aria-modal="true"', 'r28 top corners, --surface fill, e2 shadow, handle 40 x 4 px; focusable content inside.'],
      ['data-detent', '45 | 92', 'Peek or tall sheet height; in the preview the sheet stretches inside a 400 px stage.'],
      ['class="orbit-c-sheet-scrim"', 'div[data-close]', 'Scrim tracks the sheet; clicking it or pressing Escape dismisses and reveals the reopen trigger.'],
      ['class="orbit-c-sheet__option is-selected"', 'button[aria-pressed]', 'Selected row gets cobalt-tint fill and a cobalt check; check glyph keeps selection visible without colour.']
    ],
    events: 'Close button, scrim click and Escape dismiss the sheet and move focus to the "Open sheet" trigger; reopening returns focus to the close button. Option rows toggle selection; footer Reset clears and Apply confirms with a haptic tick.',
    tweak: 'Rename the title and pick content filters, share or info; switch detent 45 to 92 for tall forms. Add rows in the body functions; keep actions in the footer and one primary button.',
    tokens: ['--surface', '--surface-2', '--cobalt-tint', '--cobalt', '--e2', '--r-sheet', '--scrim', '--d4', '--spring-soft'],
    source: 'Pattern adapted from Vaul (MIT, https://github.com/emilkowalski/vaul) for detents/drag-handle and Radix Dialog (MIT, https://www.radix-ui.com/primitives) for focus return; Orbit styling and content recipes are original.',
    compose: 'OrbitSheet in :core:designsystem: ModalBottomSheet(shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp), sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = detent == 0.92f)) with scrim, drag handle and focus requester for close; back press dismisses.',
    alternative: 'Web: this stage + <dialog> or Vaul/Shoelace sl-drawer (MIT). Rust: Leptos/Yew using <dialog> with showModal() and CSS translate transitions.',
    render: function (p) {
      var content = p.content;
      var body = content === 'share' ? shareBody() : (content === 'info' ? infoBody() : filtersBody());
      var foot = '';
      if (content === 'filters') foot = '<footer class="orbit-c-sheet__foot"><button class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm" type="button" data-act="reset">Reset</button><button class="orbit-c-btn orbit-c-btn--primary orbit-c-btn--sm" type="button" data-act="apply">Apply filters</button></footer>';
      else if (content === 'share') foot = '<footer class="orbit-c-sheet__foot"><button class="orbit-c-btn orbit-c-btn--secondary orbit-c-btn--sm" type="button" data-act="cancel">Cancel</button><button class="orbit-c-btn orbit-c-btn--primary orbit-c-btn--sm" type="button" data-act="apply">Share</button></footer>';
      return '<div class="orbit-c-stage orbit-c-stage--sheet orbit-c-sheet-stage" data-detent="' + p.detent + '" data-content="' + content + '">' +
        '<div class="orbit-c-sheet-scrim" data-close></div>' +
        '<section class="orbit-c-sheet" role="dialog" aria-modal="true" aria-labelledby="cat-sheet-title" data-detent="' + p.detent + '">' +
          '<span class="orbit-c-sheet__handle" aria-hidden="true"></span>' +
          '<header class="orbit-c-sheet__head"><h3 class="orbit-c-sheet__title" id="cat-sheet-title">' + K.esc(p.title || 'Sheet') + '</h3>' +
            '<button class="orbit-c-icon-btn orbit-c-sheet__close" type="button" aria-label="Close sheet" data-close>' + K.icon('close', 20) + '</button></header>' +
          '<div class="orbit-c-sheet__body" aria-live="polite">' + body + '</div>' + foot +
        '</section>' +
        '<button class="orbit-c-btn orbit-c-btn--secondary orbit-c-stage__reopen" type="button" data-open hidden>Open sheet</button>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var stage = root.querySelector('.orbit-c-sheet-stage');
      var sheet = root.querySelector('.orbit-c-sheet');
      var scrim = root.querySelector('.orbit-c-sheet-scrim');
      var openBtn = root.querySelector('[data-open]');
      var closeBtn = root.querySelector('.orbit-c-sheet__close');
      if (!stage || !sheet) return;
      function close(returnFocus) {
        sheet.hidden = true;
        if (scrim) scrim.hidden = true;
        if (openBtn) { openBtn.hidden = false; if (returnFocus) openBtn.focus(); }
        stage.classList.add('is-closed');
      }
      function open() {
        sheet.hidden = false;
        if (scrim) scrim.hidden = false;
        if (openBtn) openBtn.hidden = true;
        stage.classList.remove('is-closed');
        if (closeBtn) closeBtn.focus();
      }
      if (openBtn) openBtn.addEventListener('click', function () { open(); api.vibrate(8); });
      Array.prototype.forEach.call(root.querySelectorAll('.orbit-c-sheet [data-close]'), function (b) {
        b.addEventListener('click', function () { close(true); api.vibrate(8); });
      });
      if (scrim) scrim.addEventListener('click', function () { close(true); api.vibrate(8); });
      stage.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !sheet.hidden) { ev.stopPropagation(); close(true); }
      });
      var options = Array.prototype.slice.call(sheet.querySelectorAll('[data-option]'));
      options.forEach(function (opt) {
        opt.addEventListener('click', function () {
          if (opt.classList.contains('orbit-c-sheet__person')) {
            var on = opt.getAttribute('aria-pressed') === 'true';
            opt.setAttribute('aria-pressed', on ? 'false' : 'true');
            opt.classList.toggle('is-selected', !on);
          } else if (opt.classList.contains('orbit-c-sheet__option')) {
            var sel = opt.getAttribute('aria-pressed') === 'true';
            opt.setAttribute('aria-pressed', sel ? 'false' : 'true');
            opt.classList.toggle('is-selected', !sel);
          }
          api.vibrate(8);
        });
      });
      var reset = sheet.querySelector('[data-act="reset"]');
      if (reset) reset.addEventListener('click', function () {
        Array.prototype.forEach.call(sheet.querySelectorAll('.orbit-c-sheet__option'), function (o) {
          o.classList.remove('is-selected'); o.setAttribute('aria-pressed', 'false');
        });
        api.vibrate(8);
      });
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-act="apply"], [data-act="cancel"]'), function (b) {
        b.addEventListener('click', function () {
          close(true);
          api.vibrate(8);
          api.toast(b.getAttribute('data-act') === 'apply' ? 'Sheet applied' : 'Sheet closed');
        });
      });
    }
  });
})();
