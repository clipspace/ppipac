# Beta multi-bridge security review

Status: read-only review of branch `beta`, 2026-12-03. Scope: `docs/SECURITY-REVIEW.md`
only; no code or other docs were modified.

This review covers the multi-bridge design in `docs/BETA-CONTRACT.md`, the current
`apps/server` foundation, the existing `services/whatsapp-bridge`, and the new
`services/bridge-chat` scaffold. `services/bridge-meta` does not exist yet.

## Important framing: design vs implementation

The beta account API is **not implemented** in the Rust server yet. The server
still exposes only `/whatsapp/*` and the single-user WhatsApp bridge protocol.
`services/bridge-chat` contains only `types.ts`, `config.ts`, `auth.ts`, and
`errors.ts`; it has no HTTP server, session manager, or adapters. `bridge-meta`
is absent. The web client already has beta account/poll calls and fallback source
metadata, but the server returns `404` for `/accounts`, `/sources`, and poll
routes.

Therefore most findings below are **design-time must-fix items that will become
vulnerabilities if the contract is implemented literally**, plus findings in the
foundation that the new bridges will inherit. Findings against the existing
WhatsApp path are exploitable today.

Severity: **Critical** = cross-user/credential compromise; **High** = account or
data compromise under a plausible compromise/misconfiguration; **Medium** =
defense-in-depth, DoS, or privacy; **Low** = hardening.

---

## Executive summary: top risks

1. **One global bridge token plus `user_id`-only internal routes.** Any holder
   of the bridge token can read/write/delete *any* user's WhatsApp credentials,
   upload or fetch *any* user's media, and inject events into *any* user's
   mailbox. Adding three bridge services with the same token turns the weakest
   bridge (the Meta webhook-facing one) into a master key for every account.
2. **Event ingestion trusts `user_id` from the body and records the event id
   before validating or storing the event.** A transient failure (locked vault,
   invalid media, malformed data) permanently drops the message on retry, and a
   malicious bridge can pre-seed event ids to suppress events. `event_id` is a
   global primary key, not scoped per account.
3. **Bridge `/start` accepts caller-controlled `event_url` and
   `internal_base_url`.** A caller with the bridge token can redirect an active
   session's event stream to an external host (message exfiltration) and can
   make the bridge send its bearer token to an arbitrary URL. This is SSRF,
   token disclosure, and message-content exfiltration in one path.
4. **No account-scoped schema.** Chats/contacts use global `remote_id UNIQUE`
   and lookups by `remote_id` alone. Two accounts (or two sources) with the same
   remote id collide; a bridge for account A can modify account B's chat. The
   public `Chat`/`Message` types have no `source`/`account_id`, and the DTO
   guesses `source` from `remote_id.is_some()`, so every bridge chat is labeled
   WhatsApp.
5. **Plain mode stores bridge credentials in plaintext**, while the beta
   contract claims every account credential is encrypted with the user's DEK.
   Plain-mode users have no DEK, so the contract cannot be met without a new
   design decision.
6. **Meta webhook verification and ingress are unspecified and unimplemented.**
   A Meta webhook must be verified with HMAC over the raw body using the app
   secret, routed by verified page/IG id, and never trust the payload alone.
   The current per-account `app_secret` field is user-supplied and cannot be
   used as a global verifier without a strict account/ownership mapping.
7. **WebSocket sessions survive logout and the token is logged in query
   strings.** Logout deletes the DB session but an already-upgraded socket keeps
   receiving that user's events. `TraceLayer` logs the full URI, and the example
   `RUST_LOG` enables `tower_http=debug`, exposing `?token=...` to logs.
8. **Media processing is a DoS and content-type problem.** Arbitrary images are
   decoded synchronously with no pixel/dimension limits (decompression bombs),
   MIME/kind/file name are client-controlled, and view-once thumbnails bypass
   the one-time view check and are cached for a day.
9. **Secret hygiene is weak.** Docker Compose falls back to a known
   `dev-only-insecure-token`; `deploy/.env` exists with a live-looking 64-hex
   bridge token and mode `0664` (world-readable). Treat that token as compromised
   and rotate it after fixing permissions.

---

## Must-fix before any beta account can be created

### B-1. Critical: scope the bridge token and every internal route to one account

**Evidence**

- Internal routes are authenticated by a single instance-wide token:
  `apps/server/src/api/mod.rs:103-115` and `:290-305`.
- Credentials routes accept only a `user_id`:
  `apps/server/src/api/mod.rs:1860-1932`.
- Media routes accept only `user_id`/`media_id`:
  `apps/server/src/api/mod.rs:1934-1974`.
- Event ingestion accepts only a `user_id` from the body:
  `apps/server/src/api/mod.rs:1477-1491`.
- The beta contract uses one `x-bridge-token` for all bridges:
  `docs/BETA-CONTRACT.md:138-147`.

**Impact**

With WhatsApp + chat + Meta bridges sharing the token, a compromise of the
Meta bridge (which is exposed to webhook traffic) allows an attacker to:

- download decrypted WhatsApp credentials for every user;
- overwrite a user's credentials with the attacker's session (account takeover);
- read/upload media into any user's mailbox;
- inject messages, QR codes, connection states, edits, deletes, and reactions
  into any user's WebSocket stream.

This is a cross-tenant compromise, not a single-account compromise. "Loopback"
is not an authorization boundary on a multi-user host or a shared container
network.

**Required fix**

- Use per-bridge credentials (`BRIDGE_TOKEN_CHAT`, `BRIDGE_TOKEN_META`, etc.),
  or better, per-account short-lived capability tokens minted by the server at
  start. Prefer mTLS or a Unix socket over a shared bearer token.
- Never authorize an internal request from `user_id` alone. Require
  `(user_id, account_id, source)` and verify that the account belongs to the
  user and to the calling bridge before any read/write.
- Remove the general `GET /internal/users/:id/.../creds` route, or make it
  account-scoped and one-shot. The server should push credentials at start and
  not expose a standing "read any credentials" endpoint.
- Scope media routes by `account_id` and verify the media row belongs to that
  account, not just the user.
- Add tests: a chat-bridge token must not read WhatsApp creds, and a bridge
  token for account A must not read/write account B.

### B-2. Critical: validate the event envelope and commit idempotency only after success

**Evidence**

