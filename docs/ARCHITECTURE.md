# Architecture

## Goal

ppipac is a self-hosted messaging hub. It owns the user experience, storage,
and sync; bridges connect it to external networks. Clients are thin: web,
desktop, and mobile all speak the same versioned REST + WebSocket API.

The current build implements the phase 1 MVP: the Rust server, the WhatsApp
bridge, and the web client are connected end to end. This document describes
the implemented architecture and the parts intentionally left for later phases.

## Component diagram

```
 WhatsApp servers
        │  (Signal protocol, multi-device)
        ▼
 ┌──────────────────────────┐        loopback HTTP + shared token
 │ services/whatsapp-bridge │◄──────────────────────────────────┐
 │ Node 20 · Baileys 7      │                                   │
 │ one Baileys socket/user  │──── events ──► /internal/bridge/  │
 └──────────────────────────┘                  events            │
                                                               │
 ┌─────────────────────────────────────────────────────────────┴──┐
 │ apps/server · Rust · Axum                                       │
 │                                                                 │
 │  REST /api/v1        WebSocket /api/v1/ws       internal API    │
 │  auth · chats        event fan-out              bridge events   │
 │  media · whatsapp    backpressure-safe          creds storage   │
 │                                                                 │
 │  AppState: Config · SQLite pool · UnlockRegistry · BridgeClient │
 └───────────────┬───────────────────────────┬─────────────────────┘
                 │                           │
        data/server.db              data/users/<username>/
        users, sessions,            vault.json, messages.db,
        token hashes                media/, whatsapp/creds.enc
                 │
                 ▼
     Web (Next.js) · Desktop (Tauri, phase 2) · Mobile (RN, phase 3)
```

## Components

### Server (`apps/server`)

Owns the public contract, authentication, storage, and orchestration. Built on
Axum 0.8 + Tokio. SQLite databases are opened with sqlx using **runtime
queries**; compile-time `query!` macros are forbidden because they require a
live database at build time.

Modules:

| Module | Responsibility |
| --- | --- |
| `config` | Environment configuration, redacted `Debug` for secrets |
| `api` | Router, CORS, health, public REST surface |
| `auth` | Password hashing, sessions, unlock registry |
| `crypto` | DEK type, XChaCha20-Poly1305 helpers, AAD construction |
| `storage` | Per-user paths, vault/messages/media layout |
| `db` | Server SQLite pool and migrations |
| `bridge` | Typed internal client for the bridge |
| `ws` | WebSocket upgrade, per-user event hub |
| `models` | Domain types mirroring the public contract |

`AppState` is immutable except for the unlock registry. It holds config, the
database handle, the in-memory unlock registry, and a bridge client. It never
holds plaintext credentials beyond an unlocked DEK.

### WhatsApp bridge (`services/whatsapp-bridge`)

A separate Node 20 process that speaks the WhatsApp multi-device protocol via
Baileys 7. It is intentionally replaceable:

- The server talks to it over a small internal HTTP protocol, not Baileys types.
- It binds `127.0.0.1` only and authenticates calls with `x-bridge-token`.
- The bridge posts normalized events to `{PUBLIC_URL}/internal/bridge/events`
  with `Authorization: Bearer $BRIDGE_TOKEN`. Set the bridge's `PUBLIC_URL` to a
  direct server address (loopback or the Compose service name), not the public
  internet origin; the reverse proxy blocks external `/internal/*`.
- The bridge asks the server for credentials and outbound media over loopback;
  the server decrypts them while the user is unlocked and never sends the DEK to
  the bridge (see the tradeoff in `SECURITY.md`).

The bridge implements `start|stop|status|send|edit|delete|read|typing|logout`
and the event pipeline, including revoke, edit, reaction, receipt, presence,
typing, contact, chat, and history events.

### Web (`apps/web`)

Next.js App Router, React 19, Tailwind CSS 4. Server components render the
shell; client components hold the WebSocket and conversation state. The web
app is a reference client, not a privileged one — anything it can do, desktop
and mobile must be able to do through the same API.

### Contracts (`packages/contracts`)

`openapi.yaml` is the source of truth. `src/index.ts` mirrors it for TypeScript
clients. The bridge protocol is explicitly not in this package: it is internal,
unversioned for public use, and documented in `docs/API.md`.

## Data flow

### Incoming WhatsApp message

1. Baileys emits a message; the bridge normalizes it to a bridge event.
2. The bridge posts the event to the server with the shared token.
3. The server verifies the bridge token, maps the WhatsApp JID to a chat, and
   stores the message. Content fields are encrypted in encrypted mode; the
   per-user `messages.db` keeps indexes and metadata.
4. View-once media is downloaded immediately and archived before acknowledging.
5. The server fans out `message.new` (and `chat.updated`) to every WebSocket of
   that user.
6. Clients update optimistically; if they missed an event while offline they
   refetch the page after reconnect.

### Outgoing message

1. Client `POST /chats/:id/messages`.
2. Server validates that the vault is unlocked when encryption is enabled,
   persists a `pending` message, and returns `201` immediately.
3. Server calls the bridge `POST /sessions/:userId/send`.
4. Bridge sends via Baileys; a receipt event updates status to `sent` /
   `delivered` / `read`, and the server emits `message.updated` / `receipt`.
5. Failures mark the message `failed`; clients can retry.

### Pairing

1. Client calls `POST /whatsapp/session`.
2. Server asks the bridge to start a session for that user.
3. Bridge emits a `qr` event; server forwards `whatsapp.qr` over WebSocket.
4. On success the bridge emits `connection: connected`; the server persists an
   encrypted credential blob and emits `whatsapp.status`.

