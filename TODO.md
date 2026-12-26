# ppipac project status

Last updated: 2026-12-26 (after `72142a7`; experimental Snapchat Web bridge
sidecar + `snapchat` source wired into contracts/server/deploy and mobile/web/
desktop clients; WhatsApp `WA_BROWSER=android` companion option for view-once
with `9e1f5a8` hardening; full deploy scheduled in this batch —
latest live deploy remains 2026-12-24 23:23 CET)
Branch: `beta` at `72142a7` + docs. Shipped batches and test/deploy records
live in [DONE.md](DONE.md); per-client feature parity lives in
[docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md).

## What ppipac is

A free, self-hosted Beeper-like messaging hub.

- `apps/server` — Rust (axum + SQLite) API, storage, encryption, bridge protocol,
  SMS gateway queue, directory search, notification levels, Drive backups.
- `services/whatsapp-bridge` — Baileys WhatsApp bridge (AGPL-3.0-or-later,
  unchanged; license files unchanged).
- `services/bridge-chat` — Telegram, Discord, Slack, Matrix.
- `services/bridge-meta` — Instagram, Facebook (Graph API) + Instagram user mode.
- `services/snapchat-bridge` — experimental opt-in Snapchat Web sidecar
  (Fastify + Playwright Chromium, loopback `18103`; text/media/replies only,
  no read/view receipts).
- `apps/web` — Next.js web client (YORD appearance restored).
- `apps/desktop` — pure-Rust iced desktop client (0.2.1, YORD appearance restored).
- `apps/mobile` — Expo / React Native client (primary surface; Android SMS
  gateway module; 0.9.3 / versionCode 63 / runtime 0.9.3).
- `packages/contracts` — shared TypeScript types + OpenAPI.
- `brand/` — project logo, icons, tokens (YORD appearance restored; YORD logo
  concepts in untracked `docs/branding/yord/` are undecided).

Sources: WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook,
Snapchat (experimental, opt-in) and SMS (server-owned, text-only Android phone
gateway).
License: FSL-1.1-Apache-2.0 (WhatsApp bridge: AGPL-3.0-or-later). Public repo:
<https://github.com/clipspace/ppipac>.

## Current state — active items

1. **YORD appearance restored (M3 reverted) across all clients.**
   `docs/M3-DESIGN.md` remains the canonical M3 specification only if M3 is
   revisited — it is **not** the current visual system.
   - Mobile `47c3da8` + `d05ac07` restore YORD appearance modes/palettes
     (including custom)/wallpapers/avatar shapes/emoji-only backgrounds/Gen-Z
     prompt/appearance galleries/fonts and the YORD native splash/icon canvas
     via `sync-android-icons.mjs`, while keeping Drive backup UI/copy/callback,
     Stories profile pictures/swipe, call events, retry fixes and translations;
     Stories tray stays visible during refresh/does not overwrite persisted
     state on empty refresh, reaction chips stay unclipped, and
     `d05ac07` restores Stories reduced-motion and interrupted-swipe reset.
   - Web `8662768` + `3d6dd7b` + `3989963` restore YORD appearance (default
     look, modes/palettes/custom palettes, wallpaper, avatar shape, emoji-only
     background, picker/provider, fonts, boot script, 19 locale keys), remove
     M3-only theme files/Roboto and port the Google Drive backup UI to YORD.
   - Desktop `3c55924` + `ded8d68` restore YORD theme/fonts/config as 0.2.1.
   - Mobile additions carried into 0.9.0: Stories profile pictures + horizontal
     swipe navigation (`9d64038`), Reels hold-to-2x playback (`486dafd`).
   - Verified: desktop app 26 / core 127 (+20 `api_mock`, +6 `update_fixture`) /
     ffi 22; web 333 tests + build; mobile 188 files / 2486 tests at 0.9.2/0.9.3
     (no JS changes in 0.9.3).
     M3-only visual residuals (desktop ripple/focus/hover/reduced-motion/
     typography tracking; web drawer/thread motion) are obsolete unless M3 is
     revisited; web still lacks browser E2E.
