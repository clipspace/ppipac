# snapchat-bridge

Experimental, opt-in Snapchat Web sidecar for ppipac beta. It controls one
headless Chromium page per account on `https://web.snapchat.com` through
Playwright (CDP under the hood), reads Snapchat's own Redux store, sends via
Snapchat's own page helpers, and posts standard bridge events to the Rust
server.

- Node 20, TypeScript strict, Fastify 5, standalone package (own
  `package.json` / `package-lock.json`; not part of the root npm workspace,
  same as `services/bridge-chat` and `services/bridge-meta`).
- Listens on `127.0.0.1:18103` by default. Loopback only; do not reverse-proxy.
- Credentials arrive only in `start` / `login/verify`, live only in memory, and
  are never logged or persisted by this service. The Rust server owns the
  encrypted vault.
- **No receipt guarantees:** the bridge never calls read/view receipts,
  `mark_viewed`, `displayedMessages`, the Snapchat player, screenshot/replay
  updates, or `UpdateContentMessage` seen/opened fields. It only reads the
  store and calls Snapchat's own send/decrypt helpers. `POST /read` and
  `POST /typing` are deliberate no-ops, and `capabilities.read_receipts` is
  `false`. The sender should only ever see Delivered (not Opened/Viewed).

Snapchat Web automation is unofficial and may violate Snapchat's terms; use
it only with your own account and accept that Snapchat can change its bundle
or rate-limit/flag automated sessions at any time.

---

## Architecture

```
server ──HTTP loopback──▶ snapchat-bridge (Fastify)
                              │
                              ├─ AccountManager (per-account lock, event queue)
                              │
                              └─ SnapchatWebSession (one Chromium per account)
                                     ├─ BrowserContext with injected cookies
                                     ├─ Page on https://web.snapchat.com
                                     ├─ Store observer (poll snapshot, dedupe by event_id)
                                     ├─ Page-context helper discovery (source-string scan)
                                     └─ SendQueue (FIFO, min gap, capped backlog)
```

### Page-context discovery

No webpack module IDs are hardcoded. Every script pushes a synthetic chunk
into `window.webpackChunk_snapchat_web_calling_app` to capture webpack's
`require`, then finds modules by stable source strings (Cloakchat style). The
Cloakchat minified export keys are tried first as hints; single-function
modules also resolve unambiguously when the minified key changes:

- store: module containing `broadcastTypingActivity`, export with
  `getState` + `setState`;
- snap media helpers: `getSnapDoc` (`chat_snap_play_once_missing_duration`,
  `ViewableOnWeb`), `toMediaReference` / `unzipSnap`
  (`Please ensure video uses H264 encoding`, `get_audio_info_attempt`),
  `getMediaLayers` (`snapdoc_media_missing_list_id`), `importKey`
  (`crypto.subtle.importKey`, `AES-CBC`), `downloadAndDecrypt`
  (`media_download_total_latency`, `forceRefresh=True`);
- text sending: `messaging.sendTextMessage(serializedConversationId, text,
  {messageId: BigInt(...)})`;