## Storage layout

One server database plus one database per user:

```
data/
  server.db                      # users, sessions (argon2id password hashes)
  users/<username>/
    vault.json                   # {version, mode, kdf?, wrapped_dek?, verifier?}
    messages.db                  # chats, messages, media metadata, receipts
    media/<media_id>             # PPIPAC1 + 24-byte nonce + ciphertext
    whatsapp/creds.enc           # encrypted Baileys auth state
```

Why split databases?

- A user's data can be backed up, moved, or deleted as a unit.
- Per-user write contention is isolated.
- The server database stays small and contains no message content.
- A future "export my account" feature becomes a file copy.

Media ids are opaque UUIDs. Paths are always resolved through
`storage::UserPaths`, which rejects traversal attempts. Usernames are validated
(`^[A-Za-z0-9._-]{3,64}$`, no leading dot) because they become path segments.

## Authentication and unlock

Two independent secrets:

1. **Account password** — sent to the server over TLS, hashed with Argon2id,
   used for login and session issuance. Never used to encrypt message content.
2. **Vault PIN** — never leaves the client. Argon2id(PIN, salt) derives a KEK,
   which unwraps the DEK. The client sends only the DEK to `/auth/unlock`.

Registration flow (encrypted mode):

```
client                                         server
  │ generate salt, KEK=Argon2id(PIN,salt)         │
  │ generate random DEK                            │
  │ wrapped = XChaCha(KEK, DEK)                    │
  │ verifier = H(DEK, context)                     │
  │ POST /auth/register {user,pw,vault} ─────────► │ store argon2id(pw), vault.json
  │ ◄──────────── {user, token}                    │
```

Login/unlock:

```
POST /auth/login ─► {user, token, vault}
client derives KEK from PIN, unwraps DEK locally
POST /auth/unlock {dek_b64} over TLS ─► server checks verifier
server stores DEK in Zeroizing<[u8;32]>, last_activity = now
idle for the account's auto-lock window ─► zeroize and drop
```

While unlocked, the server can decrypt field and media content. That is the
price of server-side sync and WhatsApp integration. See `SECURITY.md` for the
full threat model and the future trusted-device bridge.

Session tokens are opaque random strings, stored hashed, and expire after
`SESSION_TTL_DAYS`. Bearer tokens are accepted by REST; the WebSocket handshake
uses `?token=` because browser APIs cannot set headers on upgrade.

## WebSocket hub

`GET /api/v1/ws?token=…` upgrades to a per-user broadcast channel. The hub:

- token verification before upgrade;
- one broadcast channel per user, many sockets per channel;
- bounded per-socket queues; slow consumers are dropped rather than blocking
  the bridge;
- heartbeat ping/pong and dead-connection cleanup;
- event types from `packages/contracts/openapi.yaml`.

Events are hints, not a durable log. Clients refetch on reconnect.

## Why Baileys?

- It implements the WhatsApp Web multi-device protocol, including pairing,
  history sync, media, receipts, presence, and view-once.
- It is the most complete maintained Node implementation; writing the protocol
  from scratch is out of scope and fragile.
- It supports custom auth state storage, which we need for encrypted credential
  blobs.

Risks, accepted for now: unofficial protocol (WhatsApp can break or ban
accounts), large dependency tree, and Node-only. The bridge boundary is the
mitigation — replacing Baileys means replacing one service, not the product.

## Why a separate bridge?

- **Isolation:** untrusted network parsing and a large JS dependency tree run
  outside the Rust process that holds user data.
- **Replaceability:** Telegram, Signal, and Matrix bridges can be added without
  changing the server's storage or API.
- **Failure containment:** a bridge crash/reconnect does not take the API down.
- **Language fit:** the best WhatsApp libraries are JavaScript.
- **Deployment flexibility:** the bridge can later run on a trusted device while
  the server stays in a datacenter.

The cost is one more process, one more secret, and an internal protocol to
maintain. That is cheaper than coupling the core to Baileys.

## Client-agnostic API

Rules for all clients:

- No client-specific endpoints or response shapes.
- Authentication is the same bearer token flow everywhere.
- WebSocket events are transport-independent JSON envelopes with `type` + `data`.
- Pagination uses opaque cursors, not offsets.
- Ids are UUIDs; timestamps are RFC 3339.
- Uploads are multipart; downloads are authenticated binary responses.
- Nothing assumes a browser: no cookies required, no CSRF tokens, no
  server-rendered-only data.

Desktop (Tauri) can reuse the web UI or implement a native Rust client against
the same contract. Mobile (React Native) shares `@ppipac/contracts` types.

## Deployment topology

Local development binds loopback. Production should look like:

```
internet ── TLS reverse proxy ──► server :8080
                                   │
                                   └── bridge :3001 (loopback only)
```

Requirements:

- TLS at the proxy; HSTS; no plaintext beyond loopback.
- The bridge port is never published.
- `DATA_DIR` on a filesystem with restrictive permissions and encrypted backups.
- `BRIDGE_TOKEN` shared only by server and bridge, rotated on compromise.
- Reverse proxy must allow WebSocket upgrades on `/api/v1/ws`.

## Current non-goals

- No end-to-end encryption. Do not describe ppipac as E2E.
- No desktop (Tauri) or mobile (React Native) client yet; the API and vault
  format are ready for them.
- No thumbnails, no historical-media download, and no multi-user sharing.
- No physical deletion: deleted messages are retained and revealable.
- No bridges beyond WhatsApp yet.
