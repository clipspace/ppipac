# Beeper-class feature inventory

#Co-created by ai DeepSeek V4.1 Flash 1017

Reference for the 0.4.1 settings/toggle release: what a Beeper-class client is expected to do, what ppipac's tree actually does today, and which preference key could gate the difference.

Status: `beta` branch snapshot, 2026-12-06. Verified against the code in the working tree, not against the older claims in [FEATURE-PARITY.md](FEATURE-PARITY.md) section 2.2 (that matrix is a 0.3.x snapshot). The preference work (`apps/server/src/prefs.rs`, `packages/contracts`, the web and mobile settings panels) is uncommitted work in progress, so re-check those files before relying on the "Supported" rows in the settings section.

## How to read this

Status words mean the same as in [FEATURE-PARITY.md](FEATURE-PARITY.md):

- **Supported** — bridge path, server route and at least one client path exist end to end.
- **Partial** — code exists, but a layer, a client, a real-device check or a capability is missing. The gap is named in the cell.
- **Planned** — the design is agreed or a model exists, but there is no runnable path.
- **Blocked** — impossible through the official API/protocol, or out of scope by policy.

A row is **Supported** only if bridge + server + client all exist. Adapter code alone is Partial at best. "All clients" means web, mobile and desktop. Cells stay short on purpose; the evidence column names the files to re-check.

## 1. Inventory

### Inbox & organisation

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Unified timeline | All accounts in one chat list | One list, source badge per row, source/account filters | Supported | `apps/server/src/api/mod.rs` (list_chats), `apps/web/components/chat-list.tsx`, `apps/mobile/app/(app)/index.tsx`, `apps/desktop/crates/app/src/app/view.rs` | no (core surface) |
| Source rail / filter | Filter by network | Web source chips, mobile filters, desktop filter | Supported | `apps/web/components/chat-list.tsx`, `apps/mobile/app/(app)/index.tsx` | no |
| Account switcher | Pick an account inside a source | Web account select, mobile accounts screen | Supported | `apps/web/components/chat-list.tsx`, `apps/mobile/app/(app)/accounts.tsx` | no |
| Unread counts | Per-chat badges, total count | Server `unread_count`, badges in all clients | Supported | `apps/server/src/models/mod.rs` (Chat), `apps/mobile/components/chat-row.tsx` | no |
| Pin chat | Pin to top of list | Web PATCHes the server; mobile and desktop pin in local storage only | Partial | `apps/server/src/api/mod.rs` (patch_chat), `apps/web/components/details-drawer.tsx`, `apps/mobile/lib/local-prefs.ts`, `apps/desktop/crates/core/src/cache.rs` | no (per-chat state) |
| Mute chat | Mute notifications per chat | Web PATCHes the server; mobile displays the state; desktop stores it locally | Partial | `apps/web/components/details-drawer.tsx`, `apps/mobile/components/chat-row.tsx`, `apps/desktop/crates/app/src/app/mod.rs` | no (per-chat state) |
| Archive chat | Hide from inbox | Web PATCH + archived filter; mobile filter only; desktop local cache | Partial | `apps/server/src/storage/mod.rs` (update_chat_meta), `apps/web/components/details-drawer.tsx`, `apps/mobile/app/(app)/index.tsx` | no (per-chat state) |
| Labels / folders | Labels, folders, smart views | Labels are a server field and a rule action; web shows them read-only, mobile edits them locally, no folder UI | Partial | `apps/server/src/models/mod.rs` (labels), `apps/server/src/rules/mod.rs`, `apps/web/components/details-drawer.tsx`, `apps/mobile/lib/local-prefs.ts` | no (labels are data) |
| Chat-list search | Search chats | Client-side filter over titles, snippets, source and account names | Supported | `apps/web/components/chat-list.tsx`, `apps/mobile/app/(app)/index.tsx` | no |
| Keyboard navigation | j/k, shortcuts | Cmd/Ctrl-K palette only, no list navigation | Partial | `apps/web/components/command-palette.tsx` | no |
| Message requests | Unknown-sender quarantine | No request list, filter or accept action | Planned | none in `apps/server/src/api/mod.rs` or clients | no (needs product design) |
| Saved / starred | Starred messages view | Server star route; saved pages on web, mobile, desktop | Supported | `apps/server/src/api/mod.rs` (star_message, list_saved_messages), `apps/web/app/app/saved`, `apps/mobile/app/(app)/saved.tsx` | no |
| Snooze | Hide a chat until later | Server snooze route; web and mobile | Supported | `apps/server/src/api/mod.rs` (snooze_chat), `apps/web/components/details-drawer.tsx`, `apps/mobile/app/(app)/index.tsx` | no |
| Drafts | Per-chat draft | Server `draft` field on web/mobile; desktop keeps a local draft | Supported | `apps/server/src/models/mod.rs` (Chat.draft), `apps/web/components/workspace.tsx`, `apps/desktop/crates/core/src/cache.rs` | no |

