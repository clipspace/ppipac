# ppipac project status

Last updated: 2026-12-21
Branch: `beta` (0.6.28: emoji gallery, link previews, poll persistence, Instagram feed/reels, media tab, notification previews, update fallback, unlimited users, Gboard paste, private replies, typing, local photos, clip pal, APK 57; post-0.6.28 batch deployed 2026-12-20 ~23:23 at `e6e6db4` + OTA `12be2921`, send follow-ups, WhatsApp calls backend + mobile call button (`4073b37`), Instagram reels backend and delta `call.*` translation; reels mobile `8de97b9` + `57d0c02` + `reels.*` delta translations `02689a6` deployed via JS-only OTA `c82840a2`; final JS-only OTA `190bb6f6` (createdAt `2026-12-20T22:58:56.793Z`) supersedes `c82840a2` and ships `55654d4` French translations — all 18 non-English mobile locales are now translated and deployed (in-app hooks/services were not restarted); OTA manifest deep-link scheme fix `749e761` + JS-only OTA `96326b8b` (createdAt `2026-12-21T06:42:02.389Z`) carry `scheme`/`android.package`/`ios.bundleIdentifier` in `extra.expoClient`; device OTA pickup + Diagnostics check remain pending)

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

License: FSL-1.1-Apache-2.0 (WhatsApp bridge: AGPL-3.0-or-later). Public repo: <https://github.com/clipspace/ppipac>.

## Current state

Shipped batches live in [DONE.md](DONE.md). Only real remainders:

1. **Raw Instagram cookie import.** A lone pasted `sessionid` cookie is still
   not supported; the in-app browser sign-in imports the `ds_user_id` +
   `sessionid` web session and derives the `IGT:2` authorization header from it.
2. **SMS source.** Blocked on a real number and gateway; reading the SMS OTP
   would additionally need a native module.
3. **The remaining parity batches** in `docs/PARITY.md` §10 (B1–B15), in rank
   order; most wait for one reference screenshot each.
4. **`autoResumedRef` re-arm.** `components/update-gate.tsx` sets it once and
   never clears it, so a second update in the same session does not auto-resume.
5. **Review the "fix soon" items** in `docs/REVIEW-3-VERDICT.md` (#2, #4 and
   the rest of the list).
6. **Device-check 0.6.28 (APK 57 / OTA `423490c0`).** Gboard image paste,
   picker send bar, notification previews, Instagram login, typing indicator,
   local photo fan-out, and view-once playback/share cleanup are unit- and
   server-tested only and need a real phone. Also still device-only from
   earlier batches: the notification service (inline reply, stacking, 1:1
   group layout, Instagram icon, history cleared on mute, MIUI contextual Open),
   clipboard paste, device-contact mentions, share-intent text, fullscreen
   Instagram WebView/password login, gallery pick/save, Wi-Fi-only updates,
   inline expo-video, pinch-zoom/swipe-down, upload progress ring, leave group,
   group admin sheet, chat keyboard gap, Discord captcha, view-once end to end,
   seen-by timing, viewer swipe, share-screen search, poll votes and the
   "sent a poll" notification, send-later end-to-end, and the first real clip pal coder job from a
   phone DM.
7. **Device-check 0.6.24+ visuals.** Instagram avatars after the server
   rebuild/unlock, reaction gallery, Gen Z prompt/toggle/palette and clip pal
   voice, smooth send animation, settings search.
8. **WhatsApp LID-only DM sends.** Private reply prefers the PN; a chat that
   only exposes a LID may fail to send, documented as a limitation.
9. **Local room media limits.** Albums/multiple attachments and voice/stickers
   are unsupported in local rooms; local view-once is unsupported; the lobby
   stays text-only.
10. **Provider "open DM" APIs for other bridges.** Telegram, Discord, Slack,
    Matrix and Instagram need bridge create-DM calls before enabling
    `private_reply` beyond WhatsApp.
11. **Direct Discord password re-login.** Re-logging in an existing dead Discord
    account with a password without deleting it first is not wired through the
    API.
12. **Clippy baseline.** 177 pre-existing clippy lints remain (0 new in 0.6.28
    batch code).
13. **iOS/TestFlight blocked.** No macOS/signing pipeline; desktop-app crate
    tests are skipped here because of disk space.
