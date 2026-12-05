# Next three features
Status: implementation plan for `beta`, December 2026. One implementer, ~25
working days including tests. Server-first: web is the reference UI; mobile and
the iced desktop can follow with the same contracts.

| Rank | Feature | Effort | Why now |
| --- | --- | --- | --- |
| 1 | Global search v2 + command palette | 7–9 d | Recall across every source; builds on the fixed, user-scoped `/search`; foundation for transcripts, OCR, and semantic search |
| 2 | Snooze, send later, reminders | 8–10 d | Highest-value daily-driver feature; independent of search; no network API needed |
| 3 | Rules engine (inbox actions v1) | 8–10 d | Makes a 7-source inbox survivable; no competitor parity; reuses the ingest hook built for search |

The order is dependency-driven. Search and rules share a trustworthy
post-insert hook; the scheduler is independent and can run in parallel. Blast is
deferred until the scheduler exists; voice/OCR wait for an encrypted derivative
table; contact merge is a separate identity graph.

## 1. Global search v2 + command palette (7–9 days)
**Outcome.** `Cmd/Ctrl+K` on web/desktop, a search screen on mobile. Hits from
every chat and source show a snippet, chat title, source badge, and date; Enter
opens the chat at the exact message. Filters cover source, account, chat, kind,
date, and starred. Every authenticated user searches only their own data.
Searches never leave the server and the index is never written to disk.
**Server, API, schema.**
- The owner gate is already removed (`api/mod.rs::search_messages`); every
  user searches only their own storage. Keep the bounded
  `UserStorage::search_messages` (`storage/mod.rs:1557`) as the degraded
  fallback for plain mode or index failure.
- Add `apps/server/src/search/mod.rs` with a `SearchIndexRegistry` on `AppState`.
  Per user, own a dedicated `SqlitePool` (`sqlite::memory:`, `max_connections(1)`,
  `PRAGMA temp_store=MEMORY`, `journal_mode=OFF`, `.min_connections(1)`,
  `.idle_timeout(None)`, `.max_lifetime(None)` so the single in-memory
  connection is never recycled) and one FTS5 table:
  `message_fts(message_id UNINDEXED, chat_id UNINDEXED, source UNINDEXED,
  account_id UNINDEXED, sender, kind, timestamp UNINDEXED, body, labels,
  deleted UNINDEXED, starred UNINDEXED)` with `tokenize='trigram case_sensitive
  0'`. `body` is message text + sender + chat title + labels. FTS5 is already in
  bundled SQLite (`libsqlite3-sys` enables `SQLITE_ENABLE_FTS5`); no new crate.
- In `AppState::spawn_unlock_listener` (`state.rs:102`), spawn a blocking rebuild
  on `UnlockEvent::Unlocked` and drop the index on `Locked`. Build from a new
  `UserStorage::search_documents()` that selects ids/metadata/`text_enc` and
  decrypts via `decrypt_text`. Do **not** index `media.transcription` yet: it is
  plaintext at rest and must first move to an encrypted `media_derivatives`
  table. Lazy-build on first query if the unlock event was missed; return `409
  index_building` with `retry_after_ms` while building.
- Incremental updates via one `AppState::index_message()` helper at these sites:
  `send_message` (insert at `api/mod.rs:1123`), `handle_bridge_message`
  (insert at `:3369`; index historical messages too), `edit_message` (`:1228`),
  `mark_deleted`, `mark_revealed`, and `set_starred`. Remove on delete.
- Replace `GET /search` with `GET /api/v1/search?q=&source=&account_id=&chat_id=
  &kind=&before=&after=&starred=&include_deleted=1&limit=&cursor=`. Response:
  `{hits:[{message, chat, snippet, rank}], messages:[...], next_cursor, took_ms,
  index_state}`. Keep `messages` for compatibility. `snippet` is plain text with
  `\u0001`/`\u0002` highlight sentinels, never HTML. Add
  `GET /api/v1/messages/{id}/context?before=25&after=25` for jump-to-message.
- Add `SearchHit`, `SearchResponse`, `MessageContext` to
  `packages/contracts/src/index.ts`, `packages/contracts/openapi.yaml`, and
  `docs/API.md`. Keep index counters (`indexed_messages`, `state`, `took_ms`) in
  memory only: no `search_state` table, no query log. Cap at
  `SEARCH_INDEX_MAX_MESSAGES` (default 200k) and evict the oldest idle index.
