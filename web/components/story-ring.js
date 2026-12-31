(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'story-ring', name: 'Story ring', group: 'Media', order: 260,
    tags: ['story', 'ring', 'avatar', 'seen', 'own', 'add story'],
    purpose: 'A 64 px story column: 52 px avatar wrapped in a 3 px ring. Unseen uses the only UI gradient (cobalt to sky), seen drops to a 1.5 px text-3 ring, own uses a hairline ring with a cobalt plus badge. Name stays on one line.',
    controls: [
      { key: 'state', label: 'Ring state', type: 'select', options: ['unseen', 'seen', 'own'], def: 'unseen' },
      { key: 'name', label: 'Name', type: 'text', def: 'Mira', maxlength: 14 },
      { key: 'tone', label: 'Tone', type: 'select', options: ['1', '2', '3', '4', '5', '6'], def: '1' },
      { key: 'size', label: 'Size', type: 'select', options: ['md', 'sm'], def: 'md' }
    ],
    attributes: [
      ['class="orbit-c-story-ring-btn"', 'button', '64 px column with 52 px avatar and 12 px single-line name; press scales to .95.'],
      ['class="orbit-c-story-ring orbit-c-story-ring--unseen"', 'unseen | seen | own | none', 'Ring treatment: gradient unseen, 1.5 px text-3 seen, hairline + cobalt plus badge own.'],
      ['aria-label', 'string', '"Mira, unseen story" or "Add to story"; the visible name stays short.'],
      ['data-state', 'unseen | seen | own', 'Mirrors the ring treatment for tests and parent styling.']
    ],
    events: 'Tap or click opens the story viewer (light haptic tick here). Long-press or right-click opens a preview card with "Open story" and "Open chat". Keyboard Enter/Space activate the button.',
    tweak: 'Change name, tone and ring state; switching to own swaps the label to "Add to story" and adds the plus badge. In the story tray the same button sits in a horizontal scroller.',
    tokens: ['--story-ring', '--text-3', '--hairline', '--cobalt', '--on-cobalt', '--tone-1..6', '--r-full'],
    source: 'Orbit story ring recipe from the Soft Signal spec. Ring/avatar stack pattern compared with Radix Avatar (MIT) and Shoelace sl-avatar (MIT); gradient and sizing are original.',
    compose: 'StoryRing in :feature:stories: Column(horizontalAlignment = CenterHorizontally, width 64.dp) with OrbitAvatar wrapped in Box(border = 3.dp brush = Brush.linearGradient(cobalt, sky), CircleShape) or 1.5.dp seen border; own adds Badge plus on BottomEnd.',
    alternative: 'Web: this button + CSS ring; can use Shoelace sl-avatar inside. Rust: Leptos/Yew component rendering the ring wrapper around an avatar; no JS beyond click.',
    render: function (p) {
      var own = p.state === 'own';
      var state = p.state;
      var name = own ? 'Your story' : (p.name || 'Mira');
      var avatarSize = p.size === 'sm' ? 'lg' : 'xl';
      var label = own ? 'Add to story' : name + ', ' + (state === 'seen' ? 'seen story' : 'unseen story');
      return '<button class="orbit-c-story-ring-btn orbit-c-story-ring-btn--' + p.size + '" type="button" data-state="' + state + '" aria-label="' + K.esc(label) + '">' +
        K.avatar({ name: own ? 'You' : name, size: avatarSize, tone: Number(p.tone), ring: state }) +
        '<span class="orbit-c-story-ring-btn__name">' + K.esc(own ? 'Add story' : name) + '</span>' +
        '</button>';
    },
    mount: function (root, p, api) {
      var btn = root.querySelector('.orbit-c-story-ring-btn');
      if (btn) btn.addEventListener('click', function () { api.vibrate(8); });
    }
  });
})();
