# Client parity matrix — mobile · web · desktop

2027-01-01 final batch: **WhatsApp pairing recovery + Android (ppipac),
native private replies, encrypted-only storage, web mobile parity and quiet
logo-only loading; deploy `063719`, OTA `95ca137d`, desktop 0.2.13**.
- **WhatsApp pairing (web + mobile + server + bridge, functional/UX parity):**
  bridge `6d7823d9` fixes `browser.ts` Chrome-tuple-vs-indexed-Android and
  Baileys 7.2.3 iteration so the linked device announces
  `companion_platform_id="1"` / `Android (ppipac)` via the Baileys patch
  (`services/whatsapp-bridge/patches/baileys+7.2.3.patch`, postinstall/prebuild,
  Dockerfile copies before `npm ci`), QR Android index 9, stable code/live
  socket on idempotent start even `replace:true`, explicit refresh, expiry
  `expired`/`pairing_expired`, timeout/401 wipe, stop/abandon and per-user
  isolation; bridge APIs `getPairingState`/`subscribePairing`/`replayPairing`/
  `refreshPairing`/`abandonPairing`, HTTP `/sessions/:user/pairing[/refresh|
  replay|abandon]`, state phase/code/phone_number/issued_at/expires_at/
  last_error/error_code/can_refresh/updated_at, replay `pairing_code`/`qr`;
  bridge tests **34 files / 421** + typecheck/build. Server `bd419f93` adds
  owner-only no-store `GET /api/v1/whatsapp/pairing` (`WhatsAppPairing`:
  phase/active/code/phone_number/expires_at/retryable/error/error_code/
  device_name/linked_device_name/updated_at), `POST /pairing/{refresh,
  subscribe,abandon}`, WS replay `pairing_state`+`pairing_code`, idempotent
  same-number valid code, linked `409 already_linked` unless explicit
  `replace:true`, stop/abandon clear, DB persists only active/valid code never
  logged, restart `unavailable`/retryable, error mapping, cooldown/isolation;
  tests **916 passed / 0 failed / 1 ignored** (917 with encrypted batch). Web
  `e18c3802` and mobile `ec45ea8d`+`2275385a` remove silent refresh/wipe, keep
  stable code full TTL with countdown/progress, explicit Get new code/New
  code/QR/Stop, preserve phone input, recover via GET+subscribe/WS replay on
  open/reconnect/focus/visibility/online (mobile foreground/QR polling),
  phase/label from server `linked_device_name` (no invented Android), friendly
  errors already_linked/unlink/unsupported/locked/rate-limit/network; web 29
  `connect.*` keys ×19 tests 83/1209, mobile 18 keys ×19 tests 253/3396 +
  review hardening (phone country format, snapshot apply/out-of-order guard,
  unmount abandon). Existing linked sessions keep old label until fresh unlink
  + re-pair; `damura30` can retry after deploy; live WhatsApp Android (ppipac)
  display acceptance not device-tested; fallback `WA_BROWSER=web`.
- **Native private replies (mobile + web + desktop + server + bridge):** old
  clients baked `> Sender: text` because server rejected cross-chat `reply_to`
  (live message `ed26ffc5…` delivered/read with `reply_to NULL`). Server
  `c38b114f` send/scheduled accept `private_reply_message_id` (mutually
  exclusive `reply_to`), validate DM target + source group message + peer via
  LID/PN aliases, errors `invalid_private_reply`/`private_reply_not_group`/
  `private_reply_not_direct`/`private_reply_self`/`private_reply_peer_mismatch`,
  unsupported `409 private_reply_unsupported` details `fallback:"text_prefix"`,
  stores real cross-chat `reply_to` + encrypted `quoted_snapshot` with
  `private_reply` flag, source_chat_id/title, sender id/name, message id/
  remote id/kind/
  text, media flags, view-once/deleted redacted), hydration flagged cross-chat
  target/flat source fields, bridge `reply_to_chat_remote_id`/
  `reply_to_participant`/`reply_to_snapshot` sanitized; tests 902 pass/1
  ignored/1 flaky isolated pass. Bridge `2c47fbcd`+`ab66ea4e` explicit
  `contextInfo` (`stanzaId`, source `remoteJid`, `participant`, sanitized
  `quotedMessage`), cache hit preferred/cache-miss snapshot fallback, polls
  synthetic quoted key, normal/same-chat unchanged, JID/alias normalization,
  view-once/deleted/media safe snapshots, mock parity; tests **33 files / 408**
  + build/typecheck; real-device QA pending. Web `cfaff485` Reply privately
  opens/reuses DM via `openDirectChatFromMessage`, composer quote state, sends
  `private_reply_message_id` (scheduled too), outbox persists idempotency/
  snapshot, 409/legacy fallback once same `client_id` clean localized prefix
  without raw `>`, hydrated/raw quote cards sender·group with media/voice/
  view-once icons, tap jump `/app/chat/<source>?message=<id>` or toast, legacy
  `> ...` styled blockquote, 24 keys ×19; tests 76/1146. Mobile `f715a89a`
  snapshot into DM composer reply state, `private_reply_message_id` via normal
  send/outbox (snapshot local stripped on wire), offline retry same `client_id`,
  fallback once persisted, quote cards/jump/legacy blockquote, 8 keys ×19;
  tests 250 files/3370. Desktop `898ca704` Reply privately action (group
  incoming WhatsApp only, `Capability::PrivateReply`) →
  `POST /chats/direct/from-message`, composer quote state,
  `private_reply_message_id` via outbox/retry/offline, quote cards/jump/legacy
  blockquote, 409 fallback clean prefixed message, API/models
  `open_direct_chat_from_message` + snapshot parsing; tests core 245+26+6/app
  96/ffi 22 (later totals differ). Desktop has no scheduled
  `private_reply_message_id` flow (recorded caveat).
- **Encrypted-only storage (server + mobile + web + desktop):** plain mode
  removed on all surfaces; live only plain account `clippal` (5 human accounts
  encrypted). Server/contracts/scripts `2d668da2` remove Plain enum/vault/
  branches/`open_plain`/plain_mode fields, register/setup require encrypted
  vault (`400 encrypted_required`), legacy plain login/session `403
  plain_migration_required`, `POST /auth/migrate-storage`, DB users rebuild
  `CHECK(storage_mode='encrypted')` + `legacy_plain`; clippal startup
  `assistant::bootstrap` uses `data/assistant.key` (0600, 32 B master never
  logged) + Argon2id server-managed vault (`kek_source:"server"`, auto-unlocked
  in memory), re-encrypts 206 messages/26 media PPIPAC1/rules/SMS/credentials/
  schedules/reminders idempotently/crash-safely; clip-pal scripts use loopback
  `AGENT_TOKEN` `/internal/agent/clip-pal/{messages,context,media}` +
  `/internal/agent/users`/`gen-z` (`scripts/lib/clip-pal-server.mjs`, no direct
  DB/media reads, `--db/--server-db` removed, server must run); tests **917
  passed / 0 failed / 1 ignored**, node scripts 10/10, contracts typecheck/
  OpenAPI. **Losing `data/assistant.key` loses clippal history.** Web
  `5458d36a` removes `StorageModeFieldset`, always encrypted register/setup/
  `encryptedAccountFields`, rejects legacy plain user/vault
  `encrypted_storage_required`, legacy sessions blocked with guidance no
  delete, cache/outbox sealed-only (unsealed cache rejected/removed, plaintext
  outbox envelopes/media rejected), i18n ×19 `auth.encryptedRequired`; tests 86
  files/1235. Mobile `834407d1` register always `storage_mode:"encrypted"` (no
  mode/segmented/warning), auth/restore/unlock/lock/auto-lock/status/account/
  details/Drive/server-backup encrypted-only, legacy plain vault blocked with
  migration message no open/wipe, i18n ×19 `auth.plainMigrationRequired`/
  `err.encryptedRequired`/backup keys; tests 255 files/3411; mobile local cache/
  outbox/notification payload sealing remains a separate gap. Desktop
  `df329981` removes `StorageMode::Plain`/`Vault::Plain`, register always
  encrypted password+PIN, plain login/session `EncryptedStorageRequired`
  friendly migration, old plain `desktop.json` refused in memory not deleted,
  cache always sealed, plain labels/gates removed; tests core 249+28+6/app
  101/ffi 22. `/api/v1/export` decrypted JSON product decision pending user.
- **Web mobile visual parity (V1–V3, desktop preserved):** V1 `e1dd2c9e` shell
  MobileBar removed, inbox search pill + 5 tabs All/Unread/Archived/Starred/
  Snoozed, quiet empty, long-press sheet, 60 px FAB + 48 px action pills clip
  pal/New chat/Connect source/Mark all read, Starred/Pin, mobile More hidden;
  floating dock capsule 12 px inset/56 px/r28/accent pill/13 px label Messages
  `/app`/clip pal/Settings/Account sheet omitting Experimental; desktop spine/
  rail/3-pane preserved. V2 `8fdbe642` 52 px safe-area header avatar/title→
  details, 28 px sender avatar/name in groups, 1 px/10 px spacing, compact
  56×36 borderless typing bubble, hidden mobile action pill + long-press/
  context sheet, 44 px borderless composer pill attach/camera in-pill, mobile
  schedule via attach menu, filled accent mic; call button omitted no web call
  handler; desktop preserved; tests 78/1164. V3 `8ae5c9ef` auth underline Field
  + signal/pink button + Change-server `/setup`, unlock no letterhead/tagline,
  LegalLinks subtle all viewports, TranslationFeedback hidden `<md`,
  serverURL+language order, settings 54 px header/search/grouped 56 px index +
  `/app/settings/[section]` panels reachable with anchors & Drive `?drive=`
  redirects preserving hash/query; desktop long-scroll preserved `md+`; loading
  PpipacMark spectacles 1.4 s breathe no bar; web quick-PIN/biometric absence
  and boxed register/setup fields are recorded caveats; tests 83/1208.
- **Quiet logo-only loading (all three clients):** mobile `9b67623d`
  (BootScreen/layout/update/restore running, PpipacMark, hidden a11y, reduce
  motion; tests 250/3369), web `2ed37f58` (LoadingScreen logo-only +
  `app/loading.tsx`, hidden load copy, a11y; tests 76/1146), desktop `170ee058`
  (Screen::Loading vector spectacles `app/loading.rs`, title ppipac,
  theme-aware accent/ink, breathing 1.4 s, reduce motion; app 109); rule
  `63105d5f` `docs/UI-GUIDELINES.md` + root/web AGENTS/design/CLIENT-PARITY/
  TODO links.
- **Deploys/releases:** web deploy 2027-01-01 06:37:19 CET, backup
  `/tmp/opencode/ppipac-deploy-20270101-063719`, server sha `835989c3…` tests
  917/0/1 ignored, bridge 34/421 + Baileys patch runtime verified
  `getPairingCodePlatform(["ppipac","Android","13"])` →
  `{"id":"1","display":"Android (ppipac)"}`, web BUILD_ID
  **`ArkcGmoZvWgoRkPU5PPhr`** (86 files/1235, 22 routes, markers connect./
  private_reply/encrypted_required/Encrypted/system.activity/PpipacMark/
  navigator.share/pollStateRules/transcribeMessage/plain_migration_required/
  migrate-storage); clippal migration verified (206 rows/26 files, users CHECK
  encrypted 6/6 legacy_plain 0, clippal vault `kek_source:server`, 208
  messages/206 encrypted, 26/26 media PPIPAC1, `encryption_migrated_v1`,
  internal agent routes no token logged, decrypted media hash matches
  pre-migration backup, agent alive; human vaults/sessions unchanged incl.
  `damura30` `pairing_expired`; stack PIDs alive health 200 ports 18090-18103,
  whisper ready, logs clean, Caddy unchanged; public health/showcase/Laravel/OTA
  0.9.4/latest 0.9.6-66/`/dl`/`/i`/i.sh OK; `app.ppipac.solta.tech` NXDOMAIN;
  WA pairing APIs unauth 401; plain register 400 user count 6; restart locked →
  PIN unlock). OTA runtime 0.9.4 latest
  **`95ca137d-c1ec-5198-a51b-12e1532e80c5`**, createdAt
  `2027-01-01T05:34:49.907Z`, bundle 12,284,244 B, hash
  `63187P-CaGOf0jsgMdUiISdBVfCEJ0ICtLWDrfTw0_w`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-private-wa-encrypted`; APK
  0.9.6/66 unchanged. Desktop **0.2.13** `9f4bde9c`, tag `desktop-v0.2.13`,
  workflow `53095149554` 5/5, 14 assets, tests core 249+28+6/app 109/ffi 22,
  linux sha/`--help`/`--check-update` verified, host self-update pending.
- **Promo (delivered):** business plan HTML 15 pages/38 sources (207,402 B) +
  summary and promo pack (`promo/promo-page.html` 209,824 B, `promo/
  promo-scripts.md` 24,472 B, vertical/horizontal/Orbit MP4s: 1080×1920 15 s,
  1920×1080 20 s, 1080×1920 15 s; H.264 High yuv420p + AAC LC stereo 44.1 kHz
  30 fps, ffprobe clean; built locally HTML/CSS/SVG → Playwright Chromium
  frames → ffmpeg + JS ambient audio after AI video generator insufficient
  credits; copies in `/tmp/opencode/`, not public, videos untracked) emailed
  via `msmtp -a bot --from=jachym@solta.tech` exit 0: business plan mail
  (HTML body + attachments) and promo pack mail (19.69 MB, HTML+plain body +
  page + scripts + 3 MP4s MIME base64).
- **Open/skips:** `/api/v1/export` decrypted JSON decision pending; mobile
  local cache/outbox/notification payload sealing gap; existing linked WA
  sessions keep Chrome label until fresh unlink+re-pair; live Android (ppipac)
  label + real-device private reply QA pending; `damura30` retry after deploy;
  desktop no scheduled private reply; web quick-PIN/biometric absent;
  register/setup boxed; `app.ppipac.solta.tech` NXDOMAIN + djt-group DNS;
  Cloudflare TTL; desktop host self-update; Orbit threads-search/QA/budget;
  Blood waiting; daily digest findings pending; skips pending OK (desktop mic
  recording, Android-only OS notification avatars, feed/reels absent web/
  desktop, Linux desktop share clipboard fallback).

2027-01-01 batch: **"Chat updated." system-message fix on mobile+web+desktop
(bridge-meta + server cleanup migration), desktop 0.2.12, OTA `eff06d3f`, web
deploy `lvZ_L8AlUstCZflI-mE-y`**.
- **"Chat updated." fix (functional + UX parity on all three clients):**
  - **Root cause:** Instagram `action_log` rows fell back to bridge-meta
    `instagram-user/session.ts:3120` `text: description ?? "Chat updated."`;
    live row was exact 13-byte `Chat updated.` beside old `Just You` row
    (screenshot: Instagram chat `lezeni🐒`, 20:37 CET).
  - **bridge-meta `91385b68`:** `instagram-user/action-log.ts` trims and
    detects generic placeholders, classifies activity, dedupes; session skips
    missing/blank/generic action_log (marked seen/cursor advances) and emits
    meaningful trimmed descriptions with `activity_type`/`activity_id`/
    `activity_actor_ids`/`activity_target_ids` metadata deduped across polls/
    reconnects; no other fallback in services; tests 26 files/353 + tsc build.
  - **server `14b422fe` + `b1e4fe8f`:** ingest (live/locked queue/history/
    import/forward/local) drops `Chat updated` variants + raw `[xma_*]`
    placeholders, keeps meaningful text; `UserStorage::open` plain startup and
    encrypted unlock migration v2 decrypts `kind=system`, hard-deletes generic
    `Chat updated` rows, recomputes `last_message_at`, reduces unread, clears
    dangling `reply_to`, bumps `updated_at`, no plaintext logs (tests **894
    passed / 0 failed / 1 ignored**); compact metadata allowlist preserves
    `activity_type`, `activity_id`, `activity_actor_ids`,
    `activity_actor_names`, `activity_target_ids`, `activity_target_names`,
    `actor_name`, `target_name` bounded/trimmed, WS same allowlist + compact
    tests (tests **896 passed / 0 failed / 1 ignored**).
  - **mobile `9e307e03`:** `lib/system-message.ts` hides legacy generic/empty/
    emoji/technical/path rows, maps `activity_type` (joined/added/left/title/
    photo/disappearing/pinned/theme/nickname/created/call) to localized
    `message.activity.*` (12–13 keys ×19 locales) with actor/target names;
    `message-row.tsx` hides rows + centered subtle divider with icon/a11y;
    conversation/format/preview snippets exclude placeholders; raw-metadata
    whitelist keeps `activity_*`; tests 249 files/3344.
  - **web `e291f0d5`:** `lib/system-message.ts` same hide/localize/sanitize
    control/bidi/bound length; `message-item.tsx` centered muted YORD divider
    with icon, role=status/aria, RTL `dir=auto`, no action controls;
    `groupMessages` drops hidden rows without orphan day separators; cache
    preserves kind/text/activity metadata; 13 `system.activity.*` ×19 locales;
    tests 72 files/1114.
  - **desktop `ef584068`:** core `system_activity.rs` hides generic/emoji/
    technical rows, classifies metadata/text activities with English labels/
    icon hints, sanitizes/bounds; view centered muted divider (glyph+rules,
    wrap, no bubble/avatar), skips hidden before day/grouping, view-once stub
    preserved, no reply/react/thread/share actions on system rows; tests core
    243+26+6 / app 82 / ffi 22, fmt clean.
- **Releases/deploys:** OTA runtime 0.9.4 latest
  **`eff06d3f-ec89-5ab3-a039-79a802593d6f`** created
  `2026-12-31T23:12:02.772Z`, bundle 12,261,134 B, hash
  `nLss6kbhQd_12ilHYDpeooFz595TtWoq5k6YcJd0Pig`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-chat-updated`; web deploy
  `20270101-000936`, backup `/tmp/opencode/ppipac-deploy-20270101-000936`,
  BUILD_ID **`lvZ_L8AlUstCZflI-mE-y`**, server sha `6a82d7c9…`, meta dist
  rebuilt, stack PIDs server 2133185 / wa 2133194 / chat 2133198 / meta
  2133202 / snap 2133206 / web 2133209 / clip-pal 2133220, health 200; vault
  locked after restart → PIN unlock triggers `migration_legacy_placeholders_v2`
  cleanup (DB read-only: 2 target chats, 0 visible plaintext `Chat updated`,
  unread_negative 0); DM `chat-updated-deploy-20270101-000936`; desktop
  **0.2.12** `3b07685e`, tag `desktop-v0.2.12`, workflow `53054093670`
  success 5/5, 14 assets, linux sha/`--help`/`--check-update` verified, host
  self-update pending. Note `/tmp/opencode/ppipac-deploy-latest` symlink is
  stale (points to `20261231-132444`); final backup is `20270101-000936`.
- **Mail/docs:** mail works via `msmtp -a bot --from=jachym@solta.tech`
  (earlier default `bot.solta.tech` From was unauthorized 550); completion
  email sent 2027-01-01; README updated (`c81a4cb2`), beta-design README
  `dba8461b`.
- **Quiet UI rule (docs-only):** icon/logo-first, text-last rule for all
  three clients written in `docs/UI-GUIDELINES.md` and linked from `AGENTS.md`,
  `apps/web/AGENTS.md`, `docs/DESIGN-LANGUAGE.md`: loading/splash = ppipac or
  Šolta.tech mark + subtle indicator with no copy walls; empty/error/offline/
  permission/queued/sync = one icon + at most one short action; review
  checklist included. App loading-screen code is handled in the parallel
  loading-screen batch.
- **Remaining/open:** Orbit threads-search JS pending + QA/budget (worktree
  HEAD `dba8461b`; `threads-search.html/.css` uncommitted); Blood plan waiting;
  parity skips pending user OK (desktop mic recording, OS notification avatars
  Android-only, feed/reels absent web/desktop, Linux share clipboard fallback);
  Laravel DNS blockers; Cloudflare TTL; desktop host self-update; vault unlock
  live tests; daily digest security findings pending; `app.ppipac.solta.tech`
  NXDOMAIN.

2026-12-31 third batch: **Share option on mobile+web+desktop, desktop 0.2.11,
OTA 0.9.4 `02b68568`, web Share deploy**.
- **Share option (functional + UX parity on all three clients):**
  - Mobile `6523a4a4`: `lib/share.ts` payload builders (text/context + deep
    link `ppipac://chat/<id>?message=<id>`, poll, vCard, chat info, link, feed;
    Android appends URL, iOS uses `url`); media cached URI or download with
    progress → `expo-sharing`, fallback text/link; 17 new i18n keys ×19
    locales; `MessageActionsSheet` prominent **Share / Sdílet** row after
    Reply/Copy for text/photo/media/video/voice/poll/link/reel/transcript +
    media viewer, voice bubble/transcript header, feed cards/reels/actions/
    viewer, IG post/reel cards, link previews, poll, contact/member sheets,
    chat details; `share.preparing` spinner, cancel/error friendly; 248 files /
    3324 tests.
  - Web `0c082f72`: `lib/share.ts` Web Share API (`navigator.share` +
    `navigator.canShare`) + clipboard fallback (`shared/copied/aborted/
    failed`); permalinks `/app/chat/{id}?message=...`; Share in message
    actions, poll card, link preview, chat list menu, details/chat+contact,
    member sheet, avatar photo viewer, media lightbox, voice transcript,
    landing; 10 new i18n keys ×19 locales; 70 files / 1091 tests.
  - Desktop `86cd4899`: `core/share.rs` payload builders + `ShareAction`
    (`Copied`/`Shared`/`Unavailable`/`Failed`), truncation/control-char
    sanitize, vCard escaping, async clipboard + confirmation/error toast;
    Share/Share link in message actions, media cards, voice/transcript, poll,
    Details/contact; Linux desktop has no native OS share sheet → copies
    payload/link + toast; core 231+26+6 / app 78 / ffi 22, fmt clean.