### Sending (text, reply, edit, delete, forward, mentions, reactions, stickers/GIF)

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Text | Send and receive text | All seven sources, all three clients | Supported | `apps/server/src/api/mod.rs` (send_message), `services/*/src/adapters` | no |
| Reply / quote | Quote a message | `reply_to`; web hover, mobile swipe, desktop action | Supported | `apps/server/src/api/mod.rs`, `apps/web/components/message-item.tsx`, `apps/mobile/components/message-actions-sheet.tsx` | no |
| Edit | Edit your own message | PATCH route, bridge edit where capability allows; not on Meta | Supported | `apps/server/src/api/mod.rs` (edit_message), `services/bridge-chat/src/adapters` | no |
| Delete for me / everyone | Two delete scopes | `?for_everyone=1`, capability-gated; content retained either way | Supported | `apps/server/src/api/mod.rs` (delete_message), `apps/web/components/message-item.tsx` | no (policy is `archive.keep_deleted`) |
| Forward | Forward to another chat | Server route and a rules action exist; no per-message forward UI in any client | Partial | `apps/server/src/api/mod.rs` (forward_message), `apps/server/src/rules/mod.rs` | no (action, not a preference) |
| Mentions | @-autocomplete, highlight, mention inbox | Capability is advertised but no picker, parsing or highlight in any client | Partial | `apps/web/lib/capabilities.ts`, no mention code in `apps/web/components/composer.tsx` or mobile composer | no (missing feature) |
| Reactions | Add/remove, counts, who reacted | Write route plus picker in web, mobile, desktop; Instagram user mode is receive-only | Supported | `apps/server/src/api/mod.rs` (react_message), `apps/web/components/reaction-picker.tsx`, `services/bridge-meta/src/instagram-user/session.ts` | no |
| Stickers | Sticker packs and send | Upload an image as `kind: sticker`; no packs, no browsing | Partial | `apps/web/components/composer.tsx`, `apps/mobile/components/composer.tsx` | no |
| GIFs | GIF search / send | No provider integration (Tenor/Giphy) anywhere; a GIF is just an uploaded image | Planned | no provider client in `apps/web` or `apps/mobile` | no (would add egress) |
| Scheduled send | Queue for later | Server scheduler, web and mobile pickers; desktop has none | Supported | `apps/server/src/scheduler.rs`, `apps/web/components/schedule-menu.tsx`, `apps/mobile/components/schedule-sheet.tsx` | yes (`messaging.scheduler`) |
| Reminders | Remind me about a message | Server routes, web and mobile sheets; desktop has none | Supported | `apps/server/src/api/mod.rs` (create_message_reminder), `apps/web/components/message-item.tsx` | no |
| Delivery info | Sent/read detail per message | `status` (pending/sent/failed) only; no per-recipient read list | Partial | `apps/server/src/models/mod.rs` (DeliveryStatus) | no |
| Group management | Create group, add/remove members | No create-group route; Instagram group details are read-only | Planned | `services/bridge-meta/src/instagram-user/session.ts` says group edits are not implemented | no |
| Direct ppipac rooms | 1:1 chat with another account on the same hub | `POST /chats/direct` by username, stable room id, two-sided fan-out; web form, mobile sheet and a desktop toolbar field. Text, read receipts, edits, delete-for-everyone and reactions are mirrored into the other account's own copy; media, replies and polls stay rejected (`409 unsupported_capability`). Actions made while the peer vault is locked queue for unlock | Partial | `apps/server/src/local.rs`, `apps/server/src/api/mod.rs` (`open_direct_chat`, `read_chat`, `edit_message`, `delete_message`, `react_message`), `apps/web/components/chat-list.tsx`, `apps/mobile/components/direct-sheet.tsx`, `apps/desktop/crates/app/src/app/view.rs` | no (core surface) |

