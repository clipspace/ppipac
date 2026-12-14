# Review 3 — verdict

I read both documents, then opened every cited `file:line` in the live tree. The
tree is being edited by other agents while I write this: `services/whatsapp-bridge/src/whatsapp/baileys.ts`
has moved **again** (~90 lines since round 2) and several `apps/server/src/api/mod.rs`
sections have shifted. Where a quote and a line number disagree, the quote is
what I judged; the number below is the current one. All line numbers here are
from the tree at the time of writing.

Drift I had to correct, so neither doc is trusted blindly:

- Round 1's `storage/mod.rs` numbers are 80–170 low (`set_remote_id` 1529 not
  1446; `set_reactions` 1633 not 1556; `set_poll`'s UPDATE 1817 not 1733;
  `vote_poll` 1840 not 1765).
- Round 1's `api/mod.rs` send path is ~45 lines high (1957–1965, not 2003–2012);
  `BridgeMessage` is 5667, not 5715 or 5743.
- Round 2 is closer for `apps/server`, but `baileys.ts` is now at **2211**
  (`ephemeral`), **2213** (`starred`) and **2224** (`ephemeral_seconds`), not
  2095 (round 1) or 2137 (round 2).
- The code did not change meaning under me; only the offsets moved.

---

## 1. `/bootstrap` cursor after the snapshot — **CRITIC WINS**

`api/mod.rs:1323-1338`: chats → N+1 last messages → contacts → WhatsApp status →
`let cursor = rfc3339_ms(now())`. `messages_since` selects `m.updated_at >= ?`
(`storage/mod.rs:1305`). A row inserted in that window is in neither the
snapshot nor any delta.

Round 2's mitigation is **false**. `syncDelta` starts from the stored bootstrap
cursor (`apps/mobile/lib/sync.ts:94`); a reconnect delta is
`messages_since(cursor)`, which by construction excludes the row. "Self-heals
on the next reconnect or foreground" (`realtime.tsx:200`, `:710-717`) does not
happen. Only a fresh `bootstrapAll()` (app relaunch) or opening the chat
(`GET /chats/:id/messages`) recovers it. The N+1 is real
(`storage/mod.rs:921-928`), so the window is 300–800 statements, not one.

**Consequence** — a message that lands while the app is launching is missing
from the inbox preview and the unread badge until the app is restarted or that
chat is opened; the body is in history.

**Fix** — read `since = now()` **before** the chat query and return that. S.
Also move `hub.subscribe()` above the `ready` send (`ws/mod.rs:145-149`,
one cut-and-paste). Integration test, no device, no migration.

## 2. Disappearing metadata — **CRITIC WINS** (the `starred` half is dropped)

`api/mod.rs:5667-5692` has no `ephemeral`/`expires_at`/`starred`; the bridge
sends all three (`baileys.ts:2211-2213`). `raw_metadata` does carry
`ephemeral_seconds` (`:2223-2225`) and the server stores it verbatim
(`api/mod.rs:6428`, `storage/mod.rs:1088-1094`).

The client reads `record.ephemeral`, `raw.ephemeral` and `raw.expires_at`
(`beta.ts:980-984`), not `ephemeral_seconds`; the web reads
`raw_metadata.expires_at` (`apps/web/components/message-item.tsx:378-380`). This
is already documented as P0 in `docs/CHAT-PARITY.md:146` (row 22), so it is a
known regression, not a discovery — but it is still broken.

**Consequence** — a disappearing chat shows no timer and nothing ever expires:
messages the sender expects to vanish are kept, archived and searchable.

**Fix** — add `expires_at` (and `ephemeral`) to the bridge's `raw_metadata`
object: one line, no server change, and both clients render the timer today.
Then add a read-time `hide_expired_content` scrub in storage (same shape as
`hide_deleted_content`, applied in `get_message`/`messages_since`). S + M. No
migration. Do **not** reuse the media-expiry path (`api/mod.rs:4946-4947`
refuses bytes; row 22 wants the row kept). Drop the WhatsApp-star import: ppipac's
star is deliberately local (`CHAT-PARITY.md:118` row 9, `api/mod.rs:4366`).

## 3. Voice notes — **CRITIC WINS**

The bridge is ready: `baileys.ts:463-464` passes `voice_note` and `duration_ms`,
`buildMediaContent` sets `ptt: voiceNote` (`:2746`). `BridgeMedia` has neither
field (`bridge/mod.rs:66-72`), `parse_upload` has no `voice_note` arm
(`api/mod.rs:5095-5154`), so `ptt` is permanently `false`. Round 2 is right that
`ptt` + `audio/mp4` is not a real WhatsApp voice note (ogg/opus is), and that
`CHAT-PARITY.md:128` (row 14) claims "send as ptt with duration" — it does not.