- media sending: `messaging.sendMediaMessage({conversations:[...]}, [File])`
  (images/videos only; enables video upload MIME types best-effort like
  Cloakchat's Send Studio).

If Snapchat changes its bundle, start reports a clear `not_snapchat` /
`store_missing` error, and media/send failures return clear
"Snapchat bundle may have changed" errors or emit placeholders instead of
guessing IDs.

### Cookies and credentials

Credential blob stored by the server (never logged):

```json
{
  "mode": "user",
  "cookies": [
    {
      "name": "__Host-sc-a-auth-session",
      "value": "...",
      "domain": "accounts.snapchat.com",
      "path": "/",
      "expires": -1,
      "httpOnly": true,
      "secure": true,
      "sameSite": "Lax",
      "host_only": true
    },
    {
      "name": "sc-a-nonce",
      "value": "...",
      "domain": ".snapchat.com",
      "path": "/",
      "expires": -1,
      "httpOnly": false,
      "secure": true,
      "sameSite": "None",
      "host_only": false
    }
  ],
  "user_agent": "Mozilla/5.0 (X11; Linux x86_64) ... Chrome/161.0.0.0 Safari/537.36",
  "storage_state": { "cookies": [...], "origins": [] }
}
```

Cookie normalization accepts:

- Playwright/CDP cookie arrays (`{name,value,domain,path,expires,httpOnly,
  secure,sameSite}`);
- Android `CookieManager.get`-style maps (`{"name": "value"}` or values with
  `; path=...; domain=...; secure; httpOnly; samesite=...`);
- a `Cookie` header string;
- a Playwright `storage_state` with `cookies`.

Domain rules matter: host-only cookies (especially `__Host-*`) must use a bare
host (`accounts.snapchat.com` / `web.snapchat.com`), never a leading dot;
parent cookies stay `.snapchat.com`. The auth cookie
`__Host-sc-a-auth-session` is always placed host-only on
`accounts.snapchat.com` even if a caller sends it with `.snapchat.com`.
Explicit cookies override stale copies in `storage_state`. Non-Snapchat
cookies are rejected on input and filtered out of live `context.cookies()`
results (Google sign-in iframes may set their own cookies).

### Inbound messages

The observer polls a compact page snapshot (loaded conversations/messages,
decoded text, content type, media flags) on `SNAPCHAT_POLL_INTERVAL_MS`, with
a page-access lock so polls, decrypts and sends never interleave on one page.
The first snapshot is a baseline; only unseen messages are emitted, sorted by
creation time, with deterministic event ids:

```
snapchat:<accountId>:msg:<sha256(conversationId:messageId)[:40]>
```

Self-authored store messages from another device (phone/other web session) are
emitted as standard **outgoing** `message` events: `direction: "outgoing"`,
`sender_remote_id` = the Snapchat account's own user id (same as
`remote_account_id` in `connection`/`status`), `status: "sent"`,
`raw_metadata.snapchat.from_me: true`. Only the store echo of a message this
session just sent is suppressed: by exact returned remote id (5-minute TTL
set) or, when Snapchat has not yet exposed the id, by a one-shot 60-second
fingerprint (conversation + kind + text / media-bearing message). The local
send path already owns that row via the send API + local `receipt`, so it does
not produce a duplicate.

Server matching needed for cross-device outgoing sync: accept a `message`
event whose `message.direction == "outgoing"` (sender id matches the account's
`remote_account_id` / `raw_metadata.snapchat.from_me`) and store it as an
outgoing row without creating a duplicate or an incoming notification. Local
send results remain the primary row and are settled by receipt.

Re-baseline caveat: the observer marks each message seen only after its
handler resolves, so a stop mid-batch leaves the remaining messages unseen.
**V1 limitation — no persistent cursor:** the baseline/seen set lives only in
process memory. Messages that arrive while the bridge process is down are not
replayed from history on restart (and messages already in the store at start
are treated as baseline); this is documented rather than migrating a durable
cursor in v1.

Content types map to ppipac kinds:

| Snapchat `contentType` | ppipac handling |
| --- | --- |
| `1` SNAP | download+decrypt with `chat_snap`, unzip `media~`/`overlay~` (image overlay composited via canvas), upload to server with `view_once: true`; `kind: image/video`, `view_once: true` |
| `2` CHAT | text from `$case: text` / `snapReply.replyText` / protobuf fallback; media falls back to `3` path |
| `3` EXTERNAL_MEDIA | saved chat media → `downloadAndDecrypt` (`chat_media`, falling back to `chat_snap`) → upload → `image`/`video`, `view_once: false` |
| `4` SHARE | text or `[Shared content]` placeholder |
| `5` NOTE | text or `[Note]` |
| `6` STICKER | media decrypt attempt or `[Sticker]` placeholder |
| `7` STATUS | `system` message (`[Snapchat status update]`) |
| `8` LOCATION | text or `[Location]` |
| other | `system` fallback |