**Web and mobile.**
- Web: new `components/command-palette.tsx`, mounted from `workspace.tsx` or
  `control-room.tsx`; `Cmd/Ctrl+K` listener; new `api.search()` in `lib/api.ts`.
  Enter routes to `/app/chat/{chat_id}?message={message_id}`. `conversation.tsx`
  reads the param, calls `api.messageContext()`, renders the target page, and
  highlights the row. Keep chat-list filtering local; if it has no match, show
  “Search all messages” and escalate to the palette.
- Mobile: new `app/(app)/search.tsx`, header action in `app/(app)/index.tsx`,
  `api.search()`/`api.messageContext()` in `lib/api.ts`; tapping a hit pushes
  `/(app)/chat/{id}?message={id}` and `app/(app)/chat/[id].tsx` scrolls to it.
- Desktop later; it can reuse the endpoints. Do not block this iteration on iced.
**Encryption, failures.** The index is memory-only, dropped on
lock/idle/logout/shutdown. No FTS table in `messages.db`; queries and snippets
are never traced. Deleted rows are excluded unless `include_deleted=1`; revealed
content may be indexed on reveal. View-once media is not indexed. Locked → `423`
on search/context. Build failure → old bounded scan with `index_state:"degraded"`
and a visible warning, never silent partial results presented as complete.
Queries shorter than 3 chars fall back to a bounded scan because trigram needs 3.
**Tests, effort, risks, non-goals.** Unit: trigram/Unicode/CJK/emoji, snippet
escaping, cursor stability, filters, ranking. Integration: unlock builds/lock
drops; no plaintext or FTS table in user DB files; two-user isolation;
deleted/revealed; edit/delete/star updates index; plain mode; 100k rebuild
budget. Web/mobile: keyboard, empty/loading/error states, XSS-safe snippets,
jump-to-message. 7–9 days: server 4, web 1.5, mobile 1.5, tests 1.5. Risks:
rebuild RAM/latency at 100k+, tokenizer edge cases, stale index if a future write
path skips the helper. Non-goals: semantic/embedding search, transcript/OCR
indexing before encrypted derivatives, searching media bytes, cross-device index
persistence, saved searches.

**Status: shipped (December 2026).** Server, web, mobile, contracts, and docs are
in this branch. What shipped: a per-user in-memory FTS5 trigram index on
`AppState` (built on unlock, dropped on lock/shutdown, incremental updates for
send/edit/delete/reveal/star and bridge ingest), the bounded decrypt-scan
fallback for short queries or index failure, additive `/search` filters
(`source`, `account_id`, `chat_id`, `kind`, `has_media`, `starred`, `is_group`,
`since`, `until`, `offset`), plain-text `\u0001`/`\u0002` snippets, chat metadata
in the response, relevance/recency ranking, `423` when locked, and
`409 index_building` with `retry_after_ms` + `Retry-After`. `GET
/messages/{id}/context` powers jump-to-message. Web adds a `Cmd/Ctrl+K`
command palette with local chat filtering, recent searches, filter chips, and a
discoverable “Search all messages” entry. Mobile adds `app/(app)/search.tsx`,
an inbox header action, snippet rendering, paging, and chat scroll/highlight.
Deferred deliberately: the iced desktop client, cursor-based search paging
(offset paging shipped instead), an FTS `hits` array with per-hit rank/timing,
`took_ms`, idle-index eviction beyond dropping on lock/shutdown, saved searches,
and indexing transcripts/OCR/media bytes. The response `mode` field is the
degraded/healthy signal instead of a separate `index_state`.

## 2. Snooze, send later, reminders (8–10 days)
Status: implemented on `beta` (server, web, mobile).
**Outcome.** Hide a chat until “tonight”, “tomorrow 9am”, or a custom time.
Compose now and send later from a clock menu; remind me about any message.
Snoozed chats vanish from the inbox and return when due; scheduled items show
pending, sent, failed, or “will send when unlocked”. Never claim “sent” while
locked.
**Server, API, schema.**
- Snooze is chat product state. Add `snoozed_until INTEGER` to `chats` in
  `MESSAGES_SCHEMA` (`storage/mod.rs:42`) and to `migrate_messages_schema` via
  `ensure_column` (`:2314`). Add `snoozed_until: Option<DateTime<Utc>>` to `Chat`
  (`models/mod.rs:219`), TS `Chat`, and OpenAPI. New
  `UserStorage::set_chat_snooze(chat_id, until)`;
  `list_chats_with_last_message_filtered` excludes `snoozed_until > now` unless
  `include_snoozed=1`; `/bootstrap` must include snoozed rows so the Snoozed view
  survives a cold start. No expiry worker is needed for correctness; broadcast
  `chat.updated` on snooze/unsnooze.
