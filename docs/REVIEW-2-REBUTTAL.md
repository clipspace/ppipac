# Review 2 — rebuttal

Round 1 reviewed `beta` @ `4ad0b26`. The working tree now has uncommitted
edits from other agents in `apps/mobile/{components,lib}`,
`services/whatsapp-bridge/src/whatsapp/{baileys,normalize}.ts` and
`apps/desktop`. I re-read every `file:line` below in the current tree; where a
citation moved, the number here is the current one (`baileys.ts` moved ~8
lines down). No source was modified to write this.

Method: for each finding I opened the cited code, then its callers, then asked
whether the consequence can occur on *this* deployment. Four findings are real
but smaller than stated; eight are correct and I concede them, several with a
part round 1 missed. **None is refuted** — round 1's code reading is accurate.
Its errors are in the middle step: what happens *after* the code it quoted.

One housekeeping note: several `storage/mod.rs` line numbers in round 1 are
80–170 lines low (`set_remote_id` is at 1529, not 1446; `set_reactions` at
1633, not 1556; `set_poll`'s `UPDATE` at 1817, not 1733). The code is exactly
what round 1 says it is; only the numbers drifted, and I use current ones.

| # | Verdict | One line |
|---|---------|----------|
| 1 | CONCEDED | Right, and the window is *wider* than stated — the snapshot is N+2 queries, not one. |
| 2 | CONCEDED | Right; the timer is still recoverable from `raw_metadata`, so no backfill. |
| 3 | CONCEDED | Right, and the fix as written will not produce a voice note. |
| 4 | OVERSTATED | 1 of 3 triggers is real; it needs a socket open for 30 continuous days. |
| 5 | OVERSTATED | Real leak, but default `MAX_USERS=1`; conditional on an opt-in. |
| 6 | CONCEDED | Right; wrong trigger, and the proposed fix is 100× the cheapest one. |
| 7 | CONCEDED | Right about the code; wrong about how the queue fills. One consequence missed. |
| 8 | OVERSTATED | The required interleaving is one scheduler hop vs. one WAN round trip. |
| 9 | OVERSTATED | Mobile repairs a lag on every foreground ≥30 s; the doc/code contradiction is the real bug. |
| 10 | CONCEDED | Accurate; a transport error should not spend the budget, not merely backoff. |
| 11 | CONCEDED | Accurate and minor; ~150 B/event, O(log n) lookups, so disk only. |
| 12 | CONCEDED | Accurate nit; one line fixes it. |

---

### 1. `/bootstrap` cursor — **CONCEDED**, window wider than claimed

`apps/server/src/api/mod.rs:1338` is `let cursor = rfc3339_ms(now());`, after
the snapshot. `messages_since` selects `updated_at >= ?`
(`storage/mod.rs:1298-1320`, called at `api/mod.rs:1371`), so a row committed
before the cursor and after it was read is returned by neither. Confirmed.

The critic understates the window. `list_chats_with_last_message` is not one
query: `storage/mod.rs:891-927` fetches the chat rows at `:917`, then loops
`let last_message = self.last_message(chat.id).await?` at `:926` — **one
statement per chat**, and the N+1 runs over *all* chats, before the endpoint's
`.take(BOOTSTRAP_CHAT_LIMIT)` at `api/mod.rs:1323`. So the snapshot instant is
per-chat, and the number of statements before `now()` is `N + 2` (N last
messages, contacts, WhatsApp status). With the 300–800 chats a WhatsApp
history import typically produces, that is 302–802 serial round trips —
tens of milliseconds, not "a millisecond". A message that lands in a chat the
loop has already visited is missed by the snapshot, and it is missed by every
delta too, because the cursor is later than it.

Two things keep this from being data loss, and both matter for severity:

- the row is stored; opening the chat runs `GET /chats/:id/messages` and shows
  it. What is lost is the inbox preview and the unread badge;
- it self-heals on the next reconnect (`realtime.tsx:200` → `runDelta`) or on
  any return from ≥30 s in the background (`realtime.tsx:710-717`). There is no
  polling by design (`sync.ts:1-3`: "one bootstrap at launch, then the
  WebSocket … No polling"), which is why the launch burst is the bad case.

The critic's fix (read the clock first) is correct and cheap: re-delivered rows
are absorbed by `mergeChats`/`mergeDeltaMessages` (`sync.ts:43-60`), and the
API contract already says merge idempotently (`docs/API.md:738`). I would add
one line to it: subscribe before sending `ready` (see *What round 1 missed*),
because the gap between "snapshot read" and "socket actually subscribed" is
what makes the loss window end later than `now()`.

### 2. Disappearing metadata — **CONCEDED**, but nothing needs backfilling

Confirmed exactly: `BridgeMessage` (`api/mod.rs:5743-5766`) has no
`ephemeral`, no `expires_at`, no `starred`; serde's default drops them; the
client reads them (`apps/mobile/lib/beta.ts:978-984`) and renders
`ephemeralLabel` (`:1098-1104`) for a value that never arrives.

What round 1 missed, and it changes the cost: the timer is **not lost**.
`raw_metadata` is stored verbatim and encrypted (`storage/mod.rs:1127-1128`)
and the bridge writes `ephemeral_seconds` into it
(`services/whatsapp-bridge/src/whatsapp/baileys.ts:2137`). So every affected
row in the archive already carries its own timer; a client-only change
(`expires_at = timestamp + raw_metadata.ephemeral_seconds`) renders the label
today, and no migration or re-import is needed. Only *hiding* the body at
expiry needs the server.

Defence by documented intent, which is legitimate here because the intent is a
policy decision and it is written down:
`docs/CHAT-PARITY.md:146` (row 22, marked P0) states the design — "show the
timer, hide the body at expires_at, keep the row archived with owner reveal —
the retention differentiator, stated in the UI. Do not silently keep it
visible." The same cell already records that `BridgeMessage` drops the fields.
So this is not an unnoticed leak; it is a known P0 that slipped the queue.
Being tracked does not make it not broken — hence CONCEDED, not dismissed.

Two corrections to the finding:

- **`starred` is not the same field on both sides.** ppipac has its own star
  (`POST /messages/{id}/star`, `Message.starred`), and `/messages/starred`
  (`api/mod.rs:187`, `:4331-4346`) is the user's curated list. Importing
  WhatsApp's star onto the same column would mix two different
  intents and let a history replay flip a flag the user set here. Keep it in
  `raw_metadata` (e.g. `source_starred`) or apply it only on first insert.
- **The fix should not reuse the media-expiry path.** Round 1 points at "the
  same hide-after-expiry path media already has"; that path
  (`api/mod.rs:4946-4947`) *refuses the bytes* rather than hiding text. Row 22
  says keep the row and hide the body. The right shape is a
  `hide_deleted_content`-style read-time scrub (`storage/mod.rs`, applied in
  `messages_since` and `last_message`), not deletion.

### 3. Voice notes — **CONCEDED**, and the proposed fix will not work

Confirmed: `ptt` is fed only by `request.media.voice_note === true`
(`baileys.ts:463`), `BridgeMedia` has no such field (`bridge/mod.rs:66-72`),
`parse_upload` has no `voice_note` arm (`api/mod.rs:5054-5200`), and the
mobile recorder uploads `audio/mp4` as kind `audio`
(`components/composer.tsx:580-587`). The field is dead at both ends.

Two things round 1 missed, one of which makes it worse:

- `docs/CHAT-PARITY.md:128` (row 14) claims the current state already
  "send[s] as `ptt` with duration (`WA/whatsapp/baileys.ts::buildMediaContent`)".
  That is false, in the same way `ws/mod.rs:108` is false. The parity table
  says row 14 works; it does not. A reader — or the next fixer — is misled
  twice.
- `services/whatsapp-bridge/src/whatsapp/media.ts:65-67` documents the seam
  deliberately: "The server's MediaRef has no voice_note column and its legacy
  upload route drops the waveform, so the bridge re-attaches what it already
  knows." So the *inbound* direction was a conscious stopgap. The outbound
  direction has no such note and no such stopgap; nobody noticed it.

The fix as written is incomplete. Adding `voice_note` yields
`{ audio, mimetype: "audio/mp4", ptt: true }` (`baileys.ts:2522-2532`).
WhatsApp's own push-to-talk payloads are ogg/opus; a ptt-flagged mp4 is at
best rendered inconsistently by recipients and at worst rejected. The honest
fix is two parts: transcode (or record) to ogg/opus, *and* set `ptt`. That
also explains why `duration_ms` is missing from `BridgeMedia` while the wire
media ref already carries it inbound (`normalize.ts:246`) and the column exists
(`models/mod.rs:382`): the outbound struct was never finished, not just
under-populated.

### 4. WebSocket outlives its session — **OVERSTATED**

The code claim is true: `ws/mod.rs:108-109` says the loop "revalidates
periodically as a fallback", `handle_socket` (`:135-190`) selects on
`revocations`/`socket`/`events` only, and `validate_token`
(`auth/mod.rs:758-767`) deletes an expired row only when presented.

The consequence sentence lists three triggers. I checked all three:

- **"signed out elsewhere"** — does not exist. The auth routes are
  `register`, `username`, `login`, `unlock`, `vault`, `lock`, `logout`,
  `session` (`api/mod.rs:99-107`); there is no session list and no revoke-other.
  The only way to sign out a token is with that token, and that path *does*
  revoke the socket (`api/mod.rs:1243`).
- **"revoked"** — covered. `revoke_session` is called on `lock` (`:1234`) and
  `logout` (`:1243`), which are the only two revocation paths in the product.
- **"past its 30-day expiry"** — real, and the only real one. `SESSION_TTL_DAYS`
  defaults to 30 (`config.rs:118`). The socket must stay *continuously* open
  for 30 days; a phone socket does not (background, network change, reconnect),
  so the realistic holder is a desktop client with auto-lock disabled
  (`system.auto_lock_minutes` may be `None`, `prefs.rs:232-240`).

Further: "receives every incoming message's text" also needs the vault to be
unlocked. After the idle window the reaper emits `Locked` within 30 s
(`auth/mod.rs:246-267`), and the listener stops the bridge session before
broadcasting (`state.rs:194-204`), so a locked vault puts nothing on that
socket. And the client on that socket has already received `vault.locked` and
wiped its UI.

So: real defect, roughly 1/3 of the stated triggers, and the case needs 30 days
of uptime. What is *not* overstated is the comment. A false security invariant
in the file a future fixer will trust is the bug worth fixing first; then the
interval, or a `revoke_session` from the session-expiry sweep (which is finding
11's unbuilt pruner).

### 5. ntfy topic — **OVERSTATED** (conditional on a non-default config)

Confirmed: `api/mod.rs:1106` calls `notify::spawn` with the process-wide
`config.ntfy_topic` (`notify.rs:53-90`), the body is
`"{name}: {preview}"` capped at 200 chars (`notify.rs:21`,
`notification_text` at `api/mod.rs:883-916`), and FCM beside it is per-token
(`api/mod.rs:1112-1120`). On a shared topic every subscriber sees everything.

The numbers that decide the severity:

- `DEFAULT_MAX_USERS: u32 = 1` (`config.rs:16`) and the shipped
  `deploy/.env.example:19` pins `MAX_USERS=1`; `NTFY_URL`/`NTFY_TOPIC` are
  commented out in the same file. On the default install the topic carries
  exactly one account, which is round 1's own carve-out (`:484-485`).
- The leak requires an operator to set `MAX_USERS>1` **and** configure ntfy.
  When they do, it is total — 100 % of that instance's bridge *and* lobby
  notifications, contact/group names in the title.

Defence by documented intent: `docs/DEPLOYMENT.md:61-70` prescribes one topic
and one manual subscription, and `docs/BEEPER-FEATURE-INVENTORY.md:134` already
records that "content **is** in the push payload today" (marked `no` for
"no content"). It is disclosed, not hidden. Disclosed is not safe, so it stays
a finding — but a conditional one, not a default one.

The proposed fix is the expensive one. A per-user topic suffix means every
device must be hand-subscribed to a different topic (there is no ntfy
self-subscription client in the app), and the operator must distribute suffixes
— while `docs/FEATURE-IDEAS.md:483` already promises the cheap version:
content-free payloads. Dropping `preview()` and sending `"ppipac"` +
`media_body`-style generic text costs ~10 lines and closes the leak for every
subscriber, including a misconfigured shared topic. Do that first; keep the
per-user topic as the opt-in for people who want previews on the lock screen.

### 6. Poll ballots and reactions — **CONCEDED**, wrong trigger, over-built fix

Confirmed: `vote_poll` reads at `storage/mod.rs:1848-1851` and writes a blind
`UPDATE messages SET poll_json` at `:1817`; `react_message` reads at
`api/mod.rs:4444`, mutates, and writes blindly (`storage/mod.rs:1633-1649`);
`handle_poll_event` (`api/mod.rs:6822-6843`) has the same shape. No
transaction, no CAS, no per-message lock. Two writers starting from state N
lose one, silently.

Round 1's example ("two accounts voting in a lobby poll") is the *least* likely
trigger. The likely one needs no lobby: a WhatsApp group poll. Every ballot
arrives as its own `poll_update` (`baileys.ts:1354-1365`), i.e. its own
`POST /bridge/events`, its own task, its own read-modify-write. Three people
voting inside a second is ordinary group behaviour.

But the damage is uneven, and that is the part round 1 missed:

- **Native polls self-heal at the tally level.** Each event carries the
  bridge's full ballot map (`publishBallots`, `baileys.ts:1354-1365`), and
  `merge_native_poll` takes `incoming` (`api/mod.rs:6860-6868`). If a write is
  lost, the next ballot's full-state write repairs the counts. Our own chip is
  still lost (`merge_native_poll` keeps `existing.votes`, which came from the
  stale read), so the UI shows no vote where the user voted.
- **Local polls never heal.** `recompute_totals` derives totals from `votes`
  for non-native polls (`models/mod.rs:1073-1091`), so a lost vote is a lost
  vote and a wrong bar, permanently.
- **Reactions never heal.** A lost chip stays lost until that sender reacts
  again.

Fix critique: `poll_votes(message_id, voter_id, option_id)` and a
`reactions(message_id, sender_id)` table is a schema migration across encrypted
columns (`poll_enc`), an export/import change and a read-path rewrite — for a
race whose window is one handler between two round trips (~0.1–1 ms). The
cheap correct fix is a per-`(user, message)` async mutex held across
read+modify+write in all three call sites, which also serialises the HTTP and
bridge paths against each other — something the "store rows" shape does not do
without wrapping them in a transaction anyway. If you want the state to be
checkable, round 1's own second option (CAS on `updated_at`, retry on zero
rows) is enough and needs no new table.

### 7. Locked-vault queue — **CONCEDED**; the code is wrong, the story is not

Confirmed: `local.rs:98-104` keeps the first 500 and refuses the rest, while
the comment (`:95-97`) promises the opposite. No `tracing::warn`. The
`LocalQueue::push` twin at `:111-118` has the same inversion.

Round 1's scenario does not hold, and I checked this one carefully because it
is the emotionally strongest claim in the review. "A phone in a pocket whose
vault locked overnight queues bridge events in memory": the reaper
(`auth/mod.rs:270-280`) runs `sweep()` every 30 s, `sweep` emits
`UnlockEvent::Locked` (`:264-266`), the listener calls
`bridge.stop_session` *before* it broadcasts (`state.rs:194-204`). A locked
vault does not have a connected WhatsApp session, so it does not accumulate
500 bridge messages. What the queue actually absorbs is the few seconds
between the last read and the disconnect, or the whole night if
`stop_session` fails (logged at debug, `state.rs:198-202`, then continues).

The paths that *can* overflow it:

- `LocalQueue::push` (`:111-118`), fed by other ppipac users in a
  multi-account instance (`local.rs:296-299`). No bridge to stop, no reaper.
  A hostile or looped peer fills 500 and the newest are dropped.
- a bridge whose `stop_session` call fails, and which then keeps delivering.

And one consequence round 1 missed, which makes the defect worse than
described: `queue_locked_event` pushes first and then records the dedupe row
*unconditionally* (`api/mod.rs:981-991`, then `:1020-1023`). A message refused
by the full queue is still recorded as applied: the dedupe table says the event
was handled, the archive has no row for it, and nothing in the system knows a
message went missing. That also poisons recovery — the bridge retries 5xx and
timeouts (`events.ts:47`, `:216-277`), so if the first 200 was lost after the
push, a second delivery of the same `event_id` is answered `{"duplicate":true}`
(`api/mod.rs:6046-6052`) and discarded. In the ordinary drop path the bridge
does not retry (the handler answers 200 `{"queued":true}`), so the loss is
simply permanent and invisible.

Fix: round 1's `remove(0)` + warn is right, but the drop should be counted and
logged inside the lock, and `record_bridge_event` should not run when the push
was refused — otherwise the queue can be correct and the event is still
unrecoverable.

### 8. `set_remote_id` vs. the echo — **OVERSTATED**

Confirmed the shape: insert with `remote_id: None` (`api/mod.rs:1879-1900`),
await the bridge, `set_remote_id` (`:1958-1961`) is a blind update
(`storage/mod.rs:1529-1540`), and the table has `UNIQUE(chat_id, remote_id)`.
The echo is real — `messages.upsert` is not filtered by `fromMe`
(`baileys.ts:817-820`, direction at `:2115`) — and the lookup is by
`remote_id` only (`api/mod.rs:6400-6404`).

Why "intermittently" is wrong: the statement after the bridge awaits is
`set_remote_id` itself (`api/mod.rs:1958-1961`). The echo is a *different*
HTTP POST, created from `messages.upsert` for a message WhatsApp relays back
after `await sock.sendMessage(...)` resolved and returned (`baileys.ts:482-490`).
So for the echo to win, it must be created and processed inside the one
scheduler hop between the send response and that update — while the echo
itself needs one relay round trip (tens to hundreds of ms). The window is
microseconds against a WAN hop. Not zero (executor saturation or sqlite write
contention can pause the handler for an unbounded time), but not "intermittent".

Two server-side interleavings are already handled correctly, by design —
which is worth saying because it shows the seam is not unconsidered:

- echo after `set_remote_id`: the echo's own lookup finds the row and takes the
  merge/promote path (`api/mod.rs:6400-6460`);
- echo's lookup returns `None`, then `set_remote_id` commits, then the echo's
  insert trips the unique index: `insert_message` adopts the existing row
  (`storage/mod.rs:1147-1163`) instead of failing;
- and on the client, if the WS echo arrives before the POST resolves,
  `replaceOptimistic` drops the temp row and keeps the echo
  (`message-cache.ts:188-202`).

Only the third ordering — echo fully committed first — breaks, and that needs
the send handler to be paused across the echo.

The fix is wrong even for that ordering. Adopting the echo row on conflict and
returning 201 leaves the pending row in the database (the update failed, but
nothing deleted `R1`) and leaves the client's optimistic row patched to
`failed` (`chat/[id].tsx:712-731` keeps it on any error). The user then has one
failed bubble and one delivered bubble, permanently, and the next bootstrap
loads both. Correct: on a unique violation, delete the pending row (or merge
its media/status into the echo row) and return the existing one.

### 9. Lagged WebSocket consumer — **OVERSTATED**

Confirmed: `ws/mod.rs:185` swallows `Lagged` (and `:156` does the same for
revocations), broadcast capacity 1024 (`state.rs:84`).

The consequence claim — "permanently divergent while the UI reports `live`" —
does not survive the client. Every reconnect runs `runDelta`
(`realtime.tsx:200`), and every return from ≥30 s in the background runs it
too (`:710-717`). A receiver lags when it stops draining, which on mobile
means the app was frozen or backgrounded — exactly the condition those two
paths repair.

The ring is global, though, which cuts both ways. `Lagged` fires after 1024
events are pushed while that socket is not draining — including other users'
events, filtered out after the fact (`ws/mod.rs:178-185`). So on a busy
multi-user instance the arm fires often, sometimes having missed nothing of
that user's own. The condition is common; the *consequence* is not.

What *is* worth fixing is the contradiction: `docs/API.md:817` promises "Slow
consumers are dropped rather than allowed to block the bridge pipeline", and
the code's own comment (`ws/mod.rs:183-185`) says the opposite — "keep waiting
without closing the socket". One of them is a lie, and the doc is the one a
reader relies on to argue that a missed event forces a reconnect. Send the
`sync` hint on `Lagged` (the client already collapses hints,
`realtime.tsx:203-212`) and make both statements true.

Also: round 1's alternative ("close the socket") would be wrong here, for the
same reason — a socket that lagged because of *other* users' events would be
closed and reconnect for nothing. The hint is the right fix, not the close.

### 10. Scheduled sends — **CONCEDED**

Confirmed and worse than "5 s": `MAX_SEND_ATTEMPTS = 5` (`scheduler.rs:36`),
1 s ticker (`:45`), `claim_due_scheduled` increments `attempts` and selects
`send_at <= now` (`db.rs:1099-1118`), `requeue_scheduled` clears `claimed_at` and
leaves `send_at` in the past (`db.rs:1143-1159`). The re-selection needs no
waiting at all — the tick is the only pacing, so a bridge whose port is closed
(connection refused, instant error) burns the whole budget in **five
ticks**, i.e. ≤5 s. A bridge that accepts and hangs survives longer, bounded by
the reqwest timeout; so the failure mode is specifically "the bridge process is
restarting", which is what round 1 said.

Conceded as minor, with one correction to the fix: backoff alone does not fix
this. The budget has to stop counting transport errors. A restart that lasts
20 s will still fail 5 attempts if each attempt is 4 s of retry backoff and
`bridge_unavailable` spends budget. Classify the error first, then backoff.

Not silent, which is why minor is the right rating: the fifth attempt
broadcasts `scheduled.updated` with `failed` + the code
(`scheduler.rs:97-104`), and `/scheduled/{id}/retry` exists
(`api/mod.rs:171`), so the user has a red row and a button.

### 11. Uncalled pruners — **CONCEDED**, sized

Confirmed: `prune_expired_sessions` (`db.rs:645`) and `prune_bridge_events`
(`db.rs:696`) have no caller outside the test at `:2165`; `record_bridge_event`
inserts one row per applied event (`:677-694`) with no retention.

Sizing, since "minor" should be a number: a `bridge_events` row is
`account_id` (36) + `event_id` (~30) + `user_id` (36) + `received_at` (8) plus
SQLite overhead ≈ 120–160 B, plus an index entry. At 500 ingested events/day
that is ~182k rows/year ≈ **27 MB/year**; at 5000/day, ~270 MB/year. The
lookups do not degrade — `bridge_event_exists` is a `COUNT(*)` on the primary
key (`db.rs:660-670`) — so this is disk, not latency, and "months" is fair for
a small instance but visible within a quarter for a busy one. `sessions` is
worse in kind but tiny in volume: one row per login, deleted only when
presented (`auth/mod.rs:758-767`).

Fix as round 1 says, plus one line of observability: log the deleted count
hourly, otherwise the fleet has no evidence the pruner is running.

### 12. Rate-limiter keys — **CONCEDED** (nit)

Confirmed: `auth/mod.rs:313-326` prunes only the key being checked;
`auth/username` (`:563`), `login` (`:669`) and `register` (`:443`) key on
caller-supplied names. An entry is ~200 B (String + Vec + slot); after `retain`
empties the Vec the entry stays, so the map never shrinks.

One million distinct usernames ≈ 200 MB, but every request also costs a DB read
and a JSON parse, so the growth is rate-limited by the endpoint itself
(~1/ms single-core). On an instance behind the shipped Caddy config
(`deploy/Caddyfile.example`) this limiter is the only brake on
`/auth/username`, which is what makes it worth the one-line fix rather than
ignoring: sweep the whole map when `attempts.len() > 4096`.

Round 1's alternative — "key the endpoint budget by remote IP" — is a different
and larger change (needs the extractor and correct `X-Forwarded-For` handling
behind the proxy, or every client looks like 127.0.0.1). The sweep is the fix.

---

## What round 1 got right and why it matters

1. **#2, the disappearing-message gap.** This is the one I would have most
   wanted to find myself. It is a privacy promise the store silently does not
   keep, it is invisible from both ends (the bridge sends fields nobody reads;
   the client renders a field nobody sends), and the failure is *retention*,
   which a user cannot detect by looking at the UI. The `raw_metadata`
   coincidence that makes it cheap to fix is luck, not design.
2. **#7, the inverted queue bound.** A comment that states the opposite of the
   code is the most expensive kind of defect in a codebase like this, because
   the next fixer reads the comment first and moves on. The code was one
   `if` away from correct for a long time and nobody could see it.
3. **#1, the snapshot/cursor ordering.** It is the general class behind
   several of the smaller findings here (the echo race, the ready/subscribe
   gap, the `Lagged` hole): a snapshot and its watermark taken at different
   instants, in the wrong order, with the consumer assuming they are one
   instant. Round 1 named it precisely.

## What round 1 missed

Three, all verified in the tree:

1. **`ws/mod.rs:145-149`: `ready` is sent before the subscriber exists.**
   `send_json(&mut socket, &ready)` completes, *then* `hub.subscribe()` runs.
   Any event broadcast in that interval has no receiver, and the client treats
   the first `ready` as "the launch bootstrap covers me, no delta needed"
   (`realtime.tsx:194-200`). The fix is to move the two `subscribe` calls above
   the `ready` send — one cut-and-paste. This also extends finding 1's loss
   window past the cursor, which is why I mention it there.
2. **`storage/mod.rs:891-927`: the chat list is an N+1.** One query for the
   chats plus one `last_message` per chat, over *every* chat, before the
   500-row cap at `api/mod.rs:1323`. On a 500-chat account that is 501
   statements on every launch; on an 800-chat account, 801 for 500 returned
   rows. It is both a latency cost on the hot path and the reason finding 1's
   window is tens of milliseconds wide instead of two queries.
3. **`packages/client-core/src/realtime.ts:41` (and
   `apps/desktop/crates/core/src/api.rs:783-791`): the session token travels in
   the WebSocket query string.** Both clients build
   `/api/v1/ws?token=pp_…`, and it is a 30-day token (`config.rs:118`). Any
   proxy that logs the request URI persists it. Mitigation, so this is not
   overstated: the shipped `deploy/Caddyfile.example` has no `log` directive,
   so the default deployment does not write it; an operator who enables access
   logging does, and an incident responder reading those logs inherits a live
   credential. A browser cannot set WS headers, so the durable fix is a
   short-lived one-time ticket in the query and the bearer in
   `Sec-WebSocket-Protocol` — but the other two clients do not need that
   dance: tungstenite's `connect_async` takes a `Request` with headers
   (`apps/desktop/crates/core/src/realtime.rs:97` currently passes a bare
   `url.as_str()`), and React Native's `WebSocket` accepts an options object
   with `headers`. At minimum those two should stop putting the token in the
   URI.

---

## Tally

- **REFUTED: 0.** The code reading in round 1 is accurate; I could not find a
  single quoted line that does not do what it says.
- **OVERSTATED: 4** — 4, 5, 8, 9. In each, the defect is real and the *stated
  consequence* needs a condition round 1 did not check: an opt-in multi-user
  config (#5), a 30-day socket (#4), a paused send handler (#8), a foreground
  lag over 1024 events (#9).
- **CONCEDED: 8** — 1, 2, 3, 6, 7, 10, 11, 12. Three of those I would rate
  *higher* than round 1 did after reading the callers: #1 (window), #3 (the fix
  is two changes, and a doc claims it already works), #7 (the dedupe row records
  a message that was never stored).
- **UNPROVEN: 0.** #8 is the only finding whose outcome depends on code
  outside this repo (Baileys emit timing). I argue it down on the server-side
  timing, but the deciding observation is still round 1's own: one live send
  with a log line on `set_remote_id` and on the echo handler, or a test that
  posts the echo before calling the send path.
