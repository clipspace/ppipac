# Web design brief

For the agent building `apps/web`. Read
[`.opencode/skills/frontend-design/SKILL.md`](../.opencode/skills/frontend-design/SKILL.md)
first. This brief gives product truth and constraints, not a finished screen
design. Make a deliberate design plan, critique it against this brief, then
build. Do not skip the plan because a layout is "obvious".

## The product

ppipac is a self-hosted control room for conversations. It connects a person's
messaging accounts (WhatsApp first) into one place they own, running on a
machine they control.

**Audience:** a privacy-minded self-hoster, comfortable with a terminal but not
interested in babysitting a dashboard. They may run ppipac for a household or a
small team. They care that messages live on their hardware, that the vault is
locked when they are away, and that the WhatsApp bridge is connected.

**Primary job:** scan what needs attention and reply, without the interface
getting in the way. **Secondary job:** understand and control connection and
lock state without digging through settings.

**Feeling:** calm, trustworthy, legible. A well-made instrument left on a desk —
not a social feed, not a SaaS admin panel, not a hacker terminal. Dense where
density helps scanning, spacious where reading and writing need air.

## One-line thesis

> The conversation is the content; the interface is the switchboard around it.

Structure should behave like a switchboard: clear lines, labeled routes,
visible state. Decoration should not pretend to be structure.

## What makes this specific to ppipac

Use these truths. They are the source of distinctive design decisions:

- **One operator, many lines.** Chats arrive from bridges. WhatsApp is the only
  bridge now; the layout must not assume it is the last.
- **State is part of trust.** Locked/unlocked, bridge connected/disconnected,
  syncing/offline, plain/encrypted. These are not settings trivia; they are
  first-class content.
- **Encryption at rest has a visible boundary.** The server can read while
  unlocked, cannot while locked. The UI must not imply E2E or zero-knowledge.
- **Local ownership.** No cloud account, no marketing, no telemetry, no fake
  social proof. The product is the workspace.
- **Asynchronous correspondence.** Messages may be long, quoted, edited,
  deleted-but-retained, or view-once. This is closer to correspondence than to
  a live chat toy.
- **Phase 1 is WhatsApp.** Do not build fake Telegram/Signal/Matrix UI. Leave
  the information architecture ready for more sources.

## Anti-goals: do not ship the default kit

The skill lists current AI-design tells. Apply that critique here. In addition:

- No marketing hero, no big statistic, no gradient accent, no "01 / 02 / 03".
- No cards-for-everything. Chat rows are not cards. Settings are not a grid of
  identical rounded tiles.