- `BridgeEventEnvelope` has only `type`, `user_id`, `event_id`, `data`; the beta
  envelope's `account_id`/`source` are ignored:
  `apps/server/src/api/mod.rs:1304-1311` vs `services/bridge-chat/src/types.ts:458-466`.
- The server resolves the user from the body, records the event id, and only
  then opens storage/parses the event:
  `apps/server/src/api/mod.rs:1477-1491`.
- `record_bridge_event` inserts first, returns `false` on replay:
  `apps/server/src/db.rs:402-417`.
- `event_id` is a global primary key:
  `apps/server/src/db.rs:570-575`.

**Impact**

- If the vault is locked, storage fails with `423`, but the event id is already
  recorded. The bridge retries; the server answers `duplicate: true`; the
  message is lost permanently.
- A malformed event (invalid media reference, bad timestamp, oversized field)
  has the same effect.
- Any token holder can pre-record an event id to suppress a later legitimate
  event, or reuse another user's event id because the key is global.
- No timestamp window means events can be replayed from old captures if the id
  is not known; only exact ids are deduplicated.

**Required fix**

- Require `account_id` and `source` in the envelope; verify them against the
  authenticated bridge/account before touching storage.
- Scope deduplication to `(account_id, event_id)`; validate `event_id` as a UUID
  or bounded opaque id.
- Insert the dedupe row only after the event is successfully applied, or use a
  two-phase `pending -> done` table in a transaction. On failure, allow retry.
- Enforce a timestamp window (e.g. ±10 minutes, configurable for history import)
  and reject future events beyond a small clock skew.
- Add per-event collection limits (`contacts`, `history`, reaction arrays) and
  field-length caps; the 5 MiB body limit alone allows large row amplification.
- Schedule `prune_bridge_events` (currently only tested, never called:
  `apps/server/src/db.rs:419-425`).

### B-3. Critical: never accept `event_url`/`internal_base_url` from the bridge caller

**Evidence**

- `/sessions/:userId/start` parses both URLs from the request:
  `services/whatsapp-bridge/src/server.ts:142-150`, `:237-246`.
- For an already-running session, only `eventUrl` is updated:
  `services/whatsapp-bridge/src/sessions/manager.ts:110-116`.
- New sessions store `internalBaseUrl` from the request:
  `services/whatsapp-bridge/src/sessions/manager.ts:125-150`.
- `HttpServerClient` attaches `Authorization: Bearer <bridge token>` to any
  base URL it is given:
  `services/whatsapp-bridge/src/server-client.ts:54-75`, `:168-173`.
- `EventDispatcher` posts to the caller-supplied `event_url`:
  `services/whatsapp-bridge/src/events.ts:144-152`.

**Impact**

A caller with the bridge token can:

- change an active session's event sink to an attacker-controlled URL and
  receive all future message text, media ids, reactions, receipts, and presence;
- make the bridge send its bearer token to an arbitrary host by starting a
  session with `internal_base_url = https://attacker` (token disclosure);
- use the bridge as an SSRF client against link-local/metadata addresses.

The token already grants a lot, but this path additionally converts it into
plaintext message exfiltration and token propagation. The beta contract will
copy the same pattern into `bridge-chat`/`bridge-meta` unless fixed centrally.

**Required fix**

- Remove `event_url` and `internal_base_url` from the start body, or accept only
  a closed enum/opaque session id and resolve the URLs from bridge configuration
  (`SERVER_INTERNAL_URL`, `EVENT_SINK_URL`).
- If runtime URLs are unavoidable, allowlist exact origins (scheme + host +
  port), reject redirects, and never attach a bearer token to a URL that came
  from the request.
- Bind each session to the server-issued `(user_id, account_id, source)` tuple;
  reject a start that changes the sink for an existing session unless it is the
  same configured origin.
- Add a test that a start request with an external URL is rejected and that no
  token is sent to it.

### B-4. Critical: add account ownership to the data model; `remote_id` is not globally unique

**Evidence**

- `Chat` and `Message` have no `source`/`account_id`:
  `apps/server/src/models/mod.rs:211-229`, `:263-290`.
- `ChatDto` infers source from `remote_id.is_some()`:
  `apps/server/src/api/mod.rs:166-178`.
- `chats.remote_id` and `contacts.remote_id` are globally `UNIQUE` within a
  user's database:
  `apps/server/src/storage/mod.rs:43-45`, `:99-101`.
- Chat/message lookups use `remote_id` alone:
  `apps/server/src/storage/mod.rs:601-608`, `:932-946`; event handlers use
  `get_chat_by_remote_id` without an account:
  `apps/server/src/api/mod.rs:1699-1706`, `:1735-1742`, `:1767-1774`.
- The WhatsApp bridge session key is `user_id`, not `account_id`:
  `apps/server/src/api/mod.rs:1241-1254` and
  `services/whatsapp-bridge/src/sessions/manager.ts:79-80`.

**Impact**

- Two Telegram accounts, or a Telegram account and a Discord bot, can produce the
  same `remote_id`; the second upsert rewrites the first chat (title, kind,
  avatar) or returns a conflict.
- A malicious/buggy bridge for account A can update or delete a message in
  account B's chat by choosing the same `remote_id`.
- Contacts collide and overwrite each other across accounts.
- Multiple WhatsApp accounts per user cannot work: the bridge keys sessions by
  user and `whatsapp_status` is keyed by user (`apps/server/src/db.rs:576-582`).
- The public API mislabels every bridge chat as `whatsapp`, so the UI and any
  server-side capability checks operate on the wrong source.

**Required fix**

- Add an `accounts` table and `account_id` columns to `chats`, `messages`,
  `media`, `contacts`, and status rows. Add `source` explicitly.
- Change uniqueness to `(account_id, remote_id)` for chats/contacts and
  `(account_id, chat_id, remote_id)` where appropriate. Every bridge lookup must
  include `account_id`.
- Key bridge sessions by `(user_id, account_id)`; update the WhatsApp bridge
  protocol/path to carry `account_id` (or a default account for legacy rows).
- Store `source` on chat/message and stop inferring it from `remote_id`.
- Migrate existing WhatsApp rows to a synthetic default account or a nullable
  `account_id` with an explicit `source = 'whatsapp'`; do not guess at runtime.
- Add a migration test with two accounts that share a remote id: they must remain
  separate, and a bridge event for one must not touch the other.

