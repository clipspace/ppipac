# Review 1 — critique

Scope: first-party code on `beta` @ `4ad0b26`. Known-open `TODO.md` items are
excluded. Every finding below was read in context, not reported from a grep hit.

## Summary

1. The Rust server is unusually careful — atomic claims in the scheduler, HMAC
   notification URLs, range-safe downloads, encrypted-at-rest with a
   lock-aware storage layer, and comments that usually match the code.
2. The real defects sit at the **seams**: server↔bridge payload fields that one
   side sends and the other never parses, a sync cursor that is taken *after*
   the snapshot it is supposed to cover, and a notification channel that is not
   scoped per user.
3. The most expensive class here is **silent loss**: messages that never appear,
   votes/reactions that vanish, disappearing-message metadata dropped, newest
   messages discarded from the locked-vault queue — all without a log line.
4. Mobile's update-resume, view-once and offline paths are genuinely good; the
   weakest client code is where it depends on server fields that do not exist.
5. 12 findings: 8 major (one of them medium-confidence), 3 minor, 1 nit. I
   trust seven of them strongly, four as small-but-certain, and one (the
   send/echo race) still needs a live send to confirm.

## Findings

| # | Severity | Area | Claim |
|---|----------|------|-------|
| 1 | major | sync | `/bootstrap` returns `cursor = now()` computed **after** the chat snapshot, so a message stored in that window is never returned by any `/sync` |
| 2 | major | bridge contract | The bridge sends `ephemeral` / `expires_at` / `starred`; the server parses none of them, so disappearing messages never disappear |
| 3 | major | bridge contract | `BridgeMedia` has no `voice_note`/`duration_ms`, so every audio message ppipac sends to WhatsApp is a music file, never a push-to-talk note |
| 4 | major | auth | A live WebSocket is never revalidated; session expiry is not enforced on the one channel that carries every message |
| 5 | major | privacy | One instance-wide ntfy topic carries **every** user's sender name + 200-char preview |
| 6 | major | data | Poll ballots and reactions are read-modify-write on a JSON column; two concurrent writers lose one silently |
| 7 | major | data | The locked-vault ingest queue drops the **newest** messages once full (comment says "the oldest"), with no log |
| 8 | major (med. conf.) | correctness | `send_message` sets `remote_id` after the bridge echo can already own that id → either a duplicate bubble or a 500 for a message that was sent |
| 9 | minor | realtime | A lagged WS consumer silently misses events and is never asked to resync |
| 10 | minor | scheduler | Scheduled sends retry 5× with no backoff and a 1 s tick, so a 5-second bridge outage permanently fails them |
| 11 | minor | data | `prune_bridge_events` / `prune_expired_sessions` exist, are tested, and are never called |
| 12 | nit | auth | The login/unlock rate limiter never evicts keys, so an unauthenticated caller can grow it without bound |

---

### 1. `/bootstrap` hands the client a cursor that is newer than its own snapshot

**What the code does** — `apps/server/src/api/mod.rs:1319-1342`:

```rust
let chats = storage.list_chats_with_last_message().await? ... .take(BOOTSTRAP_CHAT_LIMIT) ...
let contacts = storage.list_contacts().await?;
let whatsapp = current_whatsapp_status(&state, user_id).await?;
let cursor = rfc3339_ms(now());
```

The cursor is `now()` taken **after** the snapshot queries. `sync` then selects
`WHERE m.updated_at >= ?` (`apps/server/src/storage/mod.rs:1301`). Both clients
persist this cursor — `apps/mobile/lib/sync.ts:75`
(`void writeSyncCursor(payload.cursor)`) and
`apps/desktop/crates/core/src/sync.rs:55-57`.

**Why it is wrong** — The snapshot and the cursor are taken at different
instants, in the wrong order. A message inserted between
`list_chats_with_last_message()` and `now()` has `updated_at < cursor`, and it
is not the `last_message` of the row that was already read. So it is absent from
the snapshot *and* excluded by every future delta.

