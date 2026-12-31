(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var POSTERS = {
    paddle: 'reel-paddle.webp', waves: 'reel-waves.webp', golden: 'reel-golden.webp', falls: 'reel-falls.webp'
  };
  R.items.push({
    id: 'reel-shell', name: 'Reel player shell', group: 'Media', order: 300,
    tags: ['reels', 'video', 'player', '9:16', 'fullscreen', 'actions'],
    purpose: 'A 9:16 reel stage on the #0A0B0D backdrop: top progress hairline and title, right action rail with avatar, like, comment, share, bookmark and spinning audio disc, bottom caption with an "Open chat" pill. The whole shell scales inside the dark stage and works in either theme.',
    controls: [
      { key: 'poster', label: 'Poster', type: 'select', options: ['paddle', 'waves', 'golden', 'falls'], def: 'paddle' },
      { key: 'paused', label: 'Start paused', type: 'toggle', def: false },
      { key: 'liked', label: 'Liked', type: 'toggle', def: false },
      { key: 'saved', label: 'Saved', type: 'toggle', def: false },
      { key: 'muted', label: 'Muted', type: 'toggle', def: true },
      { key: 'handle', label: 'Handle', type: 'text', def: '@mira', maxlength: 20 },
      { key: 'caption', label: 'Caption', type: 'text', def: 'Evening paddle at golden hour. No filter, just the lake.', maxlength: 92 },
      { key: 'likes', label: 'Likes', type: 'text', def: '1,204', maxlength: 8 }
    ],
    attributes: [
      ['class="orbit-c-stage orbit-c-stage--dark orbit-c-reels-stage"', 'wrapper', 'Dark 9:16 stage centered in the card; min-height 470 px; uses --backdrop in both themes.'],
      ['class="orbit-c-reel"', 'role="group" tabindex="0"', 'Focusable player shell; Space or click toggles play/pause, double-click toggles like.'],
      ['class="orbit-c-reel__bar"', 'progress', '2 px top progress hairline; fill is white at 42%.'],
      ['class="orbit-c-reel__act"', 'button[aria-pressed]', '44 px action targets in white; like and save fill when active, counts are tabular 12.'],
      ['class="orbit-c-reel__disc"', 'span', '36 px audio disc that rotates 8 s linear while playing; static under reduced motion.']
    ],
    events: 'Click or Space toggles play/pause with a 64 px play glyph overlay; double-click or the heart button toggles like and updates the count; bookmark and mute toggle aria-pressed. The audio disc spins only while playing. All controls fire a light haptic tick.',
    tweak: 'Swap poster, handle, caption and likes; set start paused for the paused overlay. Replace the img with a muted looping <video>; keep the top/bottom scrims and white text for contrast.',
    tokens: ['--backdrop', '--glass-solid', '--on-cobalt', '--r-bubble', '--r-full', '--d3', '--d5'],
    source: 'Orbit reel screen recipe from the Soft Signal spec. Action-rail and vertical-video overlay patterns compared with shadcn/ui and Radix Themes (MIT); local reel posters, original markup and script.',
    compose: 'ReelPlayerShell in :feature:reels: Box(fillMaxSize, background = Color(0xFF0A0B0D)) with 9:16 content Box, top LinearProgressIndicator(2.dp), right Column of IconButtons and rotating Image(disc, Modifier.rotate(angle)), bottom Column handle + caption + FilledTonalButton "Open chat"; Media3 ExoPlayer under the poster.',
    alternative: 'Web: this shell with <video muted loop playsinline> swapped in; or Shoelace sl-carousel for the pager. Rust: Leptos/Yew shell; media served from the Rust /media/{id} endpoint.',
    render: function (p) {
      var poster = POSTERS[p.poster] || POSTERS.paddle;
      var paused = !!p.paused;
      var liked = !!p.liked;
      var saved = !!p.saved;
      var muted = !!p.muted;
      var likes = String(p.likes || '1,204');
      return '<div class="orbit-c-stage orbit-c-stage--dark orbit-c-reels-stage">' +
        '<div class="orbit-c-reel' + (paused ? ' is-paused' : ' is-playing') + '" role="group" tabindex="0" aria-label="Reel by ' + K.esc(p.handle || '@mira') + '. Press Space to play or pause.">' +
          '<span class="orbit-c-reel__poster">' + K.photo(poster, 'Reel poster: ' + (p.caption || 'reel')) + '</span>' +
          '<span class="orbit-c-reel__scrim orbit-c-reel__scrim--top" aria-hidden="true"></span>' +
          '<span class="orbit-c-reel__scrim orbit-c-reel__scrim--bottom" aria-hidden="true"></span>' +
          '<span class="orbit-c-reel__progress" aria-hidden="true"><span></span></span>' +
          '<div class="orbit-c-reel__top">' +
            '<span class="orbit-c-reel__title">Reels</span>' +
            '<span class="orbit-c-reel__top-actions">' +
              '<button class="orbit-c-reel__icon-btn" type="button" data-act="mute" aria-pressed="' + (muted ? 'true' : 'false') + '" aria-label="' + (muted ? 'Unmute reel' : 'Mute reel') + '">' + K.icon(muted ? 'volume-off' : 'volume', 22) + '</button>' +
              '<button class="orbit-c-reel__icon-btn" type="button" data-act="search" aria-label="Search reels">' + K.icon('search', 22) + '</button>' +
            '</span>' +
          '</div>' +
          '<span class="orbit-c-reel__pause" aria-hidden="true">' + K.icon('play', 30) + '</span>' +
          '<div class="orbit-c-reel__rail">' +
            '<span class="orbit-c-reel__avatar">' + K.avatar({ name: 'Mira', size: 'lg', tone: 1 }) + '</span>' +
            '<button class="orbit-c-reel__act' + (liked ? ' is-active' : '') + '" type="button" data-act="like" aria-pressed="' + (liked ? 'true' : 'false') + '" aria-label="Like reel, ' + likes + ' likes">' + K.icon('heart', 26) + '<span class="orbit-c-reel__act-count orbit-c-tnum">' + likes + '</span></button>' +
            '<button class="orbit-c-reel__act" type="button" data-act="comment" aria-label="Comments, 38 comments">' + K.icon('comment', 26) + '<span class="orbit-c-reel__act-count orbit-c-tnum">38</span></button>' +
            '<button class="orbit-c-reel__act" type="button" data-act="share" aria-label="Share reel">' + K.icon('share', 26) + '<span class="orbit-c-reel__act-count orbit-c-tnum">12</span></button>' +
            '<button class="orbit-c-reel__act' + (saved ? ' is-active' : '') + '" type="button" data-act="save" aria-pressed="' + (saved ? 'true' : 'false') + '" aria-label="Save reel">' + K.icon('bookmark', 26) + '<span class="orbit-c-reel__act-count">Save</span></button>' +
            '<span class="orbit-c-reel__disc" aria-hidden="true">' + K.photo('sq-latte.webp', '') + '</span>' +
          '</div>' +
          '<div class="orbit-c-reel__bottom">' +
            '<p class="orbit-c-reel__handle">' + K.esc(p.handle || '@mira') + '</p>' +
            '<p class="orbit-c-reel__caption">' + K.esc(p.caption || '') + '</p>' +
            '<button class="orbit-c-reel__chat" type="button">Open chat</button>' +
          '</div>' +
        '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var reel = root.querySelector('.orbit-c-reel');
      if (!reel) return;
      function setPaused(paused) {
        reel.classList.toggle('is-paused', paused);
        reel.classList.toggle('is-playing', !paused);
      }
      function togglePlay() {
        var paused = reel.classList.contains('is-paused');
        setPaused(!paused);
        api.vibrate(8);
      }
      reel.addEventListener('click', function (ev) {
        if (ev.target.closest('button')) return;
        togglePlay();
      });
      reel.addEventListener('dblclick', function (ev) {
        if (ev.target.closest('.orbit-c-reel__rail')) return;
        ev.preventDefault();
        var like = reel.querySelector('[data-act="like"]');
        if (like && like.getAttribute('aria-pressed') !== 'true') like.click();
      });
      reel.addEventListener('keydown', function (ev) {
        if (ev.key === ' ' || ev.key === 'Spacebar') {
          if (ev.target !== reel) return;
          ev.preventDefault();
          togglePlay();
        }
      });
      var like = reel.querySelector('[data-act="like"]');
      if (like) {
        var base = Number((p.likes || '1204').replace(/[^0-9]/g, '')) || 1204;
        like.addEventListener('click', function () {
          var on = like.getAttribute('aria-pressed') === 'true';
          like.setAttribute('aria-pressed', on ? 'false' : 'true');
          like.classList.toggle('is-active', !on);
          var n = base + (on ? 0 : 1);
          var count = like.querySelector('.orbit-c-reel__act-count');
          var pretty = n >= 1000 ? (Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
          if (count) count.textContent = !on ? (n === base + 1 && base >= 1000 ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : pretty) : String(base).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
          if (count && base < 1000) count.textContent = String(n);
          like.setAttribute('aria-label', 'Like reel, ' + (on ? base : base + 1) + ' likes');
          api.vibrate(8);
        });
      }
      var save = reel.querySelector('[data-act="save"]');
      if (save) {
        save.addEventListener('click', function () {
          var on = save.getAttribute('aria-pressed') === 'true';
          save.setAttribute('aria-pressed', on ? 'false' : 'true');
          save.classList.toggle('is-active', !on);
          api.vibrate(8);
        });
      }
      var mute = reel.querySelector('[data-act="mute"]');
      if (mute) {
        mute.addEventListener('click', function () {
          var on = mute.getAttribute('aria-pressed') === 'true';
          mute.setAttribute('aria-pressed', on ? 'false' : 'true');
          mute.setAttribute('aria-label', on ? 'Mute reel' : 'Unmute reel');
          mute.innerHTML = K.icon(on ? 'volume' : 'volume-off', 22);
          api.vibrate(8);
        });
      }
      var chat = reel.querySelector('.orbit-c-reel__chat');
      if (chat) chat.addEventListener('click', function () { api.vibrate(8); api.toast('Opening chat from reel'); });
      Array.prototype.forEach.call(reel.querySelectorAll('[data-act="comment"], [data-act="share"], [data-act="search"]'), function (b) {
        b.addEventListener('click', function () { api.vibrate(8); });
      });
    }
  });
})();
