# ppipac

A self-hosted, Beeper-like universal messaging hub. One calm place for your
conversations, running on hardware you control. Source-available under
FSL-1.1-Apache-2.0 (the WhatsApp bridge stays AGPL-3.0-or-later).

**Status: beta — multi-source.** The stable WhatsApp MVP lives on `main`. The
`beta` branch adds a multi-source account model, Telegram/Discord/Slack/Matrix
and Instagram/Facebook bridge services, a text-only SMS Android phone gateway,
local ppipac polls (including poll voters), per-chat notification levels
(`all`/`mentions`/`none`), unified New chat/directory search, private 1:1
ppipac rooms with read receipts, whole-account JSON backup, richer
voice/view-once metadata, pure Material Design 3 baseline look (System/Light/
Dark color scheme), Google Drive encrypted per-user backups, and the matching
web/mobile/desktop UI.

A Rust server, a WhatsApp bridge, a Next.js web client, a native Rust desktop
client, and an Expo/React Native mobile client are implemented. Encryption at
rest, deleted-message retention, view-once media, fast bootstrap/delta sync,
per-chat notification levels, directory search, and first-run instance setup
(domain + owner + optional user limit) work end to end. Real Baileys pairing
is exercised on the live beta deployment and the mock bridge covers the full
stack without a phone.

The beta bridge services are real adapters, not fake network support: each
source advertises a capability matrix, and the clients only show actions the
source actually supports. Provider credentials and, for Meta, App Review are
still required for live accounts.

See [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) for the per-client matrix
(mobile/web/desktop), remaining web/desktop parity gaps and mobile-only
rationale.

## Current status (2027-01-01)

**Releases live today**

- **Mobile:** APK **0.9.6 / versionCode 66** (tag `mobile-v0.9.6-beta`,
  `runtimeVersion` **0.9.4**; latest OTA manifest
  **`95ca137d-c1ec-5198-a51b-12e1532e80c5`**, created
  `2027-01-01T05:34:49.907Z`, bundle 12,284,244 B, hash
  `63187P-CaGOf0jsgMdUiISdBVfCEJ0ICtLWDrfTw0_w`, 42 assets). Still
  debug-signed (no release key/IPA).
- **Desktop:** **0.2.13** (commit `9f4bde9c`, tag `desktop-v0.2.13`, workflow
  `53095149554` success 5/5, 14 release assets).
- **Web:** mobile YORD design-language redesign live; current `BUILD_ID`
  **`ArkcGmoZvWgoRkPU5PPhr`** (deploy backup
  `/tmp/opencode/ppipac-deploy-20270101-063719`; server sha `835989c3…`).
- **Sites:** Laravel sites `clipspace.solta.tech` and `ppipac.solta.tech`
  live, with release countdown `2027-01-01 13:00 Europe/Prague`
  (`RELEASE_AT`).
- Release assets/tags: <https://github.com/clipspace/ppipac/releases>.

**Feature batch**

- **Strict client parity rule:** every mobile-originated change, feature, fix
  or design change must ship on mobile + desktop + web in the same batch;
  skipping a platform needs a recorded reason in `TODO.md` and
  `docs/CLIENT-PARITY.md` plus explicit user OK.
- **WhatsApp pairing fix (web + mobile + bridge + server):** bridge `6d7823d9`
  sends `Android (ppipac)` identity via a Baileys 7.2.3 patch
  (`companion_platform_id="1"`) and stable phone codes; server `bd419f93` adds
  recoverable `GET /api/v1/whatsapp/pairing`, refresh/subscribe/abandon routes,
  WS replay of `whatsapp.pairing_state`, expiry and error codes; web
  `e18c3802` and mobile `ec45ea8d`/`2275385a` stop wiping/refreshing the code
  silently, keep the full TTL, preserve the typed phone number and recover
  after reload/reconnect/focus. Linked sessions keep the old Chrome label until
  fresh unlink + re-pair; live WhatsApp acceptance of the Android label is
  pending device QA.
- **Native private replies (mobile + web + desktop + server + bridge):** server
  `c38b114f` accepts `private_reply_message_id` (mutually exclusive with
  `reply_to`), validates the group source and DM peer via LID/PN aliases, stores
  the real cross-chat quote plus encrypted `quoted_snapshot`, and returns `409
  private_reply_unsupported` with `fallback:"text_prefix"` for unsupported
  sources; bridge `2c47fbcd`/`ab66ea4e` sends explicit WhatsApp `contextInfo`
  with sanitized snapshots; web `cfaff485`, mobile `f715a89a` and desktop
  `898ca704` show native quote cards with jump-to-source and legacy blockquote
  fallback. Desktop has no scheduled private-reply flow yet; real-device QA
  pending.
