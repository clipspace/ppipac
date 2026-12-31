(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var BASE = [
    { id: 'a', label: 'Coffee walk', votes: 5 },
    { id: 'b', label: 'Farmers market', votes: 4 },
    { id: 'c', label: 'Picnic by the river', votes: 2 },
    { id: 'd', label: 'Cinema', votes: 1 }
  ];

  R.items.push({
    id: 'poll-card', name: 'Poll card', group: 'Chat', order: 190,
    tags: ['poll', 'vote', 'multiple', 'single', 'results', 'closed'],
    purpose: 'A poll bubble with a 15 px question and 48 px option rows. Cobalt-tint fill shows the share from the start, the selected row gets a 3 px cobalt start bar plus a check, and the footer states votes and closing time. Single and multiple choice are supported; closed polls show the winner and block votes.',
    controls: [
      { key: 'question', label: 'Question', type: 'text', def: 'Where should we go Saturday?', maxlength: 56 },
      { key: 'state', label: 'Initial state', type: 'select', options: ['open', 'voted', 'closed'], def: 'open' },
      { key: 'multiple', label: 'Allow multiple', type: 'toggle', def: false }
    ],
    attributes: [
      ['class="orbit-c-poll"', 'role="group"', 'r16 surface-2 card with 12 px padding; question 15/600; options are real buttons.'],
      ['class="orbit-c-poll__opt is-selected"', 'button[aria-pressed]', 'Selected option gets a 3 px cobalt start bar, check glyph and cobalt-tint fill from the start.'],
      ['data-multiple="true"', 'boolean', 'Switches the leading glyph from radio circle to checkbox square and lets several options be selected.'],
      ['data-state="closed"', 'open | voted | closed', 'Closed disables voting, adds a check to the winner and labels the footer "Closed".'],
      ['style="--orbit-poll-fill: 42%"', 'percentage', 'Drives the cobalt-tint result fill width behind each option label.']
    ],
    events: 'Clicking an option votes optimistically: single replaces the choice, multiple toggles it. Totals, percentages, fill widths and the footer update immediately and a light haptic tick confirms the vote. Double votes are guarded; closed polls ignore clicks.',
    tweak: 'Change the question and the BASE options array in the module. Keep 2 to 4 short options. State=voted pre-selects the second option, state=closed shows the winner; colour follows --cobalt / --cobalt-tint.',
    tokens: ['--surface-2', '--cobalt-tint', '--cobalt', '--cobalt-tint-text', '--hairline', '--r-media', '--r-md', '--text-3'],
    source: 'Orbit poll recipe from the Soft Signal spec. Accessible radio/checkbox group semantics adapted from Radix Radio Group (MIT) and WAI-ARIA APG; custom CSS and small state script.',
    compose: 'PollCard in :feature:chat: Surface(shape = RoundedCornerShape(16.dp), color = surface2) with Column options; each option Box with background fill fraction (animateFloatAsState), leading RadioButton/Checkbox, trailing percent; vote callback guarded when closed.',
    alternative: 'Web: this snippet + 40-line script; form-based fallback posts option ids to POST /api/v1/polls/{id}/votes. Rust: Leptos/Yew component with optimistic signal and server reconciliation.',
    render: function (p) {
      var closed = p.state === 'closed';
      var mine = p.state === 'voted' ? ['b'] : (closed ? ['a'] : []);
      var total = BASE.reduce(function (s, o) { return s + o.votes; }, 0);
      var opts = BASE.map(function (o) {
        var pct = total ? Math.round(o.votes / total * 100) : 0;
        var sel = mine.indexOf(o.id) >= 0;
        return '<button class="orbit-c-poll__opt' + (sel ? ' is-selected' : '') + '" type="button" data-option="' + o.id + '" data-votes="' + o.votes + '" aria-pressed="' + (sel ? 'true' : 'false') + '"' + (closed ? ' disabled' : '') + ' style="--orbit-poll-fill: ' + pct + '%">' +
          '<span class="orbit-c-poll__fill" aria-hidden="true"></span>' +
          '<span class="orbit-c-poll__glyph ' + (p.multiple ? 'is-box' : 'is-radio') + '" aria-hidden="true"></span>' +
          '<span class="orbit-c-poll__label">' + K.esc(o.label) + '</span>' +
          '<span class="orbit-c-poll__pct orbit-c-tnum" aria-hidden="true">' + pct + '%</span>' +
          '<span class="orbit-c-poll__check" aria-hidden="true">' + K.icon('check', 16) + '</span>' +
          '</button>';
      }).join('');
      return '<div class="orbit-c-poll" role="group" aria-label="Poll: ' + K.esc(p.question) + '" data-state="' + p.state + '" data-multiple="' + (p.multiple ? 'true' : 'false') + '">' +
        '<p class="orbit-c-poll__question">' + K.esc(p.question || 'Poll question') + '</p>' +
        '<div class="orbit-c-poll__opts">' + opts + '</div>' +
        '<p class="orbit-c-poll__footer"><span class="orbit-c-poll__votes orbit-c-tnum">' + total + ' votes</span>' +
          (closed ? ', <span class="orbit-c-poll__closed">' + K.icon('check', 14) + 'Closed</span>' : ', <span class="orbit-c-poll__ends">ends in 1 day</span>') +
        '</p>' +
        '<p class="orbit-c-poll__live orbit-c-sr" aria-live="polite"></p>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var poll = root.querySelector('.orbit-c-poll');
      if (!poll) return;
      var opts = Array.prototype.slice.call(poll.querySelectorAll('.orbit-c-poll__opt'));
      var votesEl = poll.querySelector('.orbit-c-poll__votes');
      var live = poll.querySelector('.orbit-c-poll__live');
      var multiple = !!p.multiple;
      if (poll.getAttribute('data-state') === 'closed') return;
      opts.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var selected = btn.getAttribute('aria-pressed') === 'true';
          var votes = Number(btn.getAttribute('data-votes'));
          if (!multiple) {
            opts.forEach(function (other) {
              if (other === btn) return;
              var v = Number(other.getAttribute('data-votes'));
              if (other.getAttribute('aria-pressed') === 'true') {
                v = Math.max(0, v - 1);
                other.setAttribute('data-votes', String(v));
                other.setAttribute('aria-pressed', 'false');
                other.classList.remove('is-selected');
              }
            });
            if (selected) {
              votes = Math.max(0, votes - 1);
              btn.setAttribute('aria-pressed', 'false');
              btn.classList.remove('is-selected');
            } else {
              votes += 1;
              btn.setAttribute('aria-pressed', 'true');
              btn.classList.add('is-selected');
            }
          } else {
            votes = Math.max(0, votes + (selected ? -1 : 1));
            btn.setAttribute('data-votes', String(votes));
            btn.setAttribute('aria-pressed', selected ? 'false' : 'true');
            btn.classList.toggle('is-selected', !selected);
          }
          btn.setAttribute('data-votes', String(votes));
          var total = 0;
          opts.forEach(function (o) { total += Number(o.getAttribute('data-votes')); });
          opts.forEach(function (o) {
            var v = Number(o.getAttribute('data-votes'));
            var pct = total ? Math.round(v / total * 100) : 0;
            o.style.setProperty('--orbit-poll-fill', pct + '%');
            var pctEl = o.querySelector('.orbit-c-poll__pct');
            if (pctEl) pctEl.textContent = pct + '%';
            o.setAttribute('aria-label', o.querySelector('.orbit-c-poll__label').textContent + ', ' + v + ' votes, ' + pct + '%');
          });
          if (votesEl) votesEl.textContent = total + ' votes';
          if (live) live.textContent = 'Vote recorded. ' + total + ' votes total.';
          api.vibrate(8);
        });
      });
    }
  });
})();
