(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });

  function statusMarkup(state, dir, duration) {
    if (state === 'ringing') return '<span class="orbit-c-call__status-text">' + (dir === 'incoming' ? 'Incoming call' : 'Calling…') + '</span>';
    if (state === 'connecting') return '<span class="orbit-c-call__status-text">' + (dir === 'incoming' ? 'Connecting…' : 'Calling…') + '</span>';
    if (state === 'active') return '<span class="orbit-c-call__status-text orbit-c-tnum">' + K.esc(duration || '00:00') + '</span>';
    if (state === 'failed') return '<span class="orbit-c-call__status-text">Call failed. Check your connection.</span>';
    return '<span class="orbit-c-call__status-text">Call ended</span>';
  }

  function controlsMarkup(state, dir) {
    if (state === 'ended') {
      return '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-call__wide" type="button" data-act="close">Close</button>';
    }
    if (state === 'failed') {
      return '<div class="orbit-c-call__row"><button class="orbit-c-btn orbit-c-btn--secondary orbit-c-call__wide" type="button" data-act="close">Close</button><button class="orbit-c-btn orbit-c-btn--primary orbit-c-call__wide" type="button" data-act="retry">Retry</button></div>';
    }
    if (state === 'ringing' && dir === 'incoming') {
      return '<div class="orbit-c-call__row"><button class="orbit-c-btn orbit-c-btn--danger orbit-c-call__wide" type="button" data-act="decline">' + K.icon('phone', 18) + '<span>Decline</span></button>' +
        '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-call__wide" type="button" data-act="accept">' + K.icon('phone', 18) + '<span>Accept</span></button></div>';
    }
    var isRinging = state === 'ringing' || state === 'connecting';
    return '<div class="orbit-c-call__controls">' +
      '<button class="orbit-c-call__ctrl" type="button" data-act="mute" aria-label="Mute microphone" aria-pressed="false"' + (isRinging ? ' disabled' : '') + '>' + K.icon('mic', 24) + '</button>' +
      '<button class="orbit-c-call__ctrl orbit-c-call__ctrl--end" type="button" data-act="end" aria-label="End call">' + K.icon('phone', 24) + '</button>' +
      '<button class="orbit-c-call__ctrl" type="button" data-act="speaker" aria-label="Speaker" aria-pressed="false"' + (isRinging ? ' disabled' : '') + '>' + K.icon('volume', 24) + '</button>' +
      '</div>';
  }

  R.items.push({
    id: 'call-screen', name: 'Call screen card', group: 'Calls & permissions', order: 470,
    tags: ['call', 'ringing', 'active', 'incoming', 'ended', 'failed', 'accept', 'decline'],
    purpose: 'The active-call surface for voice calls: 96 px avatar, name, literal state word (Calling…, Connecting…, 02:14, Call failed. Check your connection.) and large mute / speaker / end controls. Incoming calls swap to Accept cobalt and Decline danger; ended and failed states offer Close and Retry.',
    controls: [
      { key: 'state', label: 'Call state', type: 'select', options: [{ value: 'ringing', label: 'Ringing' }, { value: 'connecting', label: 'Connecting' }, { value: 'active', label: 'Active' }, { value: 'ended', label: 'Ended' }, { value: 'failed', label: 'Failed' }], def: 'active' },
      { key: 'direction', label: 'Direction', type: 'select', options: [{ value: 'outgoing', label: 'Outgoing' }, { value: 'incoming', label: 'Incoming' }], def: 'outgoing' },
      { key: 'peer', label: 'Peer name', type: 'text', def: 'Mira Kovář', maxlength: 24 },
      { key: 'duration', label: 'Duration', type: 'text', def: '02:14', maxlength: 8 }
    ],
    attributes: [
      ['class="orbit-c-call"', 'section', 'r28 surface card (e2-dialog) centered on a soft stage; 300 px max width.'],
      ['data-state', 'ringing | connecting | active | ended | failed', 'Controls which status copy and action row render; state is also stated in words for screen readers.'],
      ['class="orbit-c-call__ctrl"', 'button[aria-pressed]', '56 px round mute/speaker/end buttons; mute and speaker toggle to cobalt-tint with aria-pressed.'],
      ['class="orbit-c-call__ctrl--end"', 'button', '56 px danger-fill circle with white phone glyph; ends the call immediately.'],
      ['data-dir', 'incoming | outgoing', 'Incoming ringing renders Accept (cobalt) and Decline (danger) buttons instead of the round controls.']
    ],
    events: 'Mute and speaker toggle aria-pressed; End ends the call and shows Close; Accept starts an active call with a live tabular timer; Decline ends to "Call ended"; Retry goes connecting then active; Close hides the card and reveals a reopen trigger. Light haptic tick on every control.',
    tweak: 'Pick state and direction; change peer name and duration. There is no fake video: video stays a capability flag. Keep the state copy in words and place the card in a full-screen sheet on mobile or 360 px dialog on desktop.',
    tokens: ['--surface', '--surface-2', '--cobalt', '--danger-fill', '--on-danger', '--e1', '--e2-dialog', '--r-sheet', '--r-full', '--d2'],
    source: 'Orbit call screen recipe from the Soft Signal spec. Incoming-call action split and round call controls compared with Material 3 call patterns; custom CSS and small state machine.',
    compose: 'CallScreen in :feature:calls: Surface(shape = RoundedCornerShape(28.dp), tonalElevation = 0) Column centered with OrbitAvatar 96.dp, name title, status body, row of 56.dp FilledIconButton mute/speaker (tonal/cobaltTint when active) and danger-filled end button; incoming uses Button Accept + OutlinedButton Decline; driven by Call state from WS call.* events.',
    alternative: 'Web: this card inside <dialog> with WebRTC (RTCPeerConnection + /calls/ice STUN/TURN); no media here. Rust: Leptos/Yew component driven by WebSocket call.state events from the Rust signaling stub.',
    render: function (p) {
      var state = p.state;
      var dir = p.direction;
      return '<div class="orbit-c-stage orbit-c-stage--call">' +
        '<section class="orbit-c-call" data-state="' + state + '" data-dir="' + dir + '" role="region" aria-label="Call with ' + K.esc(p.peer || 'Mira') + '">' +
          '<span class="orbit-c-call__avatar">' + K.avatar({ name: p.peer || 'Mira', size: 'call', tone: 1 }) + '</span>' +
          '<h3 class="orbit-c-call__name">' + K.esc(p.peer || 'Mira') + '</h3>' +
          '<p class="orbit-c-call__status" role="status" aria-live="polite">' + statusMarkup(state, dir, p.duration) + '</p>' +
          '<div class="orbit-c-call__actions">' + controlsMarkup(state, dir) + '</div>' +
        '</section>' +
        '<button class="orbit-c-btn orbit-c-btn--secondary orbit-c-stage__reopen" type="button" data-open hidden>Open call</button>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var stage = root.querySelector('.orbit-c-stage--call');
      var card = root.querySelector('.orbit-c-call');
      var statusEl = root.querySelector('.orbit-c-call__status');
      var actionsEl = root.querySelector('.orbit-c-call__actions');
      var openBtn = root.querySelector('[data-open]');
      if (!stage || !card) return;
      var dir = p.direction;
      var cur = p.state;
      var seconds = 0;
      var timer = null;
      var retryTimer = null;
      var initialSeconds = 0;
      var parts = String(p.duration || '02:14').split(':');
      if (parts.length === 2) initialSeconds = (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0);
      api.onCleanup(function () { if (timer) window.clearInterval(timer); if (retryTimer) window.clearTimeout(retryTimer); });

      function fmt(sec) {
        var m = Math.floor(sec / 60), s = sec % 60;
        return ('0' + m).slice(-2) + ':' + ('0' + s).slice(-2);
      }
      function stopTimer() { if (timer) { window.clearInterval(timer); timer = null; } }
      function startTimer(initial) {
        stopTimer();
        seconds = initial;
        timer = window.setInterval(function () {
          seconds += 1;
          if (cur === 'active' && statusEl) statusEl.innerHTML = statusMarkup('active', dir, fmt(seconds));
        }, 1000);
      }
      function paint() {
        card.setAttribute('data-state', cur);
        if (statusEl) statusEl.innerHTML = statusMarkup(cur, dir, cur === 'active' ? fmt(seconds) : p.duration);
        if (actionsEl) actionsEl.innerHTML = controlsMarkup(cur, dir);
        if (cur === 'active') { if (!timer) startTimer(seconds || initialSeconds || 0); } else stopTimer();
      }
      function setState(next) {
        cur = next;
        if (next === 'active') seconds = cur === 'active' && timer ? seconds : 0;
        paint();
      }
      if (p.state === 'active') { seconds = initialSeconds; startTimer(seconds); }

      card.addEventListener('click', function (ev) {
        var btn = ev.target.closest('[data-act]');
        if (!btn || btn.disabled) return;
        var act = btn.getAttribute('data-act');
        api.vibrate(8);
        if (act === 'mute' || act === 'speaker') {
          var on = btn.getAttribute('aria-pressed') === 'true';
          btn.setAttribute('aria-pressed', on ? 'false' : 'true');
          btn.classList.toggle('is-on', !on);
        } else if (act === 'end' || act === 'decline') {
          setState('ended');
        } else if (act === 'accept') {
          seconds = 0;
          setState('active');
        } else if (act === 'retry') {
          setState('connecting');
          retryTimer = window.setTimeout(function () { seconds = 0; setState('active'); }, 900);
        } else if (act === 'close') {
          card.hidden = true;
          if (openBtn) { openBtn.hidden = false; openBtn.focus(); }
        }
      });
      if (openBtn) openBtn.addEventListener('click', function () {
        card.hidden = false;
        openBtn.hidden = true;
        cur = p.state;
        seconds = initialSeconds;
        if (cur === 'active') startTimer(seconds);
        paint();
        api.vibrate(8);
      });
      paint();
    }
  });
})();