- Scheduled messages and reminders live in `server.db`. Add to `SERVER_SCHEMA`
  (`db.rs:872`): `scheduled_messages(id TEXT PK, user_id, chat_id, text_enc,
  text_is_enc, media_ids_json, reply_to, thread_id, send_at INTEGER, status,
  attempts, idempotency_key TEXT UNIQUE, message_id, last_error, created_at,
  sent_at)` and `reminders(id TEXT PK, user_id, message_id, chat_id, note_enc,
  note_is_enc, due_at INTEGER, done_at INTEGER, created_at)`. Status:
  `pending|sending|sent|failed|blocked_locked|cancelled`. Encrypt with
  `crypto::encrypt_field` and AAD `ppipac:v1:<username>:scheduled.text:<id>` /
  `ppipac:v1:<username>:reminder.note:<id>`; plain mode sets `*_is_enc=0`. No
  plaintext queue file.
- Add `UnlockRegistry::peek_key(user_id)` that does **not** refresh `last_used`;
  `key()` (`auth/mod.rs:169`) does refresh. Spawn a `Scheduler` from
  `AppState::new`, tick 1s, claim due rows with `UPDATE ... WHERE status IN
  ('pending','blocked_locked') AND send_at <= ? RETURNING ...`; never let the
  worker keep a vault unlocked. On startup reset `sending` with `claimed_at`
  older than 5 minutes to `pending`. `peek_key` must still enforce expiry and
  emit `UnlockEvent::Locked` like `key()`; it must not call `storage_for` or
  `is_unlocked`, which refresh `last_used`. Per row: revalidate chat and capabilities; if locked set
  `blocked_locked` and emit `scheduled.updated`; if unlocked insert the message
  using the scheduled id as the local message id (idempotent retry), send via
  `BridgeClient::send_account` or `send_message` (`bridge/mod.rs`), set remote
  id/status/sent_at, then emit `message.new` and `scheduled.updated`. Bridge error
  → failed with a redacted code; `POST /scheduled/{id}/retry` re-queues.
- Routes: `POST /scheduled`, `GET /scheduled?status=`,
  `PATCH/DELETE /scheduled/{id}`, `POST /scheduled/{id}/retry`,
  `POST /chats/{id}/snooze` `{until}`, `DELETE /chats/{id}/snooze`,
  `POST /messages/{id}/remind` `{at,note?}`, `GET /reminders?include_done=1`,
  `PATCH/DELETE /reminders/{id}`. `GET /chats?include_snoozed=1`; `Chat` carries
  `snoozed_until`. WS adds `scheduled.updated` (id, status, send_at, last_error;
  no text) and `reminder.due` (id, message_id, chat_id, due_at).
- Validate `send_at` not in the past or >1 year out; enforce text length and one
  media attachment as `send_message` does. Cancel only `pending|blocked_locked`;
  a claimed `sending` row cannot be cancelled. Deleting a chat leaves scheduled
  rows to fail honestly with `chat_not_found`.
**Web and mobile.**
- Web: clock menu in `components/composer.tsx` with presets/custom; add `sendAt`
  to `ComposerSendInput`; `workspace.tsx::sendMessage` branches to
  `api.scheduleMessage()`. New `components/scheduled-panel.tsx` (global,
  reachable from `status-spine.tsx`) lists edit/cancel/retry. Chat-row overflow
  gets Snooze in `chat-list.tsx`; add a “Snoozed” filter. “Remind me” in
  `message-item.tsx`; reminder list in `details-drawer.tsx`.
- Mobile: clock action in `components/composer.tsx`; new
  `app/(app)/scheduled.tsx` and `app/(app)/reminders.tsx` linked from
  `settings.tsx`; snooze in `chat-row.tsx` long-press / actions sheet; remind in
  `message-actions-sheet.tsx`; methods in `lib/api.ts`.
- Realtime: update lists on `scheduled.updated`; show `reminder.due` through the
  existing in-app notice. Add the event types to `WS_EVENT_TYPES`/`WsEvent` in
  `packages/contracts/src/index.ts` as well as web `realtime-provider.tsx` and
  mobile `lib/realtime.tsx`. No push in this iteration.
