# Roadmap

Phases are sequential. Each has an exit criterion; do not start the next phase
by silently abandoning unfinished security work from the previous one.

> **Current status:** phase 2 MVP is implemented — Rust server, WhatsApp bridge,
> encrypted/plain storage, deleted-message retention, view-once media, bootstrap
> + delta sync, thumbnails, the Next.js web client, a **pure Rust iced desktop**
> client (no Tauri/webview), and an Expo/React Native mobile client. Real Baileys
> pairing still needs a phone; the mock bridge covers the full stack. Remaining:
> real-device QA, native mobile builds, push notifications, more bridges, and
> true zero-knowledge E2E.

## Phase 0 — scaffold (done)

**Goal:** a repository that builds and a contract everyone can code against.

- [x] Rust workspace, Axum server, health endpoint, WS stub, graceful shutdown
- [x] Module skeleton: config, error, state, auth, crypto, storage, db, api, ws,
      bridge, models
- [x] Environment configuration and redacted secrets
- [x] Next.js + React + Tailwind web scaffold
- [x] Fastify + TypeScript + Baileys bridge scaffold with placeholder routes
- [x] OpenAPI 3.1 spec + shared TypeScript types
- [x] Architecture, security, API, design, and roadmap docs
- [x] Docker Compose definition and CI workflow
- [x] One initial commit

Exit criteria: `cargo check`, `npm run build --workspaces --if-present`, and
`docker compose config` pass. No real message feature is claimed.

## Phase 1 — backend + bridge + web MVP (done)

**Goal:** pair WhatsApp, sync history, send and receive text/media, and lock the
vault — end to end, on one machine.

### 1a. Foundations

- SQLite migrations for `server.db` and per-user `messages.db`; repository layer
  with runtime sqlx queries.
- Argon2id password hashing, opaque session tokens (hashed at rest), TTL, logout.
- Vault registration/login/unlock/lock; DEK verifier; zeroize; idle auto-lock.
- Filesystem layout, permissions, username validation, path-traversal tests.
- CORS allowlist, body limits, rate limits on auth, structured logging without
  secrets.
- Public REST endpoints: auth, chats, messages, media metadata.
- WebSocket authentication, per-user hub, heartbeat, `ready` + event fan-out.

### 1b. WhatsApp bridge

- Baileys 7 session manager with encrypted auth state (`creds.enc`).
- Pairing QR events; connection/reconnect handling; logout and credential wipe.
- Incoming text, media, reactions, edits, deletes, receipts, presence, typing.
- Outgoing text; media in 1.1.
- Internal event endpoint with bearer auth, constant-time comparison, event id
  idempotency, body limits, replay window.
- View-once download-on-receipt and archive.
- Session lifecycle tied to unlock (default); document and gate any background
  sync option.

### 1c. Web MVP

- Auth screens (register encrypted/plain, login, unlock, lock).
- Chat list, conversation, message pagination, send text, WS updates.
- Deleted-content hiding, owner reveal, view-once flow.
- Media upload/download with progress and thumbnails.
- WhatsApp pairing screen with QR and status.
- Responsive + accessible; all states from `DESIGN.md`.

### 1d. Hardening

- End-to-end tests: register → unlock → pair (mock bridge) → message → reveal →
  lock.
- Bridge protocol contract tests.
- `cargo audit`, `npm audit`, dependency pinning.
- Backup/restore documentation; disaster recovery drill (ciphertext + vault).
- TLS deployment guide and reverse-proxy configuration (WebSocket upgrades,
  `/internal` blocked).
- Threat-model review before internet exposure.

Exit criteria: a new user can self-host with Docker, pair WhatsApp, exchange
text and media with a real phone, lock the vault, and verify that content is not
readable at rest without the PIN. Security checklist in `SECURITY.md` is green
for the implemented scope.

## Phase 2 — desktop (pure Rust, iced) — MVP done

**Goal:** a native-feeling desktop client without a second backend.

Implemented: a pure Rust `iced 0.14` client in `apps/desktop` (no Tauri, no
webview), own HTTP/WS client, Rust vault, SQLite cache, bootstrap/delta sync,
QR pairing, and iced animations. The token and wrapped vault live in a `0600`
config file; the DEK is memory-only.