**Consequence** — A WhatsApp message that lands while the app is launching is
invisible: no inbox preview, no unread badge, no WS event (the socket is not
subscribed yet — `apps/mobile/lib/realtime.tsx:636` and `:659` are separate
effects) — the inbox effect runs `bootstrapAll()` while the socket effect
connects independently. It only appears when the user manually opens that
chat. This is exactly what a history import burst at launch produces.

**What should have been done** — Read the clock *first* and pass it to the
snapshot: `let since = now(); let chats = ...; let cursor = rfc3339_ms(since);`
so anything written after `since` is re-delivered by the next delta.

**How to verify** — Static: the cursor is provably later than the rows. Dynamic:
spawn a task that inserts a message into an existing chat in a loop while
calling `/api/v1/bootstrap`; assert that every inserted message id appears
either in `chats[].last_message` or in `/sync?since=<cursor>`. Today some ids
appear in neither.

---

### 2. Disappearing-message metadata is sent by the bridge and dropped by the server

**What the code does** — bridge side, `services/whatsapp-bridge/src/whatsapp/baileys.ts:2095-2116`:

```ts
...(ephemeral.ephemeral ? { ephemeral: true } : {}),
...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
...(message.starred === true ? { starred: true } : {}),
```

Server side, `apps/server/src/api/mod.rs:5715-5740` (`struct BridgeMessage`)
has no `ephemeral`, no `expires_at` and no `starred`, and `MessageEvent`
(:5743) does not carry them either. Serde ignores unknown fields, so they are
discarded without a warning. `models::Message`
(`apps/server/src/models/mod.rs:406-449`) has `starred` but no
`ephemeral`/`expires_at`.

**Why it is wrong** — The client already implements the feature and can never
see it: `apps/mobile/lib/beta.ts:981-984` reads `record.ephemeral` /
`record.expires_at`, and `ephemeralLabel()` (:1098-1104) renders
"Disappears in 12 min". The only surviving trace is
`raw_metadata.ephemeral_seconds` (baileys.ts:2120-2122) — a key name no client
reads, and the label checks `raw.ephemeral`, not `raw.ephemeral_seconds`.

**Consequence** — A WhatsApp chat with disappearing messages shows no timer and
nothing ever expires in ppipac; text that the sender expects to vanish in 24 h
is kept forever, in the archive and in search. Users see a promise the store
silently does not keep. WhatsApp stars also never import, so the same message
read on two clients disagrees.

**What should have been done** — Either parse the three fields into
`BridgeMessage` and store `expires_at` on `Message` (with the same
"hide after expiry" path media already has), or delete them from the bridge
contract and stop implying the feature exists. Half a contract is the worst
option.

**How to verify** — `grep -n "ephemeral\|expires_at\|starred"
apps/server/src/api/mod.rs | sed -n '1,20p'` returns only the media upload
fields; add a contract test that posts a `message` event with `"ephemeral":true`
and asserts the returned `Message` carries it (it does not).

---

### 3. Voice notes cannot be sent as voice notes

**What the code does** — the only place the ptt flag is decided,
`services/whatsapp-bridge/src/whatsapp/baileys.ts:462`:

```ts
request.media.voice_note === true,   // -> buildMediaContent(..., ptt)
```

`voice_note` is validated on the send request
(`services/whatsapp-bridge/src/server.ts:387`,
`optionalBoolean(record, "voice_note", false)`), but the server's outbound
media struct has no such field,
`apps/server/src/bridge/mod.rs:66-72`:

```rust
pub struct BridgeMedia { pub id: Uuid, pub kind: String, pub mime_type: String,
                         pub file_name: Option<String>, pub view_once: bool }
```

and it is built at `apps/server/src/api/mod.rs:1959-1965` from the stored
`Media` row. On upload, `parse_upload` (`api/mod.rs:5102-5240`) has no
`"voice_note"` arm at all, so the value the WhatsApp bridge *does* send
(`services/whatsapp-bridge/src/server-client.ts:154-156`) lands in `_ => {}`.

**Why it is wrong** — `ptt` is only ever `true` if `media.voice_note` is true,
and no code path can ever set it. The field is dead on both ends of the wire,
and `duration_ms` is dropped the same way (`baileys.ts:1960` always receives
`null`).

