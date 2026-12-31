(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'slider', name: 'Slider', group: 'Forms', order: 80,
    tags: ['range', 'slider', 'value', 'settings', 'scrub'],
    purpose: 'A labelled single-value slider for limits and playback style controls. Shows the current value in a tabular output on the right and fills the track with cobalt up to the thumb.',
    controls: [
      { key: 'label', label: 'Label', type: 'text', def: 'Auto-download limit', maxlength: 32 },
      { key: 'value', label: 'Value', type: 'range', min: 0, max: 100, step: 1, def: 40, unit: '%' },
      { key: 'disabled', label: 'Disabled', type: 'toggle', def: false }
    ],
    attributes: [
      ['class="orbit-c-slider"', 'element', 'Wraps header (label + output) and the native range input.'],
      ['style="--orbit-slider-pct: 40%"', 'percentage', 'Drives the cobalt fill stop on the track; JS keeps it in sync with the value.'],
      ['input[type=range]', 'native input', 'Keeps keyboard arrows, Home/End and screen-reader announcements for free.'],
      ['output[for]', 'output', 'Tabular numeral readout paired with the range id; aria-live polite on change is optional.']
    ],
    events: 'Native input as the thumb moves; change fires on release. The fill stop and output update on input so keyboard and drag both stay in sync. Light haptic tick on release.',
    tweak: 'Change min, max, step and unit in the control definition. The track uses --surface-3 and fill --cobalt; thumb is a 22 px surface circle with a 2 px cobalt ring.',
    tokens: ['--cobalt', '--surface-3', '--surface', '--text-2', '--fs-caption'],
    source: 'Pattern adapted from Shoelace <sl-range> (MIT, https://github.com/shoelace-style/shoelace) and Radix Slider (MIT, https://www.radix-ui.com/primitives): filled-track presentation with native input fallback.',
    compose: 'OrbitSlider in :core:designsystem: Material 3 Slider with SliderDefaults.colors overridden (activeTrack cobalt, inactive surface-3, thumb surface with cobalt ring), stateDescription = "40%".',
    alternative: 'Web: native <input type="range"> with accent-color as minimum fallback, or Shoelace sl-range. Rust: Leptos/Yew range input updating an i32 signal.',
    render: function (p) {
      var val = Number(p.value);
      var id = 'cat-slider-input';
      return '<div class="orbit-c-slider' + (p.disabled ? ' is-disabled' : '') + '" data-state="' + (p.disabled ? 'disabled' : 'default') + '">' +
        '<div class="orbit-c-slider__head">' +
          '<label class="orbit-c-slider__label" for="' + id + '">' + K.esc(p.label || 'Value') + '</label>' +
          '<output class="orbit-c-slider__out orbit-c-tnum" for="' + id + '">' + val + '%</output>' +
        '</div>' +
        '<input class="orbit-c-slider__input" id="' + id + '" type="range" min="0" max="100" step="1" value="' + val + '" style="--orbit-slider-pct: ' + val + '%"' + (p.disabled ? ' disabled' : '') + '>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var input = root.querySelector('.orbit-c-slider__input');
      var out = root.querySelector('.orbit-c-slider__out');
      if (!input) return;
      input.addEventListener('input', function () {
        var val = Number(input.value);
        input.style.setProperty('--orbit-slider-pct', val + '%');
        if (out) out.textContent = val + '%';
      });
      input.addEventListener('change', function () { api.vibrate(8); });
    }
  });
})();
