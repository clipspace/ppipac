(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var ALL = [
    { key: 'photo', icon: 'image', label: 'Photo' }, { key: 'camera', icon: 'camera', label: 'Camera' },
    { key: 'reel', icon: 'reels', label: 'Reel' }, { key: 'poll', icon: 'poll', label: 'Poll' },
    { key: 'voice', icon: 'voice', label: 'Voice' }, { key: 'doc', icon: 'doc', label: 'Document' },
    { key: 'contact', icon: 'contact', label: 'Contact' }, { key: 'location', icon: 'location', label: 'Location' }
  ];
  var SETS = {
    all: ALL,
    'media-only': ALL.filter(function (t) { return ['photo', 'camera', 'reel', 'doc'].indexOf(t.key) >= 0; }),
    minimal: ALL.filter(function (t) { return ['photo', 'camera', 'location'].indexOf(t.key) >= 0; })
  };
  R.items.push({
    id: 'attachment-sheet', name: 'Attachment sheet', group: 'Overlays', order: 340,
    tags: ['sheet', 'attach', 'share', 'photo', 'poll', 'voice', 'location'],
    purpose: 'The r28 bottom sheet opened from the composer plus button: drag handle, title and a 4-column grid of 76 px surface-2 tiles (icon 24 + label 12). Unsupported tiles are simply omitted by the capabilities set so the grid never shows fake actions.',
    controls: [
      { key: 'title', label: 'Title', type: 'text', def: 'Share', maxlength: 20 },
      { key: 'tiles', label: 'Capabilities', type: 'select', options: [{ value: 'all', label: 'All 8 tiles' }, { value: 'media-only', label: 'Media only (4)' }, { value: 'minimal', label: 'Minimal (3)' }], def: 'all' }
    ],
    attributes: [
      ['class="orbit-c-attachment"', 'role="dialog"', 'r28 top sheet on --surface with e2 shadow, handle 40 x 4 px and 16 px padding.'],
      ['class="orbit-c-attachment__tiles"', '4-column grid', 'Tiles are 76 px min-height, r16, surface-2 with a 24 px icon and 12 px label.'],
      ['class="orbit-c-attachment__tile is-selected"', 'button[aria-pressed]', 'Selected tile switches to cobalt-tint and cobalt tint text; tapping toggles exclusively.'],
      ['data-tiles', 'all | media-only | minimal', 'Capability mirror; omitted tiles are not rendered at all.']
    ],
    events: 'Tapping a tile selects it (light haptic) and would open the matching picker or camera. Close button dismisses the sheet; the catalog preview keeps it docked in a stage so states stay comparable.',
    tweak: 'Change the title and capabilities set; filter ALL to add or remove tiles. Keep tile labels one short word and keep four columns so the last row aligns.',
    tokens: ['--surface', '--surface-2', '--cobalt-tint', '--cobalt-tint-text', '--e2', '--r-sheet', '--r-media'],
    source: 'Orbit attachment sheet recipe from the Soft Signal spec. Bottom-sheet handle/detent pattern adapted from Vaul (MIT, https://github.com/emilkowalski/vaul) and Radix Dialog (MIT); CSS and grid are original.',
    compose: 'AttachmentSheet in :feature:chat: ModalBottomSheet(onDismissRequest, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp), dragHandle = Handle) with LazyVerticalGrid(4 columns) of 76.dp tiles; omit tiles when capability is false.',
    alternative: 'Web: this stage + <dialog> or a fixed bottom sheet; Vaul (MIT) or Shoelace sl-drawer if you want drag physics. Rust: Leptos/Yew bottom sheet toggled by a signal; same grid.',
    render: function (p) {
      var set = SETS[p.tiles] || ALL;
      var tiles = set.map(function (t) {
        return '<button class="orbit-c-attachment__tile" type="button" data-tile="' + t.key + '" aria-pressed="false">' +
          K.icon(t.icon, 24) + '<span>' + t.label + '</span></button>';
      }).join('');
      return '<div class="orbit-c-stage orbit-c-stage--sheet orbit-c-stage--attachment">' +
        '<section class="orbit-c-attachment" role="dialog" aria-label="' + K.esc(p.title || 'Share') + '" data-tiles="' + p.tiles + '">' +
          '<span class="orbit-c-attachment__handle" aria-hidden="true"></span>' +
          '<header class="orbit-c-attachment__head"><h3 class="orbit-c-attachment__title">' + K.esc(p.title || 'Share') + '</h3>' +
            '<button class="orbit-c-icon-btn orbit-c-attachment__close" type="button" aria-label="Close attachment sheet">' + K.icon('close', 20) + '</button></header>' +
          '<div class="orbit-c-attachment__tiles">' + tiles + '</div>' +
        '</section>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var tiles = Array.prototype.slice.call(root.querySelectorAll('.orbit-c-attachment__tile'));
      tiles.forEach(function (tile) {
        tile.addEventListener('click', function () {
          var was = tile.getAttribute('aria-pressed') === 'true';
          tiles.forEach(function (t) { t.setAttribute('aria-pressed', 'false'); t.classList.remove('is-selected'); });
          if (!was) { tile.setAttribute('aria-pressed', 'true'); tile.classList.add('is-selected'); }
          api.vibrate(8);
        });
      });
      var close = root.querySelector('.orbit-c-attachment__close');
      if (close) close.addEventListener('click', function () { api.vibrate(8); });
    }
  });
})();
