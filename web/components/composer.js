(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'composer', name: 'Composer', group: 'Chat', order: 170,
    tags: ['message input', 'glass', 'send', 'reply', 'edit', 'attachment'],
    purpose: 'The floating glass capsule composer: attach, auto-growing message input, camera or send action, plus reply and edit bars stacked inside the same glass. Grows from one to five lines, then scrolls.',
    controls: [
      { key: 'state', label: 'State', type: 'select', options: ['empty', 'text', 'reply', 'edit', 'disabled'], def: 'text' },
      { key: 'text', label: 'Draft text', type: 'text', def: 'Meet at the lake at six?', maxlength: 120 },
      { key: 'replyName', label: 'Reply to', type: 'text', def: 'Mira', maxlength: 20 },
      { key: 'placeholder', label: 'Placeholder', type: 'text', def: 'Message', maxlength: 24 }
    ],
    attributes: [
      ['class="orbit-c-composer"', 'data-state', 'Glass capsule r28 on --glass with 24 px blur, hairline border and e1; falls back to 96% solid when backdrop-filter is unsupported.'],
      ['class="orbit-c-composer__input"', 'textarea', 'Auto-growing 1 to 5 line field; placeholder "Message" in text-3; Enter sends on web, Shift+Enter adds a line.'],
      ['class="orbit-c-composer__send"', 'button', '40 px visual cobalt circle (44 px hit) shown only when text exists; 160 ms scale/fade swap from the camera button.'],
      ['class="orbit-c-composer__bar"', 'reply | edit', 'Context bar above the row: 3 px cobalt quote bar for reply, surface-3 tint and "Editing message" for edit, X button 44 px.'],
      ['data-state="disabled"', 'state', 'Shows the inline notice "You can\u2019t send messages in this chat." and disables every control.']
    ],
    events: 'Typing toggles between camera and send and grows the textarea up to five lines. Enter (without Shift) sends, clears the field and dispatches an orbit:send CustomEvent. X removes the reply or edit bar. Disabled state blocks all input.',
    tweak: 'Change placeholder, draft and reply name; use state=reply or state=edit to preview the context bar. Swap the glass fill via --glass / --glass-solid; keep the capsule margin 8 px above the safe area in the real chat.',
    tokens: ['--glass', '--glass-solid', '--glass-border', '--glass-ink', '--e1', '--r-sheet', '--cobalt', '--r-full', '--d2'],
    source: 'Orbit composer recipe from the Soft Signal spec. Reply/edit context-bar pattern and glass fallback adapted from shadcn/ui Input / Radix Popover examples (MIT); no code vendored.',
    compose: 'Composer in :feature:chat: Column in a Surface(shape = RoundedCornerShape(28.dp), color = glass, border), Row with IconButton(Add), BasicTextField(maxLines = 5) with animateContentSize, trailing IconButton morphing Camera to Send via AnimatedContent, reply bar Surface above.',
    alternative: 'Web: this form + tiny JS auto-grow; contenteditable variants exist in Radix/ProseMirror but are unnecessary here. Rust: Leptos/Yew controlled textarea with on:input and on:keydown.',
    render: function (p) {
      var st = p.state;
      var disabled = st === 'disabled';
      var hasText = st === 'text' || st === 'reply' || st === 'edit';
      var val = hasText ? K.esc(p.text || '') : '';
      var bar = '';
      if (st === 'reply') {
        bar = '<div class="orbit-c-composer__bar orbit-c-composer__bar--reply">' +
          '<span class="orbit-c-composer__bar-line" aria-hidden="true"></span>' +
          '<span class="orbit-c-composer__bar-body"><span class="orbit-c-composer__bar-name">' + K.esc(p.replyName || 'Mira') + '</span>' +
          '<span class="orbit-c-composer__bar-text">Slides or it didn\u2019t happen. The lake was unreal.</span></span>' +
          '<button class="orbit-c-composer__bar-close" type="button" aria-label="Cancel reply">' + K.icon('close', 18) + '</button></div>';
      } else if (st === 'edit') {
        bar = '<div class="orbit-c-composer__bar orbit-c-composer__bar--edit">' +
          '<span class="orbit-c-composer__bar-line" aria-hidden="true"></span>' +
          '<span class="orbit-c-composer__bar-body"><span class="orbit-c-composer__bar-name">Editing message</span>' +
          '<span class="orbit-c-composer__bar-text">' + (K.esc(p.text) || 'Updated message') + '</span></span>' +
          '<button class="orbit-c-composer__bar-close" type="button" aria-label="Cancel edit">' + K.icon('close', 18) + '</button></div>';
      }
      var notice = disabled ? '<p class="orbit-c-composer__notice">' + K.icon('info', 16) + '<span>You can\u2019t send messages in this chat.</span></p>' : '';
      return '<div class="orbit-c-composer-wrap">' + notice +
        '<div class="orbit-c-composer' + (disabled ? ' is-disabled' : '') + '" data-state="' + st + '">' +
          bar +
          '<div class="orbit-c-composer__row">' +
            '<button class="orbit-c-composer__icon" type="button" aria-label="Add attachment"' + (disabled ? ' disabled' : '') + '>' + K.icon('plus', 24) + '</button>' +
            '<textarea class="orbit-c-composer__input" rows="1" placeholder="' + K.esc(p.placeholder || 'Message') + '" aria-label="' + K.esc(p.placeholder || 'Message') + '"' + (disabled ? ' disabled' : '') + '>' + val + '</textarea>' +
            '<button class="orbit-c-composer__icon orbit-c-composer__camera" type="button" aria-label="Take a photo"' + (hasText ? ' hidden' : '') + (disabled ? ' disabled' : '') + '>' + K.icon('camera', 24) + '</button>' +
            '<button class="orbit-c-composer__send" type="button" aria-label="Send message"' + (hasText ? '' : ' hidden') + '>' + K.icon('send', 18) + '</button>' +
          '</div>' +
        '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var composer = root.querySelector('.orbit-c-composer');
      var input = root.querySelector('.orbit-c-composer__input');
      var send = root.querySelector('.orbit-c-composer__send');
      var camera = root.querySelector('.orbit-c-composer__camera');
      if (!composer || !input) return;
      function grow() {
        input.style.height = 'auto';
        var line = 21;
        var max = line * 5 + 14;
        var h = Math.min(max, Math.max(24, input.scrollHeight));
        input.style.height = h + 'px';
        input.style.overflowY = input.scrollHeight > max ? 'auto' : 'hidden';
      }
      function sync() {
        var has = input.value.trim().length > 0;
        if (send) send.hidden = !has;
        if (camera) camera.hidden = has;
        composer.setAttribute('data-state', has ? 'text' : 'empty');
        grow();
      }
      function cancelBar() {
        var bar = composer.querySelector('.orbit-c-composer__bar');
        if (bar) bar.remove();
        composer.setAttribute('data-state', input.value.trim() ? 'text' : 'empty');
        input.focus();
      }
      var closes = root.querySelectorAll('.orbit-c-composer__bar-close');
      Array.prototype.forEach.call(closes, function (btn) { btn.addEventListener('click', function () { cancelBar(); api.vibrate(8); }); });
      if (input.disabled) { grow(); return; }
      input.addEventListener('input', sync);
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (send && !send.hidden) send.click();
        }
      });
      if (send) {
        send.addEventListener('click', function () {
          var text = input.value.trim();
          if (!text) return;
          input.value = '';
          sync();
          input.focus();
          api.vibrate(8);
          composer.dispatchEvent(new CustomEvent('orbit:send', { bubbles: true, detail: { text: text } }));
          api.toast('Message sent');
        });
      }
      sync();
    }
  });
})();