- **Encrypted-only storage (server + mobile + web + desktop):** plain storage
  mode removed (`2d668da2`, `5458d36a`, `834407d1`, `df329981`); register/setup
  require an encrypted vault (`400 encrypted_required`), legacy plain
  login/sessions return `403 plain_migration_required` until
  `POST /api/v1/auth/migrate-storage`, and the live `clippal` assistant was
  migrated to a server-managed encrypted vault (`data/assistant.key`, 0600;
  losing that key loses clip-pal history) with scripts using authenticated
  loopback `/internal/agent/*` routes. `/api/v1/export` remains decrypted JSON
  pending a product decision; mobile local cache/outbox/notification payload
  sealing is a separate gap.
- **Web/mobile visual parity + quiet logo-only loading:** web shell, inbox,
  dock, conversation, bubbles, composer, auth/unlock, settings and loading now
  match mobile (`e1dd2c9e`, `8fdbe642`, `8ae5c9ef`); all three clients show a
  logo-only breathing spectacles mark on loading (`9b67623d`, `2ed37f58`,
  `170ee058`, rule in `docs/UI-GUIDELINES.md`). Web quick-PIN/biometric stays
  absent; register/setup fields remain boxed.
- **Business plan + promo pack delivered:** the business plan (`promo/
  business-plan.html`, 15 pages/38 sources, 207,402 B; `promo/
  business-plan-summary.txt`; copy in `/tmp/opencode/ppipac-business-plan-
  2027.html`) and promo pack (`promo/promo-page.html` 209,824 B, `promo/
  promo-scripts.md` 24,472 B, vertical 15 s `ppipac-promo-vertical.mp4`
  1080×1920, horizontal 20 s `ppipac-promo-horizontal.mp4` 1920×1080, Orbit
  vertical 15 s `orbit-promo-vertical.mp4` 1080×1920; H.264 High yuv420p +
  AAC LC stereo 44.1 kHz 30 fps, ffprobe clean) are built locally from an
  HTML/CSS/SVG timeline → Playwright Chromium frames → ffmpeg + JS ambient
  audio (AI video generator returned insufficient credits). Copies are in
  `/tmp/opencode/`; not public and promo/video binaries stay untracked. Both
  mails delivered via `msmtp -a bot --from=jachym@solta.tech` exit 0 (business
  plan HTML body + attachments; promo pack 19.69 MB with HTML+plain body,
  page, scripts and 3 MP4s MIME base64).
- **"Chat updated." system-message fix (mobile + web + desktop):** Instagram
  `action_log` rows produced a generic `Chat updated.` message from
  bridge-meta `session.ts` fallback (`text: description ?? "Chat updated."`);
  live row was the exact 13-byte `Chat updated.` next to old `Just You`.
  bridge-meta `91385b68` skips blank/generic action_log (advancing cursor),
  trims meaningful descriptions and emits `activity_type`/`activity_id`/
  actor+target metadata with dedupe; server `14b422fe` filters generic/raw
  `[xma_*]` placeholders live and cleans legacy rows in startup/unlock
  migration v2 (recomputes `last_message_at`/unread, clears dangling
  `reply_to`); follow-up `b1e4fe8f` keeps structured `activity_*` metadata
  in compact payloads/WS; mobile `9e307e03`, web `e291f0d5`, desktop
  `ef584068` hide legacy generic/emoji/technical rows and render localized
  centered activity dividers (12–13 keys ×19 locales on mobile/web, English
  labels desktop).
- **Share option on all clients:** text/media/reels/transcript/contacts/polls/
  links/chats — native Android share sheet on mobile, Web Share API with copy
  fallback on web, clipboard payload plus toast on desktop.
- **Web YORD redesign:** the web app matches the mobile design language across
  screens, components, i18n and accessibility ([spec](docs/WEB-MOBILE-DESIGN-LANGUAGE.md)).
- **Voice notes:** live waveform, pause/resume and countdown on recording;
  server-side transcription with local `whisper` default, optional Gemini
  Transcribe 1 / Google Cloud STT, encrypted at rest, `POST /api/v1/messages/{id}/transcribe`
  and `GET /api/v1/messages/{id}/transcript`.
