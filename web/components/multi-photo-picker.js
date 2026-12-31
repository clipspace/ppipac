(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PHOTOS = [
    { f: 'lake.webp', a: 'Lake at dusk' }, { f: 'valley.webp', a: 'Valley trail' }, { f: 'sq-fjord.webp', a: 'Fjord lookout' },
    { f: 'cafe.webp', a: 'Cafe table' }, { f: 'latte.webp', a: 'Latte art' }, { f: 'lighthouse.webp', a: 'Lighthouse' },
    { f: 'pourover.webp', a: 'Pour-over coffee' }, { f: 'road.webp', a: 'Open road' }, { f: 'fjord.webp', a: 'Fjord' }
  ];
  R.items.push({
    id: 'multi-photo-picker', name: 'Multi-photo picker', group: 'Chat', order: 220,
    tags: ['picker', 'gallery', 'select', 'photos', 'upload', 'create'],
    purpose: 'A 3-column local gallery picker with ordered selection badges, a live count, a maximum cap and a single primary action. Used by Create post, reel and story editors; selection order is visible so the first picked photo becomes the cover.',
    controls: [
      { key: 'max', label: 'Maximum', type: 'select', options: ['4', '6', '9'], def: '4' },
      { key: 'preset', label: 'Starting selection', type: 'select', options: ['three', 'none', 'full'], def: 'three' }
    ],
    attributes: [
      ['class="orbit-c-picker"', 'section', 'r20 surface panel with 12 px padding; grid is 3 columns with 4 px gaps and square r12 tiles.'],
      ['class="orbit-c-picker__tile"', 'button[aria-pressed]', 'Gallery tile; selected tiles get a cobalt ring and an ordered 22 px cobalt badge number.'],
      ['data-max', '4 | 6 | 9', 'Selection cap; extra taps are refused and announced in the polite status line.'],
      ['class="orbit-c-picker__cta"', 'button', 'One primary action ("Add 3 photos") disabled while nothing is selected.']
    ],
    events: 'Tapping tiles toggles selection up to the cap; badges renumber after a deselection. The status line announces "3 of 4 selected" or "Maximum 4 photos" through aria-live, and the call to action label updates. Light haptic tick on each pick.',
    tweak: 'Change max and the starting preset; replace PHOTOS with your own gallery array. The CTA label is computed from the selection count, so it always matches the action.',
    tokens: ['--surface', '--surface-2', '--hairline', '--cobalt', '--on-cobalt', '--r-dialog', '--r-md', '--d2'],
    source: 'Pattern adapted from shadcn/ui and Radix Themes selection grids (MIT) plus the Soft Signal create-sheet recipe. No third-party code vendored; local photos from the showcase asset pack.',
    compose: 'MultiPhotoPicker in :feature:create: LazyVerticalGrid(columns = GridCells.Fixed(3), horizontalArrangement = 4.dp), each tile Box with AsyncImage, selected border + numbered Badge; rememberSaveable list of media ids; Button enabled when selection is not empty.',
    alternative: 'Web: this snippet + small selection script; can back with <input type="file" multiple accept="image/*"> for real uploads. Rust: Leptos/Yew grid with a Vec<MediaId> signal and drag/drop fallback.',
    render: function (p) {
      var max = Number(p.max) || 4;
      var picks = p.preset === 'none' ? [] : (p.preset === 'full' ? PHOTOS.slice(0, max).map(function (_, i) { return i; }) : [0, 2, 3]);
      var tiles = PHOTOS.map(function (ph, i) {
        var order = picks.indexOf(i);
        var sel = order >= 0;
        return '<button class="orbit-c-picker__tile' + (sel ? ' is-selected' : '') + '" type="button" data-index="' + i + '" aria-pressed="' + (sel ? 'true' : 'false') + '" aria-label="' + K.esc(ph.a) + (sel ? ', selected number ' + (order + 1) : '') + '">' +
          K.photo(ph.f, '') +
          '<span class="orbit-c-picker__check" aria-hidden="true">' + (sel ? String(order + 1) : '') + '</span>' +
          '</button>';
      }).join('');
      var n = picks.length;
      return '<section class="orbit-c-picker" aria-label="Choose photos" data-max="' + max + '">' +
        '<header class="orbit-c-picker__head"><div><p class="orbit-c-picker__title">Choose photos</p><p class="orbit-c-picker__sub orbit-c-tnum">Up to ' + max + ' from your gallery</p></div>' +
          '<span class="orbit-c-picker__count orbit-c-tnum" aria-hidden="true">' + n + '/' + max + '</span></header>' +
        '<div class="orbit-c-picker__grid">' + tiles + '</div>' +
        '<footer class="orbit-c-picker__foot">' +
          '<p class="orbit-c-picker__status orbit-c-tnum" role="status" aria-live="polite">' + n + ' of ' + max + ' selected</p>' +
          '<button class="orbit-c-picker__cta" type="button"' + (n === 0 ? ' disabled' : '') + '>' + (n === 0 ? 'Select photos' : 'Add ' + n + (n === 1 ? ' photo' : ' photos')) + '</button>' +
        '</footer>' +
        '</section>';
    },
    mount: function (root, p, api) {
      var panel = root.querySelector('.orbit-c-picker');
      if (!panel) return;
      var max = Number(p.max) || 4;
      var tiles = Array.prototype.slice.call(panel.querySelectorAll('.orbit-c-picker__tile'));
      var countEl = panel.querySelector('.orbit-c-picker__count');
      var statusEl = panel.querySelector('.orbit-c-picker__status');
      var cta = panel.querySelector('.orbit-c-picker__cta');
      var order = [];
      tiles.forEach(function (t, i) { if (t.getAttribute('aria-pressed') === 'true') order.push(i); });
      function sync() {
        tiles.forEach(function (t, i) {
          var idx = order.indexOf(i);
          var on = idx >= 0;
          t.classList.toggle('is-selected', on);
          t.setAttribute('aria-pressed', on ? 'true' : 'false');
          var label = PHOTOS[i].a + (on ? ', selected number ' + (idx + 1) : '');
          t.setAttribute('aria-label', label);
          var badge = t.querySelector('.orbit-c-picker__check');
          if (badge) badge.textContent = on ? String(idx + 1) : '';
        });
        if (countEl) countEl.textContent = order.length + '/' + max;
        if (statusEl) statusEl.textContent = order.length + ' of ' + max + ' selected';
        if (cta) {
          cta.disabled = order.length === 0;
          cta.textContent = order.length === 0 ? 'Select photos' : 'Add ' + order.length + (order.length === 1 ? ' photo' : ' photos');
        }
      }
      tiles.forEach(function (tile, i) {
        tile.addEventListener('click', function () {
          var idx = order.indexOf(i);
          if (idx >= 0) {
            order.splice(idx, 1);
          } else if (order.length >= max) {
            if (statusEl) statusEl.textContent = 'Maximum ' + max + ' photos reached';
            api.vibrate(8);
            return;
          } else {
            order.push(i);
          }
          sync();
          api.vibrate(8);
        });
      });
      if (cta) cta.addEventListener('click', function () {
        if (!cta.disabled) api.toast(order.length + ' photos added');
      });
      sync();
    }
  });
})();
