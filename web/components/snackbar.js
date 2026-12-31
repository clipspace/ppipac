(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'snackbar', name: 'Snackbar', group: 'Feedback', order: 370,
    tags: ['toast', 'undo', 'snackbar', 'inverse', 'offline', 'reconnected'],
    purpose: 'A 48 px inverted-ink snackbar for one-shot confirmations with an optional action (Undo, Retry) or a success state ("Back online."). Floats 16 px above the dock or composer, auto-dismisses after 4 seconds and can be swiped away.',
    controls: [
      { key: 'tone', label: 'Tone', type: 'select', options: [{ value: 'default', label: 'Action' }, { value: 'online', label: 'Back online' }], def: 'default' },
      { key: 'message', label: 'Message', type: 'text', def: 'Chat archived.', maxlength: 44 },
      { key: 'action', label: 'Action label', type: 'text', def: 'Undo', maxlength: 12 }
    ],
    attributes: [
      ['class="orbit-c-snackbar"', 'role="status"', 'r14 inverted ink (bg = text token, label = bg token), e1 shadow, min-height 48 px.'],
      ['class="orbit-c-snackbar__action"', 'button', 'Cobalt-on-inverse action label (Undo, Retry); 44 px hit area.'],
      ['class="orbit-c-snackbar--online"', 'modifier', 'Shows an emerald check and a single message with no action.'],
      ['class="orbit-c-snackbar__replay"', 'button', 'Preview helper that replays the 220 ms enter animation; omitted in production.']
    ],
    events: 'The snackbar enters with a 220 ms spring, stays 4 seconds and exits in 180 ms. Action fires Undo/Retry and dismisses; swipe or scrim tap dismisses. Replay restarts the enter animation. Reduced motion fades in 120 ms with no slide.',
    tweak: 'Change tone, message and action label. Keep copy short and specific ("Chat archived.", "Back online."); never use snackbars for errors that need a decision. Place bottom 16 px above the dock or composer.',
    tokens: ['--text', '--bg', '--cobalt-text', '--emerald', '--e1', '--r-btn', '--d3', '--d-exit'],
    source: 'Pattern adapted from Sonner (MIT, https://github.com/emilkowalski/sonner): inverted toast surface, action button slot and enter/exit motion. Orbit tokens and markup original.',
    compose: 'OrbitSnackbarHost in :core:designsystem: SnackbarHost with Snackbar(shape = RoundedCornerShape(14.dp), containerColor = text, contentColor = bg, actionColor = inverseCobalt), duration = 4000 ms, placed above dock/composer via padding.',
    alternative: 'Web: this div + a 15-line timer; or Sonner (MIT) toast library restyled with CSS variables. Rust: Leptos/Yew status region with a timeout signal.',
    render: function (p) {
      var online = p.tone === 'online';
      var msg = online ? 'Back online.' : (p.message || 'Done.');
      var action = p.action || 'Undo';
      return '<div class="orbit-c-stage orbit-c-snackbar-stage">' +
        '<button class="orbit-c-snackbar__replay" type="button" aria-label="Replay snackbar animation">' + K.icon('refresh', 18) + '</button>' +
        '<div class="orbit-c-snackbar' + (online ? ' orbit-c-snackbar--online is-entering' : ' is-entering') + '" role="status">' +
          (online ? '<span class="orbit-c-snackbar__check" aria-hidden="true">' + K.icon('check', 18) + '</span>' : '') +
          '<span class="orbit-c-snackbar__msg">' + K.esc(msg) + '</span>' +
          (online ? '' : '<button class="orbit-c-snackbar__action" type="button">' + K.esc(action) + '</button>') +
        '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var bar = root.querySelector('.orbit-c-snackbar');
      var replay = root.querySelector('.orbit-c-snackbar__replay');
      var action = root.querySelector('.orbit-c-snackbar__action');
      if (replay && bar) {
        replay.addEventListener('click', function () {
          bar.classList.remove('is-entering');
          void bar.offsetWidth;
          bar.classList.add('is-entering');
          api.vibrate(8);
        });
      }
      if (action) {
        action.addEventListener('click', function () {
          action.disabled = true;
          action.textContent = 'Undone';
          api.vibrate(8);
          api.toast('Chat restored');
        });
      }
    }
  });
})();
