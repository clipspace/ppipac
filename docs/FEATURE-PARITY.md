# Beeper feature parity and beta checklist

Status: `beta` branch snapshot, refreshed 2026-12-23 (`a2a4670`). This document
tracks **source/bridge parity and honest API limits**; the per-client matrix
(mobile/web/desktop) is in [CLIENT-PARITY.md](CLIENT-PARITY.md). The checklist
in section 3 is the original 2026-12-06 planning snapshot — current shipped
status is in [DONE.md](../DONE.md). Re-check evidence paths before changing a
status.

Read this with [BETA-CONTRACT.md](BETA-CONTRACT.md), [SECURITY.md](SECURITY.md),
[DESIGN.md](DESIGN.md), fully updated per-client matrix
[CLIENT-PARITY.md](CLIENT-PARITY.md), and [README.md](../README.md).

## One-screen summary

- The beta contract names eight sources: WhatsApp (Baileys/mock), Telegram,
  Discord, Slack and Matrix in `services/bridge-chat`, Instagram and Facebook in
  `services/bridge-meta`, plus **SMS** as a server-owned text-only Android phone
  gateway (`apps/server/src/sms.rs`, `apps/mobile/modules/sms`, `0741e85`,
  `94ae948`). The first seven have bridge paths; SMS needs a paired Android
  phone (new APK) and has no bridge account.
- The Rust server exposes `/sources`, `/accounts` CRUD, start/stop/logout,
  `login/start|verify`, polls, threads, message/contact search, directory
  search + direct chat start, per-chat notification levels and the SMS gateway.
  Web, mobile and desktop clients drive that API.
- The differentiators hold across every source: **deleted-message retention
  with owner reveal**, **view-once archive with reveal**, **encryption at
  rest**, and **self-hosted operation with no telemetry**.
- The biggest remaining gaps are **Facebook user sessions** (no vetted client),
  **Instagram realtime** (DMs are polled), native Meta webhooks (need public
  IPv4), restore/import for backups, transcription, full WhatsApp protocol calls
  and E2E (ppipac is encrypted at rest, not end to end). Web/desktop parity for
  recent mobile-first chat features is tracked in CLIENT-PARITY §3.
- Most `user` modes are covered by tests with fakes and some live paths; treat
  them as implemented, not universally proven.
- The biggest honesty risks are calling at-rest encryption "end-to-end",
  showing native poll/call/view-once affordances a network does not expose, and
  marking a planned bridge as connected.

## Status vocabulary

A row may be `Supported` only when a user can complete the action end to end in
this tree: bridge path plus server API plus client path, with the relevant tests.
Adapter code alone is `Partial` at best.

| Status | Meaning |
| --- | --- |
| **Supported** | End-to-end in this tree. Tests or a documented manual path exist. |
| **Partial** | Some code or API support exists, but a required layer, real-device check, or capability is missing. The limit is documented. |
| **Planned** | Contract/models/components exist, or the design is agreed, but there is no runnable path. |
| **Blocked** | Impossible through the official API/protocol, or requires an out-of-scope component or policy approval. |

In the compact matrix below: `S` = Supported, `P` = Partial, `○` = Planned,
`B` = Blocked. A `P` is not a promise that the feature works today.

---

## 1. Beeper feature inventory

Beeper is a moving product. This is the **Beeper-class baseline** users compare a
universal inbox against, not a live audit of Beeper's current SKU. The point is
to name the expectations so ppipac can answer each one honestly.

