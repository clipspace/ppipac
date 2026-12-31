(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'offline-banner', name: 'Offline banner', group: 'Feedback', order: 410,
    tags: ['offline', 'banner', 'retry', 'reconnecting', 'status'],
    purpose: 'A 48 px surface-2 banner that sits under the top bar while the app is offline: wifi-off glyph, literal status ("Offline. Showing saved chats.") and a Retry text button. Reconnecting swaps to a spinner and "Reconnecting…"; success flashes "Back online."',
    controls: [
      { key: 'message', label: 'Message', type: 'text', def: 'Offline. Showing saved chats.', maxlength: 48 },
      { key: 'action', label: 'Action label', type: 'text', def: 'Retry', maxlength: 12 },
      { key: 'mode', label: 'Mode', type: 'select', options: [{ value: 'offline', label: 'Offline' }, { value: 'reconnecting', label: 'Reconnecting' }], def: 'offline' }
    ],
    attributes: [
      ['class="orbit-c-offline"', 'role="status" aria-live="polite"', '48 px min-height banner on surface-2 with hairline top and bottom borders.'],
      ['class="orbit-c-offline__retry"', 'button', '44 px text button in cobalt-text; clicking simulates reconnect and flips to "Back online." for 2.4 s before restoring.'],
      ['class="orbit-c-offline__spinner"', 'span', '16 px spinner replaces the wifi-off glyph in reconnecting mode.'],
      ['data-mode', 'offline | reconnecting', 'Drives icon and copy; both keep the same 48 px height to avoid layout shift.']
    ],
    events: 'Retry enters a visible "Back online." confirmation with an emerald check, then returns to offline in the preview. The live region announces the change. Light haptic tick on Retry; reduced motion skips any slide-in.',
    tweak: 'Change message and action; switch mode to reconnecting. Keep the body factual and short; do not hide the banner while the composer stays active in chat. Place directly under the 56 px top bar.',
    tokens: ['--surface-2', '--hairline', '--text-2', '--cobalt-text', '--emerald', '--fs-body-sm', '--d2'],
    source: 'Orbit offline banner recipe from the Soft Signal spec. Retry-in-place status pattern compared with Radix Toast (MIT) and shadcn/ui Alert (MIT); original markup.',
    compose: 'OfflineBanner in :core:designsystem: Surface(color = surface2, shape = RectangleShape) Row(heightIn(min = 48.dp)) with Icon WifiOff, Text bodySmall weight 1, TextButton Retry; connected state shows CheckCircle tinted emerald; driven by ConnectivityState.',
    alternative: 'Web: this banner driven by navigator.onLine + online/offline events and a /health ping. Rust: Leptos/Yew signal fed by WebSocket reconnect state; SSE fallback in the Rust backend.',
    render: function (p) {
      var reconnecting = p.mode === 'reconnecting';
      return '<div class="orbit-c-offline" role="status" aria-live="polite" data-mode="' + p.mode + '">' +
        (reconnecting ? K.spinner : K.icon('wifi-off', 18)) +
        '<span class="orbit-c-offline__msg">' + K.esc(reconnecting ? 'Reconnecting…' : (p.message || 'Offline.')) + '</span>' +
        (reconnecting ? '' : '<button class="orbit-c-offline__retry" type="button">' + K.esc(p.action || 'Retry') + '</button>') +
        '</div>';
    },
    mount: function (root, p, api) {
      var banner = root.querySelector('.orbit-c-offline');
      if (!banner || p.mode === 'reconnecting') return;
      var timer = null;
      api.onCleanup(function () { if (timer) window.clearTimeout(timer); });

      function showOnline() {
        banner.classList.add('is-online');
        banner.innerHTML = '<span class="orbit-c-offline__online">' + K.icon('check', 18) + '</span><span class="orbit-c-offline__msg">Back online.</span>';
      }
      function showOffline() {
        banner.classList.remove('is-online');
        banner.innerHTML = K.icon('wifi-off', 18) + '<span class="orbit-c-offline__msg">' + K.esc(p.message || 'Offline.') + '</span><button class="orbit-c-offline__retry" type="button">' + K.esc(p.action || 'Retry') + '</button>';
        bind();
      }
      function bind() {
        var retry = banner.querySelector('.orbit-c-offline__retry');
        if (!retry) return;
        retry.addEventListener('click', function () {
          if (retry.disabled) return;
          retry.disabled = true;
          showOnline();
          api.vibrate(8);
          if (timer) window.clearTimeout(timer);
          timer = window.setTimeout(showOffline, 2400);
        });
      }
      bind();
    }
  });
})();