### Media & voice

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Images, video, documents | Send and receive | All sources, server media store, thumbnails | Supported | `apps/server/src/api/mod.rs` (upload_media), `apps/web/components/media-view.tsx` | no |
| One attachment per message | Multiple attachments/albums | Server rejects more than one `media_id`; no album model | Planned | `apps/server/src/api/mod.rs` (send_message limit) | no |
| Thumbnails | Preview before download | Server-side JPEG thumbnails, encrypted at rest | Supported | `apps/server/src/api/mod.rs` (media_thumbnail), `apps/server/src/storage/mod.rs` | no |
| Upload progress | Progress bar | Web and mobile show upload percent; downloads show a spinner only | Partial | `apps/web/components/composer.tsx`, `apps/mobile/components/composer.tsx` | no |
| Inline video playback | Play in the app | Web plays inline; mobile and desktop hand the file to the OS | Partial | `apps/web/components/media-view.tsx`, `apps/mobile/components/media-view.tsx` | no |
| Voice recording | Hold-to-record, cancel, send | Web records with `MediaRecorder` (Opus/WebM, mp4 on Safari); mobile records with `expo-audio` (m4a/aac); desktop still has no recorder. The record button is hidden when `messaging.send_voice_notes` is off | Partial | `apps/web/components/composer.tsx` (`startVoiceRecording`), `apps/mobile/components/composer.tsx` (`startRecording`) | yes (`messaging.send_voice_notes`, enforced in web and mobile) |
| Voice playback | Seek, speed, duration | Web has seek + 1x/1.5x/2x; mobile and desktop open the system player (desktop cannot decode audio) | Partial | `apps/web/components/media-view.tsx`, `apps/mobile/components/voice-note.tsx`, `apps/desktop/crates/app/src/app/view.rs` | no |
| Waveform | Real peaks, scrubbable | Server stores peaks only when a bridge sends them; web draws a fixed bar pattern, mobile hashes the media id, desktop needs `raw_metadata.waveform` | Partial | `apps/server/src/models/mod.rs` (waveform), `apps/web/components/media-view.tsx`, `apps/mobile/lib/beta.ts` (`waveformBars`), `apps/desktop/crates/app/src/app/view.rs` | no |
| Transcription | On-device or opt-in | `GET /messages/:id/transcript` returns stored text only; no transcription engine and no bridge supplies text | Planned | `apps/server/src/api/mod.rs` (message_transcript), `services/whatsapp-bridge/README.md` | no (needs a model) |
| Save to device | Explicit save to gallery/files | Web link has `download`; mobile opens/shares the file; no gallery save and no setting | Partial | `apps/web/components/media-view.tsx`, `apps/mobile/components/media-view.tsx` | yes (`media.save_to_device`) |
| Auto-download policy | Wi-Fi only / always / never | Every client fetches media on open; no policy logic | Planned | `apps/mobile/components/media-view.tsx` (fetch on press) | yes (`media.auto_download`) |

### View-once & ephemeral

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| View-once receive + archive | One-time view, retained copy | WhatsApp: bytes archived before ack, first view succeeds, second is `410`, owner reveal restores | Supported | `services/whatsapp-bridge/src/whatsapp/baileys.ts`, `apps/server/src/api/mod.rs` (download_media) | yes (`archive.keep_view_once`) |
| View-once send | Send as one-time | Only offered when the chat source is WhatsApp; the checkbox is hidden elsewhere | Supported | `apps/web/components/composer.tsx` (`canViewOnce`), `apps/mobile/components/composer.tsx` | no |
| View-once outside WhatsApp | Same behaviour per source | Instagram user mode archives when the poll sees it (already-opened items arrive as placeholders); no primitive on Telegram, Discord, Slack, Matrix, Facebook | Partial | `services/bridge-meta/src/instagram-user/session.ts`, `services/bridge-chat/src/adapters/*` | no |
| Reveal scope | Owner reveal; optional share | Reveal is authenticated-owner only; no sharing model, so no scope to configure | Partial | `apps/server/src/api/mod.rs` (reveal_message) | no (no key; `archive.confirm_reveal` only gates a confirmation prompt) |
| Disappearing messages | Timers, countdown, clear warning | WhatsApp ingests `ephemeral` + `expires_at`; no countdown UI, no timer control, bytes retained by design | Partial | `services/whatsapp-bridge/src/whatsapp/normalize.ts`, `apps/server/src/models/mod.rs` (ephemeral) | no (no key) |
| Statuses / stories | Story rail and viewer | WhatsApp bridge emits `status`, but the server rejects unknown event types, so nothing is stored | Planned | `services/whatsapp-bridge/src/whatsapp/baileys.ts`, `apps/server/src/api/mod.rs` (unknown event error) | no |
| Screenshot prevention | Best-effort warning | Not possible; UI says screenshots cannot be prevented | Blocked | `apps/web/components/media-view.tsx`, `apps/mobile/components/media-view.tsx` | no |