Payload-less mobile-only snaps (contentType `1`, zero bytes, no
`remoteMediaReferences`) and decrypt/download/unzip/upload failures emit a
text placeholder (`[Snap — media is not available on Snapchat Web]` /
`[Media — could not be loaded]`) with
`raw_metadata.snapchat = {placeholder:true, reason:...}` rather than fake
media. Snap placeholders keep `view_once: true`. Text is never fetched/read
via a player, so snaps remain unopened.

### Sending

`POST /accounts/:id/send` follows the bridge-chat/Meta body
`{remote_id, kind, text?, media?, reply_to?, view_once?, client_id?}`:

- text → `sendTextMessage`. Per the live Snapchat Web bundle, the third
  argument's `messageId` is forwarded as the content's `quotedMessageId` (the
  quote target), not a new-message id; plain text sends pass no options, quote
  replies pass `{messageId: BigInt(quotedId)}` only for numeric ids (a
  non-numeric quote id is rejected instead of hanging the native queue). The
  new message id is correlated from the new self-authored store message for up
  to `SNAPCHAT_SEND_CORRELATION_TIMEOUT_MS` (default 1500 ms), preferring a
  numeric id; an unconfirmed send falls back to a local sent marker (see
  receipts below) instead of inventing a quoteable remote id;
- media → server attachment is fetched from
  `GET /internal/accounts/:id/media/:mediaId`, sent as a `File` through
  `sendMediaMessage`; images and videos only. The returned id is correlated by
  diffing self-message ids before/after the send (same timeout) and preferring
  a new media-bearing message (never a pre-existing/other-device message);
  fallback tokens are numeric so quote parsing cannot hang. A non-empty
  caption is sent as a follow-up text after the media and preserves
  `reply_to` (the caption carries the quote; `sendMediaMessage` itself has no
  quote argument). Audio/voice/document/sticker, polls, thread ids, and
  view-once sends return structured `unsupported_capability` errors;
- ordering/rate limits → sends are serialized per account with
  `SNAPCHAT_SEND_MIN_INTERVAL_MS` (default 1000 ms) and a bounded FIFO queue
  (`SNAPCHAT_SEND_QUEUE_LIMIT`, default 32; overflow → HTTP 429
  `rate_limited`);
- idempotency → `client_id` is deduplicated per account (in-flight coalescing
  + bounded in-memory TTL cache, 10 minutes / 2000 entries) so retries return
  the same `{remote_message_id, timestamp}` without calling Snapchat again;
  rejected sends are not cached. The cache is process-memory only (lost on
  restart), a documented v1 limitation.

Receipts and confirmation semantics: a send returns a store-correlated remote
id (`confirmed: true`) whenever Snapchat's own result or the new store message
supplies one. Only then does the bridge schedule the standard `receipt` event
(`status: "sent"`, delayed by `SNAPCHAT_SENT_RECEIPT_DELAY_MS`, default 300 ms)
for that own message. If correlation fails (`confirmed: false`), the bridge
returns `remote_message_id: ""` — the server's local-sent marker — so no
receipt is needed and the optimistic row settles immediately instead of racing
an unknown id. Emitted receipts are tracked per (chat, remote id, status) for
10 minutes so result + store echo cannot double-emit; pending receipts are
flushed on explicit stop. Receipts are idempotent status promotions; ordering
assumption: the server must have registered the send response's remote id
before applying the receipt, or buffer/retry unmatched receipts (the parallel
server follow-up adds pending-receipt handling). This is a local ppipac
delivery-status update, **not** a read or view receipt toward the Snapchat
recipient.

### Media flow

Bridges follow the server's account media API (same as bridge-chat/meta):

- inbound Snapchat media is uploaded by the bridge with
  `POST /internal/accounts/:id/media` (multipart, `view_once`, ≤
  `MAX_MEDIA_BYTES` default 25 MiB), and the returned media ref is attached to
  the `message` event. Transient upload failures (`502`/`429`) are retried a
  bounded number of times (`SNAPCHAT_MEDIA_UPLOAD_RETRIES`, default 2) before
  emitting a placeholder; the page script enforces the same byte cap before
  base64 encoding, and the Node side clamps the base64 length/decoded size
  before uploading;
