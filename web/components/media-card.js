(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'media-card', name: 'Media card', group: 'Media', order: 290,
    tags: ['feed', 'post', 'photo', 'carousel', 'like', 'bookmark', 'comment'],
    purpose: 'The frameless feed post: header, 4:5 media with carousel dots and a "1/4" pill, 44 px action row with like, comment, share and bookmark, and a two-line caption with a "more" toggle. No card, border or shadow, separated by whitespace and a hairline.',
    controls: [
      { key: 'author', label: 'Author', type: 'text', def: 'Mira Kovář', maxlength: 24 },
      { key: 'caption', label: 'Caption', type: 'text', def: 'Morning light on the lake. Saved you a seat by the pier, bring the blue blanket.', maxlength: 110 },
      { key: 'media', label: 'Media', type: 'select', options: ['single', 'carousel'], def: 'carousel' },
      { key: 'liked', label: 'Liked', type: 'toggle', def: false },
      { key: 'saved', label: 'Saved', type: 'toggle', def: false },
      { key: 'likes', label: 'Likes', type: 'text', def: '128', maxlength: 7 },
      { key: 'clamped', label: 'Clamp caption to 2 lines', type: 'toggle', def: true }
    ],
    attributes: [
      ['class="orbit-c-post"', 'article', 'Frameless feed unit; hairline divider sits below, no card radius or shadow on the post itself.'],
      ['class="orbit-c-post__media"', 'button[aria-label]', '4:5 media with r20 and 12 px side gutter; double-click or double-tap toggles like; carousel dots + "1/4" pill live inside.'],
      ['class="orbit-c-post__act is-active"', 'button[aria-pressed]', 'Action row with 44 px icon targets; liked heart and saved bookmark fill with cobalt and update count/aria-label.'],
      ['class="orbit-c-post__caption-text is-clamped"', 'p', 'Clamped to 2 lines when clamped=true; the adjacent "more" button expands to full text and switches to "less".']
    ],
    events: 'Like (button or media double-click) toggles aria-pressed, fills the heart, increments the count and plays a spring pop; bookmark toggles saved. The "more" button toggles clamp + aria-expanded. Light haptic tick on like/save. Reduced motion skips the pop.',
    tweak: 'Change author, caption, likes and media kind; toggle liked/saved for state previews. Replace the img with your own 4:5 asset; keep media radius 20 and no border or shadow.',
    tokens: ['--bg', '--surface-2', '--hairline', '--cobalt-text', '--text-3', '--r-bubble', '--d3', '--danger'],
    source: 'Orbit PostCard recipe from the Soft Signal spec. Action row and caption clamping patterns compared with shadcn/ui Card (MIT) and Radix Themes (MIT); local assets, original markup.',
    compose: 'PostCard in :feature:feed: Column with header Row (OrbitAvatar 40.dp, name + time, IconButton MoreVert), Box 4:5 clip(RoundedCornerShape(20.dp)) with AsyncImage + pointerInput detectTapGestures(onDoubleTap = like), Row actions 48.dp, caption Text(maxLines = if expanded Int.MAX_VALUE else 2).',
    alternative: 'Web: this article snippet; double-click handler plus buttons; React/Vue state for liked/saved/expanded. Rust: Leptos/Yew component with optimistic signals posted to /posts/{id}/like and /save.',
    render: function (p) {
      var liked = !!p.liked;
      var saved = !!p.saved;
      var likes = String(p.likes || '128');
      var carousel = p.media === 'carousel';
      var captionId = 'cat-post-caption';
      var author = K.esc(p.author || 'Mira');
      return '<article class="orbit-c-post" data-liked="' + (liked ? 'true' : 'false') + '" data-saved="' + (saved ? 'true' : 'false') + '">' +
        '<header class="orbit-c-post__head">' +
          K.avatar({ name: p.author || 'Mira', size: 'lg', tone: 1 }) +
          '<div class="orbit-c-post__who"><p class="orbit-c-post__name">' + author + '</p><p class="orbit-c-post__time">2 h</p></div>' +
          '<button class="orbit-c-icon-btn orbit-c-post__more-btn" type="button" aria-label="More options for this post">' + K.icon('more', 20) + '</button>' +
        '</header>' +
        '<button class="orbit-c-post__media" type="button" aria-label="Photo by ' + author + '. Double-click to like.">' +
          K.photo('lake.webp', 'Morning light on a calm lake') +
          '<span class="orbit-c-post__burst" aria-hidden="true">' + K.icon('heart', 72) + '</span>' +
          (carousel ? '<span class="orbit-c-post__dots" aria-hidden="true"><span class="is-active"></span><span></span><span></span><span></span></span>' : '') +
          (carousel ? '<span class="orbit-c-post__count-pill orbit-c-tnum">1/4</span>' : '') +
        '</button>' +
        '<div class="orbit-c-post__actions">' +
          '<button class="orbit-c-icon-btn orbit-c-post__act' + (liked ? ' is-active is-liked' : '') + '" type="button" data-act="like" aria-pressed="' + (liked ? 'true' : 'false') + '" aria-label="Like, ' + likes + ' likes">' + K.icon('heart', 22) + '</button>' +
          '<button class="orbit-c-icon-btn orbit-c-post__act" type="button" data-act="comment" aria-label="Comments, 14 comments">' + K.icon('comment', 22) + '</button>' +
          '<button class="orbit-c-icon-btn orbit-c-post__act" type="button" data-act="share" aria-label="Share post">' + K.icon('share', 22) + '</button>' +
          '<span class="orbit-c-post__spacer"></span>' +
          '<button class="orbit-c-icon-btn orbit-c-post__act' + (saved ? ' is-active is-saved' : '') + '" type="button" data-act="save" aria-pressed="' + (saved ? 'true' : 'false') + '" aria-label="Save post">' + K.icon('bookmark', 22) + '</button>' +
        '</div>' +
        '<div class="orbit-c-post__meta"><span class="orbit-c-post__likes orbit-c-tnum">' + likes + ' likes</span><span aria-hidden="true">, </span><span>14 comments</span></div>' +
        '<div class="orbit-c-post__caption"><p class="orbit-c-post__caption-text' + (p.clamped ? ' is-clamped' : '') + '" id="' + captionId + '"><strong>' + author + '</strong> ' + K.esc(p.caption || '') + '</p>' +
          (p.clamped ? '<button class="orbit-c-post__expand" type="button" aria-expanded="false" aria-controls="' + captionId + '">more</button>' : '') + '</div>' +
        '</article>';
    },
    mount: function (root, p, api) {
      var post = root.querySelector('.orbit-c-post');
      if (!post) return;
      var likeBtn = post.querySelector('[data-act="like"]');
      var saveBtn = post.querySelector('[data-act="save"]');
      var media = post.querySelector('.orbit-c-post__media');
      var burst = post.querySelector('.orbit-c-post__burst');
      var likesEl = post.querySelector('.orbit-c-post__likes');
      var caption = post.querySelector('.orbit-c-post__caption-text');
      var expand = post.querySelector('.orbit-c-post__expand');
      var count = Number((p.likes || '128').replace(/[^0-9]/g, '')) || 0;
      function paintLike() {
        var on = likeBtn.getAttribute('aria-pressed') === 'true';
        likeBtn.classList.toggle('is-active', on);
        likeBtn.classList.toggle('is-liked', on);
        likeBtn.setAttribute('aria-label', 'Like, ' + count + ' likes');
        if (likesEl) likesEl.textContent = count + ' likes';
        post.setAttribute('data-liked', on ? 'true' : 'false');
      }
      function toggleLike() {
        var on = likeBtn.getAttribute('aria-pressed') === 'true';
        likeBtn.setAttribute('aria-pressed', on ? 'false' : 'true');
        count = Math.max(0, count + (on ? -1 : 1));
        paintLike();
        likeBtn.classList.remove('is-pop');
        void likeBtn.offsetWidth;
        likeBtn.classList.add('is-pop');
        api.vibrate(8);
      }
      if (likeBtn) likeBtn.addEventListener('click', toggleLike);
      if (saveBtn) {
        saveBtn.addEventListener('click', function () {
          var on = saveBtn.getAttribute('aria-pressed') === 'true';
          saveBtn.setAttribute('aria-pressed', on ? 'false' : 'true');
          saveBtn.classList.toggle('is-active', !on);
          saveBtn.classList.toggle('is-saved', !on);
          saveBtn.classList.remove('is-pop');
          void saveBtn.offsetWidth;
          saveBtn.classList.add('is-pop');
          post.setAttribute('data-saved', !on ? 'true' : 'false');
          api.vibrate(8);
        });
      }
      if (media) {
        media.addEventListener('dblclick', function (ev) {
          ev.preventDefault();
          if (likeBtn && likeBtn.getAttribute('aria-pressed') !== 'true') toggleLike();
          if (burst) {
            burst.classList.remove('is-bursting');
            void burst.offsetWidth;
            burst.classList.add('is-bursting');
          }
        });
      }
      if (expand && caption) {
        expand.addEventListener('click', function () {
          var clamped = caption.classList.toggle('is-clamped');
          expand.textContent = clamped ? 'more' : 'less';
          expand.setAttribute('aria-expanded', clamped ? 'false' : 'true');
        });
      }
      var moreBtn = post.querySelector('.orbit-c-post__more-btn');
      if (moreBtn) moreBtn.addEventListener('click', function () { api.vibrate(8); });
    }
  });
})();
