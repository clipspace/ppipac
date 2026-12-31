(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PHOTOS = [
    { f: 'lake.webp', a: 'Lake at dusk' },
    { f: 'valley.webp', a: 'Valley trail' },
    { f: 'sq-fjord.webp', a: 'Fjord lookout' },
    { f: 'cafe.webp', a: 'Cafe table' },
    { f: 'latte.webp', a: 'Latte art' },
    { f: 'lighthouse.webp', a: 'Lighthouse' }
  ];
  R.items.push({
    id: 'album-grid', name: 'Album grid', group: 'Chat', order: 210,
    tags: ['album', 'photos', 'grid', 'upload', 'media', 'bubble'],
    purpose: 'A 2-column photo album inside a chat bubble: 4 px gaps, 12 px tile radius, 16 px media radius, an optional "+N" scrim on the last tile and an upload progress bar pinned to the tile bottom.',
    controls: [
      { key: 'count', label: 'Photos', type: 'select', options: ['2', '3', '4', '6'], def: '4' },
      { key: 'overlay', label: 'Last tile overlay', type: 'select', options: ['none', '+2', '+4'], def: '+2' },
      { key: 'state', label: 'State', type: 'select', options: ['complete', 'uploading'], def: 'complete' },
      { key: 'progress', label: 'Upload progress', type: 'range', min: 0, max: 100, step: 1, def: 64, unit: '%' }
    ],
    attributes: [
      ['class="orbit-c-album-bubble"', 'wrapper', 'Incoming bubble surface-2 with 4 px inner gutter and r20; the album grid itself uses r16 media radius.'],
      ['class="orbit-c-album"', 'grid', '2 columns, 4 px gap, square tiles r12; count 3 leaves the fourth slot empty, count 6 adds a third row.'],
      ['class="orbit-c-album__more"', 'scrim pill', 'Centered "+N" on a 55% dark scrim when more photos exist than tiles shown.'],
      ['class="orbit-c-album__upload"', 'overlay', 'Bottom scrim with a 2 px cobalt progress line and tabular percent label while uploading.']
    ],
    events: 'Tapping a tile opens the lightbox at that photo (vibrates here). Upload overlay is presentational; in the app it follows the multipart upload and disappears on success, leaving the full grid.',
    tweak: 'Change the photo list or count, toggle overlay text, set state=uploading and scrub progress. Swap the PHOTOS array and asset paths; keep tiles square and gaps 4 px.',
    tokens: ['--surface-2', '--cobalt', '--scrim', '--r-bubble', '--r-media', '--r-md', '--fs-caption'],
    source: 'Orbit album recipe. Grid-with-overflow tile pattern compared with shadcn/ui Aspect Ratio and Radix Themes (MIT) examples; media assets are the showcase local photos.',
    compose: 'AlbumBubble in :feature:chat: Box with Grid 2 columns (4.dp spacing), each tile AsyncImage with clip(RoundedCornerShape(12.dp)), last tile Box with scrim + Text("+N"); upload overlay LinearProgressIndicator(height = 2.dp) aligned BottomStart.',
    alternative: 'Web: CSS grid snippet; lightbox is a separate component. Rust: Leptos/Yew grid with a static asset handler or object storage URLs; no JS needed except lightbox open.',
    render: function (p) {
      var count = Number(p.count) || 4;
      var uploading = p.state === 'uploading';
      var progress = Number(p.progress);
      var tiles = [];
      for (var i = 0; i < count; i++) {
        var ph = PHOTOS[i % PHOTOS.length];
        var last = i === count - 1;
        var inner = K.photo(ph.f, ph.a);
        if (last && uploading) {
          inner += '<span class="orbit-c-album__upload" aria-hidden="true"><span class="orbit-c-album__upload-track"><span class="orbit-c-album__upload-fill" style="width:' + progress + '%"></span></span><span class="orbit-c-album__upload-pct orbit-c-tnum">' + progress + '%</span></span><span class="orbit-c-sr">Uploading, ' + progress + '%</span>';
        } else if (last && p.overlay !== 'none') {
          inner += '<span class="orbit-c-album__more">' + K.esc(p.overlay) + '</span>';
        }
        tiles.push('<button class="orbit-c-album__tile" type="button" aria-label="' + K.esc(ph.a) + ', photo ' + (i + 1) + ' of ' + count + '">' + inner + '</button>');
      }
      return '<div class="orbit-c-album-bubble orbit-c-msg orbit-c-msg--in" data-count="' + count + '" data-state="' + p.state + '">' +
        '<div class="orbit-c-album orbit-c-album--' + count + '">' + tiles.join('') + '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      Array.prototype.forEach.call(root.querySelectorAll('.orbit-c-album__tile'), function (b) {
        b.addEventListener('click', function () { api.vibrate(8); });
      });
    }
  });
})();