- **Fixes and polish:** WhatsApp poll false-closed fix with source-aware
  capabilities/heal; Android notification sender avatars (server signed URLs,
  native retry/repost, JS seed); reels audio default on (beta + main); feed
  reel media proxy with Range/refresh/SSRF allowlist, friendly playback errors,
  real retry and Open in Instagram; WhatsApp-style typing bubble; reel
  placeholder auto-heal with neutral loading; Caddy compression/caching for
  slow mobile data. STT/Share/typing/media/sound updates are in the docs.

**Design side branches (not part of the beta runtime)**

- **Orbit / `beta-design`:** standalone showcase with no ppipac context, in
  `/home/jachym/ai_slop/ppipac-beta-design` (branch `beta-design`, HEAD
  `dba8461b`): Rust Axum backend, Kotlin Compose app, and HTML/JS showcase
  with index, catalog, lab, stories-reels, gallery-media and chat-extras
  prototypes; threads-search HTML/CSS is in the worktree pending its JS.
  Full QA report and aggregate budget check are pending. Docs live in that
  worktree: `docs/NEW-DESIGN.md`,
  `docs/ORBIT-COMPONENT-ARCHITECTURE.md`, `docs/ORBIT-PERFORMANCE.md`,
  `docs/ORBIT-UI-CHECKLIST.md`.
- **Blood 0.0.28 rewrite prep:** plan on branch `blood-port`
  (`blood/BLOOD-PORT-PLAN.md` in `/home/jachym/ai_slop/ppipac-blood`); no port
  started yet — waiting for user go-ahead and the clang/Vulkan toolchain
  blocker.

**Key docs:** [API](docs/API.md), [Beta contract](docs/BETA-CONTRACT.md),
[Deployment](docs/DEPLOYMENT.md), [Client parity](docs/CLIENT-PARITY.md),
[Web mobile design language](docs/WEB-MOBILE-DESIGN-LANGUAGE.md), plus the
Orbit docs above.

**Known limits / TODO**

- Parity skips awaiting explicit user OK: desktop microphone
  recording/countdown; OS notification avatars Android-only; feed/reels absent
  on web/desktop; Linux desktop has no native share sheet (clipboard + toast).
- Vault PIN unlock needed for live STT and Instagram media-proxy Range smoke
  tests, and for live unlock tests of the legacy-placeholder cleanup migration
  (deploy restarted locked; DB read-only check shows 2 target chats, 0
  visible plaintext `Chat updated`, unread_negative 0).
- Laravel/DNS/tunnel blockers: `app.ppipac.solta.tech` NXDOMAIN; djt-group
  domains still on old Vercel/CNAME.
- Cloudflare edge TTL still serves stale `/dl`, `/build/assets` and OTA assets
  until expiry; desktop host `jachym-desktop` self-update is pending (0.2.13).
- Live Android-label WhatsApp pairing acceptance and real-device private-reply
  cross-chat quote QA are pending; `damura30` can retry pairing after deploy;
  existing linked sessions keep the Chrome label until fresh unlink + re-pair.
- `/api/v1/export` decrypted plaintext JSON decision is pending; mobile local
  cache/outbox/notification payload sealing remains a separate gap.
- Daily social digest security findings await acknowledgement; mail works via
  `msmtp -a bot --from=jachym@solta.tech` (default `bot.solta.tech` From is
  unauthorized 550; inbox DM fallback also works).
- Orbit threads-search JS and QA/budget cleanup pending; Blood rewrite
  waiting; see [TODO.md](TODO.md).

## What works today

- **Rust server** (Axum + SQLite): accounts, sessions, client-generated vaults,
  mandatory encrypted per-user storage, chats, messages, media, reactions,
  receipts, typing, WebSocket events, thumbnails, gzip/brotli, per-chat
  notification levels with mute expiry/rules gating, directory search +
  direct-chat start, SMS gateway queue, media size variants/Range/conditional
  caching, and the internal bridge API.
- **Fast client protocol**: one `GET /bootstrap`, then WebSocket updates, and
  `GET /sync?since=` on reconnect. One request is enough to paint the chat list;
  the server honours `compact`/`limit` sync params and an allowlisted
  `raw_metadata` compact form.
- **Instance setup and limits**: a fresh instance asks for the public domain,
  owner account, and an optional maximum number of users (**unlimited** by
  default, `0`) via `POST /setup`. The owner can set, raise, or remove the cap
  and change the domain later; with an explicit cap, registration closes at the
  limit (`403 registration_closed`).
