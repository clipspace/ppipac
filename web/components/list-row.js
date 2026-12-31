(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'list-row', name: 'List row', group: 'Chat', order: 250,
    tags: ['new chat', 'search result', 'person', 'suggested', 'follow', 'row'],
    purpose: 'A general 64 px row for new-chat people lists, search results and suggestions. Leading slot accepts an avatar, a square photo or a tinted icon circle; trailing slot accepts a chevron, Follow button, unread badge or time.',
    controls: [
      { key: 'leading', label: 'Leading', type: 'select', options: ['avatar', 'photo', 'icon'], def: 'avatar' },
      { key: 'title', label: 'Title', type: 'text', def: 'Tomáš Novák', maxlength: 28 },
      { key: 'subtitle', label: 'Subtitle', type: 'text', def: '@tomas', maxlength: 40 },
      { key: 'trailing', label: 'Trailing', type: 'select', options: ['chevron', 'follow', 'badge', 'time'], def: 'follow' },
      { key: 'selected', label: 'Selected', type: 'toggle', def: false }
    ],
    attributes: [
      ['class="orbit-c-list-row"', 'div', 'Flex row, min-height 64 px, r16 hover and selected surfaces.'],
      ['class="orbit-c-list-row__main"', 'button', 'The tappable title/subtitle region; 48 px min hit height, aria-current when selected.'],
      ['class="orbit-c-list-row__follow"', 'button[aria-pressed]', 'Trailing Follow toggle; switches to "Following" with cobalt-tint fill.'],
      ['class="orbit-c-list-row__lead--photo|--icon"', 'modifier', 'Photo uses a 44 px r12 thumbnail; icon uses a 40 px tint circle with a 20 px glyph.']
    ],
    events: 'Main row click opens the person or chat; Follow toggles Follow / Following with aria-pressed and a light haptic tick. Selected rows use cobalt-tint.',
    tweak: 'Switch leading between avatar, photo and icon; switch trailing between chevron, follow, badge and time. Keep title and subtitle to one line each with ellipsis.',
    tokens: ['--surface-2', '--cobalt-tint', '--cobalt-tint-text', '--text-3', '--r-media', '--r-full', '--d2'],
    source: 'Pattern adapted from shadcn/ui and Radix Themes list rows (MIT) plus the Soft Signal New chat / Search recipes. Original markup.',
    compose: 'ListRow in :core:designsystem: Row with leading composable slot, Column(weight 1) title/subtitle, trailing slot; Modifier.clickable with Role.Button, min height 64.dp, selected containerColor cobaltTint; follow uses OutlinedButton/TextButton.',
    alternative: 'Web: this row (use <a> for navigation rows, <button> for actions); or Shoelace sl-item (MIT). Rust: Leptos/Yew row component with named slots.',
    render: function (p) {
      var lead = '';
      if (p.leading === 'photo') lead = '<span class="orbit-c-list-row__lead orbit-c-list-row__lead--photo">' + K.photo('sq-fjord.webp', 'Tomáš at the fjord') + '</span>';
      else if (p.leading === 'icon') lead = '<span class="orbit-c-list-row__lead orbit-c-list-row__lead--icon">' + K.icon('users', 20) + '</span>';
      else lead = '<span class="orbit-c-list-row__lead">' + K.avatar({ name: p.title || 'Tomáš Novák', size: 'md', tone: 2 }) + '</span>';
      var trail = '';
      if (p.trailing === 'follow') trail = '<button class="orbit-c-list-row__follow" type="button" aria-pressed="false">Follow</button>';
      else if (p.trailing === 'badge') trail = '<span class="orbit-c-badge orbit-c-badge--unread orbit-c-tnum" aria-label="4 unread">4</span>';
      else if (p.trailing === 'time') trail = '<span class="orbit-c-list-row__time orbit-c-tnum">14:32</span>';
      else trail = '<span class="orbit-c-list-row__chev" aria-hidden="true">' + K.icon('chevron-right', 18) + '</span>';
      var selected = !!p.selected;
      return '<div class="orbit-c-list-row' + (selected ? ' is-selected' : '') + '" data-trailing="' + p.trailing + '">' +
        '<button class="orbit-c-list-row__main" type="button"' + (selected ? ' aria-current="true"' : '') + '>' +
          lead +
          '<span class="orbit-c-list-row__text"><span class="orbit-c-list-row__title">' + K.esc(p.title || 'List item') + '</span>' +
          '<span class="orbit-c-list-row__sub">' + K.esc(p.subtitle || '') + '</span></span>' +
        '</button>' +
        trail +
        '</div>';
    },
    mount: function (root, p, api) {
      var main = root.querySelector('.orbit-c-list-row__main');
      var follow = root.querySelector('.orbit-c-list-row__follow');
      if (main) main.addEventListener('click', function () { api.vibrate(8); });
      if (follow) {
        follow.addEventListener('click', function () {
          var on = follow.getAttribute('aria-pressed') === 'true';
          follow.setAttribute('aria-pressed', on ? 'false' : 'true');
          follow.classList.toggle('is-following', !on);
          follow.textContent = on ? 'Follow' : 'Following';
          api.vibrate(8);
        });
      }
    }
  });
})();
