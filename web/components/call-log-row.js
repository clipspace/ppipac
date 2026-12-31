(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'call-log-row', name: 'Call log row', group: 'Calls & permissions', order: 480,
    tags: ['call log', 'missed', 'incoming', 'outgoing', 'row', 'recents'],
    purpose: 'A 64 px recent-call row: direction glyph in a 40 px circle, name 17/600, direction word with duration or the danger "Missed call" label, and a tabular time on the right. Red is used only for missed calls and always paired with the word.',
    controls: [
      { key: 'direction', label: 'Direction', type: 'select', options: [{ value: 'in', label: 'Incoming' }, { value: 'out', label: 'Outgoing' }, { value: 'missed', label: 'Missed' }], def: 'in' },
      { key: 'peer', label: 'Name', type: 'text', def: 'Mira Kovář', maxlength: 24 },
      { key: 'duration', label: 'Duration', type: 'text', def: '2 min', maxlength: 12 },
      { key: 'time', label: 'Time', type: 'text', def: '14:05', maxlength: 8 }
    ],
    attributes: [
      ['class="orbit-c-call-row"', 'button', '64 px min height, 12 px gap, 16 px gutter; hover surface-2 and focus-visible cobalt ring.'],
      ['class="orbit-c-call-row__icon is-missed"', 'span', '40 px surface-2 circle with phone-in / phone-out glyph; missed switches glyph and circle tint to danger.'],
      ['class="orbit-c-call-row__name"', 'span', '17/24 600 name on one line with ellipsis.'],
      ['class="orbit-c-call-row__meta"', 'span', '13/18 text-2 "Incoming call, 2 min" or danger 500 "Missed call"; red is never the only cue.']
    ],
    events: 'Click opens the call detail or starts a callback (light haptic here). Rows are native buttons so Enter and Space work; the accessible name combines the peer, direction, duration and time.',
    tweak: 'Change direction, peer, duration and time. Missed rows automatically get the danger glyph, label and colour. Group rows under date headers in the Calls list.',
    tokens: ['--surface-2', '--danger', '--danger-fill', '--text-2', '--text-3', '--r-full', '--r-media', '--d2'],
    source: 'Orbit call log recipe from the Soft Signal spec. Recent-calls row patterns compared with Material 3 list items; original CSS and markup.',
    compose: 'CallLogRow in :feature:calls: Row(Modifier.heightIn(min = 64.dp).clickable) with 40.dp Surface circle + Icon CallMade/CallReceived/PhoneMissed (danger tint when missed), Column(name titleSmall, meta bodySm), trailing time caption; missed uses MaterialTheme danger with label.',
    alternative: 'Web: this <button>; wrap in a list with date separators. Rust: Leptos/Yew row fed by GET /api/v1/calls; tap starts POST /calls with capability check.',
    render: function (p) {
      var dir = p.direction;
      var missed = dir === 'missed';
      var label = missed ? 'Missed call' : (dir === 'in' ? 'Incoming call, ' + (p.duration || '2 min') : 'Outgoing call, ' + (p.duration || '2 min'));
      var glyph = dir === 'out' ? 'phone-out' : 'phone-in';
      var peer = K.esc(p.peer || 'Mira');
      return '<button class="orbit-c-call-row' + (missed ? ' is-missed' : '') + '" type="button" data-direction="' + dir + '" aria-label="' + peer + ', ' + K.esc(label) + ', ' + K.esc(p.time || '14:05') + '">' +
        '<span class="orbit-c-call-row__icon' + (missed ? ' is-missed' : '') + '" aria-hidden="true">' + K.icon(glyph, 20) + '</span>' +
        '<span class="orbit-c-call-row__main">' +
          '<span class="orbit-c-call-row__name">' + peer + '</span>' +
          '<span class="orbit-c-call-row__meta' + (missed ? ' is-missed' : '') + '">' + K.esc(label) + '</span>' +
        '</span>' +
        '<span class="orbit-c-call-row__side"><span class="orbit-c-call-row__time orbit-c-tnum">' + K.esc(p.time || '14:05') + '</span>' +
          '<span class="orbit-c-call-row__go" aria-hidden="true">' + K.icon(dir === 'out' ? 'phone-out' : 'phone', 18) + '</span></span>' +
        '</button>';
    },
    mount: function (root, p, api) {
      var row = root.querySelector('.orbit-c-call-row');
      if (row) row.addEventListener('click', function () { api.vibrate(8); });
    }
  });
})();