- **WhatsApp bridge** (Fastify + Baileys 7): QR pairing, text and media send,
  receive, edit/revoke/reaction/receipt events, native polls (create/vote/close
  gating, voter names), statuses, view-once archive metadata, per-chat mute
  modes, directory search/direct resolution, call-event rows fallback,
  credential persistence, and a mock adapter for testing without a phone.
- **Chat bridges** (Fastify): Telegram, Discord, Slack and Matrix, with a
  capability matrix, local ppipac polls, reactions, replies/threads where the
  provider allows them, per-account tokens, directory search/direct resolution,
  per-chat mute routing, and SSRF/redirect hardening. Each account picks a
  sign-in mode: `bot` (official bot/OAuth) or `user` (your own account, the
  Beeper model — MTProto login for Telegram, `xoxc` + cookie for Slack,
  self-bot token for Discord, password login for Matrix); see
  [docs/USER-SESSIONS.md](docs/USER-SESSIONS.md).
- **Meta bridge** (Fastify): Facebook Messenger Pages and Instagram professional
  accounts through the Graph API, HMAC-verified webhooks, local polls parsed from
  replies/reactions, and honest limits for native polls; Instagram user mode
  adds media/voice send, quote replies, reactions, read state/mute, DM poll
  read/vote (create unsupported), composite group avatars, feed/reels and
  media like/save.
- **SMS source**: the server-owned text-only Android phone gateway
  (`/api/v1/sms/*`, command queue/lease, inbound ingestion, history import) with
  mobile setup/new-SMS UI; web and desktop see the text-only source and can send
  through the generic composer. No MMS, RCS, media, reactions or polls.
- **Accounts and sources API**: `GET /sources` and `/accounts` CRUD/start/stop/
  logout, account-scoped chats/messages/media, and bridge event deduplication.
- **Server-local rooms**: a shared `ppipac lobby` that never touches a bridge.
  Messages are copied per account, encrypted with each vault, and held in memory
  for locked vaults. Text only for now; see
  [docs/LOCAL-MESSAGING.md](docs/LOCAL-MESSAGING.md).
- **Web client** (Next.js 16): register/login, PIN unlock, mobile-aligned YORD
  redesign, responsive workspace,
  optimistic send, media, view-once, deleted-message reveal, WhatsApp pairing,
  settings, profile photos with initials fallback, poll voters, SMS text-only
  source, per-chat notification levels, unified New chat, mentions/`@all`,
  custom emoji palette, send retry/delete with safe errors and caption
  grouping, pure Material Design 3 baseline look with System/Light/Dark color
  scheme, Google Drive encrypted backup settings, and honest lock/bridge
  status.
- **Desktop client** (pure Rust, iced 0.14, 0.2.13): native window, no Tauri, no
  webview, no HTML/JS. Own HTTP/WS client, Rust vault, SQLite cache,
  bootstrap/delta sync, QR pairing, pure Material Design 3 baseline look
  (System/Light/Dark color scheme), SMS text-only source support, per-chat
  notification levels, unified New chat, mentions/`@all`, custom emoji
  palette, send retry/delete with safe errors, caption pairing and Instagram
  poll voting, and motion via M3 tokens/`iced::Animation`.
- **Mobile client** (Expo SDK 58 / React Native, primary surface): Expo Go,
  FlashList, Reanimated, SecureStore, SQLite-backed query cache, swipe-to-reply,
  sheets, media, QR pairing, per-chat notification levels, unified New chat,
  native Android notification inline reply, custom in-app camera, custom emoji
  palette, experimental Instagram/TikTok feed with TikTok chats WebView
  fallback, SMS gateway module, data-saver/cache GC/boot optimizations, pure
  Material Design 3 baseline look (System/Light/Dark color scheme), Google
  Drive encrypted backup settings, and the same honest lock/bridge states.
- **Shared client core** (`@ppipac/client-core`): API client with request
  deduplication, reconnecting WebSocket, and the exact vault format used by the
  web client and Rust server.
- **Encryption at rest**: a client-side PIN derives a KEK that unwraps the DEK;
  the server stores only ciphertext and holds the DEK in memory while unlocked.
  Encrypted storage is mandatory: plain storage mode has been removed and
  legacy plain accounts are blocked until they migrate to an encrypted vault
  (`POST /api/v1/auth/migrate-storage`).
- **Deleted messages are retained** as soft-deleted records; the owner can reveal
  the archived content.
- **Whole-account backup**: `GET /api/v1/export` returns every chat, message and
  preference as one JSON file (deleted rows included; attachment bytes opt-in).
  The file is plaintext, and restore is not implemented yet, so the UI says so.
  A product decision on the decrypted export format is still pending.