### B-5. High: plain mode cannot satisfy the credential-encryption contract

**Evidence**

- `put_creds` writes the credential JSON verbatim when `storage_mode = plain`:
  `apps/server/src/api/mod.rs:1906-1916`.
- `get_creds` returns it verbatim for plain users:
  `apps/server/src/api/mod.rs:1874-1883`.
- Plain mode is documented as unencrypted, with no DEK:
  `docs/SECURITY.md:110-111`; `apps/server/src/models/mod.rs:163-177`.
- The beta contract says every account credential is encrypted with the user's
  DEK under `accounts/<account_id>/credentials.enc` with AAD binding user,
  account, and source: `docs/BETA-CONTRACT.md:165-171`.

**Impact**

A plain-mode user's Telegram bot token, Discord bot token, Slack tokens, Matrix
access token, Meta app secret, and page token would sit in plaintext on disk
(and in backups). That is a much higher-value target than message text: a bot
token usually grants control of the bot identity, and a page token can post/read
as the page. The `credentials.enc` extension would be misleading.

**Required fix**

- Either reject bridge-account creation for plain-mode users with a clear
  `bad_request`/`unsupported` code, or introduce an explicit per-instance key
  and document the weaker threat model. Do not silently store plaintext.
- If a per-instance key is used, do not call it E2E or user-key encryption.
- Define the AAD explicitly, e.g.
  `ppipac:v1:<username>:account.credentials:<account_id>:<source>`. AAD must
  include `source` so a blob cannot be moved between a Telegram and a Discord
  account with the same id.
- Add a test that swapping `credentials.enc` between two accounts, or between
  two sources, fails authentication.

### B-6. High: Meta webhook signature verification and ingress must be designed before `bridge-meta`

**Evidence**

- No `services/bridge-meta` exists, but the contract requires it:
  `docs/BETA-CONTRACT.md:135-136`.
- Bridges are supposed to be loopback-only and never published:
  `docs/SECURITY.md:244-248`; `docs/BETA-CONTRACT.md:132-136`.
- The web UI asks for a per-account Meta `app_secret`:
  `apps/web/lib/sources.ts:120-160`.
- The bridge-chat types include `poll`/`history`/`contacts` events but no
  webhook verification type: `services/bridge-chat/src/types.ts:429-466`.

**Impact / design gap**

Meta must reach a webhook endpoint from the public internet, but the bridges are
loopback-only. There is no documented ingress (public reverse-proxy route to
`bridge-meta`, or server proxy). If `bridge-meta` is exposed directly, it
violates the "never expose the bridge port" rule. If it is not exposed, Meta
webhooks never arrive.

Per-account `app_secret` is also awkward: the webhook must be verified *before*
the account is known. A payload can claim any `page_id`/`ig_user_id`. If the
bridge tries every stored secret until one verifies and then routes by the
payload's page id, a tenant can forge events for another tenant. If the bridge
uses a user-supplied secret as the verifier, the tenant controls the verifier.

**Required fix**

- Verify `X-Hub-Signature-256` as `HMAC-SHA256(app_secret, raw_request_body)`
  over the exact bytes, in constant time, before JSON parsing; reject missing or
  malformed signatures. Do not re-serialize JSON before verifying.
- Verify the GET `hub.verify_token` in constant time; echo `hub.challenge` only
  on exact match.
- Map `(app_id, page_id/ig_user_id)` to exactly one account and verify ownership
  of that page/IG id via the Graph API at connect time. Use that account's app
  secret, not "any secret that verifies".
- Prefer an instance-level Meta app secret in the bridge environment (or a
  server-held secret) over a user-supplied per-account secret. If per-account
  secrets are kept, a tenant must never be able to sign a payload that routes to
  another tenant's account.
- Enforce replay/idempotency on `mid`/event ids, a timestamp window, body limits,
  and an allowlist for media hosts (`lookaside.fbsbx.com`, Graph API hosts).
- Document the public ingress in `docs/BRIDGES.md`/deployment docs: a single
  `/webhooks/meta` route to `bridge-meta`, not a published bridge port.
- Add tests: missing signature, wrong signature, valid signature but wrong
  page id, replay, and a payload that claims another tenant's page id.

### B-7. High: WebSocket auth is not revocable and leaks through logs

**Evidence**

- WS token is accepted only from `?token=`:
  `apps/server/src/ws/mod.rs:20-47`.
- The socket is authorized once at upgrade; the loop never revalidates the
  session:
  `apps/server/src/ws/mod.rs:95-152`.
- Logout deletes the DB session but does not close existing sockets:
  `apps/server/src/auth/mod.rs:636-640`.
- `TraceLayer::new_for_http()` logs the request URI, including the query:
  `apps/server/src/api/mod.rs:122`.
- The example environment enables `tower_http=debug`:
  `.env.example:26`.

**Impact**

- After logout/lock/expiry, an already-open socket keeps receiving
  `message.new`, `message.updated`, `chat.updated`, and other events for that
  user until the client closes it. With multiple sessions, logout does not
  terminate the other session's socket.
- The session token appears in server logs and reverse-proxy access logs. A
  30-day token in a log is a long-lived credential.

**Required fix**

- Add a per-session connection registry; close sockets for a session on logout,
  lock, expiry, and password change. Alternatively, check session validity
  periodically inside the socket loop.
- Replace the query token with a single-use, short-lived WS ticket obtained over
  an authenticated POST, or use a `Sec-WebSocket-Protocol` value. If query
  tokens remain, add a custom trace span that redacts the query string and
  configure proxy log redaction.
- Add an Origin allowlist on the WS upgrade (browsers send `Origin`), and a
  per-user connection limit.
- Add a test that logout closes an existing socket and that a log capture does
  not contain the token.

### B-8. High: media decoding, MIME handling, and view-once thumbnails

**Evidence**

- Upload fields (`kind`, `mime_type`, `file_name`) are client-controlled:
  `apps/server/src/api/mod.rs:999-1105`.
- The MIME is echoed into `Content-Type` with no `X-Content-Type-Options` or
  `Content-Disposition`:
  `apps/server/src/api/mod.rs:269-278`.
- Thumbnail generation decodes arbitrary images synchronously in an async
  handler with no pixel/dimension limits:
  `apps/server/src/storage/mod.rs:1606-1627`; upload path
  `apps/server/src/api/mod.rs:1108-1136`.
