(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'typing-bubble', name: 'Typing indicator', group: 'Chat', order: 160,
    tags: ['typing', 'dots', 'presence', 'header status', 'loading'],
    purpose: 'An incoming-shaped 52 x 36 px bubble with three 6 px dots that bounce in a 140 ms stagger. In the header the same state becomes a 12 px cobalt "typing…" word; reduced motion always shows the word instead of animating dots.',
    controls: [
      { key: 'variant', label: 'Variant', type: 'select', options: ['bubble', 'header status'], def: 'bubble' },
      { key: 'label', label: 'Label', type: 'text', def: 'typing…', maxlength: 20 }
    ],
    attributes: [
      ['class="orbit-c-typing"', 'role="status"', '52 x 36 px incoming bubble surface-2 with 20 px radius; announces "Mira is typing".'],
      ['class="orbit-c-typing__dot"', 'span x 3', '6 px text-3 dots; translateY 0 to -4 px over 600 ms ease-in-out with 140 ms stagger.'],
      ['class="orbit-c-typing__word"', 'span', 'Text fallback shown instead of dots under prefers-reduced-motion or the catalog reduced-motion switch.'],
      ['class="orbit-c-typing-header"', 'span', 'Header status variant: 12 px cobalt "typing…" text beside the contact name.']
    ],
    events: 'Pure CSS animation; no JavaScript timer. Reduced motion hides the dots and shows the cobalt word "typing…" statically. Pair with the header status swap when a typing event arrives.',
    tweak: 'Change the label word; keep three dots. Adjust the 600 ms duration and 140 ms stagger in the keyframes/classes, or switch to the header-status variant beside the chat title.',
    tokens: ['--surface-2', '--text-3', '--cobalt', '--r-bubble', '--d3'],
    source: 'Original Orbit typing recipe. Three-dot bounce timing follows the Soft Signal motion table; pattern compared with Shoelace <sl-spinner> alternatives (MIT) but kept as custom CSS.',
    compose: 'TypingBubble in :feature:chat: Surface(shape = RoundedCornerShape(20.dp), color = bubbleIn) with three Box(6.dp) dots animated by rememberInfiniteTransition() + keyframes with 140 ms start offsets; check LocalMotionDurationScale == 0 to show Text("typing…") instead.',
    alternative: 'Web: this CSS-only snippet; React/Vue uses the same classes with a status role. Rust: Leptos/Yew span trio with CSS animation, no runtime needed.',
    render: function (p) {
      var label = K.esc(p.label || 'typing…');
      if (p.variant === 'header status') {
        return '<span class="orbit-c-typing-header" role="status">' + label + '</span>';
      }
      return '<div class="orbit-c-typing" role="status" aria-label="Mira is typing">' +
        '<span class="orbit-c-typing__dots" aria-hidden="true"><span class="orbit-c-typing__dot"></span><span class="orbit-c-typing__dot"></span><span class="orbit-c-typing__dot"></span></span>' +
        '<span class="orbit-c-typing__word" aria-hidden="true">' + label + '</span>' +
        '</div>';
    }
  });
})();
