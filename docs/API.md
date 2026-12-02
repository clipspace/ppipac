# API

The authoritative public contract is
[`packages/contracts/openapi.yaml`](../packages/contracts/openapi.yaml). This
page is the working map: endpoints, events, examples, and the **internal**
bridge protocol (not part of the public API).

- Base URL: `http://localhost:8080` (dev), `/api/v1` prefix.
- Content type: `application/json`, except media upload/download.
- Auth: `Authorization: Bearer <token>`; only `register`, `login`, `health`, and
  the WebSocket handshake are unauthenticated.
- Timestamps: RFC 3339. Ids: UUID strings.
- Errors: `{ "error": { "code": "…", "message": "…" } }`.

## Endpoint map

### System and auth

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/health` | no | Liveness; `{status,version}` |
| POST | `/api/v1/auth/register` | no | Create account; client-generated vault for encrypted mode |
| POST | `/api/v1/auth/login` | no | Password login; returns user, token, and vault |
| POST | `/api/v1/auth/unlock` | yes | Send DEK over TLS; verifies and caches it in memory |
| POST | `/api/v1/auth/lock` | yes | Zeroize the in-memory DEK immediately |
| POST | `/api/v1/auth/logout` | yes | Revoke token and lock vault |
| GET | `/api/v1/auth/session` | yes | Current user, token expiry, lock state |

### Chats and messages

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/chats` | yes | List chats by recent activity |
| GET | `/api/v1/chats/:id` | yes | Single chat |
| GET | `/api/v1/chats/:id/messages` | yes | Page messages (`before`, `limit`, `include_deleted=1`) |
| POST | `/api/v1/chats/:id/messages` | yes | Send text and/or media |
| PATCH | `/api/v1/messages/:id` | yes | Edit outgoing text |
| DELETE | `/api/v1/messages/:id` | yes | Soft delete; `for_everyone=true` revokes on WhatsApp |
| POST | `/api/v1/messages/:id/reveal` | yes | Owner reveal of deleted/view-once content |
| POST | `/api/v1/messages/:id/viewed` | yes | Record view-once consumption |

### Media

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/v1/media` | yes | Multipart upload (`file`, optional `kind`, `view_once`) |
| GET | `/api/v1/media/:id` | yes | Download bytes; view-once rules apply |
| GET | `/api/v1/media/:id/thumbnail` | yes | Download thumbnail (WebP) |

### WhatsApp

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/v1/whatsapp/session` | yes | Start/resume pairing |
| GET | `/api/v1/whatsapp/status` | yes | Connection state |
| POST | `/api/v1/whatsapp/logout` | yes | Unlink and delete credentials |
| GET | `/api/v1/whatsapp/contacts` | yes | Synced contacts |

### WebSocket

`GET /api/v1/ws?token=<session-token>` → `101 Switching Protocols`.

Browsers cannot set an `Authorization` header on a WebSocket handshake, hence
the query token. Keep session lifetimes short and redact the query from proxy
logs.

## Examples

### Register (encrypted mode)

The client generates everything key-related. The PIN and KEK never leave it.

```http
POST /api/v1/auth/register
Content-Type: application/json

{
  "username": "alice",
  "password": "correct horse battery staple",
  "storage_mode": "encrypted",
  "vault": {
    "version": 1,
    "mode": "encrypted",
    "kdf": {
      "algo": "argon2id",
      "salt_b64": "c2FsdHktc2FsdA==",
      "m_cost": 65536,
      "t_cost": 3,
      "p_cost": 1
    },
    "wrapped_dek_b64": "…",
    "verifier_b64": "…"
  }
}
```

```json
{
  "user": {
    "id": "2f1c…",
    "username": "alice",
    "storage_mode": "encrypted",
    "created_at": "2026-12-02T18:00:00Z"
  },
  "token": "pp_…"
}
```

Plain mode uses `"storage_mode": "plain"` and a `{ "version": 1, "mode": "plain" }`
vault (or omits it). The UI must warn clearly that content is unencrypted.

### Login and unlock

```http
POST /api/v1/auth/login
{ "username": "alice", "password": "…" }
```