14. **Real-device checks for the post-0.6.28 batch.** Instagram reel inline
    playback + Reels entry (OTA `190bb6f6`, supersedes `c82840a2`), live
    WhatsApp call event and notification, and OTA pickup on the phone are not
    device-verified yet.
15. [x] **`fr` locale deployed.** Finished French translations merged in
    `55654d4` and shipped in final JS-only OTA `190bb6f6` (supersedes
    `c82840a2`); all 18 non-English mobile locales are translated and deployed.
16. **Full WhatsApp protocol calls (`baileys-voip`).** The quick fallback
    (Call button deep-link + call rows/notifications) is shipped; real
    protocol calls remain a future option awaiting Jáchym's decision.

## Post-0.6.28 — Jáchym's requests checklist (2026-12-20)

Status snapshot for the in-flight batch after 0.6.28 (APK 57 / OTA `423490c0`).
Every request Jáchym made is listed with its status; this checklist must be
kept updated as each item completes.

### DONE (committed on `beta`, tested, deployed / OTA where applicable)

1. [x] **IG login timeout after „hotovo" — fixed** (mobile 60 s timeouts + honest still-connecting + refetch `7d394f2`; bridge-meta async start/background sync + IG request timeout + events concurrency 1/425 retry `553783b`; server detached login start + 30/60 s timeouts + race-safe upsert `c87090e`).
2. [x] **Clip pal avatar same as clipspace-web** — `6ab091f` + OTA `eaa493e0…` (server-served avatar).
3. [x] **Attach sheet: removed „Paste photo from clipboard" tile** — `708494b`.
4. [x] **Send later tile enabled on empty composer + inline `composer.nothingToSchedule`** (`0919502`); actual scheduled send still device-check.
5. [x] **Attach sheet: removed „Voice note" tile, mic stays only in composer bar** — `708494b`.
6. [x] **Gen Z locale: Chats → „DMs 💬", lots of emoji (mobile + web)** — `329a3c5`.
7. [x] **Quick PIN allowed to be 4 digits (4–12)** — `3925c10`.
8. [x] **Settings search finds „language" (indexes section rows, translated labels, synonyms)** — `404631c` + `f753d5c`.
10. [x] **Voice recording bar — icons + pause/resume** — trash/pause-play/stop icons, real pause via `recorder.pause()`, timer freeze, `voice_note=true` on uploads incl. staged uploads, new keys `composer.pauseRecording`/`composer.resumeRecording` (`1cb3678`; mobile 1660 tests).
11. [x] **Voice notes sent as real voice notes** — `voice_note` carried end-to-end: contracts `MediaRef.voice_note`, server DB column+migration, upload parse, send/forward/scheduler/local fan-out, `kind:"voice"` + `voice_note:true` + `duration_ms`; WhatsApp PTT, bridge-chat voice, bridge-meta `broadcastVoice` (`1cb3678` + `ff8cd9c`; server 409, WA 211, bridge-chat 125, bridge-meta 136 tests).
12. [x] **Experimental settings crash — fixed** — gate capabilities guard + connected IG account passes gate, empty-page hop cap + repeated-cursor stop in feed/reels, local error boundary, kind-aware reels error copy; `bridge-meta` dist rebuilt on deploy (`48d403a`, independently verified; mobile 1667 tests).
15. [x] **Contact search + full chat-history search** — server metadata search (phone, username, nickname, name) + nickname + `sender_name` match, `SearchResponse.chats` hits; mobile `lib/contact-search.ts` wired into inbox filter + share picker, global search chat hits, in-chat debounced server search merged with local (`d065b6a`; server 412, mobile 1697, clippy 0 new).
17. [x] **Deploy + OTA done (2026-12-20 ~18:49–18:54)** — stack rebuilt & restarted at `d065b6a`: server binary sha256 `da1847a9…61ae`, contracts/client-core, web, WhatsApp bridge, bridge-chat, bridge-meta (dist rebuilt); DB backup `/tmp/opencode/server.db.pre-deploy-20261220-184959.bak`; health ok; migrations `media.voice_note` + `messages.client_id` applied on unlock; vault locked until Jáchym unlocks. OTA runtime 0.6.0 published on top of `eaa493e0`: id `1ec16399-765e-5c54-aff2-590ddca4e125`, createdAt `2026-12-20T17:54:38.450Z`, launch `_expo/static/js/android/index-960feec431a9b1eea989e80ead158148.hbc` (8,024,187 B), 49 assets, 9.93 MB; backup manifest `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-185324.json`; `latest.json` unchanged (0.6.28/57).
19. [x] **Deploy + OTA `12be2921` done (2026-12-20 ~23:23)** — released from clean worktree commit `e6e6db4` (Jáchym asked to release the current batch without the in-progress reels mobile work). Rebuilt & installed: server binary sha256 `a50d9946…97ea6`, contracts `index.js` `0173aae6…545`, bridge-meta `server.js` `f5386f30…8191e`, bridge-chat `4380ccff…57d6`, whatsapp-bridge `670ee9de…231a`, web BUILD_ID `70037d28…6e4` (`next build --webpack`), client-core rebuilt. DB backup `/tmp/opencode/server.db.pre-deploy-20261220-232313.bak` (+ consistent copy, integrity ok 1857 pages); restart `ppipac-stack.service` 23:23:32 CET active; `/api/v1/health` ok (0.4.27); web/bridge/chat/meta health 200; logs clean; new route `/api/v1/accounts/x/instagram/media?url=` → 401 unauth (exists); schema `media.voice_note` + `messages.client_id` present in clippal & jachymsolta (ockotajny migrates on next unlock). OTA 0.6.0 published on top of `1ec16399`: id `12be2921-30ec-5ba3-ab88-a9b96eb298b3`, createdAt `2026-12-20T22:24:29.479Z`, launch `_expo/static/js/android/index-489d33c28ef353517e19d728732f47c9.hbc` (9,338,971 B), 49 assets, 11.26 MB, 51 files; backup manifest `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-232356.json`; `latest.json` untouched (0.6.28/57); verified local/public HTTP 200. Delta translation of 7 `call.*` keys into 18 locales in `e6e6db4`. Vault locked after restart until Jáchym unlocks (PIN) and accepts OTA.