| Category | What a Beeper-class client is expected to do | Why it matters for ppipac |
| --- | --- | --- |
| **Inbox** | One timeline for every account; source rail/filter; account switcher; unread counts; pin, mute, archive; labels/folders; chat-list search; keyboard navigation; "message requests" for unknown senders. | The inbox is the product. A unified list is only honest if each row names its source and account, and if the connect/error state is visible. |
| **Messaging** | Text; edits; delete for me / delete for everyone; replies/quotes; reactions; mentions; forwarding; stickers/GIFs; read receipts; typing; presence; groups and DMs; message info; contact sync. | This is the minimum table stakes. Each action must be gated by the source's capability flags, not rendered and then failed. |
| **Media** | Images, video, audio, documents; albums/galleries; thumbnails; captions; upload/download progress; playback; retry; size limits. | Media is where bridge limits and at-rest encryption meet. Thumbnails, retention, and view-once need explicit policy. |
| **Voice** | Record and send voice notes; waveform; seek; playback speed; duration; receive and play; optional transcription. | Voice is expected in every consumer messenger. Audio files are not the same as a recorded voice note. |
| **View-once / ephemeral** | One-time photo/video/voice; disappearing messages; timers; clear warnings; archive/reveal policy where the product allows it. | View-once is a client convention, not DRM. ppipac's archive/reveal is the differentiator, but screenshots remain possible. |
| **Polls** | Create a poll; 2–10 options; multiple choice; anonymous or named; expiry; vote; close; totals; who voted where the API allows. | Native polls are not universal. Local poll cards are the fallback; bot voting is usually impossible. |
| **Threads** | Threaded replies; thread pane; reply count; follow/unread; jump to parent. | Only Discord, Slack, and Matrix have thread-shaped APIs. Do not invent threads on WhatsApp, Telegram, or Meta. |
| **Search / archive** | Full-text message search; filters by source, chat, sender, date, media; jump to message; archive; export. | Search is the hardest feature to do honestly with encrypted fields. Export is the proof of local ownership. |
| **Notifications** | Web/desktop/mobile push; unread badges; per-chat mute; mention-only; quiet hours; no message content in push payloads. | A self-hosted inbox without notifications is a dashboard, not a messenger. Push must not leak content or require a cloud account. |
| **Multi-device** | Web, desktop, and mobile on the same account; session management; read-state sync; key/device sync; revoke a device. | Multiple clients on one server is not the same as multi-device E2E. Say which one is being shipped. |
| **Bridges** | QR/token pairing; official and unofficial bridges; reconnect/backoff; per-account status; multiple accounts per source; source-specific limits; revocable credentials. | The bridge is the trust boundary. It sees plaintext while active, so its status and credential handling are product features. |
| **Security / backup** | Encryption at rest; E2E where the source provides it; local-first storage; backup/restore; key hierarchy; no telemetry; audit of reveals and destructive actions. | ppipac encrypts at rest, not end to end. Backup is ciphertext; losing the PIN loses the data. That must be visible, not buried. |

### What users will compare first

1. Can I connect all my accounts without a cloud account?
2. Does the inbox tell me which source and account a chat belongs to?
3. Can I reply, react, edit, delete, and send media without the app lying about support?
4. Can I find an old message and take my data out?
5. Do notifications work on my phone without leaking message text?
6. What happens to deleted and view-once content?
7. Who can read my messages while the server is running?

The beta checklist in section 3 is ordered around those questions, not around a
feature-count race.

---

## 2. Beta source matrix

### 2.1 Bridge readiness