**Consequence** — The mobile composer offers "Voice note"
(`apps/mobile/components/composer.tsx:437` → `pickAudio()` →
`uploadAsset(..., kind: "audio")`). On the recipient's WhatsApp it arrives as a
regular audio file, not a voice note: no waveform bubble, no inline play, and it
looks like a forwarded MP3. Forwarding an incoming WhatsApp voice note has the
same effect.

**What should have been done** — Add `voice_note: bool` and `duration_ms` to
`BridgeMedia`, persist them on `Media` (the column set already has
`duration_ms`; add `voice_note`), and parse `voice_note` in `parse_upload`.

**How to verify** — `grep -n "voice_note" apps/server/src` returns nothing but
a pref key. Add a test that uploads `voice_note=true`, sends to a mock bridge
and asserts the request body contains `"voice_note": true` (today it cannot).

---

### 4. A WebSocket outlives the session that opened it

**What the code does** — `apps/server/src/ws/mod.rs:108-109` claims:

```rust
/// Close every socket opened with this session token (logout, lock,
/// expiry). The socket loop also revalidates periodically as a fallback.
```

There is no periodic revalidation. `handle_socket` (:135-190) selects on
`revocations.recv()`, `socket.recv()` and `events.recv()` — no timer, no second
`validate_token`. `revoke_session` is called from exactly two places,
`api/mod.rs:1234` (`lock`) and `:1243` (`logout`); nothing revokes on expiry
(`grep -rn "revoke_session" apps/server/src` → 3 hits, all listed here).

**Why it is wrong** — The token is checked once, at upgrade
(`ws/mod.rs:37-53`), and never again. `validate_token` deletes an expired row
when the token is *presented* (`auth/mod.rs:758-767`), but a socket never
presents it again. The comment asserting a fallback is false, which is how a
reader (and a future fixer) is misled.

**Consequence** — With `SESSION_TTL_DAYS=30`, a device that is signed out
elsewhere, revoked, or past its 30-day expiry keeps a live subscription to
`message.new` and receives every incoming message's text. The expired session is
rejected by the next HTTP call, so the app looks "signed out" while the socket
still streams.

**What should have been done** — Either revalidate every N minutes inside the
loop (`tokio::time::interval` + `validate_token`) and break on failure, or
revoke sockets from the session-expiry path, and make the doc comment true.

**How to verify** — Open a WS with a valid token, then
`UPDATE sessions SET expires_at = 0`; POST a message event. Today the socket
receives it while `GET /api/v1/auth/session` with the same token answers 401.

---

### 5. Every user's message preview goes to one shared ntfy topic

**What the code does** — `apps/server/src/api/mod.rs:1101-1103`:

```rust
if ntfy {
    crate::notify::spawn(state.config.clone(), title.clone(), body.clone());
}
```

`notify::publish` posts to `config.ntfy_url` with `config.ntfy_topic`
(`apps/server/src/notify.rs:57-70`) — both process-wide, not per user. The body
is built in `notification_text` (`api/mod.rs:882`, `:903`) as
`format!("{name}: {content}")` with a 200-character preview.

**Why it is wrong** — Nothing in the topic or the payload is scoped to the
recipient. `max_users` allows 1000 accounts and the lobby exists for multi-user
instances, so "one instance, several accounts" is a supported mode; `docs/
DEPLOYMENT.md:64-69` tells the operator to use a single topic and have phones
subscribe to it. Any subscriber sees all accounts' notifications.

**Consequence** — On a two-account instance, user A's phone shows
"Bob: the offer is 4.2k" from user B's WhatsApp. That is a cross-account content
leak over a third-party relay, and the leak includes contact/group names in the
title. `notifications.mode` only gates *whether* a message is published, not
*who* can read it.

**What should have been done** — Derive the topic per user
(`format!("{base}-{user_id}")` or a per-user random suffix stored in
preferences), or make the payload content-free as `docs/FEATURE-IDEAS.md:483`
already promises. The FCM path is correctly per-token; ntfy is not.

**How to verify** — Register two users, point `NTFY_URL` at the existing
`mock_ntfy` test server, send a message to the second user; the mock receives
one POST whose `message` field contains that text and whose `topic` is the
shared one.

