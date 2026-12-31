(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'button', name: 'Button', group: 'Actions', order: 10,
    tags: ['cta', 'primary', 'secondary', 'danger', 'loading', 'action'],
    purpose: 'The one action control. Primary is the single cobalt call to action per view; secondary is an outlined companion; text and danger cover quiet and destructive actions. All sizes keep a 44 px hit target.',
    controls: [
      { key: 'variant', label: 'Variant', type: 'select', options: ['primary', 'secondary', 'text', 'danger'], def: 'primary' },
      { key: 'label', label: 'Label', type: 'text', def: 'Send', maxlength: 28 },
      { key: 'size', label: 'Size', type: 'select', options: ['md', 'sm'], def: 'md' },
      { key: 'state', label: 'State', type: 'select', options: ['default', 'disabled', 'loading', 'icon'], def: 'default' },
      { key: 'icon', label: 'Leading icon', type: 'select', options: ['none', 'plus', 'send', 'check', 'trash'], def: 'none' }
    ],
    attributes: [
      ['class="orbit-c-btn orbit-c-btn--primary"', 'primary | secondary | text | danger', 'Variant; sets fill, outline, text colour or danger treatment.'],
      ['class="orbit-c-btn--md"', 'md | sm', 'md = 48 px visual height, sm = 40 px visual height. Both keep 44 px minimum hit area.'],
      ['disabled aria-busy="true"', 'boolean', 'Loading disables the button, shows a spinner and sets aria-busy. Disabled uses 40% ink.'],
      ['data-label', 'string', 'Optional short label mirrored into data-label for tests.'],
      ['type="button"', 'button | submit', 'Defaults to button so forms never submit by accident.']
    ],
    events: 'Native click. Press scales to .97 for 90 ms and fires a light haptic tick where supported. Loading blocks clicks via disabled + aria-busy.',
    tweak: 'Swap the label text, pick a leading icon, or remove the icon span. Change the radius through --r-btn, and the fill through --cobalt, --cobalt-press and --on-cobalt.',
    tokens: ['--cobalt', '--cobalt-press', '--on-cobalt', '--r-btn', '--d1', '--hairline', '--danger'],
    source: 'Pattern adapted from Shoelace <sl-button> (MIT, https://github.com/shoelace-style/shoelace): loading/disabled state model and focus-visible ring. Markup and Orbit styling are original.',
    compose: 'OrbitButton in :core:designsystem: Material 3 Button with ButtonDefaults overridden, 48.dp height, RoundedCornerShape(14.dp), CircularProgressIndicator in the leading slot when loading, interactionSource press scale .97.',
    alternative: 'Web: plain <button class="orbit-c-btn"> or Shoelace sl-button restyled through its CSS custom properties. Rust: Leptos/Yew component with the same class names; Dioxus Button primitive.',
    render: function (p) {
      var loading = p.state === 'loading';
      var disabled = p.state === 'disabled' || loading;
      var iconName = p.icon === 'none' ? '' : p.icon;
      var cls = 'orbit-c-btn orbit-c-btn--' + p.variant + ' orbit-c-btn--' + p.size + (loading ? ' is-loading' : '');
      var lead = '';
      if (loading) lead = K.spinner;
      else if (iconName) lead = K.icon(iconName, p.size === 'sm' ? 16 : 18);
      var text = loading ? 'Sending…' : (p.label || 'Button');
      return '<button class="' + cls + '" type="button" data-variant="' + p.variant + '" data-size="' + p.size + '"' +
        (disabled ? ' disabled' : '') + (loading ? ' aria-busy="true"' : '') + '>' +
        lead + '<span class="orbit-c-btn__label">' + K.esc(text) + '</span></button>';
    },
    mount: function (root, p, api) {
      var btn = root.querySelector('.orbit-c-btn');
      if (!btn || btn.disabled) return;
      btn.addEventListener('click', function () {
        btn.classList.remove('is-clicked');
        void btn.offsetWidth;
        btn.classList.add('is-clicked');
        api.vibrate(8);
      });
    }
  });
})();
