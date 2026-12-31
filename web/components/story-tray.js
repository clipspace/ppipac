(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  var PEOPLE = [
    { name: 'Mira', tone: 1 }, { name: 'Tomáš', tone: 2 }, { name: 'Anna', tone: 3 },
    { name: 'David', tone: 4 }, { name: 'Petra', tone: 6 }, { name: 'Klub čtenářů', tone: 5 }
  ];
  R.items.push({
    id: 'story-tray', name: 'Story tray', group: 'Media', order: 270,
    tags: ['stories', 'tray', 'horizontal', 'rings', 'home'],
    purpose: 'The horizontal story tray for Home: your own "Add story" ring first, then people with unseen and seen rings. Scrolls sideways without a visible scrollbar and keeps every ring a 44 px+ target.',
    controls: [
      { key: 'state', label: 'Seen state', type: 'select', options: ['mixed', 'all unseen', 'all seen'], def: 'mixed' },
      { key: 'own', label: 'Show Add story first', type: 'toggle', def: true }
    ],
    attributes: [
      ['class="orbit-c-story-tray"', 'div[role=list]', 'Horizontal scroller with 10 px gaps, 4 px padding and snap-aligned items; hides its scrollbar.'],
      ['class="orbit-c-story-ring-btn"', 'button', 'Reuses the Story ring component; own story is always first when enabled.'],
      ['aria-label="Stories"', 'region', 'Names the tray for assistive tech; each ring button names the person and seen state.']
    ],
    events: 'Horizontal swipe or trackpad scroll moves the tray; click opens that story (light haptic here). Under reduced motion the tray jumps without smooth scrolling.',
    tweak: 'Change the seen state or hide your own ring. Swap the PEOPLE array for real story data; keep own story first and limit names to roughly 10 characters.',
    tokens: ['--story-ring', '--text-3', '--surface', '--hairline', '--r-full', '--d2'],
    source: 'Orbit tray layout from the Soft Signal spec. Horizontal snap scroller pattern compared with Embla Carousel (MIT) and Radix Scroll Area (MIT); this is a plain CSS scroller with no runtime.',
    compose: 'StoryTray in :feature:home: LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) of StoryRing items; own ring first; rememberLazyListState persists scroll.',
    alternative: 'Web: overflow-x auto + scroll-snap-type: x proximity; or Embla Carousel (MIT) if you need drag physics. Rust: Leptos/Yew list with the same CSS scroller.',
    render: function (p) {
      var own = p.own ? '<button class="orbit-c-story-ring-btn" type="button" data-state="own" aria-label="Add to story">' +
        K.avatar({ name: 'You', size: 'xl', tone: 4, ring: 'own' }) + '<span class="orbit-c-story-ring-btn__name">Add story</span></button>' : '';
      var items = PEOPLE.map(function (person, i) {
        var seen = p.state === 'all seen' || (p.state === 'mixed' && (i === 2 || i === 4));
        return '<button class="orbit-c-story-ring-btn" type="button" data-state="' + (seen ? 'seen' : 'unseen') + '" aria-label="' + K.esc(person.name + ', ' + (seen ? 'seen story' : 'unseen story')) + '">' +
          K.avatar({ name: person.name, size: 'xl', tone: person.tone, ring: seen ? 'seen' : 'unseen' }) +
          '<span class="orbit-c-story-ring-btn__name">' + K.esc(person.name) + '</span></button>';
      }).join('');
      return '<div class="orbit-c-story-tray" role="list" aria-label="Stories">' + own + items + '</div>';
    },
    mount: function (root, p, api) {
      Array.prototype.forEach.call(root.querySelectorAll('.orbit-c-story-ring-btn'), function (b) {
        b.addEventListener('click', function () { api.vibrate(8); });
      });
    }
  });
})();
