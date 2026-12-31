(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'switch', name: 'Switch', group: 'Forms', order: 50,
    tags: ['toggle', 'settings', 'boolean', 'on', 'off'],
    purpose: 'A 44 x 26 px toggle for instant on/off settings. The whole 56 px row is tappable, the state change is confirmed by thumb position, colour and the native checkbox state.',
    controls: [
      { key: 'label', label: 'Label', type: 'text', def: 'Read receipts', maxlength: 28 },
      { key: 'desc', label: 'Description', type: 'text', def: 'Show when you have read a message', maxlength: 56 },
      { key: 'checked', label: 'On', type: 'toggle', def: true },
      { key: 'disabled', label: 'Disabled', type: 'toggle', def: false }
    ],
    attributes: [
      ['class="orbit-c-switch"', 'input[type=checkbox][role=switch]', 'Visually styled native input; 44 x 26 px track, 22 px thumb, 160 ms slide.'],
      ['role="switch"', 'ARIA role', 'Exposes on/off semantics; checked state maps to aria-checked automatically.'],
      ['aria-labelledby / aria-describedby', 'ids', 'Connect the visible label and description text.'],
      ['disabled', 'boolean', 'Dims the row and blocks change; keeps the track visible for context.']
    ],
    events: 'Native change fires on click, Space or Enter. Thumb slides 160 ms standard; a light haptic tick fires where supported. Reduced motion switches instantly.',
    tweak: 'Wrap in <label class="orbit-c-switch-row"> to make the whole row 56 px tappable. Change the track colour in the checked rule (--cobalt) and the thumb stays 22 px inside 44 x 26.',
    tokens: ['--surface-2', '--cobalt', '--on-cobalt', '--surface', '--d2'],
    source: 'Pattern adapted from Shoelace <sl-switch> (MIT, https://github.com/shoelace-style/shoelace): role="switch" on a native checkbox with a label row; Radix Switch (MIT) keyboard/Space parity.',
    compose: 'OrbitSwitch in :core:designsystem: Switch with SwitchDefaults.colors overridden (44 x 26 dp track, 22 dp thumb, cobalt checked), whole Row toggleable with role = Role.Switch and stateDescription.',
    alternative: 'Web: native <input type="checkbox" role="switch"> or Shoelace sl-switch. Rust: Leptos/Yew checkbox bound to a bool signal; Dioxus Toggle. No JS needed beyond styling.',
    render: function (p) {
      var id = 'cat-switch-input';
      var descId = 'cat-switch-desc';
      return '<label class="orbit-c-switch-row" for="' + id + '">' +
        '<span class="orbit-c-switch-row__text">' +
          '<span class="orbit-c-switch-row__label">' + K.esc(p.label || 'Setting') + '</span>' +
          (p.desc ? '<span class="orbit-c-switch-row__desc" id="' + descId + '">' + K.esc(p.desc) + '</span>' : '') +
        '</span>' +
        '<input class="orbit-c-switch" id="' + id + '" type="checkbox" role="switch"' + (p.checked ? ' checked' : '') + (p.disabled ? ' disabled' : '') +
          (p.desc ? ' aria-describedby="' + descId + '"' : '') + '>' +
        '</label>';
    },
    mount: function (root, p, api) {
      var input = root.querySelector('.orbit-c-switch');
      if (!input || input.disabled) return;
      input.addEventListener('change', function () { api.vibrate(8); });
    }
  });
})();