- Public download enforces view-once, but thumbnail serving does not:
  `apps/server/src/api/mod.rs:1144-1181` vs `:1184-1207`.
- Thumbnails are generated for every image upload, including view-once:
  `apps/server/src/storage/mod.rs:1173-1175`, `:1224-1252`.
- If a view-once media is not linked to a message, the public download never
  consumes it: `apps/server/src/api/mod.rs:1158-1168`.

**Impact**

- A small compressed image with huge dimensions can exhaust memory/CPU and block
  a Tokio worker (decompression bomb). Concurrent uploads amplify it.
- A user can upload HTML/SVG with `mime_type: text/html` or a misleading `kind`
  and get it served from the API origin. With a same-origin `/api` proxy this is
  a stored-XSS primitive if a future client ever navigates to the media URL or
  adds cookie auth. At minimum it is a content-type confusion / phishing vector.
- View-once images remain available through `/thumbnail` after the one-time
  view, and the thumbnail is cached `private, max-age=86400`.
- An orphan view-once upload can be downloaded repeatedly.

**Required fix**

- Decode with `image::io::Limits` (max width/height/alloc) and run it on
  `spawn_blocking`; enforce a per-user upload rate and disk quota. Reject
  animated/oversized formats or cap frames.
- Allowlist MIME types and sniff magic bytes. Force
  `X-Content-Type-Options: nosniff`; for anything not safely renderable, use
  `Content-Disposition: attachment`. Never echo an unvalidated MIME.
- Do not generate or serve thumbnails for view-once incoming media until the
  reveal, or consume the view-once state on thumbnail access. Use `no-store`.
- Track consumption on the media row itself, not only via a linked message, so
  orphan media cannot bypass view-once.

### B-9. High: account enumeration, login timing, and rate-limit gaps

**Evidence**

- Unknown username returns before Argon2; known username runs Argon2:
  `apps/server/src/auth/mod.rs:535-541`. Same error text, different timing.
- Registration returns `409 username is already taken`:
  `apps/server/src/db.rs:188-192`; `apps/server/src/auth/mod.rs:365-404`.
- `GET /api/v1/instance` is unauthenticated and returns `user_count`:
  `apps/server/src/api/mod.rs:352-365`, route at `:74`.
- Login/register rate limits are keyed by the raw username string, before
  username validation:
  `apps/server/src/auth/mod.rs:366`, `:529`.
- The limiter map grows without bound and has no IP/global key:
  `apps/server/src/auth/mod.rs:225-265`.
- No rate limits on media upload, message send, bridge events, account creation,
  poll votes, or WS connections.

**Impact**

- Username existence leaks by response code (register) and timing (login).
- An attacker can spray many usernames; the per-username limiter never triggers
  for distinct names, and the map itself is a memory DoS.
- A huge username (up to the 2 MiB body limit) is interpolated into the limiter
  key before validation, causing large allocations per request.
- Open registration up to `MAX_USERS` means anyone can create accounts on a
  public instance unless the owner keeps the limit at 1.

**Required fix**

- Validate/bound the username before using it as a limiter key; use a keyed hash
  or truncate.
- Perform a dummy Argon2 verification for unknown users so login timing is
  uniform.
- Return a generic registration result or apply a strict per-IP/global limiter
  to registration; do not expose `user_count` to unauthenticated callers (or
  make it owner-only).
- Add IP-based and global limits for login/register/unlock, plus per-user limits
  for uploads/sends/events/votes and per-IP connection limits for WS.
- Bound `dek_b64` length before base64 decoding: a 32-byte DEK is 44 base64
  characters; currently the full 2 MiB body is decoded at
  `apps/server/src/auth/mod.rs:604`.

### B-10. High: secret hygiene and deployment defaults

**Evidence**

- Docker Compose falls back to a known token:
  `docker-compose.yml:21`, `:45` (`dev-only-insecure-token`).
- Root `.env.example` and `deploy/.env.example` use known placeholders:
  `.env.example:18,34`; `deploy/.env.example:7`.
- `deploy/.env` currently exists with a live-looking 64-hex `BRIDGE_TOKEN` and
  permissions `-rw-rw-r--` (`0664`, world-readable). The value is intentionally
  not reproduced here.
- The server only warns when the token is empty; it accepts a known/default
  token: `apps/server/src/config.rs:71-84`.

**Impact**

Anyone who can read `deploy/.env` (any local user, a backup, a support bundle,
or a stray `tar`) can call the bridge and, with B-1, reach every user's
credentials and media. The Compose fallback makes an unconfigured stack
trivially compromisable if the bridge/server ports are reachable.

**Required fix**

- Treat the current `deploy/.env` token as compromised: rotate it, restrict the
  file to `0600`, and ensure backups/logs do not include it.
- Remove the insecure Compose fallback; fail startup if `BRIDGE_TOKEN` is
  missing, shorter than 32 random bytes, or equal to a known placeholder.
- Generate tokens at install time, store them in a `0600` env file or secret
  store, and never commit them.
- Add a startup check that the server and each bridge see the same per-bridge
  token, and log only a fingerprint (e.g. first 8 hex of SHA-256), never the
  token.

---

## Should-fix before public beta

### B-11. Provider tokens: local deletion is not revocation; lock vs background sync

**Evidence**

- `logout_whatsapp` calls the bridge best-effort and then unconditionally marks
  the account disconnected: `apps/server/src/api/mod.rs:1274-1289`.
- The bridge deletes server-side creds only if it is not the mock adapter:
  `services/whatsapp-bridge/src/sessions/manager.ts:228-260`.
- If the bridge is unreachable, the credential file remains; there is no
  server-side deletion fallback in that path.
- `delete_user` removes DB rows but not the user directory:
  `apps/server/src/db.rs:264-274`.
- The beta contract only says "Tokens must be revocable from the UI
  (`logout`/delete)": `docs/BETA-CONTRACT.md:170-171`.
- The server stops bridge sessions on vault lock via a broadcast listener:
  `apps/server/src/state.rs:80-109`; shutdown does not stop them:
  `apps/server/src/state.rs:125-129`.

**Impact**

