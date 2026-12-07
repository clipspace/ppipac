# ppipac feature ideas (beta)

Status: research note for the `beta` branch. Scope: product ideas only. No code
in this document is implemented by writing it.

This is the working feature/parity baseline. There is no `docs/FEATURE-PARITY.md`
on this branch; `docs/BETA-CONTRACT.md` is the closest contract, and this file
turns that contract into a ranked backlog.

The goal is not "Beeper with fewer features". It is a self-hosted inbox that is
better than Beeper where self-hosting actually matters: local search, local AI,
real retention, rules, portable export, self-hosted push, and no telemetry.

## What already exists (do not rebuild it)

Verified in the beta tree while writing this:

- Encryption at rest, client-generated vault, lock/unlock, deleted-message
  retention and owner reveal, view-once archive and reveal.
- Multi-source data shapes: `source`, `account_id`, capability flags, local and
  native polls, threads in the clients, `raw_metadata`.
- Chat product state: `pinned`, `archived`, `muted`, `labels`, `draft`.
- Message product state: `starred`, `deleted`, `revealed_at`, `view_once`,
  `reply_to`, `thread_id`, `poll`.
- Saved messages: `GET /messages/starred`, star toggle, and Saved views in web
  (`/app/saved`) and mobile. Item #20 is now partially delivered; notes, tags
  and send-to-self remain.
- Server endpoints: `/sources`, `/accounts`, `/search`, `/chats/:id/export`,
  `/export` (whole-account JSON), `/messages/:id/star`, `/messages/:id/forward`,
  `/messages/:id/transcript`, `/chats/:id/polls`, and `/chats/direct` for 1:1
  ppipac rooms that mirror receipts, edits, deletes and reactions.
- Media fields for `waveform`, `transcription`, `transcription_status`, and a
  read-only transcript route. The mobile voice-note UI already renders a
  transcript when the bridge supplies one. Note: `media.transcription` is a
  plaintext column today. Treat that as a migration bug before adding local ASR;
  new transcripts/OCR must go into an encrypted derivative column or table.
- Web search is a filter over the loaded chat list. The server `/search` route
  is available to every authenticated user and uses a per-user trigram index,
  but the web UI does not call it yet.
- `export_chat` serves one chat as JSON or HTML to any authenticated user.
  `GET /api/v1/export` adds a whole-account JSON backup with optional base64
  media. There is no restore/import endpoint, so backup is weaker than it
  should be.
- No scheduler, rules engine, push transport, local ASR/OCR, semantic index,
  cross-posting, device manager, admin metrics, SSO, or audit log yet.

Two honesty fixes are prerequisites for everything below:

1. ~~`/search` and `/chats/:id/export` must work for every authenticated user.~~
   Both routes are scoped by the bearer token now; the old owner gate is gone.
2. The capability matrix must be enforced end to end. Do not show "connected"
   for a source that is only a mock, and do not show a composer action the
   bridge has not advertised.

## How to read the estimates

- **S**: roughly 1-3 focused days including tests.
- **M**: roughly 1-2 weeks including tests and all three clients where needed.
- **L**: roughly 2-4 weeks, usually because of a model, a new subsystem, or a
  security review.

"Free/self-hosted" means no paid API, no hosted SaaS dependency, and no
requirement to send message content to a third party. It does not mean "runs on
a Raspberry Pi with no model download".

## Ranked overview

| # | Feature | Area | Effort | Why it matters |
| --- | --- | --- | --- | --- |
| 1 | Search v2 + command palette | Inbox / Search | M | Instant recall across every source; foundation for AI |
| 2 | Snooze, send later, reminders | Inbox | M | Beeper Plus features, free and local |
| 3 | Rules engine + automations | Automation | M | Gmail-like control; no real competitor parity |
| 4 | Cross-posting / Blast | Messaging | M | Beeper Plus "Unlimited Blasts", free here |
| 5 | Local voice transcription | Media / Voice | L | Beeper Plus paywall; Telegram Premium; fully local |
| 6 | Local OCR / screenshot text | Media | M | Search screenshots, receipts, links; no cloud |
| 7 | Local semantic search / ask your inbox | Search / AI | L | "Find the thing I meant", with citations |
| 8 | Local summaries, drafts, translation | Search / AI | M/L | Useful AI without sending chats to OpenAI |
| 9 | Smart inbox views + saved filters | Inbox | M | Folders and labels are table stakes; Beeper Plus paywalls unlimited labels |
| 10 | Export, backup, restore verify | Admin | S/M | No lock-in; self-hosting trust |
| 11 | Self-hosted push + notification rules | Notifications | M | ntfy / UnifiedPush / Web Push; content-free |
| 12 | Media gallery + view-once archive browser | Media / Privacy | S/M | Make the existing archive usable |
| 13 | Local polls everywhere + poll archive | Messaging | S/M | Already in the beta contract; finish it |
| 14 | Durable outbox, drafts, idempotent send | Messaging | S/M | Reliability on bad networks and mobile |
| 15 | Contact identity merge + message requests | Messaging / Inbox | M | One person, many handles; quarantine strangers |
| 16 | Reveal audit, retention, purge, disappearing | Privacy | S/M | Accountability for retained content |
| 17 | Device/session manager + cross-device state | Multi-device | M | Beeper multi-device, but self-hosted |
| 18 | Admin dashboard: bridges, queues, storage | Admin | M | Operate an instance without SSH archaeology |
| 19 | SSO/OIDC, roles, guests, quotas | Admin | L | Household or small-team use |
| 20 | Saved items, read-later, send-to-self | Inbox | S | Extends `starred`; Telegram Saved Messages parity |

---

## Ideas by area

### Inbox / UX

#### 1. Search v2 + command palette

**Area:** Inbox / Search · **Effort:** M

**What:** Replace the current owner-only linear scan with an in-memory full-text
index built from decrypted messages at unlock, plus `Cmd/Ctrl+K` on web/desktop
and a search screen on mobile. Search text, captions, transcripts, OCR text,
labels, sender, source, and date ranges. Results show a snippet, chat, source,
and a jump-to-message action.

**Value:** The single most-used feature in a multi-network inbox. It also becomes
the retrieval layer for semantic search, summaries, and "ask your inbox". Beeper
and Texts both advertise search; ppipac can make it local and privacy-preserving.

**Dependencies / API limits:** No network API. Needs the vault unlock hook, a
message insert/update/delete hook, and a client jump-to-message route. SQLite
FTS5 with the `trigram` tokenizer works for substring and CJK; a Rust in-memory
index (tantivy) is the alternative. Benchmark 100k messages before shipping.

