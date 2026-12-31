(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PRESETS = {
    signout: {
      icon: 'alert', tone: 'danger', title: 'Sign out of Orbit?', body: 'You\u2019ll need to sign in again on this device. Drafts and saved posts stay on your account.',
      cancel: 'Cancel', action: 'Sign out', actionTone: 'danger', size: 'sm'
    },
    delete: {
      icon: 'trash', tone: 'danger', title: 'Delete this chat?', body: 'Messages, photos and polls in this conversation will be removed for everyone. This cannot be undone.',
      cancel: 'Keep chat', action: 'Delete chat', actionTone: 'danger', size: 'sm'
    },
    info: {
      icon: 'info', tone: 'cobalt', title: 'About this dialog', body: 'Dialogs trap focus, return it to the trigger and close on Escape or scrim click. Use them for confirmations, never for long forms.',
      cancel: '', action: 'Got it', actionTone: 'primary', size: 'md'
    }
  };
  R.items.push({
    id: 'dialog', name: 'Dialog', group: 'Overlays', order: 360,
    tags: ['modal', 'confirm', 'sign out', 'focus trap', 'escape', 'scrim'],
    purpose: 'A centered r24 dialog over a scrim: icon medallion, title, short body and a Cancel / Action footer. Sign-out and delete confirmations use danger action tone; info dialogs use one primary button. Focus returns to the trigger on close.',
    controls: [
      { key: 'preset', label: 'Preset', type: 'select', options: [{ value: 'signout', label: 'Sign out' }, { value: 'delete', label: 'Delete chat' }, { value: 'info', label: 'Info' }], def: 'signout' },
      { key: 'size', label: 'Width', type: 'select', options: [{ value: 'sm', label: 'Small 360' }, { value: 'md', label: 'Medium 520' }], def: 'sm' }
    ],
    attributes: [
      ['class="orbit-c-dialog"', 'role="dialog" aria-modal="true"', 'r24 surface dialog with e2-dialog shadow, 20 px padding, max-width 360 or 520.'],
      ['aria-labelledby / aria-describedby', 'ids', 'Title and body are wired so screen readers announce both on open.'],
      ['class="orbit-c-dialog__scrim"', 'div[data-close]', '55% scrim; click dismisses the dialog, like Escape.'],
      ['class="orbit-c-dialog__action orbit-c-btn--danger"', 'button', 'Danger action for sign-out/delete; primary for info. Cancel keeps 44 px and closes without side effects.']
    ],
    events: 'Cancel, action, scrim click and Escape close the dialog; focus moves to the reopen trigger inside the preview. Reopening focuses Cancel (or the primary action when there is no Cancel). Entering runs a light haptic tick; Escape returns you to the trigger.',
    tweak: 'Choose a preset or switch width; keep titles short and bodies to one or two sentences that name the consequence. In a real app add a focus trap loop across focusable children and set inert on the page behind.',
    tokens: ['--surface', '--e2-dialog', '--r-dialog', '--scrim', '--danger', '--cobalt', '--d4', '--spring-soft'],
    source: 'Focus return, Escape handling and modal semantics adapted from Radix Dialog (MIT, https://www.radix-ui.com/primitives) and WAI-ARIA APG Dialog pattern (https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). Styling and presets original.',
    compose: 'OrbitDialog in :core:designsystem: Dialog(onDismissRequest, properties = DialogProperties(usePlatformDefaultWidth = false)) with Surface(shape = RoundedCornerShape(24.dp), tonalElevation = 0, shadowElevation = 24.dp), icon medallion, title/body, TextButtons; focus requester on cancel and focus restorer on trigger.',
    alternative: 'Web: native <dialog> with showModal() for built-in focus trapping + this CSS, or Radix Dialog. Rust: Leptos/Yew wrapping <dialog> and toggling showModal/close.',
    render: function (p) {
      var preset = PRESETS[p.preset] || PRESETS.signout;
      var size = p.size || preset.size;
      return '<div class="orbit-c-stage orbit-c-stage--dialog orbit-c-dialog-stage" data-preset="' + p.preset + '">' +
        '<div class="orbit-c-dialog__scrim" data-close></div>' +
        '<section class="orbit-c-dialog orbit-c-dialog--' + size + '" role="dialog" aria-modal="true" aria-labelledby="cat-dialog-title" aria-describedby="cat-dialog-body">' +
          '<span class="orbit-c-dialog__medallion orbit-c-dialog__medallion--' + preset.tone + '" aria-hidden="true">' + K.icon(preset.icon, 24) + '</span>' +
          '<h3 class="orbit-c-dialog__title" id="cat-dialog-title">' + K.esc(preset.title) + '</h3>' +
          '<p class="orbit-c-dialog__body" id="cat-dialog-body">' + K.esc(preset.body) + '</p>' +
          '<footer class="orbit-c-dialog__foot">' +
            (preset.cancel ? '<button class="orbit-c-btn orbit-c-btn--secondary orbit-c-btn--sm" type="button" data-act="cancel">' + K.esc(preset.cancel) + '</button>' : '') +
            '<button class="orbit-c-btn orbit-c-btn--sm orbit-c-btn--' + preset.actionTone + '" type="button" data-act="ok">' + K.esc(preset.action) + '</button>' +
          '</footer>' +
        '</section>' +
        '<button class="orbit-c-btn orbit-c-btn--secondary orbit-c-stage__reopen" type="button" data-open hidden>Open dialog</button>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var stage = root.querySelector('.orbit-c-dialog-stage');
      var dialog = root.querySelector('.orbit-c-dialog');
      var scrim = root.querySelector('.orbit-c-dialog__scrim');
      var openBtn = root.querySelector('[data-open]');
      var cancel = root.querySelector('[data-act="cancel"]');
      var ok = root.querySelector('[data-act="ok"]');
      if (!stage || !dialog) return;
      function close() {
        dialog.hidden = true;
        if (scrim) scrim.hidden = true;
        if (openBtn) { openBtn.hidden = false; openBtn.focus(); }
      }
      function open() {
        dialog.hidden = false;
        if (scrim) scrim.hidden = false;
        if (openBtn) openBtn.hidden = true;
        if (cancel) cancel.focus(); else if (ok) ok.focus();
      }
      if (openBtn) openBtn.addEventListener('click', function () { open(); api.vibrate(8); });
      if (cancel) cancel.addEventListener('click', function () { close(); api.vibrate(8); });
      if (ok) ok.addEventListener('click', function () { close(); api.vibrate(8); api.toast('Dialog confirmed'); });
      if (scrim) scrim.addEventListener('click', function () { close(); api.vibrate(8); });
      stage.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !dialog.hidden) { ev.stopPropagation(); close(); }
      });
    }
  });
})();
