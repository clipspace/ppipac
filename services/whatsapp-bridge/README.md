# @ppipac/whatsapp-bridge

Internal sidecar that owns the WhatsApp connection. It speaks to the ppipac
server over loopback HTTP and is never exposed to browsers.

- Runtime: Node.js 20.19, TypeScript strict, Fastify 5
- WhatsApp client: [`baileys@7.0.0`](https://github.com/WhiskeySockets/Baileys)
- Bind address: `127.0.0.1` only (`BRIDGE_BIND_ADDR`)
- Auth: every `/sessions/*` route requires `x-bridge-token: $BRIDGE_TOKEN`
  (constant-time comparison; all session routes fail closed when the token is
  empty)
- Credentials and media cross loopback as plaintext while a session is active;
  the Rust server owns encryption at rest. The bridge never sees a DEK.
- This is a **linked device**, not a call client. Call signalling is reported as
  metadata; call audio cannot be placed, received, or recorded.

## Routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Open liveness probe |
| POST | `/sessions/:userId/start` | Start/resume Baileys (`{event_url, internal_base_url}`) |
| POST | `/sessions/:userId/stop` | Stop the socket, keep credentials |
| GET | `/sessions/:userId/status` | Connection status (or `disconnected`) |
| POST | `/sessions/:userId/send` | Send text, media (incl. voice note), or a native poll |
| POST | `/sessions/:userId/messages/edit` | Edit an outgoing message |
| POST | `/sessions/:userId/messages/delete` | Delete an outgoing message |
| POST | `/sessions/:userId/messages/read` | Mark messages read (receipts) |
| POST | `/sessions/:userId/messages/react` | Send/remove a reaction (`emoji: ""` removes) |
| POST | `/sessions/:userId/messages/vote` | Native poll vote (always `409 unsupported_capability`) |
| POST | `/sessions/:userId/messages/poll/close` | Native poll close (always `409 unsupported_capability`) |
| GET | `/sessions/:userId/profile-picture?remote_id=…` | Profile picture URL, or `null` |
| POST | `/sessions/:userId/typing` | Send compose/paused presence |
| POST | `/sessions/:userId/logout` | Unlink, delete server credentials |

`POST /sessions/:userId/send` accepts the existing
`{remote_id, text?, reply_to_remote_id?, view_once?, media?}` body plus an
optional `poll`:

```json
{
  "remote_id": "15551234567@s.whatsapp.net",
  "poll": {
    "question": "Lunch?",
    "options": ["Pizza", "Sushi"],
    "multiple": false,
    "anonymous": true,
    "expires_at": "2026-12-04T12:00:00Z"
  }
}
```

Poll sends return the normal `{remote_message_id, timestamp}` plus a canonical
`poll` with stable option ids (`opt-1`, `opt-2`, …) and zeroed `totals`. Media
additions accept `voice_note` (push-to-talk) and `duration_ms` for audio.

Errors use `{ "error": { "code": "…", "message": "…" } }`; JSON bodies are
limited to 2 MiB. Errors include `unsupported_capability` (409) for actions
WhatsApp does not expose to a linked device. Request bodies, message content,
credentials, and tokens are never logged.

## URL allowlist

`event_url` and `internal_base_url` receive the bridge token and full message
stream, so they are validated **before** any credentials are read or events are
posted:

- loopback hostnames (`127.0.0.1`, `::1`, `localhost`, `*.localhost`) are always
  accepted;
- anything else must exactly match an origin in `BRIDGE_ALLOWED_ORIGINS`
  (comma-separated, e.g. `http://ppipac-server:3000`), or the origin of
  `SERVER_INTERNAL_URL` / `EVENT_SINK_URL`.

Redirects are disabled on both server calls and event delivery, and the server
client/event dispatcher independently refuse non-allowlisted URLs so a token
cannot be sent to an arbitrary host even if a caller bypasses the route.
An already-running session cannot have its event sink redirected to an external
origin. The bridge logs routing metadata only (never tokens, credentials, message
content, or media bytes). Run with `LOG_LEVEL=info` in production: Baileys
`debug`/`trace` output may include message metadata.

## Events

Events are posted to `event_url` as
`{type, user_id, event_id, timestamp, data}` with at-least-once delivery and
stable `event_id` retries. Existing event types keep their shape; the beta
additions are additive.

| Type | Data |
| --- | --- |
| `qr`, `connection`, `chat`, `contacts`, `history` | existing |
| `message` | existing; polls add `kind: "poll"` + `poll`; ephemeral messages add `ephemeral`, `expires_at`; `starred` when known |
| `message_update`, `message_delete` | existing (edits/replies map through `reply_to_remote_id`/`chat_remote_id`) |
| `reaction` | existing; now also emitted when sending is not required |
| `receipt`, `presence`, `typing` | existing |
| `poll` | poll state (`chat_remote_id`, `message_remote_id`, `poll`) |
| `poll_update` | ballot tally after a WhatsApp user votes |
| `status` | WhatsApp status/story (`chat`, `message`); kept out of `message` |
| `call` | call signalling log (`status`, `is_video`, `is_group`); never audio |
| `group` | group subject/participants/settings and participant actions |
| `newsletter` | channel reaction/view/participant/settings updates |

Chat events add `archived`, `pinned`, `muted_until`, `ephemeral_seconds`, and
contacts add `avatar_url`/`status_text` when WhatsApp supplies them.

## Polls

- **Send:** native `pollCreationMessage` (V3 for single choice, the multi-choice
  message otherwise). `multiple` maps to `selectableCount`; WhatsApp rejects
  more than 12 options.
- **Receive:** `pollCreationMessage`, `…V2`, `…V3` are normalized to the generic
  `Poll` shape; option ids are stable and SHA-256(option text) is used to map
  encrypted ballots back to options.
- **Votes:** `pollUpdateMessage` ballots are decrypted with the poll creation
  message secret and applied one ballot per voter. `poll_update` carries the new
  totals. If a poll was created before this session cached its message secret,
  votes for it cannot be decrypted and are skipped (logged without content).
- **Privacy:** WhatsApp polls are anonymous. The bridge exposes aggregate
  `totals` only; `votes` stays empty so voter ids are not leaked.
- **Linked-device limits:** Baileys has no vote-send API. `.../messages/vote`
  always returns `409 unsupported_capability`; votes come from WhatsApp users
  and ppipac only displays them. There is no browser or bot voting.
- **Close/expiry:** WhatsApp does not expose closing or expiry to linked
  devices. `.../messages/poll/close` returns `409`; `expires_at` is preserved in
  the payload for the server but is not sent on the WhatsApp wire.

## View-once and disappearing messages

Incoming view-once media is downloaded and archived immediately, even during
history import, before WhatsApp's one-time media URL expires. This is
best-effort: WhatsApp still controls the media key, a recipient can screenshot,
and a compromised client can cache the bytes. The server owns reveal/consume
semantics and must not serve view-once thumbnails before reveal.

Disappearing messages (`ephemeralMessage` wrappers and chat timers) are marked
with `ephemeral: true` and an `expires_at` computed from the sender's timer.
Ephemeral media is archived immediately as well, so the server keeps a copy
before the sender deletes it. WhatsApp does not send a deletion event when the
timer expires; the server should hide messages at `expires_at`.

## Voice notes

Outgoing audio can set `voice_note: true` (Baileys `ptt`) and `duration_ms`
(the wire `seconds` field). Incoming audio exposes `media.duration_ms` and, when
present, `media.voice_note` and a base64 `media.waveform`. The server's media
upload form receives `voice_note`/`waveform` fields; servers that predate them
ignore the extra fields.

## Statuses, channels, groups, avatars, archive, and calls

- **Statuses/stories:** live `status@broadcast` messages are emitted as `status`
  with freshly archived media. History statuses are not replayed. Status votes
  are ignored.
- **Channels/newsletters:** messages from `@newsletter` chats flow as normal
  messages with `chat.kind: "channel"`; reaction/view/participant/settings
  updates are emitted as `newsletter`. Channel media is archived like chat media.
- **Groups:** `group` events include subject, description, announce/restrict,
  community flag, size, ephemeral timer, and participants with `admin` roles.
  Participant add/remove/promote/demote and join requests use `action`.
- **Profile pictures:** contact events carry `avatar_url` when WhatsApp includes
  it; the profile-picture route fetches one on demand. Treat these URLs as
  provider-hosted and short-lived; do not proxy them through the server without
  an allowlist (see `docs/SECURITY-REVIEW.md`).
- **Starred/archive:** bridge events expose `starred`, `archived`, `pinned`, and
  `muted_until`. ppipac's local archive/star is server/UI state; the bridge does
  not mutate WhatsApp's archive/star state.
- **Calls:** only signalling (`offer`, `ringing`, `accept`, `reject`, …) is
  emitted as `call`. There is no call audio, recording, dialing, or answering.
  Do not advertise calls as supported.

## Mock adapter

Set `MOCK_WHATSAPP=1` to run without a phone. The mock:

1. emits a `qr` event immediately,
2. emits `connection connected` after roughly one second,
3. echoes sent text/media as an incoming `message` after roughly 300 ms
   (including voice-note duration/view-once metadata),
4. for polls, echoes a `poll` message and emits a simulated `poll_update` from a
   fake WhatsApp voter after roughly 900 ms (this is not bot voting; the mock's
   `vote` route still returns `409`).

```sh
MOCK_WHATSAPP=1 BRIDGE_TOKEN=dev-token npm run dev --workspace @ppipac/whatsapp-bridge
```

Point `event_url` at a local collector such as
`http://127.0.0.1:8080/internal/bridge/events` and call `start` with any UUID
`userId`. Loopback URLs need no extra configuration; set
`BRIDGE_ALLOWED_ORIGINS` only when the server is on another origin.

## Scripts

```sh
npm run dev --workspace @ppipac/whatsapp-bridge
npm run build --workspace @ppipac/whatsapp-bridge
npm run typecheck --workspace @ppipac/whatsapp-bridge
npm test --workspace @ppipac/whatsapp-bridge
```

The public API is owned by the Rust server. Bridge events are posted to
`POST {event_url}`; see `docs/API.md` and `src/types.ts` for the wire types.
