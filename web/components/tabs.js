(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'tabs', name: 'Tabs', group: 'Forms', order: 100,
    tags: ['tablist', 'underline', 'keyboard', 'roving tabindex', 'panel'],
    purpose: 'Underline tabs for switching between views inside a panel. Implements the WAI-ARIA tabs pattern with roving tabindex and Left/Right/Home/End keys, plus an animated cobalt indicator.',
    controls: [
      { key: 'active', label: 'Active tab', type: 'select', options: ['Overview', 'Members', 'Media'], def: 'Overview' },
      { key: 'variant', label: 'Variant', type: 'select', options: ['underline', 'pill'], def: 'underline' }
    ],
    attributes: [
      ['role="tablist"', 'container', 'Names the tab set with aria-label; arrow keys move between tabs.'],
      ['role="tab" aria-selected', 'button', 'Roving tabindex: active tab has tabindex 0, others -1. aria-controls points at its panel.'],
      ['role="tabpanel" hidden', 'section', 'Only the active panel is shown; focusable with tabindex 0 so keyboard users can read it.'],
      ['data-active / data-variant', 'state', 'Styles the active label and the pill/underline indicator.']
    ],
    events: 'Click or ArrowLeft/ArrowRight/Home/End selects a tab, moves focus, shows its panel and fires a light haptic tick. The indicator slides 220 ms; reduced motion jumps instantly.',
    tweak: 'Replace the tab labels and panel copy arrays. Panels can be any markup; keep ids unique and link each tab with aria-controls / aria-labelledby.',
    tokens: ['--cobalt', '--hairline', '--text-2', '--text', '--surface-2', '--d3'],
    source: 'Keyboard model and roving tabindex adapted from Radix Tabs (MIT, https://www.radix-ui.com/primitives) and the WAI-ARIA APG Tabs pattern (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/).',
    compose: 'OrbitTabs in :core:designsystem: PrimaryTabRow / ScrollableTabRow with custom indicator (cobalt 2.dp underline or pill), or a Row with selectableGroup() and AnimatedContent for panels.',
    alternative: 'Web: role=tablist buttons or Shoelace sl-tab-group (MIT). Rust: Leptos/Yew tab state with tablist roles; Yew Router for route-backed tabs.',
    render: function (p) {
      var tabs = ['Overview', 'Members', 'Media'];
      var active = tabs.indexOf(p.active) >= 0 ? p.active : tabs[0];
      var panels = {
        Overview: 'Private group for the lake trip. 4 members, 12 photos and one open poll.',
        Members: 'Mira, Tomáš, Anna and David. Two are online right now.',
        Media: '9 photos and 2 reels shared in this chat. Tap any tile to open it.'
      };
      var activeIdx = tabs.indexOf(active);
      return '<div class="orbit-c-tabs orbit-c-tabs--' + p.variant + '" data-variant="' + p.variant + '" data-active-index="' + activeIdx + '" style="--tab-count: ' + tabs.length + '; --tab-index: ' + activeIdx + '">' +
        '<div class="orbit-c-tabs__list" role="tablist" aria-label="Chat details">' +
          '<span class="orbit-c-tabs__indicator" aria-hidden="true"></span>' +
          tabs.map(function (t, i) {
            var id = 'cat-tab-' + t.toLowerCase();
            return '<button class="orbit-c-tabs__tab" id="' + id + '" type="button" role="tab" aria-selected="' + (t === active ? 'true' : 'false') + '" aria-controls="cat-panel-' + t.toLowerCase() + '" tabindex="' + (t === active ? '0' : '-1') + '" data-tab="' + t + '">' + t + '</button>';
          }).join('') +
        '</div>' +
        tabs.map(function (t) {
          return '<div class="orbit-c-tabs__panel" id="cat-panel-' + t.toLowerCase() + '" role="tabpanel" aria-labelledby="cat-tab-' + t.toLowerCase() + '" tabindex="0"' + (t === active ? '' : ' hidden') + '>' + panels[t] + '</div>';
        }).join('') +
        '</div>';
    },
    mount: function (root, p, api) {
      var wrap = root.querySelector('.orbit-c-tabs');
      if (!wrap) return;
      var tabs = Array.prototype.slice.call(wrap.querySelectorAll('[role=tab]'));
      var panels = Array.prototype.slice.call(wrap.querySelectorAll('[role=tabpanel]'));
      function select(i, focus) {
        i = (i + tabs.length) % tabs.length;
        var tab = tabs[i];
        tabs.forEach(function (t, j) {
          var on = j === i;
          t.setAttribute('aria-selected', on ? 'true' : 'false');
          t.tabIndex = on ? 0 : -1;
          if (panels[j]) panels[j].hidden = !on;
        });
        wrap.setAttribute('data-active-index', String(i));
        wrap.style.setProperty('--tab-index', String(i));
        if (focus) tab.focus();
        api.vibrate(8);
      }
      tabs.forEach(function (tab, i) {
        tab.addEventListener('click', function () { select(i, false); });
        tab.addEventListener('keydown', function (ev) {
          if (ev.key === 'ArrowRight') { ev.preventDefault(); select(i + 1, true); }
          else if (ev.key === 'ArrowLeft') { ev.preventDefault(); select(i - 1, true); }
          else if (ev.key === 'Home') { ev.preventDefault(); select(0, true); }
          else if (ev.key === 'End') { ev.preventDefault(); select(tabs.length - 1, true); }
        });
      });
    }
  });
})();
