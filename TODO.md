# ppipac project status

Last updated: 2026-12-23
Branch: `beta` at `a2a4670` (Dec 21–23 batch `511376d..a2a4670`, 108 commits
since the last published OTA). Shipped batches and test/deploy records live in
[DONE.md](DONE.md); per-client feature parity lives in
[docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md).

## What ppipac is

A free, self-hosted Beeper-like messaging hub.

- `apps/server` — Rust (axum + SQLite) API, storage, encryption, bridge protocol,
  SMS gateway queue, directory search, notification levels.
- `services/whatsapp-bridge` — Baileys WhatsApp bridge.
- `services/bridge-chat` — Telegram, Discord, Slack, Matrix.
- `services/bridge-meta` — Instagram, Facebook (Graph API) + Instagram user mode.
- `apps/web` — Next.js web client.
- `apps/desktop` — pure-Rust iced desktop client (0.1.3).
- `apps/mobile` — Expo / React Native client (primary surface; Android SMS
  gateway module).
- `packages/contracts` — shared TypeScript types + OpenAPI.
- `brand/` — canonical logo, icons, tokens and design handoff.

Sources: WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook and
SMS (server-owned, text-only Android phone gateway).
License: FSL-1.1-Apache-2.0 (WhatsApp bridge: AGPL-3.0-or-later). Public repo:
<https://github.com/clipspace/ppipac>.

## Current state — active items

1. **Release the Dec 21–23 mobile batch (APK + OTA).** The release bump
   `3f91812` sets `apps/mobile/app.json` to 0.7.0 / versionCode 58 / runtime
   0.7.0 (needed for new native modules `modules/sms`,
   `modules/notification-reply`, `expo-camera`, `expo-image-manipulator`).
   As of this documentation update, APK build/publish + OTA publication and
   public `latest.json` (still 0.6.28 / 57) are pending; newest published OTA
   remains `96326b8b` (2026-12-21). Run
   `node scripts/preflight-release.mjs`, build/sign and publish APK 58, publish
   the OTA for runtime 0.7.0, verify local + public manifests/assets and record
   hashes in DONE.md. New APK required before SMS/camera/inline-reply work on a
   device.
2. **Record/complete the stack deploy for the Dec 21–23 batch.** No deploy
   entry exists in these docs after the 2026-12-21 OTA. Rebuild/restart server,
   WhatsApp/chat/Meta bridges, web, contracts and client-core from the batch
   with backups, then record hashes, migrations and health checks in DONE.md.
3. **Web + desktop parity batch** for the recent mobile-first chat work. Order
   in [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) §3: per-chat notification
   levels, unified New chat, `@all` picker, Instagram caption grouping / safe
   send-error copy / post carousel, custom emoji palette UI, Instagram native
   poll voting gate, partial group Seen-by, data-saver sync params, desktop
   profile photos.
4. **Resend mail channel is broken.** Watchdog test notify got ntfy/inbox `ok`
   and mail `err` (Resend 550: API key domain not verified). Needs Jáchym to
   verify `bot.solta.tech` or issue a new key (or swap channel); watchdog
   tolerates the failure.
5. **Native PNG icon/splash assets.** `3603396` synced native YORD canvas colors
   for the Android splash/icon configuration, but the raster PNG assets under
   `apps/mobile/assets/` are still the old palette; regenerate and re-run
   `scripts/sync-android-icons.mjs` with the next APK.
6. **Device-only checks for the Dec 21–23 batch.** SMS gateway setup/import/
   new SMS/send/receive (needs new APK), custom camera photo/video/permissions,
   notification inline reply (token/confirmation/empty action), per-chat mute
   propagation and hints, unified New chat across sources, Instagram caption
   grouping/send-error copy/JPEG conversion/poll gating/carousel viewer/group
   avatars, YORD default + native splash, experimental feed likes/send/gestures/
   save-to-phone/TikTok WebView fallback, data-saver/auto-download/cache GC,
   group all-read/partial Seen-by and view-once fixes. Also still device-only:
   earlier notification service layouts, clipboard paste, contact mentions,
   share intent, Instagram WebView login, gallery pick/save, Wi-Fi-only updates,
   pinch/zoom/swipe, upload progress, leave group, admin sheet, Discord captcha,
   send-later, poll "sent a poll" notification and the first real clip pal coder
   job from a phone DM.
7. **Raw Instagram cookie import.** A lone pasted `sessionid` cookie is still
   not supported; the in-app browser sign-in imports the `ds_user_id` +
   `sessionid` web session and derives the `IGT:2` authorization header.
8. **WhatsApp LID-only DM sends.** Private reply prefers the PN; a chat that
   only exposes a LID may fail to send, documented as a limitation.
9. **Local room media limits.** Albums/multiple attachments and voice/stickers
   are unsupported in local rooms; local view-once is unsupported; the lobby
   stays text-only.
10. **Provider "open DM" APIs for other bridges.** Directory/direct-start
    endpoints now cover WhatsApp/meta/chat bridges, but `private_reply` stays
    WhatsApp-only until Telegram, Discord, Slack, Matrix and Instagram expose a
    safe provider-specific open-DM route.