2. **Google Drive encrypted per-user backups live — still blocked on OAuth
   credentials.** Server `7af7925`: `PPIPACBK` archive (gzip + streaming
   XChaCha20-Poly1305 under user DEK, plaintext header with KDF/wrapped DEK;
   `vault.json` without verifier, consistent `messages.db` `VACUUM INTO`,
   WA/account credentials, media optional off; temp 0700/0600 cleaned; manual
   restore in `apps/server/src/backup/archive.rs`). Endpoints
   `/api/v1/backup/drive/{status,connect,callback,disconnect,run,backups,settings}`;
   OAuth `drive.file`; encrypted refresh token with `BACKUP_TOKEN_KEY`; worker
   5 s mtime+digest scan, dirty debounce 60 s / max 5 min, skip locked/resume
   unlock, per-user mutex; Drive folder `ppipac-backups`, multipart/resumable
   upload, retention default 10, retries, `reconnect_required`; env
   `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI/BACKUP_TOKEN_KEY`; plain mode `403`,
   missing config `503 drive_not_configured`. No backup archives stored on the
   server (DB keeps encrypted refresh token, Drive settings and backup metadata;
   transient temp only); each user connects their own Drive (auto on change +
   manual); restore is manual.
   - UI/fixes: web UI `09c6403` + translations `d928fa6`; mobile UI `55be8cb` +
     translations `2393920`; copy/privacy/deep-link fixes `3b1309d` (accurate
     setup/privacy copy + web `invalid_grant` reconnect parity, 18 locales),
     `a37a494` (contracts `return_to` allowlist docs), `fa003a4` (mobile locked
     Drive callback deep link + clearing one-shot params + copy), `249789e`
     (translations mobile/web). All in 23:23 CET full deploy / mobile 0.9.x.
   - Live deploy: `BACKUP_TOKEN_KEY` added to `deploy/.env` (value not
     recorded); `GOOGLE_CLIENT_ID/SECRET` still missing → Drive UI shows
     `drive_not_configured` (503) until the user creates a Google Cloud OAuth
     client (redirect `https://ppipac.solta.tech/api/v1/backup/drive/callback`,
     scopes `openid email drive.file`). **Blocks end-to-end Drive backups.**
   - Desktop Drive backup settings UI not added (skipped in 0.2.0/0.2.1;
     server endpoints shared; tracked in CLIENT-PARITY §3).
3. **Mobile release 0.9.3 published — fixes the 0.9.2 camera-open crash.**
   - `320d4ca`, tag `mobile-v0.9.3-beta`, release published
     2026-12-25T09:30:09Z; APK `ppipac-mobile-0.9.3-beta.apk` 46,399,658 B,
     SHA-256 `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`
     (arm64-v8a, debug cert `fac61745…`); OTA runtime 0.9.3
     `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90` (42 assets, 12.42 MB, created
     2026-12-25T09:28:00Z); public `latest.json` + `/dl` serve 0.9.3 / 63
     (`required: false`); DM sent. Only `apps/mobile/app.json` changed; no JS
     changes vs 0.9.2 (runtime bumped per convention). Keeps 0.9.2 ultra-wide/
     1280px previews/system camera/framing and 0.9.1 notification avatars/
     hideable login chrome. Native change requires APK 63.
   - Crash history: APK 0.9.2 (`86b00eb`) camera-open crash reported by user —
     patched expo-camera Android lens discovery (`findUltraWidePhysicalCameraId`/
     `getAvailableLenses` called from the camera OPEN observer) plus uncaught
     fallback `bindToLifecycle` CameraX exceptions (e.g.
     `IllegalArgumentException`). Fixed in `63d9d62` by hardening
     `patches/expo-camera+58.0.15.patch`: try/catch `Throwable` around
     physical-camera/zoom/FOV lookups and focal-length/FOV math,
     `getAvailableLenses` → `emptyList()` on failure, wrapped OPEN observer/
     event emission, fallback bind → `CameraOpenExceptions.CameraOpenFailed`/
     `onMountError`, `createCamera` Throwable cleanup, `setCameraZoom`
     NaN/non-positive/inverted min-max guards. Kotlin compile + independent
     verify PASS.
   - Superseded 0.9.2 (`86b00eb`, tag `mobile-v0.9.2-beta`, APK 46,399,658 B sha
     `2fd5a2b6af58278229047afaa8701f952c9fa6b4bac3b28482af7140fda42c82`, OTA
     runtime 0.9.2 `8dfcb3a7-222f-58c8-a5f9-65de2a32402e`; `barcodeScannerEnabled=false`
     applied → ML Kit barcode runtime dropped, no in-app QR scanning), 0.9.1
     (`d21bf11`, tag `mobile-v0.9.1-beta`, APK 52,443,323 B sha
     `0783efa6e43b9903e8111916f0c39f6978a653ee4a71bda10b310268398410d0`, OTA
     runtime 0.9.1 `6bce6741-cac2-5443-a762-b8ca1162c09f`), 0.9.0 (`81fb6fd`,
     tag `mobile-v0.9.0-beta`, APK 52,440,535 B sha
     `945654be2f2d9d2196ab24745339f13202ba248cc8cd96126604d99a2d684f20`, OTA
     runtime 0.9.0 `ab1e32bb-f601-5941-a947-87810d191219`) remain published
     but superseded.
   - Users on 0.9.2/62 or older must install APK 63 manually (Play Protect
     bypass needed due SMS permissions), then Wi-Fi OTA; 0.8.0 OTA
     `40d08070-6970-5840-a486-883b2ee42619` stays untouched; 0.9.0–0.9.2 are
     intermediate builds superseded by 0.9.3.
