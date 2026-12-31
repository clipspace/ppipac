(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var STATUS = {
    online: { text: 'Online', cls: 'is-online' },
    typing: { text: 'typing…', cls: 'is-typing' },
    'last seen': { text: 'Last seen 14:20', cls: 'is-last' }
  };
  R.items.push({
    id: 'top-bar', name: 'Chat top bar', group: 'Navigation', order: 440,
    tags: ['top bar', 'header', 'glass', 'status', 'back', 'call', 'chat'],
    purpose: 'The 56 px glass chat top bar: back button, 36 px avatar, name with online/typing/last-seen status, call and info buttons. Glass is allowed here because messages scroll beneath it; collapsing shrinks the title role to 17/600.',
    controls: [
      { key: 'title', label: 'Chat name', type: 'text', def: 'Mira Kovář', maxlength: 24 },
      { key: 'status', label: 'Status', type: 'select', options: [{ value: 'online', label: 'Online' }, { value: 'typing', label: 'Typing…' }, { value: 'last seen', label: 'Last seen' }], def: 'online' },
      { key: 'collapsed', label: 'Collapsed', type: 'toggle', def: false },
      { key: 'call', label: 'Show call button', type: 'toggle', def: true },
      { key: 'info', label: 'Show info button', type: 'toggle', def: true }
    ],
    attributes: [
      ['class="orbit-c-chat-topbar"', 'header', '56 px glass bar on --glass with 24 px blur, hairline border and e1; 96% solid fallback without backdrop-filter.'],
      ['class="orbit-c-chat-topbar is-collapsed"', 'modifier', 'Collapsed state uses the 17/24 600 title role and keeps the 56 px height fixed.'],
      ['class="orbit-c-chat-topbar__status is-online|is-typing|is-last"', 'span', 'Online is emerald, typing is cobalt, last seen is text-3; words accompany the colour.'],
      ['aria-label on icon buttons', 'string', 'Back, Call and Chat info are 44 px icon buttons with names and tooltips.']
    ],
    events: 'Back, call and info buttons fire their navigation or sheet intent (light haptic in this preview) and show tooltips on hover/focus. The typing status swaps in 160 ms alongside the typing bubble; reduced motion keeps it static.',
    tweak: 'Change name, status or hide call/info with capabilities. Keep the title single-line ellipsis; the bar is glass only while content scrolls under it.',
    tokens: ['--glass', '--glass-solid', '--glass-border', '--e1', '--emerald', '--cobalt-text', '--text-3', '--r-bubble'],
    source: 'Orbit chat top bar recipe from the Soft Signal spec. Collapsing toolbars and glass-over-content patterns compared with Radix Themes and shadcn/ui (MIT); CSS original.',
    compose: 'ChatTopBar in :feature:chat: TopAppBar-like Row(Modifier.height(56.dp).background(glass).border(1.dp, glassBorder)) with IconButton ArrowBack, OrbitAvatar 36.dp, Column titleSmall + status caption, IconButton Call and Info; title collapses with TopAppBarScrollBehavior or a manual lazyListState offset.',
    alternative: 'Web: this header; sticky positioned over the message scroller, or Shoelace sl-page-header if you want slots. Rust: Leptos/Yew header component reading presence from the WS/SSE sync stream.',
    render: function (p) {
      var st = STATUS[p.status] || STATUS.online;
      var collapsed = !!p.collapsed;
      return '<div class="orbit-c-topbar-wrap">' +
        '<header class="orbit-c-chat-topbar' + (collapsed ? ' is-collapsed' : '') + '" data-status="' + p.status + '">' +
          '<button class="orbit-c-icon-btn orbit-c-chat-topbar__btn" type="button" aria-label="Back to chats" data-tip="Back">' + K.icon('arrow-left', 22) + '</button>' +
          K.avatar({ name: p.title || 'Mira', size: 'md', tone: 1, online: p.status === 'online' }) +
          '<div class="orbit-c-chat-topbar__who"><p class="orbit-c-chat-topbar__name">' + K.esc(p.title || 'Chat') + '</p>' +
            '<p class="orbit-c-chat-topbar__status ' + st.cls + '">' + (p.status === 'online' ? '<span class="orbit-c-chat-topbar__dot" aria-hidden="true"></span>' : '') + st.text + '</p></div>' +
          (p.call ? '<button class="orbit-c-icon-btn orbit-c-chat-topbar__btn" type="button" aria-label="Call ' + K.esc(p.title || '') + '" data-tip="Call">' + K.icon('phone', 22) + '</button>' : '') +
          (p.info ? '<button class="orbit-c-icon-btn orbit-c-chat-topbar__btn" type="button" aria-label="Chat info" data-tip="Chat info">' + K.icon('info', 22) + '</button>' : '') +
        '</header>' +
        '</div>';
    },
    mount: function (root, p, api) {
      Array.prototype.forEach.call(root.querySelectorAll('.orbit-c-chat-topbar__btn'), function (b) {
        b.addEventListener('click', function () { api.vibrate(8); });
      });
    }
  });
})();