20. [x] **OTA `c82840a2` published (JS-only, 2026-12-20 ~23:42)** — on top of OTA `12be2921`: id `c82840a2-2ed2-5d99-afc3-6a6ca03720c2`, createdAt `2026-12-20T22:42:15.050Z`, launch `_expo/static/js/android/index-08cdea64e8503940da9aa7cf03e9ad7e.hbc` (9,346,256 B), 49 assets, 51 files, 11.25 MB; backup manifest `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-234127.json` (contains `12be2921`); `latest.json` untouched (0.6.28/57); services not restarted (`ppipac-stack.service` active since 23:23:32 CET); manifest on disk verified. Ships `8de97b9` + `57d0c02` inline Instagram reel playback/Reels entry + `02689a6` reels translations. Device OTA pickup pending.

21. [x] **Final OTA `190bb6f6` published (JS-only, 2026-12-20 ~23:58)** — published from `6d7add4`, supersedes OTA `c82840a2`, includes `55654d4` French translations: id `190bb6f6-edf5-568d-af07-4a9aa6c84e9e`, createdAt `2026-12-20T22:58:56.793Z`, launch `_expo/static/js/android/index-a3323d3cb7dc639c9416894855896a7b.hbc` (9,450,441 B), 49 assets, 11.37 MB, 51 files; backup manifest `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-235746.json` (+ assets backup); `latest.json` unchanged (0.6.28/57, sha256 `68dc8264…a5fe5`); services not restarted (`ppipac-stack.service` active since 23:23:32 CET); verified local + public HTTP 200 / hashes 50/50; updates endpoint serves the new id; readback manifest on disk matches `190bb6f6…` / `index-a3323d…hbc`. Full test matrix after `fr`: server 420 passed/1 ignored, mobile 131 files/1739 tests, bridge-meta 149, bridge-chat 125, whatsapp-bridge 212, contracts build+tsc, web tsc, locales 19×2029 keys parity, smoke 200/401. Device OTA pickup pending.

