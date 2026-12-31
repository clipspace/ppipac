(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PHOTOS = ['fjord.webp', 'reel-golden.webp', 'reel-falls.webp'];
  var CAPTIONS = ['Golden hour, finally.', 'Cold water, warm light.', 'One more from the ridge.'];
  R.items.push({
    id: 'story-viewer', name: 'Story viewer shell', group: 'Media', order: 310,
    tags: ['story', 'viewer', '9:16', 'progress', 'reply', 'loading', 'error', 'offline'],
    purpose: 'Full-bleed 9:16 story viewer on #0A0B0D: three progress bars, avatar and name header, close target, caption, reply pill and tap zones. Ships active, loading, error and offline states in the same shell.',
    controls: [
      { key: 'state', label: 'State', type: 'select', options: ['active', 'loading', 'error', 'offline'], def: 'active' },
      { key: 'index', label: 'Story item', type: 'select', options: ['1', '2', '3'], def: '1' },
      { key: 'paused', label: 'Paused', type: 'toggle', def: false },
      { key: 'name', label: 'Name', type: 'text', def: 'Mira Kovář', maxlength: 24 },
      { key: 'time', label: 'Relative time', type: 'text', def: '3 h', maxlength: 10 },
      { key: 'caption', label: 'Caption', type: 'text', def: 'Golden hour, finally.', maxlength: 56 }
    ],
    attributes: [
      ['class="orbit-c-stage orbit-c-stage--dark orbit-c-story-stage"', 'wrapper', 'Dark 9:16 stage; 100% of the card width capped by aspect-ratio; always dark in both themes.'],
      ['class="orbit-c-story"', 'section[aria-label]', 'Story viewer root; state attribute drives loading, error and offline overlays.'],
      ['class="orbit-c-story__bar"', 'progress x 3', '3 px tall, 2 px gap bars: track white 30%, fill white. Current item animates over 5 s and freezes when paused or reduced motion is on.'],
      ['class="orbit-c-story__zone"', 'button x 2', 'Invisible left/right thirds with aria-labels for previous and next story; center tap toggles pause.'],
      ['class="orbit-c-story__reply"', 'button', '48 px translucent pill "Reply to story" that opens the chat with a story-reply chip.']
    ],
    events: 'Left and right zones move between items and update bars/caption; centre tap toggles pause with a 64 px play glyph; reply pill opens the chat; close and retry fire a haptic tick. Reduced motion disables auto-advance and shows static progress.',
    tweak: 'Switch state between active/loading/error/offline. Change name, time and caption; the caption updates per item when cycling. Replace PHOTOS/CAPTIONS arrays and asset paths.',
    tokens: ['--backdrop', '--scrim', '--on-cobalt', '--r-bubble', '--r-full', '--d4', '--fs-title-sm'],
    source: 'Orbit story viewer recipe from the Soft Signal spec. Progress-bar and overlay-state patterns compared with Radix Progress (MIT) and shadcn/ui (MIT); local story assets, original implementation.',
    compose: 'StoryViewerScreen in :feature:stories: Box(fillMaxSize, background = Color(0xFF0A0B0D)) with Row of LinearProgressIndicator(3.dp, white fills), header Row, AsyncImage content, bottom caption + FilledTonalButton reply; tap zones via pointerInput detectTapGestures; ModalBottomSheet-like scrim for error/offline tiles.',
    alternative: 'Web: this shell over a <dialog> or fixed overlay; swap in <video> or segmented story components. Rust: Leptos/Yew viewer; mark seen via POST /stories/{id}/seen.',
    render: function (p) {
      var idx = Math.min(2, Math.max(0, Number(p.index) - 1));
      var st = p.state;
      var captions = CAPTIONS.slice();
      captions[0] = p.caption || CAPTIONS[0];
      var isPaused = !!p.paused || st !== 'active';
      var bars = [0, 1, 2].map(function (i) {
        var cls = i < idx ? ' is-done' : (i === idx ? ' is-current' : '');
        return '<span class="orbit-c-story__bar' + cls + '"><span class="orbit-c-story__fill"></span></span>';
      }).join('');
      var overlay = '';
      if (st === 'loading') {
        overlay = '<div class="orbit-c-story__overlay orbit-c-story__overlay--loading" role="status">' + K.spinner + '<p>Loading story…</p></div>';
      } else if (st === 'error') {
        overlay = '<div class="orbit-c-story__overlay" role="alert"><span class="orbit-c-story__overlay-icon">' + K.icon('alert', 28) + '</span><h3>Story unavailable</h3><p>This story may have expired or failed to load.</p><button class="orbit-c-story__btn" type="button" data-act="close">Close</button></div>';
      } else if (st === 'offline') {
        overlay = '<div class="orbit-c-story__overlay" role="status"><span class="orbit-c-story__overlay-icon">' + K.icon('wifi-off', 28) + '</span><h3>Stories need a connection</h3><p>Reconnect to watch stories from your friends.</p><button class="orbit-c-story__btn" type="button" data-act="retry">Retry</button></div>';
      }
      return '<div class="orbit-c-stage orbit-c-stage--dark orbit-c-story-stage">' +
        '<section class="orbit-c-story' + (isPaused ? ' is-paused' : '') + '" data-state="' + st + '" aria-label="Story by ' + K.esc(p.name || 'Mira') + '">' +
          '<span class="orbit-c-story__media">' + K.photo(PHOTOS[idx], 'Story photo ' + (idx + 1) + ' by ' + (p.name || 'Mira')) + '</span>' +
          '<span class="orbit-c-story__scrim orbit-c-story__scrim--top" aria-hidden="true"></span>' +
          '<span class="orbit-c-story__scrim orbit-c-story__scrim--bottom" aria-hidden="true"></span>' +
          '<div class="orbit-c-story__bars" role="progressbar" aria-label="Story ' + (idx + 1) + ' of 3" aria-valuemin="1" aria-valuemax="3" aria-valuenow="' + (idx + 1) + '">' + bars + '</div>' +
          '<header class="orbit-c-story__head">' +
            K.avatar({ name: p.name || 'Mira', size: 'lg', tone: 1 }) +
            '<div class="orbit-c-story__who"><p class="orbit-c-story__name">' + K.esc(p.name || 'Mira') + '</p><p class="orbit-c-story__time orbit-c-tnum">' + K.esc(p.time || '3 h') + '</p></div>' +
            '<button class="orbit-c-story__icon-btn" type="button" aria-label="Close story" data-act="close">' + K.icon('close', 22) + '</button>' +
          '</header>' +
          (st === 'active'
            ? '<button class="orbit-c-story__zone orbit-c-story__zone--prev" type="button" aria-label="Previous story" data-act="prev"></button>' +
              '<button class="orbit-c-story__zone orbit-c-story__zone--center" type="button" aria-label="Pause story" data-act="pause"></button>' +
              '<button class="orbit-c-story__zone orbit-c-story__zone--next" type="button" aria-label="Next story" data-act="next"></button>' +
              '<span class="orbit-c-story__pause" aria-hidden="true">' + K.icon('play', 28) + '</span>'
            : '') +
          (st === 'active' || st === 'loading'
            ? '<footer class="orbit-c-story__foot"><p class="orbit-c-story__caption">' + K.esc(captions[idx]) + '</p>' +
              '<button class="orbit-c-story__reply" type="button" data-act="reply">' + K.icon('reply', 16) + '<span>Reply to story</span></button></footer>'
            : '') +
          overlay +
        '</section>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var story = root.querySelector('.orbit-c-story');
      if (!story) return;
      var captions = CAPTIONS.slice();
      captions[0] = p.caption || CAPTIONS[0];
      var idx = Math.min(2, Math.max(0, Number(p.index) - 1));
      var bars = Array.prototype.slice.call(story.querySelectorAll('.orbit-c-story__bar'));
      var captionEl = story.querySelector('.orbit-c-story__caption');
      var name = p.name || 'Mira';
      function paint() {
        bars.forEach(function (b, i) {
          b.classList.toggle('is-done', i < idx);
          var cur = i === idx;
          b.classList.toggle('is-current', cur);
          var fill = b.querySelector('.orbit-c-story__fill');
          if (fill) {
            fill.style.animation = 'none';
            void fill.offsetWidth;
            fill.style.animation = '';
          }
        });
        if (captionEl) captionEl.textContent = captions[idx];
        var progress = story.querySelector('.orbit-c-story__bars');
        if (progress) progress.setAttribute('aria-valuenow', String(idx + 1));
      }
      story.addEventListener('click', function (ev) {
        var actEl = ev.target.closest('[data-act]');
        if (!actEl) return;
        var act = actEl.getAttribute('data-act');
        if (act === 'prev') { idx = (idx + 2) % 3; paint(); api.vibrate(8); }
        else if (act === 'next') { idx = (idx + 1) % 3; paint(); api.vibrate(8); }
        else if (act === 'pause') {
          var paused = story.classList.toggle('is-paused');
          actEl.setAttribute('aria-label', paused ? 'Play story' : 'Pause story');
          api.vibrate(8);
        } else if (act === 'reply') {
          api.vibrate(8);
          api.toast('Reply opens chat with a story chip');
        } else if (act === 'close') {
          api.vibrate(8);
          api.toast('Story closed');
        } else if (act === 'retry') {
          api.vibrate(8);
          api.toast('Retrying story');
        }
      });
    }
  });
})();
