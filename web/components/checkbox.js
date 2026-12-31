(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'checkbox', name: 'Checkbox', group: 'Forms', order: 60,
    tags: ['check', 'multi select', 'terms', 'indeterminate'],
    purpose: 'A 22 px checkbox with a 44 px label hit area for multi-select lists and consent lines. Supports unchecked, checked, indeterminate and disabled states with a shape cue beyond colour.',
    controls: [
      { key: 'label', label: 'Label', type: 'text', def: 'Save to gallery', maxlength: 34 },
      { key: 'state', label: 'State', type: 'select', options: ['unchecked', 'checked', 'indeterminate', 'disabled', 'disabled-checked'], def: 'checked' }
    ],
    attributes: [
      ['class="orbit-c-check"', 'label wrapper', '44 px min tap row with 10 px gap between box and label.'],
      ['class="orbit-c-check__input"', 'input[type=checkbox]', 'Native input restyled with appearance:none; :checked draws a check, :indeterminate draws a dash.'],
      ['indeterminate', 'boolean property', 'Set from JavaScript (input.indeterminate = true) for partial group selection.'],
      ['disabled', 'boolean', 'Blocks change, dims the label and uses --surface-2 fill.']
    ],
    events: 'Native change; checkbox tick draws in 160 ms, followed by a light haptic tick. Indeterminate is a DOM property, not an attribute, so it is applied in the module mount step.',
    tweak: 'Change the label and default state; use the indeterminate control for "select all" parents. Toggle box size through the .orbit-c-check__input width/height and keep radius on the 8 px step.',
    tokens: ['--cobalt', '--on-cobalt', '--outline', '--surface', '--danger', '--d2'],
    source: 'Pattern adapted from Shoelace <sl-checkbox> (MIT, https://github.com/shoelace-style/shoelace): checked/indeterminate glyphs and label hit area. CSS is original.',
    compose: 'OrbitCheckbox in :core:designsystem: Checkbox with CheckboxDefaults.colors overridden, TriStateCheckbox(state = ToggleableState.Indeterminate) for parent rows, minimumInteractiveComponentSize() for the 48 dp target.',
    alternative: 'Web: native <input type="checkbox"> with accent-color as a zero-CSS fallback, or Shoelace sl-checkbox. Rust: Leptos/Yew boolean signal; Dioxus checkbox.',
    render: function (p) {
      var st = p.state;
      var checked = st === 'checked' || st === 'disabled-checked';
      var indet = st === 'indeterminate';
      var disabled = st === 'disabled' || st === 'disabled-checked';
      return '<label class="orbit-c-check">' +
        '<input class="orbit-c-check__input" type="checkbox"' + (checked ? ' checked' : '') + (indet ? ' data-indeterminate="true"' : '') + (disabled ? ' disabled' : '') + '>' +
        '<span class="orbit-c-check__label">' + K.esc(p.label || 'Checkbox') + '</span>' +
        '</label>';
    },
    mount: function (root, p, api) {
      var input = root.querySelector('.orbit-c-check__input');
      if (!input) return;
      if (input.getAttribute('data-indeterminate') === 'true') input.indeterminate = true;
      if (p.state !== 'disabled' && p.state !== 'disabled-checked') {
        input.addEventListener('change', function () { api.vibrate(8); });
      }
    }
  });
})();
