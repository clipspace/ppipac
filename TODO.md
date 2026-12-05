# ppipac project status

Last updated: 2026-12-05
Branch: `beta` (pushed; deploy verification in progress)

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
  - Account start requests carry the owner `user_id`, and inbound account
    events resolve the owner from the authenticated `account_id` instead of
    trusting the envelope id. Older bridges that echoed the account id can no
    longer lose every event with `404 unknown user`.
  - Chat/Meta bridges now use `/internal/accounts/:id/media`, so inbound and
    outbound attachments work with their scoped token groups instead of
    failing with `403` on the WhatsApp-only user routes.
  - Deleting an account deletes its chats and messages locally; a locked vault
    aborts the request before anything is removed.
  - Connection events and start/status responses persist bridge-reported
    `capabilities`, `display_name` and `remote_account_id`, so narrower real
    capabilities (for example Meta without mentions) replace the static matrix.
  - Saved messages: `GET /messages/starred` with exact paging, star toggle,
    and Saved views in web (`/app/saved`), mobile and desktop.
  - The Android client checks `<server>/downloads/latest.json` at launch and on
    foreground, then downloads a newer APK and opens the installer by itself
    (progress sheet, cancel, retry). The manifest parser/selector is pure and
    unit-tested; Expo Go and web skip the check.
  - Follow-up review scored 8.5/10; its one must-fix (a saved page of exactly
    200 items reported `has_more: false`) is fixed and covered by
    `saved_messages_have_more_at_the_maximum_page_size`. The chat bridge now
    also rejects `user_id: null`, and mobile leaves a deleted open chat.
  - `/search` is no longer owner-only: every authenticated user searches their
    own storage (tested with two users), and the decrypt scan pages up to 5,000
    rows instead of only the newest page.
  - Second review (7.5/10) fixes: account deletion now also removes media
    rows/files and broadcasts `chat.deleted`; destructive dialogs tell the
    truth; the Meta bridge rejects a missing `user_id`; saved lists page
    exactly (`has_more` is not a guess); a custom account name survives
    reconnect; `/search` works for every role.
  - **Global search v2**: per-user in-memory SQLite FTS5 trigram index built on
    unlock and dropped on lock/shutdown, incremental updates on send/ingest/
    edit/delete/star, ranking (exact → count → recency), snippets, filters
    (`source`, `account_id`, `chat_id`, `kind`, `has_media`, `starred`,
    `is_group`, `since`, `until`, `offset`, `include_deleted`), and a
    `GET /messages/{id}/context` endpoint. Web gets a Cmd/Ctrl+K command
    palette, mobile a search screen; both jump to and highlight the message.
    `SEARCH_INDEX_MAX_MESSAGES` (default 200k); decrypt scan fallback.
  - **Snooze, send later, reminders**: encrypted `scheduled_messages` and
    `reminders`, idempotency keys, background scheduler with stale recovery,
    locked-vault parking/retry, composer presets + custom picker, snoozed inbox
    filter and "Later" panel on web, scheduled/reminders screens and message
    snooze/remind on mobile. `reminder.due` and `scheduled.updated` WS events.
  - **Rules engine**: ordered rules with linear (no-regex) conditions, actions
    `add_label`/`remove_label`/`archive`/`mute`/`pin`/`star`/`mark_read`/
    `forward`/signed `webhook`/`supersede`, at-most-once `(rule_id,
    message_id)` runs, HMAC-SHA256 webhooks, dry-run preview, retry queue, and
    loop prevention via `raw_metadata.rule_origin`. Web and mobile rule
    editors.
  - **Self-update downloads served by the API**: `/downloads/latest.json` and
    streamed `/downloads/{file}.apk` from `DOWNLOAD_DIR`, so the Android
    updater works on LAN, Tailscale, tunnel or the public domain.
  - Server tests: 146 passed (reactions, thread filters, poll, auth, token
    groups, connection ids, owner derivation, account media, account delete,
    media cleanup, locked-vault delete, capability persistence, name
    preservation, cross-user spoofing, legacy WhatsApp events, saved messages,
    saved max-page boundary, search paging, search index/snippets/context,
    scheduling, snooze, reminders, rules CRUD/preview/runs, downloads,
    webhook URL privacy, scheduled requeue/failure, scan-search paging).
- `services/bridge-chat`: Telegram/Discord/Slack/Matrix, 82 tests.
- `services/bridge-meta`: Instagram/Facebook, 47 tests.
- WhatsApp bridge beta work: polls, voice notes, view-once, reactions,
  account-scoped routes, 57 tests.
- Web beta UI: multi-source inbox, sources/accounts, polls, capability gating,
  reactions and a Saved view.
- Desktop beta: multi-source iced client with a Saved view and server-backed
  star toggling; `cargo check`/`cargo test` green.
- Mobile beta: multi-source inbox, accounts, polls, threads, voice notes,
  source rail, Saved screen, global search and scheduled/reminder screens;
  typecheck and 37 tests green.
- Brand system: logo, app icons, source tags, UI marks, tokens,
  `docs/DESIGN-LANGUAGE.md`, `brand/INTEGRATION.md`.
- Deployment wiring: compose includes all three bridges; `deploy/run.sh`,
  `scripts/dev.sh`, env examples updated.
- OpenAPI + `docs/API.md` beta multi-source routes and WS events.

### Verification log (2026-12-05, 0.3.0)