**Consequence** — a voice note sent from ppipac arrives on WhatsApp as an audio
file: no waveform bubble, no inline play.

**Fix** — add `voice_note`/`duration_ms` to `BridgeMedia` and `Media`, parse the
flag, and transcode (or record) to ogg/opus before setting `ptt`. M–L, one
migration. Needs a real WhatsApp recipient to verify.

## 4. WebSocket outlives its session — **SPLIT** (defect real, impact narrower)

`ws/mod.rs:108-109` promises periodic revalidation; `handle_socket`
(`:135-191`) selects only on revocations, socket and events. `revoke_session`
has exactly two callers (`api/mod.rs:1238` lock, `:1247` logout);
`validate_token` deletes an expired row only when presented (`auth/mod.rs:753-773`).

Round 2 is right that "signed out elsewhere" does not exist and that a locked
vault stops the bridge (`state.rs:194-204`), so only **expiry** is real. The
holder is a desktop (or a browser tab) with auto-lock disabled
(`prefs.rs:232-241`, `minutes == 0 → None`) left running past
`SESSION_TTL_DAYS=30` (`config.rs:118`). The false comment is the certain bug.

**Consequence** — a desktop left running past the token's 30-day expiry keeps
receiving message text after every HTTP call says 401.

**Fix** — pass `expires_at` out of `WsAuth` and add a
`sleep_until(expires_at)` arm that breaks the loop (S, ~6 lines); make the
comment true. No migration; a short-TTL test proves it.

## 5. One ntfy topic for every account — **SPLIT** (real leak, not this deployment)

`config.ntfy_topic` is process-wide (`notify.rs:53-57`, `api/mod.rs:1106-1108`),
the body is `"{name}: {preview}"` (`notification_text`, `:883-911`), and FCM
beside it is correctly per-token. There is no per-user scoping.

But `DEFAULT_MAX_USERS = 1` (`config.rs:16`) and `deploy/.env.example:19` pins
`MAX_USERS=1`; `NTFY_URL`/`NTFY_TOPIC` are not in that file **at all** (round 2
says "commented out" — they are absent, a small factual error that does not
change the conclusion). The leak needs an operator to choose both
`MAX_USERS>1` and ntfy.

**Consequence** — on a multi-account instance, every phone subscribed to the
topic sees every account's sender names and 200-character previews. On this
single-user deployment it cannot happen.

**Fix** — make the payload content-free (S, ~10 lines; already promised in
`FEATURE-IDEAS.md:483`) and keep a per-user topic suffix as an opt-in (M).
Document the `MAX_USERS>1` caveat in `DEPLOYMENT.md`.

## 6. Poll ballots and reactions — **SPLIT** (defect real, trigger and impact corrected)

`vote_poll` reads `get_message` then blindly writes
`UPDATE messages SET poll_json` (`storage/mod.rs:1840-1898`, UPDATE `:1817`);
`react_message` reads then blindly writes `set_reactions`
(`api/mod.rs:4444-4455`, `storage/mod.rs:1633-1649`). No transaction, no CAS, no
lock anywhere in `storage/mod.rs` (`grep BEGIN|transaction` → none).

Round 2 is right on the trigger: a group poll or three reactions in one second
is ordinary; "two accounts in a lobby poll" is the rarest case. It is also right
that native tallies self-heal on the next full ballot (`merge_native_poll`,
`:6860-6868`) while our own chip stays lost, and that local polls recompute from
`votes` (`models/mod.rs:1073-1091`) so a lost vote is permanent there.

**Consequence** — when several people vote or react in the same second, one
ballot or chip can silently disappear and every client shows the wrong count.

**Fix** — one async mutex per `(user, message)` around read-modify-write at the
three sites (`vote_poll`, `react_message`, `handle_poll_event`). S–M, no new
tables. The new-table design is 100× the cost and does not serialise the HTTP
and bridge paths on its own.

## 7. Locked-vault queue drops the newest — **SPLIT** (defect real, story wrong, consequence worse)

`local.rs:98-104` keeps the first 500 and refuses the rest; the comment
(`:95-97`) says the opposite; no log. `LocalQueue::push` (`:111-118`) has the
same inversion.