- A user clicks "logout" while the bridge is down; the UI says disconnected but
  the token may still be valid at the provider and the encrypted blob still on
  disk. For Telegram/Discord/Slack/Meta/Matrix, deleting the local blob does not
  revoke the token at the provider.
- The lock guarantee is weaker than it looks: Telegram long polling, Discord
  gateway, Slack socket mode, Matrix `/sync`, and Meta webhooks all need a
  long-running process with credentials. If the bridge is stopped on lock, no
  messages arrive while locked. If it keeps running, the bridge holds tokens
  (and message plaintext) while the UI says the vault is locked. The contract
  does not state which behavior beta uses.
- `AppState::shutdown` calls `lock_all` and exits without awaiting
  `bridge.stop_session`; a sidecar that outlives the server keeps WhatsApp
  sockets and credentials in memory.
- The lock/listener path ignores `broadcast::RecvError::Lagged`:
  `apps/server/src/state.rs:104`. If the listener lags, a `Locked` event is
  dropped, leaving a cached storage handle and a live bridge session after lock.

**Required fix**

- Distinguish **session logout** (revoke the ppipac session) from **account
  logout** (revoke the provider token). For account logout/delete, stop the
  bridge, delete the encrypted credential blob on the server, delete the account
  row, and call the provider's revoke/logout API where one exists (Telegram
  `logOut`, Matrix `logout`, Slack `auth.revoke`, Meta token invalidation;
  Discord requires a portal token reset).
- If the bridge is unreachable, return a non-2xx and keep the account in
  `error`/`logout_pending`, or retry; do not report success.
- Add `accounts/<id>/credentials.enc` deletion to account delete and to user
  delete; remove the whole user directory only through an explicit,
  documented destructive purge.
- Decide and document the lock model per source: "unlock-to-sync" (no messages
  while locked, bridge stopped and credentials dropped) or "always-on"
  (bridge keeps tokens; UI must say so; lock only protects at-rest data). Do not
  claim the strict guarantee while webhooks/polling require always-on.
- On idle-lock and shutdown, stop bridge sessions synchronously or verify the
  stop; on `Lagged`, reconcile all users (or periodically stop sessions whose
  user is no longer unlocked).

### B-12. Poll, vote, thread, and capability authorization

**Evidence**

- Beta poll/vote routes are specified but not implemented:
  `docs/BETA-CONTRACT.md:113-121`.
- The bridge event types accept a full `Poll` including `votes`/`totals` from
  the bridge: `services/bridge-chat/src/types.ts:290-301`, `:412-417`.
- The contract says the UI must show only advertised capabilities:
  `docs/BETA-CONTRACT.md:19-20`, `:179-184`.

**Impact**

Without explicit server rules:

- A client could vote with a forged `voter_id` or vote on a poll in another
  user's chat.
- A bridge could inject `votes`/`totals` directly and fake results.
- A user could vote twice, vote after close/expiry, select unknown option ids,
  or select multiple options when `multiple=false`.
- Anonymous polls could leak voter ids/names through the `votes` array.
- A client could create a poll/thread/reaction on a source that does not support
  it; UI-only capability checks are not authorization.
- `thread_id`/`poll_id` from the bridge could be used as unbounded strings or
  collide across accounts.

**Required fix**

- Server-side ownership chain for every poll/vote/thread action:
  message -> chat -> account -> user. Never accept `voter_id` from the client;
  use the authenticated user id.
- Enforce closed/expiry, option-id membership, `multiple`, one-vote-per-user
  semantics, and `already_voted`/`poll_closed` codes. Compute totals from stored
  votes; ignore bridge-provided totals for local polls.
- For anonymous polls, omit `voter_id`/`voter_name` from public responses and
  events; keep the raw vote only for server-side tally.
- For native polls, accept client votes only if the source advertises and
  actually supports bot voting; otherwise return `409`/`unsupported_capability`.
- Enforce capabilities on send/edit/delete/react/thread/poll/vote in the server,
  using a server-side capability table; do not trust the client or the bridge's
  advertised capabilities to grant actions.
- Validate `thread_id`/`poll_id` as bounded opaque strings and namespace them by
  account; never use them as file paths or SQL fragments.
- Cap poll options (2–10), question/option lengths, vote counts, and event
  payload sizes.

### B-13. Zeroization and secret lifetime

**Evidence**

- `unlock` decodes `dek_b64` into a `Vec<u8>` and copies it into `UserKey`; the
  decoded Vec and request String are not zeroized:
  `apps/server/src/auth/mod.rs:597-610`.
- `UserKey` itself is `Zeroizing` and its Debug is redacted:
  `apps/server/src/crypto/mod.rs:50-86`.
- `get_creds`/`put_creds` handle plaintext `Vec<u8>`/`serde_json::Value` without
  zeroization: `apps/server/src/api/mod.rs:1874-1916`.
- The bridge serializes auth state through JS strings/objects, which cannot be
  reliably zeroized: `services/whatsapp-bridge/src/whatsapp/baileys.ts:340-430`.
- `decrypt_field` returns a normal `String` for message text.

**Impact**

`Zeroizing` on the final key copy is good, but intermediate copies (base64
decode buffer, request body, credential JSON, bridge JS heap) can persist in
memory, allocator free lists, core dumps, or swap. This matters most for
third-party bot tokens and WhatsApp auth keys.

**Required fix**

- Wrap the decoded DEK in `Zeroizing<Vec<u8>>` and reject overlong `dek_b64`
  before decoding.
- Use `secrecy::SecretBox`/`Zeroizing` for credential blobs and avoid cloning.
- Add `#[derive(Debug)]` only with custom redaction for any future
  `StartAccountRequest` containing `credentials`; do not log request bodies.
- Document the JS bridge limitation and avoid debug-level Baileys logging.
- Disable core dumps (`LimitCORE=0`) and document swap/hibernation risk.

### B-14. Security headers, CORS defaults, and web token storage

**Evidence**

- CORS is an explicit allowlist with credentials:
  `apps/server/src/api/mod.rs:51-61`.
- Default origins include dev/desktop/mobile origins:
  `apps/server/src/config.rs:25-27`.
- There is no `X-Content-Type-Options`, `Content-Disposition`,
  `Referrer-Policy`, or CSP in the server responses.
- The web client stores the session token and vault in `sessionStorage`:
  `apps/web/lib/storage.ts:19-32`, `:104-106`; the DEK itself stays in memory
  and is zeroized (`apps/web/components/providers.tsx:151-200`), which is good.
