(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var REPLIES = [
    { name: 'Mira', tone: 1, time: '14:34', text: 'Saving you the good spot by the pier.' },
    { name: 'Tomáš', tone: 2, time: '14:35', text: 'Bringing the blue speaker and a blanket.' },
    { name: 'Anna', tone: 3, time: '14:36', text: 'I will grab ice and something cold.' },
    { name: 'David', tone: 4, time: '14:37', text: 'Count me in. Six o\u2019clock?' }
  ];
  R.items.push({
    id: 'thread-panel', name: 'Thread panel', group: 'Chat', order: 230,
    tags: ['thread', 'replies', 'comments', 'side panel', 'empty'],
    purpose: 'A side panel for replies to a single message: parent summary, reply list and a mini reply composer. Fits the desktop info pane or a right-side drawer; the empty state invites the first reply.',
    controls: [
      { key: 'replies', label: 'Replies', type: 'select', options: ['2', '4', '0'], def: '2' },
      { key: 'showParent', label: 'Show parent message', type: 'toggle', def: true }
    ],
    attributes: [
      ['class="orbit-c-thread"', 'aside', 'r20 surface panel with 20 px radius, hairline border and 16 px padding.'],
      ['class="orbit-c-thread__reply"', 'listitem', 'Replies use 28 px avatars, 13/600 names, 12 text-3 time and 14/20 body copy.'],
      ['class="orbit-c-thread__empty"', 'div', 'Shown when there are no replies: "No replies yet" plus an invitation.'],
      ['class="orbit-c-thread__composer"', 'form', 'Mini reply row with 28 px avatar, pill input and 44 px send button; appends a reply live.']
    ],
    events: 'Sending a reply (button or Enter) appends it to the list with your tone-3 avatar, updates the count and hides the empty state; the list is aria-live polite. Close button fires a light haptic tick.',
    tweak: 'Change the REPLIES array and default count. Hide the parent toggle for a standalone comment drawer; the mini composer works with the same CSS inside a full-height panel.',
    tokens: ['--surface', '--surface-2', '--hairline', '--cobalt', '--on-cobalt', '--r-bubble', '--r-full', '--e1'],
    source: 'Orbit thread panel, original. Reply-list and composer anatomy compared with shadcn/ui Sheet (MIT) and Radix Themes (MIT) examples.',
    compose: 'ThreadPanel in :feature:chat: Surface(shape = RoundedCornerShape(20.dp)) with header Row, LazyColumn of replies, empty-state Column, and a bottom mini-BasicTextField Row; used in a 300.dp end drawer at >=1280.dp.',
    alternative: 'Web: <aside class="orbit-c-thread"> inside a grid column or <dialog> drawer; React/Vue state list. Rust: Leptos/Yew with a Vec<Reply> signal and server-sent comment events.',
    render: function (p) {
      var count = Number(p.replies);
      var list = REPLIES.slice(0, count).map(function (r) {
        return '<li class="orbit-c-thread__reply">' + K.avatar({ name: r.name, size: 'sm', tone: r.tone }) +
          '<div class="orbit-c-thread__reply-body"><p class="orbit-c-thread__reply-head"><span class="orbit-c-thread__reply-name">' + r.name + '</span><span class="orbit-c-thread__reply-time orbit-c-tnum">' + r.time + '</span></p>' +
          '<p class="orbit-c-thread__reply-text">' + r.text + '</p></div></li>';
      }).join('');
      var parent = p.showParent ? '<div class="orbit-c-thread__parent">' + K.avatar({ name: 'Mira', size: 'md', tone: 1 }) +
        '<div class="orbit-c-thread__parent-body"><p class="orbit-c-thread__reply-head"><span class="orbit-c-thread__reply-name">Mira</span><span class="orbit-c-thread__reply-time orbit-c-tnum">14:32</span></p>' +
        '<p class="orbit-c-thread__reply-text">Slides or it didn\u2019t happen. The lake was unreal.</p></div></div>' : '';
      return '<aside class="orbit-c-thread" aria-label="Thread">' +
        '<header class="orbit-c-thread__head"><div><p class="orbit-c-thread__eyebrow">Thread</p><h3 class="orbit-c-thread__title"><span class="orbit-c-thread__count orbit-c-tnum">' + count + '</span> ' + (count === 1 ? 'reply' : 'replies') + '</h3></div>' +
          '<button class="orbit-c-icon-btn orbit-c-thread__close" type="button" aria-label="Close thread">' + K.icon('close', 20) + '</button></header>' +
        parent +
        '<ul class="orbit-c-thread__list" role="list" aria-live="polite">' + list + '</ul>' +
        '<div class="orbit-c-thread__empty"' + (count === 0 ? '' : ' hidden') + '><p class="orbit-c-thread__empty-title">No replies yet</p><p class="orbit-c-thread__empty-body">Be the first to reply to Mira\u2019s message.</p></div>' +
        '<form class="orbit-c-thread__composer">' + K.avatar({ name: 'You', size: 'sm', tone: 3 }) +
          '<label class="orbit-c-sr" for="cat-thread-input">Reply in thread</label>' +
          '<input class="orbit-c-thread__input" id="cat-thread-input" type="text" placeholder="Reply in thread" autocomplete="off">' +
          '<button class="orbit-c-thread__send" type="submit" aria-label="Send reply">' + K.icon('send', 16) + '</button>' +
        '</form>' +
        '</aside>';
    },
    mount: function (root, p, api) {
      var form = root.querySelector('.orbit-c-thread__composer');
      var input = root.querySelector('.orbit-c-thread__input');
      var list = root.querySelector('.orbit-c-thread__list');
      var empty = root.querySelector('.orbit-c-thread__empty');
      var countEl = root.querySelector('.orbit-c-thread__count');
      var close = root.querySelector('.orbit-c-thread__close');
      if (close) close.addEventListener('click', function () { api.vibrate(8); });
      if (!form || !input || !list) return;
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var text = input.value.trim();
        if (!text) { input.focus(); return; }
        var li = document.createElement('li');
        li.className = 'orbit-c-thread__reply is-new';
        li.innerHTML = K.avatar({ name: 'You', size: 'sm', tone: 3 }) +
          '<div class="orbit-c-thread__reply-body"><p class="orbit-c-thread__reply-head"><span class="orbit-c-thread__reply-name">You</span><span class="orbit-c-thread__reply-time orbit-c-tnum">now</span></p>' +
          '<p class="orbit-c-thread__reply-text"></p></div>';
        li.querySelector('.orbit-c-thread__reply-text').textContent = text;
        var placeholder = list.querySelector('.orbit-c-thread__placeholder');
        if (placeholder) placeholder.remove();
        list.appendChild(li);
        input.value = '';
        if (empty) empty.hidden = true;
        if (countEl) countEl.textContent = String(list.querySelectorAll('.orbit-c-thread__reply').length);
        api.vibrate(8);
      });
    }
  });
})();
