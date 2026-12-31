(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'location-card', name: 'Location card', group: 'Chat', order: 200,
    tags: ['location', 'map', 'place', 'pin', 'address'],
    purpose: 'A shared place card with a small drawn map panel, cobalt pin, place name and address, plus "Open map" and copy-address actions. Sits inside a chat or as a standalone card in search and saved lists.',
    controls: [
      { key: 'place', label: 'Place', type: 'text', def: 'Lakeside pier', maxlength: 32 },
      { key: 'address', label: 'Address', type: 'text', def: 'Rybniční 12, Český Krumlov', maxlength: 48 },
      { key: 'variant', label: 'Variant', type: 'select', options: ['chat', 'standalone'], def: 'chat' }
    ],
    attributes: [
      ['class="orbit-c-location orbit-c-location--chat"', 'chat | standalone', 'Chat sits on surface-2 as a bubble attachment; standalone uses surface with hairline border.'],
      ['class="orbit-c-location__map"', 'aria-hidden="true"', 'Decorative inline SVG map (roads + lake block) with a cobalt pin; no network tiles or API keys.'],
      ['class="orbit-c-location__open"', 'button', 'Text action with location glyph; opens the platform map in a real app.'],
      ['class="orbit-c-location__copy"', 'button', '44 px icon button copying the address to the clipboard.']
    ],
    events: 'Open map fires the navigation intent (light haptic here). Copy writes the address to the clipboard and raises a "Address copied" toast; both buttons keep 44 px targets.',
    tweak: 'Change place and address, or replace the decorative SVG with a real static map image and keep the r16 crop. Add latitude/longitude as data attributes for deep links.',
    tokens: ['--surface-2', '--surface', '--hairline', '--cobalt', '--text-2', '--r-media', '--r-bubble', '--e2'],
    source: 'Orbit location card, original artwork. Pattern compared with Shoelace <sl-card> (MIT) and Radix Themes Card (MIT); map and pin drawn for Orbit.',
    compose: 'LocationCard in :feature:chat: Surface(shape = RoundedCornerShape(16.dp)) with Image/Canvas map top, Column place + address, TextButton "Open map" and IconButton copy; open with Intent(Intent.ACTION_VIEW, geo: uri).',
    alternative: 'Web: this card with navigator.clipboard and an <a href="https://www.openstreetmap.org/?mlat=..."> link. Rust: Leptos/Yew component rendering the same SVG map; server can proxy static map tiles.',
    render: function (p) {
      var place = K.esc(p.place || 'Lakeside pier');
      var address = K.esc(p.address || 'Rybniční 12, Český Krumlov');
      var standalone = p.variant === 'standalone';
      return '<div class="orbit-c-location orbit-c-location--' + (standalone ? 'standalone' : 'chat') + '" data-variant="' + (standalone ? 'standalone' : 'chat') + '">' +
        '<div class="orbit-c-location__map" aria-hidden="true">' +
          '<svg viewBox="0 0 280 112" preserveAspectRatio="xMidYMid slice" focusable="false">' +
            '<rect width="280" height="112" fill="var(--surface-3)"/>' +
            '<path d="M0 78 C48 62 96 96 144 76 S224 42 280 58 V112 H0Z" fill="var(--cobalt-tint)" opacity=".8"/>' +
            '<path d="M-10 34 C60 44 92 18 156 36 S238 70 294 46" fill="none" stroke="var(--surface)" stroke-width="10" stroke-linecap="round"/>' +
            '<path d="M62 -8 C72 32 44 62 78 120" fill="none" stroke="var(--surface)" stroke-width="6" stroke-linecap="round"/>' +
            '<path d="M196 -8 C184 30 214 66 190 120" fill="none" stroke="var(--surface)" stroke-width="5" stroke-linecap="round"/>' +
            '<path d="M118 6 C126 28 118 42 134 54" fill="none" stroke="var(--outline)" stroke-width="2" stroke-dasharray="3 5" opacity=".55"/>' +
            '<circle cx="158" cy="62" r="17" fill="var(--cobalt)" opacity=".16"/>' +
            '<circle cx="158" cy="62" r="9" fill="var(--surface)"/>' +
            '<circle cx="158" cy="62" r="5" fill="var(--cobalt)"/>' +
          '</svg>' +
          '<span class="orbit-c-location__pin">' + K.icon('location', 16) + '</span>' +
        '</div>' +
        '<div class="orbit-c-location__body">' +
          '<div class="orbit-c-location__info"><p class="orbit-c-location__place">' + place + '</p><p class="orbit-c-location__address">' + address + '</p></div>' +
          '<div class="orbit-c-location__actions">' +
            '<button class="orbit-c-location__open" type="button">' + K.icon('location', 16) + '<span>Open map</span></button>' +
            '<button class="orbit-c-location__copy" type="button" aria-label="Copy address">' + K.icon('doc', 18) + '</button>' +
          '</div>' +
        '</div>' +
        '</div>';
    },
    mount: function (root, p, api) {
      var open = root.querySelector('.orbit-c-location__open');
      var copy = root.querySelector('.orbit-c-location__copy');
      if (open) open.addEventListener('click', function () { api.vibrate(8); api.toast('Opening map'); });
      if (copy) copy.addEventListener('click', function () {
        var addr = p.address || '';
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(addr).then(function () { api.toast('Address copied'); }, function () { api.toast('Address copied'); });
          else api.toast('Address copied');
        } catch (e) { api.toast('Address copied'); }
        api.vibrate(8);
      });
    }
  });
})();
