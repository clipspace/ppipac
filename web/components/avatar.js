(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'avatar', name: 'Avatar', group: 'Identity', order: 120,
    tags: ['initials', 'story ring', 'online', 'profile', 'person'],
    purpose: 'Initials avatar on one of six solid tones with optional emerald online dot and story ring (unseen, seen, own). Sizes map to the Orbit layout roles from 26 px dock to 96 px call.',
    controls: [
      { key: 'name', label: 'Name', type: 'text', def: 'Mira Kovář', maxlength: 26 },
      { key: 'size', label: 'Size', type: 'select', options: ['xs 26', 'sm 28', 'md 36', 'lg 40', 'xl 52', 'hero 88', 'call 96'], def: 'xl 52' },
      { key: 'tone', label: 'Tone', type: 'select', options: ['1', '2', '3', '4', '5', '6'], def: '1' },
      { key: 'ring', label: 'Story ring', type: 'select', options: ['none', 'unseen', 'seen', 'own'], def: 'none' },
      { key: 'online', label: 'Online dot', type: 'toggle', def: false }
    ],
    attributes: [
      ['class="orbit-c-avatar orbit-c-avatar--xl"', 'xs | sm | md | lg | xl | hero | call', '26, 28, 36, 40, 52, 88, 96 px solid tone circle with 2-letter initials.'],
      ['class="orbit-c-avatar--tone-1"', 'tone-1 .. tone-6', 'Six solid tones with white initials; never gradients.'],
      ['class="orbit-c-avatar__dot"', 'optional', '12 px emerald dot with 2 px surface ring at bottom-right.'],
      ['data-ring / wrapper class', 'none | unseen | seen | own', 'Story ring wrapper: gradient unseen, 1.5 px text-3 seen, hairline + cobalt plus badge own.']
    ],
    events: 'Static; mount as a button with aria-label (for example "Open Mira\'s story") when it is the story trigger. Press scale .95 belongs on the wrapping button.',
    tweak: 'Change name, tone and size; initials derive from first + last word. For photos, replace the initials span with an <img> in the same circle and keep the ring wrapper.',
    tokens: ['--tone-1', '--tone-2', '--tone-3', '--tone-4', '--tone-5', '--tone-6', '--emerald', '--story-ring', '--r-full'],
    source: 'Pattern adapted from shadcn/ui Avatar (MIT, https://ui.shadcn.com) and Radix Avatar (MIT, https://www.radix-ui.com/primitives): circle + fallback initials with presence slot. Orbit tones and ring are original.',
    compose: 'OrbitAvatar in :core:designsystem: Box with CircleShape background from tone map, Text initials center, Box dot aligned BottomEnd with 2.dp surface border, optional border ring via drawBehind or Surface.',
    alternative: 'Web: <span class="orbit-c-avatar"> or Shoelace sl-avatar (MIT). Rust: Leptos/Yew component that takes initials + tone and renders the same span.',
    render: function (p) {
      var size = String(p.size || 'xl 52').split(' ')[0];
      return K.avatar({ name: p.name || 'Mira', size: size, tone: Number(p.tone), ring: p.ring, online: !!p.online });
    }
  });
})();