11. **Direct Discord password re-login.** Re-logging in an existing dead Discord
    account with a password without deleting it first is not wired through the
    API.
12. **Clippy baseline.** 177 pre-existing clippy lints remain (baseline from
    0.6.28; check for new lints each batch).
13. **iOS/TestFlight blocked.** No macOS/signing pipeline; desktop-app crate
    tests are skipped here because of disk space.
14. **Full WhatsApp protocol calls (`baileys-voip`).** The quick fallback
    (Call button deep-link + call rows/notifications) is shipped; real protocol
    calls remain a future option awaiting Jáchym's decision.
15. **Review the "fix soon" items** in `docs/REVIEW-3-VERDICT.md` (#2, #4 and
    the rest of the list).

### Skipped platforms recorded (same-batch rule)

- Notification inline reply, custom in-app camera, SMS gateway pairing/import
  and experimental feed / TikTok chats are mobile-only by design (native/phone
  surfaces); rationale is in [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md)
  §2. Server APIs for SMS and feed actions are shared so web/desktop can adopt
  them later.
- Reaction/like animation polish is mobile-only visual polish, not chat
  semantics.
- All other recent chat-facing changes have web/desktop parity backlog items
  listed in CLIENT-PARITY §3; do not mark a batch done without updating
  TODO.md, DONE.md and docs/CLIENT-PARITY.md together.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): the hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; the API serves the same
  folder at `/downloads/*` (`DOWNLOAD_DIR`), so self-update does not depend on
  Caddy. `/dl` redirects to `/downloads/ppipac-mobile-latest.apk`. Release bump
  `3f91812` prepares 0.7.0 / APK 58 / runtime 0.7.0, but as of this update
  public `latest.json` still serves 0.6.28 / APK 57 and the newest published
  OTA is `96326b8b` (runtime 0.6.0, 2026-12-21 07:42); APK/OTA publication for
  0.7.0 is pending.
- Desktop releases: version 0.1.3 (`53396bf`); `desktop-v0.1.1` was the first
  tag built entirely by `.github/workflows/desktop-release.yml`
  (linux-x86_64 glibc 2.35, linux-aarch64, macOS arm64/x86_64,
  windows-x86_64, each with `.sha256`). `desktop-v0.1.0` still carries only the
  locally built linux-x86_64 (glibc 2.39). Install once with
  `curl -fsSL https://ppipac.solta.tech/i | sh` (macOS + Linux) or
  `irm https://ppipac.solta.tech/i.ps1 | iex` (Windows PowerShell); the app
  updates itself from GitHub when its binary lives in a writable directory. The
  desktop app is not in the `/downloads` self-update flow. The workflow refuses
  to publish when `apps/desktop/Cargo.toml` does not match the pushed tag.
- `deploy/run.sh` builds and starts the release server binary
  (`target/release/ppipac-server`), matching `deploy/systemd/ppipac-stack.sh`.
- `deploy/.env` is mode `0600`; never commit it.
- Health watchdog (`0b36efc`): `scripts/ppipac-watchdog.mjs` +
  `deploy/systemd/ppipac-watchdog.{service,timer}` every 30 s; alerts via
  ntfy + mail + ppipac inbox DM with 6 h dedup and recovery; mail currently
  fails (Resend 550, domain unverified); details in `docs/DEPLOYMENT.md` §9.
- Clip pal coder mode (`scripts/clip-pal-agent.mjs` + `scripts/clip-pal-coder.mjs`):
  a DM to clip pal that is not a greeting/question runs one non-interactive
  `opencode run --standalone --agent general --auto --archived` job in this
  repo on `beta`, commits/pushes, and replies with the summary and commit hash.
  `CLIP_PAL_CODER=0` disables it; `CLIP_PAL_CODER_TIMEOUT_MS` defaults to
  20 min. One job at a time; releases/APK/OTA are never shipped by it.
- Clip pal Gen Z voice: the mobile Gen Z toggle (`lib/gen-z.ts`) also syncs
  `messaging.gen_z_mode` to `/api/v1/preferences`; the worker reads the
  recipient's row from `data/server.db` on every message and appends the Gen Z
  tone block to the chat system prompt and coder summary when it is `true`.
  Off (or missing) keeps the normal tone; facts, paths, hashes and errors stay
  exact.
- Mobile build/update reminders: bump `runtimeVersion` together with
  `versionCode` when native code changes; run
  `node scripts/preflight-release.mjs` before every mobile release; OTA
  publisher requires matching manifest `extra.expoClient` scheme/package ids
  (`749e761`) and validates exported routes (`511376d`).

## Useful docs

- `docs/CLIENT-PARITY.md` — per-client feature matrix (mobile/web/desktop) +
  skipped-platform rationale and parity backlog.
- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events.
- `docs/DEPLOYMENT.md` — production stack, releases, health watchdog.
- `docs/FEATURE-PARITY.md` — Beeper/source comparison and bridge limits.
- `docs/PARITY.md` — visual per-surface parity matrix + screenshot queue.
- `docs/CHAT-PARITY.md` — WhatsApp chat parity research and current gaps.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `docs/DESIGN-LANGUAGE.md` — visual system.
- `brand/INTEGRATION.md` — per-platform brand handoff.