- No all-caps tracked eyebrow labels above sections.
- No glassmorphism, neon-on-black "hacker" aesthetic, or gradient blobs.
- No fake data that implies features (read receipts from fake users, "team
  members", usage graphs).
- No icons without labels where the meaning is not universal.
- Do not auto-select a warm cream + serif + terracotta palette just because the
  product is "calm". If that direction wins, it must win against alternatives
  for a reason specific to ppipac.
- Do not make dark mode the default to signal "serious infrastructure". Choose
  a primary theme deliberately and support the other coherently if time allows.

One memorable element is enough. Spend boldness there; keep the rest quiet.

## Direction to explore (starting point, revise after critique)

**A correspondence desk with an instrument panel.** Think of a physical
switchboard operator's desk crossed with a well-bound letter tray: flat planes,
fine structural rules, generous reading type, one small area of precise status
lights. Not skeuomorphic, not retro for its own sake.

- **Palette:** a cool, slightly green-grey paper ground rather than cream; deep
  green-black ink; a single signal color for attention (amber or vermilion);
  cool grey for metadata. Status colors are functional and always paired with
  text or shape, never color alone. Aim for 4.5:1 body contrast.
- **Type:** one grotesque with a little character for UI (for example, Familjen
  Grotesk, Instrument Sans, or a self-hosted equivalent), and one readable
  serif for message text and empty-state headlines (Literata, Source Serif 4,
  or similar). Two families maximum. Self-host the font files; do not block
  render on a third-party font CDN. Set a clear scale with comfortable line
  height for reading; message text should not feel like a terminal.
- **Layout:** structural rules separate panes instead of floating cards. The
  signature element can be a narrow **status spine** — a vertical strip carrying
  vault lock state, bridge connection, and sync status in a compact, readable
  form. It must earn its space; it is not decorative LEDs.
- **Motion:** near-zero ambient motion. Use motion to explain a change: a
  message arriving, a pane opening, a lock engaging. Respect
  `prefers-reduced-motion`. No fade-up on every section.

If you choose a different direction, write down why it fits the brief better
and what you rejected. The brief's anti-goals still apply.

## Information architecture

### Unauthenticated

- **Welcome / sign in.** Product name, one sentence of what it is, login form.
  A secondary path to create an account. No marketing sections, no feature
  grid, no testimonials.
- **Register.** Username, password, storage mode. Encrypted mode additionally
  asks for a vault PIN and does the client-side KDF/unwrap setup. Explain the
  difference in plain language before the choice, not in a tooltip.
- **Unlock.** Appears when a session exists but the vault is locked, including
  after idle timeout. Shows the username and a PIN field; "Lock" is not a
  punishment, it is the normal resting state. Wrong PIN errors are specific but
  do not reveal whether the vault exists to unauthenticated users.
- **Plain-mode warning.** Persistent, honest, dismissible only by understanding:
  "Messages are stored unencrypted. Anyone who can read the server files can
  read them." Do not use scary red for a deliberate choice; use a calm warning
  treatment that stays visible in account settings.

### Main workspace

Desktop (≥1280 px), four zones:

```
┌──────────────────────────────────────────────────────────────────────────┐
│ product · global search                         lock · bridge · account  │
├──────┬──────────────────┬────────────────────────────────┬───────────────┤
│ rail │ chat list        │ conversation                   │ details       │
│      │ search / filter  │ header: title, presence, source│ contact,      │
│      │                  │                                │ lock, source, │
│      │ unread rows      │ message history                │ danger zone   │
│      │                  │                                │ (optional)    │
│      │                  │ composer                       │               │
└──────┴──────────────────┴────────────────────────────────┴───────────────┘
       ▲ status spine can live at the far left or top; choose one, not both
```

- **Chat list:** title, last activity, unread count, source badge (WhatsApp),
  short snippet. Group by recency, not by arbitrary categories. Search is a
  filter over the list, not a separate page. Pinned/archived can wait.
- **Conversation:** reading column capped near 70–80 characters. Messages show
  sender, time, delivery state, edited marker, reply context, reactions, media.
  Consecutive messages from one sender group; do not repeat avatars every line.
  Day separators are structural and should encode time, not decorate.
- **Composer:** text field, attach, send. Reply preview and editing state are
  visible but compact. Keyboard: Enter sends, Shift+Enter newline; make this
  discoverable, not a hidden trick. Upload progress and retry are inline.
- **Details drawer:** contact identity, WhatsApp source, encryption/lock status,
  delete-for-everyone / logout actions. Keep destructive actions separated and
  require confirmation with consequences spelled out.
- **Status:** bridge connection, sync state, vault state. One place to see all
  three; do not scatter duplicate badges.

Tablet (768–1279 px): chat list + conversation; details becomes an overlay
drawer; rail collapses to icons with accessible labels. Mobile (<768 px): one
pane at a time, chat list → conversation with a clear back action; composer
respects safe areas; status accessible from the header, not permanently
occupying height.

### Required states

Design and build these, not just the happy path:

- no account / signed out; registering; logging in; locked; unlocking;
  wrong PIN; plain-mode account;
- no chats; loading chats; no search results; bridge disconnected; reconnecting;
  QR pairing (QR payload from WS, expiry); QR expired; bridge error;
- empty conversation; loading older messages; end of history; sending;
  send failed with retry; offline; message edited; message deleted (hidden);
  message revealed; view-once unopened/opened/consumed; upload progress/failure;
- long message, long chat title, many unread, 200% zoom, narrow 360 px screen;
- server unreachable.

Empty states are invitations to act: one sentence, one action. Errors say what
happened and what to do next; no apologies, no vague "Something went wrong".

## Copy voice

Plain, specific, calm. Sentence case. Active voice. Name things by what the
person controls: "Unlock", "Connect WhatsApp", "Delete for everyone", not
"Submit", "Authenticate", "Revoke". Keep action names consistent through the
flow.

Suggested copy (rewrite if the design needs it, keep the honesty):

- Locked: "Locked. Unlock to read and send messages."
- Unlock helper: "Your PIN never leaves this device. It derives the key that
  protects your messages."
- Plain mode: "This account stores messages without encryption. Anyone with
  access to the server can read them."
- No chats: "No conversations yet. Connect WhatsApp to bring your chats here."
- Bridge down: "WhatsApp is disconnected. Messages will sync when it reconnects."
- View-once reveal: "Reveal archived media? This was meant to be viewed once.
  Revealing keeps it in your history."
- Delete: "Delete for me" vs "Delete for everyone — removes it for other people
  too. A copy stays encrypted on your server." Explain the retention rule
  honestly; do not imply secure erasure.

Do not use "end-to-end encrypted" anywhere. The accurate phrase is "encrypted
at rest". If the UI shows a lock, pair it with what the lock actually means in
context (vault locked, transport TLS, WhatsApp's own encryption).

## Accessibility and interaction floor

- WCAG 2.2 AA: text contrast 4.5:1, non-text UI 3:1, visible focus rings on
  every interactive element, 44×44 px targets on touch.
- Full keyboard operation: tab order follows visual order; list navigation with
  arrow keys where it helps; Escape closes drawers; focus returns to the trigger.
- Semantics: one `h1` per page, real buttons/links, labeled inputs, `aria-current`
  for active chat, `role="log"`/polite live region for new messages only when
  the conversation is open and the user has not muted announcements. Do not
  announce every event.
- Do not rely on color alone for lock/bridge/status. Pair with text/icon shape.
- Respect `prefers-reduced-motion`; avoid parallax, autoplay, and looping
  animation.
- Zoom to 200% without loss of content; reflow at 320 px width.
- Screen-reader names for icon buttons and media; alt text for attachments where
  available, otherwise a useful fallback ("Photo from Alice, 2.4 MB").
- Loading skeletons preserve layout; no flashing spinners for every pane.

## Responsive and performance constraints

- Next.js 16.5 App Router, React 19.3, TypeScript strict, Tailwind CSS 4.3
  (CSS-first `@import "tailwindcss";`). No heavy component library unless it
  earns its weight; no client-side CSS-in-JS runtime.
- Use `@ppipac/contracts` types for API/WS payloads. Do not duplicate response
  interfaces locally.
- API base from `NEXT_PUBLIC_API_URL`; WebSocket derived from it
  (`ws://`/`wss://`) with the session token in the query.
- Virtualize or window the message list once history is long; paginate with
  `before`; keep scroll anchoring when older messages load.
- Optimistic send, reconcile with the `201` response, show failed state inline.
- Images lazy-load with reserved dimensions; media requests authenticate and
  handle `401`/`410`/`423` explicitly.
- No layout shift when fonts load; self-host fonts with `font-display: swap`.
- No analytics, no third-party scripts, no remote font requests.
- Reconnect WebSocket with exponential backoff and a visible reconnecting state.

## Phase 1 web scope

1. Auth: register (both modes), login, unlock, lock, logout, session restore.
2. Chat list + conversation from the real API; send text; receive WS messages.
3. Message states: edited, deleted/hidden, reveal, view-once, reply, reactions if
   the backend lands them; otherwise hide unfinished affordances.
4. Media upload/download with progress and failure states; thumbnails.
5. WhatsApp pairing screen with QR from WS, connection status, logout.
6. Settings: account, storage mode explanation, vault lock behaviour, danger
   zone.
7. Responsive layouts and all states listed above; keyboard and screen-reader
   pass.

Deliver a short design note in the PR describing the palette, type choices,
layout decision, the one memorable element, and what was rejected. Then include
screenshots at 360, 768, 1280, and 1440 px, plus locked/bridge-down/empty states.
