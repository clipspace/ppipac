# ppipac project status

Last updated: 2026-12-24 early morning (after `249789e`; M3 rework, Google
Drive encrypted backups + UI copy/privacy/deep-link fixes, mobile 0.8.0 OTA
republish, desktop 0.2.0 release + docs)
Branch: `beta` at `249789e` + docs. Shipped batches and test/deploy records
live in [DONE.md](DONE.md); per-client feature parity lives in
[docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md).

## What ppipac is

A free, self-hosted Beeper-like messaging hub.

- `apps/server` — Rust (axum + SQLite) API, storage, encryption, bridge protocol,
  SMS gateway queue, directory search, notification levels, Drive backups.
- `services/whatsapp-bridge` — Baileys WhatsApp bridge.
- `services/bridge-chat` — Telegram, Discord, Slack, Matrix.
- `services/bridge-meta` — Instagram, Facebook (Graph API) + Instagram user mode.
- `apps/web` — Next.js web client.
- `apps/desktop` — pure-Rust iced desktop client (0.2.0).
- `apps/mobile` — Expo / React Native client (primary surface; Android SMS
  gateway module).
- `packages/contracts` — shared TypeScript types + OpenAPI.
- `brand/` — project logo, icons, tokens (legacy YORD/branding work paused;
  see item 5).

Sources: WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook and
SMS (server-owned, text-only Android phone gateway).
License: FSL-1.1-Apache-2.0 (WhatsApp bridge: AGPL-3.0-or-later). Public repo:
<https://github.com/clipspace/ppipac>.

## Current state — active items

1. **M3 rework live (pure Material Design 3 baseline).** Canonical spec
   [`docs/M3-DESIGN.md`](docs/M3-DESIGN.md) (`53a1326`). Mobile `a67a4c1`
   (+ root lockfile `859e3da`), web `0e77ba0` + `9cd7ffe`, desktop `106bfbd` +
   `03d7a4b`. Removed all appearance modes/palettes/YORD/wallpaper/avatar
   shapes/emoji-only backgrounds/Gen-Z prompt/appearance galleries; only
   **Color scheme** remains (`System | Light | Dark`, default `System`, Light
   fallback). Fixed M3 baseline palette; Roboto vendored on web (Apache-2.0),
   system Roboto/sans on mobile/desktop; M3 components + full motion
   tokens/transitions/ripple/state layers + reduced motion.
   - Verified: mobile 177 files / 2299 tests + `tsc`; web 28 files / 317 tests
     + build; desktop 186 tests. Audits found minor residuals: desktop has no
     ripple/focus ring/hover scale/OS reduced-motion and does not apply
     typography tracking; web has no browser E2E and drawer/thread are
     enter-only; unused direct `expo-font` dependency in
     `apps/mobile/package.json`.
   - APK 0.8.0 / versionCode 59 / runtime 0.8.0 is required for the M3 native
     config, splash and Kotlin colors (published, see item 3).
