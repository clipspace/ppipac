# ppipac

A self-hosted, Beeper-like universal messaging hub. One calm place for your
conversations, running on hardware you control. Open source under
AGPL-3.0-or-later.

**Status: self-hosted MVP.** A Rust server, a WhatsApp bridge, a Next.js web client,
a native Rust desktop client, and an Expo/React Native mobile client are
implemented. Encryption at rest, deleted-message retention, view-once media, fast
bootstrap/delta sync, and first-run instance setup (domain + owner + user limit)
work end to end. Real Baileys pairing still needs a phone; the mock bridge covers
the full stack without one.

## What works today

- **Rust server** (Axum + SQLite): accounts, sessions, client-generated vaults,
  encrypted or plain per-user storage, chats, messages, media, reactions,
  receipts, typing, WebSocket events, thumbnails, gzip/brotli, and the internal
  bridge API.
- **Fast client protocol**: one `GET /bootstrap`, then WebSocket updates, and
  `GET /sync?since=` on reconnect. One request is enough to paint the chat list.
- **Instance setup and limits**: a fresh instance asks for the public domain,
  owner account, and maximum users (default **1**) via `POST /setup`. The owner
  can raise the limit and change the domain later; registration closes at the
  limit (`403 registration_closed`).
- **WhatsApp bridge** (Fastify + Baileys 7): QR pairing, text and media send,
  receive, edit/revoke/reaction/receipt events, credential persistence, and a
  mock adapter for testing without a phone.
- **Web client** (Next.js 16): register/login, PIN unlock, responsive workspace,
  optimistic send, media, view-once, deleted-message reveal, WhatsApp pairing,
  settings, and honest lock/bridge status.
- **Desktop client** (pure Rust, iced 0.14): native window, no Tauri, no webview,
  no HTML/JS. Own HTTP/WS client, Rust vault, SQLite cache, bootstrap/delta sync,
  QR pairing, and motion via `iced::Animation`.
- **Mobile client** (Expo SDK 58 / React Native): Expo Go, FlashList, Reanimated,
  SecureStore, SQLite-backed query cache, swipe-to-reply, sheets, media, QR
  pairing, and the same honest lock/bridge states.
- **Shared client core** (`@ppipac/client-core`): API client with request
  deduplication, reconnecting WebSocket, and the exact vault format used by the
  web client and Rust server.
- **Encryption at rest**: a client-side PIN derives a KEK that unwraps the DEK;
  the server stores only ciphertext and holds the DEK in memory while unlocked.
  Plain mode is available and clearly labelled.
- **Deleted messages are retained** as soft-deleted records; the owner can reveal
  the archived content.
- **View-once media is archived on receipt**; the first view succeeds, the second
  returns `410`, and an explicit owner reveal makes it available again.
- **OpenAPI 3.1 contract** in `@ppipac/contracts` for every client.

Still needs: real-device Baileys pairing, bridges beyond WhatsApp, true
zero-knowledge E2E, native mobile builds via EAS, and desktop visual QA on a real
display. See [docs/SECURITY.md](docs/SECURITY.md) for the honest tradeoff.

## Screenshots

| Web first run | Web conversation |
| --- | --- |
| ![Web first run](apps/web/screenshots/setup-1280.png) | ![Web conversation](apps/web/screenshots/conversation-1280.png) |

| Mobile setup | Registration closed |
| --- | --- |
| ![Mobile setup](apps/mobile/screenshots/setup-390.png) | ![Registration closed](apps/web/screenshots/register-closed-1280.png) |

More in [`apps/web/screenshots/`](apps/web/screenshots/) and
[`apps/mobile/screenshots/`](apps/mobile/screenshots/). The desktop client is a
native iced window; it compiles here but the host has no display, so its
screenshot is taken on a desktop machine.

## Quickstart

Prerequisites: Rust 1.100 (`rustup`), Node.js 20.19 with npm 9, and optionally
Docker 29. No system OpenSSL or `pkg-config` is required for the server.