- outbound ppipac attachments are fetched by the bridge with
  `GET /internal/accounts/:id/media/:mediaId`; the response body is read as a
  stream with a hard byte cap even when `Content-Length` is missing/chunked.

The sidecar itself exposes no media HTTP route.

### Crash recovery

A closed/crashed page or disconnected browser is detected by poll/send errors
and relaunched with the same vaulted cookies without resetting the observer's
seen set; a fresh `connection: connected` event confirms recovery. If Snapchat
redirects to login or the store reports unauthenticated, the session moves to
`error` with `last_error_code: "login_required"` and stops polling.

---

## HTTP protocol

Every `/accounts/*` route requires `x-bridge-token`. Comparison is
constant-time and an empty configured token rejects all account routes. The
shared token is accepted for every account; when `start` includes an optional
`account_token`, that token is also accepted for that account's routes and is
used for outbound events and media calls.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| `GET` | `/health` | — | `{status:"ok", service:"snapchat-bridge", version}` |
| `GET` | `/` | — | `{service, version, protocol}` |
| `POST` | `/accounts/:id/start` | `{source:"snapchat", event_url, internal_base_url, user_id, account_token?, credentials}` | `AccountStatus` |
| `POST` | `/accounts/:id/stop` | `{}` | `AccountStatus` |
| `GET` | `/accounts/:id/status` | — | `AccountStatus` |
| `POST` | `/accounts/:id/login/start` | `{source?, credentials?}` | `{state:"browser_required", detail, login_url, user_agent, cookie_domains}` |
| `POST` | `/accounts/:id/login/verify` | `{source?, credentials:{cookies,user_agent,storage_state?}, cookies?, user_agent?}` | `{state:"connected", detail, credentials:{mode:"user", cookies, user_agent, storage_state}}` or `{state:"error", detail, code}` |
| `POST` | `/accounts/:id/send` | `{remote_id, kind, text?, media?, reply_to?, view_once?, client_id?}` | `{remote_message_id, timestamp}` |
| `POST` | `/accounts/:id/read` | `{remote_id, message_remote_ids?, timestamp?}` | `{status:"ok"}` (no-op) |
| `POST` | `/accounts/:id/typing` | `{remote_id, is_typing}` | `{status:"ok"}` (no-op) |
| `GET` | `/accounts/:id/directory/search?q=&limit=` | — | `{status:"ok", contacts}` |
| `POST` | `/accounts/:id/chats/direct` | `{remote_id?, user_id?, username?}` | `{status:"ok", chat, created:false}` or 404 |
| `POST` | `/accounts/:id/logout` | `{}` | `{status:"ok", account}` |
| `POST` | `/accounts/:id/edit\|delete\|leave\|react\|vote\|poll/close\|chats/mute` | — | 501 `{error:{code:"unsupported", ...}}` |

Mobile login handshake:

1. `POST /accounts/:id/login/start` returns
   `{"state":"browser_required","login_url":"https://accounts.snapchat.com/v2/login","user_agent":"<desktop Chrome UA>","cookie_domains":["accounts.snapchat.com","web.snapchat.com",".snapchat.com","www.snapchat.com"]}`.
2. The app opens the login URL in its WebView with that UA and harvests cookies
   for those domains.
3. `POST /accounts/:id/login/verify` validates the cookies in a throwaway
   Chromium context on `web.snapchat.com`, extracts the Snapchat user id/auth
   shell, and returns the vaultable credential blob only when authenticated.
   Invalid cookies → `state:"error", code:"login_rejected"`; browser failures →
   `state:"error", code:"browser_unavailable"`.

