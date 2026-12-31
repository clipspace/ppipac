(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'chat-row', name: 'Chat row', group: 'Chat', order: 150,
    tags: ['inbox', 'conversation', 'unread', 'pinned', 'muted', 'selected'],
    purpose: 'A 72 px inbox row with a 52 px avatar, one-line name and preview, time, unread pill and pin or mute glyphs. Selected rows use cobalt-tint with no chevron; previews adapt to draft, photo, voice note and poll message kinds.',
    controls: [
      { key: 'name', label: 'Name', type: 'text', def: 'Mira Kovář', maxlength: 26 },
      { key: 'preview', label: 'Preview text', type: 'text', def: 'See you at the lake at six?', maxlength: 64 },
      { key: 'previewKind', label: 'Preview kind', type: 'select', options: ['text', 'draft', 'media', 'voice', 'poll'], def: 'text' },
      { key: 'unread', label: 'Unread', type: 'text', def: '3', maxlength: 4 },
      { key: 'time', label: 'Time', type: 'text', def: '14:32', maxlength: 8 },
      { key: 'state', label: 'State', type: 'select', options: ['default', 'selected'], def: 'default' },
      { key: 'kind', label: 'Chat kind', type: 'select', options: ['dm', 'group'], def: 'dm' },
      { key: 'pinned', label: 'Pinned', type: 'toggle', def: true },
      { key: 'muted', label: 'Muted', type: 'toggle', def: false },
      { key: 'online', label: 'Online', type: 'toggle', def: true }
    ],
    attributes: [
      ['class="orbit-c-chat-row is-selected"', 'default | is-selected', 'Selected row uses --cobalt-tint background and aria-current="true"; no chevron.'],
      ['class="orbit-c-chat-row"', 'button', '72 px min height, 16 px gutter, 20 px radius on hover and selected.'],
      ['aria-label', 'string', 'Combines name, preview, time and unread count so the row reads as one sentence.'],
      ['data-preview-kind', 'text | draft | media | voice | poll', 'Draft prefixes "Draft:" in cobalt; media/voice/poll add their glyph and literal kind label.']
    ],
    events: 'Click opens the chat (vibrates lightly here). On touch, swipe left reveals Pin and Archive; long-press or right-click opens the row menu. Hover shows quick actions on desktop.',
    tweak: 'Change name, preview, time and unread count; set kind to group for a group avatar tone. Unread 0 hides the pill, counts above 99 become 99+. Keep the name and preview single-line with ellipsis.',
    tokens: ['--surface-2', '--cobalt-tint', '--cobalt', '--on-cobalt', '--text-3', '--emerald', '--r-bubble'],
    source: 'Orbit recipe from the Soft Signal spec. Row action and swipe-reveal pattern adapted from Radix Themes / shadcn/ui examples (MIT); avatar composition original.',
    compose: 'ChatRow in :feature:inbox: Row with 72.dp min height, 52.dp OrbitAvatar, Column(weight 1) titleSmall + bodySmall, trailing Column time caption + OrbitBadge; selected containerColor = cobaltTint; combinedClickable for tap + long-press.',
    alternative: 'Web: <button class="orbit-c-chat-row"> or <a href="/chats/:id"> with the same spans; React/Vue list keyed by chat id. Rust: Leptos/Yew row with the same classes and an on:click handler.',
    render: function (p) {
      var isGroup = p.kind === 'group';
      var unreadRaw = String(p.unread == null ? '' : p.unread).trim();
      var n = Number(unreadRaw);
      var showBadge = unreadRaw !== '' && unreadRaw !== '0' && (isNaN(n) || n > 0);
      var badgeText = !isNaN(n) && n > 99 ? '99+' : unreadRaw;
      var colorTone = isGroup ? 5 : 1;
      var avatar = K.avatar({ name: p.name || 'Mira', size: 'xl', tone: colorTone, online: !!p.online && !isGroup });
      var preview = '';
      if (p.previewKind === 'draft') preview = '<span class="orbit-c-chat-row__draft">Draft:</span> ' + K.esc(p.preview);
      else if (p.previewKind === 'media') preview = K.icon('image', 16) + '<span>Photo' + (p.preview ? ', ' + K.esc(p.preview) : '') + '</span>';
      else if (p.previewKind === 'voice') preview = K.icon('mic', 16) + '<span>Voice note, 0:12</span>';
      else if (p.previewKind === 'poll') preview = K.icon('poll', 16) + '<span>Poll, 12 votes</span>';
      else preview = K.esc(p.preview);
      var icons = (p.pinned ? K.icon('pin', 14) : '') + (p.muted ? K.icon('mute', 14) : '');
      var selected = p.state === 'selected';
      var spoken = (p.name || 'Chat') + (showBadge ? ', ' + badgeText + ' unread' : '') + ', ' + (p.time || '');
      return '<button class="orbit-c-chat-row' + (selected ? ' is-selected' : '') + '" type="button" data-preview-kind="' + p.previewKind + '" data-chat-kind="' + p.kind + '"' +
        (selected ? ' aria-current="true"' : '') + ' aria-label="' + K.esc(spoken) + '">' +
        '<span class="orbit-c-chat-row__avatar">' + avatar + '</span>' +
        '<span class="orbit-c-chat-row__main">' +
          '<span class="orbit-c-chat-row__top">' +
            '<span class="orbit-c-chat-row__name">' + K.esc(p.name || 'Chat') + '</span>' +
            (icons ? '<span class="orbit-c-chat-row__flags" aria-hidden="true">' + icons + '</span>' : '') +
            '<span class="orbit-c-chat-row__time orbit-c-tnum">' + K.esc(p.time || '') + '</span>' +
          '</span>' +
          '<span class="orbit-c-chat-row__bottom">' +
            '<span class="orbit-c-chat-row__preview">' + preview + '</span>' +
            (showBadge ? '<span class="orbit-c-chat-row__badge orbit-c-tnum">' + K.esc(badgeText) + '</span>' : '') +
          '</span>' +
        '</span>' +
        '</button>';
    },
    mount: function (root, p, api) {
      var row = root.querySelector('.orbit-c-chat-row');
      if (row) row.addEventListener('click', function () { api.vibrate(8); });
    }
  });
})();