---

### 6. Poll ballots and reactions lose one writer

**What the code does** — `apps/server/src/storage/mod.rs:1765-1809`
(`vote_poll`): `get_message` → mutate `poll.votes` in memory → `set_poll`, which
is a blind `UPDATE messages SET poll_json = ...` (:1733-1741). `react_message`
is the same shape at `api/mod.rs:4461-4503`: `load_message` → `reactions.retain`
+ `push` → `storage.set_reactions` → blind
`UPDATE messages SET reactions = ?` (storage/mod.rs:1556-1561).

**Why it is wrong** — No transaction, no compare-and-swap, no per-message lock.
Two requests that overlap between the read and the write both start from state
N; the second write wins and the first writer's change is gone. The design is
the "lost update" pattern the code avoids everywhere else (the scheduler claims
rows atomically; message insert catches unique violations).

**Consequence** — Two accounts voting in a lobby poll at the same moment, or two
people reacting to a group message in the same second: one ballot/chip silently
vanishes and every client is broadcast the truncated result. It is silent —
there is no log, no retry, and the voter's own client shows the vote it thinks
it cast.

**What should have been done** — Store rows, not a JSON blob: `poll_votes(
message_id, voter_id, option_id)` and `reactions(message_id, sender_id)` with a
unique key, then a single `INSERT ... ON CONFLICT` per action. If the blob must
stay, do `UPDATE ... WHERE updated_at = ?` and retry on zero rows affected.

**How to verify** — A test that issues two `vote_message` calls joined with
`tokio::join!` and asserts the stored poll has both votes; today it can hold
one. The same test with two `react_message` calls, different users.

---

### 7. The locked-vault queue drops the newest messages, not the oldest

**What the code does** — `apps/server/src/local.rs:95-105`:

```rust
/// Hold one inbound bridge message for a locked vault. Bounded like the
/// local queue: a very long offline stretch drops the oldest context
/// rather than eating the heap.
pub async fn push_bridge(&self, user_id: Uuid, item: PendingBridgeMessage) {
    let mut bridge = self.bridge.lock().await;
    let entries = bridge.entry(user_id).or_default();
    if entries.len() < 500 { entries.push(item); }
}
```

`if len < 500 { push }` keeps the first 500 and refuses everything after. The
comment says the opposite, and there is no `tracing::warn`.

**Why it is wrong** — For a lock-and-replay queue the newest items are the ones
worth keeping: the vault is locked now and unlocks in minutes, so the messages
just before unlock are the ones the user is about to care about. The code keeps
the stalest context and discards the most recent.

**Consequence** — With the default 15-minute auto-lock (`UNLOCK_IDLE_MINUTES`),
a phone in a pocket whose vault locked overnight queues bridge events in memory;
past 500 the rest are dropped, and `queue_locked_event`
(`api/mod.rs:964-1010`) has *already* sent a push notification for each of them.
The user is notified about messages that will never exist, and they are gone
from the archive — not deferred, not stored.

**What should have been done** — `if entries.len() >= 500 { entries.remove(0); }`
before pushing (a `VecDeque` makes it O(1)), plus a warn with the user id and
drop count. The same fix applies to `LocalQueue::push` (:114-120).

**How to verify** — Unit test: push 501 `PendingBridgeMessage`s with distinct
ids and assert `take_bridge()` still contains the 501st; today it contains the
first 500.

---

### 8. `set_remote_id` after the send races the bridge's own echo

**What the code does** — `apps/server/src/api/mod.rs:2003-2012`: the message is
inserted with `remote_id: None`, the bridge is awaited, then
`storage.set_remote_id(message.id, &result.remote_message_id)` (:2007-2010). That helper is
a blind `UPDATE messages SET remote_id = ?` with no conflict handling
(`storage/mod.rs:1446-1456`), while the table has `UNIQUE(chat_id, remote_id)`
(:189). The bridge emits the same message back as a `message` event with
`direction: "outgoing"` (baileys.ts:2100) and the server's lookup in
`handle_bridge_message` is by `remote_id` (`api/mod.rs:6400-6404`), which the
pending row does not have yet.