22. [x] **OTA manifest deep-link scheme fix (`749e761`) + JS-only OTA `96326b8b` published (2026-12-21 ~07:42)** — Jáchym's device Diagnostics → "Last app error" showed `Cannot make a deep link into a standalone app with no custom scheme defined`. Root cause: the OTA manifest `extra.expoClient` written by `apps/mobile/scripts/publish-ota.mjs` had only `{name, slug, version, sdkVersion}`; on OTA-launched bundles `expo-constants` returns that manifest's `extra.expoClient` as `Constants.expoConfig`, so `expo-linking`'s `resolveScheme` throws (build config `apps/mobile/app.json:5` already had `"scheme": "ppipac"` and the AndroidManifest intent filter already existed). Consumers: `expo-router` `link/linking.js` `createURL('/')` (try/catch) and `Unmatched.js` (unguarded), `expo-share-intent` `getScheme`; recorded by `apps/mobile/lib/crash-report.ts` `installCrashHandler` via `ErrorUtils.setGlobalHandler` → kv `ppipac.lastCrash.v1` → shown in `components/settings/device-section.tsx`. Fix `749e761` (`fix(ota): carry scheme and android/ios ids in OTA manifest expoClient`): `publish-ota.mjs` loads the resolved public Expo config via `npx expo config --type public --json`; new `apps/mobile/scripts/ota-manifest.mjs` with whitelisted `buildExpoClient` + `validateExpoClient` (throws if scheme / android.package / ios.bundleIdentifier mismatch app config); emitted `extra.expoClient`: name, slug, version, sdkVersion, runtimeVersion, scheme, orientation, platforms, android {package, versionCode, permissions, blockedPermissions, predictiveBackGestureEnabled}, ios {bundleIdentifier, supportsTablet, infoPlist}; deliberately excludes `hostUri`, `googleServicesFile`, full `extra`/`eas`, `plugins`, secrets; tests `apps/mobile/lib/ota-manifest.test.ts` (11 tests). No native rebuild / no version bump. Independent audit: required fields were `scheme` (missing, highest risk), `android.package`/`ios.bundleIdentifier` (missing), `runtimeVersion` (missing, used by device diagnostics `device-section.tsx:155-156`); `hostUri` must stay absent; `expo-updates` reads top-level manifest keys (unchanged shape). New OTA runtime 0.6.0: id `96326b8b-0ab8-5cd7-affe-3037bcadebdb`, createdAt `2026-12-21T06:42:02.389Z` (published from clean worktree at `749e761`; supersedes `190bb6f6…`), launch `_expo/static/js/android/index-11e6de1b7f74b06dace49e93a5d42846.hbc` (9,471,785 B), 49 assets / 50 entries, 51 files / 11.39 MB; all modes 664; hashes 50/50 local; verified live manifest `extra.expoClient.scheme == "ppipac"`, `runtimeVersion "0.6.0"`, `android.package`/`ios.bundleIdentifier` `dev.ppipac.mobile`, forbidden-key grep none; `/api/v1/updates/manifest` (local + public 200 multipart) serves the new id + scheme + runtime + ids; `latest.json` unchanged (0.6.28/57, sha256 `68dc8264…`); services not restarted (active since 23:23:32); backups `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261221-073110.json` + `/tmp/opencode/ota-0.6.0-android-pre-deploy-20261221-073110/`. Pending: device check — accept OTA `96326b8b`, restart, confirm Diagnostics no longer logs the deep-link error.

9. [x] **Translations — all 18 non-English mobile locales translated** (~1600–1660 English-placeholder keys replaced per locale; 2007 keys per locale, parity tests passing): `f7d9ac3` ru, `882420b` sk, `e41aa62` pl, `320f698` uk, `ddb9a04` de, `5393e22` cs, `29c9466` es, `ab89a6a` tr, `9bfc5a9` pt, `75ddc02` it, `5579be5` nl, `1392466` ja, `e2a872a` vi, `7c75f43` ko, `ee93623` zh, `e21cc0c` id, `7ef8952` genz, `55654d4` fr (2022 keys, 75 equal to English, merged 2026-12-20 23:54 CET). Builds on `ef95be1`/`31ede01`, `dc90444`, `dad669e`, `c97fc11`. Delta `call.*` (`e6e6db4`) and `reels.*` (`02689a6`) keys were translated in all 18 locales including `fr`. **Done/deployed:** `fr` (`55654d4`) shipped in final JS-only OTA `190bb6f6` (supersedes `c82840a2`); all 18 locales are translated and deployed.