### Polls

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Native polls — WhatsApp | Create, vote, close | Create + receive totals; the linked device cannot vote or close early; always anonymous; expiry is not on the wire | Partial | `services/whatsapp-bridge/src/whatsapp/baileys.ts`, `services/whatsapp-bridge/src/polls.ts` | no |
| Native polls — Telegram | Create, read votes | Adapter creates and normalises; a bot cannot vote as a human | Partial | `services/bridge-chat/src/adapters/telegram.ts` | no |
| Native polls — Discord | Create, read, close | Create and read; bot cannot vote, duration controls closure | Partial | `services/bridge-chat/src/adapters/discord.ts` | no |
| Native polls — Matrix (MSC3381) | Create, vote | Adapter create/read/vote ingest; homeserver support varies and there is no expiry | Partial | `services/bridge-chat/src/adapters/matrix.ts` | no |
| Local polls — Slack | — | Block Kit card; remote Slack users vote through interactions, bridge emits `poll_update` | Supported | `services/bridge-chat/src/adapters/slack.ts` (sendPoll, handleInteractive) | yes (`messaging.local_polls`) |
| Local polls — WhatsApp legacy / Meta / lobby | — | ppipac-owned card plus a readable text summary; remote contacts cannot vote over the network | Partial | `apps/server/src/api/mod.rs` (poll summary) | yes (`messaging.local_polls`) |
| Poll voting by the bridge | — | No source lets the bridge vote as the user; local ppipac ballots are counted server-side | Partial | `apps/server/src/models/mod.rs` (`supports_bot_voting`) | no |
| Poll clients | Create, vote, close, totals | Web, mobile and desktop all create, vote, close and show totals | Supported | `apps/web/components/poll-card.tsx`, `apps/mobile/components/poll-card.tsx`, `apps/desktop/crates/app/src/app/view.rs` | no |
| Anonymous vs named | Both where supported | WhatsApp is always anonymous; local polls store `anonymous`; named display depends on votes | Partial | `services/whatsapp-bridge/src/whatsapp/baileys.ts`, `apps/server/src/models/mod.rs` (Poll) | no |

### Threads

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Thread view + reply | Thread pane, reply count | `thread_id` query + panel on web, mobile, desktop for Discord/Slack/Matrix | Partial | `apps/server/src/api/mod.rs` (`?thread_id=`), `apps/web/components/thread-panel.tsx`, `apps/mobile/components/thread-sheet.tsx` | no |
| Start a thread | Reply in a new thread | No bridge implements thread creation; clients only open existing `thread_id`s | Planned | `docs/FEATURE-PARITY.md` P2 notes; no create-thread route | no |
| Thread unread/follow | Follow, unread count | Not stored; panel shows replies only while open | Planned | `apps/server/src/models/mod.rs` (no thread state) | no |
| Parent message link | Jump to parent | Slack/Matrix parents may not carry `thread_id`, so a thread can only be opened from a reply | Partial | `apps/server/src/api/mod.rs` (thread_id filter) | no |

### Search & export

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Global message search | Full-text across accounts | FTS5 index per user plus a bounded decrypt scan; web palette, mobile screen, desktop local cache | Supported | `apps/server/src/search/mod.rs`, `apps/web/components/command-palette.tsx`, `apps/mobile/app/(app)/search.tsx` | no |
| Search filters | Source, chat, sender, date, media | Server supports source/account/chat/kind/media/starred/group/date; web exposes a subset, mobile API accepts them | Partial | `apps/server/src/api/mod.rs` (SearchQuery), `apps/web/components/command-palette.tsx` | no |
| Jump to result | Open in context | `context?before=&after=` route and clients | Supported | `apps/server/src/api/mod.rs` (message_context), `apps/mobile/app/(app)/search.tsx` | no |
| Deleted content in search | Hide unless revealed | Index is cleared on delete; deleted hits require explicit reveal | Supported | `apps/server/src/search/mod.rs`, `apps/server/src/api/mod.rs` | no |
| Export one chat | JSON + media | `GET /chats/:id/export` serves the full stored chat as JSON or HTML to any authenticated user (the old owner gate was wrong); the in-conversation web button still exports only the loaded tab | Supported | `apps/server/src/api/mod.rs` (export_chat), `apps/web/components/workspace.tsx` (`exportChat`) | no |
| Export account / all | Full local archive | `GET /api/v1/export` returns one JSON backup of every chat, message and preference for the caller; deleted rows included by default and attachment bytes optional (`include_media=1`). Web and mobile offer the download; desktop has no button yet. No import/restore | Partial | `apps/server/src/api/mod.rs` (export_account), `apps/web/components/export-backup.tsx`, `apps/mobile/app/(app)/settings.tsx` | no |
| Encrypted export | Password-protected archive | Not implemented | Planned | none | no |