**Why it is wrong** — Whichever side wins, one of two bad outcomes is produced:
the echo lands first → a second row is created for the same WhatsApp message and
`set_remote_id` then violates the unique index → 500 to the client;
`set_remote_id` lands first → correct, but the code does nothing to guarantee
that order.

**Consequence** — Intermittently, sending a message on WhatsApp shows "failed"
for a message that was actually delivered (the local row stays `pending`), so
the user retries and duplicates it on the network. Or a duplicate bubble appears
with one copy unsendable/undeletable because it has no remote id.

*Confidence note*: the ordering depends on Baileys' emit timing for same-socket
sends, which I could not observe here. The server's own comments assume the echo
exists (`api/mod.rs:6418`, `:6440`, test at `:16923`), which is why I report it.

**What should have been done** — Make `set_remote_id` conflict-aware: on a
unique violation, adopt the existing row (merge status/media into the pending
row, or delete the pending one and return the existing id) instead of failing.

**How to verify** — A test that inserts an outgoing row via the bridge event
first, then calls the send path with the same remote id, and asserts the API
returns 201 with one row; today it returns 500.

---

### 9. A lagged WebSocket consumer is told nothing

**What the code does** — `apps/server/src/ws/mod.rs:185`:

```rust
Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
```

The 1024-slot broadcast channel (`state.rs:84`) drops the oldest entries for a
slow receiver. The loop ignores `Lagged` and keeps the socket open.

**Why it is wrong** — The module doc says events are hints and "clients refetch
after reconnect" (:4). After a lag there is no reconnect, no `sync` hint, and no
error frame — the client's cache is now permanently divergent while the UI
reports `live`. If the dropped frame happened to be the `sync` hint the server
sends for a history burst (`api/mod.rs:6540-6552`), nothing triggers a delta.

**Consequence** — A phone that was briefly slow (GC, backgrounded socket thread)
misses new messages for that chat until something else forces a sync. The
inbox shows a stale preview with no error anywhere.

**What should have been done** — On `Lagged`, send
`{"type":"sync","data":{"reason":"lagged"}}` to that socket (the client already
coalesces these, `realtime.tsx:190-199`) or close the socket so the client's
backoff reconnects and deltas.

**How to verify** — A test with a receiver that sleeps while 1100 events are
published, then asserts the socket received a resync frame; today it receives
neither the events nor any signal.

---

### 10. Scheduled messages die after a 5-second outage

**What the code does** — `apps/server/src/scheduler.rs:36`
(`const MAX_SEND_ATTEMPTS: i64 = 5;`), a 1-second ticker (:45), and
`db.requeue_scheduled` (`db.rs:1137-1153`) which sets `claimed_at = NULL` and
`status='pending'` on any failure. `claim_due_scheduled` (:1093-1118) then
re-selects it on the very next tick because `send_at <= now`.

**Why it is wrong** — Five attempts at one attempt per second is a five-second
budget. There is no backoff and no distinction between "the bridge is
restarting" and "the chat is gone" — both consume the same budget. The error
code is only stored in `last_error`.

**Consequence** — A send-later message scheduled for 09:00 while the WhatsApp
bridge restarts (a routine reconnect) is marked `failed` within seconds and
never delivered; the user sees a red row and must press Retry manually. Same for
a transient vault/storage hiccup.

**What should have been done** — Exponential backoff with a deadline (e.g.
retry at 30 s, 2 min, 10 min, 1 h until +6 h), and treat
`bridge_unavailable`/`locked` as not counting against the attempt budget.

**How to verify** — A test that makes the bridge fail and ticks five times
1 s apart: the row reaches `failed` after ~5 s (`scheduler::tick` is public for
exactly this).

---

### 11. Two pruning jobs exist, are tested, and are never scheduled

**What the code does** — `db.rs:645` `prune_expired_sessions` and `db.rs:696`
`prune_bridge_events`, the latter with a passing test at `db.rs:2165`. Neither
has a caller outside tests: `grep -rn "prune_expired_sessions\|prune_bridge_events"
apps/server/src` returns the definitions plus that test.

