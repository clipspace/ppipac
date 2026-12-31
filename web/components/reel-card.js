(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var POSTERS = {
    paddle: { f: 'reel-paddle.webp', a: 'Paddleboard on a still lake' },
    waves: { f: 'reel-waves.webp', a: 'Waves rolling onto a shore' },
    golden: { f: 'reel-golden.webp', a: 'Golden hour through trees' },
    falls: { f: 'reel-falls.webp', a: 'Waterfall in the forest' }
  };
  R.items.push({
    id: 'reel-card', name: 'Reel card', group: 'Media', order: 280,
    tags: ['reel', 'video', 'poster', 'chat', 'play', 'preview'],
    purpose: 'The 168 x 298 px (9:16) reel preview card that lives in a chat bubble: rounded poster, top-left "Reel" scrim pill, centered 32 px play glyph and a one-line caption below. Tapping opens Reels at that id with a chat context chip.',
    controls: [
      { key: 'poster', label: 'Poster', type: 'select', options: ['paddle', 'waves', 'golden', 'falls'], def: 'paddle' },
      { key: 'caption', label: 'Caption', type: 'text', def: 'Evening paddle, no filter', maxlength: 42 },
      { key: 'badge', label: 'Badge', type: 'text', def: 'Reel', maxlength: 10 }
    ],
    attributes: [
      ['class="orbit-c-reel-card"', 'button', '168 px wide, 9:16 aspect poster r16, overflow hidden; whole card is the play target.'],
      ['class="orbit-c-reel-card__pill"', 'span', 'Top-left scrim pill 12/600 white ("Reel"); pairs with the play glyph for a shape cue.'],
      ['class="orbit-c-reel-card__play"', 'span', 'Centered 32 px glyph over a 48 px scrim circle; never the only affordance.'],
      ['class="orbit-c-reel-card__caption"', 'p', 'One-line caption under the poster, clamped with ellipsis.']
    ],
    events: 'Click or Enter opens the Reels viewer at this id with a chat context chip; a light haptic tick confirms. Press scales the card to .98; reduced motion skips the scale.',
    tweak: 'Swap the poster, badge or caption text. Use the full 9:16 poster with object-fit cover; keep the card at 168 px in chat bubbles and let media cards handle the feed.',
    tokens: ['--r-media', '--scrim', '--on-cobalt', '--cobalt', '--r-full', '--d2'],
    source: 'Orbit reel-in-chat recipe from the Soft Signal spec. Poster-card overlay pattern compared with shadcn/ui Aspect Ratio (MIT); asset photos are local showcase files.',
    compose: 'ReelCardBubble in :feature:chat: Box(Modifier.width(168.dp).aspectRatio(9f / 16f).clip(RoundedCornerShape(16.dp))) with AsyncImage poster, top-start scrim pill Text("Reel"), center Icon(PlayArrow), clickable { onOpenReel(id, chatContext) }.',
    alternative: 'Web: this button + CSS; swap in <video preload="metadata" muted playsinline> for a real looping preview. Rust: Leptos/Yew card linking to /reels/:id; poster served from local media.',
    render: function (p) {
      var poster = POSTERS[p.poster] || POSTERS.paddle;
      var caption = p.caption || 'Evening paddle, no filter';
      var badge = p.badge || 'Reel';
      return '<div class="orbit-c-reel-card-wrap">' +
        '<button class="orbit-c-reel-card" type="button" aria-label="Open reel: ' + K.esc(caption) + '">' +
          '<span class="orbit-c-reel-card__poster">' + K.photo(poster.f, poster.a) + '</span>' +
          '<span class="orbit-c-reel-card__pill">' + K.esc(badge) + '</span>' +
          '<span class="orbit-c-reel-card__play" aria-hidden="true">' + K.icon('play', 26) + '</span>' +
        '</button>' +
        '<p class="orbit-c-reel-card__caption">' + K.esc(caption) + '</p>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var card = root.querySelector('.orbit-c-reel-card');
      if (!card) return;
      card.addEventListener('click', function () {
        card.classList.remove('is-pressed');
        void card.offsetWidth;
        card.classList.add('is-pressed');
        api.vibrate(8);
      });
    }
  });
})();