### Notifications

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| OS / push notifications | Web push, APNs, FCM | ntfy/UnifiedPush publishing on the server (`NTFY_URL`/`NTFY_TOPIC`); no Web Push or Expo notifications | Partial | `apps/server/src/notify.rs`, `notify_incoming` in `apps/server/src/api/mod.rs` | yes (`notifications.mode` gates it server-side) |
| In-app notification | Toast/banner while open | Web toast only when the tab is visible; mobile and desktop have none | Partial | `apps/web/components/workspace.tsx` | yes (`notifications.mode`) |
| Unread badges | App badge, total unread | In-app counts only; no OS badge | Partial | `apps/web/components/chat-list.tsx`, `apps/mobile/components/chat-row.tsx` | no |
| Per-chat mute effect | Suppresses alerts | Web suppresses its own toast for muted chats; nothing else exists to suppress | Partial | `apps/web/components/workspace.tsx`, `apps/web/components/details-drawer.tsx` | no (per-chat state) |
| Mention-only mode | Alert only on mentions | Server ntfy push and the web in-app toast both honor `mentions` by matching `@username`; mobile and desktop have no alert surface yet | Partial | `apps/server/src/notify.rs`, `apps/web/lib/preferences.ts` (`mentionsUsername`) | yes (`notifications.mode`, enforced) |
| Quiet hours | Schedule silence | Not implemented | Planned | none | no (no key in 0.4.1) |
| Sound / vibration | Per-device prefs | No alert sound anywhere; `expo-haptics` fires only for UI actions, never for an incoming message | Planned | `apps/mobile/lib/haptics.ts` | yes (`notifications.sound`, `notifications.vibration`) |
| No content in payload | Privacy-safe push | The ntfy payload carries a 200-character preview, so content **is** in the push payload today; the web toast shows text in-app | Partial | `apps/server/src/notify.rs` (`preview`), `apps/web/components/workspace.tsx` | no |

### Multi-device & sessions

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Web + mobile + desktop, one account | Several clients, synced | All three drive the same API and WS; `/sync` catches up | Supported | `apps/server/src/api/mod.rs` (bootstrap/sync/ws), `apps/desktop/crates/core/src/sync.rs` | no |
| Session list / revoke | See and kill devices | `sessions` table exists; no list or revoke route/UI | Planned | `apps/server/src/db.rs` (sessions), `apps/server/src/auth/mod.rs` | no |
| Read-state sync | Read on one device, read everywhere | Server chat read state broadcasts `chat.updated` | Supported | `apps/server/src/api/mod.rs` (read_chat) | no |
| Lock propagation | Lock once, all clients lock | `vault.locked` event drops the DEK and stops bridges | Supported | `apps/server/src/ws`, `apps/server/src/api/mod.rs` (lock) | no |
| Device pairing / key sync | True multi-device E2E | No device keys; one server session per device | Blocked | `docs/SECURITY.md` | no |
| Backup / restore | Restore an account | No backup or restore flow; losing the PIN loses the data | Planned | none | no |

### Bridges & accounts

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Seven sources | WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook | All seven have adapters; Facebook is official Page/Graph only | Supported | `apps/server/src/models/mod.rs` (Source::ALL), `services/` | no |
| Bot and user sign-in | Sign in as yourself | `mode` credential field; Telegram MTProto, Slack `xoxc`, Discord user token, Matrix password, Instagram private API | Supported | `apps/server/src/models/mod.rs` (credential fields), `docs/USER-SESSIONS.md` | no |
| QR pairing | Link a device | WhatsApp only; real-device pairing still needs a phone | Supported | `apps/web/components/whatsapp-panel.tsx`, `services/whatsapp-bridge/src` | no |
| Code / 2FA login | In-app challenge | Telegram and Instagram via `login/start\|verify`; unit-tested with fakes, no real account run | Partial | `apps/server/src/api/mod.rs` (account_login_start/verify), `services/bridge-meta/src/instagram-user/login.ts` | no |
| Multiple accounts per source | Several numbers/workspaces | Allowed; chats are account-scoped | Supported | `apps/server/src/api/mod.rs` (accounts CRUD), `apps/web/components/connections-panel.tsx` | no |
| Status, reconnect, backoff | Per-account health | Per-account status, `connection` events, reconnect loops with backoff | Supported | `services/bridge-chat/src/adapters/*`, `apps/server/src/api/mod.rs` | no |
| Credential vault + revocation | Encrypted, revocable tokens | Credentials encrypted with the vault DEK, AAD-bound; stop/logout/delete | Supported | `apps/server/src/api/mod.rs`, `docs/BETA-CONTRACT.md` | no |
| Per-account capability override | Narrower caps per account | Bridge may report `capabilities` on `connection`; server persists and clients gate on it | Supported | `apps/server/src/api/mod.rs` (ConnectionEvent), `apps/web/lib/capabilities.ts` | no |
| Unofficial-API consent | Warn and confirm | Web and mobile warn for Slack/Discord/Instagram user mode and require acknowledgement | Supported | `apps/web/components/connections-panel.tsx`, `apps/mobile/app/(app)/accounts.tsx` | no |
| Facebook user session | Password login like Beeper | Not shipped on purpose; the maintained forks relay the password to a third party | Blocked | `docs/USER-SESSIONS.md` | no |
| Beeper drop-in API | Reuse Beeper bridges/clients | ppipac is not Matrix-shaped and speaks its own bridge protocol; no Beeper-compatible API | Blocked | `docs/BETA-CONTRACT.md` (internal protocol) | no |