```sh
# 1. Install JavaScript dependencies (npm workspaces, not pnpm)
npm install

# 2. Build shared packages (contracts + client-core)
npm run build

# 3. Create local configuration
cp .env.example .env
# Edit BRIDGE_TOKEN to a random value:
#   openssl rand -hex 32
# The server and bridge must use the same value.

# 4. Load env vars into the current shell
set -a; source .env; set +a

# 5. Backend (terminal 1)
source ~/.cargo/env
cargo run -p ppipac-server

# 6. WhatsApp bridge (terminal 2, same env)
npm run dev:bridge

# 7. Web app (terminal 3, same env)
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

### Desktop (native Rust)

The desktop is an independent Cargo workspace. It needs the native window/GL
development packages on Linux (see
[`apps/desktop/README.md`](apps/desktop/README.md)):

```sh
cd apps/desktop
cargo run -p ppipac-desktop-app
```

On first launch it asks for the server origin. The desktop is cross-platform;
build it on the OS where it will run. It is not Tauri and has no webview.

### Mobile (Expo / React Native)

```sh
cd apps/mobile
npx expo start
```

Scan the QR with Expo Go. The phone must be able to reach the server: use the
machine's LAN or Tailscale address, and set `BIND_ADDR=0.0.0.0` (or the Tailscale
IP) if the server is not on the phone. The setup screen stores the server URL and
tests `GET /health`. A native APK/IPA needs EAS or an Android SDK later; Expo Go
is enough for development.

### Try it without a phone

Set `MOCK_WHATSAPP=1` before starting the bridge. It emits a QR, connects, and
echoes messages, which exercises the whole server → WebSocket → UI path.

```sh
MOCK_WHATSAPP=1 npm run dev:bridge
```

The end-to-end smoke test starts the server, a mock bridge, and a throwaway data
directory, then checks registration, WhatsApp start, message ingestion, sending,
the echo, bootstrap, delta sync, thumbnails, media upload, and the view-once
lifecycle:

```sh
npm run e2e
```

### Ports

| Service | Default | Bind |
| --- | --- | --- |
| Web (Next.js) | 3000 | `localhost` |
| Server (Axum) | 8080 | `127.0.0.1` |
| WhatsApp bridge (Fastify) | 3001 | `127.0.0.1` (loopback only) |
| Desktop / Mobile | — | connect to the server URL |

### First run and self-hosting

On a fresh data directory, open the web app. It asks for:

- the **public domain** people will use (for example `https://chat.example.com`),
- the **owner account** (username/password, encrypted or plain, vault PIN),
- the **maximum number of users** (default **1**).

The first account is the owner. Registration closes when the user count reaches
the limit; the owner can change the limit and the public domain later in the web
settings. Desktop and mobile ask for the server URL first; the first account they
create becomes the owner too.

**Complete the first-run setup before exposing a fresh instance to the internet.**
`POST /setup` is unauthenticated until the first account exists, so the first
person who reaches it becomes the owner. Run the initial setup over loopback, a
VPN, or behind a firewall, then expose the server.

`PUBLIC_URL` is the address people use. `INTERNAL_URL` is the direct address the
WhatsApp bridge uses for `/internal/*` events and media; keep it loopback (or the
Compose service name) and never expose it through the reverse proxy. `MAX_USERS`
sets the initial limit; the owner can raise it at runtime (1–1000).

## Performance and motion

- **One bootstrap request** paints the chat list; WebSocket updates follow, and
  `GET /sync?since=` catches up after reconnect or foreground.
- **Local caches**: SQLite on desktop, SQLite/AsyncStorage on mobile, IndexedDB
  on web. The UI opens from cache and revalidates in the background.
- **No polling.** Typing is debounced (1.5 s) and read receipts are sent once per
  open/foreground. Messages are 50 per page.
- **Thumbnails** are generated server-side (JPEG, encrypted at rest) and loaded
  before full media. Full media is cached on the client.
- **Animations**: iced `Animation` + `window::frames()` on desktop; Reanimated 4
  and Gesture Handler on mobile; deliberate, reduced-motion-aware motion rather
  than ambient effects.

## Security in one paragraph

