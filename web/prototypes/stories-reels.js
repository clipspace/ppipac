/* Orbit — Stories, Reels & Feed interactive prototype (Soft Signal)
   Vanilla JS, classic script (works from file:// and static hosts).
   Open-source components vendored locally under ../vendor:
   - Embla Carousel 8.5.2 (MIT) — feed multi-image carousels
   - interact.js 1.10.27 (MIT) — story editor drag / pinch-scale / rotate
   See stories-reels-OPEN-SOURCE.md for sources, licenses and Kotlin/Rust alternatives. */
(function () {
  'use strict';

  /* =====================================================================
     Utilities
     ===================================================================== */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (name, cls) => `<svg class="icon ${cls || ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const uid = (p) => (p || 'id') + '-' + Math.random().toString(36).slice(2, 8);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const photo = (file, w, h, alt) => ({ src: '../assets/photos/' + file, w, h, alt });

  const jumpTo = (y) => {
    const root = document.documentElement;
    const prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, y || 0);
    root.style.scrollBehavior = prev;
  };
  const fmt = (n) => {
    n = Number(n) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(n >= 10000000 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 10000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return n.toLocaleString('en-US');
  };
  const fmtExact = (n) => (Number(n) || 0).toLocaleString('en-US');
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };

  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mqReduce.matches;

  const storage = {
    get(k, fallback) { try { const v = localStorage.getItem('orbit-proto:' + k); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set(k, v) { try { localStorage.setItem('orbit-proto:' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };

  let lastHaptic = 0;
  function haptic(kind) {
    if (!('vibrate' in navigator)) return;
    const now = performance.now();
    if (now - lastHaptic < 80) return;
    lastHaptic = now;
    const ms = kind === 'confirm' ? 18 : kind === 'medium' ? 12 : 8;
    try { navigator.vibrate(ms); } catch (e) { /* ignore */ }
  }
  function announce(msg) {
    const live = $('#sr-live');
    if (!live) return;
    live.textContent = '';
    window.setTimeout(() => { live.textContent = msg; }, 30);
  }

  /* =====================================================================
     Mock data
     ===================================================================== */
  const M = {
    fjord: photo('fjord.webp', 720, 900, 'A calm fjord between steep cliffs'),
    lake: photo('lake.webp', 720, 900, 'Still lake reflecting a pale morning sky'),
    valley: photo('valley.webp', 720, 900, 'A green valley opening toward distant peaks'),
    road: photo('road.webp', 720, 900, 'An empty road winding along the coast'),
    cafe: photo('cafe.webp', 720, 900, 'A quiet corner cafe with warm window light'),
    latte: photo('latte.webp', 720, 900, 'A latte with leaf art on a wooden table'),
    pourover: photo('pourover.webp', 720, 900, 'Pour-over coffee dripping into a glass carafe'),
    lighthouse: photo('lighthouse.webp', 720, 900, 'A lighthouse on a rocky shore at dusk'),
    fjordLg: photo('fjord-lg.webp', 1000, 1250, 'Wide view of the fjord with a small timber cabin'),
    waves: photo('reel-waves.webp', 720, 1280, 'Ocean waves rolling toward the camera'),
    golden: photo('reel-golden.webp', 720, 1280, 'Golden hour light across a studio table'),
    falls: photo('reel-falls.webp', 720, 1280, 'A waterfall running through mossy rocks'),
    paddle: photo('reel-paddle.webp', 720, 1280, 'A paddle dipping into still lake water'),
    concert: photo('reel-concert.webp', 720, 1280, 'Warm stage lights over a small concert crowd'),
    david: photo('story-david.webp', 540, 960, 'Morning light spilling over a quiet valley')
  };
  const PICKER_PHOTOS = ['fjord', 'lake', 'valley', 'road', 'cafe', 'latte', 'pourover', 'lighthouse', 'fjordLg', 'waves', 'golden', 'falls'];

  const USERS = {
    me: { id: 'me', name: 'Mira Kovács', handle: 'mira', initials: 'MK', tone: 1, bio: 'Small films about water, mornings and slow travel. Currently: north of Bergen.', followers: 12400, following: 318, online: true, location: 'Bergen, Norway', joined: 'March 2023' },
    tomas: { id: 'tomas', name: 'Tomas Reid', handle: 'tomas.reid', initials: 'TR', tone: 2, bio: 'Photographer. Chasing low light along the coast.', followers: 48200, following: 402, online: true, location: 'Lofoten, Norway', joined: 'June 2021' },
    lena: { id: 'lena', name: 'Lena Park', handle: 'lenapark', initials: 'LP', tone: 3, bio: 'Ceramics, glaze tests and slow mornings in the studio.', followers: 21800, following: 531, online: true, location: 'Oslo, Norway', joined: 'January 2022' },
    david: { id: 'david', name: 'David Osei', handle: 'davidosei', initials: 'DO', tone: 4, bio: 'Trail runner, map nerd. 900 m of climbing before breakfast.', followers: 15700, following: 289, online: false, location: 'Rondane, Norway', joined: 'September 2022' },
    ava: { id: 'ava', name: 'Ava Lindqvist', handle: 'avali', initials: 'AL', tone: 6, bio: 'Coffee first. Then lakes, kayaks and long breakfasts.', followers: 9310, following: 610, online: true, location: 'Telemark, Norway', joined: 'May 2023' },
    noah: { id: 'noah', name: 'Noah Berg', handle: 'noahberg', initials: 'NB', tone: 5, bio: 'Architecture, timber and the shape of quiet rooms.', followers: 7400, following: 233, online: false, location: 'Trondheim, Norway', joined: 'October 2022' },
    kai: { id: 'kai', name: 'Kai Mensah', handle: 'kaim', initials: 'KM', tone: 5, bio: 'Sound, small rooms, late sets.', followers: 6120, following: 344, online: true, location: 'Copenhagen, Denmark', joined: 'February 2024' },
    iris: { id: 'iris', name: 'Iris Chen', handle: 'irischen', initials: 'IC', tone: 3, bio: 'Illustrator. Ink, risograph and too many sketchbooks.', followers: 5400, following: 301, online: false, location: 'Malmo, Sweden', joined: 'April 2023' },
    fjordpine: { id: 'fjordpine', name: 'Fjord & Pine', handle: 'fjordpine', initials: 'FP', tone: 5, bio: 'Cabin essentials from the north. Timber, wool and good light.', followers: 48200, following: 12, online: false, brand: true, location: 'Bergen, Norway', joined: 'May 2020' }
  };
  const user = (id) => USERS[id];
  const me = () => USERS.me;

  function avatar(u, size, cls) {
    const id = typeof u === 'string' ? u : u.id;
    const usr = user(id) || user('me');
    const sz = size ? ' avatar--' + size : '';
    return `<span class="avatar${sz}${cls ? ' ' + cls : ''}" style="--tone:var(--tone-${usr.tone})" aria-hidden="true">${esc(usr.initials)}</span>`;
  }
  function ring(u, mode, innerSize, extraCls) {
    const cls = mode === 'seen' ? ' ring--seen' : mode === 'own' ? ' ring--own' : mode === 'plain' ? ' ring--plain' : '';
    return `<span class="ring${cls}${extraCls ? ' ' + extraCls : ''}">${avatar(u, innerSize || null)}</span>`;
  }

  const AUDIO_TRACKS = [
    { id: 'a-soft', title: 'Soft Current (slowed)', artist: 'Tomas Reid', len: '0:22' },
    { id: 'a-studio', title: 'Studio hum', artist: 'Lena Park', len: '0:18' },
    { id: 'a-ferry', title: 'Night Ferry', artist: 'Ava Lindqvist', len: '0:27' },
    { id: 'a-paper', title: 'Paper Tides', artist: 'Kai Mensah', len: '0:24' },
    { id: 'a-orig', title: 'Original audio', artist: 'Your recording', len: '' }
  ];

  const state = {
    theme: 'light',
    muted: storage.get('muted', true),
    following: new Set(storage.get('following', ['tomas', 'lena', 'ava', 'noah'])),
    storyLikes: new Set(),
    reelSeen: new Set(),
    firstReelLikeCelebrated: false,
    feedTab: 'for_you',
    exploreTab: 'discover',
    exploreChip: 'All',
    exploreQuery: '',
    profileTab: 'posts',
    savedCollection: 'All',
    activityFilter: 'All',
    currentView: 'home',
    baseHash: '#/home',
    story: null,       // active story viewer session
    reels: { active: 0, scroller: null, instances: [] },
    editor: null,
    recorder: null,
    detail: null,
    draftPost: null,
    draftHighlight: null
  };

  const storyTray = [
    { userId: 'me', timeLabel: '2h', audience: 'close', items: [{ id: 'st-me-1', type: 'custom', photo: 'fjord', filter: 'warm', caption: 'Weekend off the grid.', durMs: 6000, overlays: [
      { id: 'ov1', kind: 'text', style: 'classic', text: 'north, finally', x: 0.5, y: 0.7, scale: 1, rot: -3 },
      { id: 'ov2', kind: 'sticker', sticker: 'loc', text: 'Fjord · 07:12', x: 0.5, y: 0.83, scale: 0.92, rot: 2 }
    ], strokes: [] }] },
    { userId: 'tomas', timeLabel: '4h', items: [
      { id: 'st-t-1', type: 'media', photo: 'waves', caption: 'Low tide, 05:40.', durMs: 5000 },
      { id: 'st-t-2', type: 'media', photo: 'fjord', caption: 'Found this inlet on the way home.', durMs: 5000 }
    ] },
    { userId: 'lena', timeLabel: '5h', items: [
      { id: 'st-l-1', type: 'media', photo: 'golden', caption: 'Glaze test no. 14.', durMs: 5000 },
      { id: 'st-l-2', type: 'media', photo: 'pourover', caption: 'Third coffee, second batch.', durMs: 5000 },
      { id: 'st-l-3', type: 'media', photo: 'latte', caption: 'Studio lunch.', durMs: 5000 }
    ] },
    { userId: 'david', timeLabel: '7h', items: [
      { id: 'st-d-1', type: 'media', photo: 'david', caption: 'Morning light over the valley.', durMs: 5000 },
      { id: 'st-d-2', type: 'media', photo: 'falls', caption: 'Mist on the ridge.', durMs: 5000 }
    ] },
    { userId: 'ava', timeLabel: '9h', items: [
      { id: 'st-a-1', type: 'media', photo: 'paddle', caption: 'Lake at 6:10am. Nobody else out.', durMs: 5000 }
    ] },
    { userId: 'noah', timeLabel: '11h', items: [
      { id: 'st-n-1', type: 'media', photo: 'road', caption: 'Road to the cabin.', durMs: 5000 }
    ] },
    { userId: 'kai', timeLabel: '14h', items: [
      { id: 'st-k-1', type: 'media', photo: 'concert', caption: 'Basement show, night two.', durMs: 5000 }
    ] }
  ];
  const storySeen = new Set(['st-a-1', 'st-n-1', 'st-k-1']);

  const HIGHLIGHTS = {
    me: [
      { id: 'hl-me-fjord', title: 'Fjord', photos: ['fjord', 'lake', 'lighthouse'], caption: 'Fjord weekend' },
      { id: 'hl-me-coffee', title: 'Coffee', photos: ['pourover', 'latte', 'cafe'], caption: 'Slow mornings' },
      { id: 'hl-me-trails', title: 'Trails', photos: ['valley', 'road', 'david'], caption: 'Trails' }
    ],
    tomas: [
      { id: 'hl-tomas-coast', title: 'Coast', photos: ['fjord', 'lighthouse', 'waves'], caption: 'Coast' },
      { id: 'hl-tomas-light', title: 'Low light', photos: ['lake', 'valley', 'fjordLg'], caption: 'Low light' }
    ],
    lena: [{ id: 'hl-lena-studio', title: 'Studio', photos: ['golden', 'pourover', 'latte'], caption: 'Studio' }],
    david: [{ id: 'hl-david-ridge', title: 'Ridge', photos: ['road', 'david', 'falls'], caption: 'Ridge' }],
    ava: [{ id: 'hl-ava-lake', title: 'Lake days', photos: ['paddle', 'lake', 'latte'], caption: 'Lake days' }],
    noah: [{ id: 'hl-noah-cabins', title: 'Cabins', photos: ['road', 'fjordLg', 'fjord'], caption: 'Cabins' }],
    kai: [{ id: 'hl-kai-live', title: 'Live', photos: ['concert', 'golden'], caption: 'Live' }]
  };

  const posts = [
    { id: 'p-lena', authorId: 'lena', media: ['fjord', 'latte'], caption: 'Glaze test no. 14 came out of the kiln exactly the colour of the fjord this morning. Keeping this batch.', timeLabel: '2h', location: 'Studio, Oslo', likes: 1284, liked: false, saved: true, collection: 'Slow mornings', commentsCount: 48, tags: ['Ceramics', 'Coffee', 'Fjord'], mediaIdx: 0 },
    { id: 'p-tomas', authorId: 'tomas', media: ['lake', 'valley', 'lighthouse'], caption: 'Three stops before noon. The light did most of the work, I just held the camera still.', timeLabel: '5h', location: 'Lofoten', likes: 3412, liked: false, saved: false, commentsCount: 86, tags: ['Nature', 'Coast', 'Fjord'], mediaIdx: 0 },
    { id: 'p-sponsor', authorId: 'fjordpine', sponsored: true, media: ['fjordLg', 'cafe'], caption: 'Cabin season is open. Timber, wool and a window facing the water. The Fjord & Pine autumn collection is here.', timeLabel: 'Sponsored', location: 'Bergen', likes: 842, liked: false, saved: false, commentsCount: 24, cta: { title: 'Shop the cabin collection', sub: 'fjordandpine.example', action: 'Visit site' }, tags: ['Cabins', 'Fjord'], mediaIdx: 0 },
    { id: 'p-david', authorId: 'david', media: ['road', 'david'], caption: 'Ran the ridge road this morning. 21 km, one wrong turn, zero regrets.', timeLabel: '8h', location: 'Rondane', likes: 967, liked: false, saved: true, collection: 'Fjord trip', commentsCount: 41, tags: ['Trails', 'Nature', 'Weekends'], mediaIdx: 0 },
    { id: 'p-mira-1', authorId: 'me', media: ['pourover', 'latte'], caption: 'Slow morning at the corner cafe. The internet is bad here, which is the point.', timeLabel: '1d', location: 'Cafe Nord, Bergen', likes: 412, liked: false, saved: false, commentsCount: 19, tags: ['Coffee', 'Weekends'], mediaIdx: 0, audience: 'Everyone' },
    { id: 'p-mira-2', authorId: 'me', media: ['lake'], caption: 'North, finally. No signal, cold water, good bread.', timeLabel: '3d', location: 'Lofoten', likes: 638, liked: false, saved: false, commentsCount: 27, tags: ['Nature', 'Weekends', 'Fjord'], mediaIdx: 0, audience: 'Everyone' }
  ];

  const reels = [
    { id: 'r-waves', authorId: 'tomas', photo: 'waves', caption: 'Six seconds of the North Sea doing its thing. Sound on, volume low.', audio: 'Soft Current (slowed) · Tomas Reid', audioId: 'a-soft', durMs: 22000, likes: 12400, liked: false, commentsCount: 184, shares: 96, saved: false, views: 48200, tags: ['Nature', 'Fjord'], kb: 16 },
    { id: 'r-golden', authorId: 'lena', photo: 'golden', caption: 'Throwing the last batch before the light goes. Glaze test results tomorrow.', audio: 'Studio hum · Lena Park', audioId: 'a-studio', durMs: 18000, likes: 8210, liked: false, commentsCount: 96, shares: 41, saved: false, views: 31600, tags: ['Ceramics', 'Studio'], kb: 13 },
    { id: 'r-falls', authorId: 'david', photo: 'falls', caption: 'Mist, moss and 900 metres of climbing. Worth every step.', audio: 'Trail notes · David Osei', audioId: 'a-paper', durMs: 26000, likes: 21700, liked: false, commentsCount: 212, shares: 134, saved: true, collection: 'Fjord trip', views: 102000, tags: ['Trails', 'Nature'], kb: 18 },
    { id: 'r-paddle', authorId: 'ava', photo: 'paddle', caption: 'Lake at 6:10am, nobody else out. Coffee after.', audio: 'Morning paddle · Ava Lindqvist', audioId: 'a-ferry', durMs: 20000, likes: 6340, liked: false, commentsCount: 58, shares: 22, saved: true, collection: 'Slow mornings', views: 24800, tags: ['Lake', 'Weekends'], kb: 15 },
    { id: 'r-concert', authorId: 'kai', photo: 'concert', caption: 'Friday night, small room, big sound.', audio: 'Live from the basement · Kai Mensah', audioId: 'a-paper', durMs: 16000, likes: 4120, liked: false, commentsCount: 37, shares: 19, saved: false, views: 17300, tags: ['Live', 'Film'], kb: 12 },
    { id: 'r-north', authorId: 'me', photo: 'david', caption: 'Morning swim, 9°C. Would recommend.', audio: 'Original audio · Mira Kovács', audioId: 'a-orig', durMs: 15000, likes: 412, liked: false, commentsCount: 19, shares: 8, saved: false, views: 4100, tags: ['Weekends', 'Nature'], kb: 14 },
    { id: 'r-lighthouse', authorId: 'noah', photo: 'fjordLg', caption: 'Cabin sketches, day three. The window is doing most of the work.', audio: 'Night Ferry (loop) · Ava Lindqvist', audioId: 'a-ferry', durMs: 19000, likes: 2870, liked: false, commentsCount: 31, shares: 12, saved: false, views: 12900, tags: ['Cabins', 'Fjord'], kb: 14 }
  ];

  const comments = {
    'p-lena': [
      { id: 'c-1', authorId: 'ava', text: 'That glaze is unreal. Please save me a cup.', timeLabel: '1h', likes: 12, liked: false, replies: [{ id: 'c-1-r', authorId: 'lena', text: 'Saved one for you already.', timeLabel: '52m', likes: 3, liked: false }] },
      { id: 'c-2', authorId: 'noah', text: 'The colour match with the water is ridiculous.', timeLabel: '1h', likes: 5, liked: false, replies: [] },
      { id: 'c-3', authorId: 'tomas', text: 'Next time shoot it by the window, the light will love it.', timeLabel: '38m', likes: 2, liked: false, replies: [] }
    ],
    'p-tomas': [
      { id: 'c-4', authorId: 'lena', text: 'Second frame is my favourite.', timeLabel: '3h', likes: 31, liked: false, replies: [{ id: 'c-4-r', authorId: 'tomas', text: 'Mine too. Held my breath for that one.', timeLabel: '2h', likes: 8, liked: false }] },
      { id: 'c-5', authorId: 'david', text: 'Three stops before noon is a good day.', timeLabel: '2h', likes: 9, liked: false, replies: [] }
    ],
    'p-sponsor': [
      { id: 'c-6', authorId: 'ava', text: 'The window. That is the whole post.', timeLabel: '4h', likes: 14, liked: false, replies: [] },
      { id: 'c-7', authorId: 'noah', text: 'Timber detail looks right. Who built it?', timeLabel: '3h', likes: 4, liked: false, replies: [{ id: 'c-7-r', authorId: 'fjordpine', text: 'Local workshop in Bergen. Details on the site.', timeLabel: '2h', likes: 2, liked: false }] }
    ],
    'p-david': [
      { id: 'c-8', authorId: 'tomas', text: 'Wrong turns make the best photos.', timeLabel: '5h', likes: 18, liked: false, replies: [] },
      { id: 'c-9', authorId: 'kai', text: '21 km is not a morning stroll, respect.', timeLabel: '4h', likes: 7, liked: false, replies: [] }
    ],
    'p-mira-1': [
      { id: 'c-10', authorId: 'tomas', text: 'This is the exact light I keep chasing.', timeLabel: '38m', likes: 6, liked: false, replies: [{ id: 'c-10-r', authorId: 'me', text: 'Come by next week, it is like this every morning.', timeLabel: '20m', likes: 1, liked: false }] },
      { id: 'c-11', authorId: 'ava', text: 'Adding this cafe to my list immediately.', timeLabel: '6h', likes: 3, liked: false, replies: [] }
    ],
    'p-mira-2': [
      { id: 'c-12', authorId: 'lena', text: 'Cold water, good bread. The whole philosophy.', timeLabel: '1d', likes: 8, liked: false, replies: [] }
    ],
    'r-waves': [
      { id: 'c-20', authorId: 'ava', text: 'The sound of this reel is everything.', timeLabel: '4h', likes: 22, liked: false, replies: [] },
      { id: 'c-21', authorId: 'david', text: 'North Sea never misses.', timeLabel: '3h', likes: 11, liked: false, replies: [] }
    ],
    'r-golden': [
      { id: 'c-22', authorId: 'iris', text: 'The light in this one. Please post the results tomorrow.', timeLabel: '5h', likes: 9, liked: false, replies: [] }
    ],
    'r-falls': [
      { id: 'c-23', authorId: 'noah', text: '900 metres and still smiling. Unbelievable.', timeLabel: '7h', likes: 16, liked: false, replies: [] }
    ],
    'r-paddle': [
      { id: 'c-24', authorId: 'lena', text: '6:10am is a love letter to the lake.', timeLabel: '8h', likes: 7, liked: false, replies: [] }
    ],
    'r-concert': [
      { id: 'c-25', authorId: 'tomas', text: 'Small rooms always sound better.', timeLabel: '10h', likes: 5, liked: false, replies: [] }
    ],
    'r-north': [
      { id: 'c-26', authorId: 'ava', text: '9°C is brave. Respect.', timeLabel: '1d', likes: 4, liked: false, replies: [] }
    ],
    'r-lighthouse': [
      { id: 'c-27', authorId: 'lena', text: 'The window really is doing the work.', timeLabel: '12h', likes: 3, liked: false, replies: [] }
    ]
  };

  const notifications = [
    { id: 'n1', type: 'like', userId: 'lena', group: 'Today', time: '12m', unread: true, text: 'liked your photo.', thumb: 'pourover', target: { view: 'post', id: 'p-mira-1' } },
    { id: 'n2', type: 'comment', userId: 'tomas', group: 'Today', time: '38m', unread: true, text: 'commented: “This is the exact light I keep chasing.”', thumb: 'pourover', target: { view: 'post', id: 'p-mira-1' } },
    { id: 'n3', type: 'follow', userId: 'kai', group: 'Today', time: '1h', unread: true, text: 'started following you.', target: { view: 'profile', handle: 'kaim' } },
    { id: 'n4', type: 'insight', group: 'Today', time: '2h', unread: true, text: 'Your story reached 1,284 accounts, up 18% from your last story.', target: { act: 'insight-story' } },
    { id: 'n5', type: 'reply', userId: 'ava', group: 'Today', time: '3h', unread: true, text: 'replied to your story: “Where is this? Adding it to the list.”', thumb: 'fjord', target: { act: 'insight-story' } },
    { id: 'n6', type: 'like', userId: 'iris', group: 'This week', time: '1d', unread: false, text: 'and 41 others liked your reel.', thumb: 'david', target: { view: 'reels', id: 'r-north' } },
    { id: 'n7', type: 'mention', userId: 'noah', group: 'This week', time: '2d', unread: false, text: 'mentioned you in a comment: “@mira would love this cabin.”', thumb: 'road', target: { view: 'post', id: 'p-david' } },
    { id: 'n8', type: 'milestone', group: 'This week', time: '3d', unread: false, text: 'Your reel passed 10,000 views. Nice work.', target: { view: 'reels', id: 'r-north' } },
    { id: 'n9', type: 'follow', userId: 'iris', group: 'This week', time: '4d', unread: false, text: 'started following you.', target: { view: 'profile', handle: 'irischen' } }
  ];

  const COLLECTIONS = ['All', 'Slow mornings', 'Fjord trip', 'Studio'];

  /* =====================================================================
     Small HTML builders
     ===================================================================== */
  function imgTag(m, opts) {
    opts = opts || {};
    const media = typeof m === 'string' ? M[m] : m;
    if (!media) return '';
    return `<img src="${media.src}" width="${media.w}" height="${media.h}" alt="${esc(opts.alt != null ? opts.alt : media.alt)}"${opts.cls ? ` class="${opts.cls}"` : ''}${opts.eager ? '' : ' loading="lazy" decoding="async"'} draggable="false">`;
  }
  const userLink = (u, inner, cls) => `<button type="button" class="${cls || ''}" data-act="open-profile" data-user="${u.id}" aria-label="Open ${esc(u.name)}'s profile">${inner}</button>`;
  const isFollowing = (id) => state.following.has(id);
  function followBtn(id, cls) {
    const on = isFollowing(id);
    return `<button type="button" class="${cls || 'btn btn--secondary btn--sm'}" data-act="toggle-follow" data-user="${id}" aria-pressed="${on}">${on ? 'Following' : 'Follow'}</button>`;
  }
  function postById(id) { return posts.find((p) => p.id === id); }
  function reelById(id) { return reels.find((r) => r.id === id); }
  function commentTarget(id) { return posts.some((p) => p.id === id) || reels.some((r) => r.id === id); }

  /* =====================================================================
     Toast / snackbar
     ===================================================================== */
  let toastTimer = null;
  function toast(msg, opts) {
    opts = opts || {};
    const root = $('#toasts');
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    root.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="toast__msg">${esc(msg)}</span>` + (opts.action ? `<button class="toast__action" type="button">${esc(opts.action)}</button>` : '');
    root.appendChild(el);
    let done = false;
    const close = () => {
      if (done) return; done = true;
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 200);
      if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    };
    if (opts.action) {
      el.querySelector('.toast__action').addEventListener('click', () => {
        const res = opts.onAction ? opts.onAction() : undefined;
        close();
        if (res !== false) announce(opts.action + ' applied');
      });
    }
    let sx = 0, dx = 0, drag = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.toast__action')) return;
      sx = e.clientX; dx = 0; drag = true;
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return; dx = e.clientX - sx;
      el.style.transform = `translateX(${dx}px)`;
      el.style.opacity = String(1 - Math.min(1, Math.abs(dx) / 160));
    });
    const end = () => {
      if (!drag) return; drag = false;
      el.style.transform = ''; el.style.opacity = '';
      if (Math.abs(dx) > 70) close();
      dx = 0;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    toastTimer = setTimeout(close, opts.duration || 4000);
    announce(msg);
    return close;
  }

  /* =====================================================================
     Theme
     ===================================================================== */
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    storage.set('theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#0E1116' : '#F5F6F8';
    $$('[data-act="toggle-theme"]').forEach((b) => {
      b.innerHTML = ico(theme === 'dark' ? 'sun' : 'moon');
      const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
      b.setAttribute('aria-label', label); b.title = label;
    });
  }
  function initTheme() {
    const stored = storage.get('theme', null);
    const sys = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    applyTheme(stored || sys);
  }
  function toggleTheme() {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    haptic('light');
    announce(state.theme === 'dark' ? 'Dark theme on' : 'Light theme on');
  }

  /* =====================================================================
     Layers: sheets, dialogs, drawers, focus trap, history-aware Back
     ===================================================================== */
  const layers = [];
  let layerSeq = 0;
  let ignoreNextPop = false;
  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function syncInert() {
    const stage = $('#stage-root');
    const stageKids = Array.from(stage.children);
    const anyLayer = layers.length > 0;
    const topLayer = anyLayer ? layers[layers.length - 1].el : null;
    const app = $('#app');
    if (app) app.inert = anyLayer || stageKids.length > 0;
    layers.forEach((l) => { l.el.inert = l.el !== topLayer; });
    stageKids.forEach((c, i) => { c.inert = anyLayer || i < stageKids.length - 1; });
  }
  function activeFocusRoot() {
    if (layers.length) return layers[layers.length - 1].el;
    const kids = $('#stage-root').children;
    if (kids.length) return kids[kids.length - 1];
    return null;
  }
  function trapTab(e) {
    const root = activeFocusRoot();
    if (!root) return;
    const items = $$(FOCUSABLE, root).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  }
  function pushLayer(el, opts) {
    opts = opts || {};
    const id = 'layer-' + (++layerSeq);
    const wrap = document.createElement('div');
    wrap.className = 'layer' + (opts.center ? ' layer--center' : '') + (opts.drawer ? ' layer--drawer' : '');
    wrap.dataset.layerId = id;
    const scrim = document.createElement('div');
    scrim.className = 'layer__scrim';
    wrap.appendChild(scrim);
    wrap.appendChild(el);
    $('#layer-root').appendChild(wrap);
    const entry = { id, el: wrap, content: el, opts, prevFocus: document.activeElement, closed: false };
    layers.push(entry);
    try { history.pushState({ layer: id }, '', location.href); } catch (e) { /* file:// may restrict */ }
    void wrap.offsetWidth;
    wrap.classList.add('is-open');
    syncInert();
    setTimeout(() => {
      if (entry.closed) return;
      const f = el.querySelector('[data-autofocus]') || el.querySelector(FOCUSABLE);
      if (f) { try { f.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }, 60);
    scrim.addEventListener('click', () => { if (entry.opts.dismissible !== false) entry.close(false); });
    entry.close = (fromPop) => closeLayer(entry, fromPop);
    return entry;
  }
  function closeLayer(entry, fromPop) {
    if (!entry || entry.closed) return;
    entry.closed = true;
    const i = layers.indexOf(entry);
    if (i >= 0) layers.splice(i, 1);
    const hadHistory = !fromPop && history.state && history.state.layer === entry.id && i === layers.length;
    entry.el.classList.remove('is-open');
    entry.el.classList.add('is-closing');
    syncInert();
    setTimeout(() => {
      entry.el.remove();
      syncInert();
      if (entry.opts.onClose) entry.opts.onClose();
      const pf = entry.prevFocus;
      if (pf && document.contains(pf) && !pf.closest('[inert]')) { try { pf.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }, 200);
    if (hadHistory) {
      ignoreNextPop = true;
      try { history.back(); } catch (e) { ignoreNextPop = false; }
    }
  }
  function closeAllLayersSilently() {
    while (layers.length) {
      const l = layers.pop();
      l.closed = true;
      l.el.remove();
      if (l.opts.onClose) l.opts.onClose();
    }
    syncInert();
  }
  function topLayer() { return layers.length ? layers[layers.length - 1] : null; }

  function openSheet(inner, opts) {
    opts = opts || {};
    const el = document.createElement('div');
    el.className = 'sheet' + (opts.tall ? ' sheet--tall' : '') + (opts.wide ? ' sheet--wide' : '');
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', opts.label || 'Sheet');
    el.innerHTML = `<div class="sheet__handle" aria-hidden="true"></div>${inner}`;
    const entry = pushLayer(el, { drawer: !!opts.drawer, label: opts.label, dismissible: opts.dismissible, onClose: opts.onClose });
    return { el, entry, close: () => entry.close(false) };
  }
  function openDialog(inner, opts) {
    opts = opts || {};
    const el = document.createElement('div');
    el.className = 'dialog' + (opts.wide ? ' dialog--wide' : '');
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', opts.label || 'Dialog');
    el.innerHTML = inner;
    const entry = pushLayer(el, { center: true, label: opts.label, dismissible: opts.dismissible, onClose: opts.onClose });
    return { el, entry, close: () => entry.close(false) };
  }
  function openMenu(title, items, opts) {
    opts = opts || {};
    const html = `<div class="sheet__handle" aria-hidden="true"></div>
      ${title ? `<div class="sheet__head sheet__head--plain"><h2 class="sheet__title">${esc(title)}</h2><button class="icon-btn" type="button" data-close-layer aria-label="Close">${ico('close')}</button></div>` : '<div style="height:8px"></div>'}
      <div class="sheet__body sheet__body--flush" role="menu">
        ${items.map((it, i) => `<button class="menu-item${it.danger ? ' menu-item--danger' : ''}" type="button" role="menuitem" data-menu-i="${i}">${ico(it.icon || 'chev-right')}<span>${esc(it.label)}${it.sub ? `<span class="menu-item__sub">${esc(it.sub)}</span>` : ''}</span></button>`).join('')}
      </div>`;
    const sheet = openSheet(html, { label: title || 'Options', dismissible: true });
    $$('[data-menu-i]', sheet.el).forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items[Number(btn.dataset.menuI)];
        sheet.close();
        if (it && it.onSelect) setTimeout(() => it.onSelect(), 0);
      });
    });
    const closeBtn = $('[data-close-layer]', sheet.el);
    if (closeBtn) closeBtn.addEventListener('click', () => sheet.close());
    return sheet;
  }

  /* =====================================================================
     Shell: topbar, nav, right rail
     ===================================================================== */
  function unreadBellHtml(cls, title) {
    const unread = notifications.filter((n) => n.unread).length;
    return `<button class="${cls} has-badge" type="button" data-act="open-activity" aria-label="Activity${unread ? ', ' + unread + ' unread' : ''}" title="${title || 'Activity'}">${ico('bell')}${unread ? `<span class="badge" aria-hidden="true">${unread > 9 ? '9+' : unread}</span>` : ''}</button>`;
  }
  function syncRailBell() {
    const unread = notifications.filter((n) => n.unread).length;
    const b = $('#rail-bell');
    if (!b) return;
    b.setAttribute('aria-label', 'Activity' + (unread ? ', ' + unread + ' unread' : ''));
    b.classList.toggle('has-badge', true);
    const old = $('.badge', b); if (old) old.remove();
    if (unread) b.insertAdjacentHTML('beforeend', `<span class="badge" aria-hidden="true">${unread > 9 ? '9+' : unread}</span>`);
  }
  function topbarHtml(route) {
    const unread = notifications.filter((n) => n.unread).length;
    const bell = unreadBellHtml('icon-btn', 'Activity');
    const themeBtn = `<button class="icon-btn" type="button" data-act="toggle-theme" aria-label="Switch theme"></button>`;
    const brand = `<a class="brand" href="#/home" aria-label="Orbit home"><span class="brand__dot" aria-hidden="true"></span>orbit</a>`;
    let left = brand, title = 'Home', right = `${themeBtn}${bell}`;
    if (route.name === 'profile') {
      if (route.handle && route.handle !== 'mira') {
        left = `<button class="icon-btn" type="button" data-act="back" aria-label="Go back" title="Back">${ico('back')}</button><span class="topbar__title">@${esc(route.handle)}</span><span class="topbar__desktop-title">@${esc(route.handle)}</span>`;
        title = '@' + route.handle;
      } else { left = brand + '<span class="topbar__desktop-title">Profile</span>'; title = 'Profile'; }
    } else if (route.name === 'activity') {
      left = `<button class="icon-btn" type="button" data-act="back" aria-label="Go back" title="Back">${ico('back')}</button><span class="topbar__title">Activity</span><span class="topbar__desktop-title">Activity</span>`;
      title = 'Activity';
    } else if (route.name === 'saved') {
      left = `<button class="icon-btn" type="button" data-act="back" aria-label="Go back" title="Back">${ico('back')}</button><span class="topbar__title">Saved</span><span class="topbar__desktop-title">Saved</span>`;
      title = 'Saved';
    } else if (route.name === 'explore') { title = 'Explore'; }
    return { html: `<div class="topbar__left">${left}</div><div class="topbar__right">${right}</div>`, title };
  }
  function renderTopbar(route) {
    const tb = $('#topbar');
    const out = topbarHtml(route);
    tb.innerHTML = out.html;
    applyTheme(state.theme);
    const dt = $('.topbar__desktop-title', tb);
    if (!dt && route.name !== 'profile' && route.name !== 'activity' && route.name !== 'saved') {
      // Desktop page title for primary tabs
      const left = $('.topbar__left', tb);
      if (left) left.insertAdjacentHTML('beforeend', `<span class="topbar__desktop-title">${esc(out.title)}</span>`);
    }
  }
  function updateNav(active) {
    $$('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === active;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      if (a.dataset.nav === 'reels') { const u = a.querySelector('use'); if (u) u.setAttribute('href', on ? '#i-reels-fill' : '#i-reels'); }
    });
    const idx = ['home', 'explore', 'create', 'reels', 'profile'].indexOf(active);
    const dock = $('#dock'), pill = $('#dock-pill');
    if (idx >= 0) { dock.style.setProperty('--dock-i', String(idx)); pill.hidden = false; }
    else pill.hidden = true;
  }
  function initDockYou() {
    const b = $('#dock-you');
    if (b) b.innerHTML = avatar('me', '26') + '<span class="dock__label">You</span>';
  }
  function rightRailHtml() {
    const activeIds = ['tomas', 'lena', 'ava', 'david'];
    const suggested = ['noah', 'kai', 'iris'];
    const savedCount = posts.filter((p) => p.saved).length + reels.filter((r) => r.saved).length;
    const ownStory = storyTray.find((s) => s.userId === 'me');
    return `
      <section class="rail-card" aria-labelledby="rr-active">
        <div class="rail-card__head"><h2 class="rail-card__title" id="rr-active">Active now</h2></div>
        <div class="rail-list">
          ${activeIds.map((id) => {
            const u = user(id); const st = storyTray.find((s) => s.userId === id);
            return `<button class="rail-person" type="button" data-act="${st ? 'open-story' : 'open-profile'}" data-user="${id}">
              <span class="rail-person__avatar">${st ? ring(u, hasUnseen(st) ? 'unseen' : 'seen') : `<span class="ring ring--plain">${avatar(u)}</span>`}${u.online ? '<span class="rail-person__online" aria-hidden="true"></span>' : ''}</span>
              <span class="rail-person__meta"><span class="rail-person__name">${esc(u.name)}</span><span class="rail-person__sub">${u.online ? 'Active now' : 'Offline'} · @${esc(u.handle)}</span></span>
            </button>`;
          }).join('')}
        </div>
      </section>
      <section class="rail-card" aria-labelledby="rr-suggested">
        <div class="rail-card__head"><h2 class="rail-card__title" id="rr-suggested">Suggested for you</h2></div>
        <div class="rail-list">
          ${suggested.map((id) => {
            const u = user(id);
            return `<div class="rail-person" role="group" aria-label="${esc(u.name)}">
              <button class="rail-person__avatar avatar-btn" type="button" data-act="open-profile" data-user="${id}" aria-label="Open ${esc(u.name)}'s profile">${avatar(u, '44')}</button>
              <span class="rail-person__meta"><span class="rail-person__name">${esc(u.name)}</span><span class="rail-person__sub">@${esc(u.handle)} · ${fmt(u.followers)} followers</span></span>
              <span class="rail-person__action">${followBtn(id, 'btn btn--text btn--sm')}</span>
            </div>`;
          }).join('')}
        </div>
      </section>
      <section class="rail-card" aria-labelledby="rr-saved">
        <div class="rail-card__head"><h2 class="rail-card__title" id="rr-saved">Your things</h2></div>
        <a class="rail-link" href="#/saved">
          <span class="rail-link__tile">${ico('bookmark')}</span>
          <span class="rail-link__meta"><span class="rail-link__title">Saved collection</span><span class="rail-link__sub">${savedCount} ${savedCount === 1 ? 'item' : 'items'} across ${COLLECTIONS.length - 1} collections</span></span>
          ${ico('chev-right', 'icon--18')}
        </a>
        ${ownStory ? `<div class="rail-insight">
          <div class="rail-card__head" style="margin-bottom:6px"><span class="rail-card__title">Story insights</span><span class="chip chip--tint chip--sm">2h</span></div>
          <div class="rail-insight__row"><span class="rail-insight__big num">1,284</span><span class="muted" style="font-size:var(--fs-body-sm)">accounts reached</span></div>
          <div class="rail-insight__row" style="margin-bottom:10px"><span class="muted" style="font-size:var(--fs-caption)">78% completion · 23 replies · 14 shares</span></div>
          <button class="btn btn--secondary btn--sm btn--block" type="button" data-act="insight-story">View insights</button>
        </div>` : ''}
      </section>
      <p class="rail-foot">Orbit prototype · Soft Signal. Mock data only.</p>`;
  }
  function renderRightrail(route) {
    const rr = $('#rightrail'), layout = $('#layout');
    const show = route.name === 'home';
    layout.classList.toggle('layout--home', show);
    rr.innerHTML = show ? rightRailHtml() : '';
  }

  /* =====================================================================
     Router
     ===================================================================== */
  const BASE_VIEWS = ['home', 'explore', 'reels', 'profile', 'saved', 'activity'];
  function parseHash() {
    const h = location.hash || '#/home';
    const raw = h.replace(/^#\/?/, '');
    const parts = raw.split('?');
    const seg = parts[0].split('/').filter(Boolean);
    const q = new URLSearchParams(parts[1] || '');
    const name = seg[0] || 'home';
    if (name === 'explore') return { name: 'explore' };
    if (name === 'reels') return { name: 'reels', id: seg[1] || null };
    if (name === 'profile') return { name: 'profile', handle: 'mira' };
    if (name === 'u') return { name: 'profile', handle: seg[1] || 'mira' };
    if (name === 'saved') return { name: 'saved' };
    if (name === 'activity') return { name: 'activity' };
    if (name === 'story') return { name: 'story', userId: seg[1] || 'me', highlight: q.get('hl') };
    if (name === 'editor') return { name: 'editor' };
    return { name: 'home' };
  }
  function handleRoute() {
    const first = !!state.firstRoute;
    state.firstRoute = false;
    const route = parseHash();
    if (BASE_VIEWS.includes(route.name)) {
      state.baseHash = location.hash || '#/home';
      if (state.story) closeStory(true);
      if (state.editor) closeEditor(true);
      renderRoute(route);
      return;
    }
    if (route.name === 'story') {
      ensureBaseView();
      if (state.editor) closeEditor(true);
      openStory(route.userId, { highlight: route.highlight, fromRoute: true, fromApp: !first });
      return;
    }
    if (route.name === 'editor') {
      ensureBaseView();
      if (state.story) closeStory(true);
      openEditor({ fromRoute: true, fromApp: !first });
    }
  }
  function renderRoute(route) {
    state.currentView = route.name;
    document.body.dataset.view = route.name;
    const view = $('#view');
    view.dataset.view = route.name;
    view.classList.toggle('view--reels', route.name === 'reels');
    destroyReels();
    destroyCarousels();
    renderTopbar(route);
    updateNav(route.name === 'reels' ? 'reels' : route.name === 'saved' || route.name === 'activity' ? null : route.name);
    if (route.name === 'home') { view.innerHTML = homeHtml(); initCarousels(view); bindFeed(view); }
    else if (route.name === 'explore') renderExplore();
    else if (route.name === 'reels') renderReels(route.id);
    else if (route.name === 'profile') renderProfile(route.handle);
    else if (route.name === 'saved') renderSaved();
    else if (route.name === 'activity') renderActivity();
    renderRightrail(route);
    const restore = state.restoreScrollY; state.restoreScrollY = null;
    if (route.name !== 'reels') jumpTo(restore || 0);
    document.title = 'Orbit — ' + (route.name === 'home' ? 'Home' : route.name.charAt(0).toUpperCase() + route.name.slice(1));
  }
  function ensureBaseView() {
    if (!state.currentView) {
      const base = parseHash();
      const fallback = { name: 'home' };
      renderRoute(fallback);
    }
  }
  function goBack() {
    const base = state.baseHash || '#/home';
    if (state.stageFromApp && history.length > 1) history.back();
    else location.replace(base);
  }
  function navigate(hash) {
    if ((location.hash || '#/home') === hash) { handleRoute(); return; }
    location.hash = hash;
  }

  /* =====================================================================
     Home / Feed
     ===================================================================== */
  function storyFor(userId) { return storyTray.find((s) => s.userId === userId); }
  function hasUnseen(st) { return st.items.some((it) => !storySeen.has(it.id)); }
  function trayHtml() {
    const own = storyFor('me');
    const items = [];
    if (own) {
      items.push(`<div class="story-item story-item--own">
        <button class="story-item__btn" type="button" data-act="open-story" data-user="me" aria-label="Your story, ${own.items.length} ${own.items.length === 1 ? 'item' : 'items'}">
          <span class="ring ring--own">${avatar('me')}</span>
          <span class="story-item__name">Your story</span>
        </button>
        <button class="story-item__add" type="button" data-act="open-editor" aria-label="Add to your story" title="Add to story">${ico('plus')}</button>
      </div>`);
    } else {
      items.push(`<div class="story-item story-item--own">
        <button class="story-item__btn" type="button" data-act="open-editor" aria-label="Add to your story">
          <span class="ring ring--own">${avatar('me')}</span>
          <span class="story-item__name">Your story</span>
        </button>
        <span class="story-item__add" aria-hidden="true">${ico('plus')}</span>
      </div>`);
    }
    storyTray.filter((s) => s.userId !== 'me').forEach((st) => {
      const u = user(st.userId);
      const mode = hasUnseen(st) ? 'unseen' : 'seen';
      items.push(`<div class="story-item"><button class="story-item__btn" type="button" data-act="open-story" data-user="${st.userId}" aria-label="${esc(u.name)}'s story, ${st.items.length} ${st.items.length === 1 ? 'item' : 'items'}, ${mode === 'unseen' ? 'new' : 'seen'}">
        <span class="ring ring--${mode}">${avatar(u)}</span>
        <span class="story-item__name">${esc(u.name.split(' ')[0])}</span>
      </button></div>`);
    });
    return `<div class="tray" role="region" aria-label="Stories">${items.join('')}</div>`;
  }
  function feedPosts() {
    const visible = posts.filter((p) => !p.hidden);
    if (state.feedTab === 'following') return visible.filter((p) => p.authorId === 'me' || state.following.has(p.authorId) || p.authorId === 'fjordpine');
    return visible;
  }
  function segHtml(name, options, current, label) {
    const idx = Math.max(0, options.findIndex((o) => o[0] === current));
    const n = options.length;
    return `<div class="seg" role="tablist" aria-label="${esc(label || name)}" data-seg="${name}" style="--n:${n}">
      <span class="seg__thumb" aria-hidden="true" style="width:calc((100% - 6px) / ${n});transform:translateX(calc(${idx} * 100%))"></span>
      ${options.map((o) => `<button class="seg__opt" type="button" role="tab" data-seg-opt="${name}" data-value="${o[0]}" aria-selected="${o[0] === current}" tabindex="${o[0] === current ? '0' : '-1'}">${esc(o[1])}</button>`).join('')}
    </div>`;
  }
  function updateSeg(name, value) {
    const seg = $(`[data-seg="${name}"]`);
    if (!seg) return;
    const opts = $$('.seg__opt', seg);
    const idx = opts.findIndex((o) => o.dataset.value === value);
    if (idx < 0) return;
    const thumb = $('.seg__thumb', seg);
    if (thumb) thumb.style.transform = `translateX(calc(${idx} * 100%))`;
    opts.forEach((o) => {
      const on = o.dataset.value === value;
      o.setAttribute('aria-selected', String(on));
      o.tabIndex = on ? 0 : -1;
    });
  }
  function homeHtml() {
    return `<div class="tray-wrap">${trayHtml()}</div>
      <div class="feed-tabs-row">${segHtml('feed-tab', [['for_you', 'For you'], ['following', 'Following']], state.feedTab, 'Feed')}</div>
      <div class="feed" id="feed">${feedPosts().map(postCardHtml).join('')}</div>`;
  }

  function postCardHtml(p) {
    const u = user(p.authorId);
    const multi = p.media.length > 1;
    const likedByFirst = p.authorId === 'me' ? 'tomas' : ['lena', 'tomas', 'ava'][(p.id.charCodeAt(2) || 0) % 3];
    const firstLiker = user(likedByFirst);
    const longCap = p.caption.length > 92;
    return `<article class="post" data-post="${p.id}" aria-label="Post by ${esc(u.name)}">
      <header class="post__head">
        <button class="post__who" type="button" data-act="open-profile" data-user="${p.authorId}" aria-label="Open ${esc(u.name)}'s profile">
          ${avatar(p.authorId)}
          <span class="post__meta">
            <span class="post__name-line"><span class="post__name">${esc(u.name)}</span>${p.sponsored ? '<span class="post__sponsored-chip">Sponsored</span>' : ''}</span>
            <span class="post__sub">${p.sponsored ? 'Sponsored · ' + esc(p.location || '') : esc(p.location || 'Orbit') + ' · ' + esc(p.timeLabel)}</span>
          </span>
        </button>
        <button class="icon-btn" type="button" data-act="post-menu" data-post="${p.id}" aria-label="More options for this post" title="More">${ico('more')}</button>
      </header>
      <div class="post__media${multi ? ' is-carousel' : ''}" data-post-media="${p.id}" data-live="" role="group" aria-roledescription="carousel" aria-label="${multi ? `Photos by ${esc(u.name)}` : `Photo by ${esc(u.name)}`}">
        <div class="post__embla"><div class="post__track">${p.media.map((mname, i) => `<div class="post__slide" data-slide="${i}" aria-label="${i + 1} of ${p.media.length}">${imgTag(mname, { eager: i === 0 })}</div>`).join('')}</div></div>
        ${multi ? `<span class="post__count-pill" data-count aria-live="polite">${(p.mediaIdx || 0) + 1}/${p.media.length}</span>
          <button class="post__nav post__nav--prev" type="button" data-act="carousel-prev" data-post="${p.id}" aria-label="Previous photo">${ico('chev-left')}</button>
          <button class="post__nav post__nav--next" type="button" data-act="carousel-next" data-post="${p.id}" aria-label="Next photo">${ico('chev-right')}</button>
          <span class="post__dots" aria-hidden="true">${p.media.map((_, i) => `<span class="post__dot${i === (p.mediaIdx || 0) ? ' is-on' : ''}"></span>`).join('')}</span>` : ''}
        ${p.audience && p.audience !== 'Everyone' ? `<span class="post__audience-pill">${ico(p.audience === 'Close friends' ? 'users' : 'star')}${esc(p.audience)}</span>` : ''}
        <div class="burst" data-burst></div>
      </div>
      <div class="post__actions">
        <button class="post__act post__act--like" type="button" data-act="like-post" data-post="${p.id}" aria-pressed="${p.liked}" aria-label="${p.liked ? 'Unlike' : 'Like'}, ${fmtExact(p.likes)} likes">${ico('heart', p.liked ? 'icon--fill' : '')}<span class="post__count">${fmt(p.likes)}</span></button>
        <button class="post__act" type="button" data-act="open-comments" data-target="${p.id}" aria-label="Comments, ${fmtExact(p.commentsCount)}">${ico('comment')}<span class="post__count">${fmt(p.commentsCount)}</span></button>
        <button class="post__act" type="button" data-act="open-share" data-kind="post" data-target="${p.id}" aria-label="Share post" title="Share">${ico('share')}</button>
        <span class="post__spacer"></span>
        <div class="post__save-wrap">
          <button class="post__act post__act--save" type="button" data-act="save-post" data-post="${p.id}" data-kind="post" aria-pressed="${p.saved}" aria-label="${p.saved ? 'Remove from saved' : 'Save post'}" title="${p.saved ? 'Remove from saved' : 'Save'}">${ico('bookmark', p.saved ? 'icon--fill' : '')}</button>
        </div>
      </div>
      <div class="post__body">
        <div class="post__likedby" data-likedby="${p.id}">
          <span class="avatar-stack" aria-hidden="true">${avatar(firstLiker, '20')}${avatar('ava', '20')}${avatar('noah', '20')}</span>
          <span>Liked by <strong>${p.liked ? 'you' : esc(firstLiker.handle)}</strong> and <strong>${fmt(Math.max(0, p.likes - 1))} others</strong></span>
        </div>
        <p class="post__caption" data-caption="${p.id}"><strong>${esc(u.handle)}</strong> <span class="post__cap-text">${esc(p.caption)}</span>${longCap ? ' <button class="post__inline-btn" type="button" data-act="toggle-caption" data-post="' + p.id + '" aria-expanded="false">more</button>' : ''}</p>
        <button class="post__comments-link" type="button" data-act="open-comments" data-target="${p.id}">View all ${fmtExact(p.commentsCount)} comments</button>
      </div>
      <div class="post__addcomment">
        ${avatar('me', '28')}
        <button class="post__addcomment-btn" type="button" data-act="open-comments" data-target="${p.id}">Add a comment…</button>
      </div>
      ${p.cta ? `<div class="post__cta"><div><div class="post__cta-label">${esc(p.cta.title)}</div><div class="post__cta-sub">${esc(p.cta.sub)}</div></div><button class="btn btn--secondary btn--sm" type="button" data-act="sponsor-cta">${esc(p.cta.action)}</button></div>` : ''}
    </article>`;
  }

  /* Embla carousels */
  const emblaInstances = new Map();
  function initCarousels(root) {
    if (!window.EmblaCarousel) return;
    $$('.post__media.is-carousel', root || document).forEach((media) => {
      if (media.closest('.detail__media')) return;
      const viewport = $('.post__embla', media);
      const id = media.dataset.postMedia;
      if (!viewport || emblaInstances.has(id)) return;
      const embla = window.EmblaCarousel(viewport, { loop: false, align: 'start', containScroll: 'trimSnaps', dragFree: false, skipSnaps: false });
      let alive = true;
      embla.on('destroy', () => { alive = false; });
      const total = embla.scrollSnapList().length;
      const update = () => {
        if (!alive) return;
        let i = 0;
        try { i = embla.selectedScrollSnap(); } catch (err) { return; }
        if (typeof i !== 'number') return;
        const pill = $('[data-count]', media); if (pill) pill.textContent = (i + 1) + '/' + total;
        $$('.post__dot', media).forEach((d, di) => d.classList.toggle('is-on', di === i));
        const prev = $('.post__nav--prev', media), next = $('.post__nav--next', media);
        if (prev) prev.disabled = i === 0;
        if (next) next.disabled = i === total - 1;
        const post = postById(id); if (post) post.mediaIdx = i;
      };
      embla.on('select', update); embla.on('reInit', update);
      update();
      emblaInstances.set(id, { embla, update });
    });
  }
  function destroyCarousels() {
    emblaInstances.forEach((o) => { try { o.embla.destroy(); } catch (e) { /* ignore */ } });
    emblaInstances.clear();
  }
  function carouselGo(postId, dir) {
    const inst = emblaInstances.get(postId);
    if (!inst) return;
    if (dir < 0) inst.embla.scrollPrev(); else inst.embla.scrollNext();
  }

  /* Heart burst */
  function heartBurst(host, x, y, big) {
    if (!host) return;
    let layer = $('[data-burst]', host);
    if (!layer) { layer = document.createElement('div'); layer.className = 'burst'; layer.dataset.burst = ''; host.appendChild(layer); }
    const heart = document.createElement('span');
    heart.className = 'burst__heart';
    heart.innerHTML = `<svg class="icon icon--fill" aria-hidden="true"><use href="#i-heart"/></svg>`;
    heart.style.left = x + 'px'; heart.style.top = y + 'px';
    layer.appendChild(heart);
    const rm = reduced();
    const anim = heart.animate(rm ? [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }] : [
      { transform: 'scale(0) rotate(-12deg)', opacity: 0 },
      { transform: 'scale(1.25) rotate(4deg)', opacity: 1, offset: 0.34 },
      { transform: 'scale(0.94) rotate(0deg)', opacity: 1, offset: 0.6 },
      { transform: 'scale(1.18)', opacity: 0 }
    ], { duration: rm ? 160 : 780, easing: 'cubic-bezier(.22,1.15,.36,1)' });
    anim.onfinish = () => heart.remove();
    if (big && !rm) {
      for (let i = 0; i < 8; i++) {
        const dot = document.createElement('span');
        dot.className = 'burst__dot';
        dot.style.left = x + 'px'; dot.style.top = y + 'px';
        layer.appendChild(dot);
        const a = (Math.PI * 2 * i / 8) + Math.random() * 0.4;
        const dist = 48 + Math.random() * 34;
        dot.animate([
          { transform: 'translate(0,0) scale(1)', opacity: 1 },
          { transform: `translate(${Math.cos(a) * dist}px, ${Math.sin(a) * dist}px) scale(.2)`, opacity: 0 }
        ], { duration: 620, easing: 'cubic-bezier(.2,.8,.2,1)' }).onfinish = () => dot.remove();
      }
    }
  }

  function bindDoubleTap(el, onDouble, onSingle) {
    let down = null, last = null, singleTimer = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    });
    el.addEventListener('pointermove', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) down.moved = true;
    });
    el.addEventListener('pointerup', (e) => {
      if (!down) return;
      const d = down; down = null;
      if (d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12 || performance.now() - d.t > 380) { last = null; return; }
      if (e.target.closest('button')) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const now = performance.now();
      if (last && now - last.t < 340 && Math.hypot(x - last.x, y - last.y) < 44) {
        if (singleTimer) { clearTimeout(singleTimer); singleTimer = null; }
        last = null;
        onDouble(x, y, rect);
      } else {
        last = { x, y, t: now };
        if (onSingle) {
          if (singleTimer) clearTimeout(singleTimer);
          singleTimer = setTimeout(() => { singleTimer = null; if (last && performance.now() - last.t >= 300) { last = null; onSingle(x, y, rect); } }, 300);
        }
      }
    });
    el.addEventListener('pointercancel', () => { down = null; });
  }
  function bindFeed(root) {
    $$('.post__media', root).forEach((media) => {
      const id = media.dataset.postMedia;
      bindDoubleTap(media, (x, y) => {
        const p = postById(id); if (!p) return;
        if (!p.liked) { likePost(id, { fromDouble: true, x, y, host: media }); }
        else { heartBurst(media, x, y, false); haptic('light'); }
      });
    });
  }

  function likePost(id, opts) {
    opts = opts || {};
    const p = postById(id); if (!p) return;
    if (opts.fromDouble) {
      if (!p.liked) { p.liked = true; p.likes += 1; }
    } else {
      p.liked = !p.liked; p.likes += p.liked ? 1 : -1;
    }
    haptic(opts.fromDouble ? 'medium' : 'light');
    syncPostLike(id, true);
    if (opts.fromDouble) {
      const media = opts.host || $(`[data-post-media="${id}"]`);
      if (media) heartBurst(media, opts.x, opts.y, true);
    }
  }
  function syncPostLike(id, pop) {
    const p = postById(id); if (!p) return;
    $$(`[data-act="like-post"][data-post="${id}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(p.liked));
      btn.setAttribute('aria-label', `${p.liked ? 'Unlike' : 'Like'}, ${fmtExact(p.likes)} likes`);
      btn.innerHTML = ico('heart', p.liked ? 'icon--fill' : '') + `<span class="post__count">${fmt(p.likes)}</span>`;
      if (pop) { btn.classList.remove('is-pop'); void btn.offsetWidth; btn.classList.add('is-pop'); }
    });
    const liked = $(`[data-likedby="${id}"]`);
    if (liked) {
      const u = user(p.authorId);
      const first = p.authorId === 'me' ? 'tomas' : ['lena', 'tomas', 'ava'][(p.id.charCodeAt(2) || 0) % 3];
      const handle = p.liked ? 'you' : user(first).handle;
      const strongs = $$('strong', liked);
      if (strongs.length >= 2) { strongs[0].textContent = handle; strongs[1].textContent = fmt(Math.max(0, p.likes - 1)) + ' others'; }
    }
  }
  function toggleSavePost(id) {
    const p = postById(id); if (!p) return;
    p.saved = !p.saved;
    if (!p.saved) p.collection = null;
    haptic('light');
    syncSaveButtons(id, 'post');
    syncSavedCounts();
    if (p.saved) {
      toast('Saved to your collection', { action: 'Undo', onAction: () => { p.saved = false; p.collection = null; syncSaveButtons(id, 'post'); syncSavedCounts(); if (state.currentView === 'saved') renderRoute({ name: 'saved' }); } });
    } else {
      toast('Removed from saved', { action: 'Undo', onAction: () => { p.saved = true; syncSaveButtons(id, 'post'); syncSavedCounts(); } });
      if (state.currentView === 'saved') renderRoute({ name: 'saved' });
    }
  }
  function syncSaveButtons(id, kind) {
    const item = kind === 'post' ? postById(id) : reelById(id);
    if (!item) return;
    const sel = kind === 'post' ? `[data-act="save-post"][data-post="${id}"]` : `[data-act="save-reel"][data-reel="${id}"]`;
    $$(sel).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(item.saved));
      const label = item.saved ? 'Remove from saved' : 'Save';
      btn.setAttribute('aria-label', label); if (btn.title != null) btn.title = label;
      btn.innerHTML = ico('bookmark', item.saved ? 'icon--fill' : '') + (btn.dataset.withCount != null ? `<span class="reel__count">${fmt(item.saved ? 1284 : 1283)}</span>` : '');
    });
  }
  function syncSavedCounts() {
    if (state.currentView === 'home') { const rr = $('#rightrail'); if (rr) rr.innerHTML = rightRailHtml(); }
  }
  function toggleFollow(id, opts) {
    opts = opts || {};
    if (!user(id) || id === 'me') return;
    const was = state.following.has(id);
    if (was) state.following.delete(id); else state.following.add(id);
    storage.set('following', Array.from(state.following));
    haptic(was ? 'light' : 'confirm');
    syncFollow(id);
    if (!opts.silent) {
      const u = user(id);
      if (!was) announce('Following ' + u.name);
      toast(was ? 'Unfollowed @' + u.handle : 'Following @' + u.handle, { action: 'Undo', onAction: () => { if (was) state.following.add(id); else state.following.delete(id); storage.set('following', Array.from(state.following)); syncFollow(id); } });
    }
  }
  function syncFollow(id) {
    const on = isFollowing(id);
    $$(`[data-act="toggle-follow"][data-user="${id}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? 'Following' : 'Follow';
      if (btn.classList.contains('reel__follow-pill')) btn.textContent = on ? 'Following' : 'Follow';
    });
    $$(`[data-act="follow-badge"][data-user="${id}"]`).forEach((btn) => {
      const on2 = isFollowing(id);
      btn.setAttribute('aria-pressed', String(on2));
      btn.setAttribute('aria-label', on2 ? 'Following ' + user(id).name + '. Tap to unfollow' : 'Follow ' + user(id).name);
      const badge = $('.reel__follow-badge', btn); if (badge) badge.innerHTML = ico(on2 ? 'check' : 'plus');
    });
    $$(`[data-act="follow-row"][data-user="${id}"]`).forEach((btn) => { btn.textContent = isFollowing(id) ? 'Following' : 'Follow back'; btn.setAttribute('aria-pressed', String(isFollowing(id))); });
  }

  /* =====================================================================
     Explore (discover grid + search + reels tab)
     ===================================================================== */
  const EXPLORE_CHIPS = ['All', 'Nature', 'Coffee', 'Ceramics', 'Trails', 'Fjord', 'Weekends', 'Cabins', 'Live', 'Film'];
  function exploreItems() {
    const q = state.exploreQuery.trim().toLowerCase();
    const chip = state.exploreChip.toLowerCase();
    const all = [];
    posts.forEach((p) => all.push({ type: 'post', id: p.id, photo: p.media[0], likes: p.likes, comments: p.commentsCount, authorId: p.authorId, tags: p.tags, caption: p.caption, sponsored: p.sponsored, multi: p.media.length > 1 }));
    reels.forEach((r) => all.push({ type: 'reel', id: r.id, photo: r.photo, likes: r.likes, comments: r.commentsCount, authorId: r.authorId, tags: r.tags, caption: r.caption, views: r.views }));
    return all.filter((it) => {
      if (chip !== 'all' && !it.tags.some((t) => t.toLowerCase() === chip)) return false;
      if (!q) return true;
      const u = user(it.authorId);
      const hay = [it.caption, u.name, u.handle, it.tags.join(' ')].join(' ').toLowerCase();
      return q.split(/\s+/).every((w) => hay.includes(w));
    });
  }
  function renderExplore() {
    const v = $('#view');
    v.dataset.view = 'explore';
    v.innerHTML = `<div class="explore">
      <div class="explore__top">
        <div class="explore__searchrow">
          <label class="search">${ico('search', 'icon--20')}<input id="explore-search" type="search" placeholder="Search people, posts, reels" aria-label="Search Explore" value="${esc(state.exploreQuery)}" autocomplete="off" enterkeyhint="search"><button class="icon-btn" type="button" data-act="explore-clear" aria-label="Clear search" ${state.exploreQuery ? '' : 'hidden'}>${ico('close', 'icon--18')}</button></label>
        </div>
        <div class="explore__segrow">
          ${segHtml('explore-tab', [['discover', 'Discover'], ['reels', 'Reels']], state.exploreTab, 'Explore sections')}
          <span class="explore__count" id="explore-count" aria-live="polite"></span>
        </div>
        <div id="explore-chips-wrap">${state.exploreTab === 'discover' ? `<div class="chips explore__chips" role="group" aria-label="Discover topics">${EXPLORE_CHIPS.map((c) => `<button class="chip" type="button" data-act="explore-chip" data-chip="${c}" aria-pressed="${state.exploreChip === c}">${c}</button>`).join('')}</div>` : ''}</div>
      </div>
      <div id="explore-body"></div>
    </div>`;
    renderExploreBody();
    const input = $('#explore-search');
    let debounce = null;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      const val = input.value;
      debounce = setTimeout(() => {
        state.exploreQuery = val;
        const clear = $('[data-act="explore-clear"]', v);
        if (clear) clear.hidden = !val;
        renderExploreBody();
      }, 120);
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; state.exploreQuery = ''; renderExploreBody(); } });
    if (state.focusSearch) { state.focusSearch = false; setTimeout(() => input.focus(), 60); }
  }
  function renderExploreBody() {
    const body = $('#explore-body');
    if (!body) return;
    const count = $('#explore-count');
    const q = state.exploreQuery.trim();
    if (state.exploreTab === 'reels') {
      const list = reels.filter((r) => {
        if (!q) return true;
        const u = user(r.authorId);
        return [r.caption, u.name, u.handle, r.tags.join(' ')].join(' ').toLowerCase().includes(q.toLowerCase());
      });
      if (count) count.textContent = list.length + (list.length === 1 ? ' reel' : ' reels');
      if (!list.length) {
        body.innerHTML = `<div class="empty explore__empty"><span class="empty__art">${ico('reels', 'icon--28')}</span><h2 class="empty__title">No reels match ${q ? '“' + esc(q) + '”' : 'this view'}</h2><p class="empty__body">Try a different title, creator or topic.</p><button class="btn btn--primary" type="button" data-act="explore-reset">Clear search</button></div>`;
        return;
      }
      body.innerHTML = `<div class="reel-cards">${list.map((r) => {
        const u = user(r.authorId);
        return `<button class="reel-card" type="button" data-act="open-tile" data-kind="reel" data-id="${r.id}" aria-label="Reel by ${esc(u.name)}: ${esc(r.caption)}. ${fmt(r.views)} views">
          <span class="reel-card__poster">${imgTag(M[r.photo], { alt: '' })}<span class="reel-card__play">${ico('play', 'icon--fill')}${fmt(r.views)}</span></span>
          <span class="reel-card__title">@${esc(u.handle)}</span>
          <span class="reel-card__sub">${esc(r.audio)}</span>
        </button>`;
      }).join('')}</div>`;
      return;
    }
    const items = exploreItems();
    if (count) count.textContent = items.length + (items.length === 1 ? ' result' : ' results');
    if (!items.length) {
      body.innerHTML = `<div class="empty explore__empty"><span class="empty__art">${ico('search', 'icon--28')}</span><h2 class="empty__title">No results for ${q ? '“' + esc(q) + '”' : 'this topic'}</h2><p class="empty__body">Try a different name, place or topic, or clear the filters.</p><button class="btn btn--primary" type="button" data-act="explore-reset">Clear search and filters</button></div>`;
      return;
    }
    body.innerHTML = `<div class="grid">${items.map((it) => {
      const u = user(it.authorId);
      const badge = it.type === 'reel' ? ico('play', 'icon--fill') : it.multi ? ico('grid') : '';
      const label = it.type === 'reel' ? `Reel by ${u.name}: ${it.caption}. ${fmt(it.views)} views` : `Post by ${u.name}: ${it.caption.slice(0, 60)}. ${fmt(it.likes)} likes`;
      return `<button class="tile" type="button" data-act="open-tile" data-kind="${it.type}" data-id="${it.id}" aria-label="${esc(label)}">
        ${imgTag(M[it.photo], { alt: '' })}
        ${it.sponsored ? '<span class="tile__sponsored">Sponsored</span>' : ''}
        ${badge ? `<span class="tile__badge" aria-hidden="true">${badge}</span>` : ''}
        <span class="tile__overlay" aria-hidden="true"><span class="tile__stat">${ico('heart', 'icon--fill')}${fmt(it.likes)}</span><span class="tile__stat">${ico('comment')}${fmt(it.comments)}</span></span>
      </button>`;
    }).join('')}</div>`;
  }

  /* =====================================================================
     Post detail overlay + lightbox
     ===================================================================== */
  let detailEmbla = null;
  function openPostDetail(postId) {
    const p = postById(postId);
    if (!p) return;
    const u = user(p.authorId);
    const multi = p.media.length > 1;
    const cs = comments[postId] || [];
    const wrap = document.createElement('div');
    wrap.className = 'detail on-dark';
    wrap.innerHTML = `
      <div class="detail__card" role="document">
        <div class="detail__media">
          <button class="icon-btn icon-btn--glass detail__close" type="button" data-act="close-detail" aria-label="Close post">${ico('close')}</button>
          <div class="post__media${multi ? ' is-carousel' : ''}" data-detail-media="${p.id}" style="margin:0;border-radius:0;width:100%" role="group" aria-roledescription="carousel" aria-label="${multi ? 'Photos by ' + esc(u.name) : 'Photo by ' + esc(u.name)}">
            <div class="post__embla"><div class="post__track">${p.media.map((mname, i) => `<div class="post__slide" data-slide="${i}">${imgTag(mname, { eager: i === 0, alt: M[mname].alt })}</div>`).join('')}</div></div>
            ${multi ? `<span class="post__count-pill" data-count aria-live="polite">${(p.mediaIdx || 0) + 1}/${p.media.length}</span>
              <button class="post__nav post__nav--prev" type="button" data-act="detail-prev" data-post="${p.id}" aria-label="Previous photo">${ico('chev-left')}</button>
              <button class="post__nav post__nav--next" type="button" data-act="detail-next" data-post="${p.id}" aria-label="Next photo">${ico('chev-right')}</button>
              <span class="post__dots" aria-hidden="true">${p.media.map((_, i) => `<span class="post__dot${i === (p.mediaIdx || 0) ? ' is-on' : ''}"></span>`).join('')}</span>` : ''}
            <div class="burst" data-burst></div>
          </div>
        </div>
        <div class="detail__panel">
          <div class="detail__head">
            <button class="post__who" type="button" data-act="open-profile" data-user="${p.authorId}">
              ${avatar(p.authorId, '36')}
              <span class="post__meta">
                <span class="post__name-line"><span class="post__name">${esc(u.name)}</span>${p.sponsored ? '<span class="post__sponsored-chip">Sponsored</span>' : ''}</span>
                <span class="post__sub">${esc(p.location || 'Orbit')} · ${esc(p.timeLabel)}</span>
              </span>
            </button>
            <button class="icon-btn" type="button" data-act="post-menu" data-post="${p.id}" aria-label="More options">${ico('more')}</button>
          </div>
          <div class="detail__scroll">
            <div class="post__likedby" data-likedby="${p.id}">
              <span class="avatar-stack" aria-hidden="true">${avatar(p.authorId === 'me' ? 'tomas' : 'lena', '20')}${avatar('ava', '20')}${avatar('noah', '20')}</span>
              <span>Liked by <strong>${p.liked ? 'you' : esc(user(p.authorId === 'me' ? 'tomas' : 'lena').handle)}</strong> and <strong>${fmt(Math.max(0, p.likes - 1))} others</strong></span>
            </div>
            <p class="detail__caption"><strong>${esc(u.handle)}</strong>${esc(p.caption)}</p>
            <div class="comments__list" style="gap:12px;margin-top:4px">
              ${cs.slice(0, 3).map((c) => {
                const cu = user(c.authorId);
                return `<div class="comment">${avatar(cu, '32')}<div class="comment__main"><div class="comment__line"><strong>${esc(cu.handle)}</strong>${esc(c.text)}</div><div class="comment__meta"><span class="comment__time">${esc(c.timeLabel)}</span><button type="button" data-act="like-comment" data-target="${p.id}" data-cid="${c.id}" aria-pressed="${c.liked}">${c.liked ? 'Liked' : 'Like'}${c.likes ? ' · ' + c.likes : ''}</button><button type="button" data-act="open-comments-reply" data-target="${p.id}" data-cid="${c.id}" data-handle="${esc(cu.handle)}">Reply</button></div></div></div>`;
              }).join('')}
            </div>
            <button class="post__comments-link" type="button" data-act="open-comments" data-target="${p.id}">View all ${fmtExact(p.commentsCount)} comments</button>
            <span class="detail__date">${p.sponsored ? 'Sponsored · ' : ''}${esc(p.timeLabel)} ago · ${esc(p.location || 'Orbit')}</span>
          </div>
          <div class="detail__actions">
            <button class="post__act post__act--like" type="button" data-act="like-post" data-post="${p.id}" aria-pressed="${p.liked}" aria-label="${p.liked ? 'Unlike' : 'Like'}, ${fmtExact(p.likes)} likes">${ico('heart', p.liked ? 'icon--fill' : '')}<span class="post__count">${fmt(p.likes)}</span></button>
            <button class="post__act" type="button" data-act="open-comments" data-target="${p.id}" aria-label="Comments, ${fmtExact(p.commentsCount)}">${ico('comment')}<span class="post__count" data-comment-count="${p.id}">${fmt(p.commentsCount)}</span></button>
            <button class="post__act" type="button" data-act="open-share" data-kind="post" data-target="${p.id}" aria-label="Share post">${ico('share')}</button>
            <span class="post__spacer"></span>
            <button class="post__act post__act--save" type="button" data-act="save-post" data-post="${p.id}" aria-pressed="${p.saved}" aria-label="${p.saved ? 'Remove from saved' : 'Save post'}">${ico('bookmark', p.saved ? 'icon--fill' : '')}</button>
          </div>
          ${p.authorId === 'me' ? `<button class="btn btn--secondary btn--sm detail__insights-btn" type="button" data-act="insight-post" data-post="${p.id}">${ico('chart', 'icon--18')} View insights</button>` : ''}
          <form class="comments__form" data-detail-comment-form="${p.id}" style="padding:8px 12px 10px;border-top:1px solid var(--hairline);flex-direction:row;align-items:center">
            ${avatar('me', '28')}
            <input class="input" type="text" placeholder="Add a comment…" aria-label="Add a comment" autocomplete="off" style="min-height:44px;border-radius:999px;flex:1">
            <button class="comments__send" type="submit" aria-label="Post comment" disabled>${ico('share', 'icon--18')}</button>
          </form>
        </div>
      </div>`;
    const entry = pushLayer(wrap, { center: false, dismissible: true, label: 'Post by ' + u.name, onClose: () => { detailEmbla = null; } });
    wrap.addEventListener('click', (e) => { if (e.target === wrap) entry.close(false); });

    // carousel inside detail
    const media = $('[data-detail-media]', wrap);
    const setup = () => {
      const viewport = $('.post__embla', media);
      if (!window.EmblaCarousel || !multi) return;
      detailEmbla = window.EmblaCarousel(viewport, { loop: false, align: 'start', containScroll: 'trimSnaps' });
      let alive = true;
      detailEmbla.on('destroy', () => { alive = false; });
      const total = detailEmbla.scrollSnapList().length;
      const update = () => {
        if (!alive) return;
        let i = 0;
        try { i = detailEmbla.selectedScrollSnap(); } catch (err) { return; }
        if (typeof i !== 'number') return;
        const pill = $('[data-count]', media); if (pill) pill.textContent = (i + 1) + '/' + total;
        $$('.post__dot', media).forEach((d, di) => d.classList.toggle('is-on', di === i));
        const prev = $('.post__nav--prev', media), next = $('.post__nav--next', media);
        if (prev) prev.disabled = i === 0; if (next) next.disabled = i === total - 1;
        p.mediaIdx = i;
      };
      detailEmbla.on('select', update);
      detailEmbla.on('reInit', update);
      update();
    };
    setup();
    if (multi && emblaFromEl) { /* no-op */ }

    // double-tap like; single tap opens lightbox
    bindDoubleTap(media, (x, y) => {
      if (!p.liked) likePost(p.id, { fromDouble: true, x, y, host: media });
      else heartBurst(media, x, y, false);
    }, () => {
      openLightbox(wrap, p);
    });

    // comment form in detail
    const form = $('[data-detail-comment-form]', wrap);
    const input = $('input', form);
    const send = $('.comments__send', form);
    input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim(); if (!text) return;
      addComment(p.id, text, null);
      input.value = ''; send.disabled = true;
      refreshDetailComments(wrap, p);
    });
  }
  function refreshDetailComments(wrap, p) {
    const list = $('.detail__scroll .comments__list', wrap);
    if (!list) return;
    const cs = comments[p.id] || [];
    list.innerHTML = cs.slice(0, 3).map((c) => {
      const cu = user(c.authorId);
      return `<div class="comment">${avatar(cu, '32')}<div class="comment__main"><div class="comment__line"><strong>${esc(cu.handle)}</strong>${esc(c.text)}</div><div class="comment__meta"><span class="comment__time">${esc(c.timeLabel)}</span><button type="button" data-act="like-comment" data-target="${p.id}" data-cid="${c.id}" aria-pressed="${c.liked}">${c.liked ? 'Liked' : 'Like'}${c.likes ? ' · ' + c.likes : ''}</button><button type="button" data-act="open-comments-reply" data-target="${p.id}" data-cid="${c.id}" data-handle="${esc(cu.handle)}">Reply</button></div></div></div>`;
    }).join('');
    const link = $('.detail__scroll .post__comments-link', wrap);
    if (link) link.textContent = `View all ${fmtExact(p.commentsCount)} comments`;
  }
  let emblaFromEl = null;

  function openLightbox(wrap, p) {
    if ($('.detail__lightbox', wrap)) return;
    const u = user(p.authorId);
    let idx = clamp(p.mediaIdx || 0, 0, p.media.length - 1);
    const lb = document.createElement('div');
    lb.className = 'detail__lightbox on-dark';
    lb.innerHTML = `<img alt="" draggable="false"><button class="icon-btn detail__lb-close" type="button" data-lb-close aria-label="Close photo">${ico('close')}</button>
      ${p.media.length > 1 ? `<button class="icon-btn icon-btn--glass" type="button" data-lb-prev aria-label="Previous photo" style="position:absolute;left:8px;top:50%;transform:translateY(-50%)">${ico('chev-left')}</button><button class="icon-btn icon-btn--glass" type="button" data-lb-next aria-label="Next photo" style="position:absolute;right:8px;top:50%;transform:translateY(-50%)">${ico('chev-right')}</button>` : ''}
      <span class="detail__lb-cap"></span>`;
    const img = $('img', lb), cap = $('.detail__lb-cap', lb);
    const paint = () => {
      const m = M[p.media[idx]];
      img.src = m.src; img.alt = m.alt;
      cap.textContent = `Photo ${idx + 1} of ${p.media.length} · ${u.name}: ${p.caption.slice(0, 90)}${p.caption.length > 90 ? '…' : ''} · Double-tap to zoom`;
      zoom = 1; panX = 0; panY = 0; apply();
    };
    let zoom = 1, panX = 0, panY = 0;
    const apply = () => { img.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`; img.style.transition = dragging ? 'none' : 'transform 220ms cubic-bezier(.22,1.15,.36,1)'; };
    const setZoom = (z, cx, cy) => {
      const r = lb.getBoundingClientRect();
      const ox = cx != null ? cx - (r.left + r.width / 2) : 0, oy = cy != null ? cy - (r.top + r.height / 2) : 0;
      const nz = clamp(z, 1, 4);
      if (nz === 1) { panX = 0; panY = 0; } else { panX = clamp(panX - ox * (nz / zoom - 1), -r.width * nz / 2, r.width * nz / 2); panY = clamp(panY - oy * (nz / zoom - 1), -r.height * nz / 2, r.height * nz / 2); }
      zoom = nz; apply();
    };
    let dragging = false, moved = false, sx = 0, sy = 0, spx = 0, spy = 0, lastTap = 0, downT = 0;
    lb.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true; moved = false; sx = e.clientX; sy = e.clientY; spx = panX; spy = panY; downT = performance.now();
      try { lb.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    lb.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.hypot(dx, dy) > 8) moved = true;
      if (zoom > 1) { panX = clamp(spx + dx, -lb.clientWidth * zoom / 2, lb.clientWidth * zoom / 2); panY = clamp(spy + dy, -lb.clientHeight * zoom / 2, lb.clientHeight * zoom / 2); apply(); }
    });
    const up = (e) => {
      if (!dragging) return; dragging = false; apply();
      if (moved) return;
      if (performance.now() - downT > 400) return;
      const now = performance.now();
      if (now - lastTap < 340) { setZoom(zoom > 1.2 ? 1 : 2.5, e.clientX, e.clientY); haptic('light'); lastTap = 0; }
      else lastTap = now;
    };
    lb.addEventListener('pointerup', up);
    lb.addEventListener('pointercancel', () => { dragging = false; apply(); });
    lb.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom - Math.sign(e.deltaY) * 0.4); } }, { passive: false });
    let pinchStart = null;
    lb.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { pinchStart = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), z: zoom }; } }, { passive: true });
    lb.addEventListener('touchmove', (e) => { if (e.touches.length === 2 && pinchStart) { const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); setZoom(pinchStart.z * d / pinchStart.d); e.preventDefault(); } }, { passive: false });
    lb.addEventListener('touchend', () => { pinchStart = null; });
    const close = () => { document.removeEventListener('keydown', onKey, true); lb.remove(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowLeft' && p.media.length > 1) { idx = (idx - 1 + p.media.length) % p.media.length; paint(); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'ArrowRight' && p.media.length > 1) { idx = (idx + 1) % p.media.length; paint(); e.preventDefault(); e.stopPropagation(); }
    };
    document.addEventListener('keydown', onKey, true);
    $('[data-lb-close]', lb).addEventListener('click', close);
    const prev = $('[data-lb-prev]', lb), next = $('[data-lb-next]', lb);
    if (prev) prev.addEventListener('click', () => { idx = (idx - 1 + p.media.length) % p.media.length; paint(); });
    if (next) next.addEventListener('click', () => { idx = (idx + 1) % p.media.length; paint(); });
    paint();
    wrap.appendChild(lb);
    setTimeout(() => { const b = $('[data-lb-close]', lb); if (b) b.focus({ preventScroll: true }); }, 30);
  }

  /* =====================================================================
     Reels: fullscreen vertical snap player
     ===================================================================== */
  let reelsCtl = null;
  function destroyReels() { if (reelsCtl) { reelsCtl.destroy(); reelsCtl = null; } }
  function reelHtml(r, i) {
    const u = user(r.authorId);
    const mine = r.authorId === 'me';
    const following = isFollowing(r.authorId);
    const isFirst = i === 0, isLast = i === reels.length - 1;
    return `<article class="reel" data-reel="${r.id}" data-index="${i}" aria-label="Reel by ${esc(u.name)}">
      <div class="reel__stage on-dark">
        <div class="reel__frame">
          <div class="reel__poster">${imgTag(M[r.photo], { alt: '', eager: i < 2 })}</div>
          <div class="reel__gesture" data-reel-gesture="${r.id}" aria-hidden="true"></div>
          <div class="reel__scrim-top"></div><div class="reel__scrim-bottom"></div>
          <div class="reel__progress" data-reel-progress="${r.id}" role="slider" tabindex="0" aria-label="Reel progress, drag to seek" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="0:00 of ${mmss(r.durMs)}">
            <span class="reel__progress-track"><span class="reel__progress-fill" data-fill></span></span>
            <span class="reel__progress-knob" data-knob></span>
          </div>
          <div class="reel__top">
            <span class="reel__title">Reels</span>
            <div class="reel__top-actions">
              <button class="icon-btn" type="button" data-act="toggle-mute" aria-pressed="${!state.muted}" aria-label="${state.muted ? 'Unmute reels' : 'Mute reels'}" title="${state.muted ? 'Unmute' : 'Mute'}">${ico(state.muted ? 'volume-off' : 'volume-on')}</button>
              <button class="icon-btn" type="button" data-act="reels-search" aria-label="Search reels" title="Search reels">${ico('search')}</button>
              ${unreadBellHtml('icon-btn', 'Activity')}
            </div>
          </div>
          <div class="reel__playglyph" aria-hidden="true">${ico('play', 'icon--fill')}</div>
          <div class="reel__burst" data-burst></div>
          <div class="reel__bottom">
            <div class="reel__handle-row">
              <button class="reel__handle" type="button" data-act="open-profile" data-user="${r.authorId}">@${esc(u.handle)}</button>
              ${mine ? '' : `<button class="reel__follow-pill" type="button" data-act="toggle-follow" data-user="${r.authorId}" aria-pressed="${following}">${following ? 'Following' : 'Follow'}</button>`}
            </div>
            <p class="reel__caption" data-reel-caption="${r.id}"><span class="reel__caption-text">${esc(r.caption)}</span>${r.caption.length > 64 ? ` <button class="reel__caption-more" type="button" data-act="toggle-reel-caption" data-reel="${r.id}" aria-expanded="false">more</button>` : ''}</p>
            <div class="reel__audio">${ico('music')}<span class="reel__marquee"><span class="reel__marquee-inner"><span>${esc(r.audio)}</span><span aria-hidden="true">${esc(r.audio)}</span></span></span></div>
            <button class="reel__openchat" type="button" data-act="reel-openchat" data-reel="${r.id}">${ico('comment')} Open chat</button>
          </div>
        </div>
          <div class="reel__rail">
            ${mine ? `<button class="reel__avatar-btn" type="button" data-act="open-profile" data-user="me" aria-label="Open your profile">${avatar(u, '40')}</button>`
              : `<button class="reel__avatar-btn" type="button" data-act="follow-badge" data-user="${r.authorId}" aria-pressed="${following}" aria-label="${following ? 'Following' : 'Follow'} ${esc(u.name)}">${avatar(u, '40')}<span class="reel__follow-badge" aria-hidden="true">${ico(following ? 'check' : 'plus')}</span></button>`}
            <button class="reel__rail-btn" type="button" data-act="like-reel" data-reel="${r.id}" aria-pressed="${r.liked}" aria-label="${r.liked ? 'Unlike' : 'Like'} reel, ${fmtExact(r.likes)} likes">${ico('heart', r.liked ? 'icon--fill' : '')}<span class="reel__count">${fmt(r.likes)}</span></button>
            <button class="reel__rail-btn" type="button" data-act="open-comments" data-target="${r.id}" aria-label="Comments, ${fmtExact(r.commentsCount)}">${ico('comment')}<span class="reel__count" data-comment-count="${r.id}">${fmt(r.commentsCount)}</span></button>
            <button class="reel__rail-btn" type="button" data-act="open-share" data-kind="reel" data-target="${r.id}" aria-label="Share reel" title="Share">${ico('share')}<span class="reel__count" data-share-count="${r.id}">${fmt(r.shares)}</span></button>
            <button class="reel__rail-btn" type="button" data-act="save-reel" data-reel="${r.id}" aria-pressed="${r.saved}" aria-label="${r.saved ? 'Remove from saved' : 'Save reel'}">${ico('bookmark', r.saved ? 'icon--fill' : '')}<span class="reel__count">${r.saved ? 'Saved' : 'Save'}</span></button>
            <button class="reel__disc" type="button" data-act="toggle-mute" data-audio="${esc(r.audio)}" aria-pressed="${!state.muted}" aria-label="Audio: ${esc(r.audio)}. ${state.muted ? 'Muted' : 'Playing'}. Tap to ${state.muted ? 'unmute' : 'mute'}"><span class="reel__disc-inner"><img src="${M[r.photo].src}" alt="" width="40" height="40"></span></button>
          </div>
      </div>
      <button class="reel__chev reel__chev--prev" type="button" data-act="reel-step" data-dir="-1" aria-label="Previous reel" ${isFirst ? 'disabled' : ''}>${ico('chev-up')}</button>
      <button class="reel__chev reel__chev--next" type="button" data-act="reel-step" data-dir="1" aria-label="Next reel" ${isLast ? 'disabled' : ''}>${ico('chev-down')}</button>
    </article>`;
  }
  function renderReels(initialId) {
    destroyReels();
    const v = $('#view');
    v.dataset.view = 'reels';
    if (!reels.length) {
      v.innerHTML = `<div class="empty" style="padding-top:80px"><span class="empty__art">${ico('reels', 'icon--28')}</span><h2 class="empty__title">No reels yet</h2><p class="empty__body">Record your first reel and it will show up here.</p><button class="btn btn--primary" type="button" data-act="open-recorder">Create a reel</button></div>`;
      return;
    }
    v.innerHTML = `<section class="reels" aria-label="Reels">
      <h1 class="sr-only">Reels</h1>
      <div class="reels__track" id="reels-track">${reels.map(reelHtml).join('')}</div>
    </section>`;
    reelsCtl = setupReels(initialId);
  }
  function setupReels(initialId) {
    const track = $('#reels-track');
    if (!track) return null;
    const items = $$('.reel', track);
    const n = items.length;
    let active = -1, paused = false, pos = 0, raf = 0, lastTs = 0, scrubbing = false, secShown = -1, settleTo = null, scrollRaf = 0;
    const reducedMotion = reduced();
    const pb = { holdTimer: 0, holdPaused: false, wasPlaying: false, down: null, moved: false, lastTap: 0, singleTimer: 0 };

    const curEl = () => items[active];
    const curReel = () => reels[active];

    function renderProgress() {
      const el = curEl(), r = curReel();
      if (!el || !r) return;
      const p = clamp(pos / r.durMs, 0, 1);
      const pr = $('.reel__progress', el);
      if (!pr) return;
      pr.style.setProperty('--p', p.toFixed(4));
      const sec = Math.floor(pos / 1000);
      if (sec !== secShown) {
        secShown = sec;
        pr.setAttribute('aria-valuenow', String(Math.round(p * 100)));
        pr.setAttribute('aria-valuetext', mmss(pos) + ' of ' + mmss(r.durMs));
      }
    }
    function tick(ts) {
      raf = 0;
      const r = curReel();
      if (!r) return;
      const dt = Math.min(120, Math.max(0, ts - lastTs));
      lastTs = ts;
      if (!paused && !scrubbing) {
        pos += dt;
        if (pos >= r.durMs) pos = pos % r.durMs;
        renderProgress();
      }
      if (!paused && !document.hidden) raf = requestAnimationFrame(tick);
    }
    function applyPlayState(forcePlay) {
      const el = curEl();
      if (!el) return;
      if (forcePlay) paused = false;
      const shouldPlay = !paused && !document.hidden;
      el.classList.toggle('is-paused', paused);
      el.classList.toggle('is-playing', shouldPlay);
      el.classList.toggle('is-muted', state.muted);
      el.classList.toggle('is-reduced', reduced());
      if (shouldPlay) {
        if (!raf) { lastTs = performance.now(); raf = requestAnimationFrame(tick); }
      } else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }
    function syncChevrons() {
      items.forEach((el, idx) => {
        const p = $('.reel__chev--prev', el), nx = $('.reel__chev--next', el);
        if (p) p.disabled = idx === 0; if (nx) nx.disabled = idx === n - 1;
      });
    }
    function setActive(i, initial) {
      i = clamp(i, 0, n - 1);
      if (!initial && i === active) return;
      const prevEl = active >= 0 ? items[active] : null;
      if (prevEl) { prevEl.classList.remove('is-active', 'is-playing', 'is-paused'); }
      active = i;
      pos = 0; paused = false; scrubbing = false; secShown = -1; settleTo = null;
      const el = items[active];
      el.classList.add('is-active');
      renderProgress();
      applyPlayState(true);
      const r = reels[active];
      if (r && state.currentView === 'reels') { try { history.replaceState(history.state, '', '#/reels/' + r.id); } catch (e) { /* ignore */ } }
      saveReelPosition(r ? r.id : '');
    }
    function togglePause(force) {
      const next = typeof force === 'boolean' ? force : !paused;
      if (next === paused) return;
      paused = next;
      haptic('light');
      applyPlayState(false);
      announce(paused ? 'Paused' : 'Playing');
    }
    function step(dir) {
      const next = clamp(active + dir, 0, n - 1);
      if (next === active) return;
      haptic('light');
      settleTo = next;
      setActive(next, false);
      track.scrollTo({ top: next * track.clientHeight, behavior: reduced() ? 'auto' : 'smooth' });
      syncChevrons();
    }
    const onScroll = () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        const h = track.clientHeight || 1;
        if (settleTo != null) {
          if (Math.abs(track.scrollTop - settleTo * h) < 4) { const s = settleTo; settleTo = null; if (s !== active) setActive(s, false); }
          return;
        }
        const idx = clamp(Math.round(track.scrollTop / h), 0, n - 1);
        if (idx !== active) setActive(idx, false);
      });
    };
    track.addEventListener('scroll', onScroll, { passive: true });

    items.forEach((el, idx) => {
      const gesture = $('.reel__gesture', el);
      gesture.addEventListener('pointerdown', (e) => {
        if (idx !== active) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        pb.down = { x: e.clientX, y: e.clientY, t: performance.now() };
        pb.moved = false; pb.holdPaused = false;
        clearTimeout(pb.holdTimer);
        pb.holdTimer = setTimeout(() => {
          if (pb.down && !pb.moved) {
            pb.holdPaused = true; pb.wasPlaying = !paused;
            if (!paused) { paused = true; applyPlayState(false); }
            haptic('medium');
          }
        }, 260);
      });
      gesture.addEventListener('pointermove', (e) => {
        if (!pb.down) return;
        if (Math.hypot(e.clientX - pb.down.x, e.clientY - pb.down.y) > 10) { pb.moved = true; clearTimeout(pb.holdTimer); }
      });
      const finish = (e, cancelled) => {
        if (!pb.down) return;
        const d = pb.down; pb.down = null;
        clearTimeout(pb.holdTimer);
        if (pb.holdPaused) { pb.holdPaused = false; if (!cancelled && pb.wasPlaying) togglePause(false); return; }
        if (cancelled || pb.moved) return;
        if (performance.now() - d.t > 520) return;
        const now = performance.now();
        if (now - pb.lastTap < 330) {
          clearTimeout(pb.singleTimer); pb.lastTap = 0;
          likeReel(reels[idx].id, { fromDouble: true, clientX: d.x, clientY: d.y });
          return;
        }
        pb.lastTap = now;
        const myTap = now;
        clearTimeout(pb.singleTimer);
        pb.singleTimer = setTimeout(() => { if (idx === active && pb.lastTap === myTap) togglePause(); }, 240);
      };
      gesture.addEventListener('pointerup', (e) => finish(e, false));
      gesture.addEventListener('pointercancel', (e) => finish(e, true));

      const pr = $('.reel__progress', el);
      let scrub = false;
      const seekFromEvent = (e) => {
        const rect = pr.getBoundingClientRect();
        pos = clamp((e.clientX - rect.left) / rect.width, 0, 1) * reels[idx].durMs;
        renderProgress();
      };
      pr.addEventListener('pointerdown', (e) => {
        if (idx !== active) return;
        scrub = true; scrubbing = true; pr.classList.add('is-scrubbing');
        try { pr.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        seekFromEvent(e); e.stopPropagation();
      });
      pr.addEventListener('pointermove', (e) => { if (scrub) seekFromEvent(e); });
      const endScrub = () => { if (!scrub) return; scrub = false; scrubbing = false; pr.classList.remove('is-scrubbing'); lastTs = performance.now(); };
      pr.addEventListener('pointerup', endScrub);
      pr.addEventListener('pointercancel', endScrub);
      pr.addEventListener('keydown', (e) => {
        if (idx !== active) return;
        const delta = e.key === 'ArrowRight' ? 2000 : e.key === 'ArrowLeft' ? -2000 : 0;
        if (delta) { e.preventDefault(); e.stopPropagation(); pos = clamp(pos + delta, 0, reels[idx].durMs - 60); renderProgress(); announce(mmss(pos)); }
      });
    });

    const onVis = () => { if (document.hidden) { if (raf) { cancelAnimationFrame(raf); raf = 0; } } else { applyPlayState(false); } };
    document.addEventListener('visibilitychange', onVis);

    const start = Math.max(0, reels.findIndex((r) => r.id === initialId));
    requestAnimationFrame(() => {
      track.scrollTop = start * track.clientHeight;
      items.forEach((el) => el.classList.toggle('is-reduced', reduced()));
      setActive(start, true);
      syncChevrons();
    });
    syncMute();

    return {
      togglePause,
      step,
      activeIndex: () => active,
      destroy() {
        if (raf) cancelAnimationFrame(raf);
        if (scrollRaf) cancelAnimationFrame(scrollRaf);
        clearTimeout(pb.holdTimer); clearTimeout(pb.singleTimer);
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }
  function activeReelCtl() { return reelsCtl; }
  function saveReelPosition(id) { try { sessionStorage.setItem('orbit-proto:lastReel', id); } catch (e) { /* ignore */ } }

  function likeReel(id, opts) {
    opts = opts || {};
    const r = reelById(id);
    if (!r) return;
    let likedNow = false;
    if (opts.fromDouble) { if (!r.liked) { r.liked = true; r.likes += 1; likedNow = true; } }
    else { r.liked = !r.liked; r.likes += r.liked ? 1 : -1; likedNow = r.liked; }
    haptic(opts.fromDouble ? 'confirm' : 'light');
    syncReelLike(id, true);
    const el = $(`.reel[data-reel="${id}"]`);
    const host = el ? $('.reel__burst', el) : null;
    if (host) {
      const rect = host.getBoundingClientRect();
      if (opts.fromDouble) {
        const big = likedNow && !state.firstReelLikeCelebrated;
        heartBurst(host, (opts.clientX || rect.left + rect.width / 2) - rect.left, (opts.clientY || rect.top + rect.height / 2) - rect.top, big);
        if (big) { state.firstReelLikeCelebrated = true; announce('Liked. ' + fmtExact(r.likes) + ' likes.'); }
      } else {
        heartBurst(host, rect.width / 2, rect.height / 2, false);
      }
    }
  }
  function syncReelLike(id, pop) {
    const r = reelById(id);
    if (!r) return;
    $$(`[data-act="like-reel"][data-reel="${id}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(r.liked));
      btn.setAttribute('aria-label', `${r.liked ? 'Unlike' : 'Like'} reel, ${fmtExact(r.likes)} likes`);
      btn.innerHTML = ico('heart', r.liked ? 'icon--fill' : '') + `<span class="reel__count">${fmt(r.likes)}</span>`;
      if (pop) { btn.classList.remove('is-pop'); void btn.offsetWidth; btn.classList.add('is-pop'); }
    });
  }
  function toggleSaveReel(id) {
    const r = reelById(id);
    if (!r) return;
    r.saved = !r.saved;
    if (!r.saved) r.collection = null;
    haptic('light');
    syncReelSave(id);
    syncSavedCounts();
    if (r.saved) {
      toast('Saved to your collection', { action: 'Undo', onAction: () => { r.saved = false; r.collection = null; syncReelSave(id); syncSavedCounts(); } });
    } else {
      toast('Removed from saved', { action: 'Undo', onAction: () => { r.saved = true; syncReelSave(id); syncSavedCounts(); } });
      if (state.currentView === 'saved') renderRoute({ name: 'saved' });
    }
  }
  function syncReelSave(id) {
    const r = reelById(id);
    if (!r) return;
    $$(`[data-act="save-reel"][data-reel="${id}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(r.saved));
      btn.setAttribute('aria-label', r.saved ? 'Remove from saved' : 'Save reel');
      btn.innerHTML = ico('bookmark', r.saved ? 'icon--fill' : '') + `<span class="reel__count">${r.saved ? 'Saved' : 'Save'}</span>`;
    });
  }
  function toggleMute() {
    state.muted = !state.muted;
    storage.set('muted', state.muted);
    haptic('light');
    syncMute();
    announce(state.muted ? 'Sound muted' : 'Sound on');
  }
  function syncMute() {
    $$('[data-act="toggle-mute"]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(!state.muted));
      if (btn.classList.contains('reel__disc')) {
        const audio = btn.dataset.audio || 'Reel audio';
        btn.setAttribute('aria-label', `Audio: ${audio}. ${state.muted ? 'Muted' : 'Playing'}. Tap to ${state.muted ? 'unmute' : 'mute'}`);
      } else {
        btn.innerHTML = ico(state.muted ? 'volume-off' : 'volume-on');
        const label = state.muted ? 'Unmute reels' : 'Mute reels';
        btn.setAttribute('aria-label', label); btn.title = state.muted ? 'Unmute' : 'Mute';
      }
    });
    $$('.reel').forEach((el) => { el.classList.toggle('is-muted', state.muted); if (state.currentView !== 'reels') return; });
  }
  function openChatDialog(userId, opts) {
    opts = opts || {};
    const u = user(userId);
    const dlg = openDialog(`<div style="display:flex;align-items:center;gap:10px">${avatar(u, '44')}<div style="min-width:0"><h2 class="dialog__title" style="font-size:var(--fs-title-sm);line-height:24px">Message ${esc(u.name)}</h2><div class="muted" style="font-size:var(--fs-caption)">@${esc(u.handle)} · Replies usually within a day</div></div></div>
      <form class="dialog__form" data-chat-form novalidate>
        ${opts.context ? `<span class="reply-chip"><span>${esc(opts.context)}</span></span>` : ''}
        <label class="sr-only" for="chat-msg-input">Message</label>
        <textarea class="textarea" id="chat-msg-input" rows="3" placeholder="Say hi to ${esc(u.name.split(' ')[0])}…" data-autofocus></textarea>
        <div class="dialog__actions"><button class="btn btn--secondary" type="button" data-close-dialog>Cancel</button><button class="btn btn--primary" type="submit">Send</button></div>
      </form>`, { label: 'Message ' + u.name });
    $('[data-close-dialog]', dlg.el).addEventListener('click', () => dlg.close());
    const form = $('form', dlg.el);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const ta = $('textarea', form);
      if (!ta.value.trim()) { ta.focus(); return; }
      dlg.close();
      haptic('confirm');
      toast('Message sent to @' + u.handle);
    });
  }

  /* =====================================================================
     Saved collection
     ===================================================================== */
  function savedItems() {
    const out = [];
    posts.filter((p) => p.saved).forEach((p) => out.push({ type: 'post', id: p.id, photo: p.media[0], collection: p.collection || 'Uncategorised', multi: p.media.length > 1, likes: p.likes, comments: p.commentsCount, authorId: p.authorId, savedLabel: 'Post' }));
    reels.filter((r) => r.saved).forEach((r) => out.push({ type: 'reel', id: r.id, photo: r.photo, collection: r.collection || 'Uncategorised', likes: r.likes, comments: r.commentsCount, views: r.views, authorId: r.authorId, savedLabel: 'Reel' }));
    return out;
  }
  function tileHtml(it, opts) {
    opts = opts || {};
    const u = user(it.authorId);
    const badge = it.type === 'reel' ? ico('play', 'icon--fill') : it.multi ? ico('grid') : '';
    const label = it.type === 'reel'
      ? `Reel by ${u.name}: ${it.caption || ''}. ${fmt(it.views || 0)} views`
      : `Post by ${u.name}: ${(it.caption || '').slice(0, 60)}. ${fmt(it.likes || 0)} likes`;
    return `<button class="tile" type="button" data-act="open-tile" data-kind="${it.type}" data-id="${it.id}" aria-label="${esc(label)}">
      ${imgTag(M[it.photo], { alt: '' })}
      ${it.sponsored ? '<span class="tile__sponsored">Sponsored</span>' : ''}
      ${badge ? `<span class="tile__badge" aria-hidden="true">${badge}</span>` : ''}
      <span class="tile__overlay" aria-hidden="true"><span class="tile__stat">${ico('heart', 'icon--fill')}${fmt(it.likes || 0)}</span><span class="tile__stat">${ico('comment')}${fmt(it.comments || 0)}</span></span>
    </button>`;
  }
  function renderSaved() {
    const v = $('#view');
    v.dataset.view = 'saved';
    const items = savedItems();
    const col = state.savedCollection;
    const shown = col === 'All' ? items : items.filter((i) => i.collection === col);
    const chips = COLLECTIONS.map((c) => {
      const n = c === 'All' ? items.length : items.filter((i) => i.collection === c).length;
      return `<button class="chip" type="button" data-act="saved-collection" data-collection="${esc(c)}" aria-pressed="${col === c}">${esc(c)}${n ? ` <span class="num" style="opacity:.7">${n}</span>` : ''}</button>`;
    }).join('');
    let body = '';
    if (!items.length) {
      body = `<div class="empty"><span class="empty__art">${ico('bookmark', 'icon--28')}</span><h2 class="empty__title">Nothing saved yet</h2><p class="empty__body">Tap the bookmark on any post or reel and it will wait for you here.</p><button class="btn btn--primary" type="button" data-act="goto-explore">Browse Explore</button></div>`;
    } else if (!shown.length) {
      body = `<div class="empty"><span class="empty__art">${ico('bookmark', 'icon--28')}</span><h2 class="empty__title">Nothing in ${esc(col)} yet</h2><p class="empty__body">Move a saved post or reel here from its menu, or show every save.</p><button class="btn btn--primary" type="button" data-act="saved-collection" data-collection="All">Show all saves</button></div>`;
    } else {
      body = `<div class="grid grid--profile saved__grid">${shown.map((it) => `<div class="tile-wrap">${tileHtml(it)}<button class="tile__remove" type="button" data-act="unsave-item" data-kind="${it.type}" data-id="${it.id}" aria-label="Remove ${it.savedLabel.toLowerCase()} from saved" title="Remove from saved">${ico('bookmark', 'icon--fill icon--18')}</button></div>`).join('')}</div>`;
    }
    v.innerHTML = `<div class="saved">
      <div class="page-head"><div><h1 class="page-title">Saved</h1><p class="page-sub">Posts and reels you kept for later. ${items.length} ${items.length === 1 ? 'item' : 'items'} in ${Math.max(1, new Set(items.map((i) => i.collection).filter((c) => c !== 'Uncategorised')).size)} ${new Set(items.map((i) => i.collection).filter((c) => c !== 'Uncategorised')).size === 1 ? 'collection' : 'collections'}.</p></div></div>
      <div class="chips saved__chips" role="group" aria-label="Collections">${chips}</div>
      ${body}
    </div>`;
  }
  function unsaveItem(kind, id) {
    if (kind === 'post') {
      const p = postById(id); if (!p || !p.saved) return;
      const prevCol = p.collection;
      p.saved = false; p.collection = null;
      syncSaveButtons(id, 'post'); syncSavedCounts();
      if (state.currentView === 'saved') renderSaved();
      toast('Removed from saved', { action: 'Undo', onAction: () => { p.saved = true; p.collection = prevCol; syncSaveButtons(id, 'post'); syncSavedCounts(); if (state.currentView === 'saved') renderSaved(); } });
    } else {
      const r = reelById(id); if (!r || !r.saved) return;
      const prevCol = r.collection;
      r.saved = false; r.collection = null;
      syncReelSave(id); syncSavedCounts();
      if (state.currentView === 'saved') renderSaved();
      toast('Removed from saved', { action: 'Undo', onAction: () => { r.saved = true; r.collection = prevCol; syncReelSave(id); syncSavedCounts(); if (state.currentView === 'saved') renderSaved(); } });
    }
    haptic('light');
  }

  /* =====================================================================
     Activity (notifications)
     ===================================================================== */
  const ACTIVITY_FILTERS = ['All', 'Likes', 'Comments', 'Follows', 'Mentions'];
  function activityMatches(n, filter) {
    if (filter === 'All') return true;
    if (filter === 'Likes') return n.type === 'like';
    if (filter === 'Comments') return n.type === 'comment' || n.type === 'reply';
    if (filter === 'Follows') return n.type === 'follow';
    if (filter === 'Mentions') return n.type === 'mention';
    return true;
  }
  function activityRowHtml(n) {
    const unread = n.unread;
    let leading = '';
    if (n.userId) {
      leading = `<span class="act-row__avatar">${avatar(n.userId, '40')}${unread ? '<span class="act-row__unreaddot" aria-hidden="true"></span>' : ''}</span>`;
    } else {
      leading = `<span class="act-row__icon" aria-hidden="true">${ico(n.type === 'insight' ? 'chart' : 'star')}</span>`;
    }
    const who = n.userId ? `<strong>${esc(user(n.userId).name)}</strong> ` : '';
    let trailing = '';
    if (n.type === 'follow' && n.userId && n.userId !== 'me') {
      trailing = `<span class="act-row__follow">${followBtn(n.userId, 'btn btn--secondary btn--sm')}</span>`;
    } else if (n.type === 'follow') {
      trailing = `<span class="act-row__follow">${followBtn(n.userId, 'btn btn--secondary btn--sm')}</span>`;
    } else if (n.thumb) {
      trailing = `<span class="act-row__thumb"><img src="${M[n.thumb].src}" width="44" height="44" alt="" loading="lazy"></span>`;
    } else if (n.type === 'insight') {
      trailing = `<span class="act-row__unread-label">${unread ? 'New' : 'View'}</span>`;
    }
    return `<div class="act-row${unread ? ' is-unread' : ''}" data-notif="${n.id}">
      <button class="act-row__mainbtn" type="button" data-act="activity-row" data-id="${n.id}" aria-label="${unread ? 'Unread. ' : ''}${n.userId ? esc(user(n.userId).name) + ' ' : ''}${esc(n.text)} ${esc(n.time)} ago">
        ${leading}
        <span class="act-row__text">${who}${esc(n.text)}<span class="act-row__time">${esc(n.time)}${unread ? ' · Unread' : ''}</span></span>
      </button>
      ${trailing}
    </div>`;
  }
  function renderActivity() {
    const v = $('#view');
    v.dataset.view = 'activity';
    const unreadCount = notifications.filter((n) => n.unread).length;
    const list = notifications.filter((n) => activityMatches(n, state.activityFilter));
    const groups = ['Today', 'This week'];
    let body = '';
    if (!list.length) {
      body = `<div class="empty"><span class="empty__art">${ico('bell', 'icon--28')}</span><h2 class="empty__title">No ${state.activityFilter.toLowerCase()} yet</h2><p class="empty__body">When people like, comment or follow, it shows up here.</p><button class="btn btn--primary" type="button" data-act="activity-filter" data-filter="All">Show all activity</button></div>`;
    } else {
      body = groups.map((g) => {
        const rows = list.filter((n) => n.group === g);
        if (!rows.length) return '';
        return `<section class="act-group" aria-label="${esc(g)}"><h2 class="act-group__title">${esc(g)}</h2>${rows.map(activityRowHtml).join('')}</section>`;
      }).join('');
    }
    v.innerHTML = `<div class="activity">
      <div class="activity__head">
        <div><h1 class="page-title">Activity</h1><p class="page-sub">${unreadCount ? unreadCount + ' unread ' + (unreadCount === 1 ? 'update' : 'updates') : 'You are all caught up.'}</p></div>
        <button class="btn btn--text btn--sm" type="button" data-act="activity-read-all" ${unreadCount ? '' : 'disabled'}>Mark all as read</button>
      </div>
      <div class="chips activity__filters" role="group" aria-label="Filter activity">${ACTIVITY_FILTERS.map((f) => `<button class="chip" type="button" data-act="activity-filter" data-filter="${f}" aria-pressed="${state.activityFilter === f}">${f}</button>`).join('')}</div>
      ${body}
    </div>`;
  }
  function refreshUnreadUi() {
    const route = parseHash();
    syncRailBell();
    if (BASE_VIEWS.includes(route.name)) renderTopbar(route);
    if (state.currentView === 'activity') renderActivity();
  }
  function openNotification(id, rowEl) {
    const n = notifications.find((x) => x.id === id);
    if (!n) return;
    if (n.unread) { n.unread = false; refreshUnreadUi(); }
    haptic('light');
    const t = n.target || {};
    if (t.act === 'insight-story') { openStoryInsights(); return; }
    if (t.view === 'post') { openPostDetail(t.id); return; }
    if (t.view === 'reels') { navigate('#/reels/' + t.id); return; }
    if (t.view === 'profile') { navigate('#/u/' + t.handle); return; }
  }
  function syncNotificationsDom() {
    $$('[data-notif]').forEach((row) => {
      const n = notifications.find((x) => x.id === row.dataset.notif);
      if (!n) return;
      row.classList.toggle('is-unread', n.unread);
      const dot = $('.act-row__unreaddot', row); if (dot) dot.remove();
      const btn = $('.act-row__mainbtn', row);
      if (btn) btn.setAttribute('aria-label', (n.unread ? 'Unread. ' : '') + (n.userId ? user(n.userId).name + ' ' : '') + n.text + ' ' + n.time + ' ago');
      const time = $('.act-row__time', row);
      if (time) time.textContent = n.time + (n.unread ? ' · Unread' : '');
    });
  }

  /* =====================================================================
     Profile (own + other), highlights, edit dialog, people lists
     ===================================================================== */
  function findUserByHandle(handle) {
    const h = String(handle || '').toLowerCase();
    return Object.values(USERS).find((u) => u.handle.toLowerCase() === h || u.id === h) || null;
  }
  function profileTiles(userId, tab) {
    if (tab === 'posts') {
      return posts.filter((p) => p.authorId === userId).map((p) => ({ type: 'post', id: p.id, photo: p.media[0], multi: p.media.length > 1, likes: p.likes, comments: p.commentsCount, authorId: p.authorId, caption: p.caption, sponsored: p.sponsored }));
    }
    if (tab === 'reels') {
      return reels.filter((r) => r.authorId === userId).map((r) => ({ type: 'reel', id: r.id, photo: r.photo, views: r.views, likes: r.likes, comments: r.commentsCount, authorId: r.authorId, caption: r.caption }));
    }
    if (tab === 'saved') return savedItems();
    if (tab === 'media') {
      const out = [], seen = new Set();
      posts.filter((p) => p.authorId === userId).forEach((p) => p.media.forEach((m) => { if (!seen.has(m)) { seen.add(m); out.push({ photo: m, caption: p.caption }); } }));
      storyTray.filter((s) => s.userId === userId).forEach((s) => s.items.forEach((it) => { if (it.photo && !seen.has(it.photo)) { seen.add(it.photo); out.push({ photo: it.photo, caption: it.caption || 'Story' }); } }));
      (HIGHLIGHTS[userId] || []).forEach((h) => h.photos.forEach((m) => { if (!seen.has(m)) { seen.add(m); out.push({ photo: m, caption: h.title + ' highlight' }); } }));
      return out;
    }
    return [];
  }
  function renderProfile(handle) {
    const u = findUserByHandle(handle || 'mira') || user('me');
    const isMe = u.id === 'me';
    const v = $('#view');
    v.dataset.view = 'profile';
    if (parseHash().name === 'profile' || state.currentView === 'profile') {
      // keep document view label
    }
    const st = storyFor(u.id);
    const hls = HIGHLIGHTS[u.id] || [];
    const tabs = isMe ? [['posts', 'Posts'], ['reels', 'Reels'], ['saved', 'Saved'], ['media', 'Media']] : [['posts', 'Posts'], ['reels', 'Reels'], ['about', 'About']];
    if (!tabs.some((t) => t[0] === state.profileTab)) state.profileTab = 'posts';
    if (!isMe) state.profileTab = state.profileTab === 'saved' || state.profileTab === 'media' ? 'posts' : state.profileTab;
    const ownPosts = posts.filter((p) => p.authorId === u.id).length;
    const ringMode = st ? 'unseen' : null;
    const avatarBlock = st
      ? `<button class="avatar-btn" type="button" data-act="${st ? 'open-story' : 'open-editor'}" data-user="${u.id}" aria-label="View ${esc(u.name)}'s story">${ring(u, isMe ? 'own' : (hasUnseen(st) ? 'unseen' : 'seen'), null, 'ring--lg')}</button>`
      : `<button class="avatar-btn" type="button" data-act="${isMe ? 'open-editor' : 'message-user'}" data-user="${u.id}" aria-label="${isMe ? 'Add to your story' : 'Message ' + esc(u.name)}"><span class="ring ring--plain">${avatar(u, '88')}</span></button>`;
    const storiesLabel = st ? (isMe ? 'View your story' : `${st.items.length} story ${st.items.length === 1 ? 'item' : 'items'}`) : (isMe ? 'No story yet' : '');
    const hlHtml = (hls.length || isMe) ? `<div class="highlights-wrap">
      <div class="highlights" role="group" aria-label="Story highlights">
        ${isMe ? `<button class="hl hl--new" type="button" data-act="new-highlight"><span class="hl__cover">${ico('plus')}</span><span class="hl__label">New</span></button>` : ''}
        ${hls.map((h) => `<button class="hl" type="button" data-act="open-highlight" data-user="${u.id}" data-hl="${h.id}" aria-label="${esc(h.title)} highlight, ${h.photos.length} photos"><span class="hl__cover"><span class="hl__img"><img src="${M[h.photos[0]].src}" width="64" height="64" alt="" loading="lazy"></span></span><span class="hl__label">${esc(h.title)}</span></button>`).join('')}
      </div>
    </div>` : '';
    let gridHtml = '';
    if (state.profileTab === 'about') {
      gridHtml = `<div class="profile__about">
        <div class="about-row"><span class="about-row__icon">${ico('text', 'icon--20')}</span><div class="about-row__meta"><span class="about-row__title">Bio</span><span class="about-row__sub">${esc(u.bio)}</span></div></div>
        <div class="about-row"><span class="about-row__icon">${ico('location', 'icon--20')}</span><div class="about-row__meta"><span class="about-row__title">${esc(u.location || 'Somewhere north')}</span><span class="about-row__sub">From the profile</span></div></div>
        <div class="about-row"><span class="about-row__icon">${ico('star', 'icon--20')}</span><div class="about-row__meta"><span class="about-row__title">Joined ${esc(u.joined || '2023')}</span><span class="about-row__sub">${fmtExact(u.followers)} followers · ${fmtExact(u.following)} following</span></div></div>
        <button class="btn btn--primary btn--block" type="button" data-act="message-user" data-user="${u.id}">${ico('comment', 'icon--20')} Message ${esc(u.name.split(' ')[0])}</button>
      </div>`;
    } else {
      const tiles = profileTiles(u.id, state.profileTab);
      if (!tiles.length) {
        if (state.profileTab === 'posts') gridHtml = `<div class="empty"><span class="empty__art">${ico('image', 'icon--28')}</span><h2 class="empty__title">No posts yet</h2><p class="empty__body">${isMe ? 'Share a photo and it will show up on your profile.' : esc(u.name.split(' ')[0]) + ' has not posted a photo yet.'}</p>${isMe ? '<button class="btn btn--primary" type="button" data-act="open-create-post">Share your first post</button>' : ''}</div>`;
        else if (state.profileTab === 'reels') gridHtml = `<div class="empty"><span class="empty__art">${ico('reels', 'icon--28')}</span><h2 class="empty__title">No reels yet</h2><p class="empty__body">${isMe ? 'Record a short reel and it will live here.' : esc(u.name.split(' ')[0]) + ' has not posted a reel yet.'}</p>${isMe ? '<button class="btn btn--primary" type="button" data-act="open-recorder">Create a reel</button>' : ''}</div>`;
        else if (state.profileTab === 'saved') gridHtml = `<div class="empty"><span class="empty__art">${ico('bookmark', 'icon--28')}</span><h2 class="empty__title">Nothing saved yet</h2><p class="empty__body">Tap the bookmark on any post or reel and it will wait for you here.</p><button class="btn btn--primary" type="button" data-act="goto-explore">Browse Explore</button></div>`;
        else gridHtml = `<div class="empty"><span class="empty__art">${ico('camera', 'icon--28')}</span><h2 class="empty__title">No media yet</h2><p class="empty__body">Photos from your posts, stories and highlights appear here.</p></div>`;
      } else if (state.profileTab === 'media') {
        gridHtml = `<div class="grid grid--profile">${tiles.map((t) => `<button class="tile" type="button" data-act="open-photo" data-photo="${t.photo}" aria-label="Open photo: ${esc(t.caption)}">${imgTag(M[t.photo], { alt: '' })}</button>`).join('')}</div>`;
      } else {
        gridHtml = `<div class="grid grid--profile">${tiles.map((t) => tileHtml(t)).join('')}</div>`;
      }
    }
    v.innerHTML = `<div class="profile">
      <header class="profile__head">
        <div class="profile__idrow">
          <div class="profile__avatar-wrap">${avatarBlock}</div>
          <div class="profile__idmeta">
            <div class="profile__handle-row"><h1 class="profile__name">${esc(u.name)}</h1>${u.brand ? '<span class="profile__badge">Business</span>' : ''}${isMe ? '<span class="profile__badge">You</span>' : ''}</div>
            <span class="profile__handle">@${esc(u.handle)}${u.online && !isMe ? ' · Active now' : ''}</span>
            ${storiesLabel ? `<button class="btn btn--text btn--sm profile__storybtn" type="button" data-act="${st ? 'open-story' : 'open-editor'}" data-user="${u.id}" style="padding:0;min-height:32px;align-self:flex-start">${storiesLabel}</button>` : ''}
          </div>
        </div>
        <p class="profile__bio">${esc(u.bio)}</p>
        <div class="stats">
          <button class="stat" type="button" data-act="open-people" data-kind="posts" data-user="${u.id}" aria-label="${ownPosts} posts"><span class="stat__value num">${ownPosts}</span><span class="stat__label">Posts</span></button>
          <button class="stat" type="button" data-act="open-people" data-kind="followers" data-user="${u.id}" aria-label="${fmtExact(u.followers)} followers"><span class="stat__value num">${fmt(u.followers)}</span><span class="stat__label">Followers</span></button>
          <button class="stat" type="button" data-act="open-people" data-kind="following" data-user="${u.id}" aria-label="${fmtExact(u.following)} following"><span class="stat__value num">${fmt(u.following)}</span><span class="stat__label">Following</span></button>
        </div>
        <div class="profile__actions">
          ${isMe ? `<button class="btn btn--secondary" type="button" data-act="edit-profile">Edit profile</button><button class="btn btn--secondary" type="button" data-act="share-profile">Share profile</button>`
            : `<button class="btn btn--primary" type="button" data-act="message-user" data-user="${u.id}">Message</button>${followBtn(u.id, 'btn btn--secondary')}`}
        </div>
      </header>
      ${hlHtml}
      <div class="profile__tabs">${segHtml('profile-tab', tabs, state.profileTab, 'Profile sections')}</div>
      <div class="profile__grid-wrap" id="profile-grid">${gridHtml}</div>
    </div>`;
  }
  function switchProfileTab(tab) {
    state.profileTab = tab;
    updateSeg('profile-tab', tab);
    const route = parseHash();
    const handle = route.handle || 'mira';
    const wrap = $('#profile-grid');
    if (!wrap) return;
    // re-render profile body in place (keeps scroll position)
    const scrollY = window.scrollY;
    renderProfile(handle);
    jumpTo(scrollY);
  }
  function openPeopleList(kind, userId) {
    const u = user(userId) || user('me');
    if (kind === 'posts') {
      const list = posts.filter((p) => p.authorId === u.id);
      const rows = list.length ? list.map((p) => `<button class="person-row" type="button" data-act="open-tile" data-kind="post" data-id="${p.id}"><span class="act-row__thumb" style="width:44px;height:44px"><img src="${M[p.media[0]].src}" width="44" height="44" alt=""></span><span class="person-row__meta"><span class="person-row__name" style="white-space:normal;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden">${esc(p.caption)}</span><span class="person-row__sub">${fmt(p.likes)} likes · ${p.media.length} ${p.media.length === 1 ? 'photo' : 'photos'} · ${esc(p.timeLabel)}</span></span></button>`).join('') : `<div class="comments__empty"><strong>No posts yet</strong>Nothing to list here for now.</div>`;
      const sh = openSheet(`<div class="sheet__head"><h2 class="sheet__title">Posts</h2><button class="icon-btn" type="button" data-close-layer aria-label="Close">${ico('close')}</button><span class="sheet__sub">${list.length}</span></div><div class="sheet__body sheet__body--flush"><div class="people-list">${rows}</div></div>`, { label: 'Posts' });
      bindCloseLayer(sh.el);
      return;
    }
    let ids;
    if (kind === 'followers') ids = u.id === 'me' ? ['lena', 'tomas', 'ava', 'noah', 'kai', 'iris'] : ['lena', 'ava', 'noah', 'iris', 'kai'];
    else ids = u.id === 'me' ? ['tomas', 'lena', 'ava', 'noah', 'kai', 'iris'] : ['tomas', 'lena', 'david', 'ava'];
    const rows = ids.map((id) => {
      const p = user(id);
      return `<div class="person-row"><button class="avatar-btn" type="button" data-act="open-profile" data-user="${id}" aria-label="Open ${esc(p.name)}'s profile">${avatar(p, '44')}</button><button class="person-row__meta" type="button" data-act="open-profile" data-user="${id}" style="text-align:left;color:inherit;background:none;border:0;padding:0"><span class="person-row__name">${esc(p.name)}</span><span class="person-row__sub">@${esc(p.handle)} · ${p.online ? 'Active now' : 'Offline'}</span></button>${p.id === 'me' ? '' : followBtn(id, 'btn btn--secondary btn--sm')}</div>`;
    }).join('');
    const title = kind === 'followers' ? 'Followers' : 'Following';
    const sh = openSheet(`<div class="sheet__head"><h2 class="sheet__title">${title}</h2><button class="icon-btn" type="button" data-close-layer aria-label="Close">${ico('close')}</button></div><div class="sheet__body sheet__body--flush"><div class="people-list">${rows}</div></div>`, { label: title, tall: true });
    bindCloseLayer(sh.el);
  }
  function bindCloseLayer(root) {
    const b = $('[data-close-layer]', root);
    if (b) b.addEventListener('click', () => { const layer = layers[layers.length - 1]; if (layer) layer.close(false); });
  }
  function openEditProfile() {
    const meU = user('me');
    let tone = meU.tone;
    const swatches = [1, 2, 3, 4, 5, 6].map((t) => `<button class="swatch${t === tone ? ' is-on' : ''}" type="button" data-tone="${t}" style="background:var(--tone-${t})" aria-label="Avatar colour ${t}" aria-pressed="${t === tone}"></button>`).join('');
    const dlg = openDialog(`<h2 class="dialog__title">Edit profile</h2>
      <form class="dialog__form" novalidate>
        <div class="field"><label class="field__label" for="ep-name">Name</label><input class="input" id="ep-name" type="text" value="${esc(meU.name)}" maxlength="40" autocomplete="name" data-autofocus><span class="field__error" data-err="name" hidden></span></div>
        <div class="field"><label class="field__label" for="ep-handle">Handle</label><input class="input" id="ep-handle" type="text" value="${esc(meU.handle)}" maxlength="24" autocomplete="username" inputmode="text"><span class="field__error" data-err="handle" hidden></span></div>
        <div class="field"><label class="field__label" for="ep-bio">Bio</label><textarea class="textarea" id="ep-bio" maxlength="120" rows="3">${esc(meU.bio)}</textarea><span class="field__hint"><span data-bio-count>${meU.bio.length}</span>/120 characters</span></div>
        <div class="field"><span class="field__label">Avatar colour</span><div class="swatches" role="group" aria-label="Avatar colour">${swatches}</div></div>
        <div class="dialog__actions"><button class="btn btn--secondary" type="button" data-cancel>Cancel</button><button class="btn btn--primary" type="submit">Save changes</button></div>
      </form>`, { label: 'Edit profile' });
    const el = dlg.el;
    $$('.swatch', el).forEach((s) => s.addEventListener('click', () => {
      tone = Number(s.dataset.tone);
      $$('.swatch', el).forEach((x) => { const on = x === s; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
    }));
    const bio = $('#ep-bio', el), count = $('[data-bio-count]', el);
    bio.addEventListener('input', () => { count.textContent = String(bio.value.length); });
    $('[data-cancel]', el).addEventListener('click', () => dlg.close());
    $('form', el).addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#ep-name', el).value.trim(), handle = $('#ep-handle', el).value.trim().replace(/^@+/, '').toLowerCase();
      let ok = true;
      const setErr = (key, msg) => { const s = $(`[data-err="${key}"]`, el); const inp = key === 'name' ? $('#ep-name', el) : $('#ep-handle', el); s.textContent = msg || ''; s.hidden = !msg; inp.style.borderColor = msg ? 'var(--danger)' : ''; inp.setAttribute('aria-invalid', msg ? 'true' : 'false'); if (msg) ok = false; };
      if (name.length < 2) setErr('name', 'Enter a name with at least 2 characters.'); else setErr('name', '');
      if (!/^[a-z0-9._]{2,24}$/.test(handle)) setErr('handle', 'Use 2 to 24 letters, numbers, dots or underscores.'); else setErr('handle', '');
      if (!ok) return;
      meU.name = name; meU.handle = handle; meU.bio = bio.value.trim(); meU.tone = tone; meU.initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      dlg.close();
      initDockYou();
      const route = parseHash();
      if (state.currentView === 'profile') renderProfile(route.handle || 'mira');
      if (state.currentView === 'home') { renderTopbar(route); renderRightrail(route); }
      haptic('confirm');
      toast('Profile updated');
    });
  }
  function openNewHighlight() {
    const picked = [];
    const photos = ['fjord', 'lake', 'valley', 'road', 'cafe', 'latte', 'pourover', 'lighthouse', 'golden', 'paddle', 'falls', 'concert'];
    const thumbs = photos.map((p) => `<button class="thumb" type="button" data-photo="${p}" aria-pressed="false" aria-label="Choose ${esc(M[p].alt)}">${imgTag(M[p], { alt: '' })}</button>`).join('');
    const dlg = openDialog(`<h2 class="dialog__title">New highlight</h2>
      <form class="dialog__form" novalidate>
        <div class="field"><label class="field__label" for="nh-name">Highlight name</label><input class="input" id="nh-name" type="text" placeholder="e.g. Summer nights" maxlength="16" data-autofocus><span class="field__hint">Shown under the cover circle on your profile. Pick up to 6 photos.</span><span class="field__error" data-err="nh" hidden></span></div>
        <div class="thumb-row" style="flex-wrap:wrap;overflow:visible" role="group" aria-label="Choose photos">${thumbs}</div>
        <div class="dialog__actions"><button class="btn btn--secondary" type="button" data-cancel>Cancel</button><button class="btn btn--primary" type="submit">Create highlight</button></div>
      </form>`, { label: 'New highlight', wide: true });
    const el = dlg.el;
    $$('.thumb', el).forEach((t) => t.addEventListener('click', () => {
      const p = t.dataset.photo, i = picked.indexOf(p);
      if (i >= 0) picked.splice(i, 1);
      else if (picked.length < 6) picked.push(p);
      else { toast('A highlight can hold up to 6 photos.'); return; }
      t.classList.toggle('is-on', picked.includes(p)); t.setAttribute('aria-pressed', String(picked.includes(p)));
      const err = $('[data-err="nh"]', el); err.hidden = true;
    }));
    $('[data-cancel]', el).addEventListener('click', () => dlg.close());
    $('form', el).addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#nh-name', el).value.trim();
      const err = $('[data-err="nh"]', el);
      if (!name) { err.textContent = 'Give the highlight a short name.'; err.hidden = false; $('#nh-name', el).focus(); return; }
      if (!picked.length) { err.textContent = 'Pick at least one photo for the cover.'; err.hidden = false; return; }
      const hl = { id: uid('hl'), title: name, photos: picked.slice(), caption: name };
      if (!HIGHLIGHTS.me) HIGHLIGHTS.me = [];
      HIGHLIGHTS.me.push(hl);
      dlg.close();
      haptic('confirm');
      if (state.currentView === 'profile') renderProfile('mira');
      toast('Highlight "' + name + '" added');
    });
  }
  function openPhotoLightbox(photoKey, caption) {
    const m = M[photoKey];
    if (!m) return;
    const wrap = document.createElement('div');
    wrap.className = 'photo-lb on-dark';
    wrap.innerHTML = `<img src="${m.src}" alt="${esc(m.alt)}" width="${m.w}" height="${m.h}">
      <button class="icon-btn icon-btn--glass" type="button" data-photo-close aria-label="Close photo" style="position:absolute;top:12px;right:12px">${ico('close')}</button>
      <p class="photo-lb__cap">${esc(caption || m.alt)}</p>`;
    const entry = pushLayer(wrap, { center: false, dismissible: true, label: 'Photo viewer' });
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-photo-close]')) entry.close(false); });
  }
  function shareProfile() {
    const link = 'https://orbit.example/@' + me().handle;
    const done = () => toast('Profile link copied');
    const fallback = () => toast('Demo profile link: orbit.example/@' + me().handle);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, fallback);
    else fallback();
  }

  /* =====================================================================
     Comments sheet (posts & reels)
     ===================================================================== */
  let commentSheet = null; // {el, entry, targetId, replyTo}
  function targetOf(id) { return postById(id) || reelById(id); }
  function commentsListHtml(targetId) {
    const list = comments[targetId] || [];
    if (!list.length) return `<div class="comments__empty"><strong>No comments yet</strong>Be the first to say something kind.</div>`;
    return list.map((c) => {
      const cu = user(c.authorId);
      const replies = (c.replies || []).map((r) => {
        const ru = user(r.authorId);
        return `<div class="comment" data-cid="${r.id}">
          ${avatar(ru, '28')}
          <div class="comment__main">
            <div class="comment__line"><strong>${esc(ru.handle)}</strong>${esc(r.text)}</div>
            <div class="comment__meta"><span class="comment__time">${esc(r.timeLabel)}</span></div>
          </div>
          <button class="comment__like" type="button" data-act="like-comment" data-target="${targetId}" data-cid="${r.id}" data-parent="${c.id}" aria-pressed="${r.liked}" aria-label="${r.liked ? 'Unlike' : 'Like'} reply by ${esc(ru.handle)}">${ico('heart', r.liked ? 'icon--fill' : '')}<span class="comment__like-count">${r.likes || ''}</span></button>
        </div>`;
      }).join('');
      return `<div class="comment" data-cid="${c.id}">
        ${avatar(cu, '32')}
        <div class="comment__main">
          <div class="comment__line"><strong>${esc(cu.handle)}</strong>${esc(c.text)}</div>
          <div class="comment__meta">
            <span class="comment__time">${esc(c.timeLabel)}</span>
            <button type="button" data-act="reply-comment" data-target="${targetId}" data-cid="${c.id}" data-handle="${esc(cu.handle)}">Reply</button>
          </div>
          ${replies ? `<div class="comment__replies">${replies}</div>` : ''}
        </div>
        <button class="comment__like" type="button" data-act="like-comment" data-target="${targetId}" data-cid="${c.id}" aria-pressed="${c.liked}" aria-label="${c.liked ? 'Unlike' : 'Like'} comment by ${esc(cu.handle)}">${ico('heart', c.liked ? 'icon--fill' : '')}<span class="comment__like-count">${c.likes || ''}</span></button>
      </div>`;
    }).join('');
  }
  function commentsSheetHtml(targetId) {
    const t = targetOf(targetId);
    const title = postById(targetId) ? 'Comments' : 'Comments';
    return `<div class="sheet__head">
        <div><h2 class="sheet__title">${title}</h2><span class="sheet__sub" data-comment-total>${fmtExact(t ? t.commentsCount : 0)} comments</span></div>
        <button class="icon-btn" type="button" data-close-layer aria-label="Close comments" title="Close">${ico('close')}</button>
      </div>
      <div class="sheet__body" id="comments-body"><div class="comments__list" data-comments-list>${commentsListHtml(targetId)}</div></div>
      <div class="sheet__foot" style="flex-direction:column;align-items:stretch;gap:8px">
        <div class="reply-chip" data-reply-chip hidden><strong></strong><span></span><button type="button" data-reply-cancel aria-label="Cancel reply">${ico('close')}</button></div>
        <form class="comments__inputrow" data-comment-form novalidate>
          ${avatar('me', '32')}
          <label class="sr-only" for="comment-input">Add a comment</label>
          <input class="input" id="comment-input" type="text" placeholder="Add a comment…" autocomplete="off" enterkeyhint="send">
          <button class="comments__send" type="submit" aria-label="Post comment" disabled>${ico('share', 'icon--18')}</button>
        </form>
      </div>`;
  }
  function openComments(targetId, opts) {
    opts = opts || {};
    if (!targetOf(targetId)) return;
    const isReel = !!reelById(targetId);
    const sh = openSheet(commentsSheetHtml(targetId), { label: 'Comments', tall: true, drawer: isReel, onClose: () => { commentSheet = null; } });
    commentSheet = { el: sh.el, entry: sh.entry, targetId, replyTo: null };
    const el = sh.el;
    $('[data-close-layer]', el).addEventListener('click', () => sh.close());
    const input = $('#comment-input', el), send = $('.comments__send', el), form = $('[data-comment-form]', el);
    input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      addComment(targetId, text, commentSheet && commentSheet.replyTo ? commentSheet.replyTo : null);
      input.value = '';
      send.disabled = true;
      setReplyChip(null);
      renderCommentsList();
      input.focus();
    });
    $('[data-reply-cancel]', el).addEventListener('click', () => { setReplyChip(null); input.focus(); });
    if (opts.replyTo) setReplyChip(opts.replyTo);
    if (opts.focus !== false) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 80);
  }
  function setReplyChip(handle) {
    if (!commentSheet) return;
    commentSheet.replyTo = handle ? (commentSheet.replyTo || {}) : null;
    const chip = $('[data-reply-chip]', commentSheet.el);
    const input = $('#comment-input', commentSheet.el);
    if (!chip) return;
    if (!handle) { chip.hidden = true; commentSheet.replyTo = null; input.placeholder = 'Add a comment…'; return; }
    if (typeof handle === 'object') { commentSheet.replyTo = handle; } else {
      commentSheet.replyTo = { cid: handle.cid, parent: handle.parent, handle: handle.handle };
    }
    const r = commentSheet.replyTo;
    chip.hidden = false;
    $('strong', chip).textContent = 'Replying to @' + r.handle;
    $('span', chip).textContent = '';
    input.placeholder = 'Reply to @' + r.handle + '…';
  }
  function renderCommentsList(focusCid) {
    if (!commentSheet) return;
    const listEl = $('[data-comments-list]', commentSheet.el);
    if (listEl) listEl.innerHTML = commentsListHtml(commentSheet.targetId);
    const t = targetOf(commentSheet.targetId);
    const total = $('[data-comment-total]', commentSheet.el);
    if (total && t) total.textContent = fmtExact(t.commentsCount) + ' comments';
    if (focusCid) { const b = $(`[data-cid="${focusCid}"] .comment__like`, commentSheet.el); if (b) b.focus({ preventScroll: true }); }
  }
  function addComment(targetId, text, replyTo) {
    const list = comments[targetId] || (comments[targetId] = []);
    const c = { id: uid('c'), authorId: 'me', text: text, timeLabel: 'now', likes: 0, liked: false, replies: [] };
    if (replyTo && replyTo.parent) {
      const parent = list.find((x) => x.id === replyTo.parent);
      if (parent) { parent.replies = parent.replies || []; parent.replies.unshift(c); } else list.unshift(c);
    } else if (replyTo && replyTo.cid) {
      const parent = list.find((x) => x.id === replyTo.cid);
      if (parent) { parent.replies = parent.replies || []; parent.replies.unshift(c); } else list.unshift(c);
    } else list.unshift(c);
    const t = targetOf(targetId);
    if (t) t.commentsCount = (t.commentsCount || 0) + 1;
    haptic('confirm');
    syncCommentCounts(targetId);
    const detailLayer = $('.detail');
    if (detailLayer) { const post = postById(targetId); if (post) refreshDetailComments(detailLayer, post); }
    return c;
  }
  function findComment(targetId, cid, parentId) {
    const list = comments[targetId] || [];
    if (parentId) {
      const parent = list.find((x) => x.id === parentId);
      if (parent && parent.replies) return parent.replies.find((r) => r.id === cid) || null;
    }
    for (const c of list) {
      if (c.id === cid) return c;
      if (c.replies) { const r = c.replies.find((x) => x.id === cid); if (r) return r; }
    }
    return null;
  }
  function likeComment(targetId, cid, parentId) {
    const c = findComment(targetId, cid, parentId);
    if (!c) return;
    c.liked = !c.liked; c.likes = Math.max(0, (c.likes || 0) + (c.liked ? 1 : -1));
    haptic('light');
    renderCommentsList(cid);
    const d = $('.detail .detail__scroll .comments__list');
    if (d) {
      const list = $$('.detail__lightbox').length; // no-op guard
      const scroll = d.parentElement;
      const top = scroll ? scroll.scrollTop : 0;
      // refresh detail preview comments without touching the lightbox
      const layer = d.closest('.detail');
      if (layer) {
        refreshDetailComments(layer, postById(targetId));
        if (scroll) scroll.scrollTop = top;
      }
    }
  }
  function syncCommentCounts(targetId) {
    const t = targetOf(targetId);
    if (!t) return;
    $$(`[data-comment-count="${targetId}"]`).forEach((el) => { el.textContent = fmt(t.commentsCount); });
    $$(`[data-act="open-comments"][data-target="${targetId}"]`).forEach((btn) => {
      btn.setAttribute('aria-label', 'Comments, ' + fmtExact(t.commentsCount));
      if (btn.classList.contains('post__act') || btn.classList.contains('reel__rail-btn')) {
        const cnt = $('.post__count, .reel__count', btn);
        if (cnt) cnt.textContent = fmt(t.commentsCount);
      }
    });
    $$(`[data-post="${targetId}"] .post__comments-link`).forEach((b) => { b.textContent = `View all ${fmtExact(t.commentsCount)} comments`; });
    const detailLink = $(`.detail .post__comments-link[data-act="open-comments"][data-target="${targetId}"]`);
    if (detailLink) detailLink.textContent = `View all ${fmtExact(t.commentsCount)} comments`;
  }

  /* =====================================================================
     Share / send sheet
     ===================================================================== */
  function copyLink(text, okMsg) {
    const fallback = () => toast('Demo link: orbit.example/' + text);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText('https://orbit.example/' + text).then(() => toast(okMsg || 'Link copied'), fallback);
    else fallback();
  }
  function openShareSheet(kind, id) {
    const item = kind === 'post' ? postById(id) : reelById(id);
    if (!item) return;
    const selected = new Set();
    const people = ['tomas', 'lena', 'ava', 'david', 'noah', 'kai', 'iris'];
    const rows = people.map((pid) => {
      const p = user(pid);
      return `<button class="person-row" type="button" data-share-person="${pid}" aria-pressed="false">
        ${avatar(p, '44')}
        <span class="person-row__meta"><span class="person-row__name">${esc(p.name)}</span><span class="person-row__sub">@${esc(p.handle)}${p.online ? ' · Active now' : ''}</span></span>
        <span class="person-row__check" aria-hidden="true">${ico('check')}</span>
      </button>`;
    }).join('');
    const sh = openSheet(`<div class="sheet__head"><h2 class="sheet__title">Share ${kind}</h2><button class="icon-btn" type="button" data-close-layer aria-label="Close" title="Close">${ico('close')}</button></div>
      <div class="sheet__body" style="padding-top:8px">
        <div class="share-quick">
          <button class="share-quick__item" type="button" data-share-quick="copy"><span class="share-quick__tile">${ico('link')}</span><span class="share-quick__label">Copy link</span></button>
          <button class="share-quick__item" type="button" data-share-quick="story"><span class="share-quick__tile">${ico('plus')}</span><span class="share-quick__label">Add to story</span></button>
          <button class="share-quick__item" type="button" data-share-quick="chat"><span class="share-quick__tile">${ico('send')}</span><span class="share-quick__label">Open chat</span></button>
        </div>
        <p class="tool-pane__label" style="margin:14px 0 4px">Send to</p>
        <div class="people-list" style="padding:0;margin-inline:-8px">${rows}</div>
      </div>
      <div class="sheet__foot"><button class="btn btn--primary btn--block" type="button" data-share-send disabled>Send</button></div>`, { label: 'Share ' + kind, tall: true });
    const el = sh.el;
    const send = $('[data-share-send]', el);
    $('[data-close-layer]', el).addEventListener('click', () => sh.close());
    $$('[data-share-person]', el).forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.sharePerson;
        if (selected.has(pid)) selected.delete(pid); else selected.add(pid);
        btn.setAttribute('aria-pressed', String(selected.has(pid)));
        send.disabled = !selected.size;
        send.textContent = selected.size ? `Send to ${selected.size} ${selected.size === 1 ? 'person' : 'people'}` : 'Send';
        haptic('light');
      });
    });
    send.addEventListener('click', () => {
      if (!selected.size) return;
      const names = Array.from(selected).map((pid) => user(pid).name.split(' ')[0]);
      const label = names.length === 1 ? names[0] : names.length === 2 ? names[0] + ' and ' + names[1] : names[0] + ' and ' + (names.length - 1) + ' others';
      if (reelById(id)) { const r = reelById(id); r.shares += 1; $$(`[data-share-count="${id}"]`).forEach((s) => { s.textContent = fmt(r.shares); }); }
      sh.close();
      haptic('confirm');
      toast('Sent to ' + label);
    });
    $$('[data-share-quick]', el).forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.shareQuick;
        if (q === 'copy') { copyLink(kind + '/' + id, 'Link copied'); sh.close(); }
        else if (q === 'chat') { sh.close(); setTimeout(() => openChatDialog('me' === item.authorId ? 'tomas' : item.authorId, { context: 'Shared a ' + kind + ': ' + (item.caption || '').slice(0, 48) }), 60); }
        else if (q === 'story') { const ph = item.photo || item.media[0]; sh.close(); setTimeout(() => openEditor({ presetPhoto: ph }), 60); }
      });
    });
    return sh;
  }

  /* =====================================================================
     Insights (story / post / reel mock analytics)
     ===================================================================== */
  function insightsChart(values, labels) {
    const max = Math.max.apply(null, values.concat([1]));
    return `<div class="chart" role="img" aria-label="Bar chart: ${values.map((v, i) => labels[i] + ' ' + fmtExact(v)).join(', ')}">
      ${values.map((v, i) => `<div class="chart__col${v === max ? ' chart__col--hi' : ''}"><span class="chart__bar" style="height:${Math.max(6, Math.round(v / max * 86))}%"></span><span class="chart__label">${esc(labels[i])}</span></div>`).join('')}
    </div>`;
  }
  function openInsights(data) {
    const sh = openSheet(`<div class="sheet__handle" aria-hidden="true"></div>
      <div class="sheet__head"><h2 class="sheet__title">${esc(data.sheetTitle || 'Insights')}</h2><button class="icon-btn" type="button" data-close-layer aria-label="Close insights" title="Close">${ico('close')}</button></div>
      <div class="sheet__body">
        <div class="insights__hero"><span class="insights__hero-title">${esc(data.title)}</span><span class="insights__hero-sub">${esc(data.sub)}</span></div>
        <div class="insight-grid">${data.stats.map((s) => `<div class="insight-stat"><span class="insight-stat__value">${esc(s.value)}</span><span class="insight-stat__label">${esc(s.label)}</span>${s.delta ? `<span class="insight-stat__delta${s.down ? ' insight-stat__delta--down' : ''}">${esc(s.delta)}</span>` : ''}</div>`).join('')}</div>
        <div class="insights__section"><h3 class="insights__section-title">${esc(data.chartTitle)}</h3>${insightsChart(data.chart.values, data.chart.labels)}</div>
        <div class="insights__section"><h3 class="insights__section-title">${esc(data.breakdownTitle)}</h3>
          ${data.breakdown.map((m) => `<div class="meter"><div class="meter__row"><span>${esc(m.label)}</span><span>${esc(m.display || m.value + '%')}</span></div><div class="meter__track"><div class="meter__fill${m.soft ? ' meter__fill--soft' : ''}" style="width:${clamp(m.value, 0, 100)}%"></div></div></div>`).join('')}
        </div>
        <p class="insights__note">Mock analytics for this prototype. Numbers are illustrative and stored only in this page.</p>
      </div>`, { label: 'Insights', tall: true });
    $('[data-close-layer]', sh.el).addEventListener('click', () => sh.close());
    return sh;
  }
  function openStoryInsights() {
    const st = storyFor('me');
    const n = st ? st.items.length : 0;
    haptic('light');
    openInsights({
      sheetTitle: 'Story insights',
      title: 'Your story',
      sub: '2h ago · ' + (n || 1) + ' ' + ((n || 1) === 1 ? 'item' : 'items') + ' · Shared with Close friends',
      stats: [
        { value: '1,284', label: 'Accounts reached', delta: '+18% vs last story' },
        { value: '1,642', label: 'Impressions', delta: '+11%' },
        { value: '23', label: 'Replies', delta: '+5' },
        { value: '14', label: 'Shares', delta: '+3' },
        { value: '41', label: 'Profile visits', delta: '+9' },
        { value: '6', label: 'New follows', delta: '+2' }
      ],
      chartTitle: 'Reach since posting',
      chart: { values: [412, 558, 314], labels: ['30m', '1h', '2h'] },
      breakdownTitle: 'Story performance',
      breakdown: [
        { label: 'Completion rate', value: 78, display: '78%' },
        { label: 'Exit rate', value: 12, display: '12%' },
        { label: 'Tap forward', value: 9, display: '9%' },
        { label: 'Tap back', value: 4, display: '4%' },
        { label: 'Followers in audience', value: 82, display: '82%', soft: true },
        { label: 'Non-followers in audience', value: 18, display: '18%', soft: true }
      ]
    });
  }
  function openPostInsights(id) {
    const p = postById(id);
    if (!p) return;
    const reach = p.likes * 5 + 320;
    const saves = Math.max(4, Math.round(p.likes * 0.06));
    const shares = Math.max(2, Math.round(p.likes * 0.03));
    openInsights({
      sheetTitle: 'Post insights',
      title: 'Post insights',
      sub: '@' + user(p.authorId).handle + ' · ' + p.timeLabel + ' ago · ' + (p.location || 'Orbit'),
      stats: [
        { value: fmtExact(reach), label: 'Accounts reached', delta: '+24% vs your average' },
        { value: fmtExact(p.likes), label: 'Likes', delta: p.likes > 500 ? 'Top 20% of your posts' : 'Steady' },
        { value: fmtExact(p.commentsCount), label: 'Comments', delta: '+6' },
        { value: fmtExact(saves), label: 'Saves', delta: '+4' },
        { value: fmtExact(shares), label: 'Shares', delta: '+2' },
        { value: fmtExact(Math.round(reach * 0.11)), label: 'Profile visits', delta: '+18' }
      ],
      chartTitle: 'Likes over 7 days',
      chart: { values: [38, 96, 142, 84, 121, 167, 98], labels: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'] },
      breakdownTitle: 'Where reach came from',
      breakdown: [
        { label: 'Explore', value: 54, display: '54%' },
        { label: 'Home feed', value: 31, display: '31%' },
        { label: 'Profile', value: 15, display: '15%' }
      ]
    });
  }
  function openReelInsights(id) {
    const r = reelById(id);
    if (!r) return;
    const v = r.views;
    openInsights({
      sheetTitle: 'Reel insights',
      title: 'Reel insights',
      sub: '@' + user(r.authorId).handle + ' · ' + r.audio,
      stats: [
        { value: fmtExact(v), label: 'Views', delta: '+32% vs your average' },
        { value: fmtExact(r.likes), label: 'Likes', delta: '+128' },
        { value: fmtExact(r.commentsCount), label: 'Comments', delta: '+9' },
        { value: fmtExact(r.shares), label: 'Shares', delta: '+11' },
        { value: fmtExact(r.saved ? 46 : 42), label: 'Saves', delta: '+7' },
        { value: Math.round(r.durMs / 1000 * 0.71 * 10) / 10 + 's', label: 'Avg. watch time', delta: '71% watched' }
      ],
      chartTitle: 'Views over 7 days',
      chart: { values: [420, 980, 1640, 2210, 1980, 3050, 4120].map((x) => Math.round(x * v / 10000)), labels: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'] },
      breakdownTitle: 'Audience',
      breakdown: [
        { label: 'Followers', value: 61, display: '61%' },
        { label: 'Non-followers', value: 39, display: '39%', soft: true },
        { label: 'Watched to the end', value: 71, display: '71%' }
      ]
    });
  }

  /* =====================================================================
     Post menus, hides, deletes, generic confirm
     ===================================================================== */
  function confirmDialog(opts) {
    const dlg = openDialog(`<h2 class="dialog__title">${esc(opts.title)}</h2><p class="dialog__body">${esc(opts.body || '')}</p>
      <div class="dialog__actions"><button class="btn btn--secondary" type="button" data-cancel data-autofocus>${esc(opts.cancelLabel || 'Cancel')}</button><button class="btn ${opts.danger ? 'btn--danger' : 'btn--primary'}" type="button" data-confirm>${esc(opts.confirmLabel || 'Confirm')}</button></div>`, { label: opts.title, dismissible: true });
    $('[data-cancel]', dlg.el).addEventListener('click', () => dlg.close());
    $('[data-confirm]', dlg.el).addEventListener('click', () => { dlg.close(); if (opts.onConfirm) opts.onConfirm(); });
    return dlg;
  }
  function openPostMenu(id) {
    const p = postById(id);
    if (!p) return;
    const own = p.authorId === 'me';
    const items = [];
    if (own) {
      items.push({ label: 'View insights', icon: 'chart', onSelect: () => openPostInsights(id) });
      items.push({ label: p.saved ? 'Remove from saved' : 'Save post', icon: 'bookmark', onSelect: () => toggleSavePost(id) });
      items.push({ label: 'Copy link', icon: 'link', onSelect: () => copyLink('post/' + id, 'Link copied') });
      items.push({ label: 'Delete post', icon: 'trash', danger: true, onSelect: () => deletePost(id) });
    } else {
      items.push({ label: p.saved ? 'Remove from saved' : 'Save post', icon: 'bookmark', onSelect: () => toggleSavePost(id) });
      items.push({ label: 'Copy link', icon: 'link', onSelect: () => copyLink('post/' + id, 'Link copied') });
      items.push({ label: 'Not interested', icon: 'hide', sub: 'See fewer posts like this', onSelect: () => hidePost(id) });
      items.push({ label: 'Report', icon: 'flag', danger: true, onSelect: () => { toast('Report received. We will review this post.'); } });
    }
    openMenu(own ? 'Your post' : 'Post options', items);
  }
  function hidePost(id) {
    const p = postById(id);
    if (!p) return;
    p.hidden = true;
    destroyCarousels();
    if (state.currentView === 'home') { $('#view').innerHTML = homeHtml(); initCarousels($('#view')); bindFeed($('#view')); }
    haptic('light');
    toast('Post hidden. You will see fewer posts like this.', { action: 'Undo', onAction: () => { p.hidden = false; destroyCarousels(); if (state.currentView === 'home') { $('#view').innerHTML = homeHtml(); initCarousels($('#view')); bindFeed($('#view')); } } });
  }
  function deletePost(id) {
    const p = postById(id);
    if (!p) return;
    confirmDialog({
      title: 'Delete this post?', body: 'This removes the post from your profile, feed and saved collections. You can undo right after.', confirmLabel: 'Delete post', danger: true,
      onConfirm: () => {
        const idx = posts.indexOf(p);
        if (idx >= 0) posts.splice(idx, 1);
        haptic('confirm');
        refreshAfterPostChange();
        toast('Post deleted', { action: 'Undo', onAction: () => { posts.splice(Math.min(idx, posts.length), 0, p); refreshAfterPostChange(); } });
      }
    });
  }
  function refreshAfterPostChange() {
    const route = parseHash();
    if (state.currentView === 'home') renderRoute({ name: 'home' });
    else if (state.currentView === 'profile') renderProfile(route.handle || 'mira');
    else if (state.currentView === 'saved') renderSaved();
    else if (state.currentView === 'explore') renderExploreBody();
    else if (state.currentView === 'reels') renderRightrail({ name: 'reels' });
  }

  /* =====================================================================
     Create chooser + Create post modal
     ===================================================================== */
  function openCreateChooser() {
    const sh = openSheet(`<div class="sheet__head sheet__head--plain"><h2 class="sheet__title">Create</h2><button class="icon-btn" type="button" data-close-layer aria-label="Close" title="Close">${ico('close')}</button></div>
      <div class="sheet__body sheet__body--flush">
        <button class="menu-item" type="button" data-create="post">${ico('image')}<span>Post<span class="menu-item__sub">Share one or more photos to your feed</span></span></button>
        <button class="menu-item" type="button" data-create="reel">${ico('reels')}<span>Reel<span class="menu-item__sub">Record a short vertical video</span></span></button>
        <button class="menu-item" type="button" data-create="story">${ico('camera')}<span>Story<span class="menu-item__sub">Add a photo, text, stickers or drawing</span></span></button>
      </div>`, { label: 'Create' });
    $('[data-close-layer]', sh.el).addEventListener('click', () => sh.close());
    $$('[data-create]', sh.el).forEach((btn) => btn.addEventListener('click', () => {
      const kind = btn.dataset.create;
      sh.close();
      setTimeout(() => {
        if (kind === 'post') openCreatePost();
        else if (kind === 'reel') openRecorder();
        else openEditor();
      }, 40);
    }));
  }
  function openCreatePost() {
    const draft = { media: [], caption: '', location: '', audience: 'Everyone' };
    const locations = ['Cafe Nord, Bergen', 'Lofoten', 'Rondane', 'Studio, Oslo', 'No location'];
    const audiences = ['Everyone', 'Close friends', 'Besties'];
    const dlg = openDialog(`<h2 class="dialog__title" style="font-size:var(--fs-title-sm)">New post</h2>
      <div class="dialog__form">
        <div class="field">
          <span class="field__label">Photos <span class="muted" style="font-weight:400">(<span data-pick-count>0</span>/6 selected)</span></span>
          <div class="thumb-row" style="flex-wrap:wrap;overflow:visible;gap:6px" role="group" aria-label="Choose photos">${PICKER_PHOTOS.map((p) => `<button class="thumb" type="button" data-pick="${p}" aria-pressed="false" aria-label="Choose photo: ${esc(M[p].alt)}" style="width:56px;height:56px;position:relative">${imgTag(M[p], { alt: '' })}<span class="thumb__order" hidden></span></button>`).join('')}</div>
        </div>
        <div class="field">
          <span class="field__label">Selected order</span>
          <div class="thumb-row" data-strip><span class="field__hint">Pick photos above. They will appear here in posting order.</span></div>
        </div>
        <div class="field"><label class="field__label" for="cp-caption">Caption</label><textarea class="textarea" id="cp-caption" rows="3" maxlength="600" placeholder="Write a caption…"></textarea><span class="field__hint"><span data-cap-count>0</span>/600 · <span data-aud-note>Everyone can see this post</span></span></div>
        <div class="field"><label class="field__label" for="cp-loc">Location</label>
          <div class="field__row"><input class="input" id="cp-loc" type="text" list="cp-loc-list" placeholder="Add a location"><datalist id="cp-loc-list">${locations.map((l) => `<option value="${esc(l)}"></option>`).join('')}</datalist></div>
          <div class="chips" style="padding:4px 0 0;margin:0">${locations.map((l) => `<button class="chip chip--sm" type="button" data-loc="${esc(l)}">${esc(l)}</button>`).join('')}</div>
        </div>
        <div class="field"><span class="field__label" id="cp-aud-label">Audience</span>
          <div class="chips" role="group" aria-labelledby="cp-aud-label" style="padding:0;margin:0">${audiences.map((a) => `<button class="chip" type="button" data-aud="${a}" aria-pressed="${a === 'Everyone'}">${a}</button>`).join('')}</div>
        </div>
      </div>
      <div class="dialog__actions"><button class="btn btn--secondary" type="button" data-cancel>Cancel</button><button class="btn btn--primary" type="button" data-share disabled>Share</button></div>`, { label: 'New post', wide: true });
    const el = dlg.el;
    const shareBtn = $('[data-share]', el), strip = $('[data-strip]', el);
    const paint = () => {
      $$('[data-pick]', el).forEach((b) => {
        const i = draft.media.indexOf(b.dataset.pick);
        b.classList.toggle('is-on', i >= 0);
        b.setAttribute('aria-pressed', String(i >= 0));
        const ord = $('.thumb__order', b);
        ord.hidden = i < 0; ord.textContent = i >= 0 ? String(i + 1) : '';
      });
      $('[data-pick-count]', el).textContent = String(draft.media.length);
      shareBtn.disabled = !draft.media.length;
      shareBtn.textContent = draft.media.length ? `Share (${draft.media.length})` : 'Share';
      if (!draft.media.length) strip.innerHTML = `<span class="field__hint">Pick photos above. They will appear here in posting order.</span>`;
      else strip.innerHTML = draft.media.map((p, i) => `<span class="strip-item" data-strip-item="${p}"><img src="${M[p].src}" width="54" height="54" alt="${esc(M[p].alt)}"><button type="button" data-unpick="${p}" aria-label="Remove photo ${i + 1}">${ico('close')}</button></span>`).join('');
      const note = $('[data-aud-note]', el);
      note.textContent = draft.audience === 'Everyone' ? 'Everyone can see this post' : draft.audience === 'Close friends' ? 'Only people on your Close friends list can see this post' : 'Only your Besties can see this post';
    };
    el.addEventListener('click', (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) {
        const p = pick.dataset.pick, i = draft.media.indexOf(p);
        if (i >= 0) draft.media.splice(i, 1);
        else if (draft.media.length >= 6) { toast('A post can hold up to 6 photos.'); return; }
        else draft.media.push(p);
        haptic('light'); paint(); return;
      }
      const unpick = e.target.closest('[data-unpick]');
      if (unpick) { const i = draft.media.indexOf(unpick.dataset.unpick); if (i >= 0) draft.media.splice(i, 1); paint(); return; }
      const loc = e.target.closest('[data-loc]');
      if (loc) { const v = loc.dataset.loc; $('#cp-loc', el).value = v === 'No location' ? '' : v; draft.location = v === 'No location' ? '' : v; return; }
      const aud = e.target.closest('[data-aud]');
      if (aud) {
        draft.audience = aud.dataset.aud;
        $$('[data-aud]', el).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aud === draft.audience)));
        haptic('light'); paint();
      }
    });
    const cap = $('#cp-caption', el);
    cap.addEventListener('input', () => { draft.caption = cap.value; $('[data-cap-count]', el).textContent = String(cap.value.length); });
    $('#cp-loc', el).addEventListener('input', (e) => { draft.location = e.target.value.trim(); });
    $('[data-cancel]', el).addEventListener('click', () => dlg.close());
    shareBtn.addEventListener('click', () => {
      if (!draft.media.length) return;
      const id = uid('p');
      const np = { id, authorId: 'me', media: draft.media.slice(), caption: draft.caption.trim(), timeLabel: 'now', location: draft.location || 'Orbit', likes: 0, liked: false, saved: false, commentsCount: 0, tags: ['Weekends'].concat(draft.audience !== 'Everyone' ? [] : []), mediaIdx: 0, audience: draft.audience };
      posts.unshift(np);
      comments[id] = [];
      dlg.close();
      haptic('confirm');
      if (state.currentView !== 'home') navigate('#/home'); else { destroyCarousels(); renderRoute({ name: 'home' }); }
      jumpTo(0);
      toast('Post shared' + (draft.audience !== 'Everyone' ? ' with ' + draft.audience : ''));
    });
    paint();
  }

  /* =====================================================================
     Stories: tray viewer (progress, hold-pause, swipe-down, reply, reactions)
     ===================================================================== */
  const STORY_REACTIONS = ['❤️', '🔥', '👏', '😂'];

  function openStory(userId, opts) {
    opts = opts || {};
    if (!opts.fromRoute) {
      // Route-driven open: hashchange re-enters here with fromRoute:true
      const hash = '#/story/' + userId + (opts.highlight ? '?hl=' + encodeURIComponent(opts.highlight) : '');
      if (location.hash === hash) handleRoute();
      else if (state.story) location.replace(hash);
      else location.hash = hash;
      return;
    }
    if (state.story) closeStory(true, true);
    const stIdx = storyTray.findIndex((s) => s.userId === userId);
    let storyObj, items, title = null, isHighlight = false;
    if (opts.highlight) {
      const hl = (HIGHLIGHTS[userId] || []).find((h) => h.id === opts.highlight);
      if (!hl) { toast('That highlight is not available.'); goBack(); return; }
      isHighlight = true; title = hl.title;
      items = hl.photos.map((p, i) => ({ id: 'hl-' + hl.id + '-' + i, type: 'media', photo: p, caption: hl.caption, durMs: 5000 }));
      storyObj = { userId, items, timeLabel: 'Highlight', highlight: true };
    } else {
      if (stIdx < 0) { toast('This story is no longer available.'); goBack(); return; }
      storyObj = storyTray[stIdx];
      items = storyObj.items;
    }
    const u = user(userId);
    const isOwn = userId === 'me';
    const startIdx = opts.startIdx || 0;
    state.storyScrollY = typeof state.storyScrollY === 'number' ? state.storyScrollY : window.scrollY;

    const layer = document.createElement('div');
    layer.className = 'stage-layer on-dark';
    layer.innerHTML = `
      <button class="story__chev story__chev--prev" type="button" data-story-prev-key aria-label="Previous story">${ico('chev-left')}</button>
      <button class="story__chev story__chev--next" type="button" data-story-next-key aria-label="Next story">${ico('chev-right')}</button>
      <section class="story" role="dialog" aria-modal="true" aria-label="Story by ${esc(u.name)}">
        <div data-story-stage></div>
        <div class="story__scrim-top"></div>
        <div class="story__scrim-bottom"></div>
        <div class="story__zones">
          <button class="story__zone story__zone--prev" type="button" data-story-prev aria-label="Previous story item"></button>
          <button class="story__zone story__zone--next" type="button" data-story-next aria-label="Next story item"></button>
        </div>
        <div class="story__bars" data-story-bars role="group" aria-label="Story progress"></div>
        <header class="story__head">
          <button class="story__who" type="button" data-act="open-profile" data-user="${userId}" aria-label="Open ${esc(u.name)}'s profile">
            ${avatar(u, '36')}
            <span class="story__meta">
              <span class="story__name-line"><span class="story__name">${esc(u.name)}</span>${storyObj.audience === 'close' ? `<span class="story__chip">${ico('users')}${esc(storyObj.audienceLabel || 'Close friends')}</span>` : ''}${isHighlight ? `<span class="story__chip">${ico('star')}Highlight</span>` : ''}</span>
              <span class="story__time">${esc(storyObj.timeLabel || '2h')}${isOwn ? ' · Your story' : ''}</span>
            </span>
          </button>
          <div class="story__actions">
            ${isOwn ? `<button class="icon-btn" type="button" data-act="insight-story" aria-label="View story insights" title="View insights">${ico('chart')}</button>` : ''}
            <button class="icon-btn" type="button" data-story-menu aria-label="Story options" title="More">${ico('more')}</button>
            <button class="icon-btn" type="button" data-story-close aria-label="Close story" title="Close">${ico('close')}</button>
          </div>
        </header>
        ${isHighlight ? `<h2 class="story__highlight-label">${esc(title)}</h2>` : ''}
        <div class="story__paused-chip" aria-hidden="true">${ico('pause', 'icon--fill')} Paused</div>
        <div class="story__hint" data-story-hint>${ico('chev-down')} Swipe down to close · Hold to pause</div>
        <div class="story__foot">
          <div class="story__caption" data-story-caption></div>
          <div class="story__replyrow">
            <form class="story__replyform" data-story-reply hidden novalidate>
              <label class="sr-only" for="story-reply-input">Reply to ${esc(u.name)}</label>
              <input class="input" id="story-reply-input" type="text" placeholder="Reply to ${esc(u.name.split(' ')[0])}…" autocomplete="off" enterkeyhint="send">
              <button class="story__send" type="submit" aria-label="Send reply" disabled>${ico('send', 'icon--18')}</button>
            </form>
            <button class="story__replybtn" type="button" data-story-reply-open><span>Reply to ${esc(u.name.split(' ')[0])}…</span>${ico('send', 'icon--18')}</button>
            <button class="story__reactbtn story__reactbtn--like" type="button" data-story-like aria-pressed="false" aria-label="Like story" title="Like">${ico('heart')}</button>
            <button class="story__reactbtn" type="button" data-story-react-toggle aria-label="More reactions" aria-haspopup="true" aria-expanded="false" title="Reactions">${ico('sticker')}</button>
          </div>
          <div class="story__reactions" data-story-reactions hidden role="group" aria-label="Story reactions">
            ${STORY_REACTIONS.map((e) => `<button class="story__reactbtn" type="button" data-story-react="${e}" aria-label="React with ${e}">${e}</button>`).join('')}
          </div>
        </div>
        <div class="story__fly" data-story-fly aria-hidden="true"></div>
      </section>`;
    $('#stage-root').appendChild(layer);
    state.stageFromApp = opts.fromApp !== undefined ? !!opts.fromApp : !state.firstRoute;
    syncInert();

    const storyEl = $('.story', layer);
    const s = state.story = {
      userId, storyObj, items, itemIndex: 0, title, isHighlight, isOwn, el: storyEl, layer,
      stIdx, elapsed: 0, lastTs: performance.now(), raf: 0, pauseReasons: new Set(), closing: false, replyOpen: false, likeBurst: false, reduced: reduced()
    };
    // Build bars
    const bars = $('[data-story-bars]', layer);
    bars.innerHTML = items.map((it, i) => `<span class="story__bar" data-bar="${i}"><span class="story__bar-fill"></span></span>`).join('');

    function curItem() { return s.items[s.itemIndex]; }
    function syncTimer() {
      if (!s || s.closing) return;
      s.el.classList.toggle('is-paused', s.pauseReasons.size > 0);
      if (!s.raf && !s.reduced) { s.lastTs = performance.now(); s.raf = requestAnimationFrame(storyTick); }
    }
    function setPaused(on, reason) {
      if (!s) return;
      if (on) s.pauseReasons.add(reason || 'hold'); else s.pauseReasons.delete(reason || 'hold');
      syncTimer();
    }
    function paintBar() {
      if (!s) return;
      const it = curItem();
      $$('.story__bar', bars).forEach((b, i) => {
        const fill = $('.story__bar-fill', b);
        if (i < s.itemIndex) { fill.style.transform = 'scaleX(1)'; b.classList.add('is-done'); b.setAttribute('aria-label', `Story item ${i + 1}, watched`); }
        else if (i === s.itemIndex) { fill.style.transform = 'scaleX(' + (s.reduced ? 1 : clamp(s.elapsed / it.durMs, 0, 1)).toFixed(4) + ')'; b.classList.add('is-done'); b.setAttribute('aria-label', `Story item ${i + 1}, current`); }
        else { fill.style.transform = 'scaleX(0)'; b.classList.remove('is-done'); b.setAttribute('aria-label', `Story item ${i + 1}, not viewed`); }
      });
    }
    function renderItem() {
      if (!s || s.closing) return;
      const it = curItem();
      const stage = $('[data-story-stage]', layer);
      if (it.type === 'custom') {
        stage.innerHTML = `<div class="story__custom">
          <img class="story__custom-img" src="${M[it.photo].src}" width="${M[it.photo].w}" height="${M[it.photo].h}" alt="${esc(M[it.photo].alt)}" style="filter:${filterCss(it.filter)}" draggable="false">
          <div class="story__custom-layer">${(it.overlays || []).map(overlayItemHtml).join('')}</div>
          ${strokesSvg(it.strokes || [], 'draw-layer')}
        </div>`;
      } else {
        const m = M[it.photo];
        stage.innerHTML = `<div class="story__media">${imgTag(m, { alt: m.alt, eager: true })}</div>`;
      }
      // caption
      const cap = $('[data-story-caption]', layer);
      const capText = it.caption ? `<span class="story__caption-handle">@${esc(u.handle)}</span>${esc(it.caption)}` : (storyObj.audience === 'close' ? `<span class="story__caption-handle">@${esc(u.handle)}</span>Shared with Close friends` : '');
      cap.innerHTML = capText;
      cap.hidden = !capText;
      // like state
      const likeBtn = $('[data-story-like]', layer);
      const liked = state.storyLikes.has(it.id);
      likeBtn.setAttribute('aria-pressed', String(liked));
      likeBtn.setAttribute('aria-label', liked ? 'Unlike story' : 'Like story');
      // mark seen for others
      if (!isOwn && !isHighlight) storySeen.add(it.id);
      s.elapsed = 0;
      paintBar();
    }
    function nextStory(dir) {
      if (!s) return;
      if (dir > 0) {
        if (storyTray[stIdx + 1]) { openStory(storyTray[stIdx + 1].userId, { fromRoute: false }); return; }
        // try later stories in tray relative to current
        const cur = storyTray.findIndex((x) => x.userId === s.userId);
        if (cur >= 0 && cur < storyTray.length - 1) { openStory(storyTray[cur + 1].userId, { fromRoute: false }); return; }
        closeStoryByUi();
      } else {
        const cur = storyTray.findIndex((x) => x.userId === s.userId);
        if (cur > 0) { openStory(storyTray[cur - 1].userId, { fromRoute: false, startIdx: 999 }); return; }
      }
    }
    function nextItem(auto) {
      if (!s || s.closing) return;
      if (s.itemIndex < s.items.length - 1) { s.itemIndex += 1; s.elapsed = 0; renderItem(); if (auto) haptic('light'); }
      else if (!s.isHighlight && storyTray.findIndex((x) => x.userId === s.userId) < storyTray.length - 1) { nextStory(1); }
      else if (auto) closeStoryByUi();
    }
    function prevItem() {
      if (!s || s.closing) return;
      if (s.itemIndex > 0) { s.itemIndex -= 1; s.elapsed = 0; renderItem(); }
      else if (s.elapsed > 200 && !s.reduced) { s.elapsed = 0; paintBar(); }
      else if (!s.isHighlight) nextStory(-1);
    }
    s.nextStory = nextStory;
    s.nextItem = nextItem;
    s.prevItem = prevItem;
    s.setPaused = setPaused;
    s.syncTimer = syncTimer;

    // If opened with startIdx 999 (going backwards), land on last item
    if (opts.startIdx && opts.startIdx > 900) s.itemIndex = s.items.length - 1;
    renderItem();
    syncTimer();

    /* ---- story tick ---- */
    function storyTick(ts) {
      const cur = state.story;
      if (!cur || cur.closing) return;
      cur.raf = 0;
      const dt = Math.min(120, Math.max(0, ts - cur.lastTs));
      cur.lastTs = ts;
      if (!cur.reduced && !cur.pauseReasons.size && !layers.length && !document.hidden && !cur.replyOpen) {
        cur.elapsed += dt;
        const it = cur.items[cur.itemIndex];
        if (cur.elapsed >= it.durMs) { cur.elapsed = 0; cur.nextItem(true); }
        else paintBar();
      }
      if (state.story === cur) cur.raf = requestAnimationFrame(storyTick);
    }

    /* ---- controls ---- */
    let suppressNav = false;
    const zones = $$('.story__zone', layer);
    zones.forEach((z) => z.addEventListener('click', (e) => {
      if (!state.story) return;
      if (suppressNav) { suppressNav = false; e.preventDefault(); return; }
      haptic('light');
      if (z.classList.contains('story__zone--prev')) s.prevItem(); else s.nextItem(false);
    }));
    const prevKey = $('[data-story-prev-key]', layer), nextKey = $('[data-story-next-key]', layer);
    if (prevKey) prevKey.addEventListener('click', () => s.prevItem());
    if (nextKey) nextKey.addEventListener('click', () => s.nextItem(false));
    $('[data-story-close]', layer).addEventListener('click', () => closeStoryByUi());

    // hold-to-pause
    let holdTimer = 0, holding = false, downAt = null;
    storyEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.story__head, .story__foot, .story__reactions, .story__actions')) return;
      if (e.target.closest('.icon-btn')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      downAt = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      holding = false; drag = null; dragActive = false;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        if (downAt && !dragMoved) { holding = true; suppressNav = true; s.setPaused(true, 'hold'); haptic('medium'); }
      }, 200);
    });
    let dragMoved = false, drag = null, dragActive = false;
    storyEl.addEventListener('pointermove', (e) => {
      if (!downAt) return;
      const dx = e.clientX - downAt.x, dy = e.clientY - downAt.y;
      if (!dragActive) {
        if (Math.hypot(dx, dy) > 8) { dragMoved = true; clearTimeout(holdTimer); }
        if (dy > 10 && Math.abs(dy) > Math.abs(dx)) {
          dragActive = true; drag = { startY: downAt.y, dy: 0 };
          try { storyEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          storyEl.classList.add('is-dragging');
          s.setPaused(true, 'drag');
        }
      }
      if (dragActive && drag) {
        drag.dy = Math.max(0, e.clientY - drag.startY);
        const scale = 1 - Math.min(drag.dy / 2000, 0.07);
        storyEl.style.transform = `translateY(${drag.dy}px) scale(${scale})`;
        storyEl.style.opacity = String(1 - Math.min(drag.dy / 900, 0.55));
      }
    });
    const endPointer = (e, cancelled) => {
      if (!downAt) return;
      downAt = null;
      clearTimeout(holdTimer);
      if (holding) {
        holding = false;
        s.setPaused(false, 'hold');
        setTimeout(() => { suppressNav = false; }, 80);
        return;
      }
      if (dragActive && drag) {
        const dy = drag.dy; dragActive = false;
        storyEl.classList.remove('is-dragging');
        s.setPaused(false, 'drag');
        if (!cancelled && dy > 110) {
          storyEl.classList.add('is-closing');
          storyEl.style.transform = 'translateY(110%) scale(.94)';
          storyEl.style.opacity = '0';
          s.closing = true;
          setTimeout(() => { if (state.story === s) closeStoryByUi(true); }, 170);
        } else {
          storyEl.style.transform = ''; storyEl.style.opacity = '';
        }
        suppressNav = true; setTimeout(() => { suppressNav = false; }, 60);
        drag = null;
      } else if (dragMoved) {
        suppressNav = true; setTimeout(() => { suppressNav = false; }, 60);
      }
    };
    storyEl.addEventListener('pointerup', (e) => endPointer(e, false));
    storyEl.addEventListener('pointercancel', (e) => endPointer(e, true));

    // reply form
    const replyForm = $('[data-story-reply]', layer), replyBtn = $('[data-story-reply-open]', layer), replyInput = $('#story-reply-input', layer), replySend = $('.story__send', replyForm);
    const openReply = () => {
      s.replyOpen = true;
      replyBtn.hidden = true; replyForm.hidden = false;
      setTimeout(() => { try { replyInput.focus({ preventScroll: true }); } catch (err) { /* ignore */ } }, 30);
    };
    const closeReply = () => {
      s.replyOpen = false; replyForm.hidden = true; replyBtn.hidden = false; replyInput.value = ''; replySend.disabled = true;
    };
    replyBtn.addEventListener('click', openReply);
    replyInput.addEventListener('input', () => { replySend.disabled = !replyInput.value.trim(); });
    replyForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = replyInput.value.trim(); if (!text) return;
      closeReply();
      haptic('confirm');
      toast('Reply sent to @' + u.handle);
    });

    // like + reactions
    const likeBtn = $('[data-story-like]', layer);
    const fly = (emoji) => {
      const f = $('[data-story-fly]', layer);
      if (!f) return;
      f.textContent = emoji; f.hidden = false;
      f.style.left = '84%'; f.style.bottom = '86px';
      if (reduced()) { f.hidden = true; return; }
      const anim = f.animate([
        { transform: 'translate(0,0) scale(.5)', opacity: 0 },
        { transform: 'translate(-10px,-40px) scale(1.1)', opacity: 1, offset: 0.25 },
        { transform: 'translate(-60px,-46vh) scale(1.5) rotate(-10deg)', opacity: 0 }
      ], { duration: 950, easing: 'cubic-bezier(.2,.8,.2,1)' });
      anim.onfinish = () => { f.hidden = true; };
    };
    likeBtn.addEventListener('click', () => {
      const it = curItem();
      if (state.storyLikes.has(it.id)) state.storyLikes.delete(it.id); else { state.storyLikes.add(it.id); fly('❤️'); }
      const liked = state.storyLikes.has(it.id);
      likeBtn.setAttribute('aria-pressed', String(liked));
      likeBtn.setAttribute('aria-label', liked ? 'Unlike story' : 'Like story');
      haptic('medium');
      announce(liked ? 'Liked story' : 'Like removed');
    });
    const reactToggle = $('[data-story-react-toggle]', layer), reactTray = $('[data-story-reactions]', layer);
    reactToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const show = reactTray.hidden;
      reactTray.hidden = !show; reactToggle.setAttribute('aria-expanded', String(show));
      if (show) reactTray.style.animation = 'rise 220ms cubic-bezier(.34,1.25,.64,1)';
    });
    $$('[data-story-react]', layer).forEach((b) => b.addEventListener('click', () => {
      const emoji = b.dataset.storyReact;
      reactTray.hidden = true; reactToggle.setAttribute('aria-expanded', 'false');
      fly(emoji);
      haptic('medium');
      toast(`Reacted ${emoji} to ${u.name.split(' ')[0]}'s story`);
    }));
    storyEl.addEventListener('click', (e) => {
      if (!reactTray.hidden && !e.target.closest('[data-story-reactions], [data-story-react-toggle]')) { reactTray.hidden = true; reactToggle.setAttribute('aria-expanded', 'false'); }
    });

    // menu (options)
    $('[data-story-menu]', layer).addEventListener('click', () => {
      const mItems = [];
      if (isOwn) {
        mItems.push({ label: 'View insights', icon: 'chart', onSelect: () => openStoryInsights() });
        mItems.push({ label: 'Add to highlights', icon: 'star', onSelect: () => { closeStoryByUi(true); setTimeout(() => openNewHighlight(), 80); } });
        mItems.push({ label: 'Delete story', icon: 'trash', danger: true, onSelect: () => confirmDialog({ title: 'Delete your story?', body: 'It will disappear from your tray and profile right away.', confirmLabel: 'Delete story', danger: true, onConfirm: () => { storyTray.splice(storyTray.indexOf(storyObj), 1); closeStoryByUi(true); refreshAfterStoryChange(); toast('Story deleted'); } }) });
      } else {
        mItems.push({ label: 'Copy link to story', icon: 'link', onSelect: () => copyLink('story/' + userId, 'Link copied') });
        mItems.push({ label: 'Mute ' + u.name.split(' ')[0], icon: 'volume-off', onSelect: () => toast('Muted stories from @' + u.handle + ' for today') });
        mItems.push({ label: 'Report', icon: 'flag', danger: true, onSelect: () => toast('Report received. We will review this story.') });
      }
      openMenu('Story options', mItems);
    });

    s.syncTimer();
    if (s.reduced) paintBar();
  }
  function refreshAfterStoryChange() {
    const route = parseHash();
    if (state.currentView === 'home') { renderRoute({ name: 'home' }); }
    else if (state.currentView === 'profile') renderProfile(route.handle || 'mira');
  }
  function closeStory(silent, skipHistory) {
    const s = state.story; if (!s) return;
    s.closing = true;
    if (s.raf) cancelAnimationFrame(s.raf);
    s.layer.remove();
    state.story = null;
    syncInert();
    if (!skipHistory) state.restoreScrollY = state.storyScrollY;
  }
  function closeStoryByUi(alreadyClosed) {
    const s = state.story; if (!s) return;
    state.restoreScrollY = state.storyScrollY;
    s.closing = true;
    if (s.raf) cancelAnimationFrame(s.raf);
    s.layer.remove();
    state.story = null;
    syncInert();
    goBack();
  }

  /* =====================================================================
     Story editor (photo canvas, draggable/pinchable text, stickers, filters, draw)
     ===================================================================== */
  const FILTERS = [
    { id: 'original', label: 'Original', css: 'none' },
    { id: 'warm', label: 'Warm', css: 'sepia(.22) saturate(1.18) contrast(1.04) brightness(1.03)' },
    { id: 'cool', label: 'Cool', css: 'saturate(1.05) hue-rotate(-12deg) brightness(1.03) contrast(1.02)' },
    { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.12) brightness(1.02)' },
    { id: 'film', label: 'Film', css: 'sepia(.38) saturate(.85) contrast(1.1) brightness(.96)' },
    { id: 'fade', label: 'Fade', css: 'saturate(.78) contrast(.9) brightness(1.09)' }
  ];
  const filterCss = (id) => (FILTERS.find((f) => f.id === id) || FILTERS[0]).css;
  const TEXT_STYLES = [['classic', 'Classic'], ['bold', 'Bold'], ['pill', 'Cobalt pill'], ['ink', 'Ink pill'], ['sun', 'Sun']];
  const STICKERS = {
    loc: { label: 'Location pill', cls: 'sticker--loc', html: ico('location') + '<span>Fjord · 07:12</span>', text: 'Fjord · 07:12' },
    hl: { label: 'Highlighter', cls: 'sticker--hl', html: '<span>Weekend</span>', text: 'Weekend' },
    film: { label: 'On film', cls: 'sticker--film', html: '<span>On film</span>', text: 'On film' },
    sun: { label: 'Sun', cls: 'sticker--sun', html: ico('sun'), text: 'Sun' },
    wave: { label: 'Waves', cls: 'sticker--wave', html: ico('wave'), text: 'Waves' },
    heart: { label: 'Heart', cls: 'sticker--heart', html: ico('heart', 'icon--fill'), text: 'Heart' },
    badge: { label: '35mm badge', cls: 'sticker--badge', html: '<span>35mm</span>', text: '35mm' }
  };
  function overlayContentHtml(o) {
    if (o.kind === 'text') return esc(o.text || '');
    const st = STICKERS[o.sticker] || STICKERS.loc;
    return `<span class="sticker ${st.cls}">${st.html}</span>`;
  }
  function overlayTransform(o) {
    return `translate(-50%, -50%) scale(${Number(o.scale).toFixed(3)}) rotate(${Number(o.rot).toFixed(1)}deg)`;
  }
  function overlayItemHtml(o) {
    const cls = 'ed-item ed-item--' + o.kind + (o.kind === 'text' ? ' ed-item--style-' + (o.style || 'classic') : '');
    return `<div class="${cls}" data-oid="${o.id}" style="left:${(o.x * 100).toFixed(2)}%;top:${(o.y * 100).toFixed(2)}%;transform:${overlayTransform(o)}"><div class="ed-item__content">${overlayContentHtml(o)}</div></div>`;
  }
  function strokePath(pts) {
    if (!pts || !pts.length) return '';
    if (pts.length === 1) { const p = pts[0]; return `M${p[0].toFixed(1)} ${p[1].toFixed(1)} L${(p[0] + 0.2).toFixed(1)} ${(p[1] + 0.2).toFixed(1)}`; }
    return pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  }
  function strokesInner(strokes) {
    return (strokes || []).map((s) => `<path d="${strokePath(s.points)}" fill="none" stroke="${s.color}" stroke-width="${s.size}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  }
  function strokesSvg(strokes, cls) {
    return `<svg class="${cls}" viewBox="0 0 360 640" preserveAspectRatio="none" aria-hidden="true">${strokesInner(strokes)}</svg>`;
  }
  const DRAW_COLORS = [['#FFFFFF', 'White'], ['#7FA3FF', 'Sky'], ['#FACC15', 'Sun'], ['#FF6B5E', 'Coral']];
  const DRAW_SIZES = [[3, 'Thin'], [6, 'Medium'], [11, 'Bold']];

  function openEditor(opts) {
    opts = opts || {};
    if (!opts.fromRoute) {
      if (state.editor) return;
      if (opts.presetPhoto) state.pendingEditorPhoto = opts.presetPhoto;
      if (location.hash === '#/editor') handleRoute(); else location.hash = '#/editor';
      return;
    }
    if (state.editor) return;
    const presetPhoto = opts.presetPhoto || state.pendingEditorPhoto || null;
    state.pendingEditorPhoto = null;
    const editor = document.createElement('div');
    editor.className = 'editor on-dark';
    editor.innerHTML = `
      <div class="editor__top">
        <button class="icon-btn" type="button" data-ed-close aria-label="Close story editor" title="Close">${ico('close')}</button>
        <span class="editor__title">New story</span>
        <button class="editor__share-btn" type="button" data-ed-share>Share</button>
      </div>
      <div class="editor__body">
        <div class="editor__stagewrap">
          <div class="editor__canvas" data-ed-canvas>
            <img class="editor__media" data-ed-media alt="" draggable="false">
            <div class="editor__overlay-layer" data-ed-overlays></div>
            <svg class="draw-layer" data-ed-draw viewBox="0 0 360 640" preserveAspectRatio="none" aria-hidden="true"></svg>
            <span class="editor__drawhint" data-ed-drawhint hidden>Draw on the photo. Tap Done drawing to move things again.</span>
          </div>
        </div>
        <div class="editor__panel">
          <div class="editor__grab" aria-hidden="true"></div>
          <div class="editor__tools" role="tablist" aria-label="Story tools">
            <button class="editor__tool" type="button" role="tab" data-ed-tool="photo" aria-selected="true">${ico('image')}<span>Photo</span></button>
            <button class="editor__tool" type="button" role="tab" data-ed-tool="text" aria-selected="false" tabindex="-1">${ico('text')}<span>Text</span></button>
            <button class="editor__tool" type="button" role="tab" data-ed-tool="stickers" aria-selected="false" tabindex="-1">${ico('sticker')}<span>Stickers</span></button>
            <button class="editor__tool" type="button" role="tab" data-ed-tool="filters" aria-selected="false" tabindex="-1">${ico('filter')}<span>Filters</span></button>
            <button class="editor__tool" type="button" role="tab" data-ed-tool="draw" aria-selected="false" tabindex="-1">${ico('brush')}<span>Draw</span></button>
            <button class="editor__tool" type="button" role="tab" data-ed-tool="caption" aria-selected="false" tabindex="-1">${ico('comment')}<span>Caption</span></button>
          </div>
          <div class="tool-pane" data-ed-pane></div>
          <p class="editor__hint">Drag to move. Pinch, or drag the corner handle, to scale and rotate.</p>
        </div>
      </div>`;
    $('#stage-root').appendChild(editor);
    state.editorScrollY = window.scrollY;
    state.stageFromApp = opts.fromApp !== undefined ? !!opts.fromApp : !state.firstRoute;
    syncInert();
    const ed = state.editor = {
      el: editor, dirty: false, photo: presetPhoto || 'fjord', filter: 'original', overlays: [], selectedId: null,
      strokes: [], strokeColor: '#FFFFFF', strokeSize: 6, drawMode: false, caption: '', tool: 'photo', textStyle: 'classic',
      audience: { closeFriends: false, besties: false }, closing: false, closed: false
    };
    ed.canvas = $('[data-ed-canvas]', editor);
    ed.media = $('[data-ed-media]', editor);
    ed.overlayLayer = $('[data-ed-overlays]', editor);
    ed.svg = $('[data-ed-draw]', editor);
    ed.pane = $('[data-ed-pane]', editor);
    if (!M[ed.photo]) ed.photo = 'fjord';
    paintEditorMedia();
    renderDrawLayer();
    renderOverlays();
    renderEditorPane();

    /* --- media + filter --- */
    function paintEditorMedia() {
      const m = M[ed.photo];
      ed.media.src = m.src; ed.media.alt = m.alt;
      ed.media.style.filter = filterCss(ed.filter);
    }
    /* --- overlays --- */
    function renderOverlays() {
      ed.overlayLayer.innerHTML = ed.overlays.map(overlayItemHtml).join('');
      $$('.ed-item', ed.overlayLayer).forEach((el) => {
        const id = el.dataset.oid;
        if (id === ed.selectedId) el.classList.add('is-selected');
        if (window.interact && !ed.drawMode) {
          const item = interact(el);
          item.draggable({
            ignoreFrom: '.ed-item__handle',
            listeners: {
              start() { setSelected(id, { pane: false }); el.classList.add('ed-item--moving'); ed.dirty = true; haptic('light'); },
              move(ev) {
                const o = ed.overlays.find((x) => x.id === id); if (!o) return;
                const cw = ed.canvas.clientWidth || 1, ch = ed.canvas.clientHeight || 1;
                o.x = clamp(o.x + ev.dx / cw, 0.05, 0.95);
                o.y = clamp(o.y + ev.dy / ch, 0.05, 0.95);
                el.style.left = (o.x * 100).toFixed(2) + '%';
                el.style.top = (o.y * 100).toFixed(2) + '%';
              },
              end() { el.classList.remove('ed-item--moving'); }
            }
          }).styleCursor(false);
          item.gesturable({
            listeners: {
              start() { setSelected(id, { pane: false }); ed.dirty = true; },
              move(ev) {
                const o = ed.overlays.find((x) => x.id === id); if (!o) return;
                o.scale = clamp(o.scale * (1 + ev.ds), 0.45, 3.2);
                o.rot = o.rot + ev.da * 180 / Math.PI;
                el.style.transform = overlayTransform(o);
              }
            }
          });
          item.on('tap', () => { setSelected(id, { pane: true }); });
        } else if (window.interact) {
          interact(el).unset();
        }
        const content = $('.ed-item__content', el);
        if (content) {
          content.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            const o = ed.overlays.find((x) => x.id === id);
            if (!o) return;
            setSelected(id, { pane: true });
            if (o.kind === 'text') { ed.tool = 'text'; syncEditorChrome(); renderEditorPane(); const inp = $('[data-ed-textinput]', ed.el); if (inp) { inp.focus(); inp.select(); } }
          });
        }
        const handle = document.createElement('span');
        handle.className = 'ed-item__handle';
        handle.setAttribute('aria-hidden', 'true');
        handle.innerHTML = ico('expand');
        el.appendChild(handle);
        handle.addEventListener('pointerdown', (e) => {
          e.preventDefault(); e.stopPropagation();
          const o = ed.overlays.find((x) => x.id === id); if (!o) return;
          const rect = ed.canvas.getBoundingClientRect();
          const cx = rect.left + o.x * rect.width, cy = rect.top + o.y * rect.height;
          const h = { o, cx, cy, dist: Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)), ang: Math.atan2(e.clientY - cy, e.clientX - cx), scale: o.scale, rot: o.rot };
          try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          ed.dirty = true; haptic('light');
          const move = (ev) => {
            const d = Math.max(8, Math.hypot(ev.clientX - h.cx, ev.clientY - h.cy));
            const a = Math.atan2(ev.clientY - h.cy, ev.clientX - h.cx);
            h.o.scale = clamp(h.scale * (d / h.dist), 0.45, 3.2);
            h.o.rot = h.rot + (a - h.ang) * 180 / Math.PI;
            el.style.transform = overlayTransform(h.o);
          };
          const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); setSelected(id, { pane: false }); };
          handle.addEventListener('pointermove', move);
          handle.addEventListener('pointerup', up);
          handle.addEventListener('pointercancel', up);
        });
      });
    }
    function setSelected(id, o) {
      o = o || {};
      ed.selectedId = id;
      $$('.ed-item', ed.overlayLayer).forEach((el) => el.classList.toggle('is-selected', el.dataset.oid === id));
      if (o.pane) renderEditorPane();
    }
    function applyOverlayTextToDom() {
      const o = ed.overlays.find((x) => x.id === ed.selectedId);
      if (!o || o.kind !== 'text') return;
      const el = $(`.ed-item[data-oid="${o.id}"] .ed-item__content`, ed.overlayLayer);
      if (el) el.textContent = o.text;
    }
    function applyStyleToSelected() {
      const o = ed.overlays.find((x) => x.id === ed.selectedId);
      if (!o || o.kind !== 'text') return;
      const el = $(`.ed-item[data-oid="${o.id}"]`, ed.overlayLayer);
      if (el) el.className = 'ed-item ed-item--text ed-item--style-' + o.style + ' is-selected';
    }
    /* --- drawing --- */
    function renderDrawLayer() { ed.svg.innerHTML = strokesInner(ed.strokes); }
    let curStroke = null;
    const vbPoint = (e) => {
      const r = ed.svg.getBoundingClientRect();
      return [(e.clientX - r.left) / Math.max(1, r.width) * 360, (e.clientY - r.top) / Math.max(1, r.height) * 640];
    };
    ed.svg.addEventListener('pointerdown', (e) => {
      if (!ed.drawMode) return;
      e.preventDefault();
      const p = vbPoint(e);
      curStroke = { color: ed.strokeColor, size: ed.strokeSize, points: [p] };
      ed.strokes.push(curStroke);
      ed.dirty = true;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('fill', 'none'); path.setAttribute('stroke', curStroke.color); path.setAttribute('stroke-width', String(curStroke.size));
      path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round'); path.setAttribute('d', strokePath(curStroke.points));
      ed.svg.appendChild(path); curStroke.el = path;
      try { ed.svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      haptic('light');
    });
    ed.svg.addEventListener('pointermove', (e) => {
      if (!curStroke) return;
      const p = vbPoint(e), last = curStroke.points[curStroke.points.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.2) return;
      curStroke.points.push(p);
      if (curStroke.el) curStroke.el.setAttribute('d', strokePath(curStroke.points));
    });
    const endStroke = () => { if (curStroke) { delete curStroke.el; curStroke = null; } };
    ed.svg.addEventListener('pointerup', endStroke);
    ed.svg.addEventListener('pointercancel', endStroke);

    /* --- chrome + pane --- */
    function syncEditorChrome() {
      editor.classList.toggle('is-drawing', !!ed.drawMode);
      $$('[data-ed-tool]', editor).forEach((b) => {
        const on = b.dataset.edTool === ed.tool;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
      });
      const hint = $('[data-ed-drawhint]', editor); if (hint) hint.hidden = !ed.drawMode;
    }
    function renderEditorPane() {
      const tool = ed.tool;
      let html = '';
      if (tool === 'photo') {
        html = `<p class="tool-pane__label">Photo · pick a frame</p><div class="thumb-row" role="group" aria-label="Choose a photo">${PICKER_PHOTOS.map((p) => `<button class="thumb${p === ed.photo ? ' is-on' : ''}" type="button" data-ed-photo="${p}" aria-pressed="${p === ed.photo}" aria-label="Use photo: ${esc(M[p].alt)}" style="width:62px;height:56px">${imgTag(M[p], { alt: '' })}</button>`).join('')}</div>`;
      } else if (tool === 'text') {
        const sel = ed.overlays.find((x) => x.id === ed.selectedId && x.kind === 'text');
        html = `<p class="tool-pane__label">Text</p>
          ${sel ? `<div class="field" style="margin-bottom:8px"><label class="sr-only" for="ed-text-input">Edit text</label><input class="input" id="ed-text-input" data-ed-textinput type="text" value="${esc(sel.text)}" maxlength="60" placeholder="Write something…" autocomplete="off"></div>
            <div class="tool-pane__row" role="group" aria-label="Text style">${TEXT_STYLES.map(([id, label]) => `<button class="chip chip--sm" type="button" data-ed-style="${id}" aria-pressed="${sel.style === id}">${label}</button>`).join('')}</div>
            <div class="tool-pane__row" style="margin-top:8px"><button class="chip chip--sm" type="button" data-ed-rot="-10">${ico('rotate', 'icon--18')} Rotate</button><button class="chip chip--sm" type="button" data-ed-scale="1.15">Bigger</button><button class="chip chip--sm" type="button" data-ed-scale="0.87">Smaller</button><button class="chip chip--sm" type="button" data-ed-delete>${ico('trash', 'icon--18')} Remove</button></div>`
            : `<div class="tool-pane__row"><button class="btn btn--primary btn--sm" type="button" data-ed-addtext>${ico('plus', 'icon--18')} Add text</button><span class="field__hint">Select a text item on the canvas to edit it, or double-tap it.</span></div>`}`;
      } else if (tool === 'stickers') {
        const sel = ed.overlays.find((x) => x.id === ed.selectedId && x.kind === 'sticker');
        html = `<p class="tool-pane__label">Stickers${sel ? ' · ' + esc(STICKERS[sel.sticker].label) + ' selected' : ''}</p>
          <div class="sticker-grid">${Object.keys(STICKERS).map((k) => `<button class="sticker-tile" type="button" data-ed-sticker="${k}" aria-label="Add sticker: ${esc(STICKERS[k].label)}"><span class="sticker ${STICKERS[k].cls}">${STICKERS[k].html}</span></button>`).join('')}</div>
          ${sel ? `<div class="tool-pane__row" style="margin-top:8px"><button class="chip chip--sm" type="button" data-ed-rot="-10">${ico('rotate', 'icon--18')} Rotate</button><button class="chip chip--sm" type="button" data-ed-scale="1.2">Bigger</button><button class="chip chip--sm" type="button" data-ed-scale="0.85">Smaller</button><button class="chip chip--sm" type="button" data-ed-delete>${ico('trash', 'icon--18')} Remove</button></div>` : ''}`;
      } else if (tool === 'filters') {
        html = `<p class="tool-pane__label">Filters</p><div class="chips filter-row" role="group" aria-label="Photo filter">${FILTERS.map((f) => `<button class="chip" type="button" data-ed-filter="${f.id}" aria-pressed="${ed.filter === f.id}">${f.label}</button>`).join('')}</div>`;
      } else if (tool === 'draw') {
        html = `<p class="tool-pane__label">Draw</p>
          <div class="tool-pane__row"><div class="swatches" role="group" aria-label="Brush colour">${DRAW_COLORS.map(([c, n]) => `<button class="swatch${c === ed.strokeColor ? ' is-on' : ''}" type="button" data-ed-color="${c}" style="background:${c}" aria-label="${n} brush" aria-pressed="${c === ed.strokeColor}"></button>`).join('')}</div>
          <div class="swatches" role="group" aria-label="Brush size">${DRAW_SIZES.map(([s, n]) => `<button class="size-dot${s === ed.strokeSize ? ' is-on' : ''}" type="button" data-ed-size="${s}" style="--d:${s * 2 + 4}px" aria-label="${n} brush" aria-pressed="${s === ed.strokeSize}"></button>`).join('')}</div></div>
          <div class="tool-pane__row" style="margin-top:10px"><button class="btn ${ed.drawMode ? 'btn--primary' : 'btn--secondary'} btn--sm" type="button" data-ed-drawtoggle>${ed.drawMode ? 'Done drawing' : 'Start drawing'}</button><button class="chip chip--sm" type="button" data-ed-undo ${ed.strokes.length ? '' : 'disabled'}>${ico('undo', 'icon--18')} Undo</button><button class="chip chip--sm" type="button" data-ed-clear ${ed.strokes.length ? '' : 'disabled'}>${ico('trash', 'icon--18')} Clear</button></div>`;
      } else if (tool === 'caption') {
        const audLabel = ed.audience.closeFriends && ed.audience.besties ? 'Close friends & Besties' : ed.audience.closeFriends ? 'Close friends' : ed.audience.besties ? 'Besties' : 'Everyone';
        html = `<p class="tool-pane__label">Caption</p>
          <div class="editor__caption-row"><label class="sr-only" for="ed-caption-input">Story caption</label><input class="input" id="ed-caption-input" data-ed-caption type="text" maxlength="150" placeholder="Add a caption…" value="${esc(ed.caption)}" autocomplete="off"></div>
          <div class="tool-pane__row" style="margin-top:10px"><span class="chip chip--tint chip--sm editor__audience-chip">${ico('users', 'icon--18')} Sharing to: ${esc(audLabel)}</span><button class="chip chip--sm" type="button" data-ed-openshare>Change</button></div>`;
      }
      ed.pane.innerHTML = html;
    }
    ed.renderPane = renderEditorPane;
    ed.syncChrome = syncEditorChrome;
    ed.repaintMedia = paintEditorMedia;

    /* --- pane events (delegated once) --- */
    ed.pane.addEventListener('click', (e) => {
      const t = (sel) => e.target.closest(sel);
      const photo = t('[data-ed-photo]');
      if (photo) { ed.photo = photo.dataset.edPhoto; ed.dirty = true; paintEditorMedia(); renderEditorPane(); haptic('light'); return; }
      if (t('[data-ed-addtext]')) { addTextItem(); return; }
      const style = t('[data-ed-style]');
      if (style) { const o = ed.overlays.find((x) => x.id === ed.selectedId); if (o) { o.style = style.dataset.edStyle; ed.textStyle = o.style; applyStyleToSelected(); renderEditorPane(); ed.dirty = true; } return; }
      if (t('[data-ed-rot]')) { const o = ed.overlays.find((x) => x.id === ed.selectedId); if (o) { o.rot += Number(t('[data-ed-rot]').dataset.edRot); applyDomToSelected(o); ed.dirty = true; } return; }
      const sc = t('[data-ed-scale]');
      if (sc) { const o = ed.overlays.find((x) => x.id === ed.selectedId); if (o) { o.scale = clamp(o.scale * Number(sc.dataset.edScale), 0.45, 3.2); applyDomToSelected(o); ed.dirty = true; } return; }
      if (t('[data-ed-delete]')) { removeSelectedOverlay(); return; }
      const st = t('[data-ed-sticker]');
      if (st) { addStickerItem(st.dataset.edSticker); return; }
      const flt = t('[data-ed-filter]');
      if (flt) { ed.filter = flt.dataset.edFilter; ed.dirty = true; paintEditorMedia(); renderEditorPane(); haptic('light'); return; }
      const col = t('[data-ed-color]');
      if (col) { ed.strokeColor = col.dataset.edColor; renderEditorPane(); return; }
      const sz = t('[data-ed-size]');
      if (sz) { ed.strokeSize = Number(sz.dataset.edSize); renderEditorPane(); return; }
      if (t('[data-ed-drawtoggle]')) { ed.drawMode = !ed.drawMode; if (!ed.drawMode) { const sel = null; } ed.dirty = true; syncEditorChrome(); renderOverlays(); renderEditorPane(); haptic('light'); return; }
      if (t('[data-ed-undo]')) { if (ed.strokes.length) { ed.strokes.pop(); ed.dirty = true; renderDrawLayer(); renderEditorPane(); } return; }
      if (t('[data-ed-clear]')) { if (ed.strokes.length) { ed.strokes = []; ed.dirty = true; renderDrawLayer(); renderEditorPane(); } return; }
      if (t('[data-ed-openshare]')) { openStoryShareModal(); return; }
    });
    ed.pane.addEventListener('input', (e) => {
      if (e.target.matches('[data-ed-textinput]')) {
        const o = ed.overlays.find((x) => x.id === ed.selectedId); if (!o) return;
        o.text = e.target.value || ' '; ed.dirty = true; applyOverlayTextToDom();
      } else if (e.target.matches('[data-ed-caption]')) {
        ed.caption = e.target.value; ed.dirty = true;
      }
    });
    function applyDomToSelected(o) {
      const el = $(`.ed-item[data-oid="${o.id}"]`, ed.overlayLayer);
      if (el) el.style.transform = overlayTransform(o);
    }
    function addTextItem() {
      const o = { id: uid('ov'), kind: 'text', style: ed.textStyle || 'classic', text: 'Your text', x: 0.5, y: 0.42, scale: 1, rot: 0 };
      ed.overlays.push(o); ed.dirty = true; ed.selectedId = o.id; ed.drawMode = false;
      syncEditorChrome(); renderOverlays(); renderEditorPane();
      setTimeout(() => { const inp = $('[data-ed-textinput]', ed.el); if (inp) { inp.focus(); inp.select(); } }, 40);
      haptic('light');
    }
    function addStickerItem(key) {
      const o = { id: uid('ov'), kind: 'sticker', sticker: key, x: 0.5, y: 0.58, scale: 1, rot: (Math.random() * 8 - 4) };
      ed.overlays.push(o); ed.dirty = true; ed.selectedId = o.id; ed.drawMode = false;
      syncEditorChrome(); renderOverlays(); renderEditorPane();
      haptic('light');
    }
    function removeSelectedOverlay() {
      const i = ed.overlays.findIndex((x) => x.id === ed.selectedId);
      if (i < 0) return;
      ed.overlays.splice(i, 1); ed.selectedId = null; ed.dirty = true;
      renderOverlays(); renderEditorPane();
    }
    ed.addTextItem = addTextItem;

    /* --- tool tabs --- */
    $$('[data-ed-tool]', editor).forEach((b) => b.addEventListener('click', () => {
      ed.tool = b.dataset.edTool;
      if (ed.tool !== 'draw') ed.drawMode = false;
      syncEditorChrome(); renderOverlays(); renderEditorPane();
    }));
    $('.editor__tools', editor).addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const tabs = $$('[data-ed-tool]', editor);
      let i = tabs.findIndex((b) => b.dataset.edTool === ed.tool);
      i = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[i].click(); tabs[i].focus();
    });

    /* --- close / share --- */
    $('[data-ed-close]', editor).addEventListener('click', () => requestCloseEditor());
    $('[data-ed-share]', editor).addEventListener('click', () => openStoryShareModal());
    ed.syncChrome();
  }
  function requestCloseEditor() {
    const ed = state.editor; if (!ed) return;
    if (!ed.dirty) { closeEditorAndGoBack(); return; }
    confirmDialog({
      title: 'Discard this story?', body: 'Your photo, text, stickers and drawings will be lost.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true,
      onConfirm: () => closeEditorAndGoBack()
    });
  }
  function closeEditor(silent) {
    const ed = state.editor; if (!ed) return;
    ed.closed = true;
    if (window.interact) { try { $$('.ed-item', ed.el).forEach((el) => interact(el).unset()); } catch (e) { /* ignore */ } }
    ed.el.remove();
    state.editor = null;
    syncInert();
  }
  function closeEditorAndGoBack() {
    state.restoreScrollY = state.editorScrollY;
    closeEditor(true);
    goBack();
  }
  function openStoryShareModal() {
    const ed = state.editor; if (!ed) return;
    const dlg = openDialog(`<h2 class="dialog__title">Share story</h2>
      <p class="dialog__body">Pick who sees this story. With both switches off, everyone who follows you can see it.</p>
      <div class="dialog__form">
        <div class="share-opt">${avatar('me', '40')}<div class="share-opt__meta"><span class="share-opt__title">Close friends</span><span class="share-opt__sub">12 people · Your close friends list</span></div><button class="switch" type="button" role="switch" data-share-toggle="closeFriends" aria-checked="${ed.audience.closeFriends}" aria-label="Share with Close friends"></button></div>
        <div class="share-opt">${avatar('me', '40')}<div class="share-opt__meta"><span class="share-opt__title">Besties</span><span class="share-opt__sub">4 people · Your inner circle</span></div><button class="switch" type="button" role="switch" data-share-toggle="besties" aria-checked="${ed.audience.besties}" aria-label="Share with Besties"></button></div>
        <p class="field__hint" data-share-note></p>
      </div>
      <div class="dialog__actions"><button class="btn btn--secondary" type="button" data-cancel>Back to editing</button><button class="btn btn--primary" type="button" data-share-confirm>Share now</button></div>`, { label: 'Share story' });
    const el = dlg.el;
    const note = $('[data-share-note]', el);
    const paintNote = () => {
      const a = ed.audience;
      note.textContent = a.closeFriends && a.besties ? 'Visible to Close friends and Besties (16 people).' : a.closeFriends ? 'Visible to Close friends only (12 people).' : a.besties ? 'Visible to Besties only (4 people).' : 'Visible to everyone who follows you.';
    };
    paintNote();
    $$('[data-share-toggle]', el).forEach((sw) => sw.addEventListener('click', () => {
      const key = sw.dataset.shareToggle;
      ed.audience[key] = !ed.audience[key];
      sw.setAttribute('aria-checked', String(ed.audience[key]));
      haptic('light'); paintNote();
    }));
    $('[data-cancel]', el).addEventListener('click', () => dlg.close());
    $('[data-share-confirm]', el).addEventListener('click', () => {
      dlg.close();
      setTimeout(() => publishStory(), 60);
    });
  }
  function storyAudienceLabel(a) {
    return a.closeFriends && a.besties ? 'Close friends & Besties' : a.closeFriends ? 'Close friends' : a.besties ? 'Besties' : 'Everyone';
  }
  function publishStory() {
    const ed = state.editor; if (!ed) return;
    const a = ed.audience;
    const label = storyAudienceLabel(a);
    const restricted = a.closeFriends || a.besties;
    const item = { id: uid('st'), type: 'custom', photo: ed.photo, filter: ed.filter, caption: ed.caption.trim(), durMs: 6000, overlays: JSON.parse(JSON.stringify(ed.overlays)), strokes: JSON.parse(JSON.stringify(ed.strokes)) };
    const own = storyFor('me');
    if (own) { own.items.unshift(item); own.timeLabel = 'now'; own.audience = restricted ? 'close' : 'everyone'; own.audienceLabel = label; }
    else { storyTray.unshift({ userId: 'me', timeLabel: 'now', audience: restricted ? 'close' : 'everyone', audienceLabel: label, items: [item] }); }
    haptic('confirm');
    state.restoreScrollY = state.editorScrollY;
    closeEditor(true);
    goBack();
    toast('Shared to your story' + (restricted ? ' · ' + label : ''));
  }

  /* =====================================================================
     Reel recorder (create flow: timer, effects, audio picker, preview)
     ===================================================================== */
  const REC_SCENES = ['waves', 'golden', 'falls', 'paddle', 'concert'];
  const REC_MAX_MS = 15000;
  const RING_C = 2 * Math.PI * 40;

  function openRecorder() {
    if (state.recorder) return;
    const el = document.createElement('div');
    el.className = 'recorder on-dark';
    el.innerHTML = `<div class="recorder__top"><button class="icon-btn" type="button" data-rec-close aria-label="Close reel recorder" title="Close">${ico('close')}</button><span class="recorder__step" data-rec-step></span><span style="width:44px" aria-hidden="true"></span></div>
      <div class="recorder__body" data-rec-body></div>`;
    $('#stage-root').appendChild(el);
    syncInert();
    const rec = state.recorder = { el, body: $('[data-rec-body]', el), stepTitle: $('[data-rec-step]', el), step: 'record', scene: 'waves', filter: 'original', recording: false, elapsed: 0, durMs: 0, raf: 0, lastTs: 0, audioId: 'a-soft', caption: '', dirty: false, closed: false };
    $('[data-rec-close]', el).addEventListener('click', requestCloseRecorder);
    renderRecorderBody();
  }
  function closeRecorder(force) {
    const rec = state.recorder; if (!rec) return;
    rec.closed = true;
    if (rec.raf) cancelAnimationFrame(rec.raf);
    rec.el.remove();
    state.recorder = null;
    syncInert();
  }
  function requestCloseRecorder() {
    const rec = state.recorder; if (!rec) return;
    if (!rec.dirty && !rec.recording) { closeRecorder(); return; }
    confirmDialog({
      title: 'Discard this reel?', body: 'Your recording, audio choice and caption will be lost.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true,
      onConfirm: () => closeRecorder(true), onCancel: () => { /* keep editing */ }
    });
  }
  function renderRecorderBody() {
    const rec = state.recorder; if (!rec) return;
    const recStep = rec.step === 'record';
    rec.stepTitle.textContent = recStep ? 'Record reel' : 'Preview reel';
    if (recStep) {
      const media = M[rec.scene];
      rec.body.innerHTML = `<div class="recorder__frame${rec.recording ? ' is-recording' : ''}" data-rec-frame>
          <img class="recorder__media" data-rec-media src="${media.src}" alt="${esc(media.alt)}" draggable="false" style="filter:${filterCss(rec.filter)}">
          <div class="recorder__topscrim"></div><div class="recorder__bottomsur"></div>
          <span class="recorder__timer"><span class="recorder__recdot" aria-hidden="true"></span><span data-rec-timer>${mmss(rec.elapsed)}</span> / 00:15</span>
          <div class="recorder__scenes" role="group" aria-label="Choose a scene">${REC_SCENES.map((s) => `<button class="recorder__scene${s === rec.scene ? ' is-on' : ''}" type="button" data-rec-scene="${s}" aria-pressed="${s === rec.scene}" aria-label="Scene: ${esc(M[s].alt)}"><img src="${M[s].src}" width="48" height="48" alt="" loading="lazy"></button>`).join('')}</div>
          <div class="recorder__recordrow">
            <button class="recorder__rec" type="button" data-rec-btn aria-pressed="${rec.recording}" aria-label="${rec.recording ? 'Stop recording' : 'Start recording'}">
              <svg class="recorder__recring" viewBox="0 0 86 86" aria-hidden="true"><circle cx="43" cy="43" r="40" stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${(RING_C * (1 - clamp(rec.elapsed / REC_MAX_MS, 0, 1))).toFixed(1)}" data-rec-ring/></svg>
            </button>
          </div>
        </div>
        <div class="recorder__intro"><h2>${rec.recording ? 'Recording…' : 'Record a reel'}</h2><p>${rec.recording ? 'Tap the square to stop. Maximum length is 15 seconds.' : 'Pick a scene, tap the button and record up to 15 seconds. Add an effect before or after.'}</p></div>
        <div class="recorder__filters" role="group" aria-label="Effect"><span class="recorder__field-label" style="margin:0 4px 0 0;align-self:center">Effect</span>${FILTERS.map((f) => `<button class="chip" type="button" data-rec-filter="${f.id}" aria-pressed="${rec.filter === f.id}">${f.label}</button>`).join('')}</div>`;
    } else {
      const track = AUDIO_TRACKS.find((t) => t.id === rec.audioId) || AUDIO_TRACKS[0];
      const flt = FILTERS.find((f) => f.id === rec.filter) || FILTERS[0];
      const media = M[rec.scene];
      rec.body.innerHTML = `<div class="recorder__preview-wrap">
          <div class="recorder__preview-frame">
            <img class="recorder__preview-media" src="${media.src}" alt="${esc(media.alt)}" draggable="false" style="filter:${filterCss(rec.filter)}">
            <div class="recorder__preview-meta"><span class="reel__handle">@mira</span><p class="reel__caption" data-rec-cap-preview>${esc(rec.caption || 'Your caption appears here.')}</p><div class="reel__audio" style="margin-top:6px">${ico('music')}<span style="font-size:var(--fs-caption);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px">${esc(track.title)} · ${esc(track.artist)}</span></div></div>
          </div>
          <div class="recorder__side">
            <div><label class="recorder__field-label" for="rec-caption-input">Caption</label><textarea class="textarea input--dark" id="rec-caption-input" data-rec-caption rows="2" maxlength="150" placeholder="Write a caption…">${esc(rec.caption)}</textarea></div>
            <div><div class="recorder__field-label">Audio · pick a track</div><div class="audio-list" role="radiogroup" aria-label="Audio track">${AUDIO_TRACKS.map((t) => `<button class="audio-opt" type="button" role="radio" data-rec-audio="${t.id}" aria-checked="${rec.audioId === t.id}"><span class="audio-opt__art">${ico('music')}</span><span class="audio-opt__meta"><span class="audio-opt__title">${esc(t.title)}</span><span class="audio-opt__sub">${esc(t.artist)}${t.len ? ' · ' + t.len : ''}</span></span><span class="audio-opt__check">${ico('check')}</span></button>`).join('')}</div></div>
            <p class="field__hint" style="color:var(--stage-ink-2)">${mmss(rec.durMs)} recorded · ${esc(flt.label)} effect · ${esc(track.title)} by ${esc(track.artist)}</p>
          </div>
        </div>
        <div class="recorder__actions"><button class="btn btn--secondary" type="button" data-rec-retake>${ico('camera', 'icon--20')} Retake</button><button class="btn btn--primary" type="button" data-rec-post>Post reel</button></div>`;
    }
    attachRecorderEvents();
  }
  function attachRecorderEvents() {
    const rec = state.recorder; if (!rec) return;
    const body = rec.body;
    $$('[data-rec-scene]', body).forEach((b) => b.addEventListener('click', () => {
      if (rec.recording) return;
      rec.scene = b.dataset.recScene; rec.dirty = true; haptic('light');
      const media = $('[data-rec-media]', body); if (media) { media.src = M[rec.scene].src; media.alt = M[rec.scene].alt; }
      $$('[data-rec-scene]', body).forEach((x) => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
    }));
    $$('[data-rec-filter]', body).forEach((b) => b.addEventListener('click', () => {
      rec.filter = b.dataset.recFilter; rec.dirty = true; haptic('light');
      const media = $('[data-rec-media]', body); if (media) media.style.filter = filterCss(rec.filter);
      $$('[data-rec-filter]', body).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }));
    const recBtn = $('[data-rec-btn]', body);
    if (recBtn) recBtn.addEventListener('click', () => { if (rec.recording) stopRecording(false); else startRecording(); });

    const retake = $('[data-rec-retake]', body);
    if (retake) retake.addEventListener('click', () => {
      rec.step = 'record'; rec.recording = false; rec.elapsed = 0; rec.durMs = 0; rec.dirty = true;
      renderRecorderBody(); haptic('light');
      announce('Back to recording');
    });
    const post = $('[data-rec-post]', body);
    if (post) post.addEventListener('click', postRecorderReel);
    const capInput = $('[data-rec-caption]', body);
    if (capInput) capInput.addEventListener('input', () => {
      rec.caption = capInput.value; rec.dirty = true;
      const p = $('[data-rec-cap-preview]', body); if (p) p.textContent = rec.caption || 'Your caption appears here.';
    });
    $$('[data-rec-audio]', body).forEach((b) => b.addEventListener('click', () => {
      rec.audioId = b.dataset.recAudio; rec.dirty = true; haptic('light');
      $$('[data-rec-audio]', body).forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      // re-render side meta only
      const wrap = $('.recorder__preview-wrap', body);
      if (wrap) { const side = $('.recorder__side', body); const st = side ? side.scrollTop : 0; const step = rec.step; rec.step = 'edit'; renderRecorderBody(); const s2 = state.recorder && $('.recorder__side', state.recorder.body); if (s2) s2.scrollTop = st; if (state.recorder) state.recorder.step = step; }
    }));
  }
  function recPaintTimer() {
    const rec = state.recorder; if (!rec) return;
    const t = $('[data-rec-timer]', rec.body); if (t) t.textContent = mmss(rec.elapsed);
    const ring = $('[data-rec-ring]', rec.body);
    if (ring) ring.setAttribute('stroke-dashoffset', String(RING_C * (1 - clamp(rec.elapsed / REC_MAX_MS, 0, 1))));
  }
  function startRecording() {
    const rec = state.recorder; if (!rec || rec.recording) return;
    rec.recording = true; rec.elapsed = 0; rec.lastTs = performance.now();
    const frame = $('[data-rec-frame]', rec.body); if (frame) frame.classList.add('is-recording');
    const btn = $('[data-rec-btn]', rec.body); if (btn) { btn.setAttribute('aria-pressed', 'true'); btn.setAttribute('aria-label', 'Stop recording'); }
    $$('[data-rec-scene]', rec.body).forEach((b) => { b.disabled = true; });
    $$('[data-rec-filter]', rec.body).forEach((b) => { b.disabled = true; });
    haptic('confirm'); announce('Recording started');
    const tick = (ts) => {
      const cur = state.recorder; if (!cur || !cur.recording) return;
      cur.elapsed += Math.min(100, Math.max(0, ts - cur.lastTs)); cur.lastTs = ts;
      if (cur.elapsed >= REC_MAX_MS) { cur.elapsed = REC_MAX_MS; recPaintTimer(); stopRecording(true); return; }
      recPaintTimer();
      cur.raf = requestAnimationFrame(tick);
    };
    rec.raf = requestAnimationFrame(tick);
  }
  function stopRecording(auto) {
    const rec = state.recorder; if (!rec || !rec.recording) return;
    rec.recording = false;
    if (rec.raf) { cancelAnimationFrame(rec.raf); rec.raf = 0; }
    if (rec.elapsed < 1200 && !auto) {
      rec.elapsed = 0; recPaintTimer();
      const frame = $('[data-rec-frame]', rec.body); if (frame) frame.classList.remove('is-recording');
      const btn = $('[data-rec-btn]', rec.body); if (btn) { btn.setAttribute('aria-pressed', 'false'); btn.setAttribute('aria-label', 'Start recording'); }
      $$('[data-rec-scene]', rec.body).forEach((b) => { b.disabled = false; });
      $$('[data-rec-filter]', rec.body).forEach((b) => { b.disabled = false; });
      toast('Hold a little longer to record a reel.');
      return;
    }
    rec.durMs = Math.max(1200, Math.min(REC_MAX_MS, Math.round(rec.elapsed)));
    rec.dirty = true;
    haptic('confirm');
    rec.step = 'edit';
    renderRecorderBody();
    announce('Recording finished. Preview your reel.');
  }
  function postRecorderReel() {
    const rec = state.recorder; if (!rec) return;
    const track = AUDIO_TRACKS.find((t) => t.id === rec.audioId) || AUDIO_TRACKS[0];
    const id = uid('r');
    const nr = { id, authorId: 'me', photo: rec.scene, caption: rec.caption.trim() || 'New reel', audio: track.title + ' · ' + track.artist, audioId: track.id, durMs: rec.durMs || 8000, likes: 0, liked: false, commentsCount: 0, shares: 0, saved: false, views: 0, tags: ['Weekends'], kb: 14, timeLabel: 'now' };
    reels.unshift(nr);
    comments[id] = [];
    haptic('confirm');
    closeRecorder(true);
    const hash = '#/reels/' + id;
    if (location.hash === hash) handleRoute(); else location.hash = hash;
    toast('Reel shared');
  }

  /* =====================================================================
     Global click delegation
     ===================================================================== */
  function handleAct(act, el, e) {
    const ds = el.dataset;
    switch (act) {
      case 'toggle-theme': toggleTheme(); break;
      case 'open-create': openCreateChooser(); break;
      case 'open-profile': {
        const id = ds.user;
        if (layers.length) closeAllLayersSilently();
        navigate(id === 'me' ? '#/profile' : '#/u/' + user(id).handle);
        break;
      }
      case 'open-story': openStory(ds.user, {}); break;
      case 'open-editor': navigate('#/editor'); break;
      case 'open-activity': navigate('#/activity'); break;
      case 'back': if (history.length > 1) history.back(); else navigate('#/home'); break;
      case 'toggle-follow': toggleFollow(ds.user); break;
      case 'follow-badge': toggleFollow(ds.user); break;
      case 'follow-row': toggleFollow(ds.user); break;
      case 'like-post': likePost(ds.post); break;
      case 'save-post': toggleSavePost(ds.post); break;
      case 'carousel-prev': carouselGo(ds.post, -1); break;
      case 'carousel-next': carouselGo(ds.post, 1); break;
      case 'detail-prev': if (detailEmbla) detailEmbla.scrollPrev(); break;
      case 'detail-next': if (detailEmbla) detailEmbla.scrollNext(); break;
      case 'toggle-caption': {
        const cap = $(`[data-caption="${ds.post}"]`);
        if (!cap) break;
        const open = !cap.classList.contains('is-open');
        cap.classList.toggle('is-open', open);
        el.textContent = open ? 'less' : 'more';
        el.setAttribute('aria-expanded', String(open));
        break;
      }
      case 'open-comments': openComments(ds.target); break;
      case 'open-comments-reply': openComments(ds.target, { replyTo: { cid: ds.cid, parent: ds.cid, handle: ds.handle } }); break;
      case 'reply-comment': {
        if (commentSheet && commentSheet.targetId === ds.target) {
          setReplyChip({ cid: ds.cid, parent: ds.cid, handle: ds.handle });
          const inp = $('#comment-input', commentSheet.el); if (inp) inp.focus();
        } else {
          openComments(ds.target, { replyTo: { cid: ds.cid, parent: ds.cid, handle: ds.handle } });
        }
        break;
      }
      case 'like-comment': likeComment(ds.target, ds.cid, ds.parent || null); break;
      case 'open-share': openShareSheet(ds.kind, ds.target); break;
      case 'save-reel': toggleSaveReel(ds.reel); break;
      case 'like-reel': likeReel(ds.reel, {}); break;
      case 'toggle-mute': toggleMute(); break;
      case 'reels-search': state.focusSearch = true; navigate('#/explore'); if (state.exploreTab !== 'discover') state.exploreTab = 'discover'; break;
      case 'reel-step': if (reelsCtl) reelsCtl.step(Number(ds.dir)); break;
      case 'reel-openchat': { const r = reelById(ds.reel); if (r) openChatDialog(r.authorId, { context: 'Reel: “' + r.caption.slice(0, 52) + (r.caption.length > 52 ? '…' : '') + '”' }); break; }
      case 'toggle-reel-caption': {
        const cap = $(`[data-reel-caption="${ds.reel}"]`);
        if (!cap) break;
        const open = !cap.classList.contains('is-open');
        cap.classList.toggle('is-open', open);
        el.textContent = open ? 'less' : 'more';
        el.setAttribute('aria-expanded', String(open));
        break;
      }
      case 'open-tile': {
        if (ds.kind === 'reel') navigate('#/reels/' + ds.id);
        else openPostDetail(ds.id);
        break;
      }
      case 'explore-clear': {
        const inp = $('#explore-search'); if (inp) inp.value = '';
        state.exploreQuery = ''; el.hidden = true; renderExploreBody();
        if (inp) inp.focus();
        break;
      }
      case 'explore-chip': state.exploreChip = ds.chip; $$('[data-act="explore-chip"]').forEach((b) => b.setAttribute('aria-pressed', String(b === el))); renderExploreBody(); haptic('light'); break;
      case 'explore-reset': state.exploreQuery = ''; state.exploreChip = 'All'; state.focusSearch = true; renderExplore(); break;
      case 'close-detail': { const l = layers[layers.length - 1]; if (l) l.close(false); break; }
      case 'post-menu': openPostMenu(ds.post); break;
      case 'insight-post': openPostInsights(ds.post); break;
      case 'insight-story': openStoryInsights(); break;
      case 'sponsor-cta': toast('Demo link: fjordandpine.example would open in a new tab.'); break;
      case 'open-people': openPeopleList(ds.kind, ds.user); break;
      case 'edit-profile': openEditProfile(); break;
      case 'share-profile': shareProfile(); break;
      case 'new-highlight': openNewHighlight(); break;
      case 'open-highlight': openStory(ds.user, { highlight: ds.hl }); break;
      case 'open-photo': openPhotoLightbox(ds.photo, M[ds.photo] ? M[ds.photo].alt : ''); break;
      case 'message-user': openChatDialog(ds.user); break;
      case 'saved-collection': state.savedCollection = ds.collection; renderSaved(); haptic('light'); break;
      case 'goto-explore': navigate('#/explore'); break;
      case 'unsave-item': unsaveItem(ds.kind, ds.id); break;
      case 'activity-row': openNotification(ds.id, el.closest('.act-row')); break;
      case 'activity-filter': state.activityFilter = ds.filter; renderActivity(); haptic('light'); break;
      case 'activity-read-all': {
        notifications.forEach((n) => { n.unread = false; });
        refreshUnreadUi(); renderTopbar(parseHash());
        toast('All activity marked as read');
        break;
      }
      case 'open-create-post': openCreatePost(); break;
      case 'open-recorder': openRecorder(); break;
      default: break;
    }
  }
  document.addEventListener('click', (e) => {
    const segOpt = e.target.closest('[data-seg-opt]');
    if (segOpt) {
      const name = segOpt.dataset.segOpt, value = segOpt.dataset.value;
      if (name === 'feed-tab') {
        if (state.feedTab === value) return;
        state.feedTab = value; updateSeg(name, value); haptic('light');
        destroyCarousels();
        const feed = $('#feed');
        if (feed) { feed.innerHTML = feedPosts().map(postCardHtml).join(''); initCarousels(feed); bindFeed(feed); }
      } else if (name === 'explore-tab') {
        if (state.exploreTab === value) return;
        state.exploreTab = value; updateSeg(name, value); haptic('light');
        const wrap = $('#explore-chips-wrap');
        if (wrap) wrap.innerHTML = value === 'discover' ? `<div class="chips explore__chips" role="group" aria-label="Discover topics">${EXPLORE_CHIPS.map((c) => `<button class="chip" type="button" data-act="explore-chip" data-chip="${c}" aria-pressed="${state.exploreChip === c}">${c}</button>`).join('')}</div>` : '';
        renderExploreBody();
      } else if (name === 'profile-tab') {
        if (state.profileTab === value) return;
        switchProfileTab(value); haptic('light');
      }
      return;
    }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    if (el.tagName === 'A') {
      // let hash links navigate; still run non-navigation actions
    }
    if (el.disabled) return;
    handleAct(el.dataset.act, el, e);
  });
  document.addEventListener('keydown', (e) => {
    const segOpt = e.target.closest && e.target.closest('.seg__opt');
    if (segOpt && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) >= 0) {
      e.preventDefault();
      const seg = segOpt.closest('.seg');
      const opts = $$('.seg__opt', seg);
      let i = opts.indexOf(segOpt);
      if (e.key === 'ArrowLeft') i = (i - 1 + opts.length) % opts.length;
      else if (e.key === 'ArrowRight') i = (i + 1) % opts.length;
      else if (e.key === 'Home') i = 0; else i = opts.length - 1;
      opts[i].focus(); opts[i].click();
      return;
    }
    if (e.key === 'Tab') { trapTab(e); return; }
    const inField = e.target.closest && e.target.closest('input, textarea, [contenteditable="true"], select');
    if (e.key === 'Escape') {
      if (layers.length) {
        const top = layers[layers.length - 1];
        if (top.opts.dismissible !== false) { e.preventDefault(); top.close(false); }
        return;
      }
      if (state.story) {
        e.preventDefault();
        if (state.story.replyOpen) { const btn = $('[data-story-reply-open]', state.story.layer); if (btn) btn.click(); }
        else closeStoryByUi();
        return;
      }
      if (state.editor) { e.preventDefault(); requestCloseEditor(); return; }
      if (state.recorder) { e.preventDefault(); requestCloseRecorder(); return; }
      return;
    }
    if (inField) return;
    // Story keyboard controls
    if (state.story && !layers.length) {
      const s = state.story;
      if (e.key === 'ArrowRight') { e.preventDefault(); s.nextItem(false); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); s.prevItem(); }
      else if (e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); s.setPaused(s.pauseReasons.has('key'), 'key'); }
      return;
    }
    if (state.editor || state.recorder) return;
    // Search shortcut
    if (!layers.length && (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'))) {
      e.preventDefault();
      state.focusSearch = true;
      if (state.currentView !== 'explore') navigate('#/explore');
      else { const inp = $('#explore-search'); if (inp) inp.focus(); state.focusSearch = false; }
      return;
    }
    // Reels keyboard controls
    if (state.currentView === 'reels' && reelsCtl && !layers.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); reelsCtl.step(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); reelsCtl.step(-1); }
      else if (e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); reelsCtl.togglePause(); }
      else if (e.key.toLowerCase() === 'm') { e.preventDefault(); toggleMute(); }
      else if (e.key.toLowerCase() === 'l') { e.preventDefault(); const r = reels[reelsCtl.activeIndex()]; if (r) likeReel(r.id, {}); }
    }
  });

  /* =====================================================================
     History + init
     ===================================================================== */
  window.addEventListener('hashchange', () => {
    if (layers.length) closeAllLayersSilently();
    handleRoute();
  });
  window.addEventListener('popstate', () => {
    if (ignoreNextPop) { ignoreNextPop = false; return; }
    if (layers.length) {
      const top = layers[layers.length - 1];
      if (top.opts.dismissible !== false) top.close(true);
    }
  });
  function init() {
    initTheme();
    initDockYou();
    syncRailBell();
    state.firstRoute = true;
    handleRoute();
    if (mqReduce.addEventListener) mqReduce.addEventListener('change', () => { $$('.reel').forEach((el) => el.classList.toggle('is-reduced', reduced())); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
