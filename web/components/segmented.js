(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PRESETS = {
    appearance: { label: 'Appearance', options: ['Light', 'Dark', 'System'] },
    profile: { label: 'Profile tabs', options: ['Posts', 'Reels', 'Saved'] },
    density: { label: 'Bubble density', options: ['Comfortable', 'Compact'] }
  };
  R.items.push({
    id: 'segmented', name: 'Segmented control', group: 'Forms', order: 90,
    tags: ['tabs', 'switch', 'appearance', 'profile', 'thumb'],
    purpose: 'A pill track with a sliding surface thumb for two to three mutually exclusive views. Used for Appearance (Light/Dark/System), profile tabs and bubble density; the thumb slides with the spring-snappy token.',
    controls: [
      { key: 'preset', label: 'Preset', type: 'select', options: ['appearance', 'profile', 'density'], def: 'appearance' },
      { key: 'index', label: 'Selected', type: 'select', options: ['First', 'Second', 'Third'], def: 'First' },
      { key: 'size', label: 'Density', type: 'select', options: ['regular', 'compact'], def: 'regular' }
    ],
    attributes: [
      ['class="orbit-c-segmented"', 'role="radiogroup"', 'Track on --surface-2 with a surface thumb (e1) behind the options.'],
      ['style="--orbit-seg-count: 3; --orbit-seg-index: 0"', 'integers', 'Thumb width and translateX are derived from these two custom properties.'],
      ['input[type=radio][name]', 'native radio', 'Real radio inputs keep arrow keys, Space and screen-reader semantics without custom JS.'],
      ['class="orbit-c-segmented--compact"', 'compact', 'Tightens padding and type while keeping 44 px hit rows.']
    ],
    events: 'Native radio change triggers the thumb slide (220 ms spring-snappy) and a light haptic tick. Keyboard arrows move between options as a radio group; focus ring wraps the active label.',
    tweak: 'Swap the options array in the preset map. Keep two or three options so 12 px labels stay on one line; for more choices use Tabs or a select field.',
    tokens: ['--surface-2', '--surface', '--e1', '--cobalt', '--r-full', '--d3', '--spring-snappy'],
    source: 'Pattern adapted from Radix Toggle Group (MIT, https://www.radix-ui.com/primitives) and Shoelace <sl-radio-group> (MIT): single-select segmented behaviour. Thumb motion is Orbit spring tokens.',
    compose: 'OrbitSegmentedControl in :core:designsystem: a Row in a Surface with a single item animated by animateDpAsState(spring(dampingRatio = 0.9f, stiffness = 700f)); each segment uses Modifier.selectable(role = Role.RadioButton) in a selectableGroup().',
    alternative: 'Web: native radios in .orbit-c-segmented, or Shoelace sl-radio-group with buttons. Rust: Leptos/Yew radio group with the same CSS custom properties.',
    render: function (p) {
      var preset = PRESETS[p.preset] || PRESETS.appearance;
      var opts = preset.options;
      var idx = Math.min(opts.length - 1, Math.max(0, ['First', 'Second', 'Third'].indexOf(p.index)));
      var name = 'cat-seg-' + p.preset;
      return '<div class="orbit-c-segmented' + (p.size === 'compact' ? ' orbit-c-segmented--compact' : '') + '" role="radiogroup" aria-label="' + K.esc(preset.label) + '" style="--orbit-seg-count: ' + opts.length + '; --orbit-seg-index: ' + idx + '">' +
        '<span class="orbit-c-segmented__thumb" aria-hidden="true"></span>' +
        opts.map(function (opt, i) {
          return '<label class="orbit-c-segmented__opt">' +
            '<input type="radio" name="' + name + '" value="' + K.esc(opt) + '"' + (i === idx ? ' checked' : '') + '>' +
            '<span>' + K.esc(opt) + '</span></label>';
        }).join('') + '</div>';
    },
    mount: function (root, p, api) {
      var seg = root.querySelector('.orbit-c-segmented');
      if (!seg) return;
      seg.addEventListener('change', function (ev) {
        var input = ev.target;
        if (!input || input.type !== 'radio') return;
        var inputs = Array.prototype.slice.call(seg.querySelectorAll('input[type=radio]'));
        var i = inputs.indexOf(input);
        if (i >= 0) seg.style.setProperty('--orbit-seg-index', String(i));
        api.vibrate(8);
      });
    }
  });
})();
