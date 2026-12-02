# ppipac

A self-hosted, Beeper-like universal messaging hub. One calm place for your
conversations, running on hardware you control.

**Status: phase 0 — scaffold.** The repository contains a compiling backend,
buildable web and bridge skeletons, and the complete API contract. No messaging
feature is implemented yet.

## What works today

- `GET /api/v1/health` on the Rust server, WebSocket stub at `/api/v1/ws`
- A minimal Next.js landing page linking to the health endpoint
- A Fastify bridge with `/health` and authenticated `501` placeholder routes
- OpenAPI 3.1 spec + TypeScript types in `@ppipac/contracts`
- Docker Compose and CI definitions that validate

WhatsApp pairing, message sync, encryption, and the real UI arrive in phase 1.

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

Or run server + bridge + web together (loads `.env` automatically):

```sh
./scripts/dev.sh
```

### Ports

| Service | Default | Bind |
| --- | --- | --- |
| Web (Next.js) | 3000 | `localhost` |
| Server (Axum) | 8080 | `127.0.0.1` |
| WhatsApp bridge (Fastify) | 3001 | `127.0.0.1` (loopback only) |

## Security in one paragraph

ppipac encrypts data at rest, **not end-to-end**. In encrypted mode your PIN
derives a key locally that unwraps the data key; the server receives the data
key only when you unlock, keeps it in memory, and can read plaintext while
unlocked. WhatsApp itself sees your messages in plaintext. Metadata such as
timestamps, sizes, and chat ids remains unencrypted so the server can index it.
Losing the PIN means losing the data — there is no recovery. Always serve
ppipac over TLS when it is reachable beyond loopback. Read
[docs/SECURITY.md](docs/SECURITY.md) before putting real conversations in it.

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
scripts/dev.sh            run all three services locally
docker-compose.yml        server + bridge + web (TLS terminated externally)
```

## Useful commands

```sh
# Rust
cargo check
cargo test -p ppipac-server
cargo fmt --check
cargo clippy -p ppipac-server -- -D warnings

# JavaScript
npm run build              # builds contracts first, then every workspace
npm run typecheck          # same ordering, no emit
npm run dev:web
npm run dev:bridge
npm run build --workspace @ppipac/contracts

# Compose
docker compose config
```

## API contract

The spec at [`packages/contracts/openapi.yaml`](packages/contracts/openapi.yaml)
is the source of truth for every client. Public REST endpoints live under
`/api/v1`; real-time events use `GET /api/v1/ws?token=…`. The bridge's internal
protocol is separate and never exposed to clients — see
[docs/API.md](docs/API.md).

## License

AGPL-3.0-or-later. See `LICENSE` (added before the first public release).