Round 1's overnight-phone scenario does not hold: `Locked` stops the bridge
before broadcasting (`state.rs:194-204`), so a locked vault is not accumulating
messages. Round 2's added consequence does hold and is worse: `queue_locked_event`
pushes first (`api/mod.rs:985-995`) and records the dedupe row unconditionally
(`:1022-1025`), so a message refused by the full queue is marked applied — a
retry answers `duplicate` (`:5998-6001`) and the loss is unrecoverable.

**Consequence** — when the queue does overflow, the newest messages vanish
after the phone has already been notified, and the dedupe table ensures they
can never be re-delivered.

**Fix** — `VecDeque`, drop-front, warn with user id and count, **and** record
the dedupe row only on a successful push (S). This is the only true data-loss
bug in the set; do it despite the low probability.

## 8. `set_remote_id` vs. the echo — **SPLIT** (defect real, probability contested, fix inverted)

Insert with `remote_id: None` (`api/mod.rs:1879-1900`), await the bridge, blind
`set_remote_id` (`:1957-1965`, `storage/mod.rs:1529-1539`), with
`UNIQUE(chat_id, remote_id)`. The echo is real: `messages.upsert` is not
filtered by `fromMe` (`baileys.ts:1229-1259`), direction is `outgoing`
(`:2202`), and the lookup is by `remote_id` (`api/mod.rs:6353-6355`). If the
echo commits first, the lookup misses, a second row is inserted, and
`set_remote_id` then trips the unique index after the message was delivered.
Same pattern at the poll send (`:3478`) and forward (`:4642`).

Round 2's timing argument is directionally sound but overstates it: the shipped
bridge is a localhost sidecar (`deploy/.env.example`, `BRIDGE_URL=127.0.0.1`),
not a WAN peer, so "one WAN hop" is wrong. Its "the fix is wrong" is also
wrong — round 1 explicitly offered "delete the pending one and return the
existing id", which is exactly what round 2 then recommends.

**Consequence** — rarely, a message that was delivered shows as failed, and
retrying it sends a duplicate.

**Fix** — conflict-aware `set_remote_id`: on unique violation, adopt/merge the
echo row, delete the pending row, return the existing id (S, all three sites).
The log line in *Two questions* settles the probability.

## 9. Lagged WebSocket consumer — **SPLIT** (defect real, consequence overstated)

`ws/mod.rs:185` swallows `Lagged`; capacity 1024 (`state.rs:84`);
`docs/API.md:817` says slow consumers are dropped. The client repairs a lag
only on a **second** `ready` (`realtime.tsx:200`) or a return from ≥30 s
background (`:710-717`). A foreground stall is not repaired, so the divergence
lasts until the next foreground/reconnect — but it is not "permanent", and a
1024-event stall on a single-user instance is rare.

The API sentence is ambiguous (events dropped vs socket closed), so round 2's
"the doc is the lie" is only half true; the code comment at `:183-185` is the
one that contradicts the intent.

**Consequence** — after a rare stall the inbox can stay stale while the UI
reports `live`, until the app is backgrounded or the socket reconnects.

**Fix** — send `{"type":"sync","data":{"reason":"lagged"}}` on `Lagged`
(S, 2 lines; the client already coalesces hints, `realtime.tsx:203-212`).

## 10. Scheduled sends die after a 5-second outage — **CRITIC WINS**

`MAX_SEND_ATTEMPTS = 5` (`scheduler.rs:36`), 1 s ticker (`:45`),
`claim_due_scheduled` increments `attempts` (`db.rs:1099-1108`),
`requeue_scheduled` clears `claimed_at` but leaves `send_at` in the past
(`db.rs:1137-1160`), so the next tick re-claims. A connection-refused bridge
burns the whole budget in ≤5 s; transport errors map to `bridge_unavailable`
(`scheduler.rs:394-408`) and still spend it.

**Consequence** — a send-later message scheduled for 09:00 fails seconds into a
routine bridge restart and needs a manual retry.

**Fix** — classify the error first (transport/locked must not spend the
budget), then back off by setting `claimed_at = now + delay` and cap at a
deadline (~6 h). M, no migration; `scheduler::tick` makes it testable.

## 11. Uncalled pruners — **CRITIC WINS**

`prune_expired_sessions` (`db.rs:645`) and `prune_bridge_events` (`db.rs:696`)
have no caller outside the test at `:2165`; `record_bridge_event`
(`:677-694`) inserts one row per applied event and nothing deletes it. Round 2's
sizing is right (~150 B/event, primary-key lookups), so this is disk, not
latency.