### Security, retention & reveal

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Encryption at rest | Local-first encrypted store | Client-derived KEK/DEK; server holds the DEK only while unlocked | Supported | `apps/server/src/crypto`, `packages/client-core/src/vault.ts`, `docs/SECURITY.md` | no |
| End-to-end encryption | E2E between users | Not implemented; the bridge and server see plaintext while unlocked | Blocked | `docs/SECURITY.md` | no |
| Retain deleted messages | Recover deleted content | Soft delete always keeps the row; content hidden until reveal | Supported | `apps/server/src/storage/mod.rs` (mark_deleted), `apps/server/src/api/mod.rs` (reveal_message) | yes (`archive.keep_deleted`) |
| Reveal on all clients | Owner restores content | Web, mobile and desktop all reveal text and media; each asks for confirmation first unless `archive.confirm_reveal` is off | Supported | `apps/web/components/message-item.tsx`, `apps/mobile/app/(app)/chat/[id].tsx`, `apps/desktop/crates/app/src/app/mod.rs` | yes (`archive.confirm_reveal`, enforced in all three clients) |
| Reveal audit log | Who revealed what, when | Only `revealed_at` on the message; no actor, no append-only record, no UI | Planned | `apps/server/src/storage/mod.rs` (mark_revealed) | no |
| Purge / secure delete | Destroy a retained copy | No purge route or UI; deletion is retention by design | Planned | `apps/server/src/api/mod.rs` | no |
| Ciphertext backup | Back up and restore | No ciphertext-level tool yet; the account export is decrypted plaintext, so it does not replace a raw vault backup | Planned | `docs/SECURITY.md` | no |
| No telemetry | No analytics or trackers | No analytics SDK, no remote fonts or tracking pixels found in web/client-core | Supported | `apps/web`, `packages/client-core` (grep for analytics/gtag/sentry) | no |

### Privacy controls (receipts, typing, presence)

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Read-receipt toggle | Turn off blue ticks | Enforced server-side for outbound receipts, including the 1:1 ppipac receipt fan-out; local unread state still advances; web and mobile settings expose the switch, desktop has no panel | Supported | `apps/server/src/prefs.rs`, `apps/server/src/api/mod.rs` (read_chat), `apps/server/src/local.rs` (deliver_read_receipt), `apps/web/components/preferences-panel.tsx`, `apps/mobile/app/(app)/settings.tsx` | yes (`privacy.read_receipts`) |
| Typing-indicator toggle | Stop sending "typing…" | Enforced server-side; the bridge call is dropped and the API answers `sent: false`; web and mobile settings expose the switch | Supported | `apps/server/src/prefs.rs`, `apps/server/src/api/mod.rs` (chat_typing), `apps/web/components/preferences-panel.tsx` | yes (`privacy.typing_indicators`) |
| Presence toggle | Appear offline | No registry key and no suppression helper; bridge `presence` events are still broadcast to every client | Planned | `apps/web/components/workspace.tsx` (presence state), `apps/server/src/api/mod.rs` (presence event) | no (no key) |
| Incognito master switch | Silence all outbound activity | Masks receipts and typing only; presence and everything else ignore it | Partial | `apps/server/src/prefs.rs` (`outbound_enabled`), `apps/web/lib/preferences.ts` (`preferenceDisabledByIncognito`) | yes (`privacy.incognito`) |
| Per-chat privacy override | Different rules per chat | No per-chat privacy state | Planned | `apps/server/src/models/mod.rs` (no fields) | no |
| Hide last seen | Per-source last-seen control | Telegram/Meta do not expose it to bots; no field or UI | Planned | `services/bridge-chat/src/types.ts` | no |

