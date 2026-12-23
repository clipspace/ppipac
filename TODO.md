# ppipac project status

Last updated: 2026-12-23 late evening (final docs after `7e06388`; commits
`4b34026..7e06388` + docs)
Branch: `beta` at `7e06388` + docs (after Dec 21–23 batch `511376d..a2a4670`,
release `3f91812`, mobile smoothness `a313403`/`4c257db`, web/desktop parity
`7570c3c..e802068` + `71a0032`, IG session persistence `e9ae751..b654ed6`,
evening flying heart + Reels pager + 16:55 deploy `8b30d7d`, late-evening
Slack/Discord WebView login, Instagram Stories, Reels overlay scrubber/retry UX
+ 21:31 full-stack deploy).
Shipped batches and test/deploy records live in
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
- `apps/desktop` — pure-Rust iced desktop client (0.1.4).
- `apps/mobile` — Expo / React Native client (primary surface; Android SMS
  gateway module).
- `packages/contracts` — shared TypeScript types + OpenAPI.
- `brand/` — canonical logo, icons, tokens and design handoff.

Sources: WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook and
SMS (server-owned, text-only Android phone gateway).
License: FSL-1.1-Apache-2.0 (WhatsApp bridge: AGPL-3.0-or-later). Public repo:
<https://github.com/clipspace/ppipac>.

## Current state — active items

1. **Final late-evening state (2026-12-23 late evening, after `7e06388`).**
   - **Full-stack deploy 21:31 CET** (backup
     `/tmp/opencode/ppipac-deploy-20261223T213100Z/`) of server + contracts +
     3 bridges: send duplicate/reliability fixes (`4b34026`, `8392c7a`: ACK
     120 s, no-remote-id expiry `unconfirmed`, retry refuses `remote_id`,
     media send timeout 60 s, `client_id` echo merge, WA bridge `client_id`
     dedupe + echo tagging), Instagram Stories proxy (`790609d` + bridge-meta
     `78a4c0e`), voice upload audio kind fix (`a62beca` + server alias
     `02335d9`), clip pal avatar cache/versioned URLs (`8b30d7d` already in
     the 16:55 deploy), bridge-chat Discord 50035 diagnostics (`185395b`), WA
     HD dual-upload skip (`c2e4c9f`) + view-once quote stub fix (`e422a9b`;
     now clean stack). Health OK; vault locked pending user unlock.
   - **Mobile features since last OTA (all in final OTA; latest OTA
     republished after `7e06388` — public manifest observed at doc time was
     still `89610273-d564-57cb-ad13-f0c5cffa0f91` from 17:48 after `c0ead41`):**
     Slack WebView browser login (`0190fec`, `08d4570`: workspace → web login,
     capture `xoxc` + `d` cookie, SSO hosts, fallback manual, 28 keys), Discord
     WebView login (`cc4863e`, `3c63c1f`: `discord.com/login`, hCaptcha hosts,
     localStorage token capture, manual/captcha/bot fallback, 23 keys),
     Instagram Stories tray+viewer (`ea586e1`, `4a584bf`: tray in Feed header/
     Reels button, segmented viewer auto-advance/hold/tap/swipe, local seen,
     SWR cache, 16 keys), IG-style Reels overlay redesign + big→small flying
     heart (`5e683a4`, `7ac24ea`: 96dp→28.8dp, white tabs/rail, no grey
     circles), video scrubber fix normal viewer + Reels (`491db20`,
     `bd0faa4`, `8e7562f`: RNGH event x, live seek, pause/resume, pending-seek
     guards), persist Reels/Following mode (`edd5d5b`), retry/duplicate/
     unconfirmed UX (`1412923`, `7e06388` + follow-up `87521f7` guard retry
     patches/caption retry identity: latch, in-place retry, dedupe
     `client_id`/`remote_id`/`media_group`, unconfirmed copy, focus original),
     17-locale translations (`2623a16` + earlier `882a5bf` etc.).
   - **Known limits/todos:** saved failed rows without `client_id` not
     retryable (needs server message-id retry/backfill or `remote_id`/
     `has_remote_id` exposure); old duplicate rows with different `remote_id`s
     not hidden; bridge `client_id` dedupe is in-memory only (WA bridge;
     chat/meta bridges ignore `client_id`); IG Stories don't call IG seen API
     (local seen only); live device QA pending for new flows; Discord WebView
     hCaptcha/token storage live verify; Slack token/cookie live verify; vault
     unlock + re-add IG; desktop host offline 0.1.4; Resend mail; YORD logo
     variants awaiting choice (`docs/branding/yord` untracked); release
     keystore; PNG assets.
   - **Earlier 16:55 deploy (`8b30d7d`):** clip pal stale notification avatar
     fixed (assistant avatar checked before cached avatar + cache refresh;
     notification avatar URLs `?v=<sha256-16hex>`; backup
     `/tmp/opencode/ppipac-deploy-20261223-165155/`, stale cache moved to
     `/tmp/opencode/ppipac-clippal-avatar-20261223-163241/`); prior Reels pager
     (`4a20988`, `ce32b05`, `c0ead41`), flying heart (`3b57ad3`, `044e36d`,
     `06867ea`, `794f6e3`) and WhatsApp HD duplicate media fix (`c2e4c9f`)
     remain in this stack.
   - **Android user state:** APK 58 installed (0.7.0/58/runtime 0.7.0);
     Play Protect workaround documented (SMS permissions trigger block;
     disable scan or `adb install -r`); update check fixed (Caddy no-store for
     `latest.json` + no-cache for OTA manifests, mobile cache-bust `e6a5fed`);
     avatars on cellular fixed (`f251b68`); OTA check is WIFI_ONLY.
   - **YORD logo concepts:** 16 SVG + PNG previews + `index.html` under
     untracked `docs/branding/yord/` (awaiting user selection).
   - **Remaining TODO:** unlock vault + verify/re-add IG (16:55 deploy backup
     has 1 connected IG row, `credentials_version` 31); desktop host offline
     self-update 0.1.4; Resend mail; PNG assets/branding pending logo choice;
     release keystore; device QA incl. new Slack/Discord/Stories/Reels flows;
     optional view-once archive setting/UI note; remaining parity gaps
     ([docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) §3).
