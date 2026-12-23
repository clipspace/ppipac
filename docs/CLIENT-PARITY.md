# Client parity matrix — mobile · web · desktop

Status: refreshed 2026-12-23 late evening on `beta` @ `87521f7` + docs (late
batch `4b34026..87521f7`: send reliability, Stories proxy, Slack/Discord
WebView login, Reels overlay/scrubber/retry UX, 17-locale i18n, 21:31 full
deploy; earlier Reels pager `4a20988`/`ce32b05`/`c0ead41` + i18n `882a5bf`;
experimental feed batch `c6e3eb2..a2a4670`; parity/final batch
`7570c3c..b654ed6`, desktop 0.1.4 `71a0032`, IG session persistence
`e9ae751..b654ed6`, deployed live 12:01 CET).
Policy lives in
[AGENTS.md](../AGENTS.md#repo-conventions):
**mobile is primary until the current app release is done; every chat-facing
change must be mirrored to web and desktop where sensible; skipped platforms
are recorded in [TODO.md](../TODO.md) and updated in the same batch.**

This file tracks **functional client parity**, not the visual reference
parity in [PARITY.md](PARITY.md) or the network/API ceilings in
[FEATURE-PARITY.md](FEATURE-PARITY.md). A server-side change that all clients
inherit is marked `Server`; it needs no per-client port.

Legend:

- **Yes** — shipped in the client on `beta` (tests in the named commits).
- **Partial** — some path works, but a documented piece is missing.
- **No** — not implemented in the client yet (backlog).
- **Mobile-only** — deliberately skipped on web/desktop; rationale below.
- **Server** — shared server/bridge behaviour; no client work required.

## 1. Matrix

| Feature | Mobile | Web | Desktop | Sensible on all? | Status / notes |
| --- | --- | --- | --- | --- | --- |
| Per-chat notification levels (`all` / `mentions` / `none`) | **Yes** | **Yes** | **Yes** | Yes | Server model, expiry, rules propagation and mention gating in `fc4384e`, `af372d7`; bridges in `8f875bf`, `42f4963`, `404905f`. Mobile `a28d4d6`, `ecdfd68`, `b2bc51a`. Web picker/API/hints/sound gating/indicators (`7570c3c`, `c131c43`); desktop picker/PATCH/legacy `muted`/hints/chime gating/`snoozed_until`/indicators (`bf5c65b`, `e802068`). |
| Server-side notification gating / rules / mute expiry | **Server** | **Server** | **Server** | n/a | Push/in-app suppression honours `notification_level`, mention-all and mute expiry; all clients read the same chat fields. |
| Unified **New chat** / directory search (`/directory/search`, `/chats/direct/start`) | **Yes** | **Yes** | **Yes** | Yes | Server `f1f66a5`, `cfd0d19`; bridges for WhatsApp/meta/chat across WhatsApp, Telegram, Discord, Slack, Matrix, Instagram (`1dae74e`, `ccf322b`, `73a9fc4`, `4f5165b`, `a42b5b5`, `8d496ab`). Mobile search across sources + SMS row/device contacts + ppipac fallback (`97906c2`, `59c34cd`, `2e11448`, `6ef6389`); web unified directory/start, SMS and ppipac (`7570c3c`, `c131c43`); desktop directory/start, `thread_id`, strict E.164 and error copy (`bf5c65b`, `e802068`). |
| `@all` in WhatsApp groups | **Yes** | **Yes** | **Yes** | Yes | Server/bridge/contracts `592c441`, `a80629a`; mobile virtualized mention list + `@all` row (`7281ce1`, `36feb4d`, `6b4ca14`). Web mentions picker/`@all` + global mentions-mode gating (`7570c3c`, `c131c43`); desktop mentions picker/`@all`, self-mention parity and word-boundary rules (`bf5c65b`, `e802068`). |
| Poll voters, including anonymous polls | **Yes** | **Yes** | **Yes** | Yes | Server/bridge keeps/names voters (`0f52715`, `a80629a`); mobile `3f951aa`, `36feb4d`; web `poll-card.tsx`/`polls.ts` + tests; desktop `Poll::voter_names_for_option` + view labels. |
| Instagram DM polls (read/vote; create unsupported) | **Yes** | **Yes** | **Yes** | Yes | Bridge ingest/vote + numeric expiry `3698be0`, `d80e116`, `6d02941`; mobile capability gating (`8150098`, `3bcf040`). Web poll capability gating + Instagram native voting (`7570c3c`, `c131c43`); desktop poll gating/IG voting (`bf5c65b`, `e802068`). |
| Custom emoji reaction palette | **Yes** | **Yes** | **Yes** | Yes | Mobile editor/store/apply (`1d0c4f9`, `aebc680`, `4a6f63d`); server pref validate `8ea9f9f`. Web palette + quick emojis + settings editor (`7570c3c`, `fcaf88e`); desktop palette + settings editor + `/react` route fix (`bf5c65b`, `e802068`); preference key registry `0c08a9b`. |
| WhatsApp LID merge, alias registration and deleted-chat sync hardening | **Server** | **Server** | **Server** | n/a | `5071120`, `0924b50`, `1867481`, `254d3bf`; also WhatsApp bridge no longer treats LID digits as phone numbers. LID-only DM send fallback remains a documented limit. |
| Send latch, idempotent `client_id`, failed-send retry/delete tombstones | **Yes** | **Yes** | **Yes** | Yes | Server idempotent `client_id` existed; mobile hardened duplicate sends, status/retry, saved-row merges and delete tombstones (`557bf2f`, `0deda98`, `a0e5c88`, `582d88f`), then retry latch, in-place retry, dedupe by `client_id`/`remote_id`/`media_group`, unconfirmed copy and focus-original UX (`1412923`, `7e06388`, `87521f7`). Server/bridge fixes (`4b34026`, `8392c7a`: ACK 120 s, no-remote-id expiry `unconfirmed`, retry refuses `remote_id`, media timeout 60 s, `client_id` echo merge, WA client_id dedupe/echo tagging) are shared. Web `client_id` latch, retry/delete, `send_error`, reconcile, `deleted_chat_ids`/WS (`7570c3c`, `c131c43`); desktop `client_id`/latch/reconcile, Retry/Delete, `send_error`, `deleted_chat_ids`/`chat.deleted` cleanup + canonical follow (`bf5c65b`, `e802068`). |
| Slack browser login via WebView session capture | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Workspace → web login, capture `xoxc` + `d` cookie, SSO hosts, manual fallback, 28 keys (`0190fec`, `08d4570`). Token/cookie live verify pending; web/desktop keep their existing account forms. |
| Discord browser login via WebView token capture | **Yes** | **Mobile-only** | **Mobile-only** | Not now | `discord.com/login`, hCaptcha hosts, localStorage token capture, manual/captcha/bot fallback, 23 keys (`cc4863e`, `3c63c1f`); bridge diagnostics `185395b`. hCaptcha/token storage live verify pending; web/desktop keep their existing forms. |
| Instagram Stories tray + viewer | **Yes** (server proxy + mobile UI) | **No** | **No** | Feed is mobile-only | Server proxy `790609d`, bridge-meta `78a4c0e`; mobile tray in Feed header/Reels button, segmented viewer auto-advance/hold/tap/swipe, local seen, SWR cache, 16 keys (`ea586e1`, `4a584bf`). Does not call IG seen API (local seen only); web/desktop have no Stories surface yet. |
| View-once unavailable stubs / false view-once labels | **Yes** | **Partial** | **Partial** | Yes | Server/mobile fix `dc11418`; web/desktop keep their existing viewer/reveal paths and inherit the clearer server metadata — device/UI check still open. |
| WhatsApp group all-read ticks + honest partial readers ("Seen by") | **Yes** | **Partial** | **Partial** | Yes | Server only marks a group message read when everyone read (`377e766`), recovers delivered on partial read (`f9a8c10`), mobile shows partial reader names (`859ab01`). Web/desktop inherit all-read aggregate ticks but do not render partial reader names yet. |
| Notification inline reply (Android) | **Yes** | **Mobile-only** | **Mobile-only** | No | Native `NotificationReply` module, headless/token generation, confirmation only after send result, empty-action drop (`d1488eb`, `250e1b2`, `703fec0`). No web/desktop OS-notification reply surface exists (web push actions n/a). |
| Custom in-app camera (photo/video) | **Yes** | **Mobile-only** | **Mobile-only** | No | `expo-camera` screen, permissions, size limits, recording abort/duration/temp cleanup (`c4d5c89`, `28c4780`, `4dcbfe5`). Web/desktop use files/pickers; native capture is a phone surface. |
| SMS source (`sms`) | **Yes** (gateway + UI) | **Partial** (text-only) | **Partial** (text-only) | Gateway mobile-only | Server gateway/queue + contracts (`0741e85`, `254d3bf`); Android native SMS module + setup/import/new-SMS (`94ae948`, `e7e5c0a`, `b2bc51a`). Web/desktop know the text-only source, show its chats and can send text through the generic composer (`bd7722b`); pairing/SIM/import is Android-only by design. Needs a new APK. |
| Instagram caption grouping (media + linked caption rows) | **Yes** | **Yes** | **Yes** | Yes | Server `caption_split` linked rows, retries/races and forward/rules/scheduler/retry handling (`d80e116`, `940cd93`); bridge/media upload (`3698be0`, `dd7860c`); mobile `mediaGroup` pairing + JPEG conversion (`8150098`, `3bcf040`, `8431dfa`). Web media+caption grouping, thread pairing and per-half retry (`7570c3c`, `c131c43`); desktop caption/thread pairing and per-half retry (`bf5c65b`, `e802068`). |
| Safe, localized send-error display (`raw_metadata.send_error`) | **Yes** | **Yes** | **Yes** | Yes | Server records a safe error code/message in `raw_metadata.send_error` (`8150098` contract change); mobile maps codes to fixed strings (`send-error.ts`, `e5e3997`) and never renders provider text verbatim. Web safe copy + 19 locales (`7570c3c`, `fcaf88e`); desktop safe error detail (`bf5c65b`, `e802068`, fixed English copy). |
| Instagram shared post/reel preview + carousel viewer | **Yes** | **Partial** | **Partial** | Yes | Shared post/reel media resolution server/bridge (`3698be0`, `d80e116`); mobile carousel viewer + hardened preview (`c5f258a`, `78a9869`). Web/desktop still lack the inline post carousel viewer (remaining gap). |
| Profile photos, initials fallback, composite Instagram group avatars | **Yes** | **Yes** | **No** | Yes | Bridge avatar refresh/composite avatars + honest misses (`3698be0`, `d80e116`, `bbbbfd6`, `1fbcdcb`, `1867481`); mobile cache-bust/retry (`8150098`, `3bcf040`, `582d88f`) plus search/avatar smoothness: stale-while-refresh New chat, stable keys/memo rows, InitialsAvatar under photo, `?s=` avatar variants, stale label gating, variant failure keys and token-keyed headers (`a313403`, `4c257db`); web profile photos + initials fallback (`b466e07`). Desktop carries `avatar_url` in models but does not render avatars yet (remaining gap). |
| YORD default appearance + appearance settings | **Yes** | **Yes** | **Yes** | Yes | Mobile default/migration/splash canvas (`a658591`, `e814bfb`, `3603396`); web YORD default + full appearance settings parity + boot/contrast fixes (`bb2d34e`, `02db981`); desktop YORD default, migration and light contrast (`a892e46`, `a59a6e8`). Desktop full settings parity vs web is partial; raster PNG icon/splash assets are still old palette. |
| Experimental multi-platform feed (Instagram + TikTok) + TikTok chats WebView fallback | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Mobile P1–P5 feed/mix/actions/gestures/cache/save (`c6e3eb2`, `ee582ff`, `e6d5956`, `f0ab7f4`, fixes `b186f7d`, `02e578b`, `b0750db`, `a2a4670`); server Instagram like/save endpoints (`1659020`), TikTok oEmbed (`cfd0d19`). Web/desktop deliberately skipped: gesture-first phone surface; server APIs are reusable later. |
| Experimental Reels full-screen TikTok/IG-style pager | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Full-bleed vertical FlatList paging (one reel/page, 60% viewability, active ±1 players/prefetch, shared playback arbiter/should-play predicate, cached URI first, loop/cover/poster/firstFrame/error handling); transparent top overlay (back/tabs/Filters/mute/TikTok inbox); IG-style white tabs/rail, no grey circles, right rail (avatar, heart+count with big→small flying heart 96dp→28.8dp, comment only when data, send, save if supported, more); bottom author/caption 3-line See more/less (+ CJK width weighting); tap pause/double-tap like/long-press actions; no horizontal swipe in Reels; Reels/Following mode persisted (`edd5d5b`); reliable video scrubber (RNGH event x, live seek, pause/resume, pending-seek guards: `491db20`, `bd0faa4`, `8e7562f`). Feed mode unchanged; source-agnostic mixed/TikTok posters allowed when IG is off (documented). `experimental.mixed.seeMore` i18n in 17 locales (`4a20988`, `ce32b05`, `c0ead41`, `882a5bf`, `5e683a4`, `7ac24ea`; 2328 mobile tests before late batch; new batch adds tests). Web/desktop skipped: gesture-first phone surface. |
| Data saver: compact/limit sync, size variants, Range/ETag, EXIF, cache GC, boot speed | **Yes** | **Partial** | **Partial** | Mostly server + mobile | Server `63f47eb`, `d334c83` (compact raw_metadata allowlist, sync cursor tie-break, size variants, conditional caching/range safety, EXIF orientation); mobile `e89f5dd`, `56fc947`, `fe32d5e`, `9ad01d4` wire compact/limit params, auto-download/save prefs, cache GC and faster boot. Web API supports `compact`/`limit`/`messages` flags and uses `messages:false` sync, but workspace does not opt into compact/size variants; desktop still uses full payloads. Both lack data-saver controls/avatar variants. |
| Custom emoji palette preference key in web/desktop registries | **Yes** | **Yes** | **Yes** | Yes | `0c08a9b` key validation/registry; superseded by palette editor/apply on web and desktop (`7570c3c`, `bf5c65b`). |
| WhatsApp LID-only DM send fallback / provider open-DM APIs | **Server** | **Server** | **Server** | n/a | Directory/direct-start APIs now let bridges resolve peers; `private_reply` remains WhatsApp-only until other bridges expose a safe open-DM route. |
| Reaction/like animation polish | **Yes** | **Mobile-only** | **Mobile-only** | No | Mobile Reanimated polish (`3c3e57d`, `599409d`, `a0e5c88`) refined in `06867ea`/`794f6e3` (bubble pulse, chip spring pop, 520 ms bottom-anchored burst, accepted-toggle gating, sheet `onClosed` cleanup, stale burst/recycle fixes); web/desktop use their existing lightweight UI. No semantic gap. |
| License FSL + adaptive `/i` `/i.ps1` installers + desktop 0.1.4 | **n/a** | **n/a** | **n/a** | n/a | `06915b3`, `cc7e1d9`, `53396bf` (0.1.3), `71a0032` (0.1.4, tag `desktop-v0.1.4`); cross-platform release/docs, not a chat parity item. |

## 2. Skipped-platform log (mobile-only rationale)

These are intentionally recorded in [TODO.md](../TODO.md) as skipped/backlog:

- **Notification inline reply**, **custom camera**, **SMS gateway pairing/import**,
  **experimental feed / full-screen Reels pager / TikTok chats / Instagram
  Stories**, and **Slack/Discord WebView browser login** are phone/native
  surfaces; web push notification actions are n/a (no OS action surface). The
  server side (SMS gateway queue and directory, feed like/save, Stories proxy
  and TikTok oEmbed) is shared so web/desktop can opt in later.
- **Reaction/like animation polish** is visual polish, not chat semantics.
- Web/desktop **are not required** to reproduce mobile-only gesture surfaces
  before the current mobile release is done; they remain listed under the
  web/desktop parity backlog below.

## 3. Web/desktop parity backlog (remaining)

Desktop 0.1.4 and the web parity commits (live since 2026-12-23 12:01 CET,
`BUILD_ID` `Zdp45oH8QwJPaiPuh8UT3`) shipped mute levels, unified New chat,
send resilience, `@all`/mentions picker, custom emoji palette, caption pairing
and Instagram poll voting. Remaining:

1. **Desktop:** profile photos/avatars, inline Instagram carousel viewer,
   partial group "Seen by" reader names, data-saver sync params/size variants
   (and desktop full settings parity vs web where still short).
2. **Web:** partial group "Seen by" reader names, data-saver compact/limit sync
   wiring + size variants/avatar variants, inline Instagram carousel viewer.
3. **Both:** post/reel carousel viewer polish, device/UI QA of the new parity
   surfaces; web experimental feed/TikTok chats, native SMS gateway, camera and
   notification inline reply stay mobile-only (web push actions n/a).
4. **Ops/parity follow-ups:** full stack deployed 2026-12-23 21:31 CET
   (backup `/tmp/opencode/ppipac-deploy-20261223T213100Z/`; server +
   contracts + 3 bridges; health OK); unlock vault PIN and verify/re-add/re-log
   Instagram (16:55 backup has 1 connected `instagram` row,
   `credentials_version` 31; session persistence fix + `c2e4c9f` HD media fix
   live); APK 58 installed (0.7.0/58/runtime 0.7.0, Play Protect workaround
   documented); desktop host `jachym-desktop` offline for 0.1.4 self-update
   (`ppipac-desktop --self-update`); Resend mail domain/key; PNG icon/splash
   assets + YORD logo choice pending (`docs/branding/yord` untracked); release
   keystore; live device QA of Slack/Discord WebView logins, Stories,
   Reels/scrubber/retry UX and earlier feed/WebView fixes; optional view-once
   archive setting/UI note; optional cleanup of historical duplicate WhatsApp
   media rows. Known limits: saved failed rows without `client_id` not
   retryable (needs server message-id retry/backfill or `remote_id`/
   `has_remote_id` exposure); old duplicate rows with different `remote_id`s
   not hidden; WA bridge `client_id` dedupe in-memory only and chat/meta
   bridges ignore `client_id`; IG Stories local seen only (no IG seen API).

## 4. Verification notes

- Client status was checked against the `beta` tree after `87521f7` and the
  commits named in the matrix; late batch `4b34026..87521f7` (send reliability
  + Slack/Discord WebView login + Stories proxy/UI + Reels overlay/scrubber/
  retry UX + 17-locale i18n) plus earlier Reels pager
  `4a20988`/`ce32b05`/`c0ead41` + i18n `882a5bf` (2328 mobile tests before
  late batch; new commits add tests); parity batch `7570c3c..b654ed6` (web
  `7570c3c`/`c131c43`/`fcaf88e`, desktop `bf5c65b`/`e802068`/`71a0032`, mobile
  `a313403`/`4c257db`, IG session `e9ae751`/`32f0032`/`0655ecb`/`b654ed6`) plus
  afternoon mobile like polish `06867ea`/`794f6e3` and manifest cache-bust
  `e6a5fed`. Prior full matrix: server 575 tests (1 ignored), bridge-meta 236
  tests, whatsapp-bridge 276 tests. Desktop 0.1.4 `71a0032` tag `desktop-v0.1.4`
  release published with 5 platform assets (10 files incl. `.sha256`); host
  `jachym-desktop` offline so update pending.
- Mobile release `3f91812` (0.7.0 / versionCode 58 / runtime 0.7.0) APK
  `ppipac-mobile-0.7.0-beta.apk`
  (SHA-256 `8f2f98e8995f1b147b1a048bd4127f56d7fb579b695142c9a288c5a874c87007`,
  debug cert matching prior releases). Latest OTA runtime 0.7.0: final OTA
  republished after `7e06388` (public manifest observed at doc time still
  `89610273-d564-57cb-ad13-f0c5cffa0f91`, 10.53 MB bundle, 11.85 MB total;
  published 17:48 after `c0ead41`; includes `4a20988`, `ce32b05`, `c0ead41`,
  `882a5bf`), superseding `202c4c43` and `56abe4f9` (and earlier `b829c3cc`);
  0.6.0 OTA `0b4343ed` intact. Public `latest.json` serves 0.7.0 / 58; Caddy
  `/downloads/*` now sends no-store for `latest.json` and no-cache for OTA
  manifests (APK keeps 4 h cache), verified public + loopback. Devices on
  0.6.28 need manual APK install (no OTA across runtime); 5G skips auto Wi-Fi
  update checks (connect Wi-Fi for OTA JS after APK 58); existing cached phone
  entries need cache clear/heuristic expiry. APK 58 is installed on Jáchym's
  phone (confirmed 0.7.0/58/runtime 0.7.0/JS `56abe4f9`, then newer OTA);
  Play Protect workaround documented (SMS permissions trigger block; disable
  scan or `adb install -r`).
- Stack last deployed 2026-12-23 21:31 CET (backup
  `/tmp/opencode/ppipac-deploy-20261223T213100Z/`) with server + contracts + 3
  bridges: `4b34026`/`8392c7a` send reliability, `790609d`/`78a4c0e` IG
  Stories, `a62beca`/`02335d9` voice audio kind alias, `185395b` Discord 50035
  diagnostics, `e422a9b` view-once quote stub, `8b30d7d` clip pal avatar
  (already 16:55); health OK; vault locked pending Jáchym's PIN unlock. Prior
  full deploy was 16:55 CET from `8b30d7d` (backup
  `/tmp/opencode/ppipac-deploy-20261223-165155/`, stale avatar cache moved to
  `/tmp/opencode/ppipac-clippal-avatar-20261223-163241/`); before that 12:01:33
  CET from `b654ed6` (server + contracts + web, `BUILD_ID`
  `Zdp45oH8QwJPaiPuh8UT3`, meta/other bridges), migrations `last_error_code` +
  `credentials_version`, internal credentials routes auth-verified (401 without
  token, public `/internal` 404), web root 200, `/i.ps1` 200. The 16:55 deploy
  backup has 1 connected `instagram` row (`credentials_version` 31) +
  credentials file (noon DB was empty), so after unlock verify/re-add/re-login
  IG if the session does not resume. Passkey spinner = old APK ≤49 native
  patch; APK 58 installed (if 58 still spins, collect device logs). See
  [DONE.md](../DONE.md).
- Device-only checks (SMS module, camera, inline reply, mute propagation,
  New chat, search/avatar smoothness, experimental feed/WebView, Reels pager,
  Instagram Stories, Slack/Discord WebView login, scrubber/retry UX, YORD
  splash/icon) remain in [TODO.md](../TODO.md).