### Settings & customisation

| Feature | What Beeper does | ppipac today | Status | Evidence | Toggle |
| --- | --- | --- | --- | --- | --- |
| Account settings | Profile, storage, lock, logout | Web settings page; mobile settings screen; owner instance settings | Supported | `apps/web/app/app/settings/page.tsx`, `apps/mobile/app/(app)/settings.tsx`, `apps/web/components/instance-settings.tsx` | no |
| Preference API | One settings surface | Registry, contracts and `GET/PATCH /api/v1/preferences`; web and mobile render the 18 keys, desktop renders none | Partial | `apps/server/src/prefs.rs`, `packages/contracts/src/index.ts`, `apps/web/components/preferences-panel.tsx`, `apps/mobile/app/(app)/settings.tsx` | yes (all keys) |
| Interface language | Many locales | 10 locales on web and mobile, client-side | Supported | `apps/web/lib/i18n/locales`, `apps/mobile/lib/i18n/locales` | no |
| Theme | Light/dark/system | One dark palette; no theme switch | Planned | `apps/web/app/globals.css`, `apps/mobile/lib/theme.ts` | no (no key in 0.4.1) |
| Text size / density | Message size, compact lists | No controls | Planned | none | no |
| Keyboard shortcuts | Full set | Cmd/Ctrl-K palette only | Partial | `apps/web/components/command-palette.tsx` | no |
| Update check | In-app updater | Mobile updates come from `/downloads/latest.json`: launch/foreground check, SHA-256 verify, progress bar with bytes. `required` (default) blocks until the installer runs; `"required": false` offers Install/Later and snoozes for three days. Web/desktop have none | Partial | `apps/mobile/lib/app-update.ts`, `apps/mobile/lib/update-manifest.ts`, `apps/mobile/lib/update-progress.ts`, `apps/mobile/components/update-gate.tsx` | no (manifest-driven) |
| Update channel | Stable/beta | Manifest has a single channel; no channel field | Planned | `apps/mobile/lib/update-manifest.ts` | yes (`system.update_channel`) |
| Auto-lock | Configurable idle lock | Per-account `system.auto_lock_minutes` (0 disables) drives the server's unlock registry; web, mobile and desktop also lock locally after the same idle time | Supported | `apps/server/src/prefs.rs` (`auto_lock_idle`), `apps/server/src/auth/mod.rs` (`UnlockRegistry`), `apps/web/components/auto-lock.tsx`, `apps/mobile/components/auto-lock.tsx`, `apps/desktop/crates/app/src/app/mod.rs` (`auto_lock_due`) | yes (`system.auto_lock_minutes`, enforced) |
| Quick unlock | Skip the vault secret on a trusted device | Mobile, on by default: the DEK is copied into the OS keystore so launches open straight to the inbox, optionally re-sealed behind a 6–12 digit PIN (Argon2id) or the OS lock screen (`expo-secure-store` + `expo-local-authentication`). The server still verifies the DEK; an explicit lock, five wrong PINs, sign-out or a 401 remove the copy. Not a second factor | Supported (mobile) | `packages/client-core/src/vault.ts` (`wrapDekForPin`), `apps/mobile/lib/quick-unlock.ts`, `apps/mobile/app/(auth)/unlock.tsx`, `apps/mobile/app/(app)/settings.tsx` | no (device-local) |

## 2. Planned preference keys (0.4.1)

The registry in `apps/server/src/prefs.rs` is the single source of truth for key names, types, defaults and ranges. `packages/contracts/src/index.ts` mirrors it for clients, `GET/PATCH /api/v1/preferences` validates against it, and the web and mobile settings panels already render every entry. The registry holds **18 keys**, not the 19 in the release note: `privacy.presence` and `archive.reveal_scope` were dropped because nothing in the tree can enforce either, and `archive.confirm_reveal` was added. A client that sends one of the two missing keys gets `400 unknown preference`.

Ten keys change behaviour today: read receipts, typing, incognito (partly), local polls, the scheduler, rules, the reveal confirmation, the voice-note gate, `notifications.mode` and `system.auto_lock_minutes`. Everything else is stored, validated and returned, but no layer reads it yet.