| Source | Code today | Can a user connect today? | Status | Main blocker |
| --- | --- | --- | --- | --- |
| **WhatsApp** | `services/whatsapp-bridge` (Fastify + Baileys 7), mock adapter, QR, text/media, edit/delete/reaction/receipt/typing/presence, polls, calls fallback, mute modes, directory search, view-once ingest. | Yes with QR pairing on the live beta deployment; mock bridge for tests; new device checks stay in TODO. | **Supported** (device QA items open) | Real Baileys pairing/media quirks; unofficial client ban risk. |
| **Telegram** | `services/bridge-chat/src/adapters/telegram.ts` (Bot API) and `telegram-user.ts` (MTProto, code + 2FA), directory/mute routes. | Yes: a bot token, or your own account with an `api_id`/`api_hash` and the in-app code step. | **Supported** (bot; user mode unit-tested only) | User mode needs your own API credentials and carries an unofficial-client ban risk. |
| **Discord** | `services/bridge-chat/src/adapters/discord.ts`: gateway loop, native poll normalization, thread-channel mapping, bot and user-token auth, directory/mute routes. | Yes: a bot token, or your own user token as `mode: "user"`. | **Supported** (bot; user mode unit-tested only) | Self-botting violates Discord's terms and can end in a ban. |
| **Slack** | `services/bridge-chat/src/adapters/slack.ts`: Socket Mode, Block Kit local polls, thread timestamps, bot and `xoxc-` + `d` cookie auth, directory/mute routes. | Yes: a bot/user token, or your own `xoxc-` token and `d` cookie. | **Supported** (bot; user mode unit-tested only) | No native poll API; no typing indicator; user tokens break when Slack rotates them. |
| **Matrix** | `services/bridge-chat/src/adapters/matrix.ts`: `m.login.password` (or access token), sync loop, media, threads, direct-room dedupe and mute routes. | Yes: homeserver URL plus password or token. | **Supported** (password login; E2E rooms are not decrypted) | The bridge sees plaintext, so it cannot claim Matrix E2E. |
| **Instagram** | `services/bridge-meta` with a Graph adapter for professional accounts, plus `instagram-user/` (private mobile API, interactive 2FA, polled DMs): media/voice send, replies/quotes, reactions, read state, mute, DM poll read/vote (create unsupported), composite group avatars, feed/reels and like/save. | Yes for personal accounts (`mode: "user"`, username/password); Graph mode needs a Meta app and app review. | **Supported** (user mode, with ban-risk caveat) | Private API is unofficial; no realtime/edits/typing; creating native IG polls is unsupported; Graph needs public IPv4 webhook. |
| **Facebook** | `services/bridge-meta` Page adapter and webhook ingress. No password/user-session client: the maintained forks relay the password to a third party. | Only with an official Page token. | **Partial** (bot only) | Meta app, Page token, app review, webhook verification, public IPv4; no vetted user-session client. |
| **SMS** | `apps/server/src/sms.rs` gateway (device tokens, command queue/lease, inbound batches) + Android native module `apps/mobile/modules/sms`; no bridge service. | Pair an Android phone in the mobile app (new APK); web/desktop see the text-only source and can send text through the generic composer. | **Supported** (mobile gateway; new 0.7.0 APK published; device check pending) | Text only — no MMS, RCS, attachments, reactions or polls; import/permissions are Android-specific. |

### 2.2 Source parity snapshot (2026-12-23)

`S` supported, `P` partial / API-limited, `B` blocked, `n/a` not applicable.
This replaces the older 0.3.x matrix; per-client differences are in
[CLIENT-PARITY.md](CLIENT-PARITY.md).

| Source | Messaging / media | Reactions / replies | Polls | Voice | View-once | Threads | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **WhatsApp** | S | S | S | S | S | B | Native polls vote/close gating, voter names, mute modes, @all, directory search, call fallback rows. |
| **Telegram** | S / P | P | P | P | B | B | Bot mode; user mode MTProto. Bot cannot vote as a human. |
| **Discord** | S / P | S | P | P | B | P | Native poll read/create; bot cannot vote; threads mapped. |
| **Slack** | S / P | P | P | P | B | P | Local Block Kit polls only; no typing indicator. |
| **Matrix** | S / P | P | P | P | B | P | Password/token; native polls MSC3381; E2E rooms not decrypted. |
| **Instagram** | S | S | P | P | B | B | User mode: media/voice, reactions, replies/quotes, read state, mute, DM poll read/vote (create unsupported), feed/reels. Graph mode is narrower. |
| **Facebook** | P | P | P | P | B | B | Page API only; no vetted user session. |
| **SMS** | S (text only) | B | B | B | B | B | Android phone gateway; no MMS/RCS/media/reactions/polls. |

### 2.3 Honest API limits

These are not backlog excuses. They are product constraints that the UI and
docs must show.

#### WhatsApp

- The bridge is an **unofficial Baileys linked device**. Account bans are
  possible. Do not recommend a primary number without that warning.
- **Full protocol calls are not supported by the Baileys linked-device bridge.**
  The shipped call surface is the quick fallback: a `wa.me`/`tel:` Call action
  plus call rows/notifications from call events (`7157e90`, `4073b37`). Real
  `baileys-voip` calls await a decision.
