# WhatsApp bridge: what actually works

Status: verification record, 2026-12-14, branch `beta` @ `5186234`.
Scope: `services/whatsapp-bridge` (port 18091) and the running server
(18090), with the real Baileys adapter (`MOCK_WHATSAPP=0`). No code changes,
no restarts, no deploys, no config edits. One text was sent to the account's own
"message yourself" chat; no third party was messaged. Phone numbers and JIDs are
masked; no token appears here.

## Verdict

**The bridge was genuinely live until 10:36 local, then WhatsApp removed the
linked device and the bridge wiped its credentials.** Up to that point the
socket was `open`, the account was paired, incoming messages were being stored
seconds after they arrived, and the send/read/typing/avatar/mute routes were
accepted by the running bridge. At 09:36:28Z WhatsApp closed the socket with
`stream:error code=401` / `conflict type=device_removed`; `handleConnectionUpdate`
treated that as a logout, called `wipeCreds()`, and the server now has no
`whatsapp/creds.enc`. The account is unpaired and only a QR scan from Jachym's
phone can bring it back.

Two real defects were caught before the disconnect, and neither is covered by
the unit tests:

1. **One person, two chats (LID vs phone JID).** The live DB has 39 `@lid`
   chats and 129 `@s.whatsapp.net` chats, and 8 pairs of 1:1 chats share the
   same title with different remote ids. Example: one contact has 272 messages
   under a phone JID and 44 under a LID. The bridge and server never map LID to
   PN, so history and new traffic split into two inbox rows.
   (`services/whatsapp-bridge/src/whatsapp/normalize.ts:579` treats both forms
   as `direct`; nothing merges them.)
2. **Ticks never leave `pending` for the self chat, and some events are dropped
   forever.** The sent message was stored as `outgoing/pending`. Both receipt
   events emitted right after it were rejected by the server with **404** and
   the bridge dropped them (`event rejected by server; dropping`). The receipt
   handler returns 404 only when the *chat* is unknown (missing message ids are
   skipped, `apps/server/src/api/mod.rs:6653`), so the receipt's chat id did not
   match the stored row — the same LID/PN split. Three reaction events and one
   `message_update` were also dropped with 404 during the first two minutes
   after connect: updates that arrive before their chat/message exists are not
   retried. 551 events were accepted in that window; 6 were lost.

The same defects explain "reactions/edits/ticks don't show" without a single
crashing route: WhatsApp answers, the bridge forwards, the server 404s, the
bridge discards.

## 1. Static checks

Run inside `services/whatsapp-bridge`:

```sh
npx tsc --noEmit     # exit 0, no diagnostics
npm test             # 12 files, 96 tests, 96 passed (10.1 s)
```

Server (run from the repo root, isolated temp DBs):

```sh
cargo test --quiet   # 228 passed, 0 failed, 1 ignored (118.7 s)
```

The 96 bridge tests include polls (`polls` 20, `poll-vote` 15), mute (8), mock
send/receive (5), security (8) and normalize (12). All of them use one JID
form per fake contact, which is why the LID/PN split and the 404-on-receipt
path pass unnoticed.

## 2. What the deployment actually is

Read from `/proc/<pid>/environ` and `deploy/.env` (keys only, no values):

| Fact | Value | Source |
| --- | --- | --- |
| Bridge process | pid 1959521, up since 01:37 local | `ps` |
| Bridge port | `127.0.0.1:18091`, `MOCK_WHATSAPP=0` | `ss -ltnp`, environ |
| Server process | pid 1959520, `127.0.0.1:18090` | `ss -ltnp` |
| Server→bridge | `BRIDGE_URL=http://127.0.0.1:18091`, `INTERNAL_URL=http://127.0.0.1:18090` | server environ |
| Bridge config keys present | `BRIDGE_TOKEN`, `BRIDGE_ALLOWED_ORIGINS`, `BRIDGE_PORT`, `BRIDGE_BIND_ADDR` | `deploy/.env` (0600) |
| Other bridge config keys present | `BRIDGE_TOKEN_CHAT`, `BRIDGE_TOKEN_META`, `BRIDGE_CHAT_*`, `BRIDGE_META_*` | `deploy/.env` |
| `MOCK_BRIDGES` | `0` | `deploy/.env` |
| `GET :18091/health` | 200 `{"status":"ok","service":"whatsapp-bridge","version":"0.1.0"}` | curl |
| `GET :18090/api/v1/health` | 200 | curl |
| `GET :18091/sessions/<uid>/status` without token | 401 `invalid or missing bridge token` | curl |
| Server→bridge traffic | 551 events accepted since the 10:00 connect; DB rows and `whatsapp_status` updated | `data/server.db`, `data/users/jachymsolta/messages.db` |

The bridge user is `9e539f65-0b14-4af9-8d96-9096f366d883` (`jachymsolta`,
`users` table). Status returned by the bridge before the disconnect:

```json
{"state":"connected","connected":true,"phone_number":"+420792…","last_error":null,
 "updated_at":"2026-12-14T09:00:39.195Z"}
```

