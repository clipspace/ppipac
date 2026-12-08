#Co-created by ai DeepSeek V4.1 Flash 1017

# Decision: graphite-minimal

Six independent proposals, six votes (each author ranked all six). The result is
unambiguous: **graphite-minimal** won five first places and was second on the
remaining one. Full ballots live in `VOTE-*.md` next to the proposals.

## Why it won

- **Keeps the brand.** Warm graphite ground and the brass signal stay ppipac;
  every other direction except warm-charcoal replaced the accent with a cool
  colour, and the owner's complaint was specifically that the current look is a
  mess — not that it needs to become a different app.
- **Deletes the mess instead of restyling it.** No full-width rows, no left
  spines, no wash panels, no repeated sender names, no per-message borders.
  Alignment plus one squared corner carries the meaning.
- **Media first, honestly.** 0.82 × width photos and video posters, captions in
  the bubble, compact file cards, `expo-audio` playback, system handoff for
  video. No native module, no fake inline player.
- **Lowest implementation risk.** Token aliases keep 30+ untouched files
  working; the grouped list only needs one extra flag; the composer keeps a
  single staged attachment.
- **Concrete numbers.** Exact hex, type sizes, radii, spacing and media
  geometry for every component in scope.

## Known risk and the first fix

`bubbleIn` (#1F1D1A) is only ~1.10:1 from the ground and ~1.12:1 from
`bubbleOut` (#2A2620). Direction is carried by alignment and the 4 pt tail. If
the emulator pass shows the thread reading as one slab, lift `bubbleOut` to
`#37302A` and add the 1 pt inner highlight — a one-token change, verified in the
first screenshot round, not a follow-up.

## Build order

1. `lib/theme.ts` — semantic tokens, aliases, type scale (done in this batch).
2. `lib/conversation.ts` — group flags `showMeta` / `showTime`, replies and
   media start a group (done in this batch).
3. `components/message-row.tsx` — bubbles, tail, name-once, time/ticks.
4. `components/media-view.tsx` — poster geometry, viewer, file card.
5. `components/composer.tsx` — staged preview + local thumbnail.
6. `app/(app)/chat/[id].tsx` — header, day separators, list padding.
7. `components/chat-row.tsx` — list row to the new tokens.
