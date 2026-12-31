(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PHOTOS = [
    { f: 'sq-fjord.webp', a: 'Fjord lookout' }, { f: 'sq-golden.webp', a: 'Golden meadow' }, { f: 'sq-waves.webp', a: 'Waves on stone' },
    { f: 'cafe.webp', a: 'Cafe interior' }, { f: 'latte.webp', a: 'Latte art' }, { f: 'sq-latte.webp', a: 'Coffee cup' },
    { f: 'sq-falls.webp', a: 'Forest waterfall' }, { f: 'sq-lighthouse.webp', a: 'Lighthouse cliff' }, { f: 'valley.webp', a: 'Valley trail' },
    { f: 'road.webp', a: 'Open road' }, { f: 'lighthouse.webp', a: 'Lighthouse at sea' }, { f: 'pourover.webp', a: 'Pour-over coffee' }
  ];
  R.items.push({
    id: 'gallery-grid', name: 'Gallery grid', group: 'Media', order: 320,
    tags: ['profile', 'saved', 'grid', 'tiles', 'media', 'reels'],
    purpose: 'The square media grid for Profile and Saved: 4 px gaps, r12 tiles, optional reel play badges top-right and like/view counts that fade in on hover or keyboard focus. Three columns on compact, four on expanded.',
    controls: [
      { key: 'columns', label: 'Columns', type: 'select', options: ['3', '4'], def: '3' },
      { key: 'count', label: 'Tiles', type: 'select', options: ['6', '9', '12'], def: '9' },
      { key: 'badges', label: 'Reel badges', type: 'toggle', def: true },
      { key: 'overlays', label: 'Counts on hover/focus', type: 'toggle', def: true }
    ],
    attributes: [
      ['class="orbit-c-gallery"', 'grid', 'Square grid, gap 4 px, tiles r12; column count set by --orbit-gallery-cols (3 or 4).'],
      ['class="orbit-c-gallery__tile"', 'button', 'Aspect-ratio 1 media tile; opens post, lightbox or reel for that index.'],
      ['class="orbit-c-gallery__badge"', 'span', 'Top-right dark scrim circle with play glyph for reel tiles; pairs with the count overlay on focus.'],
      ['class="orbit-c-gallery__stats"', 'span', 'Heart glyph + tabular count at bottom-left, opacity 0 until :hover, :focus-visible or focus-within.']
    ],
    events: 'Clicking or pressing Enter on a tile opens the matching post or reel (light haptic here). Hover and keyboard focus reveal the play badge and count overlay; counts are never the only cue because the badge and aria-label also state them.',
    tweak: 'Change columns/count and toggle badges or overlays. Swap the PHOTOS array for real media; keep tiles square with r12 and gap 4 so grids align across Profile and Saved.',
    tokens: ['--r-md', '--hairline', '--scrim', '--surface-2', '--on-cobalt', '--fs-caption'],
    source: 'Orbit profile grid recipe from the Soft Signal spec. Square-tile overlay patterns compared with shadcn/ui and Radix Themes (MIT); local square assets, original markup.',
    compose: 'ProfileMediaGrid in :feature:profile: LazyVerticalGrid(columns = GridCells.Fixed(if (expanded) 4 else 3), horizontalArrangement = 4.dp, verticalArrangement = 4.dp), each tile Box aspectRatio(1f).clip(RoundedCornerShape(12.dp)), AsyncImage, optional play Badge top-end and count row on hover/focus.',
    alternative: 'Web: CSS grid snippet; can back with a lightbox library or CSS :has for selection. Rust: Leptos/Yew grid fed by /users/{handle} or /saved?type=posts|reels.',
    render: function (p) {
      var count = Number(p.count) || 9;
      var cols = Number(p.columns) || 3;
      var tiles = [];
      for (var i = 0; i < count; i++) {
        var ph = PHOTOS[i % PHOTOS.length];
        var isReel = i % 4 === 1;
        var likes = 64 + ((i * 37) % 420);
        tiles.push('<button class="orbit-c-gallery__tile" type="button" style="--i:' + i + '" aria-label="' + K.esc(ph.a) + (isReel ? ', reel' : ', post') + ', ' + likes + ' likes">' +
          K.photo(ph.f, '') +
          (p.badges && isReel ? '<span class="orbit-c-gallery__badge" aria-hidden="true">' + K.icon('play', 12) + '</span>' : '') +
          (p.overlays ? '<span class="orbit-c-gallery__stats orbit-c-tnum" aria-hidden="true">' + K.icon('heart', 13) + '<span>' + likes + '</span></span>' : '') +
          '</button>');
      }
      return '<div class="orbit-c-gallery" style="--orbit-gallery-cols:' + cols + '" data-cols="' + cols + '" data-count="' + count + '">' + tiles.join('') + '</div>';
    },
    mount: function (root, p, api) {
      Array.prototype.forEach.call(root.querySelectorAll('.orbit-c-gallery__tile'), function (t) {
        t.addEventListener('click', function () { api.vibrate(8); });
      });
    }
  });
})();