4. **Desktop release 0.2.1 (YORD) published — host update pending.**
   Commit `ded8d68`, tag `desktop-v0.2.1`, GitHub release published
   2026-12-24T12:37:48Z with 5 platform archives (Linux aarch64/x86_64, macOS
   arm64/x86_64, Windows x86_64) plus `.sha256` sidecars (10 assets). 0.2.0
   (`f12f9df`) was the M3 release; 0.1.4 (`71a0032`) is older. Tests: app 26 /
   core 127 (+20 `api_mock`, +6 `update_fixture`) / ffi 22. Tailscale host
   `jachym-desktop` offline: run `ppipac-desktop --self-update` when online.
5. **Server/bridge reliability + media/camera batch deployed 2026-12-24 23:23
   CET.** Stack active (backup `/tmp/opencode/ppipac-deploy-20261224-231840/`);
   hotfix units `ppipac-bridge-meta-hotfix.service` and
   `ppipac-web-hotfix-20261224-18094.service` inactive and port 18094 closed at
   check (Caddy back on 18092). Included:
   - Instagram send collapse fix `d795a42` (numeric 19-digit monotonic
     `client_context`/`offline_threading_id`/`mutation_token`).
   - Instagram session reliability `4058bd1` + server `0fd303b` + `cd79b6e` +
     `3048b13` + bridge-meta `9dbfec2`: graceful shutdown no longer reports
     disconnect; `bridge_accounts.user_disconnected` migration;
     Meta auto-resume unless user-disconnected; send self-heal single-flight +
     one bounded retry (`SEND_SELF_HEAL_TIMEOUT_MS`, default 15 s, range
     100..19000 ms); transient vs permanent start classification with
     `last_error_code`; stop/logout lock ordering.
   - Instagram voice notes `0ff6831` + `cde1b28`: incoming `audio.duration` in
     ms, voice MIME sniffing; affected live `duration_ms` row repaired.
   - 1280px media previews (`?w=128|256|512|1280`) server `0fd303b`+`cd79b6e`+
     `3048b13`; mobile request `ce7e15c`; Android expo-camera patch
     `patches/expo-camera+58.0.15.patch` + `9154ea4` (+
     `expo.autolinking.buildFromSource: ["expo-camera"]`).
   - WhatsApp group composite notification avatars + transient/no-photo
     contract: server `9cacc95`, WhatsApp bridge `81b85e7`; Android async
     notification avatars `b7031ba`.
   - Tests: server **661 passed / 1 ignored**; bridge-meta **282**;
     whatsapp-bridge **303**; bridge-chat unchanged; mobile **188 files / 2486
     tests**; web **333 tests** + build; desktop app 26 / core 127 (+20
     `api_mock`, +6 `update_fixture`) / ffi 22.