2. **Google Drive encrypted per-user backups live.** Server `7af7925`:
   `PPIPACBK` archive (gzip + streaming XChaCha20-Poly1305 under user DEK,
   header with KDF/wrapped DEK; `vault.json` without verifier, consistent
   `messages.db` `VACUUM INTO`, WA/account credentials, media optional off;
   temp 0700/0600 cleaned; manual restore in
   `apps/server/src/backup/archive.rs`). Endpoints
   `/api/v1/backup/drive/{status,connect,callback,disconnect,run,backups,settings}`;
   OAuth `drive.file`; encrypted refresh token with `BACKUP_TOKEN_KEY`; worker
   5 s mtime+digest scan, dirty debounce 60 s / max 5 min, skip locked/resume
   unlock, per-user mutex; Drive folder `ppipac-backups`, multipart/resumable
   upload, retention default 10, retries, `reconnect_required`; env
   `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI/BACKUP_TOKEN_KEY`; plain mode `403`,
   missing config `503 drive_not_configured`. No backup archives stored on the
   server (DB keeps the encrypted refresh token, Drive settings and backup
   metadata; transient temp only); each user connects their own Drive (auto on
   change + manual); restore is manual.
   - Web UI `09c6403` + translations `d928fa6`; mobile UI `55be8cb` +
     translations `2393920`. Tests: server 602 / 1 ignored; web 317 + build;
     mobile 2314.
   - Backup UI copy/privacy/deep-link fixes: `3b1309d` (accurate setup/privacy
     copy — server keeps encrypted OAuth token/email/folder/backup metadata,
     plaintext filename/header/account name visible to Google, `BACKUP_TOKEN_KEY`
     required and `GOOGLE_REDIRECT_URI` optional; web `invalid_grant` reconnect
     parity + 18 locales), `a37a494` (contracts `return_to` allowlist docs),
     `fa003a4` (mobile restores locked Drive callback deep link and clears
     one-shot callback params + copy), `249789e` (updated copy translations
     across mobile/web). These UI commits landed after the 02:19 deploy: live
     web still needs a redeploy for `3b1309d`/`249789e`, while mobile shipped
     via the OTA republish below.
   - Deploy 2026-12-24 02:19 CET
     (`/tmp/opencode/ppipac-deploy-20261224-021944/`): server + web live,
     `BACKUP_TOKEN_KEY` added to `deploy/.env` (value not recorded);
     `GOOGLE_CLIENT_ID/SECRET` still missing → Drive UI shows
     `drive_not_configured` until the user creates a Google Cloud OAuth client
     (redirect `https://ppipac.solta.tech/api/v1/backup/drive/callback`, scopes
     `openid email drive.file`).
   - Desktop Drive backup settings UI not added (skipped; 0.2.0 scope was M3;
     server endpoints are shared, tracked in CLIENT-PARITY §3).
3. **Mobile release 0.8.0 published.** Commit `342c795`, tag
   `mobile-v0.8.0-beta`, APK `ppipac-mobile-0.8.0-beta.apk` 51,632,939 B,
   SHA-256 `dbc0a885c840c57de78e3e76a88e3783a72ea7078482a5cd5240300ccd81d58f`
   (arm64-v8a, debug cert `fac61745…`), `latest.json` 0.8.0 / 59, `/dl`
   verified. OTA runtime 0.8.0 republished with the Drive UI copy/deep-link
   fixes (`fa003a4`, `249789e`) as `40d08070-6970-5840-a486-883b2ee42619`
   (10.85 MB, created 2026-12-24T02:01:11Z), superseding
   `894e4cb1-8733-5ed5-a993-f0ece54b6669`; public manifest verified; 0.7.0 /
   0.6.0 OTA untouched. Users on 0.7.0/58 must install APK 59
   manually (Play Protect bypass needed due SMS permissions), then Wi-Fi OTA.
4. **Desktop M3 release 0.2.0 published — host update pending.** Commit
   `f12f9df`, tag `desktop-v0.2.0`, GitHub release published
   2026-12-24T01:40:53Z with 5 platform archives (Linux aarch64/x86_64, macOS
   arm64/x86_64, Windows x86_64) plus `.sha256` sidecars (10 files total;
   built by `.github/workflows/desktop-release.yml`). Includes M3 rework
   `106bfbd` + `03d7a4b`; tests core/app/ffi 186. Tailscale host
   `jachym-desktop` offline: run `ppipac-desktop --self-update` when online.
5. **Remaining user actions / ops.**
   - Unlock vault with PIN and re-add/verify Instagram; verify IG call events
     on the next real call; verify Slack/Discord WebView logins live.
   - Provide Google OAuth client ID/secret (redirect + scopes in item 2).
   - Device QA: M3 light/dark/system, Drive backup UI, Slack/Discord login, IG
     call events, plus earlier native modules (SMS gateway import/send/
     receive, camera, notification inline reply, image manipulator) on 0.8.0.
   - Desktop host update to 0.2.0.
   - Resend mail channel is broken (Resend 550, `bot.solta.tech` unverified);
     needs domain verification or a new key/channel. Watchdog tolerates it.
   - **YORD logo decision obsolete/paused:** M3 replaced branding/appearance;
     drop the YORD concepts (`docs/branding/yord` untracked) unless the user
     wants a new M3 app icon. Native/raster PNG icon assets under
     `apps/mobile/assets/` still predate M3 (native XML/splash colors were
     synced); regenerate with `scripts/sync-android-icons.mjs` if a new icon
     lands.
   - Release keystore (debug signing caveat remains); release signing/EAS.
   - Cleanup: remove unused direct `expo-font` dependency from
     `apps/mobile/package.json`; fix desktop M3 residuals (ripple, focus ring,
     hover scale, OS reduced-motion, typography tracking) and web browser E2E /
     drawer-thread entrance motion.