- History sync is whatever the phone/linked device exposes. Do not promise a
  complete archive of every message ever sent.
- Native polls work end to end with capability gating; anonymous poll voters are
  kept/named, and a WhatsApp native poll may report `counts_partial` when votes
  from offline periods are unrecoverable.
- View-once is a client convention. The archive/reveal is a ppipac policy, not
  proof that the sender's intent can be enforced.
- LID-only DM sends can still fall back to a phone-number lookup and fail when
  only a LID is exposed; see TODO.md.

#### Telegram

- A bot only sees chats it has been added to, and cannot read messages from other
  bots. It cannot read secret chats.
- Bot API has no read receipts or presence. Do not show "read" or "online" for
  Telegram.
- A bot can create polls and receive vote updates, but it cannot vote as a human.
- Forum topics are not threads. Mapping `message_thread_id` is useful for
  routing but is not a thread pane.
- Media and message history are bounded by Bot API access and bot membership.

#### Discord

- The bot needs the message-content intent and only sees channels it has been
  invited to. Do not imply it can read a whole server by default.
- Discord exposes read state/ack, not per-user read receipts. Do not render
  per-person read ticks.
- Bots cannot vote in native polls and cannot close a poll early; duration
  controls closure.
- "Voice" is audio attachments. Discord voice channels/calls are not part of the
  beta bridge.
- Threads are channel-shaped; the adapter maps them, but the server/UI path is
  missing.

#### Slack

- The app only sees channels it joins and only has the scopes it was granted.
- Slack has no native poll message API for bots. Block Kit local polls are
  ppipac-owned; votes arrive through interactions, not a Slack poll object.
- Slack bots cannot show a typing indicator, and Slack has no sticker message
  type. Hide those affordances.
- Read receipts are limited; do not promise per-user read state.
- Socket Mode needs an app-level token in addition to the bot token.

#### Matrix

- A homeserver access token is required. The bridge account's visible rooms are
  the inbox.
- E2E rooms (Megolm) need a crypto implementation. Without it, the bridge cannot
  read encrypted rooms; with it, the bridge sees plaintext while active. Either
  way, do not call the result E2E from the user's perspective.
- MSC3381 polls and MSC3440 threads are not universally supported by
  homeservers; degrade to local polls/plain replies.
- Media goes through the homeserver and may have room-specific limits.

#### Instagram and Facebook

- A Meta app, a professional Instagram account or Facebook Page, permissions,
  and app review are required for production. This is a policy gate, not a code
  toggle.
- Instagram `user` mode signs in as the person (`instagram-private-api`), which
  is how Beeper does it. It needs no webhook (DMs are polled) but is unofficial,
  has no realtime, edits or typing, and can trigger a checkpoint/ban. It supports
  media/voice send, reactions, quote replies, read state, per-chat mute, DM poll
  read/vote (creating a native poll is unsupported), composite group avatars and
  feed/reels. Facebook has no vetted equivalent in this build: the popular
  password-login forks upload the password to a third-party server, so ppipac
  does not offer one.
- The official Graph APIs do not expose native DM/story polls; Graph-mode local
  polls are ppipac-owned. A story poll is a separate Stories surface, not a DM
  poll.
- No threads or message edits; reactions/replies/deletes/attachments are
  capability-gated and partial on Graph, stronger on Instagram user mode. Do not
  render actions a source does not advertise.
- Meta's 24-hour messaging window and message-tag rules apply. A delayed reply
  may be rejected by the platform; show the error, do not fake delivery.
- Rate limits and webhook verification apply. The bridge must verify signatures
  with the app secret.

#### Cross-cutting

- **Encryption is at rest, not end-to-end.** The bridge and the server can read
  plaintext while the vault is unlocked. `SECURITY.md` is explicit; the UI must
  be too.
- **Bot voting is not human voting.** Bots cannot vote on native polls. Where
  the paired account can vote (WhatsApp, Instagram user mode) the client sends
  the account's ballot; the UI gates this by capability. Local polls are counted
  by ppipac.
