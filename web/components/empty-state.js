(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PRESETS = {
    chats: { icon: 'chats', title: 'No conversations yet', body: 'Start a chat with someone you know or find people on Orbit.', action: 'Start a chat', link: 'Find people' },
    feed: { icon: 'grid', title: 'Your feed is quiet', body: 'Follow people or share your first post.', action: 'Find people', link: '' },
    saved: { icon: 'bookmark', title: 'Nothing saved yet', body: 'Save posts and reels to find them here later.', action: 'Browse reels', link: '' },
    search: { icon: 'search', title: 'No results for \u201Clake\u201D', body: 'Try a different name, keyword or handle.', action: 'Clear search', link: '' }
  };
  R.items.push({
    id: 'empty-state', name: 'Empty state', group: 'Feedback', order: 390,
    tags: ['empty', 'no results', 'zero', 'invitation', 'chats', 'feed', 'saved'],
    purpose: 'An invitation instead of a dead end: 72 px cobalt-tint medallion with a 28 px line glyph, 17 px title, 14 px body capped at 34 characters per line, one primary action and an optional text link.',
    controls: [
      { key: 'preset', label: 'Scenario', type: 'select', options: [{ value: 'chats', label: 'No chats' }, { value: 'feed', label: 'Quiet feed' }, { value: 'saved', label: 'Nothing saved' }, { value: 'search', label: 'No search results' }], def: 'chats' }
    ],
    attributes: [
      ['class="orbit-c-empty"', 'section', 'Centered column capped at 320 px; 72 px cobalt-tint circle with a 28 px glyph.'],
      ['class="orbit-c-empty__title"', 'h3', '17/24 600 title; body 14/20 in text-2 with max-width 34ch.'],
      ['class="orbit-c-empty__action"', 'button.orbit-c-btn--primary', 'Exactly one primary action; optional text link below for a secondary path.'],
      ['data-preset', 'chats | feed | saved | search', 'Matches the screen copy in the Soft Signal spec.']
    ],
    events: 'Primary action and text link fire their intent and a light haptic tick (a toast confirms in this preview). Empty states never auto-dismiss and stay keyboard reachable.',
    tweak: 'Switch scenario or replace title/body/action copy. Keep the title an invitation, the body one sentence and the button a verb matching the action.',
    tokens: ['--cobalt-tint', '--cobalt-tint-text', '--cobalt', '--on-cobalt', '--text-2', '--r-full', '--r-btn'],
    source: 'Orbit empty-state recipe from the Soft Signal spec. Anatomy compared with shadcn/ui Empty patterns and Radix Themes (MIT); copy follows the Orbit voice rules.',
    compose: 'EmptyState in :core:designsystem: Column(horizontalAlignment = CenterHorizontally, modifier = Modifier.padding(24.dp).widthIn(max = 320.dp)) with Box(72.dp, CircleShape, cobaltTint) Icon 28.dp, titleSmall, body, Button primary and optional TextButton link.',
    alternative: 'Web: this section; drop in any illustration or Shoelace sl-icon. Rust: Leptos/Yew component with presets; server-rendered empty states work without JS.',
    render: function (p) {
      var preset = PRESETS[p.preset] || PRESETS.chats;
      return '<section class="orbit-c-empty" data-preset="' + p.preset + '" aria-label="' + K.esc(preset.title) + '">' +
        '<span class="orbit-c-empty__art" aria-hidden="true">' + K.icon(preset.icon, 28) + '</span>' +
        '<h3 class="orbit-c-empty__title">' + K.esc(preset.title) + '</h3>' +
        '<p class="orbit-c-empty__body">' + K.esc(preset.body) + '</p>' +
        '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-empty__action" type="button">' + K.esc(preset.action) + '</button>' +
        (preset.link ? '<button class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm orbit-c-empty__link" type="button">' + K.esc(preset.link) + '</button>' : '') +
        '</section>';
    },
    mount: function (root, p, api) {
      var preset = PRESETS[p.preset] || PRESETS.chats;
      Array.prototype.forEach.call(root.querySelectorAll('.orbit-c-empty button'), function (b) {
        b.addEventListener('click', function () {
          api.vibrate(8);
          api.toast(b.textContent.trim() + ' pressed');
        });
      });
    }
  });
})();