- **Google Drive encrypted backups** (web + mobile UI; server `7af7925`): each
  user connects their own Google Drive (`drive.file` OAuth) and gets automatic
  + manual `PPIPACBK` archives (gzip + streaming XChaCha20-Poly1305 under the
  vault DEK; vault without verifier, consistent `messages.db` snapshot,
  credentials, media optional off; retention default 10). Restore is manual
  (`apps/server/src/backup/archive.rs`); no backup archives stay on the server
  (the DB keeps only the encrypted OAuth refresh token, Drive settings and
  backup metadata; temp files during upload are removed). Requires
  `GOOGLE_CLIENT_ID/SECRET`, optional `GOOGLE_REDIRECT_URI`,
  and `BACKUP_TOKEN_KEY`; missing config shows `drive_not_configured`.
- **View-once media is archived on receipt**; the first view succeeds, the second
  returns `410`, and an explicit owner reveal makes it available again.
- **OpenAPI 3.1 contract** in `@ppipac/contracts` for every client.

Still needs: Google Cloud OAuth client ID/secret for Drive backups (redirect
`https://ppipac.solta.tech/api/v1/backup/drive/callback`, scopes
`openid email drive.file`; UI currently shows `drive_not_configured`); unlock
the vault with the PIN to smoke live STT and the Instagram media proxy;
device QA of 0.9.6 (M3 light/dark/system, Drive backup UI, Slack/Discord
WebView login, IG call events and native modules SMS, camera, notification
inline reply, image manipulator, share); desktop host update to 0.2.13;
provider credentials/App Review for live chat and Meta accounts; recorded
parity skips awaiting explicit OK (desktop microphone recording, OS
notification avatars Android-only, feed/reels on web/desktop, Linux desktop
clipboard share fallback — [TODO.md](TODO.md),
[docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md)); true zero-knowledge E2E,
release signing/EAS for mobile, and desktop visual QA on a real display.
Native polls are only available where the provider exposes them; elsewhere
ppipac uses local poll cards. See [docs/SECURITY.md](docs/SECURITY.md) and
[docs/FEATURE-PARITY.md](docs/FEATURE-PARITY.md) for the honest tradeoff.

## Screenshots

Screenshots below predate the M3 rework (2026-12-24) and show the previous
look; refresh pending.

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

To also start the beta chat and Meta bridges on `:3101` / `:3102`:

```sh
START_BETA_BRIDGES=1 ./scripts/dev.sh
```

The beta bridge services are not part of the root npm workspace. Install their
dependencies once with `npm ci --prefix services/bridge-chat` and
`npm ci --prefix services/bridge-meta`.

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
tests `GET /health`. Expo Go is enough for development. A signed APK is built
locally from `apps/mobile/android` with the Android SDK, currently signed with
the debug certificate; there is no IPA or EAS pipeline.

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
| Chat bridge (Telegram/Discord/Slack/Matrix) | 3101 | `127.0.0.1` (loopback only) |
| Meta bridge (Instagram/Facebook) | 3102 | `127.0.0.1` (loopback only) |
| Desktop / Mobile | — | connect to the server URL |

### First run and self-hosting

On a fresh data directory, open the web app. It asks for:

- the **public domain** people will use (for example `https://chat.example.com`),
- the **owner account** (username/password, encrypted vault, vault PIN),
- the **maximum number of users** (optional; leave empty or `0` for unlimited,
  the default).

The first account is the owner. Accounts are unlimited by default; if the owner
sets a positive limit, registration closes when the user count reaches it. The
owner can set or remove the limit and change the public domain later in the web
settings. Desktop and mobile ask for the server URL first; the first account they
create becomes the owner too.

**Complete the first-run setup before exposing a fresh instance to the internet.**
`POST /setup` is unauthenticated until the first account exists, so the first
person who reaches it becomes the owner. Run the initial setup over loopback, a
VPN, or behind a firewall, then expose the server.

`PUBLIC_URL` is the address people use. `INTERNAL_URL` is the direct address the
bridges use for `/internal/*` events and media; keep it loopback (or the Compose
service name) and never expose it through the reverse proxy. The beta chat and
Meta bridges use `BRIDGE_CHAT_URL` / `BRIDGE_META_URL` and require distinct
`BRIDGE_TOKEN_CHAT` / `BRIDGE_TOKEN_META` values (they must differ from
`BRIDGE_TOKEN`). `MAX_USERS` sets the initial optional cap (`0`, the default,
means unlimited); the owner can change or remove it at runtime.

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