- **Local polls are local.** On a network without a poll API, the bridge can post
  a readable summary, but remote participants cannot vote through ppipac. Do not
  imply that they can unless a text-reply parser is implemented and documented.
- **Search over encrypted text is not free.** Search runs server-side while the
  vault is unlocked and stores no plaintext index on disk; a locked vault must
  not silently return decrypted results. Client-side search remains the fallback
  for loaded/local data.

### 2.4 Sources not in the beta

These are not rows in the matrix because there is no beta bridge. SMS is now
in the beta as the server-owned Android phone gateway (section 2.1). Listing
these prevents contributors from assuming "eight sources" means "all networks".

| Source | Requirement | Blocker / status |
| --- | --- | --- |
| **iMessage** | Apple ID, an Apple device or a macOS host, and a bridge that speaks Apple's private protocol (or a Mac relay). | No public API. Requires Apple hardware and carries ToS/ban/legal risk. **Blocked** for a portable Linux server; possible later as a macOS sidecar. |
| **RCS / Google Messages** | Google Messages or carrier RCS APIs; device pairing. | No public self-hosted RCS API. **Blocked** for the beta. |
| **Signal** | A phone number, `signal-cli` or a linked-device bridge, and registration/rate-limit handling. | Unofficial sidecar; number registration and rate limits are real. **Planned**, not beta. The bridge would see plaintext while active. |
| **X / Twitter DMs** | X API access at a paid tier, OAuth, DM endpoints. | No free/self-hosted path; API pricing and access rules. **Blocked** for the default beta. |
| **LinkedIn** | Partner-only messaging API. | No public messaging API; scraping violates ToS. **Blocked.** |

If a source is not in this table and not in the beta contract, it is not
supported. Do not add a logo to the source rail to test demand.

### 2.5 Server-local ppipac rooms

Server-local rooms are not bridges and are not in the source matrix above. The
shared **ppipac lobby** is implemented: it has no bridge account, messages are
copied into each account's own encrypted storage, and copies for locked vaults
wait in a bounded in-memory queue. Attachments, polls, reactions, replies,
edits, deletes, read receipts and typing do **not** fan out between accounts, so
the `local` capability matrix is text-only. See
[LOCAL-MESSAGING.md](LOCAL-MESSAGING.md) for the wire shape, the 500-entry hold
limit, restart behavior, and the 1:1 DM sketch.

---

## 3. Beta checklist — historical 2026-12-06 planning snapshot

> **Status note (2026-12-23):** this checklist is kept as the original planning
> record. Many items have since shipped (sources/accounts API, bridges, polls,
> search, view-once reveal, backup export, voice notes, SMS); check
> [DONE.md](../DONE.md) and [CLIENT-PARITY.md](CLIENT-PARITY.md) for current
> status and unfinished remainders in [TODO.md](../TODO.md) before using a
> checkbox here as a to-do.

The goal is not to out-feature Beeper on every network. It is to win on promises
a cloud inbox cannot make without qualification: **local ownership, retained
history with explicit reveal, no telemetry, and exportable data.** Voice, polls,
and search are parity work that makes those promises usable.

### P0.0 — Beta plumbing (blocks every parity claim)

- [ ] Implement `GET /api/v1/sources` from `Source::metadata`, including
      capabilities, credential fields (no secrets), and docs URLs.
- [ ] Implement `/api/v1/accounts` create/list/update/delete/start/stop/logout.
      Credentials encrypted at rest, never returned, revocable.
- [ ] Route by source: WhatsApp to `BRIDGE_URL`, chat sources to
      `BRIDGE_CHAT_URL`, Meta sources to `BRIDGE_META_URL`. Add health checks and
      per-account status.
- [ ] Add `services/bridge-chat/src/index.ts` and a Fastify server that registers
      Telegram, Discord, Slack, and Matrix sessions behind `x-bridge-token`.
- [ ] Add the Matrix adapter (`/sync`, rooms, media, reactions, edits, deletes,
      threads, polls) or explicitly remove Matrix from the beta source list.
- [ ] Add the Meta bridge: Graph send/receive, webhook verification, media,
      Page/professional-account mapping, 24-hour-window errors.