`whatsapp_status` in `data/server.db` agreed: `connected`, `+420792…`,
`last_error NULL`. The socket was really open, not just "process alive":
the log shows `connected to WA`, pre-key validation, `opened connection to WA`,
`Own LID session created successfully`, `handled 135 offline
messages/notifications`, then `Connection is now AwaitingInitialSync` →
`Online`.

After the disconnect the same endpoint returns:

```json
{"state":"error","connected":false,"phone_number":"+420792…",
 "last_error":"WhatsApp logged out","updated_at":"2026-12-14T09:36:28.906Z"}
```

and `GET /internal/users/<uid>/whatsapp/creds` (bridge token) answers **404
"no WhatsApp credentials stored"**. `data/users/jachymsolta/whatsapp/` is empty.
With no session, `POST /sessions/<uid>/send` answers 404
`{"error":{"code":"not_found","message":"WhatsApp session is not active"}}` —
it fails closed instead of pretending to send.

## 3. Requests actually made

All with `x-bridge-token` from `deploy/.env`; the token is hash-compared
(`services/whatsapp-bridge/src/auth.ts`) and was never printed. UTC times; local
is UTC+1.

| Request | Response | What happened |
| --- | --- | --- |
| `GET /sessions/<uid>/status` | 200 `state=connected` | paired account, before the incident |
| `POST /sessions/<uid>/send` `{remote_id:"420792…@s.whatsapp.net", text:"ppipac bridge live-check …"}` | 200 `{"remote_message_id":"3EB0172B752AA76B4E048B","timestamp":"2026-12-14T09:34:34.000Z"}` | WhatsApp returned a message id; the bridge echoed the message back as an event, and the server stored the row at 09:34:34.785Z |
| `POST /messages/read` `{remote_id:"420792…@s.whatsapp.net", message_remote_ids:["3EB017…"]}` | 200 `{"status":"ok"}` | accepted by Baileys (no error). No observable state change on a self message |
| `POST /typing` `{is_typing:true}`, then `false` | 200 `{"status":"ok"}` twice | presence accepted; `paused` sent 2 s later |
| `GET /profile-picture?remote_id=420792…@s.whatsapp.net` | 200, `url` present (197 chars) | own avatar resolves |
| `GET /profile-picture?remote_id=420735…@s.whatsapp.net` | 200, `url` present (196 chars) | contact avatar resolves |
| `GET /profile-picture?remote_id=8807…@lid` | 200, `url:null` | LID contact has no photo or privacy hides it; not an error |
| `POST /chats/mute` `{chat_id:"420792…@s.whatsapp.net", muted:true, seconds:60}` | 200 `{"status":"ok"}` | log line `chat mute muted=true seconds=60` |
| `POST /chats/mute` `{muted:false}` (restore) | **404** `{"error":{"code":"not_found","message":"WhatsApp session is not active"}}` | session died 1.3 s after the mute call; unmute therefore never ran (the 60 s mute expired by itself) |

The message echo is the important one: it proves the send → WhatsApp →
`messages.upsert` → bridge event → server row path works in both directions.
The echo row is `outgoing`, `kind=text`, `remote_id=3EB017…`, created
`09:34:34.785Z`, and the text is encrypted at rest (`text_enc`).

It is **not** a verified tick: the same row stayed `status='pending'`. Two
`receipt` events were emitted at 09:34:34.924Z and .977Z; both were rejected by
the server (404) and dropped. The DB never saw `sent`, `delivered` or `read`.

## 4. Log and database evidence

`.run/bridge.log` since the last deploy (00:37Z) contains:

- 1 bridge start, 5 idempotent `session start` lines (the app opened several
  times), 1 successful connect sequence, 9 `got my own devices` lines, 1
  `WhatsApp session started`.
- **1 undecryptable group message** (`skmsg`, `SignalError: no sender key
  record`, `NO_SESSION`). It was handled correctly: `sent retry receipt` and
  the message later appears in the DB as `incoming/image`, status `read`
  (`remote_id=ACEE4F99…`). So the retry path works.
- **6 rejected events**, all 404, all logged as
  `event rejected by server; dropping`:
  `reaction` ×3 (09:00:52, 09:16:40), `message_update` ×1 (09:00:54),
  `receipt` ×2 (09:34:34).
- **1 fatal close** at 09:36:28.738Z:
  `stream:error code=401`, `conflict type=device_removed`,
  `WhatsApp reported a logout; not reconnecting`.

In `data/users/jachymsolta/messages.db` (read-only, WAL):

| Fact | Value |
| --- | --- |
| Chats / messages | 316 / 3 568 |
| Message sources | `whatsapp` 3 568 (no other source has rows) |
| Directions / statuses | delivered 2 417, read 1 128, sent 21, **failed 2**, pending 1 |
| Oldest / newest message timestamp | 2022-03-13 / 2026-12-14T09:36:07Z |
| Rows imported into this DB | 2026-12-08T17:51Z (history import happened then, not today) |
| Offline replay at 10:00 connect | 135 notifications handled by Baileys; 20 message rows created within 10 s, timestamps going back to 05:46Z |
| Media | 101 files, 99 messages linked to media |
| Polls stored | 7 messages with `poll_enc` (tallies encrypted at rest) |
| Reactions / edits / deletes in history | 84 messages with reactions, 12 edited, 6 deleted |
| Cached avatars | 184 files under `data/users/jachymsolta/avatars/` |