```json
{
  "user": { "…": "…" },
  "token": "pp_…",
  "vault": { "version": 1, "mode": "encrypted", "kdf": { "…": "…" }, "wrapped_dek_b64": "…", "verifier_b64": "…" }
}
```

The client derives the KEK from the PIN, unwraps the DEK, then:

```http
POST /api/v1/auth/unlock
Authorization: Bearer pp_…
Content-Type: application/json

{ "dek_b64": "base64 of 32 raw bytes" }
```

`200 { "unlocked": true }`. Wrong DEK → `401`. The DEK is held in memory and
auto-zeroized after `UNLOCK_IDLE_MINUTES` idle. Never send it over plain HTTP.

### Send a message

```http
POST /api/v1/chats/8b2…/messages
Authorization: Bearer pp_…
Content-Type: application/json

{
  "text": "See you at 18:00",
  "media_ids": [],
  "reply_to": null,
  "view_once": false
}
```

Response `201` is the stored `Message` with `status: "pending"`. Delivery
updates arrive as WebSocket `receipt` / `message.updated` events.

### Message history

```http
GET /api/v1/chats/8b2…/messages?limit=50&before=4a9…
```

```json
{
  "messages": [],
  "has_more": false,
  "next_cursor": null
}
```

`before` is an opaque cursor (message id). `limit` defaults to 50, max 200.
Messages are newest-first.

Deleted content:

- `deleted: true` and `deleted_at` are always set once deleted.
- `text` and `media` are `null` unless `include_deleted=1` or the owner used
  `POST /messages/:id/reveal`.
- `include_deleted=1` is owner-only.
- Physical deletion is not part of phase 1; content stays encrypted at rest.

View-once:

- Media is archived at receipt.
- `POST /messages/:id/viewed` records `viewed_at`.
- The media endpoint serves view-once content once after viewing; then `410 Gone`
  unless the owner explicitly reveals it.
- Screenshots cannot be prevented.

### Upload media

```http
POST /api/v1/media
Authorization: Bearer pp_…
Content-Type: multipart/form-data; boundary=…

--boundary
Content-Disposition: form-data; name="file"; filename="photo.jpg"
Content-Type: image/jpeg

<binary>
--boundary
Content-Disposition: form-data; name="kind"

image
--boundary--
```

`201 { "media": { "id": "…", "kind": "image", "mime_type": "image/jpeg", … } }`.
The id is used in `media_ids` when sending.

## WebSocket events

Envelope:

```json
{ "type": "message.new", "data": { "message": { "…": "…" } } }
```

First event after connecting:

```json
{ "type": "ready", "data": { "version": "0.1.0", "protocol": 1 } }
```

| Type | Data | Meaning |
| --- | --- | --- |
| `ready` | `version`, `protocol` | Connection accepted |
| `message.new` | `message` | New incoming/outgoing message |
| `message.updated` | `message` | Edit, status, or reaction change |
| `message.deleted` | `message_id`, `chat_id`, `deleted_at`, `deleted_reason` | Soft delete |
| `chat.updated` | `chat` | Title, unread count, last activity |
| `receipt` | `chat_id`, `message_ids[]`, `status`, `timestamp` | Sent/delivered/read |
| `presence` | `chat_id`, `user_id`, `status`, `timestamp` | Online/offline |
| `typing` | `chat_id`, `user_id`, `is_typing`, `timestamp` | Typing indicator |
| `whatsapp.qr` | `qr`, `expires_at` | Pairing QR payload |
| `whatsapp.status` | WhatsApp status object | Bridge connection changed |
| `error` | `code`, `message`, `request_id` | Recoverable stream error |

Rules:

- Events are **hints, not a durable log**. Refetch chats/messages after
  reconnect; no replay guarantee.
- Clients may send `{"type":"ping"}`; the server replies `{"type":"pong"}`.
  Transport-level ping/pong is used too.
- Slow consumers are dropped rather than allowed to block the bridge pipeline.
- Do not assume ordering across chats. Within a chat, `timestamp` plus message
  id is the tiebreaker.

## Internal bridge protocol

