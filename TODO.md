# ppipac project status

Last updated: 2026-12-05
Branch: `beta` (local commits ahead of `origin/beta`)

## What ppipac is

A free, self-hosted Beeper-like messaging hub.

- `apps/server` — Rust (axum + SQLite) API, storage, encryption, bridge protocol.
- `services/whatsapp-bridge` — Baileys WhatsApp bridge.
- `services/bridge-chat` — Telegram, Discord, Slack, Matrix.
- `services/bridge-meta` — Instagram, Facebook (Graph API).
- `apps/web` — Next.js web client.
- `apps/desktop` — pure-Rust iced desktop client.
- `apps/mobile` — Expo / React Native client.
- `packages/contracts` — shared TypeScript types + OpenAPI.
- `brand/` — canonical logo, icons, tokens and design handoff.

License: AGPL-3.0. Public repo: <https://github.com/OckoTajny/ppipac>.

## Current state

### Done and verified

- Main WhatsApp MVP: server, bridge, web, desktop, mobile, encryption at rest,
  deleted-message archive, view-once media, E2E tests.
- First-run setup, owner role, `max_users`, public/internal URL split.
- Beta multi-source server foundation:
  - `/sources`, `/accounts` CRUD, start/stop/logout.
  - Account-scoped bridge auth (`BRIDGE_TOKEN`, `BRIDGE_TOKEN_CHAT`,
    `BRIDGE_TOKEN_META`), deduplicated events, scoped remote ids.
  - Capability enforcement, polls (native + local), votes, close.
  - Account-scoped internal media upload/download.
  - Scoped bridge tokens are now mandatory and distinct; a chat/Meta token can
    no longer resolve to the WhatsApp group. Account `connection` events keep
    `remote_account_id` instead of clearing it on status-only updates.
  - Chat/Meta poll ids are mapped to stable UUIDs so the server accepts them.
  - Server tests: 93 passed (reactions, thread filters, poll, auth, token
    groups, connection ids).
- `services/bridge-chat`: Telegram/Discord/Slack/Matrix, 77 tests.
- `services/bridge-meta`: Instagram/Facebook, 45 tests.
- WhatsApp bridge beta work: polls, voice notes, view-once, reactions,
  account-scoped routes, 57 tests.
- Web beta UI: multi-source inbox, sources/accounts, polls, capability gating.
- Desktop beta: multi-source iced client; `cargo check`/`cargo test` green.
- Mobile beta: multi-source inbox, accounts, polls, threads, voice notes,
  source rail; typecheck and 26 tests green.
- Brand system: logo, app icons, source tags, UI marks, tokens,
  `docs/DESIGN-LANGUAGE.md`, `brand/INTEGRATION.md`.
- Deployment wiring: compose includes all three bridges; `deploy/run.sh`,
  `scripts/dev.sh`, env examples updated.
- OpenAPI + `docs/API.md` beta multi-source routes and WS events.

### Verification log (2026-12-05)

| Area | Command | Result |
| --- | --- | --- |
| Server | `cargo test -p ppipac-server` | 93 passed |
| Desktop | `cargo test --workspace` | green (app 8 + core 57 + api_mock 14) |
| Chat bridge | `npm test` | 77 passed |
| Meta bridge | `npm test` | 45 passed |
| Compose | `docker compose --env-file deploy/.env config` | valid |
| Web | `npm run typecheck`, `npm test`, `npm run build` | 77 tests + build green |
| Mobile | `npm run typecheck`, `npm test` | 26 tests green |
| WhatsApp bridge | `npm run build`, `npm test` | 57 passed |

### In progress

- Independent beta review completed; all must-fix findings fixed:
  mobile reaction route, thread reply `reply_to`, thread counts, OpenAPI
  `409`/emoji limits, mock reaction events, empty-emoji reaction removal,
  scoped bridge tokens, `remote_account_id` preservation, Poll.id UUID
  mapping, native-poll voting UI gating.
- Commit the verified beta work in logical chunks.
- Push `beta` to origin.
- Build a beta APK and update `/downloads` + `latest.json`.

### Known gaps

- No thread-history convenience endpoint (`GET /messages/{id}/thread`); clients
  use `GET /chats/{id}/messages?thread_id=...`.
- No bridge implements thread creation. Clients only offer "Open thread" on
  messages that already carry a network `thread_id`; starting a new thread from
  a parent message is not supported yet.
- Slack/Matrix thread parents may not carry `thread_id` on the parent message,
  so the thread can only be opened from a reply.
- Native poll voting by bots is unavailable; local polls cover the gap.
- Instagram/Facebook native DM/story polls unavailable via official API.
- WhatsApp calls unsupported by Baileys; call-log events only.
- Desktop GUI compiled but not visually tested (headless host).
- Native mobile APK builds need a local Android SDK/EAS; current APK is
  debug-signed.
- Plain-storage users cannot create bridge accounts (`plain_mode_unsupported`);
  this is intentional until credential storage is designed for plain mode.

## Next steps

1. Commit the security + poll-id fixes.
2. Run full verification:
   - `cargo test -p ppipac-server`
   - `cargo check --workspace && cargo test --workspace` in `apps/desktop`
   - `npm run typecheck && npm test && npm run build` in `apps/web`
   - `npm run typecheck && npm test` in `apps/mobile`
   - `npm run build && npm test` in `services/whatsapp-bridge`
   - `npm test` in `services/bridge-chat` and `services/bridge-meta`
   - `docker compose --env-file deploy/.env config`
3. Push `beta`.
4. Build a 0.2.x beta APK with the debug key; copy it to
   `/home/jachym/web/site/downloads`; update `latest.json` and the `/dl`
   redirect; verify the self-update manifest URL.
5. Restart the stack with `deploy/run.sh`; verify server, WhatsApp, chat, Meta,
   web and the Cloudflare quick tunnel.
6. Update this file and `docs/FEATURE-PARITY.md` after deployment.
7. Continue the improvement sweep (see `docs/FEATURE-IDEAS.md`).
10. Resolve public IPv4 for `ppipac.solta.tech` (ISP public IPv4/port forwarding
    or a Cloudflare named tunnel). CGNAT currently blocks external IPv4.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel: `https://district-postings-peripheral-mailing.trycloudflare.com`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; `/dl` serves APK 0.1.1
  (`versionCode` 2, debug-signed).
- `deploy/.env` is mode `0600`; never commit it.

## Useful docs

- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events.
- `docs/FEATURE-PARITY.md` — Beeper comparison.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `docs/DESIGN-LANGUAGE.md` — visual system.
- `brand/INTEGRATION.md` — per-platform brand handoff.
