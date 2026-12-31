(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var REACTIONS = {
    none: null,
    heart: { emoji: '\u2764\uFE0F', count: 1, name: 'heart', key: 'heart' },
    laugh: { emoji: '\u{1F602}', count: 1, name: 'laugh', key: 'laugh' },
    'heart+2': { emoji: '\u2764\uFE0F', count: 2, name: 'heart', key: 'heart' }
  };
  var PHOTOS = { lake: 'lake.webp', valley: 'valley.webp', fjord: 'sq-fjord.webp', cafe: 'cafe.webp', paddle: 'reel-paddle.webp' };

  function statusMarkup(status, time) {
    if (status === 'failed') {
      return '<button class="orbit-c-bubble__retry" type="button" aria-label="Message failed. Tap to retry.">' + K.icon('alert', 14) + '<span>Tap to retry</span></button>';
    }
    var icon = '';
    if (status === 'sending') icon = '<span class="orbit-c-bubble__status" role="img" aria-label="Sending">' + K.icon('clock', 14) + '</span>';
    else if (status === 'sent') icon = '<span class="orbit-c-bubble__status" role="img" aria-label="Sent">' + K.icon('check', 14) + '</span>';
    else if (status === 'delivered') icon = '<span class="orbit-c-bubble__status" role="img" aria-label="Delivered">' + K.icon('checks', 14) + '</span>';
    else if (status === 'read') icon = '<span class="orbit-c-bubble__status is-read" role="img" aria-label="Read">' + K.icon('checks', 14) + '</span>';
    return (time ? '<span class="orbit-c-bubble__time orbit-c-tnum">' + K.esc(time) + '</span>' : '') + icon;
  }

  function reactionMarkup(rec) {
    if (!rec) return '';
    return '<button class="orbit-c-bubble__reaction" type="button" aria-pressed="true" aria-label="' + rec.name + ' reaction, ' + rec.count + '">' +
      '<span aria-hidden="true">' + rec.emoji + '</span><span class="orbit-c-bubble__reaction-count orbit-c-tnum">' + rec.count + '</span></button>';
  }

  R.items.push({
    id: 'chat-bubble', name: 'Chat bubble', group: 'Chat', order: 140,
    tags: ['message', 'incoming', 'outgoing', 'reply', 'reaction', 'media', 'reel', 'deleted', 'status'],
    purpose: 'The core message unit: incoming surface-2 or outgoing cobalt, 20 px radius with a 4 px tail on the last bubble of a group. One module covers text, reply quote, photo, album, reel card, deleted state, delivery ticks and a reaction pill.',
    controls: [
      { key: 'direction', label: 'Direction', type: 'select', options: ['in', 'out'], def: 'in' },
      { key: 'content', label: 'Content', type: 'select', options: ['text', 'reply', 'media', 'album', 'reel', 'deleted'], def: 'text' },
      { key: 'status', label: 'Status', type: 'select', options: ['none', 'sending', 'sent', 'delivered', 'read', 'failed'], def: 'none' },
      { key: 'reaction', label: 'Reaction', type: 'select', options: ['none', 'heart', 'laugh', 'heart+2'], def: 'none' },
      { key: 'tail', label: 'Group tail', type: 'select', options: ['single', 'last', 'middle'], def: 'last' },
      { key: 'text', label: 'Text', type: 'text', def: 'Slides or it didn\u2019t happen. The lake was unreal.', maxlength: 110 },
      { key: 'time', label: 'Time', type: 'text', def: '14:32', maxlength: 8 }
    ],
    attributes: [
      ['class="orbit-c-msg orbit-c-msg--in"', 'in | out', 'Row alignment; out bubbles use --bubble-out, in bubbles use --bubble-in.'],
      ['class="orbit-c-bubble--tail"', 'single | last | middle', 'Last bubble of a group gets a 4 px bottom corner on its author side; middle and grouped bubbles keep 20 px.'],
      ['data-content', 'text | reply | media | album | reel | deleted', 'Content recipe; media/album/reel use a 4 px inner gutter and 16 px media radius inside the bubble.'],
      ['data-status', 'none | sending | sent | delivered | read | failed', 'Outgoing metadata: clock, single tick, double tick, solid read tick, or a danger retry button.'],
      ['class="orbit-c-bubble__reaction"', 'button[aria-pressed]', 'Reaction pill overlaps the bubble bottom edge by 8 px; 32 px visual with an extended 44 px hit area.']
    ],
    events: 'Reaction pill toggles aria-pressed and increments/decrements its count, with a spring pop (instant under reduced motion). Failed bubbles expose a retry button; long-press opens the reaction tray elsewhere in the app.',
    tweak: 'Change text or time, flip direction, swap the content recipe. Photos use assets/photos via the orbit-c-photo class; replace the img src with your own media. Keep one tail bubble per group.',
    tokens: ['--bubble-in', '--bubble-out', '--on-cobalt', '--r-bubble', '--r-tail', '--r-media', '--surface', '--hairline', '--cobalt-tint'],
    source: 'Original Orbit chat recipe from the Soft Signal spec. Bubble grouping and reaction-pill overlap patterns researched against Radix Themes (MIT) and shadcn/ui (MIT) chat examples; no third-party code vendored.',
    compose: 'MessageBubble in :feature:chat: Row with horizontalArrangement End for outgoing, Surface(shape = RoundedCornerShape(20.dp, 20.dp, 4.dp, 20.dp), color = bubbleOut/In), reply quote Column, media via AsyncImage with clip(16.dp), reaction pill Box offset(y = 8.dp).',
    alternative: 'Web: this HTML snippet + orbit-c styles; React/Vue port keeps the same data attributes. Rust: Leptos/Yew component rendering the same .orbit-c-msg structure; Yew virtual DOM updates status ticks.',
    render: function (p) {
      var out = p.direction === 'out';
      var isDeleted = p.content === 'deleted';
      var status = out ? p.status : 'none';
      var hasReaction = p.reaction !== 'none' && !isDeleted;
      var tail = p.tail !== 'middle' && !isDeleted;
      var bubbleCls = 'orbit-c-bubble' + (tail ? ' orbit-c-bubble--tail' : '') + (isDeleted ? ' orbit-c-bubble--deleted' : '');
      var isMedia = p.content === 'media' || p.content === 'album' || p.content === 'reel';
      if (isMedia) bubbleCls += ' orbit-c-bubble--media';
      var text = K.esc(p.text || '');
      var meta = '';
      var body = '';

      if (isDeleted) {
        body = '<span class="orbit-c-bubble__deleted-text">This message was deleted.</span>';
      } else if (p.content === 'media') {
        body = '<div class="orbit-c-bubble__media">' + K.photo(PHOTOS.lake, 'Lake at dusk') + '</div>' +
          '<div class="orbit-c-bubble__media-caption">' + (text || 'Lake at dusk') + '</div>';
        meta = statusMarkup(status, p.time);
      } else if (p.content === 'album') {
        body = '<div class="orbit-c-bubble__album">' +
          '<span class="orbit-c-bubble__album-tile">' + K.photo(PHOTOS.valley, 'Valley trail') + '</span>' +
          '<span class="orbit-c-bubble__album-tile">' + K.photo(PHOTOS.fjord, 'Fjord lookout') + '</span>' +
          '<span class="orbit-c-bubble__album-tile">' + K.photo(PHOTOS.cafe, 'Cafe table') + '</span>' +
          '<span class="orbit-c-bubble__album-tile">' + K.photo(PHOTOS.lake, 'Lake at dusk') + '<span class="orbit-c-bubble__album-more">+2</span></span>' +
          '</div>';
        meta = statusMarkup(status, p.time);
      } else if (p.content === 'reel') {
        body = '<div class="orbit-c-bubble__reel">' + K.photo(PHOTOS.paddle, 'Reel poster: paddleboard on a lake') +
          '<span class="orbit-c-bubble__reel-pill">Reel</span>' +
          '<span class="orbit-c-bubble__reel-play" aria-hidden="true">' + K.icon('play', 28) + '</span></div>' +
          '<div class="orbit-c-bubble__media-caption">' + (text || 'Evening paddle, no filter') + '</div>';
        meta = statusMarkup(status, p.time);
      } else {
        if (p.content === 'reply') {
          body += '<span class="orbit-c-bubble__reply">' +
            '<span class="orbit-c-bubble__reply-bar" aria-hidden="true"></span>' +
            '<span class="orbit-c-bubble__reply-body"><span class="orbit-c-bubble__reply-name">Mira</span>' +
            '<span class="orbit-c-bubble__reply-text">Slides or it didn\u2019t happen. The lake was unreal.</span></span></span>';
        }
        body += '<span class="orbit-c-bubble__text">' + (text || 'Message') + '</span>';
        meta = statusMarkup(status, p.time);
      }

      return '<div class="orbit-c-msg orbit-c-msg--' + (out ? 'out' : 'in') + (hasReaction && !isMedia ? ' has-reaction' : '') + '" data-direction="' + (out ? 'out' : 'in') + '" data-content="' + p.content + '" data-status="' + status + '">' +
        '<div class="orbit-c-bubble-row">' +
          '<div class="' + bubbleCls + '">' + body +
            (meta ? '<span class="orbit-c-bubble__meta">' + meta + '</span>' : '') +
          '</div>' +
          (hasReaction ? reactionMarkup(REACTIONS[p.reaction]) : '') +
        '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var pill = root.querySelector('.orbit-c-bubble__reaction');
      if (pill) {
        var countEl = pill.querySelector('.orbit-c-bubble__reaction-count');
        pill.addEventListener('click', function () {
          var on = pill.getAttribute('aria-pressed') === 'true';
          pill.setAttribute('aria-pressed', on ? 'false' : 'true');
          var n = Number(countEl.textContent) + (on ? -1 : 1);
          countEl.textContent = String(Math.max(0, n));
          pill.classList.remove('is-pop');
          void pill.offsetWidth;
          pill.classList.add('is-pop');
          api.vibrate(8);
        });
      }
      var retry = root.querySelector('.orbit-c-bubble__retry');
      if (retry) {
        retry.addEventListener('click', function () {
          retry.innerHTML = K.icon('clock', 14) + '<span>Sending…</span>';
          api.vibrate(8);
        });
      }
    }
  });
})();