**Free/self-hosted:** Yes. No model, no service, no paid API.

**Privacy:** Do not persist a plaintext FTS table on disk. Rebuild the index in
memory at unlock, update it incrementally while unlocked, drop it on lock. Never
log queries or result snippets. Deleted content is excluded unless the caller has
reveal rights. If the instance grows beyond memory, the next step is an encrypted
on-disk index, not a plaintext one.

**Competitor:** Beeper and Texts have global search. Element/Matrix has
server-side search. Zulip has full-text search. None of them combine it with
ppipac's retained/revealed content model.

#### 2. Snooze, send later, reminders

**Area:** Inbox · **Effort:** M

**What:** A local scheduler for three related actions: hide a chat until a time
(snooze), send a composed message at a time (send later), and remind the user
about a message or chat (reminder). Presets plus a custom date/time. Works on
every source because ppipac owns the timing.

**Value:** Beeper charges for Send Later and Reminders (Beeper Plus, from
$9.99/month). Texts has both. Telegram and Zulip have them. These are the
highest-value "inbox superpowers" and they do not require any network API.

**Dependencies / API limits:** Server clock and the existing bridge send path.
No external API. Needs an honest locked-vault behavior: if the vault is locked,
hold the send and show "will send when unlocked"; do not silently claim it was
sent. Rate-limit retries per bridge.

**Free/self-hosted:** Yes.

**Privacy:** Scheduled text and reminder notes are encrypted at rest. `send_at`
is metadata. The scheduler needs the DEK while unlocked; document that. Do not
create a plaintext queue file.

**Competitor:** Beeper Plus, Texts, Telegram, Zulip, Gmail (for email).

#### 9. Smart inbox views + saved filters

**Area:** Inbox · **Effort:** M

**What:** A small set of first-class views above the chat list: All, Unread,
Mentions, Media, Requests, Snoozed, Saved, per-source, per-account, plus
user-saved filters that combine source, label, unread, media, and date. Views are
just named filters, not a new data silo. Optionally group views into
workspaces (work/personal), Ferdium-style, without duplicating accounts.

**Value:** Beeper Plus charges for unlimited labels; Telegram has folders. A
self-hosted inbox should not paywall basic organization. Saved views also give
rules and search a visible home in the UI.