- **Releases/deploys:** OTA runtime 0.9.4 latest
  `02b68568-b570-5278-ad4b-924ef6b8c62f` created
  `2026-12-31T20:08:25.423Z`, bundle 12,247,313 B, hash
  `b4uO9-h1SR_7FSlFhzQLr1zkH2ihB9OpouLzaBADEpY`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-share` (supersedes `4c2a558f…`,
  mobile proxy fix included); web deploy Share 2026-12-31 21:08:04 CET,
  backup `/tmp/opencode/ppipac-deploy-20261231-210804`, BUILD_ID
  `WYb9abX2ZldqHuOh6ULJ9` (tsc clean 70/1091, markers
  `navigator.share`/`canShare`/`share.copied/failed/unsupported`/`?message=`),
  server/bridges unchanged from `7d843f23` sha `d75d2d15…`, stack PIDs server
  1987180, wa 1987183, web 1987201, chat 1987186, meta 1987190, snap 1987193,
  clip-pal 1987207, health 200, whisper `ready=true`, vault locked after
  restart → PIN, DM `web-share-deploy-20261231-210804`; desktop **0.2.11**
  `a9f01a50`, tag `desktop-v0.2.11`, workflow `53031276895` success 5/5,
  release 14 assets, tests core 231+26+6 / app 78 / ffi 22, linux
  sha/`--help`/`--check-update` verified, host self-update pending.
- **Feed proxy deploy (recorded below; correction):** 2026-12-31 18:45:39 CET,
  backup `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…`
  with `instagram/media/stream`, `stream_url`/`media_proxy_url`,
  `upstream_expired`; tests 889 passed / 1 flaky retention (passes isolated) /
  1 ignored, 3 new proxy tests pass; proxy auth smoke 401/400/401
  expired/tampered/502 expired/404 foreign account OK; live Range 206 not
  smoke-tested (vault locked → bridge-meta IG disconnected — unlock PIN); web
  BUILD_ID unchanged then `j2dldlZpPMrBpbTCv12ZW`.
- **Orbit `beta-design` pending:** last committed HEAD `e1b377cd` (chat-extras
  prototype, pushed `origin/beta-design`); remaining uncommitted worktree
  files in `/home/jachym/ai_slop/ppipac-beta-design` (not lost; pending final
  integration/QA agent repeatedly rate-limited): modular CSS split
  `base/components/index/overlays/performance/screens` + `web/css/components/
  overlays`, photos `sq-*`, `threads-search.html` + vendor, `qrcode-generator`
  vendor. QA report / 82-item checklist full verification pending; budget
  checker aggregate fails though index entry passes; real backend wiring,
  calls placeholder, real device/T-Mobile not measured. Blood 0.0.28
  `~/.blood`, worktree `/home/jachym/ai_slop/ppipac-blood` branch `blood-port`
  `cfb0814e` pushed, plan `blood/BLOOD-PORT-PLAN.md`, smoke VM tests 2/2; no
  actual Rust port yet (waits user go-ahead); clang/lld/wasm-ld/Vulkan/
  wgpu-native blocker.
- **Parity skips recorded with reason + user OK pending:** desktop microphone
  recording/countdown; OS notification avatars Android-only; feed/reels UI
  absent on web+desktop (server proxy shared); Linux desktop no native OS
  share sheet → clipboard+toast (Share implemented; §2).
- **Open/validation:** vault unlock live tests (STT transcribe live UI, IG
  Range 206 through proxy); bad poll `73a3848e…` heal-write observed? (reads
  normalize); Cloudflare TTL `/dl` stale 0.9.5 until TTL,
  `/build/assets`/OTA cache TTL; Laravel DNS blockers; desktop host offline
  self-update; Blood toolchain; daily digest security findings ack; earlier
  open items remain.

2026-12-31 second batch (later): **voice recording + transcription across
mobile/web/desktop, poll false-close fix, Android notification avatars, reels
unmute + proxy, typing bubble, placeholder heal; APK 0.9.6/66, desktop
0.2.8/0.2.9/0.2.10, OTA 0.9.4 `4c2a558f`, live deploys**.
- **Voice recording/playback:** mobile `827a7e9a` (live 32-bar waveform via
  `isMeteringEnabled` metering + peaks JSON ≤64, elapsed/countdown `0:56`,
  pause/resume + dimmed overlay, 700 ms min, 60 s auto-stop + 5 s haptic,
  waveform+duration upload through outbox, bubble peaks + tap-to-seek/
  fallback; 6 keys ×19; 243 files/3227 tests); web `03427ecc` (`AnalyserNode`
  28-bar waveform, `MediaRecorder` pause/resume + `RecordingClock`, `0:56`
  countdown, min/max, waveform/duration upload via
  `mediaUploadFields`/outbox/scheduled; 6 keys ×19; 66/1022); desktop
  `338b3012` (playback via Symphonia m4a/AAC/mp3/ogg/wav/flac + runtime
  `oxideav-sysaudio`, play/pause, waveform progress/click-seek/elapsed/total,
  loading/unsupported/error, cross-track pause, server waveform/transcription
  wired; deps Symphonia MPL-2.0 + oxideav-sysaudio/dlsym/oscall MIT; core
  214+26+6 / app 67 / ffi 22). **Skip:** desktop microphone recording/capture
  + countdown not implemented (needs mic capture permission/encoder);
  playback/waveform/seek present — recorded here + `TODO.md`, **user OK
  pending**.
- **Voice transcription:** server `26d8fd99` + `6124dc8a` (providers
  `PPIPAC_STT_PROVIDER=whisper|gemini|google|mock|none`, auto
  whisper→gemini→google→disabled; local `whisper-cli` b5907 + `ggml-base.bin`
  checksum-verified in gitignored `.tools/whisper/`, flite smoke; Gemini
  `gemini-transcribe-1` free tier + Google Cloud V1 60 min/month free + mock;
  `POST /messages/{id}/transcribe` 202/200/423/400 `not_audio`/413
  `audio_too_large`/400 `audio_too_long`/400 `transient_media`; `GET
  /transcript` `{message_id,status,text,language,error}` `none|pending|ready|
  failed|unavailable`; encrypted at rest `transcription_enc` AAD
  `media.transcription:<media_id>` + legacy plaintext auto-encrypt; transient
  view-once/deleted/expired rejected (`transient_media`; hidden/deleted media
  state or left chat returns `404`); ffmpeg 16k mono whitelist, default 20 MiB
  / 5 min / 120 s limits (Google Speech V1 effective sync caps 10 MiB / 60 s),
  semaphore 2, single-flight, WS `message.updated`; server 886 passed/0 failed/1 ignored; live env whisper paths, log
  `provider=whisper ready=true`). Clients: mobile `263e0a58` (Transcribe/
  Přepisuji…/transcript disclosure/copy/share, POST/GET, 1.75 s×60 s poll + WS
  merge, 18 keys ×19; 245/3277); web `386ff99b` (`VoicePlayer` disclosure/
  transcribe states, polling 1.75 s×30, 23 `voice.*` ×19; 68/1063); desktop
  `deeeb438` (voice card transcribe/loading/error/copy/share, API helpers,
  polling, recovery/focus, 501 unsupported; core 220+26+6 / app 75 / ffi 22).
  Deployed server+web 15:46:47 backup
  `/tmp/opencode/ppipac-deploy-20261231-154647`, web BUILD_ID
  `j2dldlZpPMrBpbTCv12ZW`, server sha `e31acdb8…`; OTA `09c4510a-76d7-541a-
  aea3-93fe12c1fa70` (bundle 12,180,334 B, hash
  `3__kheAWY_5eqhSNhR8mBjRnqoIVSPWjfGZDbaPtmuk`, backup `pre-transcribe`);
  desktop 0.2.10 `53ef4db3` workflow 52985262204 5/5, 14 assets.
- **WhatsApp polls false closed:** server `ea616e21` (capability matrix
  `poll_capabilities`/`normalize_for_source`; close requires source/owner +
  successful bridge else 409/error no local mutation; create/send reject
  unsupported expiry; `heal_stale_polls` re-encrypt safe; heal on
  unlock/startup + broadcast; 873/1 ignored); mobile `797815bd` (source-aware
  helpers, WhatsApp always open/votable, IG/Discord/Telegram/Matrix respected,
  composer omit expiry; 243/3231); web `b4565e37` (source-aware, composer
  hides expiry + strip; 66/1030); desktop `b0f6ac8e` (source-aware helpers/
  view/composer; core 218+26+6 / app 68 / ffi 22). Deployed 13:24:44 backup
  `/tmp/opencode/ppipac-deploy-20261231-132444`; web BUILD_ID
  `G6Q2oOIJT7teRnBmsBfPV` (with server avatar push `b28d3010`); vault unlocked
  12:48Z; live bad poll `73a3848e…` heal write unobserved but reads normalize
  via `get_message`.
- **Android notification sender avatars:** server `b28d3010` (all notify paths
  signed `avatar`+`sender_avatar`, lock-safe routes, ETag/Cache-Control/304 UA
  `ppipac-notifications`; 872/1 ignored); native `730e295b` (bounded backoff
  retries, per-sender URL persisted/reused, latest push repairs row, group
  never uses chat icon as sender photo, shortcut Person icon, summary icon,
  `setImportant(true)`, relaxed repost, 1:1 fallback; Kotlin 25 tests +
  compile); JS `516efa9d` (canonicalize signed `sender_avatar`/`avatar` to API
  routes, aliases, preserve/merge on seed eviction, fallback
  sender→participant→API→last-good→direct chat, never group composite;
  243/3241); requires APK 0.9.6/66. **Skip:** OS notification avatars are
  Android-native only (web Notification single icon, desktop chat-level, iOS
  no MessagingStyle) — recorded here + `TODO.md`, **user OK pending**.
- **Reels/feed:** default unmuted mobile `00d677a7` (`InstagramPostViewer`
  `useFeedSound`, default on/persisted/no reset; inline cards muted; 241/3194)
  + main backport `3f8b4458` pushed `origin/main` (old
  `instagram-reels.tsx`; 125/1647); web `7b599a12` (media-lightbox attempts
  unmuted play, `NotAllowedError` fallback muted + localized
  `media.tapToUnmute` ×19, first gesture unmutes, manual mute wins; 64/989;
  deploy 10:37:17 backup `/tmp/opencode/ppipac-deploy-20261231-103717`, BUILD
  `3XSN6qGYo7qd2h3loBMe-`); desktop has no video/reels surface → **skip**.
  Feed reel `UnknownHost` proxy server `7d843f23` (`GET
  /api/v1/instagram/media/stream` Bearer or signed token 24 h, Range 206/416,
  `Accept-Encoding: identity`, 512 MiB/timeouts, SSRF HTTPS allowlist
  `*.fbcdn.net`/`*.cdninstagram.com`/`*.fbsbx.com` + private/loopback reject +
  redirect DNS check max 3, refresh via bridge
  `GET /accounts/{id}/instagram/media?shortcode=` 10 min cache / 502
  `upstream_expired`; feed/reels/stories media gains `stream_url`/
  `media_proxy_url`, feed/reel items also gain `shortcode`/`media_id`/
  `permalink`; 889 passed / 1 flaky retention (passes isolated) / 1
  ignored, 3 new proxy tests pass; deploy 18:45:39 backup
  `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…`,
  proxy auth/smoke OK, vault locked after restart → unlock PIN, bridge-meta IG
  disconnected while locked, live Range 206 not smoke-tested due locked, web
  BUILD unchanged `j2dldlZpPMrBpbTCv12ZW`); mobile `9ad9af83` (proxy preferred
  relative/signed/fallback CDN, cache uses proxy, cache invalidate/re-key/
  refresh on retry, friendly Exo/Java error mapper
  offline/expired/notFound/unsupported/generic for reels + video-player, real
  retry refetch post + pool/cache update + remount + spinner, Open in
  Instagram permalink, 4 keys ×19; 246/3303); OTA
  `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` created 17:46:53Z, bundle 12,219,078
  B hash `RWtRLk-ncWBjq7jhJDzJz_KcqnbdxDQMDbXUp6d34xqc` (backup
  `pre-feed-proxy`), runtime 0.9.4. **Skip:** web/desktop have no feed/reels
  UI; server proxy shared for future.
- **Typing indicator:** mobile `931923ce` (per-user `lib/typing-state.ts` 5 s
  TTL/6 s visibility, own filter, cleanup, header dots removed, typing bubble
  as inverted FlashList header above composer incl empty chat/keyboard/RTL/
  reduced motion/group avatar names, `chat.typingOne/Two/Many` ×19;
  241/3188); web `b7e47e71` (per-user map, bubble in scroll log above
  composer, group names, `role=status`, near-bottom scroll, i18n ×19;
  63/973); desktop `ec7a2eba` (`TypingStore` per-chat/user + TTL, header
  removed, 3-dot canvas bubble at end `message_list` incl empty, group avatar/
  name, reduce-motion static, labels typing…/X is typing…/X and Y…/N people…;
  core 210+26+6 / app 52 / ffi 22; shipped in 0.2.8).
- **Reel placeholder heal:** mobile `f87ce043` (`needsCanonicalHeal` all
  rows/pages, `canonicalHealSignature` in `staleHeadKey`/`headFetchRef`,
  canonical beats seeds, late seed replay safe, spinner + neutral
  `media.notificationPlaceholder` "Loading attachment…"/"Načítám přílohu…"
  ×19; 241/3193); web `5d02d9e3` (all-rows `isHeadStale` scan,
  `canonicalHealSignature` dedupe, seed merge, loading status + i18n ×19;
  63/982); desktop `7f3b6d44` (retry failed media bounded backoff/dedupe on
  chat open/focus/foreground/`SyncDone` + canonical heal; core 213+26+6 / app
  56 / ffi 22); desktop no notification seed path.
- **Versions/deploys:** OTA runtime 0.9.4 latest `4c2a558f…`; APK **0.9.6/66**
  (`146a6be1`, APK 47,367,770 B sha256
  `a0ef26a5388af202622894a3fb8f6a0bfdb4514e5eff65fb62e56767f22155f1`, debug
  cert `fac61745…` same, release `mobile-v0.9.6-beta`, backup
  `/tmp/opencode/apk-0.9.5-backup-20261231-133506`; Cloudflare bare `/dl`
  stale 0.9.5 until TTL, self-updater OK); desktop **0.2.8** `3af7c6e3`,
  **0.2.9** `4f906172` (workflow 52963631046 5/5, 14 assets), **0.2.10**
  `53ef4db3` (workflow 52985262204 5/5, 14 assets). Web deploys: 02:58:48
  backup 025658 `5e3VNuDHYzo_434RWFB8B`; 10:11:33 101133
  `KbqGHeSluTL1EZ1hQxjul`; 10:37:17 103717 `3XSN6qGYo7qd2h3loBMe-`; 13:24:44
  132444 `G6Q2oOIJT7teRnBmsBfPV`; 15:46:47 154647
  `j2dldlZpPMrBpbTCv12ZW`; 18:45:39 184539 server proxy BUILD unchanged;
  backups symlink `/tmp/opencode/ppipac-deploy-latest` (currently →132444 at
  docs write); cleanup freed ~25.6G (185G used/26G free after; `df -h /` at
  docs write 194G used/17G free, 93%). Laravel countdown `4bbaf41`
  (`2027-01-01T13:00+01:00` live on ppipac+clipspace), Caddy perf backup
  `Caddyfile.bak-20261231-115133`, immutable `/build/assets/*` + OTA
  `assets/_expo/static/js/android/*`; Cloudflare TTL caveat; earlier Laravel
  DNS blockers remain.
- **Orbit `beta-design` / Blood `blood-port` (separate branches, not in beta
  runtime):** Orbit standalone "Orbit / Soft Signal" worktree
  `/home/jachym/ai_slop/ppipac-beta-design`, HEAD `e1b377cd` =
  `origin/beta-design` at docs verification (chat-extras prototype committed
  `e1b377cd`; Kotlin Compose 50 components/catalog, JS engine, catalog 48
  components, index/prototypes, Rust Axum mock backend 13/13, docs/checklist
  82 items, budget checker); **pending:** uncommitted CSS-split/
  threads-search/qrcode-vendor/photos files still in worktree at verification,
  full 82-check QA report, real backend wiring, WebRTC/calls placeholder, no
  real device/60fps/T-Mobile measurement, aggregate budget fail (index
  passes). Blood 0.0.28 installed `~/.blood`, branch `blood-port`
  worktree `/home/jachym/ai_slop/ppipac-blood` commit `cfb0814e` pushed
  (`origin/blood-port`), plan 186,609 LOC/82 files, smoke VM test 2/2; blocker
  no clang/lld/wasm-ld/Vulkan/wgpu-native, Rust port not started.
- **Parity skips recorded with concrete reason + user OK pending:** desktop
  mic recording/capture + countdown; OS notification avatars Android-only;
  feed/reels surface absent on web+desktop (proxy shared). Earlier skipped
  platforms remain listed in §2 with **user OK pending**.
- **Open/validation:** vault unlock PIN after 18:45 deploy → live
  transcription + IG reconnect + Range 206 smoke; bad poll `73a3848e…`
  heal-write unobserved (reads normalize); desktop host offline self-update;
  Cloudflare TTL; Laravel DNS blockers; Orbit follow-up + QA; Blood toolchain;
  user skip acknowledgments; daily social digest ack; earlier open items remain.

2026-12-31 release/web/Laravel batch: **web YORD redesign deployed, mobile
0.9.5/65 + runtime 0.9.4 OTA `927a8b55`, desktop 0.2.6/0.2.7 released, Laravel
websites live**. Mandatory parity rule is codified (`40428852`) in
[AGENTS.md](../AGENTS.md#repo-conventions) and
[apps/web/AGENTS.md](../apps/web/AGENTS.md): every mobile request/change/fix/
design change MUST be checked and implemented on desktop AND web in the same
batch; skip only a platform that genuinely cannot support it with gap +
concrete reason in `TODO.md` + this file plus explicit user OK. Pre-finish
checklist: functional parity, UX/design-language parity, tests, docs, release/
build; skipped platforms currently listed in §2 still have **user OK pending**.
- **Web redesign** `cc573a79..64c0375b` (~74 commits) to mobile YORD language:
  docs `docs/WEB-MOBILE-DESIGN-LANGUAGE.md`, `WEB-DESIGN-AUDIT.md`,
  `WEB-PARITY-AUDIT.md`, `WEB-A11Y-AUDIT.md`, `WEB-DESIGN-REVIEW.md`,
  `WEB-CODE-REVIEW.md`, `WEB-PARITY-REAUDIT.md`; guard test
  `apps/web/lib/design-language.test.ts` (`39a6afb0`); screenshot harness
  `150bd15f` (Chromium binary missing); i18n `bf38d311` +52 keys (2,295 keys
  each/19 locales, 0 missing refs). Landed YORD tokens/palettes/dock/compact
  bubbles 79%/20/9-6-8; chat list, conversation/bubbles, pill composer,
  Beeper polls (multi checkbox/round single/voters/footer/directory), media
  cards/lightbox/bounded placeholder, thread/reactions, details/members/group
  admin/media, workspace offline banner/encrypted cache hydration/offline
  unlock, settings hub/search/Genz/feedback/automation, sources/connections/WA
  pairing, Drive backup/server gate/restore/offload, rules/saved/legal/auth/
  register/setup/unlock, a11y. Security/cache F1/F2/G (`f0c87aac`,
  `a444a50f`, `2fdda53c`, `64c0375b`): lock/logout timeout+zeroize, DEK-sealed
  cache/outbox, reject plaintext downgrade, authoritative empty chat list wins,
  poll settled-ballot voting, view-once privacy, link-preview gating, URL
  allowlists, KDF caps, login fail-closed, Drive OAuth allowlist. Tests: web
  `tsc --noEmit` clean, vitest **62 files / 963 tests**, `next build` success
  (Next 16.5.0 Turbopack, 22 static pages; local test BUILD_ID
  `WGkM4SOFVXSLyAkvJu70A`, production deploy BUILD_ID
  `5e3VNuDHYzo_434RWFB8B`).
- **Web deploy 2026-12-31 02:58:48 CET:** backup
  `/tmp/opencode/ppipac-deploy-20261231-025658` (`latest` symlink 349M), stack
  MainPID 966454; server 966461:18090, WA 966469:18091, chat 966474:18101,
  meta 966477:18102, snap 966484:18103, web 966494:18092, clip-pal 966498;
  health 200; vault locked → PIN unlock; DM sent (queued+push). Server/bridges
  unchanged from `82adaba2`; only web rebuilt. `app.ppipac.solta.tech` still
  NXDOMAIN (Jáchym DNS/tunnel blocker); new web verified via Caddy `:18099`
  Host; `ppipac.solta.tech/` serves Laravel showcase with legacy `/api/*`,
  `/ws`, `/downloads/*`, `/dl`, `/i*` preserved.
- **Laravel websites:** `/home/jachym/ai_slop/clipspace-laravel` `9c83bc4`
  (49 tests/527 assertions), containers `clipspace-laravel-web-1`:8001 and
  `clipspace-laravel-web-ppipac-1`:8002, Caddy `/home/jachym/web/Caddyfile`
  backups `Caddyfile.bak-20261230-223038` + `/tmp/opencode/…` + `ask.py`
  allowlist; live `clipspace.solta.tech` new Laravel + `ppipac.solta.tech`
  showcase/legacy; old/dead `clipspace.djt-group.com` old Vercel,
  `ppipac.djt-group.com` dead CNAME (TLS EOF), `app.ppipac.solta.tech`
  NXDOMAIN. Jáchym blockers/steps: Cloudflare DNS/tunnel ingress for
  `app.ppipac.solta.tech`, GoDaddy→Cloudflare + Vercel removal for djt-group,
  tunnel ingress `127.0.0.1:18099`, AAAA alternative
  `2a00:1028:8392:3156:ba85:84ff:fea0:afd5`; DM/ask sent
  `laravel-dns-blockers-20261230` (agent-notify ok; phone/mail failed).
- **Mobile 0.9.5/65** (`9fff73c0`, runtimeVersion `0.9.4`, APK 47,330,226 B
  sha `086651e4…`, debug cert `fac61745…`, arm64-v8a; release
  `mobile-v0.9.5-beta`) + **OTA runtime 0.9.4** `927a8b55-267b-526e-a0ee-
  0dfa9098a6e5` (`2026-12-31T01:57:27.746Z`, 12,107,002 B sha b64url
  `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal`); APK rollback
  backup `/tmp/opencode/apk-0.9.4-backup-20261231-031026`; bare `/dl` +
  `/downloads/ppipac-mobile-latest.apk` Cloudflare edge HIT old 0.9.4 until
  TTL (~3h15m from 03:10 CET; self-updater unaffected). Tests: mobile **239
  files / 3171 tests**, tsc clean, Kotlin **20/20**.
- **Desktop 0.2.6** (`bb3f59d8`, 14 assets, CI 52832249337 success after
  macos-arm64 rerun) and **0.2.7** (`94f35351`, tag `desktop-v0.2.7`, CI
  52882618016 success 5 platforms, 14 assets): auto-update parity `92b327de`,
  bounded placeholder `bffe8c1d`, poll/composer Beeper + sender avatars/IG
  identity/muted privacy `b99e2fea`, offline unlock/encrypted cache + backup
  gate `65fb38fc`/`e8af3698`; tests core 204+26+6/app 52/ffi 22, fmt clean;
  host `jachym-desktop` offline self-update untested.
- **Closed this batch:** web/desktop poll card, web seen-by readers, web link
  previews, web/desktop offline unlock + encrypted cache, desktop backup gate/
  connect/run, desktop auto-update parity, mobile accounts `OfflineBanner`,
  mobile poll `directory`. **Still open:** desktop full Drive restore/offload/
  retention/media UI + remaining P1s (see §3), web P2 residuals listed in §3
  (`RequireAuth` query/hash signedOut redirect, duplicate
  `components/poll-voters.ts`, scheduler mentions/`mention_all` dropped,
  `appearance-preview` tail-corner mirror, nested cards in external settings,
  residual a11y/raw error copy, browser pass), public `app.ppipac.solta.tech`
  DNS/tunnel, Cloudflare edge cache TTL, Laravel djt-group domains, msmtp/
  Twilio ask failures, vault PIN manual, real device/OTP/IPv6/Drive OAuth
  live tests, 5,501 old WA group rows replay, Wookie saved name after
  app-state sync, Snapchat live validation.

2026-12-30 parity rule update: **client parity is now mandatory** — every
mobile request (change, feature, fix or design change) must be checked and
implemented on desktop AND web in the same batch; "where sensible" is gone.
Any skip needs a recorded gap + concrete reason in `TODO.md` and this file plus
explicit user acknowledgment. Pre-finish checklist (functional parity,
UX/design-language parity, tests, docs, release/OTA/desktop version/web build)
is in [AGENTS.md](../AGENTS.md#repo-conventions) and
[apps/web/AGENTS.md](../apps/web/AGENTS.md). Web design-language redesign is
in progress (web-owned docs/WEB-* + `apps/web/DESIGN-NOTES.md`). Latest gaps
still open under the stricter rule: web/desktop poll card redesign not ported
(web/desktop poll UI untouched), desktop sender-avatar rendering (`avatar_url`
carried in models, avatars not drawn), mobile accounts screen missing
`OfflineBanner`, and mobile poll `directory` prop not wired from message-row.

2026-12-30 later batch (deployed 13:28 CET; OTA + desktop 0.2.5 released):
live deploy backup `/tmp/opencode/ppipac-deploy-20261230-132825` (`latest`
symlink); PIDs server 136163:18090, WA 136172:18091, chat 136178:18101, meta
136182:18102, snapchat 136186:18103, web 136189:18092 BUILD_ID
`M9uuBRtdQN5gb-JsTAPp52`, clip-pal 136204; `WA_BROWSER=android`,
`WA_DEVICE_NAME` unset (default `ppipac` → label `Android (ppipac)`); health
200/logs clean, public health 200, latest 0.9.4/64, `/dl` 47,299,470 B; vault
locked post-restart; `origin/beta` = `5f138815`; DM queued/push. OTA 0.9.4
republished `c8552e46-9530-5198-aa16-e232669f1d82`, createdAt
`2026-12-30T12:32:23.256Z`, bundle 12,099,322 B sha b64url
`tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets (prior `b0fca453…`/
`e2b32709…`; backup `/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`;
markers `message.queued`, poll symbols, `decideRestoreFailure`,
`offline.unlockLocal`, `Reconnecting…`, `hasSenderIdentity`, `backup.server`,
`offline.outboxSendNow`; APK/latest unchanged 0.9.4/64 sha `86a43321…`; old
manifests 200). Batch: WA pairing crash fix (pino `.level`/WASM Noise),
`replace:true` pairing wipe-old-creds/fresh code/`already linked`, bridge+
server `reconnecting` state with monotonic `sequence`/grace and subtle clients
with stale-status filter (`9253b1a4`, `1f76f666`, `1defb6ce`); mobile
Beeper-like poll card with square multi-choice/round single-choice
(`90fd4cd7`, web/desktop poll UI untouched gap); queue-first sending on mobile
(201 `pending` uncertain kept queued same `client_id`, `unconfirmed`/retryable
failed auto-requeue, status-0 retryable, subtle copy) + server
`dispatch_uncertain`/`claim_pending_retry`/`claim_failed_retry` single-flight
reclaim + web/desktop parity (`12e26b99`, `bb420e0c`, `e2b6451f`); auto-offline
startup + local offline unlock / offline banner (`03710787`; accounts screen
OfflineBanner gap); IG group sender avatars/emoji names (`29d714ef`,
`c9f7de2b`, `b1e4875d`). Power outage ~11:36–12:46 CET: `ppipac-stack.service`
was disabled; started manually and user unit now enabled + linger so reboots
auto-start. Desktop 0.2.5 released `5f138815` (tag `desktop-v0.2.5`, 14
assets, workflow 52750417672; host offline). Tests: mobile **238 files / 3130
tests**, server **855 / 1 ignored**, whatsapp-bridge **378**, bridge-meta
**344**, bridge-chat **214**, snapchat-bridge **140**, web **50 files / 600
tests** + build, desktop core **159** (+21 `api_mock`, +6 `update_fixture`) /
app **44** / ffi **22**. Open validation: unlock PIN → test WA pairing replace
+ Android (`ppipac`) label, offline startup/offline unlock, send queue outage
behavior, poll card, IG avatars/emoji names, Wookie app-state resync (+ re-pair
if sync keys invalid); real Google OAuth test/restore/offload; Laravel websites
local project awaits DNS/Vercel/Cloudflare switch; 5,501 old empty-sender rows
replay; server/web flaky tests; Snapchat real-account; live WA pin; mail 550;
desktop host offline; web/desktop poll UI gap; accounts OfflineBanner gap; poll
`directory` prop not wired.

2026-12-30 06:03 CET batch: **mobile 0.9.4 / 64 / runtime 0.9.4 released**
(`63238ca9`, tag `mobile-v0.9.4-beta`, APK 47,299,470 B sha256
`86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`, OTA
`e2b32709-9eed-5ba8-a12d-1c5cf9b47c03`, latest 0.9.4/64) and **deployed live
2026-12-30 06:03 CET** (backup `/tmp/opencode/ppipac-deploy-20261230-055530`;
PIDs server 608211:18090, WA 608215:18091, chat 608225:18101, meta
608228:18102, snapchat 608231:18103, web 608234:18092 BUILD_ID
`gPAanGAJmMPIFl_mgdIVY`, clip 608243; all health 200, vault locked, legacy
`.bak` `jachymsolta` 2 files pending unlock; public health 200, backup routes
401 unauth; DM sent `deploy-63238ca9`; independent verification all 8 groups
PASS). Shipped: Android notification own inline-reply thread/reply nonce/
instant chat seed/pending store/reliable sender avatars + clear on logout;
reply quote snapshots (mobile/web/desktop); chat photo auto-download +
progress (mobile); Reels preload 5 ahead (mobile); GIF comments (mobile only,
bridge-meta/server shared); Wookie/saved contact names `saved>verified>notify`
+ app-state resync + `alias_ids` (mobile/web/desktop via shared server);
Google-only backups + forced server backup move/delete (web+mobile; desktop
gap) + Drive restore/offload (web+mobile; desktop gap); update-flow manifest
5xx transient/no same-build reinstall. Tests: server ~838 (flaky isolated)/1
ignored, whatsapp-bridge 360, bridge-meta 25 files/342, mobile 233 files/3067,
web 49 files/584 + build, desktop 239. Open validation: unlock PIN → legacy
`.bak` auto-move/forced modal + app-state resync/Wookie (+ re-pair if keys
invalid) + WA/IG reconnect; install APK 0.9.4 device QA (notifications own
reply/instant/avatars, photo progress, Reels preload, GIF comments, quote,
backup modal/logout clear, Wookie); real Google OAuth restore/offload test;
5,501 old empty-sender history rows replay; server/web flaky tests; Laravel
websites local project awaits DNS/Vercel/Cloudflare switch; Snapchat
real-account; live WA pin; mail 550; desktop host offline.

2026-12-28 evening: Google Drive file backup part A and Instagram feed fixes 1-6
deployed live 18:55 CET at `127e9c88`; mobile got them in OTA 0.9.3
`182f39ff-2dd3-55e5-a0f7-6c1db9aae1d0` (21:50 CET, backup
`/home/jachym/ppipac-handoff/zaloha-ota-20261228-215054`). Feed stays mobile-only.
Not verified: a real Google account, Instagram seen reports and comments live,
the OTA on a real phone.

Status: refreshed 2026-12-28 later on `beta` (after `bb14ad8` + docs).
2026-12-28 later live state: user-reported UI/UX fixes + contact-name backfill
deployed live 2026-12-28 03:47 CET (backup
`/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; old backups cleaned,
`/tmp` 549M free; `origin/beta` = `bb14ad8`; PIDs stack MainPID 2712680,
server 2712689:18090, WA 2712698:18091, web 2712716:18092 BUILD_ID `rO49OZW…`
with NFD fold + `\p{L}` links + YORD, chat 2712704:18101, meta 2712707:18102,
snapchat 2712713:18103; all health 200, logs clean, Caddy unchanged; vault
locked → unlock PIN runs contact backfill + WA reconnect; public health 200,
`latest.json` 0.9.3/63 unchanged; DM sent). OTA runtime 0.9.3 republished
`b130cff3-60fe-583f-ad27-7c13000cd609` (created
`2026-12-28T02:45:34.623Z`, 42 assets, bundle 11,432,809 B, sha256-b64url
`0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`; markers `genericViewOnce`/
`isUnavailableViewOnceStub`, `thumbnailWidthFor`/`shouldUpgradeThumbnail`,
`resolveDownloadFileName`, `validDisplayName`/`buildContactDirectory`,
`foldSearchText`, `LinkPreview`/`extractUrls`, flying heart/pin/outbox
retained; no APK/`latest.json` change: 0.9.3/63, 46,399,658 B sha
`087ff2df…`, backup `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`;
supersedes `dddf7521-6a53-5b4a-ae24-582d510c4460`). Batch fixes: share/download
MIME filenames + Android API≥30 permission/API<30 flow + save dedupe/fallback
(`0071783`, `174aca5`, `a59194a`); WA view-once video neutral stub + quote
privacy + video/3gpp/3g2 (`73fba544`, `174aca5`, `a59194a`) and live Android
companion pairing confirmed (view-once photos work live, video validation
pending); history batch ingest/creds compaction/queue 5000/thumbnail cache
semaphore 2 + mobile thumbnail buckets/memoized rows (`174aca5`, `37edd9f`,
`a59194a`, `bb14ad8`); search inbox account-name fix + abort/generation +
NFD folding + directory non-matching drop (`36ab26c`, `0957ec7`); bare-domain
link previews/linkify/IDN punycode (`d33444e`, `fb5ca7f`, `0957ec7`);
contact-name placeholder validation/precedence/LID-PN merge/`chat_aliases`/
`message.participant`/backfill migration on user DB open + mobile contact
directory (`2876ab6`, `0a22dab`, `0957ec7`, `8a6cc10`, `6cf72ca6`, `bb14ad8`).
Watchdog `whatsapp-disconnected` alerts muted (`06abc70`); daily
social-platforms automation added; Clip Pal research-agent toggle
(`zapni/vypni research agenty`, `stav research agentů`) for the shared
`canUseCoder` trusted-account allowlist pauses/resumes that OpenCode
automation via `opencode api` with audit state
`.run/clip-pal-research.json` — server-side DM command handling, identical on
mobile/web/desktop, no client change; Kotlin port ongoing in parallel worktree
`/home/jachym/ai_slop/ppipac-kotlin` branch `kotlin`. Tests: server **715
passed / 1 ignored** (flaky under load:
`a_refused_locked_vault_push_is_not_recorded_as_applied`,
`backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
whatsapp-bridge **347**, bridge-meta **293**, bridge-chat **214**,
snapchat-bridge **140**, mobile **205 files / 2758 tests** (tsc clean), web
**34 files / 390 tests** + build, desktop unchanged core **145** (+21
`api_mock`, +6 `update_fixture`) / app **37** / ffi **22**. Remaining live QA:
link preview/search/names/share-download/photo lag/offline outbox/WA view-once
video/zoom, unlock PIN (backfill + WA reconnect), 5,501 old group messages
with empty sender need history replay, web/desktop contact-map + desktop
search folding/contact-name gaps, Drive OAuth creds, mail 550 broken, desktop
host 0.2.3 self-update, Snapchat real-account validation, live WA pin
validation.
Earlier 2026-12-28 00:01 CET live state: offline outbox + idempotency + avatar prewarm/retry +
update fallback batch deployed live 2026-12-28 00:01 CET (backup
`/tmp/opencode/ppipac-deploy-20261228-000148`, web BUILD_ID
`Gn7e4SJy06sKL4NU3Fswg` with `outbox`/`Send now`/`Paused`, all 6 ports health
200, vault locked post-restart, WA unlinked for re-pair), OTA runtime 0.9.3
republished `dddf7521-6a53-5b4a-ae24-582d510c4460` (created
2026-12-27T23:01:12.132Z, 42 assets, bundle 11,344,412 B, sha256-b64url
`wOBJNvGdXWGVCbOYDfkRlR_v_AhZ5aTT9ziAjQmJuzo`; contains `ppipac.outbox`/
`offline.outbox`/`outbox`/`PinDurationSheet`/`AvatarLoadTracker`/
`looksLikeNetworkError`/`shouldShowBlockingUpdateError`; no APK/`latest.json`
change: 0.9.3/63, 46,399,658 B sha `087ff2df…`, backup
`/tmp/opencode/ota-0.9.3-android-backup-pre-offline`; supersedes
`95d7355e-3f04-57bb-a465-6435dc0cdd7c`), desktop 0.2.3 released (`a7815b4`,
annotated tag `desktop-v0.2.3`, 10 assets, workflow run 52185162147; host
offline self-update pending). Residual fixes included: mobile `7ecca2a`
(avatar onLoad/streak TTL escalation/logout reset/dead URI; update `unexpected
end of file` not transient unless nested network cause), `2748f1e` (outbox
failed media retention, `internal_error` retryable vs `bridge_config`
permanent, paused 201 resume, strict per-chat FIFO, store failure rollback/no
media wipe, friendly thread errors, metadata refresh), `dbd79a7` (persist
failure no FIFO head wedge, paused 201/401/423 wait for unlock/auth-change/
manual retry no 2 s loop), `5d7db89` (classifier precedence permanent codes
before status>=500, resume keeps paused on failed persist); server `3b73043`
(stale sender avatar servable during 90 s refresh backoff), `7ef5820` (sidecar
written before mtime touch; stale bytes recovered/served across failed refresh
windows, backoff restarts), `7944de0` (backoff clock via sidecar mtime;
>30-day base never resurrected/extended); web+desktop `967507e`/`ae50b92`/
`d004037` (web IndexedDB save failure marks failed + toast; paused separate
banner + resume; strict per-chat FIFO; unknown max 3 attempts; 201 failed rows
parsed/retried/reconciled/paused/permanent incl. server-id rekey; desktop
per-chat FIFO, paused persisted/excluded auto-retry/resumed, SQLite write
failures toast/log, classifier aligned). Test baselines: server **696 passed /
1 ignored**, whatsapp-bridge **332**, bridge-meta **291 / 21 files**,
bridge-chat **214 / 13 files**, snapchat-bridge **13 files / 140 tests**,
mobile **200 files / 2668 tests**, web **33 files / 384 tests** (`--testTimeout=0`;
unrelated `appearance.test.ts` contrast test flaked ~20 s under load) + Next
build, desktop core **145** (+21 `api_mock`, +6 `update_fixture`) / app **37** /
ffi **22**; fmt/tsc clean. Remaining device validation: airplane-mode offline
sends, app kill mid-queue, background limits, real expo-network reconnect, OTA
download, avatar retry/stale refresh, `WA_BROWSER=android` fresh WA re-pair +
view-once media, vault PIN unlock + lazy per-user DB migrations; desktop host
`jachym-desktop` offline for 0.2.3 self-update.
Earlier 2026-12-27 batch initial code completion: offline outbox queued send on mobile (`211b079`/`7fd7801`), web (`607d715`/`967507e`) and
desktop (`170cfd2`/`967507e`); `client_id` send idempotency in bridge-meta
(`78bac86`/`9b7dd8e`), bridge-chat (`58ab64d`/`51a53a0`) and server
(`f94a720`); WhatsApp/sender avatar prewarm on server (`f027dfd`/`1c3095e`)
+ mobile initials/photo retry (`fb7df57`/`a948fe1`); mobile-only self-update
transient-network fallback (`dcd1224`/`f715246`). Baselines at that point:
server **693 passed / 1 ignored**, bridge-meta **291 / 21 files**,
bridge-chat **214 / 13 files**, mobile **200 files / 2653 tests**, web **32
files / 373 tests**, desktop core **143** / app **35** / ffi **22**.
2026-12-26 latest batch: WhatsApp "Pin to chat" across contract/server
(`bc494cd`, `e46d8e5`), WhatsApp bridge (`f17be75`, `f87fa8d`), mobile
(`d9909e8`) and web+desktop (`78c9b4a`), plus the flat mobile message action
sheet with the More/Less toggle removed (`8670f47`). Final guards: mobile
`1c61ad4` (deleted pinned messages filtered from banner, `pinsAfterMessageUpdate`
won't resurrect them) and desktop `34765b3` (stale pin/jump completions from
other chats ignored). Deployed live 2026-12-26 22:57 CET (built from `1c61ad4`,
backup `/tmp/opencode/ppipac-deploy-20261226-225136`, all six listeners health
200, independent verification PASS, vault locked post-restart); OTA runtime
0.9.3 republished `95d7355e-3f04-57bb-a465-6435dc0cdd7c` with Pin to chat +
flat action sheet; desktop 0.2.2 released (`6fa861b`, tag `desktop-v0.2.2`,
10 assets; host offline self-update pending). Live WhatsApp validation still
pending. Baselines: server **685 passed / 1 ignored**, whatsapp-bridge **332**,
mobile **193 files / 2556 tests**, web **30 files / 353 tests** + build,
desktop core **132** (+21 `api_mock`, +6 `update_fixture`) / app **31** / ffi
**22**. Current OTA runtime 0.9.3 `95d7355e-3f04-57bb-a465-6435dc0cdd7c`
(created 2026-12-26T21:52:06.172Z, 42 assets, bundle 11,205,657 B
sha256-b64url `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`; no APK/`latest.json`
change: 0.9.3/63, APK 46,399,658 B sha `087ff2df…`, `latest.json` sha
`8b99d15f…`; old backup `/tmp/opencode/ota-0.9.3-android-backup-pre-pin`;
supersedes `5d509f61-c67f-536d-a7f9-150d3a0ef43a`).
2026-12-26 earlier follow-up: mobile camera black-preview-on-open fix `e8f224e`
(removed `pictureSize` auto-selection/remount; single mount/bind; `cameraKey`
only mode switch/manual flip/mount-error retry; `selectedLens` undefined until
chip tap; 28 camera tests + source regression test) and clipped heart/reaction
chip fixes `be6d903` (flying-heart clamp `flyingLikeVisualRadius` 56.64 dp /
`clampFlyingLikePoint` / `clampFlyingLikePath`; raw emoji `Text`
`allowFontScaling={false}`, chip minHeight 26/pad 3, band paddingBottom 4 /
marginBottom −2, `lib/reaction-chip.ts` metrics); independent verify PASS;
mobile **192 files / 2538 tests**, `tsc` clean. OTA runtime 0.9.3 was republished
as `5d509f61-c67f-536d-a7f9-150d3a0ef43a` (created 2026-12-26T14:15:14.692Z, 42
assets, bundle 11,156,113 B sha256-b64url
`OohD8V0GfPP4mw-DToD2ugiWdvl3LZNFQv5YNW5IKvk`; no APK/`latest.json` change:
0.9.3/63, APK 46,399,658 B sha `087ff2df…`, `latest.json` sha `8b99d15f…`;
old backup `/tmp/opencode/ota-0.9.3-android-backup-pre-heart-camera`;
superseded by `95d7355e-3f04-57bb-a465-6435dc0cdd7c`; also superseded
`90091c39-3e1e-588c-a3ac-3a0edcbbe917` and `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`).
2026-12-26 final follow-up: Snapchat fixes `f28685a` (logout drains the event
dispatcher; emit propagates queue rejection so observer retries; sidecar **13
files / 140 tests**), `2ff6614` (rule-forward applies pending receipts via the
shared registry; forward-only status promotion; server **674 passed / 1
ignored**), `8e4cefc` (epoch-zero cookie expiry treated expired; mobile **191
files / 2528 tests**). Live deploy completed 2026-12-26 ~01:32 CET (backup
`/tmp/opencode/ppipac-deploy-20261226-013238/`): server `2ff6614` + web YORD
(Snapchat source) + WA bridge (`WA_BROWSER=android`) + Meta/chat bridges + new
`services/snapchat-bridge`; all six listeners health 200 (18090/18091/18092/
18101/18102/18103); Playwright 1.66.1 chromium-headless-shell rev 1260 at
`.run/playwright-browsers` (gitignored, `PLAYWRIGHT_BROWSERS_PATH`); env keys
added; vault locked after restart; no Snapchat account yet. OTA runtime 0.9.3
republished with Snapchat UI `90091c39-3e1e-588c-a3ac-3a0edcbbe917` (created
2026-12-26T00:43:09.338Z, 42 assets, no APK/`latest.json` change; old 0.9.2/
0.9.1 manifests still 200; superseded by `5d509f61-c67f-536d-a7f9-150d3a0ef43a`
above, then `95d7355e-3f04-57bb-a465-6435dc0cdd7c`). Independent verification caveat: root
`node_modules/playwright` 1.65.2 vs bridge-local 1.66.1 (bridge-local correct).
2026-12-26 earlier follow-up: experimental Snapchat Web bridge sidecar
(`services/snapchat-bridge`) + `snapchat` source wired through
contracts/server/deploy (`e0f9d29`, `9c2d019`, `72142a7`; sidecar `4e15751`,
`54bd090`, `fc09804`, `f2b5b85`) and mobile (`462531c`, `93ddd80`), web
(`03d640d`, `6cc7aec`) and desktop (`03d640d`, `6cc7aec`); WhatsApp view-once
Android companion hardening `9e1f5a8`.
2026-12-25 follow-up: mobile 0.9.3 (`320d4ca`, versionCode 63, runtime 0.9.3,
no JS changes vs 0.9.2) fixes the 0.9.2 Android camera-open crash via hardened
`patches/expo-camera+58.0.15.patch` (`63d9d62`); original OTA runtime 0.9.3
`a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90` (superseded 2026-12-26 by
`90091c39-3e1e-588c-a3ac-3a0edcbbe917` with Snapchat UI, then
`5d509f61-c67f-536d-a7f9-150d3a0ef43a` with heart/camera fixes, then
`95d7355e-3f04-57bb-a465-6435dc0cdd7c` with Pin to chat + flat actions).
Earlier 2026-12-24 batch: YORD appearance restored across mobile/web/desktop
(M3 reverted; mobile `47c3da8` + `d05ac07`, web `8662768` + `3d6dd7b` +
`3989963`, desktop `3c55924` + `ded8d68` 0.2.1; `docs/M3-DESIGN.md` remains
canonical only if M3 is revisited), mobile 0.9.0–0.9.2
(`81fb6fd`/`d21bf11`/`86b00eb`),
Stories profile pictures/swipe (`9d64038`), Reels hold-to-2x (`486dafd`),
Slack/Discord hideable login chrome (`a8f287b`), Android notification avatars
(`b7031ba`), WhatsApp group avatars + profile-picture contract (server
`9cacc95`, WhatsApp bridge `81b85e7`), Instagram numeric send tokens
(`d795a42`), Instagram session reliability/self-heal (`4058bd1`, `0fd303b`,
`cd79b6e`, `3048b13`, `9dbfec2`), Instagram voice duration/MIME (`0ff6831`,
`cde1b28`), 1280px previews + camera ultra-wide (`ce7e15c`, `9154ea4`,
`patches/expo-camera+58.0.15.patch`), Google Drive backup UI fixes
(`3b1309d`, `249789e`, `a37a494`, `fa003a4`), full stack deploy 2026-12-24
23:23 CET. Earlier history (Dec 21–23 batch, release 0.7.0, desktop 0.1.4, IG
call events, M3 work, mobile 0.8.0, desktop 0.2.0) is in
[DONE.md](../DONE.md). License files unchanged: FSL-1.1-Apache-2.0 (WhatsApp
bridge stays AGPL-3.0-or-later).
Policy lives in
[AGENTS.md](../AGENTS.md#repo-conventions):
**mandatory client parity — every mobile request (change, feature, fix or
design change) must be checked and implemented on mobile + desktop + web in the
same batch; only a platform that genuinely cannot support it may be skipped,
and any skip requires a recorded reason in [TODO.md](../TODO.md) and this file
plus explicit user acknowledgment.** Mobile remains the primary surface, but
that does not loosen desktop/web parity. `TODO.md`, `DONE.md` and this file
are updated in the same batch.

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
| Quiet UI — icon/logo-first loading & status states | **Yes** | **Yes** | **Yes** | Yes | Rule `docs/UI-GUIDELINES.md` (+ root/`apps/web` `AGENTS.md`, `docs/DESIGN-LANGUAGE.md`): one logo/icon first, text last; loading/splash = brand mark (ppipac or Šolta.tech) + subtle indicator, no copy walls; empty/error/offline/permission/queued/sync = icon + at most one short action; success = tick/one-word toast; review checklist. Implemented logo-only breathing spectacles loading on mobile (`9b67623d`), web (`2ed37f58`) and desktop (`170ee058`, vector `app/loading.rs`); later batch recorded above. |
| Per-chat notification levels (`all` / `mentions` / `none`) | **Yes** | **Yes** | **Yes** | Yes | Server model, expiry, rules propagation and mention gating in `fc4384e`, `af372d7`; bridges in `8f875bf`, `42f4963`, `404905f`. Mobile `a28d4d6`, `ecdfd68`, `b2bc51a`. Web picker/API/hints/sound gating/indicators (`7570c3c`, `c131c43`); desktop picker/PATCH/legacy `muted`/hints/chime gating/`snoozed_until`/indicators (`bf5c65b`, `e802068`). |
| Server-side notification gating / rules / mute expiry | **Server** | **Server** | **Server** | n/a | Push/in-app suppression honours `notification_level`, mention-all and mute expiry; all clients read the same chat fields. |
| Unified **New chat** / directory search (`/directory/search`, `/chats/direct/start`) | **Yes** | **Yes** | **Yes** | Yes | Server `f1f66a5`, `cfd0d19`; bridges for WhatsApp/meta/chat across WhatsApp, Telegram, Discord, Slack, Matrix, Instagram (`1dae74e`, `ccf322b`, `73a9fc4`, `4f5165b`, `a42b5b5`, `8d496ab`). Mobile search across sources + SMS row/device contacts + ppipac fallback (`97906c2`, `59c34cd`, `2e11448`, `6ef6389`); web unified directory/start, SMS and ppipac (`7570c3c`, `c131c43`); desktop directory/start, `thread_id`, strict E.164 and error copy (`bf5c65b`, `e802068`). 2026-12-28 search hardening: inbox no longer matches account `display_name`/source labels (IG account name matched every IG chat), global search abort/generation invalidation on query change/clear/unmount, NFD + special diacritic folding mobile/web/server `query_rank` + IG test (`36ab26c`, `0957ec7`), directory drops non-matching bridge results (`6cf72ca6`, `0957ec7`); desktop folding still a gap. |
| `@all` in WhatsApp groups | **Yes** | **Yes** | **Yes** | Yes | Server/bridge/contracts `592c441`, `a80629a`; mobile virtualized mention list + `@all` row (`7281ce1`, `36feb4d`, `6b4ca14`). Web mentions picker/`@all` + global mentions-mode gating (`7570c3c`, `c131c43`); desktop mentions picker/`@all`, self-mention parity and word-boundary rules (`bf5c65b`, `e802068`). |
| Poll voters, including anonymous polls | **Yes** | **Yes** | **Yes** | Yes | Server/bridge keeps/names voters (`0f52715`, `a80629a`); mobile `3f951aa`, `36feb4d`; web `poll-card.tsx`/`polls.ts` + tests; desktop `Poll::voter_names_for_option` + view labels. 2026-12-30 mobile poll redesign `90fd4cd7` (Beeper-like clear card, bold title/subtitle, larger option rows, selected-row highlight, bare counts, voter avatar stack up to 3 distinct + bold count with initials fallback, footer `N votes ›`/`N votes · partial ›` opening votes sheet; **square checkbox for multiple choice, round radio for single choice**); option logic/API unchanged, reused `poll.*` keys, +5 tests; `directory` prop wired from message-row (`4c165763`). 2026-12-31 parity: web Beeper card/votes/directory/settled-ballot voting (`a444a50f`/`85f4baba`), desktop Beeper poll card + composer + directory (`b99e2fea`); no remaining poll-card gap. |
| Instagram DM polls (read/vote; create unsupported) | **Yes** | **Yes** | **Yes** | Yes | Bridge ingest/vote + numeric expiry `3698be0`, `d80e116`, `6d02941`; mobile capability gating (`8150098`, `3bcf040`). Web poll capability gating + Instagram native voting (`7570c3c`, `c131c43`); desktop poll gating/IG voting (`bf5c65b`, `e802068`). |
| Custom emoji reaction palette | **Yes** | **Yes** | **Yes** | Yes | Mobile editor/store/apply (`1d0c4f9`, `aebc680`, `4a6f63d`); server pref validate `8ea9f9f`. Web palette + quick emojis + settings editor (`7570c3c`, `fcaf88e`); desktop palette + settings editor + `/react` route fix (`bf5c65b`, `e802068`); preference key registry `0c08a9b`. |
| WhatsApp LID merge, alias registration and deleted-chat sync hardening | **Server** | **Server** | **Server** | n/a | `5071120`, `0924b50`, `1867481`, `254d3bf`; also WhatsApp bridge no longer treats LID digits as phone numbers. LID-only DM send fallback remains a documented limit. |
| Send latch, idempotent `client_id`, failed-send retry/delete tombstones | **Yes** | **Yes** | **Yes** | Yes | Server idempotent `client_id` existed; mobile hardened duplicate sends, status/retry, saved-row merges and delete tombstones (`557bf2f`, `0deda98`, `a0e5c88`, `582d88f`), then retry latch, in-place retry, dedupe by `client_id`/`remote_id`/`media_group`, unconfirmed copy and focus-original UX (`1412923`, `7e06388`, `87521f7`). Server/bridge fixes (`4b34026`, `8392c7a`: ACK 120 s, no-remote-id expiry `unconfirmed`, retry refuses `remote_id`, media timeout 60 s, `client_id` echo merge, WA client_id dedupe/echo tagging) are shared. Web `client_id` latch, retry/delete, `send_error`, reconcile, `deleted_chat_ids`/WS (`7570c3c`, `c131c43`); desktop `client_id`/latch/reconcile, Retry/Delete, `send_error`, `deleted_chat_ids`/`chat.deleted` cleanup + canonical follow (`bf5c65b`, `e802068`). Mobile `ce7e15c` maps session-inactive errors to a safe reconnect message. 2026-12-27: optional `client_id` ≤200 codepoints now deduplicated across bridge-meta (`78bac86`/`9b7dd8e`: stable IG token `10^15 + (first8BytesBE(sha256(client_id)) & (2^63-1)) mod (2^63-10^15)` for `client_context`/`mutation_token`/`offline_threading_id`, per-account `SendIdempotency` `JSON([remote_id, client_id])` TTL 10 min / 2000, in-flight coalesce, rejections not cached; tests 291) and bridge-chat (`58ab64d`/`51a53a0`: `client_id` + `SendIdempotency` in `AccountManager.send`; tests 214); server (`f94a720`) serializes `client_id` for API send/forwards/poll/caption split/rule engine/scheduler (server 696/1 ignored). Deployed live 2026-12-28 00:01 CET. Gaps: bridge-meta's session layer uses the stable token for reactions/votes, but server `ReactInput`/`VoteInput` + `ReactRequest`/`VoteRequest` don't carry `client_id` to the bridge; scheduled/poll creation use `client_id: None`; same `client_id` across chats shares IG token; IG provider-side dedupe unverified live; maps per bridge process. |
| Queue-first sending / uncertain + unconfirmed auto-retry | **Yes** | **Yes** | **Yes** | Yes | 2026-12-30 `12e26b99` mobile, `bb420e0c` server, `e2b6451f` web+desktop: mobile persists all sends (composer text/media/voice/polls/thread replies/failed-row retry) to outbox first and resolves after local storage only; optimistic bubbles instant, network send/retry in background runner, composer clears/unlocks immediately, send button arrow after local persist (no stuck spinner); 201 `pending` rows treated as uncertain (kept queued, same `client_id` retried with backoff, reconciled on sent/WS/sync); `unconfirmed`/retryable failed server rows auto-requeue from wire/sync/realtime/cache refresh/boot; status-0 `aborted` retryable; 5xx/network/timeout flip offline transiently; queued bubbles clock + "Queued — will send when online", retry subtle "Retrying…", legacy unconfirmed copy avoided; keys `message.queued`/`message.sendError.pending` ×19 locales; linked-caption auto-requeue skipped (manual caption retry enqueues via media `client_id`); mobile 238/3118. Server `bb420e0c`: per-`(chat_id, client_id)` single-flight gate across lookup/claim/dispatch; pending/no-remote reclaimed atomically via `claim_pending_retry` (`updated_at` CAS) + redispatched same `client_id`; failed/no-remote via `claim_failed_retry` clears `send_error`; derived `dispatch_uncertain: true` on `Message` (contracts/openapi) for outgoing non-SMS/non-local no-bridge-id `pending` or failed `unconfirmed`; concurrent retries share result; SMS excluded; server 855/1 ignored. Web `e2b6451f`: 201 pending without remote_id stays queued/retrying same `client_id`, unconfirmed/retryable failed auto-requeue on load/sync/WS/visible/retry, abort/fetch/5xx retryable, subtle queued copy + 19-locale `unconfirmed` string, non-blocking send; web 50 files/600 + build. Desktop: pending no remote auto-retryable, unconfirmed/retryable failed requeued sync/cache/WS/load/focus, abort/5xx retryable, queues immediately via outbox worker, subtle copy; core 159 (+21, +6)/app 44/ffi 22. |
| Offline startup + local offline unlock | **Yes** | **Yes** | **Yes** | Yes | `03710787`: `decideRestoreFailure` auto-continues stored plain/encrypted sessions on network failure/5xx/timeout; gate only no session/401 rejection/missing encrypted vault; startup pre-check `expo-network` (≤1 s) skips `/auth/session` when offline; restore deadline 10 s→6 s; timeout/failure marks connectivity offline → cached app (encrypted without device key → offline unlock screen); offline unlock allowed for password/vault PIN/quick PIN/biometrics locally (removed offline guards/`offline.unlock` refusal in `unlock.tsx`), auth skips doomed `/auth/unlock`, keeps `serverCheckPending`, auto-confirms on reconnect; offline banner inbox/chat with queued-send copy; new `offline.unlockLocal` en+cs/others fallback, `offline.unlock` kept for sign-in failure; accounts OfflineBanner added `4c165763`; web local offline unlock/encrypted chat cache/DEK-sealed outbox/plaintext-downgrade reject/lock-logout hardening (`4d81c1fe`, `f0c87aac`; caches only active chat messages); desktop offline unlock/encrypted cache/backup gate (`65fb38fc`, `e8af3698`). |
| WhatsApp connection state `reconnecting` + pairing replace + device name | **Server** | **Server** | **Server** | Yes | `9253b1a4`/`1f76f666`/`1defb6ce`: WA pairing crash fix (pino `.level`/WASM Noise), explicit pairing/QR restart `replace:true` wipes old registered creds and issues fresh code, direct pair without replace returns 409 `already_linked`, automatic reconnect never wipes; bridge `reconnecting` for transient auto-reconnect/start, `pairing` only unregistered, `disconnected` only explicit stop/logout, terminal 401/device_removed/logged_out → error + wipe; connection events carry `updated_at` + monotonic `sequence`, server monotonic guard, disconnected→reconnecting grace `WHATSAPP_DISCONNECT_GRACE_MS` 15000 ms; start idempotent/live-aware, stop protects live connected/reconnecting, resume respects `logged_out`; clients mobile/web/desktop subtle "Reconnecting…" (not alarm/link-device; sends/composer/outbox usable), monotonic timestamp/sequence filter (camelCase aliases, tie-break, missing timestamp compat), pairing copy `pairing.fail.networkBody` en/cs, 4 keys ×19 locales. Device name `1defb6ce`: Baileys browser[0]→DeviceProps.os, browser[1]="Android", label `Android (<os>)`; Android tuple `[deviceName,"Android",androidVersion]` preserves Chrome/Ubuntu iteration, `companion_platform_id=1`, view-once classification; env `WA_DEVICE_NAME` default `ppipac` (1–32 `[A-Za-z0-9 ._-]`, invalid fails android startup; web unchanged); existing pair keeps old label until fresh re-pair. Tests at commit mobile 234/3084, web 50/593, desktop core 154/app 43/ffi 22; WA 378. |
| Offline mode (queued send outbox) | **Yes** | **Yes** | **Yes** | Yes | Deployed live 2026-12-28 00:01 CET; OTA 0.9.3 republished `dddf7521-6a53-5b4a-ae24-582d510c4460`; desktop 0.2.3 released; device validation pending. Mobile `211b079`+`7fd7801`+`2748f1e`+`dbd79a7`+`5d7db89`: per-user `ppipac.outbox.v1:<userId>` kv-store (atomic serialized writes, epochs, orphan GC, cleanup on sent/fail/cancel/delete/logout, quota 200 entries/512 MiB); media copied to `document/outbox/<entryId>/` + `prepareUploadAsset`/`uploadAsset` persisted (JPEG convert/resize once, view_once/voice flags preserved, no re-upload on retry, failed media retention); single-flight strict per-chat FIFO (global serialized) runner, upload once storing `media_id`, same `client_id` on retries; triggers connectivity/expo-network/AppState/enqueue/banner/boot-after-hydrate+unlock; backoff 2/5/15/60 s; retryable network/timeout/5xx/`bridge_unavailable`/`not_connected`/`internal_error` vs paused 401/423/201-failed (locked vault pause/resume, waits for unlock/auth-change/manual retry no 2 s loop) vs permanent 4xx/413/`bridge_config` (permanent codes before >=500); store read/write failure rollback/no media wipe, paused 201 resume; `201 status:failed` kept queued via `parseServerSendError`/reconciled, failed-with-remote-id reconciled, failed-bubble retry re-enqueues local asset; composer waits for durable persist; offline attach/capture/record local staging; text/photo/video/voice/file/caption/reply/mentions/view-once/thread; `OfflineBanner` queued/locked counts + Send now; 7 `offline.outbox*` keys × 19 locales; tests 200 files/2668. Limits: no background/headless task, in-flight cancel may still deliver, cold kill before cache flush may hide optimistic row, permanent 4xx bubble after vault-lock cache purge may need refetch. Web `607d715`+`967507e`+`ae50b92`+`d004037`: per-user localStorage outbox + IndexedDB blobs (save failure marks failed + toast, quota failures keep memory copy), strict per-chat FIFO (failed heads block), exponential backoff, network/transient/auth-locked (paused separately, resumes on unlock/sign-in/online/visibility/reconnect/manual; auth unlocked transition resumes)/unknown (max 3 attempts)/permanent classification, optimistic queued rows, 201-failed rows parsed/retried/reconciled/paused/permanent with retry rekeying to server id + replacing same-id row, `replaceOptimistic` failed rows, retry/delete cleanup, banner counts/"Paused · unlock or sign in"/"Send now"; caption-retry remains direct immediate API (limitation); tests 33 files/384. Desktop `170cfd2`+`967507e`+`ae50b92`+`d004037`: core classification/backoff/candidates aligned, queued metadata in SQLite `raw_metadata` (no migration), auto sequential retry with same `client_id`, per-chat FIFO, `send_in_flight` guard, paused auth/locked rows `paused:true` excluded from auto-retry (no 1 s 401 loop) preserved across sync/bootstrap and resumed on unlock/sign-in/sync/reconnect, permanent manual retry, SQLite write failures toast/log, UI Queued Send now/Delete + banner counts; core 145/app 37/ffi 22; limits: attachments upload before compose (offline attach not queued, uploaded `media_ids` retry), linked-caption/poll rows manual retry. 2026-12-31: web offline banner + stuck-chat reason implemented (`offline-banner.tsx`, workspace); accepted-send quiet UX `7d3af735` web+desktop + `ea4516f6` mobile; server `82adaba2` marks outgoing `sent` on bridge accept; web outbox DEK-sealed `f0c87aac`; desktop offline encrypted cache `65fb38fc`/`e8af3698`. Limits remain: web caption retry direct API, desktop offline attach/linked-caption/poll manual retry, mobile no background task. |
| Slack browser login via WebView session capture | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Workspace → web login, capture `xoxc` + `d` cookie, SSO hosts, manual fallback, 28 keys (`0190fec`, `08d4570`). `a8f287b` adds hideable header/hint notes with floating back/manual-fallback/restore controls, error Notice + Reload, WebView kept mounted, `slack.hideHeader`/`discord.hideHeader` in 19 locales and shared `lib/login-chrome.ts`. Token/cookie live verify pending; web/desktop keep their existing account forms. |
| Discord browser login via WebView token capture | **Yes** | **Mobile-only** | **Mobile-only** | Not now | `discord.com/login`, hCaptcha hosts, localStorage token capture, manual/captcha/bot fallback, 23 keys (`cc4863e`, `3c63c1f`); bridge diagnostics `185395b`. `a8f287b` adds hideable login chrome like Slack/Instagram (floating controls, Reload, WebView mounted). hCaptcha/token storage live verify pending; web/desktop keep their existing forms. |
| Instagram Stories tray + viewer | **Yes** (server proxy + mobile UI) | **No** | **No** | Feed is mobile-only | Server proxy `790609d`, bridge-meta `78a4c0e`; mobile tray in Feed header/Reels button, segmented viewer auto-advance/hold/tap/swipe, local seen, SWR cache, 16 keys (`ea586e1`, `4a584bf`); `9d64038` adds profile pictures (https-only avatars) and horizontal swipe (next/previous, vertical reserved for dismiss); `47c3da8`/`d05ac07` restore reduced-motion and interrupted-swipe reset, keep tray visible during refresh and avoid overwriting persisted tray on empty refresh. Does not call IG seen API (local seen only); web/desktop have no Stories surface yet. |
| View-once unavailable stubs / false view-once labels | **Yes** | **Partial** | **Partial** | Yes | Server/mobile fix `dc11418`; web/desktop keep their existing viewer/reveal paths and inherit the clearer server metadata — device/UI check still open. 2026-12-28: WA view-once video neutral stub `{kind:"system", view_once:true, text:"View-once media", raw_metadata.view_once_unavailable/media_unavailable}` (`73fba544`, `174aca5`), mobile unavailable card renders before SystemNotice (`isUnavailableViewOnceStub`, `a59194a`), quote privacy for live/stub view-once `{conversation:"View-once media"}` (no inner media/caption), server accepts `video/3gpp`/`video/3g2` as video, opened view-once export freeze `reveal=1` + kept label only when `keep_view_once` (`a59194a`). Live WA Android companion view-once photos verified; video validation pending (fallback "open on phone" if unavailable). |
| WhatsApp incoming view-once delivery (Android companion option) | **Server** | **Server** | **Server** | n/a | Bridge `1de2d66` + `9e1f5a8`: web companion keeps emitting honest "View-once photo" placeholders (`<unavailable type="view_once">` / `view_once_unavailable_fanout`) because WhatsApp withholds view-once media from web-class linked devices since Nov 2026 (Baileys #2930, whatsmeow #1362). Opt-in `WA_BROWSER=android` (alias `WA_PAIRED_AS`; `WA_ANDROID_VERSION=13` validated only for android) announces an experimental Android companion (PR #2201) with Chrome companion id 1; requires unlink + fresh pairing (phone code via Linked devices → Link with phone number instead, QR fallback if refused), default stays `web`; old placeholders cannot be recovered; Business accounts reject Android identity. Outgoing view-once already worked on all clients. Bridge deployed 2026-12-26 ~01:32 CET with `WA_BROWSER=android` in `deploy/.env`; WhatsApp was unlinked and re-paired live 2026-12-28 with the Android companion — **view-once photos now work live**; view-once video validation pending (neutral stub path above); whatsapp-bridge **347** tests. |
| Experimental Snapchat Web source (text/media/replies; no read/view receipts) | **Yes** | **Yes** | **Yes** | Yes | Sidecar `services/snapchat-bridge` (`4e15751`, `54bd090`, `fc09804`, `f2b5b85`, `f28685a`) + contracts/server/deploy (`e0f9d29`, `9c2d019`, `72142a7`, `2ff6614`): Fastify+Playwright Chromium on loopback `18103` (`BRIDGE_SNAPCHAT_URL`, `BRIDGE_TOKEN_SNAPCHAT`); interactive `login/start` → `browser_required` (`accounts.snapchat.com/v2/login`, desktop UA, cookie domains) → `login/verify` cookie handshake validates in a throwaway Chromium context and vaults `{mode:"user", cookies, user_agent, storage_state}`; capabilities text/media/replies only (every other flag false); page-context webpack source-string discovery + store observer; inbound text/chat media/snaps (`view_once` image/video via `downloadAndDecrypt`/`unzipSnap`; payload-less/decrypt failures → placeholders); `sendTextMessage`/`sendMediaMessage` with FIFO throttle, caption follow-up preserving reply, in-memory `client_id` idempotency (10 min), local `receipt: sent` only after confirmed remote id; self-authored events sync as outgoing `message` (`direction:"outgoing"`, `from_me:true`). **No read/view receipts** (never `displayedMessages`/`mark_viewed`/readreceipt viewhistory/screenshot/replay/`UpdateContentMessage`; `/read` and `/typing` no-ops; `read_receipts:false`; snaps/peek not marked viewed per Cloakchat tests though Snapchat may server-block/payload-less). Mobile `462531c`+`93ddd80`+`8e4cefc`: brand `#FFFC00` ghost/`SC` tile, desktop-UA WebView login sheet, `CookieManager` harvest with expiry parsing/auth-cookie detection (`__Host-sc-a-auth-session`/`sc-a-auth-session`, not `sc-a-nonce`), Android parent-scope mapping, hide chrome, 21 keys × 19 locales; web `03d640d`+`6cc7aec`: source/caps/yellow badge, connect opens login tab + paste Cookie header/JSON/storage-state → verify, trusted HTTPS Snapchat links; desktop `03d640d`+`6cc7aec`: `KNOWN_SOURCES`/caps/labels `SC`, `browser_required` phase + open/copy link + cookie paste, yellow chips. No warning UI per user decision. Live deploy completed 2026-12-26 ~01:32 CET (all six listeners health 200; Playwright 1.66.1 chromium-headless-shell rev 1260 at `.run/playwright-browsers`); no Snapchat account exists yet. Real-account/device validation pending (5 blockers: mobile WebView login+cookies on Android/iOS, live bundle discovery, Fidelius text/send, snap media decrypt/peek/no-Opened on 2nd device, rate-limit/ban tolerance). V1 limits: no stories, reactions/edits/deletes/polls/typing/presence, offline message catch-up, outgoing media replies only via non-empty caption, persisted `client_id` idempotency. |
| WhatsApp group all-read ticks + honest partial readers ("Seen by") | **Yes** | **Yes** | **Partial** | Yes | Server only marks a group message read when everyone read (`377e766`), recovers delivered on partial read (`f9a8c10`), mobile shows partial reader names (`859ab01`). 2026-12-31: web `message-readers-sheet.tsx` + `message-item.tsx` reader sheet/summary parity (`normalizeMessageReaders`, `seenBySummary`); desktop still aggregate ticks only, no partial reader names/sheet (gap §3). |
| Notification inline reply (Android) | **Yes** | **Mobile-only** | **Mobile-only** | No | Native `NotificationReply` module, headless/token generation, confirmation only after send result, empty-action drop (`d1488eb`, `250e1b2`, `703fec0`). No web/desktop OS-notification reply surface exists (web push actions n/a). `b7031ba` guards silent avatar re-posts with `ReplyConfirmation` banner token/slot checks. 2026-12-30 `9fd5f48b`/`7b926ae9`/`9c87d0e3`/`63238ca9`: ThreadLine direction/status/clientId/replyToken (backward compatible; dedupe/max 5/TTL 2 h); inline reply no longer removes thread/cancels slot, appends outgoing pending "You" row with deterministic clientId + rotates replyToken after accepted reply (identical repeated replies get unique client_id, same-action replays reuse), `finishReply` updates sent/failed keeping full MessagingStyle + actions/contentIntent; methods `appendSentMessage`, `clearChatNotification`, `peekPendingMessages`, `consumePendingMessages`, `clearAllNotifications` (logout/account/server/restore-adopt clears `ppipac.notifications` + pending payloads + cancels notifications); pending push payload store cap 50/TTL 24 h/dedupe. JS `a8571bbd`/`9c87d0e3`/`63238ca9`: `lib/notification-seed.ts` full FCM data → pending BetaMessage/synthetic id/media meta + chat preview/unread/order/title + dedupe/reconcile + `persistQueryCacheNow`; locked payloads in `notification-pending.ts` seeded on unlock/foreground; inline reply success `cacheSentNotificationMessage(saved,{clientId})`; pending consume optional-safe for old APKs; clear on chat focus/foreground/mark-read/mark-all-read + expo dismiss fallback; `appendSentNotificationForMessage` wired for direct/retry/thread/poll/outbox sent/share/feed send, clear on logout/account/server change. Android-only; web/desktop have no OS notification surface. |
| Notification avatars + composite WhatsApp group avatars | **Yes** (Android notification bitmaps; server composite groups) | **No** (server cache shared; no notification bitmaps) | **No** (server cache shared; no notification bitmaps/avatars) | Native bitmaps Android-only; server group cache shared | Server `9cacc95`: cached composite WhatsApp group avatars for groups without a usable photo (bounded member/sender photos excluding self, prewarm on ingest/membership invalidation, per-chat epoch/locks, transient short TTL vs stable explicit `NoAvatar`). WhatsApp bridge `81b85e7`: explicit no-photo `200 url:null` vs `429 rate_limited` vs `502 bridge_unavailable` (8 s bound, strict JID validation). Android `b7031ba`: async avatar fetch, disk URL/last-good cache, real-bitmap-only shortcut icon, bounded loader/negative cache, silent re-post while banner still current. 2026-12-30 `7b926ae9`/`9fd5f48b`/`63238ca9`: every `renderBanner` schedules missing loads, per-sender last-good bitmap cache (`sender-<sha>` disk+memory, prune, seeded on URL cache hit), retry 3× 500/1500 ms for 408/425/429/5xx, connect 4 s/read 12 s, 4 workers, negative cache 12 s cleared on new push, shortcut `setPerson`; server `f0ac37c6` prewarms push sender avatars at group ingest (legacy WA incl `account_id=NULL`; 4-way sem, 8 s/20 s timeouts, backoff; absolute signed `sender_avatar` in push) and rejects LID/JID/opaque sender names; tests `:notification-reply` 16 + Kotlin compile. |
| Custom in-app camera (photo/video) + ultra-wide | **Yes** | **Mobile-only** | **Mobile-only** | No (native capture; web/desktop use file pickers) | `expo-camera` screen, permissions, size limits, recording abort/duration/temp cleanup (`c4d5c89`, `28c4780`, `4dcbfe5`). `ce7e15c`: 3:4 preview frame/4:3 sensor framing, best 4:3 `pictureSize` ≤4096, `expo-image-manipulator` downscale to 4096 (q0.92), iOS 0.5×/1× lens chips, system camera ultra-wide fallback, safe session send-error mapping. `9154ea4` + `patches/expo-camera+58.0.15.patch`: Android `selectedLens`/`getAvailableLenses`/`onAvailableLensesChanged`, physical ultra-wide via Camera2 `intrinsicZoomRatio`/FOV + logical `minZoomRatio` fallback, safe bind fallback; `expo.autolinking.buildFromSource: ["expo-camera"]`; Android 0.5×/1× chips. `63d9d62` hardens the Android open path (0.9.2 camera-open crash): try/catch `Throwable` around physical-camera/zoom/FOV lookups, `getAvailableLenses` → `emptyList()` on failure, wrapped OPEN observer/event emission, fallback bind → `CameraOpenExceptions.CameraOpenFailed`/`onMountError`, `createCamera` cleanup, `setCameraZoom` NaN/inverted guards; shipped in 0.9.3. `e8f224e` (JS only) fixes the 0.9.2/0.9.3 black preview on open: removed `pictureSize` auto-selection/prop/helper (`pickCameraPictureSize`) that bumped `cameraKey` and remounted `CameraView` right after `onCameraReady` (`unbindAll` + immediate rebind during screen animation); single mount/bind, `cameraKey` only changes on mode switch/manual flip/mount-error retry, `selectedLens` stays undefined until chip tap; kept 3:4 frame / `ratio="4:3"` / lens chips / flip / `shrinkCapturedPhoto` 4096; 28 camera tests + source regression test. Device confirmation of preview/capture resolution pending. Web/desktop camera/ultra-wide N/A (native capture). |
| Sharper 1280px chat photo previews (`GET /media/:id/thumbnail?w=1280`) | **Yes** | **No** | **No** | Yes | Server `0fd303b`/`cd79b6e`/`3048b13`: `?w=128,256,512,1280`, 1280 JPEG q85 from encrypted original, never upscaled, single-flight, ETag/auth/view-once, fallback to base; 128/256 cached from base. Mobile `ce7e15c` requests 1280 on Wi-Fi/Ethernet/always and 512 under data saver/metered, with fallback. 2026-12-28 photo-lag batch (`174aca5`, `37edd9f`, `a59194a`, `bb14ad8`): server thumbnail 1280 cache hit skips base thumb/DB + global semaphore 2, history batch ingest (chunks 100, one txn/dedupe, single `chat.updated` + `sync(reason:history)`), WA creds 16 MiB + compaction (`processedHistoryMessages=200`, message-secret=1000, retry 1→60 s), bridge event queue 5000 + critical protection/eviction, history media pauses after 25 failures; mobile album cap 6, responsive buckets `{128,256,512,1280}` (`thumbnailWidthFor`, no w=800), `shouldUpgradeThumbnail` avoids 512→1280 double fetch, memoized MediaView/MediaViewBody/AlbumRow, selector video visibility, stable refs/no render-phase setState. Web/desktop still request base thumbnails (gap §3). |
| Share/download filenames + gallery save | **Yes** | **Yes** (server filenames) | **Yes** (server filenames) | Yes | `0071783`, server/bridge `174aca5`, `a59194a`: MIME-derived download filenames when `file_name` null/`"file"`/extensionless (`resolveDownloadFileName`, `extensionForMime`); server `to_ref`/parse_upload normalize; bridge uploaders send MIME filenames (WA/meta/graph/snapchat/chat). Android API≥30 skips runtime permission/API<30 keeps flow (`a59194a` fixes Android 10 `AssetLegacyFactory`), explicit Save denied retries + Open settings, auto-save vs Save dedupe, sync export ref lock + module share mutex, sheet fallback notice (`media.saveSheetFallback` × 19 locales), `content://` VIEW intent fallback. Web/desktop inherit server filename normalization. |
| Contact names / placeholders / LID-PN backfill / Wookie + aliases | **Yes** | **Partial** | **Partial** | Yes | `2876ab6`, `0a22dab` mobile; `0957ec7`, `8a6cc10`, `6cf72ca6`, `bb14ad8` server/bridge: placeholder validation (`∙•*●▪…`, phone-only/JID/LID/generic tokens), precedence saved contact > verifiedName > notify/push > username, custom `title_custom` preserved (legacy `title_custom=0` one-time rename policy documented), LID/PN merge with nickname copy + `chat_aliases`, non-person JIDs dropped from contacts, valid names in contacts/participants/notifications/mentions/search, bridge top-level `message.participant` for group history authors, replay/backfill existing rows + backfill migration on user DB open (idempotent transaction after vault unlock); mobile merged contact directory across chat/rows/mentions/sheets/seen-by/reactions/pins/threads/calls/media/notice, LID digits never dialable. 2026-12-30 Wookie/alias fix (`0f435416` bridge, `039bc4d0` server+contracts, `33f6ddce` mobile, `f0ac37c6` push): root cause app-state `critical_unblock_low` contactAction decrypt failure after re-pair + name collapse/overwrite + username/opaque fallback; bridge priority `saved>verified>notify` with `name_source/saved_name/verified_name/notify_name`, never overwrite saved with notify, never display username/opaque token; app-state failure clears only `app-state-sync-version` collection + `resyncAppState` fresh snapshot backoff up to 5 + retry on connect; server migration fields, priority saved/verified updates contact/direct chat title (except `title_custom`)/existing `messages.sender_name` + broadcasts contact.updated/chat.updated/message.updated; `Contact.alias_ids` from `chat_aliases` + OpenAPI; idempotent backfill; mobile alias matching/refreshes/realtime contact.updated/delta merge, profile/details/member sheets saved name+phone; push sender avatar prewarm at group ingest + rejects opaque/LID/JID sender names; tests bridge 360/server 776/mobile 2942. Live 717 messages "Damian Losos" → "Wookie" after successful app-state sync (may need re-pair if keys invalid); opaque group sender `d5ifz…` repaired. Known limit: 5,501 old history group messages with empty sender (encrypted `raw_metadata`) need history replay; desktop search folding/contact names + web/desktop `alias_ids`/`contact.updated`/name-validation/contact-map parity remain gaps; Wookie saved name after app-state sync may require re-pair if keys invalid. |
| Reply quote snapshots / hydrated `Message.reply` | **Yes** | **Yes** | **Yes** | Yes | Server `585b5e8e`: `Message.reply?: MessageReplyPreview { id?, direction?, sender_id?, sender_name?, kind?, text?, media?: {kind,mime_type?,width?,height?}, deleted, created_at? }` hydrated in batches of 100 same-chat (list/context/sync/bootstrap/starred/search/export/get_message/broadcasts); deleted/hidden → `{id,deleted:true}`, view-once redacted; `raw_metadata.quoted_snapshot` + `reply_to_remote_id` contracts/models/compact allowlist/OpenAPI. WhatsApp bridge `ae94eff4` `extractQuotedSnapshot` (`contextInfo.quotedMessage` participant/stanza/pushName/contact, ephemeral/view-once unwrap, text cap 200, media kind/MIME only). Mobile `1e74dd1b` preserves `reply`/snapshot, prefers snapshot, loading→resolved, lazy `messageContext(id,0,0)` concurrency 2/1 retry/404 cache/side map, tapped jump; web+desktop `74568b07` model/render/lazy context. |
| Chat photo auto-download + progress | **Yes** | **No** | **No** | Mobile | `d0409a45`: default `media.auto_download="wifi"` + Wi-Fi gate caused "Open" placeholders; `shouldAutoLoadChatMedia`/`shouldAutoDownloadChatPhotoMedia` (chat photos on Wi-Fi/cellular/unknown unless `never`/offline; view-once/deleted/non-image unchanged); visible photos prefetch full-res via bounded queue limit 3, thumbnail/placeholder immediately + determinate/indeterminate progress strip in bubble/viewer/video/attachment; `lib/download-progress.ts` clamp/throttle; `ProgressBar` sliding indeterminate; `lib/media.ts` web path XHR progress (web UI not updated); tests 221/2906. |
| Reels preload next/behind + early load-more | **Yes** | **Mobile-only** | **Mobile-only** | No | `87602202`: `REEL_PRELOAD_AHEAD=5`, `REEL_PRELOAD_BEHIND=1`, `REEL_LOAD_MORE_AHEAD=5`, `reelPreloadRange()`, `shouldLoadMoreReels()` (remaining ≤5); feed-media-store priority queue (`high`/`normal`, active-first promotion, in-flight dedupe race fix, `prefetchFeedPostsMedia`); experimental-reels prefetch+pin active/next 5/behind 1, ReelPage cache re-resolve on active, early onLoadMore effect + fallback; players still mounted ±1; tests 221/2911. |
| GIF/media comments | **Yes** | **No** (no comments UI) | **No** (no comments UI) | Mobile; server/bridge shared | `169d6d38`: `gif_url?: string|null` from bridge-meta `giphy_media_info` (prefer `first_party_cdn_proxied_images.fixed_height.url`, fallback static, https-only/trim/4096 cap, text-only null) → server/contracts/OpenAPI → mobile normalizer/`commentVisual`/comments-sheet bounded expo-image GIF (200 dp/140 dp rounded, spinner, retry placeholder) alongside text; bridge-meta 25 files/342. Composer GIF upload unsupported; signed CDN URLs can expire on long-open sheet; web/desktop have no comments UI. |
| Link previews + bare-domain/IDN linkify | **Yes** | **Yes** | **No** | Yes | `d33444e`, `fb5ca7f`, server `0957ec7`: bare-domain scheme-optional detection/normalization to `https://` (mobile link-preview/format/chat-media + web format + server `parse_request_url` accepts scheme-less with SSRF intact), linkify clickable, card host/URL fallback when no OG/error, Unicode-aware boundaries + IDN punycode (`münich.com`/`české.cz`/`žluťoučký.cz` no partial `nich.com`), tests. 2026-12-31 web now has full preview/cache/proxy/privacy gating (`lib/link-preview.ts`, `link-preview-card.tsx`, `message-item.tsx`; `34ea1b90`, `52440beb`, `a444a50f` wired `chatAllowsLinkPreviews` in conversation, URL safety `2fdda53c`). Desktop still plain labels, no URL preview/linkify hardening (gap §3). |
| SMS source (`sms`) | **Yes** (gateway + UI) | **Partial** (text-only) | **Partial** (text-only) | Gateway mobile-only | Server gateway/queue + contracts (`0741e85`, `254d3bf`); Android native SMS module + setup/import/new-SMS (`94ae948`, `e7e5c0a`, `b2bc51a`). Web/desktop know the text-only source, show its chats and can send text through the generic composer (`bd7722b`); pairing/SIM/import is Android-only by design. Needs a new APK. |
| Instagram caption grouping (media + linked caption rows) | **Yes** | **Yes** | **Yes** | Yes | Server `caption_split` linked rows, retries/races and forward/rules/scheduler/retry handling (`d80e116`, `940cd93`); bridge/media upload (`3698be0`, `dd7860c`); mobile `mediaGroup` pairing + JPEG conversion (`8150098`, `3bcf040`, `8431dfa`). Web media+caption grouping, thread pairing and per-half retry (`7570c3c`, `c131c43`); desktop caption/thread pairing and per-half retry (`bf5c65b`, `e802068`). `0fd303b` adds lazy session self-heal to API/scheduler caption sends; rules-engine forward/caption callers still skip it (TODO follow-up). |
| Safe, localized send-error display (`raw_metadata.send_error`) | **Yes** | **Yes** | **Yes** | Yes | Server records a safe error code/message in `raw_metadata.send_error` (`8150098` contract change); mobile maps codes to fixed strings (`send-error.ts`, `e5e3997`) and never renders provider text verbatim; `ce7e15c` classifies session-inactive errors as reconnect. Web safe copy + 19 locales (`7570c3c`, `fcaf88e`); desktop safe error detail (`bf5c65b`, `e802068`, fixed English copy). |
| Instagram send collapse fix + Meta session reliability/self-heal | **Server** | **Server** | **Server** | n/a | Bridge-meta `d795a42`: numeric 19-digit monotonic `client_context`/`offline_threading_id`/`mutation_token` (replaces UUIDs collapsed to `"0"`/`"4153"`). `4058bd1`: no `connection: disconnected` on graceful shutdown. Server `0fd303b`/`cd79b6e`/`3048b13`: internal `bridge_accounts.user_disconnected` migration, explicit stop/logout lock + marker, Meta auto-resume on unlock unless user-stopped, transient/permanent start classification, single-flight lazy send self-heal + one retry bounded by `SEND_SELF_HEAL_TIMEOUT_MS` (15 s default, 100..19000 ms), never overrides explicit stop, no duplicate row. Bridge-meta `9dbfec2`: `last_error_code` on start failures. Rules-engine forward/caption self-heal follow-up in TODO. |
| Instagram voice notes (duration + MIME) | **Yes** | **Yes** | **Yes** | Yes | Bridge-meta `0ff6831` + `cde1b28`: incoming `audio.duration` is milliseconds (prefer `duration_ms`, fallback `duration` numeric/string, clamp 1 h), not seconds; container sniffing Ogg/WAV/MP3/MP4/WebM before audio upload because IG CDNs mislabel voice notes; affected live `duration_ms` row repaired. Shared server/bridge behavior; old fallback placeholder rows cannot be backfilled. |
| Instagram shared post/reel preview + carousel viewer | **Yes** | **Partial** | **Partial** | Yes | Shared post/reel media resolution server/bridge (`3698be0`, `d80e116`); mobile carousel viewer + hardened preview (`c5f258a`, `78a9869`). Web/desktop still lack the inline post carousel viewer (remaining gap). |
| Profile photos, initials fallback, composite Instagram/WhatsApp group avatars | **Yes** | **Yes** | **No** | Yes | Bridge avatar refresh/composite avatars + honest misses (`3698be0`, `d80e116`, `bbbbfd6`, `1fbcdcb`, `1867481`); server `9cacc95` WhatsApp composite group avatars + transient/no-photo contract; WhatsApp bridge `81b85e7` explicit null vs 429/502; mobile cache-bust/retry (`8150098`, `3bcf040`, `582d88f`) plus search/avatar smoothness: stale-while-refresh New chat, stable keys/memo rows, InitialsAvatar under photo, `?s=` avatar variants, stale label gating, variant failure keys and token-keyed headers (`a313403`, `4c257db`); web profile photos + initials fallback (`b466e07`). 2026-12-27 WA group initials fix: root cause was on-demand WA bridge profile-picture lookups ~1 s per sender; mobile `fb7df57`+`a948fe1`+`7ecca2a` shows initials placeholder + bounded 3 retries 1 s/3 s backoff with cache-bust `&r=N` preserving `?v=&s=`, module-level `AvatarLoadTracker` across remounts/scroll (no burst restart), `mark()` timestamp refresh, onLoad success/streak TTL escalation/logout reset/dead URI, reset on URL change/foreground (`clearAvatarFailures`), avatar tests 29; server `f027dfd`+`1c3095e`+`3b73043`+`7ef5820`+`7944de0` prewarms avatars on `GET /chats/:id/messages` and `GET /chats/:id` for the last 20 distinct incoming senders (bounded 4 concurrent per user/source/account, in-flight dedupe, 20 s batch/8 s per-sender timeout), including legacy WA groups (`account_id=None`); fresh 7 d, stale served immediately + background refresh up to 30 d, transient TTL 90 s, variants s64/s128/s256, negative markers unchanged; stale sender avatar servable during 90 s refresh backoff, sidecar written before mtime touch, stale bytes recovered/served across failed refresh windows with backoff restarts, backoff clock via sidecar mtime, >30-day base never resurrected/extended; server 696 passed/1 ignored. 2026-12-30 IG group sender avatars/emoji names (`29d714ef`, `c9f7de2b`, `b1e4875d`): server accepts emoji display names and backfills Instagram sender names, bridge-meta robust group sender fallback, mobile shows Instagram group sender avatars and emoji names. Desktop carries `avatar_url` in models but does not render avatars yet (remaining gap). |
| YORD appearance system restored (default look + appearance modes, palettes/custom, wallpaper, avatar shapes, emoji-only, Gen-Z prompt) | **Yes** | **Yes** | **Yes** | Yes | M3 baseline reverted 2026-12-24; `docs/M3-DESIGN.md` is retained only as the M3 spec if M3 is revisited (not current visual system). Mobile `47c3da8` + `d05ac07` (restores YORD appearance/fonts/native splash canvas, keeps Drive/Stories/call/retry fixes); web `8662768` + `3d6dd7b` + `3989963` (YORD restored, Drive UI ported); desktop `3c55924` + `ded8d68` (0.2.1). M3-only visual audit residuals are obsolete; web still lacks browser E2E. 2026-12-31 web YORD redesign `cc573a79..64c0375b` (~74 commits, spec `docs/WEB-MOBILE-DESIGN-LANGUAGE.md`, guard test `39a6afb0`, i18n `bf38d311`, deployed BUILD_ID `5e3VNuDHYzo_434RWFB8B`); screenshot harness `150bd15f` (Chromium binary missing); residual P2 in §3. |
| Google Drive encrypted per-user backups (settings UI + OAuth) | **Yes** | **Yes** | **Partial** | Yes | Server `7af7925` (PPIPACBK encrypted archive, OAuth `drive.file`, auto/manual, retention). Web UI `09c6403` + translations `d928fa6`; mobile UI `55be8cb` + translations `2393920`; copy/privacy/deep-link fixes `3b1309d`, `a37a494`, `fa003a4`, `249789e`. Live: Google OAuth configured, Drive connected (`jachymsolta`, 5 `drive_backups`). Desktop 0.2.7 adds backup status/connect/run + server-backup gate (`65fb38fc`/`e8af3698`), but full Drive settings/restore/offload/retention/media UI is still missing (gap §3). |
| Google Drive file backup (photos, videos, documents; progress, pause, failed files) | **Yes** | **Yes** | **No** (skipped) | Yes | Deployed 2026-12-30 (`993ecfad` + branch `claude/drive-media` merge `548efc5f` of `f5469b8e`, backup policy `f62b30fa`): server uploads files one by one, verified metadata/owner tag, `status.media`, pause/resume/retry/errors; web+mobile progress/pause cards; desktop has no media retention/progress UI (0.2.7 has only status/connect/run backup gate; gap §3). Live Drive connected, real-account test pending. |
| Google-only backups + forced server backup move/delete | **Yes** | **Yes** | **Partial** | Yes | `f62b30fa`/`639aa025`/`3ee3f40d`: removed `backup_messages_db`/`prune_messages_backups`/`MESSAGES_BACKUPS_KEPT`/`report.backup`; legacy `GET /api/v1/backup/server/status`, `POST /backup/server/move` (409 vault_locked/drive_not_configured/drive_not_connected/no_pending_backup, 502 upload_failed/verify_failed; fresh archive verified Drive metadata SHA/size + `drive_backups` row then delete; single-flight), `POST /backup/server/delete {confirm:true}` (400 confirm_required), auto-move after unlock/first verified archive, `/api/v1/export` 409 `server_backup_pending`. Web `639aa025` forced non-dismissible gate (Move/Connect+Move/Delete confirm/logout escape, 10 s/foreground refresh, export renamed "Export data", 29 keys 19 locales); mobile `3ee3f40d` ServerBackupGate + API helpers/error mapping + settings banner + blocked export + 24 `backup.server.*` keys × 19 locales; `63238ca9` old-server 404/405 fallback + removed in-repo watermarks. Live before unlock: `jachymsolta` 2 legacy `messages.db.bak-*` (12.5 MB) pending auto-move/forced modal; desktop 0.2.7 added server-backup gate/status/move/delete API/UI (`65fb38fc`/`e8af3698`), full Drive restore/offload/retention/media UI still gap §3. |
| Restore an account from a Google Drive backup | **Yes** | **Yes** | **No** (skipped) | Yes | Deployed 2026-12-30 (restore B `/backup/drive/restore/{backups,start,status,cancel,retry}`, phases download/check/switch/files; `c02401cd` empty-DB restore keeps local files; removed 7-day `previous` retention, transient staging only). Client unlocks backup with old password/PIN; server never gets either. Desktop 0.2.7 has backup gate/status/connect/run only — restore/offload/retention/media UI missing (gap §3); real Google restore test pending. |
| Old files only on Google Drive (switch, download back, disconnect guard, other-account notice) | **Yes** | **Yes** | **No** (skipped) | Yes | Deployed 2026-12-30 (offload C `offload.rs`/`offload_store.rs`/`drive_offloaded` verified size/MD5/owner/tag + sample download/decrypt/SHA before delete, fetch-back on demand, `keep_old_only_on_drive`; offline/rate-limit/access-revoked states; disconnect guard `files_only_on_drive`). Off by default, hidden on servers without `status.offload`. Desktop has no offload/retention/media UI yet (0.2.7 backup gate/status/connect/run only; gap §3); real Google offload/fetch-back test pending. |
| Reason + "try again" when a file cannot be opened (Drive unreachable, access lost, copy lost or damaged, archive locked, disk full, restore running) | **Yes** (bubbles, viewer, chat media tab, voice notes, save/share) | **Yes** (bubbles, downloads; no viewer or gallery exists) | **No** (not changed) | Yes | Deployed 2026-12-30 (`f0d4f75f` mobile, `1c15d0f3` web, `53a7a8f0` server). Previews always stay on the server. No client has message forwarding. |
| Experimental multi-platform feed (Instagram + TikTok) + TikTok chats WebView fallback | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Mobile P1–P5 feed/mix/actions/gestures/cache/save (`c6e3eb2`, `ee582ff`, `e6d5956`, `f0ab7f4`, fixes `b186f7d`, `02e578b`, `b0750db`, `a2a4670`); server Instagram like/save endpoints (`1659020`), TikTok oEmbed (`cfd0d19`). Web/desktop deliberately skipped: gesture-first phone surface; server APIs are reusable later. |
| Experimental Reels full-screen TikTok/IG-style pager | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Full-bleed vertical FlatList paging (one reel/page, 60% viewability, active ±1 players/prefetch, shared playback arbiter/should-play predicate, cached URI first, loop/cover/poster/firstFrame/error handling); transparent top overlay (back/tabs/Filters/mute/TikTok inbox); IG-style white tabs/rail, no grey circles, right rail (avatar, heart+count with big→small flying heart 96dp→28.8dp, comment only when data, send, save if supported, more); bottom author/caption 3-line See more/less (+ CJK width weighting); tap pause/double-tap like/long-press actions; no horizontal swipe in Reels; Reels/Following mode persisted (`edd5d5b`); reliable video scrubber (RNGH event x, live seek, pause/resume, pending-seek guards: `491db20`, `bd0faa4`, `8e7562f`); hold-to-2x playback gesture (`486dafd`, 280 ms hold, 2× rate, chrome long-press guard). Feed mode unchanged; source-agnostic mixed/TikTok posters allowed when IG is off (documented). `experimental.mixed.seeMore` i18n in 17 locales (`4a20988`, `ce32b05`, `c0ead41`, `882a5bf`, `5e683a4`, `7ac24ea`; mobile 188 files / 2486 tests at 0.9.2/0.9.3). Web/desktop skipped: gesture-first phone surface. |
| Data saver: compact/limit sync, size variants, Range/ETag, EXIF, cache GC, boot speed | **Yes** | **Partial** | **Partial** | Mostly server + mobile | Server `63f47eb`, `d334c83` (compact raw_metadata allowlist, sync cursor tie-break, size variants, conditional caching/range safety, EXIF orientation); mobile `e89f5dd`, `56fc947`, `fe32d5e`, `9ad01d4` wire compact/limit params, auto-download/save prefs, cache GC and faster boot; `ce7e15c` requests `w=1280` previews on Wi-Fi/Ethernet/always and keeps 512 under data saver/metered. Web API supports `compact`/`limit`/`messages` flags and uses `messages:false` sync, but workspace does not opt into compact/size variants and doesn't request `w=1280`; desktop still uses full payloads/base thumbnails. Both lack data-saver controls/avatar variants. |
| Custom emoji palette preference key in web/desktop registries | **Yes** | **Yes** | **Yes** | Yes | `0c08a9b` key validation/registry; superseded by palette editor/apply on web and desktop (`7570c3c`, `bf5c65b`). |
| WhatsApp LID-only DM send fallback / provider open-DM APIs | **Server** | **Server** | **Server** | n/a | Directory/direct-start APIs now let bridges resolve peers; `private_reply` remains WhatsApp-only until other bridges expose a safe open-DM route. |
| Reaction/like animation polish + unclipped hearts/reaction chips | **Yes** | **Mobile-only** | **Mobile-only** | No | Mobile Reanimated polish (`3c3e57d`, `599409d`, `a0e5c88`) refined in `06867ea`/`794f6e3` (bubble pulse, chip spring pop, 520 ms bottom-anchored burst, accepted-toggle gating, sheet `onClosed` cleanup, stale burst/recycle fixes). `be6d903` fixes clipped hearts/chips: flying-heart overlay clamp `flyingLikeVisualRadius` (56.64 dp peak inset), `clampFlyingLikePoint`/`clampFlyingLikePath` (from/to/Bezier control inside overlay bounds, narrow-axis centering, timing unchanged) so the heart is not clipped at screen edges/picker bubble-corner; static `ReactionChip` emoji raw `Text` `allowFontScaling={false}` 13/18 (no `AppText` fontFamily), chip `minHeight` 26/pad 3, band `paddingBottom` 4/`marginBottom` −2, `ReactionsSheet` emoji `allowFontScaling={false}`; `lib/reaction-chip.ts` metrics + tests. Device confirmation at screen edges and larger font scale pending. Web/desktop use their existing lightweight UI. No semantic gap. |
| Reaction details (who reacted with which emoji) | **Yes** | **No** | **No** | Yes | Mobile `0bba3e2`: long-press a reaction chip opens `components/reactions-sheet.tsx` (sections ordered like the chips, long-pressed emoji highlighted, avatar + resolved name/You rows, self first, name → phone → unknown fallbacks, legacy duplicate dedupe, deterministic order, 19 locales). Tap still toggles; chip stays long-pressable when toggling is disabled. Web reaction chips remain count-only (`message-item.tsx` puts the count in `title`, no people list/people sheet/searchable gallery); desktop draws count chips with no tooltip (`view.rs`) and has no seen-by sheet. Backlog §3. |
| Message actions: flat sheet (no More/Less), primary Edit and Pin/Unpin | **Yes** | **Yes** | **Yes** | Yes | Mobile `72ca15d` made Edit a primary row after Copy; `8670f47` removed the More/Less toggle (`moreOpen`/`canMore`/`overflowOpen`/`"more"`/`hasOverflowActions`) so every row is flat: Try again, Reply, Reply privately, Copy, Edit, Save/Saved, Pin/Unpin (new, `d9909e8`), Thread, Remind, Reveal, Delete for me, Delete for everyone; order/gating tests updated; `chat.action.more`/`chat.action.less` i18n keys kept (`Less` used by Reels). Web (`message-item.tsx:506-619`) and desktop (`view.rs`) were already flat and gained Pin/Unpin with the pin batch (`78c9b4a`). Labels/accessibility unchanged; 19 locales already had `chat.action.edit`. |
| Pin a message to chat (timed, up to 3 active, pinned banner) | **Yes** | **Yes** | **Yes** | Yes (WhatsApp only capability) | **Deployed live 2026-12-26 22:57 CET, OTA 0.9.3 `95d7355e` republished, desktop 0.2.2 released; live WhatsApp validation pending.** Contract/server `bc494cd` + `e46d8e5`: `Capabilities.pin` (WhatsApp only), `Message.pinned_at/pinned_until/pinned_by`, `Chat.pinned_messages` (`PinnedMessageSummary` ≤3 newest active, `[]` empty; snippets never expose view-once captions), `POST/DELETE /api/v1/messages/{id}/pin` (24 h / 7 d default / 30 d; `409 pin_limit`, `409 unsupported_capability`, bridge `403 forbidden`/`pin_failed`), inbound `message_pin` event (425 retry if target missing, `event_id` dedupe, duration clamp/fallback, >3 kept for WA accuracy, LID merge unions pin fields), `message.updated` + `chat.updated` broadcasts, expiry via scheduler tick + bootstrap/sync/chat reads, compact sync keeps pin fields; server **685/1 ignored**. WhatsApp bridge `f17be75` + `f87fa8d`: pin routes (`/sessions/:userId/messages/pin`, `/accounts/:accountId/pin` + alias `/messages/pin`), Baileys `pinInChatMessage` (`type` 1|2, `time`, unpin no time), key with `participant`/LID→PN, inbound `extractPinInfo` before system drop, 403 forbidden mapping. Mobile `d9909e8` + `1c61ad4`: Pin/Unpin action after Save, `PinDurationSheet` (24 h/7 d/30 d, 7 d default), optimistic update/rollback/error copy, pinned banner (active filter + local expiry timer, author/snippet, 1/3 cycle, tap jump via `messageContext` + centered scroll + highlight, missing-target notice, close unpins), deleted pinned messages filtered and not resurrected by `pinsAfterMessageUpdate`, realtime patches, row pin indicator, 24+1 keys × 19 locales; **193 files / 2556 tests**. Web+desktop `78c9b4a` + `34765b3`: web `Capabilities.pin`, API helpers, `lib/pinned.ts` helpers/tests, Pin/Unpin + duration chooser + inline errors, conversation pinned banner (active filter, 1/3 cycle, jump, unpin), workspace refresh + WS sync; **30 files / 353 tests** + build. Desktop core pinned fields/summary/helpers, `Capabilities.pin`/`Capability::Pin`, API methods, action-row Pin/Unpin + duration picker (7 d default), header pinned banner cycling/unpin, inline errors + toast, highlight/context jump (no pixel scroll offset in iced — documented limit), stale pin/jump completions from other chats ignored, WS/cache refresh; core **132** (+21 `api_mock`, +6 `update_fixture`) / app **31** / ffi **22**, fmt clean; desktop 0.2.2 (`6fa861b`, tag `desktop-v0.2.2`, 10 assets, host offline self-update pending). Web/desktop labels are English (existing UI convention); desktop banner omits `pinned_by` display name. Remaining live validation: vault PIN unlock + per-user DB lazy migration verification; real WA group pin/unpin live test (admin vs member error copy, another member sees banner, pin from another device syncs, key participant/LID, history pin state); `409 pin_limit`/403 copy in running UI; desktop `pinned_by`/pixel scroll offset polish; web/desktop English labels. Deploy: backup `/tmp/opencode/ppipac-deploy-20261226-225136` (1023M), built from `1c61ad4`, all six listeners health 200, logs clean, Caddy unchanged, web BUILD_ID `SfgN3FmqkKidMrR0yvs5t`/chunk `1h6yba_-hhcq3.js`, migration `clippal`+`jachymsolta` (38 cols), `ockotajny` on unlock, public HTTPS health 200, independent verification PASS; OTA bundle 11,205,657 B sha256-b64url `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`, backup `/tmp/opencode/ota-0.9.3-android-backup-pre-pin`. |
| License FSL + adaptive `/i` `/i.ps1` installers + desktop 0.2.2 | **n/a** | **n/a** | **n/a** | n/a | `06915b3`, `cc7e1d9`, `53396bf` (0.1.3), `71a0032` (0.1.4, tag `desktop-v0.1.4`), `f12f9df` (0.2.0 M3, tag `desktop-v0.2.0`), `ded8d68` (0.2.1 YORD, tag `desktop-v0.2.1`), `6fa861b` (0.2.2, tag `desktop-v0.2.2`, Pin to chat parity + stale guard + Snapchat source, GitHub release 10 assets: 5 platform archives + `.sha256` sidecars, workflow run `52014189826` success attempt 4; host `jachym-desktop` offline pending `--self-update`). License files unchanged; `services/whatsapp-bridge` stays AGPL-3.0-or-later; `docs/legal/THIRD-PARTY.md` lists `expo-camera` 58.0.15 (MIT). |

## 2. Skipped-platform log (mobile-only rationale)

These are intentionally recorded in [TODO.md](../TODO.md) as skipped/backlog:

- **Notification inline reply** (now own thread + reply nonce + pending push
  store + instant chat seed; see matrix), **custom camera / ultra-wide lenses**,
  **SMS gateway pairing/import**, **experimental feed / full-screen Reels
  pager / TikTok chats / Instagram Stories**, **chat photo auto-download +
  progress**, **Reels preload 5 ahead**, **GIF comments UI** (server/bridge
  `gif_url` shared, no web/desktop comments UI), and **Slack/Discord WebView
  browser login (with hideable chrome)** are phone/native surfaces; web push
  notification actions are n/a (no OS action surface). The server side (SMS
  gateway queue and directory, feed like/save, Stories proxy, GIF `gif_url`,
  composite group avatars, thumbnail `?w=1280` variants and TikTok oEmbed) is
  shared so web/desktop can opt in later.
- **Notification avatar bitmaps + JS notification seed** are Android-specific;
  web/desktop notification surfaces do not render avatars. Server composite
  WhatsApp group avatars, push sender avatar prewarm (`f0ac37c6`) and the
  transient/no-photo profile-picture contract are shared.
- **Camera/ultra-wide capture** is native capture, N/A on web/desktop (they
  use file pickers); `patches/expo-camera+58.0.15.patch` is an Android build
  patch applied by root `patch-package` postinstall.
- **Reaction/like animation polish** is visual polish, not chat semantics.
- **Reaction details on long-press** shipped mobile-first (`0bba3e2`); web and
  desktop count-only reaction chips remain a functional parity gap in §3, not
  a deliberate skip.
- **Snapchat browser login** shipped on all three clients (mobile: desktop-UA
  app WebView + native cookie harvest; web/desktop: login link + pasted cookie
  header/JSON/storage state). No experimental warning UI is shown (user
  decision), and the source ships on mobile/web/desktop (not a skipped
  platform).
- Web/desktop are **not exempt**: the mandatory parity rule requires every
  mobile-originated change to be checked and implemented on mobile + desktop +
  web in the same batch. A platform that genuinely cannot support a feature may
  be skipped only with a recorded reason here + in TODO.md and explicit user
  OK; everything else is a parity backlog item below, not a skip.
- **2026-12-31 second-batch explicit skips (user OK pending):** desktop
  microphone recording/capture + countdown (playback/waveform/seek shipped
  `338b3012`; mic capture needs permission/encoder); OS notification sender
  avatars Android-native only (web Notification single icon, desktop
  chat-level, iOS no MessagingStyle; server signed `avatar`/`sender_avatar`
  shared `b28d3010`); feed/reels UI absent on web and desktop (mobile feed
  unmute `00d677a7`/proxy `9ad9af83`; web lightbox unmute `7b599a12`; server
  stream proxy `7d843f23` shared for future). Recorded here + `TODO.md`;
  **explicit user OK still required** under `40428852`, not silently assumed.
- **2026-12-31 third-batch explicit skip (user OK pending):** Linux desktop
  has no native OS share sheet in this build, so Share copies the payload/link
  to the clipboard and confirms with a toast (`86cd4899`; `ShareAction::
  Shared`/native path exists but Linux uses `Copied`). Share itself is
  implemented on mobile, web and desktop. Recorded here + `TODO.md`;
  **explicit user OK still required** under `40428852`.
- **2026-12-31 explicit skip inventory (user OK pending):** experimental
  settings section; device address-book contacts; OS push notifications/inline
  reply/notification avatars (Android bitmaps; native-only); quick unlock/
  biometrics/SecureStore; alternate app icon/haptics/pinch; OTA/APK
  self-update (web deploy-only, desktop updater separate); share intent/gallery
  picker; Instagram/Snapchat/Slack/Discord WebView capture; GIF comments UI
  (no web/desktop comments/feed surface); chat photo auto-download progress
  and Reels preload. Recorded here + `TODO.md`; **explicit user OK still
  required** under `40428852`, not silently assumed.
- `docs/M3-DESIGN.md` is retained only if M3 is revisited; current clients use
  restored YORD appearance.

## 3. Web/desktop parity backlog (remaining)

2026-12-31 second-batch state: closed on mobile+web+desktop — voice recording
upgrades (except desktop mic capture skip), transcription UI/API, WhatsApp
poll false-close fix, typing bubble, reel placeholder heal, media retry
heal; Android notification avatars native/JS + server, reels default unmute/
proxy on mobile+web (desktop feed skip). Remaining:
2026-12-31 state: YORD redesign and the prior parity surface shipped; closed in
this batch: web/desktop poll card, web seen-by readers, web link previews,
web/desktop offline unlock + encrypted cache, desktop backup gate/status/
connect/run, desktop auto-update parity, mobile accounts OfflineBanner, mobile
poll directory. Remaining:

1. **Desktop** (carried from `docs/WEB-PARITY-REAUDIT.md` + desktop report;
   `b99e2fea`/`65fb38fc`/`e8af3698`/`92b327de` closed sender avatars, poll
   card/composer, offline unlock/encrypted cache, backup gate and auto-update):
   full Google Drive restore/offload/retention/media/upload-progress UI and
   offload/fetch-back UI; reaction details (people/gallery);
   data-saver sync params/size variants/`?w=1280`; Wookie/contact aliases,
   `alias_ids`/`contact.updated`/name validation and contact-map parity;
   partial "Seen by" readers; details tabs/group admin/media/links/contact/
   call/per-chat wallpaper; rules editor; link previews/linkify hardening;
   local search folding (NFD/diacritics); settings parity vs web; compact
   bubble metrics/meta placement; quote jump; Failed-media retry + friendly
   error copy; accessibility layer; inline Instagram carousel viewer;
   notification avatars (Android-specific native); camera/ultra-wide N/A.
2. **Web:** reaction details (people sheet/searchable gallery), per-chat
   wallpaper, data-saver controls/enforcement + size/avatar variants/`?w=1280`
   requests, call/profile cards, appearance reset + GenZ prompt/curated set,
   custom emoji editor parity, inline Instagram carousel viewer/album grid,
   Wookie/contact aliases + `contact.updated`/name validation, browser
   runtime/E2E pass (screenshot harness needs Chromium), residual design/a11y
   P2 (touch targets <44 px, radiogroup roving/arrow keys, tab roles, toast
   overlay, skeleton/type tokens, `appearance-preview` tail-corner mirror,
   nested cards in external settings components) and code P2 residuals from
   `docs/WEB-CODE-REVIEW.md`: `RequireAuth` signedOut redirect drops
   query/hash (`usePathname` only; locked deep links too), duplicate
   `components/poll-voters.ts`, server scheduler `mentions`/`mention_all`
   dropped (`scheduler.rs` builds empty vectors; clients/API type omit them),
   raw exception copy in some details/secret-settings surfaces, details/
   group-admin busy/race guards, media helper duplication. Web camera/
   ultra-wide N/A; notification avatars Android-specific.
3. **Both / validation:** `?w=1280` previews + data saver; device/UI QA of
   YORD redesign on 320/360/390 + 768/1024/1280, real device/OTP/IPv6/Drive
   OAuth live tests, Snapchat live validation (login+cookies, bundle
   discovery, Fidelius text/send, snap media decrypt/peek, rate limits),
   WA view-once video + pin-to-chat live validation, Android 0.9.5/65 install
   + notification media metadata QA, desktop `jachym-desktop` offline
   self-update to 0.2.7; 5,501 old empty-sender group history rows need replay;
   Wookie saved name after app-state sync (may need re-pair if keys invalid);
   vault PIN manual unlock; Cloudflare edge cache TTL for bare `/dl` /
   `/downloads/ppipac-mobile-latest.apk`; msmtp/Twilio ask failures; Laravel
   djt-group domains + public `app.ppipac.solta.tech` DNS/tunnel; real release
   keystore; OpenAPI thumbnail `w` enum 1280 follow-up; optional historical
   duplicate-media cleanup; flaky-test watch list; Kotlin parallel port
   worktree `/home/jachym/ai_slop/ppipac-kotlin` (not `beta`).
4. **Known limits:** saved failed rows without `client_id`; old duplicate rows
   with different `remote_id`s; bridge `client_id` dedupe in-memory/per
   process (server reactions/votes/scheduled/poll creation `client_id` gaps);
   mobile outbox no background task; web caption retry direct API; desktop
   offline attach/linked-caption/poll manual retry; contact names 5,501 old
   rows; WA view-once video fallback; IG Stories local seen only; Snapchat v1
   limits; legacy custom-title tradeoff; `system.auto_lock_minutes=0`.

## 4. Verification notes

- 2027-01-01 final batch: server **917 passed / 0 failed / 1 ignored** (plain
  removal + clippal vault migration; pairing commit 916/0/1), contracts
  typecheck/OpenAPI, node scripts **10/10**; WA bridge **34 files / 421**
  (pairing `6d7823d9`; private reply `2c47fbcd`/`ab66ea4e` **33 files / 408**)
  + typecheck/build; web **86 files / 1235** (final encrypted batch; pairing
  `e18c3802` 83/1209, private reply `cfaff485` 76/1146, V2 `8fdbe642` 78/1164,
  V3 `8ae5c9ef` 83/1208, loading `2ed37f58` 76/1146); mobile **255 files /
  3411** (final encrypted `834407d1`; pairing `ec45ea8d`+`2275385a` 253/3396,
  private reply `f715a89a` 250/3370, loading `9b67623d` 250/3369); desktop
  final core **249+28+6** / app **109** / ffi **22** (private reply `898ca704`
  core 245+26+6/app 96; encrypted `df329981` core 249+28+6/app 101; loading
  `170ee058` app 109). Web deploy `20270101-063719`, backup
  `/tmp/opencode/ppipac-deploy-20270101-063719`, BUILD_ID
  **`ArkcGmoZvWgoRkPU5PPhr`** (22 routes, markers listed in batch), server sha
  `835989c3…` 917/0/1, clippal migration verified (206 rows/26 files, users
  CHECK encrypted 6/6 legacy_plain 0, 208 messages/206 encrypted, 26/26 media
  PPIPAC1, decrypted media hash matches pre-migration backup, agent alive,
  human vaults/sessions unchanged); bridge runtime Baileys patch verified
  `getPairingCodePlatform(["ppipac","Android","13"])` → `{"id":"1","display":
  "Android (ppipac)"}`; OTA runtime 0.9.4 latest
  **`95ca137d-c1ec-5198-a51b-12e1532e80c5`** (created
  `2027-01-01T05:34:49.907Z`, bundle 12,284,244 B, hash
  `63187P-CaGOf0jsgMdUiISdBVfCEJ0ICtLWDrfTw0_w`, 42 assets, backup
  `…/ota-0.9.4-android-backup-pre-private-wa-encrypted`); desktop **0.2.13**
  `9f4bde9c`, tag `desktop-v0.2.13`, workflow `53095149554` 5/5, 14 assets,
  tests core 249+28+6/app 109/ffi 22, linux sha/`--help`/`--check-update`
  verified, host self-update pending. Live QA pending: WhatsApp Android
  (ppipac) label acceptance, real-device private reply quote, `damura30` retry,
  `/api/v1/export` decision; promo pack delivered locally/emailed (videos
  untracked, not public).
- 2027-01-01 batch: server **894 passed / 0 failed / 1 ignored**
  (`14b422fe`, then **896 passed / 0 failed / 1 ignored** at `b1e4fe8f`),
  bridge-meta **26 files / 353 tests** + tsc build (`91385b68`), mobile **249
  files / 3344 tests** (`9e307e03`, tsc clean), web **72 files / 1114 tests**
  (`e291f0d5`, tsc clean), desktop core **243+26+6** / app **82** / ffi **22**
  (`ef584068`, fmt clean). OTA runtime 0.9.4 latest
  **`eff06d3f-ec89-5ab3-a039-79a802593d6f`** created
  `2026-12-31T23:12:02.772Z`, bundle 12,261,134 B, hash
  `nLss6kbhQd_12ilHYDpeooFz595TtWoq5k6YcJd0Pig`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-chat-updated`; web deploy
  `20270101-000936`, backup `/tmp/opencode/ppipac-deploy-20270101-000936`,
  BUILD_ID **`lvZ_L8AlUstCZflI-mE-y`**, server sha `6a82d7c9…`, meta dist
  rebuilt, stack PIDs server 2133185 / wa 2133194 / chat 2133198 / meta
  2133202 / snap 2133206 / web 2133209 / clip-pal 2133220, health 200; vault
  locked after restart → PIN unlock runs `migration_legacy_placeholders_v2`
  (DB read-only: 2 target chats, 0 visible plaintext `Chat updated`,
  unread_negative 0); DM `chat-updated-deploy-20270101-000936`; desktop
  **0.2.12** `3b07685e`, tag `desktop-v0.2.12`, workflow `53054093670`
  success 5/5, 14 assets, linux sha/`--help`/`--check-update` verified, host
  self-update pending; mail works via
  `msmtp -a bot --from=jachym@solta.tech` (completion email 2027-01-01).
  Orbit `beta-design` HEAD `dba8461b` with uncommitted
  `threads-search.html/.css` pending JS + QA/budget; Blood waiting; skips
  still pending user OK; vault unlock live tests pending.
- 2026-12-31 third batch: mobile **248 files / 3324 tests** (Share `6523a4a4`,
  tsc clean), web **70 files / 1091 tests** (`0c082f72`, tsc clean; BUILD_ID
  `WYb9abX2ZldqHuOh6ULJ9` deployed 21:08:04 CET backup `…-210804`; markers
  `navigator.share`/`canShare`/`share.copied/failed/unsupported`/`?message=`),
  desktop core **231+26+6** / app **78** / ffi **22** (`86cd4899`, fmt clean;
  release **0.2.11** `a9f01a50`, tag `desktop-v0.2.11`, workflow 53031276895
  5/5, 14 assets; linux sha/`--help`/`--check-update` verified; host
  self-update pending). OTA runtime 0.9.4 latest **`02b68568-b570-5278-
  ad4b-924ef6b8c62f`** (2026-12-31T20:08:25.423Z, bundle 12,247,313 B, hash
  `b4uO9-h1SR_7FSlFhzQLr1zkH2ihB9OpouLzaBADEpY`, 42 assets, backup
  `…/ota-0.9.4-android-backup-pre-share`; supersedes `4c2a558f…`). Share
  deploy: backup `…-210804`, server/bridges unchanged `7d843f23` sha
  `d75d2d15…`, stack PIDs server 1987180 / wa 1987183 / web 1987201 / chat
  1987186 / meta 1987190 / snap 1987193 / clip-pal 1987207, health 200,
  whisper `ready=true`, vault locked after restart → PIN, DM
  `web-share-deploy-20261231-210804`. Feed proxy tests corrected to **889
  passed / 1 flaky retention (passes isolated) / 1 ignored** (3 new proxy
  tests pass; deploy 18:45:39 backup `…-184539` server sha `d75d2d15…`, auth
  smoke 401/400/401 expired/tampered/502 expired/404 foreign account OK, live
  Range 206 not smoke-tested due vault locked). Separate branches unchanged:
  Orbit `beta-design` HEAD `e1b377cd` (uncommitted modular CSS split/photos
  `sq-*`/threads-search+qrcode-generator vendor pending integration/QA; agent
  repeatedly rate-limited; 82-item QA pending; aggregate budget fail/index
  pass; real backend wiring/calls placeholder/real device/T-Mobile not
  measured), Blood `blood-port` `cfb0814e` (no port, waits user go-ahead,
  toolchain blocker). Skipped platforms (incl. Linux desktop share sheet →
  clipboard+toast) still need explicit user OK.
- 2026-12-31 second batch: server **889 passed / 1 flaky retention (passes
  isolated) / 1 ignored** (proxy `7d843f23`; previous doc recorded 890/0/1;
  transcription hardening 886/0/1 at `6124dc8a`; poll/avatar 873
  and 872 passed/1 ignored), mobile **246 files / 3303 tests** (recording
  243/3227, transcription 245/3277, poll 243/3231, avatars 243/3241, typing
  241/3188, placeholder 241/3193, reels 241/3194; tsc clean), web **68 files /
  1063 tests** (recording 66/1022, transcription 68/1063, poll 66/1030, typing
  63/973, placeholder 63/982, reels 64/989; build BUILD_ID
  `j2dldlZpPMrBpbTCv12ZW` deployed 15:46:47), desktop core up to 220+26+6 /
  app 75 / ffi 22 (recording 214/app 67, transcription 220/app 75, poll 218/
  app 68, avatar 218/app 68, typing 210/app 52, placeholder 213/app 56).
  Deploys: 10:11:33 backup `…-101133` `KbqGHeSluTL1EZ1hQxjul`; 10:37:17
  `…-103717` `3XSN6qGYo7qd2h3loBMe-`; 13:24:44 `…-132444`
  `G6Q2oOIJT7teRnBmsBfPV`; 15:46:47 `…-154647`
  `j2dldlZpPMrBpbTCv12ZW`; 18:45:39 `…-184539` server proxy sha `d75d2d15…`,
  web BUILD unchanged. APK 0.9.6/66 `146a6be1` 47,367,770 B sha256
  `a0ef26a5388af202622894a3fb8f6a0bfdb4514e5eff65fb62e56767f22155f1`; OTA
  0.9.4 latest `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` (2026-12-31T17:46:53Z,
  12,219,078 B, hash `RWtRLk-ncWBjq7jhJDzJz_KcqnbdxDQMDbXUp6d34xqc`).
  Desktop 0.2.8 `3af7c6e3`, 0.2.9 `4f906172` (workflow 52963631046 5/5),
  0.2.10 `53ef4db3` (workflow 52985262204 5/5), 14 assets each; Laravel
  countdown `4bbaf41` PHPUnit 54/635 + JS 7; Caddy perf backup
  `Caddyfile.bak-20261231-115133`; disk cleanup ~25.6G freed (185G used/26G
  free after; docs-time `df -h /` 194G used/17G free, 93%). Separate branches:
  Orbit `beta-design` HEAD `e1b377cd` (chat-extras committed; uncommitted
  CSS-split/threads-search/qrcode-vendor/photos files present at verification);
  Blood `blood-port` `cfb0814e`. Skipped platforms still need explicit user OK.
- 2026-12-31 release/web/Laravel batch: web `tsc --noEmit` clean, vitest
  **62 files / 963 tests**, `next build` success (Next 16.5.0 Turbopack, 22
  static pages, local test build `WGkM4SOFVXSLyAkvJu70A`; live deploy
  `5e3VNuDHYzo_434RWFB8B` at 02:58:48 CET, backup
  `/tmp/opencode/ppipac-deploy-20261231-025658`, MainPID 966454, server
  966461:18090, WA 966469:18091, chat 966474:18101, meta 966477:18102, snap
  966484:18103, web 966494:18092, clip-pal 966498, health 200, vault locked,
  DM queued+push; server/bridges unchanged `82adaba2`). Mobile **239 files /
  3171 tests**, tsc clean, Kotlin **20/20**; mobile 0.9.5/65 `9fff73c0`
  runtime 0.9.4, APK 47,330,226 B sha
  `086651e4937ca7a21c373c8b502c9e9b93463e162c056b46c28dc9ad4a39b2db`, cert
  `fac61745…`; OTA runtime 0.9.4 `927a8b55-267b-526e-a0ee-0dfa9098a6e5`
  (`2026-12-31T01:57:27.746Z`, 12,107,002 B sha b64url
  `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets). Desktop core
  204 + 26 + 6 / app 52 / ffi 22, fmt clean; 0.2.6 `bb3f59d8` (14 assets, CI
  52832249337 success) and 0.2.7 `94f35351` (tag `desktop-v0.2.7`, CI
  52882618016 success, 14 assets). Laravel `9c83bc4` 49 tests/527 assertions,
  live `clipspace.solta.tech` + `ppipac.solta.tech`; `app.ppipac.solta.tech`
  NXDOMAIN and djt-group domains still blocked (see §3); i18n 2,295 keys each
  across 19 locales, 0 missing refs. Skipped-platform entries still need
  explicit user OK.
- 2026-12-30 later batch (deployed 13:28 CET, OTA `c8552e46`, desktop 0.2.5):
  mobile **238 files / 3130 tests**, server **855 / 1 ignored**,
  whatsapp-bridge **378**, bridge-meta **344**, bridge-chat **214**,
  snapchat-bridge **140**, web **50 files / 600 tests** + Next build, desktop
  core **159** (+21 `api_mock`, +6 `update_fixture`) / app **44** / ffi **22**.
  OTA 0.9.4 `c8552e46-9530-5198-aa16-e232669f1d82`, createdAt
  `2026-12-30T12:32:23.256Z`, bundle 12,099,322 B sha256-b64url
  `tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`; APK/latest
  unchanged 0.9.4/64 sha `86a43321…`. Deploy 2026-12-30 13:28 CET (backup
  `/tmp/opencode/ppipac-deploy-20261230-132825`, `latest` symlink; PIDs server
  136163:18090, WA 136172:18091, chat 136178:18101, meta 136182:18102,
  snapchat 136186:18103, web 136189:18092 BUILD_ID `M9uuBRtdQN5gb-JsTAPp52`,
  clip-pal 136204; all health 200, logs clean; public health 200, latest
  0.9.4/64, `/dl` 47,299,470 B; vault locked; DM queued/push; independent
  verify pending on live QA). Desktop 0.2.5 `5f138815`, tag `desktop-v0.2.5`,
  release 14 assets, workflow 52750417672 success attempt 2 (macos-arm64
  rerun), linux/macos sha verified, `--help` 0.2.5; host offline self-update
  pending. Power outage ~11:36–12:46 CET: `ppipac-stack.service` was disabled
  and did not auto-start; started manually, user unit + linger now enabled.
- 2026-12-30 final batch (deployed 06:03 CET; mobile 0.9.4 released):
  mobile **233 files / 3067 tests**, server ~**838 passed** (flaky isolated) /
  1 ignored, whatsapp-bridge **360** (bridge 360/server 776/mobile 2942 at
  Wookie commits), bridge-meta **25 files / 342 tests**, web **49 files / 584
  tests** + Next build, desktop **239**; notification-reply native 16 tests +
  `:app:compileDebugKotlin`. Mobile 0.9.4 `63238ca9` (app.json `652f9cb1`,
  tag `mobile-v0.9.4-beta`), APK 47,299,470 B sha
  `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`; OTA
  `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03` created `2026-12-30T04:44:01.262Z`,
  bundle 12,070,017 B sha256-b64url
  `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`, 42 assets; latest 0.9.4/64.
  Deploy 2026-12-30 06:03 CET (backup
  `/tmp/opencode/ppipac-deploy-20261230-055530`, STATE.txt; PIDs server
  608211:18090, WA 608215:18091, chat 608225:18101, meta 608228:18102,
  snapchat 608231:18103, web 608234:18092 BUILD_ID `gPAanGAJmMPIFl_mgdIVY`,
  clip 608243; all health 200, logs clean, backup routes 401, vault locked,
  legacy `.bak` `jachymsolta` 2 files pending unlock; independent verification
  all 8 groups PASS; DM `deploy-63238ca9`).
- 2026-12-28 later batch (deployed 03:47 CET + OTA `b130cff3`): mobile **205
  files / 2758 tests** (tsc clean), server **715 passed / 1 ignored** (flaky
  under load: `a_refused_locked_vault_push_is_not_recorded_as_applied`,
  `backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
  whatsapp-bridge **347**, bridge-meta **293**, bridge-chat **214**,
  snapchat-bridge **140**, web **34 files / 390 tests** + Next build, desktop
  unchanged core **145** (+21 `api_mock`, +6 `update_fixture`) / app **37** /
  ffi **22**; fmt/tsc clean. Live deploy 2026-12-28 03:47 CET (backup
  `/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; `/tmp` 549M free),
  OTA `b130cff3-60fe-583f-ad27-7c13000cd609` (created
  `2026-12-28T02:45:34.623Z`, bundle 11,432,809 B sha256-b64url
  `0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`, 42 assets, backup
  `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`).
- 2026-12-28 live deployment/OTA/desktop verification (final matrix PASS after
  residual fixes; latest residual fixes tested by agents + final verify PASS
  with tiny items then fixed): server **696 passed / 1 ignored**, whatsapp-bridge
  **332**, bridge-meta **291**, bridge-chat **214**, mobile **200 files / 2668
  tests**, web **33 files / 384 tests** (`--testTimeout=0`; unrelated
  `appearance.test.ts` contrast test flaked ~20 s under load with default
  timeout) + Next build pass, desktop core **145** (+21 `api_mock`, +6
  `update_fixture`) / app **37** / ffi **22**; fmt/tsc clean. Live deploy
  2026-12-28 00:01 CET (backup `/tmp/opencode/ppipac-deploy-20261228-000148`),
  OTA `dddf7521-6a53-5b4a-ae24-582d510c4460`, desktop 0.2.3 `a7815b4` (tag
  `desktop-v0.2.3`, workflow run 52185162147).
- 2026-12-27 batch initial verification: server **693 passed / 1 ignored**
  (avatar prewarm/legacy WA group + `client_id`
  payload tests), bridge-meta **291 / 21 files**, bridge-chat **214 / 13
  files**, mobile **200 files / 2653 tests** (offline outbox, avatar retry 29
  tests, update fallback 7 files/82), web **32 files / 373 tests** with
  `--testTimeout=0`, desktop core **143**
  (+21 `api_mock`, +6 `update_fixture`) / app **35** / ffi **22**.
- Client status was checked against the `beta` tree at `6fa861b` and the
  commits named in the matrix. Tests after the pin batch and guard fixes: server **685 passed /
  1 ignored** (was **674 passed / 1 ignored** after `2ff6614`; was 673 after
  `72142a7`, 661 passed / 1 ignored after `3048b13`); snapchat-bridge **13
  files / 140 tests** after `f28685a` (logout drains dispatcher; emit propagates
  queue rejection; hermetic `npx vitest run`); bridge-meta **282**;
  whatsapp-bridge **332 tests / 27 files** after `f17be75`/`f87fa8d` (pin/unpin
  + 403 forbidden; was **315** after `9e1f5a8`, +1 hardening test on top of
  **314** after `1de2d66`, +11 `test/browser-pairing.test.ts` for Android
  companion config/payloads; baseline 303); bridge-chat unchanged; mobile
  **193 files / 2556 tests** after `1c61ad4` (deleted pinned messages filtered
  from banner / not resurrected by `pinsAfterMessageUpdate`; was **193 files /
  2555 tests** after `d9909e8` pin + flat action sheet; was
  **192 files / 2538 tests** after `e8f224e`/`be6d903`, camera black-preview +
  heart/reaction-chip fixes, +10 tests, independent verify PASS, `tsc` clean;
  was **191 files / 2528 tests** after `8e4cefc` epoch-zero cookie expiry fix,
  no count change from `93ddd80`, Snapchat login/source) and **190 files / 2497
  tests** after `0bba3e2` (reaction-details sheet on reaction-chip long-press,
  +6 tests; JS-only, shipped in 2026-12-26 OTA `90091c39-3e1e-588c-a3ac-3a0edcbbe917`)
  and **189 files / 2491
  tests** after `72ca15d` (Edit primary message action; JS-only, shipped in the
  same OTA); mobile **188 files / 2486 tests** at 0.9.2/0.9.3 APK baseline (no
  JS changes vs 0.9.2 at APK publish); web **30 files / 353 tests** after
  `78c9b4a` + Next build (was **29 files / 347 tests** after `6cc7aec`, 333
  tests before Snapchat); desktop app **31** / core **132** (+21 `api_mock`, +6
  `update_fixture`) / ffi **22** after `34765b3`/`6fa861b` (stale pin/jump guard
  + 0.2.2 release), fmt clean (was app 30 after `78c9b4a`, app 29 / core
  127 (+21 `api_mock`, +6 `update_fixture`) before pin; app 26 / +20 `api_mock`
  earlier). License files unchanged (FSL-1.1-Apache-2.0; WhatsApp bridge
  AGPL-3.0-or-later; `docs/legal/THIRD-PARTY.md` already lists `expo-camera`
  58.0.15 MIT). No failures.
- Mobile releases: 0.9.4 (`63238ca9`, app.json `652f9cb1`, tag
  `mobile-v0.9.4-beta`, APK 47,299,470 B sha
  `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`), current
  OTA runtime 0.9.4 `c8552e46-9530-5198-aa16-e232669f1d82`, createdAt
  `2026-12-30T12:32:23.256Z`, bundle 12,099,322 B sha256-b64url
  `tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets (prior
  `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03`, createdAt
  `2026-12-30T04:44:01.262Z`, bundle 12,070,017 B sha256-b64url
  `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`); previous 0.9.3
  (`320d4ca`, tag `mobile-v0.9.3-beta`, APK 46,399,658 B
  sha `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`),
  superseded; its last OTA
  `b130cff3-60fe-583f-ad27-7c13000cd609`, createdAt
  2026-12-28T02:45:34.623Z, bundle 11,432,809 B sha256-b64url
  `0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`, 42 assets, contains latest
  UI/UX fixes + contact names/backfill + offline outbox + avatars + update
  fallback + Pin to chat + flat action sheet
  (`genericViewOnce`/`isUnavailableViewOnceStub`, `thumbnailWidthFor`/
  `shouldUpgradeThumbnail`, `resolveDownloadFileName`,
  `validDisplayName`/`buildContactDirectory`, `foldSearchText`,
  `LinkPreview`/`extractUrls`, `ppipac.outbox`/`offline.outbox`/`outbox`/
  `PinDurationSheet`/`AvatarLoadTracker`/`looksLikeNetworkError`/
  `shouldShowBlockingUpdateError`, no `moreOpen`/`overflowOpen`/
  `hasOverflowActions`/`canMore`); latest `latest.json` sha prefix `8b99d15f…`,
  no APK/`latest.json` change; old OTA backup
  `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`; supersedes
  `dddf7521-6a53-5b4a-ae24-582d510c4460` (created
  2026-12-27T23:01:12.132Z, 42 assets, bundle 11,344,412 B sha256-b64url
  `wOBJNvGdXWGVCbOYDfkRlR_v_AhZ5aTT9ziAjQmJuzo`, offline/avatars/update
  fallback; old backup `/tmp/opencode/ota-0.9.3-android-backup-pre-offline`)
  and `95d7355e-3f04-57bb-a465-6435dc0cdd7c` (created
  2026-12-26T21:52:06.172Z, 42 assets, bundle 11,205,657 B sha256-b64url
  `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`, Pin to chat + flat action
  sheet; old backup `/tmp/opencode/ota-0.9.3-android-backup-pre-pin`) and its
  predecessors `5d509f61-c67f-536d-a7f9-150d3a0ef43a` (created
  2026-12-26T14:15:14.692Z, 42 assets, bundle 11,156,113 B sha256-b64url
  `OohD8V0GfPP4mw-DToD2ugiWdvl3LZNFQv5YNW5IKvk`, heart clamp helpers + no
  `pickCameraPictureSize`; old backup
  `/tmp/opencode/ota-0.9.3-android-backup-pre-heart-camera`), which superseded
  `90091c39-3e1e-588c-a3ac-3a0edcbbe917` (Snapchat UI; bundle 11,157,091 B,
  sha256-b64url `epv-TRuatN7AtOuogtS9A7-PlhaKZPGezm7Vzy9ZRr0`, contains
  `snapchat-login` / `snapchat-session` / `signInWithSnapchat`) and
  `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`; old 0.9.2/0.9.1 manifests still 200;
  APK 63 fixes 0.9.2 camera-open crash) and earlier 0.9.0 (`81fb6fd`, tag
  `mobile-v0.9.0-beta`, APK 52,440,535 B sha
  `945654be2f2d9d2196ab24745339f13202ba248cc8cd96126604d99a2d684f20`, OTA
  runtime 0.9.0 `ab1e32bb-f601-5941-a947-87810d191219`), 0.9.1 (`d21bf11`,
  tag `mobile-v0.9.1-beta`, APK 52,443,323 B sha
  `0783efa6e43b9903e8111916f0c39f6978a653ee4a71bda10b310268398410d0`, OTA
  runtime 0.9.1 `6bce6741-cac2-5443-a762-b8ca1162c09f`), 0.9.2 (`86b00eb`, tag
  `mobile-v0.9.2-beta`, APK 46,399,658 B sha
  `2fd5a2b6af58278229047afaa8701f952c9fa6b4bac3b28482af7140fda42c82`, OTA
  runtime 0.9.2 `8dfcb3a7-222f-58c8-a5f9-65de2a32402e`); public `latest.json` +
  `/dl` serve 0.9.3 / 63 (`required: false`); DM sent; 0.8.0 OTA
  `40d08070-6970-5840-a486-883b2ee42619` untouched. `barcodeScannerEnabled`
  false now applied (0.9.2): ML Kit barcode runtime dropped, no in-app QR
  scanning. Older runtimes (0.9.2/62 or below) need manual APK 63 install
  (Play Protect bypass for SMS permissions) then Wi-Fi OTA.
- Desktop release 0.2.5 `5f138815`, annotated tag `desktop-v0.2.5`, GitHub
  release **14 assets** (5 archives + 2 debs + `.sha256`), workflow
  `52750417672` success attempt 2 (macos-arm64 rerun), linux/macos sha
  verified, `--help` 0.2.5; notes outbox uncertain/unconfirmed auto-retry
  parity. Host `jachym-desktop` offline pending 0.2.5 `--self-update`. 0.2.4
  (`ea1d12a7`) superseded. Earlier 0.2.3 `a7815b4`, annotated tag `desktop-v0.2.3`, GitHub
  release 10 assets (5 platforms + `.sha256` sidecars), workflow run
  52185162147 success, linux binary `--help` 0.2.3; notes offline queued
  auto-send parity + FIFO + paused auth/locked + classifier. Host
  `jachym-desktop` offline pending 0.2.3 `--self-update`. Earlier 0.2.2
  `6fa861b`, tag `desktop-v0.2.2`, 10 assets, workflow run `52014189826`
  success attempt 4, linux binary `--help` 0.2.2 (sha `3d033c3b…`), Pin to
  chat parity + stale guard + Snapchat source; 0.2.1
  was `ded8d68` (published 2026-12-24T12:37:48Z, 10 assets), 0.2.0 was M3
  (`f12f9df`), 0.1.4 older (`71a0032`).
- Stack deployed 2026-12-30 13:28 CET (backup
  `/tmp/opencode/ppipac-deploy-20261230-132825`, `latest` symlink): server
  `18090` PID 136163 (`dispatch_uncertain`/reclaim), WA `18091` 136172
  (`WA_DEVICE_NAME`/`Android (ppipac)` tuple), chat `18101` 136178, Meta
  `18102` 136182, Snapchat `18103` 136186, web `18092` 136189 (BUILD_ID
  `M9uuBRtdQN5gb-JsTAPp52`), clip-pal 136204; `WA_BROWSER=android`,
  `WA_DEVICE_NAME` unset (default `ppipac`); all health 200, logs clean;
  public health 200, manifest 204 (until OTA update), latest 0.9.4/64, `/dl`
  47,299,470 B; vault locked post-restart; DM queued/push; user unit
  `ppipac-stack.service` + linger enabled after 11:36–12:46 outage. Earlier
  2026-12-30 06:03 CET deploy (backup
  `/tmp/opencode/ppipac-deploy-20261230-055530`, STATE.txt; prev 20261229
  backup removed): server `18090` PID 608211 (sha `f7d8e57e…`:
  backup/server/`server_backup_pending`/`gif_url`/backup/drive), WA `18091`
  608215, chat `18101` 608225, Meta `18102` 608228, Snapchat `18103` 608231,
  web `18092` 608234 (BUILD_ID `gPAanGAJmMPIFl_mgdIVY`, `server-backup`/
  `Export data`), clip-pal 608243; bridge-meta `gif_url`, WA
  `quotedSnapshot`/`namePriority`/`resyncAppState`; all health 200, logs
  clean, clip-pal-agent coder on allowlist, Caddy unchanged; public health
  200, manifest 0.9.4, latest 0.9.4/64, `/dl` 47,299,470 B sha; backup routes
  401 unauth; legacy `.bak` `jachymsolta` 2 files pending unlock; vault
  locked; DM `deploy-63238ca9`; independent deploy verification all 8 groups
  PASS. Earlier 2026-12-28 03:47 CET deploy (backup
  `/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; old backups cleaned,
  `/tmp` 549M free; `origin/beta` = `bb14ad8`): stack MainPID 2712680, server
  `18090` PID 2712689, WhatsApp `18091` 2712698, web `18092` 2712716 (BUILD_ID
  `rO49OZW…`, NFD fold + `\p{L}` links + YORD), chat `18101` 2712704, Meta
  `18102` 2712707, Snapchat `18103` 2712713; all health 200, logs clean, Caddy
  unchanged; public HTTPS health 200; `latest.json` 0.9.3/63 unchanged APK sha
  `087ff2df…`; DM sent; vault locked → unlock PIN (contact backfill migration
  + WA reconnect on unlock; WA Android pairing intact, watchdog
  `whatsapp-disconnected` muted); independent verification PASS. Earlier
  2026-12-28 00:01 CET deploy (backup
  `/tmp/opencode/ppipac-deploy-20261228-000148`; stack restart ~00:01/00:07):
  server `18090` PID 2412043, WhatsApp `18091` 2412049, chat `18101` 2412054,
  Meta `18102` 2412057, Snapchat `18103` 2412064, web `18092` 2412067
  (BUILD_ID `Gn7e4SJy06sKL4NU3Fswg` with YORD + `outbox`/`Send now`/`Paused`),
  clip-pal 2412080; all 6 ports health 200, logs clean, Caddy unchanged;
  public HTTPS health 200; `latest.json` 0.9.3/63 unchanged APK sha
  `087ff2df…`; server binary has sender avatar prewarm/stale refresh strings;
  meta+chat dists idempotency; independent verification PASS; vault locked
  post-restart pending PIN unlock; WA unlinked 2026-12-28 00:10 CET for fresh
  Android-companion re-pair (backup
  `/tmp/opencode/ppipac-unlink-backup-20261228-001052/`), watchdog
  wa=disconnected; `/tmp` tmpfs hit 100% during a test run (used `/var/tmp`);
  `/tmp/opencode` ~7.3 GB. Earlier 2026-12-26 22:57 CET deploy (backup
  `/tmp/opencode/ppipac-deploy-20261226-225136`, 1023M; built from `1c61ad4`):
  server `18090`, WhatsApp `18091`, chat `18101`, Meta `18102`, Snapchat
  `18103`, web `18092` (BUILD_ID `SfgN3FmqkKidMrR0yvs5t`, chunk
  `1h6yba_-hhcq3.js` with Pin to chat/Unpin/Pinned, YORD), stack MainPID
  1630183; all health 200, logs clean, Caddy unchanged; migration applied pin
  columns to `clippal` + `jachymsolta` (38 cols), `ockotajny` migrates on
  unlock; public HTTPS health 200, `latest.json` 0.9.3/63 unchanged APK sha
  `087ff2df…`, `/dl` 302→200, Snapchat bridge healthy; independent verification
  PASS; vault locked post-restart pending PIN unlock (user DB files are not
  SQLCipher at file level — field-level app encryption; only
  `open_messages_pool` runs migrations on unlock). Earlier 2026-12-26 ~01:32
  CET deploy (backup `/tmp/opencode/ppipac-deploy-20261226-013238/`): server
  `2ff6614` + web YORD (Snapchat source) + WA bridge (`WA_BROWSER=android`) +
  Meta/chat bridges + new `services/snapchat-bridge`; all six listeners health
  200; Playwright 1.66.1 chromium-headless-shell rev 1260 at
  `.run/playwright-browsers` (gitignored, `PLAYWRIGHT_BROWSERS_PATH`);
  `deploy/.env` gained `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_URL`,
  `WA_BROWSER=android`, `PLAYWRIGHT_BROWSERS_PATH`; independent verification
  caveat: root `node_modules/playwright` 1.65.2 vs bridge-local 1.66.1
  (bridge-local correct); `BACKUP_TOKEN_KEY` in `deploy/.env`,
  `GOOGLE_CLIENT_ID/SECRET` missing. Earlier 2026-12-24 23:23 CET deploy backup
  `/tmp/opencode/ppipac-deploy-20261224-231840/` remains. See
  [DONE.md](../DONE.md) and [TODO.md](../TODO.md).
- Device-only checks (restored YORD appearance, 0.9.3 camera-open crash fix +
  camera/ultra-wide Android+iOS lenses/system fallback/4096 downscale, camera
  black-preview fix `e8f224e` preview/capture resolution, flying heart clipping
  at edges and reaction chip at larger font scale `be6d903`, pin-to-chat live
  WhatsApp validation (vault PIN unlock + lazy DB migration verification, real
  group pin/unpin admin vs member copy, other member banner, cross-device pin
  sync, LID/participant key, history pin state, `409 pin_limit`/403 copy,
  desktop `pinned_by`/pixel offset polish, web/desktop English labels), 1280px
  previews/data saver, notification icons/avatars, Stories profile pics/swipe/
  reduced motion, Reels hold-to-2x, Drive backup UI, Slack/Discord hideable
  login, IG send collapse/voice/auto-resume/call events, WhatsApp group
  avatars, Snapchat mobile Android/iOS WebView login+cookies, live bundle
  discovery, Fidelius text/send, snap media decrypt/peek/no-Opened on a second
  device, rate-limit tolerance, WhatsApp `WA_BROWSER=android` fresh re-pair +
  view-once photos verified live / video validation pending after vault unlock,
  offline outbox validation on OTA `b130cff3` (airplane-mode sends, app kill
  mid-queue, background limits, real expo-network reconnect, OTA download,
  avatar retry/stale refresh, zoom QA), 2026-12-28 later batch live QA (link
  preview/search/contact names/share-download/photo lag/contact backfill +
  WA reconnect after PIN unlock, history replay for 5,501 old empty-sender
  group messages), desktop host 0.2.3 self-update, vault unlock + lazy DB
  migration, mail API
  key, SMS module, inline reply, mute
  propagation, New chat, search/avatar smoothness, experimental feed/WebView,
  Reels pager, scrubber/retry UX) remain in [TODO.md](../TODO.md).