2. **Live deploy complete — IG session persistence + web parity live.**
   Deployed HEAD `b654ed6` at 2026-12-23 12:01:33 CET (backup
   `/tmp/opencode/ppipac-deploy-20261223-115737/`): server + contracts + web
   (web parity live, `BUILD_ID` `Zdp45oH8QwJPaiPuh8UT3`) + meta bridge (IG
   session persistence/CAS/pending session) + other bridges rebuilt/restarted;
   health 200 on all ports; migrations `last_error_code` +
   `credentials_version`; internal credentials routes auth-verified (401
   without token, public `/internal` 404); web root 200, `/i.ps1` 200,
   `latest.json` 0.7.0. Commits `e9ae751`, `32f0032`, `0655ecb`, `b654ed6`
   (server-managed `credentials_version`, CAS/lock, pending locked-vault file,
   `IGT:2` header rebuild, authenticated inbox validation, 401 `login_required`
   vs 403/429/checkpoint/transient retry, sanitized logs, unlock resume skip
   permanent errors + `last_error_code` migration) and web parity (`7570c3c`,
   `c131c43`, `fcaf88e`). **Remaining user actions:** vault was unlocked
   after restart (afternoon; locked again after the 16:55 restart pending PIN
   unlock, see item 1); WhatsApp connected.
   - `bridge_accounts` was empty at the noon deploy (pre-deploy backup 0
     rows), but the 16:55 deploy backup has 1 `instagram` row (`connected`,
     `credentials_version` 31) + credentials file — after unlock Jáchym must
     verify/re-add/re-login Instagram (Fix/Accounts) if the session does not
     resume; the persistence fix keeps it across restarts;
   - **passkey spinner finding:** old native APK ≤49 had the WebAuthn
     `FOR_APP` patch which needed an impossible Instagram `assetlinks`; APK
     57/58 removed it. Install APK 0.7.0/58 (on 5G auto Wi-Fi update checks are
     skipped: manual Settings → This device → Check for updates or `/dl`). If
     APK 58 still spins, collect device logs.