Events (POSTed to the `event_url` from `start` with `Authorization: Bearer` and
`x-bridge-token`): bounded at-least-once retry queue with deterministic
`event_id` dedup. Delivery is strictly serialized per account; a retryable
failure blocks the head of the queue (head-of-line blocking with exponential
backoff up to `EVENT_RETRY_ATTEMPTS`) so newer events cannot overtake it.
When the queue is full, a critical `connection`/`receipt` event may evict an
older queued non-critical message or use a bounded 16-event critical reserve.
Explicit stop/start-failure calls `drain(500 ms, critical 2500 ms)`: it waits
for ordinary events up to 500 ms and extends to 2.5 s while any
`connection`/`receipt` event is pending, flushing retry waits too; timeout and
closing with critical events still queued are logged. `EVENT_CONCURRENCY` is accepted but delivery stays serialized to keep
per-account order.

```json
{
  "type": "message",
  "user_id": "<owner>",
  "account_id": "<account>",
  "source": "snapchat",
  "event_id": "snapchat:<account>:msg:<hash>",
  "timestamp": "2026-01-01T00:00:00.000Z",
  "data": {
    "chat": {"remote_id": "<conversation uuid>", "title": "Alice", "kind": "direct"},
    "message": {
      "remote_id": "<snapchat message id>",
      "sender_remote_id": "<snapchat user id>",
      "sender_name": "Alice",
      "timestamp": "...",
      "direction": "incoming",
      "kind": "image",
      "text": null,
      "media": {"id": "<server media id>", "kind": "image", "mime_type": "image/jpeg"},
      "view_once": true,
      "reply_to_remote_id": null,
      "historical": false
    },
    "raw_metadata": {"snapchat": {"content_type": 1, "decrypted": true}}
  }
}
```

Connection events use `data.state` (`connecting`/`connected`/`disconnected`/
`error`), `remote_account_id`, `display_name`, `capabilities`, `last_error`,
`last_error_code`. `capabilities.read_receipts` is false.

Local sent receipt after an outbound send:

```json
{
  "type": "receipt",
  "user_id": "<owner>",
  "account_id": "<account>",
  "source": "snapchat",
  "event_id": "snapchat:<account>:receipt:<hash>",
  "timestamp": "...",
  "data": {
    "chat_remote_id": "<conversation uuid>",
    "message_remote_ids": ["<remote message id returned by send>"],
    "status": "sent",
    "timestamp": "..."
  }
}
```