**Encryption, failures.** Scheduled text and reminder notes are encrypted at rest
in `server.db`; the server can read them only while unlocked. The worker uses
`peek_key` and never extends the unlock window. The operator still sees
`user_id`, `chat_id`, and `send_at` metadata; say so in the docs. Locked →
`blocked_locked`; UI says “Will send when unlocked”. Unlock wakes the scheduler.
Bridge down → failed with retry. Restart → `sending` recovery. Server clock is
authoritative; clients send RFC 3339. Never log text, notes, or media content; WS
carries ids/status only.
**Tests, effort, risks, non-goals.** Fake clock (`tokio::time::pause`): due
exactly once, cancel before claim, retry without duplicate local/remote message
when remote id is known, restart recovery. Locked holds then unlock sends; bridge
failure then retry; deleted chat/account error; snooze hide/resurface + WS +
`include_snoozed`; reminder create/complete/delete + `reminder.due`. At-rest:
`text_enc`/`note_enc` unreadable without DEK; plain mode; per-user isolation.
8–10 days: server 4–5, web 1.5, mobile 1.5, tests 2. Independent of search.
Reuses its queue for future scheduled Blast/durable outbox. Risks: bridges have no
idempotency key, so a timeout retry can duplicate remotely; document
at-least-once and reuse remote ids. DST and “tomorrow 9am” need server-time
presets. Non-goals: recurring/natural-language reminders, push, recurring sends,
scheduled polls, >1 attachment, remote delivery guarantees.

**Implementation notes.** The idempotency key is unique per `(user_id,
idempotency_key)` rather than globally, so two users cannot collide. Reminders
store `fired_at` so `reminder.due` fires at most once. The scheduler also
requeues `blocked_locked` rows on each pass when the user's key is present, so
an unlock is observed even if the unlock listener races the first tick.

## 3. Rules engine (inbox actions v1) (8–10 days) — shipped
**Status (December 2026).** Landed server-first with contracts, web, mobile, and
tests. Deviations from the original sketch: no `regex` crate (the matcher is
linear `eq`/`neq`/`contains`/`prefix`/`in`/`gt`/`lt`); no `stop_processing`
column (rules are ordered and every matching rule runs); columns are
`conditions`/`conditions_enc` and `actions`/`actions_enc` with a `position`, not
`match_enc`; `rule_runs` has a unique `(rule_id, message_id)` index and stores
only matched runs. Actions v1 shipped as `add_label`, `remove_label`, `archive`,
`mute`, `pin`, `star`, `mark_read`, `forward`, signed `webhook`, and
`supersede`. Rules evaluate on all ingested messages (bridge, historical
imports, local sends); forwarded copies carry `raw_metadata.rule_origin = <rule
id>` so the same rule does not loop. Webhook signing and the retry queue are
documented in `docs/API.md` and `docs/BETA-CONTRACT.md`.
**Outcome.** Order rules like “Telegram + text contains invoice → label Finance,
pin” or “any archived source + unknown sender → mute”. Rules run when messages
arrive or are sent, and have a read-only preview over recent history.
Every applied action is audited: the Gmail-filter model, local and free.
**Server, API, schema.**
- Add to `MESSAGES_SCHEMA` (`storage/mod.rs:42`), in the user’s encrypted DB:
  `rules(id TEXT PK, name, enabled INTEGER, priority INTEGER, match_enc TEXT,
  match_is_enc INTEGER, actions_enc TEXT, actions_is_enc INTEGER,
  stop_processing INTEGER, created_at INTEGER, updated_at INTEGER)` and
  `rule_runs(id TEXT PK, rule_id, message_id, actions TEXT, at INTEGER)`. Encrypt
  with AAD `ppipac:v1:<username>:rule.match:<id>` / `...:rule.actions:<id>`.
  `rule_runs.actions` stores ids/labels/status only, never message text.
- Add `regex` to the workspace and use only the linear-time `regex` crate. Limit
  200 rules/user, 256-char patterns, no backreferences/look-around; reject
  patterns that fail compilation.
- Shape: `{"all":[{"field":"source","op":"eq","value":"telegram"},
  {"field":"text","op":"contains","value":"invoice"}]}`. Fields: `source`,
  `account_id`, `chat_id`, `sender`, `text`, `kind`, `has_media`, `is_group`
  (from `Chat.kind`), `time_window`. `mention` is not derivable from
  `Message`/`NewMessage`, so leave it out of v1 or add a boolean at ingest. Ops: `eq`, `neq`, `contains`, `regex`, `in`,
  `exists`. Actions v1: `add_label`, `remove_label`, `archive`, `mute`, `pin`,
  `mark_read`, `snooze` (`{"for":"1h"}`). No `notify` before push; no
  auto-reply or webhook.
