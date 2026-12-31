(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var BARS = [6, 10, 14, 8, 18, 12, 20, 9, 15, 7, 12, 18, 10, 16, 8, 13, 19, 11, 7, 15, 10, 17, 9, 14, 6, 12, 9, 7];
  var SPEEDS = [1, 1.5, 2];

  function fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }

  R.items.push({
    id: 'voice-note', name: 'Voice note', group: 'Chat', order: 180,
    tags: ['audio', 'waveform', 'play', 'speed', 'voice message'],
    purpose: 'A 56 px voice-message row: 36 px cobalt play circle, 28 scrubbable waveform bars, tabular duration, playback-speed chip and an unplayed cobalt dot. Played bars turn cobalt while the rest stay text-3.',
    controls: [
      { key: 'state', label: 'State', type: 'select', options: ['unplayed', 'paused', 'playing', 'loading'], def: 'paused' },
      { key: 'progress', label: 'Progress', type: 'range', min: 0, max: 100, step: 1, def: 35, unit: '%' },
      { key: 'duration', label: 'Duration', type: 'text', def: '0:12', maxlength: 8 },
      { key: 'speed', label: 'Speed', type: 'select', options: ['1', '1.5', '2'], def: '1' }
    ],
    attributes: [
      ['class="orbit-c-voice"', 'data-state', '56 px row; unplayed/paused/playing states swap the play and pause glyphs.'],
      ['class="orbit-c-voice__play"', 'button', '36 px cobalt circle (44 px hit area) with play or pause glyph; aria-label updates on toggle.'],
      ['class="orbit-c-voice__bar is-played"', '28 spans', '2 px wide rounded bars; played fraction turns cobalt, remaining bars text-3.'],
      ['class="orbit-c-voice__speed"', 'button', 'Cycles the playback rate 1x, 1.5x, 2x; label is tabular 12 px.'],
      ['class="orbit-c-voice__dot"', 'span', '6 px cobalt dot shown only while the note is unplayed.']
    ],
    events: 'Play toggles progress with a running timer at the selected speed; the speed chip cycles 1x, 1.5x, 2x and changes the tick rate. Bars and duration update live; reaching the end resets to unplayed. Light haptic tick on each control.',
    tweak: 'Change duration, initial progress and speed. Replace BARS with your own amplitude array; seek by clicking a bar proportion (wire to audio.currentTime in a real app).',
    tokens: ['--cobalt', '--on-cobalt', '--text-3', '--surface-2', '--r-full', '--d2', '--fs-caption'],
    source: 'Orbit voice-note recipe. Waveform scrubbing and rate switching patterns compared with Shoelace <sl-radio-group> / Base Web Slider (MIT) examples; custom lightweight implementation.',
    compose: 'VoiceNote in :feature:chat: Row height 56.dp, FilledIconButton 36.dp play, Canvas drawing 28 rounded bars with played/unplayed colours, duration Text with FontFeatureSettings("tnum"), AssistChip for speed; Media3 ExoPlayer playback in the real app.',
    alternative: 'Web: this row + pointer handlers on bars (or <audio controls> for a zero-JS baseline). Rust: Leptos/Yew component driven by an audio element and a progress signal.',
    render: function (p) {
      var st = p.state;
      var progress = Number(p.progress);
      var played = Math.round(progress / 100 * BARS.length);
      var loading = st === 'loading';
      var playing = st === 'playing';
      var bars = BARS.map(function (h, i) {
        return '<span class="orbit-c-voice__bar' + (i < played && !loading ? ' is-played' : '') + '" style="height:' + h + 'px"></span>';
      }).join('');
      var glyph = loading ? K.spinner : K.icon(playing ? 'pause' : 'play', 18);
      var stateLabel = loading ? 'Loading voice note' : (playing ? 'Pause voice note' : 'Play voice note');
      return '<div class="orbit-c-voice" data-state="' + st + '" role="group" aria-label="Voice note, ' + fmt(0) + '">' +
        '<button class="orbit-c-voice__play' + (loading ? ' is-loading' : '') + '" type="button" aria-label="' + stateLabel + '"' + (loading ? ' disabled aria-busy="true"' : '') + '>' + glyph + '</button>' +
        '<div class="orbit-c-voice__main">' +
          '<div class="orbit-c-voice__wave" role="img" aria-label="' + progress + '% played">' + bars + '</div>' +
          '<div class="orbit-c-voice__meta">' +
            '<span class="orbit-c-voice__dur orbit-c-tnum">' + K.esc(p.duration || '0:12') + '</span>' +
            (st === 'unplayed' ? '<span class="orbit-c-voice__dot" aria-hidden="true"></span>' : '') +
            '<span class="orbit-c-voice__meta-label">' + (playing ? 'Playing' : (st === 'paused' ? 'Paused' : 'Voice note')) + '</span>' +
          '</div>' +
        '</div>' +
        '<button class="orbit-c-voice__speed" type="button" aria-label="Playback speed ' + p.speed + ' times">' + p.speed + '\u00D7</button>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var el = root.querySelector('.orbit-c-voice');
      var playBtn = root.querySelector('.orbit-c-voice__play');
      var speedBtn = root.querySelector('.orbit-c-voice__speed');
      var wave = root.querySelector('.orbit-c-voice__wave');
      var bars = Array.prototype.slice.call(root.querySelectorAll('.orbit-c-voice__bar'));
      var metaLabel = root.querySelector('.orbit-c-voice__meta-label');
      if (!el || !playBtn || p.state === 'loading') return;
      var durationSec = 12;
      var parts = String(p.duration || '0:12').split(':');
      if (parts.length === 2) durationSec = Math.max(1, Number(parts[0]) * 60 + Number(parts[1]) || 12);
      var cur = { progress: Number(p.progress), playing: p.state === 'playing', speed: Number(p.speed) || 1, timer: null };
      function paint() {
        var played = Math.round(cur.progress / 100 * BARS.length);
        bars.forEach(function (b, i) { b.classList.toggle('is-played', i < played); });
        wave.setAttribute('aria-label', Math.round(cur.progress) + '% played');
        var st = cur.playing ? 'playing' : (cur.progress > 0 ? 'paused' : 'unplayed');
        el.setAttribute('data-state', st);
        playBtn.innerHTML = K.icon(cur.playing ? 'pause' : 'play', 18);
        playBtn.setAttribute('aria-label', cur.playing ? 'Pause voice note' : 'Play voice note');
        if (metaLabel) metaLabel.textContent = cur.playing ? 'Playing' : (cur.progress > 0 ? 'Paused' : 'Voice note');
        var dot = root.querySelector('.orbit-c-voice__dot');
        if (dot) dot.hidden = st !== 'unplayed';
      }
      function stop() { if (cur.timer) { window.clearInterval(cur.timer); cur.timer = null; } }
      function start() {
        stop();
        cur.timer = window.setInterval(function () {
          cur.progress += (100 / (durationSec * 10)) * cur.speed;
          if (cur.progress >= 100) {
            cur.progress = 0;
            cur.playing = false;
            stop();
          }
          paint();
        }, 100);
      }
      api.onCleanup(stop);
      playBtn.addEventListener('click', function () {
        if (!cur.playing && cur.progress >= 100) cur.progress = 0;
        cur.playing = !cur.playing;
        if (cur.playing) start(); else stop();
        paint();
        api.vibrate(8);
      });
      if (speedBtn) {
        speedBtn.addEventListener('click', function () {
          var i = SPEEDS.indexOf(cur.speed);
          cur.speed = SPEEDS[(i + 1) % SPEEDS.length];
          speedBtn.textContent = cur.speed + '\u00D7';
          speedBtn.setAttribute('aria-label', 'Playback speed ' + cur.speed + ' times');
          if (cur.playing) start();
          api.vibrate(8);
        });
      }
      if (cur.playing) start();
    }
  });
})();
