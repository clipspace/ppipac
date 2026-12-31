(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'field', name: 'Field', group: 'Forms', order: 30,
    tags: ['input', 'text field', 'password', 'form', 'auth', 'error'],
    purpose: 'Labelled text input with 48 px height (52 px on auth), 14 px radius, hairline focus ring and a reserved error line. The password variant adds an eye toggle; the error variant names what went wrong.',
    controls: [
      { key: 'label', label: 'Label', type: 'text', def: 'Email', maxlength: 24 },
      { key: 'value', label: 'Value', type: 'text', def: 'mira@orbit.example', maxlength: 40 },
      { key: 'placeholder', label: 'Placeholder', type: 'text', def: 'you@example.com', maxlength: 28 },
      { key: 'variant', label: 'Variant', type: 'select', options: ['default', 'password', 'auth'], def: 'default' },
      { key: 'state', label: 'State', type: 'select', options: ['default', 'focus', 'error', 'disabled'], def: 'default' }
    ],
    attributes: [
      ['class="orbit-c-field orbit-c-field--auth"', 'default | (no modifier) / auth', 'Auth modifier raises the input to 52 px; default is 48 px.'],
      ['data-state="error"', 'default | focus | error | disabled', 'Error adds a 1 px danger border, danger hint and aria-invalid; focus forces the 2 px cobalt ring.'],
      ['aria-describedby', 'id', 'Points at the hint or error paragraph under the field.'],
      ['aria-invalid="true"', 'boolean', 'Set together with the error state so screen readers announce the problem.'],
      ['type="password"', 'text | email | password', 'Password variant pairs this with the eye toggle button.']
    ],
    events: 'Typing updates the value normally; the eye toggle switches type between password and text with aria-pressed. Focus ring appears :focus-within. Error copy shakes 240 ms unless reduced motion is on.',
    tweak: 'Rename label, placeholder and value text. Switch variant to auth for sign-in screens; keep one error message under the field and point aria-describedby at it.',
    tokens: ['--surface-2', '--hairline', '--outline', '--cobalt', '--danger', '--r-btn', '--fs-body', '--fs-meta'],
    source: 'Pattern adapted from Shoelace <sl-input> (MIT, https://github.com/shoelace-style/shoelace) for label/hint/error slots and from Radix Themes TextField (MIT, https://www.radix-ui.com/themes) for invalid state wiring.',
    compose: 'OrbitTextField in :core:designsystem: BasicTextField wrapped in a 48.dp rounded Surface, label above, supportingText slot for hint/error, PasswordVisualTransformation + trailing eye IconToggleButton.',
    alternative: 'Web: native <input> in <label> with the same classes, or Shoelace sl-input. Rust: Leptos/Yew <input> + validator crate for the error line; no JS framework required.',
    render: function (p) {
      var variant = p.variant || 'default';
      var type = variant === 'password' ? 'password' : (variant === 'default' && /@/.test(p.value || '') ? 'email' : 'text');
      var isErr = p.state === 'error';
      var isFocus = p.state === 'focus';
      var disabled = p.state === 'disabled';
      var cls = 'orbit-c-field' + (variant === 'auth' ? ' orbit-c-field--auth' : '') + (isFocus ? ' is-focus' : '');
      var errId = 'cat-field-err';
      return '<div class="' + cls + '" data-state="' + p.state + '" data-variant="' + variant + '">' +
        '<label class="orbit-c-field__label" for="cat-field-input">' + K.esc(p.label || 'Field') + '</label>' +
        '<div class="orbit-c-field__box">' +
          '<input class="orbit-c-field__input" id="cat-field-input" type="' + type + '" value="' + K.esc(p.value) + '" placeholder="' + K.esc(p.placeholder) + '"' +
            (disabled ? ' disabled' : '') + (isErr ? ' aria-invalid="true" aria-describedby="' + errId + '"' : '') + ' autocomplete="off" spellcheck="false">' +
          (variant === 'password' ? '<button class="orbit-c-field__eye" type="button" aria-label="Show password" aria-pressed="false">' + K.icon('eye', 20) + '</button>' : '') +
        '</div>' +
        (isErr
          ? '<p class="orbit-c-field__error" id="' + errId + '">' + K.icon('alert', 16) + '<span>Enter a valid email address.</span></p>'
          : '<p class="orbit-c-field__hint">' + (isFocus ? 'Focused. Press Tab to move on.' : 'We only use this to sign you in.') + '</p>') +
        '</div>';
    },
    mount: function (root, p, api) {
      var input = root.querySelector('.orbit-c-field__input');
      var eye = root.querySelector('.orbit-c-field__eye');
      if (eye && input) {
        eye.addEventListener('click', function () {
          var show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          eye.setAttribute('aria-pressed', show ? 'true' : 'false');
          eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
          eye.innerHTML = K.icon(show ? 'eye-off' : 'eye', 20);
          input.focus();
          api.vibrate(8);
        });
      }
      if (input && p.state !== 'focus' && !input.disabled) {
        input.addEventListener('focus', function () { root.querySelector('.orbit-c-field').classList.add('is-focus'); });
        input.addEventListener('blur', function () { root.querySelector('.orbit-c-field').classList.remove('is-focus'); });
      }
    }
  });
})();
