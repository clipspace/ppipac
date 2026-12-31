(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'icon-button', name: 'Icon button', group: 'Actions', order: 20,
    tags: ['icon', 'tooltip', 'ghost', 'solid', 'action', 'hit target'],
    purpose: 'A 44 px square icon action with an always-present accessible name and an optional tooltip on hover and focus. Use ghost in bars, surface on media, solid for a single prominent glyph, danger for destructive glyphs.',
    controls: [
      { key: 'icon', label: 'Icon', type: 'select', options: ['search', 'plus', 'heart', 'more', 'camera', 'mic', 'close', 'phone', 'settings'], def: 'search' },
      { key: 'label', label: 'Accessible label', type: 'text', def: 'Search', maxlength: 28 },
      { key: 'variant', label: 'Variant', type: 'select', options: ['ghost', 'surface', 'solid', 'danger'], def: 'ghost' },
      { key: 'state', label: 'State', type: 'select', options: ['default', 'disabled', 'pressed'], def: 'default' }
    ],
    attributes: [
      ['class="orbit-c-icon-btn orbit-c-icon-btn--ghost"', 'ghost | surface | solid | danger', 'Visual treatment; each keeps the 44 x 44 px hit box.'],
      ['aria-label', 'string', 'Required name; reused as the visible tooltip via data-tip.'],
      ['data-tip', 'string', 'Tooltip text shown on hover and focus-visible (44 px tall pill, never on touch-only).'],
      ['aria-pressed="true"', 'boolean', 'Pressed/toggled state for like, mute or bookmark style actions.'],
      ['disabled', 'boolean', 'Removes interaction and dims to 40%.']
    ],
    events: 'Native click; press scale .97. Tooltip appears on :hover and :focus-visible so keyboard and mouse users see the same hint. Long-press opens the same menu on touch.',
    tweak: 'Change the icon glyph from the 24-grid sprite, rename the label and data-tip together, or add aria-pressed for toggle behaviour. Hit box stays 44 px regardless of the 20 px glyph.',
    tokens: ['--surface-2', '--cobalt', '--on-cobalt', '--danger', '--e1', '--d1'],
    source: 'Pattern adapted from Shoelace <sl-icon-button> (MIT, https://github.com/shoelace-style/shoelace) and Radix Icons (MIT, https://www.radix-ui.com/icons): icon-only accessible naming and tooltip-on-focus. Vendored glyph paths are Lucide 0.468.0 (ISC).',
    compose: 'OrbitIconButton in :core:designsystem: IconButton with 48.dp minimum touch target, Tooltip wrapper, IconButtonDefaults override; role Button with contentDescription from the label and toggleable semantics for pressed.',
    alternative: 'Web: <button class="orbit-c-icon-btn"> with aria-label. Libraries: Shoelace sl-icon-button, Radix Themes IconButton (MIT). Rust: Leptos/Yew button with aria-label and the same class.',
    render: function (p) {
      var label = p.label || 'Action';
      var pressed = p.state === 'pressed';
      var disabled = p.state === 'disabled';
      return '<button class="orbit-c-icon-btn orbit-c-icon-btn--' + p.variant + (pressed ? ' is-pressed' : '') + '" type="button" aria-label="' + K.esc(label) + '" data-tip="' + K.esc(label) + '" data-variant="' + p.variant + '"' +
        (pressed ? ' aria-pressed="true"' : '') + (disabled ? ' disabled' : '') + '>' + K.icon(p.icon, 20) + '</button>';
    },
    mount: function (root, p, api) {
      var btn = root.querySelector('.orbit-c-icon-btn');
      if (!btn || btn.disabled) return;
      btn.addEventListener('click', function () {
        api.vibrate(8);
        if (p.state === 'pressed') return;
        btn.classList.add('is-clicked');
        window.setTimeout(function () { btn.classList.remove('is-clicked'); }, 180);
      });
    }
  });
})();