3. **Release 0.7.0 published (APK + OTA republished) — device QA remains.**
   Release bump `3f91812` (0.7.0 / versionCode 58 / runtime 0.7.0) is
   published:
   - APK: GitHub release `mobile-v0.7.0-beta`, `ppipac-mobile-0.7.0-beta.apk`
     (51,881,331 bytes, SHA-256
     `8f2f98e8995f1b147b1a048bd4127f56d7fb579b695142c9a288c5a874c87007`,
     debug cert matching prior releases — debug signing caveat remains).
     `/home/jachym/web/site/downloads/latest.json` + `ppipac-mobile-latest.apk`
     updated; public `/dl` 302→200 new APK, `latest.json` serves 0.7.0 /
     versionCode 58. Manual install required: old 0.6.28 cannot OTA onto the
     new runtime.
   - OTA for runtime 0.7.0: initially `247a3299-c2ee-5091-a087-edd72bc744d2`,
     republished as `d0b7388c-328e-58a7-a76d-064c99e17124`, then
     `195f7740-4b51-5000-ae9e-85d3962fc0fc`, then
     `b829c3cc-d563-5aee-a0b9-2614447dcc97` (includes search/avatar smoothness
     `a313403` + `4c257db`, like animation `06867ea` + `794f6e3` and manifest
     cache-bust `e6a5fed`), later `56abe4f9-d7c1-5b03-a90c-0afe6937ad19` and
     `202c4c43-bd5a-546f-ae50-f426749ab04c`, and finally
     `89610273-d564-57cb-ad13-f0c5cffa0f91` (includes Reels
     `4a20988`/`ce32b05`/`c0ead41` + i18n `882a5bf`). 0.6.0 OTA `0b4343ed`
     intact. Passkey spinner:
     old APK ≤49 had the WebAuthn `FOR_APP` patch needing an impossible
     Instagram `assetlinks`; install APK 57/58, on 5G auto-check is skipped
     (manual Settings → This device → Check for updates or `/dl`). If APK 58
     still spins, collect device logs.
   - Remaining: device-only checks in item 8 and a real release keystore
     (debug signing is still a caveat). New APK needed for SMS/camera/
     inline-reply work on a device.
4. **Desktop 0.1.4 published — host update pending.** Release `71a0032` (tag
   `desktop-v0.1.4`) published on GitHub with 5 platforms (linux x86_64/aarch64,
   macOS arm64/x86_64, windows x86_64 + `.sha256`). Tailscale host
   `jachym-desktop` was offline, so the installed desktop has not updated yet:
   next step `ppipac-desktop --self-update` when online. Tests: core 153 +
   app 26 + ffi 22. Remaining desktop parity gaps: avatars, IG carousel viewer,
   group partial Seen by, sync params.
5. **Web parity shipped and live.** `7570c3c` + `c131c43` + `fcaf88e`:
   mute levels (picker/API/hints/sound gating/indicators), unified
   New chat (directory/start, SMS, ppipac), send resilience (`client_id` latch,
   retry/delete, `send_error`, reconcile, `deleted_chat_ids`/WS), poll
   capability gating + IG voting, media+caption grouping + thread pairing/
   per-half retry, mentions picker/`@all` + global mentions mode gating, custom
   emoji palette + quick emojis + settings editor, i18n 68 keys × 19 locales.
   Live in the 12:01 CET deploy (`BUILD_ID` `Zdp45oH8QwJPaiPuh8UT3`). Remaining
   web gaps: partial group Seen by, data-saver/sync params, IG carousel,
   mobile-only feeds/camera/native SMS, push actions n/a. Desktop parity
   (`bf5c65b`, `e802068`) shipped in 0.1.4 above.
6. **Resend mail channel is broken.** Watchdog test notify got ntfy/inbox `ok`
   and mail `err` (Resend 550: API key domain not verified). Needs Jáchym to
   verify `bot.solta.tech` or issue a new key (or swap channel); watchdog
   tolerates the failure.
7. **Native PNG icon/splash assets.** `3603396` synced native YORD canvas colors
   for the Android splash/icon configuration, but the raster PNG assets under
   `apps/mobile/assets/` are still the old palette; regenerate and re-run
   `scripts/sync-android-icons.mjs` with the next APK.
