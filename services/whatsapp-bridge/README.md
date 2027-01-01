# @ppipac/whatsapp-bridge

Internal sidecar that owns the WhatsApp connection. It speaks to the ppipac
server over loopback HTTP and is never exposed to browsers.

- Runtime: Node.js 20.19, TypeScript strict, Fastify 5
- WhatsApp client: [`baileys@7.2.3`](https://github.com/WhiskeySockets/Baileys)
  (the old local 7.1.1 pairing patch is upstream; see below)
- Bind address: `127.0.0.1` only (`BRIDGE_BIND_ADDR`)
- Auth: every `/sessions/*` route requires `x-bridge-token: $BRIDGE_TOKEN`
  (constant-time comparison; all session routes fail closed when the token is
  empty)
- Credentials and media cross loopback as plaintext while a session is active;
  the Rust server owns encryption at rest. The bridge never sees a DEK.
  Poll-state sidecars (`POLL_STATE_DIR`, default `.run`) are encrypted at rest
  with AES-256-GCM (`0600`) using a key derived via HKDF from the account's
  stable WhatsApp identity credentials; version-1 plaintext files are migrated
  on load.
- This is a **linked device**, not a call client. Call signalling is reported as
  metadata; call audio cannot be placed, received, or recorded.

## Routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Open liveness probe |
| POST | `/sessions/:userId/start` | Start/resume Baileys (`{event_url, internal_base_url}`) |
| POST | `/sessions/:userId/stop` | Stop the socket, keep credentials |
| GET | `/sessions/:userId/status` | Connection status (or `disconnected`) |
| GET | `/sessions/:userId/pairing` | Current pairing snapshot (`phase`, `code`, `phone_number`, `issued_at`, `expires_at`, `last_error`, `last_error_code`, `can_refresh`, `updated_at`) |
| POST | `/sessions/:userId/pairing/refresh` | Explicitly regenerate the code on the live pairing socket (`{phone_number?}`, no reconnect) |
| POST | `/sessions/:userId/pairing/replay` | Re-emit the current `pairing_code`/`qr` event without touching the socket |
| POST | `/sessions/:userId/pairing/abandon` | Stop an unfinished pairing socket and clear pairing state |
| POST | `/sessions/:userId/send` | Send text, media (incl. voice note), or a native poll |
| POST | `/sessions/:userId/messages/edit` | Edit an outgoing message |
| POST | `/sessions/:userId/messages/delete` | Delete an outgoing message |
| POST | `/sessions/:userId/messages/read` | Mark messages read (receipts) |
| POST | `/sessions/:userId/messages/react` | Send/remove a reaction (`emoji: ""` or `remove: true` removes) |
| POST | `/sessions/:userId/messages/vote` | Native poll vote (always `409 unsupported_capability`) |
| POST | `/sessions/:userId/messages/poll/close` | Native poll close (always `409 unsupported_capability`) |
| GET | `/sessions/:userId/profile-picture?remote_id=…` | Profile picture URL; explicit no-photo is `200 {remote_id, url:null}`, upstream 429 is `rate_limited`, timeouts/transient failures are `502 bridge_unavailable` |
| POST | `/sessions/:userId/typing` | Send compose/paused presence |
| POST | `/sessions/:userId/chats/mute` | Mute/unmute a chat (`mode: all\|mentions\|none`; mentions unsupported) |
| POST | `/accounts/:accountId/chats/mute` | Account-scoped alias: exact session key, or the sole active session when unique (404 when none or ambiguous) |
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

Sends accept an optional `client_id` (≤200 chars). The bridge coalesces
concurrent/repeated sends with the same `(remote_id, client_id)` for 10 minutes
and returns the original `{remote_message_id, timestamp}` without calling
WhatsApp twice. Echoes of that send carry `client_id` on the message and in
`raw_metadata` so the server can reconcile them with its local row.

This bridge implements the legacy user-level protocol (`/sessions/:userId/*`)
plus the account-scoped `/accounts/:accountId/chats/mute` alias above; the rest
of the server's account-scoped `/accounts/:accountId/*` protocol is served by
the chat/meta bridges, because WhatsApp sessions are still paired per user.

Errors use `{ "error": { "code": "…", "message": "…" } }`; JSON bodies are
limited to 2 MiB. Errors include `unsupported_capability` (409) for actions
WhatsApp does not expose to a linked device. Request bodies, message content,
credentials, and tokens are never logged.

## Pairing by phone number

`start` takes an optional `phone_number` (E.164 digits). The bridge waits for
the first `qr` connection update — the earliest point where the socket can carry
a node — and then calls `requestPairingCode`, exposing the result as a
`pairing_code` event. On the phone: **Linked devices → Link a device → Link with
phone number instead**.

The four pairing fixes that the old `patches/baileys+7.1.1.patch` carried are
upstream as of Baileys 7.2.3 (guarded by `test/baileys-patch.test.ts`):

1. `link_code_pairing_nonce` is one NUL byte (it used to be the string `'0'`).
2. `link_code_companion_reg` notifications without pairing data are ignored.
3. `requestPairingCode` awaits WhatsApp's answer and rejects a refused request.
4. `companion_platform_id` is derived from the Baileys browser tuple; a brand
   name maps to `OTHER_WEB_CLIENT` (9), which WhatsApp refuses. The web
   companion uses `Browsers.ubuntu("Chrome")` (id 1); the Android companion
   keeps id 1 too (see below).

The bridge also treats close code `515` as *restart required* (reconnect with
the fresh credentials), not as a failed pairing, and keeps a QR-paired identity:
only the code flow sets `creds.registered`, so `creds.account` marks a completed
pairing when deciding whether a stored `me` is a leftover.

### Pairing code lifecycle and recovery

The pairing code TTL is `PAIRING_CODE_TTL_MS` (60 s), but the socket that
carries it stays open for Baileys' wider QR-ref window (~160 s). The bridge
never tears down the socket or wipes credentials just because a UI refresh
request arrives while the current code is valid:

- `POST /sessions/:userId/start` with the same `phone_number` is idempotent
  while the current code is `code_ready` (or the handshake/code request is in
  flight): the socket and code stay put and the current `pairing_code` event is
  replayed to `event_url`. Calling `start` again without `phone_number` and
  without `replace:true` behaves the same.
- `POST /sessions/:userId/pairing/refresh` (or `SessionManager.refreshPairing`)
  asks the live socket for a new code (`requestPairingCode` on the same
  connection) and emits a fresh `pairing_code` event. A UI auto-refresh should
  call this only after the `expires_at` countdown elapses; it must not use
  `start` with a new socket.
- When the code's minute elapses, the snapshot moves to `phase:"expired"`,
  `code:null`, `last_error_code:"pairing_expired"` while the same live socket
  can still be refreshed. Socket timeout/`401` still wipes unregistered
  credentials and ends in `phase:"failed"` with `pairing_expired`.
- `GET /sessions/:userId/pairing` returns the per-user snapshot (idle for an
  unknown user) so a reconnecting/suspended client or WebSocket subscribe can
  recover the live code and `expires_at`. `POST /sessions/:userId/pairing/replay`
  re-emits the current `pairing_code` or `qr` event to the event sink through
  the normal `whatsapp.pairing_code` / `whatsapp.qr` broadcast; no new event
  kinds are introduced. In-process callers can also use
  `SessionManager.getPairingState(userId)`, `subscribePairing(userId, listener)`
  (immediate snapshot + updates), `replayPairing(userId)`,
  `refreshPairing(userId, {phoneNumber?})`, and `abandonPairing(userId)`.
- `POST /sessions/:userId/pairing/abandon` stops an unfinished pairing socket
  and removes the session entry/state. A connected or reconnecting account is
  left untouched (unlink has its own route). Plain `/sessions/:userId/stop`
  also clears pairing state while keeping credentials.
- Pairing state, timers, subscribers and events are keyed per user; refreshing,
  abandoning or stopping one user never touches another user's socket/code.

`start` with `replace:true` for a registered account, `stop` and `logout`
remain the explicit unlink/re-pair paths: only those wipe stored credentials.

## Companion identity: web vs Android (view-once) and re-pairing

Since WhatsApp's November 2026 update, **web-class companions no longer receive
view-once media**. Incoming view-once messages arrive as an unavailable stub
(`view_once_unavailable_fanout`, no ciphertext/media key) and the bridge emits
the honest "View-once photo" placeholder instead of media. Outgoing view-once
photos are unaffected and work from every client. This is a WhatsApp server
policy, not a read-receipt or Baileys regression (Baileys #2930, whatsmeow
#1362).

The bridge can optionally pair as an **experimental Android companion** (Baileys
PR #2201), which WhatsApp still delivers view-once media to in reports
(Baileys #2930; personal accounts). Configuration:

| Env | Values | Default | Meaning |
| --- | --- | --- | --- |
| `WA_BROWSER` (alias `WA_PAIRED_AS`) | `web` \| `android` | `web` | Companion identity for **new pairings**. Unknown values fail startup. |
| `WA_DEVICE_NAME` | 1–32 chars: letters, digits, spaces, `.`, `_`, `-` | `ppipac` | Linked-device label shown by WhatsApp as `Android (<name>)` when `WA_BROWSER=android`. Invalid values fail startup. Ignored for `web`. |
| `WA_ANDROID_VERSION` | `13`, `14`, `14.0` (1–2 digits per part) | `13` | Android version kept in the Android tuple metadata; WhatsApp renders `WA_DEVICE_NAME` as the linked-device label instead. |

Why the default stays `web`: Android companion pairing is experimental and has
open upstream reports of pairing/login failures (#3010, #3210), and WhatsApp
Business accounts reject the Android identity ("You can only link to another
WhatsApp Business app", #2782). Do **not** switch a working Business session.

Implementation (`src/whatsapp/browser.ts`): the Android tuple is a plain
consistent `[deviceName, "Android", androidVersion]` array for both indexed
and destructuring access. Baileys sends `UserAgent.Platform.ANDROID`, omits
`webInfo`, and registers `DeviceProps.PlatformType=ANDROID_PHONE` with
`DeviceProps.os=deviceName` (default `Android (ppipac)`). The service-local
patch `patches/baileys+7.2.3.patch` (applied idempotently by the workspace
`postinstall` via `scripts/apply-baileys-patch.mjs`) keeps the pairing-code
`companion_platform_id` at Chrome (1), the browser id WhatsApp's pairing-code
validator accepts instead of `OTHER_WEB_CLIENT` (9), while sending
`companion_platform_display="Android (<deviceName>)"`. QR data keeps the
existing Android tuple companion index mapping (`OTHER_WEB_CLIENT`, 9).

**Pairing identity and device name are fixed at pairing time.** Changing
`WA_BROWSER` or `WA_DEVICE_NAME` does not migrate an already-linked device, and
the bridge never wipes credentials automatically; it logs a hint when the
stored `creds.platform` makes the mismatch clear. An existing Android pairing
keeps showing the old label (for example `Android (13)`) until it is unlinked
and paired again. To move an existing account to Android with the new label:

1. Put `WA_BROWSER=android` (optionally `WA_DEVICE_NAME=ppipac` and
   `WA_ANDROID_VERSION=14`) in
   `deploy/.env` and rebuild/restart the stack (`deploy/run.sh` or the systemd
   unit; `deploy/run.sh` and `ppipac-stack.sh` export everything from
   `deploy/.env`). Existing paired sessions keep working as web until re-paired.
2. On the phone, optionally remove the old ppipac linked device, then in
   ppipac open **Accounts → WhatsApp → Manage WhatsApp** (connect screen) and
   tap **Unlink WhatsApp**. Stored chats stay; the bridge deletes the WhatsApp
   credentials.
3. Pair again (**Pair WhatsApp**). Enter the phone number to get a code — on the
   phone: WhatsApp → **Linked devices → Link a device → Link with phone number
   instead** — or tap **Scan a QR code instead** and scan it from **Linked
   devices → Link a device**. (QR is the fallback if Android phone-code pairing
   is refused by WhatsApp.)
4. New incoming view-once photos should now arrive with media. View-once
   messages received before the re-pair stay as placeholders (their media was
   never sent to the bridge). To revert, set `WA_BROWSER=web`, unlink, and pair
   again.

Caveats: this is an upstream experimental identity that Facebook/WhatsApp can
stop accepting at any time; a failed Android link may leave the account
unlinked until it is paired again as `web`. WhatsApp's pairing-code validator
may also reject a non-canonical `companion_platform_display` such as
`Android (ppipac)` with `400 bad-request`; the bridge surfaces that refusal as
`last_error` / `last_error_code` instead of handing out a dead code, and
`WA_BROWSER=web` remains the working fallback. Existing sessions keep their old
identity (and Chrome label) until a fresh unlink and re-pair. The bridge keeps
the view-once stub placeholder as a fallback whenever media is still withheld.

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

```json
{
  "type": "message",
  "user_id": "2f1c…",
  "account_id": null,
  "source": "whatsapp",
  "event_id": "01J…",
  "timestamp": "2026-12-04T14:00:00.000Z",
  "data": {}
}
```

`account_id` and `source` are the beta routing fields: WhatsApp sessions are
still user-level (legacy) on this bridge, so every envelope carries
`account_id: null` and `source: "whatsapp"`, which is exactly the combination
the server accepts for its WhatsApp bridge token (any other `source` on a
legacy event is rejected). Delivery is at-least-once with stable `event_id`
retries; `event_id` is a UUID, so it always satisfies the server's
`[A-Za-z0-9._:-]{8,200}` rule. Existing event types keep their shape; the beta
additions are additive.

| Type | Data |
| --- | --- |
| `qr`, `connection`, `chat`, `contacts`, `history` | existing |
| `message` | existing; polls add `kind: "poll"` + `poll`; ephemeral messages add `ephemeral`, `expires_at`; `starred` when known |
| `message_update`, `message_delete` | existing (edits/replies map through `reply_to_remote_id`/`chat_remote_id`) |
| `reaction` | existing; now also emitted when sending is not required; `from_me` marks the linked account's own reactions |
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
  encrypted ballots back to options. The server deserializes `Poll.id` as a
  UUID, so the WhatsApp poll message id (and mock ids) are mapped to a stable
  UUID deterministically; real UUIDs sent by the server pass through unchanged.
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

On the default **web companion**, WhatsApp withholds incoming view-once media
since November 2026: the bridge receives only an unavailable stub and emits a
placeholder row (`raw_metadata.content_type = "view_once_unavailable"`,
`media_unavailable = true`) with no media. Outgoing view-once sends work. See
"Companion identity: web vs Android (view-once) and re-pairing" above for the
experimental Android companion option; the placeholder remains as fallback.

Disappearing messages (`ephemeralMessage` wrappers and chat timers) are marked
with `ephemeral: true` and an `expires_at` computed from the sender's timer.
Ephemeral media is archived immediately as well, so the server keeps a copy
before the sender deletes it. WhatsApp does not send a deletion event when the
timer expires; the server should hide messages at `expires_at`.

## Voice notes

Outgoing audio can set `voice_note: true` (Baileys `ptt`) and `duration_ms`
(the wire `seconds` field). No waveform is attached to outgoing voice notes:
Baileys does not generate one and decoding the audio would require an extra
dependency, so the bridge sends none rather than a fabricated one.

Incoming audio exposes `media.duration_ms` and `media.voice_note`. When
WhatsApp supplied a waveform, the bridge converts the base64 byte string to the
server's peak list (integers clamped to 0-100) and uploads it as a JSON array —
`POST /internal/users/:userId/media` parses the field with
`serde_json::from_str::<Vec<u32>>`, so a base64 value would make the upload
fail with `400`. `media.waveform` in events is the peak array the server
returns; when the legacy upload route drops it (it parses the field but stores
`None`), the bridge re-attaches the peaks it computed, just like `voice_note`.
The bridge never invents a waveform or a transcript.
Transcription stays server-owned (`transcription`/`transcription_status`); the
bridge emits no transcription fields at all.

## Statuses, channels, groups, avatars, archive, and calls

- **Statuses/stories (receive):** live `status@broadcast` messages are emitted
  as `status` with freshly archived media (`forceMedia`, so the bytes are saved
  before the 24-hour window closes). History statuses are not replayed. Status
  votes are ignored. See "Known server-side gaps" below: the server does not
  accept the `status` event type yet.
- **Statuses (send):** not exposed. There is no status route on the bridge, and
  Baileys only fans a status out to recipients when the caller passes a
  `statusJidList` of the viewer set, which this bridge cannot derive. The
  WhatsApp capability matrix does not advertise status posting, so the UI must
  not offer it.
- **Channels/newsletters:** messages from `@newsletter` chats flow as normal
  messages with `chat.kind: "channel"`; reaction/view/participant/settings
  updates are emitted as `newsletter`. Channel media is archived like chat media.
- **Groups:** `group` events include subject, description, announce/restrict,
  community flag, size, ephemeral timer, and participants with `admin` roles.
  Participant add/remove/promote/demote and join requests use `action`.
- **Profile pictures:** contact events carry `avatar_url` when WhatsApp includes
  it; the profile-picture route fetches one on demand with an 8 s bounded
  timeout covering the entire Baileys call (including its privacy-token
  preflight). `200 {remote_id, url}` returns `url: null` only for an explicit
  no-photo answer (Baileys resolved `undefined`/`null` or IQ 404/item-not-found);
  empty or non-http(s) URL answers are also normalized to `null`. `remote_id`
  is required: missing, empty or over-256-character values return
  `400 bad_request`. A present `remote_id` must be a WhatsApp JID: digits with
  an optional leading `+` and optional `:device` suffix (base user of at most
  32 digits) at `s.whatsapp.net`, `c.us`, `lid`, `hosted.lid` or `hosted`;
  group JIDs `digits[-digits]@g.us`; `status@broadcast` or numeric
  `digits@broadcast`; or numeric `digits@newsletter`. Present-but-malformed
  values return `400 invalid_request`; WhatsApp rate limits return
  `429 {error:{code:"rate_limited"}}`, and timeouts,
  connection loss (including a disconnected socket) or other transient failures
  return `502 {error:{code:"bridge_unavailable"}}`. Treat URLs as
  provider-hosted and short-lived; do not proxy them through the server without
  an allowlist (see `docs/SECURITY-REVIEW.md`).
- **Starred/archive:** bridge events expose `starred`, `archived`, `pinned`, and
  `muted_until`. ppipac's local archive/star is server/UI state; the bridge does
  not mutate WhatsApp's archive/star state.
- **Calls:** only signalling (`offer`, `ringing`, `accept`, `reject`, …) is
  emitted as `call`. There is no call audio, recording, dialing, or answering.
  Do not advertise calls as supported.

## Known server-side gaps (beta)

Reported here because the fix belongs to `apps/server` (out of this bridge's
ownership):

1. **`status`, `call`, `group`, `newsletter` events are rejected.** The event
   route in `apps/server/src/api/mod.rs` accepts `qr`, `connection`, `chat`,
   `message`, `message_update`, `message_delete`, `reaction`, `receipt`,
   `presence`, `typing`, `poll`, `poll_update`, `contacts`, and `history`, then
   answers `400 unknown bridge event type` for everything else. Those four types
   are emitted by this bridge (documented above) and are dropped by the
   dispatcher as non-retryable, with a warning that carries routing metadata
   only.
2. **Native polls need an account-owned chat.** The server computes
   `native = capabilities.native_polls && account.is_some()`, so on legacy
   WhatsApp chats (`account_id: null`) it sends a local-poll text summary
   instead of the `poll` payload, and the bridge's native
   `pollCreationMessage` send is never reached from the UI.
3. **`voice_note` is dropped by the upload route.** The server's `MediaRef` has
   no `voice_note` column and `parse_upload` ignores the field. The bridge still
   sends it and re-attaches it on `message` events (unknown media fields are
   ignored by serde), so nothing fails; the flag simply has no server-side
   storage yet.
4. **Waveform persistence.** The server parses `waveform` as `Vec<u32>` JSON,
   but the legacy `/internal/users/:userId/media` route stores `None`. The
   bridge now uploads a JSON peak array (older bridge builds sent base64 and
   failed with `400 invalid waveform JSON`) and re-attaches the peaks to the
   event, so clients still receive them; only server-side persistence is
   missing.
5. **Native poll totals are recomputed from votes.** `UserStorage::set_poll`
   calls `Poll::recompute_totals()`, which derives `totals` only from `votes`.
   WhatsApp polls are anonymous, so the bridge deliberately keeps `votes`
   empty and sends aggregate `totals`; the server then stores every total as
   zero. Fixing this needs the server to trust bridge totals for native polls.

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

## Licence

This service is licensed under **AGPL-3.0-or-later** (see
[`LICENSE`](LICENSE)), not under the FSL-1.1-Apache-2.0 that covers the rest of
ppipac. Baileys brings in a GPL-3.0 dependency (`@cryptography/aes`,
GPL-3.0-or-later; `libsignal` was GPL-3.0 in older 6.x releases and is MIT as of
7.0.1). AGPL-3.0-or-later is compatible with it through GPLv3 section 13, while
the FSL is not. Keep the AGPL licence and third-party notices
when distributing the bridge; if you modify it and offer it to users over a
network, AGPL section 13 requires offering them the Corresponding Source. See
`docs/legal/FSL.md` and `docs/legal/THIRD-PARTY.md` at the repository root.