Live receive is unambiguous: messages arrived and were stored while the test ran
(newest incoming 09:36:07Z, 21 s before the disconnect). History replay was not
re-run this session — the log says `Reconnection with existing sync data,
skipping history sync wait` — but the 3 568 rows imported on 2026-12-08 are the
result of a successful history sync.

### The self message that never got a tick

```
09:34:34.000  WhatsApp send returns 3EB0172B752AA76B4E048B
09:34:34.785  server stores outgoing/pending (created_at)
09:34:34.924  receipt event → 404, dropped
09:34:34.977  receipt event → 404, dropped
09:36:28     still pending
```

`handle_receipt` only returns `not_found` for `chat not found`; absent message
ids are silently skipped. So the receipt named a chat remote id that has no row.
The self chat is stored as `420792…@s.whatsapp.net`; the account's own LID
(`7818…@lid`, from the connect log) has no chat row at all. WhatsApp is
mid-migration to LID addressing, so receipts can come back addressed by LID
while the bridge sends/keys by phone JID. This is the same root cause as the
duplicate chats.

## 5. Capability table

"Verified live" = a real WhatsApp request/response or a real inbound message in
this run. "Unit-tested only" = the fakes in `test/` and nothing else.

| Capability | Status | Evidence |
| --- | --- | --- |
| Pair / connect (QR or stored creds) | **Verified live, now broken** | paired + `open` from 10:00 to 10:36; then 401 `device_removed`, creds wiped |
| Receive messages | **Verified live** | rows created seconds after arrival until 09:36:07Z |
| Offline replay | **Verified live** | 135 notifications, 20 rows in 10 s at connect |
| History replay | **Verified in data, not re-run** | 3 568 rows, oldest 2022, imported 2026-12-08; this session skipped sync |
| Send text | **Verified live, ack broken** | 200 + real WA message id + echoed row; status stuck `pending` |
| Send media (image/video/audio/doc/sticker) | Unit-tested only | session died before the upload+send path could run |
| Ticks / delivery status | **Broken** | outgoing self message stayed `pending`; 2 receipt events 404-dropped |
| Read receipts (incoming, ours → sender) | **Verified in data, not live** | 1 128 messages `read`; route accepted; no fresh peer to confirm |
| Mark read | **Route verified, effect unobservable** | 200 on a self message; only an incoming message from another phone proves the tick |
| Typing | **Verified live (outgoing)** | `composing` then `paused` accepted; no peer to see it |
| Mute / unmute | **Half verified** | mute 200 + log; unmute 404 because the session had died; 60 s mute expired |
| Reactions (outgoing) | Unit-tested only | mock tests; live route never reached |
| Reactions (incoming) | **Partially broken** | 3 events 404-dropped at startup; 84 historical messages do carry reactions |
| Polls read + tallies | **Not verified** | 7 poll rows exist, tallies encrypted; reading needs the app's bearer token (public API 401 without it) |
| Poll vote | **Code path only — deliberately not voted** | `poll-vote.ts` + 15 unit tests; no ballot cast |
| Reply / quote | Unit-tested only | route exists; not exercised |
| Delete for everyone | Unit-tested only | route exists; 6 historical deletes stored |
| Edit | Unit-tested only | route exists; 12 historical edits stored |
| Avatars (contact/sender) | **Verified live** | 200 + CDN URL for PN contacts; null for one LID contact; 184 cached files |
| 1:1 chat identity (LID vs PN) | **Broken** | 39 LID + 129 PN chats, 8 duplicate-title pairs, split history |

## 6. What only Jachym can do

1. **Re-link the phone.** WhatsApp removed the companion device; the stored
   credentials were deleted by design. Open the ppipac app → WhatsApp → link
   device (QR or "link with phone number") and approve it on the phone. After
   that, the remaining live checks (media send, reply, edit, delete, reactions,
   a real incoming tick from a contact) can run. I did not start a pairing
   socket because nobody could scan the QR.
2. **Say whether he removed the linked device on the phone around 10:36.** The
   WhatsApp node was explicit (`conflict`, `device_removed`); no duplicate
   WhatsApp connection exists on this host, so the trigger came from the account
   side. It happened 1.3 s after the mute call — I cannot prove whether that is
   coincidence or related, and I will not claim either way.
3. **The server's read API needs the app's session token.** `GET
   /api/v1/chats`, `/chats/{id}/messages`, `/chats/{id}/avatar` and
   `/messages/{id}/poll` answer 401 without a `Bearer pp_…` session token; the
   bridge token is correctly rejected there too. Those paths were therefore
   verified only through the stored DB (316 chats, 3 568 messages, 184 cached
   avatars) and the server's 228 tests, not over HTTP. The token lives on the
   phone; verify from the app, or hand over a freshly minted throwaway token if
   an HTTP replay is wanted (not recommended).

No code, config, service or deploy was changed while verifying.