6. **Experimental Snapchat Web bridge wired across sidecar, server, deploy and
   clients (not yet deployed or real-account validated).**
   - Sidecar `services/snapchat-bridge` (`4e15751`, `54bd090`, `fc09804`,
     `f2b5b85`): Fastify 5 + Playwright Chromium, loopback port `18103`
     (`BRIDGE_SNAPCHAT_PORT`), standard account-scoped protocol with
     `BRIDGE_TOKEN_SNAPCHAT`/`BRIDGE_SNAPCHAT_URL`; interactive browser login
     (`login/start` → `browser_required` with `accounts.snapchat.com/v2/login`,
     desktop UA, cookie domains; `login/verify` validates cookies in a throwaway
     Chromium context and returns vaulted `{mode:"user", cookies, user_agent,
     storage_state}`); vaulted cookies/user_agent/storage_state with host-only
     `__Host-sc-a-auth-session` on `accounts.snapchat.com`; page-context
     webpack source-string discovery + store observer; inbound text/chat
     media/snaps mapped to image/video (snaps `view_once:true` via
     `downloadAndDecrypt`/`unzipSnap`, overlay compositing); payload-less
     mobile-only snaps/decrypt failures become placeholders; `sendTextMessage`/
     `sendMediaMessage` FIFO throttle (`SNAPCHAT_SEND_MIN_INTERVAL_MS` 1000 ms,
     queue 32) + in-memory `client_id` idempotency (10 min); local `receipt`
     `sent` only after a confirmed remote id; self-authored messages from other
     devices sync as outgoing `message` events (`direction:"outgoing"`). **Default
     NO read/view receipts**: no `displayedMessages`/`mark_viewed`/readreceipt
     `viewhistory`/screenshot/replay/`UpdateContentMessage`; `/read` and
     `/typing` are no-ops and `read_receipts=false`. Snaps/peek are not marked
     viewed per Cloakchat tests, but Snapchat may server-block or deliver
     payload-less mobile-only snaps → placeholders. v1 limits: no stories,
     reactions/edits/deletes/polls/typing/presence, audio/voice/document/sticker/
     view-once sends or new conversations; messages while the bridge is offline
     are missed (restart re-baselines, no persistent cursor).
   - Contracts/server/deploy (`e0f9d29`, `9c2d019`, `72142a7`): `snapchat` in
     `Source`/`BRIDGE_SOURCES`/`SOURCE_METADATA`/OpenAPI; caps text/media/replies
     only; credentials vault + normalization (empty account allowed for login);
     login start/verify pass-through with 30 s start / 75 s verify timeouts;
     events ingest incl outgoing self events `direction:"outgoing"` (no
     duplicate/unread/notification); unmatched receipts buffered TTL 120 s / 512
     per account and applied when the remote id/row appears (send response, self
     echo, scheduler, caption split); deploy env/port/run/systemd/compose/dev/CI
     (`BRIDGE_SNAPCHAT_URL`, `BRIDGE_TOKEN_SNAPCHAT`,
     `BRIDGE_SNAPCHAT_PORT=18103`); server **673 tests**.
   - Clients: mobile `462531c`+`93ddd80` (source/brand `#FFFC00` ghost/`SC` tile,
     desktop-UA WebView login sheet at `accounts.snapchat.com/v2/login`,
     `CookieManager` harvest with expiry parsing/auth-cookie detection
     `__Host-sc-a-auth-session`/`sc-a-auth-session` not `sc-a-nonce`, Android
     parent-scope mapping, hide chrome, 21 i18n keys × 19 locales, verify
     timeout 90 s; **191 files / 2528 tests**); web `03d640d`+`6cc7aec`
     (source/caps/yellow badge, connect flow creates account, opens login tab +
     paste `Cookie` header/JSON/storage-state → verify, trusted HTTPS Snapchat
     link guard; **29 files / 347 tests** + next build); desktop
     `03d640d`+`6cc7aec` (`KNOWN_SOURCES`/caps/labels `SC`, `browser_required`
     login phase + open/copy link + cookie paste, yellow chips; core 127 (+21
     `api_mock`, +6 `update_fixture`) / app 29 / ffi 22). No warning UI per user
     decision. Sidecar **13 files / 138 tests**.
   - **Pending deploy + real-account validation:** no live Snapchat account
     used; 5 blockers: real WebView login cookies/session refresh, live bundle
     string/export-key discovery, Fidelius text/send, snap media decrypt +
     no-opened check on a second device, rate-limit/ban tolerance. At doc check
     the Snapchat bridge unit was inactive and port `18103` closed; a full
     stack deploy is scheduled in this batch, with `BRIDGE_TOKEN_SNAPCHAT`,
     `BRIDGE_SNAPCHAT_URL=http://127.0.0.1:18103`, Playwright Chromium/
     headless-shell installed, and the new deploy env set.