8. **Device-only checks for the Dec 21–23 batch.** SMS gateway setup/import/
   new SMS/send/receive (needs new APK), custom camera photo/video/permissions,
   notification inline reply (token/confirmation/empty action), per-chat mute
   propagation and hints, unified New chat across sources, search/avatar
   smoothness + OTA pickup without stale labels, web/desktop parity surfaces
   (mute, New chat, mentions, emoji, send retry), Instagram caption
   grouping/send-error copy/JPEG conversion/poll gating/carousel viewer/group
   avatars, YORD default + native splash, experimental feed likes/send/gestures/
   save-to-phone/TikTok WebView fallback, full-screen Reels pager gestures/
   paging/overlays/flying heart/See more/less, Instagram Stories tray/viewer
   (live IG session required), video scrubber in viewer/Reels, Reels/Following
   mode persistence, Slack WebView browser login (token/cookie live verify),
   Discord WebView login (hCaptcha/token storage live verify), retry/duplicate/
   unconfirmed send UX, data-saver/auto-download/cache GC, group all-read/
   partial Seen-by and view-once fixes. Also still device-only:
   earlier notification service layouts, clipboard paste, contact mentions,
   share intent, Instagram WebView login, gallery pick/save, Wi-Fi-only updates,
   pinch/zoom/swipe, upload progress, leave group, admin sheet, Discord captcha,
   send-later, poll "sent a poll" notification and the first real clip pal coder
   job from a phone DM.
9. **Raw Instagram cookie import.** A lone pasted `sessionid` cookie is still
   not supported; the in-app browser sign-in imports the `ds_user_id` +
   `sessionid` web session and derives the `IGT:2` authorization header.
10. **WhatsApp LID-only DM sends.** Private reply prefers the PN; a chat that
   only exposes a LID may fail to send, documented as a limitation.
11. **Local room media limits.** Albums/multiple attachments and voice/stickers
   are unsupported in local rooms; local view-once is unsupported; the lobby
   stays text-only.
12. **Provider "open DM" APIs for other bridges.** Directory/direct-start
    endpoints now cover WhatsApp/meta/chat bridges, but `private_reply` stays
    WhatsApp-only until Telegram, Discord, Slack, Matrix and Instagram expose a
    safe provider-specific open-DM route.
13. **Direct Discord password re-login.** Re-logging in an existing dead Discord
    account with a password without deleting it first is not wired through the
    API.
14. **Clippy baseline.** 177 pre-existing clippy lints remain (baseline from
    0.6.28; check for new lints each batch).
15. **iOS/TestFlight blocked.** No macOS/signing pipeline; desktop-app crate
    tests are skipped here because of disk space.
16. **Full WhatsApp protocol calls (`baileys-voip`).** The quick fallback
    (Call button deep-link + call rows/notifications) is shipped; real protocol
    calls remain a future option awaiting Jáchym's decision.
17. **Review the "fix soon" items** in `docs/REVIEW-3-VERDICT.md` (#2, #4 and
    the rest of the list).
18. **View-once archive setting/UI note (optional).** `archive.keep_view_once`
    defaults to `true`; document/surface the setting and viewer note on mobile
    when touching view-once UI.
19. **Post-21:31 deploy known limits / follow-ups.**
    - Saved failed rows without `client_id` are not retryable; needs server
      message-id retry/backfill or `remote_id`/`has_remote_id` exposure.
    - Old duplicate rows with different `remote_id`s are not hidden.
    - Bridge `client_id` dedupe is in-memory only (WhatsApp bridge); chat/meta
      bridges currently ignore `client_id`.
    - Instagram Stories don't call the IG seen API (local seen only).
    - Live device QA pending for new Slack/Discord WebView flows, hCaptcha/
      token storage, Slack token/cookie capture, Stories, scrubber and retry UX.
    - Vault locked after the 21:31 restart pending Jáchym's unlock; re-verify
      or re-add Instagram after unlock.
    - Desktop host `jachym-desktop` offline for 0.1.4 self-update; Resend mail
      domain unverified; release keystore still debug signing; PNG icon/splash
      assets and YORD logo variants awaiting choice (`docs/branding/yord`
      untracked).

### Skipped platforms recorded (same-batch rule)