6. **Remaining web/desktop parity gaps** (see CLIENT-PARITY §3): desktop lacks
   avatars, inline Instagram carousel viewer, partial group "Seen by" names,
   data-saver/sync params and Drive backup UI; web lacks partial "Seen by"
   names, data-saver/sync params and IG carousel, and has no browser E2E.
   Mobile-only feeds/camera/native SMS/inline reply remain intentionally
   skipped.
7. **Known limits / follow-ups.**
   - Saved failed rows without `client_id` are not retryable; needs server
     message-id retry/backfill or `remote_id`/`has_remote_id` exposure.
   - Old duplicate rows with different `remote_id`s are not hidden.
   - Bridge `client_id` dedupe is in-memory only (WhatsApp bridge); chat/meta
     bridges currently ignore `client_id`.
   - Instagram Stories don't call the IG seen API (local seen only).
   - Error row "Sent an attachment" existing won't self-heal.
   - Raw Instagram cookie import: a lone pasted `sessionid` cookie is still not
     supported; the in-app browser sign-in imports `ds_user_id` + `sessionid`.
   - WhatsApp LID-only DM sends: private reply prefers PN; a chat with only a
     LID may fail to send.
   - Local room media limits: albums/multiple attachments and voice/stickers
     are unsupported in local rooms; local view-once unsupported; lobby
     text-only.
   - Provider "open DM" APIs for other bridges: `private_reply` stays
     WhatsApp-only until Telegram/Discord/Slack/Matrix/Instagram expose a safe
     provider-specific route.
   - Direct Discord password re-login: re-logging in an existing dead Discord
     account with a password without deleting it first is not wired through
     the API.
   - Clippy baseline: 177 pre-existing lints remain (check for new lints each
     batch).
   - iOS/TestFlight blocked (no macOS/signing pipeline).
   - Full WhatsApp protocol calls (`baileys-voip`): quick fallback (Call
     deep-link + call rows/notifications) shipped; real protocol calls await
     the user's decision.
   - Review the "fix soon" items in `docs/REVIEW-3-VERDICT.md`.
   - Optional view-once archive setting/UI note (`archive.keep_view_once`
     defaults `true`).
   - Old APK ≤49 passkey spinner: WebAuthn `FOR_APP` patch needed impossible
     Instagram `assetlinks`; APK 57+ (including 59) removed it. On 5G auto Wi-Fi update
     checks are skipped — use Settings → This device → Check for updates or
     `/dl`. If APK 59 still spins, collect device logs.

### Skipped platforms recorded (same-batch rule)

- Notification inline reply, custom in-app camera, SMS gateway pairing/import
  and experimental feed / TikTok chats are mobile-only by design (native/phone
  surfaces); web push notification actions are n/a. Rationale is in
  [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) §2. Server APIs for SMS and
  feed actions are shared so web/desktop can adopt them later.
- Reaction/like animation polish is mobile-only visual polish, not chat
  semantics.
- Desktop Google Drive backup settings UI is skipped in 0.2.0 (M3 release
  scope; server endpoints shared) — tracked in CLIENT-PARITY §3.
