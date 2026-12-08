# Mobile refresh — plan (2026-12-09, overnight)

#Co-created by ai DeepSeek V4.1 Flash 1017

Goal: replace the current mobile chat design with a genuinely minimalist,
neutral design language (the green ground is out), and make chats behave like
mainstream messengers:

- bubbles (incoming left, outgoing right), sender name only at the start of a
  group, time and delivery inside the bubble;
- photos and videos shown inline as previews, tap to view full screen;
- audio as a real player, documents as clean file cards with type, name, size;
- the composer previews what you attach (thumbnail / file chip) before sending,
  and the sent bubble shows the local preview immediately;
- chat list, header, search and sheets brought onto the same language.

Deadline: tested result tomorrow morning. No fake claims; if something cannot
be done without a native rebuild, say so and ship the JS-only part.

## Constraints

- React Native / Expo 58; only the dependencies already in `apps/mobile` unless
  a native module is unavoidable (then a new APK + runtime version is required
  and the OTA-only path is lost).
- Dark-only UI, WCAG AA contrast for text, touch targets ≥ 44 pt, reduced motion
  respected, all strings through i18n (en + cs at minimum, others fall back).
- No new network calls in render paths; media already streams through the media
  endpoints with auth.
- Server/contract changes are allowed only when needed (e.g. a thumbnail flag),
  and must keep every existing client working.

## Current state (what "mess" means)

- `components/message-row.tsx`: full-width rows; outgoing gets a left border and
  a wash background; sender + time are repeated on every message; no alignment.
- `components/media-view.tsx`: photos render inline, but only when
  `thumbnail_available`; video/audio/document fall back to a file card
  ("file · Video · 418 KB · 0:09"), which is exactly the screenshot.
- `components/composer.tsx`: an attachment is staged invisibly; the bubble says
  "Sending attachment…" until the server answers.
- `lib/theme.ts`: racing-green ground (`#131F1A`), cream ink, brass signal.

## Process

1. Six design subagents, independent directions, each writes
   `docs/design/proposals/<slug>.md` with tokens, wireframes, component specs,
   media behaviour and a self-critique.
2. A review round: every agent reads all six proposals and votes, with reasons,
   on the one to build (tie-break: simplicity, contrast, RN feasibility).
3. I synthesise the winner into one spec (`docs/design/DECISION.md`), implement
   it, and keep a decision log here.
4. Verification: typecheck, unit tests, Android emulator screenshots (install
   the emulator + a system image into `~/.android-ppipac`), and a real-device
   pass via OTA where possible.

## Workstreams

1. **Tokens** — `lib/theme.ts`: neutral graphite ground, one accent, surfaces,
   rule colours, radii (bubbles 18/6 tail), type scale, spacing. Every colour
   used by the app must come from the tokens; no stray greens.
2. **Chat** — `message-row.tsx` + `chat/[id].tsx`: bubble geometry, grouping,
   day separators, reply quote, reactions, delivery ticks, long-press menu.
3. **Media** — `media-view.tsx`: image/video poster, full-screen viewer, audio
   player, file card, view-once flow preserved.
4. **Composer** — `composer.tsx`: attachment preview strip, caption, send,
   optimistic bubble with local preview.
5. **Periphery** — `chat-row.tsx`, header, sheets (`details`, `thread`,
   `status`, `add-apps`, `connect`, `settings`) inherit the tokens; fix only
   what the new palette breaks.
6. **Tests** — unit tests for pure helpers (bubble grouping, file labels, size
   formatting), snapshot-ish render checks where cheap, and emulator screenshots
   for the chat with text/photo/video/audio/document.

## Timeline (approx.)

- 19:00–19:20 six proposals spawned.
- 19:20–20:00 proposals written.
- 20:00–20:30 vote + decision.
- 20:30–23:00 implementation in the order tokens → chat → media → composer.
- 23:00–00:30 emulator build, screenshots, fixes.
- 00:30–01:30 full test matrix, OTA publish, deploy.
- 08:00 result ready for the user's phone.

## Open questions / risks

- Inline video playback needs `expo-video` (native). Decision: ship poster +
  tap-to-play through the OS first; add `expo-video` only if time allows and the
  user accepts a new 41 MB APK.
- Emulator needs KVM (present: `/dev/kvm`) and a system image download.
- The design must stay recognisably ppipac: keep the brass signal as the one
  accent unless the winning proposal argues otherwise.

## Log

- 19:00 plan written; six agents to be spawned.
