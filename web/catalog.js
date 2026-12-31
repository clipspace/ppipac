/* Orbit puzzle component catalog — controls, snippets, theming, deep links.
   Runs after all web/components/*.js modules have registered into window.OrbitCatalog.items.
   No dependencies, works from file:// or any static server. */
(function () {
  'use strict';

  var GROUP_ORDER = ['Actions', 'Forms', 'Identity', 'Chat', 'Media', 'Overlays', 'Navigation', 'Feedback', 'Settings', 'Calls & permissions'];
  var STORE_KEY = 'orbit-catalog-prefs-v1';
  var PRESETS = {
    cobalt: '#2457F5',
    teal: '#0F766E',
    ember: '#B45309',
    rose: '#BE123C',
    ink: '#334155'
  };
  var BASE = { light: '#F5F6F8', surface: '#FFFFFF', surfaceDark: '#151A21', surfaceDark2: '#1E252F', bgDark: '#0E1116' };

  var state = {
    theme: 'light',
    accent: 'cobalt',
    custom: '#2457F5',
    viewport: 'desktop',
    reduced: false,
    query: '',
    activeId: null
  };
  var cards = [];
  var activeIndex = -1;
  var toastTimer = null;
  var mqReduced = null;
  var spyLock = false;
  var spyTimer = null;
  var spyUnlock = null;
  var els = {};

  var registry = (window.OrbitCatalog = window.OrbitCatalog || {});
  if (!Array.isArray(registry.items)) registry.items = [];

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function optVal(o) { return typeof o === 'string' ? o : String(o.value); }
  function optLabel(o) { return typeof o === 'string' ? o : (o.label || String(o.value)); }
  function slug(v) { return String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

  /* ---------------- storage ---------------- */
  function readPrefs() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) { return {}; }
  }
  function writePrefs() {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({
        theme: state.theme, accent: state.accent, custom: state.custom,
        viewport: state.viewport, reduced: state.reduced
      }));
    } catch (e) { /* private mode or file:// — preferences simply do not persist */ }
  }

  /* ---------------- colour maths (accent derivation) ---------------- */
  function parseHex(hex) {
    var h = String(hex || '').trim().replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return [36, 87, 245];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function toHex(rgb) {
    return '#' + rgb.map(function (c) {
      var v = Math.max(0, Math.min(255, Math.round(c)));
      return (v < 16 ? '0' : '') + v.toString(16);
    }).join('').toUpperCase();
  }
  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function relLum(rgb) {
    var s = rgb.map(function (c) {
      var v = c / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
  }
  function contrast(a, b) {
    var la = relLum(a), lb = relLum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function ensureAgainst(color, bg, min, direction) {
    var out = color.slice();
    var target = direction === 'light' ? [255, 255, 255] : [0, 0, 0];
    for (var i = 0; i < 40 && contrast(out, bg) < min; i++) out = mix(out, target, 0.06);
    return out;
  }
  var WHITE = [255, 255, 255];
  var INK = [14, 17, 22];

  function accentVars() {
    var hex = state.accent === 'custom' ? state.custom : (PRESETS[state.accent] || PRESETS.cobalt);
    var seed = parseHex(hex);
    var isDark = state.theme === 'dark';
    /* Accent fill must hold readable ink. Prefer white ink (Orbit bubbles/CTA), fall back to ink only for very light picks. */
    var ink = contrast(seed, WHITE) >= contrast(seed, INK) ? 'white' : 'ink';
    var fill = ink === 'white' ? ensureAgainst(seed, WHITE, 4.6, 'ink') : ensureAgainst(seed, INK, 4.6, 'light');
    var on = ink === 'white' ? WHITE : INK;
    var press = mix(fill, INK, 0.14);
    var bg = isDark ? parseHex(BASE.bgDark) : parseHex(BASE.light);
    var surface = isDark ? parseHex(BASE.surfaceDark) : WHITE;
    var tint = isDark ? mix(fill, parseHex(BASE.bgDark), 0.80) : mix(fill, WHITE, 0.89);
    var textBase = isDark ? mix(fill, WHITE, 0.46) : fill;
    var text = ensureAgainst(ensureAgainst(textBase, surface, 4.6, isDark ? 'light' : 'ink'), bg, 4.6, isDark ? 'light' : 'ink');
    var tintText = isDark
      ? ensureAgainst(mix(fill, WHITE, 0.55), tint, 4.6, 'light')
      : ensureAgainst(mix(fill, INK, 0.22), tint, 4.6, 'ink');
    var meta = 'rgba(' + Math.round(on[0]) + ',' + Math.round(on[1]) + ',' + Math.round(on[2]) + ',0.86)';
    return {
      fill: toHex(fill), press: toHex(press), on: toHex(on), tint: toHex(tint),
      tintText: toHex(tintText), text: toHex(text), meta: meta
    };
  }

  function applyAccentVars() {
    var root = document.documentElement;
    root.setAttribute('data-cat-accent', state.accent);
    if (state.accent === 'cobalt') {
      ['--cat-accent-fill', '--cat-accent-press', '--cat-accent-on', '--cat-accent-tint',
        '--cat-accent-tint-text', '--cat-accent-text', '--cat-accent-meta'].forEach(function (v) {
        root.style.removeProperty(v);
      });
      return;
    }
    var v = accentVars();
    root.style.setProperty('--cat-accent-fill', v.fill);
    root.style.setProperty('--cat-accent-press', v.press);
    root.style.setProperty('--cat-accent-on', v.on);
    root.style.setProperty('--cat-accent-tint', v.tint);
    root.style.setProperty('--cat-accent-tint-text', v.tintText);
    root.style.setProperty('--cat-accent-text', v.text);
    root.style.setProperty('--cat-accent-meta', v.meta);
  }

  /* ---------------- preferences -> DOM ---------------- */
  function prefersReduced() {
    return state.reduced || !!(mqReduced && mqReduced.matches);
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-cat-theme', state.theme);
    $all('.cat-theme').forEach(function (el) {
      el.setAttribute('data-theme', state.theme);
      el.setAttribute('data-accent', state.accent);
    });
    $all('input[name="cat-theme"]').forEach(function (r) { r.checked = r.value === state.theme; });
    applyAccentVars();
  }

  function applyViewport() {
    if (els.app) els.app.setAttribute('data-viewport', state.viewport);
    $all('input[name="cat-viewport"]').forEach(function (r) { r.checked = r.value === state.viewport; });
  }

  function applyReduced() {
    if (els.app) els.app.setAttribute('data-reduced-motion', state.reduced ? 'true' : 'false');
    if (els.reducedBtn) els.reducedBtn.setAttribute('aria-checked', state.reduced ? 'true' : 'false');
    document.documentElement.setAttribute('data-cat-reduced', state.reduced ? 'true' : 'false');
  }

  function applyAccentUI() {
    $all('[data-accent]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-accent') === state.accent ? 'true' : 'false');
    });
    if (els.accentCustom) els.accentCustom.value = state.accent === 'custom' ? state.custom : (PRESETS[state.accent] || state.custom);
    if (els.accentReset) els.accentReset.hidden = state.accent === 'cobalt';
  }

  function syncPrefsToDOM() {
    applyTheme();
    applyViewport();
    applyReduced();
    applyAccentUI();
  }

  function setPref(key, value) {
    state[key] = value;
    syncPrefsToDOM();
    writePrefs();
  }

  /* ---------------- toast / live region ---------------- */
  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    if (els.live) els.live.textContent = message;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, 2200);
  }

  function live(message) {
    if (els.live) els.live.textContent = message;
  }

  /* ---------------- clipboard ---------------- */
  function copyText(text, okMsg) {
    function done(ok) {
      showToast(ok ? okMsg : 'Copy failed. Select the snippet and copy it manually.');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { fallback(); });
    } else {
      fallback();
    }
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        done(!!ok);
      } catch (e) { done(false); }
    }
  }

  /* ---------------- card state / controls ---------------- */
  function defaultState(def) {
    var s = {};
    (def.controls || []).forEach(function (c) {
      if (c.def !== undefined) s[c.key] = c.def;
      else if (c.type === 'toggle') s[c.key] = false;
      else if (c.type === 'range') s[c.key] = Number(c.min || 0);
      else if (c.type === 'select') s[c.key] = optVal(c.options[0]);
      else s[c.key] = '';
    });
    return s;
  }

  function controlMarkup(def, c, s) {
    var id = 'cat-ctl-' + def.id + '-' + slug(c.key);
    var val = s[c.key];
    if (c.type === 'select') {
      return '<label class="cat-control" for="' + id + '">' +
        '<span class="cat-control__label">' + esc(c.label) + '</span>' +
        '<select class="cat-select" id="' + id + '" data-key="' + esc(c.key) + '">' +
        c.options.map(function (o) {
          var v = optVal(o);
          return '<option value="' + esc(v) + '"' + (String(val) === v ? ' selected' : '') + '>' + esc(optLabel(o)) + '</option>';
        }).join('') +
        '</select></label>';
    }
    if (c.type === 'text') {
      return '<label class="cat-control" for="' + id + '">' +
        '<span class="cat-control__label">' + esc(c.label) + '</span>' +
        '<input class="cat-input" id="' + id + '" type="text" value="' + esc(val) + '" data-key="' + esc(c.key) + '"' +
        (c.maxlength ? ' maxlength="' + c.maxlength + '"' : '') + ' autocomplete="off" spellcheck="false"></label>';
    }
    if (c.type === 'toggle') {
      return '<label class="cat-check" for="' + id + '">' +
        '<input type="checkbox" id="' + id + '" data-key="' + esc(c.key) + '"' + (val ? ' checked' : '') + '>' +
        '<span class="cat-check__box" aria-hidden="true"></span>' +
        '<span>' + esc(c.label) + '</span></label>';
    }
    if (c.type === 'range') {
      var min = c.min != null ? c.min : 0;
      var max = c.max != null ? c.max : 100;
      var step = c.step != null ? c.step : 1;
      return '<label class="cat-control cat-control--range" for="' + id + '">' +
        '<span class="cat-control__label">' + esc(c.label) + '</span>' +
        '<span class="cat-range-wrap"><input class="cat-range" id="' + id + '" type="range" min="' + min + '" max="' + max +
        '" step="' + step + '" value="' + esc(val) + '" data-key="' + esc(c.key) + '">' +
        '<output class="cat-range__out" for="' + id + '">' + esc(val) + (c.unit || '') + '</output></span></label>';
    }
    return '';
  }

  function syncControls(card) {
    var controls = $all('[data-key]', card.controlsEl);
    controls.forEach(function (el) {
      var key = el.getAttribute('data-key');
      var c = card.rec.def.controls.filter(function (x) { return x.key === key; })[0];
      var val = card.rec.state[key];
      if (!c) return;
      if (c.type === 'toggle') el.checked = !!val;
      else if (c.type === 'range') {
        el.value = val;
        var out = el.parentNode.querySelector('output');
        if (out) out.textContent = val + (c.unit || '');
      } else el.value = val;
    });
  }

  function makeApi(card) {
    return {
      card: card,
      id: card.rec.def.id,
      rerender: function () { renderPreview(card); },
      after: function (fn) { if (typeof fn === 'function') card.cleanup.push(fn); },
      onCleanup: function (fn) { if (typeof fn === 'function') card.cleanup.push(fn); },
      vibrate: function (ms) {
        if (prefersReduced()) return;
        try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) { /* ignore */ }
      },
      prefersReduced: prefersReduced,
      toast: showToast
    };
  }

  function cleanupCard(card) {
    card.cleanup.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
    card.cleanup = [];
  }

  function renderPreview(card) {
    cleanupCard(card);
    var def = card.rec.def;
    var html = '';
    try {
      html = def.render(card.rec.state) || '';
    } catch (err) {
      if (window.console) console.error('[catalog] ' + def.id + ' render failed', err);
      html = '<p class="cat-render-error">Preview failed. Check the console for details.</p>';
    }
    card.previewEl.innerHTML = html;
    card.codeEl.textContent = html;
    if (typeof def.mount === 'function') {
      try {
        def.mount(card.previewEl, card.rec.state, makeApi(card));
      } catch (err2) {
        if (window.console) console.error('[catalog] ' + def.id + ' mount failed', err2);
      }
    }
  }

  function attributeRows(def) {
    var rows = def.attributes || [];
    if (!rows.length) return '';
    return '<div class="cat-docs__table-wrap"><table class="cat-docs__table"><thead><tr><th scope="col">Attribute / class</th><th scope="col">Values</th><th scope="col">What it does</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var name = Array.isArray(r) ? r[0] : r.name;
        var values = Array.isArray(r) ? r[1] : r.values;
        var desc = Array.isArray(r) ? r[2] : r.desc;
        return '<tr><td><code>' + esc(name) + '</code></td><td>' + esc(values || '') + '</td><td>' + esc(desc || '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function cardMarkup(def, index) {
    var s = defaultState(def);
    var controls = (def.controls || []).length
      ? '<div class="cat-controls" role="group" aria-label="' + esc(def.name) + ' options">' +
        def.controls.map(function (c) { return controlMarkup(def, c, s); }).join('') + '</div>'
      : '';
    var tokens = Array.isArray(def.tokens) ? def.tokens : (def.tokens ? [def.tokens] : []);
    var source = def.source || 'Original Orbit component, designed for this showcase.';
    var compose = def.compose || 'Compose with the same tokens; map to Material 3 primitives with Orbit overrides.';
    var alternative = def.alternative || 'Vanilla HTML/CSS/JS snippet; React, Svelte or Rust (Leptos/Yew) with the same class names.';
    return '' +
      '<article class="cat-card" id="' + esc(def.id) + '" data-id="' + esc(def.id) + '" data-index="' + index + '" tabindex="-1">' +
        '<header class="cat-card__head">' +
          '<div class="cat-card__titlewrap"><p class="cat-card__group">' + esc(def.group) + '</p>' +
            '<h2 class="cat-card__title"><a class="cat-card__anchor" href="#' + esc(def.id) + '" data-anchor>' + esc(def.name) + '</a></h2></div>' +
          '<div class="cat-card__actions">' +
            '<button class="cat-btn cat-btn--quiet" type="button" data-copy-link title="Copy a deep link with the current options">Copy link</button>' +
            '<button class="cat-iconbtn" type="button" data-reset title="Reset options" aria-label="Reset ' + esc(def.name) + ' options">' + (window.OrbitKit ? window.OrbitKit.icon('refresh', 18) : 'Reset') + '</button>' +
          '</div>' +
        '</header>' +
        '<div class="cat-preview">' +
          '<div class="cat-frame"><div class="cat-canvas cat-theme orbit-c-scope" data-theme="' + esc(state.theme) + '" data-accent="' + esc(state.accent) + '"></div></div>' +
        '</div>' +
        controls +
        '<div class="cat-snippet">' +
          '<div class="cat-snippet__bar"><span class="cat-snippet__label">HTML snippet</span>' +
            '<button class="cat-btn cat-btn--quiet cat-btn--sm" type="button" data-copy-snippet>Copy HTML</button></div>' +
          '<pre class="cat-snippet__pre" tabindex="0" aria-label="' + esc(def.name) + ' HTML snippet"><code></code></pre>' +
        '</div>' +
        '<details class="cat-docs">' +
          '<summary class="cat-docs__summary">Docs, attributes and porting notes</summary>' +
          '<div class="cat-docs__body">' +
            '<p class="cat-docs__purpose">' + esc(def.purpose || '') + '</p>' +
            '<dl class="cat-docs__meta">' +
              (def.tweak ? '<div><dt>How to tweak</dt><dd>' + esc(def.tweak) + '</dd></div>' : '') +
              (def.events ? '<div><dt>Events and behaviour</dt><dd>' + esc(def.events) + '</dd></div>' : '') +
              (tokens.length ? '<div><dt>Tokens</dt><dd>' + tokens.map(function (t) { return '<code>' + esc(t) + '</code>'; }).join(' ') + '</dd></div>' : '') +
            '</dl>' +
            attributeRows(def) +
            '<div class="cat-ports">' +
              '<section class="cat-port"><h3 class="cat-port__title">Open-source source and licence</h3><p>' + esc(source) + '</p></section>' +
              '<section class="cat-port"><h3 class="cat-port__title">Kotlin Compose port</h3><p>' + esc(compose) + '</p></section>' +
              '<section class="cat-port"><h3 class="cat-port__title">Web or Rust alternative</h3><p>' + esc(alternative) + '</p></section>' +
            '</div>' +
          '</div>' +
        '</details>' +
      '</article>';
  }

  function buildCards() {
    var items = registry.items.slice();
    items.sort(function (a, b) {
      var ga = GROUP_ORDER.indexOf(a.group), gb = GROUP_ORDER.indexOf(b.group);
      if (ga < 0) ga = 99; if (gb < 0) gb = 99;
      if (ga !== gb) return ga - gb;
      return (a.order || 0) - (b.order || 0);
    });
    els.grid.innerHTML = items.map(function (def, i) { return cardMarkup(def, i); }).join('');
    cards = $all('.cat-card', els.grid).map(function (el) {
      var def = items[Number(el.getAttribute('data-index'))];
      var card = {
        el: el, def: def,
        state: defaultState(def),
        cleanup: [],
        previewEl: $('.cat-canvas', el),
        codeEl: $('.cat-snippet__pre code', el),
        controlsEl: $('.cat-controls', el)
      };
      card.rec = card;
      el._cat = card;
      return card;
    });
    cards.forEach(renderPreview);
  }

  /* ---------------- sidebar ---------------- */
  function buildSidebar() {
    var groups = {};
    var order = [];
    cards.forEach(function (card) {
      var g = card.def.group || 'Other';
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(card);
    });
    order.sort(function (a, b) {
      var ga = GROUP_ORDER.indexOf(a), gb = GROUP_ORDER.indexOf(b);
      if (ga < 0) ga = 99; if (gb < 0) gb = 99;
      return ga - gb;
    });
    els.nav.innerHTML = order.map(function (g) {
      return '<section class="cat-nav__group" data-group="' + esc(g) + '">' +
        '<h3 class="cat-nav__heading">' + esc(g) + ' <span class="cat-nav__count">' + groups[g].length + '</span></h3>' +
        '<ul class="cat-nav__list">' + groups[g].map(function (card) {
          return '<li><a class="cat-nav__link" href="#' + esc(card.def.id) + '" data-id="' + esc(card.def.id) + '">' +
            esc(card.def.name) + '</a></li>';
        }).join('') + '</ul></section>';
    }).join('');
    els.totalCount.textContent = String(cards.length);
    els.groupCount.textContent = String(order.length);
    els.gridCount.textContent = cards.length + ' components in ' + order.length + ' groups';
  }

  function setActive(id) {
    state.activeId = id;
    $all('.cat-nav__link', els.nav).forEach(function (a) {
      var on = a.getAttribute('data-id') === id;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
  }

  function visibleCards() {
    return cards.filter(function (c) { return !c.el.hidden; });
  }

  function scrollToCard(id, opts) {
    var card = cards.filter(function (c) { return c.def.id === id; })[0];
    if (!card || card.el.hidden) return null;
    var instant = !!(opts && opts.instant) || prefersReduced();
    if (!instant) lockSpy();
    card.el.scrollIntoView({
      behavior: instant ? 'auto' : 'smooth',
      block: 'start'
    });
    setActive(id);
    activeIndex = visibleCards().indexOf(card);
    return card;
  }

  function lockSpy() {
    spyLock = true;
    if (spyTimer) window.clearTimeout(spyTimer);
    spyTimer = window.setTimeout(function () {
      spyLock = false;
      if (spyUnlock) spyUnlock();
    }, 1300);
  }

  function releaseSpy() {
    if (!spyLock) return;
    spyLock = false;
    if (spyTimer) window.clearTimeout(spyTimer);
    if (spyUnlock) spyUnlock();
  }

  /* ---------------- deep links ---------------- */
  function parseHash() {
    var raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw) return null;
    var qIndex = raw.indexOf('?');
    var id = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
    var qs = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
    try { id = decodeURIComponent(id); } catch (e) { /* keep */ }
    return { id: id, params: new URLSearchParams(qs) };
  }

  function applyHash(opts) {
    var parsed = parseHash();
    if (!parsed) return;
    var card = cards.filter(function (c) { return c.def.id === parsed.id; })[0];
    if (!card) return;
    var def = card.def;
    var changed = false;
    parsed.params.forEach(function (value, key) {
      var c = (def.controls || []).filter(function (x) { return x.key === key; })[0];
      if (!c) return;
      if (c.type === 'toggle') card.state[key] = value === '1' || value === 'true' || value === 'on';
      else if (c.type === 'range') card.state[key] = Number(value);
      else if (c.type === 'select') {
        if (c.options.some(function (o) { return optVal(o) === value; })) card.state[key] = value;
      } else card.state[key] = value;
      changed = true;
    });
    if (changed) {
      syncControls(card);
      renderPreview(card);
    }
    if (state.query) {
      state.query = '';
      if (els.search) els.search.value = '';
      applyFilter();
    }
    scrollToCard(parsed.id, opts);
  }

  function currentDeepLink(card) {
    var s = card.state, def = card.def;
    var defaults = defaultState(def);
    var params = [];
    (def.controls || []).forEach(function (c) {
      var cur = s[c.key], d = defaults[c.key];
      if (c.type === 'toggle') {
        if (!!cur !== !!d) params.push(encodeURIComponent(c.key) + '=' + (cur ? '1' : '0'));
      } else if (String(cur) !== String(d)) {
        params.push(encodeURIComponent(c.key) + '=' + encodeURIComponent(String(cur)));
      }
    });
    return window.location.href.split('#')[0] + '#' + encodeURIComponent(def.id) + (params.length ? '?' + params.join('&') : '');
  }

  /* ---------------- filtering / search ---------------- */
  function matches(def, q) {
    if (!q) return true;
    var hay = [def.name, def.id, def.group, def.purpose, def.tweak, (def.tags || []).join(' ')].join(' ').toLowerCase();
    return q.split(/\s+/).filter(Boolean).every(function (term) { return hay.indexOf(term) >= 0; });
  }

  function applyFilter() {
    var q = state.query.trim().toLowerCase();
    var shown = 0;
    cards.forEach(function (card) {
      var ok = matches(card.def, q);
      card.el.hidden = !ok;
      if (ok) shown++;
    });
    $all('.cat-nav__link', els.nav).forEach(function (a) {
      var id = a.getAttribute('data-id');
      var card = cards.filter(function (c) { return c.def.id === id; })[0];
      var ok = card ? matches(card.def, q) : true;
      a.parentNode.hidden = !ok;
    });
    $all('.cat-nav__group', els.nav).forEach(function (g) {
      var any = $all('.cat-nav__link', g).some(function (a) { return !a.parentNode.hidden; });
      g.hidden = !any;
    });
    if (els.count) els.count.textContent = q ? shown + ' of ' + cards.length + ' shown' : cards.length + ' components';
    if (els.empty) els.empty.hidden = !(q && shown === 0);
    if (els.emptyQuery) els.emptyQuery.textContent = state.query.trim();
    if (els.grid) els.grid.hidden = !!(q && shown === 0);
    activeIndex = visibleCards().indexOf(cards.filter(function (c) { return c.def.id === state.activeId; })[0]);
  }

  function clearSearch(focus) {
    state.query = '';
    if (els.search) els.search.value = '';
    applyFilter();
    if (focus && els.search) els.search.focus();
  }

  /* ---------------- event wiring ---------------- */
  function onGridEvent(ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var cardEl = target.closest('.cat-card');
    if (!cardEl || !cardEl._cat) return;
    var card = cardEl._cat;

    var copyBtn = target.closest('[data-copy-snippet]');
    if (copyBtn) {
      copyText(card.codeEl.textContent, 'HTML snippet copied');
      copyBtn.textContent = 'Copied';
      window.setTimeout(function () { copyBtn.textContent = 'Copy HTML'; }, 1300);
      return;
    }
    var linkBtn = target.closest('[data-copy-link]');
    if (linkBtn) {
      copyText(currentDeepLink(card), 'Deep link copied');
      linkBtn.textContent = 'Link copied';
      window.setTimeout(function () { linkBtn.textContent = 'Copy link'; }, 1300);
      return;
    }
    var resetBtn = target.closest('[data-reset]');
    if (resetBtn) {
      card.state = defaultState(card.def);
      syncControls(card);
      renderPreview(card);
      showToast(card.def.name + ' reset');
      return;
    }
    var control = target.closest('[data-key]');
    if (control && card.controlsEl && card.controlsEl.contains(control)) {
      var key = control.getAttribute('data-key');
      var c = (card.def.controls || []).filter(function (x) { return x.key === key; })[0];
      if (!c) return;
      if (c.type === 'toggle') card.state[key] = control.checked;
      else if (c.type === 'range') {
        card.state[key] = Number(control.value);
        var out = control.parentNode.querySelector('output');
        if (out) out.textContent = control.value + (c.unit || '');
      } else card.state[key] = control.value;
      renderPreview(card);
    }
  }

  function wire() {
    els.grid.addEventListener('change', onGridEvent);
    els.grid.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t && t.matches && t.matches('input[data-key], select[data-key]')) onGridEvent(ev);
    });
    els.grid.addEventListener('click', onGridEvent);

    /* sidebar links */
    els.nav.addEventListener('click', function (ev) {
      var a = ev.target.closest('.cat-nav__link');
      if (!a) return;
      ev.preventDefault();
      var id = a.getAttribute('data-id');
      try { history.replaceState(null, '', '#' + id); } catch (e) { /* file:// history may be restricted */ }
      if (state.query) clearSearch(false);
      scrollToCard(id);
      closeDrawer(true);
    });

    /* search */
    if (els.search) {
      els.search.addEventListener('input', function () {
        state.query = els.search.value || '';
        applyFilter();
      });
      var clearBtn = $('[data-clear-search]');
      if (clearBtn) clearBtn.addEventListener('click', function () { clearSearch(true); });
    }
    var emptyClear = $('[data-empty-clear]');
    if (emptyClear) emptyClear.addEventListener('click', function () { clearSearch(true); });

    /* topbar preferences */
    $all('input[name="cat-theme"]').forEach(function (r) {
      r.addEventListener('change', function () { if (r.checked) setPref('theme', r.value); });
    });
    $all('input[name="cat-viewport"]').forEach(function (r) {
      r.addEventListener('change', function () { if (r.checked) setPref('viewport', r.value); });
    });
    if (els.reducedBtn) {
      els.reducedBtn.addEventListener('click', function () {
        setPref('reduced', !state.reduced);
        showToast(state.reduced ? 'Reduced motion on' : 'Reduced motion off');
      });
    }
    $all('[data-accent]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.getAttribute('data-accent');
        if (a === 'custom') {
          if (els.accentCustom) els.accentCustom.click();
          return;
        }
        setPref('accent', a);
      });
    });
    if (els.accentCustom) {
      els.accentCustom.addEventListener('input', function () {
        state.custom = els.accentCustom.value;
        if (state.accent !== 'custom') {
          state.accent = 'custom';
          syncPrefsToDOM();
        } else {
          applyAccentVars();
          applyAccentUI();
        }
        writePrefs();
      });
    }
    if (els.accentReset) {
      els.accentReset.addEventListener('click', function () { setPref('accent', 'cobalt'); });
    }

    /* drawer */
    if (els.menuBtn) els.menuBtn.addEventListener('click', openDrawer);
    if (els.drawerClose) els.drawerClose.addEventListener('click', function () { closeDrawer(true); });
    if (els.scrim) els.scrim.addEventListener('click', function () { closeDrawer(true); });

    /* keyboard shortcuts */
    document.addEventListener('keydown', function (ev) {
      var t = ev.target;
      var typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (ev.key === 'Escape') {
        if (els.sidebar && els.sidebar.classList.contains('is-open')) { closeDrawer(true); return; }
        if (typing && t === els.search) { if (t.value) { clearSearch(true); } else { t.blur(); } return; }
        return;
      }
      if (typing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (ev.key === '/') {
        ev.preventDefault();
        if (els.search) { els.search.focus(); els.search.select(); }
        return;
      }
      if (ev.key === 'j' || ev.key === 'k') {
        var list = visibleCards();
        if (!list.length) return;
        ev.preventDefault();
        var cur = list.indexOf(cards.filter(function (c) { return c.def.id === state.activeId; })[0]);
        var next = ev.key === 'j' ? Math.min(list.length - 1, cur + 1) : Math.max(0, cur - 1);
        if (cur < 0) next = 0;
        var id = list[next].def.id;
        try { history.replaceState(null, '', '#' + id); } catch (e) { /* ignore */ }
        scrollToCard(id);
        live(list[next].def.name);
      }
    });

    window.addEventListener('hashchange', function () { applyHash(); });
  }

  /* ---------------- mobile drawer ---------------- */
  function openDrawer() {
    if (!els.sidebar) return;
    els.sidebar.classList.add('is-open');
    if (els.scrim) els.scrim.hidden = false;
    document.documentElement.classList.add('cat-drawer-open');
    if (els.menuBtn) els.menuBtn.setAttribute('aria-expanded', 'true');
    if (els.drawerClose) els.drawerClose.focus();
  }
  function closeDrawer(returnFocus) {
    if (!els.sidebar || !els.sidebar.classList.contains('is-open')) return;
    els.sidebar.classList.remove('is-open');
    if (els.scrim) els.scrim.hidden = true;
    document.documentElement.classList.remove('cat-drawer-open');
    if (els.menuBtn) {
      els.menuBtn.setAttribute('aria-expanded', 'false');
      if (returnFocus) els.menuBtn.focus();
    }
  }

  /* ---------------- scroll-spy highlight ---------------- */
  function watchCards() {
    var ticking = false;
    function compute() {
      ticking = false;
      if (spyLock) return;
      var list = visibleCards();
      if (!list.length) return;
      var barH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cat-topbar-h')) || 64;
      var offset = barH + 96;
      var chosen = null;
      var chosenTop = -Infinity;
      for (var i = 0; i < list.length; i++) {
        var r = list[i].el.getBoundingClientRect();
        if (r.top > offset) break;
        if (r.top > chosenTop + 2) {
          chosen = list[i];
          chosenTop = r.top;
        } else if (Math.abs(r.top - chosenTop) <= 2 && chosen) {
          var candActive = list[i].def.id === state.activeId;
          var chosenActive = chosen.def.id === state.activeId;
          if (candActive && !chosenActive) {
            chosen = list[i];
            chosenTop = r.top;
          } else if (!candActive && !chosenActive &&
            (r.top > chosenTop + 0.5 || r.left < chosen.el.getBoundingClientRect().left)) {
            chosen = list[i];
            chosenTop = Math.max(chosenTop, r.top);
          }
        }
      }
      if (!chosen) chosen = list[0];
      if (chosen && chosen.def.id !== state.activeId) setActive(chosen.def.id);
      if (chosen) activeIndex = list.indexOf(chosen);
    }
    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(compute);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('scrollend', releaseSpy);
    window.addEventListener('wheel', releaseSpy, { passive: true });
    window.addEventListener('touchstart', releaseSpy, { passive: true });
    window.addEventListener('keydown', function (ev) {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].indexOf(ev.key) >= 0) releaseSpy();
    });
    spyUnlock = function () { ticking = false; compute(); };
    compute();
  }

  /* ---------------- init ---------------- */
  function trackTopbarHeight() {
    var bar = $('.cat-topbar');
    if (!bar) return;
    function sync() {
      var h = Math.round(bar.getBoundingClientRect().height);
      if (h > 0) document.documentElement.style.setProperty('--cat-topbar-h', h + 'px');
    }
    sync();
    if ('ResizeObserver' in window) {
      try { new ResizeObserver(sync).observe(bar); } catch (e) { /* ignore */ }
    }
    window.addEventListener('resize', sync);
  }

  function init() {
    els.app = $('#cat-app');
    els.grid = $('#cat-grid');
    els.nav = $('#cat-nav');
    els.search = $('#cat-search');
    els.count = $('#cat-count');
    els.empty = $('#cat-empty');
    els.emptyQuery = $('#cat-empty-query');
    els.toast = $('#cat-toast');
    els.live = $('#cat-live');
    els.sidebar = $('#cat-sidebar');
    els.scrim = $('#cat-scrim');
    els.menuBtn = $('#cat-menu-btn');
    els.drawerClose = $('#cat-drawer-close');
    els.reducedBtn = $('#cat-reduced');
    els.accentCustom = $('#cat-accent-custom');
    els.accentReset = $('#cat-accent-reset');
    els.totalCount = $('#cat-total-count');
    els.groupCount = $('#cat-group-count');
    els.gridCount = $('#cat-grid-count');
    if (!els.grid || !els.nav) return;

    /* restore preferences */
    var prefs = readPrefs();
    if (prefs.theme === 'dark' || prefs.theme === 'light') state.theme = prefs.theme;
    if (prefs.accent && (PRESETS[prefs.accent] || prefs.accent === 'custom')) state.accent = prefs.accent;
    if (typeof prefs.custom === 'string' && /^#[0-9a-fA-F]{6}$/.test(prefs.custom)) state.custom = prefs.custom;
    if (prefs.viewport === 'mobile' || prefs.viewport === 'desktop') state.viewport = prefs.viewport;
    state.reduced = !!prefs.reduced;
    try { mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (e) { mqReduced = null; }

    buildCards();
    buildSidebar();
    trackTopbarHeight();
    syncPrefsToDOM();
    wire();
    applyFilter();
    applyHash({ instant: true });
    watchCards();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
