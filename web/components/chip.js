(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'chip', name: 'Chip', group: 'Forms', order: 110,
    tags: ['filter', 'tag', 'info', 'selected', 'category'],
    purpose: 'Two small labels with different jobs: a 44 px filter chip for For you / Following style toggles (cobalt fill when selected, tint when multi-select) and a compact info chip for metadata tags.',
    controls: [
      { key: 'kind', label: 'Kind', type: 'select', options: ['filter', 'info'], def: 'filter' },
      { key: 'label', label: 'Label', type: 'text', def: 'For you', maxlength: 24 },
      { key: 'state', label: 'State', type: 'select', options: ['default', 'selected', 'tint', 'disabled'], def: 'default' },
      { key: 'count', label: 'Count (optional)', type: 'text', def: '', maxlength: 6 }
    ],
    attributes: [
      ['class="orbit-c-chip orbit-c-chip--filter"', 'filter | info', 'Filter is a pill toggle (min-height 44 px); info is an 8 px radius tint tag.'],
      ['data-state="selected"', 'default | selected | tint | disabled', 'Single-select uses cobalt fill + white label + check; multi-select uses cobalt-tint + check.'],
      ['aria-pressed="true"', 'boolean (filter only)', 'Exposes the toggle state on the filter chip button; info chips are static spans.'],
      ['aria-label', 'string', 'Adds context when the chip shows only an icon or count.']
    ],
    events: 'Filter chip is a native button: click toggles aria-pressed and fires a light haptic tick. The selected state adds a check glyph as a shape cue, never colour alone.',
    tweak: 'Change kind between filter and info; switch state to tint for multi-select rows. Keep labels to a word or two, and use the count slot only when a number helps.',
    tokens: ['--surface-2', '--cobalt', '--on-cobalt', '--cobalt-tint', '--cobalt-tint-text', '--r-full', '--r-sm'],
    source: 'Pattern adapted from Shoelace <sl-chip> (MIT, https://github.com/shoelace-style/shoelace) and shadcn/ui Badge (MIT, https://ui.shadcn.com): filter vs. metadata tag anatomy. Orbit palette applied.',
    compose: 'OrbitChip in :core:designsystem: FilterChip / InputChip for selects with leading check icon, AssistChip for info tags; shape = RoundedCornerShape(percent = 50) for filters and 8.dp for info.',
    alternative: 'Web: <button aria-pressed> for filters, <span> for info tags, or Shoelace sl-chip. Rust: Leptos/Yew button with aria-pressed bound to a signal.',
    render: function (p) {
      var isInfo = p.kind === 'info';
      var cls = 'orbit-c-chip orbit-c-chip--' + p.kind + ' orbit-c-chip--' + p.state;
      var count = p.count ? ' <span class="orbit-c-chip__count orbit-c-tnum">' + K.esc(p.count) + '</span>' : '';
      var check = (p.state === 'selected' || p.state === 'tint') ? K.icon('check', 14) : '';
      if (isInfo) {
        return '<span class="' + cls + '" data-state="' + p.state + '">' + check + '<span>' + K.esc(p.label || 'Info') + '</span>' + count + '</span>';
      }
      return '<button class="' + cls + '" type="button" data-state="' + p.state + '" aria-pressed="' + (p.state === 'selected' || p.state === 'tint' ? 'true' : 'false') + '"' + (p.state === 'disabled' ? ' disabled' : '') + '>' +
        check + '<span>' + K.esc(p.label || 'Filter') + '</span>' + count + '</button>';
    },
    mount: function (root, p, api) {
      var chip = root.querySelector('button.orbit-c-chip');
      if (chip && !chip.disabled) chip.addEventListener('click', function () { api.vibrate(8); });
    }
  });
})();
