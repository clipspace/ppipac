(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var REACTIONS = [
    { key: 'heart', emoji: '\u2764\uFE0F', name: 'heart' },
    { key: 'laugh', emoji: '\u{1F602}', name: 'laugh' },
    { key: 'wow', emoji: '\u{1F62E}', name: 'surprised' },
    { key: 'sad', emoji: '\u{1F622}', name: 'sad' },
    { key: 'thanks', emoji: '\u{1F64F}', name: 'thanks' },
    { key: 'fire', emoji: '\u{1F525}', name: 'fire' }
  ];
  R.items.push({
    id: 'reaction-tray', name: 'Reaction tray', group: 'Chat', order: 240,
    tags: ['reaction', 'emoji', 'long press', 'pill', 'quick react'],
    purpose: 'The six-emoji quick reaction tray that pops from a long-press or right-click on a bubble, plus the compact reaction pill that sits on the bubble edge. Emoji are only ever used as reaction glyphs, never as icons.',
    controls: [
      { key: 'variant', label: 'Variant', type: 'select', options: ['tray', 'pill'], def: 'tray' },
      { key: 'active', label: 'Selected reaction', type: 'select', options: ['none', 'heart', 'laugh', 'wow', 'sad', 'thanks', 'fire'], def: 'none' }
    ],
    attributes: [
      ['class="orbit-c-reaction-tray"', 'role="group"', 'r999 surface tray with hairline border and e2 shadow; six 44 x 44 px emoji buttons plus a more button.'],
      ['class="orbit-c-reaction-btn is-active"', 'button[aria-pressed]', 'Toggles the selected reaction; active gets cobalt-tint fill and a spring pop.'],
      ['class="orbit-c-reaction-pill"', 'button[aria-pressed]', '32 px visual pill (44 px hit area) with emoji and tabular count, as used on chat bubbles.'],
      ['aria-label', 'string', 'Every emoji button names its reaction ("React with heart").']
    ],
    events: 'Clicking a tray emoji selects it exclusively and updates aria-pressed; clicking the active one clears it. The pill toggles between count 2 and 3. Both fire a light haptic tick and a pop animation that is skipped under reduced motion.',
    tweak: 'Edit the REACTIONS array to change the six quick emoji; keep six for the tray width. The pill overlaps the bubble bottom by 8 px via negative margin, so drop it into a bubble row with bottom padding.',
    tokens: ['--surface', '--hairline', '--cobalt-tint', '--e2', '--r-full', '--d5', '--spring-snappy'],
    source: 'Orbit reaction tray recipe. Popover/tray focus and outside-dismiss patterns compared with Radix Popover (MIT) and Sonner-style micro-interaction notes; emoji glyphs are system emoji used strictly as reactions.',
    compose: 'ReactionTray in :feature:chat: Surface(shape = RoundedCornerShape(50), shadowElevation = 8.dp) Row of six Text(emoji) buttons with 48.dp touch targets; pop via animateFloatAsState scale (skip scale when MotionDurationScale == 0); pill is AssistChip-like Surface offset(y = 8.dp).',
    alternative: 'Web: this tray; use <emoji-picker-element> (MIT) if you need a full searchable picker. Rust: Leptos/Yew tray with an array of reaction strings and a selected signal.',
    render: function (p) {
      if (p.variant === 'pill') {
        var rec = REACTIONS.filter(function (r) { return r.key === (p.active === 'none' ? 'heart' : p.active); })[0] || REACTIONS[0];
        var on = p.active !== 'none';
        return '<button class="orbit-c-reaction-pill" type="button" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + rec.name + ' reaction, ' + (on ? 3 : 2) + '">' +
          '<span aria-hidden="true">' + rec.emoji + '</span><span class="orbit-c-reaction-pill__count orbit-c-tnum">' + (on ? 3 : 2) + '</span></button>';
      }
      return '<div class="orbit-c-reaction-tray" role="group" aria-label="React to message">' +
        REACTIONS.map(function (r) {
          var on = p.active === r.key;
          return '<button class="orbit-c-reaction-btn' + (on ? ' is-active' : '') + '" type="button" data-reaction="' + r.key + '" aria-label="React with ' + r.name + '" aria-pressed="' + (on ? 'true' : 'false') + '"><span aria-hidden="true">' + r.emoji + '</span></button>';
        }).join('') +
        '<span class="orbit-c-reaction-tray__divider" aria-hidden="true"></span>' +
        '<button class="orbit-c-reaction-btn orbit-c-reaction-btn--more" type="button" aria-label="More reactions">' + K.icon('plus', 18) + '</button>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var tray = root.querySelector('.orbit-c-reaction-tray');
      if (tray) {
        var btns = Array.prototype.slice.call(tray.querySelectorAll('.orbit-c-reaction-btn[data-reaction]'));
        btns.forEach(function (btn) {
          btn.addEventListener('click', function () {
            var was = btn.classList.contains('is-active');
            btns.forEach(function (b) {
              b.classList.remove('is-active');
              b.setAttribute('aria-pressed', 'false');
            });
            if (!was) {
              btn.classList.add('is-active');
              btn.setAttribute('aria-pressed', 'true');
            }
            btn.classList.remove('is-pop');
            void btn.offsetWidth;
            btn.classList.add('is-pop');
            api.vibrate(8);
          });
        });
      }
      var pill = root.querySelector('.orbit-c-reaction-pill');
      if (pill) {
        pill.addEventListener('click', function () {
          var on = pill.getAttribute('aria-pressed') === 'true';
          pill.setAttribute('aria-pressed', on ? 'false' : 'true');
          var c = pill.querySelector('.orbit-c-reaction-pill__count');
          if (c) c.textContent = String(on ? 2 : 3);
          pill.classList.remove('is-pop');
          void pill.offsetWidth;
          pill.classList.add('is-pop');
          api.vibrate(8);
        });
      }
    }
  });
})();