**Consequence** — the database keeps every dedupe row forever; at 500
events/day the file grows ~27 MB/year for data nothing reads.

**Fix** — call both from the existing scheduler on an hourly timer and log the
deleted count (S). No migration.

## 12. Unbounded auth rate-limiter map — **CRITIC WINS** (nit)

`auth/mod.rs:313-326` prunes only the key being checked; keys are caller-chosen
(`username:{name}` at `:563`, `login:{name}` at `:669`,
`register:{name}` at `:443`); an emptied `Vec` never removes the map entry.
`validate_username` runs *after* the check (`:568`), so invalid names allocate
too.

**Consequence** — an unauthenticated caller can grow server memory by guessing
usernames, and it never shrinks.

**Fix** — sweep the map when `attempts.len() > 4096` (S, one line). IP keying
is a larger change behind a proxy; not worth it.

---

## The final ranking

**Fix now (this week)** — cheap, and the damage is invisible or irreversible:

1. **#7** queue bound + dedupe ordering (S). The only true data-loss bug; the
   fix is one `VecDeque` and one moved `record_bridge_event`.
2. **#1** clock-before-snapshot + subscribe-before-`ready` (S). Two one-line
   changes; messages that arrive at launch are currently lost to the inbox for
   the whole session.
3. **#8** conflict-aware `set_remote_id` at all three sites (S). A 500 on a
   delivered message plus a duplicate on retry is the worst user story per line
   of fix.
4. **#2** `expires_at` in `raw_metadata` (S) + read-time scrub (M). Their own
   P0; the display half is one bridge line because both clients already read
   `raw.expires_at`.
5. **#4** `sleep_until(expires_at)` arm and a truthful comment (S). A false
   security invariant in the file the next fixer trusts.

**Fix soon** — real, but needs design, a device, or a live session:

6. **#3** voice notes: `ptt` + ogg/opus (M–L, needs a recipient phone).
7. **#10** scheduler error classification and backoff (M).
8. **#6** per-message mutex in the three read-modify-write sites (S–M).
9. **Token in the WS query string** (`packages/client-core/src/realtime.ts:41`,
   `apps/desktop/crates/core/src/api.rs:791-792`): move desktop + native to a
   `Sec-WebSocket-Protocol`/header, keep the query only for the browser until a
   short-lived ticket exists (M).
10. **#9** `sync` hint on `Lagged` (S).
11. **#12** limiter sweep (S).
12. **#11** call the pruners (S).

**Accept / document** — do not build:

- **#5** the per-user ntfy topic. The content-free payload closes the leak for
  every subscriber, including a misconfigured shared topic; a topic-per-user
  needs manual device subscription and there is no client for it. Document the
  `MAX_USERS>1` + ntfy interaction in `DEPLOYMENT.md`.
- **WhatsApp `starred` import** — ppipac's star is its own ("Saved"), already a
  documented deviation (`CHAT-PARITY.md:118`, row 9).
- **The N+1 chat list** as a finding — it is a launch-latency note, not a
  defect. If you touch `list_chats_with_last_message`, fold a window function
  into that rewrite; otherwise do not spend a TODO line on it.

**What belongs in `TODO.md`.** Its current 7 items are unrelated (WhatsApp
pass 2, anchor, auto-resume, LID duplication, Instagram, avatars, Kotlin), so
none of these findings replaces one. Add only **#3** (voice notes — the existing
`CHAT-PARITY` row 14 can be the pointer), **#10** (scheduler retry policy),
**#5** (a deployment caveat, not code) and the **token-in-query** item. Do not
add #1, #2, #4, #6, #7, #8, #9, #11, #12 — they are small code fixes that
should land, not backlog entries; a TODO line for a one-line `if` is how the
next reader learns to ignore `TODO.md`.

---

## Two questions the review could not settle

### #8 — what one log line settles it

Add, in `UserStorage::set_remote_id` (`storage/mod.rs:1529-1539`), the branch it
does not have:

```rust
if let Err(error) = &result {
    if is_unique_violation(error) {
        tracing::warn!(message_id = %id, %remote_id, "remote_id already owned — send/echo race");
    }
}
```

It fires **only** in the bad ordering (echo row committed before the pending
row gets its id); the other interleavings never reach it. Three lines, no
behaviour change, and it is the log that would be wanted anyway when the 500
appears. One week of real sends settles it: if it never fires, round 2's timing
argument holds and #8 drops to "defensive hardening"; if it fires, round 1 is
right and the fix is urgent. **Worth adding — yes.** A `tokio::join!` unit test
can prove the *fix*, but only a live send proves the *frequency*, because the
ordering depends on Baileys' `messages.upsert` timing for this socket, which is
not observable here.