7. **Remaining user actions / ops.**
   - Unlock vault with PIN and re-add/verify Instagram; verify Meta session
     auto-resume/self-heal and IG voice duration/MIME live; verify IG call
     events on the next real call; verify Slack/Discord WebView logins live
     (including hideable chrome/floating controls/error Reload).
   - Provide Google OAuth client ID/secret (redirect + scopes in item 2) —
     blocking Drive backups (`drive_not_configured` 503).
   - Device QA on 0.9.3 (0.9.2 camera-open crash was found by the user and
     fixed in 0.9.3; verify): camera open + ultra-wide (Android 0.5×/1× chips
     via hardened patched expo-camera + failure fallback to onMountError, iOS
     0.5×/1× chips, system camera ultra-wide fallback, 3:4 framing, 4096 px
     cap/downscale), 1280px chat photo previews + data-saver/metered 512
     fallback, notification icons/avatars (async cache/last-good/shortcut icon/
     silent repost), Stories profile pics/swipe/reduced motion, Reels
     hold-to-2x, Drive backup UI, Slack/Discord hideable login chrome,
     WhatsApp group avatars, IG send collapse + voice notes, plus earlier
     native modules (SMS gateway import/send/receive, inline reply, image
     manipulator).
   - Republish OTA runtime 0.9.3 with mobile JS-only fixes: message actions
     (`72ca15d`: Edit promoted to a primary row after Copy, no longer under
     More) and reaction details (`0bba3e2`: long-press a reaction chip to see
     who reacted with which emoji; no APK bump).
   - WhatsApp incoming view-once (bridge `1de2d66`, hardened `9e1f5a8`):
     deploy the rebuilt bridge and, on a **personal** account, optionally set
     `WA_BROWSER=android` in `deploy/.env` before restarting (alias
     `WA_PAIRED_AS`; `WA_ANDROID_VERSION` defaults to 13 and is validated only
     when `android`). Then Accounts → WhatsApp → Manage WhatsApp → Unlink
     WhatsApp (stored chats stay) and pair fresh: Pair WhatsApp by phone code
     via Linked devices → Link with phone number instead, or QR fallback if
     the phone code is refused. Existing paired sessions stay web and keep
     receiving placeholders until re-paired; old placeholders cannot be
     recovered. Business accounts stay `WA_BROWSER=web` (Android pairing is
     rejected per reports). Live verify a new incoming view-once photo and the
     pairing flow after deploy.
   - Deploy the Snapchat sidecar/stack (scheduled in this batch): add
     `BRIDGE_TOKEN_SNAPCHAT` and `BRIDGE_SNAPCHAT_URL`, install Playwright
     Chromium/headless-shell, restart the full stack, then validate with a real
     test account the 5 blockers: login WebView cookies/session refresh, live
     bundle discovery, Fidelius text/send, snap media decrypt + no-opened on a
     second device, rate-limit/ban tolerance.
   - Desktop host update to 0.2.1 (`ppipac-desktop --self-update` on
     `jachym-desktop` when online).
   - Resend mail channel is broken (Resend 550, `bot.solta.tech` unverified);
     needs domain verification or a new key/channel. Watchdog tolerates it.
   - Real release keystore (debug signing caveat remains); release signing/EAS.
   - PNG logo/icon refresh for YORD; `docs/branding/yord/` untracked logo
     concepts are undecided (keep untracked). Native/raster PNG assets under
     `apps/mobile/assets/` need refresh if a new logo/icon lands;
     `scripts/sync-android-icons.mjs` currently syncs YORD splash/icon XML
     canvas colors.
   - Check the direct `expo-font` dependency: YORD restore added
     `@expo-google-fonts/*` packages and the `expo-font` config plugin, so
     confirm whether the direct dependency is still needed or remove it if
     unused.
   - Rules-engine forward/caption self-heal follow-up: `CaptionContext.state/
     user` are `None` for rules-engine callers, so rule forwards/caption rows
     skip lazy session self-heal (`send_account_with_self_heal`); API and
     scheduler paths self-heal.
   - Deploy cleanup verified: full stack deployed 2026-12-24 23:23 CET;
     hotfix units `ppipac-bridge-meta-hotfix.service` +
     `ppipac-web-hotfix-20261224-18094.service` inactive/removed and port
     18094 closed at check; stack on 18092.
   - `system.auto_lock_minutes=0` disables idle auto-lock for that account
     (server-enforced `auto_lock_idle` returns `None`; manual lock still works;
     documented in API auth example). No action unless UI copy needs a note.
   - Optional cleanup of historical duplicate WhatsApp media rows (item 9).