23. [x] **Health watchdog (2026-12-21 ~21:45)** — new `scripts/ppipac-watchdog.mjs` (Node 20 ESM, no deps) + `deploy/systemd/ppipac-watchdog.{service,timer}` symlinked into `~/.config/systemd/user/`, daemon-reloaded, timer enabled/active (oneshot every 30 s, first run 45 s after start; `Nice=10`, `IOSchedulingClass=idle`, `TimeoutStartSec=120`, `StartLimitIntervalSec=0`). Checks stack liveness (server `/api/v1/health`, WhatsApp/chat/Meta bridge `/health`, web `/` status < 500; `stack-down` after 2 consecutive failed cycles; WhatsApp checks skipped while stack down), resolves watched usernames (`jachymsolta`, env `PPIPAC_WATCHDOG_USERS`) from `data/server.db` read-only and combines live WhatsApp bridge session status (`x-bridge-token`) with DB `whatsapp_status`; conditions `stack-down`/`whatsapp-logged-out` (priority 5, grace 0), `whatsapp-disconnected` (grace 180 s, usually locked vault after restart), `whatsapp-pairing` (grace 300 s), `whatsapp-status-unknown` (grace 60 s); alerts via ntfy JSON + `msmtp -a bot -t` mail + ppipac inbox DM (`agent-notify.mjs --user jachymsolta`, skipped for stack-down/if server down), dedup with 6 h reminders (`PPIPAC_WATCHDOG_REMIND_SECONDS`) and recovery notice `✅ ppipac zase funguje`; state `.run/ppipac-watchdog.json` atomic (only written on change), log `.run/ppipac-watchdog.log` (rotated 512 KB/1000 lines), lock `.run/ppipac-watchdog.lock` (stale 120 s), `--dry-run` writes nothing and prints JSON, `--state/--log/--simulate/--test-notify/--verbose`, grace env overrides. Tested: dry-run matched live reality (`stack=up wa=disconnected`, DB `connected`, pending started); simulated all condition ids/activation copy/dedup/reminder/recovery/grace pending/stack 2-fail streak/WA skip while stack down/DB failure/corrupt state repair/log rotation/fresh+stale lock; DB outage during an active condition leaves it untouched (no false recovery); `--simulate` without `--dry-run` refuses the live state; state-write failure exits 1; real `--test-notify "ppipac watchdog test"` → ntfy `ok`, inbox `ok`, mail `err` (Resend 550: API key domain not verified — external config, needs Jáchym to verify `bot.solta.tech` or issue a new key; watchdog tolerates the failure). Live true alert + recovery: first timer run 21:41:35 CET began `whatsapp-disconnected` pending (vault locked, live bridge `disconnected` vs DB `connected`), after 3 min grace the 21:45:04 CET run sent `alerts=1 sent=ntfy:ok,mail:err,inbox:ok`, state `alertCount=1`, `since=2026-12-21T20:41:35.654Z`; following runs logged `alerts=0` (dedup). After the vault was unlocked, the 21:52:19 CET run saw `wa=connected` and sent the recovery notice (`alerts=1 sent=ntfy:ok,mail:err,inbox:ok`), clearing `conditions`; later runs `alerts=0`. Docs: `docs/DEPLOYMENT.md` §9 Health watchdog.