- Notification inline reply, custom in-app camera, SMS gateway pairing/import
  and experimental feed / TikTok chats are mobile-only by design (native/phone
  surfaces); web push notification actions are n/a. Rationale is in
  [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) §2. Server APIs for SMS and
  feed actions are shared so web/desktop can adopt them later.
- Reaction/like animation polish is mobile-only visual polish, not chat
  semantics.
- Web/desktop parity for recent chat features shipped on `beta`
  (`7570c3c..e802068`); remaining gaps (desktop avatars/IG carousel/partial
  Seen by/sync params, web partial Seen by/sync params/IG carousel) are in
  CLIENT-PARITY §3. Do not mark a batch done without updating TODO.md, DONE.md
  and docs/CLIENT-PARITY.md together.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): the hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; the API serves the same
  folder at `/downloads/*` (`DOWNLOAD_DIR`), so self-update does not depend on
  Caddy. `/dl` redirects to `/downloads/ppipac-mobile-latest.apk`. Release
  0.7.0 (commit `3f91812`, versionCode 58, runtime 0.7.0) is published: public
  `latest.json` serves 0.7.0 / 58 and `/dl` returns the new APK
  `ppipac-mobile-0.7.0-beta.apk` (51,881,331 bytes, SHA-256
  `8f2f98e8995f1b147b1a048bd4127f56d7fb579b695142c9a288c5a874c87007`,
  GitHub release `mobile-v0.7.0-beta`, debug cert matching prior releases).
  OTA for runtime 0.7.0: public manifest observed at doc time still served
  `89610273-d564-57cb-ad13-f0c5cffa0f91` (10.53 MB bundle, 11.85 MB total;
  published 17:48 after `c0ead41`; includes Reels
  `4a20988`/`ce32b05`/`c0ead41` + i18n `882a5bf`), after `202c4c43`,
  `56abe4f9`, `b829c3cc` and `195f7740`; final OTA republished after `7e06388`
  (Slack/Discord login, Stories, Reels overlay, scrubber, retry UX, 17-locale
  i18n) — re-check manifest after republish. Caddy `/downloads/*`
  cache fix applied outside repo (no-store for `latest.json`, no-cache for OTA
  manifests; backup `/tmp/opencode/ppipac-caddy-20261223-134607/`). 0.6.0 OTA
  `0b4343ed` remains intact. Devices on 0.6.28 need a manual APK install (old runtime cannot OTA
  onto 0.7.0); 5G skips auto Wi-Fi update checks, so use Settings → This
  device → Check for updates or `/dl` (after installing APK 58, connect to
  Wi-Fi for the OTA JS update). Full stack last deployed 21:31 CET (backup
  `/tmp/opencode/ppipac-deploy-20261223T213100Z/`) from `7e06388`-era tree:
  server + contracts + 3 bridges (send duplicate/reliability fixes, IG Stories
  proxy, voice audio kind alias, Discord 50035 diagnostics, WA HD/view-once
  fixes); health OK; vault locked pending Jáchym's PIN unlock; the 16:55
  deploy backup has 1 connected `instagram` row (`credentials_version` 31) +
  credentials file, so after unlock verify/re-add/re-login IG if the session
  does not resume (session persistence fix live). Passkey spinner = old APK
  ≤49 WebAuthn `FOR_APP` patch; APK 58 installed.
- Desktop releases: version 0.1.4 (`71a0032`, tag `desktop-v0.1.4`, GitHub
  release 5 platforms with `.sha256`); `desktop-v0.1.1` was the first
  tag built entirely by `.github/workflows/desktop-release.yml`
  (linux-x86_64 glibc 2.35, linux-aarch64, macOS arm64/x86_64,
  windows-x86_64, each with `.sha256`). `desktop-v0.1.0` still carries only the
  locally built linux-x86_64 (glibc 2.39). Install once with
  `curl -fsSL https://ppipac.solta.tech/i | sh` (macOS + Linux) or
  `irm https://ppipac.solta.tech/i.ps1 | iex` (Windows PowerShell); the app
  updates itself from GitHub when its binary lives in a writable directory. The
  desktop app is not in the `/downloads` self-update flow. The workflow refuses
  to publish when `apps/desktop/Cargo.toml` does not match the pushed tag.
  Tailscale host `jachym-desktop` was offline during 0.1.4 publication; run
  `ppipac-desktop --self-update` when online.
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
