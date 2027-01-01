# What is already done

#Co-created by ai DeepSeek V4.1 Flash 1017

Everything in this file shipped or is verified in the working tree; the open
list lives in [TODO.md](TODO.md). Newest batches first, with the test counts
that stood when they were closed.

### WhatsApp pairing recovery + Android (ppipac), native private replies, encrypted-only storage, web parity & quiet loading, deploy `063719`, OTA `95ca137d`, desktop 0.2.13 (2027-01-01 final batch)

- **WhatsApp pairing fix (web/mobile/bridge/server):** root causes were bridge
  `browser.ts` returning a Chrome tuple while indexed Android iteration expected
  Android (Baileys 7.2.3 iterated it → `Chrome (Ubuntu)`/Chrome Safari instead
  of Android (ppipac)), web silently auto-refreshing 15 s before the 60 s
  expiry and wiping the socket/code while the user typed, and WS-only transient
  `pairing_code` (`damura30` 3 attempts 01:34–01:39Z → `pairing_expired`;
  multi-account isolation worked for `jachymsolta`/`dandul`).
  - **bridge `6d7823d9`:** plain tuple `["ppipac","Android","13"]` + Baileys
    patch `services/whatsapp-bridge/patches/baileys+7.2.3.patch`
    (postinstall/prebuild; Dockerfile copies before `npm ci`) sending
    `companion_platform_id="1"` + `companion_platform_display="Android
    (ppipac)"`; QR Android index 9; DeviceProps `os=ppipac`/ANDROID_PHONE/
    Android UA; stable code/live socket on idempotent start (even
    `replace:true`), explicit refresh live socket, expiry `expired`/
    `pairing_expired`, timeout/401 wipe, stop/abandon, per-user isolation; API
    `getPairingState`/`subscribePairing`/`replayPairing`/`refreshPairing`/
    `abandonPairing`; HTTP `/sessions/:user/pairing[/refresh|replay|abandon]`;
    fields phase/code/phone_number/issued_at/expires_at/last_error/error_code/
    can_refresh/updated_at; events replay `pairing_code`/`qr`; tests 34 files/
    421, typecheck/build.
  - **server `bd419f93`:** `GET /api/v1/whatsapp/pairing` (`WhatsAppPairing`:
    phase/active/code/phone_number/expires_at/retryable/error/error_code/
    device_name/linked_device_name/updated_at, owner-only no-store),
    `POST /pairing/{refresh,subscribe,abandon}`, WS replay `pairing_state`+
    `pairing_code`; idempotent same-number valid code no stop/start; linked
    requires explicit `replace:true` else `409 already_linked`; stop/abandon
    clear; DB persists only active/valid code and never logs it; restart
    reconciliation `unavailable`/retryable; error mapping; per-user isolation/
    cooldown; tests 916 passed/0 failed/1 ignored (917 with encrypted batch).
  - **web `e18c3802`:** no silent refresh/wipe; stable code full TTL +
    countdown/progress; explicit Get new code confirm/Stop pairing; phone input
    preserved; recovery subscribe/GET+WS replay on open/reconnect/focus/
    visibility/online; explicit refresh; `/whatsapp/stop`; phases/label from
    real `linked_device_name` (no invented Android); friendly errors
    already_linked/unlink/unsupported/locked/rate-limit/network; a11y; 29
    `connect.*` keys ×19; tests 83/1209.
  - **mobile `ec45ea8d` + `2275385a`:** stable code/TTL, explicit New code/QR/
    Stop, recovery GET+subscribe replay, phases, server-provided label, QR
    polling scannable/foreground recovery/New QR, 18 keys ×19, review hardening
    (phone country format, snapshot apply/out-of-order guard, unmount abandon);
    tests 253 files/3396.
  - Existing linked sessions keep old label until fresh unlink+re-pair;
    `damura30` can retry after deploy; live WhatsApp acceptance of Android
    (ppipac) display not device-tested; fallback `WA_BROWSER=web`.
- **Private reply native quote fix (mobile/web/desktop/server/bridge):** old
  clients baked `> Sender: text` because server rejected cross-chat `reply_to`;
  live message `ed26ffc5…` delivered/read with `reply_to NULL`.
  - **server `c38b114f`:** send/scheduled accept `private_reply_message_id`
    (mutually exclusive `reply_to`), validate direct target + source group
    message + peer via LID/PN aliases, errors `invalid_private_reply`/
    `private_reply_not_group`/`private_reply_not_direct`/`private_reply_self`/
    `private_reply_peer_mismatch`, unsupported `409 private_reply_unsupported`
    with details `fallback:"text_prefix"`; stores real cross-chat `reply_to` +
    encrypted `quoted_snapshot` (`private_reply`, source_chat_id/title, sender
    id/name, message id/remote id/kind/text, media flags, view-once/deleted
    redacted); hydration allows flagged cross-chat target, flat reply source
    fields; bridge payload `reply_to_chat_remote_id`, `reply_to_participant`,
    `reply_to_snapshot` (sanitized); tests 902 pass/1 ignored/1 flaky isolated
    pass (plus newer suites).
  - **bridge `2c47fbcd` + `ab66ea4e`:** explicit `contextInfo` (`stanzaId`,
    source `remoteJid`, `participant`, sanitized `quotedMessage`), cache hit
    preferred/cache-miss snapshot fallback, polls synthetic quoted key, normal/
    same-chat unchanged, JID/alias normalization, view-once/deleted/media safe
    snapshots, mock parity; tests 33 files/408, build/typecheck; real WhatsApp
    device QA pending.
  - **web `cfaff485`:** Reply privately opens/reuses DM via
    `openDirectChatFromMessage`, real composer quote state, sends
    `private_reply_message_id` (scheduled too), outbox persists idempotency/
    snapshot, 409/legacy fallback once same `client_id` clean localized prefix
    without raw `>`, hydrated/raw quote cards sender·group with media/voice/
    view-once icons, tap jump `/app/chat/<source>?message=<id>` or toast,
    legacy `> ...` styled blockquote, 24 keys ×19; tests 76/1146.
  - **mobile `f715a89a`:** source snapshot into DM composer reply state,
    `private_reply_message_id` via normal send/outbox (snapshot local stripped
    on wire), offline retry same `client_id`, fallback once same `client_id`
    persisted, quote cards/jump/legacy blockquote, 8 keys ×19; tests 250
    files/3370.
  - **desktop `898ca704`:** Reply privately action (group incoming WhatsApp
    only, `Capability::PrivateReply`) → `POST /chats/direct/from-message`,
    composer quote state, `private_reply_message_id` via outbox/retry/offline,
    quote cards/jump/legacy blockquote, 409 fallback clean prefixed message,
    API/models `open_direct_chat_from_message` + snapshot parsing; tests core
    245+26+6/app 96/ffi 22 (later totals differ). Desktop has no scheduled flow
    for `private_reply_message_id`.
- **Plain storage mode removed (server/contracts/scripts/mobile/web/desktop):**
  live only plain account was `clippal`; `/api/v1/export` decrypted JSON
  remains a separate decision.
  - **server/contracts/scripts `2d668da2`:** removed `StorageMode::Plain`/
    `PlainVault`/branches/`open_plain`/plain_mode fields; register/setup require
    encrypted vault (`400 encrypted_required`), legacy plain login/session
    `403 plain_migration_required`, `POST /auth/migrate-storage`; DB users
    rebuild `CHECK(storage_mode='encrypted')` + `legacy_plain`. Clippal startup
    `assistant::bootstrap` creates/loads `data/assistant.key` (0600, 32 B master
    never logged), Argon2id server-managed vault (`kek_source:"server"`),
    re-encrypts 206 messages text/raw_metadata/poll/mentions/media
    transcription/rules/SMS, 26 media PPIPAC1, credentials, scheduled/
    reminders; idempotent/crash-safe; auto-unlocks clippal in memory. Clip-pal
    scripts use authenticated `/internal/agent/clip-pal/{messages,context,media}`
    + `/internal/agent/users`/`gen-z` with loopback `AGENT_TOKEN`
    (`scripts/lib/clip-pal-server.mjs`; `--db/--server-db` removed; server must
    run). Tests **917 passed/0 failed/1 ignored**, node scripts 10/10, contracts
    typecheck/OpenAPI. **Key loss = clippal history loss.**
  - **web `5458d36a`:** `StorageModeFieldset` removed, always encrypted
    register/setup/`encryptedAccountFields`, API rejects legacy plain user/vault
    `encrypted_storage_required`, friendly mapping, legacy stored sessions
    blocked with guidance no delete, cache/outbox sealed-only (unsealed cache
    rejected/removed, plaintext outbox envelopes/media rejected), i18n ×19
    `auth.encryptedRequired`; tests 86 files/1235.
  - **mobile `834407d1`:** register no mode/segmented/warning, always
    `storage_mode:"encrypted"`, auth/restore/unlock/lock/auto-lock/status/
    account/details/Drive/server-backup encrypted-only, legacy plain vault
    blocked migration message (no open/wipe), i18n ×19
    `auth.plainMigrationRequired`/`err.encryptedRequired`/backup keys; tests 255
    files/3411; mobile local cache/outbox/notification payload sealing remains
    separate gap.
  - **desktop `df329981`:** `StorageMode::Plain`/`Vault::Plain` removed,
    register always encrypted password+PIN, plain login/session
    `EncryptedStorageRequired` friendly migration, old plain `desktop.json`
    refused in memory not deleted, cache always sealed, plain labels/gates
    removed; tests core 249+28+6/app 101/ffi 22.
- **Web mobile visual parity + quiet loading:** V1 `e1dd2c9e` (shell MobileBar
  removed, inbox search pill + 5 tabs All/Unread/Archived/Starred/Snoozed,
  quiet empty, long-press sheet, 60 px FAB + 48 px action pills clip pal/New
  chat/Connect source/Mark all read, Starred/Pin, mobile More hidden; floating
  dock capsule 12 px inset/56 px/r28/accent pill/13 px label Messages `/app`/
  clip pal/Settings/Account sheet omitting Experimental; desktop spine/rail/
  3-pane preserved); V2 `8fdbe642` (52 px safe-area header avatar/title→
  details, 28 px sender avatar/name in groups, 1 px/10 px spacing, compact
  56×36 borderless typing bubble, hidden mobile action pill + long-press/
  context sheet, 44 px borderless composer pill attach/camera in-pill, mobile
  schedule via attach menu, filled accent mic; call button omitted no web call
  handler; desktop preserved; tests 78/1164); V3 `8ae5c9ef` (auth underline
  Field + signal/pink button + Change-server `/setup`, unlock no letterhead/
  tagline, LegalLinks subtle all viewports, TranslationFeedback hidden `<md`,
  serverURL+language order, settings 54 px header/search/grouped 56 px index +
  `/app/settings/[section]` panels reachable with anchors & Drive `?drive=`
  redirects preserving hash/query; desktop long-scroll preserved `md+`;
  loading PpipacMark spectacles 1.4 s breathe no bar; quick-PIN/biometric web
  absence caveat; register/setup still boxed; tests 83/1208). Loading shipped
  on mobile `9b67623d` (tests 250/3369), web `2ed37f58` (tests 76/1146),
  desktop `170ee058` (vector spectacles `app/loading.rs`, title ppipac,
  theme-aware accent/ink, breathing 1.4 s, reduce motion; app 109); rule
  `63105d5f` in `docs/UI-GUIDELINES.md` + AGENTS/web AGENTS/design/CLIENT-
  PARITY/TODO links.
- **Deploys/releases:** web deploy 2027-01-01 06:37:19 CET, backup
  `/tmp/opencode/ppipac-deploy-20270101-063719` (env 0600, sqlite, server/web/
  bridge, clippal backup, `assistant.key` backup 0600); server release sha
  `835989c3…`, tests 917/0/1 ignored; bridge 34/421 + Baileys patch verified
  runtime `getPairingCodePlatform(["ppipac","Android","13"])` →
  `{"id":"1","display":"Android (ppipac)"}`; web BUILD_ID
  **`ArkcGmoZvWgoRkPU5PPhr`** (86 files/1235, 22 routes; markers connect./
  private_reply/encrypted_required/Encrypted/system.activity/PpipacMark/
  navigator.share/pollStateRules/transcribeMessage/plain_migration_required/
  migrate-storage). Clippal migration verified: rows 206/files 26, users table
  rebuilt CHECK encrypted all 6 encrypted legacy_plain 0, clippal vault
  `kek_source:server`, 208 messages/206 non-null encrypted, 26/26 media PPIPAC1,
  `encryption_migrated_v1`, internal agent messages/context/users/media verified
  no token logged, decrypted media hash matches pre-migration backup, agent
  alive; human vaults sha unchanged mode 600/sessions preserved (`jachymsolta`/
  `dandul`; `damura30` error `pairing_expired` preserved); stack PIDs alive
  ports 18090-18103 health 200, whisper ready=true, logs clean, Caddy
  unchanged; public health/showcase/Laravel/OTA 0.9.4/latest 0.9.6-66/`/dl`/
  `/i`/i.sh OK; `app.ppipac.solta.tech` NXDOMAIN; WA pairing APIs unauth 401,
  bridge token GET pairing 200 idle for 3 users; POST register plain → 400
  encrypted_required user count 6; vault locked after restart → PIN unlock.
  OTA runtime 0.9.4 latest **`95ca137d-c1ec-5198-a51b-12e1532e80c5`**, createdAt
  `2027-01-01T05:34:49.907Z`, bundle 12,284,244 B, hash
  `63187P-CaGOf0jsgMdUiISdBVfCEJ0ICtLWDrfTw0_w`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-private-wa-encrypted`; markers
  privateReply helpers/connect/pairing/PpipacMark/
  `auth.plainMigrationRequired`/`err.encryptedRequired` + prior; APK 0.9.6/66
  unchanged. Desktop **0.2.13** `9f4bde9c`, tag `desktop-v0.2.13`, workflow
  `53095149554` success 5/5, 14 assets; tests core 249+28+6/app 109/ffi 22;
  linux sha/`--help` 0.2.13/`--check-update` verified; host self-update pending.
- **Business plan/promo (delivered):** `promo/business-plan.html` 15 pages/38
  sources (207,402 B) + `/tmp/opencode/ppipac-business-plan-2027.html` +
  `promo/business-plan-summary.txt`; recommended pricing (Free self-host core;
  Pro Hosted 9 €/mo or 84 €/yr; Self-host Pro licence 129 € early 99 €; Setup
  249 €; Team 7 €/seat/mo; Agency 149–299 €/mo + onboarding 600–1200 €; Orbit
  kit 49 € early 39 €); base 22,590 € revenue/18 mo, M18 MRR ~1570 €, cash
  8660 € before owner pay; emailed via `msmtp -a bot --from=jachym@solta.tech`
  exit 0 with HTML body + attachments (business-plan.html + summary). Promo
  pack delivered after the docs commit: `promo/promo-page.html` (209,824 B),
  `promo/promo-scripts.md` (24,472 B), `promo/ppipac-promo-vertical.mp4`
  (1080×1920, 15 s, 4,575,290 B), `promo/ppipac-promo-horizontal.mp4`
  (1920×1080, 20 s, 6,161,480 B), `promo/orbit-promo-vertical.mp4`
  (1080×1920, 15 s, 3,600,737 B); H.264 High yuv420p + AAC LC stereo 44.1 kHz,
  30 fps, ffprobe clean; built locally via HTML/CSS/SVG timeline → Playwright
  Chromium frames → ffmpeg + JS ambient audio (AI video generator returned
  insufficient credits); copies also in `/tmp/opencode/`; not public. Second
  mail delivered the promo pack via same msmtp (19.69 MB, HTML+plain body +
  promo-page.html + scripts.md + 3 MP4s MIME base64) exit 0. Videos stay
  untracked/not committed. Mail workaround: use
  `msmtp -a bot --from=jachym@solta.tech`.
- **Open:** `/api/v1/export` decrypted plaintext JSON decision pending user;
  mobile local cache/outbox/notification payload sealing separate gap; existing
  linked WA sessions keep Chrome label until fresh unlink+re-pair; live
  WhatsApp Android (ppipac) label + real-device private-reply QA pending;
  `damura30` retry after deploy; desktop no scheduled private reply; web
  quick-PIN/biometric absent; register/setup boxed fields; `app.ppipac.solta.tech`
  NXDOMAIN + djt-group DNS blockers; Cloudflare TTL; desktop host self-update;
  Orbit threads-search/QA/budget pending; Blood waiting; daily digest findings
  pending; skips pending OK.

### "Chat updated." system-message fix, desktop 0.2.12, OTA `eff06d3f`, web deploy `lvZ_L8AlUstCZflI-mE-y` (2027-01-01 batch)

- **Root cause:** Instagram `action_log` rows produced a generic divider in
  chat (user screenshot, Instagram chat `lezeni🐒`, 20:37 CET) because
  bridge-meta `instagram-user/session.ts:3120` used
  `text: description ?? "Chat updated."`. The live row was the exact 13-byte
  `Chat updated.`, beside an old `Just You` row.
- **bridge-meta `91385b68`:** new `instagram-user/action-log.ts` trims and
  detects generic placeholders, classifies activity and dedupes; `session.ts`
  skips missing/blank/generic action_log (marks them seen and advances the
  cursor), emits meaningful trimmed descriptions with
  `activity_type`/`activity_id`/`activity_actor_ids`/`activity_target_ids`
  metadata deduped across polls/reconnects; removed the generic fallback from
  services; tests 26 files/353 + tsc build.
- **Server `14b422fe`:** live/locked queue/history/import/forward/local ingest
  drops `Chat updated` variants and raw `[xma_*]` placeholders while keeping
  meaningful text; `UserStorage::open` on plain startup and the encrypted
  unlock migration v2 decrypts `kind=system`, hard-deletes generic
  `Chat updated` rows, recomputes `last_message_at`, reduces unread, clears
  dangling `reply_to`, bumps `updated_at`, and never logs plaintext; tests
  **894 passed / 0 failed / 1 ignored**.
- **Server follow-up `b1e4fe8f`:** compact metadata allowlist adds
  `activity_type`, `activity_id`, `activity_actor_ids`, `activity_actor_names`,
  `activity_target_ids`, `activity_target_names`, `actor_name`, `target_name`
  (bounded/trimmed; WS uses the same allowlist + compact tests); tests
  **896 passed / 0 failed / 1 ignored**.
- **Mobile `9e307e03`:** `lib/system-message.ts` hides legacy generic/empty/
  emoji/technical/path rows and maps `activity_type` (joined/added/left/title/
  photo/disappearing/pinned/theme/nickname/created/call) to localized
  `message.activity.*` (12–13 keys ×19 locales) with actor/target names
  resolved; `message-row.tsx` hides rows and shows a centered subtle divider
  with icon/a11y; conversation/format/preview snippets exclude placeholders;
  raw-metadata whitelist keeps `activity_*`; tests 249 files/3344.
- **Web `e291f0d5`:** `lib/system-message.ts` same hide/localize/sanitize with
  control/bidi/bound length; `message-item.tsx` centered muted YORD divider
  with icon, `role=status`/aria, RTL `dir=auto`, no action controls;
  `groupMessages` drops hidden rows without orphan day separators; cache
  preserves kind/text/activity metadata; 13 `system.activity.*` ×19 locales;
  tests 72 files/1114.
- **Desktop `ef584068`:** core `system_activity.rs` hides generic/emoji/
  technical rows, classifies metadata/text activities with English labels and
  icon hints, sanitizes/bounds; view uses a centered muted divider
  (glyph+rules, wrap, no bubble/avatar), skips hidden rows before
  day/grouping, preserves the view-once stub, and offers no reply/react/
  thread/share actions on system rows; tests core 243+26+6 / app 82 / ffi 22,
  fmt clean.
- **Releases/deploys:**
  - OTA runtime **0.9.4** latest
    **`eff06d3f-ec89-5ab3-a039-79a802593d6f`** created
    `2026-12-31T23:12:02.772Z`, bundle 12,261,134 B, hash
    `nLss6kbhQd_12ilHYDpeooFz595TtWoq5k6YcJd0Pig`, 42 assets, backup
    `/tmp/opencode/ota-0.9.4-android-backup-pre-chat-updated`.
  - Web deploy `20270101-000936`: backup
    `/tmp/opencode/ppipac-deploy-20270101-000936`, BUILD_ID
    **`lvZ_L8AlUstCZflI-mE-y`**, server sha `6a82d7c9…`, meta dist rebuilt;
    stack PIDs server 2133185 / wa 2133194 / chat 2133198 / meta 2133202 /
    snap 2133206 / web 2133209 / clip-pal 2133220, health 200; vault locked
    after restart → PIN unlock triggers `migration_legacy_placeholders_v2`
    cleanup (read-only DB check: 2 target chats, 0 visible plaintext
    `Chat updated`, unread_negative 0); DM
    `chat-updated-deploy-20270101-000936`. Note: the
    `/tmp/opencode/ppipac-deploy-latest` symlink is stale (still points to
    `20261231-132444`); the final deploy backup is `20270101-000936`.
  - Desktop **0.2.12** `3b07685e`, tag `desktop-v0.2.12`, workflow
    `53054093670` success 5/5, 14 release assets; tests core 243+26+6 /
    app 82 / ffi 22; Linux sha/`--help`/`--check-update` verified; host
    self-update pending.
- **Email/docs:** mail channel works via
  `msmtp -a bot --from=jachym@solta.tech` (default `-a bot` From
  `bot.solta.tech` was unauthorized 550); completion email sent 2027-01-01.
  README current status updated (`c81a4cb2`) and beta-design README
  `dba8461b`.

### Share option on mobile/web/desktop, desktop 0.2.11, OTA `02b68568`, web Share deploy (2026-12-31 third batch)

- **Share option across all three clients (strict parity):**
  - Mobile `6523a4a4`: `lib/share.ts` payload builders (text/context + deep
    link `ppipac://chat/<id>?message=<id>`, poll, vCard, chat info, link, feed;
    Android appends URL, iOS uses `url`); media uses cached URI or download
    with progress → `expo-sharing`, fallback text/link; 17 new i18n keys ×19
    locales; `MessageActionsSheet` prominent **Share / Sdílet** row after
    Reply/Copy for text/photo/media/video/voice/poll/link/reel/transcript +
    media viewer, voice bubble/transcript header, feed cards/reels/actions/
    viewer, IG post/reel cards, link previews, poll, contact/member sheets,
    chat details; `share.preparing` spinner, cancel/error friendly; **248 files
    / 3324 tests**.
  - Web `0c082f72`: `lib/share.ts` Web Share API (`navigator.share` +
    `navigator.canShare`) + clipboard fallback (`shared/copied/aborted/
    failed`); permalinks `/app/chat/{id}?message=...`; Share in message
    actions, poll card, link preview, chat list menu, details/chat+contact,
    member sheet, avatar photo viewer, media lightbox, voice transcript,
    landing; 10 new i18n keys ×19 locales; **70 files / 1091 tests**.
  - Desktop `86cd4899`: `core/share.rs` payload builders + `ShareAction`
    (`Copied`/`Shared`/`Unavailable`/`Failed`), truncation/control-char
    sanitize, vCard escaping, async clipboard + confirmation/error toast;
    Share/Share link in message actions, media cards, voice/transcript, poll,
    Details/contact; Linux desktop has no native OS share sheet → copies
    payload/link + toast (recorded skip, user OK pending); core **231+26+6** /
    app **78** / ffi **22**, fmt clean.
- **Releases/deploys:**
  - OTA runtime 0.9.4 latest **`02b68568-b570-5278-ad4b-924ef6b8c62f`**
    created `2026-12-31T20:08:25.423Z`, bundle 12,247,313 B, hash
    `b4uO9-h1SR_7FSlFhzQLr1zkH2ihB9OpouLzaBADEpY`, 42 assets, backup
    `/tmp/opencode/ota-0.9.4-android-backup-pre-share`; supersedes feed-proxy
    `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` (backup pre-feed-proxy) with mobile
    proxy fix included; runtime 0.9.4 covers 0.9.4/64, 0.9.5/65, 0.9.6/66.
  - Web deploy Share: **2026-12-31 21:08:04 CET**, backup
    `/tmp/opencode/ppipac-deploy-20261231-210804`, BUILD_ID
    **`WYb9abX2ZldqHuOh6ULJ9`** (tsc clean 70/1091, markers
    `navigator.share`/`canShare`/`share.copied/failed/unsupported`/
    `?message=`), server/bridges unchanged from `7d843f23` sha `d75d2d15…`,
    stack PIDs server 1987180, wa 1987183, web 1987201, chat 1987186, meta
    1987190, snap 1987193, clip-pal 1987207; health 200, whisper
    `ready=true`, vault locked after restart → PIN; DM
    `web-share-deploy-20261231-210804`.
  - Desktop **0.2.11** `a9f01a50`, tag `desktop-v0.2.11`, workflow
    `53031276895` success 5/5, release 14 assets, tests core 231+26+6 / app
    78 / ffi 22; linux sha/`--help`/`--check-update` verified; host
    self-update pending.
- **Feed proxy live deploy correction:** deployed 2026-12-31 18:45:39 CET,
  backup `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…`
  with `instagram/media/stream`, `stream_url`/`media_proxy_url`,
  `upstream_expired`; tests **889 passed / 1 flaky retention test (passes
  isolated) / 1 ignored**, 3 new proxy tests pass; proxy auth smoke
  (401/400/401 expired/tampered/502 expired/404 foreign account) OK; live
  Range 206 not smoke-tested (vault locked → bridge-meta IG disconnected —
  unlock PIN); web BUILD_ID unchanged then `j2dldlZpPMrBpbTCv12ZW`.
- **Separate branches (not in beta runtime):** Orbit `beta-design` HEAD
  `e1b377cd`, uncommitted worktree files pending integration/QA (agent
  rate-limited); Blood `blood-port` `cfb0814e`, no Rust port yet (waits user
  go-ahead), toolchain blocker. Skips still need explicit user OK (details in
  `TODO.md` / `docs/CLIENT-PARITY.md`).

### Voice recording/transcription, poll/avatar/reel/typing fixes, APK 0.9.6, desktop 0.2.8–0.2.10, OTA `4c2a558f` (2026-12-31 second batch)

- **Voice recording upgrades:** mobile `827a7e9a` (live 32-bar waveform via
  `isMeteringEnabled` metering, elapsed+countdown `0:56`, distinct pause/resume
  + dimmed paused overlay, 700 ms min, 60 s auto-stop + 5 s haptic, waveform
  JSON ≤64 peaks + duration upload via outbox, real peaks in bubble + tap-to-
  seek/fallback; 6 i18n keys ×19; 243 files/3227 tests); web `03427ecc`
  (`AnalyserNode` 28-bar waveform, `MediaRecorder` pause/resume +
  `RecordingClock`, countdown `0:56`, min/max, waveform/duration upload via
  `mediaUploadFields`/outbox/scheduled, 6 keys ×19; 66/1022); desktop
  `338b3012` (Symphonia m4a/AAC/mp3/ogg/wav/flac + runtime
  `oxideav-sysaudio`, play/pause, waveform progress/click-seek/elapsed/total,
  loading/unsupported/error, cross-track pause, server waveform/transcription
  wired; new deps Symphonia MPL-2.0 + oxideav-sysaudio/dlsym/oscall MIT; core
  214+26+6 / app 67 / ffi 22). Desktop mic recording/capture + countdown
  remains a recorded skip (needs mic capture permission/encoder; playback/
  waveform/seek present), **user OK pending**.
- **Voice note transcription:** server `26d8fd99` + `6124dc8a`: pluggable
  providers `PPIPAC_STT_PROVIDER=whisper|gemini|google|mock|none` (auto
  whisper→gemini→google→disabled; local `whisper-cli` b5907 + `ggml-base.bin`
  checksum-verified installed gitignored `.tools/whisper/`, smoke-tested with
  flite; Gemini `gemini-transcribe-1` free tier + Google Cloud V1 60 min/month
  free + deterministic mock); `POST /api/v1/messages/{id}/transcribe`
  (202 pending/200 cached/423 locked/400 `not_audio`/413 `audio_too_large`/
  400 `audio_too_long`/400 `transient_media`), `GET
  /api/v1/messages/{id}/transcript` `{message_id,status,text,language,error}`
  with `none|pending|ready|failed|unavailable`; encrypted at rest
  `transcription_enc` AAD `media.transcription:<media_id>` + legacy plaintext
  auto-encrypt; message-level transient view-once/deleted/expired rejection
  `transient_media` (hidden/deleted media state or left chat returns `404`);
  ffmpeg 16k mono whitelist, 20 MiB / 5 min / 120 s limits (Google Speech V1
  effective sync caps 10 MiB / 60 s), semaphore 2, single-flight, stale
  pending settle, WS `message.updated`; server **886 passed / 0 failed / 1
  ignored**. Live `deploy/.env` sets whisper paths + `STT_LANGUAGE`, log
  `provider=whisper ready=true`. Mobile UI `263e0a58` (Transcribe/Přepisuji…/
  transcript disclosure/copy/share, API POST/GET, 1.75 s ×60 s poll + WS merge,
  18 keys ×19; 245/3277). Web UI `386ff99b` (`VoicePlayer` disclosure/
  transcribe states, polling 1.75 s ×30, 23 `voice.*` ×19; 68/1063). Desktop
  UI `deeeb438` (voice card transcribe/loading/error/copy/share, API helpers,
  polling, recovery/focus, 501 unsupported; core 220+26+6 / app 75 / ffi 22).
  Deployed server+web 2026-12-31 15:46:47 CET, backup
  `/tmp/opencode/ppipac-deploy-20261231-154647`, web BUILD_ID
  `j2dldlZpPMrBpbTCv12ZW`, server sha `e31acdb8…`; OTA runtime 0.9.4
  `09c4510a-76d7-541a-aea3-93fe12c1fa70` (created 14:48:27Z, bundle
  12,180,334 B, hash
  `3__kheAWY_5eqhSNhR8mBjRnqoIVSPWjfGZDbaPtmuk`, backup `pre-transcribe`);
  desktop 0.2.10 `53ef4db3` tag/workflow `52985262204` success 5/5, 14
  assets; vault unlock required live.
- **WhatsApp polls false-closed fix:** root causes (server close endpoint
  swallowed bridge error/unconditional close; sticky OR merge; web composer
  expiry on WhatsApp; server accepted expiry). Server `ea616e21`
  (`poll_capabilities`/`normalize_for_source`, close requires source/owner +
  successful bridge else 409/error with no local mutation, create/send reject
  unsupported expiry, `heal_stale_polls` re-encrypt safe, heal on
  unlock/startup + broadcast; 873/1 ignored newer). Mobile `797815bd`
  (source-aware helpers, WhatsApp always open/votable, IG/Discord/Telegram/
  Matrix respected, composer omits expiry; 243/3231). Web `b4565e37`
  (source-aware, composer hides expiry + strips; 66/1030). Desktop `b0f6ac8e`
  (source-aware helpers/view/composer; core 218+26+6 / app 68 / ffi 22).
  Deployed in 13:24:44 deploy backup
  `/tmp/opencode/ppipac-deploy-20261231-132444` (with server avatar push
  `b28d3010`, 872 passed/1 ignored; web BUILD_ID
  `G6Q2oOIJT7teRnBmsBfPV`; vault unlocked 12:48Z; live bad poll `73a3848e…`
  heal-write not observed but reads normalize via `get_message`).
- **Android notification sender avatars:** root causes (missing
  `sender_avatar` in locked/call push paths, native negative cache 403/404
  permanent, repost gated by activeNotifications/slot, shortcut icon missing,
  no fallback; live server cache/signed URLs verified). Server `b28d3010` (all
  notify paths signed `avatar` + `sender_avatar`, lock-safe routes,
  ETag/Cache-Control/304 UA `ppipac-notifications`; 872 passed/1 ignored).
  Native `730e295b` (bounded backoff retries, per-sender URL persisted/reused,
  latest push repairs row, group never uses chat icon as sender photo,
  shortcut Person icon, summary icon, `setImportant(true)`, relaxed repost, 1:1
  avatar fallback; Kotlin 25 tests + compile OK). JS `516efa9d` (canonicalize
  signed `sender_avatar`/`avatar` to API routes, aliases, preserve/merge on
  seed eviction, fallback sender→participant→API→last-good→direct chat, never
  group composite; 243/3241). Native requires APK 0.9.6/66 (released).
  OS-notification avatar bitmaps are Android-native only (web Notification
  single icon, desktop chat-level, iOS no MessagingStyle) — recorded skip,
  **user OK pending**.
- **Reels/feed:** default unmuted mobile `00d677a7` (`InstagramPostViewer`
  `useFeedSound`, default on/persisted/no reset; inline cards muted;
  241/3194) + main backport `3f8b4458` pushed `origin/main` (old
  `instagram-reels.tsx`; 125/1647); web `7b599a12` (media-lightbox attempts
  unmuted play, `NotAllowedError` fallback muted + localized
  `media.tapToUnmute` ×19, first gesture unmutes, manual mute wins; 64/989;
  deployed 10:37:17 backup `/tmp/opencode/ppipac-deploy-20261231-103717`,
  web BUILD_ID `3XSN6qGYo7qd2h3loBMe-`); desktop has no video/reels surface →
  recorded skip. Feed reel `UnknownHost` playback proxy server `7d843f23`
  (`GET /api/v1/instagram/media/stream`, Bearer or signed token 24 h, Range
  206/416, `Accept-Encoding: identity`, 512 MiB/timeouts, SSRF HTTPS allowlist
  `*.fbcdn.net`/`*.cdninstagram.com`/`*.fbsbx.com` + private/loopback reject +
  redirect DNS check max 3, refresh via bridge
  `GET /accounts/{id}/instagram/media?shortcode=` 10 min cache / 502
  `upstream_expired`; feed/reels/stories media gains `stream_url`/
  `media_proxy_url`, feed/reel items also gain `shortcode`/`media_id`/
  `permalink`; tests 889 passed / 1 flaky retention test (passes isolated) /
  1 ignored, 3 new proxy tests pass; deployed 18:45:39 backup
  `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…`,
  proxy auth/smoke OK, vault locked after restart → unlock PIN, bridge-meta IG
  disconnected while locked; live Range 206 not smoke-tested due locked; web
  unchanged BUILD_ID `j2dldlZpPMrBpbTCv12ZW`). Mobile `9ad9af83` (proxy
  preferred relative/signed/fallback CDN, cache uses proxy, cache
  invalidate/re-key/refresh on retry, friendly Exo/Java error mapper
  offline/expired/notFound/unsupported/generic for reels + video-player, real
  retry refetch post + pool/cache update + remount + spinner, Open in
  Instagram permalink, 4 i18n keys ×19; 246/3303). OTA
  `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` created 17:46:53Z bundle 12,219,078 B
  hash `RWtRLk-ncWBjq7jhJDzJz_KcqnbdxDQMDbXUp6d34xqc` (backup
  `pre-feed-proxy`), applies runtime 0.9.4. Web/desktop have no feed/reels UI
  (server proxy shared for future) — recorded skip.
- **Typing indicator WhatsApp-style:** mobile `931923ce` (per-user typing state
  `lib/typing-state.ts` 5 s TTL/6 s visibility, own filter, cleanup, removed
  header dots, typing bubble as inverted FlashList header above composer incl
  empty chat/keyboard/RTL/reduced motion/group avatar names,
  `chat.typingOne/Two/Many` ×19; 241/3188); web `b7e47e71` (per-user map,
  bubble in scroll log above composer, group names, `role=status`, near-bottom
  scroll, i18n ×19; 63/973); desktop `ec7a2eba` (`TypingStore` per-chat/user,
  TTL, header removed, 3-dot canvas bubble at end `message_list` incl empty,
  group avatar/name, reduce-motion static, labels typing…/X is typing…/X and
  Y…/N people…; core 210+26+6 / app 52 / ffi 22). Shipped in desktop 0.2.8
  `3af7c6e3` (and remains in 0.2.9/0.2.10).
- **Reel placeholder heal:** mobile `f87ce043` (`needsCanonicalHeal` all
  rows/pages, `canonicalHealSignature` in `staleHeadKey`/`headFetchRef`,
  canonical beats seeds, late seed replay safe, spinner + neutral
  `media.notificationPlaceholder` "Loading attachment…"/"Načítám přílohu…"
  ×19; 241/3193); web `5d02d9e3` (all-rows `isHeadStale` scan,
  `canonicalHealSignature` dedupe, seed merge, loading status + i18n copy ×19;
  63/982); desktop `7f3b6d44` (retry failed media bounded backoff/dedupe on
  chat open/focus/foreground/`SyncDone` + canonical heal; core 213+26+6 / app
  56 / ffi 22); desktop has no notification seed path.
- **Releases:** OTA runtime 0.9.4 latest
  `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7`; APK **0.9.6/66** (`146a6be1`, APK
  47,367,770 B sha256
  `a0ef26a5388af202622894a3fb8f6a0bfdb4514e5eff65fb62e56767f22155f1`,
  signer debug cert `fac61745…` same, release `mobile-v0.9.6-beta`, backup
  `/tmp/opencode/apk-0.9.5-backup-20261231-133506`; Cloudflare bare `/dl` stale
  0.9.5 until TTL, self-updater OK): desktop **0.2.8** `3af7c6e3` (typing +
  media retry), **0.2.9** `4f906172` (voice playback + poll fix; workflow
  52963631046 5/5, 14 assets), **0.2.10** `53ef4db3` (voice transcription UI;
  workflow 52985262204 5/5, 14 assets); previous 0.2.7/0.2.6 exist. Web
  deploys: 02:58:48 backup 025658 BUILD `5e3VNuDHYzo_434RWFB8B`; 10:11:33
  backup 101133 BUILD `KbqGHeSluTL1EZ1hQxjul`; 10:37:17 backup 103717 BUILD
  `3XSN6qGYo7qd2h3loBMe-`; 13:24:44 backup 132444 BUILD
  `G6Q2oOIJT7teRnBmsBfPV`; 15:46:47 backup 154647 BUILD
  `j2dldlZpPMrBpbTCv12ZW`; 18:45:39 backup 184539 server proxy BUILD unchanged;
  backups symlink `/tmp/opencode/ppipac-deploy-latest` (currently →132444 at
  docs write); disk cleanup freed ~25.6G (185G used/26G free after; `df -h /`
  at docs write 194G used/17G free, 93%).
- **Laravel countdown/perf/Caddy:** countdown release `2027-01-01T13:00+01:00`
  live on `ppipac.solta.tech` (feature card) + `clipspace.solta.tech`
  (compact band), config `RELEASE_AT`, `HandleInertiaRequests` `release` prop,
  `ReleaseCountdown.jsx`/lib/countdown, EN/CZ, hydration-safe, reduced-motion,
  PHPUnit 54/635 + JS 7, Vite build, container bind-mount no restart, commit
  `4bbaf41` in `clipspace-laravel` main (no remote). Caddy perf:
  `/home/jachym/web/Caddyfile` backup `Caddyfile.bak-20261231-115133`,
  immutable cache `/build/assets/*` + OTA
  `assets/_expo/static/js/android/*`, `i.sh` `text/plain` compressed, encode
  zstd gzip already; reload OK; sizes HTML 3.1k→1.3k, Laravel JS 360k→116k,
  CSS 73k→15k, Next home 64.6k→13.7k, 15 chunks 3.81M→1.05M; Cloudflare TTL
  caveat for `/build/assets` & OTA. Laravel DNS blockers remain
  (`app.ppipac.solta.tech` NXDOMAIN; `clipspace.djt-group.com` old Vercel;
  `ppipac.djt-group.com` dead CNAME; steps for Jáchym recorded).
- **Orbit redesign (`beta-design` branch, worktree
  `/home/jachym/ai_slop/ppipac-beta-design`, standalone "Orbit / Soft Signal,"
  Rust-only mock backend):** spec `/tmp/opencode/new-design-spec.md` 227
  lines; branch `beta-design` pushed origin; docs `docs/NEW-DESIGN.md`,
  `ORBIT-UI-CHECKLIST.md` (82 items),
  `ORBIT-COMPONENT-ARCHITECTURE.md` (+§10 open-source strategy),
  `ORBIT-PERFORMANCE.md` + `scripts/orbit-budget-check.mjs`; Kotlin Compose
  app `mobile-kotlin/` (`dev.halo.newdesign`/Orbit; 50 components + catalog,
  screens/gestures/animations, data saver, bitmap LRU, R8 release APK 2.70MB,
  debug 13.14MB, 36 tests, offline debug/release assemble pass; `d72a0dde`);
  JS engine `web/js/**` (`3fcc787a`, 255 smoke + Chromium tests), catalog
  `web/catalog.html` 48 components (`3910c182`), index `web/index.html`
  (`891c00fd`), stories-reels prototype `00c6c8ee` (Embla+interact.js MIT
  vendored), gallery-media `5bba65de` (SortableJS MIT vendored), Rust Axum
  backend `backend-rust/` `3546b707` (13/13 tests, clippy/fmt, gzip/br/deflate,
  ETag/304, WS+SSE, perf script), per-component open-source licenses
  (`mobile-kotlin/OPEN-SOURCE.md`, `web/js/OPEN-SOURCE.md`); chat-extras
  prototype committed `e1b377cd` (pushed `origin/beta-design`, same as HEAD at
  docs verification). Pending/honest gaps: uncommitted worktree files (CSS
  split, threads-search prototype, vendored qrcode-generator, photos) still
  present at docs verification; full 82-check QA report pending; real backend
  not wired beyond typed placeholder/mock; WebRTC/calls placeholder; no real
  device/60fps/T-Mobile measurement; budget checker aggregate fails though
  index entry passes.
- **Blood port prep:** Blood 0.0.28 installed `~/.blood` (`~/.blood/bin/blood`),
  skill read, worktree `/home/jachym/ai_slop/ppipac-blood` branch `blood-port`
  from beta `53ef4db3` commit `cfb0814e` pushed (`origin/blood-port` same);
  `blood/BLOOD-PORT-PLAN.md` mapping 186,609 Rust LOC / 82 files (server
  142.5k/51/887 test markers, desktop 44k, Orbit backend-rust 11.6k/28/13
  tests); smoke `blood/smoke` `blood check` OK, `blood test --engine vm` 2/2,
  lint 0 errors; blocker no clang/lld/wasm-ld/Vulkan/wgpu-native (VM tests
  work); no actual Rust port started yet.
- **Other:** daily social update automation active (4 runs 0 fail, last
  2026-12-31 05:00→05:19, next 2027-01-01 05:00; digest in session + daily
  Czech ppipac DM queued when vault locked; `.run/clip-pal-research.json`
  absent but automation DB active; findings node-forge 1.7.0, js-yaml 4.3.3,
  ws 8.23.4 (4 High), desktop zbus/zvariant RUSTSEC, form-data 2.5.7, fastify
  5.12.10 pending; main session digest ack pending).
- **Docs updated:** `TODO.md`, `DONE.md`, `docs/CLIENT-PARITY.md`,
  `docs/DEPLOYMENT.md` §12, `docs/API.md`, `docs/BETA-CONTRACT.md`,
  `docs/WEB-PARITY-REAUDIT.md` status note.

### Web YORD redesign + strict parity rule, web deploy, Laravel websites, mobile 0.9.5 + OTA `927a8b55`, desktop 0.2.6/0.2.7 (2026-12-31)

- **Strict parity rule (`40428852`):** every mobile-originated change, feature,
  fix or design change MUST be checked and implemented on desktop AND web in
  the same batch; skipping requires a recorded gap + concrete reason in
  `TODO.md` + `docs/CLIENT-PARITY.md` plus explicit user OK; checklist added to
  `AGENTS.md` and `apps/web/AGENTS.md`. Skipped-platform entries now list the
  remaining mobile-only surfaces with **user OK pending**.
- **Web redesign to mobile YORD design language** (`cc573a79..64c0375b`, ~74
  commits): spec `docs/WEB-MOBILE-DESIGN-LANGUAGE.md` (`f5396d3f`), audits
  `docs/WEB-DESIGN-AUDIT.md` (`9d717e61`), `docs/WEB-PARITY-AUDIT.md`
  (`beb2891e`/`8b34bfe8`), `docs/WEB-A11Y-AUDIT.md` (`9ebd9c62`), reviews
  `docs/WEB-DESIGN-REVIEW.md` (`c3f746da`), `docs/WEB-CODE-REVIEW.md`
  (`469c78d3`), `docs/WEB-PARITY-REAUDIT.md` (`c5e19d59`), guard test
  `apps/web/lib/design-language.test.ts` (`39a6afb0`), screenshot harness
  `150bd15f` (Chromium binary missing). Foundation `cc573a79`, shell
  `9e567778`, primitives `5c53ad3e`, appearance `5587f1cd`, i18n `bf38d311`
  (+52 keys; 2,295 keys each across 19 locales, 0 missing refs). Landed YORD
  tokens/palettes/dock/compact bubbles 79%/20/9-6-8; chat list,
  conversation/bubbles, pill composer, Beeper polls (multi checkbox/round
  single/voters/footer/directory + helpers), media cards/lightbox/placeholder
  bounded layout, thread/reactions, details/members/group admin/media,
  workspace offline banner/encrypted cache hydration/offline unlock, settings
  hub/search/Genz/feedback/automation, sources/connections/WA phone pairing,
  Drive backup/server gate/restore/offload, rules/saved/legal/auth/register/
  setup/unlock, i18n, a11y fixes. Security/cache F1/F2/G (`f0c87aac`,
  `a444a50f`, `2fdda53c`, `64c0375b`): lock/logout bounded timeout + immediate
  zeroize, DEK-sealed chat cache/outbox, reject encrypted-account plaintext
  downgrade, authoritative empty chat list wins, poll settled-ballot voting
  fixed, view-once kept/consumed privacy, link-preview gating, URL allowlists,
  KDF cost caps, login fail-closed, Drive OAuth exact allowlist.
- **Web verification:** `npx tsc --noEmit` clean, vitest **62 files / 963
  tests**, `next build` success (Next 16.5.0 Turbopack, 22 static pages; local
  test BUILD_ID `WGkM4SOFVXSLyAkvJu70A`; production deploy BUILD_ID
  `5e3VNuDHYzo_434RWFB8B`).
- **Web deploy 2026-12-31 02:58:48 CET:** backup
  `/tmp/opencode/ppipac-deploy-20261231-025658` (`latest` symlink 349M), stack
  MainPID 966454; PIDs server 966461:18090, WA 966469:18091, chat 966474:18101,
  meta 966477:18102, snap 966484:18103, web 966494:18092, clip-pal 966498;
  health 200; vault locked → PIN unlock; DM sent (queued+push). Server and
  bridges unchanged from `82adaba2`; only web rebuilt. `app.ppipac.solta.tech`
  still NXDOMAIN (Jáchym DNS/tunnel blocker); new web verified via Caddy
  `:18099` Host. `ppipac.solta.tech/` serves Laravel showcase; legacy `/api/*`,
  `/ws`, `/downloads/*`, `/dl`, `/i*` preserved.
- **Laravel websites:** `/home/jachym/ai_slop/clipspace-laravel` `9c83bc4`
  (49 tests / 527 assertions), containers `clipspace-laravel-web-1` :8001
  ClipSpace and `clipspace-laravel-web-ppipac-1` :8002 preview; Caddy
  `/home/jachym/web/Caddyfile` edited with backups
  `Caddyfile.bak-20261230-223038` + `/tmp/opencode/…` + `ask.py` allowlist.
  Live: `clipspace.solta.tech` new Laravel (/, /team, /about, /articles,
  /login, /admin), `ppipac.solta.tech` showcase + legacy routes. Old/dead:
  `clipspace.djt-group.com` old Vercel, `ppipac.djt-group.com` dead CNAME
  (TLS EOF), `app.ppipac.solta.tech` NXDOMAIN. Jáchym blockers/steps:
  Cloudflare DNS/tunnel ingress for `app.ppipac.solta.tech`, GoDaddy→Cloudflare
  move + Vercel removal for djt-group, tunnel ingress `127.0.0.1:18099`, AAAA
  alternative `2a00:1028:8392:3156:ba85:84ff:fea0:afd5`; DM/ask sent
  `laravel-dns-blockers-20261230` (agent-notify ok; phone/mail failed).
- **Mobile photo/notification fixes + releases:** `7fdcd8f9` notification-seed
  media real id/placeholder/friendly errors/canonical merge; `2468044e` server
  push media metadata (non-view-once; omitted view-once); `cf1ad401`
  placeholder bounded layout + `isHeadStale` heal; `1733f686` Android native
  pending-push media metadata; `4c165763` accounts `OfflineBanner` + poll
  `directory`; `ea4516f6` lean send UX + compact bubbles; desktop/web parity
  `7d3af735`. **OTA runtime 0.9.4 republished:** id
  `927a8b55-267b-526e-a0ee-0dfa9098a6e5`, createdAt
  `2026-12-31T01:57:27.746Z`, bundle 12,107,002 B sha256-b64url
  `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal`; older runtime
  manifests 0.9.3/0.9.2/0.9.1 return 200. **APK 0.9.5/65 released:** commit
  `9fff73c0`, runtimeVersion kept `0.9.4` (one OTA runtime for 0.9.4/64 and
  0.9.5/65), APK 47,330,226 B sha256
  `086651e4937ca7a21c373c8b502c9e9b93463e162c056b46c28dc9ad4a39b2db`, signer
  cert SHA-256
  `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`
  (same debug cert as 0.9.4), release
  `https://github.com/clipspace/ppipac/releases/tag/mobile-v0.9.5-beta`;
  `latest.json` local/public + cache-busted APK serve 0.9.5/65; bare `/dl` +
  `/downloads/ppipac-mobile-latest.apk` Cloudflare edge still HIT old 0.9.4
  until TTL (~3h15m from 03:10 CET; self-updater unaffected — `latest.json`
  no-store + immutable GitHub asset); rollback backup
  `/tmp/opencode/apk-0.9.4-backup-20261231-031026`. Built arm64-v8a only
  (`-PreactNativeArchitectures=arm64-v8a`). Tests: mobile **239 files / 3171
  tests**, `tsc --noEmit` clean, Kotlin **20/20**.
- **Desktop releases:** 0.2.6 `bb3f59d8` (tag `desktop-v0.2.6`, 14 assets, CI
  run 52832249337 success after macos-arm64 rerun; lean-send parity); 0.2.7
  `94f35351` (tag `desktop-v0.2.7`, CI run 52882618016 success 5 platforms,
  14 assets,
  `https://github.com/clipspace/ppipac/releases/tag/desktop-v0.2.7`):
  auto-update parity `92b327de`, bounded placeholder `bffe8c1d`, poll/composer
  Beeper + sender avatars/IG identity/muted privacy `b99e2fea`, offline
  unlock/encrypted cache + backup gate `65fb38fc`/`e8af3698`; tests core
  204 + 26 + 6 / app 52 / ffi 22, fmt clean; host `jachym-desktop` offline
  self-update untested.
- **Docs updated:** `TODO.md`, `DONE.md`, `docs/CLIENT-PARITY.md`,
  `docs/DEPLOYMENT.md` §11, `docs/API.md`, `docs/BETA-CONTRACT.md`, and
  historical review/audit status notes in `docs/WEB-A11Y-AUDIT.md`,
  `docs/WEB-PARITY-AUDIT.md`, `docs/WEB-DESIGN-REVIEW.md`,
  `docs/WEB-CODE-REVIEW.md`, `docs/RELEASE-READINESS-20261231.md`.
- **Open validation/gaps:** desktop full Drive restore/offload/retention/media
  UI + remaining P1s; web P2 residuals (`RequireAuth` signedOut query/hash,
  `components/poll-voters.ts` duplicate, scheduler mentions/`mention_all`,
  `appearance-preview` tail-corner mirror, nested cards in external settings,
  residual a11y/raw errors, browser pass); public `app.ppipac.solta.tech`
  DNS/tunnel; Cloudflare edge cache TTL; Laravel djt-group domains; msmtp/
  Twilio ask failures; vault PIN manual; real device/OTP/IPv6/Drive OAuth live
  tests; desktop host offline self-update; 5,501 old WA group rows empty
  sender replay; Wookie saved name after app-state sync; Snapchat live
  validation.

### WA pairing/reconnecting + device name, poll redesign, queue-first sending, offline auto-start, deploy, OTA and desktop 0.2.5 (2026-12-30 later)

- **Live deploy 2026-12-30 13:28 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261230-132825`, `latest` symlink): builds
  server (`dispatch_uncertain`/reclaim), web `M9uuBRtdQN5gb-JsTAPp52`, WA
  bridge (`WA_DEVICE_NAME`/`Android (ppipac)` tuple), meta/chat/snap;
  `deploy/.env` `WA_BROWSER=android`, `WA_DEVICE_NAME` unset (default
  `ppipac`); PIDs server 136163:18090, WA 136172:18091, chat 136178:18101,
  meta 136182:18102, snapchat 136186:18103, web 136189:18092, clip-pal
  136204; health 200/logs clean; public health 200, manifest 204 (until OTA
  update), latest 0.9.4/64, `/dl` 47,299,470 B; vault locked post-restart →
  user PIN unlock; DM queued/push; `origin/beta` = `5f138815`.
- **OTA 0.9.4 republished with queue/poll/auto-offline:** id
  `c8552e46-9530-5198-aa16-e232669f1d82`, createdAt
  `2026-12-30T12:32:23.256Z`, bundle 12,099,322 B, sha256-b64url
  `tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets; prior OTA
  `b0fca453…` then `e2b32709…`; backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`; markers
  `message.queued`, poll symbols, `decideRestoreFailure`,
  `offline.unlockLocal`, `Reconnecting…`, `hasSenderIdentity`,
  `backup.server`, `offline.outboxSendNow`; APK/latest unchanged 0.9.4/64
  sha `86a43321…`; old manifests 0.9.3/0.9.2/0.9.1 200.
- **WA pairing crash fix + reconnecting status + device name (`9253b1a4`,
  `1f76f666`, `1defb6ce`):**
  - Crash since 06:03 deploy: `socketLogger()` wrapper without pino `.level` →
    Baileys WASM Noise `Cannot read properties of undefined (reading
    'length')`; fixed wrapper/child forwards `.level` (fallback `info`),
    `LoggerLike` level, regression/WASM signature tests.
  - Pairing with old registered creds: explicit phone pairing/QR restart sends
    `replace:true`; bridge wipes old registered creds only on explicit action
    and issues fresh code/QR; direct pair without replace returns 400 `already
    linked`; automatic reconnect never wipes creds.
  - Bridge `reconnecting` state for transient auto-reconnect/start of
    registered accounts; `pairing` only unregistered; `disconnected` only
    explicit stop/logout; terminal 401/device_removed/logged_out → error with
    code + wipe; socket identity guard; connection events carry `updated_at` +
    monotonic `sequence`, dispatcher coalesces stale connection retries.
    Server adds `reconnecting` (models/contracts/DB) + `last_error_code`/
    `sequence`, monotonic guard drops stale events, transient
    disconnected→reconnecting then disconnected after grace
    `WHATSAPP_DISCONNECT_GRACE_MS` default 15000 ms, terminal immediate;
    `start` idempotent/live-aware, `stop` protects live connected/reconnecting,
    `resume` uses live bridge or stored connected/reconnecting respecting
    `logged_out`. Clients mobile/web/desktop (`1f76f666`) subtle
    "Reconnecting…" state (not alarm/link-device; sends/composer/outbox
    usable), monotonic timestamp/sequence filter (camelCase aliases, sequence
    tie-break, missing timestamp compat), pairing copy
    `pairing.fail.networkBody` en/cs retry guidance, 4 new keys × 19 locales.
  - WA linked device name (`1defb6ce`): Baileys `browser[0]`→DeviceProps.os /
    `browser[1]="Android"`; WhatsApp label `Android (<os>)`; Android tuple
    `[deviceName,"Android",androidVersion]`, Chrome/Ubuntu iteration preserved
    (`companion_platform_id=1`, view-once classification intact); env
    `WA_DEVICE_NAME` default `ppipac` (1–32 chars `[A-Za-z0-9 ._-]`, invalid
    fails android startup; `WA_BROWSER=web` unchanged); existing pair retains
    old label until fresh re-pair (phone code/QR replace).
  - Tests at commit: mobile **234 / 3084**, web **50 / 593**, desktop core
    **154** (+21 `api_mock`, +6 `update_fixture`) / app **43** / ffi **22**;
    whatsapp-bridge **378**.
- **Mobile poll redesign (`90fd4cd7`):** Beeper-like clear card in
  `components/poll-card.tsx`/`lib/poll-text.ts`: bold title/subtitle, larger
  option rows, selected-row highlight, bare counts, voter avatar stack (up to
  3 `SenderAvatar` distinct + bold count, initials fallback, directory prop
  supported but not wired from message-row), compact footer `N votes ›` /
  `N votes · partial ›` opening votes sheet; **square checkbox for multiple
  choice (`poll.multiple`), round radio for single choice**; option logic/API
  unchanged; reused existing `poll.*` keys; +5 tests; mobile 3093 at commit;
  web/desktop poll UI untouched (parity gap).
- **Send queue/outbox outage fixes (`12e26b99` mobile, `bb420e0c` server,
  `e2b6451f` web+desktop):**
  - Mobile: all sends (composer text/media/voice/polls/thread replies/
    failed-row retry) persist to outbox first and resolve after local storage
    only; optimistic bubbles instant; network send/retry in background runner;
    composer clears/unlocks immediately; send button arrow after local persist
    (no stuck spinner); 201 `pending` rows treated as uncertain (kept queued,
    same `client_id` retried with backoff, reconciled on sent/WS/sync);
    `unconfirmed`/retryable failed server rows auto-requeue from wire/sync/
    realtime/cache refresh/boot; status-0 `aborted` retryable; 5xx/network/
    timeout flip offline transiently; queued bubbles clock + "Queued — will
    send when online", retry subtle "Retrying…", legacy unconfirmed copy
    avoided; new keys `message.queued`, `message.sendError.pending` × 19
    locales; linked-caption auto-requeue skipped (manual caption retry
    enqueues via media `client_id`); mobile **238 / 3118**.
  - Server `bb420e0c`: per-`(chat_id, client_id)` single-flight gate across
    lookup/claim/dispatch; pending/no-remote rows reclaimed atomically via
    `claim_pending_retry` (`updated_at` CAS) + redispatched same `client_id`;
    failed/no-remote via `claim_failed_retry` clears `send_error`; derived
    `dispatch_uncertain: true` on `Message` (contracts/openapi) for outgoing
    non-SMS/non-local no-bridge-id `pending` or failed `unconfirmed`; concurrent
    retries share result; SMS excluded; server **855 / 1 ignored**.
  - Web `e2b6451f`: 201 pending without remote_id stays queued/retrying same
    `client_id`, unconfirmed/retryable failed auto-requeue on load/sync/WS/
    visible/retry, abort/fetch/5xx retryable, subtle queued copy + 19-locale
    `unconfirmed` string, non-blocking send; web **50 files / 600 tests** +
    build. Desktop `e2b6451f`: pending no remote auto-retryable,
    unconfirmed/retryable failed requeued sync/cache/WS/load/focus, abort/5xx
    retryable, queues immediately via outbox worker, subtle copy; desktop core
    **159** (+21 `api_mock`, +6 `update_fixture`) / app **44** / ffi **22**.
- **Auto-offline startup + offline unlock (`03710787`):** `decideRestoreFailure`
  auto-continues stored plain/encrypted sessions on network failure/5xx/
  timeout; gate only no session/401 rejection/missing encrypted vault; startup
  pre-check `expo-network` (≤1 s) skips `/auth/session` when offline; restore
  deadline 10 s→6 s; timeout/failure marks connectivity offline → cached app
  (encrypted without device key → offline unlock screen); offline unlock
  allowed for password/vault PIN/quick PIN/biometrics locally (removed offline
  guards/`offline.unlock` refusal in unlock.tsx), auth skips doomed
  `/auth/unlock`, keeps `serverCheckPending`, auto-confirms on reconnect;
  offline banner inbox/chat with queued-send copy; new `offline.unlockLocal`
  en+cs/others fallback, `offline.unlock` kept for sign-in failure; accounts
  screen lacks OfflineBanner (gap); mobile **238 / 3130**.
- **Instagram group sender avatars/emoji names (`29d714ef`, `c9f7de2b`,
  `b1e4875d`):** server accepts emoji display names and backfills Instagram
  sender names; bridge-meta robust group sender fallback; mobile shows
  Instagram group sender avatars and emoji names (included before 13:28
  deploy; live QA pending).
- **Power outage incident:** machine rebooted ~11:36 CET;
  `ppipac-stack.service` did not auto-start (unit disabled) → app "Server
  unreachable"; started manually 12:46, public health 200, **enabled user
  unit** (`~/.config/systemd/user/default.target.wants/ppipac-stack.service`,
  linger yes) so future reboots auto-start.
- **Desktop 0.2.5 released:** commit `5f138815` (`chore(desktop): 0.2.4` was
  `ea1d12a7`, superseded), tag `desktop-v0.2.5`, release **14 assets**
  (5 archives + 2 debs + `.sha256`), workflow run `52750417672` success
  attempt 2 (macos-arm64 rerun), linux/macos sha verified, `--help` 0.2.5;
  notes outbox uncertain/unconfirmed auto-retry parity; host offline
  self-update pending.
- **Final tests:** mobile **238 files / 3130 tests**, server **855 / 1
  ignored**, whatsapp-bridge **378**, bridge-meta **344**, bridge-chat **214**,
  snapchat-bridge **140**, web **50 files / 600 tests** + build, desktop core
  **159** (+21 `api_mock`, +6 `update_fixture`) / app **44** / ffi **22**.
- **Open validation:** unlock vault PIN → test WA pairing replace + Android
  (`ppipac`) label, offline startup/offline unlock, send queue outage behavior,
  poll card, IG avatars/emoji names, Wookie app-state resync (+ re-pair if sync
  keys invalid); real Google OAuth test/restore/offload; Laravel websites
  `~/ai_slop/clipspace-laravel` awaits DNS/Vercel/Cloudflare switch; 5,501 old
  empty-sender rows replay; server/web flaky tests; Snapchat real-account; live
  WA pin; mail 550; desktop host offline; web/desktop poll UI gap; accounts
  OfflineBanner gap; poll `directory` prop not wired.

### 0.9.4 release, notifications, reply quotes, media/Reels/GIF, Wookie names, Google-only backups + Drive merge (2026-12-30)

- **Mobile 0.9.4 / 64 / runtime 0.9.4 released:** commit `63238ca9` (app.json
  bump `652f9cb1`), tag `mobile-v0.9.4-beta` (tag moved from interrupted
  `652f9cb1` before publish; no release existed), APK 47,299,470 B sha256
  `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`
  arm64-v8a debug cert `fac61745…b9c`, GitHub release published (URL in
  TODO deployment notes); APK dex symbols include `clearAllNotifications`,
  `appendSentMessage`, `clearChatNotification`, `consumePendingMessages`,
  `replyToken`, `notif-avatars`, `sender-`. OTA runtime 0.9.4 id
  `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03`, createdAt
  `2026-12-30T04:44:01.262Z`, bundle 12,070,017 B, sha256-b64url
  `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`, 42 assets; `latest.json` +
  `/dl` serve 0.9.4 / 64; backups
  `/tmp/opencode/ota-0.9.4-interrupted-20261230-053742`,
  `latest.json.bak-20261230-054602-pre-0.9.4`; old 0.9.3/0.9.2/0.9.1
  manifests 200. Release includes notifications (own inline replies + reply
  nonce + instant chat message + reliable sender avatars), reply quote
  snapshots (mobile/web/desktop), photo auto-download + progress bars, Reels
  preload 5 ahead, GIF comments, saved contact names/Wookie + aliases,
  Google-only backups + forced server backup move/delete + Drive
  restore/offload, logout clears notification persistence, update-flow
  manifest 5xx transient/no same-build reinstall, and carried 0.9.3 items.
- **Notification system (Android native + JS):**
  - Native Kotlin `9fd5f48b`, `7b926ae9`, `9c87d0e3`, `63238ca9`: ThreadLine
    direction/status/clientId/replyToken (backward compatible; dedupe/max 5/
    TTL 2 h); inline reply no longer removes the thread/cancels the slot,
    appends outgoing pending "You" row with deterministic clientId + rotates
    replyToken after accepted reply (identical repeated replies get unique
    `client_id`, same-action replays reuse), `finishReply` updates sent/failed
    keeping full MessagingStyle + actions/contentIntent; methods
    `appendSentMessage(chatId,text,clientId,messageId,timestamp)`,
    `clearChatNotification(chatId)`, `peekPendingMessages()`,
    `consumePendingMessages()`, `clearAllNotifications()` (logout/account/
    server/restore-adopt clears `ppipac.notifications` threads + pending
    payloads + cancels notifications); pending push payload store (cap 50/TTL
    24 h/dedupe; fields chat_id, message_id, text, body, sender_name,
    sender_id, kind, timestamp, source, picture, avatar, sender_avatar, title,
    is_group, unread, received_at; consume/peek); avatar reliability: every
    `renderBanner` schedules missing loads, per-sender last-good bitmap cache
    (`sender-<sha>` disk+memory, prune, seeded on URL cache hit), retry 3
    attempts 500/1500 ms for 408/425/429/5xx, connect 4 s/read 12 s, 4
    workers, negative cache 12 s cleared on new push/initial, shortcut
    `setPerson`; tests `:notification-reply` 16 + `:app:compileDebugKotlin`.
  - JS `a8571bbd`, `9c87d0e3`, `63238ca9`: `lib/notification-seed.ts`
    extracts full FCM data (nested/queued), builds pending BetaMessage/
    synthetic id/media meta, updates chat row preview/unread/order/title,
    dedupe/reconcile clears pending marker/fake media,
    `persistQueryCacheNow()`; push-bridge seeds before clearing/navigating
    cold start+listener, locked payloads persisted in `notification-pending.ts`
    and seeded on unlock/foreground; inline reply success
    `cacheSentNotificationMessage(saved,{clientId})`; native pending consume
    hook optional-safe for old APKs; clear on chat focus/foreground/mark-read/
    mark-all-read + expo dismiss fallback;
    `appendSentNotificationForMessage` wired for direct/retry/thread sends/
    poll/outbox sent/share/feed send (inline replies skipped; preview
    sanitized/truncated 200/localized media labels/view-once hidden; JS
    dedupe); clear notifications/pending on logout/account/server change;
    tests mobile **233 files / 3067 tests**.
- **Reply quotes/quote snapshots (`585b5e8e`, `ae94eff4`, `1e74dd1b`,
  `74568b07`):** server `Message.reply?: MessageReplyPreview { id?,
  direction?, sender_id?, sender_name?, kind?, text?, media?: {kind,
  mime_type?, width?, height?}, deleted, created_at? }` hydrated in batch
  (chunks 100, same-chat; list/context/sync/bootstrap/starred/search/export/
  get_message/broadcasts), deleted/hidden → `{id,deleted:true}`, view-once
  redacted; `raw_metadata.quoted_snapshot` + `reply_to_remote_id` in
  contracts/models/compact allowlist/OpenAPI; WhatsApp `extractQuotedSnapshot`
  (`contextInfo.quotedMessage` participant/stanza/pushName/contact,
  ephemeral/view-once unwrap, text cap 200, media kind/MIME only); mobile
  `1e74dd1b` preserves `reply`/snapshot, prefers snapshot, loading→resolved,
  lazy `messageContext(id,0,0)` concurrency 2/1 retry/404 cache/side map,
  tapped jump; web+desktop `74568b07` model/render/lazy context; tests.
- **Chat photo auto-download + progress (`d0409a45`):** default
  `media.auto_download="wifi"` + Wi-Fi gate caused "Open" placeholders; now
  `shouldAutoLoadChatMedia`/`shouldAutoDownloadChatPhotoMedia` (chat photos
  on Wi-Fi/cellular/unknown unless `never`/offline; view-once/deleted/
  non-image unchanged); visible photos prefetch full-res via bounded queue
  limit 3, thumbnail/placeholder immediately + determinate/indeterminate
  progress strip bubble/viewer/video/attachment; `lib/download-progress.ts`
  clamp/throttle; `ProgressBar` sliding indeterminate; `lib/media.ts` web
  path XHR progress; tests mobile 221/2906 at commit.
- **Reels preload (`87602202`):** `REEL_PRELOAD_AHEAD=5`,
  `REEL_PRELOAD_BEHIND=1`, `REEL_LOAD_MORE_AHEAD=5`, `reelPreloadRange()`,
  `shouldLoadMoreReels()` (remaining ≤5); feed-media-store priority queue
  (`high`/`normal`, active-first promotion, in-flight dedupe race fix,
  `prefetchFeedPostsMedia`); experimental-reels prefetch+pin active/next 5/
  behind 1, ReelPage cache re-resolve on active, early onLoadMore effect +
  fallback; players still mounted ±1; tests 221/2911.
- **GIF comments (`169d6d38`):** field `gif_url?: string|null` from bridge-meta
  `giphy_media_info` (prefer `first_party_cdn_proxied_images.fixed_height.url`,
  fallback static, https-only/trim/4096 cap, text-only null) → server/
  contracts/OpenAPI → mobile normalizer/`commentVisual`/comments-sheet
  bounded expo-image GIF (200 dp/140 dp rounded, spinner, retry placeholder)
  alongside text; bridge-meta **25 files / 342 tests**; composer GIF upload
  unsupported; signed CDN URLs can expire on long-open sheet; web/desktop no
  comments UI.
- **Wookie/contact names + aliases (`0f435416` bridge, `039bc4d0`
  server+contracts, `33f6ddce` mobile, `f0ac37c6` push):** root cause was
  app-state `critical_unblock_low` contactAction decryption failure after
  re-pair (saved "Wookie" never arrived) + name collapse/overwrite +
  username/opaque fallback + alias not exposed; fix bridge priority
  `saved>verified>notify`, `name_source/saved_name/verified_name/notify_name`,
  never overwrite saved with notify, never display `username`/opaque token;
  app-state failure clears only `app-state-sync-version` for the collection +
  `resyncAppState` fresh snapshot backoff up to 5 + retry on connect; server
  migration fields, priority saved/verified updates contact/direct chat title
  (except title_custom)/existing `messages.sender_name` + broadcasts
  contact.updated/chat.updated/message.updated; `Contact.alias_ids` from
  `chat_aliases` + OpenAPI; idempotent backfill repairs saved names/opaque
  tokens; mobile alias matching/refreshes/realtime contact.updated/delta
  merge, profile/details/member sheets saved name+phone; tests bridge 360 /
  server 776 / mobile 2942 at commits. Live note: 717 messages currently
  "Damian Losos"; "Wookie" appears after successful app-state contact sync
  (may require re-pair if keys invalid); opaque group sender `d5ifz…`
  repaired. `f0ac37c6` prewarms push sender avatars at group ingest (legacy
  WA incl `account_id=NULL`; 4-way sem, 8 s/20 s timeouts, backoff; absolute
  signed `sender_avatar` in push) + rejects LID/JID/opaque sender names in
  notification/resolved paths.
- **Google-only backups + Drive restore/offload (`548efc5f` merge Drive
  branch `f5469b8e`; `f62b30fa`, `639aa025`, `3ee3f40d`):**
  - Drive branch: restore B endpoints `/backup/drive/restore/{backups,start,
    status,cancel,retry}` phases download/check/switch/files + media offload C
    (`offload.rs`/`offload_store.rs`/`drive_offloaded` verified size/MD5/
    owner/tag + sample download/decrypt/SHA before delete, fetch-back on
    demand, `keep_old_only_on_drive`); safety fixes incl `c02401cd` empty-DB
    restore keeps local files.
  - Backup policy backend `f62b30fa`: removed `backup_messages_db`/
    `prune_messages_backups`/`MESSAGES_BACKUPS_KEPT`/`report.backup` (LID
    merge no snapshots), removed restore 7-day `previous` retention
    (transient staging only); legacy endpoints
    `GET /api/v1/backup/server/status`, `POST /backup/server/move` (409
    `vault_locked`/`drive_not_configured`/`drive_not_connected`/
    `plain_mode_unsupported`/`no_pending_backup`, 502 upload_failed/
    verify_failed; fresh archive verified Drive metadata SHA/size +
    `drive_backups` row then delete; single-flight), `POST
    /backup/server/delete {confirm:true}` (400 `confirm_required`), auto-move
    after unlock/first verified archive, `/api/v1/export` 409
    `server_backup_pending` while pending; web UI `639aa025` forced
    non-dismissible gate (Move/Connect+Move/Delete confirm/logout escape,
    10 s/foreground refresh, export renamed "Export data", 29 keys 19
    locales); mobile UI `3ee3f40d` ServerBackupGate in workspace + API
    helpers/error mapping + settings banner + blocked export + 24
    `backup.server.*` keys × 19 locales; `63238ca9` old-server 404/405
    fallback + removed in-repo watermarks.
  - Live before unlock: only `jachymsolta` has 2 legacy `messages.db.bak-*`
    (12.5 MB), Drive connected (5 `drive_backups`); after unlock auto-move
    should verify fresh archive & delete or show forced modal if failure.
  - Tests server ~838 (flaky isolated) / 1 ignored, mobile **233 / 3067**,
    web **49 files / 584 tests** + build, desktop **239**.
- **Final deploy 2026-12-30 06:03 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261230-055530`, STATE.txt; previous 20261229
  backup removed): builds server sha `f7d8e57e…`
  (backup/server/server_backup_pending/gif_url/backup/drive), web BUILD_ID
  `gPAanGAJmMPIFl_mgdIVY` (`server-backup`/`Export data`), bridge-meta
  `gif_url`, WA `quotedSnapshot`/`namePriority`/`resyncAppState`; PIDs server
  608211:18090, WA 608215:18091, chat 608225:18101, meta 608228:18102,
  snapchat 608231:18103, web 608234:18092, clip 608243; all health 200, logs
  clean, clip-pal-agent coder on allowlist; public health 200, manifest 0.9.4
  id `e2b32709…`, latest 0.9.4/64, `/dl` 47,299,470 B sha; backup routes 401
  unauth; legacy `.bak` `jachymsolta` 2 files still pending unlock; vault
  locked; DM sent (`deploy-63238ca9`); independent deploy verification all 8
  groups PASS.
- **Follow-ups / validation:** unlock vault PIN → verify `.bak` auto-move/
  forced modal + app-state contact resync/Wookie (+ re-pair if sync keys
  invalid) + WA/IG reconnect; install APK 0.9.4/device QA (notifications own
  reply/instant message/avatars, photo auto-download/progress, Reels preload,
  GIF comments, quote, backup modal/logout clears notif, Wookie); real Google
  OAuth test/restore/offload; 5,501 old empty-sender history rows need replay;
  Laravel websites local project `~/ai_slop/clipspace-laravel` awaits DNS/
  Vercel/Cloudflare switch (`clipspace.*`/`ppipac.*`/`app.ppipac.*`) and
  deploy; server/web flaky tests under load; Snapchat real-account; live WA
  pin; mail 550; desktop host offline.

### Drive file backup part A + Instagram feed fixes 1-6 + OTA (2026-12-28 evening)

- **Live deploy 2026-12-28 18:55 CET** at `127e9c88`: media files upload to
  Google Drive one by one; feed comments sheet, seen reels, swipe gestures,
  sound and avatar retry.
- **OTA runtime 0.9.3 republished 21:50 CET** (APK/`latest.json` unchanged): id
  `182f39ff-2dd3-55e5-a0f7-6c1db9aae1d0`, createdAt
  `2026-12-28T20:50:36.711Z`, bundle 11,609,069 B, sha256-b64url
  `LvHXIaVAeF1Coxh9IARzlFln6z7QelMWZIXfHa4VD_M`, 42 assets; manifest, bundle and all
  assets verified over public HTTPS. No native inputs changed since the 0.9.3
  APK (`320d4cae`). Backup `/home/jachym/ppipac-handoff/zaloha-ota-20261228-215054`.
  Supersedes `b130cff3-60fe-583f-ad27-7c13000cd609`.
- **Tests:** mobile 214 files / 2842 tests, tsc clean.
- **Not verified:** a real Google account, Instagram seen reports and comments
  live, the OTA on a real phone.

### Research-agent toggle in Clip Pal (2026-12-28, code on beta not deployed)

- **Trusted-account chat commands:** `zapni research agenty` / `vypni research
  agenty` / `stav research agentů` (English equivalents) are parsed
  deterministically in `scripts/clip-pal-agent.mjs` before coder/chat routing.
  Permission uses the shared `canUseCoder` allowlist (`jachymsolta`,
  `ockotajny`, `dandul`, `CLIP_PAL_CODER_USERS` override); unknown/other
  accounts get a short denial. No model call and no coder job for commands.
- **Mechanism:** resolves the repo's research/security-watch OpenCode
  automation(s) (`aut_2b9d9ba6b001LVhjMd3802ysUq` today) through
  `opencode api`, pauses/resumes them, re-reads live status, and writes 0600
  audit state `.run/clip-pal-research.json` (`scripts/clip-pal-research.mjs`,
  `scripts/lib/clip-pal-research.mjs`, `docs/DEPLOYMENT.md` §10). Live
  activation needs `clip-pal-agent` restart.
- **Tests:** `node --test scripts/clip-pal-research.test.mjs` (13 passed) plus
  related clip-pal scripts (76 total with coder/genz/media/model/typing);
  dry-run smoke verified allowed/denied handling; read-only `--status`
  resolves the live automation. No mobile/web/desktop client change needed
  (DMs are parsed server-side).

### UI/UX fixes, contact backfill, deploy, OTA republish and Kotlin port (2026-12-28 later)

- **Live deploy 2026-12-28 03:47 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; old backups cleaned,
  `/tmp` 549M free): `origin/beta` = `bb14ad8`; PIDs stack MainPID 2712680,
  server 2712689:18090, WA 2712698:18091, web 2712716:18092 (BUILD_ID
  `rO49OZW…`, NFD fold + `\p{L}` links + YORD), chat 2712704:18101, meta
  2712707:18102, snapchat 2712713:18103; all health 200, logs clean, Caddy
  unchanged; vault locked → user must unlock PIN (contact backfill migration +
  WA reconnect happen on unlock); public health 200, `latest.json` 0.9.3/63
  unchanged; DM sent.
- **OTA runtime 0.9.3 republished with latest fixes** (APK/`latest.json`
  unchanged: 0.9.3/63, 46,399,658 B, sha `087ff2df…`): id
  `b130cff3-60fe-583f-ad27-7c13000cd609`, createdAt
  `2026-12-28T02:45:34.623Z`, bundle 11,432,809 B, sha256-b64url
  `0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`, 42 assets; markers present
  (`genericViewOnce`/`isUnavailableViewOnceStub`, `thumbnailWidthFor`/
  `shouldUpgradeThumbnail`, `resolveDownloadFileName`,
  `validDisplayName`/`buildContactDirectory`, `foldSearchText`,
  `LinkPreview`/`extractUrls`, flying heart/pin/outbox retained); old
  0.9.2/0.9.1 manifests 200; backup
  `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`. Supersedes
  `dddf7521-6a53-5b4a-ae24-582d510c4460`.
- **Share/download fixes (`0071783`, server/bridge `174aca5` filename
  normalization, `a59194a`):** MIME-derived download filenames when `file_name`
  is null/`"file"`/extensionless (`resolveDownloadFileName`,
  `extensionForMime`); server `to_ref`/parse_upload normalize; bridge uploaders
  send MIME filenames (WA/meta/graph/snapchat/chat). Android API≥30 skips the
  runtime permission (`a59194a` fixes Android 10 `AssetLegacyFactory`) while
  API<30 keeps the permission flow; explicit Save retries denied + Open
  settings; auto-save vs Save dedupe; sync export ref lock + module share
  mutex; sheet fallback notice (`media.saveSheetFallback` × 19 locales);
  `content://` VIEW intent fallback; opened view-once export freeze
  `reveal=1`; kept label only when `keep_view_once`.
- **WhatsApp view-once video + neutral stub (`73fba544`, `174aca5`,
  `a59194a`):** bridge emits a neutral stub `{kind:"system", view_once:true,
  text:"View-once media", raw_metadata.view_once_unavailable/media_unavailable}`
  instead of misclassifying view-once video; mobile unavailable card renders
  before `SystemNotice` (`isUnavailableViewOnceStub`); quote privacy for
  live/stub view-once (`{conversation:"View-once media"}`, no inner
  media/caption); server accepts `video/3gpp`/`video/3g2` as video; tests.
  **WA Android pairing confirmed live** after re-pair: view-once photos now
  work (video validation pending).
- **Photo lag / history / media performance (`174aca5`, `37edd9f`, `a59194a`,
  `bb14ad8`):** backend history batch ingest (chunks of 100, one
  transaction/dedupe, single `chat.updated` + `sync(reason:history)` per chat),
  WA creds limit 16 MiB + compaction (`processedHistoryMessages=200`,
  message-secret=1000, save retry 1→60 s backoff, warn once), bridge event
  queue 5000 + critical protection + low-priority eviction/throttled logs
  (`bb14ad8`: live failed-media stays critical/retries bounded), history media
  pauses after 25 failures, thumbnail 1280 cache hit skips base thumb/DB +
  global semaphore 2; mobile album cap 6, responsive thumbnail buckets
  `{128,256,512,1280}` (`thumbnailWidthFor`, no w=800),
  `shouldUpgradeThumbnail` avoids 512→1280 double fetch, memoized
  MediaView/MediaViewBody/AlbumRow, selector-based video visibility, stable
  mention map/renderItem refs, no render-phase setState, memoized
  sources/recyclingKey.
- **Search glitch (`36ab26c` mobile/web, server `0957ec7`):** inbox no longer
  matches account `display_name`/source labels (cause: IG account
  `display_name` "Jáchym Šolta" matched every IG chat), global search
  abort/generation invalidation on query change/clear/unmount, NFD + special
  diacritic folding mobile/web/server `query_rank` + IG test, directory drops
  non-matching bridge results (`unwrap_or(2)`→drop); desktop folding still a
  gap.
- **Link preview + bare domains (`d33444e`, `fb5ca7f`, server `0957ec7`):**
  bare-domain scheme-optional detection/normalization to `https://` (mobile
  link-preview/format/chat-media + web format + server `parse_request_url`
  accepts scheme-less with SSRF intact), linkify clickable, card host/URL
  fallback when no OG/error, Unicode-aware boundaries + IDN punycode
  (`münich.com`/`české.cz`/`žluťoučký.cz` no partial `nich.com`), tests.
- **Contact names / backfill (`2876ab6`, `0a22dab` mobile; `0957ec7`,
  `8a6cc10`, `6cf72ca6`, `bb14ad8` server/bridge):** placeholder validation
  (`∙•*●▪…`, phone-only/JID/LID/generic tokens), precedence saved contact >
  verifiedName > notify/push > username, custom `title_custom` preserved
  (legacy `title_custom=0` one-time rename policy documented), LID/PN merge
  with nickname copy + `chat_aliases` mapping, non-person JIDs dropped from
  contacts, `list_contacts`/participants/notifications/mentions/search valid
  names, bridge top-level `message.participant` for group history authors,
  replay/backfill existing rows, **backfill migration on user DB open**
  (drops/merges/repairs titles/masked `sender_name`; idempotent transaction;
  runs after vault unlock), mobile merged contact directory wired across chat
  screen/rows/mentions/sheets/seen-by/reactions/pins/threads/calls/media
  lists/notice copy; LID digits never formatted/dialable as phone; placeholder
  chars aligned server; tests. Known limit: **5,501 old history group messages
  have empty sender** (encrypted `raw_metadata`) and need history replay with
  the fixed bridge; legacy custom titles tradeoff.
- **Watchdog spam silenced (`06abc70`):** `whatsapp-disconnected` alert +
  recovery no longer notified (state still logged; opt-in
  `PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED=1`); other alerts
  (`stack-down`, `whatsapp-logged-out`, `whatsapp-pairing`,
  `whatsapp-status-unknown`) remain; test `scripts/ppipac-watchdog.test.mjs`;
  documented in `docs/DEPLOYMENT.md`.
- **Daily social-platforms update automation (ops):** OpenCode automation
  `aut_2b9d9ba6b001LVhjMd3802ysUq` "Daily social platforms update check
  (orchestrator)" cron `0 5 * * *` Europe/Prague → orchestrator session
  `ses_d4626465effeTAy5cw6wOaJhJL`; checks WhatsApp/Baileys,
  Instagram/Messenger private API, Snapchat (Cloakchat/snapcap-native),
  bridge-chat adapters, security advisories; posts per-platform report + max
  one inbox DM if actionable, silent quiet days. Documented in
  `docs/DEPLOYMENT.md`.
- **Tests:** mobile **205 files / 2758 tests** (tsc clean final), server **715
  passed / 1 ignored** (flaky under load:
  `a_refused_locked_vault_push_is_not_recorded_as_applied`,
  `backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
  whatsapp-bridge **347**, bridge-meta **293**, bridge-chat **214**,
  snapchat-bridge **140**, web **34 files / 390 tests** + Next build; desktop
  unchanged core **145** (+21 `api_mock`, +6 `update_fixture`) / app **37** /
  ffi **22**; fmt/tsc clean.
- **Kotlin port (parallel, ongoing):** worktree
  `/home/jachym/ai_slop/ppipac-kotlin` branch `kotlin`, protocol
  `docs/PORT-WORKER-PROMPT.md` + `docs/KOTLIN-PORT.md` +
  `apps/android/port-status.json` (in that worktree); runs synced `beta` to
  `2876ab6`/intake rows 69–88; ported slices rows 16 realtime, 69 outbox
  (state machine+store/runner/runtime/composer), 19 media partial (cache
  policy/JPEG wiring), 17 cache partial, 70 pin, 1 auth, 31 notifications, 21
  polls, 29 receipts/contact names; JUnit ~596 green, debug APK ~15 MB; worker
  #4 continuing rows 4 inbox, 5 chat, 71 camera, 72 Snapchat, 73 Drive. RN
  inventory context (~130k LOC non-test, 28 screens, 118 components, 200 test
  files/2652 tests at intake); Kotlin port is parallel, `beta` still ships.

### Offline mode deploy, OTA 0.9.3 republish, desktop 0.2.3 and WhatsApp unlink (2026-12-28)

- **Live deploy 2026-12-28 00:01 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261228-000148`, old 2026-12-24 backups
  cleaned; stack restart ~00:01/00:07): PIDs server 2412043, WA 2412049, chat
  2412054, meta 2412057, snapchat 2412064, web 2412067, clip-pal 2412080; web
  BUILD_ID `Gn7e4SJy06sKL4NU3Fswg` (YORD + `outbox`/`Send now`/`Paused`);
  server binary contains sender avatar prewarm/stale refresh strings; meta+chat
  dists idempotency; all 6 ports health 200; public HTTPS health 200;
  `latest.json` 0.9.3/63 unchanged; Caddy unchanged; vault locked post-restart;
  watchdog wa=disconnected. Independent verifications: final matrix PASS after
  residual fixes; latest residual fixes tested by agents + final verify PASS
  with tiny items then fixed. Note `/tmp` tmpfs hit 100% during a test run
  (used `/var/tmp`); `/tmp/opencode` uses ~7.3 GB.
- **Residual fixes (included in deploy + OTA + desktop 0.2.3):**
  - mobile `7ecca2a` (avatar onLoad success/streak TTL escalation/logout
    reset/dead URI; update `unexpected end of file` not transient unless nested
    network cause), `2748f1e` (outbox failed media retention, `internal_error`
    retryable vs `bridge_config` permanent, paused 201 resume, strict per-chat
    FIFO, store read/write failure rollback/no media wipe, friendly thread
    errors, metadata refresh), `dbd79a7` (persist failure no FIFO head wedge,
    paused 201/401/423 wait for unlock/auth-change/manual retry no 2 s loop),
    `5d7db89` (classifier precedence permanent codes before status>=500,
    resume keeps paused on failed persist);
  - server `3b73043` (stale sender avatar servable during 90 s refresh
    backoff), `7ef5820` (sidecar written before mtime touch; stale bytes
    recovered/served across failed refresh windows, backoff restarts),
    `7944de0` (backoff clock via sidecar mtime; >30-day base never
    resurrected/extended);
  - web+desktop `967507e` (web IndexedDB media save failure marks failed +
    toast; paused entries separate banner + resume on unlock/online/visibility/
    reconnect; strict per-chat FIFO; unknown failures max 3 attempts; desktop
    paused state persisted excluded auto-retry + resume on unlock/sign-in/sync/
    reconnect; `send_in_flight` guard), `ae50b92` (web `resumePaused` during
    flush queued; 201 failed rows parsed/retried/reconciled/paused/permanent;
    `replaceOptimistic` failed rows; quota failures keep memory copy; desktop
    per-chat FIFO, paused preserved across sync/bootstrap, SQLite write
    failures toast/log), `d004037` (web 201-failed retry rekeys to server id +
    replaces same-id row; strict FIFO failed heads; classifiers aligned; auth
    unlocked transition resumes paused; desktop classifier aligned).
  - Final tests: mobile **200 files / 2668 tests**, server **696 passed / 1
    ignored**, bridge-meta **291**, bridge-chat **214**, web **33 files / 384
    tests** + Next build, desktop core **145** (+21 `api_mock`, +6
    `update_fixture`) / app **37** / ffi **22**; fmt/tsc clean.
- **OTA runtime 0.9.3 republished with offline mode + avatars + update fallback
  fix** (no APK/`latest.json` change: 0.9.3/63, 46,399,658 B, sha
  `087ff2df…`): id `dddf7521-6a53-5b4a-ae24-582d510c4460`, createdAt
  `2026-12-27T23:01:12.132Z`, bundle 11,344,412 B, sha256-b64url
  `wOBJNvGdXWGVCbOYDfkRlR_v_AhZ5aTT9ziAjQmJuzo`, 42 assets; contains
  `ppipac.outbox`/`offline.outbox`/`outbox`/`PinDurationSheet`/
  `AvatarLoadTracker`/`looksLikeNetworkError`/`shouldShowBlockingUpdateError`;
  old 0.9.2/0.9.1 manifests 200; independent verifier confirmed all points;
  backup `/tmp/opencode/ota-0.9.3-android-backup-pre-offline`. Supersedes
  `95d7355e-3f04-57bb-a465-6435dc0cdd7c`.
- **Desktop 0.2.3 released:** commit `a7815b4` (`chore(desktop): 0.2.3`),
  annotated tag `desktop-v0.2.3`, GitHub release 10 assets (5 platforms +
  `.sha256` sidecars), workflow run 52185162147 success, linux binary `--help`
  reports 0.2.3; notes offline queued auto-send parity + FIFO + paused
  auth/locked + classifier. Host `jachym-desktop` offline; 0.2.3 self-update
  pending.
- **WhatsApp unlinked for Android-companion re-pair (user asked "odpoj ten
  Wa"):** backup `/tmp/opencode/ppipac-unlink-backup-20261228-001052/`
  (`server.db`/`messages.db`/`vault.json`, 0700/0600); called official
  `POST /api/v1/whatsapp/logout` via temporary short-lived local session row
  (deleted after; session count unchanged 14); Baileys `Intentional Logout` →
  `WhatsApp session logged out`, `creds.enc`/poll state deleted, DB
  `whatsapp_status=disconnected`, phone NULL; **chats preserved** 368 total /
  305 WA chats unchanged, messages 8687→8690 (3 synced during brief
  auto-reconnect before logout, none deleted); `WA_BROWSER=android` active in
  running bridge. **Re-pair pending by user:** Accounts → WhatsApp → Pair
  WhatsApp (phone number/QR), phone Linked devices → Link with phone number
  instead; verify incoming view-once media; if still a stub document fallback
  "open on phone".
- **Google Drive:** still blocked only on missing `GOOGLE_CLIENT_ID`/
  `GOOGLE_CLIENT_SECRET` in `deploy/.env` (`503 drive_not_configured`;
  `BACKUP_TOKEN_KEY` set; `GOOGLE_REDIRECT_URI` optional default callback).
  Reminder sent to the user via ppipac inbox DM because msmtp mail failed
  (`550 API key not authorized for bot.solta.tech`); mail channel broken
  (different error than earlier unverified domain; fix API key/domain).
- **Docs wording correction:** bridge-meta uses the stable token for
  reactions/votes at session layer; the actual gap is server `ReactInput`/
  `VoteInput` + `ReactRequest`/`VoteRequest` don't carry `client_id` to the
  bridge; scheduled/poll creation use `client_id: None`; the same `client_id`
  across chats shares the IG token note stands.

### Offline mode, client_id idempotency, avatar prewarm and self-update fallback (2026-12-27, initial code completion)

- **Status:** code complete on `beta` at the time; deployed live 2026-12-28
  00:01 CET, OTA 0.9.3 republished and desktop 0.2.3 released (see the
  2026-12-28 section above for residual fixes and final counts). No
  APK/`latest.json` change.
- **Mobile offline outbox (`211b079`, `7fd7801`):** persistent per-user outbox
  in `ppipac.outbox.v1:<userId>` kv-store with atomic serialized writes,
  epochs, orphan GC, cleanup on sent/fail/cancel/delete/logout, quota 200
  entries / 512 MiB. Media is copied to `document/outbox/<entryId>/` and
  prepared via `prepareUploadAsset`/`uploadAsset` then persisted (JPEG
  convert/resize once; `view_once`/voice flags preserved; retries never
  re-upload). Runner is single-flight FIFO per chat/global, uploads media once
  storing `media_id`, retries preserve the same `client_id`; triggers are
  connectivity/`expo-network`/AppState/enqueue/banner/boot-after-hydrate+unlock;
  backoff 2/5/15/60 s. Classification: retryable network/timeout/5xx/
  `bridge_unavailable`/`not_connected`; paused 401/423 (locked vault pause +
  resume); permanent 4xx/413. `201` with `status:failed` is treated as a
  retryable kept-queued row via `parseServerSendError`/reconciled (no
  duplicate); failed-with-remote-id reconciled; failed-bubble retry re-enqueues
  the local asset (never a `local-media:` media_id); composer waits for durable
  outbox persist before clearing the draft; offline attach/capture/record work
  via local staging; text/photo/video/voice/file/caption/reply/mentions/
  view-once/thread paths covered. `OfflineBanner` shows queued/locked counts +
  Send now; 7 `offline.outbox*` keys × 19 locales; tests **200 files / 2653
  tests**. Limits: no background/headless task (foreground/backoff/on-resume
  only); cancel while an HTTP send is already in flight can still deliver; cold
  kill before cache flush may hide the optimistic row until send/chat reopen;
  permanent 4xx bubble after vault-lock cache purge may need refetch.
- **Web offline outbox (`607d715`, `967507e`):** per-user persisted outbox in
  localStorage entries + IndexedDB blobs for not-yet-uploaded media; strict
  per-chat FIFO, exponential backoff; classification network/transient/
  auth-locked (paused shown separately, resumed on unlock/sign-in/online/
  visibility/reconnect/manual)/unknown (max 3 attempts then failed)/permanent;
  optimistic queued rows, retry/delete cleanup, banner counts /
  "Paused · unlock or sign in" / "Send now"; `media_storage_failed` handling
  when IndexedDB save fails. Caption-retry remains a direct immediate API call
  (limitation: not queued offline). Tests **32 files / 373 tests** (run with
  `--testTimeout=0`; unrelated `appearance.test.ts` contrast test flaked ~20 s
  under load with the default timeout), Next build pass.
- **Desktop offline outbox (`170cfd2`, `967507e`):** core outbox
  classification/backoff/candidates; queued metadata persisted in SQLite
  `raw_metadata` (no schema migration); auto sequential retry of pending/queued/
  network-failed rows with the same `client_id`; `send_in_flight` guard; paused
  auth/locked rows stored `paused:true` and excluded from auto-retry (no 1 s
  401 loop), resumed on unlock/sign-in/sync/reconnect; permanent failed rows
  manual retry only; UI Queued actions Send now/Delete + banner queued/paused
  counts. Tests: core **143** (+21 `api_mock`, +6 `update_fixture`), app **35**,
  ffi **22**. Limits: attachments upload before compose (offline attach is not
  queued; uploaded `media_ids` retry), linked-caption/poll rows are manual
  retry.
- **`client_id` idempotency for safe retries:**
  - bridge-meta `78bac86` + `9b7dd8e`: optional `client_id` ≤200 codepoints;
    stable IG token = `10^15 + (first8BytesBE(sha256(client_id)) & (2^63-1))
    mod (2^63-10^15)` used for `client_context`/`mutation_token`/
    `offline_threading_id` across text/reply/first-contact/photo/video/voice/
    reactions/votes (missing → random numeric token); per-account
    `SendIdempotency` key `JSON([remote_id, client_id])`, TTL 10 min / 2000
    entries, in-flight coalesce, rejections not cached. Tests **291 / 21
    files**.
  - bridge-chat `58ab64d` + `51a53a0`: `client_id` + `SendIdempotency` in
    `AccountManager.send`. Tests **214 / 13 files**.
  - server `f94a720`: `client_id` serialized for API send/forwards/poll/caption
    split/rule engine/scheduler; payload tests for meta+chat and split caption
    ids; server tests **693 passed / 1 ignored**. `docs/BETA-CONTRACT.md` now
    documents optional `client_id`, idempotency semantics and the stable token
    note.
  - Known follow-ups/gaps: bridge-meta uses the stable token for reactions/
    votes at session layer, but server `ReactInput`/`VoteInput` +
    `ReactRequest`/`VoteRequest` don't carry `client_id` to the bridge;
    scheduled/poll creation use `client_id: None`; the same `client_id` across
    chats shares the IG token (server key is unique per chat; IG behavior
    untested); provider-side IG stable-token dedupe unverified live; idempotency
    maps are per bridge process.
- **Avatar fixes (user report: WA group initials):**
  - Root cause: on-demand WA bridge profile-picture lookups cost ~1 s per
    sender. Mobile `fb7df57` + `a948fe1`: initials placeholder under photo +
    bounded 3 retries with 1 s/3 s backoff and cache-bust `&r=N` preserving
    `?v=&s=`, module-level `AvatarLoadTracker` across remounts/scroll (no burst
    restart), `mark()` timestamp refresh, reset on URL change/foreground
    (`clearAvatarFailures`); avatar tests **29**.
  - Server `f027dfd` + `1c3095e`: prewarm on `GET /chats/:id/messages` and
    `GET /chats/:id` for the last 20 distinct incoming senders (bounded 4
    concurrent per user/source/account, in-flight dedupe, 20 s batch / 8 s per
    sender timeout), including legacy WA groups (`account_id=None`); fresh 7 d,
    stale served immediately + background refresh up to 30 d, transient TTL
    90 s with no stale, variants s64/s128/s256, negative markers unchanged;
    server **693 passed / 1 ignored**.
- **Self-update fallback fix (`dcd1224`, `f715246`, mobile-only JS/OTA; no
  backend/web/desktop change, no version bump/OTA/APK):** transient
  classification only on real DNS/offline/timeout/connection causes (not bare
  `checkForUpdateAsync`/`Failed to download remote update` wrappers; manifest
  signature/parse/checksum errors remain fatal); transient errors no longer
  block the app (quiet retry on foreground/reconnect/hourly; manual Settings
  check shows an inline/dialog offline error); required releases still block
  via `requiredRef` from `checkForMobileUpdate`/`latest.json`; targeted tests
  **7 files / 82 tests**. Remaining validation: real-device airplane-mode/DNS
  failure.

### Pin feature live deploy, OTA 0.9.3 republish and desktop 0.2.2 release (`1c61ad4`, `34765b3`, `6fa861b`, 2026-12-26)

- **Final guard fixes:** mobile `1c61ad4` filters deleted pinned messages out of
  the pinned banner and `pinsAfterMessageUpdate` no longer resurrects them;
  mobile tests **193 files / 2556 tests**. Desktop `34765b3` ignores stale
  pin/jump completions from other chats; desktop app tests **31**.
- **Live deploy completed 2026-12-26 22:57 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261226-225136`, 1023M): built from `1c61ad4`.
  Running PIDs: server `18090` = 1630190, WhatsApp `18091` = 1630198, chat
  `18101` = 1630202, Meta `18102` = 1630206, Snapchat `18103` = 1630208, web
  `18092` = 1630211 (BUILD_ID `SfgN3FmqkKidMrR0yvs5t`, chunk
  `1h6yba_-hhcq3.js` with Pin to chat/Unpin/Pinned, YORD), stack MainPID
  1630183. All health 200, logs clean, Caddy unchanged. Per-user `messages.db`
  migration applied pin columns to `clippal` and `jachymsolta` (38 cols);
  `ockotajny` migrates lazily on unlock (`open_messages_pool`). Public HTTPS
  health 200, `latest.json` 0.9.3/63 unchanged (APK sha `087ff2df…`), `/dl`
  302→200, Snapchat bridge healthy. Independent verification PASS. Vault is
  locked post-restart (user PIN unlock pending). Note: user DB files are not
  SQLCipher at file level (field-level app encryption); only
  `open_messages_pool` runs migrations on unlock.
- **OTA runtime 0.9.3 republished with Pin to chat + flat action sheet:** id
  `95d7355e-3f04-57bb-a465-6435dc0cdd7c`, createdAt
  `2026-12-26T21:52:06.172Z`, bundle 11,205,657 B, sha256-b64url
  `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`, 42 assets; bundle contains
  `PinDurationSheet`/`pinMessage`/`pin_limit`/`pinned_messages`/`pinned_until`
  and no `moreOpen`/`overflowOpen`/`hasOverflowActions`/`canMore`. APK and
  `latest.json` unchanged (0.9.3/63); old 0.9.2/0.9.1 manifests still 200; backup
  `/tmp/opencode/ota-0.9.3-android-backup-pre-pin`. Supersedes
  `5d509f61-c67f-536d-a7f9-150d3a0ef43a`.
- **Desktop 0.2.2 released:** commit `6fa861b` (`chore(desktop): 0.2.2`), tag
  `desktop-v0.2.2`, GitHub release with 10 assets (5 platform archives +
  `.sha256` sidecars); workflow run `52014189826` succeeded (attempt 4 after
  macOS runner waits), sha256 checks OK, Linux binary `--help` reports 0.2.2
  (sha `3d033c3b…`). Release notes: Pin to chat parity, stale pin/jump guard,
  Snapchat source. Tests: core **132** (+21 `api_mock`, +6 `update_fixture`) /
  app **31** / ffi **22**. Host `jachym-desktop` is offline; 0.2.2 self-update
  pending.
- **Remaining validation (moved from the code-complete section):** vault PIN
  unlock + per-user DB lazy migration verification; real WhatsApp group
  pin/unpin live test (admin vs member error copy, another member sees the pin
  banner, pin from another device syncs, LID/participant key, history pin
  state); `409 pin_limit`/403 copy in the running UI; desktop banner
  `pinned_by` display name + pixel scroll offset polish (documented
  limitations); web/desktop English labels.

### Pin messages to chat + flat mobile message actions (`8670f47`, `bc494cd`, `f17be75`, `f87fa8d`, `d9909e8`, `78c9b4a`, `e46d8e5`, 2026-12-26)

- **Status:** code complete on `beta`; live deploy, mobile OTA republish and
  desktop 0.2.2 release are recorded in the top section. Real WhatsApp
  validation is still open (see below).
- **Flat message action sheet, no More/Less (`8670f47`, mobile):** removed the
  `moreOpen`/`canMore`/`overflowOpen`/`"more"` toggle state and
  `hasOverflowActions` helper; every row is shown flat in order: Try again,
  Reply, Reply privately, Copy, Edit, Save/Saved, Pin/Unpin (new in `d9909e8`),
  Thread, Remind, Reveal, Delete for me, Delete for everyone. Order/gating tests
  updated. `chat.action.more` / `chat.action.less` i18n keys are kept (`Less`
  is still used by Reels).
- **Contract/API (`bc494cd`, hardened in `e46d8e5`):** `Capabilities.pin`
  (WhatsApp only); `Message.pinned_at`/`pinned_until`/`pinned_by`
  (`RFC3339 | null`); `Chat.pinned_messages` with
  `PinnedMessageSummary { id, sender_id?, sender_name?, snippet, kind,
  pinned_at, pinned_until, pinned_by? }` — at most 3 newest active pins, `[]`
  when empty. Snippets truncate text (~120 chars) and never expose view-once
  captions (generic "View-once photo/video/audio/media" labels). Pin columns
  are additive via `ensure_column`. `POST /api/v1/messages/{id}/pin` takes
  `{pinned?: bool = true, duration_seconds?: 86400|604800|2592000}` (default
  604800; JSON body required even for `{}`), and `DELETE
  /api/v1/messages/{id}/pin` is an unpin alias; both return the updated
  `Message`. Errors: `409 pin_limit` (max 3 active pins, per-chat serialized
  gate), `409 unsupported_capability`, `400 bad_request`, bridge `403
  forbidden`/`pin_failed`, `401 unauthorized`. The server-to-bridge pin request
  is `{remote_id, message_remote_id, pinned, duration_seconds,
  sender_remote_id?, from_me}`; the inbound `message_pin` event is
  `{chat_remote_id, message_remote_id, pinned, pinned_at, duration_seconds?,
  expires_at?, actor_remote_id?, actor_name?, from_me?}` with `425
  retry_later` when the target message is not stored yet, `event_id` dedupe,
  >3 pins still kept for WhatsApp accuracy, duration clamped at 2592000 with
  604800 fallback, and LID duplicate merge that unions pin fields. Pin changes
  broadcast `message.updated` + `chat.updated`; expiry runs from the scheduler
  tick plus bootstrap/sync/chat reads (clears `pinned_until <= now`, bumps
  `updated_at`, broadcasts); compact sync keeps pin fields. Tests: server **685
  passed / 1 ignored**.
- **WhatsApp bridge (`f17be75`, `f87fa8d`):** routes `POST
  /sessions/:userId/messages/pin`, `POST /accounts/:accountId/messages/pin`
  and alias `POST /accounts/:accountId/pin`; validation covers JIDs, boolean
  and durations (default 7 d); response `{status:"ok", remote_id,
  message_remote_id, pinned}`. Sends through Baileys `sock.sendMessage(jid,
  {pin: key, type: 1|2, time})` (`pinInChatMessage` +
  `messageAddOnDurationInSecs`; unpin type 2 carries no time) with target key
  `{remoteJid, id, fromMe, participant?}` and LID→PN resolution. Inbound
  `extractPinInfo` runs on `messages.upsert` before the system-message drop
  (unwraps ephemeral wrappers, skips history outer `pinInChat`). Permission
  refusal maps to HTTP 403 `{"error":{"code":"forbidden","message":"Only group
  admins can pin messages in this group."}}`; bridge 401 → `401 unauthorized`,
  bad input → `400`. Mock echo implemented; tests **332 tests / 27 files**.
- **Mobile (`d9909e8`):** Pin/Unpin action after Save gated by capability and
  eligibility; `PinDurationSheet` offers 24 h / 7 d (default) / 30 d; API
  helpers; optimistic update with rollback and error mapping. Pinned banner
  above messages: active-pin filter + local expiry timer, author/snippet, 1/3
  counter with prev/next cycling, tap jump via `messageContext` + centered
  scroll + highlight, missing-target notice, close button unpins. Realtime
  `message.updated`/`chat.updated` patches pins and chat summaries; small pin
  indicator in the message row; 24+1 i18n keys × 19 locales. Tests: mobile
  **193 files / 2555 tests**.
- **Web + desktop (`78c9b4a`):** web `Capabilities.pin` fallback, pin/unpin
  API helpers, `lib/pinned.ts` helpers/tests, menu Pin/Unpin with 24 h / 7 d
  (30 d) chooser + inline errors, conversation pinned banner (active filter,
  1/3 cycling, jump, unpin), workspace refresh + WS sync; **30 files / 353
  tests** + Next build. Desktop core pinned fields/summary/helpers,
  `Capabilities.pin` + `Capability::Pin`, API methods, action-row Pin/Unpin +
  duration picker (7 d default), header pinned banner cycling/unpin, inline
  errors + toast, highlight/context jump (no pixel scroll offset in iced —
  documented limitation), WS/cache refresh; core **132** (+21 `api_mock`, +6
  `update_fixture`) / app **30** / ffi **22**, `cargo fmt` clean. Web/desktop
  labels are English (consistent with the existing UI); the desktop banner
  does not show the `pinned_by` display name.
- **Docs:** [API.md](docs/API.md) (pin endpoint/body/errors/message+chat
  fields/`message_pin` event), [BETA-CONTRACT.md](docs/BETA-CONTRACT.md)
  (WhatsApp bridge pin route/JSON + `message_pin` event),
  [CHAT-PARITY.md](docs/CHAT-PARITY.md) (row 10 implemented), and
  [CLIENT-PARITY.md](docs/CLIENT-PARITY.md) (pin matrix + flat sheet note)
  updated in this docs commit.
- **Remaining live validation (now tracked in the top section):** real WhatsApp
  group pin/unpin (admin vs member permission/error, key `participant`/LID,
  another member sees the pin banner, history pin state), cross-device WS
  banner refresh, `409 pin_limit`/403 copy in the running UI, desktop
  jump/`pinned_by` polish, web hardcoded-English labels.

### Heart/reaction-chip clipping and camera black-preview fixes + OTA 0.9.3 update (`be6d903`, `e8f224e`, 2026-12-26)

- **Camera black-preview-on-open fix (`e8f224e`, mobile JS only):** in 0.9.2/
  0.9.3 a JS effect auto-selected the Android `pictureSize` after
  `onCameraReady` and immediately bumped `cameraKey`/remounted `CameraView`
  (`unbindAll` + immediate rebind during the screen animation), leaving a black
  preview until flip. Removed the `pictureSize` auto-selection, prop and
  `pickCameraPictureSize` helper; the camera now has a single mount/bind on
  open, `cameraKey` changes only on mode switch/manual flip/mount-error retry,
  and `selectedLens` stays undefined until a lens chip is tapped. Kept the 3:4
  frame, `ratio="4:3"`, lens chips, flip and `shrinkCapturedPhoto` 4096 cap.
  `lib/camera.test.ts` has **28 camera tests** including a source regression
  test.
- **Clipped reaction/like hearts fixed (`be6d903`, mobile JS only):** the
  flying-heart overlay now clamps through `flyingLikeVisualRadius` (56.64 dp
  peak inset), `clampFlyingLikePoint` and `clampFlyingLikePath` so the from/to
  points and Bezier control stay inside overlay bounds with narrow-axis
  centering (timing unchanged); the heart is no longer clipped at screen edges
  or the picker bubble corner. Static `ReactionChip` emoji uses raw `Text`
  with `allowFontScaling={false}` (13/18, no `AppText` fontFamily), chip
  `minHeight` 26 / padding 3, band `paddingBottom` 4 / `marginBottom` −2, and
  `ReactionsSheet` emoji `allowFontScaling={false}`; `lib/reaction-chip.ts`
  holds the metrics with tests.
- **Verification and OTA:** independent verify PASS; mobile **192 files / 2538
  tests**, `tsc --noEmit` clean. OTA runtime 0.9.3 republished (no APK or
  `latest.json` change: 0.9.3 / 63, APK 46,399,658 B sha
  `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`,
  `latest.json` sha prefix `8b99d15f…`): current OTA id
  `5d509f61-c67f-536d-a7f9-150d3a0ef43a`, createdAt
  `2026-12-26T14:15:14.692Z`, bundle 11,156,113 B, sha256-b64url
  `OohD8V0GfPP4mw-DToD2ugiWdvl3LZNFQv5YNW5IKvk`, 42 assets, contains the clamp
  helpers and no `pickCameraPictureSize`. Previous OTA backups:
  `/tmp/opencode/ota-0.9.3-android-backup-pre-heart-camera`; supersedes
  `90091c39-3e1e-588c-a3ac-3a0edcbbe917` (Snapchat UI) and the original
  `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`.
- **Remaining device QA:** confirm camera preview opens immediately (not
  black) and capture resolution is correct; flying heart clipping at screen
  edges; reaction chip at larger font scale. Snapchat real-account validation,
  WhatsApp `WA_BROWSER=android` fresh re-pair, vault unlock and other open
  items remain.

### Snapchat final fixes, live deploy 2026-12-26 and OTA 0.9.3 republish (`f28685a`, `2ff6614`, `8e4cefc`, 2026-12-26)

- **Final fixes:** snapchat-bridge `f28685a` makes logout drain the event
  dispatcher and propagates queue rejection from emit so the store observer
  retries instead of silently dropping; tests **13 files / 140 tests**. Server
  `2ff6614` applies pending receipts on rule-forward sends through the shared
  pending-receipt registry and makes status promotion forward-only; tests **674
  passed / 1 ignored** (was 673). Mobile `8e4cefc` treats epoch-zero Snapchat
  cookie expiry as already expired; tests **191 files / 2528 tests**, `tsc`
  clean.
- **Live deploy completed 2026-12-26 ~01:32 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261226-013238/`): `origin/beta` pushed to
  `2ff6614`; built/restarted the release server, web with YORD + Snapchat
  source, WhatsApp bridge with the `WA_BROWSER=android` config option, Meta and
  chat bridges, and the new `services/snapchat-bridge`. Playwright 1.66.1
  chromium-headless-shell rev 1260 installed at `.run/playwright-browsers`
  (gitignored) with `PLAYWRIGHT_BROWSERS_PATH`; `deploy/.env` (0600) gained
  `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_URL`, `WA_BROWSER=android` and
  `PLAYWRIGHT_BROWSERS_PATH`. Stack restarted with all six listeners reporting
  health 200: 18090 server, 18091 WhatsApp, 18092 web, 18101 chat, 18102 Meta,
  18103 Snapchat bridge; Snapchat bridge log clean/listening. Independent
  verification caveat: root `node_modules/playwright` is 1.65.2 while the
  bridge-local dependency is 1.66.1 (bridge-local is correct). Vault is locked
  after restart (user must unlock PIN; IG auto-resume pending; WhatsApp live
  `disconnected` until unlock then the old web-paired session reconnects —
  `WA_BROWSER=android` applies only after a fresh re-pair; watchdog detected
  WA disconnected). No Snapchat account exists yet (user adds one via the
  mobile WebView or web/desktop cookie paste). Rollback notes live in the
  backup directory.
- **OTA runtime 0.9.3 republished with Snapchat UI** (no APK or `latest.json`
  change: 0.9.3 / 63, 46,399,658 B, sha
  `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`): new OTA
  id `90091c39-3e1e-588c-a3ac-3a0edcbbe917`, createdAt
  `2026-12-26T00:43:09.338Z`, bundle 11,157,091 B, sha256-b64url
  `epv-TRuatN7AtOuogtS9A7-PlhaKZPGezm7Vzy9ZRr0`, 42 assets, contains
  `snapchat-login` / `snapchat-session` / `signInWithSnapchat`; old 0.9.2/0.9.1
  manifests still serve 200. Supersedes the earlier 0.9.3 manifest
  `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`; itself superseded 2026-12-26 by
  `5d509f61-c67f-536d-a7f9-150d3a0ef43a` (see top section).
- **Still open:** real-account/device validation (mobile WebView Snapchat
  login+cookies on Android/iOS, live bundle discovery, Fidelius text/send, snap
  media decrypt/peek/no-opened on a second device, rate-limit/ban tolerance);
  WhatsApp `WA_BROWSER=android` fresh re-pair + view-once receive validation;
  Snapchat v1 limits/backlog.

### Experimental Snapchat Web bridge across sidecar, server, deploy and clients (`4e15751`..`72142a7`, 2026-12-25/26)

- **Scope and guardrails:** new experimental, opt-in `snapchat` source.
  Capabilities are text, chat media (images/videos) and quote replies only;
  everything else (attachments, reactions, threads, edits, deletes, native/local
  polls, read receipts, typing, presence, voice, stickers, mentions, private
  reply) is off. **No read/view receipts by default:** the bridge never calls
  `displayedMessages`, `mark_viewed`, readreceipt viewhistory, screenshot/replay
  updates or `UpdateContentMessage`; `POST /read` and `POST /typing` are
  no-ops and `capabilities.read_receipts` is false, so the Snapchat sender only
  sees Delivered, not Opened/Viewed. No experimental warning UI was added (user
  decision). Snapchat Web automation is unofficial and may violate Snapchat's
  terms or break when the bundle changes. No real Snapchat account was used
  while building or testing the batch.
- **Sidecar `services/snapchat-bridge` (`4e15751`, `54bd090`, `fc09804`,
  `f2b5b85`):** Node 20 / Fastify 5 + Playwright Chromium (one headless page
  per account on `https://web.snapchat.com`), loopback port `18103` by default,
  standard account-scoped protocol with `BRIDGE_TOKEN_SNAPCHAT` /
  `BRIDGE_SNAPCHAT_URL`. Interactive login: `POST /accounts/:id/login/start`
  returns `{state:"browser_required", detail, login_url:
  "https://accounts.snapchat.com/v2/login", user_agent, cookie_domains}`;
  `POST /accounts/:id/login/verify` validates cookies in a throwaway Chromium
  context and returns the vaultable `{mode:"user", cookies, user_agent,
  storage_state}` blob (`login_rejected` / `browser_unavailable` errors).
  Cookies accept Playwright/CDP arrays, Android `CookieManager` maps, a raw
  `Cookie` header or a `storage_state`; `__Host-sc-a-auth-session` is pinned
  host-only on `accounts.snapchat.com`, parent cookies stay `.snapchat.com`,
  non-Snapchat cookies are rejected, and storage state is normalized.
  Page-context webpack discovery uses source-string scans (not hardcoded module
  ids; Cloakchat export keys as hints) plus a store observer on
  `SNAPCHAT_POLL_INTERVAL_MS` (default 1500 ms). Inbound text, saved chat media
  and snaps map to `image`/`video`; snaps decrypt through `downloadAndDecrypt`
  and unzip/composite through `unzipSnap` (overlay canvas compositing) and are
  uploaded with `view_once:true`. Payload-less mobile-only snaps and
  decrypt/download/upload failures emit placeholder text with
  `raw_metadata.snapchat = {placeholder:true, reason}` rather than fake media;
  snap placeholders keep `view_once:true`. Snaps/peek do not open the Snapchat
  player or mark viewed per Cloakchat tests, but Snapchat may server-block or
  deliver payload-less snaps and there is one unexplained delay in Cloakchat's
  notes (not guaranteed undetectable). Sends use `sendTextMessage` /
  `sendMediaMessage` with a per-account FIFO queue and min gap
  (`SNAPCHAT_SEND_MIN_INTERVAL_MS` default 1000 ms, queue 32, overflow 429
  `rate_limited`); media captions send a follow-up text preserving `reply_to`;
  images/videos only (audio/voice/document/sticker/polls/thread/view-once sends
  return structured `unsupported_capability`). `client_id` idempotency is
  in-memory (10 min TTL / 2000 entries, lost on restart). A send returns the
  store-correlated remote id when confirmed; unconfirmed sends return
  `remote_message_id:""` (local-sent marker). Only confirmed ids schedule the
  local `receipt` event (`status:"sent"`, 300 ms delay; emitted receipt dedupe
  10 min, flushed on stop), and never a read/view receipt. Messages sent from
  another device are emitted as outgoing `message` events
  (`direction:"outgoing"`, own user id, `status:"sent"`,
  `raw_metadata.snapchat.from_me:true`); only this session's own send echo is
  suppressed (5-min exact-id TTL or one-shot 60 s fingerprint). Crash recovery
  relaunches with the same vaulted cookies; login redirect/store auth failure
  moves to `error` with `last_error_code:"login_required"`. Event retry queue
  is bounded/serialized per account with a 16-event critical reserve and
  explicit stop `drain(500 ms, critical 2500 ms)`. V1 limits: no persistent
  cursor, so messages while the bridge is offline are missed (restart
  re-baselines); no stories, reactions, edits, deletes, polls, typing,
  presence, mentions, voice/stickers/attachments or view-once sending; no new
  conversations for friends who never chatted.
- **Contracts/server/deploy (`e0f9d29`, `9c2d019`, `72142a7`):** `snapchat`
  added to `Source`, `BRIDGE_SOURCES`, `SOURCE_METADATA`, OpenAPI and server
  capability matrix (text/media/replies only); credentials vault and
  normalization accept empty accounts for interactive login; login
  start/verify pass-through with structured security errors; `login/verify`
  timeout `BRIDGE_LOGIN_VERIFY_TIMEOUT` 75 s and `login/start`
  `BRIDGE_LOGIN_TIMEOUT` 30 s (sidecar default worst-case verify 24 s,
  configurable up to 45 s). Events ingest accepts outgoing self `message`
  events (`direction:"outgoing"`) without duplicate/unread/notification, and
  buffers unmatched receipts per account (TTL 120 s, 512 entries) applying
  them when the send response, self echo, scheduler, caption split or
  rule-forward (`2ff6614`) assigns the remote id; receipt status updates are
  idempotent, forward-only, and out-of-order receipts keep the furthest status.
  Added deploy wiring: `BRIDGE_SNAPCHAT_URL`,
  `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_PORT=18103`, `deploy/run.sh`,
  systemd stack, Compose, `.env.example`, dev script, CI job/Compose env, and
  Snapchat account-scoped media/direct-chat/search dispatch. Tests: server
  **673 passed**.
- **Mobile (`462531c`, `93ddd80`):** Snapchat source metadata and brand
  (`#FFFC00` yellow tile, dark ghost glyph, `SC` monogram); add-apps login
  sheet using a desktop-UA WebView at `accounts.snapchat.com/v2/login`,
  native `CookieManager` harvest across the configured origins, cookie expiry
  parsing and explicit auth detection (`__Host-sc-a-auth-session` /
  `sc-a-auth-session`, never the pre-login `sc-a-nonce`), Android parent-scope
  mapping, hidden chrome controls, reload/recovery and verify timeout 90 s
  (server budget 75 s); pending account cleanup only after an explicit
  rejection; 21 i18n keys in all 19 locales. Tests: mobile **191 files / 2528
  tests** + `tsc`.
- **Web (`03d640d`, `6cc7aec`):** source metadata/capabilities and yellow
  Snapchat badge; connect flow creates the empty account, opens the login tab
  from `browser_required`, accepts pasted `Cookie` header/JSON/storage-state
  and calls `login/verify`; login links are restricted to HTTPS
  `*.snapchat.com` and pasted cookies are cleared on completion. Tests: web
  **29 files / 347 tests** + Next build.
- **Desktop (`03d640d`, `6cc7aec`):** `KNOWN_SOURCES`/capabilities/labels/SC
  short code and yellow Snapchat chips; `browser_required` login phase with
  open/copy login link and pasted Cookie header/JSON storage-state; HTTPS
  `*.snapchat.com` link guard (Windows opens via `rundll32` without shell
  metacharacters); rejected cookies keep the browser step. Tests: desktop core
  **127** (+21 `api_mock`, +6 `update_fixture`) / app **29** / ffi **22**.
- **Verification (at this batch closure; final fixes in top section raised
  these):** snapchat-bridge **13 files / 138 tests** (`npx vitest run`,
  hermetic fake browser/page/media/event collector; **140** after `f28685a`);
  server **673** (**674 passed / 1 ignored** after `2ff6614`); mobile **191
  files / 2528 tests**; web **29 files / 347 tests** + build; desktop core
  **127 (+21 `api_mock`, +6 `update_fixture`) / app 29 / ffi 22**.
  **Deployed live 2026-12-26 ~01:32 CET (see top section); real-account
  validation pending:** no Snapchat account exists yet; blockers are mobile
  WebView login+cookies on Android/iOS, live bundle string/export-key
  discovery, Fidelius text/send, snap media decrypt/peek/no-opened on a second
  device, rate-limit/ban tolerance.

### WhatsApp bridge: optional Android companion pairing for view-once receive (`1de2d66`, `9e1f5a8`, 2026-12-25)

- **Evidence:** since WhatsApp's November 2026 update, web-class companions
  receive only a `view_once_unavailable_fanout` stub (no ciphertext/media key;
  Baileys #2930, whatsmeow #1362); reads are not the cause. Baileys PR #2201
  (`Browsers.android`, merged 2026-06-18, in 7.2.3) makes the client announce
  `UserAgent.Platform.ANDROID`, omit `webInfo`, and register
  `DeviceProps.PlatformType.ANDROID_PHONE`; reports in #2930 say personal
  accounts then receive view-once media again after a fresh pairing.
- **Implementation:** `services/whatsapp-bridge/src/config.ts` adds
  `WA_BROWSER` (alias `WA_PAIRED_AS`) = `web` (default) | `android` and
  `WA_ANDROID_VERSION` (default `13`); `whatsapp/browser.ts` builds the tuple
  wired into `makeWASocket` in `start()`, keeping
  `companion_platform_id` on Chrome (1) instead of `OTHER_WEB_CLIENT` (9) for
  QR and phone-code flows (upstream #3210/#2782). Paired sessions log a
  mismatch/business hint from stored `creds.platform` without wiping creds;
  the existing view-once stub placeholder stays as fallback. Outgoing view-once
  already worked.
- **Re-pair required:** companion identity is fixed at pairing; changing
  `WA_BROWSER` does not migrate a linked device (existing sessions stay web
  until re-paired). Docs in `services/whatsapp-bridge/README.md` give exact
  steps: set `WA_BROWSER=android` in `deploy/.env`, rebuild/restart the bridge
  or stack, app Accounts → WhatsApp → Manage WhatsApp → Unlink WhatsApp
  (stored chats stay), then Pair WhatsApp by phone code via Linked devices →
  Link with phone number instead or QR fallback if the phone code is refused;
  old view-once placeholders cannot be recovered. Business accounts reject
  Android pairing (#2782) — keep `web`.
- **Caveats:** experimental upstream identity, open pairing/login failure
  reports (#3010/#3210), upstream `Browsers.android` support is not guaranteed
  to keep working; pairing flow must be checked live after deployment.
- **Hardening (`9e1f5a8`):** `WA_BROWSER`/`WA_PAIRED_AS` parsing now skips
  blank or whitespace-only values and trims/lowercases the chosen value;
  `WA_ANDROID_VERSION` is parsed lazily only when `WA_BROWSER=android` (web
  keeps the default 13 without validating it), so a stray Android version
  cannot fail a web-configured start.
- **Tests:** whatsapp-bridge **315 passed** (26 files, +12 in
  `test/browser-pairing.test.ts`: env parsing, Baileys login/registration
  payloads, Chrome companion id, socket/QR/phone-code browser selection, stored
  platform hints, alias/whitespace and lazy version validation); `tsc
  --noEmit` clean.
- **Deploy completed 2026-12-26 ~01:32 CET:** the rebuilt bridge restarted
  with `WA_BROWSER=android` in `deploy/.env` (see top section); the old
  web-paired session reconnects after vault unlock, and fresh re-pair +
  view-once receive check remain pending.

### Mobile reaction details: long-press a reaction chip (`0bba3e2`, 2026-12-25)

- **Long-pressing a reaction chip opens who reacted with which emoji.**
  `components/reactions-sheet.tsx` mirrors SeenBySheet (`Sheet`, title + people
  count + close, `SenderAvatar` rows with resolved names, `Rule` separators,
  empty state, last content retained during the close animation). Sections are
  ordered like the chips, the long-pressed emoji section is highlighted, the
  signed-in account is listed first as "You", and tap on a chip still toggles
  the reaction; a long-press guard stops a toggle on release, and every chip
  stays long-pressable even when toggling is unavailable.
- `lib/reaction-people.ts` (`reactionPeople`) dedupes legacy duplicate sender
  rows to the newest reaction, groups by `reactionEmojiKey` (variation
  selectors merge, skin tones stay separate), resolves labels name → phone
  lookup → phone JID → `seen.someone` (never raw LIDs/ids), and sorts
  deterministically (self first, then timestamp ascending, id tie-break).
- `MessageRow` gains `onOpenReactions(message, emojiKey)` wired from
  `chat/[id].tsx`; 5 new i18n keys (`reaction.sheetTitle`, `reaction.sheetEmpty`,
  `reaction.showPeople`, `reaction.longPressHint`, `reaction.chipHint`) in all
  19 locales including Gen Z; chips gain accessibility hint/action.
- Parity gap recorded: web reaction chips are count-only (`title` count),
  desktop reaction chips are count-only with no tooltip and desktop has no
  seen-by sheet; reaction-details follow-up sits on the web/desktop backlog.
- Tests: mobile **190 files / 2497 tests** (+ `lib/reaction-people.test.ts`,
  6 tests); `tsc --noEmit` clean. JS-only change; shipped in the 2026-12-26
  OTA runtime 0.9.3 republish `90091c39-3e1e-588c-a3ac-3a0edcbbe917` (no APK
  bump).

### Mobile message actions: Edit promoted to primary (`72ca15d`, 2026-12-25)

- **Edit is no longer hidden under "More".** `components/message-actions-sheet.tsx`
  renders Edit as a primary `ActionRow` right after Copy (before Save and
  More) for own editable text messages; primary row order and predicates live
  in `lib/message-actions.ts` (`canEditMessage`, `hasOverflowActions`,
  `primaryMessageActions`). `canMore` now covers only Thread/Reveal/Remind,
  so the More toggle disappears when Edit was the only extra action, and the
  overflow list derives from `moreOpen && canMore` so a stale open state
  cannot leak. Delete rows stay last; labels/accessibility/i18n keys and Sheet
  back behavior unchanged. Web (`message-item.tsx`) and desktop (`view.rs`)
  already show Edit as a flat primary action.
- Tests: mobile **189 files / 2491 tests** (+ `lib/message-actions.test.ts`,
  5 tests for edit eligibility, primary order and overflow flags); `tsc
  --noEmit` clean. JS-only change; shipped in the 2026-12-26 OTA runtime 0.9.3
  republish `90091c39-3e1e-588c-a3ac-3a0edcbbe917` (no APK bump).

### Mobile 0.9.3: expo-camera Android camera-open crash fix + release (`63d9d62`, `320d4ca`, 2026-12-25 morning)

Branch `beta` at `320d4ca` + docs. No JS changes vs 0.9.2 (tests remain 188
files / 2486); Kotlin compile + independent verification PASS for the patched
camera module.

- **Camera-open crash fix (`63d9d62`, `patches/expo-camera+58.0.15.patch`):**
  APK 0.9.2 could crash on Android when opening the in-app camera because lens
  discovery (`findUltraWidePhysicalCameraId`/`getAvailableLenses` called from
  the camera OPEN observer) and the fallback `bindToLifecycle` could throw
  uncaught CameraX exceptions (for example `IllegalArgumentException`). The
  patch hardens the open path: `try/catch Throwable` around physical-camera/
  zoom/FOV lookups and focal-length/FOV math, `getAvailableLenses` returns
  `emptyList()` on failure, OPEN observer/event emission is wrapped, fallback
  bind failures report `CameraOpenExceptions.CameraOpenFailed`/`onMountError`
  instead of crashing, `createCamera` cleans up on `Throwable`, and
  `setCameraZoom` guards NaN/non-positive/inverted min-max ratios with a
  finite clamp. Kotlin compile + independent verify PASS.
- **Mobile 0.9.3 (`320d4ca`, `apps/mobile/app.json` only):** version 0.9.3 /
  versionCode 63 / runtime 0.9.3; tag `mobile-v0.9.3-beta`; GitHub release
  published 2026-12-25T09:30:09Z; APK `ppipac-mobile-0.9.3-beta.apk`
  46,399,658 B, SHA-256
  `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`
  (arm64-v8a, debug cert `fac61745…`); original OTA runtime 0.9.3
  `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90` (42 assets, 12.42 MB, created
  2026-12-25T09:28:00Z; superseded 2026-12-26 by
  `90091c39-3e1e-588c-a3ac-3a0edcbbe917` with Snapchat UI, then
  `5d509f61-c67f-536d-a7f9-150d3a0ef43a` — see top section);
  public `latest.json` and `/dl` serve 0.9.3 / 63 (`required: false`); DM sent.
  Release notes: fixes in-app camera crash on open, keeps 0.9.2 ultra-wide/
  1280px previews/system camera/framing and
  0.9.1 notification avatars/hideable login chrome; no JS changes vs 0.9.2
  (runtime bumped per convention). Native change → APK 63 required.

### YORD restore, 0.9.x releases, Instagram reliability/voice, 1280px previews and camera ultra-wide (`9d64038`..`3048b13`, 2026-12-24 evening)

Branch `beta` at `3048b13` + docs; full stack deployed 2026-12-24 23:23 CET
(backup `/tmp/opencode/ppipac-deploy-20261224-231840/`). Tests: server **661
passed / 1 ignored** after `3048b13`; bridge-meta **282**; whatsapp-bridge
**303**; bridge-chat unchanged; mobile **188 files / 2486 tests** at 0.9.2;
web **333 tests** + build; desktop app **26** / core **127** (+20 `api_mock`,
+6 `update_fixture`) / ffi **22**. License files unchanged: FSL-1.1-Apache-2.0;
`services/whatsapp-bridge` stays AGPL-3.0-or-later; `docs/legal/THIRD-PARTY.md`
already lists `expo-camera` 58.0.15 (MIT).

- **YORD appearance restored over M3:** mobile `47c3da8` + `d05ac07`
  (225 files in the revert) restore the YORD appearance system, palettes
  (including custom), wallpapers, avatar shapes, emoji-only backgrounds,
  Gen-Z prompt, appearance settings/galleries, Google font packages and the
  YORD native splash/icon canvas (`sync-android-icons.mjs`), while keeping the
  Google Drive backup UI/copy/callback, Stories profile pictures/swipe, call
  events, retry fixes and translations. The revert keeps the Stories tray
  visible during refresh, avoids overwriting the persisted tray on an empty
  refresh and keeps reaction chips unclipped; `d05ac07` restores Stories
  reduced-motion handling and resets an interrupted swipe. Web `8662768`
  restores the pre-M3 YORD system (default look, all appearance modes/
  palettes/custom palettes, wallpaper, avatar shape, emoji-only background,
  appearance picker/provider, fonts, boot script, 19 locale appearance keys)
  and removes M3-only theme files/Roboto while keeping Drive backup API/types/
  translations; `3d6dd7b` + `3989963` port the Google Drive backup UI to the
  restored YORD theme (dialog/switch/inert handling, settings section).
  Desktop `3c55924` restores YORD theme/fonts/config; `ded8d68` bumps 0.2.1.
  **Status:** `docs/M3-DESIGN.md` remains the canonical M3 specification only
  if M3 is revisited; it is not the current client visual system.
- **Mobile Stories + Reels additions:** `9d64038` adds Stories profile
  pictures (https-only avatar URLs) and horizontal swipe to next/previous
  story while reserving vertical gestures for dismissal; `486dafd` adds the
  Reels hold-to-2x playback gesture (280 ms hold threshold, 2× rate, release/
  pause logic, chrome long-press guard).
- **Mobile 0.9.0:** commit `81fb6fd`, tag `mobile-v0.9.0-beta`, GitHub release
  published 2026-12-24T12:58:51Z; APK `ppipac-mobile-0.9.0-beta.apk` 52,440,535
  B, SHA-256 `945654be2f2d9d2196ab24745339f13202ba248cc8cd96126604d99a2d684f20`;
  OTA runtime 0.9.0 `ab1e32bb-f601-5941-a947-87810d191219` (created
  2026-12-24T12:55:25Z). Carries the YORD restore, Stories profile pictures/
  swipe and Reels hold-to-2x; APK 60 required for the YORD native splash/icon
  canvas.
- **Mobile 0.9.1:** commit `d21bf11`, tag `mobile-v0.9.1-beta`, release
  published 2026-12-24T15:15:57Z; APK `ppipac-mobile-0.9.1-beta.apk` 52,443,323
  B, SHA-256 `0783efa6e43b9903e8111916f0c39f6978a653ee4a71bda10b310268398410d0`;
  OTA runtime 0.9.1 `6bce6741-cac2-5443-a762-b8ca1162c09f` (created
  2026-12-24T15:13:29Z). Carries async Android notification avatars `b7031ba`
  and hideable Slack/Discord login chrome `a8f287b`.
- **Mobile 0.9.2:** commit `86b00eb`, tag `mobile-v0.9.2-beta`, release
  published 2026-12-24T17:51:45Z; APK `ppipac-mobile-0.9.2-beta.apk` 46,399,658
  B, SHA-256 `2fd5a2b6af58278229047afaa8701f952c9fa6b4bac3b28482af7140fda42c82`;
  OTA runtime 0.9.2 `8dfcb3a7-222f-58c8-a5f9-65de2a32402e` (created
  2026-12-24T17:49:22Z). Carries camera/photo fixes `ce7e15c`, Android
  ultra-wide expo-camera patch `9154ea4`, iOS lens chips, system camera
  ultra-wide fallback, 1280px chat-photo thumbnail requests and session
  send-error mapping. `barcodeScannerEnabled: false` is now actually applied,
  dropping the ML Kit barcode runtime (APK shrinks by ~6 MB); there is no
  in-app QR-scanning feature. Public `latest.json` now serves 0.9.3 / 63 (see
  above); for 0.9.2, older runtimes (0.8.0/59 and earlier) needed manual APK 62
  install (Play Protect bypass for SMS permissions), then Wi-Fi OTA. OTA 0.8.0
  `40d08070-6970-5840-a486-883b2ee42619` is untouched.
- **Desktop 0.2.1 (YORD) published:** commit `ded8d68`, tag `desktop-v0.2.1`,
  GitHub release published 2026-12-24T12:37:48Z with 5 platform archives
  (Linux aarch64/x86_64, macOS arm64/x86_64, Windows x86_64) plus `.sha256`
  sidecars (10 assets). 0.2.0 (`f12f9df`) was the M3 release; 0.1.4 (`71a0032`)
  is older. Tailscale host `jachym-desktop` is offline pending
  `ppipac-desktop --self-update`.
- **Slack/Discord hideable login chrome:** `a8f287b` adds the same toggle as
  Instagram to hide the header/hint notes during WebView sign-in, keeping the
  WebView mounted and providing floating back/manual-fallback/restore controls
  plus an error Notice + Reload; `lib/login-chrome.ts` centralizes visibility
  rules and `discord.hideHeader`/`slack.hideHeader` cover 19 locales. Live
  Slack/Discord WebView login verification remains in TODO.
- **Android notification avatars:** `b7031ba` updates
  `MessageNotificationService.kt` and `ReplyConfirmation.kt`: avatar/thumbnail
  fetches run off the main thread with a bounded loader and negative cache,
  disk URL cache plus per-chat last-good fallback, a real bitmap is required
  for the Android 11+ conversation shortcut icon (placeholder never sticks),
  and a finished avatar silently re-posts a banner only while its banner token
  and slot generation are still current (`ReplyConfirmation.updateBannerIfCurrent`),
  so a reply placeholder/confirmation is never overwritten.
- **WhatsApp group notification avatars + profile-picture contract:** server
  `9cacc95` builds a cached composite group avatar for WhatsApp groups with no
  usable group photo (bounded member/recent-sender photos excluding self,
  short transient TTL when any member photo is transient, prewarm on message
  ingest/membership invalidation, per-chat serialization/epoch; explicit
  `NoAvatar` cache stays stable while transient failures get a short TTL, so
  rate limits/timeouts never become permanent missing avatars); WhatsApp bridge
  `81b85e7` returns `200 {remote_id,url:null}` only for explicit no-photo,
  `429 rate_limited` for rate limits and `502 bridge_unavailable` for
  timeouts/disconnects, with an 8 s bounded lookup and strict `remote_id` JID
  validation.
- **Instagram send collapse fix:** bridge-meta `d795a42` adds
  `numericInstagramToken()` and sends 19-digit monotonic time-based integer
  `client_context`, `offline_threading_id` and `mutation_token` (ms timestamp
  shifted left 22 bits plus 22 random bits, signed 64-bit safe). UUIDs were
  parsed as integers by Instagram and collapsed to shared `"0"`/`"4153"`
  values, causing rapid messages to overwrite/edit each other in the official
  app. Hotfix-deployed earlier; included in the 23:23 full deploy.
- **Instagram session reliability:** bridge-meta `4058bd1` stops reporting
  `connection: disconnected` on graceful shutdown (aborts in-flight event
  posts on process close, no user-disconnect event). Server `0fd303b` +
  `cd79b6e` + `3048b13` add the internal `bridge_accounts.user_disconnected`
  migration (`#[serde(skip)]`, default false), explicit stop/logout marker
  under per-account session locks held across the bridge call, manual start/
  login clearing the marker, Meta auto-resume on unlock even from legacy
  `disconnected` unless user-stopped, transient vs permanent start-error
  classification (`login_required`/`checkpoint_required`/`config_error`/
  OAuth/Graph 4xx permanent; 5xx/429/423/shutdown transient), lazy send
  self-heal (single-flight start, wait connected, retry the same stored
  request/row/client_id at most once, budget `SEND_SELF_HEAL_TIMEOUT_MS`
  default 15000 ms range 100..19000, never overrides explicit stop), and
  thumbnail variant work bounding/eviction. Bridge-meta `9dbfec2` classifies
  Meta start failures with `last_error_code` (`login_required`, `rate_limited`,
  `temporarily_unavailable`, `bridge_error`) on the connection event. Rules-
  engine forward/caption sends do not pass state/user into `CaptionContext`,
  so they skip lazy self-heal (documented follow-up).
- **Instagram voice notes:** bridge-meta `0ff6831` + `cde1b28` treat incoming
  `audio.duration` as milliseconds (prefer `duration_ms`, fall back to
  `duration` accepting numeric/string, clamp to 1 h) instead of seconds, and
  sniff the uploaded container (Ogg/WAV/MP3/MP4/WebM) because Instagram CDNs
  mislabel voice notes as `video/mp4`/`application/octet-stream` (prevents
  server audio-kind rejection). Affected live `duration_ms` row was repaired;
  old fallback placeholder rows cannot be backfilled. Internal bridge behavior,
  not a public API shape change.
- **1280px media previews + camera/ultra-wide:** server `0fd303b`/`cd79b6e`/
  `3048b13` add `GET /api/v1/media/:id/thumbnail?w=128|256|512|1280` (1280 as
  JPEG q85 from the encrypted original, never upscaled, ≤64 MiB / 8192 px
  guards, actual on-disk size check, corrupt/oversize/video fallback to base,
  `.thumb.w<w>` variants encrypted with per-width AAD, single-flight lock with
  eviction/timeout, ETag/auth/view-once rules preserved). Mobile `ce7e15c`
  requests 1280 on Wi-Fi/Ethernet/always and 512 under data saver/metered with
  fallback, fixes camera framing to a 3:4 preview/4:3 sensor box, picks the
  best 4:3 `pictureSize` ≤4096, downscales oversize shots via
  `expo-image-manipulator` (4096, q0.92), adds iOS 0.5×/1× lens chips and a
  system-camera ultra-wide fallback, maps session-inactive send errors to a
  safe reconnect message, and passes `w=` through `mediaUri`/`imageSource`.
  `9154ea4` patches `expo-camera+58.0.15` (`patches/expo-camera+58.0.15.patch`,
  applied by root `patch-package` postinstall) with Android `selectedLens`
  prop, `getAvailableLenses`, `onAvailableLensesChanged`, physical ultra-wide
  selection via Camera2 `intrinsicZoomRatio`/FOV plus logical `minZoomRatio`
  fallback and safe bind fallback; `expo.autolinking.buildFromSource:
  ["expo-camera"]` makes the patched source build apply. Android shows 0.5×/1×
  lens chips too.
- **Google Drive backups:** server `7af7925` remains as documented below; fixes
  `3b1309d`/`249789e` (web copy/privacy/reconnect parity), `fa003a4`/`249789e`
  (mobile locked callback deep link + param clearing + translations), and
  contracts `a37a494` (return_to allowlist docs) are in the 23:23 full deploy;
  `BACKUP_TOKEN_KEY` is in `deploy/.env`. Still blocked on Google OAuth client
  credentials (`drive_not_configured` 503) — see TODO.
- **Deploy 2026-12-24 23:23 CET:** full stack (server `3048b13`, contracts,
  WhatsApp/chat/Meta bridges, web YORD + Drive UI) started 23:23:24 CET
  (backup `/tmp/opencode/ppipac-deploy-20261224-231840/`). Hotfix units
  `ppipac-bridge-meta-hotfix.service` and
  `ppipac-web-hotfix-20261224-18094.service` are inactive and port 18094 is
  closed; stack is active on 18090/18091/18092/18101/18102. Vault unlock and
  live Instagram session verification remain pending (see TODO).

### M3 rework + Google Drive encrypted backups + mobile 0.8.0 / desktop 0.2.0 (`f12f9df`, `3b1309d`, `fa003a4`, `249789e`, 2026-12-24 early morning)

Branch `beta` at `249789e` + docs. Canonical visual spec
[`docs/M3-DESIGN.md`](docs/M3-DESIGN.md) (`53a1326`). Tests: mobile **177 files /
2299 tests** (M3 baseline) + `tsc`, then **2314 tests** after Drive UI; web
**28 files / 317 tests** + build; desktop **186 tests**; server **602 tests
(1 ignored)**.

- **Pure Material Design 3 rework live across all clients:** mobile `a67a4c1`
  (+ root lockfile `859e3da`), web `0e77ba0` + `9cd7ffe`, desktop `106bfbd` +
  `03d7a4b`. One visual system only — fixed M3 baseline palette (no brand
  seed/dynamic color), Roboto vendored on web (Apache-2.0, 4 WOFF2 subsets) /
  system Roboto or sans on mobile and desktop, M3 components + full M3 motion
  tokens, transitions, ripple and state layers, reduced-motion support. Removed
  all appearance modes/palettes/YORD look/wallpapers/avatar shapes/emoji-only
  backgrounds/Gen-Z prompt/appearance galleries; only **Color scheme** remains
  (`System | Light | Dark`, default System, Light fallback).
- **Google Drive encrypted per-user backups:** server `7af7925` — `PPIPACBK`
  archive (gzip + streaming XChaCha20-Poly1305 under user DEK, plaintext header
  with KDF/wrapped DEK, AAD header hash + chunk index; `vault.json` without
  verifier, consistent `messages.db` via `VACUUM INTO`, `whatsapp/creds.enc`,
  `accounts/<id>/credentials.enc`, media optional off; temp 0700/0600 cleaned;
  manual restore documented in `apps/server/src/backup/archive.rs`). Endpoints
  `/api/v1/backup/drive/{status,connect,callback,disconnect,run,backups,settings}`;
  OAuth `drive.file` (plus `openid email`), encrypted refresh token with
  `BACKUP_TOKEN_KEY`; change worker 5 s mtime+digest scan, dirty debounce 60 s /
  max 5 min, skip locked/resume unlock, per-user mutex; Drive folder
  `ppipac-backups`, multipart/resumable upload, retention default 10, retries,
  `reconnect_required`; env `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI` +
  `BACKUP_TOKEN_KEY`; plain-mode `403`, missing config `503 drive_not_configured`.
  Web UI `09c6403` + translations `d928fa6`; mobile UI `55be8cb` + translations
  `2393920`. No backup archives are stored on the server (DB keeps the
  encrypted refresh token, Drive settings and backup metadata; transient temp
  only); each user connects their own Drive (auto on change + manual); restore
  is manual.
- **Deploy 2026-12-24 02:19 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261224-021944/`): server + web live,
  `BACKUP_TOKEN_KEY` added to `deploy/.env` (value not recorded);
  `GOOGLE_CLIENT_ID/SECRET` still missing → Drive UI shows
  `drive_not_configured` until the user creates a Google Cloud OAuth client
  (redirect `https://ppipac.solta.tech/api/v1/backup/drive/callback`, scopes
  `openid email drive.file`).
- **Mobile release 0.8.0:** commit `342c795`, tag `mobile-v0.8.0-beta`, APK
  `ppipac-mobile-0.8.0-beta.apk` 51,632,939 B, SHA-256
  `dbc0a885c840c57de78e3e76a88e3783a72ea7078482a5cd5240300ccd81d58f`
  (arm64-v8a, debug cert `fac61745…`), `latest.json` 0.8.0 / versionCode 59,
  `/dl` verified. OTA runtime 0.8.0 initially
  `894e4cb1-8733-5ed5-a993-f0ece54b6669` (10.99 MB), then republished as
  `40d08070-6970-5840-a486-883b2ee42619` (10.85 MB, created
  2026-12-24T02:01:11Z) with Drive UI copy/deep-link fixes (`fa003a4`,
  `249789e`); 0.7.0 / 0.6.0 OTA untouched. Users on 0.7.0/58 must install APK
  59 manually (Play Protect
  bypass needed due SMS permissions), then Wi-Fi OTA. New APK required for M3
  native config/splash/Kotlin colors.
- **Desktop M3 release 0.2.0:** commit `f12f9df`, tag `desktop-v0.2.0`, GitHub
  release published 2026-12-24T01:40:53Z with 5 platform archives (Linux
  aarch64/x86_64, macOS arm64/x86_64, Windows x86_64) plus `.sha256` sidecars
  (10 assets total; built by `.github/workflows/desktop-release.yml`).
  Tailscale host `jachym-desktop` offline pending
  `ppipac-desktop --self-update`.
- **Backup UI copy/privacy/deep-link fixes:** `3b1309d` accurate Drive
  setup/privacy copy (server keeps encrypted OAuth token + Google email,
  folder and backup metadata; filename, plaintext header and account name are
  visible to Google; `BACKUP_TOKEN_KEY` required, `GOOGLE_REDIRECT_URI`
  optional) and web `invalid_grant` reconnect parity (18 locales); `a37a494`
  contracts `return_to` allowlist docs; `fa003a4` mobile restores locked Drive
  callback deep link and clears one-shot callback params (pending callback
  module + tests + copy); `249789e` updated copy translations across mobile
  and web. Landed after the 02:19 deploy — live web still needs a redeploy;
  mobile shipped in the OTA republish below.
- **Mobile OTA 0.8.0 republished** with the Drive UI copy/deep-link fixes
  (`fa003a4`, `249789e`) as `40d08070-6970-5840-a486-883b2ee42619` (10.85 MB,
  created 2026-12-24T02:01:11Z; public manifest verified), superseding
  `894e4cb1-8733-5ed5-a993-f0ece54b6669`.
- **Audit residuals / follow-ups:** desktop no ripple/focus ring/hover scale/OS
  reduced-motion and typography tracking not applied; web no browser E2E,
  drawer/thread enter-only; unused direct `expo-font` dependency in
  `apps/mobile/package.json`; desktop Drive backup UI not added yet (mobile/web
  only; server endpoints shared). Remaining parity gaps and user actions are in
  [TODO.md](TODO.md).

### Early morning: Instagram call events + 22:56 deploy + OTA check (`8f87923..ef39342`, 2026-12-24)

Branch `beta` at `ef39342` + docs. Tests: bridge-meta 266, server 584
(1 ignored), mobile 2440+, i18n 27.

- **Instagram call event support:** bridge-meta `8f87923`
  (`video_call_event`/audio/call parser, statuses started/ended/missed/
  declined/answered, `call_id`/`is_video`/`is_group` metadata, sanitized warn
  logging unknown item_type keys), server `5d401a4` (store/broadcast kind
  `call` from bridge, preview "Video call started/ended"/"Missed video call",
  notifications only missed/declined, contracts), mobile `6d0644f` +
  translations `ef39342` (CallStatus started/ended + video labels, CallNotice
  icons/colors, snippet/preview/in-app notices from metadata, i18n 19 locales).
- **Deploy 2026-12-23 22:56 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261223T225628Z/`): server + contracts +
  bridge-meta with call events; stack clean MainPID 3186830, pids healthy 200;
  vault locked pending Jáchym's unlock; no leftover hotfix/frozen units.
- **OTA runtime 0.7.0:** public manifest observed at doc time serves
  `9195d2c7-6aee-5094-a37d-8d8641b8c477` (created 2026-12-23T21:49:11Z /
  22:49 CET), superseding `89610273-d564-57cb-ad13-f0c5cffa0f91`. It predates
  mobile call-event commits `6d0644f`/`ef39342`, so call-event UI/i18n is not
  in that bundle yet — republish/re-check manifest needed. Earlier 0.7.0 OTA
  includes Slack/Discord WebView login, IG Stories, seek bar, IG-style Reels
  overlay + flying heart, retry/duplicate UX, persist Reels mode and
  translations; 0.6.0 OTA `0b4343ed` untouched.
- **Push note:** `beta` history rewritten for Push Protection fixture (Discord
  commits `5edec2c`/`f6358d6`); remote `beta` updated.
- **Remaining TODO highlights:** unlock vault + re-add/verify IG; live device
  QA; Discord/Slack WebView live verify; IG `video_call_event` real payload
  verify next call; error row "Sent an attachment" existing won't self-heal;
  saved failed rows without `client_id` non-retryable (server message-id retry
  needed); desktop host offline; Resend mail; YORD logo choice
  (`docs/branding/yord` untracked); release keystore; remaining parity gaps;
  docs/TODO/CLIENT-PARITY may still hold old pre-rewrite hash refs.

### Late evening: send reliability, Stories proxy, Slack/Discord login, Reels scrubber/retry UX + 21:31 deploy (`13a7d81..41b9131`, 2026-12-23)

Branch `beta` at `41b9131` + docs; final OTA republished after `c277c9f`
(follow-up `41b9131` mobile retry guards; public manifest observed `89610273-d564-57cb-ad13-f0c5cffa0f91` from 17:48 at
doc time). New commits add tests (mobile + server/bridge); prior full matrix
counts: mobile 2328, server 575 (1 ignored), bridge-meta 236, whatsapp-bridge
276.

- **Full-stack deploy 21:31 CET** (backup
  `/tmp/opencode/ppipac-deploy-20261223T213100Z/`): server + contracts + 3
  bridges. Send duplicate/reliability fixes (`13a7d81`, `56b6d61`: ACK 120 s,
  no-remote-id expiry `unconfirmed`, retry refuses `remote_id`, media send
  timeout 60 s, `client_id` echo merge, WA bridge `client_id` dedupe + echo
  tagging), Instagram Stories proxy (`a4f1e4d` + bridge-meta `33cceb9`),
  voice upload audio kind fix (`a62beca` + server alias `e5d27b5`), clip pal
  avatar cache/versioned URLs (`8b30d7d`, already in 16:55 deploy),
  bridge-chat Discord 50035 diagnostics (`185395b`), WA HD dual-upload skip
  (`c2e4c9f`) + view-once quote stub fix (`e422a9b`; now clean stack). Health
  OK; vault locked pending user unlock.
- **Mobile since last OTA (all in final OTA):**
  - Slack WebView browser login (`0190fec`, `08d4570`): workspace → web
    login, capture `xoxc` + `d` cookie, SSO hosts, manual fallback, 28 keys.
  - Discord WebView login (`5edec2c`, `f6358d6`): `discord.com/login`,
    hCaptcha hosts, localStorage token capture, manual/captcha/bot fallback,
    23 keys.
  - Instagram Stories tray + viewer (`4e164d5`, `38922e8`): tray in Feed
    header/Reels button, segmented viewer auto-advance/hold/tap/swipe, local
    seen, SWR cache, 16 keys.
  - IG-style Reels overlay redesign + big→small flying heart (`5e683a4`,
    `7ac24ea`): 96dp→28.8dp flight, white tabs/rail, no grey circles.
  - Video scrubber fix normal viewer + Reels (`491db20`, `bd0faa4`,
    `8e7562f`): RNGH event x, live seek, pause/resume, pending-seek guards.
  - Persist Reels/Following mode (`edd5d5b`).
  - Retry/duplicate/unconfirmed UX (`83726f4`, `c277c9f`, `41b9131`): latch,
    in-place retry, dedupe by `client_id`/`remote_id`/`media_group`, unconfirmed
    copy, focus original, retry patch/caption identity guards.
  - 17-locale translations (`5be7520` + earlier `882a5bf` etc.).
- **Known limits / follow-ups:** saved failed rows without `client_id` are not
  retryable (needs server message-id retry/backfill or `remote_id`/
  `has_remote_id` exposure); old duplicate rows with different `remote_id`s
  are not hidden; WA bridge `client_id` dedupe is in-memory only and chat/meta
  bridges ignore `client_id`; IG Stories do not call the IG seen API (local
  seen only); live device QA pending for new flows, Discord hCaptcha/token
  storage and Slack token/cookie; vault unlock + re-add IG; desktop host
  offline 0.1.4; Resend mail; YORD logo variants awaiting choice
  (`docs/branding/yord` untracked); release keystore; PNG assets.

### Evening Reels pager + final OTA republish (`4a20988`, `ce32b05`, `c0ead41`, `882a5bf`, 2026-12-23)

Branch `beta` at `c0ead41` + docs; mobile 2328 tests.

- **Full-screen TikTok/IG-style Reels pager for Experimental Reels mode**
  (`4a20988`, `ce32b05`, `c0ead41`; 2328 mobile tests): full-bleed vertical
  FlatList paging (one reel/page, 60% viewability, active ±1 players/prefetch,
  shared `sharedPlaybackArbiter`/`reelShouldPlay`, cached URI first,
  loop/cover/poster/firstFrame/error); transparent top overlay (back/tabs/
  Filters/mute/TikTok inbox); right rail (avatar, heart+count with flying heart
  targeting measured rail heart, comment only when data, send, save if
  supported, more); bottom author/caption 3-line See more/less (+ CJK width
  weighting); tap pause/double-tap like/long-press actions; no horizontal swipe
  in Reels. Feed mode unchanged; source-agnostic mixed/TikTok posters allowed
  when IG is off (documented). `experimental.mixed.seeMore` i18n translated in
  17 locales (`882a5bf`).
- **Final OTA runtime 0.7.0:** republished after `c0ead41` as
  `89610273-d564-57cb-ad13-f0c5cffa0f91` (10.53 MB bundle, 11.85 MB total;
  includes `4a20988`, `ce32b05`, `c0ead41`, `882a5bf`), superseding
  `202c4c43-bd5a-546f-ae50-f426749ab04c` and
  `56abe4f9-d7c1-5b03-a90c-0afe6937ad19`; 0.6.0 OTA untouched (`0b4343ed`).
- **Server deploy 16:55:** `8b30d7d` (clip pal assistant avatar always current
  + versioned notification avatar URLs; 575 tests / 1 ignored); stale cache
  moved to `/tmp/opencode/ppipac-clippal-avatar-20261223-163241`; stack clean
  under `ppipac-stack.service`; vault locked pending user unlock; clip pal old
  avatar may persist in Android `FACE_CACHE` until app process restart.
- **Android user state:** APK 58 installed (user confirmed 0.7.0/58/runtime
  0.7.0/JS `56abe4f9`, then newer OTA); Play Protect workaround documented (SMS
  permissions trigger block; disable scan or `adb install -r`); update check
  fixed (Caddy no-store for `latest.json`, no-cache for OTA manifests + mobile
  cache-bust `e6a5fed`); avatars on cellular fixed `f251b68`.
- **YORD logo concepts:** 16 SVG + PNG previews + `index.html` under untracked
  `docs/branding/yord/` (awaiting user choice; image-generation credits
  unavailable, SVGs hand-coded).
- **Remaining TODO:** user unlock vault + verify/re-add IG (16:55 deploy
  backup has 1 connected IG row, `credentials_version` 31); desktop host
  offline self-update 0.1.4; Resend mail; PNG assets/branding pending logo
  choice; release keystore; device QA; optional view-once archive setting/UI
  note; remaining parity gaps ([TODO.md](TODO.md)).

### Evening final state: flying heart, avatars, Clip pal avatar, 0.7.0 OTA (`8b30d7d`, `044e36d`, 2026-12-23)

Branch `beta` at `8b30d7d`/`044e36d` + docs. Stack cleanly restarted at 16:55
CET (the 1.5 h hotfix supervisor was removed and normal supervision restored);
Clip pal server fix deployed 16:55:57 CET.

- **WhatsApp HD duplicate media fix (`c2e4c9f`)** deployed and verified
  (whatsapp-bridge 276 tests). Historical duplicate rows remain.
- **Like animation TikTok-style flying heart** for chat + experimental feed
  (`3b57ad3` + `044e36d`; overlay `lib/flying-like.ts` /
  `components/flying-like-overlay.tsx`, 520 ms flight, anchors to measured
  like button/reaction chip, reduced-motion fallback) plus earlier refinement
  `06867ea`/`794f6e3`; feed filters hidden behind Filters button/sheet
  (`ce4231a`).
- **Avatars always load regardless of data-saver policy (`f251b68`)**:
  ChatAvatar/SenderAvatar/directory contact avatars; fixes missing avatars on
  cellular after cache clear. Update manifest cache-bust (`e6a5fed`) and Caddy
  no-cache headers for `latest.json`/OTA manifests (outside repo; backup
  `/tmp/opencode/ppipac-caddy-20261223-134607/`; `solta-web` reloaded; APK
  cache kept 4 h).
- **Clip pal stale notification avatar (`8b30d7d`)**: assistant avatar checked
  before cached avatar + cache refresh; notification avatar URLs
  `?v=<sha256-16hex>`; 575 tests / 1 ignored. Deployed 16:55:57 CET (backup
  `/tmp/opencode/ppipac-deploy-20261223-165155/`), stale cache file moved to
  `/tmp/opencode/ppipac-clippal-avatar-20261223-163241/`, stack clean under
  `ppipac-stack.service`, health OK, vault locked pending user unlock.
- **OTA runtime 0.7.0 at 17:29 (superseded above):** update id
  `56abe4f9-d7c1-5b03-a90c-0afe6937ad19` (10.49 MB bundle, 11.82 MB total;
  includes `a313403`, `4c257db`, `06867ea`, `794f6e3`, `e6a5fed`, `f251b68`,
  `ce4231a`, `3b57ad3`, `044e36d`); 0.6.0 OTA untouched (`0b4343ed`).
- **YORD logo concepts:** 16 SVG + PNG previews + `index.html` under untracked
  `docs/branding/yord/` (awaiting user selection; branding not yet changed;
  image-gen API had no credits so SVGs were hand-coded).
- **User state/actions at 17:30 (superseded above):** APK 58 install was
  blocked by Google Play Protect because 0.7.0 adds SMS permissions
  (`SEND_SMS/READ_SMS/RECEIVE_SMS/READ_PHONE_STATE`); cert/ABI identical.
  Workaround: temporarily disable Play Protect scanning or `adb install -r`, or
  ship a no-SMS build flavor later. The 0.6.28 false "Up to date" was OkHttp
  heuristic cache + missing Caddy Cache-Control (fixed server-side + mobile
  `e6a5fed`).

### Afternoon hotfix + like polish + cache-bust batch (`c2e4c9f`, `06867ea`, `794f6e3`, `e6a5fed`, 2026-12-23)

Branch `beta` after `4500697`. Deployed only whatsapp-bridge for the HD media
fix; mobile changes shipped as OTA `b829c3cc-d563-5aee-a0b9-2614447dcc97`.

- **WhatsApp HD duplicate media fix (`c2e4c9f`).** whatsapp-bridge ignores the
  8 media dual-upload companion types so HD uploads no longer create duplicate
  messages; 276 bridge tests. Deployed 2026-12-23 ~13:18 CET via transient
  `ppipac-bridge-whatsapp-hotfix.service` (only whatsapp-bridge rebuilt/
  restarted; stack supervisor PID frozen with `SIGSTOP` so other children do
  not auto-restart until the next full stack restart). WhatsApp state
  connected, vault stayed unlocked. Existing duplicate DB rows are historical;
  cleanup is optional. **Cleanup before next full deploy:** stop
  `ppipac-bridge-whatsapp-hotfix` and restart the stack normally.
- **Like animation refinement (`06867ea`, nits `794f6e3`).** Bubble pulse,
  chip spring pop, 520 ms burst anchored at bubble bottom by direction/chip
  press, removed row-height timing, burst/haptic gated on accepted toggle,
  sheet `onClosed`, pending-burst cleanup, `LayoutAnimationConfig` keyed
  skip-exiting, dead `reactionBandLayout` removed; stale burst and recycle
  chip ghosts fixed. 174 files / 2287+ tests.
- **Update manifest cache-bust (`e6a5fed`).** Mobile update check adds a unique
  `?t=` query and no-cache headers; fixes false "Up to date" caused by
  `expo/fetch` ignoring the `cache` option + OkHttp heuristic cache. 2299 tests.
- **Caddy `/downloads/*` cache fix (outside repo, watermarked; backup
  `/tmp/opencode/ppipac-caddy-20261223-134607/`).** `/downloads/*` sends
  no-store for `latest.json` and no-cache for OTA manifests (APK keeps 4 h
  cache); `solta-web` reloaded; public + loopback verified. Existing cached
  phone entries need cache clear or heuristic expiry.
- **OTA runtime 0.7.0 `b829c3cc-d563-5aee-a0b9-2614447dcc97` (superseded)**
  (10,456,345 B bundle, 11.79 MB total; includes `a313403`, `4c257db`,
  `06867ea`, `794f6e3`, `e6a5fed`); 0.6.0 OTA untouched. APK 0.7.0 / 58
  unchanged (debug cert). OTA check is WIFI_ONLY (user on 5G needs Wi-Fi for
  OTA JS after installing APK 58).
- **User state/actions:** still on 0.6.28 / 57 until APK 58 is installed
  (clear app cache → Check for updates / `/dl`); IG account empty in DB, vault
  needs unlock, re-add IG after unlock; passkey spinner fixed in APK ≥57/58
  (old ≤49 native patch).

**Honest limits / pending after this batch:** historical duplicate WhatsApp
media rows remain unless cleaned manually; frozen supervisor + hotfix service
need cleanup at next full deploy; Resend mail fix, real release keystore, PNG
icon/splash palette, desktop host offline self-update, device QA and remaining
web/desktop parity gaps (avatars/IG carousel/partial Seen by/sync params etc.)
remain open.

### Final parity, desktop 0.1.4 and IG session persistence batch (`7570c3c..b654ed6`, 2026-12-23)

Branch `beta` at `b654ed6` + docs; 15 commits after the Dec 21–23 stack deploy
docs (`738eb8e`). Per-client status and remaining gaps are in
[CLIENT-PARITY.md](docs/CLIENT-PARITY.md). **Live deploy of `b654ed6` completed
2026-12-23 12:01:33 CET** (backup
`/tmp/opencode/ppipac-deploy-20261223-115737/`): server + contracts + web (web
parity live, `BUILD_ID` `Zdp45oH8QwJPaiPuh8UT3`) + meta bridge (IG session
persistence/CAS/pending session) + other bridges rebuilt/restarted; health 200
on all ports; migrations `last_error_code` + `credentials_version`; internal
credentials routes auth-verified (401 without token, public `/internal` 404);
web root 200, `/i.ps1` 200, `latest.json` 0.7.0. Vault is locked after restart
awaiting Jáchym's PIN unlock; at this noon deploy `bridge_accounts` had 0 rows
(`accounts/` empty in the pre-deploy backup). The later 16:55 deploy backup
shows 1 connected `instagram` row (`credentials_version` 31) + credentials file,
so after unlock verify/re-add/re-login Instagram if the session does not resume
— the new persistence fix keeps the session across restarts after that.

- **Mobile search/avatar smoothness (`a313403`, `4c257db`).** Stale-while-refresh
  New chat results, stable keys/memo rows, `InitialsAvatar` under photo, `?s=`
  avatar variants, stale label gating, variant failure keys and token-keyed
  avatar headers. OTA runtime 0.7.0 at that point was
  `195f7740-4b51-5000-ae9e-85d3962fc0fc` including `a313403` + `4c257db`
  (superseding `d0b7388c-328e-58a7-a76d-064c99e17124` and `247a3299`; later
  superseded by `89610273-d564-57cb-ad13-f0c5cffa0f91`). APK
  remains 0.7.0 / versionCode 58. Passkey spinner root cause: old native APK
  ≤49 had the WebAuthn `FOR_APP` patch needing an impossible Instagram
  `assetlinks`; APK 57/58 removed it, so the user must install APK 58 (5G skips
  auto Wi-Fi update checks; manual Settings → This device → Check for updates
  or `/dl`; if 58 still spins, collect device logs).
- **Web parity (`7570c3c`, `c131c43`, `fcaf88e`).** Mute levels
  (picker/API/hints/sound gating/indicators), unified New chat (directory/start,
  SMS, ppipac), send resilience (`client_id` latch, retry/delete, `send_error`,
  reconcile, `deleted_chat_ids`/WS), poll capability gating + Instagram voting,
  media+caption grouping and thread pairing/per-half retry, mentions
  picker/`@all` + global mentions mode gating, custom emoji palette + quick
  emojis + settings editor, and i18n for 68 keys × 19 locales. Live in the
  12:01 CET deploy (`BUILD_ID` `Zdp45oH8QwJPaiPuh8UT3`).
- **Desktop parity (`bf5c65b`, `e802068`) + release 0.1.4 (`71a0032`).**
  `deleted_chat_ids`/`chat.deleted` cleanup + canonical follow, send
  `client_id`/latch/reconcile + Retry/Delete + `send_error`, mute levels
  (picker/PATCH/legacy `muted`/hints/chime gating/`snoozed_until`/indicators),
  unified New chat (directory/start, `thread_id`, strict E.164, error copy),
  poll gating/caption pairing/per-half retry, mentions picker/`@all` +
  self-mention parity + boundaries, custom emoji palette + settings editor +
  reaction `/react` route fix, prefs startup fetch. Tests: core 153 + app 26 +
  ffi 22. 0.1.4 published: tag `desktop-v0.1.4`, GitHub release with 5 platform
  assets (linux x86_64/aarch64, macOS arm64/x86_64, windows x86_64 + `.sha256`).
  Tailscale host `jachym-desktop` was offline so host update is pending:
  `ppipac-desktop --self-update` when online. Remaining desktop gaps: avatars,
  IG carousel viewer, group partial Seen by, sync params.
- **Instagram session persistence (`e9ae751`, `32f0032`, `0655ecb`, `b654ed6`,
  deployed 12:01:33 CET).** Rotated cookie/session state persisted via new internal
  bridge→server credentials endpoint (`GET`/`PUT`, monotonic
  `credentials_version`, compare-and-swap + vault lock handling), pending 0600
  local file for locked-vault stop flush, `IGT:2` header rebuild, authenticated
  inbox validation, 401 `login_required` vs 403/429/checkpoint/transient retry
  classification with sanitized logs, unlock resume skips permanent errors
  (`last_error_code` migration), manager guard version semantics, checkpoint
  recovery, login validation header sync, and server-managed
  `credentials_version` / `error_type` auth classification (`b654ed6`). Server
  575 tests (1 ignored), bridge-meta 236 tests. After the noon deploy the vault
  is locked and the IG account row was empty (0 rows, already empty pre-deploy);
  the 16:55 deploy backup has 1 connected `instagram` row
  (`credentials_version` 31) + credentials file, so after unlocking the vault
  PIN verify/re-login Instagram once (Fix) if the session does not resume;
  session should then survive restarts.
- **Docs.** TODO/DONE/CLIENT-PARITY updated for parity, 0.1.4, final deploy
  state, OTA `195f7740`, IG re-login requirement, passkey/APK 58 finding and
  remaining items; README refreshed; `docs/API.md` credential endpoint
  paragraph placement fixed; `docs/legal/THIRD-PARTY.md` desktop entries
  bumped to 0.1.4 with desktop lockfile fingerprint.

**Honest limits / pending after this batch:** live deploy is done, but the
vault is locked after restart (user PIN unlock required) and the IG account
must be re-added/re-logged in (Fix) after unlock; passkey spinner needs APK 58
installation (old APK ≤49); desktop host update pending (`jachym-desktop`
offline); desktop avatars/IG carousel/partial Seen by/sync params and web
partial Seen by/sync params/IG carousel remain; mobile-only
feeds/camera/native SMS/inline reply stay mobile-only; Resend mail still 550;
PNG icon/splash assets still old palette; release APK still debug-signed;
device-only QA remains in TODO.md.

### Dec 21–23 batch: mute levels, New chat, Instagram fixes, SMS, YORD default, camera, data saver, experimental feed (`511376d..a2a4670`, 2026-12-23)

108 commits after OTA `96326b8b` / `749e761`; branch `beta` at `a2a4670`.
Per-client status and deferred web/desktop work are in
[CLIENT-PARITY.md](docs/CLIENT-PARITY.md). **No deploy, APK or OTA
publication for this batch is now published: stack deployed 2026-12-23
08:03 CET from HEAD before the docs commits (`a2a4670` + docs; vault locked
awaiting user PIN unlock), APK 0.7.0 / versionCode 58 / runtime 0.7.0 is
`ppipac-mobile-0.7.0-beta.apk` (51,881,331 bytes, SHA-256
`8f2f98e8995f1b147b1a048bd4127f56d7fb579b695142c9a288c5a874c87007`, debug
cert matching prior releases; GitHub release `mobile-v0.7.0-beta`), public
`latest.json` serves 0.7.0 / 58 and `/dl` returns the new APK, and OTA for
runtime 0.7.0 is update `247a3299-c2ee-5091-a087-edd72bc744d2` (~10.45 MB
bundle + ~1.33 MB assets) with 0.6.0 OTA `96326b8b` intact. Devices on 0.6.28
need a manual APK install (old runtime cannot OTA onto 0.7.0).

- **Health watchdog (`0b36efc`).** `scripts/ppipac-watchdog.mjs` plus
  `deploy/systemd/ppipac-watchdog.{service,timer}` checks server, web and
  WhatsApp/chat/Meta bridges every 30 s, alerts by ntfy + mail + ppipac inbox
  DM with 6 h dedup and recovery notice, keeps atomic state/log/lock, and has
  `--dry-run`/`--simulate`/`--test-notify`. Live alert + recovery verified;
  mail delivery fails (Resend 550, `bot.solta.tech` not verified) and the
  watchdog tolerates it. Docs: `docs/DEPLOYMENT.md` §9.
- **License and platform/ops.** Relicensed under FSL-1.1-Apache-2.0 with the
  WhatsApp bridge kept AGPL-3.0-or-later (`06915b3`); adaptive desktop install
  `/i` now supports macOS and a Windows PowerShell `/i.ps1` one-liner
  (`cc7e1d9`); desktop bumped to 0.1.3 (`53396bf`); OTA publisher clears Metro
  cache and validates every exported route before publishing (`511376d`).
- **Per-chat notification levels (`all` / `mentions` / `none`).** Server field,
  expiry, rules async propagation, mention/all gating and muted-chat push
  behaviour (`fc4384e`, `af372d7`); WhatsApp/Meta/chat bridge mute-mode routes
  including Telegram user, Matrix and Instagram, with validated responses and
  unsupported reasons (`8f875bf`, `42f4963`, `404905f`); mobile 3-choice
  `NotificationLevelSheet`, in-app gating, hints, stale-reply handling and all
  19 locales (`a28d4d6`, `ecdfd68`, `b2bc51a`). Web/desktop remain binary mute.
- **Unified New chat.** Server `GET /api/v1/directory/search` and
  `POST /api/v1/chats/direct/start` with identifier validation, budgets and
  source resolution (`f1f66a5`, `cfd0d19`); bridge directory/direct endpoints
  for WhatsApp and Meta (`1dae74e`) and chat bridges Discord, Telegram, Slack,
  Matrix (`ccf322b`, `73a9fc4`, `4f5165b`, `a42b5b5`, `8d496ab`); mobile New
  chat screen searches across sources with SMS row, device contacts and ppipac
  fallback (`97906c2`, `59c34cd`, `2e11448`, `6ef6389`).
- **Instagram backend + mobile.** Native media send/upload/voice, reply/reply
  quote, history/avatar refresh, profile/group composite avatars with cache and
  honest misses (`bbbbfd6`, `1fbcdcb`, `3698be0`, `1867481`, `4968a3a`);
  caption split into linked media + caption rows with retries/races, forward,
  rules, scheduler and retry handling (`d80e116`, `940cd93`); DM poll ingest/vote
  (create unsupported) and numeric expiry (`3698be0`, `d80e116`, `6d02941`).
  Mobile caption grouping (`mediaGroup`), poll capability gating, safe localized
  `send_error` display, JPEG photo conversion and effective caps (`8150098`,
  `3bcf040`, `8431dfa`, `e5e3997`); shared post/reel preview hardening and
  carousel viewer (`c5f258a`, `78a9869`); Instagram feed media like/save
  endpoints (`1659020`).
- **Messaging, polls, mentions and receipts.** `@all` in WhatsApp groups:
  server/contracts/bridge expansion and mention metadata translation
  (`592c441`, `a80629a`), mobile `@all` row and virtualized suggestion list
  (`7281ce1`, `6b4ca14`, `36feb4d`); poll voters kept and named for anonymous
  polls on server/bridge/web/desktop/mobile (`0f52715`, `3f951aa`, `a80629a`).
  WhatsApp groups only mark messages read when everyone read, recover delivered
  on partial read, and mobile shows honest partial "Seen by" readers
  (`377e766`, `f9a8c10`, `859ab01`). View-once unavailable-stub and false-label
  fixes (`dc11418`); duplicate-send prevention, status/retry, saved-row merge,
  failed-delete tombstones and retry mentions (`582d88f`, `557bf2f`, `0deda98`,
  `a0e5c88`); notification-opened chat anchors and navigation stack dedupe
  (`113a0b8`, `115b37e`, `ad857da`); Android inline-reply headless token/
  generation, confirmation only after send result and empty-action removal
  (`d1488eb`, `250e1b2`, `703fec0`); smoother reaction/like animations
  (`3c3e57d`, `599409d`).
- **SMS source.** Server SMS gateway: device registration/revoke, heartbeat,
  outgoing command queue with claim/ack/lease/TTL, inbound ingestion, SMS
  chats, contracts/OpenAPI and text-only capabilities (`0741e85`, `254d3bf`);
  web/desktop know the server-owned text-only SMS source and send text via the
  generic composer (`bd7722b`); mobile native Android SMS module + setup,
  permissions, SIM/default-SIM, history import, new-SMS flow and i18n
  (`94ae948`, `e7e5c0a`, `b2bc51a`). Native change → needs a new APK.
- **YORD default appearance.** Mobile YORD default, legacy `ppipac` migration,
  YORD canvas native splash/icon colors, copy/migration cleanup (`a658591`,
  `e814bfb`, `3603396`); web YORD default + full appearance settings parity,
  boot-flash/contrast/emoji-only fixes (`bb2d34e`, `02db981`); desktop YORD
  appearance, persisted migration and light contrast fixes (`a892e46`,
  `a59a6e8`). PNG raster icon/splash assets still use the old palette.
- **Custom in-app camera.** `expo-camera` photo/video screen, permission states,
  recording abort/duration/cleanup, size limits and metadata validation
  (`c4d5c89`, `28c4780`, `4dcbfe5`). Native change → needs a new APK.
- **Data savings and boot.** Server honours `compact`/`limit` sync params,
  raw_metadata allowlist, sync cursor tie-break, media/avatar size variants,
  Range/ETag/conditional caching, EXIF orientation and range safety
  (`63f47eb`, `d334c83`); mobile trims cached raw_metadata, auto-download/save
  preferences, media cache GC, data-saver policy, parallel auth, lazy locales,
  fewer fonts, DEK prefetch/dispose on timeout and safer i18n unmount
  (`e89f5dd`, `56fc947`, `fe32d5e`, `9ad01d4`, `ee3487a`).
- **Experimental feed P1–P5 and TikTok.** Mobile multi-platform feed model/mix
  algorithm/dock/settings, Instagram + TikTok sources via oEmbed, feed actions
  and gestures, like state/cache integrity/UX, cache + media LRU, save to
  phone, send-to-chat and TikTok chats WebView fallback with navigation policy
  (`c6e3eb2`, `b186f7d`, `ee582ff`, `e6d5956`, `f0ab7f4`, `02e578b`, `b0750db`,
  `a2a4670`, and i18n `927c98b`, `3a59bb4`, `eea7cea`, `8c86b12`); server
  Instagram media like/save (`1659020`) and TikTok oEmbed with URL validation
  and hardening (`cfd0d19`).
- **Custom emoji reaction palette.** Validated `messaging.custom_emoji_palette`
  server preference and web/desktop key registry (`8ea9f9f`, `0c08a9b`);
  mobile palette editor/store/apply and sync/logout hardening (`1d0c4f9`,
  `aebc680`, `4a6f63d`, `057ec4f`).
- **Docs.** TODO/DONE refreshed and new client parity matrix
  (`docs/CLIENT-PARITY.md`) added for this batch; parity research docs marked
  with current status.

**Honest limits / deferred after this batch (web/desktop parity list superseded
by the Dec 23 final parity batch above):** web and desktop did not yet mirror
mobile mute levels, New chat, `@all` picker, Instagram caption grouping,
safe send-error copy, post carousel viewer, custom emoji palette UI or partial
group Seen-by (see CLIENT-PARITY §3); custom camera, notification inline reply,
SMS gateway pairing/import and experimental feed/TikTok are mobile-only by
design; Resend mail is still 550; PNG icon/splash assets are still old
palette; device-only checks remain in TODO.md. Release 0.7.0 is published
(APK `ppipac-mobile-0.7.0-beta.apk` SHA-256
`8f2f98e8995f1b147b1a048bd4127f56d7fb579b695142c9a288c5a874c87007`, OTA
`247a3299-c2ee-5091-a087-edd72bc744d2`, debug signing caveat) and the stack
was redeployed 08:03 CET with the vault locked awaiting PIN unlock.

### OTA `96326b8b` + manifest deep-link fix `749e761` (JS-only, 2026-12-21 ~07:42)

- **Symptom:** Jáchym's device Diagnostics → "Last app error":
  `Cannot make a deep link into a standalone app with no custom scheme defined`.
- **Root cause:** the OTA manifest `extra.expoClient` written by
  `apps/mobile/scripts/publish-ota.mjs` had only
  `{name, slug, version, sdkVersion}`. On OTA-launched bundles
  `expo-constants` returns that manifest's `extra.expoClient` as
  `Constants.expoConfig`, so `expo-linking`'s `resolveScheme` throws (the
  embedding/build config `apps/mobile/app.json:5` already had
  `"scheme": "ppipac"` and the AndroidManifest intent filter already existed).
  Consumers: `expo-router` `link/linking.js` `createURL('/')` (try/catch) and
  `Unmatched.js` (unguarded), `expo-share-intent` `getScheme`. Recorded by
  `apps/mobile/lib/crash-report.ts` `installCrashHandler` via
  `ErrorUtils.setGlobalHandler` → kv `ppipac.lastCrash.v1` → shown in
  `components/settings/device-section.tsx`.
- **Fix `749e761`** (`fix(ota): carry scheme and android/ios ids in OTA manifest expoClient`):
  `publish-ota.mjs` now loads the resolved public Expo config via
  `npx expo config --type public --json`; new
  `apps/mobile/scripts/ota-manifest.mjs` with whitelisted `buildExpoClient` +
  `validateExpoClient` (throws if scheme / android.package /
  ios.bundleIdentifier mismatch app config); emitted `extra.expoClient`: name,
  slug, version, sdkVersion, runtimeVersion, scheme, orientation, platforms,
  android {package, versionCode, permissions, blockedPermissions,
  predictiveBackGestureEnabled}, ios {bundleIdentifier, supportsTablet,
  infoPlist}; deliberately excludes `hostUri`, `googleServicesFile`, full
  `extra`/`eas`, `plugins`, secrets. Tests
  `apps/mobile/lib/ota-manifest.test.ts` (11 tests). No native rebuild / no
  version bump.
- **Independent audit findings:** required fields were `scheme` (missing,
  highest risk), `android.package`/`ios.bundleIdentifier` (missing),
  `runtimeVersion` (missing, used by device diagnostics
  `device-section.tsx:155-156`); `hostUri` must stay absent; `expo-updates`
  reads top-level manifest keys (unchanged shape).
- **New OTA runtime 0.6.0:** id `96326b8b-0ab8-5cd7-affe-3037bcadebdb`,
  createdAt `2026-12-21T06:42:02.389Z` (published from clean worktree at
  `749e761`; supersedes `190bb6f6…`), launch
  `_expo/static/js/android/index-11e6de1b7f74b06dace49e93a5d42846.hbc`
  (9,471,785 B), 49 assets / 50 entries, 51 files / 11.39 MB; all modes 664;
  hashes 50/50 local; verified live manifest `extra.expoClient.scheme ==
  "ppipac"`, `runtimeVersion "0.6.0"`, `android.package` /
  `ios.bundleIdentifier` `dev.ppipac.mobile`, forbidden-key grep none;
  `/api/v1/updates/manifest` (local+public 200 multipart) serves the new id +
  scheme + runtime + ids; `latest.json` unchanged (0.6.28/57, sha256
  `68dc8264…`); services not restarted (active since 23:23:32); backups
  `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261221-073110.json` +
  `/tmp/opencode/ota-0.6.0-android-pre-deploy-20261221-073110/`.
- **Pending:** device check — accept OTA `96326b8b`, restart, confirm
  Diagnostics no longer logs the deep-link error.

### OTA `190bb6f6` (JS-only, 2026-12-20 ~23:58)

- Final OTA published from `6d7add4` on top of OTA `c82840a2`, superseding it
  and shipping `55654d4` French translations (all 18 non-English mobile locales
  now translated and deployed): runtime `0.6.0` (expoClient version `0.6.28`),
  id `190bb6f6-edf5-568d-af07-4a9aa6c84e9e`, createdAt
  `2026-12-20T22:58:56.793Z`, launch asset
  `_expo/static/js/android/index-a3323d3cb7dc639c9416894855896a7b.hbc`
  (9,450,441 B), 49 assets, 11.37 MB, 51 files. Backup manifest
  `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-235746.json`
  (+ assets backup); `latest.json` unchanged (0.6.28 / versionCode 57, sha256
  `68dc8264…a5fe5`); services not restarted (`ppipac-stack.service` active
  since 23:23:32 CET); verified local + public HTTP 200 and hashes 50/50;
  updates endpoint serves the new id; on-disk manifest readback matches id
  `190bb6f6…` and launch `index-a3323d…hbc`.
- Full test matrix after `fr`: server 420 passed/1 ignored, mobile 131
  files/1739 tests, bridge-meta 149, bridge-chat 125, whatsapp-bridge 212,
  contracts build + tsc, web tsc, locales 19×2029 keys parity, smoke 200/401.
- Includes `c82840a2` content (mobile inline Instagram reel playback + Reels
  entry `8de97b9`, follow-up `57d0c02`, `reels.*` translations `02689a6`) plus
  `55654d4` finished French translations (2022 keys, 75 equal to English).
  No APK/native change; real-device checks (reel inline playback/Reels entry,
  live WhatsApp call event/notification, OTA pickup) remain pending.

### OTA `c82840a2` (JS-only, 2026-12-20 ~23:42) — superseded by `190bb6f6`

- Published on top of OTA `12be2921` for runtime `0.6.0` (expoClient
  version `0.6.28`): id `c82840a2-2ed2-5d99-afc3-6a6ca03720c2`, createdAt
  `2026-12-20T22:42:15.050Z`, launch asset
  `_expo/static/js/android/index-08cdea64e8503940da9aa7cf03e9ad7e.hbc`
  (9,346,256 B), 49 assets, 51 files, 11.25 MB; backup manifest
  `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-234127.json`
  (contains id `12be2921-30ec-5ba3-ab88-a9b96eb298b3`).
- `latest.json` untouched (0.6.28 / versionCode 57); `ppipac-stack.service`
  not restarted (still active since 23:23:32 CET); manifest and all assets on
  disk verified. Includes mobile inline Instagram reel playback + Reels entry
  (`8de97b9`), follow-up `57d0c02`, and `reels.*` translations (`02689a6`,
  18 locales including `fr`). No APK/native change; device OTA pickup pending.
  Finished French translations (`55654d4`, 2022 keys, 75 equal to English)
  were merged after this OTA (23:54 CET) and shipped in final OTA `190bb6f6`.

### Deploy `e6e6db4` + OTA `12be2921` (2026-12-20 ~23:23)

Released from clean worktree commit `e6e6db4` (Jáchym asked to release the
current batch without the in-progress reels mobile work). Deployed and
OTA-published 2026-12-20 ~23:23:

- Rebuilt & installed: server binary sha256 `a50d9946…97ea6`, contracts
  `index.js` `0173aae6…545`, bridge-meta `server.js` `f5386f30…8191e`,
  bridge-chat `4380ccff…57d6`, whatsapp-bridge `670ee9de…231a`, web BUILD_ID
  `70037d28…6e4` (`next build --webpack`), client-core rebuilt.
- DB backup `/tmp/opencode/server.db.pre-deploy-20261220-232313.bak` (+ a
  consistent copy, integrity ok 1857 pages); `ppipac-stack.service` restarted
  23:23:32 CET active; `/api/v1/health` ok (0.4.27); web/bridge/chat/meta
  health 200; logs clean; new route
  `/api/v1/accounts/x/instagram/media?url=` → 401 unauth (exists); schema
  `media.voice_note` + `messages.client_id` present in clippal & jachymsolta
  (ockotajny migrates on next unlock).
- OTA runtime 0.6.0 published on top of `1ec16399`: id
  `12be2921-30ec-5ba3-ab88-a9b96eb298b3`, createdAt
  `2026-12-20T22:24:29.479Z`, launch
  `_expo/static/js/android/index-489d33c28ef353517e19d728732f47c9.hbc`
  (9,338,971 B), 49 assets, 11.26 MB, 51 files; backup manifest
  `/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-232356.json`;
  `latest.json` untouched (0.6.28/57); verified local/public HTTP 200.
- Includes delta translation of 7 `call.*` keys into 18 locales
  (`e6e6db4`), mobile WhatsApp calls (`4073b37`), and the reels backend
  (`be1f662`, `7a0a236`).
- Vault locked after restart until Jáchym unlocks (PIN) and accepts OTA.

**Deployed later in OTA `c82840a2` (2026-12-20 ~23:42), still in final OTA `190bb6f6` (2026-12-20 ~23:58):** `8de97b9` mobile
inline Instagram reel playback in chat + Reels entry from the home action
stack (30 files, 131 files/1739 tests), follow-up `57d0c02`, and `reels.*`
translations `02689a6` (15 keys × 18 locales). Remaining: real-device checks
(inline reel playback/Reels entry, live WhatsApp call event/notification, OTA
pickup), full `baileys-voip` protocol calls awaiting Jáchym's decision, and no
written independent review record for the reels follow-ups. `fr` translations
`55654d4` landed after `c82840a2` and shipped in OTA `190bb6f6`.

### Post-0.6.28 fixes batch (2026-12-20)

Deployed and OTA-published 2026-12-20 ~18:49–18:54 at `d065b6a` (server binary
sha256 `da1847a9…61ae`, contracts/client-core, web, WhatsApp bridge,
bridge-chat, bridge-meta dist rebuilt; DB backup
`/tmp/opencode/server.db.pre-deploy-20261220-184959.bak`; health ok; migrations
`media.voice_note` + `messages.client_id` applied on unlock; vault locked until
Jáchym unlocks). OTA runtime 0.6.0 published on top of `eaa493e0`: id
`1ec16399-765e-5c54-aff2-590ddca4e125`, createdAt
`2026-12-20T17:54:38.450Z`, launch
`_expo/static/js/android/index-960feec431a9b1eea989e80ead158148.hbc`
(8,024,187 B), 49 assets, 9.93 MB; backup manifest
`/tmp/opencode/ota-0.6.0-manifest-pre-deploy-20261220-185324.json`; `latest.json`
unchanged (0.6.28/57). The full request checklist with statuses lives in
[TODO.md](TODO.md#post-0628--jáchyms-requests-checklist-2026-12-20).

**Status of later commits `f7d9ac3`…`02689a6`:** translations, send fixes,
calls backend/mobile, and reels backend deployed 2026-12-20 ~23:23 at
`e6e6db4` (server/bridges/web, OTA `12be2921`); reels mobile (`8de97b9`,
`57d0c02`) and `reels.*` translations (`02689a6`) deployed via JS-only OTA
`c82840a2` (2026-12-20 ~23:42) without restarting services. Finished French
translations `55654d4` (2026-12-20 23:54 CET) landed after OTA `c82840a2`, so
all 18 non-English locales are translated in the repo but `fr` needs the next
OTA. Pending: real-device verification, the next OTA for `fr`, full
`baileys-voip` calls decision, and a recorded independent review of the reels
follow-ups.

- **Instagram login timeout fixed.** Mobile uses 60 s timeouts for
  createAccount/startAccountLogin/verifyAccountLogin/accountAction(start),
  an honest `accounts.stillConnecting` state and a refetch on timeout
  (`7d394f2`). Bridge-meta `start()` returns after connect and runs
  `initialSync` in the background with guards, `INSTAGRAM_REQUEST_TIMEOUT_MS`
  defaults to 15 s, and events serialize with concurrency 1, 425 retry and
  409 body logging (`553783b`; bridge-meta 132, bridge-chat 123 tests). Server
  detaches IG login start, uses `BRIDGE_START_TIMEOUT=60s` and
  `BRIDGE_LOGIN_TIMEOUT=30s`, and makes `upsert_chat` race-safe with
  idempotent `insert_message` (`c87090e`; cargo test 407 passed, 1 ignored,
  clippy no new lints). Live diagnosis: Jáchym's IG account (`bfa5cd65…`,
  Jáchym Šolta) is connected with 60 chats and 542 messages; the timeout was
  the server's 10 s bridge start vs 14–17 s IG sync.
- **Clip pal avatar matches clipspace-web.** `brand/assistant/clip-pal.png`
  and `apps/mobile/assets/clip-pal.png` (512×512; `6ab091f`), OTA republished
  id `eaa493e0-e637-5f27-a33c-818601cfc0e1`; server-served avatar updates on
  next restart.
- **Attach sheet cleanup.** Removed the „Paste photo from clipboard" and
  „Voice note" tiles; the composer-bar mic and native/Gboard paste stay, dead
  clipboard code removed (`708494b`).
- **Send later on empty composer.** The clock tile is enabled and an empty
  draft shows inline `composer.nothingToSchedule` in all 19 locales
  (`0919502`).
- **Gen Z locale.** `nav.conversations` is „DMs 💬" and emoji were added to
  ~300 values across mobile and web (`329a3c5`).
- **Quick PIN 4 digits.** `QUICK_PIN_MIN_LENGTH = 4`, `wrapDekForPin` allows
  4–12, vault PIN stays 6; docs updated (`3925c10`).
- **Settings search.** Indexes 88 section-row entries translated, adds
  synonyms and priority ordering, and fixes the „language" no-match
  (`404631c`, `f753d5c`).
- **i18n sweep.** Localized auth/onboarding/accounts/connections/update-gate
  (~228 new keys across 19 mobile locales, English placeholders for non-en)
  (`ef95be1`, `31ede01`); settings index/sections/rows and components
  (~228 keys) with cold-start locale flash fixed via sync `kv.getItemSync`
  (`dc90444`); chat/composer/media/sheets (~354 keys) (`dad669e`); rules,
  details, search and error copy (+824 keys, all 19 locales English
  placeholders; mobile 1652 tests) (`c97fc11`).
- **All 18 non-English mobile locales translated.** Replaced ~1600–1660
  English-placeholder keys per locale with real translations; 2007 keys per
  locale and parity tests passing. Commits: `f7d9ac3` ru, `882420b` sk,
  `e41aa62` pl, `320f698` uk, `ddb9a04` de, `5393e22` cs, `29c9466` es,
  `ab89a6a` tr, `9bfc5a9` pt, `75ddc02` it, `5579be5` nl, `1392466` ja,
  `e2a872a` vi, `7c75f43` ko, `ee93623` zh, `e21cc0c` id, `7ef8952` genz,
  `55654d4` fr (2022 keys, 75 equal to English). `fr` landed after OTA
  `c82840a2` and shipped in final OTA `190bb6f6`; all 18 locales are
  translated and deployed. The delta translations (`call.*` in
  `e6e6db4`, `reels.*` in `02689a6`) cover all 18 locales including `fr`.
- **Voice recording controls and voice notes.** Trash/pause-play/stop icons
  replace words, real pause via `recorder.pause()`, timer freeze, and
  `voice_note=true` on recording uploads including staged uploads
  (`composer.pauseRecording`/`composer.resumeRecording`; mobile 1660 tests)
  (`1cb3678`). The `voice_note` flag is carried end-to-end: contracts
  `MediaRef.voice_note`, server DB column + migration, upload parse,
  send/forward/scheduler/local fan-out, `kind:"voice"` + `voice_note:true` +
  `duration_ms`; WhatsApp PTT, bridge-chat voice, bridge-meta
  `broadcastVoice` (`ff8cd9c`; server 409, WA 211, bridge-chat 125, bridge-meta
  136 tests).
- **Experimental Instagram hardening.** Capabilities guard, gate passes a
  connected IG account, empty-page hop cap and repeated-cursor stop, local
  error boundary, kind-aware reels error copy; verified independently; mobile
  1667 tests (`48d403a`).
- **Idempotent sends, cache and entrance polish.** `client_id` contracts /
  server / DB / echo, optimistic reconcile by `client_id`, stable row key,
  Reanimated send animation and typing-bar ghost fix (mobile 1683, server 410)
  (`8db7700`). Review follow-ups shipped: `4699d8b` atomic `client_id` claim +
  failed-row retry (server 416→420 tests, clippy 0 new), `2f62763` reconcile
  row preservation on page refetch, `7c9c8c8` send entrance only for local
  sends.
- **WhatsApp calls backend.** Bridge call events become one `kind:"call"`
  message per call (missed/declined/answered, video flag, dedupe by `call_id`,
  unknown caller chat upsert, locked-vault replay silent, call notification
  copy; server 419 tests, WA bridge 212 tests) (`7157e90`). Mobile Call button
  (`4073b37`) + call message rows + 7 `call.*` keys translated in `e6e6db4`
  deployed 2026-12-20 ~23:23.
- **Instagram reels.** Bridge-meta `GET /accounts/:id/instagram/media?shortcode=`
  resolves shortcode→pk (149 tests, `be1f662`); server
  `GET /api/v1/accounts/{id}/instagram/media?url=` plus contract wrapper
  (420 tests, clippy 0 new, `7a0a236`), deployed in `e6e6db4`. Mobile inline
  reel playback in chat (`LinkPreviewCard` + `expo-video`, `8de97b9`) and
  Reels entry from the home action menu, follow-up `57d0c02`, and 15
  `reels.*` keys translated in 18 locales (`02689a6`) deployed via OTA
  `c82840a2`. No written independent review recorded; real-device check
  pending.
- **Contact and full chat-history search.** Server metadata search by phone,
  username, nickname, name plus nickname and `sender_name` match;
  `SearchResponse.chats` hits; mobile `lib/contact-search.ts` wired into inbox
  filter and share picker, global search chat hits, in-chat debounced server
  search merged with local; server 412 passed, mobile 1697, clippy 0 new
  (`d065b6a`).
- **Post-deploy gaps.** Reels mobile (`8de97b9`, `57d0c02`) and `reels.*`
  translations (`02689a6`) are deployed in OTA `c82840a2`, but real-device
  checks (inline reel playback/Reels entry, live WhatsApp call event and
  notification, OTA pickup) are still pending. All 18 non-English locales are
  translated (`55654d4` fr added after OTA `c82840a2`), but `fr` needs the next
  OTA. Full WhatsApp protocol calls (`baileys-voip`) were not shipped and
  await Jáchym's decision. iOS/TestFlight stays blocked (no macOS/signing
  pipeline) and desktop crate tests are skipped for disk space.

### 0.6.28: emoji gallery, link previews, poll persistence, Instagram feed/reels, media tab, notification previews, update fallback, unlimited users, Gboard paste, private replies, typing, local photos, clip pal, APK 57 (2026-12-20)

Mobile **125 files / 1644 tests** and `tsc --noEmit` clean; web **20 files / 223 tests** and typecheck clean; client-core **36**; scripts **31**; bot scripts **61**; WhatsApp bridge **210**, Meta bridge **116**, chat bridge **119**; contracts build/typecheck; i18n **19 locales** parity (mobile 365 / web 359). Server **403 passed / 1 ignored** (`cargo test -p ppipac-server`, ignored `push::tests::sends_a_real_notification`), `cargo fmt` clean, clippy 177 pre-existing baseline lints (0 new in batch code). On `beta` at release commit `6ad7462` (`release(mobile): 0.6.28 (versionCode 57)`). `runtimeVersion` stays `0.6.0` (JS-compatible with existing APKs); `versionCode` is **57**. APK `ppipac-mobile-0.6.28-beta.apk`: **43,080,892 bytes (41.09 MB)**, sha256 `8bc37d30eef37b94c24f35ce6c968bda97ec4beb159e2d4b69fee9b08c83658d`, signer SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`, package `dev.ppipac.mobile`, versionName 0.6.28, versionCode 57, arm64-v8a only. GitHub release `mobile-v0.6.28-beta` targets `6ad7462`. OTA runtime `0.6.0`: update id `423490c0-7c60-5aac-acb8-1c0930d44379`, createdAt `2026-12-20T01:29:47.732Z`, launch asset `_expo/static/js/android/index-425dcc8ff7036e091bc69a4956346546.hbc` (7,857,872 bytes), 49 assets / 50 entries, total ~9.87 MB, published to `~/web/site/downloads/ota/0.6.0/android/` (backup `/tmp/opencode/ota-0.6.0-android-backup/`); manifest, launch asset and web homepage all answer 200 publicly.

- **Emoji gallery.** Searchable 930-entry catalog in 11 groups with the 69-entry Gen Z section first, jumbo emoji tiers and a single-emoji pop, Gen Z meme stickers, reply-quote tint, reaction gallery with VS16 tolerance, and Messenger restricted reactions.
- **Link previews.** Server-side SSRF-safe fetch with proxied images, charset/encoding handling, bounded timeouts and caching.
- **Polls that survive restarts.** Local `.run/polls-<user>.json` sidecar with an AES-256-GCM v2 envelope, HKDF key and legacy migration; complete-vs-partial merge guards, per-poll locks, view-once/alias merge fixes and poll history anchors.
- **Instagram feed and reels.** Login WebView crash fix, back pill and honest passkey copy; experimental feed/reels API and UI via the Meta bridge with cursor/duplicate-page fixes and personal-session gating.
- **Chat media tab.** Chat info lists photos/videos/files with kind filters, pagination and link extraction, never showing view-once text; snapshot cache plus cursor-before-scan optimization.
- **Beeper-style notification previews.** Circular avatar with source badge, unread pill, sender rows, media previews, poll "sent a poll" copy, and view-once content never shown; notification media tokens expire after 1h and recheck deleted/hidden state.
- **In-app update fallback.** An OTA failure falls back to `latest.json` then an APK download with progress, mandatory SHA-256 verification, `Intent.ACTION_VIEW` through FileProvider, and cleanup on cancel.
- **Share-intent and input fixes.** Share routing waits through login/unlock/offline/setup so the payload survives; Android keyboard-avoidance loop fixed; AuthRedirect race fixed.
- **Unlimited users.** `max_users = 0` is the default (no hard cap), with setup/owner API and web flow and a migration that preserves rows; the live DB is set to 0.
- **Photo picker send button.** The send action is pinned at the top in both the MediaPicker header and the fullscreen picker header pill.
- **Gboard image paste.** Native `ImagePasteEditText` / `ImagePastePackage` config plugin handles `commitContent` and the paste menu, copies into cache up to 16 MiB, dedupes by SHA-256, and never reads the clipboard without an explicit paste.
- **Reply privately.** `POST /chats/direct/from-message` turns a group sender into an existing/created DM with LID/PN aliases and idempotency; capability `private_reply` is WhatsApp-only; mobile action adds a draft quote prefix and no cross-chat `reply_to`.
- **Typing indicator.** Local ppipac DM typing presence (`/internal/agent/typing` for clip pal), header typing for direct chats including local rooms, `chat.typing` in 19 locales; WhatsApp/Telegram/Discord/Matrix typing already wired.
- **Local room photos and media.** 1:1 local rooms accept photos/media with fan-out copying attachments into recipient vaults (fresh ids, kinds/captions/thumbnails, plain `clippal`), a locked-vault queue with a 32 MiB per-user byte budget and `[attachment]` degradation, view-once/ephemeral flags reset on copy; the lobby stays text-only.
- **Clip pal.** `opencode` PATH fix with fallback (`~/.opencode/bin/opencode`), honest persona prompt and strong Czech Gen Z tone, classifier routing (complaints → chat, explicit coding tasks → coder), vision-capable model chain for photo attachments with honest fallback, typing hook, new brass paperclip mascot avatar, env docs (`CLIP_PAL_OPENCODE_BIN`, `CLIP_PAL_VISION*`).
- **New locales.** sk, nl, tr, ja, ko, zh, id, vi plus `genz` Gen Z slang, all parity-tested.
- **Privacy and merge hardening.** View-once excluded from search/FTS (stale FTS rows removed), LID merge unions viewed/revealed, poll merge locking, media cache invalidation, private-reply account scoping/self-check/conflict retry/title fallback, local media queue bounds, flush requeue, orphan media cleanup, and agent typing with no side-effect chat creation plus a rate limit.
- **Deploy.** Server `cargo build --release`, contracts, client-core, web, whatsapp-bridge, bridge-chat and bridge-meta all built; systemd unit `~/.config/systemd/user/ppipac-stack.service` synced (watermark + `CLIP_PAL_OPENCODE_BIN=%h/.opencode/bin/opencode`), daemon-reload + restart; stack active, `/api/v1/health` `{"status":"ok","version":"0.4.27"}`, `/api/v1/instance` `max_users:0, user_count:3, registration_open:true, setup_complete:true` (DB backup `/tmp/opencode/server.db.pre-0.6.28.bak`), assistant avatar cache cleared.

Honest limits:

- **The new native and UI flows need a phone.** Gboard paste, picker top bar, notification previews, Instagram login, typing and local photos on device, and view-once playback/share cleanup are unit- and server-tested only.
- **WhatsApp LID-only DM sends may fail.** Private reply prefers the PN; documented as a limitation.
- **Local rooms are still narrow.** Albums/multiple attachments and voice/stickers are unsupported, and local view-once is unsupported.
- **Other bridges lack private reply.** Telegram/Discord/Slack/Matrix/Instagram need provider "open DM" APIs before enabling `private_reply`.
- **Clippy and desktop.** 177 clippy lints are a pre-existing baseline; desktop-app crate tests were skipped (disk).

### 0.6.27: feedback e-mail, seen-by on real read, view-once, share search, viewer swipe, poll votes, APK 56 (2026-12-19)

Mobile **1407 across 109 files**, `tsc --noEmit` clean, web **214 across 20** (typecheck clean), client-core **35 across 4**, server **336 passed + 1 ignored**, chat bridge **119 across 10**, Meta bridge **93 across 8**, WhatsApp bridge **189 across 19**, scripts `node --test` **31** on `beta` at the release commit `909ce80`. `runtimeVersion` stays `0.6.0`; `versionCode` is `56` because `MessageNotificationService.kt` changed (native). The runtime 0.6.0 OTA manifest is `615a0cfc-715e-53d1-a166-617edc73c06a` (49 files = 1 bundle + 48 assets, `expoClient.version` 0.6.27; all 49 verified locally and over HTTPS; manifest 200 with `content-encoding: gzip`; old 0.5.0/0.4.20 manifests still 200). APK 56: 42,519,543 bytes, sha256 `89b686c49a8ffc37bfaabdeed97d9b38500b26bc88a46355c1e00528bb64abb4`, signer SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.

- **Feedback by e-mail.** Settings has a Feedback section that opens the phone's mail app addressed to the author with device/build context (`5e8a2ab`).
- **Haptics label.** The haptics toggle group in Settings is labelled "Haptics" instead of "Feedback" (`5e8a2ab`).
- **Seen-by only on a real read.** The reader list appears only after an actual read receipt, not on delivery (`b2dbde1`).
- **View-once photos end to end.** Sending, opening once, "Already viewed" placeholder, server routes and the bridge flow are fixed (`639aa19`).
- **Share-screen search.** A search field filters conversations in the Android share screen (`4217b19`).
- **Chat viewer swipe.** Swipe between photos and videos in the chat viewer without closing it (`3581c3e`).
- **Poll votes and notifications.** WhatsApp poll ballots hash with the full option digest so real tallies merge correctly, and the Kotlin notification says "sent a poll" (`f779eae`). Native change → install APK 56.
- **Release.** Preflight confirmed 0.6.27 / 56 free; GitHub release `mobile-v0.6.27-beta` published with APK + `.sha256`, `latest.json` (0.6.27 / 56 / required false) verified 200 public, and `main` fast-forwarded to `beta`. Server/bridge deploy was already done before this batch; nothing was restarted.

Honest limits:

- **The new UI flows need a device.** Feedback mailto, seen-by timing, view-once end to end, share search, viewer swipe and the "sent a poll" notification are unit- and server-tested only; nobody has run them on a phone yet.
- **The old 0.6.0 manifest is replaced.** There is no separate 0.6.26 manifest; the 0.6.0 runtime manifest now serves 0.6.27, while 0.5.0, 0.4.20 and 0.7.0 manifests still answer 200.

### Beta batch: settings search, clip pal coder, Gen Z mode/voice, reaction gallery, send animation, Instagram avatars (2026-12-18)

Full matrix on `beta` at `40549f7`: mobile **1359 across 105 files**, `tsc --noEmit` clean; web **214 across 20**, typecheck clean; client-core **35 across 4**; server **331 passed + 1 ignored** (including 8 `prefs` tests, one for `messaging.gen_z_mode`); chat bridge **118 across 10**; Meta bridge **93 across 8**; WhatsApp bridge **182 across 19**; scripts `node --test` **31** (`clip-pal-coder`, `clip-pal-model`, `clip-pal-genz`). All green.

- **Settings search.** Search field filters the Settings sections and highlights matches (`apps/mobile/lib/settings-search.ts`, `app/(app)/settings.tsx`, `383d10c`).
- **Clip pal coder.** A non-greeting, non-question clip pal DM runs one `opencode run` job in this repo on `beta`, commits/pushes, and replies with the summary and hash (`scripts/clip-pal-agent.mjs`, `scripts/clip-pal-coder.mjs`, `scripts/lib/clip-pal-coder.mjs`, `8ecb71c`).
- **Gen Z mode.** First-login prompt plus a Settings toggle (`components/gen-z-prompt.tsx`, `lib/gen-z-mode.ts`, `lib/gen-z.ts`, `lib/emoji-palette.ts`, `87a5cb2`).
- **Reaction gallery.** Emoji gallery for adding reactions, wired to the Gen Z emoji palette when Gen Z mode is on (`components/reaction-gallery.tsx`, `components/message-actions-sheet.tsx`, `lib/reaction-emoji.ts`, `b00a142`, `03a6260`).
- **Smooth send animation.** New outgoing bubbles animate in and the composer/row layout settles without a jump (`lib/message-entrance.ts`, `components/message-row.tsx`, `components/composer.tsx`, `0e196f6`).
- **Gen Z clip pal voice.** Gen Z toggle syncs `messaging.gen_z_mode` to preferences; clip pal appends the Gen Z tone block to chat prompts and coder summaries, leaving facts/paths/hashes/errors exact (`lib/gen-z.ts`, `apps/server/src/prefs.rs`, `scripts/lib/clip-pal-prompt.mjs`, `f8ad497`).
- **Instagram avatars.** Meta bridge fetches profile pictures, stores them via the server (`messages.sender_avatar` migration), and mobile renders them in chat list, header and sender rows and in the signed notification avatar (`services/bridge-meta`, `apps/server`, `apps/mobile/lib/avatars.ts`, `40549f7`).
- **Deploy runner.** `deploy/run.sh` now builds and launches the release server (`target/release/ppipac-server`), matching `deploy/systemd/ppipac-stack.sh`; before this it built the debug binary while the systemd stack expected release (`e60e6cc`).

Release status in this batch: no version bump, APK or OTA was published with the batch commit itself; it shipped together with 0.6.27 above (`909ce80`). Server (`messages.sender_avatar` migration) and Meta bridge changes needed a rebuild/restart, and restarting the server locks the vault until the phone unlocks it.

Device verification still open: Instagram avatars after restart and unlock; reaction gallery; Gen Z mode prompt, toggle, palette and clip pal voice; smooth send animation; settings search; first real clip pal coder job from a phone DM.

### 0.6.24: shared text into a chat, honest poll tally copy, live-verified Instagram reactions, APK 53 (2026-12-18)

Mobile **1308 across 96 files**, `tsc --noEmit` clean, server **329 passed + 1 ignored**, chat bridge **118 across 10**, Meta bridge **89 across 8**, WhatsApp bridge **182 across 19** on `beta` at the release commit. `runtimeVersion` stays `0.6.0`; `versionCode` is `53` because the Kotlin `share-intent` module is new (native). The runtime 0.6.0 OTA manifest is `4b4f511f-8841-5e4d-aed9-b997a7c63b36` (49 files, `expoClient.version` 0.6.24; all 49 verified locally and over HTTPS). APK 53: 42,448,287 bytes, sha256 `1faf3fdab6d6738a940e755f16fbc840c84f95d6c8499cba44cd234e53b6f3b5`, signer SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.

- **Share text straight into a chat.** New native `modules/share-intent` (`ShareIntentModule.kt`, `ShareIntentPackage.kt`) captures the original `ACTION_SEND` / `ACTION_SEND_MULTIPLE` intent (text along with files, before `expo-sharing` rewrites it) and the share screen picks a conversation and sends it (`60620d3`). Native module change → install APK 53.
- **Honest poll tally copy.** An unknown tally now says "No votes seen on this device" instead of "Votes hidden"; only an anonymous poll with a known tally says "voter names hidden" (`3a07557`).
- **Instagram reactions use the live-verified wire format.** The Meta bridge sends `reaction_type: like` with `reaction_status: created/deleted`, `item_type: reaction`, `node_type: item` and the standard send fields, and emits deltas when reactions change on an already-seen item; add, read-back and remove were live-verified in the self thread (`b3d461d`, already deployed to the Meta bridge before this release).
- **0.7.0 collision cleaned up.** The concurrent `mobile-v0.7.0-beta` release (universal APK 52, runtime 0.7.0) and its tag were verified to contain only work already in `beta` (`c73c878` is an ancestor; `cef5f2c` only reverted its app.json version bump) and deleted; `mobile-v0.6.23-beta` stays. The orphan `ota/0.7.0` directory remains on the host for any device that installed that APK. Added `scripts/preflight-release.mjs` and the AGENTS.md release rule so a version or versionCode collision fails before publishing.
- **Deploy.** No TS/Rust changed since the last deploy (only app.json/package versions and docs), so nothing was rebuilt or restarted; health 200 local + public, bridges 18091/18101/18102, web 18092 and the logo animation 200, journal clean. Public release files: APK 53, `.sha256`, `latest.json` (0.6.24 / versionCode 53 / required false) and OTA manifest `4b4f511f` 49 files.

Honest limits:

- **The shared-text flow is device-tested only at unit level.** `ShareIntentModule` compiles into the dex and the share screen's parsing/sending is unit-tested; nobody has shared real text from another app into APK 53 on a phone yet.
- **`ota/0.7.0` is dead but left in place.** No new APK points at runtime 0.7.0; a device still on it will be offered APK 53 through `latest.json`.

### 0.6.23: clipboard image paste module, 1:1 group-layout notifications, Instagram xma/reactions/backfill, video player, leave group, APK 52 (2026-12-18)

Mobile **1302 across 96 files**, `tsc --noEmit` clean, server **329 passed + 1 ignored**, chat bridge **118 across 10**, Meta bridge **87 across 8**, WhatsApp bridge **182 across 19** on `beta` at the release commit. `runtimeVersion` stays `0.6.0`; `versionCode` is `52` because the Kotlin clipboard-paste module, notification service and Instagram notification drawable changed (native). The runtime 0.6.0 OTA manifest is `333acfb0-666a-5844-a5fe-8da7d6fd0de3` (49 files, `expoClient.version` 0.6.23; all 49 verified locally and over HTTPS). APK 52: 42,422,362 bytes, sha256 `e6f41683a129edc2bc93abe2922f6081a2fda9708a776416f93e6147272fbf1c`, signer SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.

- **Clipboard image paste on Android 10+.** New local Expo module `modules/clipboard-paste` (`ClipboardPasteModule.kt`) inspects every ClipData shape (image URI, text/uri-list, intent URI) and copies the image into the cache while the transient read grant is alive; older APKs and iOS keep the `expo-clipboard` path (`cfb4614`). Native change → install APK 52.
- **Notifications match the group card in 1:1 chats.** `MessageNotificationService.kt` uses `setGroupConversation(true)` with Person rows and an avatar fallback, and the Instagram source ships its own `ic_notification_instagram` vector (`4061e5c`, `45088b7`).
- **Instagram xma rendering, reactions and legacy placeholder backfill.** The Meta bridge renders `xma_clip` and other xma attachments, sends reactions in Instagram's `reaction_status`/`node_type` wire format, and the mobile source icons use the real brand glyphs (`5e5ff4c`, `4061e5c`). The server runs a one-time `migration_legacy_placeholders_v1` backfill (162 rows rewritten in the main user's DB, remaining `[xma_* message]` rows 0).
- **Leave group, Seen by, video player, swipe-to-close and unread/contacts.** The conversation sheet can leave WhatsApp/Discord/Instagram groups (contracts, server, all three bridges, mobile; `c336eb0`), "Seen by" only appears on the latest own message (`f2fc10e`), video uses a custom `expo-video` player (`e01bb51`), swipe down closes photos (`04dd62a`), unread chat counts and device-contact `@` mentions ship with the OTA fixes (`c73c878`). The release commit corrects `c73c878`'s version bump back to 0.6.23 / runtimeVersion 0.6.0.
- **Deploy.** Server (leave endpoints + backfill migration), Meta bridge, WhatsApp bridge and chat bridge were rebuilt from the beta source and the stack restarted via `ppipac-stack.service`; health 200 on local/public, bridges 18091/18101/18102, web 18092, logo animation 200. Public release files: APK, `.sha256`, `latest.json` (0.6.23 / versionCode 52 / required false) and OTA manifest 49 files.

Honest limits:

- **Native flows need a phone.** Clipboard paste, 1:1 notification layout, Instagram notification icon, device-contact mention permission, leave group and the custom video player are build- and unit-tested only; nobody has run them on a device yet.
- **Concurrent 0.7.0 tag.** Another session had already published a `mobile-v0.7.0-beta` tag/artifact with app.json 0.7.0/runtime 0.7.0 while this 0.6.23 release was in progress; the 0.6.23 release commit (`cef5f2c`) supersedes it with version 0.6.23 and runtimeVersion 0.6.0, and `latest.json` points at 0.6.23.
- **Restarting the server locks the vault.** The new server binary is live only after the deploy restart, and the vault must be unlocked again from the phone.

### 0.6.22 hotfix: MessageRow hooks order, OTA `4c403175` (2026-12-18)

Mobile **1257 across 93 files**, `tsc --noEmit` clean. JS-only OTA for runtime `0.6.0`, no APK or version bump; `expoClient.version` stays `0.6.22`. The runtime 0.6.0 OTA manifest is `4c403175-b8b9-5e80-a4cb-ff47af7ad08e` (49 files; bundle + 48 assets verified locally and over HTTPS), and the phone is running it.

- **MessageRow no longer violates hook order.** `useAnimatedStyle` (`rowStyle`) is now called before the early returns for system notices and WhatsApp placeholders, so a FlashList-recycled row cannot go from fewer to more hooks (`apps/mobile/components/message-row.tsx`, `b33c088`). The hook was introduced by `1fdc613` and only surfaced when recycling mixed such a row with a normal bubble.

### 0.6.22: MIUI contextual notification Open action, worklet pinch/swipe crash fix, smooth tab swipe, public poll default, gallery share race fix, APK 51 (2026-12-18)

Mobile **1257 across 93 files**, server **320 passed + 1 ignored**, chat bridge **117 across 10**, Meta bridge **77 across 8**, WhatsApp bridge **181 across 19** on `beta`; web and desktop were not re-run because no code there changed. `runtimeVersion` stays `0.6.0`; `versionCode` is `51` because the notification service and its drawable changed (native). The runtime 0.6.0 OTA manifest is `df2543e2-2c01-5dcb-a657-ff670c3368fb` (49 files, `expoClient.version` 0.6.22).

- **The notification Open action is a contextual icon action.** MIUI filters titleless actions out of the regular button row, so `MessageNotificationService.kt` builds the icon-only action with `IconCompat` and `.setContextual(true)` and the plugin ships the new `ic_notification_open` vector; MIUI now renders it in the system smart-action row like Beeper. The summary unread count now counts conversations with unread messages instead of summing their counts (`plugins/android/MessageNotificationService.kt`, `plugins/with-message-notifications.js`). Native change → install APK 51.
- **Pinch and swipe no longer kill the process.** Worklet defaults in `lib/zoom.ts`, `lib/swipe.ts` and `lib/tab-swipe.ts` use literals instead of module-scope constants (`ZOOM_MIN`/`ZOOM_MAX`, `SWIPE_COMMIT_DISTANCE`, `REPLY_SWIPE_THRESHOLD`), so the UI runtime no longer throws an unbound `ReferenceError` across JNI (`13cfb5a`).
- **Tab swipe follows the finger and settles before navigating.** The page tracks the drag and waits 250 ms after release before changing destination (`components/tab-swipe.tsx`, `app/(app)/_layout.tsx`, `603edcb`).
- **WhatsApp polls default to public votes.** The composer and WhatsApp bridge default new polls to public votes and show the audience toggle everywhere; the server poll handling is updated (`dd5d4ae`). The server binary was rebuilt and the stack restarted; the WhatsApp and Meta dist trees already matched the release build.
- **Instagram session and gallery share fixes.** The Meta bridge uses a modern Instagram client profile, fetches the account's self info and sent receipts, and the native share path waits for the route gate before navigating (`603857c`).
- **Public release files.** The APK, its `.sha256`, `latest.json` (0.6.22 / versionCode 51 / required false) and the OTA manifest are live; all 49 OTA files were verified both on disk and over HTTPS.

Honest limits:

- **The MIUI smart-action Open button needs a phone.** The APK is build- and signature-verified and the drawable is packaged, but how the contextual action renders in a real MIUI/HyperOS notification shade still needs a device pass.
- **Restarting the server locks the vault.** The new server binary is live only after the deploy restart, and the vault must be unlocked again from the phone.

### 0.6.21: Instagram browser-session import with IGT:2, passkey path removed, Discord captcha fix and token field removed, APK 50 (2026-12-17)

Mobile **1253 across 93 files**, server **319 passed + 1 ignored**, chat bridge **117 across 10**, Meta bridge **77 across 8** on `beta`; web, desktop and the WhatsApp bridge were not re-run because no code there changed. `runtimeVersion` stays `0.6.0`; `versionCode` is `50` because the WebView passkey patch was removed (native change).

- **Instagram imports the browser session with the IGT:2 authorization token.** The web session imported from the in-app browser now carries the `Authorization: Bearer IGT:2:…` header built from `ds_user_id` and `sessionid`, and sessions saved before the fix rebuild the header from their cookies instead of forcing a re-login (`services/bridge-meta/src/instagram-user/login.ts`, `session.ts`, `web-session.ts`, `apps/mobile/lib/beta.ts`). The Meta bridge must be rebuilt/restarted.
- **The broken WebView passkey path is gone.** The `react-native-webview` patch that opted the WebView into `WEB_AUTHENTICATION_SUPPORT_FOR_APP` is deleted; an injected script removes `PublicKeyCredential` and rejects `navigator.credentials.get/create`, and the login sheet tells the person to sign in with an Instagram password (`patches/`, `apps/mobile/lib/instagram-session.ts`, `components/instagram-login-sheet.tsx`). Native change → install APK 50.
- **Discord sign-in asks only for email/username and password (or QR).** The legacy account-token field is gone from the sign-in form (`apps/mobile/lib/beta.ts`, `app/(app)/accounts.tsx`); stored tokens still work server-side.
- **A solved Discord captcha continues the sign-in and failures are shown.** The captcha sheet stays busy until the server answers, a solved captcha continues into 2FA or connected, and a rejected captcha shows its explicit reason with Discord's fresh challenge instead of turning into a terminal error (`apps/mobile/lib/captcha.ts`, `components/captcha-sheet.tsx`, `app/(app)/accounts.tsx`, `apps/server/src/api/mod.rs`, `services/bridge-chat/src/accounts/discord-login.ts`). The server and chat bridge must be rebuilt/restarted.

Honest limits:

- **Instagram password sign-in and the Discord captcha flow need a phone.** Both are unit-tested and build-verified; the real Instagram login page, captcha solve/rejection and account linking still need a device pass.
- **Restarting the server locks the vault.** The new server build is live only after the deploy restart, and the vault must be unlocked again from the phone.

### 0.6.20: Beeper-style notifications, server unread/source/contact-name payload, APK 49 (2026-12-17)

Mobile **1246 across 93 files**, server **319 passed + 1 ignored**, chat bridge **116 across 10**, Meta bridge **74 across 8** on `beta`; web, desktop and the WhatsApp bridge were not re-run because no code there changed. `runtimeVersion` stays `0.6.0`; `versionCode` is `49` because the native notification service and its drawable changed.

- **Notifications match Beeper's card.** Each conversation shows its conversation avatar (with a source badge) and an unread count pill, a group lists sender faces with contact names from the address book, and the button row ends with an Open icon action (`plugins/android/MessageNotificationService.kt`, `plugins/with-message-notifications.js`, drawable `ic_notification_open.xml`, `lib/push.ts`).
- **The push payload carries what the card needs.** The FCM data now includes `source`, `unread` (omitted when zero or while locked) and `notification_sender_name` preferring the saved contact name over the message push name (`apps/server/src/api/mod.rs`, `apps/server/src/push.rs`, `apps/server/src/storage/mod.rs`). The server must be rebuilt/restarted for these fields to arrive.
- **Logo animation gallery.** The static gallery of animated SVG logo variants is served under `/brand/logo/animate/` (`apps/web/public/brand/logo/animate/`). Web public only.

Honest limits:

- **The notification card needs a phone.** The avatar/badge, count pill, sender faces, contact names and Open action are unit-tested and build-verified only; real FCM delivery and the collapsed/expanded layouts need one pass on a device.
- **Restarting the server locks the vault.** The new server build is live only after the deploy restart, and the vault must be unlocked again from the phone.

### 0.6.19: Wi-Fi-only updates, Spotlight dock, muted chats leak nothing, fullscreen Instagram login, chat render fixes (2026-12-17)

Mobile **1196 across 90 files**, server **317 passed + 1 ignored**, chat bridge **116 across 10**, Meta bridge **74 across 8** on `beta`; the WhatsApp bridge was not re-run because no file there changed. `runtimeVersion` stays `0.6.0`; `versionCode` is `48` because `expo-network` is a new native module and the notification service changed.

- **Updates download on Wi-Fi only.** APK and JS bundle downloads wait for Wi-Fi/ethernet; automatic checks and the background task stay quiet on mobile data, and a manual Settings check can ask once to download on the current connection (`lib/update-network.ts`, `lib/update-network-state.ts`, `lib/app-update.ts`, `lib/ota.ts`, `lib/update-task.ts`, `components/update-gate.tsx`, `components/settings/device-section.tsx`, `expo-network`, `app.json` `checkAutomatically: WIFI_ONLY`).
- **A floating Spotlight dock.** The bottom bar is a floating capsule with the active item expanded; muted chats are skipped in the unread badge total (`components/app-dock.tsx`, `lib/app-dock.ts`).
- **A muted chat reveals nothing you missed.** Muted chats show no unread counts in the list, row or details sheet, push payloads carry nothing to reveal, and the native notification service drops stored history when a chat is muted (`app/(app)/index.tsx`, `components/chat-row.tsx`, `components/details-sheet.tsx`, `components/push-bridge.tsx`, `lib/push.ts`, `lib/message-cache.ts`, `lib/realtime.tsx`, `apps/server/src/api/mod.rs`, `plugins/android/MessageNotificationService.kt`).
- **Instagram login is fullscreen and shrinks to a Done panel.** The login sheet fills the screen while signing in and collapses to a Done panel once signed in (`components/instagram-login-sheet.tsx`, `lib/instagram-session.ts`).
- **No background clipboard read.** The clipboard is read only when the user explicitly pastes (`components/composer.tsx`, `lib/clipboard-image.ts`, `app/(app)/accounts.tsx`).
- **The last word wraps visibly, missed replies appear, provenance matches.** A one-line bubble with the time fails its trial when the reserve wraps the text and stays stacked; a catch-up read and the Latest pill make missed replies land, and client/server provenance fields agree (`app/(app)/chat/[id].tsx`, `components/message-row.tsx`, `lib/bubble-meta.ts`, `lib/message-cache.ts`, `lib/realtime.tsx`, `apps/server/src/api/mod.rs`, `apps/server/src/engine.rs`, `apps/server/src/local.rs`, `apps/server/src/models/mod.rs`, `apps/server/src/state.rs`).

Honest limits:

- **The native flows are unit-tested.** Wi-Fi-only downloads, the notification history drop on mute, the Spotlight dock, the fullscreen Instagram login and the 0.6.18 gallery flows need one pass on a phone.
- **The chat and mute fixes need a live pair of devices.** Wrapping, the Latest pill, catch-up sync and a muted chat staying silent are covered by unit and server tests; real notifications and scrolling are a device check.

**OTA-only follow-up (`e4e0651`, `ef62fc7`):** a JS-only hotfix for runtime 0.6.0 — no APK rebuild, no `versionCode` bump, `latest.json` untouched. A quoted reply's text and timestamp sit on their own rows so they never overlap or clip, and the yotim Spotlight dock (horizontal expanding pill with reflow) is ported (`components/app-dock.tsx`, `lib/app-dock.ts`, `app/(app)/chat/[id].tsx`, `components/message-row.tsx`, `lib/bubble-meta.ts`). Mobile **1205 across 90 files**, `tsc --noEmit` clean.

**OTA-only follow-up (`a1b5563`):** a JS-only update for runtime 0.6.0 — no APK rebuild, no `versionCode` bump, `latest.json` untouched. Swiping horizontally on the content or dragging the dock switches between primary destinations (`components/tab-swipe.tsx`, `app/(app)/accounts.tsx`, `app/(app)/chat/[id].tsx`, `app/(app)/index.tsx`, `app/(app)/settings.tsx`, `components/app-dock.tsx`, `lib/app-dock.ts`, `lib/tab-swipe.ts`, `lib/tab-swipe.test.ts`). Mobile **1212 across 91 files**, `tsc --noEmit` clean.

**OTA-only follow-up (`8394cc8`, `05a2323`, `80ac3e4`, `373e557`, `4c60e17`):** a JS-only update for runtime 0.6.0 — no APK rebuild, no `versionCode` bump, `latest.json` untouched. The Instagram login header's X collapses to fullscreen Instagram and the back arrow leaves the sheet; the YORD look from yotim ships as an appearance option with its own fonts; unlock paints boot instead of a bare window around the biometric prompt and never leaves an empty frame; pinch-zoom and tab-swipe gestures are stabilized so they cannot crash mid-finalize; and sharing a gallery photo into ppipac opens the share screen (`components/instagram-login-sheet.tsx`, `lib/yord.ts`, `lib/palettes.ts`, `lib/quick-unlock.ts`, `lib/auth-route.ts`, `lib/startup.ts`, `components/ui/zoomable-image.tsx`, `components/tab-swipe.tsx`, `lib/share-intent-native.ts`, `app/share.tsx`). Mobile **1246 across 93 files**, `tsc --noEmit` clean.

### 0.6.18: gallery picker and save, Instagram direct login, honest Discord/Instagram account errors (2026-12-17)

Mobile **1175 across 89 files**, chat bridge **116 across 10**, Meta bridge **74 across 8** on `beta`; the server and WhatsApp bridge were not re-run because no file there changed. `runtimeVersion` stays `0.6.0`; `versionCode` is `47`.

- **The gallery picker works and photos save to the gallery.** The media picker opens the system gallery and picked photos can be saved to the library; iOS gets the `NSPhotoLibraryAddUsageDescription` string it needs (`components/media-picker.tsx`, `lib/media-picker.ts`, `lib/media.ts`, `app/(app)/picker.tsx`, `app.json`).
- **Instagram opens its login page directly.** The login sheet goes straight to the login page instead of a landing step (`components/instagram-login-sheet.tsx`, `lib/instagram-session.ts`).
- **Honest account errors.** A Discord QR failure is explicit and offers the password fallback; a missing Instagram session is reported as an error instead of looking connected (`components/account-qr-sheet.tsx`, `services/bridge-chat/src/accounts/discord-qr.ts`, `services/bridge-meta/src/instagram-user/session.ts`).
- **An incomplete account says Sign in again.** Accounts rows offer "Sign in again" instead of a dead Reconnect button (`app/(app)/accounts.tsx`, `lib/accounts-copy.ts`).

Honest limits:

- **The device flows are unit-tested.** Picking from and saving to the real gallery, Instagram's login page inside the WebView, and Discord's QR/password fallback need one pass on a phone.
- **The fixes cover Discord only through the existing credentials flow.** Re-logging in an existing dead Discord account with a password without deleting it is not wired through the API yet.

### 0.6.17: offline no longer locks you out, no repeated JS downloads, clean group notifications (2026-12-17)

Mobile **1155 across 88 files**, server **316 passed + 1 ignored**, WhatsApp bridge **178 across 19** on `beta`; the chat, Meta, web and desktop suites were not re-run because no file outside `apps/mobile` changed. `runtimeVersion` stays `0.6.0`; `versionCode` is `46` because the notification plugin changed (`plugins/android/MessageNotificationService.kt`).

- **Offline no longer locks you out.** A vault key verified on the device is kept when the unlock request never reached the server (no route, DNS, timeout) instead of being zeroized, so the device opens its vault offline and confirms the unlock when it is back (`lib/offline.ts` `decideUnlockKey`, `lib/auth.tsx`, `app/(auth)/unlock.tsx`, `lib/api.ts`). A server answer that rejects the key (`401`/`423`) still zeroizes it.
- **No repeated JS download.** While an OTA bundle is already downloaded and pending a restart, the update check returns `downloaded` instead of fetching the bundle again (`lib/ota-decision.ts`, `lib/ota.ts`, `components/update-gate.tsx`). The manifest's `createdAt` stays fixed while content is byte-identical (`scripts/ota-manifest.mjs`, `scripts/publish-ota.mjs`).
- **Clean group notifications.** A group's message lines no longer show a member's face; the group icon stays on the title and large icon, and lines cached by an older build with an avatar are dropped (`MessageNotificationService.kt`). The summary action and stale-action banner dismissal are kept.

Honest limits:

- **The native notification change needs a device.** The Kotlin service compiles and is reviewed, but the group-icon behaviour and the stale action button are not exercised on a phone here.
- **The offline unlock is unit-tested.** `decideUnlockKey` and the auth state paths are covered; opening a real vault in airplane mode is a device check.
- **The pending-update skip is unit-tested.** Whether a phone that has a pending bundle shows no repeated download is a device check.

### 0.6.16: a zoom that cannot crash silently, passkeys in the WebView, view-once that arrives (2026-12-17)

Mobile **1143 across 86 files**, server **316 passed + 1 ignored**, WhatsApp bridge **178 across 19**, chat bridge **113 across 10**, Meta bridge **73 across 8**, web **214 across 20** and desktop **162** on `beta`. `runtimeVersion` stays `0.6.0`; `versionCode` is `45` because the WebView passkey support is a native patch.

- **A photo zoom that is bounded and cannot fail silently.** The pinch is clamped to the configured range, the image's JavaScript errors are captured instead of vanishing, and pinch can be turned off in Settings → This device (`components/ui/zoomable-image.tsx`, `lib/zoom.ts`, `lib/device-prefs.ts`, `components/media-view.tsx`, `components/avatar-viewer.tsx`).
- **The last JS error is readable on the device.** No token lives in the app, so nothing is uploaded: the handler keeps the last uncaught error (message, stack, time, fatal flag) and Settings → This device shows it with a copy button, so the next crash can be read without logcat (`lib/crash-report.ts`, `app/_layout.tsx`, `components/settings/device-section.tsx`).
- **An upload preview with a progress ring.** Picking a photo shows it in the composer with a ring that tracks the upload, instead of a bare spinner (`components/ui/upload-preview.tsx`, `lib/upload-preview.ts`, `components/composer.tsx`).
- **Passkeys work in the in-app browser.** The patched `react-native-webview` opts its WebView into passkey support, so Instagram's sign-in can offer one (`patches/react-native-webview+14.0.1.patch`).
- **Instagram sign-in without typing a username.** The sheet detects a completed browser sign-in from the cookie jar (numeric account id; a handle only when Instagram sets one), says "signed in" and enables its button, and the bridge resolves the handle from the cookies with `currentUser()`. A logged-out 200 from the bridge is now reported honestly instead of as a success (`components/instagram-login-sheet.tsx`, `lib/instagram-session.ts`, `services/bridge-meta/src/instagram-user/login.ts`, `services/bridge-meta/src/credentials.ts`, `apps/server/src/api/mod.rs`).
- **View-once photos arrive.** Baileys is 7.2.3 and the local 7.1.1 patch is gone; view-once media is delivered instead of dropped (`services/whatsapp-bridge/package.json`, `test/baileys-patch.test.ts`).
- **A tick means WhatsApp acknowledged it.** The server only marks a message sent when the ack actually arrives, and the scheduler stops retrying one that is already acknowledged, so a grey tick no longer claims a delivery that did not happen (`apps/server/src/api/mod.rs`, `apps/server/src/scheduler.rs`, `apps/server/src/storage/mod.rs`).

Honest limits:

- **The native flows need a device.** Pinch on a photo (and the off switch), the passkey prompt on Instagram, the upload ring and view-once delivery are unit-tested and type-checked; no phone has run them here.
- **The tick is only as honest as the ack.** If WhatsApp never sends one, the message stays pending rather than turning into a false sent tick.
- **The crash capture sees JavaScript errors.** A native crash (Java/Kotlin/Swift) is not recorded by it.
- **Instagram's handle is best effort.** The main web login sets only the numeric id, so the account list may show an id-derived label until the bridge fills the handle.

### 0.6.15: videos in the bubble, named poll voters, seen-by, group admin controls (2026-12-16)

Mobile **1119 across 84 files**, server **315 passed + 1 ignored**, WhatsApp bridge **177 across 19**, chat bridge **113 across 10**, Meta bridge **69 across 8**, web **214 across 20** and desktop **162** on `beta`. `runtimeVersion` stays `0.6.0`; `versionCode` is `44` because `expo-video` is new native code.

- **Videos play in the app.** A video attachment opens an inline player with controls, a scrubber and a loading state instead of leaving the app (`components/video-player.tsx`, `components/media-view.tsx`, `lib/video-playback.ts`, `expo-video`).
- **Polls show who voted.** The poll card lists named voters per option and a View votes action, backed by the bridge's voter data and the server's poll routes (`components/poll-card.tsx`, `lib/beta.ts`, `apps/server/src/api/mod.rs`, `services/whatsapp-bridge/src/polls.ts`).
- **Seen by.** Your own messages open a sheet listing who read them, fed by read receipts the bridge reports and the server stores (`components/seen-by-sheet.tsx`, `lib/seen-by.ts`, `lib/message-cache.ts`, `apps/server/src/storage/mod.rs`).
- **Group admin controls.** The chat info sheet promotes and removes members, toggles announce/locked/approval settings, edits the subject and leaves the group, over new bridge and server routes (`components/details-sheet.tsx`, `lib/group-admin.test.ts`, `apps/server/src/api/mod.rs`, `services/whatsapp-bridge/src/whatsapp/baileys.ts`).
- **A tidied chat info sheet and the keyboard gap.** The details sheet is reorganised, and the chat screen has one inset owner so the composer sits on the keyboard instead of leaving a gap (`components/details-sheet.tsx`, `lib/keyboard-inset.ts`, `lib/use-keyboard.ts`, `lib/keyboard-padding.test.ts`).
- **Clip pal talks to the providers directly.** The agent calls the model providers itself instead of going through an opencode session, with its own tested routing (`scripts/lib/clip-pal-model.mjs`, `scripts/clip-pal-agent.mjs`, `scripts/clip-pal-model.test.mjs`).
- **A paperclip for clip pal, a neutral splash.** Clip pal's avatar is a paperclip everywhere it appears, and the splash no longer fights the palette (`components/clip-pal-avatar.tsx`, `assets/splash-icon.png`, `assets/splash-icon-dark.png`).
- **Instagram passkey guidance.** The login sheet explains how to get past Instagram's passkey step in the in-app browser (`components/instagram-login-sheet.tsx`, `lib/instagram-session.ts`).
- **The deploy health check verifies the agent.** `deploy/run.sh` no longer passes on an empty pid: the check reads the pid and the process it names, so a dead `clip-pal-agent` is reported (`deploy/run.sh`).
- **Gradle 9 can build the cookies module.** jcenter is dropped from the patched `react-native-cookies` build so the APK build does not stop on a dead repository (`patches/@react-native-cookies+cookies+6.2.1.patch`).

Honest limits:

- **Video playback needs a device.** The player, the playback helpers and the loading state are unit-tested and type-checked, but no phone or emulator has played a real video here.
- **Named voters depend on the network.** The bridge passes on whatever voter list WhatsApp provides; a poll whose voters it does not send shows the tally without names.
- **Seen by is only as good as the receipts.** A network that does not send read receipts, or a chat where receipts are off, will show nothing.
- **Group admin actions are unit-tested, not run.** Promoting or removing a member, the toggles and leaving a group compile and the server authorisation is tested, but nobody has done them on a real group.
- **The keyboard gap fix needs a real IME.** It is covered by unit tests only; the actual composer-to-keyboard spacing on a phone is unverified.
- **Clip pal's new provider path is tested, not used from a phone.** The routing is unit-tested; whether a fresh message from a phone gets answered is a device check.

### 0.6.14: Instagram and Discord signed in from inside the app, a dock that springs, smaller updates (2026-12-16)

Mobile **1079 across 80 files**, server **309 passed + 1 ignored**, WhatsApp bridge **168 across 18**, chat bridge **113 across 10**, Meta bridge **69 across 8**, web **214 across 20** and desktop **162** on `beta`. `runtimeVersion` stays `0.6.0`; `versionCode` is `43` because the WebView and cookie modules are new native code.

- **Instagram signs in from the app.** The accounts screen opens Instagram's own login in an in-app browser (`react-native-webview`), reads back the web session cookie and hands it to the Meta bridge, which builds the Instagram web session from it (`instagram-login-sheet.tsx`, `lib/instagram-session.ts`, `services/bridge-meta/src/instagram-user/web-session.ts`, `login.ts`). The old session-JSON import is gone, and sign-in errors now match what the source actually returned.
- **The Discord captcha is answered in the app.** The chat bridge reports the hCaptcha challenge from Discord's login, and a captcha sheet renders it with hCaptcha so the solve can be sent back (`components/captcha-sheet.tsx`, `lib/captcha.ts`, `services/bridge-chat/src/accounts/discord-login.ts`).
- **A dock that springs.** The bottom dock moves with a spring between Messages, Settings and Account, and its badge counts the same unread the inbox shows (`components/app-dock.tsx`, `lib/app-dock.ts`).
- **Clip pal has its own face.** The header and the dock show clip pal's avatar instead of a generic icon (`components/chat-avatar.tsx`, `lib/clip-pal-avatar.ts`, `assets/clip-pal.png`).
- **Inline replies send when the vault is unlocked.** The reply action is passed as a `Parcelable` (so Kotlin picks the right `putExtra`) and the notification settles exactly once (`lib/notification-actions.ts`, `MessageNotificationService.kt`).
- **The right avatar per notification.** A direct message shows its sender's picture and a group shows the group icon, taken from the push payload (`apps/server/src/push.rs`, `api/mod.rs`, `MessageNotificationService.kt`).
- **Smaller updates.** OTA bundles, assets and the manifest are gzipped on the fly by the API (`flate2`), with `Vary: accept-encoding` and no ranges on the compressed response; the 7.0 MB Hermes bundle becomes 2.9 MB (~58 % smaller) (`apps/server/src/downloads.rs`, `updates.rs`).

Honest limits:

- **The WebView sign-ins need a device.** This machine has no Android device or emulator, so the Instagram and Discord flows are unit-tested and type-checked, but the real browser cookie handoff and captcha rendering have not run on a phone.
- **Cookie and session handling is best-effort.** Instagram can change, expire or challenge its web session; the bridge uses the session as it is and reports a failure instead of pretending it worked.
- **OTA compression is verified over HTTP, not on a phone.** The gzip headers, hash and decompressed size are checked against the public URL; whether the expo-updates client applies the update is a device check.

### 0.6.13: notification replies that finish, a bottom dock, clip pal on the same model chain, no more green window (2026-12-16)

Mobile **1036 across 77 files**, server **300 passed + 1 ignored**, WhatsApp bridge **168 across 18**, chat bridge **112 across 10**, Meta bridge **64 across 8**, web **214 across 20** and desktop **162** on `beta`. `runtimeVersion` stays `0.6.0`; `versionCode` is `42` because the notification receiver and channel code changed in the Android manifest and Kotlin.

- **Inline replies always finish.** Every notification reply now settles exactly once: success, a real error, or a timeout, and the notification is updated honestly instead of hanging in "sending". Messages stack per chat, the action buttons are wired through one table, and the default sound channel is `messages-v3` (`messages` and `messages-v2` are retired) (`lib/notification-actions.ts`, `lib/push.ts`, `components/push-bridge.tsx`, `MessageNotificationService.kt`, `with-message-notifications.js`).
- **A bottom dock.** Messages, Settings and Account sit in one dock at the bottom of the app shell, with the active tab derived from the route (`components/app-dock.tsx`, `lib/app-dock.ts`, `app/(app)/_layout.tsx`).
- **Tap a quote to jump.** A quoted block in a message scrolls the chat to the original message and highlights it; the target is resolved from the loaded page with a bounded retry (`lib/chat-scroll.ts`, `app/(app)/chat/[id].tsx`, `message-row.tsx`).
- **A group notification shows the group icon.** The push payload carries the chat's own picture and the notification prefers it over the sender avatar (`apps/server/src/push.rs`, `api/mod.rs`, `MessageNotificationService.kt`).
- **The zoom viewer is never unmounted mid-gesture.** Closing is deferred until the gesture ends, so a pinch or pan cannot rip the viewer out from under the finger (`lib/close-guard.ts`, `avatar-viewer.tsx`, `media-view.tsx`).
- **Never an empty green window.** A route-level error boundary and a guarded root layout show a real error (with retry) instead of the background colour when a screen throws or auth routing is unresolved (`components/error-boundary.tsx`, `app/_layout.tsx`, `lib/auth-route.ts`).
- **Clip pal answers through opencode's model chain, with an avatar.** `scripts/clip-pal-agent.mjs` calls the same provider/model routing as opencode, the server posts assistant messages with the clip pal avatar, and `deploy/run.sh` starts the agent under `flock` with its own pid and log (`.run/clip-pal-agent.log`) (`apps/server/src/assistant.rs`, `api/mod.rs`, `brand/assistant/clip-pal.png`).
- **The mute bell is gone from inbox rows.** Muting is still in the chat details, just no longer a bell on every row (`components/chat-row.tsx`).

Honest limits:

- **The Kotlin notification service is reviewed, not run.** This machine has no Android device or emulator, so the service compiles as part of the APK build but the actual notification behaviour is only checked by reading the code and the JS-side tests.
- **The clip pal loop was only exercised against the backlog.** After deploy it answered three queued messages through a real opencode session, but nobody has sent it a fresh message from a phone yet; it also starts at cursor 0, so a first start can answer old messages.
- **The dock, quote jump and zoom fixes need a device check.** Unit tests cover the tab resolution, scroll targeting and close guard, not how they feel under a finger.
- **The group icon depends on the push payload.** If a chat has no picture the sender avatar is still the fallback.

### 0.6.12: poll votes, Instagram import, brand icons, haptics, app icon (2026-12-16)

Mobile **1002 across 75 files**, server **298 passed + 1 ignored**, WhatsApp bridge **168 across 18**, chat bridge **112 across 10**, Meta bridge **64 across 8**, web **214 across 20** and desktop **162** on `beta`. `runtimeVersion` stays `0.6.0`; `versionCode` is `41` because the app-icon aliases and the predictive-back flag are manifest changes.

- **WhatsApp poll votes with real totals.** A native poll keeps the bridge's per-option tally as the total and only fills options the network left at zero with this instance's own ballot, so a real tally is never replaced or double-counted (`poll-card.tsx`, `lib/poll-text.ts`, `lib/beta.ts`, `services/whatsapp-bridge/src/whatsapp/poll-vote.ts`, `apps/server/src/bridge/mod.rs`).
- **Instagram session import.** The failed-login panel offers **Import session** (the serialized `instagram-private-api` state JSON); the session field is kept out of the password form and gets its own step (`accounts.tsx`, `lib/beta.ts`, i18n).
- **Brand icons and one Add apps window.** Source glyphs come from a shared brand-icon set, and the Add apps entry is a single launcher instead of a separate source rail (`brand-icons.tsx`, `source-glyph.tsx`, `add-apps-window.tsx`, `app/(app)/index.tsx`).
- **Beeper-style appearance and haptics.** A central haptics module with a device-level switch, a Preferences section for it, and the appearance controls in Settings (`lib/haptics.ts`, `lib/device-prefs.ts`, `lib/local-prefs.ts`, `components/settings/**`).
- **The app icon switches in Settings.** Android icon aliases are generated from the brand set by a config plugin and a sync script; the chosen alias is persisted locally (`lib/app-icon.ts`, `plugins/with-app-icons.js`, `scripts/sync-android-icons.mjs`).
- **Chat scroll and reply fixes.** The chat list keeps its place, the reply state survives a re-render, the in-app notice is dismissible, sender colours are stable, the message cache is bounded, and the sheet snap points are shared (`lib/chat-scroll.ts`, `lib/composer-reply.ts`, `lib/sender-color.ts`, `lib/message-cache.ts`, `lib/notice-copy.ts`, `lib/sheet-snap.ts`).
- **A boot deadline instead of a blank screen.** A stuck vault restore now times out into a retryable error and is retried when the app comes back to the foreground (`lib/auth.tsx`, `lib/auth-route.ts`, `lib/startup.ts`, `components/auto-lock.tsx`).
- **Mark all read.** `POST /chats/read` clears ppipac's unread counters (one source or all) without ever sending a read receipt to a network, and the inbox updates in place (`lib/mark-all-read.ts`, `lib/api.ts`, `app/(app)/index.tsx`, `packages/contracts`).
- **WhatsApp read receipts are opt-in.** `privacy.whatsapp_read_receipts` defaults off and is a second gate on top of `privacy.read_receipts`, so reading here never marks messages read on WhatsApp unless asked (`apps/server/src/prefs.rs`, `lib/preferences.ts`).
- **Predictive back is enabled.** `predictiveBackGestureEnabled` is now `true` for Android's system back animation; version `0.6.12` / `versionCode` `41`.

Honest limits:

- **The in-app predictive-back peek is not supported by our stack.** Only the system animation is enabled.
- **Poll totals are the network's, not a vote list.** WhatsApp polls are anonymous, so the app can only merge its own ballot into the bridge's tally.
- **Appearance, haptics and the icon switch need a phone to judge.** Tests cover parsing, preferences and icon selection, not how they feel.
- **The boot deadline is unit-tested.** A frozen phone process was the original report, not something the suite reproduces.
- **Instagram still needs a session.** Raw `sessionid` cookies and web login are still unsupported (see TODO).

### 0.6.11: review fixes on the sign-in and appearance batch (2026-12-15)

- **Review fixes.** Wallpaper copies get a timestamped file name and delete the old file after copying; wallpaper prefs are cleared before the files and missing files fall back to the global wallpaper; the Details line keeps the server message for login 401/409; a "Check the password" hint; Reset clears stored custom-palette colours and empty wallpaper maps; three new auth tests cover the token-clear and PIN paths.

### 0.6.10: sign-in that actually unlocks, and Appearance options like Beeper (2026-12-15)

Mobile **912 across 66 files**, server **287 passed + 1 ignored** on `beta`.
JavaScript only: `runtimeVersion` stays `0.6.0` and `versionCode` stays `40`, so
this ships as an OTA update with no new APK.

- **A fresh sign-in sends its token before unlocking.** `signIn` now sets the API token right after login instead of waiting for `adoptSession`, which only runs once the vault is open. A first sign-in used to call `api.unlock` with no Authorization header, get a 401 and show "server did not unlock the vault". If the unlock still fails, the session is adopted `locked`: the user lands on the unlock screen with a working token and can retry there, like a stored-but-locked session (`lib/auth.tsx`, `lib/auth.test.ts`).
- **Sign-in says what failed, and where.** The login screen shows the real reason (HTTP status plus the server's message, or the vault error), a step line with a thin progress bar (`Signing in → Opening your vault → Unlocking on the server`), and a **Details** line with the technical code and UTC stamp (`lib/sign-in.ts`, `lib/sign-in.test.ts`, `app/(auth)/login.tsx`).
- **Beeper-style Appearance extras.** A chat wallpaper (one global image in Appearance, or a per-chat override in the details sheet), an avatar shape (circle / rounded / square, also used by the avatar viewer), an emoji-only bubble toggle, and **Reset to defaults**. Images are copied into the document directory; the choices live in `ppipac.appearanceExtras.v1` and the per-chat overrides in `ppipac.localChatPrefs.v1` (`chat-wallpaper.tsx`, `chat-avatar.tsx`, `message-row.tsx`, `appearance-options.tsx`, `lib/appearance-extras.ts`, `lib/appearance-choices.ts`, `lib/local-prefs.ts`).
- **Unlock and login failures leave a trace.** The server logs a status and a reason code (`verifier_mismatch`, `bad_password`, `vault_read_failed`, …) and never the submitted key, verifier or anything derived from them (`apps/server/src/auth/mod.rs`).

Honest limits:

- **The wallpaper and avatar shape need a phone to judge.** Tests cover the parsing, file naming and radius maths, not how a photo looks behind the bubbles.
- **The unlock fix came from a user report.** The token ordering is covered by a unit test; the original 401 was reproduced on a real device, not in the suite.

### 0.6.9: native WhatsApp polls, Instagram session import, real sender names, a contact profile, a pinch that cannot crash (2026-12-15)

Mobile **887 across 63 files**, server **287 passed + 1 ignored**, WhatsApp bridge **165 across 18 files**, chat bridge **112 across 10**, Meta bridge **64 across 8**, web **214 across 20** and desktop **162** on `beta`. `runtimeVersion` stays `0.6.0`; `react-native-gesture-handler` moves to `~3.4.0`, which is native code, so this one needs APK `versionCode` `40`.

- **Native WhatsApp polls.** `SendMessageRequest.poll` carries the poll, legacy WhatsApp chats with a connected session store it in `chat_native_polls`, and the legacy send path builds the poll payload (`apps/server/src/bridge/mod.rs`, `api/mod.rs`).
- **Instagram without Graph.** The failed-login panel offers **Import session** (the serialized `instagram-private-api` state JSON) instead of Graph; the server accepts `session` as a credential (`accounts.tsx`, `lib/beta.ts`, i18n).
- **Real sender names in groups.** A sender is labelled member → stored `sender_name` → phone → `Unknown member`, and `list_chat_participants` joins contacts at read time (`lib/sender-label.ts`, `chat/[id].tsx`, `message-row.tsx`, `apps/server/src/storage/mod.rs`).
- **Contact profile sheet.** Tapping a sender avatar in a group opens the profile sheet (`components/contact-profile-sheet.tsx`, `chat-avatar.tsx`, `member-sheet.tsx`).
- **A pinch that cannot crash.** RNGH `~3.4.0` (native), the pinch is bounded to two pointers, the close is deferred and the backdrop is guarded (`zoomable-image.tsx`, `avatar-viewer.tsx`, `media-view.tsx`, `lib/close-guard.ts`).
- **Details sheet fullscreen.** Snap points `[0.5, 0.9, 1]` (`components/ui/sheet.tsx`, `details-sheet.tsx`, `lib/sheet-snap.ts`).
- **Add-apps header crossfade and review fixes.** The header crossfades, the WhatsApp badge shows even with one source, the detail unmounts on back, the radius ladder lives in `brand/tokens.css`, `DESIGN-LANGUAGE.md` is corrected, `chat-row` uses the pill token, the `saved` control radius is fixed and the poll card is reverted; the WhatsApp logo badge is restored.

Honest limits:

- **The APK matters this time.** `react-native-gesture-handler` is a native module: the JavaScript is guarded so the same OTA bundle still runs on older APKs, but the gesture-handler fix itself only lands with APK 40.
- **Instagram still needs a session.** Password login is gone; importing the serialized session works, a raw `sessionid` cookie and web login do not (see TODO).

### 0.6.8: share any file into ppipac (2026-12-15)

Mobile **851 across 60 files** and server **285 passed + 1 ignored** on `beta`.
One new native module (`expo-share-intent`), so the runtime stays `0.6.0` for
the guarded JavaScript but the native share target needs APK `versionCode` `39`.

- **Any file from any app can land in a chat.** The `expo-share-intent` plugin
  registers SEND and SEND_MULTIPLE on MainActivity for `*/*`; `app/share.tsx`
  shows the shared files and the chat list; picking a chat copies `content://`
  files into the app cache, parks them, and the composer uploads them once on
  mount (`Composer` `initialAssets`, document glyph for non-media files).
- **Older APKs keep working.** `lib/share-intent-native.ts` loads the module
  behind `requireOptionalNativeModule` and falls back to a no-op provider, so
  the same OTA bundle runs on APK 38 and the share screen just says the build
  cannot receive shares yet.
- **The public media upload accepts any document MIME.** `apps/server/src/api/mod.rs`
  resolves the authenticated `POST /media` with the same permissive document
  rule as the bridge route: docx, zip, apk or an unknown image type are stored
  as documents (served as attachments with `nosniff`), SVG is still refused,
  auth and the 50 MiB limit are unchanged.

Honest limits:

- **The native share target needs the new APK.** Text and URLs shared from
  other apps are displayed but not sent yet; only files go into a chat.

### 0.6.7: updates that download themselves in the background, and a wave that matches Morphe (2026-12-15)

Mobile **836 across 59 files** on `beta`; the other suites were not re-run
because no server, bridge or web file changed (the root `package-lock.json`
diff is only the mobile dependency sync). JavaScript-only: runtime stays
`0.6.0`, `versionCode` moves to `38`.

- **The APK update keeps going while the app is closed.** `lib/update-task.ts`
  defines a headless `expo-background-task` worker, registered from
  `components/update-gate.tsx` only while "Automatic updates" is on and
  notifications are permitted, and `index.js` imports it at bundle scope
  because a WorkManager run mounts no components. Each run checks the feed,
  resumes the download from the bytes already on disk (`lib/update-background.ts`
  decides skip / download / verify), stays inside an eight-minute budget
  (WorkManager stops at ten), verifies the sha256 and posts "Update ready to
  install". Android can never install an APK silently, so the installer still
  needs a person.
- **Older APKs keep working.** Both modules load behind
  `requireOptionalNativeModule`, so the same OTA bundle runs on APK 37 without
  them and the foreground updater stays the fallback.
- **The update ring matches Morphe.** `components/update-screen.tsx` passes
  Morphe's fixed 40 dp `RingWavelength` instead of scaling the wave with the
  ring's size, so the crests stay tight on a big ring;
  `lib/progress-ring.test.ts` guards the crest count and the slope clamp.

Honest limits:

- **Background cadence belongs to Android.** The interval floor is 15 minutes
  and Doze / battery saver can delay a run for hours; the task is best effort,
  never a guarantee.

### 0.6.6: Beeper-style notifications, LID duplicates merged, native polls, a morphing Add-apps window, one motion system (2026-12-15)

Full matrix green on `beta`: server **285 passed + 1 ignored**, mobile **818
across 58 files**, WhatsApp bridge **165 across 18**, chat bridge **112 across
10**, Meta bridge **64 across 8**, web **214 across 20**. The desktop suite was
not run: another batch was mid-edit in `apps/desktop`. JavaScript-only; runtime
stays `0.6.0` and the next APK moves `versionCode` to `37`.

- **Notifications that behave like a messenger.** `lib/push.ts` and
  `components/push-bridge.tsx` post `MessagingStyle` notifications with the
  sender's name, **Reply**, **Mark as Read** and **Mute** actions, and an update
  notice when a message is edited or a chat changes. The native side lives in
  `plugins/android/MessageNotificationService.kt`; no new native module was
  added.
- **One motion system.** `lib/motion.ts` defines the presets (durations,
  easings, enter/exit) and waves 1–3 moved the screens, sheets, bubbles and
  dialogs onto them. `lib/motion.test.ts` guards the presets.
- **A morphing Add-apps window.** Accounts now opens a full-screen window
  (`components/add-apps-window.tsx`, `lib/add-apps.ts`) that morphs out of the
  tapped row and lists Connected / Not-connected tiles per source. "Add apps"
  deep-links straight to the tapped source; Instagram has a Graph mode, an
  honest error panel, and the ban-risk warning is gone.
- **Native polls where the network can own them.** The poll composer was
  redesigned, and the server resolves the poll capability (account fallback
  included) into `ChatDto.native_polls`, so a chat whose account cannot send
  native polls gets a ppipac-owned card instead of a failed send.
- **Duplicate LID chats are merged.** `chat_aliases` records LID → canonical
  phone JID; the merge runs in one transaction per pair, unions duplicate
  messages (status, reactions, poll votes, stars, deletes, edits), moves the
  rest, verifies the counts and leaves the redirect. The bridge maps LID → PN
  where WhatsApp states the number and canonicalises events.
- **Media uploads tell the truth.** The server accepts 50 MiB internally and
  arbitrary document MIME types, stores the failure reason and size, and
  returns the real status instead of a generic 500. The WhatsApp bridge
  propagates the error envelope instead of swallowing it.
- **Tombstones and agent notices.** `hidden_at` hides deleted rows without
  losing them, and `POST /internal/agent/notify` (guarded by `AGENT_TOKEN`)
  lets a local agent deliver a DM into ppipac.
- **The rest of the polish.** Two design batches (bubbles/media/separators/
  header/albums; inbox/composer/settings/appearance/checkbox/radius), every
  native `Alert` replaced by the in-app dialog (`components/ui/dialog.tsx`),
  an OTP paste chip with autofill hints, Discord reconnect routing, and the
  Kotlin notification service under `plugins/`.

Honest limits:

- **Inline Reply needs the new APK.** The notification actions live in the
  Kotlin service (`versionCode` 37); the OTA bundle keeps everything else
  working on build 36.
- **Image notifications lose the big picture when sender info exists.**
  `MessagingStyle` shows the sender name as text, so the large image cannot
  also be the expanded content.
- **Old WhatsApp media cannot be recovered.** The upload fixes apply to new
  sends only; already-failed messages stay failed.
- **LID-only chats stay separate until a mapping is learned.** The merge only
  covers pairs proven from the deployment snapshot; title matching is never
  used as a rule.
- **Instagram Graph API needs a Meta app** and its credentials; the private
  password login still cannot succeed against the current endpoint.
- **Desktop updater fixes are a separate commit** by another batch, not part
  of 0.6.6.

### 0.6.5: native polls, LID duplicate chats merged, a design pass that matches the references, honest Instagram errors (2026-12-15)

Full matrix green on `beta`: server **270 passed + 1 ignored**, mobile **742
across 52 files**, WhatsApp bridge **162 across 18**, chat bridge **112 across
10**, Meta bridge **64 across 8**, web **214 across 20**. The desktop suite was
not run: another batch was mid-edit in `apps/desktop`. JavaScript-only; runtime
stays `0.6.0` and `versionCode` stays `36`.

- **Polls are native where the network can own them.** The composer was rebuilt
  around the poll card (`components/poll-composer.tsx`, `lib/poll-composer.ts`),
  and the client asks the chat whether a poll goes out as a native poll instead
  of guessing from the source. On the server the same capability resolution as
  the poll endpoints fills `ChatDto.native_polls` (account fallback already
  applied), so a chat whose account cannot send native polls creates a
  ppipac-owned card and a supporting one sends the real thing. Contracts and
  OpenAPI carry `native_polls`; older servers omit it and the client falls back
  to its own capability table.
- **Duplicate LID chats are merged.** WhatsApp addresses many contacts by LID,
  so the same person existed twice: a phone-JID chat with history and a LID
  chat with newer traffic. `chat_aliases` (migration in
  `apps/server/src/storage/mod.rs`) records LID → canonical phone JID; the
  merge runs in one transaction per pair, unions duplicate messages (status,
  reactions, poll votes, stars, deletes, edits), moves the rest, verifies the
  counts and leaves the redirect. The bridge maps LID → PN where WhatsApp
  states the number and canonicalises events, so new traffic lands on the
  canonical row. The merge runs at user open for the ten pairs proven from the
  deployment snapshot, after a `VACUUM INTO` backup.
- **A design pass that matches the references.** Batch 1: bubbles, media,
  separators, the chat header and albums. Batch 2: inbox, composer, settings,
  appearance preview and section, the checkbox primitive and the radius scale.
  The shared pieces live in `lib/bubble-meta.ts`, `lib/variant.ts` and the new
  `components/ui/checkbox.tsx`.
- **Instagram says what actually failed.** `services/bridge-meta` maps the
  private API's failures to honest messages instead of a generic login error,
  and Accounts offers Instagram's two modes side by side: the private password
  login or Meta's official Graph API. "Add apps" deep-links straight to the
  tapped source, and the ban-risk warning is gone for Instagram.
- **APK releases live on GitHub.** `deploy/README.md` and
  `deploy/latest.json.example` now describe uploading the APK to a
  `mobile-v<version>-beta` GitHub release and keeping only `latest.json` on the
  server; `apk_url` may be absolute.

Honest limits:

- **The LID merge only covers the ten known pairs.** LID-only chats stay
  separate until a mapping is learned (`chat_aliases` is the hook), and title
  matching is never used as a rule.
- **The mobile-side LID collapse was not needed.** With the server merge in
  place there is no duplicate left for the client to hide.
- **Instagram private login still cannot succeed.** `instagram-private-api`
  1.46.1 is dead against the current endpoint; Graph mode works only with a
  Meta app and its credentials.
- The desktop updater fixes in the working tree are a separate commit by
  another batch, not part of 0.6.5.

### 0.6.4: updates that actually apply and say why they did not (2026-12-14)

Full matrix green on `beta`: server **253 passed + 1 ignored**, mobile **708
across 49 files**, WhatsApp bridge **150 across 17**, chat bridge **112 across
10**, Meta bridge **59 across 8**, web **214 across 20**. The desktop suite was
not run: another batch was mid-edit in `apps/desktop`. JavaScript-only; runtime
stays `0.6.0` and `versionCode` stays `36`.

- **The silent paths are gone.** `expo-updates` only serves a bundle whose
  `runtimeVersion` matches the running build, and it says so only through
  `isAvailable: false` plus a `reason` — the app printed "up to date" for the
  same answer a real "nothing newer" gives. A build on runtime `0.5.0`
  therefore looked current while its JavaScript was months old. Settings →
  Updates now runs a real `checkForUpdateAsync` → `fetchUpdateAsync` (native
  progress ring from `useUpdates().downloadProgress`) → "Update downloaded" +
  **Restart now** (`reloadAsync`). Failures are shown, not `console.warn`ed.
- **A launch-fetched bundle no longer waits for Android to kill the app.**
  `UpdateGate` reads `useUpdates().isUpdatePending`, so a bundle downloaded
  before the gate mounted still produces the restart sheet.
- **"Too old" is said out loud.** `lib/update-diagnostics.ts` compares the
  running runtime with the newest APK in `latest.json` and replaces a false "up
  to date" with *"This build is too old for the current JavaScript. Install APK
  0.6.0 (36)…"*. Reading `latest.json` now happens in the same tap as the JS
  check, so a failed feed is never reported as success.
- **The diagnostics line.** Always visible under Settings → Device: app/build,
  runtime, `JS bundled|<id>|<id> ready|off`, `updateId`, channel, published,
  last check + expo `reason`, last error, newest APK, launch ms. An "Update
  details" row expands all of it; the quiet line is the screenshot that settles
  a "won't update" report without logcat. 19 tests cover the formatting and the
  "too old" rule.

Honest limits:

- `fallbackToCacheTimeout` stays **0**. Raising it would block every cold start
  for a download a mobile connection rarely finishes in that window. A cold
  start does not wait for JavaScript; the bundle applies on the next launch.
- **Manual check + Restart now is the supported path.** The launch check still
  downloads in the background, but applying it without a restart is not
  guaranteed — Android may keep the process warm for a long time.
- **An APK on runtime `0.5.0` still needs a manual APK install.** No JavaScript
  can cross a runtime boundary; the app now says so instead of hiding it.
- The diagnostics line is the intended way to settle "the app won't update"
  reports: ask for it before guessing.

### 0.6.3: group sends that decrypt, "Not sent" instead of a false tick, palettes as colour, wallpapers per look, video that plays (2026-12-14)

Full matrix green on `beta`: server **253 passed + 1 ignored**, mobile **689
across 48 files**, WhatsApp bridge **150 across 17**, chat bridge **112 across
10**, Meta bridge **59 across 8**, web **214 across 20**, desktop **132**.

- **Group sends reach devices now.** The bridge answered Baileys'
  `cachedGroupMetadata` with `participants: []`. Baileys treats that answer as
  authoritative: `relayMessage` skips `groupMetadata(jid)` and encrypts only for
  the devices it was handed, so a group send carried a lone
  `<enc type="skmsg">` that nobody — members, or even the linked phone — could
  decrypt. That is the "Waiting for this message" placeholder. The callback is
  gone (`services/whatsapp-bridge/src/whatsapp/baileys.ts`), so Baileys fetches
  real metadata (one IQ per group send) and distributes the sender key.
- **A rejected send says "Not sent", not a green tick.** Baileys reports a
  server rejection as `WAMessageStatus.ERROR` with the code in
  `messageStubParameters`; `479` (`smax-invalid`) is exactly what the broken
  group send produced. The receipt mapper only knew sent/delivered/read, so the
  update was dropped and the bubble kept its earlier ack. It now emits a
  `failed` receipt (logged `WhatsApp rejected a message this device sent`).
  `ReceiptStatus`/`ReceiptEvent` gain `failed`; the server accepts it instead of
  rejecting the whole batch as `invalid receipt status`; `promote_status` lets
  `failed` override even an optimistic `read`, ignores a stale `pending` echo,
  and recovers on a real `sent`/`delivered`/`read` after a resend. Mobile's
  `applyReceipt` and the web client's mirror that rule, so the tick is honest on
  every client.
- **Palettes are colour, not app names.** `lib/palettes.ts` now has two tiers:
  `USER_PALETTES` (the five the palette row offers, plus custom) and mode-only
  blocks the WhatsApp, Beeper and Instagram looks pin by id (Linen, Pine, Steel,
  Paper, Ink). Picking an app-named palette was how ppipac could be made to look
  like Instagram without switching mode; the row hides them. The custom tile is
  real: `lib/palette-custom.ts` derives every token from four chosen colours
  (ground, surface, ink, accent), pushing readability to 4.5:1 with the same
  `readableOn` step the scheme uses, and stores
  `custom|base|#ground|#surface|#ink|#accent`; `components/settings/
  palette-editor.tsx` and `palette-strip.tsx` are the UI.
- **A look owns its wall.** The `wall` token was dead — `Screen`/`Pane` painted
  `paper`. They paint `wall` now, so an appearance mode's chat background is the
  mode's, not the palette's paper (identical bytes in every shipped palette, so
  ppipac mode is unchanged). WhatsApp dark pins the classic `#0B141A`.
- **A video actually plays.** `lib/media.ts` `playMediaFile` downloads first
  (the media route needs a bearer token the system player cannot send), then
  Android gets an `ACTION_VIEW` intent on a `content://` URI through
  `expo-intent-launcher`, the web opens the blob in a tab, and iOS keeps the
  share sheet but says so under the poster. A poster is no longer presented as
  playback on its own; the tile shows `Loading video · n%` while the bytes land.
- **Concurrent unlocks no longer collide.** `StorageManager::open` is
  check-then-act (read the cache, migrate the file, insert), so a retried unlock
  plus the search prefetch could migrate the same SQLite file twice and the
  loser failed with `duplicate column name`. A per-user open lock serialises it,
  `close` takes the same lock, and `add_column` treats `duplicate column name`
  as a completed migration (a second process can still lose that race, and
  losing it is success). A test-only gate arms the race deterministically and
  asserts the database is opened and migrated exactly once.
- **Desktop updates itself.** `crates/core/src/update.rs` checks the newest
  `desktop-v*` GitHub release once on launch (10 s timeout, switchable in
  Settings → Updates), verifies the published sha256, unpacks tar.gz/zip and
  renames over the running binary; `--check-update` / `--self-update` do the
  same headless. The workspace is **0.1.1** so the updater sees a newer tag, and
  `.github/workflows/desktop-release.yml` refuses to publish when Cargo.toml and
  the tag disagree. It builds linux-x86_64, linux-aarch64, windows-x86_64,
  macos-arm64 and macos-x86_64 natively on a `desktop-v*` tag.
- **One-line install.** `GET /i` answers `302 → /downloads/i.sh`
  (`apps/web/lib/install.ts`, `apps/web/app/i/route.ts`; `/i.sh` is the same
  handler), and `scripts/install-desktop.sh` downloads the newest release,
  checks its sha256 and puts one binary in `$XDG_BIN_HOME` (default
  `~/.local/bin`) with no sudo.

Honest limits: WhatsApp's old media cannot be re-fetched — the backfill did its
pass and recovered **0 of 573** missing messages, so those bubbles stay named
and empty. There is **no doodle or pattern wall** yet: a per-look wall is a
plain tinted colour, and a wallpaper image is still TODO. **iOS has no in-app
video player** (no `expo-video` dependency) — the share sheet opens it. A
receipt **carries no rejection reason**: "Not sent" is one bit, and the WhatsApp
code (e.g. `479`) exists only in the bridge log. A desktop update **only works
when the binary lives in a directory you can write to** — `/usr/local/bin` via
`sudo` refuses with a readable error. And the group fix is verified by the
stanza shape and the tests, not by a live group on a real account.

### 0.6.2: correct senders, real media, mentions by name, a design picker, no lost messages (2026-12-14)

Full matrix green on `beta`: server **249 passed + 1 ignored**, mobile **657
across 46 files**, WhatsApp bridge **146 across 16**, chat bridge **112 across
10**, Meta bridge **59 across 8**, web **209 across 19**, desktop **110**.

- **Three data-loss bugs from the adversarial review**
  (`docs/REVIEW-3-VERDICT.md`). **#7**: the locked-vault queue keeps the newest
  500 events and answers an older one `425` *before* it writes a dedupe row, so
  the bridge retries it instead of losing it. **#1**: `/bootstrap` reads its
  cursor *before* the chat snapshot, so a message that lands mid-launch is in
  the next delta, not missing until a relaunch. **#8**: `set_remote_id` is
  conflict-aware at all three sites — the send/echo race folds into the existing
  row instead of a `500` — and the unique-violation branch logs `remote_id
  already owned — send/echo race`, so one real send settles how often it fires.
  The rest of the verdict is still open ([TODO.md](TODO.md) item 5).
- **Media: what WhatsApp still holds becomes a real file.**
  `updateMediaMessage` re-requests a fresh URL for a stanza that carries none,
  and a `403` (an expired link, not only 404/410) triggers the re-upload;
  `DOWNLOAD_HISTORY_MEDIA=1` walks the history. Every skip is counted and
  logged with a `reason:` (`no_media_key`, `no_media_url`, `fetch_failed`,
  `unreadable`, `not_media`), plus a 25-attempt summary line, so an empty
  bubble is *named* rather than silent; `media_unavailable` in `raw_metadata`
  tells the app the media is gone. New `POST /sessions/:userId/media/backfill
  {"limit":n}` and `MEDIA_BACKFILL_ON_START` resume from
  `.run/media-backfill.json`; `GET /internal/users/:id/media/missing` is their
  page source. Deleted, expired and view-once media stays empty — it is only
  named and counted, never recovered.
- **A group JID is never the author.** `resolveMessageSender` prefers
  `participant`, falls back to `participantAlt` (the LID/PN twin), and lets a
  chat JID win only for a true 1:1. The "Waiting for this message. This may
  take a while." placeholder is filtered instead of imported as a real message.
- **Mentions are resolved on the server.** `apps/server/src/mentions.rs`
  builds a token → name index from members, contacts and earlier
  `sender_name`s (LID ↔ phone twin included) and stores `mentions: [{token,
  name}]` (`mentions_enc`) on the message; edits resolve too.
  `notification_text` never prints a wall of digits: an unknown token becomes
  `@1254…`, or `+420…` when it looks like a phone. Mobile's `lib/mentions.ts`
  resolves what the server did not (`mentionSegments`, `mentionSnippet`), and
  the reply quote uses `mentionSnippet`.
- **A group row is labelled by its sender, not by the chat title.**
  `apps/mobile/lib/sender-label.ts` drives per-sender labels and grouping.
- **Stickers render as stickers.** Their own `webp`, aspect-correct, max 148 dp,
  with a compact retry state instead of a full-width grey box.
- **One heart burst, never two.** `components/reaction-burst.tsx` +
  `lib/reaction-burst.ts` run a four-phase timeline for a quick reaction and
  subscribe to a single overlay in `_layout.tsx`, so a second burst replaces
  the first instead of stacking; reduced-motion is honoured.
- **A design picker on first launch.** `app/(auth)/welcome.tsx` +
  `lib/onboarding.ts` offer the four appearance modes and remember
  `ppipac-onboarded.txt`; `applyAppearanceMode` no longer clobbers
  `ppipac-palette.txt` when it applies a mode.
- **The composer keeps your trailing space.** `lib/composer-draft.ts` stores
  drafts verbatim and trims only on send, so a space before the next word is no
  longer deleted while typing. Clipboard paste and the reply-quote colour on
  our own bubble come with it.
- **Pairing says what is happening.** Countdown, auto-refresh of the 60 s code,
  "Open WhatsApp", the heads-up notice, and `POST /api/v1/whatsapp/stop` for an
  abandoned attempt.
- **An unavailable message looks like one.** A message the bridge could not
  fetch renders as a small grey system row, not an empty bubble.
- **Desktop points at the real server.** `DEFAULT_SERVER_URL` is
  `https://ppipac.solta.tech`.
- Polls and receipts behave as in 0.6.1 (retry `425`, delivery only moves
  forward); this batch re-ships them, it does not change them.
- **Docs:** `docs/PARITY.md` (per-surface matrix + the 15-batch queue),
  `docs/INSTAGRAM-REFERENCE.md`, `docs/LID-MERGE-PLAN.md`,
  `docs/REVIEW-1-CRITIQUE.md`, `-2-REBUTTAL.md`, `-3-VERDICT.md`. LID duplicate
  chats are **planned, not merged**.

### Mention names: `@125413296730353` became `@Jakub Sixta` (2026-12-14)

Server **242 passed + 1 ignored**, mobile **655 across 46 files**.

- **The bridge sends no mention metadata.** A WhatsApp mention arrives only as
  `@<user part>` inside `text`; the JID list in `contextInfo.mentionedJid` is
  dropped. The names live in the server: member rows, contacts, and the
  `sender_name` of earlier messages in the chat (the only source for LID-only
  group metadata).
- **Ingest resolves and persists.** `apps/server/src/mentions.rs` builds a
  token → name index (LID ↔ phone twin included), rewrites known `@token`s and
  stores `mentions: [{token, name}]` on the message (encrypted like text).
  Edits resolve too.
- **Banners never print a digit wall.** `notification_text` shortens an
  unresolved token (`@1254…`, or `+420777627319` when it looks like a phone).
- **Mobile has a pure resolver** in `apps/mobile/lib/mentions.ts`
  (`mentionSegments`, `mentionSnippet`, `buildMentionIndex`), used by
  `linkify`, `messageSnippet` and the chat's name index.

### 0.6.1: ticks that move, a pairing code that lives long enough, a clipboard paste, a bolder ring (2026-12-14)

Full matrix green on `beta`: server **236 passed + 1 ignored**, mobile **551
across 40 files**, WhatsApp bridge **122 across 14**, chat bridge **112 across
10**, Meta bridge **59 across 8** (now in the local matrix too), web **209
across 19**, desktop **110**.

- **Receipts move because the server stopped refusing them.** The bridge sent
  `chat_remote_id` as the device-suffixed JID while the row was stored under the
  canonical one, so every receipt answered `404 chat not found` and ticks sat on
  `pending`. The server now canonicalises the JID, resolves an event's message
  by its own `remote_id` (falling back across chats), promotes delivery status
  forward only (`pending` never overwrites `read`), answers an unknown receipt
  as `200` no-op (it can refer to history this device never imported), answers
  an unknown reaction/edit target as `425 Too Early` so the bridge retries after
  the message event lands, and answers an unknown kind as `400` naming the kind
  and why the data was rejected. Known kinds this build does not model (stories,
  calls, channels) are acknowledged so the dispatcher stops retrying them.
  `services/whatsapp-bridge/src/events.ts` delivers with `concurrency: 1`,
  retries `408/425/429` and a missing response, and logs the server's
  `error.code` / `error.message` instead of a bare status.
- **The code lives about a minute; the socket lives 160 s.** Baileys sends one
  60 s QR ref then five 20 s refs before `QR refs attempts ended`
  (`node_modules/baileys/lib/Socket/socket.js`, `genPairQR`), so the login
  socket closes 160 s after the first `qr` update whatever the person is doing
  on the phone — exactly the `.run/bridge.log` attempt that issued a code at
  10:35:09 and errored at 10:37:49. whatsmeow says the same and adds that the
  code's exact expiry is unknown, bounded by that socket. WhatsApp's own
  linking screen says "about a minute", so `PAIRING_CODE_TTL_MS` is **60 s**
  (was an invented 4 minutes), single constant in
  `services/whatsapp-bridge/src/whatsapp/pairing.ts`.
- **The screen counts down and renews itself.** `lib/pairing.ts` turns
  `whatsapp.pairing_code` into `{code, shownCode, secondsLeft, expiring,
  expired, refreshKey}`; the code is large, monospace, tap-to-copy
  (`Copy code`), the countdown is read out politely, and at 15 s left the app
  asks the bridge for the next code once per code (`shouldRefreshPairing`).
  At zero the old code is removed from the screen and the panel says a new one
  is on the way, with `Get a new code` as the fallback.
- **A dead attempt is stopped, not left in limbo.** New
  `POST /api/v1/whatsapp/stop` refuses to touch a connected account and
  otherwise calls the bridge's `session stop`. The connect screen calls it when
  the attempt is abandoned (leaving the screen, "Use another number"), which is
  the `session stop` → `start` pair the log shows working.
- **Failures say what to do.** The bridge now reports `last_error_code`
  (`pairing_expired`, `pairing_rejected`, `pairing_wrong_number`,
  `pairing_rate_limited`, `pairing_unavailable`, `device_removed`,
  `logged_out`, `network`) next to a full sentence, and a close during a
  phone attempt no longer reconnects into "logging in" with the half-paired
  identity — it wipes the credentials and ends the attempt as
  `pairing_expired`. The app maps the code to title/body/action (new code,
  edit the number, or QR), so no screen ever shows a bare "something went
  wrong" of ours.
- The QR path keeps its old timers, events and failure handling: a QR socket
  that drops still reconnects.
- **A photo on the clipboard can be pasted.** Android's `Paste` only works for
  content types the focused `EditText` advertises, and a React Native
  `TextInput` advertises text only — so the system refuses and shows its own red
  toast before any JS runs. What JS can do is read the clipboard itself:
  `expo-clipboard` 58's `hasImageAsync()` is a MIME check (no bytes) and
  `getImageAsync()` decodes the image. `lib/clipboard-image.ts` splits the pure
  decision (`clipboardOffer`, `MAX_CLIPBOARD_IMAGE_BYTES` = 16 MiB of decoded
  image) from the native read and cache write; the composer probes on mount,
  when the sheet opens and when the app returns to the foreground, shows a
  "Paste photo" chip and a sheet row, and sends through the existing gallery
  upload path. A `content://` clipboard entry is explained in the row instead of
  silently dropped. No native module was added: `expo-clipboard` was already
  installed.
- **The ring is a wave you can see.** `M3_WAVE.amplitudeRatio` is 0.8 × stroke
  (Material's 0.4 is a 4 dp figure that fuses the crest and trough bands at the
  update ring's 10 dp stroke), 36 samples per wave instead of 18 so a crest is
  a sine and not two segments meeting at a spike, `strokeLinejoin="round"`, and
  the amplitude tapers over the last quarter wavelength at each end so the wave
  starts and ends as a point on the circle; a closed ring has no ends and keeps
  full amplitude. `WAVE_LIMITS` clamps a silly amplitude, wavelength or slope,
  and `ringInnerRadius()` derives the text-safe inner radius the update screen
  now uses instead of the old `1.8 × stroke` guess.
- Docs for this batch: `docs/BRIDGE-VERIFY-WHATSAPP.md`,
  `docs/BRIDGE-VERIFY-INSTAGRAM.md`, `docs/WHATSAPP-REFERENCE.md`,
  `docs/APPEARANCE-V2.md`, `docs/BEEPER-REFERENCE.md`.

Honest limits:

- WhatsApp's own phone-side error ("couldn't link device") is WhatsApp's copy;
  we can only report what the socket tells us.
- An expired code and a rejected one look the same from here; the app offers
  both "get a new code" and "the number was right", it cannot tell which.
- A `content://` clipboard copy (a file shared from a file manager) cannot be
  decoded by `getImageAsync()`; the row says so rather than failing later.
- The red system paste toast stays until a native `EditText` advertises
  `image/*`; the chip is a workaround, not a replacement.
- **Instagram cannot be linked at all.** `instagram-private-api` 1.46.1 is the
  last release and its first login call (`qe/sync`) returns 404; Graph mode is
  implemented in `services/bridge-meta` but not offered in the UI.

### 0.6.0: appearance variants, WhatsApp structure, gallery picker, photo viewer, honest polls, resumable updates (2026-12-14)

Full matrix green on `beta`: server **228 passed + 1 ignored**, mobile **502
across 38 files**, WhatsApp bridge **96 across 12**, chat bridge **112 across
10**, web **209 across 19**, desktop **110**. Native release: **`versionCode`
35 → 36**, **`runtimeVersion` `0.5.0` → `0.6.0`** (it is a literal in
`app.json`, not a policy). The new APK ships `expo-media-library` and
`expo-video-thumbnails` and the `READ_MEDIA_IMAGES` / `READ_MEDIA_VIDEO`
permissions; **APK 35 devices are not offered the 0.6.0 JS** because their
runtime version is `0.5.0` and the OTA manifest is served per runtime.

- **Appearance is structural now, not just paint.** `lib/variant.ts` is one
  flat object a component reads instead of testing `mode === "whatsapp"`; every
  key has a ppipac default (bubble r16, 82 % width, pad 11/8/10, row 68 dp,
  avatar 44 dp, chip 36 dp, composer 44/44) and a mode is a `Partial` merged
  shallowly, so a mode that forgets a key renders ppipac, never a broken
  hybrid. WhatsApp mode changes: bubble **r10, no tail** (the previous 4 pt
  tail corner is `0`), padding **10/6/6**, **79 %** max width, line box **20**
  (from 22), inline meta with `META_GUTTER` air, read ticks **`#53BDEB`**
  (`MEASURED_READ_TICK`, literal from the shipped colour table — not the mode
  accent), inbox row **77 dp** with a **49 dp** avatar, no dividers, sender
  prefix on group rows, time painted in the accent while unread, **wordmark**
  header instead of a search field, chips **32 dp**, composer **48 / 48**.
  WhatsApp Night palette measured in 2.26.48.78: wall `#0A1014`, list
  `#111B21`, incoming `#20272B`, outgoing `#144D37`, accent `#21C063`.
- **Appearance settings have an index and subsections.** Mode, scheme and the
  gallery are separate rows; `components/appearance-preview.tsx` shows four
  live preview cards, one per mode, drawn from the same variant object the real
  chat uses (it still hardcodes 10/8/11 bubble padding — see TODO).
  `lib/scheme.ts` adds **System / Light / Dark** and every mode has a light
  palette; the scheme is resolved once at bundle load, so the whole app
  repaints together and a device theme flip lands on the next reload, not live.
- **The chat scroll follows the newest message.** The list is inverted, so
  `scrollToIndex(0)` is the bottom: sending while at the tail pins to the new
  bubble, and only at the tail — reading history is never yanked. The composer
  is docked *over* the list and its measured `onLayout` height (plus the
  composer box's own banner/attachment strip) is the list's bottom padding
  (`COMPOSER_TAIL = 8`, base 50), so nothing is guessed twice.
- **Composer geometry comes from the variant:** one pill with attach and camera
  inside, the round action button outside, WhatsApp-sized only in WhatsApp
  mode. **Swipe-to-reply respects direction:** right in LTR, left in RTL; the
  wrong side and a mostly-vertical drag never move the row or fire a reply.
- **Gallery picker is in-app** (`app/(app)/picker.tsx`): 3-column newest-first
  grid, numbered selection, album chooser, right-edge drag rail for fast
  timeline scroll, permission state machine in `lib/media-picker.ts` and a
  `MediaPicker` modal for the in-chat case. It resolves the composer's promise
  with the same `UploadAsset[]` the system picker returned. **HD is omitted**:
  `uploadAsset → api.uploadMedia` has no quality flag, and a button that cannot
  change the file would lie.
- **Photo viewer pinches, pans, double-taps** (`components/ui/zoomable-image.tsx`
  over the worklet math in `lib/zoom.ts`, so the shipped gesture and the tested
  gesture are one function). Save/Share is gated by `lib/media-actions.ts`:
  before the one view is spent there is nothing to export; after it, export
  follows `archive.keep_view_once`.
- **Polls are honest about what they know.** Session-backed votes support
  re-vote and cancel (single choice replaces, tapping the current one clears,
  multi toggles; an empty ballot is a retraction that reaches WhatsApp), and a
  tally the server did not fully see is `counts_partial: true` instead of a
  confident number. The card says so. A poll with no message secret stays
  **"Votes hidden"** — the vote is kept locally but cannot leave the server.
- **Updates resume.** `lib/update-resume.ts` persists the byte offset keyed by
  URL + `versionCode` + `sha256`, so a restart continues the same file and a
  new build never appends into an old partial. Server `Range` support is what
  makes it safe: `bytes=<offset>-` answers **206** with `Content-Range` and
  `Accept-Ranges: bytes`; a server that ignored the header would hand back a
  full `200` and the append would corrupt the APK — the client checks
  `Accept-Ranges` first. The ring (`lib/update-ring.ts`) is clamped to 0..1 and
  never prints `41.0 / 40.0 MB`.
- **Server:** `Range` on `/downloads/*` (206/416, clamped, single-range only —
  multi-range falls back to the whole file) and the view-once `?open=1` gate on
  thumbnails, so a blurred preview costs no view and the deliberate tap does.
  **Bridge:** poll updates handler, `counts_partial` for polls it cannot count,
  empty-ballot retraction. Docs: `docs/WHATSAPP-REFERENCE.md`,
  `docs/APPEARANCE-V2.md`, `docs/BEEPER-REFERENCE.md`.
- **Honest limits in WhatsApp mode:** it is still colour-only for **links,
  mentions, sender names, reactions, day chips, the FAB and the chat header**.
  `"settings.rows"` is declared but no settings screen reads it yet.

### 0.5.1d: votes that reach WhatsApp, tight bubbles, view-once previews, settings index (2026-12-14, in the tree)

Verified on `beta` with the full matrix green: server 227 passed + 1 ignored,
mobile 345 across 28 files, WhatsApp bridge 90, chat bridge 112, web 209,
desktop 110. JavaScript and Rust only — no native module, permission or asset —
so the shipped APK keeps working and only the OTA bundle changes. **One
ordering rule:** the view-once gate needs server and bundle together (below).

- **A ballot now reaches WhatsApp, not just ppipac's database.** The session
  path in `vote_message` accepts WhatsApp when the source advertises
  `supports_bot_voting()`, the chat has a `remote_id` and the message has a
  `message_remote_id` — all three, no fallback. It calls the new
  `BridgeClient::vote` (`POST /sessions/:userId/messages/vote`), which the
  WhatsApp bridge forwards to Baileys' `pollUpdateMessage` under the poll's
  original message secret. `storage.get_remote_id` no longer errors on a SQL
  `NULL`: the row decodes to `None` and an empty string is treated the same,
  so a local-only message simply skips the network branch. On the phone,
  `lib/poll-error.ts` turns every rejection into one short sentence —
  `unsupported_capability`, `poll_closed`, `already_voted`, `bad_request`,
  `bridge_unavailable`, `account_not_found`, 401/423/502, offline and timeout —
  and the card never prints the server's own message (5 tests). Two caveats
  are real: polls **created** from ppipac are still local, not WhatsApp-native;
  and a vote can still silently not leave the server when the bridge no longer
  holds the message secret (reconnected session, poll from history). The
  server keeps the ballot either way and marks a partial tally as before.
- **The timestamp hugs the text.** `lib/bubble-meta.ts` decides, from the
  measured last line (`onTextLayout`) and the measured meta row, whether the
  time can sit at the right edge with `META_GAP = 4` px of air; three
  placements cover the outcomes — `row` (single line, time on it), `float`
  (multi-line, time in the empty bottom-right corner) and `stacked` (its own
  line, the safe default). Everything unmeasured, empty or non-finite answers
  `stacked`, so a bubble settles once from safe to tight and never overlaps;
  RTL/centred last lines disqualify the float. 12 geometry tests; React Native
  has no CSS float, so the row is absolutely positioned rather than flowed.
- **View-once media previews before it is spent.** A new message can show a
  blurred thumbnail (`expo-image`'s `blurRadius`, no new native dependency)
  without spending the view; the full file is fetched only on the deliberate
  tap. `lib/media-preview.ts` is the pure state machine behind that bubble
  (`blurred` / `normal` / `consumed` / `placeholder`, 7 tests), and an opened
  view that was kept renders as the archived copy. The server allows the
  bounded thumbnail for an unopened incoming view-once, but `download_media`
  answers **403** without `?open=1`; with it, the response marks the media and
  message viewed, broadcasts `message.updated` and serves the bytes, and a
  second attempt is **410**. Push banners still refuse view-once entirely
  (`notify_message_picture`), and `apps/web` now passes `open=1`. Caveats: this
  gate is server + app **together** — a phone on the old bundle gets 403 when
  it opens a view-once message; and `archive.keep_view_once` defaults to `true`
  in `prefs.rs`, so an opened view-once photo stays visible as the archived
  copy unless the user turns that preference off.
- **Settings is an index, not a 1 200-line screen.** `app/(app)/settings.tsx`
  is now nine rows in three groups (Personal / App / Advanced), each opening
  `app/(app)/settings/[section].tsx`; the mapping lives in
  `lib/settings-sections.ts` (11 tests) so a row's summary cannot disagree with
  the screen it opens, and `lib/use-settings-preferences.ts` holds the shared
  preference state. The section components moved under
  `components/settings/`. New titles are English literals where no translation
  key existed; that is deliberate and listed as follow-up, not hidden.
- **Group members are real rows.** New `components/member-sheet.tsx`, opened
  from tappable rows in `details-sheet.tsx`, with **Copy number** and
  **Copy handle** actions. There is deliberately **no "Message" action**: the
  current stack cannot open a WhatsApp 1:1 from a member row, and a button that
  pretends it can is worse than no button.
- **The inbox avatar zooms.** `components/avatar-viewer.tsx` now does a
  shared-element zoom with an optional source `rect`; `chat-avatar.tsx`
  measures itself and the inbox passes `enlarge`. Chats that never pass a rect
  still open the viewer, just without the shared transition.
- **The APK download resumes instead of restarting.** `downloads.rs` answers
  single byte ranges: `206` with `Content-Range`/`Content-Length`, `416` with
  `Content-Range: bytes */<len>`, a 64 KiB streamed body that only seeks and
  caps the read, and `Accept-Ranges: bytes` on every answer (multi-range is
  ignored and served whole, per RFC 9110). On the phone
  `lib/update-resume.ts` (21 tests) keys a partial by URL + `versionCode` +
  `sha256`, stores the offset and file URI in SQLite, and `lib/app-update.ts`
  adds a `paused` phase with a Resume button. Before continuing it sends a
  `HEAD` and requires `Accept-Ranges: bytes`, distinguishing `missing` from
  `unreachable`; a server that ignores `Range` would otherwise append the whole
  file to the partial and produce a corrupt APK. No APK rebuild and no
  `latest.json` bump were needed for this batch.
- **Docs.** `docs/APPEARANCE-V2.md` audits what a mode actually reaches — 23 of
  26 tokens are still dead in "Beeper" mode — and `docs/BEEPER-REFERENCE.md`
  records Beeper Android 4.69.0 / versionCode 1744168596 measurements
  (screens 1080×1920, split APKs) as the reference for closing that gap. No app
  code changed for either.

### 0.5.1c: a Material 3 ring, a thumb-sized menu, chat that stays put, and an app that opens offline (2026-12-13, in the tree)

Verified on `beta` with the full matrix green: server 216 passed + 1 ignored,
mobile 289 across 23 files, WhatsApp bridge 88, chat bridge 112, web 209,
desktop 110. JavaScript only — no native module, permission or asset — so the
shipped APK (versionCode 35) already carries it and only the OTA bundle changes.

- **The progress ring is a real Material 3 wavy indicator now.** The updater's
  ring draws a plain circular track cut back around the active arc, and a wavy
  arc that travels one wavelength per second. The number of crests is quantised
  to a whole number around the circumference (Material's
  `max(5, round(2πr/λ))`), so they never crowd at the seam; the wavelength is
  15/48 of the container and the amplitude 0.4× the stroke, both quoted from
  `androidx`. Determinate progress eases in over 300 ms; indeterminate uses
  Material's 6 s cycle — sweep 10 %→87 %, four eased 90° steps on top of three
  turns — and lies still when the system asks for reduced motion. The path is
  rebuilt inside `useAnimatedProps` from shared values, so it stays on the UI
  thread at a capped 30 fps with no React render per frame.
  - **Two honest deviations from M3:** the wave is a sampled sine, not a
    `RoundedPolygon` star pushed through `Morph`; and the amplitude is tapered
    to zero at both ends of the arc (ours) so the wave leaves and rejoins the
    track tangentially, where Material keeps it uniform. The borrowed constants,
    upstream URLs and the deviation list are in
    [`docs/OSS-BORROW-PROVENANCE.md`](docs/OSS-BORROW-PROVENANCE.md), the file
    the audit asked for.
- **The FAB speed-dial is built to actual thumb sizes.** A 60 dp button in the
  signal colour opens a stack of 48 dp action pills with 20 px icons and a body
  label, a tinted shadow and a staggered spring that rises from the bottom,
  nearest pill first; the paperclip crossfades and rotates into a cross as the
  stack unfolds, and closing gets out of the way with a quick timing curve.
  Reduced motion jumps straight to the end state. The two new strings
  (`compose.open`, `compose.close`) exist in all 10 locales.
- **Chat stops jumping away after a send.** Root cause was FlashList v2's
  `applyOffsetCorrection`: in an inverted list it honours only
  `maintainVisibleContentPosition.disabled`, so the default anchor kept the
  *previous* first row in place and pushed the new bubble below the fold. The fix
  is declarative — `autoscrollToTopThreshold: 48`, which keeps the anchor while
  a reader is up the history but snaps to the newest message when they are
  within about one bubble of it — plus an `onContentSizeChange` belt that
  re-pins when the list actually grows. The old `requestAnimationFrame` →
  `scrollToIndex` race is gone; sending from up the history still jumps to the
  new bubble on purpose.
- **The composer no longer hides under the keyboard.** React Native's
  `checkForKeyboardEvents` reports `imeInsets.bottom - barInsets.bottom`, i.e. it
  subtracts the navigation bar, so the app was short by exactly the bar under
  edge-to-edge. `keyboardCoveredHeight()` recovers the true covered area from
  `endCoordinates.screenY` (bounded so a stale value cannot pad a whole screen),
  and `useKeyboardCoveredInset()` feeds it to the chat screen and composer. The
  old `useKeyboardInset` remains for containers that already exclude the bars.
- **The app opens offline instead of dead-ending.** A failed restore now offers
  **Continue offline** (only when a stored session exists) and opens the cached
  chats; the inbox and every open chat carry a calm
  `Offline · last synced 14:32` banner with a Retry that probes first. Actions
  that need the server say so where they were attempted ("You're offline.
  Sending needs a connection."), the draft is preserved and nothing is queued for
  later. Classification is an allowlist — only `network_error` / `timeout` mean
  offline, never a 401 or a 503 — and there is no NetInfo dependency, so the
  honest blind spot is that an idle app learns it is offline on the next request.
- **Docs.** `docs/OSS-BORROW.md` records the audit behind all of this: what is
  portable (tokens, geometry, HCT maths), what is a trap (any Compose library,
  GPL/AGPL app source, whole design systems) and a gain ÷ effort shortlist.
  `AGENTS.md` now says watermarks are for files outside `~/ai_slop` only; inside
  the sandbox, new files carry none.

### 0.5.1b: appearance, polls that work, mute that works, and a Beeper-shaped banner (2026-12-13, in the tree)

Verified on `beta` with the full matrix green: server 216 passed + 1 ignored,
mobile 243, WhatsApp bridge 88, chat bridge 112, web 209, desktop 110.
The 0.5.1 entry below it also landed in this tree; where the two overlap this
entry says so instead of repeating the description.

- **Four appearance modes look like four different apps.** `ppipac`, `beeper`,
  `whatsapp` and `instagram` on mobile, web and desktop. Web and desktop carry
  a light and a dark variant for each; mobile reuses the existing palette
  switcher and pins the palette an imitation mode needs. Each mode owns its
  bubble tokens (radius and tail, padding, incoming/outgoing fill and ink,
  link ink, timestamp ink, sender name, reaction-chip surface, wall) rather
  than borrowing the shared `colors`. Every mode is a measured colour study,
  not a clone: no logo, wordmark, icon or font. `lib/appearance.test.ts` on
  both clients checks WCAG contrast for each ink/surface pair, so a pretty
  colour that cannot be read fails the suite.
- **Native WhatsApp polls now vote end to end.** The bridge seals a
  `pollUpdateMessage` with the poll's `messageSecret`, relays it through
  Baileys (`poll-vote.ts`), and applies every incoming ballot it sees
  (`applyBallot`). The server accepts the vote, keeps the network tally, and
  stops recomputing native polls from its own single ballot; it flags
  `counts_partial` when the tally is only what this instance saw (poll from
  history, bridge reconnected), and the clients say "· partial" instead of
  pretending `0 votes` is the truth. The ballot is one tap for a single
  choice, keeps an explicit send for multiple choice, and has exactly three
  affordances: `vote` (tap does something), `settled` (already voted here;
  the marker is history, not a control) and `read_only` (closed, expired, or
  the source cannot vote). Same card and same rules on mobile, web and the
  iced desktop client.
- **Mute actually mutes.** Effective mute is `muted || muted_until > now`
  (`models::muted_at`); `notify_incoming` drops a muted chat before either
  transport is touched, so ntfy and FCM are silenced together. The bridge
  reports WhatsApp's `chat.muteEndTime` on every chat event (`null` means
  "not muted", not "no information"), the server stores it in `muted_until`
  next to ppipac's own `muted` flag so a sync cannot clear a mute the user
  just set, and an outbound PATCH goes back to WhatsApp via `chatModify`
  (`muteEndTimestamp` is absolute epoch milliseconds, `null` unmutes). The
  UI offers mute/unmute and marks a muted row with a bell-off in the lists.
  Note what is *not* there: no duration picker in the clients nor a
  "muted until" countdown — the API carries `muted_until`, the shipped
  surfaces only show the effective state.
- **Notifications are Beeper-shaped and carry ppipac's own sound.** FCM is
  data-only now, so the Firebase SDK cannot paint the banner first; a
  `MessageNotificationService` of our own (config plugin
  `with-message-notifications.js`, replacing expo's service in the manifest)
  builds it: conversation photo as the large icon on the left, an image
  attachment as the promoted big picture on the right (Android 12+
  layout), tap opens the chat. The `messages-v2` channel carries
  `res/raw/blub.mp3`. Banners read the attachment through a signed
  `/media/{id}/thumbnail` route that refuses view-once media without an
  explicit reveal. versionCode 35; the native service and the sound are the
  reason this one needs the APK, not just an OTA bundle.
- **Chat polish.** Beeper-ish bubbles with the tail on the last line,
  reaction chips tucked under the bubble instead of floating over the text,
  and a poll card that asks a question instead of apologising for the
  backend. Scroll reversal no longer stutters: rows keep stable props, older
  pages only load once the user is actually near the top, and
  `drawDistance={400}` gives the inverted list room to breathe. The
  `⌄ Latest` pill from 0.5.1 rides this fixed path.
- **Settings, clip pal, docs.** The nine-cluster settings screen from 0.5.1
  gains real Appearance and Notifications rows. Clip pal is a normal ppipac
  account and a normal chat — no special-cased card. New documents:
  `docs/CHAT-PARITY.md`, `docs/CHAT-PARITY-DISCORD-INSTAGRAM.md`,
  `docs/BEEPER-MIGRATION.md`, `docs/WEB-LARAVEL.md`.
- **Two files, two jobs, one navigation rule.** `TODO.md` is now only the
  open list and `DONE.md` (this file) the shipped record; `AGENTS.md` tells
  agents to jump with `z pp`/`z apps/...` rather than paste the 44-character
  path with spaces and parentheses.

### 0.5.1 batch: Discord without a token, Instagram with 2FA, names and a way back (2026-12-13, in the tree)

Verified in the working tree on `beta`; not yet committed when this was written.

- **Instagram signs in as the person again.** The source advertises the
  personal path (`username`, `password`, tagged `when: "user"`) next to the
  Graph-token path (`when: "bot"`), `/sources` validation honours the tag, the
  app defaults to the personal path and asks for the 2FA code as soon as the
  account exists. The bridge already spoke the 2FA/checkpoint protocol
  (`instagram-user/login.ts`), only the client hid it.
- **Discord can be connected without pasting a token.** Username + password
  logs in through `/api/v9/auth/login`, a `{mfa:true}` answer becomes the
  normal `code_sent` step ("Discord wants your 6-digit 2FA code") and
  `/auth/mfa/totp` finishes it; a captcha demand is reported honestly and
  points at the QR path. The QR path is the real remote-auth flow: X25519
  keypair, `encoded_fingerprint`, `remote-auth` ticket, the remote-auth
  gateway socket and a libsodium sealed box, yielding `{mode:"user",
  user_token}` which the server persists and restarts the session with. No
  ban-risk checkbox: the sign-in is a normal password + code or a scan.
  - Server: `run_account_login` accepts Discord, `POST|GET
    /api/v1/accounts/{id}/login/qr`, `DISCORD_CREDENTIALS` optional and
    mode-tagged. Bridge: `discord-login.ts`, `discord-qr.ts`, `manager`
    routing, `login/qr` routes. Clients: mobile sheet + form, web dialog, iced
    desktop panel. Tests: server 203 + 1 ignored, bridge 112, web 161,
    desktop 65 + 17, mobile 198.
- **Group mentions show a name, not a JID.** `linkify` takes an optional token
  → name map; the chat screen builds it from the member list and from anyone
  who has written in the chat (older group metadata often arrives without
  names), so `@88076978274335` reads `@Míša`. `mentionToken` mirrors the
  server's JID/lid rule.
- **Profile photos enlarge.** A tap on the chat header, the contact sheet's
  photo or a group sender's avatar opens it full screen (`AvatarViewerProvider`
  + `components/avatar-viewer.tsx`); initials have nothing to enlarge and stay
  quiet.
- **A way back to the newest message.** Scrolling up shows a `⌄ Latest` pill
  above the composer; it slides back to offset 0 of the inverted list with a
  150 ms fade+slide and respects reduced motion. Threshold flips state only
  once, never per scroll frame.
- **Settings reads as a list.** Nine clusters (Account, Chats, Appearance,
  Notifications, Preferences, Automation, Backup, This device, Danger) with
  label → value rows and hairline separators; status words appear only when
  something needs attention.
- **A path for the Laravel question.** `docs/WEB-LARAVEL.md` inventories the
  Next.js client (26 621 lines), proves the vault crypto is byte-identical
  under PHP's libsodium (and names the two hard blocks), estimates 90–154
  person-days and recommends not porting; a static export of the existing app
  is the cheap path if the goal is only "no Node in production".

## Done and verified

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
- `/dl` now redirects to `/downloads/ppipac-mobile-latest.apk`; the live
  Caddy was reloaded through the container (`docker exec solta-web caddy
  reload`) and the redirect was verified with `curl` (302 → latest APK).

### 0.3.2 work in progress (2026-12-05)

Requests that drive this batch, in the user's words where it matters:

- Encrypted mode should use the **account password** by default, not a
  separate vault PIN ("hash passwordu spíš"). Plain mode stays available.
- Make the “pp” letters read as **glasses** in the logo.
- Default server URL should be `https://ppipac.solta.tech`; the URL field
  should suggest it. Both `ppipac.solta.tech` and `pipac.solta.tech` must
  work, over IPv6.
- Merge the “Clip Space” promise set, including **ppipac user ↔ ppipac user
  messaging without WhatsApp**.
- Put **updates and build/download links on the clipspace page**.
- Ship the professional-grade extras: **many languages**, an in-app
  “suggest a better translation” flow, and **legal pages** (privacy, terms,
  third-party licenses, storage, AGPL notes) fit for a public EU product.
- Everything goes into the public AGPL repo; keep logging work in `TODO.md`.

Landed locally and verified:

- **Password-derived vaults (default).** `KekSource = "pin" | "password"`
  in `packages/contracts`; `VaultKdf.kek_source` is persisted and validated
  in the server and the iced core. `createVault(..., source)` and
  `vaultKekSource()` exist in client-core and web crypto. Mobile tracks
  `kekSource`, auto-unlocks password vaults at sign-in, and registration no
  longer asks for a PIN. Web `prepareVault` now wraps with the account
  password, `login` auto-unlocks `kek_source = password` vaults, the register
  and setup pages drop the PIN fields, the unlock page labels the field
  “Account password” for password vaults, and the storage-mode copy says
  there is no separate PIN. Legacy PIN vaults still unlock through the PIN
  path. Client-core vault tests and web `instance.test.ts` pass; web
  typecheck green.
- **Server-local messaging (no WhatsApp).** New `apps/server/src/local.rs`:
  a `ppipac:lobby` chat is created for every account once the instance has
  more than one user; `send_message` short-circuits local chats so no bridge
  is called; the sent message is copied into every other account’s own
  encrypted storage with `remote_id = ppipac:msg:<id>` (so retries cannot
  double-post). Copies for a locked vault wait in a bounded in-memory queue
  (500/user) and are flushed on unlock. `ChatDto` reports source `local` for
  legacy/local chats; bootstrap and `/chats` ensure the lobby exists.
  New test `lobby_messages_reach_every_account` (alice sends, bob gets
  exactly one `Incoming` copy attributed to alice, alice does not get a
  duplicate). Server suite now **147 passed**.
- **Mobile server URL.** `DEFAULT_SERVER_URL` is
  `https://ppipac.solta.tech`; `normalizeServerUrl` lives in
  `apps/mobile/lib/server-url.ts` and defaults public hosts to `https://`,
  LAN/loopback to `http://`. Five unit tests added; typecheck green.
- **Domains/TLS.** `ppipac.solta.tech`, `pipac.solta.tech` and
  `clipspace.solta.tech` all serve the app with valid Let’s Encrypt
  certificates. Public reachability is **IPv6-only**: external IPv4 is
  blocked by CGNAT (ISP router WAN `10.228.140.85`), and the host's IPv6
  default route had to be restored by hand after `dhclient` cleared
  `accept_ra` (see the deployment item below). Clients without IPv6 need the
  Cloudflare quick tunnel (`trycloudflare.com`, IPv4) until a real public
  IPv4 exists.

- **Legal & licensing layer** (done, verified): `docs/legal/PRIVACY.md`,
  `TERMS.md`, `STORAGE.md`, `AGPL.md` and a generated `THIRD-PARTY.md`
  (2,003 lines from the real lockfiles; `scripts/licenses.py --check`).
  Real findings: `LICENSE` is genuine AGPL-3.0; JS manifests now declare
  `AGPL-3.0-or-later`; `libsignal@6.0.0` (GPL-3.0, WhatsApp bridge) is the only
  strong-copyleft runtime dep; `sharp/libvips` LGPL, `lightningcss`/`option-ext`
  MPL, `caniuse-lite` CC-BY, `node-forge` BSD — all documented with
  obligations. Web gets `/legal/privacy`, `/legal/terms`,
  `/legal/third-party`, `/legal/storage`, `/legal/agpl`, links in the auth
  footer and settings. Typecheck, 112 tests and `next build` pass. The docs
  are honest templates: the operator must fill in identity, contacts,
  retention, hosting country and the AGPL source offer before publishing.
- **ClipSpace showcase** (`~/ai_slop/clipspace-web`, clone of
  `clipspace/clipspace-web`) updated with a `#builds` section, working APK/
  manifest/web/releases/source links, honest shipping-vs-planned status,
  lobby mention and corrected E2EE wording; lint and `next build` green.
  Not pushed or deployed.

Delegated to subagents (in progress; not yet verified or committed):

- **i18n (done, verified)**: typed English source dictionary mirrored into
  `en, cs, de, es, fr, it, pl, pt, ru, uk` for web and mobile. Locale
  detection (`localStorage`/`navigator.language`, device `Intl` on mobile),
  persisted choice, language switchers on auth/settings, and a
  “suggest a better translation” flow that opens a prefilled GitHub issue
  (no telemetry). Auth, setup, login/register/unlock, chat list, composer,
  settings and shared client errors are translated; `docs/I18N.md` documents
  keys, fallbacks, adding a language and the remaining untranslated screens.
  Web typecheck + 112 tests; mobile typecheck + 62 tests.
- **Logo**: new “pp as glasses” mark that is also bent from a single paperclip
  wire, matching ClipSpace's brass/racing-green palette, regenerated PNG/app
  icons via `brand/render.mjs` (sharp), wired into web/mobile/desktop.
- **Design language (done, verified)**: ppipac now shares ClipSpace's racing
  green / cream / brass palette and Bricolage Grotesque + Instrument Sans.
  Web remaps `--color-*` dark-first (the light media query is gone) and loads
  both faces through `next/font/google`; mobile 0.3.1 loads the
  `@expo-google-fonts` pair; desktop mirrors the palette and the 6 px control
  radius. Controls 6 px, cards 12 px. Web typecheck + 112 tests + build;
  mobile typecheck + 62 tests; desktop `cargo check` + 10 tests.
- **Local messaging UI/docs**: done and verified — `local` source badge and
  metadata in the contracts, capability-gated composer, lobby empty state and
  header hint on web/mobile, `docs/LOCAL-MESSAGING.md`; 111 web tests, 46
  mobile tests, 29 client-core tests, desktop core 57 + 15, lobby server test
  green. Remaining gaps: text-only fan-out, no reactions/replies/edits, local
  chats still report bridge capabilities server-side, queued copies are lost
  on restart while a vault stays locked.

## Beeper-style user sessions (0.3.2, in progress)

Requested after the bridge review: “not bots — log in with my own account, the
same API endpoints the real apps use, several apps in one GUI”. Beeper itself
achieves this with the mautrix bridge family, so ppipac now mirrors that model:
a per-account `mode` (`bot` = official bot/OAuth, `user` = your own account).

Landed in the shared layer (verified: `cargo check -p ppipac-server`):

- `CredentialField.when` (`bot`/`user`/`null`) in Rust, TS contracts and
  OpenAPI; `validate_credentials` only enforces the selected mode’s fields.
- Mode-specific credentials for Telegram (`phone`, `api_id`, `api_hash`),
  Discord (`user_token`), Slack (`xoxc` token + `d` cookie) and Matrix
  (`username` + `password`); bot fields keep working unchanged. WhatsApp was
  already a user session (QR pairing).
- `docs/USER-SESSIONS.md`: the Beeper mapping, the interactive login contract
  (`/accounts/{id}/login/start|verify`), credential lifecycle and the honest
  risk notes (Discord/Slack/Meta are unofficial).
- `resume_accounts` in the server: when a vault unlocks, every account the
  user did not stop is reconnected, so Beeper-style sessions survive restarts
  instead of needing a manual “reconnect”. Accounts stay dead while the vault
  is locked.
- Server `create_account` already starts the bridge; for user mode that
  reports `connecting` + “login required” instead of failing, so the account
  can be completed with the code flow.

Delegated (running in parallel):
- **Telegram MTProto user login** (gramjs): `telegram-user.ts` adapter, login
  start/verify with 2FA, session string persisted encrypted at rest, bridge
  and server routes, tests.
- **Slack/Discord/Matrix user mode (done, verified)**: `xoxc` + `d` cookie with
  RTM and a bounded polling fallback (~50 s, ts dedupe, backoff); Discord
  self-bot token with bare `Authorization` and a browser UA; Matrix
  `m.login.password` with a memory-only token. `services/bridge-chat` typecheck,
  build and **92 tests** (10 new) pass. Live RTM/cookie/gateway behaviour is
  only covered by fakes — needs a real account to confirm.
- **Connect UI (done, verified)**: mode selector (bot vs your own account),
  field filtering by `when`, per-mode payloads, unofficial-API warning with an
  explicit acknowledgement for Slack/Discord user mode, Telegram code/2FA
  steps with retry/cancel, 409 `login_not_supported` handling, and
  `connections.*` strings in all 10 locales on web and mobile. Web typecheck +
  **129 tests** + build; mobile typecheck + **71 tests**.

Still open after that: Instagram/Facebook private-API user sessions (needs a
real public IPv4 webhook and carries the highest ban risk), and per-mode
capability matrices (a Telegram user session has read receipts and presence
that the static bot matrix hides).

### 0.3.2 released and deployed (2026-12-06)

Committed as `29a705a` on `beta` and deployed with `deploy/run.sh`. Verified
over IPv6 on `clipspace.solta.tech`, `ppipac.solta.tech` and
`pipac.solta.tech`: `/api/v1/health` returns `0.3.2`, `/` 200,
`/downloads/latest.json` is `0.3.2`, `/downloads/ppipac-mobile-0.3.2-beta.apk`
200 (115 068 887 bytes), `/dl` 302 → that APK, and
`POST /accounts/{id}/login/start` answers `401` (the route exists, not a 404).

- Mobile **0.3.2** (versionCode 8) built from this tree, published at
  `/downloads/ppipac-mobile-0.3.2-beta.apk`
  (`sha256 7d47687d6b8278ac5e5a9a7b5d8567b1de348c0188bc6e1dd0a13a530475f9bf`)
  and on GitHub release `mobile-v0.3.2-beta`.
- Full matrix: server **151**, bridge-chat **105**, bridge-meta **47**,
  WhatsApp **57**, web **129**, mobile **71**, client-core **29**, desktop
  **10 + 57 + 15**; OpenAPI valid.
- `docs/legal/THIRD-PARTY.md` regenerated (2 050 lines) for the new
  `telegram` bridge dependency.
- Honest gaps: the new user-mode paths for Telegram/Slack/Discord are covered
  by tests with fakes but no real sign-in has been run yet; Instagram/Facebook
  user sessions still need a public IPv4 webhook; the APK remains debug-signed.

### 0.3.3: production-first mobile setup (2026-12-06)

Jachym’s screenshot showed the old setup screen: light palette, `http://`
prefilled by hand, LAN/emulator copy in the main flow, and “The server cannot
be reached” because `http://ppipac.solta.tech` is redirected to HTTPS.

- `apps/mobile/app/setup.tsx` rewritten: dark ClipSpace theme, address
  prefilled with `https://ppipac.solta.tech`, primary action “Save and
  continue”, test connection secondary, and the self-hosting/LAN/emulator
  hints moved behind an **Advanced** disclosure.
- `normalizeServerUrl` now upgrades `http://` to `https://` for public hosts
  that do not use an explicit port (the pasted-URL case), while LAN, loopback
  and custom-port deployments keep plain http. Tests updated.
- The setup screen is translated into all 10 locales (`setup.*` keys).
- Mobile **0.3.3** (versionCode 9) built and published:
  `/downloads/ppipac-mobile-0.3.3-beta.apk`
  (`sha256 7625b4b1…e9cd`) and GitHub release `mobile-v0.3.3-beta`.
  Mobile typecheck + **71 tests** pass.

Still open:

- **`clipspace.solta.tech` is live** (2026-12-05 late). Root causes fixed:
  dhclient had cleared `accept_ra` on `enp1s0` and the ISP router's IPv6
  default route was missing. Added
  `ip -6 route replace default via fe80::200:ff:fe00:0` and
  `accept_ra=2` (persisted as `post-up` lines in `/etc/network/interfaces`),
  then Let’s Encrypt issued a certificate valid until 2027-03-05. Verified:
  `/`, `/api/v1/health`, `/downloads/latest.json` 200;
  `/dl` 302 → `ppipac-mobile-latest.apk`; the 114 MB APK 200 with
  `application/vnd.android.package-archive` on `clipspace`, `ppipac` and
  `pipac` hosts. The DuckDNS updater now publishes AAAA only (the stale A
  was cleared) because external IPv4 is still CGNAT-dead.
- **ClipSpace showcase updated** (`clipspace/clipspace-web` clone at
  `~/ai_slop/clipspace-web`): real build/download links, honest
  shipping-vs-planned status, lobby mention, E2EE wording corrected, new
  `#builds` section, lint and `next build` green. Not pushed or deployed.
- 1:1 ppipac DMs (room `ppipac:dm:<sorted-pair>`) are designed but not
  implemented; the lobby is the first shipping slice. Attachments in local
  rooms are not copied yet (server sends a placeholder).



### 0.4.0: Instagram user sessions (2026-12-06)

Instagram now signs in as your own account, like the phone app, instead of
only accepting a Graph token. `mode` selects the path: `user` (username +
password + 2FA/challenge, private mobile API, DMs polled) or `bot` (unchanged
Graph integration for professional accounts).

- `bridge-meta` gained `instagram-user/` (client factory, sign-in manager with
  2FA and checkpoint handling, polling session adapter) using
  `instagram-private-api@1.46.1`. Text, photos, videos, voice notes, deletes
  and read receipts work; reactions, edits, typing, polls, thread management
  and realtime do not, and the capability matrix says so instead of faking it.
- Polling uses `ig.feed.directInbox()` (last ~10 items per thread plus two
  older pages on first sync) and dedupes by `item_id`.
  `INSTAGRAM_POLL_INTERVAL_MS` (default 5 000 ms) is the real latency.
- New bridge routes `POST /accounts/{id}/login/start|verify` reuse the
  Telegram login contract (`code_sent`, `connected`, `code_invalid`, `error`).
  The Rust server routes Instagram through the same `run_account_login` and
  persists the serialized session into the encrypted vault.
- Server `INSTAGRAM_CREDENTIALS` is mode-aware (`access_token`/`ig_user_id`/
  `app_secret` for bot, `username`/`password` for user). Web and mobile
  connect dialogs advertise both modes, add Instagram to the unofficial-API
  warning set, and drive the code/2FA step from the bridge's `detail`.
- Facebook stays `bot`-only on purpose: the maintained password-login forks
  relay the password to a third-party API, so no password field is shipped.
  `docs/USER-SESSIONS.md` documents the two honest alternatives.
- Tests: bridge-meta **59** (12 new for credentials, 2FA, checkpoints, polling,
  unsupported capabilities), server **154** (3 new), web **129**, mobile **71**.
- Version bumped to **0.4.0** (mobile versionCode 10), deployed. All three
  hosts report `0.4.0`. Mobile **0.4.0** published as
  `/downloads/ppipac-mobile-0.4.0-beta.apk`
  (`sha256 c40e071119a71c0a28cea0db6c69617b1f0339c5b7f110704798ba7fdae4b922`)
  and GitHub release `mobile-v0.4.0-beta`.
- Public IPv4 reachability: `solta.tech` moved to Cloudflare and the three
  hostnames now go through a named tunnel (`cloudflared`, container
  `ppipac-tunnel`) to the loopback Caddy on `:18099`. DNS stays proxied, so
  clients without IPv6 can reach the API and download the APK. Verified with
  `curl -4`: health `0.4.0` on all three hosts, `/dl` 302, and the 0.4.0 APK
  over IPv4 matching
  `c40e071119a71c0a28cea0db6c69617b1f0339c5b7f110704798ba7fdae4b922`.
- `app.solta.tech` is a temporary fresh alias on the same tunnel: the old
  `ppipac`/`pipac` CNAME carried a 4 h TTL, so resolvers served the IPv6-only
  answer for hours after the switch and IPv4-only phones failed to resolve.
  Remove the alias once those caches have drained.

Still open:

- No real Instagram sign-in has been run; the flow is covered by fakes only.
  A real account may still hit a checkpoint that requires action in the app.
- Realtime is polling; an MQTT/WebSocket path would need an updated library.
- Facebook user sessions need a vetted client (or a `mautrix-meta` sidecar).

- No thread-history convenience endpoint (`GET /messages/{id}/thread`); clients
  use `GET /chats/{id}/messages?thread_id=...`.

- No bridge implements thread creation. Clients only offer "Open thread" on
  messages that already carry a network `thread_id`; starting a new thread from
  a parent message is not supported yet.
- Slack/Matrix thread parents may not carry `thread_id` on the parent message,
  so the thread can only be opened from a reply.
- Native poll voting by bots is unavailable; local polls cover the gap.
- Instagram/Facebook native DM/story polls unavailable via official API.
- Meta (Instagram/Facebook) Graph inbound `/webhook` is implemented in
  `bridge-meta` but **not routed** by the public Caddy config, and Meta posts
  from IPv4 while this host is IPv6-only. The Graph path cannot receive events
  until there is a stable public IPv4/tunnel and a `/meta/webhook` route.
  Instagram `user` sessions are unaffected: they poll outbound and need no
  inbound port.
- Telegram/Discord/Slack/Matrix all use outbound transports (long poll,
  gateway WS, Slack Socket Mode, Matrix `/sync`), so they do not need
  inbound ports and work on the current IPv6-only host.
- The deployed instance currently has **zero linked bridge accounts**
  (`bridge_accounts` is empty); bridges run with `MOCK_*=0`, so every network
  needs real credentials added in the UI before it shows chats.
- WhatsApp calls unsupported by Baileys; call-log events only.
- Desktop GUI compiled but not visually tested (headless host).
- Native mobile APK builds need a local Android SDK/EAS; current APK is
  debug-signed.
- Plain-storage users cannot create bridge accounts (`plain_mode_unsupported`);
  this is intentional until credential storage is designed for plain mode.

### 0.4.1: per-user preferences and the Beeper inventory (unreleased)

The first slice of the 0.4.1 → 0.5.0 plan: a real preference store, not a
mock-up, plus an honest feature inventory to choose the next work from.

- New `user_preferences` table (per user, `ON DELETE CASCADE`) and
  `GET/PATCH /api/v1/preferences`. The registry in
  `apps/server/src/prefs.rs` is the single source of truth: 18 keys with a
  type, range and default. Unknown keys, wrong types and out-of-range values
  are rejected with `400`; a failed patch writes nothing; reads merge stored
  values over defaults, so adding a key needs no migration.
- **Enforced today** (server-side, with tests): `privacy.read_receipts`
  (local read state still advances, the network receipt is skipped),
  `privacy.typing_indicators`, `privacy.incognito` (master switch over both),
  `messaging.local_polls`, `messaging.scheduler`, `messaging.rules`.
- **Stored now, applied in 0.5.0**: the other 12 keys. `PREFERENCE_PENDING` in
  `packages/contracts` (mirrored in the desktop core) makes every client
  render them as disabled rows tagged `0.5.0`, with a note that the value is
  saved but not applied yet. No client ships a switch that silently does
  nothing.
- Web, mobile and desktop settings gained a Preferences section grouped
  Privacy / Archive / Media / Messaging / Notifications / System, optimistic
  per-key saves with rollback, incognito gating, and translations in all 10
  locales (desktop is English-only by design).
- `docs/BEEPER-FEATURE-INVENTORY.md`: code-verified inventory of 13 feature
  areas with status, evidence paths, the toggle mapping and the honest
  blockers. `privacy.presence` and `archive.reveal_scope` were dropped from
  the plan because nothing in the tree can enforce them;
  `archive.confirm_reveal` replaced the latter.
- Tests: server **163** (5 registry + 4 API, including per-user isolation),
  web **144** (15 new), mobile **87** (16 new), desktop **57 + 15 + 10**.
  OpenAPI is at **56 paths**.

### 0.4.1 fix: username availability before the vault KDF

Registering a taken name on a phone used to take tens of seconds and then say
"username is already taken" — the client ran the full Argon2id vault KDF
(64 MiB, 3 passes, pure JS) **before** asking the server, and the debug server
hashed the password before hitting the unique index.

- New `POST /api/v1/auth/username` → `{available, registration_open}`. It runs
  the same username validation and instance-capacity check as `register`,
  is rate-limited per name (shares the login limiter), and is advisory only:
  `register` still enforces uniqueness atomically with `409 conflict`.
- `create_account` now rejects a taken name **before** Argon2, so the server
  path is also fast on the common "please sign in instead" case.
- Web, mobile and desktop register forms call the check first; the vault key
  is derived only for a free name on an open instance. The web form gets a
  translated `auth.usernameTaken` string in all 10 locales.
- Error mapping keeps `403 registration_closed` distinct from `409 conflict`
  (mobile previously showed "username taken" for any 409).
- Tests: server **164** (new `username_check_answers_before_the_client_derives_a_vault`),
  web **144**, mobile **87**, desktop **57 + 15 + 10**. OpenAPI is at **57 paths**.

Still open from 0.4.1:

- Media policy (`auto_download`, `save_to_device`) needs client work.
- Auto-lock is driven by `UNLOCK_IDLE_MINUTES`, not the per-user value yet.
- The update manifest has a single channel, so `update_channel` is inert.
- `archive.confirm_reveal` needs a prompt in the three reveal buttons.
- `archive.keep_deleted` / `keep_view_once` need a purge path that today does
  not exist (deletes always retain).

### 0.4.2: recorded voice notes and ntfy push (unreleased)

The first half of the 0.5.0 scope, shipped as an interim 0.4.2 build so the
phone can actually use it.

- **Voice recording.** The web composer records with `MediaRecorder`
  (Opus/WebM everywhere Chromium and Firefox exist, mp4 on Safari), shows a
  live timer and Stop/Discard, then sends the result as an audio attachment.
  The mobile composer records with `expo-audio` (`RecordingPresets.HIGH_QUALITY`,
  m4a/aac), requests the microphone permission, and uploads through the same
  media path. Audio upload from the file picker remains available in both.
- **Server accepts phone recordings.** `audio/mp4`, `audio/x-m4a` and
  `audio/aac` joined the upload allowlist (`resolve_kind`), with a unit test
  that pins the accepted list and the kind/MIME mismatch rejection.
- **ntfy / UnifiedPush push.** `NTFY_URL` + `NTFY_TOPIC` (optional
  `NTFY_TOKEN`) make the server publish one JSON notification per inbound
  message from a bridge or the local lobby. Delivery is fire-and-forget and
  never blocks ingestion; the payload carries a 200-character preview.
  `notifications.mode` gates it server-side (`none`, or `mentions` when the
  text contains `@username`). A half-configured pair is a startup error.
  No FCM/APNs, no Web Push yet.
- Desktop is the one client without a recorder: it has no audio capture crate
  yet (cpal + opus), tracked for 0.5.0.
- Version bumped to **0.4.2** (mobile versionCode 11) so the self-update
  manifest can offer it.

### 0.4.3: private 1:1 ppipac rooms

The shared lobby had a design sketch for direct rooms; this batch ships it.

- **Open by username.** `POST /api/v1/chats/direct` takes
  `{"username": "…"}`, resolves the peer, rejects self-addressing, and returns
  the existing or new `direct` chat. There is no account directory, so an
  unknown name is a `404`.
- **Stable room id.** `ppipac:dm:<uuid-a>:<uuid-b>` with sorted account UUIDs;
  both sides derive it without a lookup table. Room ids are never serialized.
- **Fan-out to exactly two accounts.** `deliver_local_message()` replaces
  `deliver_room_message()` and chooses recipients from the room: every account
  for the lobby, the two participants for a DM. A room id naming anyone else is
  ignored. Locked vaults still queue in memory; unlocked recipients get their
  chat row created on the first copy, so opening a DM leaves no empty chat in
  someone else's inbox.
- **Per-side titles.** The caller's chat is titled with the peer's username and
  the recipient's copy with the sender's username. The copy keeps the sender's
  ID and name and the `ppipac:msg:<id>` dedupe key.
- **Server-side text-only enforcement.** `chat_capabilities()` now returns
  `Capabilities::TEXT_ONLY` for local rooms, so media, replies, polls,
  reactions, edits, typing and receipts are rejected with
  `unsupported_capability` instead of being stored for one side only. This
  closes the documented "server does not enforce local capabilities" gap.
- **Scheduled local messages now fan out.** The scheduler previously sent a
  local scheduled message to the bridge with a `ppipac:` remote id; it now
  short-circuits local chats and calls the same fan-out path.
- **Clients.** Web adds a "New ppipac message" form under the chat search
  field; mobile adds a chat button at the end of the inbox search row that
  opens a username sheet; desktop adds a username field under its conversation
  search. All translated into ten locales where applicable.
- Tests: server covers the two-sided fan-out, reopen reuse, reply rejection,
  unknown username and self-addressing (`direct_rooms_fan_out_text_between_the_two_accounts`),
  plus room-id derivation/parsing unit tests. Web 144 and mobile 87 still pass.
- Version bumped to **0.4.3** (mobile versionCode 12).

### 0.4.4: three more preference toggles actually work

The 0.4.1 panel promised that a toggle would be disabled until a layer read
it. This batch enforces three of the stored-only keys and removes them from
`PREFERENCE_PENDING`, so their controls become live in every client:

- **`messaging.send_voice_notes`.** The web and mobile composers hide the
  record button when the value is off; attaching an existing audio file stays
  available. Desktop has no recorder yet, so it has nothing to gate.
- **`archive.confirm_reveal`.** Revealing deleted or view-once content now asks
  first in web (dialog), mobile (`Alert`) and desktop (the existing confirm
  screen); setting it to `false` restores the one-click path.
- **`notifications.mode`.** The server already gated ntfy push on `all`,
  `mentions` and `none`. The web in-app toast now honors the same value, with
  `mentions` matching a whole `@username` (`@ann` does not match `@anna` or an
  email address). Mobile and desktop have no alert surface yet.

Client preference access: the web gets a read-only `usePreferences()` hook that
starts from the contract defaults and reloads when the settings panel saves
(`ppipac:preferences-changed`); mobile uses a React Query key that the settings
screen invalidates after a save. Unit tests cover the mention matcher and the
mode gate (web 146, desktop 11 including the new fallback test), and the mobile
selection still passes 87.

- Version bumped to **0.4.4** (mobile versionCode 13).

### 0.4.5: whole-account backup

- **`GET /api/v1/export`** returns one JSON file with every chat, message and
  preference for the authenticated user. Deleted rows are included by default
  because the archive is part of the account; `include_media=1` adds attachment
  bytes as base64. The response is plaintext with `Content-Disposition` and
  `Cache-Control: no-store`.
- **`GET /chats/:id/export` is no longer owner-only.** Per-user storage already
  separated the data, so the old gate only blocked members from exporting their
  own chats. The web in-conversation button still exports only the loaded tab;
  the new route serves the full stored history.
- **Web settings** gained a backup section (JSON download, optional attachment
  bytes). **Mobile settings** writes the file to cache and opens the share
  sheet. Desktop has no export button yet.
- The UI and docs state plainly that the file is decrypted plaintext and that
  **there is no import/restore endpoint**; a ciphertext vault backup is still
  future work.
- Tests: server 173 (new scoping test: a member exports their own rooms, a
  third account's direct room never appears), web 146, mobile 87.
- Version bumped to **0.4.5** (mobile versionCode 14).

### 0.4.6: read receipts in 1:1 rooms

- **Opening a direct room now marks the sender's copy as read.** The reader's
  incoming copies are tagged `ppipac:msg:<source id>`, so the server can flip
  the matching row in the sender's vault and broadcast `message.updated` plus a
  `receipt` event there. No bridge call is involved.
- **The reader's `privacy.read_receipts` switch still wins.** With it off, the
  sender's row stays at `sent`; the test covers both paths.
- **The lobby stays receipt-free** because it has no single peer. Web, mobile
  and desktop add `read_receipts` to the local capability matrix only when the
  chat is `kind: "direct"`; mobile therefore calls `markRead` for DMs now.
- Tests: server 174, desktop 57+16+11, web 146, mobile 87.
- Version bumped to **0.4.6** (mobile versionCode 15).

### 0.4.7: edits, deletes and reactions in 1:1 rooms

- **A 1:1 ppipac room now mirrors the actions that only touch its two
  accounts.** An edit updates the peer's copy text, a delete-for-everyone
  marks it deleted there, and a reaction is written into the peer's copy under
  the reactor's id. Each change is broadcast to the peer's own WebSocket with
  `message.updated` / `message.deleted`, plus a chat refresh.
- **Actions made while the peer vault is locked are queued**, not dropped. The
  queue replays messages first and then edits/deletes/reactions, so the peer's
  history matches what the sender saw. Repeated edits of one message collapse
  to the latest text.
- **The shared lobby stays text-only** because it has no single peer. Media,
  replies and polls are still rejected with `409 unsupported_capability`.
- The capability matrix gains `reactions`, `edits` and `deletes` only for
  `kind: "direct"` local chats in web, mobile and desktop.
- Tests: server 175 (new test covers edit, peer reaction and delete), web 146,
  mobile 88, desktop 57+16+11.
- Version bumped to **0.4.7** (mobile versionCode 16).

### 0.4.8: auto-lock is enforced

- **`system.auto_lock_minutes` left the stored-only list.** Each account's
  value is applied to the server's unlock registry at registration (seeded by
  `UNLOCK_IDLE_MINUTES`), on unlock and whenever the key is patched. `0`
  disables the idle lock; the sweep, `key` and `is_unlocked` all honour the
  per-account window instead of the global env.
- **Web** mounts an `AutoLock` inside `RequireAuth`. Pointer, key, wheel and
  touch events reset the clock; a visibility change and a ≤15 s interval check
  the elapsed time, so a throttled tab or a sleeping laptop still locks.
- **Mobile** mounts `AutoLock` in the root layout and records any touch through
  a responder on the root view; returning to the foreground re-checks the
  elapsed time instead of trusting a frozen timer.
- **Desktop** records mouse movement, clicks and scrolling in a process-relative
  input clock on the event thread, and the existing one-second `Tick` compares
  it. No extra message or redraw is produced per mouse move.
- The settings note in all 10 web locales now says the value is enforced by the
  server and all three clients; the mobile hint already said so. The control is
  an editable field again, not a disabled `0.5.0` row.
- Tests: server 179 (registry override/disable, preference wiring, idle math),
  web 150, mobile 92, desktop 12+58+16.
- Version bumped to **0.4.8** (mobile versionCode 17).

### 0.4.9: the APK actually checks for updates; inbox redesign

- **Self-update was dead in every release APK.** `isStandaloneAndroid()` required
  `Constants.executionEnvironment === "standalone"`, but expo-constants
  hard-codes `"bare"` on Android builds that do not ship `expo-updates` — which
  is this app. The guard therefore returned early and the 0.4.8 APK never
  fetched `/downloads/latest.json`. The predicate now lives in
  `lib/update-target.ts` (`shouldSelfUpdate`): Android, a non-dev bundle and a
  real package id other than Expo Go's. Metro dev builds and the web preview
  still skip the check.
- Settings → **Updates** shows the running version and build and opens
  `<server>/dl`, so a stalled install is still recoverable by hand.
- **Conversations screen simplified toward Beeper.** The always-on status spine
  (vault/bridge/sync) and the duplicate "All | ppipac" tab row are gone; a
  failed bridge still surfaces as one dismissible notice with a Fix action. The
  header is now a search pill (full-text search plus settings) over a single
  row of filter pills with unread/snoozed counts. The source/account rail only
  appears when more than one network is actually connected, and a compose FAB
  opens the direct-message sheet.
- **Chat rows follow Beeper's density**: 44 px avatar with a two-letter network
  tag when several networks share the inbox, title + relative time, one-line
  preview, and a round unread badge. Source/account/channel/archived/muted text
  badges and the bordered source chip were removed; that metadata stays in the
  accessibility label and long-press sheet.
- Tests: mobile 97 (5 new for the update predicate). Web/server/desktop
  unchanged.
- Version bumped to **0.4.9** (mobile versionCode 18).

### 0.5.0c: clip pal is a ppipac account, not a screen

- **The assistant seat became a real account.** The server reserves `clippal`
  (`apps/server/src/assistant.rs`): `POST /api/v1/assistant/chat` creates the
  row on first use and returns an ordinary 1:1 local room titled `clip pal`, so
  the inbox lists it beside people and messages land in clip pal's own (plain)
  mailbox. The name is refused at register, setup and the username check, and
  the stored password hash is a sentinel, so nobody can sign in as clip pal and
  read the instance's mail. No reply is generated anywhere — there is still no
  model behind the account.
- **The mobile app opens a chat, not a page.** The FAB bubble calls
  `openAssistantChat()` and pushes `/(app)/chat/[id]`; `assistant.tsx` survives
  only as a deep-link handoff that redirects into that room. The promo screen,
  its two action rows and the `ASSISTANT_BASE_URL` billboard are gone, and "New
  ppipac message" (DirectSheet) and "Add apps" moved into the same FAB menu so
  neither feature is lost.
- The billboard is not replaced by new copy: the room promises nothing, it is a
  conversation with an account. If the missing model should be stated in the
  app, the hint belongs in the chat's empty state — which still says "ppipac
  lobby" for *every* instance-local 1:1 room and should say "direct room" for
  `kind: direct`.
- Tests: server 204 + 1 ignored (the seat is a real account, one room reused,
  the name reserved, a sent message stored and not answered), mobile 198 and
  typecheck green. Server needs `./deploy/run.sh`; the app half is JS-only.

### 0.5.0b: stickers that look like stickers, a WhatsApp-shaped contact sheet, and photos in notifications

- **Stickers were never stored.** The bridge skipped media for historical
  messages and the server only knew `image/video/audio/document`, so every
  sticker row landed with `media_id = NULL` and the app showed “Sticker
  unavailable”. Stickers are now always archived (they are tiny), and a webp
  upload tagged `sticker` is stored as `MediaKind::Sticker` — an untagged webp
  stays an ordinary image, and a jpeg cannot claim to be a sticker
  (`bridge_upload_accepts_a_webp_sticker`). Old media-less rows keep the honest
  card; a later history replay that brings the bytes still upgrades the row.
- **Stickers render as stickers.** The chat row drops the bubble frame for a
  sticker, and it draws square (max 148 pt), `contain`, without the JPEG
  thumbnail — a thumbnail would flatten its transparency. A failed load is a
  retry card, not a download error.
- **The contact/details sheet follows WhatsApp.** Round profile photo, a row of
  labelled action circles (search, mute, export), then *Members / Info* tabs;
  the members tab lists admins first with photos and phone numbers, and the
  info tab keeps source, vault, conversation stats and local labels. The chat
  screen now passes the participant list and a search action.
- **The banner shows the conversation photo.** `android.notification.image`
  points at `/api/v1/notify/avatar/{user}/{chat}/{token}`, where the token is an
  HMAC of both ids under the bridge token. FCM downloads it without a session;
  the route resolves through the same avatar cache (bridge + CDN on a miss) and
  answers 404 when the vault is locked or WhatsApp has no photo, so the banner
  simply stays plain. No public directory, no copied files.
- Tests: server 200 + 1 ignored (avatar route without a session, wrong chat id,
  sticker upload), mobile 177/typecheck, bridge 69.
  Server + bridge need `./deploy/run.sh`; the app half is OTA for runtime
  0.5.0.

### 0.5.0a: photos in bulk, a camera, and @names

- **Send several photos at once.** The attachment sheet is a single picker now:
  a Camera tile, a Phone gallery tile and the ppipac photo grid, each able to
  stage up to ten pictures in pick order. The composer shows a horizontal
  strip with an add tile and a per-photo remove; sending creates one message
  per photo, one after another, with the caption and reply on the first so the
  thread keeps the order people picked. The server still accepts exactly one
  media id per message, so this is deliberate fan-out rather than a claim of
  WhatsApp-style albums.
- **Live Photos stay honest.** The Android system picker (`expo-image-picker`,
  `mediaTypes: ["images","livePhotos"]`) hands back a still for a motion photo,
  exactly like WhatsApp on Android; nothing pretends a video exists.
- **A camera button beside the clip.** It offers *Take photo* or *Choose from
  gallery*; the camera path asks for permission only when actually used.
- **A calmer transfer bar.** `ProgressBar` now animates its width with
  Reanimated and drifts a sheen while `live`, so uploads and downloads no
  longer jump between frames. The file card in the media viewer uses it with
  real byte progress from `FileSystem.createDownloadResumable` instead of an
  indeterminate spinner.
- **Less black space in the picker.** The sheet opens at 93% height, the grid
  uses the full width, and the footer only appears once something is staged.
- **Mention people in groups.** The bridge already sent `group` metadata; the
  server used to reject that event as unknown. It now stores the member list in
  `chat_participants` (full metadata replaces it, add/promote/modify merge,
  remove deletes, join requests add nobody), serves it at
  `GET /chats/{id}/participants`, and pushes `chat.participants` over the
  socket. The composer offers `@` suggestions by name, sends the ids in
  `mentions`, and the server rewrites `@Anna` to the token WhatsApp expects
  (`@420…`) before the bridge passes `mentions` to Baileys — text and media
  captions alike. Incoming `@420…` tokens are rewritten back to `@Anna` from
  the same member list, and `@Name` renders as a mention in the bubble.
- Tests: server 198 + 1 ignored (group metadata, mention rewrite/localize,
  boundary safety), mobile 177/typecheck, bridge 69, web/contracts typecheck.
  Server + bridge need `./deploy/run.sh`; the app half is OTA for runtime
  0.5.0.

### 0.5.0: ppipac notifies you itself

- **Native Android notifications through Firebase Cloud Messaging.** The app
  asks for notification permission on the first unlock, registers its FCM
  token with the account and shows a `messages` channel banner with the ppipac
  icon; a tap opens the chat (or waits for the unlock screen if the vault is
  locked). Notifications are silent for the chat already on screen.
- **Server sends them directly.** `push.rs` mints an OAuth token from the
  service account (`FCM_SERVICE_ACCOUNT`) and posts to FCM HTTP v1 with the chat
  and message ids as data; FCM's `UNREGISTERED`/`NOT_FOUND` answer prunes dead
  tokens. `notifications.mode` still gates `all` / `mentions` / `none`.
- **Tokens live outside the vault.** `push_tokens` (global DB, keyed by user)
  can be read while the vault is locked, which is exactly when the phone needs
  a notification. Registering a token on another account moves it, so a shared
  phone never receives both accounts' messages. `POST /api/v1/push/tokens` and
  `/push/tokens/unregister` manage it; the app unregisters on sign-out.
- **Locked vaults no longer lose the message.** A bridge message that arrives
  while the vault is locked is parked in memory (`PendingBridgeMessage`,
  bounded) and replayed on unlock; the phone is notified immediately from the
  envelope. The replay does not notify again. Non-message events (edits,
  receipts, typing, presence) are still dropped while locked.
- **New APK.** `expo-notifications` is a native module, so this release bumps
  the runtime to **0.5.0** (versionCode 34) and needs one manual install;
  JavaScript-only updates continue as OTA after that. `google-services.json`
  and `deploy/firebase/service-account.json` are gitignored; the README in
  `deploy/firebase/` explains where Firebase puts them.
- **The inbox looks like WhatsApp, not like a table of sources.** The corner
  tag on an avatar is the WhatsApp mark instead of a "WA" monogram; avatars
  without a photo get a stable colour (hashed from the id, so a rename keeps
  it). Group messages show the sender's photo (or coloured initials) at the
  start of a run and colour their name the same way. `GET
  /chats/{id}/senders/{sender}/avatar` caches participant photos next to the
  chat photos; the negative marker now expires after 30 minutes so a bridge
  restart cannot hide a photo for a day.
- **Message text is no longer selectable.** A long press opens ppipac's own
  action sheet (Copy lives there) instead of Android's Translate/Search
  toolbar, so a message never turns into a blue selection.
- **Pinned chats stay on top.** The long-press sheet now has *Pin to top*; the
  pin is saved locally and through `PATCH /chats/{id}`. Pins made on the phone
  arrive as `chat.pinned` from the WhatsApp bridge (the server used to drop
  that field), so the girlfriend and the class group rise to the top without
  pinning them twice; unpinning on the phone clears the WhatsApp pin too.
- **Polls are visible.** WhatsApp moved polls into new envelopes
  (`pollCreationMessageV4` future-proof wrapper, V5/V6). The bridge only knew
  V1–V3, classified them as an unrenderable *system* row and dropped them, so
  a poll sent by a friend never appeared. All versions now normalize to the
  same poll card.
- **Reply swipe is deliberate.** A reply needs ~24 px of horizontal travel
  before the gesture arms, then a longer pull (friction 2.2, threshold 56) —
  scrolling a long thread or a slightly diagonal tap no longer opens a reply.
- **Photos stop rendering as blank grey bars.** A live attachment whose first
  upload fails (usually because the vault is locked) is kept by the bridge and
  retried; the server links the new media to the already-stored message with a
  new `message_media` event and broadcasts `message.updated`. The app shows a
  spinner while a photo loads, retries the full file when a thumbnail is
  broken, and says *Photo unavailable — this attachment was not archived* for
  history imports that skipped media instead of leaving an empty bubble. The
  mobile half ships as OTA for runtime 0.5.0.
- Tests: server 196 + 1 ignored (locked-vault queue/replay, token
  upsert/move/prune, FCM invalid-token detection, sender avatar key, WhatsApp
  pinned sync, media retry attach), mobile 175, typecheck green, WhatsApp
  bridge 69, chat/meta bridges green.

### 0.4.32: faces, palettes, and less noise

- **Profile photos.** `GET /chats/{id}/avatar` asks the bridge for the current
  WhatsApp picture once, downloads the bytes and caches them for a week; the
  inbox and chat header show it with the initials as a fallback. WhatsApp CDN
  links expire, so storing the URL was never enough.
- **Names stop disappearing.** Bridge events that only know a group JID or a
  phone number no longer overwrite a real title, and a contact event repairs a
  direct chat stuck on a number. Unit-tested in `storage`.
- **Five palettes** (Graphite, Moss, Cobalt, Violet, Clay) in Settings →
  Appearance. React Native bakes `StyleSheet` values, so applying one writes a
  tiny file and reloads the JS bundle; every screen is repainted, none is left
  half-coloured.
- **Quieter menus.** The message sheet is now Reply/Copy/Save/Delete with a
  `More` fold for thread/edit/remind/reveal, and all explanatory hints are gone.
  Details and Settings lost their long ledes; labels were shortened.
- **A quiet motion pass** (from `feat/animations`): one shared first-load
  entrance for inbox rows, skeleton-to-content crossfade, press response on rows
  and cards, staggered auth steps, section reveals, a drawn-in rule for empty
  states, and a controlled media-viewer open/close. Every animation honours
  reduced motion; virtualized lists never get layout animations.
- **Old reaction rows are hidden.** Legacy bridges stored WhatsApp's duplicate
  reaction copies as `system` rows (a loose ❤️ with a timestamp). The thread and
  the inbox preview now skip emoji-only notices; new rows were already blocked.
- **Scrolling.** Removed per-row `LinearTransition` layout animation and cached
  `Intl.DateTimeFormat` instances, both of which ran on every visible row.
- **Pairing code** on the Connect screen is a tap-to-copy button.
- **Fingerprint prompt** appears automatically on the unlock screen and has a
  real fingerprint mark instead of an unlabelled gold block.

### 0.4.31: any emoji, and photos come from ppipac

- **The reaction sheet takes any emoji.** Besides the six quick ones, the `＋`
  button opens a field where the phone's emoji keyboard (or a paste) supplies
  any reaction, not just the fixed set. It shares the sheet's IME padding, so
  the field and the React button stay above the keys.
- **Photo attachments open ppipac's gallery, not the phone's.** `GET /media`
  now lists the photos already attached to live messages (newest first,
  excluding view-once, expired and deleted media), and the composer shows them
  as a thumbnail grid. Picking one stages the existing `MediaRef` without
  uploading again, so a picture received in one chat can be forwarded to
  another. A small "Phone" action in the sheet still opens the device gallery
  when the photo is not in ppipac yet.
- Mobile 170 tests/typecheck green, server 189. The gallery endpoint needs
  `./deploy/run.sh`; the mobile part also ships as JS OTA (runtime 0.4.20).

### 0.4.30: double tap a heart, and the keyboard stops eating the form

- **Double tap a bubble to like it.** Two quick taps add ❤️, the way WhatsApp
  does; a single tap still does nothing, a long press still opens the emoji
  sheet and a right swipe still replies. The gesture arms on touch-down (a
  release-to-release window missed slower taps), resets on a long press and on
  a swipe, lights haptics, and is announced to screen readers. The gesture now
  lives on the bubble rather than the whole row, so tapping the gutter no
  longer hearts a message.
- **One person, one reaction.** WhatsApp replaces your emoji when you pick a
  new one; ppipac used to keep both. The server now drops the sender's previous
  reaction on both local and bridge writes, tells WhatsApp to remove the old
  emoji before adding the new one, and the local-room mirror does the same.
  Reads normalize legacy rows (newest emoji wins), and the mobile helpers
  replace instead of append, so old vaults and caches stop showing duplicate
  chips.
- **Forms stay above the keyboard.** Android runs edge-to-edge, where
  `KeyboardAvoidingView`'s `height` behavior does not resize; the chat and the
  PIN sheet already worked around it, but unlock/login, first-run setup,
  settings, rules, connect, accounts, search and the inbox did not. They now
  track the real IME height (`useKeyboardInset`) and pad their scroll content,
  so the focused field and the buttons under it remain visible. The chat
  composer drops its nav-bar inset while the keys are up.
- **A sent message stays visible.** FlashList v2 keeps a default anchor to the
  previous first row and could scroll the just-sent bubble below the viewport;
  the send path now uses `scrollToIndex({ index: 0 })`, which pauses that
  correction, and only animates when the list was not already at the bottom.
- **No more blank "System notice" rows.** Baileys emits encrypted reactions,
  edits, comments, poll votes and sender-key envelopes in `messages.upsert`
  before the add-on is decoded; the bridge stored those as empty `system` rows.
  It now skips unrenderable content (the history importer always did), and the
  app hides the legacy empty rows that are already in a vault.
- Mobile 170 tests/typecheck green, bridge 68, server 188. Server and bridge
  changes need `./deploy/run.sh`; the mobile part also ships as JS OTA (runtime
  stays 0.4.20).

### 0.4.29: one ring, and the download is visible

- **The ring was two lines.** The track was a clean circle drawn under a wavy
  progress arc; at 100% the circle showed through at every crest and trough, so
  the finished ring read as a doubled contour. The track now uses the same wavy
  path and phase, so at fraction 1 the progress path is identical to the track
  and simply covers it (`ringPaths`, tested).
- **A JavaScript download now shows itself.** `expo-updates` reports no byte
  count, so the ring spins with no percentage instead of pretending one:
  "Downloading update…" appears only when a fetch actually runs and takes
  longer than 400 ms (an already-downloaded bundle still goes straight to
  "Restart now"), and the ready screen keeps its honest 100% ring.
- Mobile 159 tests/typecheck green. Mobile only, no server or bridge deploy;
  ships as JS OTA (runtime stays 0.4.20).

### 0.4.28: the inbox is ordered by the newest message again

- **Chats with no messages sat above the real inbox.** `sortChats` compared a
  fallback of `chat.id` with the timestamps as strings, so a UUID
  (`"fc513bfa-…"`) sorted above every ISO date (`"2026-12-12T…"`). With 193 of
  311 chats still empty, the inbox opened on a wall of dead chats and the
  newest conversations were below the fold. Sorting now uses numeric activity
  (chat timestamp or last message, whichever is newer) and puts chats without
  messages at the bottom (`compareChatRows`, tested).
- **The inbox screen sorts too.** It only re-ordered pinned chats and trusted
  the cache for the rest; it now uses the same comparator after the pinned
  group, so a stale cache order or a realtime update cannot misplace a chat.
- Mobile 156 tests/typecheck green. No server or bridge change; ships as JS
  OTA (runtime stays 0.4.20).

### 0.4.27: the thread catches up, groups get their names back

- **A chat log was cached forever and never refetched.** The message query used
  `staleTime: Infinity` + `refetchOnMount: false`, so a cold start — or a
  WhatsApp bridge that had been offline for days — left the open thread behind
  the inbox even after the messages were safely in the vault. The screen now
  compares the cached newest message with the chat row's newest timestamp and,
  only when it is behind, fetches the newest page and merges it in
  (`isHeadStale`, tested). Older pages stay cached; nothing is refetched
  wholesale.
- **A bridge backlog reaches open clients.** Historical messages were stored
  silently (no `message.new`, deliberately — a flood of notifications) but the
  inbox never learned. The server now moves the chat row and sends one `sync`
  hint; the app coalesces a burst of hints into a single delta sync.
- **Group names come back.** Group JIDs were being formatted as phone numbers
  (`+120363041208266147`), and the app-state sync that carries real subjects
  failed to decrypt after the outage. The bridge now fetches the participating
  group list on connect (and one subject on demand for a group that arrives
  later), and a group never falls back to a phone-number title
  (`chatTitleFallback`, tested).
- **Reactions were stored twice.** Baileys reports a reaction both as
  `messages.reaction` and inside `messages.upsert`; the upsert copy became a
  `system` message, so a loose 😊 row appeared next to the bubble it belonged
  to. The bridge now drops reaction content from the message stream.
- **A reply quotes the person, not the chat.** In groups the quoted header used
  the chat title (a raw JID before the subject synced); it now uses the quoted
  message's sender name. Accessibility labels use the sender too.
- Mobile 152 tests/typecheck, bridge 67, server 187 green. Server + bridge
  changes need the deploy; mobile ships as JS OTA (runtime stays 0.4.20).

### 0.4.26: the updater got a room of its own

- **The install is no longer a bottom sheet.** It is a full screen: the app mark
  and "Downloading update…" at the top, one big ring in the middle with the
  percentage inside it, `19.7 / 41.3 MB` under that, and one quiet pill at the
  bottom (Cancel or Later). It borrows the shape of the updaters people already
  know because an install is a moment, not a side note.
- **The ring is honest.** The wavy arc is drawn from real bytes
  (`lib/progress-ring.ts`, tested), so it only moves when data lands; without a
  `Content-Length` it says "Starting…" instead of inventing a percentage. A
  stall or a failed download stops the arc where it stopped and says why.
- **Same one screen for every state**: available (`v0.4.26` in the ring, Install
  / Later), downloading (percentage + megabytes, Cancel), ready to install
  (100%, Open installer), interrupted (Try again) and the JavaScript update
  (100%, Restart now / Later). A required build shows no way out, as before.
- `bytesPair()` joins `progressLine()` in the tested progress helpers; ring
  geometry has its own tests. Mobile 148 tests and typecheck green.

### 0.4.25: WhatsApp comes back when the vault opens

- **The bug:** the vault auto-locks after 15 idle minutes and the lock listener
  calls `bridge.stop_session()`, because the sidecar must not hold credentials
  while the vault is closed. On unlock only `bridge_accounts` were resumed —
  WhatsApp has its own session and was never restarted, so it stayed down until
  someone pressed Reconnect. Meanwhile the DB still said `connected`, so the
  inbox looked fine and every send failed with "WhatsApp bridge is unavailable".
- **The fix:** `resume_accounts()` now also calls `resume_whatsapp()`, which
  reopens the WhatsApp session when the stored status is `connected`, gated by
  `storage_for()` exactly like `POST /whatsapp/start`. Pairing sessions (they
  need the code on screen) and unlinked accounts are left alone, and the
  refreshed status is stored so the app stops showing a stale `connected`.
- Server-only; the phone app is unchanged (0.4.24, runtime 0.4.20).

### 0.4.24: the bottom-right button became a menu

- **Tap → X → bubbles.** The round clip pal button is a speed dial now. Tap it
  and the paperclip turns into a cross while two bubbles pop out: **clip pal**
  (opens the assistant) and **Add apps** (opens the sheet). Picking a bubble
  folds the menu back up, so the inbox is never left in an open state.
- The list no longer carries an Add apps button at all; the inbox is chat rows
  and nothing else.
- Bubbles animate with a small spring (`FabMenu`, reduced-motion aware) and
  appear above the button, so nothing sits under the home indicator.
- Opening a chat also closes the menu, so returning to the inbox finds the
  paperclip again. Mobile 141 tests and typecheck green. JS-only; runtime
  stays 0.4.20.

### 0.4.23: the assistant has a seat, the quick PIN is four digits

- **The inbox got its assistant.** The bottom-right round button is now clip
  pal (a paperclip, like the mascot), and **Add apps** moved out of the list and
  under that button as a quiet chip. That is the whole inbox change: nothing
  else moved, so the list stays the first thing you see.
- **Honest, not fake.** The assistant screen already does real work (start a
  1:1 ppipac room, add an app from any source). The "thinking" part needs a
  model on the server; until `ASSISTANT_BASE_URL`, `ASSISTANT_API_KEY` and
  `ASSISTANT_MODEL` exist the screen says so instead of inventing answers.
- **Quick PIN is 4–12 digits** (`QUICK_PIN_PATTERN`), not 6–12. Four digits is
  what people actually remember; the five-attempt wipe and the Argon2id wrap do
  the guarding.
- **The sheet no longer hides behind the keyboard.** `KeyboardAvoidingView`
  does not resize inside a Modal on Android 15, so `Sheet` now measures the IME
  with `keyboardDidShow`/`keyboardDidHide` and pads the bottom itself. The quick
  PIN fields and the Save button stay visible; verified on the x86_64 debug
  build with the New message sheet.
- **Fingerprint, not face.** `deviceUnlock()` names the fingerprint first
  because expo-secure-store seals the key behind Android's BIOMETRIC_STRONG,
  which is the fingerprint sensor on phones that also have face unlock. The
  settings row now reads "Turn off fingerprint unlock".
- Mobile 141 tests and typecheck green. JS-only; runtime stays 0.4.20.

### 0.4.22: a downloaded update now says so

- **Why "it still does not update itself".** The mechanism was fine: a release
  build checked, downloaded the 7.4 MB bundle and applied it on a cold start
  (verified end-to-end on the emulator with `expo-updates` logs). The trap was
  `downloadJsUpdate`: if `expo-updates` had already fetched the bundle during
  its own launch check, `fetchUpdateAsync` answered `isNew: false`, the app
  reported "up to date", and nothing told the user that a restart was pending.
  Android keeps the process alive, so "next launch" often never happened.
- **Now.** `checkForUpdateAsync().isAvailable` decides: an update that is
  already fetched is still a downloaded update, not "up to date". `UpdateGate`
  asks on mount (not only on foreground/hour), and a finished download opens a
  small **Update ready** sheet with one-tap **Restart now** (`reloadAsync`) or
  Later. Failures are logged (`ppipac: JavaScript update failed`) and a manual
  check shows the real reason instead of a generic message.
- **Verified** on the x86_64 release build of 0.4.20 pointed at production:
  download logged `DownloadCompleteWithUpdate`, the restart applied it (next
  check answered `CheckCompleteUnavailable`), the "Update ready" sheet appeared
  for the next publish, and "Restart now" reloaded into it without re-prompting.
  Mobile 141 tests, typecheck green. JS-only; no APK needed.

### 0.4.21: the chat is a conversation again, not a list

Six independent design proposals were written, each author then ranked all six,
and **graphite-minimal** won five first places and one second. The decision and
the two named risks are in `docs/design/DECISION.md`; the ballots are in
`docs/design/proposals/VOTE-*.md`.

- **Ground and bubbles.** The racing-green ground is gone. Warm graphite
  (`#141312`), one brass signal, 18 pt bubbles with a 4 pt tail on the last
  message of a group, outgoing lifted to `#37302A` after the first emulator
  pass showed the two directions too close. No full-width rows, no spines, no
  wash panels, no repeated names.
- **Grouping.** `buildConversationItems` now emits `showMeta` (oldest message:
  sender name) and `showTime` (newest: time, ticks, tail). A reply, media, poll
  or deletion always starts a new group; five minutes and a day boundary break
  it. Sender names come from the bridge via a new optional `sender_name` field
  on `Message` (stored already, now serialized), falling back to the chat title.
- **Media inline.** Photos bleed to the bubble edge with the caption inside.
  Videos use a server-rendered JPEG poster (`ffmpeg`, added to the Docker
  image), a play badge and a duration pill; tapping hands the file to the OS
  player instead of pretending there is an inline player. Audio is a real
  waveform row with a brass play button; documents are a compact 56 pt card.
  Media height is clamped to 340 pt so one portrait photo cannot fill the
  thread.
- **Composer.** One input pill, one round brass send (mic in the same slot when
  there is no text), and a real 60 × 60 preview of the picked photo _before_
  upload with a remove button and a caption placeholder. Attach, poll and send
  later live in one row; no second toolbar.
- **Connections.** One path per network, no bot/user segmented control; the
  account list is a dot, a name, a status and one action. Instagram now offers
  only the official Meta professional-account fields (`ig_user_id` +
  `access_token`); the dead private username/password path and its tests are
  gone. Telegram/Discord/Slack/Matrix remain the personal-account path.
- **Verification.** Mobile 141 tests and typecheck green; server 187 tests
  green, including a real `ffmpeg` poster test that skips when ffmpeg is
  absent. Emulator pass on `ppipac` (x86_64, debug) covered 1:1, group, reply,
  old/new day separators, photo, video poster, voice note, document, staged
  photo preview and an outgoing photo (echoed back as incoming by the mock
  bridge). Version bumped to **0.4.21**, versionCode 30.

### 0.4.20a: WhatsApp pairing by phone number actually links

- **“Couldn't link device. Check the phone number is correct.”** The code was
  issued, the phone rejected it. Three upstream Baileys bugs, all present in
  7.0.0 and 7.1.1:
  - `link_code_pairing_nonce` was sent as the string `'0'` (`0x30`); WhatsApp
    Web sends a single NUL byte and the phone rejects the mismatched nonce.
  - The first `link_code_companion_reg` notification (sent before the code is
    typed) has no stage and no crypto fields; reading them threw *Invalid
    buffer* and killed the flow before the real `primary_hello` arrived.
  - `requestPairingCode` used `sendNode`, so it returned a code even when
    WhatsApp refused the request. It now uses `query` and rejects; the bridge
    maps 429 to “WhatsApp is limiting pairing…” instead of a dead code.
- **`companion_platform_id` must be a browser id.** Baileys derives it from the
  browser name; `ppipac` mapped to `OTHER_WEB_CLIENT` (9), which WhatsApp
  refuses. The bridge now reports `Browsers.ubuntu("Chrome")` (Chrome = 1).
- **Close 515 is success, not failure.** After the phone accepts the code
  WhatsApp closes the socket with “restart required”; the bridge now reconnects
  without surfacing an error.
- **QR-paired sessions are no longer unpaired on restart.** Baileys sets
  `creds.registered` only for the code flow, so the cleanup that drops a
  half-paired `me` now keys on `creds.account` instead.
- Fixes live in `patches/baileys+7.1.1.patch`, applied by `patch-package` from
  the root `postinstall`; `test/baileys-patch.test.ts` fails if the patch is
  missing. Bridge 65 tests (4 new); typecheck clean.

### 0.4.20: updates that are 7 MB, not 116 MB

- **Why the app seemed never to update itself.** `UpdateGate` checked only at
  launch and on foreground; Android suspends background work, and even after the
  download finished, Android always requires one tap in the package installer
  (silent install needs device-owner privileges). So the honest answer to "why
  don't updates happen by themselves" is: checks happen at launch/foreground,
  the APK download is automatic, the install confirmation is not.
- **116 MB per release was the real problem.** The universal APK carried four
  ABIs (101 MB of `lib/*`); a phone only runs one. Releases now build
  `arm64-v8a` only (~41 MB) and, for the common case, skip the APK entirely.
- **JavaScript updates (`expo-updates`).** `apps/server/src/updates.rs` speaks
  the Expo Updates protocol v1 at `/api/v1/updates/manifest`
  (`Expo-Platform`, `Expo-Runtime-Version`, `Expo-Current-Update-ID`), reading
  `DOWNLOAD_DIR/ota/<runtime>/<platform>/manifest.json` and answering a
  `multipart/mixed` manifest, or `204` when there is nothing newer.
  `apps/mobile/scripts/publish-ota.mjs` exports the Android bundle, hashes the
  files, writes the manifest and copies everything under
  `downloads/ota/<runtime>/android/`. A release that only touches screens,
  copy or styles is a ~6.2 MB Hermes bundle + ~1.2 MB assets: it downloads in
  the background and starts on the next launch, no installer prompt.
- **Runtime versions pin bundles to APKs.** `app.json` now has
  `runtimeVersion: "0.4.20"`; a bundle is only offered to the build that can
  run it, and native changes bump it together with `versionCode`.
- **Visibility and control.** Settings → Updates shows whether the running
  JavaScript came from the build or a downloaded update, and "Check for
  updates" fetches and offers an immediate restart. `UpdateGate` also checks
  for a JavaScript update on foreground and once an hour in a long session.
- `expo-updates` needs a bigger Gradle metaspace; the prebuild's
  `org.gradle.jvmargs` is now `-Xmx3072m -XX:MaxMetaspaceSize=1024m`
  (512 MB failed `expo-updates:kspReleaseKotlin`).
- Mobile **0.4.20**, versionCode 29. Tests: mobile 136 (4 new for the update
  copy), server 186 (3 new for the manifest endpoint), bridge 61, client-core
  35, web 150; typechecks clean.

### 0.4.19: guess the country from the phone, not the language

- **A Czech phone with an English UI defaulted to `+1`.** The region came only
  from the locale (`en-US` -> US), so the first field was wrong and the country
  had to be searched by hand. `deviceRegion` now reads the time zone first
  (`Europe/Prague` -> CZ, 60 zones mapped), because the network sets it
  automatically and it matches where the phone actually is; the locale is the
  fallback. Nothing is sent anywhere — no IP lookup, no permission.
- **The country sheet hid behind the keyboard.** Android 15 draws edge to edge,
  so the modal no longer shrinks when the keyboard opens. `Sheet` now wraps its
  panel in a `KeyboardAvoidingView`, lets the panel shrink, and dismisses the
  keyboard on drag, so the search field and the filtered list stay visible.
- The bridge logs `pairing code issued` (number only, never the code), so a
  successful request is distinguishable from one that silently did not happen.
- Mobile **0.4.19**, versionCode 28. Tests: mobile 132 (4 new), bridge 61,
  server 183, client-core 35, web 150; typechecks clean. APK sha256
  `3c5bdbfb…f91b`, published as
  `/downloads/ppipac-mobile-0.4.19-beta-3c5bdbfb.apk` (`required: true`).

### 0.4.18: repair the identity a failed pairing wrote

- **Why "WhatsApp logged out" was permanent.** `requestPairingCode` writes
  `me` and `pairingCode` into the auth state *before* it sends the node. When
  the 0.4.16 call died with `Connection Closed`, those half-paired creds were
  saved; every later start sent a login as `420792266256`, WhatsApp answered
  with `CB:failure`, and the bridge mapped that to "logged out" for good.
  - Loading unregistered creds now drops `me`/`pairingCode`
    (`clearUnregisteredIdentity`, guarded so registered devices are untouched).
  - A socket close also clears them, because a code belongs to the socket that
    requested it.
  - A real `loggedOut` deletes both copies via `DELETE …/whatsapp/creds`, so
    the next "Show code" pairs from scratch instead of staying stuck.
  - The identity-cleanup rule has its own test file (3 tests), including one
    that asserts a registered device keeps its identity.
- The country picker moved in front of the number: `Field` gained a `leading`
  slot, so the phone row reads `🇨🇿 +420 ▾ | 792 266 256`.
- Mobile **0.4.18**, versionCode 27. Tests: bridge 61 (3 new), mobile 128,
  server 183, client-core 35, web 150. APK sha256 `cff3b159…44e6`, published
  as `/downloads/ppipac-mobile-0.4.18-beta-cff3b159.apk` (`required: true`).

### 0.4.17: a country picker and a pairing code that actually arrives

- **The code request raced the socket.** Baileys only accepts
  `requestPairingCode` once the WhatsApp handshake is done; calling it right
  after `makeWASocket` fails with `Connection Closed` (that is the toast in the
  0.4.16 screenshot). The bridge now calls it on the first `qr` update, which
  the server only emits after the handshake, retries four times, suppresses the
  QR image while a code is pending, and reports `last_error` after 30 s instead
  of saying "Preparing code…" forever.
- **Country picker.** The phone field has a `🇨🇿 +420 ▾` button that opens a
  searchable list of 55 countries; the default comes from the device locale and
  the choice is remembered while the app runs. The placeholder no longer shows
  a country code, so people type `792 266 256` and the hint reads
  "Will use +420 792 266 256".
- "Use another number" now restores what was typed, not the resolved number.
- Mobile **0.4.17**, versionCode 26. Tests: mobile 128 (5 new), bridge 58,
  server 183, client-core 35, web 150; typechecks clean. APK sha256
  `b94c9a12…1c95`, published as
  `/downloads/ppipac-mobile-0.4.17-beta-b94c9a12.apk` (`required: true`).

### 0.4.16: the number without a prefix, and the QR demoted

- **The country code is filled in.** `lib/phone.ts` reads the region from the
  device locale (`cs-CZ` → `CZ`) and prepends that country's dial code to a
  number typed the local way (`777 123 456` → `420777123456`). Explicit `+…`
  and `00…` win, a national trunk `0` is dropped, and 11+ digit input is left
  alone so `420777123456` is not doubled. The field hint shows the resolved
  number before a code is requested, so a wrong guess is visible.
- **The code moved to the top.** The connect screen now opens with the phone
  field and "Show code"; the 8-character code is the first thing under the
  status, with the steps, countdown and "Use another number".
- **The QR is a fallback link**, phrased like "forgot password": a quiet
  "Scan a QR code instead" under the field, never the default screen.
- `POST /whatsapp/session` accepts `{"restart": true}` to drop the current
  pairing socket, so "New code" and the QR fallback always get a fresh socket
  instead of the stored status. The server test counts stop calls.
- Mobile **0.4.16**, versionCode 25. Tests: mobile 123 (8 new), server 183
  (1 new), bridge 58, client-core 35, web 150; typechecks clean. APK sha256
  `af363cea…7617`, published as
  `/downloads/ppipac-mobile-0.4.16-beta-af363cea.apk` (`required: true`).

### 0.4.15: link WhatsApp with a phone number

- **No camera needed.** `POST /whatsapp/session` takes an optional
  `{ "phone_number": "…" }`; the bridge calls Baileys `requestPairingCode`
  (with one retry while the socket opens) and pushes `whatsapp.pairing_code`
  over the WebSocket. The connect screen has **Link with phone number**, a
  number field, and the 8-character code with the
  WhatsApp → Linked devices → Link with phone number steps and a countdown.
  Numbers are normalized to digits (country code required, 8-15 digits) on both
  the bridge and the server; nothing about the code is stored.
- The screen no longer trusts the start response as a bare status (it is
  `{ "status": … }`), so the state updates immediately instead of waiting for
  the next WS event.
- Mobile version **0.4.15**, versionCode 24. Tests: bridge 58 (1 new), server
  182 (2 new), mobile 115, client-core 35, web 150; typechecks clean. APK
  sha256 `13d2be22…838c`, published as
  `/downloads/ppipac-mobile-0.4.15-beta-13d2be22.apk`; the manifest is
  `required: true`.

### 0.4.14: no password on launch, and a faster KDF

- **Why signing in took so long.** The vault key used Argon2id at 64 MiB and
  three passes in pure JavaScript: measured 2.1 s per unlock on this server,
  more on a phone, paid once on top of the server's own password hash. The cost
  is now
  OWASP's interactive baseline (19 MiB, two passes), and a successful unlock of
  an older vault re-wraps it and PUTs the result to `/auth/vault`, so every
  device gets faster after one unlock (0.4 s here). The endpoint only accepts a
  re-wrap while
  the vault is open, with the same verifier and secret source, so a stolen
  token cannot lock the owner out.
- **No password on every launch.** After a successful unlock the DEK is sealed
  in the OS keystore; a cold start posts it to `/auth/unlock` and opens the
  inbox. This is on by default (Settings → Quick unlock → "Ask for the password
  on launch" turns it off), because typing the password into Argon2id after
  every auto-lock is what made the app feel hostile. Sign-out, 401, five wrong
  quick PINs or a server change delete the copy; the password still recovers
  the vault on a new device.
- Quick PIN blobs made with the old cost are re-sealed after one successful
  PIN unlock.
- Tests: client-core 35 (3 new), server 180 (1 new), web 150, mobile 115,
  typecheck clean. A local end-to-end run registered a heavy vault, unlocked
  it, re-wrapped to 19 MiB, replaced it (`200`), confirmed `423` while locked,
  and opened the stored vault again with the same DEK.
- Version bumped to **0.4.14** (mobile versionCode 23). APK sha256
  `060d31eb…b0d5`; published as
  `/downloads/ppipac-mobile-0.4.14-beta-060d31eb.apk` with `required: true`
  (the launch-password fix only helps once installed). The CDN caches
  `/downloads/*` for four hours, so rebuilt APKs get a fresh hash-suffixed name;
  `apk_url` in `latest.json` points at that name.

### 0.4.13: voluntary updates via the manifest

- **Not every update has to block the app.** `/downloads/latest.json` now
  understands `"required": false`. The parser defaults to `true`, so every
  manifest written before today keeps its old forced behaviour and a missing or
  malformed flag can never silently downgrade to "Later". Only a literal
  boolean `false` (or the older `mandatory` name) makes a drop voluntary.
- A voluntary update shows an **Install update / Later** sheet. Nothing is
  downloaded until Install is tapped, the sheet is dismissible, and Later is
  remembered for three days or until a newer build appears.
- Required updates are unchanged: automatic download, progress with bytes,
  non-dismissible until the installer runs, stall watchdog, "Open installer
  again".
- **Add apps is a button again.** The card row from 0.4.12 took a third of the
  inbox on a fresh install. It now sits behind a single "Add apps" button under
  the filters and opens a sheet with one row per source (state + chevron), so
  the chat list starts at the top of the screen.
- 0.4.13 itself stays required because anyone below 0.4.12 still needs the
  cold-start fix; the next cosmetic drop is the first candidate for
  `"required": false`.
- Tests: mobile 115 (1 new for the flag, 6 for the snooze marker) + typecheck clean.
- Version bumped to **0.4.13** (mobile versionCode 22).

### 0.4.12: boot race fixed, one password, terse copy, add apps

- **The app was not really logging out.** `loadServerUrl()` set a `loaded`
  flag before awaiting SQLite, so on a cold start the update gate (which runs
  before the auth restore) consumed the first read and restore got `null`. The
  app concluded the device had no server and showed the setup screen even
  though the session sat safely in SecureStore. Replaced with
  `lib/cached-async.ts`: concurrent callers share one in-flight promise, `null`
  is cached deliberately, a failed load is retried, and `saveServerUrl` seeds
  the cache. 4 new tests.
- **No second password prompt at sign-in.** The vault is wrapped with the
  account password, but sign-in used to adopt a *locked* session before trying
  to unlock it, so the unlock screen appeared for a moment (or permanently when
  the call failed). Sign-in now derives the DEK and posts it to `/auth/unlock`
  before handing the session over; only a PIN-wrapped vault lands on the PIN
  screen.
- **Terse copy.** Pairing and auth screens are step-shaped now: "Enter the
  code:", "Scan this QR code.", "Signed in.", "No answer. Check the address."
  Long essays moved out; one-line honesty notes stay (ban risk, encrypted vs
  plain, key derivation).
- **Add apps on the inbox.** All seven sources appear as a compact card row
  under the filter pills while fewer than two are connected; above that it
  collapses to an "Add apps" text button. WhatsApp opens pairing, everything
  else the accounts sheet.
- **Icon redraw.** The first 0.4.10 mark was two thick rings on a straight
  bridge bar, which read as binoculars. The mark is now actual spectacles:
  wire rims, a high curved bridge, and straight temple arms on the outer
  hinges. Same brass on `#131F1A`, and it still reads at 48 px.
- Tests: mobile 108 + typechecks clean.
- Version bumped to **0.4.12** (mobile versionCode 21).

### 0.4.11: required updates with a real progress bar

- **Updates are forced.** The update sheet no longer has "Later" or a close
  gesture: when the server advertises a newer `versionCode`, the download starts
  by itself and the sheet blocks the app (swipe, backdrop and Android back are
  all disabled through a new `dismissible={false}` option on `Sheet`) until
  Android's installer has run. Canceled installs leave an "Open installer
  again" button instead of unlocking the app.
- **Visible progress.** The sheet now draws a `ProgressBar` rule instead of a
  bare percentage: `14% · 16 MB of 116 MB`, with the fraction clamped and
  `accessibilityRole="progressbar"`. `downloadAndInstall` reports bytes rather
  than a pre-divided fraction, the pure `lib/update-progress.ts` formats them,
  and unknown totals stay indeterminate.
- A 45-second stall watchdog cancels a dead transfer and offers "Try again",
  so a required update can never hang forever on a broken connection.
- Tests: mobile 104 (3 new for progress maths). Web 150, client-core 32,
  server 179, desktop 12+58+16 unchanged.
- Version bumped to **0.4.11** (mobile versionCode 20).

### 0.4.10: the spectacles finally reach the launcher; quick unlock

- **The APK had the wrong icon.** `apps/mobile/android/` is a prebuild artifact
  and is gitignored, so when the brand moved from the light "pp" mark to the
  brass paperclip spectacles, the generated `mipmap-*` and splash drawables kept
  the old art. Release builds up to 0.4.9 shipped that stale icon even though
  `apps/mobile/assets/` was already correct. New
  `apps/mobile/scripts/sync-android-icons.mjs` regenerates every launcher
  density (legacy, round, adaptive foreground, monochrome) and the splash from
  the source PNGs, and the template colours switch to the dark `#131F1A` field.
- **Quick unlock on mobile.** Settings → Quick unlock saves a copy of the
  already-unlocked DEK on the device instead of asking for the account password
  after every auto-lock:
  - PIN: 6–12 digits seal the DEK with Argon2id (`wrapDekForPin`, AAD
    `ppipac:v1:quick:<username>`) in the OS keystore; five wrong tries delete
    the copy.
  - Biometrics/device PIN: the DEK is stored behind `expo-secure-store`'s
    `requireAuthentication`, so Android Keystore / iOS Keychain release it only
    after the OS prompt. `expo-local-authentication` decides whether to offer
    it (phone lock screen enrolled) and names it (fingerprint / face / PIN).
  - The unlock screen defaults to quick unlock when configured and keeps an
    explicit "use account password" path. Both paths still send the DEK to
    `/auth/unlock`; nothing skips the server verifier. Sign-out, 401 and server
    changes wipe the saved key. Documented as convenience, not a second
    factor, in `docs/SECURITY.md`.
- Shared crypto stays in `packages/client-core` so web/desktop can adopt the
  same wrap later; they still require the full vault secret.
- Tests: client-core 14 in `vault.test.ts` (3 new for the quick wrap), mobile
  101 (4 new for PIN rules and the update predicate). Server 179, web 150,
  desktop 12+58+16 unchanged.
- Version bumped to **0.4.10** (mobile versionCode 19).
