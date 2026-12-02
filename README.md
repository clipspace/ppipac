# ppipac

A self-hosted, Beeper-like universal messaging hub. One calm place for your
conversations, running on hardware you control.

**Status: phase 1 MVP.** The Rust server, the WhatsApp bridge, and the Next.js
web client are implemented and connected. Encryption at rest, deleted-message
retention, and view-once media work end to end. Real Baileys pairing still needs
a phone; the mock bridge covers the full stack without one.

## What works today

- **Rust server** (Axum + SQLite): accounts, sessions, client-generated vaults,
  encrypted or plain per-user storage, chats, messages, media, reactions,
  receipts, typing, WebSocket events, and the internal bridge API.
- **WhatsApp bridge** (Fastify + Baileys 7): QR pairing, text and media send,
  receive, edit/revoke/reaction/receipt events, credential persistence, and a
  mock adapter for testing without a phone.
- **Web client** (Next.js 16): register/login, PIN unlock, responsive workspace,
  optimistic send, media, view-once, deleted-message reveal, WhatsApp pairing,
  settings, and honest lock/bridge status.
- **Encryption at rest**: a client-side PIN derives a KEK that unwraps the DEK;
  the server stores only ciphertext and holds the DEK in memory while unlocked.
  Plain mode is available and clearly labelled.
- **Deleted messages are retained** as soft-deleted records; the owner can reveal
  the archived content.
- **View-once media is archived on receipt**; the first view succeeds, the second
  returns `410`, and an explicit owner reveal makes it available again.
- **OpenAPI 3.1 contract** in `@ppipac/contracts` for the web, desktop, and mobile
  clients.

Not built yet: the Rust desktop client, the React Native mobile client, bridges
beyond WhatsApp, generated thumbnails, and true zero-knowledge E2E (see
[docs/SECURITY.md](docs/SECURITY.md) for the honest tradeoff).

![Workspace at 1280px](apps/web/screenshots/workspace-1280.png)

## Quickstart

Prerequisites: Rust 1.100 (`rustup`), Node.js 20.19 with npm 9, and optionally
Docker 29. No system OpenSSL or `pkg-config` is required.

```sh
# 1. Install JavaScript dependencies (npm workspaces, not pnpm)
npm install

# 2. Create local configuration
cp .env.example .env
# Edit BRIDGE_TOKEN to a random value:
#   openssl rand -hex 32
# The server and bridge must use the same value.

# 3. Load env vars into the current shell
set -a; source .env; set +a

# 4. Backend (terminal 1)
source ~/.cargo/env
cargo run -p ppipac-server

# 5. WhatsApp bridge (terminal 2, same env)
npm run dev:bridge

# 6. Web app (terminal 3, same env)
npm run dev:web
```

Open <http://localhost:3000>. The server answers at
<http://localhost:8080/api/v1/health>.

If those ports are already taken (common on a shared host), change `PORT`,
`PORT_WEB`, and `BRIDGE_PORT` in `.env` together, and update
`NEXT_PUBLIC_API_URL` and `WEB_ORIGIN` to match. `scripts/dev.sh` reads
`PORT_WEB` for the Next.js dev server.

Or run server + bridge + web together (loads `.env` automatically):

```sh
./scripts/dev.sh
```

### Try it without a phone

Set `MOCK_WHATSAPP=1` before starting the bridge. It emits a QR, connects, and
echoes messages, which exercises the whole server → WebSocket → UI path.

```sh
MOCK_WHATSAPP=1 npm run dev:bridge
```

The end-to-end smoke test starts the server, a mock bridge, and a throwaway data
directory, then checks registration, WhatsApp start, message ingestion, sending,
the echo, media upload, and the view-once lifecycle:

```sh
npm run e2e
```

### Ports

| Service | Default | Bind |
| --- | --- | --- |
| Web (Next.js) | 3000 | `localhost` |
| Server (Axum) | 8080 | `127.0.0.1` |
| WhatsApp bridge (Fastify) | 3001 | `127.0.0.1` (loopback only) |

## Security in one paragraph

ppipac encrypts data at rest, **not end-to-end**. In encrypted mode your PIN
derives a key locally that unwraps the data key; the server receives the data key
only when you unlock, keeps it in memory, and can read plaintext while unlocked.
WhatsApp itself sees your messages in plaintext. Metadata such as timestamps,
sizes, and chat ids remains unencrypted so the server can index it. Losing the
PIN means losing the data — there is no recovery. Always serve ppipac over TLS
when it is reachable beyond loopback. Read [docs/SECURITY.md](docs/SECURITY.md)
before putting real conversations in it.

## Screenshots

| Conversation | Register | Mobile |
| --- | --- | --- |
| ![Conversation](apps/web/screenshots/conversation-1280.png) | ![Register](apps/web/screenshots/register-1280.png) | ![Mobile](apps/web/screenshots/workspace-360.png) |

More in [`apps/web/screenshots/`](apps/web/screenshots/).

## Repository layout

```
apps/
  server/                 Rust 1.100 · Axum 0.8 · Tokio · sqlx/SQLite
  web/                    Next.js 16.5 App Router · React 19.3 · Tailwind 4
services/
  whatsapp-bridge/        Node 20 · TypeScript · Fastify 5 · baileys 7
packages/
  contracts/              OpenAPI 3.1 + shared TypeScript types
docs/
  ARCHITECTURE.md         components, data flow, storage, key decisions
  SECURITY.md             threat model, encryption design, honest limits
  API.md                  endpoint map, WebSocket events, internal bridge API
  DESIGN.md               brief for the web client
  ROADMAP.md              phases and exit criteria
scripts/
  dev.sh                  run all three services locally
  e2e.sh / e2e.mjs        end-to-end smoke test with the mock bridge
docker-compose.yml        server + bridge + web (TLS terminated externally)
```

## Useful commands

```sh
# Rust
cargo check
cargo test -p ppipac-server
cargo fmt --check
cargo clippy -p ppipac-server --all-targets -- -D warnings

# JavaScript
npm run build              # contracts, then every workspace
npm run typecheck
npm run dev:web
npm run dev:bridge
npm run e2e                # server + mock bridge + full API lifecycle

# Bridge tests
npm test --workspace @ppipac/whatsapp-bridge

# Web tests
npm test --workspace @ppipac/web

# Compose
docker compose config
```

## API contract

The spec at [`packages/contracts/openapi.yaml`](packages/contracts/openapi.yaml)
is the source of truth for every client. Public REST endpoints live under
`/api/v1`; real-time events use `GET /api/v1/ws?token=…`. The bridge's internal
protocol is separate and never exposed to clients — see
[docs/API.md](docs/API.md).

## Desktop and mobile

The API is client-agnostic. The planned desktop client is Rust (Tauri), and the
mobile client is React Native. Both will reuse `@ppipac/contracts` and the same
vault format; the web client is the reference implementation for the PIN/DEK
flow. See [docs/ROADMAP.md](docs/ROADMAP.md).

## CI

The GitHub Actions workflow is kept as [`docs/ci.yml.example`](docs/ci.yml.example)
until the `gh` token has the `workflow` scope. To enable it:

```sh
gh auth refresh -h github.com -s workflow
mkdir -p .github/workflows
cp docs/ci.yml.example .github/workflows/ci.yml
git add .github/workflows/ci.yml && git commit -m "ci: add workflow" && git push
```

## License

AGPL-3.0-or-later. See `LICENSE` (added before the first public release).