8. **Remaining web/desktop parity gaps** (see CLIENT-PARITY §3):
   desktop lacks avatars, inline Instagram carousel viewer, partial group
   "Seen by" names, reaction details (count-only chips, no tooltip; also no
   seen-by sheet), data-saver/sync params, Drive backup UI and `?w=1280`
   preview requests; web lacks partial "Seen by" names, reaction details
   (count-only chip title, no long-press people list), data-saver/sync params,
   IG carousel and `?w=1280` preview requests, and has no browser E2E.
   Notification avatars are Android-specific (server composite avatars/group
   cache and thumbnail variants are shared); camera/ultra-wide native capture
   is mobile-only (web/desktop use file pickers); mobile-only feeds/native
   SMS/inline reply remain intentionally skipped.
9. **Known limits / follow-ups.**
   - Saved failed rows without `client_id` are not retryable; needs server
     message-id retry/backfill or `remote_id`/`has_remote_id` exposure.
   - Old duplicate rows with different `remote_id`s are not hidden; historical
     duplicate-media cleanup optional.
   - Bridge `client_id` dedupe is in-memory only (WhatsApp bridge; Snapchat
     bridge 10 min TTL / 2000 entries); chat/meta bridges currently ignore
     `client_id`.
   - Instagram Stories don't call the IG seen API (local seen only).
   - Error row "Sent an attachment" existing won't self-heal.
   - Old Instagram voice-note fallback placeholder rows cannot be backfilled
     (affected live duration row was repaired); see `0ff6831`/`cde1b28`.
   - Raw Instagram cookie import: a lone pasted `sessionid` cookie is still not
     supported; the in-app browser sign-in imports `ds_user_id` + `sessionid`.
   - WhatsApp incoming view-once on the default web companion arrives only as
     an unavailable stub (`<unavailable type="view_once">` /
     `view_once_unavailable_fanout`; WhatsApp Nov 2026 policy, Baileys #2930 /
     whatsmeow #1362; placeholder row emitted). Optional experimental
     `WA_BROWSER=android` companion (alias `WA_PAIRED_AS`;
     `WA_ANDROID_VERSION=13`) receives media after a fresh pairing (bridge
     `1de2d66` + `9e1f5a8`, default stays `web` because Business accounts
     reject Android pairing and upstream pairing failures are reported); old
     placeholders cannot be recovered; live human re-pair verification pending
     deploy; 315 whatsapp-bridge tests. Outgoing view-once works.
   - Experimental Snapchat bridge v1 limits: no stories; no reactions, edits,
     deletes, polls, typing, presence, mentions, voice/stickers/attachments; no
     view-once sending; no new conversations; messages while the bridge is
     offline are missed (restart re-baselines, no persistent cursor);
     `client_id` idempotency is in-memory only (10 min TTL, lost on restart);
     outgoing media replies carry the quote only via a non-empty caption
     follow-up (`sendMediaMessage` has no quote argument); snaps/peek are not
     marked viewed per Cloakchat tests but may be server-blocked or
     payload-less (placeholders). Real-account validation/deploy pending; no
     warning UI per user decision.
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
   - `docs/legal/THIRD-PARTY.md` already lists `expo-camera` 58.0.15 (MIT);
     license files unchanged, WhatsApp bridge stays AGPL-3.0-or-later. The
     `expo-camera` patch is applied by root `patch-package` postinstall.
   - Old APK ≤49 passkey spinner: WebAuthn `FOR_APP` patch needed impossible
     Instagram `assetlinks`; APK 57+ (including 59–63) removed it. On 5G auto
     Wi-Fi update checks are skipped — use Settings → This device → Check for
     updates or `/dl`. If APK 63 still spins, collect device logs.
   - OpenAPI `thumbnail` `w` enum still lists 128/256/512 while the server
     serves 1280 (contracts sync follow-up; docs/API.md documents 1280).

### Skipped platforms recorded (same-batch rule)

- Notification inline reply, custom in-app camera (including Android/iOS lens
  chips and ultra-wide), SMS gateway pairing/import and experimental feed /
  TikTok chats are mobile-only by design (native/phone surfaces); web push
  notification actions are n/a (no OS action surface). Notification avatar
  bitmaps/cache/shortcut icons are Android-specific; server composite group
  avatars and media thumbnail variants are shared. Rationale is in
  [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) §2. Server APIs for SMS and
  feed actions are shared so web/desktop can adopt them later.
- Reaction/like animation polish is mobile-only visual polish, not chat
  semantics.
- Reaction details on chip long-press shipped mobile-first (`0bba3e2`); web
  and desktop count-only reaction chips are a functional gap tracked in
  CLIENT-PARITY §3, not a deliberate skip.
- Desktop Google Drive backup settings UI is skipped in 0.2.0/0.2.1 (YORD
  restore scope; server endpoints shared) — tracked in CLIENT-PARITY §3.
- `docs/M3-DESIGN.md` is retained only as the M3 specification if M3 is ever
  revisited; current clients use restored YORD appearance.
- Do not mark a batch done without updating TODO.md, DONE.md and
  docs/CLIENT-PARITY.md together.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`; experimental opt-in Snapchat
  bridge `18103` when built/started.
- Downloads: `/home/jachym/web/site/downloads`; API serves the same folder at
  `/downloads/*` (`DOWNLOAD_DIR`), `/dl` redirects to
  `/downloads/ppipac-mobile-latest.apk`. Mobile release 0.9.3 (commit
  `320d4ca`, versionCode 63, runtime 0.9.3) published: public `latest.json` +
  `/dl` serve 0.9.3 / 63 (`required: false`, APK 46,399,658 B, SHA-256
  `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`), GitHub
  release `mobile-v0.9.3-beta`. OTA runtime 0.9.3
  `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90` (42 assets, 12.42 MB, created
  2026-12-25T09:28:00Z), runtime 0.9.2 `8dfcb3a7-222f-58c8-a5f9-65de2a32402e`
  (created 2026-12-24T17:49:22Z), runtime 0.9.1
  `6bce6741-cac2-5443-a762-b8ca1162c09f`, runtime 0.9.0
  `ab1e32bb-f601-5941-a947-87810d191219`; 0.8.0 OTA
  `40d08070-6970-5840-a486-883b2ee42619` untouched. 0.9.0–0.9.2 APKs
  (`81fb6fd`/`d21bf11`/`86b00eb`) remain published but superseded (0.9.2
  camera-open crash fixed in 0.9.3 `320d4ca`/`63d9d62`; no JS changes vs
  0.9.2, runtime bumped per convention). Caddy `/downloads/*`
  sends no-store for `latest.json`, no-cache for OTA manifests (APK ~4 h
  cache). Devices on 0.9.2/62 or older need manual APK 63 install (Play
  Protect bypass for SMS permissions) then Wi-Fi OTA. Full stack last deployed
  2026-12-24 23:23 CET (backup
  `/tmp/opencode/ppipac-deploy-20261224-231840/`): server `3048b13`, contracts,
  all three bridges, web with YORD + Drive UI, clip pal agent; hotfix units
  stopped and port 18094 closed; `BACKUP_TOKEN_KEY` added to `deploy/.env`;
  vault locked pending PIN unlock; `GOOGLE_CLIENT_ID/SECRET` missing (Drive UI
  `drive_not_configured`). Snapchat/WA batch full deploy pending (scheduled in
  this batch): at doc check the Snapchat bridge unit was inactive and port
  `18103` closed. `deploy/.env` additions needed for the deploy:
  `BRIDGE_TOKEN_SNAPCHAT` (distinct secret), `BRIDGE_SNAPCHAT_URL=http://127.0.0.1:18103`,
  `BRIDGE_SNAPCHAT_PORT=18103`, optional `WA_BROWSER=android` (alias
  `WA_PAIRED_AS`, `WA_ANDROID_VERSION=13`) before a personal-account WA
  re-pair; install Playwright Chromium/headless-shell (`npx playwright install
  --with-deps chromium-headless-shell` or point `PLAYWRIGHT_BROWSERS_PATH` /
  `SNAPCHAT_CHROMIUM_EXECUTABLE_PATH`).
- Desktop releases: version 0.2.1 (`ded8d68`, tag `desktop-v0.2.1`, GitHub
  release published 2026-12-24T12:37:48Z, 5 platform archives + `.sha256`
  sidecars = 10 assets; YORD restored). 0.2.0 (`f12f9df`, tag `desktop-v0.2.0`,
  published 2026-12-24T01:40:53Z) was the M3 release; 0.1.4 was `71a0032`.
  Install once with `curl -fsSL https://ppipac.solta.tech/i | sh` (macOS +
  Linux) or `irm https://ppipac.solta.tech/i.ps1 | iex` (Windows PowerShell);
  the app updates itself from GitHub when its binary lives in a writable
  directory. Not in `/downloads`; workflow refuses to publish when
  `apps/desktop/Cargo.toml` does not match the pushed tag. Host
  `jachym-desktop` offline pending 0.2.1 self-update: run
  `ppipac-desktop --self-update` when online.
- `deploy/run.sh` builds/starts release server binary; matching systemd units in
  `deploy/systemd/ppipac-stack.sh`. Full deploy 23:23 CET removed the
  temporary hotfix units (`ppipac-bridge-meta-hotfix.service`,
  `ppipac-web-hotfix-20261224-18094.service`); Caddy upstream back on 18092.
- `deploy/.env` is mode `0600`; never commit it. Drive backup env:
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
  `BACKUP_TOKEN_KEY` (32-byte base64 key; value never recorded in docs).
  Optional server env `SEND_SELF_HEAL_TIMEOUT_MS` (default 15000, allowed
  100..19000 ms) bounds lazy account-session self-heal on send. Snapchat env:
  `BRIDGE_SNAPCHAT_URL` (default `http://127.0.0.1:18103`),
  `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_PORT=18103`; WhatsApp Android
  companion env: `WA_BROWSER=android` (alias `WA_PAIRED_AS`),
  `WA_ANDROID_VERSION=13`.
- Health watchdog (`0b36efc`): `scripts/ppipac-watchdog.mjs` +
  `deploy/systemd/ppipac-watchdog.{service,timer}` every 30 s; alerts via
  ntfy + mail + ppipac inbox DM with 6 h dedup and recovery; mail currently
  fails (Resend 550, `bot.solta.tech` unverified); details in
  `docs/DEPLOYMENT.md` §9.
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

- `docs/M3-DESIGN.md` — M3 specification retained only if M3 is revisited
  (currently reverted to YORD appearance on all clients).
- `docs/CLIENT-PARITY.md` — per-client feature matrix (mobile/web/desktop) +
  skipped-platform rationale and parity backlog.
- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events (includes Drive backups, thumbnail
  `?w=1280`, Snapchat source/login/events and internal bridge notes).
- `services/snapchat-bridge/README.md` — experimental Snapchat Web sidecar
  protocol, login handshake, env vars, v1 limits and real-account checks.
- `docs/DEPLOYMENT.md` — production stack, releases, health watchdog.
- `docs/FEATURE-PARITY.md` — Beeper/source comparison and bridge limits.
- `docs/PARITY.md` — visual per-surface parity matrix + screenshot queue.
- `docs/CHAT-PARITY.md` — WhatsApp chat parity research and current gaps.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `brand/INTEGRATION.md` — per-platform brand handoff (legacy; YORD is the
  restored client visual system).