**Why it is wrong** — `bridge_events` gets one row per ingested bridge event
(`record_bridge_event`, `db.rs:677-694`) and the bridge only retries for seconds
(`RETRYABLE_STATUSES` + backoff capped at 8 s). The table therefore keeps every
event forever for a dedupe window that needs minutes. `sessions` keeps rows
whose expiry `validate_token` handles one at a time, on presentation.

**Consequence** — On a busy WhatsApp account (hundreds of events/day) the dedupe
table grows without bound and the `idx_bridge_events_received_at` index with it;
a small instance sees it in the DB file size over months. The presence of a
tested pruner makes it look like retention is handled.

**What should have been done** — Call both from the existing scheduler tick (hourly,
`now - 24h` for bridge events), or drop the functions so the absence is visible.

**How to verify** — `grep -rn "prune_" apps/server/src/scheduler.rs` → empty.

---

### 12. The auth rate limiter never forgets a key

**What the code does** — `apps/server/src/auth/mod.rs:313-326`:

```rust
let entries = attempts.entry(key.to_owned()).or_default();
entries.retain(|at| now.duration_since(*at) <= self.window);
if entries.len() >= self.max { return false; }
entries.push(now);
```

Entries are pruned per key, only when that key is checked again. Keys are
`register:{username}`, `username:{username}`, `login:{username}` — all
attacker-chosen (`auth/mod.rs:443`, `:563`, `:669`).

**Why it is wrong** — A map keyed by unauthenticated input with no global
eviction is an unbounded allocation: one `POST /auth/username` per guessed name
adds a permanent `HashMap` entry holding a `Vec<Instant>`.

**Consequence** — A trivial loop of `/api/v1/auth/username` calls grows server
memory for as long as the process lives; the limiter that exists to slow that
endpoint down is itself the growth vector. Slow, but it never recovers.

**What should have been done** — Sweep the map on insert when it exceeds a size
cap, or key by remote IP for the endpoint-level budget and keep per-username
only for the short window.

**How to verify** — A test that calls `check` with 100 000 distinct keys and
asserts the internal map length stays bounded (it does not today).

---

## What I deliberately did not judge

- **`?reveal=1` on view-once media** (`api/mod.rs:5380-5386`). It looks like a
  bypass, but it is the documented owner-archive reveal, covered by
  `view_once_media_is_gone_after_first_view_but_revealable` (:9129). Design
  choice, not a defect.
- **The instance-wide `NTFY_TOPIC` for a *single-user* deployment** — fine, and
  that is what `deploy/` describes. Finding 5 is about the multi-account case,
  which the same binary supports.
- **Storing the bare DEK in SecureStore** (`apps/mobile/lib/quick-unlock.ts:197-206`).
  Documented trade-off with an opt-out (`meta.auto`), not a bug.
- **`apps/mobile/lib/app-update.ts` resume logic.** I read it end to end and
  could not break it: the partial key covers URL+versionCode+sha256, `HEAD`
  `Accept-Ranges` is required before resuming, and a mismatch is caught by the
  SHA-256 check anyway.
- **`downloads.rs`.** Range parsing, 416, symlink escape and traversal are all
  correct and tested; no findings.
- **Bridge token scoping** (`bridge_group_for_token`, `require_group`,
  `bridge_events` account resolution). The group check, the account-owner
  resolution and the "legacy events are WhatsApp-only" rule are correct, and
  `config.rs:109-117` refuses identical tokens.
- **`apps/web` and `apps/desktop` UI behaviour** beyond the two code paths above
  (`sync.rs` cursor use, the shared `/sync` contract). Their rendering, routing
  and state were not reviewed.
- **`services/bridge-chat` and `services/bridge-meta` adapters.** I checked the
  event envelope shape against the server but did not audit each adapter's
  protocol handling; a Telegram/Discord-specific bug would not be in this list.
- **Search index, rules engine, crypto primitives.** Read the lock/cache
  interaction (the index is dropped on lock, `state.rs:195`) and the HMAC/AEAD
  helpers; nothing reportable, but neither was audited line by line.
- **Performance and load.** The WS fan-out delivers every user's event to every
  socket in-process before filtering; with a few thousand sockets that is real
  CPU, but I have no measurement, so I am not claiming it.
