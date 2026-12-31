(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'badge', name: 'Badge', group: 'Identity', order: 130,
    tags: ['unread', 'count', 'dot', 'info', 'pill', '99+'],
    purpose: 'Unread counters, presence dots and compact info labels. Unread badges cap at 99+ and always pair the number with an accessible label; the dot variant carries a visually hidden word so colour is never the only cue.',
    controls: [
      { key: 'variant', label: 'Variant', type: 'select', options: ['unread', 'info', 'dot', 'muted'], def: 'unread' },
      { key: 'count', label: 'Count', type: 'text', def: '12', maxlength: 6 },
      { key: 'label', label: 'Text / label', type: 'text', def: 'New', maxlength: 20 }
    ],
    attributes: [
      ['class="orbit-c-badge orbit-c-badge--unread"', 'unread | info | dot | muted', 'Unread = cobalt pill 12/700 with tabular numerals; info = 8 px radius tint; dot = 10 px cobalt dot; muted = neutral pill.'],
      ['aria-label', 'string', 'Required for dot and unread variants so screen readers announce "12 unread" instead of a bare number.'],
      ['99+', 'display rule', 'Numeric unread counts above 99 render as 99+.'],
      ['role="img"', 'dot variant', 'Makes the dot announce its label without adding visible text.']
    ],
    events: 'Static presentational element. Parent rows announce unread changes through aria-live; badges never animate on their own.',
    tweak: 'Change variant and count; unread caps numbers at 99+ automatically. Use the info variant inside cards for metadata, and dot only beside an avatar that also has a word or tooltip.',
    tokens: ['--cobalt', '--on-cobalt', '--cobalt-tint', '--cobalt-tint-text', '--surface-2', '--text-3', '--r-full', '--r-sm'],
    source: 'Pattern adapted from shadcn/ui Badge (MIT, https://ui.shadcn.com) and Shoelace <sl-badge> (MIT, https://github.com/shoelace-style/shoelace) with Orbit unread and info recipes.',
    compose: 'OrbitBadge in :core:designsystem: Badge with overridden containerColor / contentColor, BadgeDefaults; cap in a small remember(count) { if (count > 99) "99+" else "$count" }.',
    alternative: 'Web: <span class="orbit-c-badge"> or Shoelace sl-badge with pill attribute. Rust: Leptos/Yew helper returning the span with the same classes.',
    render: function (p) {
      var variant = p.variant || 'unread';
      if (variant === 'dot') {
        return '<span class="orbit-c-badge orbit-c-badge--dot" role="img" aria-label="' + K.esc(p.label || 'Unread') + '"></span>';
      }
      if (variant === 'info' || variant === 'muted') {
        return '<span class="orbit-c-badge orbit-c-badge--' + variant + '">' + K.esc(p.label || p.count || 'Info') + '</span>';
      }
      var count = String(p.count == null ? '' : p.count).trim();
      var num = Number(count);
      var shown = count === '' ? '1' : (isFinite(num) && num > 99 ? '99+' : count);
      var spoken = isFinite(num) ? shown + ' unread' : count + ' unread';
      return '<span class="orbit-c-badge orbit-c-badge--unread orbit-c-tnum" role="img" aria-label="' + K.esc(spoken) + '">' + K.esc(shown) + '</span>';
    }
  });
})();