---

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `BRIDGE_SNAPCHAT_PORT` | falls back to `BRIDGE_PORT`, `PORT`, then `18103` | HTTP port |
| `BRIDGE_BIND_ADDR` | `127.0.0.1` | Bind address; keep loopback |
| `BRIDGE_TOKEN_SNAPCHAT` | falls back to `BRIDGE_TOKEN` | Scoped shared secret with the server; empty fails closed |
| `BRIDGE_LOG_LEVEL` | `LOG_LEVEL` or `info` | Pino level |
| `BRIDGE_ALLOWED_ORIGINS` | — | Comma-separated exact server origins allowed for `event_url` / `internal_base_url` (loopback is allowed by default) |
| `BRIDGE_ALLOW_LOOPBACK_SERVER_URLS` | `1` | Allow loopback server URLs on any port |
| `BRIDGE_EVENT_URL` / `EVENT_URL` | — | Optional fallback `event_url` when `start` omits it |
| `BRIDGE_INTERNAL_BASE_URL` / `INTERNAL_URL` | — | Optional fallback `internal_base_url` when `start` omits it |
| `EVENT_RETRY_ATTEMPTS` | `5` | Event retries after first failure (0–10) |
| `EVENT_CONCURRENCY` | `1` | Accepted for compatibility; delivery is always serialized per account to preserve order |
| `EVENT_QUEUE_LIMIT` | `1000` | Bounded event queue |
| `EVENT_REQUEST_TIMEOUT_MS` | `10000` | Event POST timeout |
| `EVENT_MAX_BYTES` | `1048576` | Reject oversized event envelopes |
| `SERVER_REQUEST_TIMEOUT_MS` | `15000` | Server media calls/application error timeout |
| `MAX_MEDIA_BYTES` | `26214400` (25 MiB) | Inbound/outbound media cap |
| `SNAPCHAT_POLL_INTERVAL_MS` | `1500` | Store poll interval (250–60000) |
| `SNAPCHAT_SEND_MIN_INTERVAL_MS` | `1000` | Minimum gap between outbound send starts |
| `SNAPCHAT_SEND_QUEUE_LIMIT` | `32` | Max queued sends before 429 |
| `SNAPCHAT_SENT_RECEIPT_DELAY_MS` | `300` | Delay before posting the local `receipt: sent` after a confirmed send result (0–5000) |
| `SNAPCHAT_SEND_CORRELATION_TIMEOUT_MS` | `1500` | Max wait for the new self store message to correlate its remote id (0–5000) |
| `SNAPCHAT_MEDIA_UPLOAD_RETRIES` | `2` | Bounded retries for transient inbound media uploads (0–5) |
| `SNAPCHAT_MEDIA_UPLOAD_RETRY_DELAY_MS` | `250` | Base backoff for media upload retries |
| `SNAPCHAT_MAX_CONCURRENT_LOGINS` | `2` | Global cap on concurrent login/verify Chromium checks (per-account serialized) |
| `SNAPCHAT_LAUNCH_TIMEOUT_MS` | `8000` | Chromium launch timeout (2–15 s) |
| `SNAPCHAT_NAVIGATION_TIMEOUT_MS` | `8000` | `web.snapchat.com` navigation timeout (2–15 s) |
| `SNAPCHAT_START_TIMEOUT_MS` | `8000` | Wait for app shell/store readiness (2–15 s) |
| `SNAPCHAT_HELPER_TIMEOUT_MS` | `8000` | Per-evaluate page helper timeout (1–120 s) |
| `SNAPCHAT_CHROMIUM_EXECUTABLE_PATH` | — | Optional explicit Chromium/headless-shell binary |

Timeout budget note: worst-case `login/verify` is launch + navigation +
identity wait = 8 + 8 + 8 = 24 s, fitting inside the server's 30 s
`BRIDGE_LOGIN_TIMEOUT`; account `start` has the same 24 s worst case inside the
server's 60 s start budget. Raising the individual values through env can
break that fit.

---

## Development and tests

```bash
cd services/snapchat-bridge
npm install
npm run build
npm run typecheck
npm test
npm start          # needs BRIDGE_TOKEN_SNAPCHAT (or BRIDGE_TOKEN)
```

Tests are hermetic: fake browser/page/context driver, fake media client, and
an in-process HTTP event collector; no real Snapchat account or Snapchat
network access is used. `npx tsc --noEmit` is clean and `npx vitest run`
passes the unit/HTTP/mapping/no-receipt suites.

---

## Deploy prerequisites

- Install Playwright's Chromium/headless shell on the server host:

  ```sh
  cd services/snapchat-bridge
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
  npx playwright install --with-deps chromium-headless-shell
  # or: npx playwright install --with-deps chromium
  ```

  Playwright 1.66.1 expects Chromium revision `1260` / headless-shell `1260`.
  On this host the M0 spike already installed them at
  `/tmp/opencode/snapchat-spike/pw-browsers` (`chromium-1260`,
  `chromium_headless_shell-1260`); a deploy can either run the install above
  into the default cache (`~/.cache/ms-playwright`) or point
  `PLAYWRIGHT_BROWSERS_PATH=/tmp/opencode/snapchat-spike/pw-browsers` (or set
  `SNAPCHAT_CHROMIUM_EXECUTABLE_PATH` to a specific binary). The Dockerfile
  installs `chromium-headless-shell` with system deps in the runtime image.