- [ ] Extend the bridge event envelope with `source` and `account_id`; handle
      per-account `connection`, `account.updated`, `poll`, and `poll_update`.
      Keep `qr` WhatsApp-only.
- [ ] Add poll storage/API/WS: create, get, vote, close, totals, expiry,
      duplicate-vote handling.
- [ ] Add thread query (`?thread_id=`) and thread-aware message DTOs.
- [ ] Add reaction write endpoints, or keep reactions visibly read-only.
- [ ] Add `source`/`account_id` to `@ppipac/contracts` and OpenAPI. The current
      hand-maintained `source` union is still WhatsApp/local only.
- [ ] Wire the existing but unimported web components (`poll-card.tsx`,
      `poll-composer.tsx`, `reaction-picker.tsx`, `source-badge.tsx`,
      `connection-state.tsx`) into the workspace, or delete them.
- [ ] Add source rail/account switcher, connect forms, capability gating, and
      honest per-account error states.
- [ ] Add one mock adapter per source and an end-to-end test that proves
      connect → receive → send → capability-gated action → disconnect.
- [ ] Real-device WhatsApp pairing/media QA. The mock bridge is not enough for a
      beta claim.

### P0.1 — Retained deleted messages + reveal

Already implemented for WhatsApp: soft delete, hidden by default, owner reveal,
encrypted retention. Finish the trust story.

- [x] Retain deleted text/media in storage; hide content on list/sync unless
      explicitly revealed.
- [x] Provide `POST /api/v1/messages/:id/reveal` and return the archived copy to
      the owner.
- [ ] Add a reveal audit record (who, when, message id) as required by the
      SECURITY TODO. Do not call `raw_metadata` an audit log.
- [ ] Add reveal parity in web, desktop, and mobile, including media.
- [ ] Make "delete for me" vs "delete for everyone" consequences explicit. A
      copy stays encrypted on the server either way.
- [ ] Ensure bootstrap/sync never leaks deleted content without an explicit
      reveal. Add a regression test for each client path.
- [ ] Define retention scope per source: remote delete, local delete, and
      view-once + delete combinations.
- [ ] Do not call this "secure deletion". It is retention plus controlled
      reveal. A purge action, if added, is explicit and destructive.

### P0.2 — View-once archive (best effort, honestly labeled)

- [x] Download and archive view-once media on receipt, before acknowledging.
- [x] First view succeeds, second returns `410`, owner reveal restores access.
- [ ] Apply the archive only to sources that advertise view-once. Do not fake it
      on Telegram, Discord, Slack, Matrix, Instagram, or Facebook.
- [ ] UI copy: "Screenshots and screen recording cannot be prevented." No
      "secure view" or DRM language.
- [ ] Decide the thumbnail policy for view-once media. A plaintext thumbnail
      would defeat the feature.
- [ ] Cover view-once voice/audio, not just image/video.
- [ ] Test unauthorized download, lock state, delete + reveal, and sync after
      consumption.
- [ ] Cross-client parity: web, desktop, mobile.

### P0.3 — Self-hosted, no telemetry (prove it)

- [ ] Audit web, mobile, and desktop for analytics, tracking pixels, third-party
      fonts/scripts, and hidden external requests.
- [ ] Add a network-egress test: a local instance works with egress blocked
      except configured bridge/server endpoints.
- [ ] Keep fonts and assets self-hosted. No cloud account, no remote font CDN.
- [ ] Make update checks opt-in and documented; default to no outbound check.
- [ ] Publish a "what each network sees" page: WhatsApp/Meta/Telegram/Discord/
      Slack/Matrix metadata, plus the bridge-plaintext boundary.
- [ ] Verify logs redact tokens, credentials, message text, and WebSocket query
      tokens.
- [ ] Document backup as ciphertext backup; losing the PIN loses the data.

### P1.1 — Local polls (ppipac-owned, no fake native polls)

- [ ] Store poll state and votes in the user's encrypted database; derive totals
      from ballots, never trust client totals.