**Dependencies / API limits:** No external API. Reuses `labels`, `archived`,
`muted`, `pinned`, and the rules filter shape. No identity graph here; contact
merging is a separate feature (#15).

**Free/self-hosted:** Yes.

**Privacy:** A saved filter can contain sensitive keywords or chat names; encrypt
`filter_enc`. Do not sync view definitions to a third party.

**Competitor:** Telegram folders, Beeper Plus labels, Texts archive/mark-unread.

#### 20. Saved items, read-later, send-to-self

**Area:** Inbox · **Effort:** S

**What:** Turn the existing `starred` flag into a real Saved view: save a message,
add a note, tag it, mark read/unread, and send to a local "Saved Messages" chat.
Support forwarding a copy to self across sources.

**Value:** Telegram Saved Messages is a daily-use feature. It gives ppipac a
local notebook without another app, and it makes `starred` discoverable.

**Dependencies / API limits:** `starred` and `/messages/:id/star` already exist.
Needs a Saved view, note field, tags, and a local self-chat. No external API.

**Free/self-hosted:** Yes.

**Privacy:** Saved notes are encrypted. A "send to self" that crosses a bridge is
still visible to that network; label it clearly.

**Competitor:** Telegram Saved Messages, Slack saved items, Beeper starred.

### Messaging

#### 4. Cross-posting / Blast

**Area:** Messaging · **Effort:** M

**What:** Compose once, send to many selected chats/accounts, with per-target
delivery status and partial success. Supports text and media now; polls later.
Optionally schedule the blast.

**Value:** Beeper Plus sells "Unlimited Blasts". Families, organizers, and small
teams use this constantly. It is also the cleanest way to demonstrate that
ppipac is source-agnostic.

**Dependencies / API limits:** Uses the existing bridge send path. Per-source
rate limits and text/media limits differ. Preflight each target against its
capability flags; fail that target with `unsupported_capability` instead of
sending a broken message. No forwarding of native polls in v1.

**Free/self-hosted:** Yes.

**Privacy:** A blast correlates recipients and content. Warn before sending to
more than a handful of targets. Keep a local audit record. Do not silently
include archived/muted chats.

**Competitor:** Beeper Plus "Unlimited Blasts"; Telegram forwarding; email BCC.

#### 13. Local polls everywhere + poll archive

**Area:** Messaging · **Effort:** S/M

**What:** Finish the local-poll fallback already described in
`docs/BETA-CONTRACT.md`: on networks without a poll API, post a readable message
and store votes in ppipac. Add a poll archive per chat, close/expiry, anonymous
vs named local votes, and export of results. Never imply a bot can vote as a
human.

**Value:** Slack has no native poll object; Instagram/Facebook do not expose one
to this kind of integration. A local poll is a real feature, not a fake native
one. Telegram/WhatsApp/Matrix native polls can still use the native object.

**Dependencies / API limits:** Native poll APIs differ and some cannot accept bot
votes. Slack needs Block Kit, which is a message, not a poll object. Keep the
capability matrix honest.

**Free/self-hosted:** Yes. Votes are local for fallback polls.

**Privacy:** "Anonymous" means other chat members cannot see who voted; the
server still sees the vote record. Say that explicitly. Encrypt voter names where
the source allows.

**Competitor:** Telegram native polls, Matrix MSC3381, WhatsApp polls. Slack has
no native poll API. Beeper renders native polls where available.

#### 14. Durable outbox, drafts, idempotent send

**Area:** Messaging · **Effort:** S/M

**What:** A persistent outgoing queue per device/user with idempotency keys,
retry/backoff, and a clear failed state. Drafts survive app restart and sync
across devices. Optimistic messages reconcile with the bridge's remote id.

**Value:** Mobile networks drop. A self-hosted server restarts. Users should not
lose a message or send it twice. This is the difference between a demo and a
daily driver.

**Dependencies / API limits:** Existing send endpoint and bridge remote ids.
Needs a client-generated idempotency key and a server-side uniqueness constraint.
Some bridges do not return a remote id; mark those as "sent, unconfirmed" rather
than inventing one.

**Free/self-hosted:** Yes.

**Privacy:** Queue bodies are encrypted at rest. Do not put message text in crash
logs or push payloads.

**Competitor:** Every mature client; Beeper/Texts/Element all have some form of
this. ppipac's web outbox is currently in-memory only.

#### 15. Contact identity merge + message requests

**Area:** Messaging / Inbox · **Effort:** M

**What:** A quarantine for unknown senders and group invites, plus a local
"request" state before a chat enters the main inbox. Merge duplicate contacts
from multiple sources; keep source-specific aliases. Add block/report actions
where the source supports them.

**Value:** Stops spam and low-trust chats from polluting the inbox. Beeper's
merged-chat feature is paid; message requests are table stakes in iMessage,
Instagram, and Telegram.

**Dependencies / API limits:** No external API for local merge/requests. Network
block/report APIs vary. If a source has no block API, make it a local mute/hide
and say so. Do not pretend a local hide is a remote block.

**Free/self-hosted:** Yes for local requests/merge; remote block depends on
source.

**Privacy:** Never auto-upload contacts. Unknown-sender classification stays
local. Show why a chat was quarantined. A merged identity is a local graph; allow
unmerge and "forget this identity".

**Competitor:** iMessage/Instagram message requests, Telegram "who can message
me", Beeper merged chats (Plus).

### Media / Voice

#### 5. Local voice transcription

**Area:** Media / Voice · **Effort:** L

**What:** Transcribe voice notes on the server with a local model, store the
transcript encrypted, show it under the voice note, and index it for search.
Auto-transcribe per chat or per source, or transcribe on demand.

**Value:** Beeper Plus sells voice-note transcriptions. Telegram Premium sells
them. A self-hosted inbox can offer them for free, offline, in any language the
local model supports. It is also the highest-value accessibility feature in the
product.

**Dependencies / API limits:** `whisper.cpp` / `whisper-rs`, a local ggml model
(tiny 75 MB, base 142 MB, small 466 MB), and audio decoding (`symphonia` or
ffmpeg). The model download must be opt-in and checksummed. CPU-only is fine for
short voice notes; GPU is optional. Existing `media.transcription` and
`transcription_status` columns can carry v1; add a derivative table for language
variants and OCR.

**Free/self-hosted:** Yes. The model runs locally; no API key.

**Privacy:** Decrypt the audio only in memory. Avoid plaintext temp files; if a
decoder needs a file, use `memfd` or a tmpfs file with `0600` and unlink it
immediately. Encrypt the transcript with the same AAD scheme. The server can read
the audio while unlocked; say so. Do not send audio to a cloud fallback.

**Competitor:** Beeper Plus, Telegram Premium. Both are cloud/paid; ppipac is
local.

#### 6. Local OCR / screenshot text

**Area:** Media · **Effort:** M

**What:** Run Tesseract (or a bundled OCR model) on images and screenshots,
store the text encrypted, show it in a media panel, and index it for search. Add
"copy text", language selection, and confidence. Strip EXIF/GPS by default on
outgoing images.

**Value:** Receipts, tickets, addresses, screenshots of chats, and memes become
searchable. iOS Live Text does this per-device; a self-hosted inbox should do it
across all clients and all history.

**Dependencies / API limits:** Tesseract + `tessdata` language packs (100+
languages). CPU only. If using the CLI, process a tmpfs file and unlink it; do not
leave plaintext images in `/tmp`. HEIC may need conversion.

**Free/self-hosted:** Yes. Apache-2.0 engine, local language data.

**Privacy:** OCR output is as sensitive as the image. Encrypt it. Do not upload
images to a cloud OCR service. Redact/confirm before sending OCR text into a
chat.

**Competitor:** iOS Live Text, Google Lens, Telegram image text (some clients).
No self-hosted unified inbox does this across history by default.

#### 12. Media gallery + view-once archive browser

**Area:** Media / Privacy · **Effort:** S/M

**What:** A per-chat and global media gallery (images, video, audio, documents),
a view-once archive browser with explicit reveal, retention controls, and a
"purge media" destructive action. Show storage use per chat/source.

**Value:** ppipac already retains view-once media and deleted content; users need
a way to find and manage it. This turns a security feature into a usable one.

**Dependencies / API limits:** Existing media/thumbnail endpoints. Needs gallery
queries, pagination, and a reveal audit entry. No external API.

**Free/self-hosted:** Yes. Local media, local thumbnails, no external service.

**Privacy:** View-once archive is sensitive by definition. Require unlock and an
explicit reveal; log every reveal. Make purge destructive and confirmed. Strip
EXIF on export. Do not generate public thumbnails.

**Competitor:** Signal/WhatsApp view-once (no archive), Beeper media views. The
archive plus reveal is a ppipac differentiator.

### Search / AI

#### 7. Local semantic search / ask your inbox

**Area:** Search / AI · **Effort:** L

**What:** Embed messages, transcripts, and OCR text with a local embedding model;
store vectors in `sqlite-vec` or an in-memory index. Support "find messages about
the lease renewal" and a cited answer mode: "When did we agree on the move date?"
with links to the exact messages.

**Value:** Keyword search fails when the user remembers meaning, not words. This
is the "AI" feature that is actually useful in a chat archive. It can run with no
cloud and no per-token cost.

**Dependencies / API limits:** A local embedding model (`fastembed-rs`, Ollama
embeddings, or a small gguf model). Needs search v2 and transcripts/OCR first.
Vector index size grows with history; start with per-user, on-demand indexing.
Citations are mandatory; no unsourced answer.

**Free/self-hosted:** Yes, with a model download. CPU is acceptable for nightly
indexing; GPU optional.

**Privacy:** Embeddings are sensitive and can leak content. Keep them encrypted
at rest or in memory while unlocked. Do not call a hosted embedding API by
default. Prompt-injection defense: treat retrieved messages as untrusted text,
never as instructions.

**Competitor:** Texts (ChatGPT) and other hosted inbox AI are cloud-backed;
Notion AI is cloud. A local, cited archive search is a credible differentiator.

#### 8. Local summaries, drafts, translation

**Area:** Search / AI · **Effort:** M/L

**What:** Optional per-chat actions: summarize unread messages, draft a reply in
your tone, translate an incoming message, or explain a thread. Use a local LLM
via Ollama or a bundled small model. Always show the model, the context used, and
a copy/insert step; never auto-send.

**Value:** Catch-up and translation are the two AI features normal people use.
Local execution avoids sending intimate chats to a provider. Telegram now has
Cocoon-backed AI; Beeper/Texts use cloud AI.

**Dependencies / API limits:** Ollama or `llama.cpp` bindings, a model that fits
the host's RAM, and a context window big enough for a thread. Summaries of long
threads need chunking. Translation quality varies by language pair.

**Free/self-hosted:** Yes with local models. No paid API required.

**Privacy:** The model sees plaintext while the vault is unlocked. Run it on the
same host, make it opt-in per chat, and never log prompts. Warn that a local
model can still leak through its output. Do not auto-send drafts.

**Competitor:** Texts (ChatGPT), Telegram Cocoon. Both are hosted; local is the
differentiator.

### Automation

#### 3. Rules engine + automations

**Area:** Automation · **Effort:** M

**What:** A local rules engine evaluated on ingest: match by source, account,
chat, sender, keyword, regex, media kind, mention, group/direct, time window;
act by label, archive, mute, pin, mark read, notify level, auto-transcribe,
auto-OCR, webhook, auto-reply, or snooze. Rules write labels/state; saved views
(#9) are the read side that turns those labels into inbox tabs.

**Value:** This is how a power user survives 10 networks. Gmail filters are the
mental model; Beeper has labels but not a full local rule engine. Rules also make
notifications and AI opt-in per chat instead of global.

**Dependencies / API limits:** Needs a post-insert, post-decrypt hook before WS
fan-out. Use Rust's `regex` crate (linear-time) with length limits; do not ship a
backtracking regex engine. Webhooks need egress, HMAC signing, a timeout, no
redirects, and private-IP blocking by default. Auto-reply needs per-chat rate
limits and loop prevention.

**Free/self-hosted:** Yes. Webhooks are optional and point wherever the operator
wants.

**Privacy:** Rule definitions contain sensitive keywords; encrypt `match` and
`actions` JSON with the user's DEK. Webhook URLs are secrets. Audit every
auto-reply and webhook delivery. Never let a rule exfiltrate message text unless
the user explicitly built that action.

**Competitor:** Gmail filters, Slack workflows, Mattermost rules. Beeper's labels
are not a rule engine. No mainstream unified inbox exposes a full local engine.

### Notifications

#### 11. Self-hosted push + notification rules

**Area:** Notifications · **Effort:** M

**What:** Web Push (VAPID) for web/PWA, ntfy for Android/Linux, and UnifiedPush
where the app can integrate a distributor. Notification payloads contain no
message text: just `chat_id`, `event_id`, and a generic title. The client fetches
the content after opening. Add quiet hours, per-chat/source levels, mention-only,
and digest/bundling.

**Value:** A self-hosted inbox without push is not a daily driver. Beeper runs its
own push; ppipac should let the operator choose ntfy, UnifiedPush, or Web Push.
Content-free payloads are a real privacy improvement over typical chat pushes.

**Dependencies / API limits:** Web Push needs a service worker and VAPID keys.
ntfy is a single binary and has a UnifiedPush distributor. iOS still needs APNs
for background wake; UnifiedPush is Android/Linux. Do not claim "no Apple/Google"
on iOS. Expo push is convenient but depends on Expo's service; make it optional.

**Free/self-hosted:** Yes for Web Push, ntfy, UnifiedPush. iOS is partial because
of APNs.

**Privacy:** No message text in the payload. Use per-device tokens, rotate on
logout, and show registered devices. Notification metadata still leaks timing and
chat ids to the push provider; say so.

**Competitor:** Element/Matrix push, ntfy, UnifiedPush, Beeper hosted push. The
self-hosted + content-free combination is the differentiator.

### Privacy / Security

#### 16. Reveal audit, retention, purge, disappearing messages

**Area:** Privacy · **Effort:** S/M

**What:** An append-only audit log for owner reveals of deleted/view-once content,
retention policies per chat/source (keep forever, 30/90/365 days), an explicit
destructive purge, and local disappearing-message timers where the source
supports them. Add incognito read where the source allows it (read without
sending a receipt).

**Value:** ppipac retains deleted and view-once content by design. That is a
feature only if the owner can see who revealed what and can eventually purge it.
`docs/SECURITY.md` already lists "no audit log for reveals" as a known gap.

**Dependencies / API limits:** Existing reveal/view-once endpoints. Disappearing
messages are source-specific; local timers can hide/purge local copies even when
the network has no timer, but cannot delete the recipient's copy. Read receipts
can be suppressed on WhatsApp/Matrix in some configurations; Telegram Bot API
has no read receipts.

**Free/self-hosted:** Yes for local audit/retention/purge. Remote disappearing
messages are partial.

**Privacy:** Audit entries must not contain message text, only ids, actor, action,
and time. Purge is destructive and must be confirmed. Do not promise
screenshot-proof view-once.

**Competitor:** Signal/Telegram disappearing messages, Telegram auto-delete.
Mainstream unified inboxes do not offer a reveal audit log.

### Multi-device

#### 17. Device/session manager + cross-device state

**Area:** Multi-device · **Effort:** M

**What:** A device list with name, platform, last seen, created date, and revoke.
Per-device push tokens. Sync read state, drafts, snoozes, labels, and saved items
across web/desktop/mobile with last-writer-wins plus conflict hints. QR link a new
device without re-entering the password.

**Value:** Beeper's "multiple devices" is a headline feature. ppipac already has
sessions and WS sync; the missing piece is user control and state convergence.

**Dependencies / API limits:** Existing `sessions` table and WS. Needs a device id
per client, a token-per-device model, and a state sync strategy. No external API.

**Free/self-hosted:** Yes.

**Privacy:** Device list is metadata. Revoke must zeroize the session token hash
and drop the device's push token. Do not store a plaintext device name if the user
uses a sensitive one; allow "unnamed device".

**Competitor:** Beeper, Element/Matrix device management, Telegram active
sessions.

### Admin / Self-hosting

#### 10. Export, backup, restore verify

**Area:** Admin · **Effort:** S/M

**What:** Three levels: (a) per-chat export with media and a manifest, (b)
per-user portable export (JSONL + media + reactions + polls + transcripts), (c)
instance-level ciphertext backup using SQLite's backup API plus a manifest of
SHA-256 hashes, with a restore verification command. Optional age/GPG encryption.
Keep the existing JSON/HTML chat export for compatibility.

**Value:** Self-hosters need a real exit and a real disaster-recovery story.
Beeper has zero-access cloud backup, but it is not portable. ppipac should make
"take your data and leave" a first-class action.

**Dependencies / API limits:** Filesystem, SQLite backup, media directory. No
external API. Restore verification needs a test instance and a checksum manifest.

**Free/self-hosted:** Yes. This is the point.

**Privacy:** A plaintext export is plaintext by definition; require re-auth/PIN,
warn, and write it outside the data directory with `0600`. A ciphertext backup is
safer for routine use. Never include the DEK, PIN, or bridge credentials in a
portable export. Audit every export.

**Competitor:** Mattermost/Zulip exports, Beeper zero-access backup. Portable
plaintext export with media is a differentiator.

#### 18. Admin dashboard: bridges, queues, storage

**Area:** Admin · **Effort:** M

**What:** A read-only admin page: per-bridge connection state, last event, queue
lag, retry count, last error; disk usage per user/chat/media; scheduled jobs;
push registrations; search index state; backup status. Prometheus metrics
endpoint and a redacted log tail. No message content.

**Value:** Self-hosters should not need SSH and `sqlite3` to answer "is WhatsApp
stuck?". This also makes support possible.

**Dependencies / API limits:** Existing state and WS; add counters/timers.
Prometheus is optional. No paid service.

**Free/self-hosted:** Yes. Prometheus/Grafana are optional and local.

**Privacy:** Metrics must be content-free. Redact tokens, JIDs, phone numbers, and
message text. Admin access is owner-only and audited.

**Competitor:** Mattermost System Console, Zulip analytics. Most self-hosted chat
apps have some version; ppipac has only the status spine.

#### 19. SSO/OIDC, roles, guests, quotas

**Area:** Admin · **Effort:** L

**What:** OIDC login (Authentik, Keycloak, Pocket ID, Google Workspace optional),
owner/admin/member/guest roles, per-user storage and account quotas, and an audit
log for admin actions. Keep local password login as a fallback.

**Value:** A household or small team should not share one owner account. This is
the difference between "my server" and "our server".

**Dependencies / API limits:** An OIDC provider; `openidconnect` crate; session
mapping; role checks on every admin route. No paid API if the operator self-hosts
the IdP.

**Free/self-hosted:** Yes.

**Privacy:** OIDC adds an external identity dependency; make it optional. Do not
leak email/name to other users by default. Audit role changes and quota changes.

**Competitor:** Zulip and Mattermost have mature SSO/roles. Beeper is
single-user-ish. This is a self-hosting differentiator, not a beta blocker.

---

## Top 5 beta shortlist

These five fit the current Rust/Axum + Next.js + Expo + iced stack, need no paid
API, and can be built without pretending a network supports something it does
not. They are ordered by leverage: search unlocks every other feature; the
scheduler and rules fix the daily inbox; cross-posting is the visible superpower;
voice transcription is the flagship local-AI feature.

### 1. Search v2 + command palette (M)

**Data model / index**

- No persistent plaintext index. At `POST /auth/unlock`, build an in-memory
  SQLite FTS5 database (or tantivy RAM index) from decrypted rows in
  `messages.db`.
- Suggested FTS row: `message_id UNINDEXED`, `chat_id UNINDEXED`,
  `source UNINDEXED`, `account_id UNINDEXED`, `sender UNINDEXED`,
  `kind UNINDEXED`, `timestamp UNINDEXED`, `text`, `transcript`, `ocr`,
  `labels`, `deleted UNINDEXED`, `starred UNINDEXED`.
- Use `tokenize='trigram'` for substring/CJK. Add a second `unicode61` column if
  ranking quality needs it.
- Incremental updates on message insert/edit/delete/reveal and on transcript/OCR
  writes. Drop the whole index on lock. On server restart, rebuild at unlock.
- Add a tiny `search_state` table (not content): last indexed message id and
  build duration, so the UI can show "indexing 42%" without storing text.

**Endpoints**

```text
GET  /api/v1/search?q=&chat_id=&source=&account_id=&kind=&has=&before=&after=
     &include_deleted=&starred=&limit=&cursor=
GET  /api/v1/search/suggest?q=
POST /api/v1/search/reindex          (owner only; per-user or all)
```

Response: `{ hits: [{ message, chat, snippet, highlights, rank }], next_cursor,
took_ms, index_state }`. Keep a compatibility `messages` array if an early
client already reads it.

**UI**

- Web/desktop: `Cmd/Ctrl+K` palette. Type to search; arrow keys; Enter opens the
  message; `@` filters source; `#` filters chat; `before:`/`after:` filters date.
  The chat-list search stays instant/local; pressing Enter escalates to global.
- Mobile: a search entry in the chat list header, a full-screen results list,
  filter sheet, and "jump to message" that loads the surrounding page.
- Empty/loading/error states follow `docs/DESIGN.md`: no cards, hairline rules,
  one signal color, message measure preserved.

**Tests**

- Index is rebuilt on unlock and gone on lock; no FTS table exists in the
  encrypted DB files.
- Every user can search only their own data. There is no owner backdoor in the
  search route; an operator with root and the user's unlocked DEK is a separate
  threat, already documented in `docs/SECURITY.md`.
- Deleted content is excluded unless `include_deleted=1` and reveal rights are
  present.
- XSS-safe snippets; CJK/trigram; emoji; very long tokens; pagination stability.
- Benchmark 100k messages / 5k chats; fail the build if rebuild exceeds the
  documented budget.

### 2. Snooze, send later, reminders (M)

**Data model**

```sql
scheduled_messages(
  id, user_id, chat_id, text_enc, media_ids_json, reply_to,
  send_at, status, attempts, idempotency_key, last_error,
  created_at, sent_at
);
chat_snoozes(chat_id PRIMARY KEY, until, note_enc, created_at);
reminders(id, message_id, chat_id, note_enc, due_at, done_at, created_at);
```

Use encrypted columns for text/note with AAD
`ppipac:v1:<username>:scheduled.text:<id>` and
`ppipac:v1:<username>:reminder.note:<id>`.

**Endpoints**

```text
POST   /api/v1/chats/:id/messages      { ..., send_at? }
GET    /api/v1/scheduled?status=
PATCH  /api/v1/scheduled/:id           { send_at? , text? }
DELETE /api/v1/scheduled/:id
POST   /api/v1/chats/:id/snooze        { until, note? }
DELETE /api/v1/chats/:id/snooze
POST   /api/v1/messages/:id/remind     { at, note? }
GET    /api/v1/reminders
PATCH  /api/v1/reminders/:id           { done? , due_at? }
```

**Server**

- A `tokio` interval (1 s) claims due rows in a transaction
  (`UPDATE ... WHERE status='pending' AND send_at<=? RETURNING ...`), sends via
  the bridge, marks `sent`/`failed`, and emits WS `scheduled.updated` and
  `message.new`.
- `idempotency_key = uuid` per scheduled row. On startup, reset `sending` rows
  older than 5 minutes to `pending`; never send twice.
- If the vault is locked, leave the row `pending` and emit
  `scheduled.blocked_locked`; the UI says "will send when unlocked". If
  always-on/background sync is enabled, send and label the tradeoff.
- Snooze hides the chat from default views until `until`; a due job emits
  `chat.updated` and removes the snooze. Do not delete messages.

**UI**

- Composer clock menu with presets (in 1 hour, tonight, tomorrow 9am, Monday 9am)
  and a custom picker. Scheduled drawer with edit/cancel and status.
- Chat row action: Snooze 1h / tonight / tomorrow / custom. "Snoozed" view.
- Message action: Remind me. Reminder list in the status/details area.
- Locked state is explicit; no fake "sent".

**Tests**

- Fake clock: due exactly once; no duplicates on retry; cancel works.
- Locked vault holds; unlock sends; always-on sends.
- Restart recovery; bridge error marks failed with a retry button.
- Snooze hides/resurfaces and syncs over WS to all devices.
- Encryption at rest: `text_enc` is not readable without the DEK.

### 3. Rules engine + automations (M)

**Data model**

```sql
rules(id, user_id, name, enabled, priority, match_enc, actions_enc,
      stop_processing, created_at, updated_at);
rule_runs(id, rule_id, message_id, actions_json, at);
```

`match_enc` / `actions_enc` use the DEK because they contain keywords and
possibly sensitive chat names. Saved views are a separate table under #9.

**Match/action shape**

```json
{"all":[
  {"field":"source","op":"eq","value":"whatsapp"},
  {"field":"text","op":"contains","value":"invoice"},
  {"field":"has_media","op":"eq","value":true}
]}
```

Actions: `add_label`, `remove_label`, `archive`, `mute`, `pin`, `mark_read`,
`notify` (`none|normal|high`), `auto_transcribe`, `auto_ocr`, `webhook`,
`auto_reply`, `snooze`. Keep v1 to a small, testable set.

**Server**

- Evaluate after decryption and insert, before WS fan-out; max 200 rules;
  `priority` ascending; `stop_processing` stops later rules.
- Regex uses the `regex` crate only, max 256 chars, no backreferences. Reject
  patterns that exceed a compile/time budget.
- Auto-reply: only to incoming messages, never to self/bot, max once per chat
  per 10 minutes, template variables (`{name}`, `{chat}`), audit every send,
  and never trigger another auto-reply.
- Webhook: POST JSON, `X-PpipaC-Signature: sha256=...`, 5 s timeout, no
  redirects, deny private/link-local IPs unless `ALLOW_PRIVATE_WEBHOOKS=1`.
  Queue with retry and a visible failure count.
- `POST /rules/preview` runs against the last N messages and returns matches and
  would-be actions without applying them.

**Endpoints**

```text
GET/POST       /api/v1/rules
GET/PATCH/DELETE /api/v1/rules/:id
GET            /api/v1/rules/:id/runs
POST           /api/v1/rules/preview
```

**UI**

- Rules builder: condition rows, action checkboxes, priority, enabled toggle,
  "stop after this rule". Preview panel: "Matches 12 of the last 200 messages",
  with sample rows and the actions that would run.
- Rule runs show in an audit panel; saved views live with the inbox tabs (#9).
- Undo the last rule run; audit page for auto-replies/webhooks.

**Tests**

- Precedence/stop behavior; disabled rules; per-user isolation.
- Dry-run never mutates; regex safety; long text.
- Auto-reply loop guard; rate limit; no reply to own messages.
- Webhook signature, timeout, SSRF guard, retry, and secret redaction.
- Encrypted rule JSON cannot be read at rest without the DEK.

### 4. Cross-posting / Blast (M)

**Data model**

```sql
broadcasts(id, user_id, text_enc, media_ids_json, created_at, status);
broadcast_targets(id, broadcast_id, chat_id, account_id, status,
                  remote_message_id, error, attempts, idempotency_key, sent_at);
```

`idempotency_key` is unique per `(broadcast_id, chat_id)`. Use the scheduler from
#2 for `send_at`.

**Endpoints**

```text
POST /api/v1/broadcasts            { chat_ids, text, media_ids, send_at? }
GET  /api/v1/broadcasts
GET  /api/v1/broadcasts/:id
POST /api/v1/broadcasts/:id/cancel
POST /api/v1/broadcasts/:id/retry  { target_ids?: [] }
POST /api/v1/broadcasts/preview    { chat_ids, text, media_ids }
```

**Server**

- Preflight each target: account connected, chat writable, source capability
  for media/attachments, text length, poll support (v1: no polls).
- Fan out with a per-source concurrency/rate limit. Create a local message row
  per target with `raw_metadata.broadcast_id`; send; update target status.
- Partial success is normal. Retry only failed targets. Cancel only pending
  targets. Emit `broadcast.updated` over WS.
- Do not silently drop a target. Return a per-target error code and message.

**UI**

- "New blast" from the inbox. Multi-select chats grouped by account/source.
- Preview: "6 chats, 2 sources, 1 target will fail because media is not
  supported." Confirmation for more than 5 targets.
- Progress list with per-target status, retry failed, cancel pending.
- Scheduled blast uses the same clock menu as send later.

**Tests**

- Partial failure; retry is idempotent; no duplicate sends.
- Capability preflight rejects before sending; text length limits.
- Rate limits per source; media reuse; archived/muted chats excluded by default.
- Scheduled blast fires once; cancel works; per-user isolation.
- Broadcast audit record exists; no message content in logs.

### 5. Local voice transcription (L)

**Data model**

Reuse `media.transcription`, `media.transcription_status` for v1, and add a
derivative table for multiple languages/models and OCR:

```sql
media_derivatives(
  id, media_id, kind, text_enc, lang, model, confidence,
  status, error, created_at,
  UNIQUE(media_id, kind, model, lang)
);
```

`kind` is `transcript` or `ocr`. Encrypt `text_enc` with AAD
`ppipac:v1:<username>:media.<kind>:<media_id>`.

**Pipeline**

- On voice media receipt, enqueue a job if `auto_transcribe` is on for the chat
  or the user presses Transcribe.
- Decrypt the media bytes. Decode to 16 kHz mono PCM with `symphonia` (or ffmpeg
  via `memfd`/tmpfs). Feed the PCM to `whisper-rs`; do not write a plaintext WAV.
- Model choices: `tiny` for CPU-only, `base` for the default, `small` for
  quality. Download opt-in with SHA-256 and a visible model path.
- Store transcript + language + model. Index it in search v2. Emit
  `message.updated` so clients can show it.
- Status: `queued`, `running`, `ready`, `failed`, `unavailable`. A missing model
  is `unavailable`, not a fake empty transcript.

**Endpoints**

```text
POST /api/v1/messages/:id/transcribe        (202; idempotent)
GET  /api/v1/messages/:id/transcript        (extend the existing route)
POST /api/v1/messages/:id/transcribe/cancel
GET/PATCH /api/v1/settings/transcription    { auto, model, language }
```

**UI**

- Transcript under the voice note, with "show original", language badge, copy,
  and a search hit highlight. Mobile already has the toggle; wire it to the
  endpoint instead of only bridge-supplied text.
- Composer/settings: auto-transcribe per chat, model size, language, "runs on
  this server" copy.
- Queue/progress state in the details drawer.

**Tests**

- Fixture audio in CI (short, licensed). Idempotent request; status transitions.
- Encrypted at rest; no plaintext temp file left behind; lock pauses the queue.
- Model missing returns `unavailable`; CPU timeout marks `failed` with a retry.
- Transcript appears in search; delete/purge removes the derivative.
- Language detection/selection; long voice note chunking.

---

## Explicitly better than Beeper

Beeper is a good product and the comparison below is about architecture, not
malice. Beeper's own FAQ lists Send Later, Reminders, Unlimited Blasts, merged
chats, unlimited labels, Incognito, and Voice Note Transcriptions as Beeper Plus
features starting at $9.99/month. ppipac can make those local and free.

| Capability | Beeper today | ppipac advantage |
| --- | --- | --- |
| Retained deleted messages + reveal | Not a documented feature | Already implemented; add an audit log and retention policy |
| View-once archive | Not a documented archive | Already archives on receipt; add a browser and reveal audit |
| Local polls on networks without native polls | Native polls where the network has them | Local fallback polls with stored votes |
| Local voice transcription | Beeper Plus; not a local-first feature | Local whisper.cpp, no per-minute cost, no audio leaves the host |
| Local semantic search | No local semantic index documented | Local embeddings + cited answers |
| Rules/filters | Labels; not a general rules engine | Gmail-like local rules with dry-run and audit |
| Snooze / send later / reminders | Beeper Plus | Free, local, works on every source |
| Cross-posting / Blast | Beeper Plus "Unlimited Blasts" | Free, with per-target status and capability preflight |
| Self-hosted push | Beeper-hosted push | Web Push, ntfy, UnifiedPush; content-free payloads |
| Export / backup | Zero-access cloud backup; not a portable plaintext export | Per-chat, per-user, and ciphertext instance backup with restore verify |
| No telemetry | Beeper collects device/OS/IP data per its privacy policy | No telemetry by design; operator can audit the code |
| Merged chats / identity | Beeper Plus | Local identity graph, free, unmergeable |
| Multiple accounts | Free 5, Plus 10, Plus Plus unlimited | Resource-bound, no artificial account tier |
| Incognito read | Beeper Plus | Implement where the source API allows; label the limits |
| Honest capability matrix | Varies by network | ppipac shows exactly what each bridge can do and never fakes a state |

Caveat: "better" here means better for a privacy-minded self-hoster. Beeper wins
on zero-config onboarding, broad network coverage, and polished mobile apps. Do
not pretend otherwise in the README.

## Do not build / blocked

| Idea | Why it is blocked | What to do instead |
| --- | --- | --- |
| Instagram/Facebook personal DMs | Meta's Instagram messaging APIs target Instagram Business/Creator accounts, often require a linked Page, app review, and a 24-hour messaging window. Personal-account automation is not supported. | Support professional accounts honestly. Label the account type and the window. Do not claim "your Instagram DMs". |
| Instagram/Facebook story polls, story reactions, story mentions | Story interaction APIs are not exposed for this use case; scraping/reverse engineering violates ToS. | No. Link out to the native app. |
| WhatsApp voice/video calls | WhatsApp Business Calling API is for Cloud API business numbers, requires a daily messaging limit of at least 2,000 unique recipients, and has country restrictions. Baileys on a personal number does not provide supported calls. | Deep-link to the native WhatsApp app. Ingest call-log events only if the bridge actually provides them. |
| WhatsApp personal number via the official API | Cloud API uses a business phone number, not your personal WhatsApp account. Baileys is unofficial and carries a ban risk. | Keep Baileys with a clear warning; never promise account safety. |
| iMessage | No public API for personal iMessage. Beeper Mini's reverse-engineered relay was blocked by Apple and became a cat-and-mouse legal/technical fight. | Do not build. A Mac relay is a separate, fragile product with legal risk. |
| SMS / RCS personal inbox | SMS needs a SIM/telephony stack or a paid gateway. RCS for Business is business-only and partner-gated. | Android companion app later, or omit. Do not fake "SMS support". |
| X/Twitter DMs | X API is pay-per-use: DM reads are about $0.01 per event, DM writes about $0.015 per request, plus webhook event charges. Not free. | Omit, or make it an explicitly paid optional bridge later. |
| Signal | `signal-cli` is unofficial, requires number registration, and carries ban/ToS risk. | A later sidecar with a very clear warning; not beta. |
| Slack/Discord/Telegram "full personal inbox" via bots | Bot APIs are bot-perspective. Slack bots see channels/DMs they are party to; Discord needs bot DMs and the message-content intent; Telegram Bot API cannot read your existing private chats. | Call these "bot inboxes", not personal inboxes. Matrix and WhatsApp remain the honest personal sources. |
| Voice/video calls across networks | No common API. Beeper itself tells users to open the native app for video calls. A WebRTC gateway is a separate product. | Deep links and call-log entries. Optional ppipac-to-ppipac WebRTC later, not network calls. |
| Native polls on Slack | Slack has no poll object; Block Kit messages are the closest thing. | Local polls with a readable summary. |
| Read receipts/presence on every source | Telegram Bot API has no read receipts; Slack/Discord are partial; WhatsApp privacy settings can hide them. | Show only what the source advertises. Never infer "read" from "sent". |
| Full history import from a network | Most APIs expose new events, not the user's entire history. WhatsApp/Baileys history sync is partial and fragile. | Export from the native app and import as files later; archive forward from day one. |
| Remote "delete for everyone" on every source | Only some APIs support revoke, and only within a window. A local soft delete cannot remove the recipient's copy. | Always soft-delete locally; call the remote action only when the capability says yes. |
| E2E / zero-knowledge claims | The bridge decrypts to deliver messages; the server holds the DEK while unlocked. This is encryption at rest, not E2E. | Keep the honest `docs/SECURITY.md` language. Future trusted-device bridge is the path. |
| iOS self-hosted push without APNs | UnifiedPush is Android/Linux. iOS background wake needs APNs; background fetch is limited. | Web Push/PWA, ntfy iOS with APNs, foreground sync. Do not claim "no Apple/Google" on iOS. |
| Screenshot-proof view-once | Impossible on a general-purpose device. | Best effort, visible warning, reveal audit. |
| AI on E2E content without plaintext | A model needs plaintext. Running locally reduces exposure but does not remove it. | Local models, opt-in per chat, no auto-send, clear copy about what the server can read. |
| Infinite/free media storage | Disk is finite. | Quotas, retention, and a storage dashboard. |
| Automatic story poll voting / Instagram automation | No API; automation risks account bans. | No. |

## Implementation order for the builder

Do this in dependency order. The first two are deliberately boring; they make the
rest safe.

0. **Truth pass (0.5-1 day).** Fix owner-only `/search` and `/export`. Enforce the
   capability matrix. Make mock mode visibly mock. Add per-source badges and
   error text. This is not a feature, but every feature below depends on it.
1. **Export/backup/restore verify (S/M).** Do it before destructive purge and
   before the data model grows. No dependencies. Add a restore test to CI.
2. **Search v2 + command palette (M).** Build the in-memory index, unlock/lock
   hooks, all-user access, snippets, and jump-to-message. This is the foundation
   for AI and for transcript/OCR value.
3. **Scheduler + snooze/send later/reminders (M).** Independent of search. Build
   the job table, claim loop, retry, locked-vault behavior, and all three clients.
4. **Rules engine + automations (M).** Can run in parallel with 3. Needs the
   ingest hook and encrypted rule JSON. Add dry-run before auto-reply. Saved
   views (#9) can land with the search/inbox UI.
5. **Cross-posting/Blast (M).** Immediate blasts can start after 0; scheduled
   blasts depend on 3. Add capability preflight and per-target retry.
6. **Local voice transcription (L).** Depends on search for value. Build the
   derivative table, whisper-rs worker, no-temp-file path, and the transcript UI.
7. **Local OCR (M).** Shares the derivative pipeline with 6. Add Tesseract,
   language packs, EXIF stripping, and search indexing.
8. **Device/session manager + cross-device state (M).** Add the device registry,
   push-token table, revoke, QR link, and read/draft/snooze sync. Depends on 2/3
   for state to sync, but the token table can land earlier.
9. **Self-hosted push (M).** Depends on 8 (push tokens) and notification rules
   (part of 4). Ship Web Push first, then ntfy/UnifiedPush. Keep payloads
   content-free.
10. **Privacy audit/retention/purge (S/M).** Do this before inviting other users.
    It depends on 1 (export) and the existing reveal endpoints.
11. **Semantic search / ask your inbox (L).** Depends on 2 and 6/7. Add local
    embeddings, citations, prompt-injection defenses, and an opt-in index.
12. **Admin dashboard/SSO/quotas (M/L).** Parallelizable after 1; do not block
    the inbox features on it. SSO is the last admin item, not the first.
13. **E2E / trusted-device bridge (L, not beta).** Needs a security review and a
    separate key-exchange design. Do not claim E2E before it exists.

### Dependency summary

```text
truth pass
  └─ export/backup
       ├─ privacy audit/purge
       └─ admin dashboard/SSO

search v2
  ├─ semantic search / ask inbox
  └─ voice transcription ── OCR
        └─ (both feed search)

scheduler
  ├─ snooze/send later/reminders
  └─ scheduled blasts

rules engine
  ├─ notification rules
  └─ auto-transcribe/auto-OCR

search v2 + scheduler
  └─ device manager / cross-device state
        └─ push tokens
              └─ self-hosted push (also needs notification rules)
```

## Sources

- Beeper product and FAQ: <https://www.beeper.com/> and
  <https://www.beeper.com/faq> (Beeper Plus features and pricing, on-device vs
  cloud, multi-device, native-app fallback for video calls).
- Beeper iMessage history: <https://blog.beeper.com/2023/12/11/beeper-mini-is-back/>
  (Apple blocked the reverse-engineered relay; useful cautionary tale).
- Texts (now Beeper): <https://texts.com/> (search, archive, mark unread,
  stealth mode, send later, snooze, AI summaries/drafts/translation).
- Ferdium: <https://ferdium.org/> (workspaces, multi-account services, hibernate,
  privacy notifications).
- Element/Matrix: <https://element.io/features> and
  <https://spec.matrix.org/latest/client-server-api/> (E2E, federation, device
  management, threads, server-side search, push rules).