| Key | Type | Default | Controls | Enforced by |
| --- | --- | --- | --- | --- |
| `privacy.read_receipts` | bool | `true` | Send read receipts to the network; local unread state is unaffected | **server** (`prefs.rs` + `read_chat` gate) |
| `privacy.typing_indicators` | bool | `true` | Send typing events to the network | **server** (`prefs.rs` + `chat_typing` gate) |
| `privacy.incognito` | bool | `false` | Master switch over outbound receipts and typing | **server**, but only receipts and typing (there is no presence path to silence) |
| `archive.keep_deleted` | bool | `true` | Keep an encrypted copy when a message is deleted | UI only (delete always retains today) |
| `archive.keep_view_once` | bool | `true` | Archive view-once media on receipt | UI only (bridges always archive) |
| `archive.confirm_reveal` | bool | `true` | Ask before revealing retained content | Web, mobile and desktop confirmation prompts |
| `media.auto_download` | enum `never\|wifi\|always` | `wifi` | When clients fetch attachments automatically | UI only (clients fetch on open; no network-type check) |
| `media.save_to_device` | bool | `false` | Save received media to the device gallery/files | UI only (web download link / mobile share only) |
| `messaging.send_voice_notes` | bool | `true` | Offer the voice-note send path | **Web and mobile composers** hide the record button when off; desktop has no recorder yet |
| `messaging.local_polls` | bool | `true` | Offer ppipac-owned polls on sources without a poll API | **server** (poll create answers `403` when off) |
| `messaging.scheduler` | bool | `true` | Offer scheduled send; reminders are not gated by it | **server** (scheduled-send create answers `403` when off) |
| `messaging.rules` | bool | `true` | Offer the rules engine | **server** (rule evaluation is skipped when off) |
| `notifications.mode` | enum `all\|mentions\|none` | `all` | Which messages may alert | **server** for ntfy push (`notify_incoming`) and the **web** in-app toast; mobile and desktop have no alert surface |
| `notifications.sound` | bool | `true` | Play a sound for alerts | UI only |
| `notifications.vibration` | bool | `true` | Vibrate on mobile alerts | UI only |
| `system.auto_lock_minutes` | int `0..1440` | `15` | Idle minutes before the vault locks | **server** (`UnlockRegistry` idle window, 0 disables) and the **web, mobile and desktop** idle timers |
| `system.auto_update` | bool | `true` | Check the server's update manifest | UI only (mobile's update gate runs unconditionally) |
| `system.update_channel` | enum `stable\|beta` | `beta` | Which release channel to follow | UI only (the manifest has a single channel) |

Keys in the release plan that are **not** in the registry:

| Planned key | Why it is absent |
| --- | --- |
| `privacy.presence` | No presence-suppression path exists on server or bridge; the presence event is forwarded to every client. Shipping the key would be a toggle that does nothing. |
| `archive.reveal_scope` | Reveal is authenticated-owner only; there is no shared-reveal model, so `everyone` has no implementation. |

Two consequences for the release:

1. A settings screen may ship the keys as **stored** values, but must label the "UI only" rows as not yet enforced. Shipping a toggle that silently does nothing is the exact failure mode this inventory is meant to prevent. Every remaining "UI only" row is rendered as a disabled control tagged `0.5.0`, driven by `PREFERENCE_PENDING` in `packages/contracts/src/index.ts` (mirrored in the desktop core), and the panels carry a one-line note that the value is saved but not applied yet.
2. `privacy.incognito` is described as hiding read receipts and typing, which is exactly what it does; presence is not claimed. `archive.confirm_reveal`, `messaging.send_voice_notes` and `notifications.mode` were enforced and removed from `PREFERENCE_PENDING` in 0.4.4; `system.auto_lock_minutes` followed in 0.4.8.

## 3. Honest blockers

- **E2E** — ppipac encrypts at rest only; the Rust server and every bridge see plaintext while the vault is unlocked, and there is no device-key exchange.
- **Facebook password login** — the maintained unofficial clients POST the user's password to a third-party relay (`minhdong.site`); shipping that would leak credentials, so only the official Page/Graph path exists.
- **Instagram realtime, reactions, edits, typing** — `instagram-private-api@1.46.1` exposes no DM reaction/edit/typing/MQTT path; DMs are polled every 5 s (default) and reactions are receive-only.
- **Discord self-bot** — user-token mode works in code but violates Discord's terms and can end in an account ban; it stays behind an explicit warning.
- **Beeper drop-in API** — Beeper has no supported public/drop-in API and ppipac is not Matrix appservice-shaped, so Beeper bridges and clients cannot be reused as-is.
- **Native calls** — Baileys is a WhatsApp linked device with no call stack, and Telegram/Discord/Slack/Matrix bots have no call API; the beta emits no call events at all.