- [ ] API: create, get, vote, close, expiry, multiple choice, anonymous/named.
- [ ] WS: `poll.updated`; keep the message’s `poll` object current.
- [ ] UI: poll card and composer, capability-gated. Show "Local poll" and why.
- [ ] Bridge: on a source without a poll API, post a readable summary. Do not
      render a native poll affordance.
- [ ] Native polls where the API allows: Telegram, Discord, WhatsApp, Matrix.
      Read votes where possible; never let the bot vote as a human.
- [ ] Define remote participation. Today remote users cannot vote through
      ppipac; they only see a summary. A text-reply parser is a separate feature.
- [ ] Tests: duplicate vote, multiple choice, anonymous, expiry, close, encrypted
      storage, and a source with no native poll API.

### P1.2 — Search (client-side first)

- [ ] Full-text search over the decrypted local cache: IndexedDB on web, SQLite
      on desktop/mobile.
- [ ] Filters: source, account, chat, sender, date, media kind, deleted/revealed.
- [ ] Jump to message, highlight the match, preserve scroll context.
- [ ] Global search UI, not only the chat-list filter.
- [ ] Server-side search only while unlocked, or keep it client-side. No
      persistent plaintext index; document the tradeoff.
- [ ] Deleted content is hidden by default; search must not reveal it without an
      explicit reveal.
- [ ] Locked state: honest "unlock to search" or no results. Do not silently
      search ciphertext.
- [ ] Performance test at 100k messages per chat and 5k chats.

### P1.3 — Export (proof of ownership)

- [ ] Export one chat, one account, or all accounts as JSON + media with a
      versioned schema.
- [ ] Include source/account metadata, timestamps, edits, reactions, and poll
      state. Deleted/view-once content only with an explicit opt-in.
- [ ] Optional encrypted export; stream to disk; no plaintext temp files.
- [ ] Include checksums and a restore/read-only viewer plan.
- [ ] CLI and UI; show progress and failure clearly.
- [ ] Test encrypted accounts, lock during export, large exports, and media
      integrity.
- [ ] Document what is not exportable because the bridge never received it.

### P1.4 — Voice waveform and playback

- [ ] Recorder on web (MediaRecorder), mobile (Expo audio), and desktop.
      Permission, duration, cancel, send.
- [ ] Waveform peaks generated on the client and stored with the message (or
      derived on demand without a plaintext leak).
- [ ] Seek, play/pause, playback speed, duration, download.
- [ ] Receive waveform for incoming voice notes; fall back to a normal audio
      player when the source only sends an audio file.
- [ ] Accessibility: keyboard control, screen-reader labels, no autoplay.
- [ ] Do not call an uploaded audio file a "voice note" unless it was recorded
      and is rendered as one.

### P2.1 — Transcription (opt-in, local by default)

- [ ] Per-message or per-account opt-in. No automatic upload to a cloud service.
- [ ] Prefer a local `whisper.cpp` sidecar or on-device model; document resource
      use and failure modes.
- [ ] Store transcripts encrypted; tie retention to the message. Deleted or
      view-once transcripts follow the same reveal policy.
- [ ] Label machine transcription, language, and confidence. Allow edit/delete.
- [ ] Queue and rate-limit; do not block message delivery on transcription.
- [ ] Tests: no network egress, encrypted storage, delete/reveal, long audio.
- [ ] Do not claim accuracy or "AI-powered" as a differentiator until measured.

### Definition of done for a status change

- [ ] The bridge path, server route, and at least one client path work end to
      end.
- [ ] A test covers the happy path and the honest failure/limit state.
- [ ] `docs/BETA-CONTRACT.md`, `docs/API.md`, `docs/SECURITY.md`, and this file
      agree.
- [ ] No secret appears in logs, API responses, or error text.
- [ ] A capability the source does not have is hidden, not disabled with a
      confusing error.
- [ ] A mock adapter exists for CI, and a real-credential check exists where
      possible.

---

## 4. What we will not fake

