(function () {
  var K = window.OrbitKit;
  var R = (window.OrbitCatalog = window.OrbitCatalog || { items: [] });
  R.items.push({
    id: 'skeleton', name: 'Skeleton', group: 'Feedback', order: 380,
    tags: ['loading', 'placeholder', 'pulse', 'inbox', 'feed', 'bubbles'],
    purpose: 'Loading placeholders at the exact final geometry: inbox rows, feed posts and chat bubbles. Blocks pulse opacity .55 to 1 over 1.6 s with no shimmer sweep, and hold still under reduced motion. Never a full-screen spinner.',
    controls: [
      { key: 'variant', label: 'Variant', type: 'select', options: [{ value: 'chat-list', label: 'Chat list' }, { value: 'feed', label: 'Feed post' }, { value: 'bubbles', label: 'Chat bubbles' }], def: 'chat-list' },
      { key: 'count', label: 'Repeats', type: 'select', options: ['2', '3', '4'], def: '3' }
    ],
    attributes: [
      ['class="orbit-c-skeleton-set"', 'role="status" aria-label="Loading"', 'Announces loading once; every placeholder block is aria-hidden.'],
      ['class="orbit-c-skel orbit-c-skel--circle"', 'block', 'Round placeholder for avatars (52 px inbox, 40 px post, 36 px bubble).'],
      ['class="orbit-c-skel orbit-c-skel--media"', 'block', '4:5 feed media placeholder with r20; never a spinner.'],
      ['@keyframes orbit-c-skel-pulse', 'opacity .55 to 1, 1.6 s', 'Pulse only; disabled by prefers-reduced-motion and the catalog reduced-motion switch.']
    ],
    events: 'Pure CSS pulse. Reduced motion freezes blocks at a steady opacity. Replace the set with real content in the same geometry to keep zero layout shift.',
    tweak: 'Pick the variant that matches the surface being loaded and the number of repeats. Keep block sizes equal to the final avatar, line and media sizes; add rows by duplicating the markup pattern.',
    tokens: ['--surface-2', '--surface-3', '--r-md', '--r-bubble', '--r-full', '--fs-body'],
    source: 'Pattern adapted from shadcn/ui Skeleton (MIT, https://ui.shadcn.com/docs/components/skeleton) and Shoelace <sl-skeleton> (MIT): geometry-matched placeholders with an opacity pulse. Markup original.',
    compose: 'OrbitSkeleton in :core:designsystem: Box(Modifier.background(surface2, shape).then(if (!reducedMotion) Modifier.alpha(rememberInfiniteTransition alpha .55f..1f, 1600 ms, RepeatMode.Reverse) else Modifier)), composed into ChatRowSkeleton, PostSkeleton and BubbleSkeleton.',
    alternative: 'Web: this markup + CSS pulse, or Shoelace sl-skeleton. Rust: Leptos/Yew static blocks toggled by a loading signal; no JS needed.',
    render: function (p) {
      var count = Number(p.count) || 3;
      var variant = p.variant;
      var blocks = '';
      for (var i = 0; i < count; i++) {
        if (variant === 'feed') {
          blocks += '<div class="orbit-c-skel-post"><div class="orbit-c-skel-post__head"><span class="orbit-c-skel orbit-c-skel--circle orbit-c-skel--40"></span><span class="orbit-c-skel-post__lines"><span class="orbit-c-skel orbit-c-skel--line" style="width:42%"></span><span class="orbit-c-skel orbit-c-skel--line orbit-c-skel--thin" style="width:24%"></span></span></div>' +
            '<span class="orbit-c-skel orbit-c-skel--media"></span>' +
            '<span class="orbit-c-skel orbit-c-skel--line" style="width:68%"></span><span class="orbit-c-skel orbit-c-skel--line" style="width:44%"></span></div>';
        } else if (variant === 'bubbles') {
          blocks += '<div class="orbit-c-skel-bubble orbit-c-skel-bubble--in"><span class="orbit-c-skel orbit-c-skel--line" style="width:86%"></span><span class="orbit-c-skel orbit-c-skel--line" style="width:58%"></span></div>' +
            '<div class="orbit-c-skel-bubble orbit-c-skel-bubble--out"><span class="orbit-c-skel orbit-c-skel--line" style="width:78%"></span></div>';
        } else {
          blocks += '<div class="orbit-c-skel-row"><span class="orbit-c-skel orbit-c-skel--circle orbit-c-skel--52"></span>' +
            '<span class="orbit-c-skel-row__lines"><span class="orbit-c-skel orbit-c-skel--line" style="width:40%"></span><span class="orbit-c-skel orbit-c-skel--line orbit-c-skel--thin" style="width:72%"></span></span>' +
            '<span class="orbit-c-skel orbit-c-skel--line orbit-c-skel--thin" style="width:36px"></span></div>';
        }
      }
      return '<div class="orbit-c-skeleton-set orbit-c-skeleton-set--' + variant + '" role="status" aria-label="Loading" aria-busy="true" aria-hidden="false">' +
        '<span class="orbit-c-sr">Loading content</span>' + blocks + '</div>';
    }
  });
})();