- Do not mark a batch done without updating TODO.md, DONE.md and
  docs/CLIENT-PARITY.md together.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; API serves the same folder at
  `/downloads/*` (`DOWNLOAD_DIR`), `/dl` redirects to
  `/downloads/ppipac-mobile-latest.apk`. Mobile release 0.8.0 (commit
  `342c795`, versionCode 59, runtime 0.8.0) published: public `latest.json`
  serves 0.8.0 / 59, `/dl` verified, GitHub release `mobile-v0.8.0-beta`.
  OTA runtime 0.8.0 republished with Drive UI copy/deep-link fixes
  (`fa003a4`, `249789e`) as `40d08070-6970-5840-a486-883b2ee42619`
  (10.85 MB, created 2026-12-24T02:01:11Z), superseding
  `894e4cb1-8733-5ed5-a993-f0ece54b6669`; public manifest verified; 0.7.0 /
  0.6.0 OTA untouched. Caddy `/downloads/*` sends no-store for
  `latest.json`, no-cache for OTA manifests (APK ~4 h cache). Devices on
  0.7.0/58 need manual APK 59 install (Play Protect bypass for SMS permissions)
  then Wi-Fi OTA. Full stack last deployed 2026-12-24 02:19 CET (backup
  `/tmp/opencode/ppipac-deploy-20261224-021944/`): server + web with Drive
  backups; `BACKUP_TOKEN_KEY` added to `deploy/.env`; vault locked pending
  PIN unlock; `GOOGLE_CLIENT_ID/SECRET` missing (Drive UI
  `drive_not_configured`).
- Desktop releases: version 0.2.0 (`f12f9df`, tag `desktop-v0.2.0`, GitHub
  release published 2026-12-24T01:40:53Z, 5 platform archives + `.sha256`
  sidecars = 10 assets); 0.1.4 was `71a0032`. Install once
  with `curl -fsSL https://ppipac.solta.tech/i | sh` (macOS + Linux) or
  `irm https://ppipac.solta.tech/i.ps1 | iex` (Windows PowerShell); the app
  updates itself from GitHub when its binary lives in a writable directory.
  Not in `/downloads`; workflow refuses to publish when `apps/desktop/Cargo.toml`
  does not match the pushed tag. Host `jachym-desktop` offline pending 0.2.0
  self-update: run `ppipac-desktop --self-update` when online.
- `deploy/run.sh` builds/starts release server binary; matching systemd units in
  `deploy/systemd/ppipac-stack.sh`.
- `deploy/.env` is mode `0600`; never commit it. Drive backup env:
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
  `BACKUP_TOKEN_KEY` (32-byte base64 key; value never recorded in docs).
- Health watchdog (`0b36efc`): `scripts/ppipac-watchdog.mjs` +
  `deploy/systemd/ppipac-watchdog.{service,timer}` every 30 s; alerts via
  ntfy + mail + ppipac inbox DM with 6 h dedup and recovery; mail currently
  fails (Resend 550, domain unverified); details in `docs/DEPLOYMENT.md` §9.
- Clip pal coder mode (`scripts/clip-pal-agent.mjs` +
  `scripts/clip-pal-coder.mjs`): a non-greeting/question DM to clip pal runs
  one non-interactive `opencode run --standalone --agent general --auto
  --archived` job in this repo on `beta`, commits/pushes, replies with summary
  and commit hash. `CLIP_PAL_CODER=0` disables it;
  `CLIP_PAL_CODER_TIMEOUT_MS` defaults to 20 min. One job at a time;
  releases/APK/OTA are never shipped by it.
- Mobile build/update reminders: bump `runtimeVersion` together with
  `versionCode` when native code changes; run `node scripts/preflight-release.mjs`
  before every mobile release; OTA publisher requires matching manifest
  `extra.expoClient` scheme/package ids (`749e761`) and validates exported
  routes (`511376d`).

## Useful docs

- `docs/M3-DESIGN.md` — canonical Material Design 3 visual system (all clients).
- `docs/CLIENT-PARITY.md` — per-client feature matrix (mobile/web/desktop) +
  skipped-platform rationale and parity backlog.
- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events (includes Drive backups).
- `docs/DEPLOYMENT.md` — production stack, releases, health watchdog.
- `docs/FEATURE-PARITY.md` — Beeper/source comparison and bridge limits.
- `docs/PARITY.md` — visual per-surface parity matrix + screenshot queue.
- `docs/CHAT-PARITY.md` — WhatsApp chat parity research and current gaps.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `brand/INTEGRATION.md` — per-platform brand handoff (legacy; M3 is the
  client visual system).
