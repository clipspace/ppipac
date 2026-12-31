/* Orbit chat extras, standalone mock prototype.
   Self-contained: no network, no third-party runtime library, local fixtures only. */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const icon = (name, cls = '', size = 18) => `<svg class="ic ${cls}" width="${size}" height="${size}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmt = (sec) => {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
  };
  const nowTime = () => {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };
  let idSeq = 100;
  const uid = (prefix = 'm') => `${prefix}-${++idSeq}`;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const haptic = (ms = 8) => {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) { /* optional */ }
  };
  const prefersReduced = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
  };
  const reducedNow = () => state.reducedMotion;

  const PHOTOS = [
    { id: 'sq-fjord', src: '../assets/photos/sq-fjord.webp', name: 'Fjord lookout', kind: 'photo' },
    { id: 'sq-valley', src: '../assets/photos/sq-valley.webp', name: 'Valley trail', kind: 'photo' },
    { id: 'sq-lighthouse', src: '../assets/photos/sq-lighthouse.webp', name: 'Old lighthouse', kind: 'photo' },
    { id: 'sq-road', src: '../assets/photos/sq-road.webp', name: 'Road to the harbour', kind: 'photo' },
    { id: 'sq-waves', src: '../assets/photos/sq-waves.webp', name: 'Low tide', kind: 'photo' },
    { id: 'sq-cafe', src: '../assets/photos/sq-cafe.webp', name: 'Café window', kind: 'photo' },
    { id: 'sq-golden', src: '../assets/photos/sq-golden.webp', name: 'Golden hour', kind: 'photo' },
    { id: 'sq-falls', src: '../assets/photos/sq-falls.webp', name: 'Waterfall stop', kind: 'video', dur: '0:14' },
    { id: 'sq-latte', src: '../assets/photos/sq-latte.webp', name: 'Flat white', kind: 'photo' },
    { id: 'sq-pourover', src: '../assets/photos/sq-pourover.webp', name: 'Pour over', kind: 'photo' },
    { id: 'sq-deer', src: '../assets/photos/sq-deer.webp', name: 'Deer in the pines', kind: 'photo' },
    { id: 'reel-waves', src: '../assets/photos/reel-waves.webp', name: 'Harbour waves', kind: 'video', dur: '0:09' },
    { id: 'sq-camera', src: '../assets/photos/sq-camera.webp', name: 'Camera bag', kind: 'photo' },
  ];

  const CONTACTS = [
    { id: 'tomas', name: 'Tomáš', handle: '@tomas', initials: 'T', tone: 4, note: 'Trail guide' },
    { id: 'anna', name: 'Anna', handle: '@anna', initials: 'A', tone: 3, note: 'Photo club' },
    { id: 'david', name: 'David', handle: '@david', initials: 'D', tone: 6, note: 'Coffee stop' },
    { id: 'petra', name: 'Petra', handle: '@petra', initials: 'P', tone: 5, note: 'Harbour walks' },
  ];

  const FORWARD_CHATS = [
    { id: 'mira', name: 'Mira', initials: 'M', tone: 2, sub: 'Online' },
    { id: 'tomas', name: 'Tomáš', initials: 'T', tone: 4, sub: 'Last seen 09:04' },
    { id: 'anna', name: 'Anna', initials: 'A', tone: 3, sub: 'Last seen yesterday' },
    { id: 'club', name: 'Klub čtenářů', initials: 'KČ', tone: 5, sub: '8 members' },
  ];

  const FILES = [
    { id: 'trail-pdf', name: 'Harbour trail map.pdf', meta: '2.4 MB, PDF' },
    { id: 'weekend-doc', name: 'Weekend plan.docx', meta: '48 KB, Document' },
    { id: 'packing-xls', name: 'Packing list.xlsx', meta: '22 KB, Spreadsheet' },
    { id: 'memo-m4a', name: 'Voice memo.m4a', meta: '1.1 MB, Audio' },
  ];

  const STICKERS = [
    { id: 'on-my-way', label: 'On my way', tone: 1, text: 'On my way', sub: '10 min' },
    { id: 'coffee-first', label: 'Coffee first', tone: 2, text: 'Coffee', sub: 'first' },
    { id: 'harbour-walk', label: 'Harbour walk', tone: 5, text: 'Harbour', sub: 'walk' },
    { id: 'big-yes', label: 'Big yes', tone: 3, text: 'Big', sub: 'yes' },
    { id: 'almost-there', label: 'Almost there', tone: 4, text: 'Almost', sub: 'there' },
    { id: 'good-night', label: 'Good night', tone: 6, text: 'Good', sub: 'night' },
  ];

  const GIFS = [
    { id: 'gif-waves', src: '../assets/photos/reel-waves.webp', label: 'Waves loop' },
    { id: 'gif-falls', src: '../assets/photos/reel-falls.webp', label: 'Falls loop' },
    { id: 'gif-concert', src: '../assets/photos/reel-concert.webp', label: 'Concert lights' },
    { id: 'gif-golden', src: '../assets/photos/reel-golden.webp', label: 'Golden hour' },
  ];

  const EMOJI_SET = ['😀', '😂', '😍', '😎', '🤔', '😴', '😢', '😮', '❤️', '🔥', '🙏', '✨', '☕', '🌊', '📍', '📷', '🍀', '🎉'];
  const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '🔥'];
  const REACTION_NAMES = {
    '❤️': 'love', '😂': 'laugh', '😮': 'wow', '😢': 'sad', '🙏': 'thanks', '🔥': 'fire',
    '😀': 'smile', '😍': 'heart eyes', '😎': 'cool', '🤔': 'thinking', '😴': 'sleepy',
    '✨': 'sparkles', '☕': 'coffee', '🌊': 'wave', '📍': 'pin', '📷': 'camera', '🍀': 'clover', '🎉': 'party',
  };
  const REACTION_ART = {
    '❤️': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3S4.6 15.7 4.6 10.3A4.1 4.1 0 0 1 12 7.8a4.1 4.1 0 0 1 7.4 2.5c0 5.4-7.4 10-7.4 10z" fill="#E5484D"/><path d="M8.2 9.5c.3-.9 1.1-1.5 2-1.5" stroke="#fff" stroke-opacity=".55" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>',
    '😂': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><path d="M7.4 9.2l2.2 1.8-2.2 1.8M16.6 9.2l-2.2 1.8 2.2 1.8" fill="none" stroke="#3B2A12" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.2 13.6h9.6c-.4 3.1-2.4 4.6-4.8 4.6s-4.4-1.5-4.8-4.6z" fill="#3B2A12"/><path d="M8.6 14.2h6.8c-.2.9-.7 1.5-1.4 1.9H10c-.7-.4-1.2-1-1.4-1.9z" fill="#fff"/><path d="M4.9 13.9c-1 1.2-1.1 2.4-.2 3.1.9.6 2 .1 2.7-1.1" fill="#5BB8F5"/></svg>',
    '😮': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><circle cx="8.7" cy="10" r="1.2" fill="#3B2A12"/><circle cx="15.3" cy="10" r="1.2" fill="#3B2A12"/><path d="M7.3 7.4c.9-.6 1.9-.6 2.6-.1M16.7 7.4c-.9-.6-1.9-.6-2.6-.1" stroke="#3B2A12" stroke-width="1.3" stroke-linecap="round" fill="none"/><ellipse cx="12" cy="15.3" rx="2.3" ry="2.8" fill="#3B2A12"/><ellipse cx="12" cy="16.2" rx="1.2" ry="1.3" fill="#E5484D"/></svg>',
    '😢': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><circle cx="8.7" cy="10.3" r="1.2" fill="#3B2A12"/><circle cx="15.3" cy="10.3" r="1.2" fill="#3B2A12"/><path d="M6.8 7.8c.9-.7 1.9-.8 2.8-.4M17.2 7.8c-.9-.7-1.9-.8-2.8-.4" stroke="#3B2A12" stroke-width="1.3" stroke-linecap="round" fill="none"/><path d="M8.5 16.7c1.2-2.1 5.8-2.1 7 0" stroke="#3B2A12" stroke-width="1.7" stroke-linecap="round" fill="none"/><path d="M16.2 12.2c.9 1.5 1.4 2.4 1.4 3a1.4 1.4 0 0 1-2.8 0c0-.6.5-1.5 1.4-3z" fill="#5BB8F5"/></svg>',
    '🙏': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.1 3.7c.9-.9 2.2-.8 2.9.3l1.3 1.9-3 8.5-2.8-2.1 1-6.3c.1-.9.3-1.7.6-2.3z" fill="#F2B56B"/><path d="M13.9 3.7c-.9-.9-2.2-.8-2.9.3l1.1 1.9 3.1 8.5 2.7-2.1-1-6.3c-.1-.9-.3-1.7-.7-2.3z" fill="#E8A15B"/><path d="M8.5 13.7l3 2.1 3-2.1 2.2 3.5-5.2 3.1-5.1-3.1z" fill="#5B8DEF"/><path d="M12 7.8v6" stroke="#C6803F" stroke-width="1.1" stroke-linecap="round"/></svg>',
    '🔥': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.6 3.3c.3 2.8 3.8 4.5 3.8 8.5a4.4 4.4 0 0 1-8.8 0c0-1.5.7-2.9 1.7-4.3.3 1.2.9 1.8 1.6 2.2.3-2.7 1-4.7 1.7-6.4z" fill="#F07A2B"/><path d="M12.1 10.2c.3 1.5 1.9 2.3 1.9 4.3a2 2 0 0 1-4 0c0-1.1.6-2.1 1.2-2.9.1.6.4 1 .8 1.2 0-1 .1-1.8.1-2.6z" fill="#F7C948"/></svg>',
    '😀': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><circle cx="8.7" cy="9.8" r="1.25" fill="#3B2A12"/><circle cx="15.3" cy="9.8" r="1.25" fill="#3B2A12"/><path d="M7.4 13.4c1.2 2.9 8 2.9 9.2 0z" fill="#3B2A12"/><path d="M8.9 14.5c1.4.9 4.8.9 6.2 0" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>',
    '😍': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><path d="M8.6 8.3l1.2 1.5 1.1-1.5c.3-.4.3-.9-.1-1.2-.4-.3-.9-.2-1.2.2-.3-.4-.8-.5-1.2-.2-.4.3-.4.8.2 1.2zM14.8 8.3l1.2 1.5 1.1-1.5c.3-.4.3-.9-.1-1.2-.4-.3-.9-.2-1.2.2-.3-.4-.8-.5-1.2-.2-.4.3-.4.8.2 1.2z" fill="#E5484D"/><path d="M8.2 13.5c1.4 2.6 6.2 2.6 7.6 0z" fill="#3B2A12"/><path d="M9.6 14.5c1.2.7 3.6.7 4.8 0" stroke="#fff" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>',
    '😎': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><rect x="5.9" y="8.9" width="5.3" height="3.8" rx="1.5" fill="#1B1D22"/><rect x="12.8" y="8.9" width="5.3" height="3.8" rx="1.5" fill="#1B1D22"/><path d="M11.2 10.4h1.6M5.9 10.2l-1.9.5M18.1 10.2l1.9.5" stroke="#1B1D22" stroke-width="1.3" stroke-linecap="round"/><path d="M8.6 15.3c1.6 1.5 5.2 1.5 6.8 0" stroke="#3B2A12" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>',
    '🤔': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><circle cx="8.8" cy="10.3" r="1.15" fill="#3B2A12"/><circle cx="15.2" cy="10.3" r="1.15" fill="#3B2A12"/><path d="M6.8 7.1c1.1-.5 2.3-.4 3.1.2M14.4 6.6c1.1-.1 2.2.3 2.9 1.1" stroke="#3B2A12" stroke-width="1.3" stroke-linecap="round" fill="none"/><path d="M9.2 15.5c1.1-.7 3.2-.7 4.2 0" stroke="#3B2A12" stroke-width="1.6" stroke-linecap="round" fill="none"/><path d="M17.6 13.4l1.6 2.3h-2.1" stroke="#3B2A12" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    '😴': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#F7C948"/><path d="M6.8 10.4c.8.9 1.7.9 2.5 0M14.7 10.4c.8.9 1.7.9 2.5 0" stroke="#3B2A12" stroke-width="1.5" stroke-linecap="round" fill="none"/><ellipse cx="12" cy="15.3" rx="1.7" ry="1.9" fill="#3B2A12"/><path d="M17.3 4.8h3l-3 3.5h3" stroke="#5BB8F5" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    '✨': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3.5l1.7 4.8 4.8 1.7-4.8 1.7L10 16.5l-1.7-4.8L3.5 10l4.8-1.7z" fill="#F7C948"/><path d="M18 12.8l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" fill="#5BB8F5"/><circle cx="18.5" cy="5.5" r="1.4" fill="#F07A2B"/><circle cx="5.4" cy="18.4" r="1.2" fill="#5BB8F5"/></svg>',
    '☕': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9.5h12v5.2a4.3 4.3 0 0 1-4.3 4.3H8.8a4.3 4.3 0 0 1-4.3-4.3z" fill="#F3F5F8" stroke="#8A94A3" stroke-width="1.3"/><path d="M16.5 10.8h1.4a2.3 2.3 0 0 1 0 4.6h-1.4" fill="none" stroke="#8A94A3" stroke-width="1.3"/><ellipse cx="10.5" cy="9.8" rx="4.8" ry="1.5" fill="#8A5A2B"/><path d="M8.2 4.6c-.7.9.7 1.6 0 2.6M11.6 4.3c-.7.9.7 1.6 0 2.6" stroke="#5BB8F5" stroke-width="1.3" stroke-linecap="round" fill="none"/><path d="M3.5 20.2h14" stroke="#8A94A3" stroke-width="1.3" stroke-linecap="round"/></svg>',
    '🌊': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.2 15.6c2.2-4.6 5.8-7.3 9.8-6.6 2.4.4 3.5 1.9 3 3.4-.4 1.2-1.7 1.6-2.5.9-.5-.4-.6-1-.3-1.6" fill="none" stroke="#2E8FD8" stroke-width="2.2" stroke-linecap="round"/><path d="M3.4 18.7c2.4 1.1 4.7.5 6.2-.6 1.7-1.3 3.1-.9 4.4.2 1.9 1.6 4.2.7 6.5-.7" fill="none" stroke="#5BB8F5" stroke-width="2" stroke-linecap="round"/><circle cx="17.8" cy="5.2" r="1.3" fill="#5BB8F5"/><circle cx="14.2" cy="3.7" r=".9" fill="#8DD0FA"/></svg>',
    '📍': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s6.3-5.3 6.3-10.5a6.3 6.3 0 1 0-12.6 0C5.7 15.7 12 21 12 21z" fill="#2F5CF0"/><circle cx="12" cy="10.4" r="2.4" fill="#fff"/></svg>',
    '📷': '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.3" y="7.2" width="17.4" height="11.6" rx="2.4" fill="#2F3A4C"/><path d="M8.2 7.2l1.2-2.3h5.2l1.2 2.3z" fill="#2F3A4C"/><circle cx="12" cy="13" r="3.6" fill="#8DD0FA"/><circle cx="12" cy="13" r="2" fill="#1B2533"/><circle cx="17.6" cy="9.8" r=".8" fill="#F7C948"/></svg>',
    '🍀': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12c-1.4-4-5.9-3.8-5.9-7 0-1.5 1.2-2.6 2.6-2.6 1.8 0 2.7 1.5 3.3 3.7.6-2.2 1.5-3.7 3.3-3.7 1.4 0 2.6 1.1 2.6 2.6 0 3.2-4.5 3-5.9 7z" fill="#3F9A58" transform="translate(-2.8 2.3)"/><path d="M12 12c-1.4-4-5.9-3.8-5.9-7 0-1.5 1.2-2.6 2.6-2.6 1.8 0 2.7 1.5 3.3 3.7.6-2.2 1.5-3.7 3.3-3.7 1.4 0 2.6 1.1 2.6 2.6 0 3.2-4.5 3-5.9 7z" fill="#48B26A" transform="translate(2.8 2.3)"/><path d="M12 13.5c1.2-3.4 4.9-3.1 4.9-5.8 0-1.2-1-2.2-2.2-2.2-1.5 0-2.3 1.3-2.7 3.1-.4-1.8-1.2-3.1-2.7-3.1-1.2 0-2.2 1-2.2 2.2 0 2.7 3.7 2.4 4.9 5.8z" fill="#3F9A58" transform="translate(0 -3.4)"/><path d="M12 13.8c0 3.2-.6 5.2-.4 6.8" stroke="#2F7A46" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
    '🎉': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.4 20.2l3.9-11.6 7 7z" fill="#F7C948"/><path d="M5.9 16.3l4.8 1.3M7.6 11.8l3.7 4.4" stroke="#F07A2B" stroke-width="1.3" stroke-linecap="round"/><path d="M14.4 11.2c1.7-2.4 4.1-1.7 4.9-4.2M12.9 7.8c2.1.5 3-1.1 5.2-.4M16.4 14.6c1.3-.4 2.5.4 3.4-.8" stroke="#5BB8F5" stroke-width="1.6" stroke-linecap="round" fill="none"/><circle cx="18.2" cy="5" r="1.3" fill="#E5484D"/><circle cx="19.9" cy="13.8" r="1.2" fill="#48B26A"/><rect x="12.1" y="13.1" width="2" height="2" rx=".5" fill="#E5484D" transform="rotate(28 13.1 14.1)"/><circle cx="15.7" cy="16.7" r="1.1" fill="#F7C948"/></svg>',
  };

  const ATTACH_TABS = [
    { id: 'gallery', label: 'Gallery', icon: 'image' },
    { id: 'camera', label: 'Camera', icon: 'camera' },
    { id: 'files', label: 'Files', icon: 'file' },
    { id: 'audio', label: 'Audio', icon: 'mic' },
    { id: 'stickers', label: 'Stickers', icon: 'sticker' },
    { id: 'poll', label: 'Poll', icon: 'poll' },
    { id: 'location', label: 'Location', icon: 'map-pin' },
    { id: 'contact', label: 'Contact', icon: 'user' },
  ];

  const SEED_WAVE = [5, 8, 12, 7, 16, 22, 10, 18, 24, 14, 9, 20, 26, 17, 11, 7, 19, 23, 13, 8, 15, 21, 12, 6, 10, 14, 9, 5];
  const WAVE_SETS = [
    [6, 10, 15, 9, 20, 14, 24, 12, 8, 18, 22, 11, 16, 7, 13, 21, 19, 9, 14, 23, 10, 6, 17, 12, 20, 8, 13, 6],
    [8, 12, 7, 18, 22, 14, 9, 24, 16, 11, 20, 13, 6, 15, 21, 10, 17, 9, 23, 12, 19, 8, 14, 20, 11, 7, 16, 9],
    [5, 9, 14, 20, 11, 23, 17, 8, 13, 21, 6, 18, 24, 12, 9, 15, 22, 10, 19, 7, 14, 20, 8, 16, 11, 13, 7, 5],
  ];
  let waveSeq = 0;

  const SCHEDULE_OPTIONS = [
    { id: '1h', label: 'In 1 hour', when: 'in 1 hour' },
    { id: 'evening', label: 'This evening, 18:00', when: 'this evening at 18:00' },
    { id: 'tomorrow', label: 'Tomorrow, 09:00', when: 'tomorrow at 09:00' },
    { id: 'monday', label: 'Next Monday, 09:00', when: 'next Monday at 09:00' },
  ];

  const MUTE_OPTIONS = [
    { id: '8h', label: 'For 8 hours', when: 'for 8 hours' },
    { id: '1w', label: 'For 1 week', when: 'for 1 week' },
    { id: 'always', label: 'Until I turn it back on', when: 'until you turn it back on' },
  ];

  const DISAPPEARING_OPTIONS = [
    { id: 'Off', label: 'Off', sub: 'Keep messages in the chat' },
    { id: '24 hours', label: '24 hours', sub: 'New messages disappear after a day' },
    { id: '7 days', label: '7 days', sub: 'New messages disappear after a week' },
    { id: '90 days', label: '90 days', sub: 'New messages disappear after 90 days' },
  ];

  /* ------------------------------------------------------------------ */
  /* Seed state                                                          */
  /* ------------------------------------------------------------------ */

  function seedMessages() {
    const liveStart = Date.now() - 212000;
    return [
      { id: 'mira-1', from: 'mira', kind: 'text', body: 'Morning! Still on for the harbour walk?', time: '09:12', reactions: [{ emoji: '❤️', users: ['me', 'mira'] }] },
      { id: 'me-1', from: 'me', kind: 'text', body: 'Yes. I\'ll bring the camera.', time: '09:12', status: 'read' },
      { id: 'mira-2', from: 'mira', kind: 'location', mode: 'static', place: 'Riverside market', address: 'Pier 4, Harbour district', coords: '50.0875, 14.4213', time: '09:13' },
      {
        id: 'mira-3', from: 'mira', kind: 'text', time: '09:16',
        body: 'Found the trail map if you want a preview.',
        link: { domain: 'harbourloop.example', title: 'Harbour Loop trail', desc: 'A 6 km walk past the market, old lighthouse and botanic garden.', image: '../assets/photos/sq-fjord.webp' },
      },
      { id: 'me-2', from: 'me', kind: 'location', mode: 'live', place: 'Harbour district', address: 'Sharing from Riverside market', coords: '50.0875, 14.4213', time: '09:18', liveStart, liveActive: true, liveMinutes: 15 },
      { id: 'mira-4', from: 'mira', kind: 'image', src: '../assets/photos/fjord.webp', alt: 'Fog over the fjord', caption: 'Last week\'s fog', time: '09:20' },
      {
        id: 'mira-5', from: 'mira', kind: 'voice', duration: 12, waveform: SEED_WAVE.slice(), time: '09:22',
        voiceText: 'I checked the weather. Clear until four, so let\'s start at the market and take the lighthouse path after lunch.',
      },
      { id: 'me-3', from: 'me', kind: 'text', body: 'The trail map is perfect. I\'ll meet you at 10.', replyTo: 'mira-3', time: '09:24', status: 'read' },
      {
        id: 'me-4', from: 'me', kind: 'poll', time: '09:25', status: 'read',
        poll: { question: 'Which day works for the walk?', options: [{ id: 'sat', label: 'Saturday', votes: 8 }, { id: 'sun', label: 'Sunday', votes: 4 }], multiple: false, myVotes: ['sat'], closed: true, ends: 'in 1 day' },
      },
      {
        id: 'mira-6', from: 'mira', kind: 'poll', time: '09:26',
        poll: {
          question: 'Where should we stop for lunch?',
          options: [{ id: 'market', label: 'Harbour market', votes: 5 }, { id: 'cafe', label: 'Riverside café', votes: 4 }, { id: 'lighthouse', label: 'Old lighthouse', votes: 1 }, { id: 'garden', label: 'Botanic garden', votes: 2 }],
          multiple: false, myVotes: [], closed: false, ends: 'in 1 day',
        },
      },
      { id: 'mira-7', from: 'mira', kind: 'viewOnce', src: '../assets/photos/sq-lighthouse.webp', alt: 'View from the lighthouse', caption: 'The view from the lighthouse', time: '09:27', viewed: false },
      { id: 'me-5', from: 'me', kind: 'call', callDir: 'out', duration: 134, time: '09:30', status: 'read' },
      { id: 'me-6', from: 'me', kind: 'text', body: 'Trying that photo again in a second.', time: '09:33', status: 'read' },
      { id: 'me-7', from: 'me', kind: 'image', src: '../assets/photos/road.webp', alt: 'Road to the harbour', caption: 'Road to the harbour', time: '09:34', status: 'failed', upload: 0, uploadError: 'Upload failed. Check your connection.' },
    ];
  }

  function initialState() {
    return {
      theme: 'light',
      dataSaver: false,
      reducedMotion: prefersReduced(),
      offline: false,
      failNextTranscribe: false,
      messages: seedMessages(),
      composer: { text: '', replyTo: null, editId: null },
      selectMode: false,
      selected: new Set(),
      pinnedChat: false,
      muted: false,
      muteChoice: '1w',
      muteLabel: '',
      archived: false,
      blocked: false,
      disappearing: 'Off',
      disappearingChoice: 'Off',
      permission: 'prompt',
      layer: null,
      previousFocus: null,
      returnFocus: null,
      attach: {
        tab: 'gallery',
        selectedPhotos: new Set(),
        selectedFiles: new Set(),
        cameraFacing: 'back',
        cameraShot: null,
        stickerTab: 'stickers',
        pollDraft: { question: '', options: ['', ''], multiple: false, error: '' },
      },
      audio: { mode: 'idle', baseMs: 0, startAt: 0, paused: false, cancelArmed: false, latched: false, duration: 0 },
      rec: null,
      voice: null,
      call: null,
      toast: null,
      activity: [
        { text: 'Chat opened with Mira', time: '09:12' },
        { text: 'Open poll ready, 12 votes', time: '09:26' },
        { text: '1 photo upload failed', time: '09:34' },
      ],
    };
  }

  const state = initialState();

  /* Timers */
  let layerIdSeq = 0;
  let recTimer = null;
  let voiceTimer = null;
  let liveTimer = null;
  let uploadTimer = null;
  let callTimer = null;
  let callFlowTimers = [];
  let toastTimer = null;
  let viewOnceTimer = null;
  let flashTimer = null;
  let longPressTimer = null;
  let sheetDrag = null;
  let toastSeq = 0;

  /* ------------------------------------------------------------------ */
  /* Lookups                                                             */
  /* ------------------------------------------------------------------ */

  const msgById = (id) => state.messages.find((m) => m.id === id);
  const contactById = (id) => CONTACTS.find((c) => c.id === id);
  const escapeSel = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/["\\]/g, '\\$&'));

  function snippetOf(m, max = 64) {
    if (!m) return '';
    let text = '';
    switch (m.kind) {
      case 'text': text = m.body || ''; break;
      case 'voice': text = `Voice note, ${fmt(m.duration)}`; break;
      case 'poll': text = m.poll ? m.poll.question : 'Poll'; break;
      case 'location': text = m.place || 'Location'; break;
      case 'image': text = m.caption || 'Photo'; break;
      case 'gif': text = 'GIF'; break;
      case 'file': text = m.fileName || 'File'; break;
      case 'viewOnce': text = 'Photo, view once'; break;
      case 'contact': text = `Contact, ${m.contactName || 'Orbit contact'}`; break;
      case 'sticker': text = `Sticker, ${m.stickerLabel || 'Orbit sticker'}`; break;
      case 'call': text = `${m.callDir === 'out' ? 'Outgoing' : 'Incoming'} call, ${fmt(m.duration)}`; break;
      case 'deleted': text = 'This message was deleted.'; break;
      default: text = m.body || 'Message';
    }
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  function authorName(from) {
    if (from === 'me') return 'You';
    if (from === 'mira') return 'Mira';
    return 'Orbit';
  }

  function avatar(initials, tone, size = 36, extraClass = '') {
    return `<span class="avatar ${extraClass}" style="--av-size:${size}px;--tone:var(--tone-${tone})" aria-hidden="true">${esc(initials)}</span>`;
  }

  function reactionName(emoji) {
    return REACTION_NAMES[emoji] || 'reaction';
  }

  function reactionGlyph(emoji, size = 18) {
    const art = REACTION_ART[emoji];
    if (art) return `<span class="rx-glyph" style="--rx:${size}px" aria-hidden="true">${art}</span>`;
    return `<span class="rx-text" aria-hidden="true">${esc(emoji)}</span>`;
  }

  function themeInit() {
    let saved = null;
    try { saved = localStorage.getItem('orbit-chat-extras-theme'); } catch (_) { /* ignore */ }
    if (saved === 'dark' || saved === 'light') state.theme = saved;
  }

  function syncHeader() {
    const root = document.documentElement;
    root.dataset.theme = state.theme;
    const themeBtn = $('#themeBtn');
    if (themeBtn) {
      themeBtn.setAttribute('aria-label', state.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      $('#themeIcon').innerHTML = icon(state.theme === 'dark' ? 'sun' : 'moon', '', 18);
      $('#themeLabel').textContent = state.theme === 'dark' ? 'Light' : 'Dark';
    }
    const saver = $('#dataSaverBtn');
    if (saver) {
      saver.setAttribute('aria-pressed', String(state.dataSaver));
      saver.classList.toggle('is-active', state.dataSaver);
      const label = $('.head-toggle-label', saver);
      if (label) label.textContent = state.dataSaver ? 'Data saver on' : 'Data saver';
      saver.title = state.dataSaver ? 'Photos load only when tapped' : 'Pause photos to save data';
    }
    root.dataset.reducedMotion = state.reducedMotion ? 'true' : 'false';
  }

  /* ------------------------------------------------------------------ */
  /* Toast + activity                                                    */
  /* ------------------------------------------------------------------ */

  function showToast(text, opts = {}) {
    if (!text) return;
    toastSeq += 1;
    const t = {
      id: toastSeq, text, actionLabel: opts.actionLabel || '', onAction: opts.onAction || null,
      duration: typeof opts.duration === 'number' ? opts.duration : 4000,
    };
    state.toast = t;
    clearTimeout(toastTimer);
    renderToast();
    toastTimer = setTimeout(() => {
      if (state.toast && state.toast.id === t.id) {
        state.toast = null;
        renderToast();
      }
    }, t.duration);
  }

  function renderToast() {
    const host = $('#toastHost');
    if (!host) return;
    if (!state.toast) { host.innerHTML = ''; return; }
    const t = state.toast;
    host.innerHTML = `<div class="toast" role="status"><span class="toast-text">${esc(t.text)}</span>${t.actionLabel ? `<button class="toast-action" type="button" data-action="toast-action">${esc(t.actionLabel)}</button>` : ''}</div>`;
  }

  function announce(text) {
    const el = $('#srAnnounce');
    if (el) el.textContent = text;
  }

  function logActivity(text, opts = {}) {
    state.activity.unshift({ text, time: nowTime() });
    state.activity = state.activity.slice(0, 6);
    if (opts.focusPanel) renderPanel(opts.focusPanel);
    else if (!state.layer) renderPanel();
  }

  /* ------------------------------------------------------------------ */
  /* Shell, chrome, banners, panel                                       */
  /* ------------------------------------------------------------------ */

  function renderChrome() {
    const el = $('#chatChrome');
    if (!el) return;
    const flags = [];
    if (state.pinnedChat) flags.push(`<span class="who-flag" title="Chat pinned">${icon('pin', '', 15)}<span class="sr-only">Chat pinned</span></span>`);
    if (state.muted) flags.push(`<span class="who-flag" title="Chat muted">${icon('bell-off', '', 15)}<span class="sr-only">Chat muted</span></span>`);
    if (state.archived) flags.push(`<span class="who-flag" title="Chat archived">${icon('archive', '', 15)}<span class="sr-only">Chat archived</span></span>`);
    if (state.disappearing !== 'Off') {
      const short = state.disappearing === '24 hours' ? '24h' : state.disappearing === '7 days' ? '7d' : '90d';
      flags.push(`<span class="who-chip" title="Disappearing messages: ${esc(state.disappearing)}">${icon('clock', '', 13)}${short}</span>`);
    }
    const status = state.blocked ? 'Blocked' : state.offline ? 'Offline' : 'Online';
    const statusClass = state.blocked ? 'status-text is-danger' : state.offline ? 'status-text' : 'status-text';
    const dot = !state.blocked && !state.offline ? '<span class="online-dot" aria-hidden="true"></span>' : '';
    el.innerHTML = `
      <button class="icon-btn chrome-btn" type="button" data-action="chat-back" aria-label="Back to Chats" title="Back to Chats">${icon('back', '', 22)}</button>
      <button class="chat-avatar-btn" type="button" data-action="open-chat-sheet" aria-label="Open chat info for Mira" title="Chat info">${avatar('M', 2, 36)}</button>
      <div class="chat-who">
        <div class="who-line"><span class="who-name">Mira</span>${flags.join('')}</div>
        <div class="who-status">${dot}<span class="${statusClass}">${status}</span></div>
      </div>
      ${state.offline ? '' : `<button class="icon-btn chrome-btn" type="button" data-action="open-call" aria-label="Call Mira" title="Call Mira">${icon('phone', '', 20)}</button>`}
      <button class="icon-btn chrome-btn" type="button" data-action="open-chat-sheet" aria-label="Chat info and settings" title="Chat info and settings">${icon('info', '', 20)}</button>
    `;
  }

  function renderBanners() {
    const el = $('#banners');
    const ui = $('#phoneUi');
    if (!el) return;
    const parts = [];
    if (state.selectMode) {
      const count = state.selected.size;
      parts.push(`<div class="select-bar" role="toolbar" aria-label="Selected messages">
        <button class="icon-btn" type="button" data-action="select-close" aria-label="Exit selection" title="Exit selection">${icon('x', '', 20)}</button>
        <span class="select-count" aria-live="polite">${count} selected</span>
        <button class="icon-btn" type="button" data-action="select-copy" aria-label="Copy selected messages" title="Copy selected" ${count ? '' : 'disabled'}>${icon('copy', '', 18)}</button>
        <button class="icon-btn" type="button" data-action="select-forward" aria-label="Forward selected messages" title="Forward selected" ${count ? '' : 'disabled'}>${icon('forward', '', 18)}</button>
        <button class="icon-btn icon-btn--danger" type="button" data-action="select-delete" aria-label="Delete selected messages" title="Delete selected" ${count ? '' : 'disabled'}>${icon('trash', '', 18)}</button>
      </div>`);
    }
    if (state.offline) {
      parts.push(`<div class="offline-banner" role="status">
        <span class="banner-lead">${icon('wifi-off', '', 16)}<span>Offline. Showing saved chats.</span></span>
        <button class="banner-btn" type="button" data-action="retry-online">Retry</button>
      </div>`);
    }
    const pinned = state.messages.find((m) => m.pinned && m.kind !== 'system' && m.kind !== 'deleted');
    if (pinned) {
      parts.push(`<button class="pin-banner" type="button" data-action="scroll-to-pin" data-msg="${pinned.id}" aria-label="Jump to pinned message: ${esc(snippetOf(pinned, 48))}">
        ${icon('pin', '', 16)}<span class="pin-copy"><span class="pin-name">Pinned</span><span class="pin-text">${esc(snippetOf(pinned, 46))}</span></span>${icon('chevron-down', '', 16)}
      </button>`);
    }
    el.innerHTML = parts.join('');
    const hasBanners = parts.length > 0;
    if (ui) {
      ui.classList.toggle('has-banners', hasBanners);
      ui.classList.toggle('no-banners', !hasBanners);
    }
    const composerWrap = $('#composerWrap');
    if (composerWrap) composerWrap.classList.toggle('is-selecting', state.selectMode);
  }

  function renderPanel(focusKey = '') {
    const body = $('#panelBody');
    if (!body) return;
    const prevScroll = body.scrollTop;
    const launches = [
      { id: 'location', label: 'Share location', sub: 'Static place or live pin', icon: 'map-pin' },
      { id: 'gallery', label: 'Photo gallery', sub: 'Multi-select up to 10', icon: 'image' },
      { id: 'camera', label: 'Camera', sub: 'Mock viewfinder and shutter', icon: 'camera' },
      { id: 'voice', label: 'Voice note', sub: 'Play, seek, transcribe', icon: 'volume' },
      { id: 'audio', label: 'Audio recorder', sub: 'Hold, pause, slide cancel', icon: 'mic' },
      { id: 'poll', label: 'Poll composer', sub: 'Question and options', icon: 'poll' },
      { id: 'vote', label: 'Vote in poll', sub: 'Open poll from Mira', icon: 'check' },
      { id: 'actions', label: 'Message actions', sub: 'Reply, edit, pin, info', icon: 'more' },
      { id: 'schedule', label: 'Schedule send', sub: 'Pick a delivery time', icon: 'calendar' },
      { id: 'search', label: 'Search chat', sub: 'Find trail, café, poll', icon: 'search' },
      { id: 'contact', label: 'Contact and QR', sub: 'Send a card or share QR', icon: 'qr' },
      { id: 'chat', label: 'Chat settings', sub: 'Mute, pin, archive, block', icon: 'info' },
      { id: 'call', label: 'Start call', sub: 'Mute, speaker, end', icon: 'phone' },
      { id: 'viewonce', label: 'View-once photo', sub: 'Reveal once, then consumed', icon: 'eye' },
    ];
    const toggles = [
      { id: 'offline', icon: 'wifi-off', title: 'Offline mode', sub: 'Show banner, queue outgoing sends', on: state.offline },
      { id: 'failtranscribe', icon: 'alert', title: 'Fail next transcription', sub: 'Next Transcribe errors, Retry succeeds', on: state.failNextTranscribe },
      { id: 'motion', icon: 'motion', title: 'Reduce motion', sub: 'Short opacity fades only', on: state.reducedMotion },
    ];
    body.innerHTML = `
      <section class="panel-section" aria-labelledby="panel-launch-title">
        <div class="panel-heading">
          <div><h2 id="panel-launch-title">Try an extra</h2><p class="panel-sub">Every control runs inside the phone on the left.</p></div>
          <span class="panel-count">${launches.length}</span>
        </div>
        <div class="launch-grid">
          ${launches.map((l) => `<button class="launch-btn" type="button" data-action="panel-launch" data-panel="${l.id}" data-panel-focus="launch-${l.id}">
            <span class="launch-ic">${icon(l.icon, '', 20)}</span>
            <span class="launch-copy"><span class="launch-title">${l.label}</span><span class="launch-sub">${l.sub}</span></span>
            ${icon('chevron-right', 'launch-chev', 16)}
          </button>`).join('')}
        </div>
      </section>

      <section class="panel-section" aria-labelledby="panel-mock-title">
        <div class="panel-heading">
          <div><h2 id="panel-mock-title">Mock controls</h2><p class="panel-sub">Change states without leaving the page.</p></div>
        </div>
        <div class="switch-list">
          ${toggles.map((t) => `<button class="switch-row" type="button" role="switch" aria-checked="${t.on}" data-action="panel-toggle" data-toggle="${t.id}" data-panel-focus="toggle-${t.id}">
            <span class="switch-ic">${icon(t.icon, '', 18)}</span>
            <span class="switch-copy"><span class="switch-title">${t.title}</span><span class="switch-sub">${t.sub}</span></span>
            <span class="toggle" aria-hidden="true"><span class="toggle-thumb"></span></span>
          </button>`).join('')}
        </div>
        <button class="btn btn--secondary reset-btn" type="button" data-action="reset-demo" data-panel-focus="reset-demo">${icon('retry', '', 18)}<span>Reset demo</span></button>
      </section>

      <section class="panel-section" aria-labelledby="panel-log-title">
        <div class="panel-heading">
          <div><h2 id="panel-log-title">Recent actions</h2><p class="panel-sub">The latest state changes in this mock.</p></div>
        </div>
        <ul class="activity-list">
          ${state.activity.map((a) => `<li><span class="activity-dot" aria-hidden="true">${icon('dot', '', 14)}</span><span class="activity-text">${esc(a.text)}</span><span class="activity-time">${esc(a.time)}</span></li>`).join('')}
        </ul>
      </section>
    `;
    body.scrollTop = prevScroll;
    if (focusKey) {
      const target = body.querySelector(`[data-panel-focus="${escapeSel(focusKey)}"]`);
      if (target) target.focus({ preventScroll: true });
    }
  }
  /* ------------------------------------------------------------------ */
  /* Maps, stickers, message fragments                                   */
  /* ------------------------------------------------------------------ */

  const MAP_SVG = `<svg class="map-svg" viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect width="320" height="150" fill="var(--surface-2)"/>
    <rect x="14" y="12" width="62" height="34" rx="6" fill="var(--surface-3)"/>
    <rect x="104" y="10" width="78" height="28" rx="6" fill="var(--surface-3)"/>
    <rect x="236" y="12" width="64" height="36" rx="6" fill="var(--surface-3)"/>
    <rect x="18" y="86" width="58" height="32" rx="6" fill="var(--surface-3)"/>
    <rect x="148" y="78" width="56" height="34" rx="6" fill="var(--surface-3)"/>
    <rect x="254" y="88" width="48" height="30" rx="6" fill="var(--surface-3)"/>
    <path d="M-8 120 C62 100 112 132 184 112 S272 96 332 108" fill="none" stroke="var(--cobalt-tint)" stroke-width="15"/>
    <path d="M-8 52 L330 84" fill="none" stroke="var(--surface)" stroke-width="9"/>
    <path d="M92 -8 L130 160" fill="none" stroke="var(--surface)" stroke-width="8"/>
    <path d="M222 -8 L206 160" fill="none" stroke="var(--surface)" stroke-width="8"/>
    <path d="M-8 130 L330 124" fill="none" stroke="var(--surface)" stroke-width="7"/>
    <circle cx="272" cy="42" r="22" fill="var(--tone-5)" opacity=".18"/>
    <circle cx="48" cy="52" r="18" fill="var(--tone-5)" opacity=".14"/>
  </svg>`;

  function mapGraphic(place, cls = '') {
    return `<div class="map-ph ${cls}">${MAP_SVG}<span class="map-pin" aria-hidden="true">${icon('map-pin', '', 20)}</span><span class="map-tag">${esc(place)}</span></div>`;
  }

  function stickerById(id) {
    return STICKERS.find((s) => s.id === id) || STICKERS[0];
  }

  function stickerSvg(st, big = false) {
    const fill = `var(--tone-${st.tone})`;
    return `<svg class="sticker-svg${big ? ' is-big' : ''}" viewBox="0 0 156 104" role="img" aria-label="${esc(st.label)}">
      <rect x="2" y="2" width="152" height="100" rx="20" fill="${fill}"/>
      <circle cx="126" cy="28" r="24" fill="rgba(255,255,255,.16)"/>
      <path d="M18 78 C38 52 54 90 76 68 S110 50 138 76" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="4" stroke-linecap="round"/>
      <circle cx="132" cy="72" r="5" fill="rgba(255,255,255,.8)"/>
      <text x="16" y="44" fill="#fff" font-family="Sora, Onest, sans-serif" font-weight="700" font-size="20">${esc(st.text)}</text>
      <text x="16" y="64" fill="rgba(255,255,255,.92)" font-family="Sora, Onest, sans-serif" font-weight="600" font-size="16">${esc(st.sub)}</text>
    </svg>`;
  }

  function replyHtml(m) {
    if (!m.replyTo) return '';
    const target = msgById(m.replyTo);
    if (!target) return '';
    return `<button class="quote" type="button" data-action="reply-quote" data-target="${target.id}" aria-label="Reply to ${authorName(target.from)}: ${esc(snippetOf(target, 50))}">
      <span class="quote-bar" aria-hidden="true"></span>
      <span class="quote-copy"><span class="quote-name">${authorName(target.from)}</span><span class="quote-text">${esc(snippetOf(target, 52))}</span></span>
    </button>`;
  }

  function photoHtml(m, cls = '') {
    if (state.dataSaver && !m.photoUnlocked) {
      return `<button class="media-paused ${cls}" type="button" data-action="load-photo" data-msg="${m.id}" aria-label="Load photo, ${esc(m.alt || 'chat photo')}">
        <span class="paused-ic">${icon('image', '', 26)}</span>
        <span class="paused-title">Photo paused</span>
        <span class="paused-sub">Data saver is on. Tap to load this photo.</span>
      </button>`;
    }
    return `<img class="media-img ${cls}" src="${m.src}" alt="${esc(m.alt || 'Photo')}" loading="lazy" decoding="async" width="320" height="200">`;
  }

  function uploadOverlay(m) {
    if (m.status === 'uploading') {
      const pct = Math.round(m.upload || 0);
      return `<div class="upload-overlay" data-upload-msg="${m.id}">
        <div class="upload-line"><span>${state.offline ? 'Upload paused, offline' : 'Uploading'}</span><span class="upload-pct">${pct}%</span></div>
        <div class="upload-bar"><span class="upload-fill" style="transform:scaleX(${pct / 100})"></span></div>
      </div>`;
    }
    if (m.status === 'failed') {
      return `<div class="upload-overlay upload-overlay--failed">
        <span class="upload-error">${icon('alert', '', 15)}<span>${esc(m.uploadError || 'Upload failed.')}</span></span>
        <button class="upload-retry" type="button" data-action="failed-retry" data-msg="${m.id}">${icon('retry', '', 15)}<span>Retry</span></button>
      </div>`;
    }
    return '';
  }

  function mediaHtml(m) {
    return `<div class="media-wrap">${photoHtml(m)}${m.kind === 'gif' ? '<span class="media-tag">GIF</span>' : ''}${uploadOverlay(m)}</div>${m.caption ? `<div class="media-caption">${esc(m.caption)}</div>` : ''}`;
  }

  function fileHtml(m) {
    let tail = '';
    if (m.status === 'uploading') {
      const pct = Math.round(m.upload || 0);
      tail = `<div class="file-upload" data-upload-msg="${m.id}"><div class="upload-bar"><span class="upload-fill" style="transform:scaleX(${pct / 100})"></span></div><span class="upload-pct">${pct}%</span></div>`;
    } else if (m.status === 'failed') {
      tail = `<div class="file-failed"><span>${esc(m.uploadError || 'Upload failed.')}</span><button class="upload-retry" type="button" data-action="failed-retry" data-msg="${m.id}">${icon('retry', '', 15)}<span>Retry</span></button></div>`;
    }
    return `<div class="file-card">
      <span class="file-ic" aria-hidden="true">${icon('file', '', 20)}</span>
      <span class="file-copy"><span class="file-name">${esc(m.fileName || 'File')}</span><span class="file-meta">${esc(m.fileMeta || 'Document')}</span></span>
    </div>${tail}`;
  }

  function viewOnceHtml(m) {
    const done = !!m.viewed;
    return `<button class="view-once${done ? ' is-done' : ''}" type="button" data-action="view-once-open" data-msg="${m.id}" aria-label="${done ? 'View-once photo already opened' : 'Open view-once photo'}">
      <span class="vo-ic" aria-hidden="true">${icon(done ? 'eye-off' : 'eye', '', 20)}</span>
      <span class="vo-copy"><span class="vo-title">Photo, view once</span><span class="vo-sub">${done ? 'Opened. It can\'t be viewed again.' : 'Tap to view once'}</span></span>
      <span class="vo-end" aria-hidden="true">${done ? icon('check', '', 16) : icon('chevron-right', '', 16)}</span>
    </button>`;
  }

  function contactHtml(m) {
    const c = contactById(m.contactId) || CONTACTS[0];
    return `<div class="contact-card">
      <span class="contact-head">${avatar(c.initials, c.tone, 40)}<span class="contact-copy"><span class="contact-name">${esc(c.name)}</span><span class="contact-handle">${esc(c.handle)}</span></span></span>
      <button class="contact-qr" type="button" data-action="qr-open" data-contact="${c.id}" aria-label="Show QR code for ${esc(c.name)}">${icon('qr', '', 18)}<span>QR</span></button>
    </div>`;
  }

  function callHtml(m) {
    const outgoing = m.callDir !== 'in';
    return `<div class="call-bubble">
      <span class="call-ic" aria-hidden="true">${icon(outgoing ? 'arrow-up-right' : 'arrow-down-left', '', 18)}</span>
      <span class="call-copy"><span class="call-title">${outgoing ? 'Outgoing call' : 'Incoming call'}</span><span class="call-sub">${fmt(m.duration || 0)}</span></span>
      <button class="call-back" type="button" data-action="call-back">Call back</button>
    </div>`;
  }

  function linkHtml(m) {
    const l = m.link;
    if (!l) return '';
    return `<button class="link-card" type="button" data-action="open-link" data-msg="${m.id}" aria-label="Open link preview: ${esc(l.title)}">
      <span class="link-art"><img src="${l.image}" alt="" loading="lazy" decoding="async" width="240" height="84"></span>
      <span class="link-copy"><span class="link-domain">${esc(l.domain)}</span><span class="link-title">${esc(l.title)}</span><span class="link-desc">${esc(l.desc)}</span></span>
    </button>`;
  }

  function locationHtml(m) {
    const live = m.mode === 'live';
    const active = live && !!m.liveActive;
    const stopped = live && !m.liveActive;
    const elapsed = active ? clamp(Math.floor((Date.now() - m.liveStart) / 1000), 0, (m.liveMinutes || 15) * 60) : (m.liveElapsed || 0);
    const title = live ? (active ? 'Live location' : 'Live location ended') : 'Shared place';
    const sub = live ? (active ? `Live for ${m.liveMinutes || 15} minutes, from ${m.address || 'your area'}` : `Shared for ${fmt(elapsed)}. Position is no longer updating.`) : (m.address || '');
    const actions = [];
    if (active) actions.push(`<button class="loc-btn loc-btn--stop" type="button" data-action="live-stop" data-msg="${m.id}">${icon('x', '', 15)}<span>Stop sharing</span></button>`);
    actions.push(`<button class="loc-btn" type="button" data-action="open-maps" data-msg="${m.id}">${icon('map-pin', '', 15)}<span>Open in maps</span></button>`);
    return `<div class="loc-card">
      ${mapGraphic(m.place, live ? 'map-ph--live' : '')}
      <div class="loc-info">
        <div class="loc-top"><span class="live-dot${active || !live ? '' : ' is-off'}" aria-hidden="true"></span><span class="loc-title">${title}</span>${active ? `<span class="live-timer" data-live-timer="${m.id}">${fmt(elapsed)}</span>` : ''}</div>
        <div class="loc-sub">${esc(sub)}</div>
        <div class="loc-actions">${actions.join('')}</div>
      </div>
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Voice note                                                          */
  /* ------------------------------------------------------------------ */

  function voiceState(m) {
    if (state.voice && state.voice.id === m.id) return state.voice;
    return { id: m.id, pos: 0, speed: 1, playing: false, lastTick: 0 };
  }

  function voiceBarsHtml(m, v) {
    const dur = Math.max(1, m.duration || 1);
    const progress = clamp(v.pos / dur, 0, 1);
    return m.waveform.map((h, i) => `<span class="vbar${((i + 0.5) / m.waveform.length) <= progress ? ' played' : ''}" style="--h:${h}px"></span>`).join('');
  }

  function transcriptHtml(m) {
    const t = m.transcript || { status: 'idle' };
    if (t.status === 'idle') {
      return `<div class="voice-actions"><button class="voice-text-btn" type="button" data-action="voice-transcribe" data-msg="${m.id}">${icon('file', '', 15)}<span>Transcribe</span></button></div>`;
    }
    if (t.status === 'loading') {
      return `<div class="transcript transcript--loading" role="status"><span class="spinner" aria-hidden="true"></span><span>Transcribing voice note...</span></div>`;
    }
    if (t.status === 'error') {
      return `<div class="transcript transcript--error" role="alert">
        <span class="transcript-error">${icon('alert', '', 16)}<span>Couldn't transcribe this voice note. Check your connection and retry.</span></span>
        <div class="transcript-actions"><button class="voice-text-btn" type="button" data-action="voice-transcribe" data-msg="${m.id}">${icon('retry', '', 15)}<span>Retry</span></button></div>
      </div>`;
    }
    if (t.status === 'collapsed') {
      return `<div class="voice-actions"><button class="voice-text-btn" type="button" data-action="voice-transcribe" data-msg="${m.id}">${icon('file', '', 15)}<span>Show transcript</span></button></div>`;
    }
    return `<div class="transcript">
      <div class="transcript-head"><span class="transcript-label">${icon('file', '', 14)}<span>Transcript</span></span><span class="transcript-ready">Ready</span></div>
      <p class="transcript-text">${esc(t.text || m.voiceText || '')}</p>
      <div class="transcript-actions">
        <button class="voice-text-btn" type="button" data-action="transcript-copy" data-msg="${m.id}">${icon('copy', '', 15)}<span>Copy</span></button>
        <button class="voice-text-btn" type="button" data-action="transcript-collapse" data-msg="${m.id}">${icon('chevron-down', '', 15)}<span>Collapse</span></button>
      </div>
    </div>`;
  }

  function voiceHtml(m) {
    const v = voiceState(m);
    const dur = Math.max(1, m.duration || 1);
    const timeText = v.pos > 0.05 ? `${fmt(Math.floor(v.pos))} / ${fmt(dur)}` : fmt(dur);
    return `<div class="voice" data-voice="${m.id}">
      <button class="voice-play" type="button" data-action="voice-play" data-msg="${m.id}" aria-label="${v.playing ? 'Pause' : 'Play'} voice note, ${fmt(dur)}">${icon(v.playing ? 'pause' : 'play', '', 16)}</button>
      <div class="voice-main">
        <div class="voice-wave" role="slider" tabindex="0" data-voice-wave="${m.id}" aria-label="Voice note position" aria-valuemin="0" aria-valuemax="${Math.round(dur)}" aria-valuenow="${Math.floor(v.pos)}" aria-valuetext="${fmt(Math.floor(v.pos))} of ${fmt(dur)}" data-duration="${dur}">
          ${voiceBarsHtml(m, v)}
        </div>
        <div class="voice-meta">
          <span class="voice-time">${timeText}</span>
          <button class="voice-speed" type="button" data-action="voice-speed" data-msg="${m.id}" aria-label="Playback speed, ${v.speed} times"><span class="voice-speed-pill">×${v.speed}</span></button>
        </div>
      </div>
    </div>
    ${transcriptHtml(m)}`;
  }

  /* ------------------------------------------------------------------ */
  /* Polls                                                               */
  /* ------------------------------------------------------------------ */

  function pollHtml(m) {
    const p = m.poll;
    const total = p.options.reduce((sum, o) => sum + o.votes, 0);
    const max = Math.max(...p.options.map((o) => o.votes), 0);
    const mine = p.myVotes || [];
    const rows = p.options.map((o) => {
      const pct = total ? Math.round((o.votes / total) * 100) : 0;
      const sel = mine.includes(o.id);
      const winner = p.closed && o.votes === max && total > 0;
      return `<button class="poll-opt${sel ? ' is-selected' : ''}${winner ? ' is-winner' : ''}" type="button" data-action="poll-option" data-msg="${m.id}" data-opt="${o.id}" data-closed="${p.closed}" aria-pressed="${sel}" aria-label="${esc(o.label)}, ${pct} percent${p.closed ? ', poll closed' : ''}">
        <span class="poll-fill" style="--pct:${pct / 100}" aria-hidden="true"></span>
        <span class="poll-mark" aria-hidden="true">${sel ? icon('check', '', 12) : ''}</span>
        <span class="poll-label">${esc(o.label)}</span>
        ${winner ? `<span class="poll-win">${icon('check', '', 14)}<span>Leading</span></span>` : ''}
        <span class="poll-pct">${pct}%</span>
      </button>`;
    }).join('');
    const source = m.from === 'me' ? 'Your poll' : 'Poll from Mira';
    const topState = p.closed ? 'Closed' : `Ends ${p.ends || 'soon'}`;
    return `<div class="poll-card${m.from === 'me' ? ' poll-card--mine' : ''}" data-source="${m.from}">
      <div class="poll-top"><span class="poll-source">${source}</span><span class="poll-state${p.closed ? ' is-closed' : ''}">${esc(topState)}</span></div>
      <p class="poll-q">${esc(p.question)}</p>
      <div class="poll-opts" role="${p.multiple ? 'group' : 'radiogroup'}" aria-label="${esc(p.question)}">${rows}</div>
      <p class="poll-foot">${total} votes, ${p.closed ? 'closed' : `ends ${p.ends || 'soon'}`}${p.multiple ? ', multiple answers' : ''}</p>
    </div>`;
  }

  function pollFocusSelector(msgId, optId) {
    return `[data-action="poll-option"][data-msg="${msgId}"][data-opt="${optId}"]`;
  }

  function votePoll(msgId, optId) {
    const m = msgById(msgId);
    if (!m || !m.poll) return;
    const p = m.poll;
    if (p.closed) {
      showToast('This poll is closed. Voting is disabled.');
      announce('This poll is closed.');
      return;
    }
    if (!p.myVotes) p.myVotes = [];
    const opt = p.options.find((o) => o.id === optId);
    if (!opt) return;
    const already = p.myVotes.includes(optId);
    if (!p.multiple) {
      if (already) {
        showToast(`You already voted for ${opt.label}.`);
        return;
      }
      p.myVotes.forEach((id) => {
        const old = p.options.find((o) => o.id === id);
        if (old) old.votes = Math.max(0, old.votes - 1);
      });
      opt.votes += 1;
      p.myVotes = [optId];
      showToast(`Voted for ${opt.label}.`);
      logActivity(`Voted in poll: ${opt.label}`);
    } else if (already) {
      p.myVotes = p.myVotes.filter((id) => id !== optId);
      opt.votes = Math.max(0, opt.votes - 1);
      showToast(`Removed vote for ${opt.label}.`);
      logActivity(`Removed vote: ${opt.label}`);
    } else {
      p.myVotes.push(optId);
      opt.votes += 1;
      showToast(`Voted for ${opt.label}.`);
      logActivity(`Voted in poll: ${opt.label}`);
    }
    haptic(8);
    renderThread(pollFocusSelector(msgId, optId));
    announce(`${opt.label} now has ${opt.votes} votes.`);
  }

  /* ------------------------------------------------------------------ */
  /* Thread                                                              */
  /* ------------------------------------------------------------------ */

  let firstRender = true;

  function bubbleKind(m) {
    if (m.kind === 'image' || m.kind === 'gif') return 'media';
    if (m.kind === 'viewOnce') return 'view';
    if (m.kind === 'file') return 'file';
    return m.kind;
  }

  function bubbleBody(m) {
    switch (m.kind) {
      case 'text':
        return `${replyHtml(m)}<span class="bubble-text">${esc(m.body)}</span>${m.link ? linkHtml(m) : ''}`;
      case 'image':
      case 'gif':
        return mediaHtml(m);
      case 'file':
        return fileHtml(m);
      case 'voice':
        return voiceHtml(m);
      case 'poll':
        return pollHtml(m);
      case 'location':
        return locationHtml(m);
      case 'viewOnce':
        return viewOnceHtml(m);
      case 'contact':
        return contactHtml(m);
      case 'call':
        return callHtml(m);
      case 'sticker': {
        const st = stickerById(m.stickerId);
        return `<div class="sticker-art">${stickerSvg(st, true)}</div>`;
      }
      case 'deleted':
        return `<span class="deleted-text">${icon('ban', '', 16)}<span>This message was deleted.</span></span>`;
      default:
        return `<span class="bubble-text">${esc(m.body || '')}</span>`;
    }
  }

  function reactionsHtml(m) {
    if (!m.reactions || !m.reactions.length) return '';
    const pills = m.reactions.map((r) => {
      const mine = r.users.includes('me');
      const name = reactionName(r.emoji);
      return `<button class="reaction-pill${mine ? ' is-mine' : ''}" type="button" data-action="reaction-toggle" data-msg="${m.id}" data-emoji="${r.emoji}" aria-pressed="${mine}" aria-label="${name} reaction, ${r.users.length} ${r.users.length === 1 ? 'person' : 'people'}, ${mine ? 'remove yours' : 'add yours'}">${reactionGlyph(r.emoji, 15)}<span class="reaction-count">${r.users.length}</span></button>`;
    }).join('');
    return `<div class="reactions">${pills}<button class="reaction-pill reaction-add" type="button" data-action="msg-react" data-msg="${m.id}" aria-label="Add a reaction" title="Add a reaction">${icon('smile', '', 14)}</button></div>`;
  }

  function statusHtml(m) {
    if (m.from !== 'me') return '';
    switch (m.status) {
      case 'sending': return `${icon('clock', 'meta-ic', 14)}`;
      case 'sent': return `${icon('check', 'meta-ic', 14)}<span class="sr-only">Sent</span>`;
      case 'delivered': return `${icon('check-check', 'meta-ic', 14)}<span class="sr-only">Delivered</span>`;
      case 'read': return `${icon('check-check', 'meta-ic is-read', 14)}<span class="sr-only">Read</span>`;
      case 'scheduled': return `${icon('clock', 'meta-ic', 14)}<span class="meta-note">Scheduled for ${esc(m.scheduleLabel || 'later')}</span>`;
      case 'queued': return `${icon('clock', 'meta-ic', 14)}<span class="meta-note">Sending when online</span>`;
      case 'failed': return `${icon('alert', 'meta-ic', 14)}<span class="meta-note">Not sent</span>`;
      default: return icon('check', 'meta-ic', 14);
    }
  }

  function bubbleFoot(m) {
    if (m.kind === 'deleted') {
      return `<div class="bubble-foot"><span class="meta-time">${esc(m.time || '')}</span></div>`;
    }
    const marks = `${m.pinned ? `<span class="meta-mark" title="Pinned">${icon('pin', '', 13)}<span class="sr-only">Pinned</span></span>` : ''}${m.saved ? `<span class="meta-mark" title="Saved">${icon('bookmark-fill', '', 13)}<span class="sr-only">Saved</span></span>` : ''}`;
    const uploading = m.status === 'uploading';
    return `<div class="bubble-foot">
      ${marks}
      <span class="meta-time">${esc(m.time || '')}${m.edited ? '<span class="meta-edited">edited</span>' : ''}</span>
      ${uploading ? `<span class="meta-upload" data-upload-foot="${m.id}">${Math.round(m.upload || 0)}%</span>` : `<span class="meta-status" data-status-msg="${m.id}">${statusHtml(m)}</span>`}
      <button class="foot-btn" type="button" data-action="msg-react" data-msg="${m.id}" aria-label="React to message" title="React">${icon('smile', '', 16)}</button>
      <button class="foot-btn" type="button" data-action="msg-more" data-msg="${m.id}" aria-label="Message actions" title="Message actions">${icon('more', '', 16)}</button>
    </div>`;
  }

  function msgRowHtml(m, group) {
    const out = m.from === 'me';
    const selectable = state.selectMode && m.kind !== 'deleted';
    const selected = state.selected.has(m.id);
    const rowAction = selectable ? ` data-action="select-toggle" data-msg="${m.id}" role="button" tabindex="0" aria-label="${selected ? 'Deselect' : 'Select'} message: ${esc(snippetOf(m, 44))}"` : '';
    const cls = [
      'msg-row', out ? 'out' : 'in', group.first ? 'is-first' : '', group.tail ? 'tail-row' : '',
      selectable ? 'is-selectable' : '', selected ? 'is-selected' : '',
    ].filter(Boolean).join(' ');
    return `<div class="${cls}" data-msg="${m.id}"${rowAction}>
      ${selectable ? `<span class="select-mark" aria-hidden="true">${selected ? icon('check', '', 15) : ''}</span>` : ''}
      <div class="bubble bubble--${bubbleKind(m)}${out ? ' bubble-out' : ' bubble-in'}${group.tail ? ' tail' : ''}">
        ${reactionsHtml(m)}
        ${bubbleBody(m)}
        ${bubbleFoot(m)}
      </div>
    </div>`;
  }

  function systemHtml(m) {
    return `<div class="sys-msg" role="note">${icon('clock', '', 14)}<span>${esc(m.body)}</span></div>`;
  }

  function emptyThreadHtml() {
    return `<div class="thread-empty">
      <div class="empty-art" aria-hidden="true">${icon('message', '', 30)}</div>
      <h3 class="empty-title">No messages yet</h3>
      <p class="empty-body">Say hi to Mira or pick an icebreaker to start the chat again.</p>
      <div class="icebreakers" aria-label="Icebreakers">
        <button class="icebreaker" type="button" data-action="icebreaker" data-text="Hey Mira, are we still on for the harbour walk?">Harbour walk</button>
        <button class="icebreaker" type="button" data-action="icebreaker" data-text="I found a great trail map for Saturday.">Trail map</button>
        <button class="icebreaker" type="button" data-action="icebreaker" data-text="Coffee before we start?">Coffee first</button>
      </div>
    </div>`;
  }

  function updateScrollPill() {
    const thread = $('#thread');
    const pill = $('#scrollPill');
    if (!thread || !pill) return;
    const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
    const show = state.messages.length > 0 && distance > 140 && !state.selectMode;
    pill.hidden = !show;
  }

  function renderThread(focusSel = '') {
    const thread = $('#thread');
    if (!thread) return;
    const prevTop = thread.scrollTop;
    const wasAtBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 72;
    thread.classList.toggle('selecting', state.selectMode);
    if (!state.messages.length) {
      thread.innerHTML = emptyThreadHtml();
      firstRender = false;
      updateScrollPill();
      return;
    }
    let html = `<div class="day-pill" role="separator" aria-label="Today">Today</div>`;
    let prev = null;
    state.messages.forEach((m, idx) => {
      if (m.kind === 'system') {
        html += systemHtml(m);
        prev = null;
        return;
      }
      const nextRaw = state.messages[idx + 1];
      const next = nextRaw && nextRaw.kind !== 'system' ? nextRaw : null;
      const first = !prev || prev.from !== m.from;
      const tail = !next || next.from !== m.from;
      html += msgRowHtml(m, { first, tail });
      prev = m;
    });
    thread.innerHTML = html;
    if (state.forceBottom || wasAtBottom || firstRender) thread.scrollTop = thread.scrollHeight;
    else thread.scrollTop = prevTop;
    state.forceBottom = false;
    firstRender = false;
    if (focusSel) {
      const target = thread.querySelector(focusSel);
      if (target) target.focus({ preventScroll: true });
    }
    updateScrollPill();
  }

  function scrollToBottom(behavior = 'smooth') {
    const thread = $('#thread');
    if (!thread) return;
    const reduce = reducedNow();
    try { thread.scrollTo({ top: thread.scrollHeight, behavior: reduce ? 'auto' : behavior }); } catch (_) { thread.scrollTop = thread.scrollHeight; }
    updateScrollPill();
  }

  function scrollToMessage(id, flash = true, focus = false) {
    const thread = $('#thread');
    if (!thread) return false;
    const row = thread.querySelector(`.msg-row[data-msg="${escapeSel(id)}"]`);
    if (!row) { showToast('That message is no longer in this chat.'); return false; }
    row.scrollIntoView({ block: 'center', behavior: reducedNow() ? 'auto' : 'smooth' });
    if (flash) {
      row.classList.remove('flash');
      // restart the flash cue
      void row.offsetWidth;
      row.classList.add('flash');
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => row.classList.remove('flash'), 1100);
    }
    if (focus) {
      if (!row.hasAttribute('tabindex')) row.setAttribute('tabindex', '-1');
      row.focus({ preventScroll: true });
    }
    updateScrollPill();
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Voice playback, seek, speed, transcription                         */
  /* ------------------------------------------------------------------ */

  function ensureVoice(id) {
    if (!state.voice || state.voice.id !== id) {
      state.voice = { id, pos: 0, speed: 1, playing: false, lastTick: Date.now() };
    }
    return state.voice;
  }

  function stopVoiceTimer() {
    if (voiceTimer) { clearInterval(voiceTimer); voiceTimer = null; }
  }

  function updateVoiceUI(id) {
    const m = msgById(id);
    if (!m || m.kind !== 'voice') return;
    const v = voiceState(m);
    const root = $(`.voice[data-voice="${escapeSel(id)}"]`);
    if (!root) return;
    const dur = Math.max(1, m.duration || 1);
    const progress = clamp(v.pos / dur, 0, 1);
    const play = $('.voice-play', root);
    if (play) {
      play.innerHTML = icon(v.playing ? 'pause' : 'play', '', 16);
      play.setAttribute('aria-label', `${v.playing ? 'Pause' : 'Play'} voice note, ${fmt(dur)}`);
    }
    $$('.vbar', root).forEach((bar, i, arr) => bar.classList.toggle('played', ((i + 0.5) / arr.length) <= progress));
    const time = $('.voice-time', root);
    if (time) time.textContent = v.pos > 0.05 ? `${fmt(Math.floor(v.pos))} / ${fmt(dur)}` : fmt(dur);
    const speed = $('.voice-speed-pill', root);
    if (speed) speed.textContent = `×${v.speed}`;
    const sBtn = $('.voice-speed', root);
    if (sBtn) sBtn.setAttribute('aria-label', `Playback speed, ${v.speed} times`);
    const wave = $('.voice-wave', root);
    if (wave) {
      wave.setAttribute('aria-valuenow', String(Math.floor(v.pos)));
      wave.setAttribute('aria-valuetext', `${fmt(Math.floor(v.pos))} of ${fmt(dur)}`);
    }
  }

  function tickVoice() {
    const v = state.voice;
    const m = v ? msgById(v.id) : null;
    if (!v || !m) { stopVoiceTimer(); return; }
    const now = Date.now();
    if (v.playing) {
      v.pos += ((now - v.lastTick) / 1000) * (v.speed || 1);
      if (v.pos >= (m.duration || 1)) {
        v.pos = 0;
        v.playing = false;
        v.lastTick = now;
        stopVoiceTimer();
        updateVoiceUI(m.id);
        announce('Voice note finished.');
        return;
      }
    }
    v.lastTick = now;
    if (v.playing) updateVoiceUI(m.id);
    else stopVoiceTimer();
  }

  function toggleVoicePlay(id) {
    const m = msgById(id);
    if (!m || m.kind !== 'voice') return;
    if (state.voice && state.voice.id !== id && state.voice.playing) {
      state.voice.playing = false;
      updateVoiceUI(state.voice.id);
      stopVoiceTimer();
    }
    const v = ensureVoice(id);
    if (v.playing) {
      v.playing = false;
      stopVoiceTimer();
    } else {
      if (v.pos >= m.duration - 0.05) v.pos = 0;
      v.playing = true;
      v.lastTick = Date.now();
      if (!voiceTimer) voiceTimer = setInterval(tickVoice, 120);
    }
    updateVoiceUI(id);
  }

  function cycleVoiceSpeed(id) {
    const m = msgById(id);
    if (!m) return;
    const v = ensureVoice(id);
    const speeds = [1, 1.5, 2];
    v.speed = speeds[(speeds.indexOf(v.speed) + 1) % speeds.length];
    v.lastTick = Date.now();
    updateVoiceUI(id);
    announce(`Playback speed ${v.speed} times.`);
  }

  function seekVoice(id, seconds) {
    const m = msgById(id);
    if (!m || m.kind !== 'voice') return;
    const v = ensureVoice(id);
    v.pos = clamp(seconds, 0, m.duration || 1);
    v.lastTick = Date.now();
    updateVoiceUI(id);
  }

  function seekVoiceFromPointer(e, waveEl) {
    const id = waveEl.dataset.voiceWave;
    const m = msgById(id);
    if (!m) return;
    const apply = (ev) => {
      const rect = waveEl.getBoundingClientRect();
      const frac = rect.width ? clamp((ev.clientX - rect.left) / rect.width, 0, 1) : 0;
      seekVoice(id, frac * (m.duration || 1));
    };
    apply(e);
    const move = (ev) => apply(ev);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function startTranscribe(msgId) {
    const m = msgById(msgId);
    if (!m || m.kind !== 'voice') return;
    if (m.transcript && m.transcript.status === 'loading') return;
    if (m.transcript && m.transcript.status === 'collapsed') {
      m.transcript = { status: 'ready', text: m.voiceText || '' };
      renderThread(`[data-action="transcript-copy"][data-msg="${msgId}"]`);
      return;
    }
    m.transcript = { status: 'loading' };
    renderThread(`.voice[data-voice="${escapeSel(msgId)}"] .voice-play`);
    announce('Transcribing voice note.');
    setTimeout(() => {
      if (!state.messages.includes(m)) return;
      if (state.failNextTranscribe) {
        state.failNextTranscribe = false;
        m.transcript = { status: 'error' };
        showToast('Transcription failed. Retry is ready.');
        logActivity('Transcription failed, Retry available');
        renderThread(`[data-action="voice-transcribe"][data-msg="${msgId}"]`);
        announce('Could not transcribe this voice note. Check your connection and retry.');
      } else {
        m.transcript = { status: 'ready', text: m.voiceText || 'Voice note transcript.' };
        showToast('Transcript ready.');
        logActivity('Voice note transcribed');
        renderThread(`[data-action="transcript-copy"][data-msg="${msgId}"]`);
        announce('Transcript ready. Copy or collapse it.');
      }
    }, 850);
  }

  /* ------------------------------------------------------------------ */
  /* Reactions                                                           */
  /* ------------------------------------------------------------------ */

  function focusReactionPill(msgId, emoji) {
    const pills = $$(`.msg-row[data-msg="${escapeSel(msgId)}"] .reaction-pill[data-emoji]`);
    const pill = pills.find((el) => el.dataset.emoji === emoji);
    if (pill) pill.focus({ preventScroll: true });
  }

  function toggleReaction(msgId, emoji) {
    const m = msgById(msgId);
    if (!m || m.kind === 'deleted' || m.kind === 'system') return;
    if (!m.reactions) m.reactions = [];
    let r = m.reactions.find((x) => x.emoji === emoji);
    let active = false;
    if (r) {
      if (r.users.includes('me')) {
        r.users = r.users.filter((u) => u !== 'me');
        if (!r.users.length) m.reactions = m.reactions.filter((x) => x !== r);
      } else {
        r.users.push('me');
        active = true;
      }
    } else {
      m.reactions.push({ emoji, users: ['me'] });
      active = true;
    }
    renderThread();
    focusReactionPill(msgId, emoji);
    const name = reactionName(emoji);
    showToast(active ? `Reacted with ${name}.` : `Removed ${name} reaction.`);
    logActivity(active ? `Reacted with ${name}` : `Removed ${name} reaction`);
    announce(active ? `Reacted with ${name}.` : `Removed ${name} reaction.`);
    haptic(8);
  }

  /* ------------------------------------------------------------------ */
  /* Composer                                                            */
  /* ------------------------------------------------------------------ */

  function miniBars(count = 10) {
    const heights = [6, 12, 8, 16, 10, 18, 9, 14, 7, 11];
    return Array.from({ length: count }, (_, i) => `<span style="--h:${heights[i % heights.length]}px;animation-delay:${i * 55}ms"></span>`).join('');
  }

  function composerContextHtml() {
    if (state.composer.editId) {
      const m = msgById(state.composer.editId);
      if (!m) return '';
      return `<div class="composer-context is-edit">
        <span class="context-bar" aria-hidden="true"></span>
        <div class="context-copy"><span class="context-name">Editing message</span><span class="context-text">${esc(snippetOf(m, 58))}</span></div>
        <button class="icon-btn context-x" type="button" data-action="cancel-context" aria-label="Cancel editing" title="Cancel editing">${icon('x', '', 18)}</button>
      </div>`;
    }
    if (state.composer.replyTo) {
      const m = msgById(state.composer.replyTo);
      if (!m || m.kind === 'deleted') return '';
      return `<div class="composer-context">
        <span class="context-bar" aria-hidden="true"></span>
        <div class="context-copy"><span class="context-name">Replying to ${authorName(m.from)}</span><span class="context-text">${esc(snippetOf(m, 58))}</span></div>
        <button class="icon-btn context-x" type="button" data-action="cancel-context" aria-label="Cancel reply" title="Cancel reply">${icon('x', '', 18)}</button>
      </div>`;
    }
    return '';
  }

  function syncComposer() {
    const ta = $('#composerInput');
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 105)}px`;
    const typed = state.composer.text.length > 0;
    const canSend = state.composer.text.trim().length > 0;
    const mic = $('[data-action="composer-mic"]');
    const sched = $('[data-action="composer-schedule"]');
    const send = $('[data-action="composer-send"]');
    if (mic) mic.hidden = typed || !!state.composer.editId;
    if (sched) sched.hidden = !typed || !!state.composer.editId;
    if (send) {
      send.disabled = !canSend;
      send.setAttribute('aria-disabled', String(!canSend));
      send.classList.toggle('is-ready', canSend);
    }
  }

  function renderComposer() {
    const wrap = $('#composerWrap');
    if (!wrap) return;
    if (state.selectMode) { wrap.innerHTML = ''; return; }
    if (state.blocked) {
      wrap.innerHTML = `<div class="blocked-bar" role="status">
        <span class="blocked-copy">${icon('ban', '', 18)}<span>You blocked Mira. Unblock to send messages.</span></span>
        <button class="btn btn--secondary btn--sm" type="button" data-action="unblock">Unblock</button>
      </div>`;
      return;
    }
    if (state.rec && state.rec.mode === 'composer') {
      wrap.innerHTML = `<div class="composer composer--rec">
        <div class="rec-bar${state.rec.cancelArmed ? ' is-cancel' : ''}" role="status">
          <button class="icon-btn rec-x" type="button" data-action="rec-cancel" aria-label="Cancel recording" title="Cancel recording">${icon('x', '', 20)}</button>
          <span class="rec-dot" aria-hidden="true"></span>
          <span class="rec-timer" data-rec-time>${fmt((Date.now() - state.rec.startAt) / 1000)}</span>
          <span class="rec-wave-mini" aria-hidden="true">${miniBars(10)}</span>
          <span class="rec-hint" data-rec-hint>${state.rec.cancelArmed ? 'Release to cancel' : 'Slide left to cancel'}</span>
        </div>
      </div>`;
      return;
    }
    const ctx = composerContextHtml();
    const editing = !!state.composer.editId;
    wrap.innerHTML = `<div class="composer${ctx ? ' has-context' : ''}">
      ${ctx}
      <div class="composer-bar">
        <button class="comp-btn" type="button" data-action="composer-attach" aria-label="Add an attachment" title="Add attachment">${icon('plus', '', 22)}</button>
        <textarea id="composerInput" class="composer-input" rows="1" placeholder="${editing ? 'Edit message' : 'Message'}" aria-label="${editing ? 'Edit message to Mira' : 'Message Mira'}" autocomplete="off" spellcheck="true">${esc(state.composer.text)}</textarea>
        <button class="comp-btn" type="button" data-action="composer-camera" aria-label="Open camera" title="Camera">${icon('camera', '', 21)}</button>
        <button class="comp-btn comp-mic" type="button" data-action="composer-mic" aria-label="Hold to record a voice note" title="Hold to record. Quick tap opens the recorder.">${icon('mic', '', 21)}</button>
        <button class="comp-btn comp-schedule" type="button" data-action="composer-schedule" aria-label="Schedule send" title="Schedule send" hidden>${icon('calendar', '', 20)}</button>
        <button class="comp-btn comp-send" type="button" data-action="composer-send" aria-label="${editing ? 'Save changes' : 'Send message'}" title="${editing ? 'Save changes' : 'Send'}" disabled>${icon(editing ? 'check' : 'send', '', 20)}</button>
      </div>
    </div>`;
    syncComposer();
  }

  function focusComposer(selectAll = false) {
    const ta = $('#composerInput');
    if (!ta) return;
    ta.focus({ preventScroll: true });
    if (selectAll) ta.select();
    else {
      const end = ta.value.length;
      try { ta.setSelectionRange(end, end); } catch (_) { /* ignore */ }
    }
  }

  function setComposerText(text, focus = true) {
    state.composer.text = text;
    if (state.layer) closeLayer(false);
    renderComposer();
    if (focus) focusComposer();
  }

  function startReply(msgId) {
    const m = msgById(msgId);
    if (!m || m.kind === 'deleted') return;
    state.composer.replyTo = msgId;
    state.composer.editId = null;
    if (state.layer) closeLayer(false);
    renderComposer();
    focusComposer();
    logActivity(`Replying to ${authorName(m.from)}`);
    announce(`Replying to ${authorName(m.from)}.`);
  }

  function startEdit(msgId) {
    const m = msgById(msgId);
    if (!m || m.from !== 'me' || m.kind !== 'text' || m.kind === 'deleted') return;
    state.composer.editId = msgId;
    state.composer.replyTo = null;
    state.composer.text = m.body || '';
    if (state.layer) closeLayer(false);
    renderComposer();
    focusComposer();
    logActivity('Editing message');
    announce('Editing message.');
  }

  function cancelContext() {
    state.composer.editId = null;
    state.composer.replyTo = null;
    state.composer.text = '';
    renderComposer();
    focusComposer();
    announce('Reply or edit cancelled.');
  }

  /* Composer press-and-hold recording */
  function tickRecording() {
    if (state.rec && state.rec.mode === 'composer') {
      const el = $('#composerWrap [data-rec-time]');
      if (el) el.textContent = fmt((Date.now() - state.rec.startAt) / 1000);
    }
    if (state.audio.mode === 'recording') {
      const a = state.audio;
      const elapsed = audioElapsed(a);
      const timer = $('#audioTimer');
      const count = $('#audioCountdown');
      if (timer) timer.textContent = fmt(elapsed / 1000);
      if (count) count.textContent = `${fmt(Math.max(0, AUDIO_MAX - Math.floor(elapsed / 1000)))} left`;
      if (elapsed >= AUDIO_MAX * 1000) finishAudioRecord();
    }
  }

  function startComposerRecord(e) {
    if (state.rec || state.blocked || state.layer) return;
    state.rec = { mode: 'composer', startX: e.clientX, startAt: Date.now(), cancelArmed: false };
    haptic(8);
    renderComposer();
    clearInterval(recTimer);
    recTimer = setInterval(tickRecording, 120);
  }

  function finishComposerRecord(cancelled = false) {
    const rec = state.rec;
    if (!rec || rec.mode !== 'composer') return;
    const elapsed = Date.now() - rec.startAt;
    const armed = rec.cancelArmed;
    clearInterval(recTimer);
    recTimer = null;
    state.rec = null;
    renderComposer();
    if (cancelled || armed) {
      if (!cancelled) showToast('Recording cancelled.');
      logActivity('Voice recording cancelled');
      return;
    }
    if (elapsed < 400) {
      openAttachments('audio');
      return;
    }
    const duration = clamp(Math.round(elapsed / 1000), 1, 56);
    sendVoiceNote(duration);
  }

  /* ------------------------------------------------------------------ */
  /* Sending, uploads, status progression                                */
  /* ------------------------------------------------------------------ */

  const VOICE_TEXTS = [
    'Sounds good, I will be there in ten minutes.',
    'I found a quieter path along the river, let us take that one.',
    'Can you bring the spare battery for the camera?',
    'The market opens at nine, so coffee first makes sense.',
  ];

  function updateStatusDom(m) {
    $$(`[data-status-msg="${escapeSel(m.id)}"]`).forEach((el) => { el.innerHTML = statusHtml(m); });
  }

  function progressOutgoing(id) {
    setTimeout(() => {
      const m = msgById(id);
      if (m && m.status === 'sent') { m.status = 'delivered'; updateStatusDom(m); }
    }, 700);
    setTimeout(() => {
      const m = msgById(id);
      if (m && m.status === 'delivered') { m.status = 'read'; updateStatusDom(m); }
    }, 1900);
  }

  function updateUploadDom(m) {
    const pct = Math.round(m.upload || 0);
    $$(`[data-upload-msg="${escapeSel(m.id)}"]`).forEach((el) => {
      const pctEl = $('.upload-pct', el);
      if (pctEl) pctEl.textContent = `${pct}%`;
      const fill = $('.upload-fill', el);
      if (fill) fill.style.transform = `scaleX(${pct / 100})`;
    });
    const foot = $(`[data-upload-foot="${escapeSel(m.id)}"]`);
    if (foot) foot.textContent = `${pct}%`;
  }

  function tickUploads() {
    let any = false;
    state.messages.forEach((m) => {
      if (m.status !== 'uploading') return;
      any = true;
      if (state.offline) return;
      const step = m.kind === 'file' ? 10 : 8;
      m.upload = Math.min(100, (m.upload || 0) + step);
      if (m.upload >= 100) {
        m.upload = 100;
        m.status = 'sent';
        renderThread();
        const label = m.kind === 'file' ? 'File sent.' : 'Photo sent.';
        showToast(label);
        logActivity(m.kind === 'file' ? 'File sent' : 'Photo sent');
        announce(label);
        progressOutgoing(m.id);
      } else {
        updateUploadDom(m);
      }
    });
    if (!any && uploadTimer) {
      clearInterval(uploadTimer);
      uploadTimer = null;
    }
  }

  function startUploadLoop() {
    if (!uploadTimer) uploadTimer = setInterval(tickUploads, 180);
  }

  function retryUpload(msgId) {
    const m = msgById(msgId);
    if (!m) return;
    if (state.offline) {
      showToast('You\'re offline. Reconnect before retrying.');
      logActivity('Retry blocked, still offline');
      return;
    }
    m.status = 'uploading';
    m.upload = 0;
    m.uploadError = '';
    startUploadLoop();
    renderThread();
    showToast('Retrying upload.');
    logActivity(m.kind === 'file' ? 'Retrying file upload' : 'Retrying photo upload');
    announce('Retrying upload.');
  }

  function sendUploads(items) {
    if (!items.length) return;
    if (state.layer) closeLayer(false);
    const created = [];
    items.forEach((it) => {
      const m = Object.assign({
        id: uid('m'), from: 'me', kind: 'image', time: nowTime(), upload: 0, uploadError: '',
        replyTo: items.length === 1 ? state.composer.replyTo : null,
      }, it);
      if (state.offline) {
        m.status = 'failed';
        m.uploadError = 'You\'re offline. Retry when connected.';
      } else {
        m.status = 'uploading';
      }
      state.messages.push(m);
      created.push(m);
    });
    state.composer.replyTo = null;
    state.composer.editId = null;
    state.composer.text = '';
    state.forceBottom = true;
    if (!state.offline) startUploadLoop();
    renderBanners();
    renderThread();
    renderComposer();
    if (!state.blocked && !state.selectMode) focusComposer();
    scrollToBottom(reducedNow() ? 'auto' : 'smooth');
    haptic(8);
    if (state.offline) {
      showToast('You\'re offline. Upload saved as failed, retry when connected.');
      logActivity('Upload failed, offline');
      announce('Offline. Upload failed and can be retried when connected.');
    } else if (created.length === 1) {
      const isFile = created[0].kind === 'file';
      showToast(isFile ? 'Attaching file...' : 'Uploading photo...');
      logActivity(isFile ? 'File upload started' : 'Photo upload started');
    } else {
      showToast(`Uploading ${created.length} photos...`);
      logActivity(`${created.length} photos uploading`);
    }
  }

  function sendComposer() {
    if (state.layer) return;
    const text = state.composer.text.trim();
    if (!text) return;
    if (state.composer.editId) {
      const m = msgById(state.composer.editId);
      if (m && m.kind === 'text') {
        m.body = text;
        m.edited = true;
        state.composer.editId = null;
        state.composer.text = '';
        state.composer.replyTo = null;
        renderComposer();
        renderThread();
        focusComposer();
        showToast('Message updated.');
        logActivity('Message edited');
        announce('Message updated.');
      }
      return;
    }
    const replyTo = state.composer.replyTo;
    const msg = {
      id: uid('m'), from: 'me', kind: 'text', body: text, replyTo, time: nowTime(),
      status: state.offline ? 'queued' : 'sent', reactions: [],
    };
    state.messages.push(msg);
    state.composer.text = '';
    state.composer.replyTo = null;
    state.forceBottom = true;
    renderBanners();
    renderThread();
    renderComposer();
    focusComposer();
    haptic(8);
    if (state.offline) {
      showToast('Offline. Message will send when you reconnect.');
      logActivity('Message queued offline');
      announce('Message queued. It will send when you reconnect.');
    } else {
      showToast('Message sent.');
      logActivity('Message sent');
      announce('Message sent.');
      progressOutgoing(msg.id);
    }
  }

  function sendVoiceNote(duration, waveform = null, voiceText = null) {
    const dur = clamp(Math.round(duration || 1), 1, 56);
    const wave = waveform || WAVE_SETS[waveSeq++ % WAVE_SETS.length].slice();
    const msg = {
      id: uid('m'), from: 'me', kind: 'voice', duration: dur, waveform: wave,
      voiceText: voiceText || VOICE_TEXTS[waveSeq % VOICE_TEXTS.length], time: nowTime(),
      status: state.offline ? 'queued' : 'sent', replyTo: state.composer.replyTo || null,
    };
    state.composer.replyTo = null;
    state.composer.editId = null;
    state.messages.push(msg);
    state.forceBottom = true;
    renderBanners();
    renderThread();
    renderComposer();
    if (!state.blocked && !state.selectMode) focusComposer();
    scrollToBottom(reducedNow() ? 'auto' : 'smooth');
    haptic(8);
    showToast(state.offline ? 'Offline. Voice note will send when you reconnect.' : 'Voice note sent.');
    logActivity(state.offline ? 'Voice note queued offline' : 'Voice note sent');
    if (!state.offline) progressOutgoing(msg.id);
    announce(state.offline ? 'Voice note queued offline.' : 'Voice note sent.');
  }

  function sendQuickMessage(fields, toastText, logText) {
    if (state.layer) closeLayer(false);
    const msg = Object.assign({
      id: uid('m'), from: 'me', time: nowTime(), status: state.offline ? 'queued' : 'sent',
      replyTo: state.composer.replyTo || null,
    }, fields);
    state.composer.replyTo = null;
    state.messages.push(msg);
    state.forceBottom = true;
    renderBanners();
    renderThread();
    renderComposer();
    if (!state.blocked && !state.selectMode) focusComposer();
    scrollToBottom(reducedNow() ? 'auto' : 'smooth');
    haptic(8);
    showToast(state.offline ? `Offline. ${toastText} will send when you reconnect.` : toastText);
    logActivity(state.offline ? `${logText}, queued offline` : logText);
    if (!state.offline) progressOutgoing(msg.id);
    return msg;
  }

  /* ------------------------------------------------------------------ */
  /* Selection mode                                                      */
  /* ------------------------------------------------------------------ */

  function enterSelect(initialIds = []) {
    state.selectMode = true;
    state.selected = new Set(initialIds.filter((id) => { const m = msgById(id); return m && m.kind !== 'deleted' && m.kind !== 'system'; }));
    state.rec = null;
    clearInterval(recTimer); recTimer = null;
    renderBanners();
    renderThread(`.msg-row[data-msg="${escapeSel(initialIds[0] || '')}"]`);
    renderComposer();
    announce(`${state.selected.size} messages selected. Selection mode.`);
    logActivity('Selection mode opened');
  }

  function exitSelect() {
    state.selectMode = false;
    state.selected.clear();
    renderBanners();
    renderThread();
    renderComposer();
    if (!state.blocked) focusComposer();
    announce('Selection mode closed.');
  }

  function toggleSelect(msgId, focus = true) {
    const m = msgById(msgId);
    if (!m || m.kind === 'deleted' || m.kind === 'system') return;
    if (state.selected.has(msgId)) state.selected.delete(msgId);
    else state.selected.add(msgId);
    renderBanners();
    renderThread(focus ? `.msg-row[data-msg="${escapeSel(msgId)}"]` : '');
    announce(`${state.selected.size} messages selected.`);
  }

  function selectedSnippets() {
    return Array.from(state.selected).map((id) => msgById(id)).filter(Boolean).map((m) => `${authorName(m.from)}: ${snippetOf(m, 140)}`);
  }

  function copySelected() {
    const lines = selectedSnippets();
    if (!lines.length) return;
    copyText(lines.join('\n')).then((ok) => showToast(ok ? `Copied ${lines.length} ${lines.length === 1 ? 'message' : 'messages'}.` : 'Copy isn\'t available here.'));
  }

  /* ------------------------------------------------------------------ */
  /* Clipboard, offline, shared helpers                                  */
  /* ------------------------------------------------------------------ */

  async function copyText(text) {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch (_) { ok = false; }
    }
    return ok;
  }

  function reconnect() {
    if (!state.offline) { showToast('You\'re already online.'); return; }
    state.offline = false;
    let queued = 0;
    state.messages.forEach((m) => {
      if (m.status === 'queued') {
        m.status = 'sent';
        queued += 1;
        progressOutgoing(m.id);
      }
    });
    if (state.messages.some((m) => m.status === 'uploading')) startUploadLoop();
    renderBanners();
    renderThread();
    renderChrome();
    logActivity(queued ? `Back online, ${queued} queued ${queued === 1 ? 'message' : 'messages'} sent` : 'Back online');
    showToast(queued ? `Back online. ${queued} queued ${queued === 1 ? 'message' : 'messages'} sent.` : 'Back online.');
    announce('Back online.');
  }

  function setOffline(on) {
    state.offline = !!on;
    if (state.audio.mode === 'recording') cancelAudioRecord(false);
    renderChrome();
    renderBanners();
    renderThread();
    if (state.layer) renderLayer();
    logActivity(state.offline ? 'Offline mode on' : 'Back online', { focusPanel: '' });
  }

  /* ------------------------------------------------------------------ */
  /* Overlay layers: infrastructure                                      */
  /* ------------------------------------------------------------------ */

  function openLayer(layer, opts = {}) {
    if (!state.layer) {
      const el = opts.trigger || document.activeElement;
      state.previousFocus = el;
      state.returnFocus = {
        el,
        panel: el && el.dataset ? (el.dataset.panel || el.dataset.panelFocus || '') : '',
        action: el && el.dataset ? (el.dataset.action || '') : '',
        msg: el && el.dataset ? (el.dataset.msg || '') : '',
      };
      layerIdSeq += 1;
      layer.id = layerIdSeq;
    }
    state.layer = layer;
    renderLayer(opts.focus || '');
  }

  function switchLayer(layer, focusSel = '') {
    state.layer = layer;
    renderLayer(focusSel);
  }

  function restoreFocus() {
    const rf = state.returnFocus;
    state.previousFocus = null;
    state.returnFocus = null;
    if (rf) {
      const valid = rf.el && rf.el !== document.body && document.contains(rf.el) && !rf.el.closest('.overlay-root');
      if (valid) {
        rf.el.focus({ preventScroll: true });
        if (document.activeElement === rf.el) return;
      }
      if (rf.panel) {
        const p = $(`#panelBody [data-panel="${escapeSel(rf.panel)}"], #panelBody [data-panel-focus="${escapeSel(rf.panel)}"]`);
        if (p) { p.focus({ preventScroll: true }); return; }
      }
      if (rf.action) {
        const a = $(`.thread [data-action="${escapeSel(rf.action)}"][data-msg="${escapeSel(rf.msg || '')}"]`);
        if (a) { a.focus({ preventScroll: true }); return; }
      }
    }
    const ta = $('#composerInput');
    if (ta) ta.focus({ preventScroll: true });
  }

  function closeLayer(restore = true) {
    if (!state.layer) return;
    if (state.layer.type === 'viewonce' && viewOnceTimer) {
      clearInterval(viewOnceTimer);
      viewOnceTimer = null;
    }
    state.layer = null;
    const root = $('#overlayRoot');
    if (root) root.innerHTML = '';
    const ui = $('#phoneUi');
    if (ui) { ui.inert = false; ui.removeAttribute('inert'); }
    if (restore) restoreFocus();
  }

  function sheetHtml(layer, title, bodyHtml, opts = {}) {
    const label = opts.label || title;
    return `<div class="layer layer--sheet" data-layer="${layer.type}">
      <button class="layer-scrim" type="button" data-action="layer-close" aria-label="Close ${esc(label)}" tabindex="-1"></button>
      <section class="sheet ${opts.tall ? 'sheet--tall' : ''} ${opts.cls || ''}" role="dialog" aria-modal="true" aria-label="${esc(label)}">
        <div class="sheet-grip" data-sheet-drag aria-hidden="true"></div>
        <header class="sheet-head" data-sheet-drag>
          <h2 class="sheet-title">${esc(title)}</h2>
          <button class="icon-btn" type="button" data-action="layer-close" aria-label="Close ${esc(label)}">${icon('x', '', 20)}</button>
        </header>
        ${bodyHtml}
      </section>
    </div>`;
  }

  function dialogHtml(type, title, innerHtml, cls = '') {
    return `<div class="layer layer--center layer--${type}" data-layer="${type}">
      <button class="layer-scrim" type="button" data-action="layer-close" aria-label="Close ${esc(title)}" tabindex="-1"></button>
      <section class="dialog ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
        ${innerHtml}
      </section>
    </div>`;
  }

  function dialogHead(title, sub = '') {
    return `<div class="dialog-head"><h2 class="dialog-title">${esc(title)}</h2>${sub ? `<p class="dialog-sub">${esc(sub)}</p>` : ''}</div>`;
  }

  function dialogActions(secondaryHtml, primaryHtml) {
    return `<div class="dialog-actions">${secondaryHtml}${primaryHtml}</div>`;
  }

  function radioRow(action, dataAttr, value, checked, title, sub = '') {
    const attrs = dataAttr;
    return `<button class="row-btn row-btn--radio" type="button" role="radio" aria-checked="${checked}" data-action="${action}" ${attrs}>
      <span class="row-copy"><span class="row-title">${esc(title)}</span>${sub ? `<span class="row-sub">${esc(sub)}</span>` : ''}</span>
      <span class="radio-mark" aria-hidden="true">${checked ? icon('check', '', 13) : ''}</span>
    </button>`;
  }

  /* ------------------------------------------------------------------ */
  /* Attachments sheet                                                   */
  /* ------------------------------------------------------------------ */

  function galleryTabHtml() {
    const order = PHOTOS.filter((p) => state.attach.selectedPhotos.has(p.id));
    const count = order.length;
    const body = `<p class="attach-lead">Pick up to 10 photos or videos. Each selected item uploads to the chat.</p>
      <div class="gallery-grid">
        ${PHOTOS.map((p) => {
          const idx = order.findIndex((x) => x.id === p.id);
          const sel = idx >= 0;
          return `<button class="gal-tile${sel ? ' is-selected' : ''}" type="button" data-action="gal-tile" data-photo="${p.id}" aria-pressed="${sel}" aria-label="${esc(p.name)}${p.kind === 'video' ? `, video ${p.dur}` : ''}">
            <img src="${p.src}" alt="" loading="lazy" decoding="async" width="120" height="120">
            ${p.kind === 'video' ? `<span class="gal-badge">${icon('play', '', 12)}<span>${p.dur}</span></span>` : ''}
            <span class="gal-check" aria-hidden="true">${sel ? `<span>${idx + 1}</span>` : ''}</span>
          </button>`;
        }).join('')}
      </div>`;
    const foot = `<footer class="sheet-foot">
      <span class="foot-count" aria-live="polite">${count ? `${count} selected` : 'Nothing selected'}</span>
      <button class="btn btn--secondary" type="button" data-action="layer-close">Cancel</button>
      <button class="btn btn--primary" type="button" data-action="gal-send" ${count ? '' : 'disabled'}>${icon('send', '', 18)}<span>Send${count ? ` ${count}` : ''}</span></button>
    </footer>`;
    return { body, foot };
  }

  function cameraTabHtml() {
    const shot = state.attach.cameraShot;
    if (shot) {
      return {
        body: `<p class="attach-lead">Photo captured. Use it or retake.</p>
          <div class="cam-preview"><img src="${shot.src}" alt="${esc(shot.alt)}" loading="lazy" decoding="async" width="320" height="300"></div>`,
        foot: `<footer class="sheet-foot"><button class="btn btn--secondary" type="button" data-action="camera-retake">${icon('flip', '', 18)}<span>Retake</span></button><button class="btn btn--primary" type="button" data-action="camera-use">${icon('check', '', 18)}<span>Use photo</span></button></footer>`,
      };
    }
    const front = state.attach.cameraFacing === 'front';
    const src = front ? '../assets/photos/sq-cafe.webp' : '../assets/photos/sq-valley.webp';
    const facingLabel = front ? 'Front camera' : 'Back camera';
    return {
      body: `<p class="attach-lead">Mock viewfinder. The shutter captures a local fixture photo.</p>
        <div class="cam-view${front ? ' is-front' : ''}">
          <img src="${src}" alt="${esc(facingLabel)} preview" loading="lazy" decoding="async" width="320" height="360">
          <span class="cam-grid" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <span class="cam-chip">${icon('camera', '', 14)}<span>${facingLabel}</span></span>
          <span class="cam-flash" id="camFlash" aria-hidden="true"></span>
        </div>
        <div class="cam-controls">
          <span class="cam-spacer" aria-hidden="true"></span>
          <button class="cam-shutter" type="button" data-action="camera-shutter" aria-label="Take photo" title="Take photo"><span class="cam-shutter-inner" aria-hidden="true"></span></button>
          <button class="cam-flip" type="button" data-action="camera-flip" aria-label="Flip camera" title="Flip camera">${icon('flip', '', 22)}</button>
        </div>`,
      foot: '',
    };
  }

  function filesTabHtml() {
    const count = state.attach.selectedFiles.size;
    const body = `<p class="attach-lead">Files from this device. Tap to select one or more.</p>
      <div class="file-list" role="group" aria-label="Files">
        ${FILES.map((f) => {
          const sel = state.attach.selectedFiles.has(f.id);
          return `<button class="file-row${sel ? ' is-selected' : ''}" type="button" data-action="file-toggle" data-file="${f.id}" aria-pressed="${sel}">
            <span class="file-row-ic" aria-hidden="true">${icon('file', '', 20)}</span>
            <span class="file-row-copy"><span class="file-row-name">${esc(f.name)}</span><span class="file-row-meta">${esc(f.meta)}</span></span>
            <span class="file-check" aria-hidden="true">${sel ? icon('check', '', 14) : ''}</span>
          </button>`;
        }).join('')}
      </div>`;
    const foot = `<footer class="sheet-foot">
      <span class="foot-count">${count ? `${count} file${count > 1 ? 's' : ''} selected` : 'Pick a file'}</span>
      <button class="btn btn--secondary" type="button" data-action="layer-close">Cancel</button>
      <button class="btn btn--primary" type="button" data-action="files-send" ${count ? '' : 'disabled'}>${icon('file', '', 18)}<span>Attach${count ? ` ${count}` : ''}</span></button>
    </footer>`;
    return { body, foot };
  }

  const AUDIO_MAX = 56;

  function audioElapsed(a) {
    if (a.mode !== 'recording') return (a.duration || 0) * 1000;
    return a.paused ? a.baseMs : a.baseMs + (Date.now() - a.startAt);
  }

  function audioTabHtml() {
    const a = state.audio;
    if (a.mode === 'recording') {
      const elapsed = audioElapsed(a);
      const left = Math.max(0, AUDIO_MAX - Math.floor(elapsed / 1000));
      const paused = a.paused;
      const bars = WAVE_SETS[0].map((h, i) => `<span class="rw-bar" style="--h:${h}px;animation-delay:${i * 45}ms"></span>`).join('');
      const body = `<div class="audio-panel" id="audioRecPanel">
        <div class="rec-top"><span class="rec-dot${paused ? ' is-paused' : ''}" aria-hidden="true"></span><span class="rec-label">${paused ? 'Paused' : 'Recording'}</span><span class="rec-timer" id="audioTimer">${fmt(elapsed / 1000)}</span><span class="rec-count" id="audioCountdown">${fmt(left)} left</span></div>
        <div class="rec-wave${paused ? ' is-paused' : ''}${a.cancelArmed ? ' is-cancel' : ''}" aria-hidden="true">${bars}</div>
        <p class="audio-sub rec-hint" id="audioHint">${a.cancelArmed ? 'Release to cancel' : 'Slide left to cancel, or tap Cancel.'}</p>
        <div class="rec-controls">
          <button class="btn btn--secondary btn--icon-text" type="button" data-action="audio-cancel">${icon('x', '', 18)}<span>Cancel</span></button>
          <button class="btn btn--secondary btn--icon-text" type="button" data-action="audio-pause">${icon(paused ? 'play' : 'pause', '', 18)}<span>${paused ? 'Resume' : 'Pause'}</span></button>
          <button class="btn btn--primary btn--icon-text" type="button" data-action="audio-stop">${icon('check', '', 18)}<span>Stop</span></button>
        </div>
      </div>`;
      return { body, foot: '' };
    }
    if (a.mode === 'recorded') {
      const wave = a.waveform || SEED_WAVE;
      const bars = wave.map((h) => `<span class="rw-bar rw-bar--static" style="--h:${h}px"></span>`).join('');
      const body = `<div class="audio-panel">
        <div class="rec-top"><span class="rec-ok" aria-hidden="true">${icon('check', '', 16)}</span><span class="rec-label">Voice note ready</span><span class="rec-timer">${fmt(a.duration)}</span></div>
        <div class="rec-wave rec-wave--static" aria-hidden="true">${bars}</div>
        <p class="audio-sub">Recorded within the 0:56 limit. Send it to the chat, or re-record.</p>
      </div>`;
      const foot = `<footer class="sheet-foot"><button class="btn btn--secondary" type="button" data-action="audio-redo">${icon('retry', '', 18)}<span>Re-record</span></button><button class="btn btn--primary" type="button" data-action="audio-send">${icon('send', '', 18)}<span>Send voice note</span></button></footer>`;
      return { body, foot };
    }
    const body = `<div class="audio-panel">
      <div class="audio-orb" aria-hidden="true">${icon('mic', '', 30)}</div>
      <h3 class="audio-title">Hold to record a voice note</h3>
      <p class="audio-sub">Hold the button, or press Enter to start. Slide left while holding to cancel.</p>
      <button class="audio-hold" type="button" data-action="audio-record" aria-label="Hold to record a voice note">${icon('mic', '', 22)}<span>Hold to record</span></button>
      <p class="audio-limit">Countdown starts at <strong>0:56</strong></p>
    </div>`;
    return { body, foot: '' };
  }

  function stickersTabHtml() {
    const sub = state.attach.stickerTab;
    const subTabs = [['stickers', 'Stickers'], ['emoji', 'Emoji'], ['gif', 'GIF']];
    const subseg = `<div class="subseg" role="tablist" aria-label="Sticker type">${subTabs.map(([id, label]) => `<button class="subseg-btn" type="button" role="tab" aria-selected="${sub === id}" data-action="sticker-tab" data-stab="${id}">${label}</button>`).join('')}</div>`;
    let content = '';
    if (sub === 'stickers') {
      content = `<div class="sticker-grid">${STICKERS.map((st) => `<button class="sticker-item" type="button" data-action="sticker-item" data-sticker="${st.id}" aria-label="Send sticker: ${esc(st.label)}">${stickerSvg(st)}</button>`).join('')}</div>`;
    } else if (sub === 'emoji') {
      content = `<div class="emoji-grid">${EMOJI_SET.map((e) => `<button class="emoji-btn" type="button" data-action="emoji-item" data-emoji="${e}" aria-label="Insert ${reactionName(e)} emoji">${reactionGlyph(e, 26)}</button>`).join('')}</div><p class="attach-note">Emoji are inserted into the message field, not sent straight away.</p>`;
    } else {
      content = `<div class="gif-grid">${GIFS.map((g) => `<button class="gif-item" type="button" data-action="gif-item" data-gif="${g.id}" aria-label="Send GIF: ${esc(g.label)}"><img src="${g.src}" alt="" loading="lazy" decoding="async" width="160" height="120"><span class="gif-label">${esc(g.label)}</span><span class="media-tag">GIF</span></button>`).join('')}</div>`;
    }
    return { body: `${subseg}${content}`, foot: '' };
  }

  function pollTabHtml() {
    const d = state.attach.pollDraft;
    const body = `<form class="poll-form" id="pollForm" novalidate>
      <label class="field-label" for="pollQuestion">Question</label>
      <input class="field" id="pollQuestion" type="text" maxlength="90" placeholder="Ask a question" value="${esc(d.question)}" autocomplete="off">
      <div class="field-label-row"><span class="field-label">Options</span><span class="field-help">2 to 4 options</span></div>
      <div class="poll-options-edit">
        ${d.options.map((opt, i) => `<div class="poll-option-edit">
          <span class="poll-num" aria-hidden="true">${i + 1}</span>
          <input class="field" type="text" data-poll-option="${i}" maxlength="60" placeholder="Option ${i + 1}" value="${esc(opt)}" aria-label="Option ${i + 1}" autocomplete="off">
          ${d.options.length > 2 ? `<button class="icon-btn" type="button" data-action="poll-remove-option" data-idx="${i}" aria-label="Remove option ${i + 1}">${icon('minus', '', 18)}</button>` : ''}
        </div>`).join('')}
      </div>
      ${d.options.length < 4 ? `<button class="text-btn poll-add" type="button" data-action="poll-add-option">${icon('plus', '', 18)}<span>Add option</span></button>` : ''}
      <button class="switch-row switch-row--inline" type="button" role="switch" aria-checked="${d.multiple}" data-action="toggle-poll-multiple">
        <span class="switch-copy"><span class="switch-title">Allow multiple answers</span><span class="switch-sub">Voters can pick more than one option</span></span>
        <span class="toggle" aria-hidden="true"><span class="toggle-thumb"></span></span>
      </button>
      ${d.error ? `<p class="form-error" role="alert">${icon('alert', '', 15)}<span>${esc(d.error)}</span></p>` : ''}
    </form>`;
    const foot = `<footer class="sheet-foot"><span class="foot-count">Sent as a poll card</span><button class="btn btn--primary" type="button" data-action="poll-send">${icon('poll', '', 18)}<span>Send poll</span></button></footer>`;
    return { body, foot };
  }

  function locationTabHtml() {
    if (state.permission === 'denied') {
      const body = `<div class="loc-panel">
        <div class="loc-map-wrap">${mapGraphic('Riverside market')}</div>
        <div class="denied-box" role="alert">${icon('ban', '', 22)}<div><h3>Location permission is off</h3><p>Orbit needs location access to share a place or a live position. Try again when you are ready.</p></div></div>
        <p class="attach-note">${icon('shield', '', 15)}<span>Mock only. Nothing leaves this page and no real location is read.</span></p>
        <button class="btn btn--primary btn--block" type="button" data-action="loc-try-again">${icon('refresh', '', 18)}<span>Try again</span></button>
      </div>`;
      return { body, foot: '' };
    }
    const granted = state.permission === 'granted';
    const body = `<div class="loc-panel">
      <div class="loc-map-wrap">${mapGraphic('Riverside market')}</div>
      <div class="loc-perm-line">
        ${granted ? `<span class="perm-chip is-on">${icon('shield', '', 14)}<span>Location access on</span></span>` : `<span class="perm-chip">${icon('lock', '', 14)}<span>Permission asked before sharing</span></span>`}
        <span class="loc-privacy-inline">Mock map</span>
      </div>
      <div class="loc-choices">
        <button class="loc-choice loc-choice--primary" type="button" data-action="loc-share" data-mode="live">${icon('map-pin', '', 22)}<span class="loc-choice-copy"><span class="loc-choice-title">Share live location</span><span class="loc-choice-sub">Updates for 15 minutes with a timer and Stop sharing</span></span></button>
        <button class="loc-choice" type="button" data-action="loc-share" data-mode="static">${icon('map-pin', '', 22)}<span class="loc-choice-copy"><span class="loc-choice-title">Share a place</span><span class="loc-choice-sub">Sends a static map card for Riverside market</span></span></button>
      </div>
      <p class="attach-note">${icon('shield', '', 15)}<span>Preview uses a map placeholder and mock coordinates. No real location is read.</span></p>
    </div>`;
    return { body, foot: '' };
  }

  function contactTabHtml() {
    const body = `<p class="attach-lead">Send a contact card. The receiver can open it and share the QR code.</p>
      <div class="contact-list">
        ${CONTACTS.map((c) => `<button class="contact-row" type="button" data-action="contact-pick" data-contact="${c.id}">
          ${avatar(c.initials, c.tone, 40)}
          <span class="contact-row-copy"><span class="contact-row-name">${esc(c.name)}</span><span class="contact-row-sub">${esc(c.handle)}, ${esc(c.note)}</span></span>
          ${icon('chevron-right', '', 18)}
        </button>`).join('')}
      </div>`;
    return { body, foot: '' };
  }

  function attachmentsHtml(layer) {
    const tab = state.attach.tab;
    const tabs = `<div class="attach-tabs" role="tablist" aria-label="Attachment type">
      ${ATTACH_TABS.map((t) => `<button class="attach-tab" type="button" role="tab" id="atab-${t.id}" aria-selected="${tab === t.id}" aria-controls="attachPanel" tabindex="${tab === t.id ? '0' : '-1'}" data-action="attach-tab" data-tab="${t.id}" ${tab === t.id ? 'data-autofocus' : ''}>${icon(t.icon, '', 18)}<span>${t.label}</span></button>`).join('')}
    </div>`;
    let part = { body: '', foot: '' };
    if (tab === 'gallery') part = galleryTabHtml();
    else if (tab === 'camera') part = cameraTabHtml();
    else if (tab === 'files') part = filesTabHtml();
    else if (tab === 'audio') part = audioTabHtml();
    else if (tab === 'stickers') part = stickersTabHtml();
    else if (tab === 'poll') part = pollTabHtml();
    else if (tab === 'location') part = locationTabHtml();
    else if (tab === 'contact') part = contactTabHtml();
    const inner = `${tabs}<div class="sheet-body attach-panel" id="attachPanel" role="tabpanel" aria-labelledby="atab-${tab}">${part.body}</div>${part.foot}`;
    return sheetHtml(layer, 'Add to chat', inner, { tall: true, cls: 'sheet--attach' });
  }

  function openAttachments(tab) {
    if (state.blocked) { showToast('Unblock Mira before adding attachments.'); return; }
    if (tab) state.attach.tab = tab;
    else state.attach.tab = state.attach.tab || 'gallery';
    openLayer({ type: 'attachments' });
  }

  /* Camera mock */
  function captureCamera() {
    const flash = $('#camFlash');
    const commit = () => {
      const front = state.attach.cameraFacing === 'front';
      state.attach.cameraShot = {
        src: front ? '../assets/photos/sq-cafe.webp' : '../assets/photos/sq-valley.webp',
        alt: front ? 'Front camera capture' : 'Back camera capture',
      };
      renderLayer('[data-action="camera-use"]');
      logActivity('Photo captured in mock camera');
      announce('Photo captured.');
    };
    if (flash && !reducedNow()) {
      flash.classList.add('is-on');
      setTimeout(commit, 190);
    } else {
      commit();
    }
  }

  /* Audio recorder in the sheet */
  function startAudioRecord(e) {
    if (state.audio.mode !== 'idle') return;
    state.audio = {
      mode: 'recording', baseMs: 0, startAt: Date.now(), paused: false, cancelArmed: false,
      latched: false, holding: true, pointerId: e && e.pointerId != null ? e.pointerId : null,
      startX: e && e.clientX != null ? e.clientX : 0, duration: 0, waveform: null,
    };
    haptic(8);
    renderLayer('[data-action="audio-pause"]');
    clearInterval(recTimer);
    recTimer = setInterval(tickRecording, 120);
    logActivity('Voice recording started');
    announce('Recording. Pause, stop or cancel are available.');
  }

  function audioCancelDom(armed) {
    const wave = $('#audioRecPanel .rec-wave');
    const hint = $('#audioHint');
    if (wave) wave.classList.toggle('is-cancel', armed);
    if (hint) hint.textContent = armed ? 'Release to cancel' : 'Slide left to cancel, or tap Cancel.';
  }

  function toggleAudioPause() {
    const a = state.audio;
    if (a.mode !== 'recording') return;
    if (a.paused) {
      a.startAt = Date.now();
      a.paused = false;
      a.latched = true;
      logActivity('Voice recording resumed');
      announce('Recording resumed.');
    } else {
      a.baseMs = audioElapsed(a);
      a.paused = true;
      logActivity('Voice recording paused');
      announce('Recording paused.');
    }
    renderLayer('[data-action="audio-pause"]');
  }

  function finishAudioRecord() {
    const a = state.audio;
    if (a.mode !== 'recording') return;
    const elapsed = audioElapsed(a);
    a.duration = clamp(Math.ceil(elapsed / 1000), 1, AUDIO_MAX);
    a.waveform = WAVE_SETS[waveSeq++ % WAVE_SETS.length].slice();
    a.mode = 'recorded';
    a.paused = false;
    a.holding = false;
    a.cancelArmed = false;
    clearInterval(recTimer);
    recTimer = null;
    renderLayer('[data-action="audio-send"]');
    showToast(`Voice note ready, ${fmt(a.duration)}.`);
    logActivity(`Voice note recorded, ${fmt(a.duration)}`);
    announce(`Recording stopped. Voice note ready, ${fmt(a.duration)}.`);
  }

  function cancelAudioRecord(userInitiated = true) {
    const a = state.audio;
    const was = a.mode === 'recording';
    clearInterval(recTimer);
    recTimer = null;
    state.audio = { mode: 'idle', baseMs: 0, startAt: 0, paused: false, cancelArmed: false, latched: false, duration: 0, waveform: null };
    if (was) {
      renderLayer('[data-action="audio-record"]');
      if (userInitiated) {
        showToast('Recording cancelled.');
        logActivity('Voice recording cancelled');
        announce('Recording cancelled.');
      }
    }
  }

  function audioRecordedSend() {
    const a = state.audio;
    if (a.mode !== 'recorded') return;
    const dur = a.duration || 1;
    const wave = a.waveform || SEED_WAVE.slice();
    state.audio = { mode: 'idle', baseMs: 0, startAt: 0, paused: false, cancelArmed: false, latched: false, duration: 0, waveform: null };
    closeLayer(false);
    sendVoiceNote(dur, wave);
  }

  function audioRedo() {
    clearInterval(recTimer);
    recTimer = null;
    state.audio = { mode: 'idle', baseMs: 0, startAt: 0, paused: false, cancelArmed: false, latched: false, duration: 0, waveform: null };
    renderLayer('[data-action="audio-record"]');
    logActivity('Ready to re-record');
  }

  /* Poll composer */
  function addPollOption() {
    const d = state.attach.pollDraft;
    if (d.options.length >= 4) return;
    d.options.push('');
    d.error = '';
    renderLayer(`[data-poll-option="${d.options.length - 1}"]`);
  }

  function removePollOption(idx) {
    const d = state.attach.pollDraft;
    if (d.options.length <= 2) return;
    d.options.splice(idx, 1);
    d.error = '';
    renderLayer('[data-action="poll-add-option"], [data-poll-option="0"]');
  }

  function sendPollFromComposer() {
    const d = state.attach.pollDraft;
    const question = d.question.trim();
    const labels = d.options.map((o) => o.trim()).filter(Boolean);
    if (!question || labels.length < 2) {
      d.error = 'Add a question and at least two filled options.';
      renderLayer(question ? '[data-poll-option]' : '#pollQuestion');
      showToast('Add a question and at least two options.');
      return;
    }
    const poll = {
      question,
      options: labels.map((label, i) => ({ id: `opt-${i}-${++idSeq}`, label, votes: 0 })),
      multiple: !!d.multiple, myVotes: [], closed: false, ends: 'in 1 day',
    };
    state.attach.pollDraft = { question: '', options: ['', ''], multiple: false, error: '' };
    sendQuickMessage({ kind: 'poll', poll, status: state.offline ? 'queued' : 'sent' }, 'Poll sent.', 'Poll created');
  }

  /* Location sharing */
  function requestLocation(mode) {
    if (state.permission === 'granted') { sendLocation(mode); return; }
    openLayer({ type: 'permission', mode });
  }

  function sendLocation(mode) {
    if (state.offline) {
      showToast('You\'re offline. Connect to share your location.');
      openAttachments('location');
      return;
    }
    const base = { place: 'Riverside market', address: 'Pier 4, Harbour district', coords: '50.0875, 14.4213' };
    closeLayer(false);
    if (mode === 'live') {
      sendQuickMessage(Object.assign({ kind: 'location', mode: 'live', time: nowTime(), liveStart: Date.now(), liveActive: true, liveMinutes: 15 }, base), 'Live location shared for 15 minutes.', 'Live location started');
      startLiveLoop();
    } else {
      sendQuickMessage(Object.assign({ kind: 'location', mode: 'static', time: nowTime() }, base), 'Location shared.', 'Static location shared');
    }
  }

  function startLiveLoop() {
    if (liveTimer) return;
    liveTimer = setInterval(() => {
      let anyActive = false;
      state.messages.forEach((m) => {
        if (m.kind !== 'location' || m.mode !== 'live' || !m.liveActive) return;
        const max = (m.liveMinutes || 15) * 60;
        const elapsed = Math.floor((Date.now() - m.liveStart) / 1000);
        if (elapsed >= max) {
          m.liveActive = false;
          m.liveElapsed = max;
          renderThread();
          showToast('Live location ended after 15 minutes.');
          logActivity('Live location ended automatically');
          return;
        }
        anyActive = true;
        $$(`[data-live-timer="${escapeSel(m.id)}"]`).forEach((el) => { el.textContent = fmt(elapsed); });
      });
      if (!anyActive && liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    }, 500);
  }

  /* ------------------------------------------------------------------ */
  /* QR, call, view-once, search and other layers                        */
  /* ------------------------------------------------------------------ */

  function qrSvg(seed) {
    const n = 29;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
    const rnd = () => {
      h ^= h << 13; h >>>= 0;
      h ^= h >>> 17;
      h ^= h << 5; h >>>= 0;
      return h / 4294967296;
    };
    const grid = Array.from({ length: n }, () => Array(n).fill(false));
    const reserved = Array.from({ length: n }, () => Array(n).fill(false));
    const placeFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = r0 + r; const cc = c0 + c;
          if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
          reserved[rr][cc] = true;
          if (r >= 0 && r <= 6 && c >= 0 && c <= 6) {
            const edge = r === 0 || r === 6 || c === 0 || c === 6;
            const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            grid[rr][cc] = edge || core;
          } else {
            grid[rr][cc] = false;
          }
        }
      }
    };
    placeFinder(0, 0); placeFinder(0, n - 7); placeFinder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) {
      reserved[8][i] = true; reserved[i][8] = true;
      grid[8][i] = i % 2 === 0; grid[i][8] = i % 2 === 0;
    }
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (reserved[r][c]) continue;
        if (r >= 12 && r <= 16 && c >= 12 && c <= 16) continue;
        grid[r][c] = rnd() > 0.5;
      }
    }
    let d = '';
    grid.forEach((row, r) => row.forEach((v, c) => { if (v) d += `M${c} ${r}h1v1h-1z`; }));
    return `<svg class="qr-svg" viewBox="0 0 ${n} ${n}" role="img" aria-label="Mock QR code for ${esc(seed)}" shape-rendering="crispEdges" focusable="false"><rect width="${n}" height="${n}" fill="#ffffff"/><path d="${d}" fill="#101318"/></svg>`;
  }

  function qrContactFor(layer) {
    if (layer.contactId === 'mira') return { id: 'mira', name: 'Mira', handle: '@mira', initials: 'M', tone: 2 };
    if (layer.msgId) {
      const m = msgById(layer.msgId);
      if (m && m.contactId) return contactById(m.contactId);
    }
    return contactById(layer.contactId) || CONTACTS[0];
  }

  function copyPayloadOf(m) {
    if (!m) return '';
    switch (m.kind) {
      case 'text': return m.body || '';
      case 'poll': return m.poll ? `${m.poll.question}\n${m.poll.options.map((o) => `${o.label}: ${o.votes}`).join('\n')}` : 'Poll';
      case 'location': return `${m.place || 'Location'}, ${m.address || ''} (${m.coords || ''})`;
      case 'file': return m.fileName || 'File';
      case 'contact': {
        const c = contactById(m.contactId);
        return c ? `${c.name} ${c.handle}` : 'Orbit contact';
      }
      case 'voice': return (m.transcript && m.transcript.text) || m.voiceText || `Voice note, ${fmt(m.duration)}`;
      case 'call': return `Outgoing call, ${fmt(m.duration || 0)}`;
      default: return snippetOf(m, 200);
    }
  }

  function actionsHtml(layer) {
    const m = msgById(layer.msgId);
    if (!m) return sheetHtml(layer, 'Message actions', `<div class="sheet-body"><p class="sheet-lead">This message is no longer in the chat.</p></div>`);
    const canEdit = m.from === 'me' && m.kind === 'text' && m.kind !== 'deleted';
    const canCopy = m.kind !== 'deleted';
    const actions = [];
    actions.push({ id: 'reply', icon: 'reply', label: 'Reply' });
    if (canEdit) actions.push({ id: 'edit', icon: 'edit', label: 'Edit' });
    actions.push({ id: 'forward', icon: 'forward', label: 'Forward' });
    if (canCopy) actions.push({ id: 'copy', icon: 'copy', label: 'Copy' });
    actions.push({ id: 'pin', icon: 'pin', label: m.pinned ? 'Unpin' : 'Pin' });
    actions.push({ id: 'save', icon: m.saved ? 'bookmark-fill' : 'bookmark', label: m.saved ? 'Unsave' : 'Save' });
    actions.push({ id: 'select', icon: 'select', label: 'Select' });
    actions.push({ id: 'info', icon: 'info', label: 'Info' });
    actions.push({ id: 'delete', icon: 'trash', label: 'Delete', danger: true });
    const body = `<div class="sheet-body action-sheet">
      <div class="action-preview"><span class="preview-author">${authorName(m.from)}</span><span class="preview-text">${esc(snippetOf(m, 110))}</span></div>
      <div class="action-react-label" id="actionReactLabel">React</div>
      <div class="reaction-tray reaction-tray--inline" role="group" aria-labelledby="actionReactLabel">
        ${QUICK_REACTIONS.map((e, i) => `<button class="tray-emoji" type="button" data-action="action-react" data-msg="${m.id}" data-emoji="${e}" ${i === 0 ? 'data-autofocus' : ''} aria-label="React with ${reactionName(e)}">${reactionGlyph(e, 24)}</button>`).join('')}
      </div>
      <div class="action-grid" role="group" aria-label="Message actions">
        ${actions.map((a) => `<button class="action-btn${a.danger ? ' action-btn--danger' : ''}" type="button" data-action="action-${a.id}" data-msg="${m.id}">${icon(a.icon, '', 18)}<span>${a.label}</span></button>`).join('')}
      </div>
    </div>`;
    return sheetHtml(layer, 'Message actions', body);
  }

  function trayHtml(layer) {
    const m = msgById(layer.msgId);
    if (!m) return '';
    return `<div class="layer layer--tray" data-layer="tray">
      <button class="layer-scrim layer-scrim--soft" type="button" data-action="layer-close" aria-label="Close reaction tray" tabindex="-1"></button>
      <div class="tray-wrap">
        <span class="tray-hint" aria-hidden="true">React to ${authorName(m.from)}</span>
        <div class="reaction-tray" role="dialog" aria-modal="true" aria-label="Reaction tray">
          ${QUICK_REACTIONS.map((e, i) => `<button class="tray-emoji" type="button" data-action="tray-react" data-msg="${m.id}" data-emoji="${e}" ${i === 0 ? 'data-autofocus' : ''} aria-label="React with ${reactionName(e)}">${reactionGlyph(e, 24)}</button>`).join('')}
        </div>
      </div>
    </div>`;
  }

  function confirmHtml(layer) {
    const inner = `${dialogHead(layer.title, layer.body || '')}${dialogActions(
      `<button class="btn btn--secondary" type="button" data-action="confirm-no">${esc(layer.cancelLabel || 'Cancel')}</button>`,
      `<button class="btn ${layer.danger ? 'btn--danger' : 'btn--primary'}" type="button" data-action="confirm-yes">${esc(layer.confirmLabel || 'Confirm')}</button>`
    )}`;
    return dialogHtml('confirm', layer.title, inner, 'dialog--confirm');
  }

  function forwardHtml(layer) {
    const ids = layer.ids || [];
    const preview = ids.length === 1 ? `Forward “${esc(snippetOf(msgById(ids[0]), 68))}” to one chat.` : `Forward ${ids.length} selected messages to one chat.`;
    const body = `<div class="sheet-body">
      <p class="sheet-lead">${preview}</p>
      <div class="row-list" role="radiogroup" aria-label="Forward to chat">
        ${FORWARD_CHATS.map((c) => `<button class="row-btn row-btn--radio" type="button" role="radio" aria-checked="${layer.selected === c.id}" data-action="forward-pick" data-chat="${c.id}">
          ${avatar(c.initials, c.tone, 36)}
          <span class="row-copy"><span class="row-title">${esc(c.name)}</span><span class="row-sub">${esc(c.sub)}</span></span>
          <span class="radio-mark" aria-hidden="true">${layer.selected === c.id ? icon('check', '', 13) : ''}</span>
        </button>`).join('')}
      </div>
      ${layer.error ? `<p class="form-error" role="alert">${icon('alert', '', 15)}<span>${esc(layer.error)}</span></p>` : ''}
    </div>
    <footer class="sheet-foot"><button class="btn btn--secondary" type="button" data-action="layer-close">Cancel</button><button class="btn btn--primary" type="button" data-action="forward-confirm">${icon('forward', '', 18)}<span>Forward</span></button></footer>`;
    return sheetHtml(layer, 'Forward to', body);
  }

  function infoHtml(layer) {
    const m = msgById(layer.msgId);
    if (!m) return sheetHtml(layer, 'Message info', `<div class="sheet-body"><p class="sheet-lead">This message is no longer in the chat.</p></div>`);
    const statusMap = {
      sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', queued: 'Waiting for connection',
      scheduled: m.scheduleLabel ? `Scheduled for ${m.scheduleLabel}` : 'Scheduled', uploading: `Uploading ${Math.round(m.upload || 0)}%`,
    };
    const rows = [];
    rows.push([m.from === 'me' ? 'Sent' : 'Received', `Today, ${m.time || 'now'}`]);
    if (m.from === 'me') rows.push(['Status', statusMap[m.status] || 'Sent']);
    if (m.edited) rows.push(['Edited', 'Yes']);
    if (m.replyTo) rows.push(['Reply to', snippetOf(msgById(m.replyTo), 44) || 'Earlier message']);
    const marks = [m.pinned ? 'Pinned' : '', m.saved ? 'Saved' : ''].filter(Boolean);
    rows.push(['Marks', marks.length ? marks.join(', ') : 'None']);
    const reactions = (m.reactions || []).map((r) => `${r.emoji} ${r.users.length}`).join(', ');
    rows.push(['Reactions', reactions || 'None']);
    if (m.kind === 'poll' && m.poll) rows.push(['Poll', `${m.poll.question} (${m.poll.options.reduce((s, o) => s + o.votes, 0)} votes)`]);
    if (m.uploadError) rows.push(['Upload error', m.uploadError]);
    if (m.kind === 'voice' && m.transcript && m.transcript.status === 'ready') rows.push(['Transcript', 'Available']);
    rows.push(['Message ID', m.id]);
    const body = `<div class="sheet-body info-sheet">
      <div class="action-preview"><span class="preview-author">${authorName(m.from)}</span><span class="preview-text">${esc(snippetOf(m, 110))}</span></div>
      <dl class="info-list">
        ${rows.map(([k, v]) => `<div class="info-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
      </dl>
    </div>
    <footer class="sheet-foot"><button class="btn btn--primary btn--block" type="button" data-action="layer-close">Done</button></footer>`;
    return sheetHtml(layer, 'Message info', body);
  }

  function chatSheetHtml(layer) {
    const chips = [];
    if (state.muted) chips.push('Muted');
    if (state.pinnedChat) chips.push('Pinned');
    if (state.archived) chips.push('Archived');
    if (state.blocked) chips.push('Blocked');
    if (state.disappearing !== 'Off') chips.push(`Disappearing ${state.disappearing}`);
    const row = (op, iconName, label, value = '', danger = false) => `<button class="row-btn${danger ? ' row-btn--danger' : ''}" type="button" data-action="chat-op" data-op="${op}">
      <span class="row-ic" aria-hidden="true">${icon(iconName, '', 20)}</span>
      <span class="row-copy"><span class="row-title">${esc(label)}</span></span>
      ${value ? `<span class="row-val">${esc(value)}</span>` : ''}
      ${icon('chevron-right', 'row-chev', 16)}
    </button>`;
    const body = `<div class="sheet-body">
      <div class="chat-profile">
        ${avatar('M', 2, 52)}
        <div class="chat-profile-copy"><div class="chat-profile-name">Mira</div><div class="chat-profile-handle">@mira</div><div class="chat-profile-status"><span class="online-dot" aria-hidden="true"></span><span>${state.offline ? 'Offline' : 'Online'}</span></div></div>
      </div>
      ${chips.length ? `<div class="profile-chips">${chips.map((c) => `<span class="info-chip">${esc(c)}</span>`).join('')}</div>` : ''}
      <div class="row-list">
        ${row('mute', state.muted ? 'bell-off' : 'bell', 'Mute notifications', state.muted ? (state.muteLabel || 'Muted') : 'Off')}
        ${row('search', 'search', 'Search in chat')}
        ${row('disappearing', 'clock', 'Disappearing messages', state.disappearing)}
        ${row('pin', 'pin', 'Pin chat', state.pinnedChat ? 'Pinned' : 'Off')}
        ${row('archive', 'archive', 'Archive chat', state.archived ? 'Archived' : 'Off')}
        ${row('contact', 'qr', 'Share contact and QR')}
      </div>
      <div class="row-list row-list--gap">
        ${state.blocked ? row('unblock', 'ban', 'Unblock Mira') : row('block', 'ban', 'Block Mira', '', true)}
        ${row('clear', 'trash', 'Clear chat', '', true)}
      </div>
    </div>`;
    return sheetHtml(layer, 'Chat with Mira', body, { tall: false });
  }

  function muteHtml(layer) {
    const options = state.muted
      ? [{ id: 'off', label: 'Unmute notifications', when: 'turn alerts back on' }].concat(MUTE_OPTIONS)
      : MUTE_OPTIONS;
    const body = `<div class="sheet-body">
      <p class="sheet-lead">Choose how long Mira's messages stay quiet. The bell icon shows when this chat is muted.</p>
      <div class="row-list" role="radiogroup" aria-label="Mute duration">
        ${options.map((o) => radioRow('mute-pick', `data-choice="${o.id}"`, o.id, layer.choice === o.id, o.label)).join('')}
      </div>
    </div>
    <footer class="sheet-foot"><button class="btn btn--secondary" type="button" data-action="layer-close">Cancel</button><button class="btn btn--primary" type="button" data-action="mute-confirm">${icon(layer.choice === 'off' ? 'bell' : 'bell-off', '', 18)}<span>${layer.choice === 'off' ? 'Unmute chat' : 'Mute chat'}</span></button></footer>`;
    return sheetHtml(layer, 'Mute notifications', body);
  }

  function disappearingHtml(layer) {
    const body = `<div class="sheet-body">
      <p class="sheet-lead">New messages in this chat disappear after the timer you choose. Existing messages stay where they are.</p>
      <div class="row-list" role="radiogroup" aria-label="Disappearing message timer">
        ${DISAPPEARING_OPTIONS.map((o) => radioRow('disappear-pick', `data-choice="${esc(o.id)}"`, o.id, layer.choice === o.id, o.label, o.sub)).join('')}
      </div>
    </div>
    <footer class="sheet-foot"><button class="btn btn--secondary" type="button" data-action="layer-close">Cancel</button><button class="btn btn--primary" type="button" data-action="disappear-save">${icon('clock', '', 18)}<span>Save timer</span></button></footer>`;
    return sheetHtml(layer, 'Disappearing messages', body);
  }

  function scheduleHtml(layer) {
    const text = state.composer.text.trim();
    const body = `<div class="sheet-body">
      <p class="sheet-lead">Choose when Orbit should send this message to Mira.</p>
      <div class="schedule-preview"><span class="preview-label">Message</span><span class="preview-text">${text ? esc(text) : 'No message typed yet. Close this sheet and type a message first.'}</span></div>
      <div class="row-list" role="radiogroup" aria-label="Send time">
        ${SCHEDULE_OPTIONS.map((o) => radioRow('schedule-pick', `data-choice="${o.id}"`, o.id, layer.choice === o.id, o.label)).join('')}
      </div>
      ${layer.error ? `<p class="form-error" role="alert">${icon('alert', '', 15)}<span>${esc(layer.error)}</span></p>` : ''}
    </div>
    <footer class="sheet-foot"><button class="btn btn--secondary" type="button" data-action="layer-close">Cancel</button><button class="btn btn--primary" type="button" data-action="schedule-confirm">${icon('calendar', '', 18)}<span>Schedule message</span></button></footer>`;
    return sheetHtml(layer, 'Schedule send', body);
  }

  function permissionHtml(layer) {
    const inner = `<div class="dialog-ic" aria-hidden="true">${icon('map-pin', '', 24)}</div>
      ${dialogHead('Allow location access?', 'Orbit uses your location only to share a place or live position with Mira. This mock never reads or sends real location.')}
      ${dialogActions('<button class="btn btn--secondary" type="button" data-action="permission-deny">Not now</button>', '<button class="btn btn--primary" type="button" data-action="permission-allow">Allow while using</button>')}`;
    return dialogHtml('permission', 'Allow location access?', inner, 'dialog--permission');
  }

  function mapsHtml(layer) {
    const m = msgById(layer.msgId);
    const place = m ? m.place : 'Riverside market';
    const address = m ? m.address : 'Pier 4, Harbour district';
    const coords = m ? m.coords : '50.0875, 14.4213';
    const inner = `<div class="map-ph map-ph--lg">${MAP_SVG}<span class="map-pin" aria-hidden="true">${icon('map-pin', '', 22)}</span><span class="map-tag">${esc(place)}</span></div>
      ${dialogHead(place, address)}
      <p class="dialog-note">Mock coordinates: ${esc(coords)}. This is an in-app map preview, no external maps app was opened.</p>
      <button class="btn btn--primary btn--block" type="button" data-action="layer-close">Close map</button>`;
    return dialogHtml('maps', `Map preview for ${place}`, inner, 'dialog--map');
  }

  function linkHtmlLayer(layer) {
    const m = msgById(layer.msgId);
    if (!m || !m.link) return dialogHtml('link', 'Link preview', `${dialogHead('Link preview', '')}<p class="dialog-note">This link is no longer available.</p><button class="btn btn--primary btn--block" type="button" data-action="layer-close">Close</button>`);
    const l = m.link;
    const inner = `<div class="link-dialog-art"><img src="${l.image}" alt="" loading="lazy" decoding="async" width="280" height="120"></div>
      <p class="link-dialog-domain">${esc(l.domain)}</p>
      ${dialogHead(l.title, l.desc)}
      <p class="dialog-note">In-app link preview. External links are disabled in this standalone prototype.</p>
      <div class="dialog-actions"><button class="btn btn--secondary" type="button" data-action="link-copy" data-msg="${m.id}">${icon('copy', '', 18)}<span>Copy link</span></button><button class="btn btn--primary" type="button" data-action="layer-close">Close</button></div>`;
    return dialogHtml('link', l.title, inner, 'dialog--link');
  }

  function qrHtml(layer) {
    const c = qrContactFor(layer);
    const invite = `https://orbit.example/invite/${c.handle.replace('@', '')}`;
    const inner = `<button class="icon-btn qr-x" type="button" data-action="layer-close" aria-label="Close QR share" title="Close">${icon('x', '', 20)}</button>
      ${dialogHead('Share contact', `Let someone scan this code in Orbit to add ${c.name}.`)}
      <div class="qr-frame">
        <div class="qr-code">${qrSvg(`${c.handle}-${c.name}`)}<span class="qr-logo" aria-hidden="true">${icon('dot', '', 22)}</span></div>
        <div class="qr-who">${avatar(c.initials, c.tone, 32)}<span class="qr-who-copy"><span class="qr-name">${esc(c.name)}</span><span class="qr-handle">${esc(c.handle)}</span></span></div>
      </div>
      <p class="dialog-note">Mock QR code for the prototype. No account data is encoded.</p>
      <div class="dialog-actions dialog-actions--stack">
        <button class="btn btn--primary btn--block" type="button" data-action="qr-copy" data-invite="${esc(invite)}">${icon('copy', '', 18)}<span>Copy invite link</span></button>
        <button class="btn btn--secondary btn--block" type="button" data-action="layer-close">Done</button>
      </div>`;
    return dialogHtml('qr', 'Share contact', inner, 'dialog--qr');
  }

  function viewOnceLayerHtml(layer) {
    const m = msgById(layer.msgId);
    if (!m) return '';
    const revealed = !!layer.revealed;
    const count = layer.countdown == null ? 8 : layer.countdown;
    return `<div class="layer layer--viewonce" data-layer="viewonce">
      <section class="vo-screen" role="dialog" aria-modal="true" aria-label="View-once photo from Mira">
        <header class="vo-head">
          <div><h2 class="vo-heading">View once</h2><p class="vo-from">From Mira</p></div>
          <button class="icon-btn vo-close" type="button" data-action="viewonce-close" aria-label="Close view-once photo" title="Close">${icon('x', '', 22)}</button>
        </header>
        <div class="vo-stage${revealed ? ' is-revealed' : ''}">
          <img class="vo-img" src="${m.src}" alt="${revealed ? esc(m.alt || 'View-once photo') : ''}" width="320" height="320">
          ${revealed ? '' : `<div class="vo-cover"><span class="vo-lock" aria-hidden="true">${icon('lock', '', 30)}</span><p class="vo-cover-title">Ready to reveal</p><p class="vo-cover-sub">You can view this photo once. Closing after reveal marks it as opened.</p></div>`}
          ${revealed ? `<span class="vo-count" id="voCountdown">Closes in ${count}s</span>` : ''}
        </div>
        <div class="vo-bottom">
          ${revealed
            ? `<button class="btn btn--primary btn--block" type="button" data-action="viewonce-close" data-autofocus>Close now</button>`
            : `<button class="btn btn--primary btn--block" type="button" data-action="viewonce-reveal" data-autofocus>${icon('eye', '', 18)}<span>Reveal photo</span></button>`}
          <p class="vo-foot">${revealed ? 'Closes automatically when the countdown ends.' : 'The image stays blurred until you reveal it.'}</p>
        </div>
      </section>
    </div>`;
  }

  function callLayerHtml() {
    const c = state.call;
    if (!c) return '';
    const ended = c.state === 'ended';
    const status = ended ? 'Call ended' : c.state === 'calling' ? 'Calling...' : c.state === 'ringing' ? 'Ringing...' : 'Connected';
    return `<div class="layer layer--call" data-layer="call">
      <section class="call-screen" role="dialog" aria-modal="true" aria-label="Call with Mira">
        <div class="call-top"><span class="call-badge">${icon('shield', '', 14)}<span>Mock call, no audio is sent</span></span></div>
        <div class="call-person">
          ${avatar('M', 2, 96)}
          <h2 class="call-name">Mira</h2>
          <p class="call-status" role="status" aria-live="polite"><span>${status}</span>${c.state === 'active' || ended ? `<span class="call-timer" data-call-timer>${fmt(ended ? c.duration : c.seconds)}</span>` : ''}</p>
        </div>
        ${ended
          ? `<div class="call-bottom"><button class="btn btn--primary btn--block" type="button" data-action="call-done" data-autofocus>Done</button></div>`
          : `<div class="call-controls" role="group" aria-label="Call controls">
              <div class="call-ctl-wrap"><button class="call-ctl${c.muted ? ' is-on' : ''}" type="button" data-action="call-toggle" data-ctl="mute" aria-pressed="${c.muted}" aria-label="Mute microphone" data-autofocus>${icon(c.muted ? 'mic-off' : 'mic', '', 24)}</button><span class="call-ctl-label">${c.muted ? 'Muted' : 'Mute'}</span></div>
              <div class="call-ctl-wrap"><button class="call-ctl${c.speaker ? ' is-on' : ''}" type="button" data-action="call-toggle" data-ctl="speaker" aria-pressed="${c.speaker}" aria-label="Speaker">${icon('volume', '', 24)}</button><span class="call-ctl-label">${c.speaker ? 'Speaker on' : 'Speaker'}</span></div>
              <div class="call-ctl-wrap"><button class="call-ctl call-end" type="button" data-action="call-end" aria-label="End call">${icon('phone-down', '', 24)}</button><span class="call-ctl-label">End</span></div>
            </div>`}
      </section>
    </div>`;
  }

  function searchBodyHtml() {
    const layer = state.layer;
    if (!layer || layer.type !== 'search') return '';
    const q = (layer.query || '').trim();
    if (!q) {
      return `<div class="search-empty">
        <p class="search-hint">Search messages, places, polls, files and contacts in this chat.</p>
        <div class="search-recent"><span class="search-label">Recent searches</span><div class="chip-row">${layer.recent.map((r) => `<button class="chip" type="button" data-action="search-chip" data-q="${esc(r)}">${icon('search', '', 14)}<span>${esc(r)}</span></button>`).join('')}</div></div>
        <div class="search-suggest"><span class="search-label">Try a search</span><p class="search-hint">Type a word like trail, café, Saturday, lighthouse or voice.</p></div>
      </div>`;
    }
    const needle = q.toLowerCase();
    const results = [];
    state.messages.forEach((m) => {
      if (m.kind === 'system' || m.kind === 'deleted') return;
      const text = searchTextOf(m);
      const idx = text.toLowerCase().indexOf(needle);
      if (idx >= 0) results.push({ m, text, idx });
    });
    if (!results.length) {
      return `<div class="search-empty">
        <div class="empty-art empty-art--sm" aria-hidden="true">${icon('search', '', 26)}</div>
        <h3 class="empty-title">No messages match “${esc(q)}”</h3>
        <p class="empty-body">Try a shorter word, or clear the search to see recent searches.</p>
        <button class="btn btn--secondary" type="button" data-action="search-clear">${icon('x', '', 18)}<span>Clear search</span></button>
      </div>`;
    }
    const rows = results.map(({ m, text, idx }) => {
      const start = Math.max(0, idx - 28);
      const end = Math.min(text.length, idx + q.length + 52);
      const before = `${start > 0 ? '…' : ''}${text.slice(start, idx)}`;
      const match = text.slice(idx, idx + q.length);
      const after = `${text.slice(idx + q.length, end)}${end < text.length ? '…' : ''}`;
      return `<button class="search-result" type="button" data-action="search-result" data-msg="${m.id}">
        <span class="search-result-ic" aria-hidden="true">${icon(searchResultIcon(m), '', 18)}</span>
        <span class="search-result-copy">
          <span class="search-result-top"><span class="search-result-author">${authorName(m.from)}</span><span class="search-result-time">${esc(m.time || '')}</span></span>
          <span class="search-result-text">${esc(before)}<mark>${esc(match)}</mark>${esc(after)}</span>
        </span>
        ${icon('chevron-right', 'search-result-chev', 16)}
      </button>`;
    }).join('');
    return `<div class="search-count" role="status">${results.length} ${results.length === 1 ? 'result' : 'results'} for “${esc(q)}”</div><div class="search-results">${rows}</div>`;
  }

  function searchTextOf(m) {
    const parts = [];
    if (m.body) parts.push(m.body);
    if (m.caption) parts.push(m.caption);
    if (m.alt) parts.push(m.alt);
    if (m.link) parts.push(m.link.title, m.link.desc, m.link.domain);
    if (m.poll) parts.push(m.poll.question, ...m.poll.options.map((o) => o.label));
    if (m.kind === 'location') parts.push(m.place || '', m.address || '');
    if (m.kind === 'file') parts.push(m.fileName || '');
    if (m.kind === 'contact') { const c = contactById(m.contactId); if (c) parts.push(c.name, c.handle); }
    if (m.kind === 'voice') { parts.push(m.voiceText || '', (m.transcript && m.transcript.text) || ''); }
    if (m.kind === 'call') parts.push('call');
    if (m.kind === 'viewOnce') parts.push('photo view once');
    return parts.filter(Boolean).join(' ');
  }

  function searchResultIcon(m) {
    if (m.kind === 'text') return m.link ? 'link' : 'message';
    if (m.kind === 'poll') return 'poll';
    if (m.kind === 'location') return 'map-pin';
    if (m.kind === 'voice') return 'mic';
    if (m.kind === 'image' || m.kind === 'gif') return 'image';
    if (m.kind === 'file') return 'file';
    if (m.kind === 'call') return 'phone';
    if (m.kind === 'contact') return 'user';
    return 'message';
  }

  function searchHtml(layer) {
    const q = layer.query || '';
    return `<div class="layer layer--full layer--search" data-layer="search">
      <div class="search-top">
        <button class="icon-btn" type="button" data-action="search-close" aria-label="Close search" title="Close search">${icon('back', '', 22)}</button>
        <div class="search-field">
          ${icon('search', '', 18)}
          <input id="searchInput" type="search" placeholder="Search in chat" aria-label="Search in chat" value="${esc(q)}" autocomplete="off" spellcheck="false" data-autofocus>
          <span id="searchClearWrap">${q ? `<button class="icon-btn search-clear" type="button" data-action="search-clear" aria-label="Clear search" title="Clear search">${icon('x', '', 18)}</button>` : ''}</span>
        </div>
      </div>
      <div class="search-body" id="searchBody">${searchBodyHtml()}</div>
    </div>`;
  }

  function layerHtml(layer) {
    switch (layer.type) {
      case 'attachments': return attachmentsHtml(layer);
      case 'actions': return actionsHtml(layer);
      case 'tray': return trayHtml(layer);
      case 'confirm': return confirmHtml(layer);
      case 'forward': return forwardHtml(layer);
      case 'info': return infoHtml(layer);
      case 'chat': return chatSheetHtml(layer);
      case 'mute': return muteHtml(layer);
      case 'disappearing': return disappearingHtml(layer);
      case 'schedule': return scheduleHtml(layer);
      case 'permission': return permissionHtml(layer);
      case 'maps': return mapsHtml(layer);
      case 'link': return linkHtmlLayer(layer);
      case 'qr': return qrHtml(layer);
      case 'viewonce': return viewOnceLayerHtml(layer);
      case 'call': return callLayerHtml();
      case 'search': return searchHtml(layer);
      default: return '';
    }
  }

  function renderLayer(focusSel = '') {
    const root = $('#overlayRoot');
    if (!root) return;
    const ui = $('#phoneUi');
    if (!state.layer) {
      root.innerHTML = '';
      if (ui) { ui.inert = false; ui.removeAttribute('inert'); }
      return;
    }
    root.innerHTML = layerHtml(state.layer);
    if (ui) { ui.inert = true; ui.setAttribute('inert', ''); }
    if (focusSel) {
      const target = root.querySelector(focusSel);
      if (target) { target.focus({ preventScroll: true }); return; }
    }
    const active = document.activeElement;
    if (active && root.contains(active)) return;
    const auto = root.querySelector('[data-autofocus]') || root.querySelector('.dialog button:not([disabled]), .sheet button:not([disabled]), .layer input, .layer textarea, .layer [tabindex="0"]');
    if (auto) auto.focus({ preventScroll: true });
  }

  function renderSearchBody() {
    const body = $('#searchBody');
    if (body && state.layer && state.layer.type === 'search') body.innerHTML = searchBodyHtml();
  }

  /* ------------------------------------------------------------------ */
  /* Chat sheet operations, message actions, calls, view-once            */
  /* ------------------------------------------------------------------ */

  function applyMute() {
    const layer = state.layer;
    if (!layer || layer.type !== 'mute') return;
    const choice = layer.choice;
    closeLayer(false);
    if (choice === 'off') {
      state.muted = false;
      state.muteLabel = '';
      state.muteChoice = '1w';
      renderChrome();
      renderPanel();
      focusChromeInfo();
      showToast('Chat unmuted.');
      logActivity('Chat unmuted');
    } else {
      const opt = MUTE_OPTIONS.find((o) => o.id === choice) || MUTE_OPTIONS[1];
      state.muted = true;
      state.muteChoice = choice;
      state.muteLabel = opt.label;
      renderChrome();
      renderPanel();
      focusChromeInfo();
      showToast(`Chat muted ${opt.when}.`);
      logActivity(`Chat muted ${opt.when}`);
    }
    announce(state.muted ? 'Chat muted.' : 'Chat unmuted.');
  }

  function applyDisappearing() {
    const layer = state.layer;
    if (!layer || layer.type !== 'disappearing') return;
    const choice = layer.choice;
    state.disappearing = choice;
    state.disappearingChoice = choice;
    closeLayer(false);
    if (choice === 'Off') {
      state.messages.push({ id: uid('sys'), from: 'system', kind: 'system', body: 'Disappearing messages turned off.', time: nowTime() });
      showToast('Disappearing messages turned off.');
      logActivity('Disappearing messages turned off');
    } else {
      state.messages.push({ id: uid('sys'), from: 'system', kind: 'system', body: `You set disappearing messages to ${choice}.`, time: nowTime() });
      showToast(`Disappearing messages set to ${choice}.`);
      logActivity(`Disappearing timer set to ${choice}`);
    }
    state.forceBottom = true;
    renderChrome();
    renderBanners();
    renderThread();
    renderComposer();
    if (!state.blocked) focusComposer();
    announce(`Disappearing messages ${choice === 'Off' ? 'turned off' : `set to ${choice}`}.`);
  }

  function openChatSheet() {
    openLayer({ type: 'chat' });
  }

  function openTray(msgId) {
    const m = msgById(msgId);
    if (!m || m.kind === 'deleted' || m.kind === 'system') return;
    if (state.selectMode) return;
    openLayer({ type: 'tray', msgId });
  }

  function openActions(msgId) {
    const m = msgById(msgId);
    if (!m || m.kind === 'deleted' || m.kind === 'system') return;
    if (state.selectMode) return;
    openLayer({ type: 'actions', msgId });
  }

  function openSchedule(prefill = '', trigger = null) {
    if (state.blocked) { showToast('Unblock Mira before scheduling messages.'); return; }
    if (prefill) {
      state.composer.text = prefill;
      renderComposer();
    } else {
      syncComposer();
    }
    openLayer({ type: 'schedule', choice: '1h', error: '' }, { trigger });
  }

  function confirmSchedule() {
    const layer = state.layer;
    if (!layer || layer.type !== 'schedule') return;
    const text = state.composer.text.trim();
    if (!text) {
      layer.error = 'Type a message first, then pick a time.';
      renderLayer('[data-action="schedule-confirm"]');
      showToast('Type a message first.');
      return;
    }
    const opt = SCHEDULE_OPTIONS.find((o) => o.id === layer.choice) || SCHEDULE_OPTIONS[0];
    const msg = {
      id: uid('m'), from: 'me', kind: 'text', body: text, replyTo: state.composer.replyTo || null,
      time: nowTime(), status: 'scheduled', scheduleLabel: opt.label, reactions: [],
    };
    state.composer.text = '';
    state.composer.replyTo = null;
    state.composer.editId = null;
    closeLayer(false);
    state.messages.push(msg);
    state.forceBottom = true;
    renderBanners();
    renderThread();
    renderComposer();
    scrollToBottom(reducedNow() ? 'auto' : 'smooth');
    haptic(8);
    showToast(`Message scheduled ${opt.when}.`);
    logActivity(`Message scheduled: ${opt.label}`);
    announce(`Message scheduled ${opt.when}.`);
    if (!state.blocked) focusComposer();
  }

  function openSearch() {
    if (state.blocked) { showToast('Unblock Mira to search this chat.'); return; }
    openLayer({ type: 'search', query: '', recent: ['trail', 'café', 'Saturday', 'voice'] });
  }

  function openQRForContact(contactId) {
    openLayer({ type: 'qr', contactId });
  }

  function openQRForMsg(msgId) {
    const m = msgById(msgId);
    if (!m) return;
    openLayer({ type: 'qr', contactId: m.contactId, msgId });
  }

  function startCall() {
    if (state.offline) { showToast('Calls aren\'t available offline.'); logActivity('Call blocked, offline'); return; }
    if (state.call) return;
    const c = { state: 'calling', startedAt: 0, seconds: 0, muted: false, speaker: false, duration: 0 };
    state.call = c;
    openLayer({ type: 'call' });
    logActivity('Calling Mira');
    c.flowTimers = [
      setTimeout(() => {
        if (state.call !== c) return;
        c.state = 'ringing';
        renderLayer('[data-action="call-toggle"][data-ctl="mute"]');
      }, 650),
      setTimeout(() => {
        if (state.call !== c) return;
        c.state = 'active';
        c.startedAt = Date.now();
        renderLayer('[data-action="call-toggle"][data-ctl="mute"]');
        announce('Call connected.');
        if (!callTimer) {
          callTimer = setInterval(() => {
            if (!state.call || state.call.state !== 'active') return;
            state.call.seconds = Math.floor((Date.now() - state.call.startedAt) / 1000);
            const el = $('[data-call-timer]');
            if (el) el.textContent = fmt(state.call.seconds);
          }, 400);
        }
      }, 1550),
    ];
  }

  function endCall() {
    const c = state.call;
    if (!c || c.state === 'ended') return;
    c.flowTimers.forEach(clearTimeout);
    c.flowTimers = [];
    if (callTimer) { clearInterval(callTimer); callTimer = null; }
    if (c.state === 'active') c.seconds = Math.floor((Date.now() - c.startedAt) / 1000);
    c.duration = c.seconds;
    c.state = 'ended';
    state.messages.push({ id: uid('m'), from: 'me', kind: 'call', callDir: 'out', duration: c.duration, time: nowTime(), status: 'read' });
    state.forceBottom = true;
    renderBanners();
    renderThread();
    renderComposer();
    renderLayer('[data-action="call-done"]');
    showToast(`Call ended, ${fmt(c.duration)}.`);
    logActivity(`Call ended, ${fmt(c.duration)}`);
    announce(`Call ended after ${fmt(c.duration)}.`);
  }

  function finishCallLayer() {
    state.call = null;
    closeLayer();
    if (!state.blocked) focusComposer();
  }

  function openViewOnce(msgId) {
    const m = msgById(msgId);
    if (!m) return;
    if (m.viewed) {
      showToast('This view-once photo was already opened.');
      logActivity('View-once photo already consumed');
      return;
    }
    if (m.kind !== 'viewOnce') return;
    openLayer({ type: 'viewonce', msgId, revealed: false, countdown: 8 });
  }

  function revealViewOnce() {
    const layer = state.layer;
    if (!layer || layer.type !== 'viewonce' || layer.revealed) return;
    layer.revealed = true;
    layer.countdown = 8;
    renderLayer('[data-action="viewonce-close"]');
    showToast('Photo revealed. It closes after 8 seconds.');
    logActivity('View-once photo revealed');
    if (viewOnceTimer) clearInterval(viewOnceTimer);
    viewOnceTimer = setInterval(() => {
      if (!state.layer || state.layer.type !== 'viewonce' || !state.layer.revealed) {
        clearInterval(viewOnceTimer); viewOnceTimer = null; return;
      }
      state.layer.countdown = Math.max(0, state.layer.countdown - 1);
      const el = $('#voCountdown');
      if (el) el.textContent = `Closes in ${state.layer.countdown}s`;
      if (state.layer.countdown <= 0) closeViewOnce(true);
    }, 1000);
  }

  function closeViewOnce(consume = false) {
    const layer = state.layer;
    if (!layer || layer.type !== 'viewonce') return;
    if (viewOnceTimer) { clearInterval(viewOnceTimer); viewOnceTimer = null; }
    const shouldConsume = consume || layer.revealed;
    if (shouldConsume) {
      const m = msgById(layer.msgId);
      if (m && !m.viewed) {
        m.viewed = true;
        renderThread();
        showToast('View-once photo opened. It can\'t be viewed again.');
        logActivity('View-once photo consumed');
        announce('View-once photo consumed. It can no longer be viewed.');
      }
    }
    state.layer = null;
    const root = $('#overlayRoot');
    if (root) root.innerHTML = '';
    const ui = $('#phoneUi');
    if (ui) { ui.inert = false; ui.removeAttribute('inert'); }
    restoreFocus();
  }

  function openConfirm(opts) {
    openLayer({
      type: 'confirm', title: opts.title, body: opts.body || '',
      confirmLabel: opts.confirmLabel || 'Confirm', cancelLabel: opts.cancelLabel || 'Cancel',
      danger: opts.danger !== false, onConfirm: opts.onConfirm || null,
    });
  }

  /* ------------------------------------------------------------------ */
  /* Chat operations, panel actions, reset                               */
  /* ------------------------------------------------------------------ */

  function focusChromeInfo() {
    const btn = $('#chatChrome [data-action="open-chat-sheet"]:last-of-type') || $('#chatChrome [data-action="open-chat-sheet"]');
    if (btn) btn.focus({ preventScroll: true });
  }

  function toggleMsgPin(msgId) {
    const m = msgById(msgId);
    if (!m) return;
    m.pinned = !m.pinned;
    renderBanners();
    renderThread();
    showToast(m.pinned ? 'Message pinned.' : 'Message unpinned.');
    logActivity(m.pinned ? 'Message pinned' : 'Message unpinned');
    announce(m.pinned ? 'Message pinned.' : 'Message unpinned.');
  }

  function openChatOp(op, trigger) {
    switch (op) {
      case 'mute':
        openLayer({ type: 'mute', choice: state.muted ? 'off' : state.muteChoice });
        break;
      case 'search':
        openSearch();
        break;
      case 'disappearing':
        openLayer({ type: 'disappearing', choice: state.disappearing });
        break;
      case 'pin':
        closeLayer(false);
        state.pinnedChat = !state.pinnedChat;
        renderChrome();
        renderPanel();
        focusChromeInfo();
        showToast(state.pinnedChat ? 'Chat pinned.' : 'Chat unpinned.');
        logActivity(state.pinnedChat ? 'Chat pinned' : 'Chat unpinned');
        announce(state.pinnedChat ? 'Chat pinned.' : 'Chat unpinned.');
        break;
      case 'archive': {
        closeLayer(false);
        state.archived = !state.archived;
        renderChrome();
        renderPanel();
        focusChromeInfo();
        if (state.archived) {
          showToast('Chat archived.', {
            actionLabel: 'Undo', duration: 5000,
            onAction: () => {
              state.archived = false;
              renderChrome();
              renderPanel();
              showToast('Chat unarchived.');
              logActivity('Archive undone');
              announce('Chat unarchived.');
            },
          });
          logActivity('Chat archived');
          announce('Chat archived. Undo is available.');
        } else {
          showToast('Chat unarchived.');
          logActivity('Chat unarchived');
          announce('Chat unarchived.');
        }
        break;
      }
      case 'contact':
        openLayer({ type: 'qr', contactId: 'mira' });
        break;
      case 'block':
        openLayer({
          type: 'confirm', title: 'Block Mira?',
          body: 'You won\'t receive messages or calls from this contact. You can unblock from the composer.',
          confirmLabel: 'Block', cancelLabel: 'Cancel', danger: true,
          onConfirm: () => {
            state.blocked = true;
            state.rec = null;
            clearInterval(recTimer); recTimer = null;
            renderChrome(); renderBanners(); renderComposer(); renderPanel();
            const unblockBtn = $('[data-action="unblock"]');
            if (unblockBtn) unblockBtn.focus({ preventScroll: true });
            showToast('Mira blocked.');
            logActivity('Mira blocked');
            announce('Mira blocked. The composer now shows Unblock.');
          },
        });
        break;
      case 'unblock':
        closeLayer(false);
        state.blocked = false;
        renderChrome(); renderBanners(); renderComposer(); renderPanel();
        focusComposer();
        showToast('Mira unblocked.');
        logActivity('Mira unblocked');
        announce('Mira unblocked.');
        break;
      case 'clear':
        openLayer({
          type: 'confirm', title: 'Clear this chat?',
          body: 'This removes all messages for you. This can\'t be undone.',
          confirmLabel: 'Clear chat', cancelLabel: 'Cancel', danger: true,
          onConfirm: () => {
            state.messages = [];
            state.selectMode = false;
            state.selected.clear();
            state.composer.replyTo = null;
            state.composer.editId = null;
            state.composer.text = '';
            state.rec = null;
            clearInterval(recTimer); recTimer = null;
            renderAll();
            if (!state.blocked) focusComposer();
            showToast('Chat cleared.');
            logActivity('Chat cleared');
            announce('Chat cleared.');
          },
        });
        break;
      default:
        break;
    }
  }

  function panelLaunch(panel, triggerEl = null) {
    if (state.layer) closeLayer(false);
    switch (panel) {
      case 'location': openAttachments('location'); logActivity('Location sheet opened'); break;
      case 'gallery': openAttachments('gallery'); logActivity('Gallery sheet opened'); break;
      case 'camera': openAttachments('camera'); logActivity('Camera sheet opened'); break;
      case 'audio': openAttachments('audio'); logActivity('Audio recorder opened'); break;
      case 'poll': openAttachments('poll'); logActivity('Poll composer opened'); break;
      case 'contact': openAttachments('contact'); logActivity('Contact picker opened'); break;
      case 'voice': {
        const m = state.messages.find((x) => x.kind === 'voice');
        if (!m) { showToast('No voice note in this chat. Open Audio recorder to make one.'); logActivity('No voice note to play'); break; }
        scrollToMessage(m.id, true, false);
        const btn = $(`.msg-row[data-msg="${escapeSel(m.id)}"] .voice-play`);
        if (btn) btn.focus({ preventScroll: true });
        showToast('Voice note ready. Press play or Transcribe.');
        logActivity('Voice note highlighted');
        break;
      }
      case 'vote': {
        const m = state.messages.find((x) => x.kind === 'poll' && x.poll && !x.poll.closed);
        if (!m) { showToast('No open poll. Create one from the Poll composer.'); logActivity('No open poll to vote in'); break; }
        scrollToMessage(m.id, true, false);
        const firstOpt = $(`.msg-row[data-msg="${escapeSel(m.id)}"] .poll-opt`);
        if (firstOpt) firstOpt.focus({ preventScroll: true });
        showToast('Tap an option to vote in Mira\'s poll.');
        logActivity('Open poll highlighted');
        break;
      }
      case 'actions': {
        const m = state.messages.find((x) => x.id === 'me-3') || state.messages.find((x) => x.from === 'me' && x.kind === 'text');
        if (!m) { showToast('No message to act on. Reset the demo first.'); logActivity('No message for actions'); break; }
        scrollToMessage(m.id, false);
        openActions(m.id);
        break;
      }
      case 'schedule':
        openSchedule('See you at the harbour at 10.', triggerEl);
        break;
      case 'search':
        openSearch();
        break;
      case 'chat':
        openChatSheet();
        break;
      case 'call':
        startCall();
        break;
      case 'viewonce': {
        const m = state.messages.find((x) => x.kind === 'viewOnce');
        if (!m) { showToast('No view-once photo in this chat.'); logActivity('No view-once photo found'); break; }
        scrollToMessage(m.id, false);
        openViewOnce(m.id);
        break;
      }
      default: break;
    }
  }

  function togglePanel(toggle) {
    if (toggle === 'offline') {
      state.offline = !state.offline;
      let queued = 0;
      if (!state.offline) {
        state.messages.forEach((m) => {
          if (m.status === 'queued') { m.status = 'sent'; queued += 1; progressOutgoing(m.id); }
        });
        if (state.messages.some((m) => m.status === 'uploading')) startUploadLoop();
      } else if (state.audio.mode === 'recording') {
        cancelAudioRecord(false);
      }
      renderChrome();
      renderBanners();
      renderThread();
      if (state.layer) renderLayer();
      logActivity(state.offline ? 'Offline mode on' : (queued ? `Back online, ${queued} queued sent` : 'Offline mode off'), { focusPanel: 'toggle-offline' });
      if (state.offline) {
        showToast('Offline mode on. Outgoing messages will queue.');
        announce('Offline mode on. Outgoing messages will queue.');
      } else {
        showToast(queued ? `Back online. ${queued} queued ${queued === 1 ? 'message' : 'messages'} sent.` : 'Back online.');
        announce('Back online.');
      }
    } else if (toggle === 'failtranscribe') {
      state.failNextTranscribe = !state.failNextTranscribe;
      showToast(state.failNextTranscribe ? 'Next transcription will fail. Retry will succeed.' : 'Transcription will succeed.');
      logActivity(state.failNextTranscribe ? 'Fail next transcription on' : 'Fail next transcription off', { focusPanel: 'toggle-failtranscribe' });
      announce(state.failNextTranscribe ? 'Next transcription will fail. Retry will succeed.' : 'Transcription will succeed.');
    } else if (toggle === 'motion') {
      state.reducedMotion = !state.reducedMotion;
      syncHeader();
      showToast(state.reducedMotion ? 'Reduce motion on. Fades only.' : 'Reduce motion off.');
      logActivity(state.reducedMotion ? 'Reduce motion on' : 'Reduce motion off', { focusPanel: 'toggle-motion' });
      announce(state.reducedMotion ? 'Reduce motion on.' : 'Reduce motion off.');
    }
  }

  function resetDemo() {
    clearInterval(recTimer); recTimer = null;
    clearInterval(voiceTimer); voiceTimer = null;
    clearInterval(liveTimer); liveTimer = null;
    clearInterval(uploadTimer); uploadTimer = null;
    clearInterval(callTimer); callTimer = null;
    clearInterval(viewOnceTimer); viewOnceTimer = null;
    clearTimeout(flashTimer); flashTimer = null;
    clearTimeout(longPressTimer); longPressTimer = null;
    clearTimeout(toastTimer); toastTimer = null;
    callFlowTimers.forEach(clearTimeout); callFlowTimers = [];
    sheetDrag = null;
    longPressTimer = null;
    const keepTheme = state.theme;
    const keepSaver = state.dataSaver;
    Object.assign(state, initialState(), { theme: keepTheme, dataSaver: keepSaver, reducedMotion: prefersReduced() });
    state.forceBottom = true;
    firstRender = true;
    const root = $('#overlayRoot');
    if (root) root.innerHTML = '';
    const ui = $('#phoneUi');
    if (ui) { ui.inert = false; ui.removeAttribute('inert'); ui.classList.remove('has-banners'); }
    syncHeader();
    renderAll();
    startLiveLoop();
    showToast('Demo reset to the starting chat.');
    announce('Demo reset.');
    if (!state.blocked) focusComposer();
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('orbit-chat-extras-theme', state.theme); } catch (_) { /* ignore */ }
    syncHeader();
    announce(state.theme === 'dark' ? 'Dark theme on.' : 'Light theme on.');
  }

  function toggleDataSaver() {
    state.dataSaver = !state.dataSaver;
    syncHeader();
    renderThread();
    renderPanel();
    showToast(state.dataSaver ? 'Data saver on. Photos load only when tapped.' : 'Data saver off. Photos load normally.');
    logActivity(state.dataSaver ? 'Data saver on' : 'Data saver off');
    announce(state.dataSaver ? 'Data saver on. Photos are paused until tapped.' : 'Data saver off.');
  }

  function closeChatConfirmAndRun(fn) {
    // capture handler before the layer is torn down
    closeLayer(false);
    if (typeof fn === 'function') fn();
  }

  function appendSystem(text) {
    state.messages.push({ id: uid('sys'), from: 'system', kind: 'system', body: text, time: nowTime() });
    state.forceBottom = true;
    renderBanners();
    renderThread();
  }

  /* ------------------------------------------------------------------ */
  /* Event handling                                                      */
  /* ------------------------------------------------------------------ */

  function handleAction(action, el, e) {
    switch (action) {
      case 'toggle-theme': toggleTheme(); break;
      case 'toggle-data-saver': toggleDataSaver(); break;
      case 'reset-demo': resetDemo(); break;
      case 'panel-launch': panelLaunch(el.dataset.panel, el); break;
      case 'panel-toggle': togglePanel(el.dataset.toggle); break;

      case 'chat-back':
        showToast('Back to Chats. This demo stays in Mira\'s chat.');
        logActivity('Back to Chats tapped');
        break;
      case 'open-call': startCall(); break;
      case 'open-chat-sheet': openChatSheet(); break;
      case 'scroll-to-pin': scrollToMessage(el.dataset.msg, true, true); break;
      case 'retry-online': reconnect(); break;

      case 'msg-react': openTray(el.dataset.msg); break;
      case 'reaction-add': openTray(el.dataset.msg); break;
      case 'msg-more': openActions(el.dataset.msg); break;
      case 'reaction-toggle': toggleReaction(el.dataset.msg, el.dataset.emoji); break;
      case 'tray-react': {
        const msg = el.dataset.msg; const emoji = el.dataset.emoji;
        closeLayer(false);
        toggleReaction(msg, emoji);
        break;
      }
      case 'action-react': {
        const msg = el.dataset.msg; const emoji = el.dataset.emoji;
        closeLayer(false);
        toggleReaction(msg, emoji);
        break;
      }
      case 'reply-quote': scrollToMessage(el.dataset.target, true, false); break;

      case 'poll-option': votePoll(el.dataset.msg, el.dataset.opt); break;

      case 'voice-play': toggleVoicePlay(el.dataset.msg); break;
      case 'voice-speed': cycleVoiceSpeed(el.dataset.msg); break;
      case 'voice-transcribe': startTranscribe(el.dataset.msg); break;
      case 'transcript-copy': {
        const m = msgById(el.dataset.msg);
        const text = (m && m.transcript && m.transcript.text) || (m && m.voiceText) || '';
        copyText(text).then((ok) => showToast(ok ? 'Transcript copied.' : 'Copy isn\'t available here.'));
        logActivity('Transcript copied');
        break;
      }
      case 'transcript-collapse': {
        const m = msgById(el.dataset.msg);
        if (m && m.transcript) {
          m.transcript = { status: 'collapsed', text: m.transcript.text || m.voiceText || '' };
          renderThread(`[data-action="voice-transcribe"][data-msg="${el.dataset.msg}"]`);
          showToast('Transcript collapsed.');
          logActivity('Transcript collapsed');
          announce('Transcript collapsed.');
        }
        break;
      }

      case 'live-stop': {
        const msgId = el.dataset.msg;
        openConfirm({
          title: 'Stop sharing live location?',
          body: 'Mira will stop seeing your live position. The card stays in the chat as ended.',
          confirmLabel: 'Stop sharing', cancelLabel: 'Keep sharing', danger: true,
          onConfirm: () => {
            const m = msgById(msgId);
            if (m) {
              m.liveElapsed = clamp(Math.floor((Date.now() - m.liveStart) / 1000), 0, (m.liveMinutes || 15) * 60);
              m.liveActive = false;
            }
            renderThread();
            showToast('Live location stopped.');
            logActivity('Live location stopped');
            announce('Live location stopped.');
          },
        });
        break;
      }
      case 'open-maps': openLayer({ type: 'maps', msgId: el.dataset.msg }); break;
      case 'open-link': openLayer({ type: 'link', msgId: el.dataset.msg }); break;
      case 'link-copy': {
        const m = msgById(el.dataset.msg);
        const url = m && m.link ? `https://${m.link.domain}/trail` : 'https://harbourloop.example/trail';
        copyText(url).then((ok) => showToast(ok ? 'Link copied.' : 'Copy isn\'t available here.'));
        logActivity('Link copied');
        break;
      }

      case 'failed-retry': retryUpload(el.dataset.msg); break;
      case 'load-photo': {
        const m = msgById(el.dataset.msg);
        if (m) {
          m.photoUnlocked = true;
          renderThread();
          showToast('Photo loaded for this view.');
          logActivity('Photo loaded once');
        }
        break;
      }
      case 'view-once-open': openViewOnce(el.dataset.msg); break;
      case 'viewonce-reveal': revealViewOnce(); break;
      case 'viewonce-close': closeViewOnce(state.layer ? state.layer.revealed : false); break;
      case 'call-back': startCall(); break;

      case 'icebreaker':
        if (state.blocked) { showToast('Unblock Mira before typing.'); break; }
        setComposerText(el.dataset.text);
        logActivity('Icebreaker inserted');
        announce('Icebreaker inserted into the message field.');
        break;

      case 'composer-attach': openAttachments(); break;
      case 'composer-camera': openAttachments('camera'); break;
      case 'composer-mic':
        if (e && e.detail === 0) openAttachments('audio');
        break;
      case 'composer-schedule': openSchedule('', el); break;
      case 'composer-send': sendComposer(); break;
      case 'cancel-context': cancelContext(); break;
      case 'rec-cancel': finishComposerRecord(true); break;

      case 'attach-tab': {
        const tab = el.dataset.tab;
        if (state.audio.mode === 'recording' && tab !== 'audio') cancelAudioRecord(false);
        state.attach.tab = tab;
        renderLayer(`[data-action="attach-tab"][data-tab="${tab}"]`);
        break;
      }
      case 'gal-tile': {
        const id = el.dataset.photo;
        const set = state.attach.selectedPhotos;
        if (set.has(id)) set.delete(id);
        else if (set.size >= 10) { showToast('You can pick up to 10 items.'); break; }
        else set.add(id);
        renderLayer(`[data-action="gal-tile"][data-photo="${id}"]`);
        announce(`${set.size} selected.`);
        break;
      }
      case 'gal-send': {
        const order = PHOTOS.filter((p) => state.attach.selectedPhotos.has(p.id));
        if (!order.length) break;
        const items = order.map((p) => ({ kind: 'image', src: p.src, alt: p.name }));
        state.attach.selectedPhotos.clear();
        sendUploads(items);
        break;
      }
      case 'camera-shutter': captureCamera(); break;
      case 'camera-flip':
        state.attach.cameraFacing = state.attach.cameraFacing === 'back' ? 'front' : 'back';
        renderLayer('[data-action="camera-shutter"]');
        showToast(`${state.attach.cameraFacing === 'front' ? 'Front' : 'Back'} camera.`);
        announce(`${state.attach.cameraFacing === 'front' ? 'Front' : 'Back'} camera.`);
        break;
      case 'camera-retake':
        state.attach.cameraShot = null;
        renderLayer('[data-action="camera-shutter"]');
        announce('Retake photo.');
        break;
      case 'camera-use': {
        const shot = state.attach.cameraShot;
        if (!shot) break;
        state.attach.cameraShot = null;
        sendUploads([{ kind: 'image', src: shot.src, alt: shot.alt }]);
        break;
      }
      case 'file-toggle': {
        const id = el.dataset.file;
        const set = state.attach.selectedFiles;
        if (set.has(id)) set.delete(id); else set.add(id);
        renderLayer(`[data-action="file-toggle"][data-file="${id}"]`);
        announce(`${set.size} file${set.size === 1 ? '' : 's'} selected.`);
        break;
      }
      case 'files-send': {
        const files = FILES.filter((f) => state.attach.selectedFiles.has(f.id));
        if (!files.length) break;
        state.attach.selectedFiles.clear();
        sendUploads(files.map((f) => ({ kind: 'file', fileName: f.name, fileMeta: f.meta })));
        break;
      }

      case 'audio-record':
        if (e && e.detail === 0) startAudioRecord(null);
        break;
      case 'audio-pause': toggleAudioPause(); break;
      case 'audio-stop': finishAudioRecord(); break;
      case 'audio-cancel': cancelAudioRecord(true); break;
      case 'audio-redo': audioRedo(); break;
      case 'audio-send': audioRecordedSend(); break;

      case 'sticker-tab':
        state.attach.stickerTab = el.dataset.stab;
        renderLayer(`[data-action="sticker-tab"][data-stab="${el.dataset.stab}"]`);
        break;
      case 'sticker-item': {
        const st = stickerById(el.dataset.sticker);
        state.composer.replyTo = null;
        sendQuickMessage({ kind: 'sticker', stickerId: st.id, stickerLabel: st.label }, 'Sticker sent.', 'Sticker sent');
        break;
      }
      case 'gif-item': {
        const g = GIFS.find((x) => x.id === el.dataset.gif) || GIFS[0];
        state.composer.replyTo = null;
        sendQuickMessage({ kind: 'gif', src: g.src, alt: g.label }, 'GIF sent.', 'GIF sent');
        break;
      }
      case 'emoji-item': {
        const emoji = el.dataset.emoji || '';
        if (state.layer) closeLayer(false);
        state.composer.text += emoji;
        renderComposer();
        focusComposer();
        logActivity('Emoji inserted');
        announce('Emoji inserted into the message field.');
        break;
      }

      case 'poll-add-option': addPollOption(); break;
      case 'poll-remove-option': removePollOption(Number(el.dataset.idx)); break;
      case 'toggle-poll-multiple': {
        const d = state.attach.pollDraft;
        d.multiple = !d.multiple;
        renderLayer('[data-action="toggle-poll-multiple"]');
        announce(d.multiple ? 'Multiple answers on.' : 'Single answer only.');
        break;
      }
      case 'poll-send': sendPollFromComposer(); break;

      case 'loc-share': requestLocation(el.dataset.mode); break;
      case 'loc-try-again':
        state.permission = 'prompt';
        renderLayer('[data-action="loc-share"][data-mode="live"]');
        logActivity('Location permission prompt reopened');
        break;
      case 'permission-allow': {
        const mode = state.layer && state.layer.mode ? state.layer.mode : 'static';
        state.permission = 'granted';
        logActivity('Location permission allowed');
        sendLocation(mode);
        break;
      }
      case 'permission-deny':
        state.permission = 'denied';
        logActivity('Location permission declined');
        showToast('Location permission declined.');
        openAttachments('location');
        break;
      case 'contact-pick': {
        const c = contactById(el.dataset.contact) || CONTACTS[0];
        sendQuickMessage({ kind: 'contact', contactId: c.id, contactName: c.name }, 'Contact shared.', `Contact shared: ${c.name}`);
        break;
      }
      case 'qr-open': openLayer({ type: 'qr', contactId: el.dataset.contact }); break;
      case 'qr-copy': {
        const invite = el.dataset.invite || 'https://orbit.example/invite/mira';
        copyText(invite).then((ok) => showToast(ok ? 'Invite link copied.' : 'Copy isn\'t available here.'));
        logActivity('Invite link copied');
        break;
      }

      case 'action-reply': {
        const id = el.dataset.msg;
        closeLayer(false);
        startReply(id);
        break;
      }
      case 'action-edit': {
        const id = el.dataset.msg;
        closeLayer(false);
        startEdit(id);
        break;
      }
      case 'action-forward': {
        const id = el.dataset.msg;
        switchLayer({ type: 'forward', ids: [id], selected: null, error: '' }, '.row-btn--radio');
        break;
      }
      case 'action-copy': {
        const m = msgById(el.dataset.msg);
        const payload = copyPayloadOf(m);
        closeLayer();
        copyText(payload).then((ok) => showToast(ok ? 'Copied to clipboard.' : 'Copy isn\'t available here.'));
        logActivity('Message copied');
        break;
      }
      case 'action-pin': {
        const id = el.dataset.msg;
        closeLayer(false);
        toggleMsgPin(id);
        focusComposer();
        break;
      }
      case 'action-save': {
        const id = el.dataset.msg;
        closeLayer(false);
        const m = msgById(id);
        if (m) {
          m.saved = !m.saved;
          renderThread();
          showToast(m.saved ? 'Saved to bookmarks.' : 'Removed from saved.');
          logActivity(m.saved ? 'Message saved' : 'Message unsaved');
          announce(m.saved ? 'Message saved.' : 'Message removed from saved.');
        }
        focusComposer();
        break;
      }
      case 'action-select': {
        const id = el.dataset.msg;
        closeLayer(false);
        enterSelect([id]);
        break;
      }
      case 'action-info': switchLayer({ type: 'info', msgId: el.dataset.msg }); break;
      case 'action-delete': {
        const id = el.dataset.msg;
        const m = msgById(id);
        if (!m) break;
        switchLayer({
          type: 'confirm', title: 'Delete message?',
          body: m.from === 'me' ? 'This removes the message for everyone in this chat. This can\'t be undone.' : 'This removes the message for you. This can\'t be undone.',
          confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true,
          onConfirm: () => {
            state.messages = state.messages.filter((x) => x.id !== id);
            renderBanners(); renderThread(); renderPanel();
            if (!state.blocked) focusComposer();
            showToast('Message deleted.');
            logActivity('Message deleted');
            announce('Message deleted.');
          },
        });
        break;
      }

      case 'confirm-yes': {
        const fn = state.layer && state.layer.onConfirm;
        closeLayer(false);
        if (typeof fn === 'function') fn();
        break;
      }
      case 'confirm-no': closeLayer(); break;

      case 'forward-pick': {
        const layer = state.layer;
        if (!layer || layer.type !== 'forward') break;
        layer.selected = el.dataset.chat;
        layer.error = '';
        renderLayer(`[data-action="forward-pick"][data-chat="${el.dataset.chat}"]`);
        break;
      }
      case 'forward-confirm': {
        const layer = state.layer;
        if (!layer || layer.type !== 'forward') break;
        if (!layer.selected) {
          layer.error = 'Pick a chat to forward to.';
          renderLayer('[data-action="forward-confirm"]');
          showToast('Pick a chat to forward to.');
          break;
        }
        const chat = FORWARD_CHATS.find((c) => c.id === layer.selected) || FORWARD_CHATS[0];
        const count = (layer.ids || []).length || 1;
        closeLayer();
        showToast(`Forwarded ${count} ${count === 1 ? 'message' : 'messages'} to ${chat.name}.`);
        logActivity(`Forwarded ${count} ${count === 1 ? 'message' : 'messages'} to ${chat.name}`);
        announce(`Forwarded to ${chat.name}.`);
        break;
      }

      case 'chat-op': openChatOp(el.dataset.op, el); break;
      case 'mute-pick': {
        const layer = state.layer;
        if (!layer || layer.type !== 'mute') break;
        layer.choice = el.dataset.choice;
        renderLayer(`[data-action="mute-pick"][data-choice="${el.dataset.choice}"]`);
        break;
      }
      case 'mute-confirm': applyMute(); break;
      case 'disappear-pick': {
        const layer = state.layer;
        if (!layer || layer.type !== 'disappearing') break;
        layer.choice = el.dataset.choice;
        renderLayer(`[data-action="disappear-pick"][data-choice="${escapeSel(el.dataset.choice)}"]`);
        break;
      }
      case 'disappear-save': applyDisappearing(); break;
      case 'schedule-pick': {
        const layer = state.layer;
        if (!layer || layer.type !== 'schedule') break;
        layer.choice = el.dataset.choice;
        layer.error = '';
        renderLayer(`[data-action="schedule-pick"][data-choice="${el.dataset.choice}"]`);
        break;
      }
      case 'schedule-confirm': confirmSchedule(); break;

      case 'search-close': closeLayer(); break;
      case 'search-clear': {
        const layer = state.layer;
        if (!layer || layer.type !== 'search') break;
        layer.query = '';
        const input = $('#searchInput');
        if (input) { input.value = ''; input.focus({ preventScroll: true }); }
        const wrap = $('#searchClearWrap');
        if (wrap) wrap.innerHTML = '';
        renderSearchBody();
        announce('Search cleared.');
        break;
      }
      case 'search-chip': {
        const layer = state.layer;
        if (!layer || layer.type !== 'search') break;
        layer.query = el.dataset.q || '';
        const input = $('#searchInput');
        if (input) { input.value = layer.query; input.focus({ preventScroll: true }); }
        const wrap = $('#searchClearWrap');
        if (wrap) wrap.innerHTML = layer.query ? `<button class="icon-btn search-clear" type="button" data-action="search-clear" aria-label="Clear search" title="Clear search">${icon('x', '', 18)}</button>` : '';
        renderSearchBody();
        announce(`${layer.query} search.`);
        break;
      }
      case 'search-result': {
        const id = el.dataset.msg;
        closeLayer(false);
        scrollToMessage(id, true, true);
        logActivity('Opened chat search result');
        break;
      }

      case 'select-close': exitSelect(); break;
      case 'select-copy': copySelected(); break;
      case 'select-forward': {
        const ids = Array.from(state.selected);
        if (!ids.length) break;
        openLayer({ type: 'forward', ids, selected: null, error: '' }, '.row-btn--radio');
        break;
      }
      case 'select-delete': {
        const ids = Array.from(state.selected);
        if (!ids.length) break;
        const count = ids.length;
        openLayer({
          type: 'confirm', title: `Delete ${count} ${count === 1 ? 'message' : 'messages'}?`,
          body: 'This removes the selected messages for you. This can\'t be undone.',
          confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true,
          onConfirm: () => {
            state.messages = state.messages.filter((m) => !ids.includes(m.id));
            state.selectMode = false;
            state.selected.clear();
            renderBanners(); renderThread(); renderComposer(); renderPanel();
            if (!state.blocked) focusComposer();
            showToast(`${count} ${count === 1 ? 'message' : 'messages'} deleted.`);
            logActivity(`${count} ${count === 1 ? 'message' : 'messages'} deleted`);
            announce(`${count} ${count === 1 ? 'message' : 'messages'} deleted.`);
          },
        });
        break;
      }
      case 'select-toggle': toggleSelect(el.dataset.msg, true); break;

      case 'unblock':
        state.blocked = false;
        renderChrome(); renderBanners(); renderComposer(); renderPanel();
        focusComposer();
        showToast('Mira unblocked.');
        logActivity('Mira unblocked');
        announce('Mira unblocked.');
        break;
      case 'toast-action': {
        const t = state.toast;
        if (!t) break;
        const id = t.id;
        clearTimeout(toastTimer);
        if (typeof t.onAction === 'function') t.onAction();
        if (state.toast && state.toast.id === id) {
          state.toast = null;
          renderToast();
        }
        break;
      }

      case 'call-toggle': {
        const c = state.call;
        if (!c || c.state === 'ended') break;
        const ctl = el.dataset.ctl === 'speaker' ? 'speaker' : 'muted';
        c[ctl] = !c[ctl];
        renderLayer(`[data-action="call-toggle"][data-ctl="${ctl === 'speaker' ? 'speaker' : 'mute'}"]`);
        announce(`${ctl === 'speaker' ? 'Speaker' : 'Microphone'} ${c[ctl] ? 'on' : 'off'}.`);
        break;
      }
      case 'call-end': endCall(); break;
      case 'call-done': finishCallLayer(); break;

      default:
        break;
    }
  }

  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    if (action === 'layer-close') {
      if (state.layer && state.layer.type === 'viewonce') closeViewOnce(state.layer.revealed);
      else closeLayer();
      return;
    }
    if (action === 'permission-deny' || action === 'confirm-no') { handleAction(action, target, e); return; }
    handleAction(action, target, e);
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'composerInput') {
      state.composer.text = t.value;
      syncComposer();
    } else if (t.id === 'pollQuestion') {
      state.attach.pollDraft.question = t.value;
      state.attach.pollDraft.error = '';
      const err = $('#attachPanel .form-error');
      if (err) err.remove();
    } else if (t.dataset && t.dataset.pollOption !== undefined) {
      state.attach.pollDraft.options[Number(t.dataset.pollOption)] = t.value;
      state.attach.pollDraft.error = '';
      const err = $('#attachPanel .form-error');
      if (err) err.remove();
    } else if (t.id === 'searchInput' && state.layer && state.layer.type === 'search') {
      state.layer.query = t.value;
      const wrap = $('#searchClearWrap');
      if (wrap) wrap.innerHTML = t.value ? `<button class="icon-btn search-clear" type="button" data-action="search-clear" aria-label="Clear search" title="Clear search">${icon('x', '', 18)}</button>` : '';
      renderSearchBody();
    }
  });

  function trapFocus(e) {
    const root = $('#overlayRoot');
    if (!root) return;
    const layer = root.querySelector('.layer');
    if (!layer) return;
    const focusables = $$('button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])', layer)
      .filter((el) => !el.closest('svg') && el.getClientRects().length > 0);
    if (!focusables.length) { e.preventDefault(); return; }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!layer.contains(active)) { e.preventDefault(); first.focus(); return; }
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }

  document.addEventListener('keydown', (e) => {
    const key = e.key;
    if (key === 'Escape') {
      if (state.layer) {
        e.preventDefault();
        if (state.layer.type === 'viewonce') closeViewOnce(state.layer.revealed);
        else closeLayer();
        return;
      }
      if (state.selectMode) { e.preventDefault(); exitSelect(); return; }
      if (state.rec && state.rec.mode === 'composer') { e.preventDefault(); finishComposerRecord(true); return; }
      if (state.composer.replyTo || state.composer.editId) { e.preventDefault(); cancelContext(); return; }
      if (state.voice && state.voice.playing) {
        e.preventDefault();
        state.voice.playing = false;
        stopVoiceTimer();
        updateVoiceUI(state.voice.id);
        return;
      }
    }
    if (key === 'Tab' && state.layer) { trapFocus(e); return; }

    const t = e.target;
    const ae = document.activeElement;

    if (t && t.id === 'composerInput' && key === 'Enter') {
      const desktop = window.matchMedia('(min-width: 900px)').matches;
      if (!e.shiftKey && (desktop || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        sendComposer();
      }
      return;
    }
    if (t && t.id === 'searchInput' && key === 'Enter') {
      e.preventDefault();
      const first = $('#searchBody .search-result');
      if (first) first.click();
      return;
    }
    if (t && t.matches && (key === 'ArrowRight' || key === 'ArrowLeft')) {
      if (t.matches('.attach-tab')) {
        const tabs = $$('.attach-tab', t.parentElement);
        const idx = tabs.indexOf(t);
        if (idx >= 0) { e.preventDefault(); tabs[(idx + (key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length].click(); return; }
      }
      if (t.matches('.subseg-btn')) {
        const tabs = $$('.subseg-btn', t.parentElement);
        const idx = tabs.indexOf(t);
        if (idx >= 0) { e.preventDefault(); tabs[(idx + (key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length].click(); return; }
      }
    }
    if (t && t.matches && t.matches('[role="radio"]') && ['ArrowDown', 'ArrowUp'].includes(key)) {
      const radios = $$('[role="radio"]', t.closest('.row-list') || document);
      const idx = radios.indexOf(t);
      if (idx >= 0) { e.preventDefault(); radios[(idx + (key === 'ArrowDown' ? 1 : -1) + radios.length) % radios.length].click(); return; }
    }
    if ((key === 'Enter' || key === ' ') && ae && ae.matches && ae.matches('.msg-row[data-action="select-toggle"]')) {
      e.preventDefault();
      toggleSelect(ae.dataset.msg, true);
      return;
    }
    if (ae && ae.matches && ae.matches('.voice-wave') && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
      e.preventDefault();
      const id = ae.dataset.voiceWave;
      const m = msgById(id);
      if (!m) return;
      const v = ensureVoice(id);
      let pos = v.pos;
      if (key === 'ArrowLeft' || key === 'ArrowDown') pos -= 1;
      else if (key === 'ArrowRight' || key === 'ArrowUp') pos += 1;
      else if (key === 'Home') pos = 0;
      else if (key === 'End') pos = m.duration;
      seekVoice(id, pos);
      return;
    }
    if (key === '/' && !state.layer && !state.selectMode && !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) {
      e.preventDefault();
      openSearch();
    }
  });

  /* Pointer gestures: hold-to-record, slide cancel, voice seek, sheet drag, long press */
  document.addEventListener('pointerdown', (e) => {
    const mic = e.target.closest('[data-action="composer-mic"]');
    if (mic && !mic.hidden) {
      e.preventDefault();
      startComposerRecord(e);
      return;
    }
    const hold = e.target.closest('[data-action="audio-record"]');
    if (hold && state.layer && state.layer.type === 'attachments' && state.attach.tab === 'audio' && state.audio.mode === 'idle') {
      e.preventDefault();
      startAudioRecord(e);
      return;
    }
    const wave = e.target.closest('.voice-wave');
    if (wave) {
      e.preventDefault();
      seekVoiceFromPointer(e, wave);
      return;
    }
    const dragHandle = e.target.closest('[data-sheet-drag]');
    if (dragHandle && !e.target.closest('button')) {
      const sheet = dragHandle.closest('.sheet');
      if (sheet) {
        sheetDrag = { sheet, startY: e.clientY, dy: 0 };
        sheet.style.transition = 'none';
      }
      return;
    }
    const bubble = e.target.closest('.bubble');
    if (bubble && e.pointerType !== 'mouse' && !state.layer && !state.selectMode) {
      const row = bubble.closest('.msg-row');
      const msgId = row ? row.dataset.msg : '';
      if (msgId && !e.target.closest('button, input, textarea, [role="slider"]')) {
        clearTimeout(longPressTimer);
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          openTray(msgId);
        }, 450);
      }
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (state.rec && state.rec.mode === 'composer') {
      const armed = e.clientX - state.rec.startX < -70;
      if (armed !== state.rec.cancelArmed) {
        state.rec.cancelArmed = armed;
        const bar = $('.rec-bar');
        if (bar) bar.classList.toggle('is-cancel', armed);
        const hint = $('#composerWrap [data-rec-hint]');
        if (hint) hint.textContent = armed ? 'Release to cancel' : 'Slide left to cancel';
        if (armed) haptic(4);
      }
      return;
    }
    const a = state.audio;
    if (a.mode === 'recording' && a.holding && !a.latched && e.pointerId === a.pointerId) {
      const armed = e.clientX - a.startX < -70;
      if (armed !== a.cancelArmed) {
        a.cancelArmed = armed;
        audioCancelDom(armed);
        if (armed) haptic(4);
      }
    }
    if (sheetDrag) {
      const dy = Math.max(0, e.clientY - sheetDrag.startY);
      sheetDrag.dy = dy;
      sheetDrag.sheet.style.transform = `translateY(${dy}px)`;
      return;
    }
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  });

  function handlePointerEnd(e) {
    const a = state.audio;
    if (a.mode === 'recording' && a.holding && e.pointerId === a.pointerId) {
      a.holding = false;
      if (e.type === 'pointercancel' || a.cancelArmed) {
        cancelAudioRecord(true);
      } else if (audioElapsed(a) < 350) {
        a.latched = true;
        audioCancelDom(false);
        announce('Recording. Pause, stop or cancel are available.');
      } else {
        finishAudioRecord();
      }
    }
    if (state.rec && state.rec.mode === 'composer') {
      if (e.type === 'pointercancel') finishComposerRecord(true);
      else finishComposerRecord(false);
    }
    if (sheetDrag) {
      const d = sheetDrag;
      sheetDrag = null;
      d.sheet.style.transition = '';
      if (e.type !== 'pointercancel' && d.dy > 80) closeLayer();
      else d.sheet.style.transform = '';
    }
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  }

  window.addEventListener('pointerup', handlePointerEnd);
  window.addEventListener('pointercancel', handlePointerEnd);

  /* ------------------------------------------------------------------ */
  /* Initial render                                                      */
  /* ------------------------------------------------------------------ */

  function renderAll() {
    renderPanel();
    syncHeader();
    renderChrome();
    renderBanners();
    renderThread();
    renderComposer();
    renderLayer();
    renderToast();
  }

  function init() {
    themeInit();
    state.reducedMotion = prefersReduced();
    state.forceBottom = true;
    syncHeader();
    renderPanel();
    renderChrome();
    renderBanners();
    renderThread();
    renderComposer();
    renderToast();
    startLiveLoop();

    const thread = $('#thread');
    if (thread) {
      thread.addEventListener('scroll', updateScrollPill, { passive: true });
      thread.addEventListener('contextmenu', (e) => {
        const row = e.target.closest('.msg-row');
        if (!row) return;
        const m = msgById(row.dataset.msg);
        if (!m || m.kind === 'deleted' || m.kind === 'system') return;
        e.preventDefault();
        if (!state.selectMode && !state.layer) openActions(m.id);
      });
    }
    const root = document.documentElement;
    root.dataset.reducedMotion = state.reducedMotion ? 'true' : 'false';
    requestAnimationFrame(() => scrollToBottom('auto'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