- Add `RuleEngine`/`RuleCache` to `AppState`; load/decrypt on first event,
  invalidate on CRUD, lock, and logout. Evaluate in `handle_bridge_message`
  (`api/mod.rs:3326`) after `insert_message`, only for `Direction::Incoming`, and
  skip `historical == true`. Priority ascending, honor `stop_processing`, apply
  via `UserStorage::update_chat_meta` (labels/archive/mute/pin), `mark_read`, and
  `set_chat_snooze`; increment unread only if no rule marked read. Broadcast one
  `chat.updated` per changed chat. Rule errors are logged by code and never drop
  the message.
- Routes: `GET/POST /rules`, `GET/PATCH/DELETE /rules/{id}`,
  `POST /rules/preview` (rule body + `limit`, default 50, max 200),
  `GET /rules/{id}/runs`. Preview uses a new bounded
  `UserStorage::recent_messages(limit)` and never mutates. Add `Rule`,
  `RuleMatch`, `RuleAction`, `RulePreview` to contracts/OpenAPI. Prune
  `rule_runs` to the newest 1,000 per user on write.
**Web and mobile.** Web: new `app/app/rules/page.tsx` and a “Rules” nav item in
`status-spine.tsx`. Condition rows, action checkboxes, priority, enabled, “stop
after this rule”. Preview shows “Matches 12 of the last 50” with sample rows and
would-be actions, no apply button. Run history links to messages. Labels added by
rules appear through the existing `labels` field in `chat-list.tsx`. Mobile: new
`app/(app)/rules.tsx` linked from `settings.tsx`; compact builder, enable toggle,
preview, read-only run history. Full condition editing may be deferred on mobile
only if web and API ship; at minimum add/edit/delete. Desktop later; contracts
and API are the deliverable.
**Encryption, failures.** Rule JSON is encrypted at rest; the decrypted cache is
memory-only and cleared on lock/logout. Locked → `423`; never evaluate rules
while locked (bridge events already fail). No rule text in logs, errors, or WS
payloads. Preview is read-only, rate-limited, and requires unlock. Malformed
JSON, unknown fields, bad regex, or over-limit rules → `400` with a field path.
Action errors do not roll back earlier actions; record an error code in
`rule_runs`. The shipped webhook is explicit opt-in, HMAC-signed, and bounded;
there is still no auto-reply, so a rule cannot converse on its own. Manual chat
changes race with a rule: last write wins. Rules never run retroactively over
stored history; they do evaluate historical imports as they arrive.
**Tests, effort, risks, non-goals.** Unit: operators, priority/stop, disabled
rules, regex safety/limits, `in`/`exists`, empty rules. Integration: inbound
message gets label/archive/mute/pin/read; unread does not increment when marked
read; history import untouched; preview never mutates; `rule_runs` written once
per applied action set; per-user isolation; cache clears on lock. At-rest:
`match_enc`/`actions_enc` contain no rule text; opening the DB without the DEK
fails. Web/mobile: builder validation, preview empty state, run history, no
`dangerouslySetInnerHTML`. 8–10 days: server 4, web 2, mobile 1.5, tests 2.
Depends on the same post-insert hook as search; land search first or share the
hook in one commit. Risks: destructive noisy rules (preview + undo last run),
regex DoS (linear engine + limits), ordering surprises. Non-goals: webhooks,
auto-replies, auto-transcribe/OCR, AI-generated rules, rules on outgoing
messages, retroactive history, shared/cross-user rules.

## First 3 commits
Commit 1 lands the contracts (`SearchHit`,
`SearchResponse`, `MessageContext`, `ScheduledMessage`, `Reminder`, `Rule`), the
`SERVER_SCHEMA`/`MESSAGES_SCHEMA` additions, `UnlockRegistry::peek_key`, and
migration tests, with no visible behavior. Commit 2 is the search vertical slice:
`apps/server/src/search/mod.rs`, unlock/lock hooks, the incremental helper,
`/search`, `GET /messages/{id}/context`, isolation/no-plaintext tests, and the web
palette/mobile search if reviewable. Commit 3 is the scheduler core: encrypted
scheduled/reminder storage in `db.rs`, the 1-second claim loop with `peek_key`,
startup `sending` recovery, the scheduled/snooze/reminder routes, and paused-clock
tests; clock menus and the rules engine remain the next commits.
