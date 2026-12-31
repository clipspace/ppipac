(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PRESETS = {
    feed: { icon: 'grid', title: 'Couldn\u2019t load your feed.', body: 'Check your connection and try again.', action: 'Retry' },
    chats: { icon: 'chats', title: 'Couldn\u2019t load chats.', body: 'Check your connection and try again.', action: 'Retry' },
    messages: { icon: 'comment', title: 'Couldn\u2019t load messages.', body: 'Check your connection and try again.', action: 'Retry' },
    upload: { icon: 'upload', title: 'Couldn\u2019t upload this photo.', body: 'Check your connection, then try again.', action: 'Retry upload' }
  };
  R.items.push({
    id: 'error-state', name: 'Error state', group: 'Feedback', order: 400,
    tags: ['error', 'retry', 'failed', 'connection', 'offline'],
    purpose: 'A named failure with the next step and one Retry action. The copy says what failed and what to do ("Couldn\u2019t load chats. Check your connection and try again.") and never says "Oops"; the retry button shows a spinner in place while working.',
    controls: [
      { key: 'preset', label: 'Scenario', type: 'select', options: [{ value: 'feed', label: 'Feed failed' }, { value: 'chats', label: 'Chats failed' }, { value: 'messages', label: 'Messages failed' }, { value: 'upload', label: 'Upload failed' }], def: 'chats' }
    ],
    attributes: [
      ['class="orbit-c-error"', 'role="alert"', 'Announces the failure; centered column capped at 320 px.'],
      ['class="orbit-c-error__art"', 'span', '72 px surface-2 circle with a 28 px danger alert glyph: colour plus glyph, never colour alone.'],
      ['class="orbit-c-error__retry"', 'button', 'Primary or secondary retry; sets disabled + aria-busy and swaps label to "Retrying…" with a spinner in place.'],
      ['data-preset', 'feed | chats | messages | upload', 'Matches the error strings in the spec copy table.']
    ],
    events: 'Retry disables itself, shows a 16 px spinner in place for about one second and restores the label. Light haptic tick on press. In the app, retry re-runs the failed request and keeps the previous content visible where possible.',
    tweak: 'Switch scenario; keep the title as "Couldn\u2019t <verb> <thing>." and the body as the next step. Wire retry to your fetch/mutation and show the inline spinner only while the request runs.',
    tokens: ['--surface-2', '--danger', '--text-2', '--cobalt', '--on-cobalt', '--r-full', '--r-btn', '--d3'],
    source: 'Orbit error-state recipe from the Soft Signal spec. Retry-in-place pattern compared with shadcn/ui and Radix Themes (MIT); original markup and copy.',
    compose: 'ErrorState in :core:designsystem: Column centered with Box(72.dp, surface2) Icon Alert 28.dp tinted danger, titleSmall, body text-2, Button with CircularProgressIndicator(16.dp) when retrying; contentDescription names the failed action.',
    alternative: 'Web: this section; wire retry to fetch/React Query mutation reset. Rust: Leptos/Yew component driven by a Resource error variant, retry calls refetch.',
    render: function (p) {
      var preset = PRESETS[p.preset] || PRESETS.chats;
      return '<section class="orbit-c-error" role="alert" data-preset="' + p.preset + '">' +
        '<span class="orbit-c-error__art" aria-hidden="true">' + K.icon(preset.icon, 28) + '</span>' +
        '<h3 class="orbit-c-error__title">' + K.esc(preset.title) + '</h3>' +
        '<p class="orbit-c-error__body">' + K.esc(preset.body) + '</p>' +
        '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-btn--sm orbit-c-error__retry" type="button">' + K.esc(preset.action) + '</button>' +
        '</section>';
    },
    mount: function (root, p, api) {
      var preset = PRESETS[p.preset] || PRESETS.chats;
      var btn = root.querySelector('.orbit-c-error__retry');
      if (!btn) return;
      var timer = null;
      api.onCleanup(function () { if (timer) window.clearTimeout(timer); });
      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.innerHTML = K.spinner + '<span>Retrying…</span>';
        api.vibrate(8);
        timer = window.setTimeout(function () {
          btn.disabled = false;
          btn.removeAttribute('aria-busy');
          btn.textContent = preset.action;
        }, 1000);
      });
    }
  });
})();
