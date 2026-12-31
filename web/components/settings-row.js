(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var ICONS = { none: '', bell: 'bell', lock: 'lock', chat: 'chats', image: 'image', doc: 'doc', trash: 'trash', moon: 'moon', search: 'search' };
  R.items.push({
    id: 'settings-row', name: 'Settings row', group: 'Settings', order: 450,
    tags: ['settings', 'inset group', 'toggle', 'chevron', 'row', 'list'],
    purpose: 'One 56 px row inside a r20 inset group: 22 px icon, 15/500 label, optional value and a chevron or 44 x 26 toggle. Group title sits above in 13/600 text-3, sentence case. Hairline dividers inset 56 px when rows are stacked.',
    controls: [
      { key: 'label', label: 'Label', type: 'text', def: 'Read receipts', maxlength: 28 },
      { key: 'value', label: 'Value', type: 'text', def: 'On', maxlength: 18 },
      { key: 'type', label: 'Trailing', type: 'select', options: [{ value: 'toggle', label: 'Toggle' }, { value: 'chevron', label: 'Value + chevron' }, { value: 'value', label: 'Value only' }, { value: 'danger', label: 'Danger row' }], def: 'toggle' },
      { key: 'icon', label: 'Icon', type: 'select', options: ['none', 'bell', 'lock', 'chat', 'image', 'doc', 'trash', 'moon', 'search'], def: 'bell' },
      { key: 'on', label: 'Toggle on', type: 'toggle', def: true },
      { key: 'group', label: 'Group title', type: 'text', def: 'Privacy & security', maxlength: 28 }
    ],
    attributes: [
      ['class="orbit-c-inset"', 'div', 'r20 surface inset group with 8 px side gutters and hairline dividers inset 56 px via .orbit-c-settings-row + .orbit-c-settings-row::before.'],
      ['class="orbit-c-settings-row"', 'button | label', '56 px min height, 12 px gap, 22 px icon in text-2, label 15/500; whole row is the hit target.'],
      ['class="orbit-c-switch"', 'input[role=switch]', 'Toggle trailing when type=toggle; 44 x 26 px with 22 px thumb.'],
      ['class="orbit-c-settings-row__value"', 'span', 'Right-aligned 14 text-2 value, followed by an 18 px text-3 chevron for type=chevron.']
    ],
    events: 'Toggle rows use a native switch inside a label, so clicking anywhere on the row flips it and fires change. Chevron and danger rows are buttons with a light haptic tick. In the app, saving rows show a 16 px inline spinner and revert on error.',
    tweak: 'Change label, value, icon and trailing type; switch group title to rename the section. Add sibling rows inside the same .orbit-c-inset to get automatic inset dividers.',
    tokens: ['--surface', '--hairline', '--text-2', '--text-3', '--danger', '--cobalt', '--r-bubble', '--r-full', '--d2'],
    source: 'Pattern adapted from Shoelace <sl-details>-style grouped rows (MIT) and Radix Themes Switch/Separator (MIT) plus the Soft Signal settings recipe; Orbit inset group CSS original.',
    compose: 'SettingsRow in :feature:settings: Row(Modifier.heightIn(min = 56.dp).clickable) with leading Icon 22.dp tint text2, Text 15.sp weight 500 weight(1f), value Text 14.sp text2, trailing Switch(role = Role.Switch) or Icon ChevronRight; grouped in Surface(shape = RoundedCornerShape(20.dp)) with inset HorizontalDivider(startIndent = 56.dp).',
    alternative: 'Web: this inset group; wrap rows in <fieldset> when they are form controls, or Shoelace sl-switch. Rust: Leptos/Yew rows bound to a settings signal; server persistence via PATCH /me.',
    render: function (p) {
      var icon = ICONS[p.icon] || '';
      var iconHtml = icon ? '<span class="orbit-c-settings-row__icon" aria-hidden="true">' + K.icon(icon, 22) + '</span>' : '';
      var row;
      if (p.type === 'toggle') {
        var id = 'cat-settings-toggle';
        row = '<label class="orbit-c-settings-row" for="' + id + '">' + iconHtml +
          '<span class="orbit-c-settings-row__label">' + K.esc(p.label || 'Setting') + '</span>' +
          (p.value ? '<span class="orbit-c-settings-row__value">' + K.esc(p.value) + '</span>' : '') +
          '<input class="orbit-c-switch" id="' + id + '" type="checkbox" role="switch"' + (p.on ? ' checked' : '') + '></label>';
      } else if (p.type === 'danger') {
        row = '<button class="orbit-c-settings-row orbit-c-settings-row--danger" type="button">' + iconHtml +
          '<span class="orbit-c-settings-row__label">' + K.esc(p.label || 'Danger action') + '</span>' +
          '<span class="orbit-c-settings-row__chev" aria-hidden="true">' + K.icon('chevron-right', 18) + '</span></button>';
      } else {
        row = '<button class="orbit-c-settings-row" type="button">' + iconHtml +
          '<span class="orbit-c-settings-row__label">' + K.esc(p.label || 'Setting') + '</span>' +
          (p.value ? '<span class="orbit-c-settings-row__value">' + K.esc(p.value) + '</span>' : '') +
          (p.type === 'chevron' ? '<span class="orbit-c-settings-row__chev" aria-hidden="true">' + K.icon('chevron-right', 18) + '</span>' : '') + '</button>';
      }
      return '<div class="orbit-c-inset-group">' +
        (p.group ? '<p class="orbit-c-inset-group__title">' + K.esc(p.group) + '</p>' : '') +
        '<div class="orbit-c-inset">' + row + '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var toggle = root.querySelector('input.orbit-c-switch');
      if (toggle) toggle.addEventListener('change', function () { api.vibrate(8); });
      Array.prototype.forEach.call(root.querySelectorAll('button.orbit-c-settings-row'), function (b) {
        b.addEventListener('click', function () { api.vibrate(8); api.toast(b.querySelector('.orbit-c-settings-row__label').textContent + ' pressed'); });
      });
    }
  });
})();