### #4 — the realistic holder and a cheap mitigation

The holder is a **desktop client (or a long-lived browser tab) with auto-lock
disabled** (`prefs.rs:232-241`, `system.auto_lock_minutes = 0 → None`), left
running past `SESSION_TTL_DAYS = 30`. A phone socket does not survive a month of
backgrounding; a locked vault stops the bridge and puts nothing on the socket,
so the case needs an *unlocked* vault for 30 continuous days.

Cheap mitigation short of a revalidation design: `WsAuth` already returns a
`ValidSession` with `expires_at` (`auth/mod.rs:768-772`); pass that field into
`handle_socket` and add one `tokio::select!` arm —
`_ = tokio::time::sleep_until(expires_at) => break`. Six lines, no periodic
probe, no second token lookup. The alternative is to make the (currently
uncalled, #11) session pruner call `revoke_session` for each expired row, which
fixes two findings with one timer but needs the pruner to carry `user_id` +
`token_hash`. Both are S; neither is a revalidation design.

---

## Honesty check

- **Round 2's three "missed" items are not weak.** I verified all three:
  `ready` is sent before `hub.subscribe()` (`ws/mod.rs:145-149`), the chat list
  is an N+1 (`storage/mod.rs:921-928`), and the token is in the WS query string
  in both clients (`client-core/src/realtime.ts:41`,
  `apps/desktop/crates/core/src/api.rs:791-792`). The N+1 is a performance
  note, not a defect — keep it as a note, not a finding.
- **But round 2 is wrong three times**, and one matters: its #1 "self-heals on
  the next reconnect / foreground" is false, because the delta reuses the same
  cursor (`sync.ts:94`). That makes #1 worse than round 2 rates it. Its #5
  "NTFY_URL/TOPIC are commented out in the same file" is false — they are not
  in `deploy/.env.example` at all. Its #8 "the fix is wrong" ignores that round
  1 offered the correct delete/return-existing option.
- **The critic was right about #1, #2, #3, #10, #11, #12 outright**, and right
  about the *defect* in #4–#9 while overstating the impact or mis-stating the
  trigger. I restored #1; I did **not** restore #5 to a default-deployment P0
  (it needs `MAX_USERS>1` + ntfy), and I did **not** accept the `starred` import.
- **On this deployment** (single user, `max_users=1`, mock flags off, ntfy
  unset): #5 cannot hurt it, #4 needs a 30-day desktop socket, #7's overnight
  story cannot happen (the lock stops the bridge), #12 is a remote-attacker-only
  memory leak, and #11 is disk. That does not soften #7 or #8: #7 is silent
  data loss and #8 is a 500 on a delivered message — fix both now; they are
  cheap. #6 is the one I would call "real but rare here" and still fix, because
  group polls are exactly what a single user uses.

## Report

✅ **Tally: 6 critic wins (#1, #2, #3, #10, #11, #12), 0 defence wins, 6 split
(#4, #5, #6, #7, #8, #9).** No code quote in round 1 was refuted; the defence
won only on severity, and even there it overreached on #1, #5 and #8.
**Fix now:** #7 (queue + dedupe ordering), #1 (cursor + subscribe order), #8
(conflict-aware remote id). **Drop entirely:** the WhatsApp `starred` import
(intentional local flag, `CHAT-PARITY.md:118`), and the N+1 chat list as a
finding (perf note, fold into the rewrite or ignore).

❌ **Where both were wrong or drifted.** Round 1's `storage/mod.rs`/`api/mod.rs`
line numbers are 45–170 off throughout; round 2's `baileys.ts` numbers are
already ~90 lines stale, and its "NTFY vars are commented out" and #1
"self-heals on reconnect" are false. The #9 doc contradiction is ambiguous, not
a lie; the #8 fix critique is inverted.

❓ **The one line that settles #8:** `tracing::warn!(message_id = %id, %remote_id,
"remote_id already owned — send/echo race")` in the unique-violation branch of
`UserStorage::set_remote_id` (`storage/mod.rs:1529-1539`). It fires only in the
bad interleaving; one week of real sends turns the timing argument into a
number. For #4, the holder is a desktop with auto-lock off past 30 days, and a
six-line `sleep_until(expires_at)` arm is the cheap mitigation.
