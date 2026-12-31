(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PACKS = {
    Bursts: [
      { kind: 'spark', color: 'var(--cobalt)', label: 'Spark' }, { kind: 'burst', color: 'var(--tone-4)', label: 'Burst' },
      { kind: 'ring', color: 'var(--tone-5)', label: 'Ring' }, { kind: 'wave', color: '#38BDF8', label: 'Wave' },
      { kind: 'spark', color: 'var(--tone-3)', label: 'Star' }, { kind: 'burst', color: 'var(--tone-2)', label: 'Sun' },
      { kind: 'arrow', color: 'var(--tone-5)', label: 'Arrow' }, { kind: 'ring', color: 'var(--cobalt)', label: 'Loop' }
    ],
    Faces: [
      { kind: 'face', color: 'var(--tone-4)', label: 'Happy' }, { kind: 'wink', color: 'var(--cobalt)', label: 'Wink' },
      { kind: 'face', color: 'var(--tone-5)', label: 'Smile' }, { kind: 'wink', color: 'var(--tone-3)', label: 'Cheeky' },
      { kind: 'face', color: '#38BDF8', label: 'Cool' }, { kind: 'face', color: 'var(--tone-2)', label: 'Grins' },
      { kind: 'wink', color: 'var(--tone-4)', label: 'Playful' }, { kind: 'face', color: 'var(--cobalt)', label: 'Joy' }
    ],
    Things: [
      { kind: 'leaf', color: 'var(--tone-5)', label: 'Leaf' }, { kind: 'cloud', color: '#38BDF8', label: 'Cloud' },
      { kind: 'moon', color: 'var(--cobalt)', label: 'Moon' }, { kind: 'arrow', color: 'var(--tone-4)', label: 'Paper plane' },
      { kind: 'cloud', color: 'var(--tone-3)', label: 'Breeze' }, { kind: 'leaf', color: 'var(--tone-2)', label: 'Sprout' },
      { kind: 'moon', color: 'var(--tone-3)', label: 'Night' }, { kind: 'spark', color: 'var(--tone-4)', label: 'Glow' }
    ]
  };
  var PACK_NAMES = ['Bursts', 'Faces', 'Things'];
  R.items.push({
    id: 'sticker-picker', name: 'Sticker picker', group: 'Media', order: 330,
    tags: ['stickers', 'picker', 'packs', 'chat', 'drawing'],
    purpose: 'A sticker sheet with three packs (Bursts, Faces, Things) of eight original drawn stickers each. Pack tabs sit above a 4-column grid of 64 px tiles; a picked sticker highlights with cobalt-tint and a check cue.',
    controls: [
      { key: 'pack', label: 'Starting pack', type: 'select', options: ['Bursts', 'Faces', 'Things'], def: 'Bursts' },
      { key: 'size', label: 'Sticker size', type: 'select', options: ['sm', 'md'], def: 'md' }
    ],
    attributes: [
      ['class="orbit-c-stickers"', 'section', 'r20 surface panel with hairline border and 12 px padding.'],
      ['class="orbit-c-stickers__tab"', 'button[aria-pressed]', 'Pack switcher; active tab gets cobalt-tint fill and 600 weight.'],
      ['class="orbit-c-stickers__tile"', 'button[aria-pressed]', '64 px square tile on surface-2 with r16; selected tile uses cobalt ring and tint.'],
      ['class="orbit-c-sticker-art"', 'svg', 'Original 64-grid sticker drawings using Orbit palette tokens; decorative, labelled by the tile.']
    ],
    events: 'Pack tabs swap the visible grid with a 160 ms fade/instant reduced-motion switch. Tapping a sticker selects it exclusively, updates aria-pressed and fires a light haptic tick; tapping again deselects.',
    tweak: 'Add a pack by extending PACKS with eight sticker entries; reuse K.sticker(kind, color) or supply your own 64-grid SVG. Keep tile min size 56 px so touch targets stay comfortable.',
    tokens: ['--surface', '--surface-2', '--cobalt', '--cobalt-tint', '--tone-1..6', '--r-media', '--d2'],
    source: 'Orbit sticker sheet, original. Pack-tab + emoji/sticker grid pattern compared with Shoelace sl-tab-group (MIT) and Radix Tabs (MIT); sticker drawings created for Orbit, no third-party sticker art.',
    compose: 'StickerPicker in :feature:chat: Column with ScrollableTabRow of packs and LazyVerticalGrid(4 columns) of sticker Image assets (vector drawables converted from the same SVGs); selected sticker gets border + tinted container.',
    alternative: 'Web: this snippet; swap K.sticker for <img src="stickers/*.svg"> or an emoji picker like <emoji-picker-element> (MIT). Rust: Leptos/Yew grid with the sticker SVGs served as static assets.',
    render: function (p) {
      var pack = PACKS[p.pack] ? p.pack : 'Bursts';
      var tabs = PACK_NAMES.map(function (n) {
        return '<button class="orbit-c-stickers__tab" type="button" role="tab" aria-selected="' + (n === pack ? 'true' : 'false') + '" data-pack="' + n + '">' + n + '</button>';
      }).join('');
      var panels = PACK_NAMES.map(function (n) {
        var tiles = PACKS[n].map(function (s, i) {
          return '<button class="orbit-c-stickers__tile orbit-c-stickers__tile--' + p.size + '" type="button" data-sticker="' + n + '-' + i + '" aria-pressed="false" aria-label="Sticker: ' + s.label + '">' + K.sticker(s.kind, s.color) + '<span class="orbit-c-stickers__tick" aria-hidden="true">' + K.icon('check', 12) + '</span></button>';
        }).join('');
        return '<div class="orbit-c-stickers__grid" role="tabpanel" aria-label="' + n + ' stickers" data-panel="' + n + '"' + (n === pack ? '' : ' hidden') + '>' + tiles + '</div>';
      }).join('');
      return '<section class="orbit-c-stickers" aria-label="Sticker picker" data-pack="' + pack + '">' +
        '<div class="orbit-c-stickers__head"><p class="orbit-c-stickers__title">Stickers</p>' +
          '<div class="orbit-c-stickers__tabs" role="tablist" aria-label="Sticker packs">' + tabs + '</div>' +
        '</div>' + panels +
        '</section>';
    },
    mount: function (root, p, api) {
      var sheet = root.querySelector('.orbit-c-stickers');
      if (!sheet) return;
      var tabs = Array.prototype.slice.call(sheet.querySelectorAll('.orbit-c-stickers__tab'));
      var panels = Array.prototype.slice.call(sheet.querySelectorAll('.orbit-c-stickers__grid'));
      tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
          var name = tab.getAttribute('data-pack');
          tabs.forEach(function (t) { t.setAttribute('aria-selected', t === tab ? 'true' : 'false'); });
          panels.forEach(function (panel) { panel.hidden = panel.getAttribute('data-panel') !== name; });
          sheet.setAttribute('data-pack', name);
          api.vibrate(8);
        });
      });
      Array.prototype.forEach.call(sheet.querySelectorAll('.orbit-c-stickers__tile'), function (tile) {
        tile.addEventListener('click', function () {
          var panel = tile.closest('.orbit-c-stickers__grid');
          var was = tile.getAttribute('aria-pressed') === 'true';
          Array.prototype.forEach.call((panel || sheet).querySelectorAll('.orbit-c-stickers__tile'), function (t) {
            t.setAttribute('aria-pressed', 'false');
            t.classList.remove('is-selected');
          });
          if (!was) {
            tile.setAttribute('aria-pressed', 'true');
            tile.classList.add('is-selected');
          }
          api.vibrate(8);
        });
      });
    }
  });
})();