- Zulip: <https://zulip.com/features/> (topics, search, send later, reminders,
  polls, exports, E2EE mobile push).
- Mattermost: <https://mattermost.com/> and <https://docs.mattermost.com/>
  (self-hosted admin console, roles, exports).
- Telegram FAQ: <https://telegram.org/faq> (folders, scheduled messages, polls,
  view-once, topics, translation, Saved Messages, auto-delete).
- ntfy: <https://ntfy.sh/docs/publish/> (self-hosted push, UnifiedPush, action
  buttons, scheduled delivery, no Firebase option).
- UnifiedPush: <https://unifiedpush.org/> (decentralized Android/Linux push,
  encrypted, self-hostable).
- whisper.cpp: <https://github.com/ggml-org/whisper.cpp> (offline ASR, model
  sizes, CPU/GPU, Rust binding `whisper-rs`).
- Tesseract OCR: <https://github.com/tesseract-ocr/tesseract> (Apache-2.0, 100+
  languages, local).
- Ollama: <https://ollama.com/> (local models; embeddings and chat).
- sqlite-vec: <https://github.com/asg017/sqlite-vec> (local vector search in
  SQLite, including WASM/embedded).
- Meta Instagram platform: <https://developers.facebook.com/docs/instagram-platform>
  (professional accounts, Unified/Instagram/Facebook Login, messaging API).
- WhatsApp Cloud API Calling:
  <https://developers.facebook.com/docs/whatsapp/cloud-api/calling> (business
  number, messaging-limit prerequisite, country restrictions).
- X API pricing: <https://docs.x.com/x-api/getting-started/pricing>
  (pay-per-use DM reads/writes and webhook charges).
- Slack Events API: <https://docs.slack.dev/apis/events-api> (bot/workspace
  perspective, scopes, 3-second ack, rate limits).
- Discord Gateway: <https://docs.discord.com/developers/events/gateway>
  (bot intents, message-content intent, DM/guild events).
- Google RCS for Business:
  <https://developers.google.com/business-communications/rcs-business-messaging>
  (business/partner-only RCS).
- Beeper self-hosting: <https://developers.beeper.com/bridges/self-hosting/>
  (bridges can be self-hosted; the hosted service is still Beeper's).