| Area | Command | Result |
| --- | --- | --- |
| Server | `cargo test -p ppipac-server` | 146 passed |
| Desktop | `cargo test --workspace` | green (app 10 + core 57 + api_mock 15) |
| Chat bridge | `npm test` | 82 passed |
| Meta bridge | `npm test` | 47 passed |
| Compose | `docker compose --env-file deploy/.env config` | valid |
| Web | `npm run typecheck`, `npm test`, `npm run build` | 83 tests + build green |
| Mobile | `npm run typecheck`, `npm test` | 40 tests green |
| WhatsApp bridge | `npm run build`, `npm test` | 57 passed |
| Contracts | `npm run build` + Redocly lint | valid, 8 warnings (pre-existing) |

### Deployed (2026-12-05)

- Independent beta review (7.5/10) completed; all must-fix findings fixed:
  mobile reaction route, thread reply `reply_to`, thread counts, OpenAPI
  `409`/emoji limits, mock reaction events, empty-emoji reaction removal,
  scoped bridge tokens, `remote_account_id` preservation, Poll.id UUID
  mapping, native-poll voting UI gating. Second review found and we fixed:
  account-event owner resolution (C1), account-scoped media (C2), account
  deletion stranding chats (H1), and ignored bridge capabilities (H2); then the
  follow-up review items M1/M2/S1-S4.
- This batch is committed and pushed to `beta` (`79bfc7d`, `2b46c0c`).
- Deployed with `deploy/run.sh`: server, WhatsApp bridge, chat bridge, Meta
  bridge and web all report healthy; `https://ppipac.solta.tech/api/v1/health`
  is `200` and `/api/v1/messages/starred` answers `401` without a session
  (route present) over IPv6.
- Bridge-event migration now recovers from a partial run instead of refusing
  to start.
- Mobile **0.3.1** (versionCode 7) built and published at
  `/downloads/ppipac-mobile-0.3.1-beta.apk`
  (`sha256 3479b850…aff2`) and on GitHub release `mobile-v0.3.1-beta`; this is
  the critic-fix build (hash verification, confirmations, reminder re-arm).
- Mobile **0.3.0** (versionCode 6) built and published at
  `/downloads/ppipac-mobile-0.3.0-beta.apk`
  (`sha256 1f698ca1…5803`) and on GitHub release `mobile-v0.3.0-beta`.
  `latest.json` now uses the relative `apk_url`
  `/downloads/ppipac-mobile-0.3.0-beta.apk`, and the client resolves it
  against the server it fetched the manifest from, so updates work on LAN,
  Tailscale, a tunnel or the domain.
- 0.3.0 deploy verified over IPv6: `/api/v1/health` 200, manifest and
  114 MB APK 200 from the API/Caddy, `/search`, `/rules`, `/scheduled` and
  `/reminders` 401 without a session (routes present). Test matrix: server
  146, web 83, mobile 40, chat 82, Meta 47, WhatsApp 57, desktop 10/57/15.
- Independent critic review of the merged features scored 6.5/10 and found
  real defects; all must-fix items are fixed:
  - a stranded scheduler row is now requeued after transient errors (max 5
    attempts) and stale `sending` rows are reclaimed every tick, not only at
    spawn; run history keeps earlier applied actions across retries;
  - scheduled sends and rule forwards/star now update the search index
    incrementally instead of waiting for a rebuild; a build replays mutations
    that land while it runs;
  - the version test no longer hardcodes `0.1.0` and the server crate reports
    `0.3.1`;
  - webhook targets reject loopback/private/link-local/single-label hosts
    (production builds) and redirects are not followed; only failed rule
    actions are retried, so a webhook retry cannot duplicate a forward;
  - mobile verifies the manifest `sha256` before opening the installer;
  - scan search applies `offset` to matches, not raw rows; index `has_more` is
    computed after filtering stale entries;
  - moving/reopening a reminder clears `fired_at`; clients show missed entries;
    account deletion purges its scheduled rows/reminders and drops the user
    search index;
  - cancel/delete actions for schedules and reminders ask for confirmation on
    web and mobile; the bogus `409` on snooze and the unimplemented
    `Accept-Ranges` header are gone.
- Rollout order: deploy the server before the bridges. The new server accepts
  bridges without `user_id` for account events (it resolves the owner from the
  account), while a new bridge talking to an old server fails account starts.
- Known deploy nit: `/dl` still redirects to the 0.1.1 APK. The live Caddyfile
  is root-owned; update that one redirect when sudo is available (or repoint
  it to `/downloads/ppipac-mobile-latest.apk`).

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

1. Repoint `/dl` at the latest APK (needs the root Caddyfile) and keep
   `latest.json` current on every mobile release.
2. Continue the improvement sweep (see `docs/FEATURE-IDEAS.md`).
3. Resolve public IPv4 for `ppipac.solta.tech` (ISP public IPv4/port
   forwarding or a Cloudflare named tunnel). CGNAT blocks external IPv4;
   IPv6 works today.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel: `https://district-postings-peripheral-mailing.trycloudflare.com`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; the API serves the same
  folder at `/downloads/*` (`DOWNLOAD_DIR`), so self-update does not depend on
  Caddy. `/dl` still serves APK 0.1.1 until the root Caddyfile is updated.
- `deploy/.env` is mode `0600`; never commit it.

## Useful docs

- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events.
- `docs/FEATURE-PARITY.md` — Beeper comparison.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `docs/DESIGN-LANGUAGE.md` — visual system.
- `brand/INTEGRATION.md` — per-platform brand handoff.