Remaining for a later pass: OS keychain, native notifications, tray, launch at
login, deep links, signed packages/appImage/dmg/MSI, auto-update, and a ciphertext
cache policy.

- Tauri shell around the web UI or a native client using `@ppipac/contracts`.
- OS keychain for session token; secure storage for vault cache (never the PIN
  in plaintext).
- Global unread badge, native notifications, tray, launch at login.
- Deep links (`ppipac://chat/<id>`).
- Auto-update with signed releases.
- Offline cache policy: ciphertext cache only, or explicit encrypted local cache;
  decide before shipping.
- Packaging: AppImage/deb (Linux), dmg (macOS), MSI (Windows); CI release matrix.

Exit criteria: signed builds for at least Linux and macOS; session survives
restart via OS keychain; no plaintext message cache on disk.

## Phase 3 — mobile (React Native / Expo) — MVP done

**Goal:** the third client on the same API.

Implemented: an Expo 58 client in `apps/mobile` with Expo Router, FlashList,
Reanimated, SecureStore, SQLite-backed query cache, bootstrap/delta sync, QR
pairing, media, view-once, and the same vault format. Verified with typecheck,
web export, Expo Doctor, and a Playwright web smoke test.

Remaining: native EAS builds, push notifications without content in payloads,
biometric unlock, an offline outgoing queue with idempotency keys, camera/voice
notes, and an accessibility/RTL pass.

- Expo or bare React Native (decide based on notification/push constraints).
- Shared `@ppipac/contracts`; no duplicated API models.
- Secure storage: Keychain/Keystore; biometric gate for unlock.
- Push notifications without leaking message content in payloads. A self-hosted
  push relay may be needed; document the metadata tradeoff.
- Background sync limits on iOS; align with the unlock/background policy.
- Share sheet for media, camera capture, voice notes.
- Offline queue for outgoing text with idempotency keys.
- Accessibility and RTL pass.

Exit criteria: iOS and Android builds; pairing, text, media, push, lock/unlock;
no message content in push payloads; background behavior documented.

## Phase 4 — more bridges

**Goal:** prove the bridge abstraction beyond WhatsApp.

Order (tentative): Telegram (Bot API or MTProto), Matrix (client-server API),
Signal (signal-cli sidecar).

- Extract a formal bridge protocol version; each bridge is a sidecar with its own
  container and token.
- Normalize chats/contacts/messages; preserve source-specific metadata in
  `raw_metadata` without leaking it to clients as guaranteed API.
- Per-bridge feature capability flags (edits, receipts, reactions, view-once).
- Unified inbox with source labels and filters; keep WhatsApp-specific UI out of
  the core.
- Credential storage per bridge under the same DEK/AAD scheme.
- Multi-account support per bridge; decide whether one user can link multiple
  WhatsApp numbers.

Exit criteria: two bridges live simultaneously, messages routed to the right
chat, capabilities degrade gracefully, no server code imports a bridge library.

## Phase 5 — E2E and bridge on a trusted device

**Goal:** remove the "server can read while unlocked" caveat for users who need
it.

- Device-to-device key exchange; per-device identity keys; sealed sender.
- Move the bridge to a trusted device (phone/home node) so the server stores only
  ciphertext.
- Encrypt metadata where feasible (sealed indexes, padded message sizes).
- Key rotation and vault rewrap; recovery design that is explicit about
  tradeoffs (no silent escrow).
- Multi-device sync without a plaintext server: CRDT or encrypted log; evaluate
  complexity honestly.
- Third-party security review before claiming E2E.

Exit criteria: independent review; documented threat model where the server is
untrusted; migration path for existing encrypted-mode users without data loss.

## Continuous work

- Contract discipline: spec first, types second, implementation third.
- Backups and restore tests every release.
- Dependency and protocol-break monitoring for Baileys.
- Performance: 100k messages per chat, 5k chats, 10k contacts.
- Accessibility audit each phase.
- Documentation stays true; delete claims that outpace the code.