- Launch on loopback port `18103` (`BRIDGE_SNAPCHAT_PORT=18103`), with
  `BRIDGE_TOKEN_SNAPCHAT` set to a distinct secret from the server config and
  `BRIDGE_BIND_ADDR=127.0.0.1` (or `0.0.0.0` inside a container behind
  loopback networking). The server must point `BRIDGE_SNAPCHAT_URL` at it
  (`deploy` config is owned by another change).
- Chromium needs `--no-sandbox --disable-dev-shm-usage` (already passed by the
  driver) and enough memory for one headless browser per active Snapchat
  account; sessions are single-session per account (do not run the same
  Snapchat account in two browser contexts/processes at once).
- Snapchat Web is a single-page app with a WASM messaging worker. Snapchat's
  CSP blocks `fetch` to localhost, so all bridging goes through Node/Playwright,
  never in-page network calls to ppipac.

---

## What needs real-account validation

No real Snapchat account was used while building or testing this service.
Before relying on it, validate with a test account:

1. **Login cookies end-to-end:** Google/Apple login inside the mobile WebView,
   harvesting the exact cookie domains, `login/verify` accepting them, and
   remembering the desktop UA; confirm the account stays signed in across
   bridge restarts and that a revoked session surfaces `login_required`.
2. **Bundle discovery on the live bundle:** store module needle
   (`broadcastTypingActivity`) and all six snap-media helper source strings +
   export keys on the current production bundle; repeat after Snapchat
   deploys because minified export keys can change even when source strings
   match.
3. **Text send + receipts:** `sendTextMessage` serialized conversation id
   resolution from `messaging.feed`/store, new-message-id correlation from the
   store, quote replies (`opts.messageId` as `quotedMessageId`), the "IS USING
   SNAPCHAT FOR WEB" status notice created by Snapchat, and the server's
   outbound row flipping from `pending` to `sent` after the delayed local
   `receipt` event (and not turning into "failed" on the server's unacked
   timer).
4. **Media send:** `sendMediaMessage` image/video `File` upload, video MIME
   patch, new-media store-id correlation, caption follow-up text, and a local
   `receipt: sent` for both media and caption rows.
5. **Media decrypt/download:** snaps (`chat_snap` + zip overlay compositing),
   saved chat media (`chat_media`/`chat_snap` context fallback), content-type
   sniffing, and whether any Snapchat prefetch/decrypt side effect changes
   `openedBy` (Cloakchat observed no change, with one unexplained delay in
   its notes; not guaranteed undetectable).
6. **Snap peek blocked/payload-less cases:** mobile-only snaps already produce
   placeholders by design; verify other server-side blocks/rate limits also
   degrade to placeholders and never to fake media.
7. **Rate limits and session contention:** Snapchat may throttle or flag web
   automation when the same account is active in the app/another browser or
   when sends are faster than `SNAPCHAT_SEND_MIN_INTERVAL_MS`; tune the
   interval/backlog if needed.
8. **Long-running page stability:** idle reloads, WebSocket reconnect, and
   Chromium crash recovery over hours under systemd/Docker memory limits.

- Start/stop is serialized by a session lifecycle epoch: stop cancels an
  in-flight launch/readiness wait, never arms the observer timer afterwards,
  and never emits `connected` after the stop. Manager shutdown waits for
  in-progress account/login locks to observe shutdown before clearing them.
- Receipts are emitted only for confirmed remote ids, with a 300 ms delay;
  the server must apply them after the send response registered the remote id
  or buffer unmatched receipts (server follow-up).
- The `client_id` idempotency cache is in-memory per session (10-minute TTL);
  a bridge restart forgets it, so a retry across a restart may resend.

## Out of scope / unimplemented

- No official Snapchat API and no HTTP replay of Snapchat's encrypted
  messaging engine.
- No Snapchat read/view receipts, typing indicators, reactions, edits,
  deletes, polls, voice notes, stickers sending, or story viewing.
- No sending view-once snaps (returns `unsupported_capability`); inbound snaps
  are decrypted/peeked server-side without opening the Snapchat player.
- No creating a new conversation for a friend who has never chatted; direct
  chat resolution reuses an existing loaded store conversation.