ppipac encrypts data at rest, **not end-to-end**. In encrypted mode your PIN
derives a key locally that unwraps the data key; the server receives the data key
only when you unlock, keeps it in memory, and can read plaintext while unlocked.
WhatsApp itself sees your messages in plaintext. Metadata such as timestamps,
sizes, and chat ids remains unencrypted so the server can index it. Losing the
PIN means losing the data — there is no recovery. Always serve ppipac over TLS
when it is reachable beyond loopback. Read [docs/SECURITY.md](docs/SECURITY.md)
before putting real conversations in it.

Client key handling: the web keeps the token in `sessionStorage`; the desktop
stores the token and wrapped vault in a `0600` config file; the mobile stores the
token in SecureStore. The unwrapped DEK is only in memory and is dropped on lock,
logout, or a server `vault.locked` event. Local caches are not a substitute for
full-disk encryption; desktop cache is cleared on logout, and mobile message
bodies are purged on lock.

## Repository layout

```
apps/
  server/                 Rust 1.100 · Axum 0.8 · Tokio · sqlx/SQLite
  web/                    Next.js 16.5 App Router · React 19.3 · Tailwind 4
  desktop/                Pure Rust · iced 0.14 · wgpu · rusqlite cache
  mobile/                 Expo 58 · React Native · Reanimated · FlashList
services/
  whatsapp-bridge/        Node 20 · TypeScript · Fastify 5 · baileys 7
packages/
  contracts/              OpenAPI 3.1 + shared TypeScript types
  client-core/            API client, reconnecting WS, vault crypto
docs/
  ARCHITECTURE.md         components, data flow, storage, key decisions
  SECURITY.md             threat model, encryption design, honest limits
  API.md                  endpoint map, WebSocket events, internal bridge API
  DESIGN.md               brief for the web client
  ROADMAP.md              phases and exit criteria
scripts/
  dev.sh                  run server + bridge + web locally
  e2e.sh / e2e.mjs        end-to-end smoke test with the mock bridge
docker-compose.yml        server + bridge + web (TLS terminated externally)
```

## Useful commands

```sh
# Rust server
cargo check
cargo test -p ppipac-server
cargo fmt --check
cargo clippy -p ppipac-server --all-targets -- -D warnings

# Rust desktop (independent workspace)
cd apps/desktop
cargo test -p ppipac-desktop-core
cargo test -p ppipac-desktop-app
cargo run -p ppipac-desktop-app

# JavaScript
npm run build              # contracts, then every workspace
npm run typecheck
npm run dev:web
npm run dev:bridge
npm run e2e                # server + mock bridge + full API lifecycle

# Tests
npm test --workspace @ppipac/web
npm test --workspace @ppipac/whatsapp-bridge
npm test --workspace @ppipac/client-core
cd apps/mobile && npx tsc --noEmit && npx expo export --platform web

# Compose
docker compose config
```

## API contract

The spec at [`packages/contracts/openapi.yaml`](packages/contracts/openapi.yaml)
is the source of truth for every client. Public REST endpoints live under
`/api/v1`; real-time events use `GET /api/v1/ws?token=…`. The bridge's internal
protocol is separate and never exposed to clients — see
[docs/API.md](docs/API.md).

## Known gaps

- Real Baileys pairing and media transfer have not been exercised against a
  phone; the mock bridge covers the protocol, not WhatsApp's real quirks.
- The desktop GUI compiles and its core is tested, but it was not launched on a
  display here.
- No native mobile APK/IPA build; Expo Go and the web export are verified.
- Reactions are read-only (no write endpoint yet); video/audio use the system
  player; account deletion is not offered; message lists are paginated, not fully
  virtualized on web/desktop.
- Thumbnails are JPEG only, old media has no retroactive thumbnail, and media
  `ETag`/304 handling is not implemented.
- This is encryption at rest, not E2E. The server can read while unlocked.
- `npm audit` reports transitive advisories in the Expo/Metro toolchain; review
  before exposing the app beyond a trusted network.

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

ppipac is free software under the **GNU Affero General Public License v3.0 or
later**. See [LICENSE](LICENSE). Contributions are accepted under the same
license; see [CONTRIBUTING.md](CONTRIBUTING.md).