### PENDING / IN PROGRESS
13. [x] **Send glitch — fixed (`8db7700`), review follow-ups all shipped:** idempotent sends via `client_id` (contracts/server/DB/echo), optimistic reconcile by `client_id`, stable row key, Reanimated send animation, typing-bar ghost fix (mobile 1683, server 410; independent review passed). Follow-ups: `4699d8b` atomic `client_id` claim + failed-row retry (server 416→420 tests, clippy 0 new), `2f62763` reconcile row preservation on page refetch, `7c9c8c8` send entrance only for local sends. Remaining: real-phone device-check.
14. [ ] **Instagram Reels — shipped and deployed; real-device check pending:** gate/loop hardening `48d403a`; bridge-meta `GET /accounts/:id/instagram/media?shortcode=` (shortcode→pk, 149 tests, `be1f662`); server `GET /api/v1/accounts/{id}/instagram/media?url=` + contract wrapper (420 tests, clippy 0 new, `7a0a236`) deployed in `e6e6db4`; mobile inline Instagram reel playback in chat (`8de97b9`, `expo-video` in `LinkPreviewCard`) + Reels entry from home action stack + follow-up `57d0c02` + 15 `reels.*` keys translated in 18 locales (`02689a6`) deployed via OTA `c82840a2` and still shipped in final OTA `190bb6f6`. No written independent review recorded; real-device inline playback + Reels entry check pending. Note: OTA `96326b8b` (2026-12-21, `749e761`) supersedes `190bb6f6` to fix the OTA-manifest deep-link crash; device pickup + Diagnostics confirmation pending (see DONE item 22).
16. [x] **WhatsApp calls through ppipac — backend + mobile shipped and deployed in `e6e6db4`:** bridge call events → `kind:"call"` message per call (missed/declined/answered, video flag, dedupe by `call_id`, unknown caller chat upsert, locked-vault replay silent, call notification copy; server 419 tests, WA bridge 212 tests, `7157e90`). Mobile Call button (`4073b37`: chat header, details sheet, contact profile sheet → `https://wa.me/<digits>` fallback `tel:`) + call message rows + 7 `call.*` i18n keys translated into 18 locales (`e6e6db4`) deployed 2026-12-20 ~23:23. Remaining: real-phone device-check (live call event/notification); full protocol calls via `baileys-voip` are not shipped and await Jáchym's decision.
18. [x] **Documentation rule:** every request + progress documented in TODO.md/DONE.md and verified against git log + on-disk OTA manifests at the end of the batch — checklist updated (`ff479ed`, `abe82b1`, `5edc98a`, this final audit), deploy `e6e6db4`/OTA `12be2921`, OTA `c82840a2`, and final OTA `190bb6f6` (with `fr`) recorded, real-device checks listed honestly. APK only if native changes.
24. [ ] **Custom emoji reaction palette — mobile shipped on `beta`, tested; device-check pending:** users can create/edit/enable/delete their own quick reactions (≤6) and picker emoji section (≤120) in Appearance → Custom emoji palette. Pure model `lib/custom-emoji-palette.ts` (normalize/parse/serialize compact JSON, VS16 canonicalization, dedupe, caps, explicit `{"deleted":true}` tombstone marker), reactive kv+server store `lib/custom-emoji-palette-store.ts` (kv `ppipac.customEmojiPalette.v1`, best-effort sync to pref `messaging.custom_emoji_palette`, local-wins merge documented, server adoption, tombstone removed after confirmed clear, serialized mutations/kv writes, corrupt-record recovery, stale-reply/account-epoch guard; logout/`clearSensitiveCaches` and server change drop the device-local copy without pushing `""`), editor `components/settings/emoji-palette-editor.tsx` (Sheet + searched grouped FlashList picker, target chips, removable chips, limits hint, back/backdrop/drag in picker return to editor, delete confirmation dialog only when saved, save preserves enabled flag), wired into `emoji-palette.ts`/`reaction-emoji.ts`/`message-actions-sheet.tsx`/`reaction-gallery.tsx` (custom quick wins over Gen Z/default; Facebook stays restricted; custom section prepended; search unchanged), Appearance row in `emoji-section.tsx` (+ reset clears it), generic prefs control `custom` skipped in `preference-rows.tsx` while `PREFERENCE_GROUPS` includes the key, settings search row/keyword (localized key), 26 new i18n keys in all 19 locales (en/cs natural; others translated/consistent). Mobile: `npx tsc --noEmit` clean, `npx vitest run` 133 files / 1784 tests passed. Web/desktop handled by a parallel agent.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): the hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; the API serves the same
  folder at `/downloads/*` (`DOWNLOAD_DIR`), so self-update does not depend on
  Caddy. `/dl` redirects to `/downloads/ppipac-mobile-latest.apk`.
- Desktop releases: `desktop-v0.1.1` is the first tag built entirely by
  `.github/workflows/desktop-release.yml` — linux-x86_64 (ubuntu-22.04, glibc
  2.35), linux-aarch64, macOS arm64/x86_64 and windows-x86_64 natively, each
  with a `.sha256` attached to the release. `desktop-v0.1.0` still carries only
  the locally built linux-x86_64 (glibc 2.39). Install once with
  `curl -fsSL https://ppipac.solta.tech/i | sh`; the app updates itself from
  GitHub when its binary lives in a writable directory. The desktop app is not
  in the `/downloads` self-update flow. The workflow refuses to publish when
  `apps/desktop/Cargo.toml` does not match the pushed tag.
- `deploy/run.sh` builds and starts the release server binary
  (`target/release/ppipac-server`), matching `deploy/systemd/ppipac-stack.sh`.
- `deploy/.env` is mode `0600`; never commit it.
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

## Useful docs

- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events.
- `docs/FEATURE-PARITY.md` — Beeper comparison.
- `docs/PARITY.md` — per-surface, per-mode parity matrix + the batch queue.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `docs/DESIGN-LANGUAGE.md` — visual system.
- `brand/INTEGRATION.md` — per-platform brand handoff.