**Not public.** Never expose `/internal/*` or the bridge port through a reverse
proxy. The bridge binds loopback only and is trusted to handle plaintext while a
session is active. Full rationale in `SECURITY.md`.

### Server → bridge

Base URL: `BRIDGE_URL` (default `http://127.0.0.1:3001`).
Every request: `x-bridge-token: $BRIDGE_TOKEN`. JSON bodies.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | `{status,service,version}` (no token in phase 0) |
| POST | `/sessions/:userId/start` | Start or resume Baileys |
| POST | `/sessions/:userId/stop` | Stop the socket, keep credentials |
| GET | `/sessions/:userId/status` | Connection state |
| POST | `/sessions/:userId/send` | Send an outgoing message |
| POST | `/sessions/:userId/logout` | Unlink and discard credentials |

`userId` is the server's UUID, not the username.

Start body:

```json
{
  "dek_b64": "base64 DEK; loopback only; zeroize after session",
  "event_url": "http://127.0.0.1:8080/internal/bridge/events"
}
```

The bridge then loads credentials with
`GET /internal/users/:userId/whatsapp/creds`, decrypts them with the DEK, and
opens the Baileys socket. On auth-state changes it encrypts the new state and
`PUT`s it back. If the vault is locked, the server must not start a session.

Send body:

```json
{ "chat_id": "…", "text": "hello", "reply_to": null }
```

Media sending (`media_b64`, MIME type, file name) is phase 1.1; text is the phase
1 MVP.

### Bridge → server

Base URL: the bridge's `PUBLIC_URL`, which must point directly at the server
(`http://127.0.0.1:8080` locally, `http://server:8080` in Compose). It is
deliberately not the public internet origin; the reverse proxy must block
`/internal/*` from outside. Broadcast events:

```http
POST /internal/bridge/events
Authorization: Bearer $BRIDGE_TOKEN
Content-Type: application/json

{
  "type": "message",
  "user_id": "2f1c…",
  "event_id": "01J…",
  "timestamp": "2026-12-02T18:00:00Z",
  "data": { "…": "…" }
}
```

Event types and data:

| Type | Data |
| --- | --- |
| `qr` | `qr`, `expires_at` |
| `connection` | `state` (`disconnected\|pairing\|connected\|error`), `phone_number?`, `last_error?` |
| `message` | `chat` (`remote_id`, `title`, `kind`), `message` (`remote_id`, `sender_remote_id`, `sender_name`, `timestamp`, `direction`, `kind`, `text?`, `media?`, `view_once`, `reply_to?`), `raw_metadata?` |
| `message_update` | `chat_remote_id`, `message_remote_id`, `text?`, `edited_at?`, `status?` |
| `receipt` | `chat_remote_id`, `message_remote_ids[]`, `status` (`sent\|delivered\|read`), `timestamp` |
| `presence` | `chat_remote_id`, `sender_remote_id`, `status` (`online\|offline`), `timestamp` |
| `typing` | `chat_remote_id`, `sender_remote_id`, `is_typing`, `timestamp` |
| `contacts` | `contacts[]` (`remote_id`, `name?`, `phone_number?`) |

Requirements:

- Verify the bearer token in constant time before reading the body.
- Apply a body limit; reject unknown types; validate that `user_id` exists.
- Events are at-least-once. `event_id` is the idempotency key; the server must
  deduplicate.
- Phase 1 adds replay protection (timestamp window plus event id).
- The bridge must never log message content, credentials, DEK, or token.

Credential storage:

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/internal/users/:userId/whatsapp/creds` | — | `{creds_b64, updated_at}` |
| PUT | `/internal/users/:userId/whatsapp/creds` | `{creds_b64}` | `{saved: true}` |

`creds_b64` is the contents of `whatsapp/creds.enc` base64-encoded, encrypted
with the user's DEK and AAD bound to the user + `whatsapp.creds`. `404` when no
credentials exist. The bridge must validate the user id as a UUID and the blob
size before decrypting.

### Internal errors

Same envelope as public errors. Codes: `unauthorized`, `bad_request`,
`not_found`, `conflict`, `bridge_unavailable`, `internal_error`. The public API
maps bridge failures to `502` with `bad_gateway`.