| Never claim | Say or do instead |
| --- | --- |
| "End-to-end encrypted" | "Encrypted at rest. The server/bridge can read while unlocked." Link to `SECURITY.md`. |
| View-once cannot be copied | "Best effort. Screenshots and screen recording cannot be prevented." Archive and reveal are explicit. |
| WhatsApp calls | Only the quick fallback (Call button deep-link + call events/rows). No protocol audio calls; Baileys is a linked device, not a call client. |
| Native polls on Instagram/Facebook/Slack | Instagram user mode can read/vote in native DM polls but cannot create them; Graph/Facebook/Slack use local or readable cards. Never draw a poll affordance the source does not support. |
| The bot voted for you | "Open the app to vote." Bots cannot vote; only a paired user account where supported (WhatsApp, Instagram user mode) can cast a ballot. |
| A bridge is connected when it is not | Show the real status, last error, and a mock label when mock mode is on. |
| Read receipts / typing / presence the API does not expose | Hide the affordance or show "not available on this source". |
| Search over locked encrypted content | Client-side search after unlock, or an honest locked state. No hidden plaintext index. |
| Multi-device E2E | "Same server, one session per device." Device key sync is future work. |
| Secure deletion / shredding | "Retained by design; reveal requires owner action." A purge action must be explicit and destructive. |
| Backup will recover a lost PIN | "Losing the PIN loses the data. Back up ciphertext, not plaintext." |
| Complete history sync | "Whatever the bridge can sync from the network." |
| Local poll votes from remote contacts | "Remote participants see a summary; only ppipac users can vote." Until a text-reply parser exists. |
| Transcription is automatic/accurate | "Opt-in local transcription, machine-generated, may be wrong." |
| iMessage/Signal/X/LinkedIn are supported | Keep them out of the source rail until a real bridge exists. SMS is supported only through the paired Android phone gateway (text only). |
| "All features on all networks" | The capability matrix is the promise. The UI shows only advertised actions. |

---

## 5. Open decisions before beta

1. **Local poll identity.** Is a voter a ppipac user, a bridge account, or a
   remote participant? How are anonymous polls stored without leaking a ballot?
2. **Search architecture.** Client-side only, or server-side while unlocked? If
   server-side, where does the plaintext index live and how is it purged?
3. **Export format and encryption.** JSON + media is the baseline; is an
   encrypted archive required for beta? What is the restore story?
4. **Retention scope.** Does deleted-message retention apply to every source, or
   only WhatsApp first? What does "delete for everyone" mean when the network
   does not support revoke?
5. **Voice transcription.** Local model, sidecar, or no transcription in beta?
   Who pays the CPU/RAM cost on a small self-hosted box?
6. **Meta and Matrix gates.** Is app review owned by the operator or by the
   project? Is Matrix E2E a beta requirement or explicitly out of scope?
7. **Multi-device.** Is the beta one server with many clients, or true device
   pairing with key sync? Do not use the same word for both.

## 6. Evidence map

Use these paths when updating a row. The list is intentionally short; the docs
are the source of truth for contracts, the code is the source of truth for
status.

| Area | Evidence |
| --- | --- |
| Source/capability/poll/thread models | `apps/server/src/models/mod.rs` |
| Public routes and bridge event handling | `apps/server/src/api/mod.rs` |
| At-rest encryption, retention, view-once, threat model | `docs/SECURITY.md` |
| Beta contract and source matrix | `docs/BETA-CONTRACT.md` |
| WhatsApp bridge, view-once, edit/delete/reaction | `services/whatsapp-bridge/src/` |
| Chat adapters (Telegram/Discord/Slack) | `services/bridge-chat/src/adapters/` |
| Meta scaffold | `services/bridge-meta/src/` |
| Web client source/poll/capability code | `apps/web/lib/beta.ts`, `apps/web/lib/capabilities.ts`, `apps/web/lib/sources.ts`, `apps/web/lib/api.ts` |
| Web poll cards/composer (not yet imported) | `apps/web/components/poll-card.tsx`, `apps/web/components/poll-composer.tsx` |
| Mobile source metadata and limits | `apps/mobile/lib/beta.ts` |
| Desktop client | `apps/desktop/` |

If a status here disagrees with the code, the code wins; fix this document in the
same PR that changes the behavior.