ppipac encrypts data at rest, **not end-to-end**. Encrypted storage is
mandatory; your PIN derives a key locally that unwraps the data key; the server receives the data key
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
  bridge-chat/            Telegram · Discord · Slack · Matrix
  bridge-meta/            Instagram · Facebook Messenger (Meta Graph API)
packages/
  contracts/              OpenAPI 3.1 + shared TypeScript types
  client-core/            API client, reconnecting WS, vault crypto
docs/
  ARCHITECTURE.md         components, data flow, storage, key decisions
  SECURITY.md             threat model, encryption design, honest limits
  API.md                  endpoint map, WebSocket events, internal bridge API
  CLIENT-PARITY.md        per-client feature matrix (mobile/web/desktop) + backlog
  LOCAL-MESSAGING.md      server-local ppipac lobby: wire shape, limits, DM sketch
  USER-SESSIONS.md        bot vs user sign-in, Beeper-style accounts, limits
  DESIGN.md               brief for the web client
  ROADMAP.md              phases and exit criteria
scripts/
  dev.sh                  run server + bridge + web locally
  e2e.sh / e2e.mjs        end-to-end smoke test with the mock bridge
brand/                    logo, app icons, source marks, tokens, design handoff
docker-compose.yml        server + all three bridges + web (TLS external)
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

- Live Baileys pairing runs on the beta deployment, but live WhatsApp device
  acceptance of the `Android (ppipac)` label and real-device private-reply QA
  are pending; the mock bridge covers the rest of the protocol without a phone.
- The desktop GUI compiles and its core/app/ffi tests pass in 0.2.13, but it
  was not launched on a display here.
- The mobile APK is signed with the Android debug certificate, not a release
  key, and there is no IPA build. Expo Go and the web export are also verified.
- Video/audio use the system player; account deletion is not offered; message
  lists are paginated, not fully virtualized on web/desktop.
- Thumbnails are JPEG only and old media has no retroactive thumbnail; the
  server now serves size variants and `ETag`/Range conditional responses, but
  web/desktop do not opt into compact sync/size variants yet and native/raster
  PNG icon assets under `apps/mobile/assets/` still need an M3 refresh.
- The Android APK is still signed with the debug certificate; 0.9.6 /
  versionCode 66 (tag `mobile-v0.9.6-beta`, runtime 0.9.4, latest OTA
  `95ca137d-c1ec-5198-a51b-12e1532e80c5`) is the current release and
  `latest.json` serves it. Desktop 0.2.13 (`desktop-v0.2.13`) has its release
  assets published; host `jachym-desktop` is still offline pending
  `ppipac-desktop --self-update`. Cloudflare edge TTL can serve stale
  `/dl`, `/build/assets` and OTA assets until expiry. iOS has no build
  pipeline.
- Recorded parity skips pending explicit user OK: desktop microphone
  recording/countdown, OS notification avatars Android-only, feed/reels absent
  on web/desktop, and Linux desktop clipboard share fallback. See
  [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md).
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

ppipac is source-available under the **Functional Source License, Version 1.1,
Apache 2.0 Future License** (`FSL-1.1-Apache-2.0`), not OSI open source. See
[LICENSE](LICENSE). You may use, copy, modify, and redistribute it for any
Permitted Purpose (internal use, non-commercial education and research, and
professional services), but not to offer a competing product or service. Each
release converts to the Apache License 2.0 on the second anniversary of the
date it is made available. Contributions are accepted under the same license;
see [CONTRIBUTING.md](CONTRIBUTING.md).

**Exception:** `services/whatsapp-bridge` remains under
**AGPL-3.0-or-later** (`services/whatsapp-bridge/LICENSE`) because Baileys
pulls in GPL-3.0 dependencies (`@cryptography/aes`, GPL-3.0-or-later; `libsignal`
was GPL-3.0 in older 6.x releases and is MIT as of 7.0.1), which the FSL cannot
cover in a combined work. The server, web, desktop, mobile, and other bridges do
not bundle it.

Operators publishing an instance should also adapt the legal templates in
[`docs/legal/`](docs/legal/): privacy, terms, storage, FSL and self-hosting
guidance, and the generated third-party licence list. They are templates, not
legal advice.

The software comes with no warranty and the maintainer accepts no liability
for its use; see [DISCLAIMER.md](DISCLAIMER.md).
