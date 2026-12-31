(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var KINDS = {
    notifications: {
      icon: 'bell', title: 'Stay in the loop', body: 'Orbit sends a notification when someone messages you or tags you in a story.',
      allow: 'Allow notifications', denied: 'Notifications are off. Turn them on in system settings if you change your mind.', settings: 'Open settings', granted: 'You\u2019ll get notified about new messages and story tags.'
    },
    microphone: {
      icon: 'mic', title: 'Send voice notes', body: 'Orbit uses your microphone only while you hold to record a voice note.',
      allow: 'Allow microphone', denied: 'Microphone access is off. Enable it in system settings to record voice notes.', settings: 'Open settings', granted: 'Hold the mic button in any chat to record.'
    },
    camera: {
      icon: 'camera', title: 'Take photos and reels', body: 'Orbit uses the camera only while you snap a photo or record a reel.',
      allow: 'Allow camera', denied: 'Camera access is off. Enable it in system settings to snap photos and reels.', settings: 'Open settings', granted: 'Tap the camera in the composer or Create to start.'
    },
    photos: {
      icon: 'image', title: 'Share from your gallery', body: 'Orbit opens only the photos you pick, never your whole library.',
      allow: 'Allow photos', denied: 'Photo access is off. Enable it in system settings to pick photos.', settings: 'Open settings', granted: 'Pick up to nine photos when you create a post or reel.'
    }
  };
  R.items.push({
    id: 'permission-primer', name: 'Permission primer', group: 'Calls & permissions', order: 460,
    tags: ['permission', 'notifications', 'microphone', 'camera', 'photos', 'primer', 'denied'],
    purpose: 'A friendly pre-permission card that explains the benefit before the system prompt appears, with a clear decline link and a denied recovery path pointing to system settings. Allowing shows the granted confirmation in place.',
    controls: [
      { key: 'kind', label: 'Permission', type: 'select', options: [{ value: 'notifications', label: 'Notifications' }, { value: 'microphone', label: 'Microphone' }, { value: 'camera', label: 'Camera' }, { value: 'photos', label: 'Photos' }], def: 'notifications' },
      { key: 'state', label: 'State', type: 'select', options: [{ value: 'default', label: 'Primer' }, { value: 'denied', label: 'Denied' }], def: 'default' }
    ],
    attributes: [
      ['class="orbit-c-primer"', 'section', 'r20 surface card, hairline border, 20 px padding, max-width 340 px, centered.'],
      ['class="orbit-c-primer__art"', 'span', '72 px cobalt-tint circle with a 28 px glyph; denied swaps to surface-2 with a danger glyph.'],
      ['class="orbit-c-primer__allow"', 'button.orbit-c-btn--primary', 'Primary allow action; clicking flips data-view to granted and shows a check medallion with the next step.'],
      ['class="orbit-c-primer__later"', 'button.orbit-c-btn--text', '44 px text button "Not now"; never blocks the user and never asks twice in the same session.']
    ],
    events: 'Allow switches the card to the granted view in place (focus moves to Continue) and fires a light haptic tick; Continue returns a toast. Not now dismisses the intent with a haptic tick. Denied mode swaps to Open settings + Not now.',
    tweak: 'Pick permission kind and state; change copy in KINDS. Always explain why before the system prompt, keep one primary, and never show the primer again after a hard denial.',
    tokens: ['--surface', '--cobalt-tint', '--cobalt-tint-text', '--cobalt', '--emerald', '--danger', '--r-dialog', '--r-full'],
    source: 'Orbit permission primer, original. Pre-permission rationale pattern compared with Material 3 permission guidance and Radix Themes Callout (MIT); no third-party code.',
    compose: 'PermissionPrimer in :core:designsystem: Surface(shape = RoundedCornerShape(20.dp), color = surface) Column centered with 72.dp medallion, title, body, Button allow + TextButton later; denied state swaps actions to Open settings (Intent ACTION_APPLICATION_DETAILS_SETTINGS).',
    alternative: 'Web: this card before calling Notification.requestPermission() or getUserMedia(); use <dialog> for modal priming. Rust: Leptos/Yew component; capability flags from /health or login payload.',
    render: function (p) {
      var k = KINDS[p.kind] || KINDS.notifications;
      var denied = p.state === 'denied';
      return '<section class="orbit-c-primer" data-kind="' + p.kind + '" data-state="' + p.state + '" data-view="' + p.state + '" aria-label="' + K.esc(k.title) + '">' +
        '<div class="orbit-c-primer__allow-view">' +
          '<span class="orbit-c-primer__art' + (denied ? ' is-denied' : '') + '" aria-hidden="true">' + K.icon(k.icon, 28) + '</span>' +
          '<h3 class="orbit-c-primer__title">' + K.esc(k.title) + '</h3>' +
          '<p class="orbit-c-primer__body">' + K.esc(denied ? k.denied : k.body) + '</p>' +
          '<div class="orbit-c-primer__actions">' +
            (denied
              ? '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-primer__allow" type="button" data-act="settings">' + k.settings + '</button><button class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm orbit-c-primer__later" type="button" data-act="later">Not now</button>'
              : '<button class="orbit-c-btn orbit-c-btn--primary orbit-c-primer__allow" type="button" data-act="allow">' + k.allow + '</button><button class="orbit-c-btn orbit-c-btn--text orbit-c-btn--sm orbit-c-primer__later" type="button" data-act="later">Not now</button>') +
          '</div>' +
        '</div>' +
        '<div class="orbit-c-primer__granted-view" hidden>' +
          '<span class="orbit-c-primer__art is-granted" aria-hidden="true">' + K.icon('check', 28) + '</span>' +
          '<h3 class="orbit-c-primer__title">You\u2019re all set</h3>' +
          '<p class="orbit-c-primer__body">' + K.esc(k.granted) + '</p>' +
          '<div class="orbit-c-primer__actions"><button class="orbit-c-btn orbit-c-btn--primary orbit-c-primer__allow" type="button" data-act="continue">Continue</button></div>' +
        '</div>' +
        '</section>';
    },
    mount: function (root, p, api) {
      var card = root.querySelector('.orbit-c-primer');
      if (!card) return;
      var allowView = card.querySelector('.orbit-c-primer__allow-view');
      var grantedView = card.querySelector('.orbit-c-primer__granted-view');
      var k = KINDS[p.kind] || KINDS.notifications;
      card.addEventListener('click', function (ev) {
        var btn = ev.target.closest('[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        api.vibrate(8);
        if (act === 'allow' && p.state !== 'denied') {
          allowView.hidden = true;
          grantedView.hidden = false;
          card.setAttribute('data-view', 'granted');
          var cont = grantedView.querySelector('[data-act="continue"]');
          if (cont) cont.focus();
        } else if (act === 'continue') {
          allowView.hidden = false;
          grantedView.hidden = true;
          card.setAttribute('data-view', p.state);
          api.toast(k.allow + ' granted');
        } else if (act === 'later') {
          api.toast('You can allow this later in Settings');
        } else if (act === 'settings') {
          api.toast('Opening system settings');
        }
      });
    }
  });
})();
