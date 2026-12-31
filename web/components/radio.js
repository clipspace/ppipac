(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'radio', name: 'Radio group', group: 'Forms', order: 70,
    tags: ['radio', 'choice', 'density', 'option'],
    purpose: 'A small single-choice group with a visible legend and 44 px rows. Used for bubble density, call quality or any either/or setting where only one option can hold.',
    controls: [
      { key: 'legend', label: 'Legend', type: 'text', def: 'Bubble density', maxlength: 28 },
      { key: 'selected', label: 'Selected', type: 'select', options: ['Comfortable', 'Compact', 'Roomy'], def: 'Comfortable' },
      { key: 'disabled', label: 'Disabled', type: 'toggle', def: false }
    ],
    attributes: [
      ['fieldset.orbit-c-radio-group', 'fieldset', 'Groups the native radios under one name; legend is the accessible group label.'],
      ['input[type=radio][name]', 'radio input', 'Native arrow-key navigation between options in the same name group.'],
      ['checked', 'boolean', 'Exactly one option is checked; the 20 px ring fills with a cobalt dot plus inner white ring.'],
      ['disabled', 'boolean', 'Disables every option and dims the group.']
    ],
    events: 'Native change on click, Space or arrow keys. The selected ring morphs in 160 ms; a light haptic tick fires on change.',
    tweak: 'Edit the option list in render() to reuse for any small choice group. Keep the legend sentence case, and keep options at min-height 44 px with an 8 px dot gap.',
    tokens: ['--cobalt', '--surface', '--outline', '--text-2', '--d2'],
    source: 'Pattern adapted from Shoelace <sl-radio-group> (MIT, https://github.com/shoelace-style/shoelace) and Radix Radio Group (MIT, https://www.radix-ui.com/primitives): roving arrow-key model and label association.',
    compose: 'OrbitRadioGroup in :core:designsystem: Column with Modifier.selectableGroup() and RadioButton items using RadioButtonDefaults.colors, 48.dp touch rows, Role.RadioButton semantics per item.',
    alternative: 'Web: native <input type="radio"> in fieldset, or Shoelace sl-radio-group. Rust: Leptos/Yew <input type="radio" name="..."> with a single selected signal.',
    render: function (p) {
      var options = ['Comfortable', 'Compact', 'Roomy'];
      return '<fieldset class="orbit-c-radio-group"' + (p.disabled ? ' disabled' : '') + '>' +
        '<legend class="orbit-c-radio-group__legend">' + K.esc(p.legend || 'Choose one') + '</legend>' +
        options.map(function (opt) {
          var id = 'cat-radio-' + opt.toLowerCase();
          return '<label class="orbit-c-radio" for="' + id + '">' +
            '<input class="orbit-c-radio__input" id="' + id + '" type="radio" name="cat-radio-density" value="' + opt + '"' + (p.selected === opt ? ' checked' : '') + (p.disabled ? ' disabled' : '') + '>' +
            '<span class="orbit-c-radio__label">' + opt + '</span>' +
            '</label>';
        }).join('') + '</fieldset>';
    },
    mount: function (root, p, api) {
      var group = root.querySelector('.orbit-c-radio-group');
      if (!group || p.disabled) return;
      group.addEventListener('change', function () { api.vibrate(8); });
    }
  });
})();
