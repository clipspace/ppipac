(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'search', name: 'Search pill', group: 'Forms', order: 40,
    tags: ['search', 'filter', 'input', 'clear'],
    purpose: 'The 44 px pill search field used at the top of Inbox and in overlay search. It keeps an 18 px leading glyph and a 44 px clear target that appears only when there is a query.',
    controls: [
      { key: 'value', label: 'Query', type: 'text', def: 'Mira', maxlength: 32 },
      { key: 'placeholder', label: 'Placeholder', type: 'text', def: 'Search chats and people', maxlength: 32 },
      { key: 'state', label: 'State', type: 'select', options: ['default', 'focus', 'disabled'], def: 'default' }
    ],
    attributes: [
      ['class="orbit-c-search"', 'element', '44 px pill on --surface-2 with r999; focus-within draws the 2 px cobalt ring.'],
      ['aria-label', 'string', 'Names the search input; wrap in role="search" for landmark navigation.'],
      ['type="search"', 'input type', 'Native search semantics, custom clear button replaces the browser cancel glyph.'],
      ['hidden on clear button', 'boolean', 'Clear button is hidden while the input is empty and revealed as soon as text exists.']
    ],
    events: 'Input updates and reveals/hides the clear button. Clear resets the value, refocuses the input and dispatches an input event so the list re-filters. "/" focuses the catalog search as a page-level shortcut.',
    tweak: 'Change placeholder and query text; the clear button is decorative until typed. Swap the icon glyph or radius token; add aria-controls pointing at your results list.',
    tokens: ['--surface-2', '--cobalt', '--text-3', '--r-full', '--fs-body'],
    source: 'Pattern adapted from Shoelace <sl-input type="search"> (MIT, https://github.com/shoelace-style/shoelace) and shadcn/ui Input (MIT, https://ui.shadcn.com): clearable pill composition. Markup is original.',
    compose: 'OrbitSearchField in :core:designsystem: BasicTextField in a 48.dp rounded Surface, leadingIcon search, trailingIcon clear shown when query.isNotEmpty(); KeyboardOptions(imeAction = Search).',
    alternative: 'Web: <search> + <input type="search"> with the same classes, or Shoelace sl-input with clearable. Rust: Leptos/Yew controlled input with a signal; same CSS.',
    render: function (p) {
      var value = p.value || '';
      var disabled = p.state === 'disabled';
      return '<div class="orbit-c-search" data-state="' + p.state + '" role="search">' +
        '<span class="orbit-c-search__icon" aria-hidden="true">' + K.icon('search', 18) + '</span>' +
        '<input class="orbit-c-search__input" type="search" placeholder="' + K.esc(p.placeholder) + '" aria-label="' + K.esc(p.placeholder || 'Search') + '" value="' + K.esc(value) + '"' +
          (disabled ? ' disabled' : '') + ' autocomplete="off" spellcheck="false">' +
        '<button class="orbit-c-search__clear" type="button" aria-label="Clear search"' + (value ? '' : ' hidden') + '>' + K.icon('close', 18) + '</button>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var input = root.querySelector('.orbit-c-search__input');
      var clear = root.querySelector('.orbit-c-search__clear');
      if (!input || !clear) return;
      function sync() { clear.hidden = !input.value; }
      input.addEventListener('input', sync);
      clear.addEventListener('click', function () {
        input.value = '';
        sync();
        input.focus();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        api.vibrate(8);
      });
      if (p.state === 'focus' && !input.disabled) {
        window.setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 60);
      }
    }
  });
})();