- `docs/SECURITY.md:297-302` recommends memory or an HttpOnly cookie for the web.

**Impact**

- `WEB_ORIGIN` left at defaults in production allows any page on
  `localhost:3000/1420/8081` or a Tauri origin to make credentialed requests if
  it obtains a token; it is not a cross-user break, but it is unnecessary
  exposure. `*` is not validated out.
- Missing `nosniff` makes the media MIME issue worse.
- `sessionStorage` is readable by XSS; storing the vault there enables offline
  PIN guessing after an XSS. This contradicts the project's own guidance.
- No CSP on the web app; no HSTS/security headers in the app layer (Caddy adds
  HSTS only in the example).

**Required fix**

- Validate `WEB_ORIGIN` as exact http(s) origins without paths/queries; reject
  `*` when credentials are allowed; require an explicit production value.
- Add `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and
  appropriate `Content-Disposition` for media. Add CSP at the web/proxy layer.
- Move the web token to memory or a same-origin BFF with a
  `Secure; HttpOnly; SameSite=Strict` cookie; if persistence is required, do not
  put the vault in `sessionStorage` without an explicit UI warning.
- Keep `allow_credentials(true)` only if cookies are actually used; otherwise
  turn it off.

### B-15. Logging, event field limits, and bridge debug output

**Evidence**

- `TraceLayer` logs URI/query: `apps/server/src/api/mod.rs:122`.
- `RUST_LOG` example enables tower-http debug: `.env.example:26`.
- The WhatsApp bridge passes its logger into Baileys for signal keys and media
  download: `services/whatsapp-bridge/src/whatsapp/baileys.ts:171`, `:1005-1029`.
- `BridgeClient` and `Config` correctly redact the bridge token:
  `apps/server/src/bridge/mod.rs:116-123`; `apps/server/src/config.rs:179-196`.
- `safeErrorMessage` avoids bridge error bodies, but returns raw `Error.message`
  for non-bridge errors: `services/whatsapp-bridge/src/errors.ts:57-61`.

**Impact**

Baileys at `debug`/`trace` can log message keys, JIDs, and possibly message
content. Bridge logs are written to `.run/bridge.log` (mode `0664`), and a
support bundle or backup can expose them. `TraceLayer` can log WS tokens.

**Required fix**

- Run bridges at `info` in production; document that `debug`/`trace` may log
  message metadata/content.
- Redact query strings in trace spans; redact `Authorization`,
  `x-bridge-token`, and WS ticket values in proxy logs.
- Cap `text`, `sender_name`, `raw_metadata`, reaction arrays, contacts, and
  history arrays server-side; the 5 MiB internal body limit is not a field cap.
- Make `.run` `0700` and logs `0600`.

### B-16. KDF baseline and at-rest metadata

**Evidence**

- Vault KDF validation allows `m_cost` as low as 8192 KiB and `t_cost` as low
  as 1: `apps/server/src/auth/mod.rs:760-767`.
- `docs/SECURITY.md:101-103` recommends 64 MiB / t=3; the checklist says
  parameters are enforced: `docs/SECURITY.md:363`.
- Media `sha256` is a plaintext hash of the plaintext file stored in metadata:
  `apps/server/src/storage/mod.rs:1132-1145`.
- Chat titles, sender names/ids, contacts/phone numbers, reactions, timestamps,
  MIME types, and file names are plaintext:
  `apps/server/src/storage/mod.rs:42-111`, `:1541-1595`.

**Impact**

- A client can register a weak vault (8 MiB, one iteration), weakening offline
  PIN guessing. This is self-inflicted but contradicts the checklist and can be
  used to make a compromised account cheaper to attack.
- A plaintext SHA-256 of media is a confirmation oracle for known files (e.g. a
  known public image) and reveals equality across accounts if media is shared.
- Metadata remains readable to a disk/backup thief, as documented.

**Required fix**

- Enforce a minimum KDF baseline (64 MiB, t>=3, p>=1) or reject weaker vaults;
  keep the client and server ranges in sync.
- Use `HMAC-SHA256(DEK, "ppipac:v1:media-sha:" || media_id || plaintext)` for the
  integrity field instead of a bare content hash, or document the confirmation
  risk.
- Keep the metadata caveat prominent in beta UI/security docs.

---

## Lower-priority / later hardening

- **WS and HTTP connection limits**: add per-IP/per-user caps; the WS hub can be
  opened many times, and broadcasts to slow consumers are dropped silently
  (`apps/server/src/ws/mod.rs:137-147`).
- **Session housekeeping**: `prune_expired_sessions` exists but is never
  scheduled (`apps/server/src/db.rs:388-394`); expired rows accumulate.
- **`StorageManager` cache key check**: `open` returns a cached handle before
  comparing the supplied key (`apps/server/src/storage/mod.rs:373-394`). Today
  `storage_for` checks the unlock registry first, but a future caller passing a
  different key should not silently reuse the old handle. Compare key
  fingerprints or key the cache by `(user_id, key_id)`.
- **`delete_user` filesystem cleanup**: it deletes DB rows only
  (`apps/server/src/db.rs:264-274`). Account/user deletion must have an explicit
  purge path for `accounts/`, `media/`, `messages.db`, and `vault.json`.
- **Atomic file writes**: `atomic_write_private` follows existing symlinks for
  `*.tmp` (`apps/server/src/storage/mod.rs:163-201`). Same-user local attackers
  can exploit this; use `O_NOFOLLOW`/`create_new` if the threat model includes
  same-UID processes.
- **SQLite WAL/SHM permissions**: hardening runs after opening and only if the
  files exist (`apps/server/src/db.rs:526-539`); a recreated WAL may briefly be
  group/world-readable. Set a restrictive umask for the process.
- **`Content-Disposition`/download names**: media `file_name` is stored and
  returned in JSON but not used as a response header. If added, sanitize it to
  prevent header injection and path traversal.
- **Bridge body limits**: the WhatsApp bridge is 2 MiB
  (`services/whatsapp-bridge/src/config.ts:28,90`), server internal is 5 MiB
  (`apps/server/src/api/mod.rs:41`), public upload is 50 MiB. Align these and
  document per-source limits; `bridge-chat` should apply its body limit before
  body parsing (the WhatsApp bridge's `onRequest` hook is a good pattern:
  `services/whatsapp-bridge/src/server.ts:125-136`).
- **Bridge auth hook return**: the WhatsApp `onRequest` hook sends 401 but does
  not `return reply` (`services/whatsapp-bridge/src/server.ts:125-136`). In
  Fastify an async hook should return the reply (or throw) to stop the lifecycle
  deterministically; verify with a test and fix if the handler can still run.
- **Header convention mismatch**: server→bridge uses `x-bridge-token`
  (`apps/server/src/bridge/mod.rs:132`, `services/whatsapp-bridge/src/server.ts:127`),
  while bridge→server uses `Authorization: Bearer`
  (`services/whatsapp-bridge/src/events.ts:147`,
  `services/whatsapp-bridge/src/server-client.ts:171`,
  `apps/server/src/api/mod.rs:295-300`). The beta contract says `x-bridge-token`
  for all (`docs/BETA-CONTRACT.md:138`). Pick one and document direction; do not
  accept both casually.
- **`ChatDto` source inference** (`apps/server/src/api/mod.rs:166-178`) is a
  correctness bug that becomes a security bug once capabilities differ by
  source. Remove it with B-4.
- **`find_message_by_media_id`** returns the newest message for a media id
  (`apps/server/src/storage/mod.rs:948-963`); view-once consumption could mark
  the wrong message if media is reused. Tie view-once state to media and
  message explicitly.
- **Avatar URLs**: `avatar_url` is stored/returned from bridge events
  (`apps/server/src/storage/mod.rs:1541-1563`). Clients loading it directly leak
  user IPs/tracking and, if proxied, create SSRF. Allowlist provider hosts or
  proxy through the server with size/type limits.
- **Dependency audit**: CI has no `cargo audit`/`npm audit`
  (`.github/workflows/ci.yml`), despite the SECURITY checklist. Add audits and
  pin/update `image`, `baileys`, `fastify`, and `ws`; Baileys is unofficial and
  account-ban risk is separate from security.
- **`bridge-chat` completeness**: `auth.ts` is a good constant-time/fail-closed
  primitive (`services/bridge-chat/src/auth.ts:8-13`), but there is no server,
  no session manager, no adapter, and no tests. Do not ship the scaffold as if
  it were implemented. `StartAccountRequest.credentials` is plaintext
  (`services/bridge-chat/src/types.ts:158-170`); ensure its `Debug`/logging is
  redacted when the implementation lands.

---

## Requirement status against `docs/SECURITY.md`

| Requirement | Status | Notes |
| --- | --- | --- |
| Argon2id password hashing, unique salt | Implemented | `apps/server/src/auth/mod.rs:39-67` |
| Vault KDF baseline enforced | **Partial** | Range allows weak 8 MiB/t=1; see B-16 |
| DEK verifier constant-time | Implemented | `apps/server/src/crypto/mod.rs:88-103`; `auth:618-626` |
| DEK zeroized on drop | Partial | `UserKey` yes; decoded buffers/credential JSON no; B-13 |
| Session tokens hashed, revoked on logout | Implemented | `apps/server/src/auth/mod.rs:567-587`, `:636-640` |
| `/internal/*` authenticated, fail closed | Implemented for one token | B-1 scope problem |
| Bridge token constant-time | Implemented | `apps/server/src/api/mod.rs:280-288`; `services/whatsapp-bridge/src/auth.ts:7-12` |
| Body limits on uploads/events | Implemented | 50 MiB public, 5 MiB internal, 2 MiB JSON |
| MIME sniffing + allowlist | **Missing** | B-8 |
| Path traversal checks for username/media | Implemented | `apps/server/src/storage/mod.rs:289-343` |
| AAD user/field/record | Implemented for existing fields | Account AAD not defined; B-5 |
| View-once checked on every download | Partial | Public media yes; thumbnail/orphan no; B-8 |
| CORS allowlist, no wildcard | Implemented by default | Validate production `WEB_ORIGIN`; B-14 |
| Security headers, TLS/HSTS docs | Partial | Caddy example only; B-14 |
| No plaintext temp files | Implemented | `atomic_write_private`; no temp plaintext |
| Replay protection | **Partial** | event id only; commit-before-process; B-2 |
| Event bound to known user | Partial | from body, not authenticated bridge/account; B-2 |
| Bridge credentials never logged | Mostly | Custom Debug redaction good; Baileys debug risk; B-15 |
| Token revocation on account delete/logout | **Missing/partial** | B-11 |
| Poll/vote authorization | Not implemented | B-12 |
| Capability enforcement | Not implemented | B-12 |
| Account ownership checks | Not implemented | B-1/B-4 |

---

## At-rest vs E2E: what beta can and cannot promise

This is deliberately blunt; do not soften it in UI copy.

| Scenario | Beta reality |
| --- | --- |
| Stolen disk/backup, encrypted mode | Message text/media encrypted; metadata plaintext; credentials encrypted **if** account implementation uses the DEK. |
| Stolen disk/backup, plain mode | Everything plaintext, including any bridge tokens. |
| Server operator while vault unlocked | Can read all message content and all account tokens. The DEK is in server memory. |
| Server operator while vault locked | Cannot decrypt encrypted message content, unless an always-on bridge holds tokens/plaintext or background sync is enabled. |
| Compromised bridge process | Sees decrypted credentials and message plaintext while active. With the current global token, it can also reach every user/account (B-1). |
| Compromised Meta bridge/webhook | If it shares the token, full instance credential compromise. If scoped, only Meta accounts. |
| WhatsApp | ppipac is a linked device; WhatsApp/Meta sees plaintext and metadata. This is not E2E from ppipac's perspective. |
| Telegram/Discord/Slack/Meta | Server-side platforms; messages are readable by the platform. No E2E claim is possible. |
| Matrix | Only as E2E as the bridge's Olm/Megolm implementation. If the bridge does not implement Matrix E2E, encrypted rooms are not supported. If it does, room keys live in the bridge, not the server. |
| Third-party bot/page token theft | Full impersonation of the bot/page within its scopes: read messages, send as the bot/page, possibly administer channels. Local deletion does not revoke the provider token. |
| Lost PIN | Data unrecoverable; no escrow. |
| Deleted message/media | Soft-deleted by design; ciphertext retained; reveal is an owner action. |
| View-once | Best effort; screenshots and cached thumbnails can defeat it. |

The beta contract should repeat this table or link to it. It currently says
"encrypted at rest" without the plain-mode and always-on exceptions
(`docs/BETA-CONTRACT.md:165-171`).

### Third-party token risk, specifically

- **Telegram bot token**: full control of the bot; can read updates and send as
  the bot. Revoke via BotFather.
- **Discord bot token**: full bot identity; scope depends on guild invites and
  intents. Token reset is via the developer portal; a leaked token can be used
  until reset.
- **Slack bot/app token**: workspace scopes; `auth.revoke` can revoke.
- **Matrix access token**: full account access until `/logout` or server-side
  revocation; can read encrypted rooms only if keys are available.
- **Meta app secret**: can sign webhooks and participate in token exchange; it
  is not a user secret and should be instance-level, not per-account.
- **Meta page/IG token**: can read/send as the page; long-lived tokens are
  high-value. App review/permissions limit scope, not compromise impact.
- **WhatsApp Baileys auth state**: linked-device keys; compromise allows reading
  and sending as the user until unlinked. Unofficial client; ban risk.

Treat every bridge as a **trusted plaintext endpoint**, not as a sandbox. If a
bridge must be untrusted, it cannot hold these tokens; that requires a
trusted-device bridge design, which is out of scope for beta.

---

## Recommended tests before beta sign-off

1. **Credential isolation**: token for `bridge-chat` cannot GET/PUT/DELETE
   WhatsApp creds; token for account A cannot read account B creds/media.
2. **AAD binding**: move `credentials.enc` between users, accounts, and sources;
   every move must fail authentication.
3. **Plain mode**: creating a bridge account for a plain-mode user is rejected or
   uses a documented instance key; no plaintext token file exists.
4. **Remote-id collision**: two accounts with the same `remote_id` produce two
   chats; an event for one does not update the other; contacts do not collide.
5. **Event replay/failure**: an event that fails because the vault is locked is
   retried and eventually stored; it is not silently marked duplicate. A replay
   of a *successful* event is deduplicated.
6. **Event spoofing**: an event with a `user_id` not owned by the calling
   bridge/account is rejected; an oversized/unknown `event_id` is rejected.
7. **Bridge start SSRF**: external `event_url`/`internal_base_url` rejected; no
   bearer token is sent to an unconfigured host; active session sink cannot be
   changed to an external origin.
8. **WS revocation**: logout closes the socket; an expired token cannot upgrade;
   logs do not contain `?token=`.
9. **Media**: HTML/SVG MIME rejected or forced to download; huge-dimension image
   rejected without OOM; view-once thumbnail unavailable after view; orphan
   view-once consumed.
10. **Meta webhook**: missing/wrong signature rejected; valid signature for
    another tenant's page rejected; replay deduplicated; verify-token mismatch
    rejected; media host allowlist enforced.
11. **Polls**: vote on another user's poll fails; duplicate vote returns
    `already_voted`; closed/expired poll returns `poll_closed`; multiple=false
    rejects multiple options; anonymous response omits voter ids; native vote on
    a non-voting source returns `409`.
12. **Capabilities**: server rejects edit/delete/thread/poll/reaction when the
    source does not advertise it, even if the client asks.
13. **Rate limits**: distinct-username login spray is limited; oversized
    username/DEK is rejected before allocation; media/upload/WS limits hold.
14. **Secret hygiene**: startup fails on missing/known-default bridge token;
    `.env` is `0600`; logs contain only a token fingerprint.

---

## Open design questions to resolve in `docs/BETA-CONTRACT.md`

1. Is there exactly one WhatsApp account per user, or true multi-account? The
   current bridge session key is `user_id`; the contract implies multiple
   `BridgeAccount` rows. Pick one and make the bridge path key explicit.
2. Does beta use unlock-to-sync or always-on for Telegram/Discord/Slack/Matrix/
   Meta? Webhooks and long polling force a choice; the UI must state it.
3. Are bridge tokens per service, per account, or mTLS identities? A single
   `BRIDGE_TOKEN` is not sufficient for three trust domains.
4. Where does the Meta app secret live, and how is the public webhook ingress
   exposed without publishing the bridge port?
5. Are local poll votes one-per-user, changeable, or multiple? What is the
   canonical `voter_id` for a bridge contact vs a local user?
6. What is the account deletion contract for provider-side revocation, and what
   happens when the provider is unreachable?
7. Should plain-mode users be allowed to connect third-party accounts at all?

---

## Appendix: primary file references

- Beta contract: `docs/BETA-CONTRACT.md:102-171`.
- Existing security claims: `docs/SECURITY.md:233-266`, `:285-306`, `:345-377`.
- Internal routes/auth: `apps/server/src/api/mod.rs:103-115`, `:280-305`,
  `:1473-1594`, `:1860-1974`.
- Auth/session/rate limits: `apps/server/src/auth/mod.rs:225-265`, `:528-640`,
  `:729-794`.
- Storage schema/lookups: `apps/server/src/storage/mod.rs:42-126`, `:373-413`,
  `:601-608`, `:932-946`, `:1606-1627`, `:1699-1720`.
- Crypto/AAD: `apps/server/src/crypto/mod.rs:50-153`, `:195-233`.
- WebSocket: `apps/server/src/ws/mod.rs:20-152`.
- Bridge lifecycle: `apps/server/src/state.rs:45-129`;
  `services/whatsapp-bridge/src/server.ts:125-150`;
  `services/whatsapp-bridge/src/sessions/manager.ts:102-260`.
- Bridge HTTP client: `services/whatsapp-bridge/src/server-client.ts:43-179`.
- Bridge event delivery: `services/whatsapp-bridge/src/events.ts:101-229`.
- Bridge-chat scaffold: `services/bridge-chat/src/types.ts:158-170`,
  `:429-466`; `src/config.ts:75-128`; `src/auth.ts:1-18`.
- Deployment: `docker-compose.yml:20-45`; `deploy/.env` (mode and token, not
  reproduced); `deploy/Caddyfile.example`; `.env.example:26`.
- Web client: `apps/web/lib/storage.ts:19-106`;
  `apps/web/components/providers.tsx:151-200`; `apps/web/lib/api.ts:467-580`.

---

*End of review. No code or other docs were modified.*
