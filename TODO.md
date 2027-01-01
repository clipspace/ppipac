# ppipac project status

2027-01-01 final batch: **WhatsApp pairing recovery + Android (ppipac)
identity, native private replies on mobile/web/desktop, encrypted-only storage
(plain mode removed, clippal migrated), web/mobile visual parity, quiet
logo-only loading, deploy `063719`, OTA `95ca137d`, desktop 0.2.13**.
- **WhatsApp pairing fix (web/mobile/bridge/server):**
  - **Root causes:** bridge `browser.ts` iterator returned a Chrome tuple while
    indexed Android iteration expected Android; Baileys 7.2.3 used the iterable
    path → linked device showed `Chrome (Ubuntu)`/Chrome Safari instead of
    Android (ppipac). Web silently auto-refreshed 15 s before the 60 s expiry,
    wiping the socket/issuing a new code while the user typed. `pairing_code`
    was transient WS-only: friend `damura30` tried 3× 01:34–01:39Z and hit
    `pairing_expired`. Multi-account per-user isolation worked (`jachymsolta`/
    `dandul` unaffected).
  - **Bridge `6d7823d9`:** plain tuple `["ppipac","Android","13"]` + Baileys
    patch `services/whatsapp-bridge/patches/baileys+7.2.3.patch`
    (postinstall/prebuild; Dockerfile copies it before `npm ci`) sending
    `companion_platform_id="1"` and
    `companion_platform_display="Android (ppipac)"`; QR Android index 9;
    DeviceProps `os=ppipac`/ANDROID_PHONE/Android UA; stable code/live socket on
    idempotent start (even `replace:true`), explicit refresh live socket,
    expiry `expired`/`pairing_expired`, timeout/401 wipe, stop/abandon,
    per-user isolation; API `getPairingState`/`subscribePairing`/
    `replayPairing`/`refreshPairing`/`abandonPairing`; HTTP
    `/sessions/:user/pairing[/refresh|replay|abandon]`; state fields phase/code/
    phone_number/issued_at/expires_at/last_error/error_code/can_refresh/
    updated_at; events replay `pairing_code`/`qr`; tests 34 files/421,
    typecheck/build.
  - **Server `bd419f93`:** `GET /api/v1/whatsapp/pairing` (`WhatsAppPairing`:
    phase/active/code/phone_number/expires_at/retryable/error/error_code/
    device_name/linked_device_name/updated_at, owner-only no-store),
    `POST /pairing/{refresh,subscribe,abandon}`, WS replay
    `pairing_state`+`pairing_code`; idempotent same-number valid code no
    stop/start; linked requires explicit `replace:true` else `409
    already_linked`; stop/abandon clear; DB persists only active/valid code and
    never logs it; restart reconciliation `unavailable`/retryable; error
    mapping; per-user isolation/cooldown; tests 916 passed/0 failed/1 ignored
    (917 with encrypted batch).
  - **Web `e18c3802`:** no silent refresh/wipe; stable code full TTL +
    countdown/progress; explicit Get new code confirm/Stop pairing; phone input
    preserved; recovery via subscribe/GET+WS replay on open/reconnect/focus/
    visibility/online; explicit refresh; `/whatsapp/stop`; phases/label from
    real `linked_device_name` (no invented Android); friendly errors
    already_linked/unlink/unsupported/locked/rate-limit/network; a11y; 29
    `connect.*` keys ×19; tests 83 files/1209.
  - **Mobile `ec45ea8d` + `2275385a`:** stable code/TTL, explicit New code/QR/
    Stop, recovery GET+subscribe replay, phases, server-provided label, QR
    polling scannable/foreground recovery/New QR, 18 keys ×19, review hardening
    (phone country format, snapshot apply/out-of-order guard, unmount abandon);
    tests 253 files/3396.
  - Existing linked sessions keep the old label until fresh unlink + re-pair;
    `damura30` can retry after deploy; live WhatsApp acceptance of Android
    (ppipac) display not device-tested; fallback `WA_BROWSER=web`.
- **Private reply native quote fix (mobile/web/desktop/server/bridge):**
  - **Root cause:** old clients baked `> Sender: text` because the server
    rejected cross-chat `reply_to`; live message `ed26ffc5…` delivered/read
    with `reply_to NULL`.
  - **Server `c38b114f`:** send/scheduled accept `private_reply_message_id`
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
  - **Bridge `2c47fbcd` + `ab66ea4e`:** explicit `contextInfo` (`stanzaId`,
    source `remoteJid`, `participant`, sanitized `quotedMessage`), cache hit
    preferred/cache-miss snapshot fallback, polls synthetic quoted key, normal/
    same-chat unchanged, JID/alias normalization, view-once/deleted/media safe
    snapshots, mock parity; tests 33 files/408, build/typecheck; real WhatsApp
    device QA pending.
  - **Web `cfaff485`:** Reply privately opens/reuses DM via
    `openDirectChatFromMessage`, real composer quote state, sends
    `private_reply_message_id` (scheduled too), outbox persists idempotency/
    snapshot, 409/legacy fallback once same `client_id` clean localized prefix
    without raw `>`, hydrated/raw quote cards sender·group with media/voice/
    view-once icons, tap jump `/app/chat/<source>?message=<id>` or toast,
    legacy `> ...` styled blockquote, 24 keys ×19; tests 76/1146.
  - **Mobile `f715a89a`:** source snapshot into DM composer reply state,
    `private_reply_message_id` via normal send/outbox (snapshot local stripped
    on wire), offline retry same `client_id`, fallback once same `client_id`
    persisted, quote cards/jump/legacy blockquote, 8 keys ×19; tests 250
    files/3370.
  - **Desktop `898ca704`:** Reply privately action (group incoming WhatsApp
    only, `Capability::PrivateReply`) → `POST /chats/direct/from-message`,
    composer quote state, `private_reply_message_id` via outbox/retry/offline,
    quote cards/jump/legacy blockquote, 409 fallback clean prefixed message,
    API/models `open_direct_chat_from_message` + snapshot parsing; tests core
    245+26+6/app 96/ffi 22 (later totals differ). Desktop has no scheduled flow
    for `private_reply_message_id` (caveat).
- **Remove unencrypted/plain storage mode completely:**
  - Audit: `StorageMode::Plain`/`PlainVault`; live only plain account was
    `clippal` (5 human accounts encrypted); `/api/v1/export` decrypted JSON
    remains a separate pending decision.
  - **Server/contracts/scripts `2d668da2`:** removed Plain enum/vault/branches/
    `open_plain`/plain_mode fields; register/setup require encrypted vault
    (`400 encrypted_required`), legacy plain login/session `403
    plain_migration_required`, `POST /auth/migrate-storage`; DB users rebuild
    `CHECK(storage_mode='encrypted')` + `legacy_plain`. **Clippal migration:**
    startup `assistant::bootstrap` creates/loads `data/assistant.key` (0600,
    32 B master never logged), Argon2id server-managed vault
    (`kek_source:"server"`), re-encrypts 206 messages text/raw_metadata/poll/
    mentions/media transcription/rules/SMS, 26 media files PPIPAC1,
    credentials, scheduled/reminders; idempotent/crash-safe; auto-unlocks
    clippal in memory. Clip-pal scripts use authenticated
    `/internal/agent/clip-pal/{messages,context,media}` +
    `/internal/agent/users`/`gen-z` with loopback `AGENT_TOKEN` (`scripts/lib/
    clip-pal-server.mjs`, no direct DB/media reads; `--db/--server-db`
    removed; server must run). Tests **917 passed/0 failed/1 ignored**, node
    scripts 10/10, contracts typecheck/OpenAPI. **Key loss = clippal history
    loss; keep `data/assistant.key` safe.**
  - **Web `5458d36a`:** `StorageModeFieldset` removed, always encrypted
    register/setup/`encryptedAccountFields`, API rejects legacy plain user/vault
    `encrypted_storage_required`, friendly mapping, legacy stored sessions
    blocked with guidance (no delete), cache/outbox sealed-only (unsealed cache
    rejected/removed, plaintext outbox envelopes/media rejected), i18n ×19
    `auth.encryptedRequired`; tests 86 files/1235.
  - **Mobile `834407d1`:** register no mode/segmented/warning, always
    `storage_mode:"encrypted"`, auth/restore/unlock/lock/auto-lock/status/
    account/details/Drive/server-backup encrypted-only, legacy plain vault
    blocked with migration message (no open/wipe), i18n ×19
    `auth.plainMigrationRequired`/`err.encryptedRequired`/backup keys; tests 255
    files/3411; mobile local cache/outbox/notification payload sealing remains a
    separate gap.
  - **Desktop `df329981`:** `StorageMode::Plain`/`Vault::Plain` removed,
    register always encrypted password+PIN, plain login/session
    `EncryptedStorageRequired` friendly migration, old plain `desktop.json`
    refused in memory (not deleted), cache always sealed, plain labels/gates
    removed; tests core 249+28+6/app 101/ffi 22.
- **Web mobile visual parity + quiet loading:**
  - V1 `e1dd2c9e`: shell `MobileBar` removed; inbox search pill + 5 tabs
    All/Unread/Archived/Starred/Snoozed, quiet empty, long-press sheet, 60 px
    FAB + 48 px action pills (clip pal/New chat/Connect source/Mark all read),
    Starred/Pin, mobile More hidden; dock native floating capsule 12 px inset/
    56 px/r28/accent pill/13 px label with Messages `/app`, clip pal, Settings,
    Account sheet (status circuits+Sources/Saved/Rules/Lock; Experimental
    omitted no web feed route); desktop spine/rail/3-pane preserved.
  - V2 `8fdbe642`: 52 px safe-area header tap avatar/title→details, 28 px
    sender avatar/name in groups, 1 px/10 px group spacing, compact 56×36
    borderless typing bubble, hidden mobile action pill + long-press/context
    sheet, 44 px borderless composer pill attach/camera in-pill, mobile
    schedule via attach menu, filled accent mic; call button omitted (no web
    call handler); desktop preserved; tests 78/1164.
  - V3 `8ae5c9ef`: auth underline Field + signal/pink button + Change-server
    `/setup`; unlock no letterhead/tagline; LegalLinks kept subtle all
    viewports, TranslationFeedback hidden `<md`, serverURL+language order;
    settings 54 px header/search/grouped 56 px index + `/app/settings/[section]`
    panels reachable, anchors & Drive `?drive=` redirects preserving hash/query;
    desktop long-scroll preserved `md+`; loading PpipacMark spectacles 1.4 s
    breathe no bar; quick-PIN/biometric web absence caveat; register/setup
    still boxed outside scope; tests 83/1208.
  - Loading: mobile `9b67623d` (BootScreen/layout/update/restore running,
    PpipacMark, hidden a11y, reduce motion; tests 250/3369), web `2ed37f58`
    (LoadingScreen logo-only + app/loading.tsx, hidden load copy, a11y; tests
    76/1146), desktop `170ee058` (Screen::Loading vector spectacles
    `app/loading.rs`, title ppipac, theme-aware accent/ink, breathing 1.4 s,
    reduce motion; app 109); rule `63105d5f` `docs/UI-GUIDELINES.md` + AGENTS/
    web AGENTS/design/CLIENT-PARITY/TODO links (icon/logo-first, text-last,
    logo-only loading).
- **Deploys/releases:**
  - Web deploy 2027-01-01 06:37:19 CET, backup
    `/tmp/opencode/ppipac-deploy-20270101-063719` (env 0600, sqlite, server/
    web/bridge, clippal backup, `assistant.key` backup 0600); server release
    sha `835989c3…`, tests 917/0/1 ignored; bridge 34/421 + Baileys patch
    verified runtime `getPairingCodePlatform(["ppipac","Android","13"])` →
    `{"id":"1","display":"Android (ppipac)"}`; web BUILD_ID
    **`ArkcGmoZvWgoRkPU5PPhr`** (86 files/1235, 22 routes; markers
    connect./private_reply/encrypted_required/Encrypted/system.activity/
    PpipacMark/navigator.share/pollStateRules/transcribeMessage/
    plain_migration_required/migrate-storage). Clippal migration verified:
    rows 206/files 26, users table rebuilt CHECK encrypted all 6 encrypted
    legacy_plain 0, clippal vault `kek_source:server`, 208 messages/206
    non-null encrypted, 26/26 media PPIPAC1, `encryption_migrated_v1`,
    internal agent messages/context/users/media verified no token logged,
    decrypted media hash matches pre-migration backup, agent alive; human
    vaults sha unchanged mode 600/sessions preserved (`jachymsolta`/`dandul`;
    `damura30` error `pairing_expired` preserved); stack PIDs all alive ports
    18090-18103 health 200, whisper ready=true, logs clean, Caddy unchanged;
    public health/showcase/Laravel/OTA 0.9.4/latest 0.9.6-66/`/dl`/`/i`/i.sh
    OK; `app.ppipac.solta.tech` NXDOMAIN; WA pairing APIs unauth 401, bridge
    token GET pairing 200 idle for 3 users; POST register plain → 400
    encrypted_required user count 6; vault locked after restart → PIN unlock.
  - OTA runtime 0.9.4 latest **`95ca137d-c1ec-5198-a51b-12e1532e80c5`**,
    createdAt `2027-01-01T05:34:49.907Z`, bundle 12,284,244 B, hash
    `63187P-CaGOf0jsgMdUiISdBVfCEJ0ICtLWDrfTw0_w`, 42 assets, backup
    `/tmp/opencode/ota-0.9.4-android-backup-pre-private-wa-encrypted`;
    markers privateReply helpers/connect/pairing/PpipacMark/
    `auth.plainMigrationRequired`/`err.encryptedRequired` + prior; APK
    0.9.6/66 unchanged.
  - Desktop **0.2.13** `9f4bde9c`, tag `desktop-v0.2.13`, workflow
    `53095149554` success 5/5, 14 assets; tests core 249+28+6/app 109/ffi 22;
    linux sha/`--help` 0.2.13/`--check-update` verified; host self-update
    pending.
- **Business plan/promo (delivered):** `promo/business-plan.html` 15 pages/
  38 sources (207,402 B) + `promo/business-plan-summary.txt` +
  `/tmp/opencode/ppipac-business-plan-2027.html`; recommended pricing (Free
  self-host core; Pro Hosted 9 €/mo or 84 €/yr; Self-host Pro licence 129 €
  early 99 €; Setup 249 €; Team 7 €/seat/mo; Agency 149–299 €/mo + onboarding
  600–1200 €; Orbit kit 49 € early 39 €); base 22,590 € revenue/18 mo, M18 MRR
  ~1570 €, cash 8660 € before owner pay; emailed via `msmtp -a bot
  --from=jachym@solta.tech` exit 0 (HTML body + business-plan.html + summary).
  Promo pack delivered after the docs commit: `promo/promo-page.html`
  (209,824 B), `promo/promo-scripts.md` (24,472 B), `promo/
  ppipac-promo-vertical.mp4` (1080×1920, 15 s, 4,575,290 B), `promo/
  ppipac-promo-horizontal.mp4` (1920×1080, 20 s, 6,161,480 B), `promo/
  orbit-promo-vertical.mp4` (1080×1920, 15 s, 3,600,737 B); H.264 High yuv420p
  + AAC LC stereo 44.1 kHz, 30 fps, ffprobe clean; built locally HTML/CSS/SVG
  timeline → Playwright Chromium frames → ffmpeg + JS ambient audio (AI video
  generator returned insufficient credits); copies also in `/tmp/opencode/`;
  not public. Second email via same msmtp delivered promo pack (19.69 MB,
  HTML+plain body + promo-page.html + scripts.md + 3 MP4s MIME base64) exit 0.
  Videos remain untracked/not committed. Mail workaround: always use
  `msmtp -a bot --from=jachym@solta.tech` (default bot.solta.tech From 550
  unauthorized).
- **Open items/skips:** `/api/v1/export` decrypted plaintext JSON decision
  pending user; mobile local cache/outbox/notification payload sealing separate
  gap; existing linked WA sessions keep Chrome label until fresh unlink+
  re-pair; live WhatsApp acceptance of Android (ppipac) label + real-device
  private reply cross-chat quote QA pending; `damura30` retry after deploy;
  desktop no scheduled private reply; web quick-PIN/biometric absent; register/
  setup boxed fields; `app.ppipac.solta.tech` NXDOMAIN + djt-group DNS
  blockers; Cloudflare TTL; desktop host self-update; Orbit threads-search/QA/
  budget pending; Blood waiting; daily digest findings pending; skips pending
  OK (desktop mic recording, Android-only OS notification avatars, feed/reels
  absent web/desktop, Linux desktop share clipboard fallback).

2027-01-01 batch: **"Chat updated." system-message fix on mobile+web+desktop
(bridge-meta + server cleanup migration), desktop 0.2.12, OTA `eff06d3f`,
web deploy `lvZ_L8AlUstCZflI-mE-y`, mail channel workaround**.
- **Root cause:** Instagram `action_log` rows fell back to bridge-meta
  `instagram-user/session.ts:3120` `text: description ?? "Chat updated."`;
  live row was exact 13-byte `Chat updated.` beside old `Just You` row
  (user screenshot, Instagram chat `lezeni🐒`, 20:37 CET).
- **Fixes (all deployed):**
  - bridge-meta `91385b68`: `instagram-user/action-log.ts` trims and detects
    generic placeholders, classifies activity, dedupes; session skips
    missing/blank/generic action_log (marked seen/cursor advances) and emits
    meaningful trimmed descriptions with `activity_type`/`activity_id`/
    `activity_actor_ids`/`activity_target_ids` metadata deduped across
    polls/reconnects; no other fallback in services; tests 26 files/353 +
    tsc build.
  - server `14b422fe`: live/locked queue/history/import/forward/local ingest
    drops `Chat updated` variants + raw `[xma_*]` placeholders, keeps
    meaningful text; `UserStorage::open` plain startup and encrypted unlock
    migration v2 decrypts `kind=system`, hard-deletes generic `Chat updated`
    rows, recomputes `last_message_at`, reduces unread, clears dangling
    `reply_to`, bumps `updated_at`, no plaintext logs; tests **894 passed /
    0 failed / 1 ignored**. Follow-up `b1e4fe8f`: compact metadata allowlist
    adds `activity_type`, `activity_id`, `activity_actor_ids`,
    `activity_actor_names`, `activity_target_ids`, `activity_target_names`,
    `actor_name`, `target_name` (bounded/trimmed; WS same allowlist +
    compact tests); tests **896 passed / 0 failed / 1 ignored**.
  - mobile `9e307e03`: `lib/system-message.ts` hides legacy generic/empty/
    emoji/technical/path rows and maps `activity_type` (joined/added/left/
    title/photo/disappearing/pinned/theme/nickname/created/call) to
    localized `message.activity.*` (12–13 keys ×19 locales) with actor/
    target names; `message-row.tsx` hides + centered subtle divider with
    icon/a11y; conversation/format/preview snippets exclude placeholders;
    raw-metadata whitelist keeps `activity_*`; tests 249 files/3344.
  - web `e291f0d5`: `lib/system-message.ts` same hide/localize/sanitize
    control/bidi/bound length; `message-item.tsx` centered muted YORD divider
    with icon, role=status/aria, RTL `dir=auto`, no action controls;
    `groupMessages` drops hidden without orphan day separators; cache
    preserves kind/text/activity metadata; 13 `system.activity.*` ×19; tests
    72 files/1114.
  - desktop `ef584068`: core `system_activity.rs` hides generic/emoji/
    technical, classifies metadata/text activities with English labels/icon
    hints, sanitizes/bounds; view centered muted divider (glyph+rules, wrap,
    no bubble/avatar), skips hidden before day/grouping, view-once stub
    preserved, no reply/react/thread/share actions on system rows; tests core
    243+26+6 / app 82 / ffi 22, fmt clean.
- **Releases/deploys:**
  - OTA runtime 0.9.4 latest **`eff06d3f-ec89-5ab3-a039-79a802593d6f`**
    created `2026-12-31T23:12:02.772Z`, bundle 12,261,134 B, hash
    `nLss6kbhQd_12ilHYDpeooFz595TtWoq5k6YcJd0Pig`, 42 assets, backup
    `/tmp/opencode/ota-0.9.4-android-backup-pre-chat-updated`.
  - Web deploy `20270101-000936`: backup
    `/tmp/opencode/ppipac-deploy-20270101-000936`, BUILD_ID
    **`lvZ_L8AlUstCZflI-mE-y`**, server sha `6a82d7c9…`, meta dist rebuilt,
    stack PIDs server 2133185 / wa 2133194 / chat 2133198 / meta 2133202 /
    snap 2133206 / web 2133209 / clip-pal 2133220, health 200; vault locked
    after restart → PIN unlock triggers `migration_legacy_placeholders_v2`
    cleanup (DB read-only: 2 target chats, 0 visible plaintext `Chat updated`,
    unread_negative 0); DM `chat-updated-deploy-20270101-000936`. Note
    `/tmp/opencode/ppipac-deploy-latest` symlink is stale (points to
    `20261231-132444`); final backup is `20270101-000936`.
  - Desktop **0.2.12** `3b07685e`, tag `desktop-v0.2.12`, workflow
    `53054093670` success 5/5, 14 assets, tests core 243+26+6 / app 82 /
    ffi 22; linux sha/`--help`/`--check-update` verified; host self-update
    pending.
- **Mail/README:** mail channel works via
  `msmtp -a bot --from=jachym@solta.tech` (earlier `-a bot` default From
  `bot.solta.tech` was unauthorized 550); completion email sent 2027-01-01;
  README current status updated (`c81a4cb2`) and beta-design README
  `dba8461b`.
- **Design rule (docs-only):** quiet, icon-first UI codified in
  `docs/UI-GUIDELINES.md` and linked from root `AGENTS.md`,
  `apps/web/AGENTS.md` and `docs/DESIGN-LANGUAGE.md`: loading/splash =
  ppipac or Šolta.tech mark + subtle indicator, no text walls; empty/error/
  offline/permission/queued/sync = one icon + at most one short action;
  success = tick/one-word toast; accessibility label may be visually hidden;
  review checklist included. App loading-screen implementation runs in the
  parallel loading-screen batch (not in this docs-only commit).
- **Remaining/open:** Orbit threads-search JS pending + QA/budget; Blood plan
  waiting; parity skips pending user OK (desktop mic recording, OS
  notification avatars Android-only, feed/reels absent web/desktop, Linux
  share clipboard fallback); Laravel DNS blockers; Cloudflare TTL; desktop
  host self-update; vault unlock live tests (cleanup migration + STT + IG
  Range 206); daily digest security findings pending; `app.ppipac.solta.tech`
  NXDOMAIN.

2026-12-31 third batch: **Share option across mobile+web+desktop (user request
"přidej option že sdílet nebo jako share"), desktop 0.2.11, OTA `02b68568`, web
Share deploy, feed-proxy/Orbit/Blood status**.
- **Share option — all three clients (parity done):**
  - Mobile `6523a4a4`: `lib/share.ts` payload builders (text/context + deep
    link `ppipac://chat/<id>?message=<id>`, poll, vCard, chat info, link, feed;
    Android appends URL, iOS uses `url`); media cached URI or download with
    progress → `expo-sharing`, fallback text/link; 17 new i18n keys ×19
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
    Details/contact; **Linux desktop has no native OS share sheet** → copies
    payload/link + toast; core **231+26+6** / app **78** / ffi **22**, fmt
    clean.
- **Releases/deploys:**
  - OTA runtime 0.9.4 latest **`02b68568-b570-5278-ad4b-924ef6b8c62f`**
    created `2026-12-31T20:08:25.423Z`, bundle 12,247,313 B, hash
    `b4uO9-h1SR_7FSlFhzQLr1zkH2ihB9OpouLzaBADEpY`, 42 assets, backup
    `/tmp/opencode/ota-0.9.4-android-backup-pre-share`; supersedes feed-proxy
    `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` (backup pre-feed-proxy) but mobile
    proxy fix is included; runtime stays 0.9.4 for 0.9.4/64, 0.9.5/65,
    0.9.6/66.
  - Web deploy Share: **2026-12-31 21:08:04 CET**, backup
    `/tmp/opencode/ppipac-deploy-20261231-210804`, web BUILD_ID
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
  - Feed proxy live deploy (recorded below; correction): deployed
    2026-12-31 18:45:39 CET, backup
    `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…`
    with `instagram/media/stream`, `stream_url`/`media_proxy_url`,
    `upstream_expired`; tests **889 passed / 1 flaky retention test (passes
    isolated) / 1 ignored**, 3 new proxy tests pass; proxy auth smoke
    (401/400/401 expired/tampered/502 expired/404 foreign account) OK; live
    Range 206 not smoke-tested (vault locked → bridge-meta IG disconnected) —
    unlock PIN. Web BUILD_ID unchanged then `j2dldlZpPMrBpbTCv12ZW`.
- **Orbit `beta-design` status (pending, separate branch):** last committed
  HEAD `e1b377cd` (chat-extras prototype, pushed `origin/beta-design`).
  Remaining uncommitted worktree files in
  `/home/jachym/ai_slop/ppipac-beta-design` are not lost, pending final
  integration/QA agent that was repeatedly rate-limited: modular CSS split
  `base/components/index/overlays/performance/screens` + `web/css/components/
  overlays`, photos `sq-*`, `threads-search.html` + vendor, `qrcode-generator`
  vendor. QA report / 82-item checklist full verification pending; budget
  checker aggregate fails though index entry passes; real backend wiring,
  calls placeholder, real device/T-Mobile not measured.
- **Blood prep (no port yet, separate branch):** Blood 0.0.28 `~/.blood`
  (`~/.blood/bin/blood`), worktree `/home/jachym/ai_slop/ppipac-blood` branch
  `blood-port` `cfb0814e` pushed (`origin/blood-port`), plan
  `blood/BLOOD-PORT-PLAN.md`, smoke VM tests 2/2; **no actual Rust port yet
  (waits user go-ahead)**; clang/lld/wasm-ld/Vulkan/wgpu-native blocker.
- **Parity skips recorded with reason + user OK pending:** desktop microphone
  recording/countdown; OS notification avatars Android-only; feed/reels UI
  absent on web+desktop (server proxy shared); Linux desktop has no native OS
  share sheet → clipboard+toast (Share itself implemented on all platforms).
- **Open items:** vault unlock live tests (STT transcribe live UI, IG Range
  206 through proxy), bad poll `73a3848e…` heal-write observed? (docs earlier
  said unobserved; reads normalize); Cloudflare TTL `/dl` stale 0.9.5 until
  TTL, `/build/assets`/OTA cache TTL; Laravel DNS blockers; desktop host
  offline self-update; Blood toolchain; daily digest security findings ack.
  Earlier open items remain (desktop Drive restore/offload UI, residual
  web/desktop parity, real device/OTP/Drive OAuth tests, 5,501 old WA group
  rows replay, Wookie saved name, Snapchat live validation).

2026-12-31 second batch (later): **voice recording/transcription
(mobile+web+desktop), WhatsApp poll false-close fix, Android notification
sender avatars, reels default unmute + Instagram media proxy, WhatsApp-style
typing bubble, placeholder heal, APK 0.9.6/66, desktop 0.2.8/0.2.9/0.2.10,
OTA runtime 0.9.4 `4c2a558f`, live server/web deploys, Laravel countdown +
Caddy perf, Orbit `beta-design`, Blood port prep**.
- **Voice messages — recording upgrades:**
  - Mobile `827a7e9a`: live 32-bar waveform via `isMeteringEnabled` metering
    (real peaks JSON ≤64 peaks), elapsed + countdown `0:56`, distinct
    pause/resume + dimmed paused overlay, 700 ms minimum, 60 s auto-stop + 5 s
    haptic alert, waveform JSON + duration uploaded through outbox, real peaks
    in bubble + tap-to-seek with fallback; 6 i18n keys ×19 locales; 243 files /
    3227 tests.
  - Web `03427ecc`: `AnalyserNode` 28-bar waveform, `MediaRecorder`
    pause/resume + `RecordingClock`, countdown `0:56`, min/max durations,
    waveform/duration upload via `mediaUploadFields`/outbox/scheduled; 6 keys
    ×19; 66 files / 1022 tests.
  - Desktop `338b3012`: playback parity with Symphonia (m4a/AAC/mp3/ogg/wav/
    flac) + runtime `oxideav-sysaudio`, play/pause, waveform progress + click
    seek/elapsed/total, loading/unsupported/error states, cross-track pause,
    server waveform/transcription wired; new deps Symphonia MPL-2.0 +
    oxideav-sysaudio/dlsym/oscall MIT; core 214+26+6 / app 67 / ffi 22.
  - **Skipped:** desktop microphone recording/capture + countdown not
    implemented (needs mic capture permission + encoder); playback/waveform/
    seek present. Gap recorded here + `docs/CLIENT-PARITY.md`; **explicit user
    OK pending** for closing.
- **Voice messages — transcription:**
  - Server `26d8fd99` + `6124dc8a`: providers
    `PPIPAC_STT_PROVIDER=whisper|gemini|google|mock|none` (auto
    whisper→gemini→google→disabled; local `whisper-cli` b5907 +
    `ggml-base.bin` checksum-verified installed gitignored `.tools/whisper/`,
    smoke-tested with flite; Gemini `gemini-transcribe-1` free tier + Google
    Cloud Speech V1 60 min/month free + deterministic mock).
    `POST /api/v1/messages/{id}/transcribe` (`202` pending / `200` cached /
    `423` locked / `400` `not_audio` / `413` `audio_too_large` / `400`
    `audio_too_long` / `400` `transient_media`), `GET
    /api/v1/messages/{id}/transcript` returns `{message_id,status,text,
    language,error}`, `status none|pending|ready|failed|unavailable`;
    encrypted at rest `transcription_enc` AAD
    `media.transcription:<media_id>` + legacy plaintext auto-encrypt;
    message-level transient view-once/deleted/expired rejection
    `transient_media` (hidden/deleted media state or left chat returns `404`);
    ffmpeg 16 kHz mono whitelist; 20 MiB / 5 min / 120 s job limits (Google
    Speech V1 effective sync caps 10 MiB / 60 s); semaphore 2; single-flight;
    stale pending settled on read; WS `message.updated`; server **886 passed /
    0 failed / 1 ignored**. Live `deploy/.env` has `PPIPAC_STT_PROVIDER=whisper` +
    `WHISPER_BIN`/`WHISPER_MODEL`/`WHISPER_THREADS`/`STT_LANGUAGE`; server log
    `provider=whisper ready=true`. Local whisper default is privacy-safe;
    Gemini free tier caveat (30 RPM / 300 RPD, free-tier data may be used).
  - Mobile `263e0a58`: Transcribe/Přepisuji…/transcript disclosure/copy/share,
    API POST/GET, 1.75 s × 60 s poll + WS merge, 18 keys ×19; 245 files / 3277
    tests.
  - Web `386ff99b`: `VoicePlayer` disclosure/transcribe states, polling
    1.75 s × 30, 23 `voice.*` keys ×19; 68 files / 1063 tests.
  - Desktop `deeeb438`: voice card transcribe/loading/error/copy/share, API
    helpers, polling, recovery/focus, `501 unsupported`; core 220+26+6 / app
    75 / ffi 22.
  - Deployed server + web 2026-12-31 15:46:47 CET, backup
    `/tmp/opencode/ppipac-deploy-20261231-154647`, web BUILD_ID
    `j2dldlZpPMrBpbTCv12ZW`, server sha `e31acdb8…`; OTA runtime 0.9.4
    `09c4510a-76d7-541a-aea3-93fe12c1fa70` (created 14:48:27Z, bundle
    12,180,334 B, hash
    `3__kheAWY_5eqhSNhR8mBjRnqoIVSPWjfGZDbaPtmuk`, backup
    `pre-transcribe`); desktop 0.2.10 `53ef4db3` tag/workflow `52985262204`
    success 5/5, 14 assets; live vault unlock required.
- **WhatsApp polls false closed fix:** root causes were (1) server close
  endpoint swallowed bridge error/unconditionally closed, (2) sticky OR merge
  of closed/expiry, (3) web composer showed expiry for WhatsApp, (4) server
  accepted unsupported expiry. Server `ea616e21`: capability matrix
  `poll_capabilities`/`normalize_for_source`, close requires source/owner +
  successful bridge else `409`/error with no local mutation, create/send
  reject unsupported expiry, storage `heal_stale_polls` re-encrypt safe, state
  heal on unlock/startup + broadcast; tests **873 passed / 1 ignored** (newer
  than prior 872 count). Mobile `797815bd`: source-aware helpers, WhatsApp
  always open/votable, IG/Discord/Telegram/Matrix respected, composer omits
  expiry; 243 files / 3231 tests. Web `b4565e37`: source-aware, composer hides
  expiry + strips it; 66 files / 1030 tests. Desktop `b0f6ac8e`: source-aware
  helpers/view/composer; core 218+26+6 / app 68 / ffi 22. Deployed in
  13:24:44 deploy backup `/tmp/opencode/ppipac-deploy-20261231-132444` (with
  server avatar push `b28d3010`, 872 passed / 1 ignored); web BUILD_ID
  `G6Q2oOIJT7teRnBmsBfPV`; vault unlocked 12:48Z; live bad poll `73a3848e…`
  heal-write not observed but reads normalize via `get_message`.
- **Android notification sender avatars:** root causes (missing
  `sender_avatar` in locked/call push paths, native negative cache 403/404
  permanent, repost gated by activeNotifications/slot, shortcut icon missing, no fallback; live server cache/signed URLs verified). Server
  `b28d3010`: all notify paths signed `avatar` + `sender_avatar`, lock-safe
  routes, ETag/Cache-Control/304 with UA `ppipac-notifications`; 872 passed /
  1 ignored. Native `730e295b`: bounded backoff retries, per-sender URL
  persisted/reused, latest push repairs row, group never uses chat icon as
  sender photo, shortcut Person icon, summary icon, `setImportant(true)`,
  relaxed repost, 1:1 avatar fallback; Kotlin 25 tests + compile OK. JS
  `516efa9d`: canonicalize signed `sender_avatar`/`avatar` to API routes,
  aliases, preserve/merge on seed eviction, fallback
  sender→participant→API→last-good→direct chat, never group composite; 243
  files / 3241 tests. Native requires **APK 0.9.6/66** (released).
  **Skipped:** OS notification avatars are Android-native only (web
  Notification single icon, desktop chat-level, iOS no MessagingStyle); gap +
  reason recorded here + `docs/CLIENT-PARITY.md`, **explicit user OK
  pending**.
- **Reels/feed — default unmuted:** mobile `00d677a7` (`InstagramPostViewer`
  uses `useFeedSound`, default on/persisted/no reset; inline cards muted; 241
  files / 3194 tests) + main backport `3f8b4458` pushed `origin/main` (old
  `instagram-reels.tsx` `useFeedSound`/pref; 125 files / 1647 tests); web
  `7b599a12` (media-lightbox attempts unmuted play, `NotAllowedError` fallback
  muted + localized `media.tapToUnmute` ×19, first gesture unmutes, manual
  mute wins; 64 files / 989 tests; deployed 10:37:17 backup
  `/tmp/opencode/ppipac-deploy-20261231-103717`, web BUILD_ID
  `3XSN6qGYo7qd2h3loBMe-`); desktop has no video/reels surface → skip note.
- **Feed reel `UnknownHost` playback:** server `7d843f23` adds
  `GET /api/v1/instagram/media/stream` (Bearer **or** signed token 24 h,
  Range `206`/`416` headers, `Accept-Encoding: identity`, 512 MiB/timeouts,
  SSRF HTTPS allowlist `*.fbcdn.net`/`*.cdninstagram.com`/`*.fbsbx.com` +
  private/loopback reject + redirect DNS check max 3, refresh via bridge
  `GET /accounts/{id}/instagram/media?shortcode=` with 10 min cache / `502 upstream_expired`;
  feed/reels/stories media gains `stream_url`/
  `media_proxy_url`, feed/reel items also gain `shortcode`/`media_id`/
  `permalink`; tests 889 passed / 1 flaky retention test (passes isolated) /
  1 ignored, 3 new proxy tests pass). Deployed 18:45:39 backup
  `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…`,
  proxy auth/smoke OK, vault locked after restart → unlock PIN, bridge-meta
  IG disconnected while locked; live Range 206 not smoke-tested due locked;
  web unchanged BUILD_ID `j2dldlZpPMrBpbTCv12ZW`. Mobile `9ad9af83`: proxy
  preferred relative/signed/fallback CDN, cache uses proxy, cache
  invalidate/re-key/refresh on retry, friendly Exo/Java error mapper
  offline/expired/notFound/unsupported/generic for reels + video-player, real
  retry refetch post + pool/cache update + remount + spinner, Open in
  Instagram permalink, 4 i18n keys ×19; 246 files / 3303 tests. OTA
  `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` created 17:46:53Z bundle 12,219,078 B
  hash `RWtRLk-ncWBjq7jhJDzJz_KcqnbdxDQMDbXUp6d34xqc` (backup
  `pre-feed-proxy`), applies runtime 0.9.4. **Skipped:** web/desktop have no
  feed/reels UI; server proxy shared for future.
- **Typing indicator WhatsApp-style:** mobile `931923ce` (per-user typing
  state `lib/typing-state.ts`, 5 s TTL/6 s visibility, own filter, cleanup,
  removed header dots, typing bubble as inverted FlashList header above
  composer incl empty chat/keyboard/RTL/reduced motion/group avatar names,
  `chat.typingOne/Two/Many` ×19; 241 files / 3188 tests); web `b7e47e71`
  (per-user map, bubble in scroll log above composer, group names,
  `role=status`, near-bottom scroll, i18n ×19; 63 files / 973 tests); desktop
  `ec7a2eba` (`TypingStore` per-chat/user, TTL, header removed, 3-dot canvas
  bubble at end `message_list` incl empty, group avatar/name, reduce-motion
  static, labels typing…/X is typing…/X and Y…/N people…; core 210+26+6 / app
  52 / ffi 22). Shipped in desktop 0.2.8 `3af7c6e3` (and remains in 0.2.9/0.2.10).
- **Reel placeholder heal:** mobile `f87ce043` (`needsCanonicalHeal` all
  rows/pages, `canonicalHealSignature` in `staleHeadKey`/`headFetchRef`,
  canonical beats seeds, late seed replay safe, spinner + neutral
  `media.notificationPlaceholder` "Loading attachment…"/"Načítám přílohu…"
  ×19; 241 files / 3193 tests); web `5d02d9e3` (all-rows `isHeadStale` scan,
  `canonicalHealSignature` dedupe, seed merge, loading status + i18n copy ×19;
  63 files / 982 tests); desktop `7f3b6d44` (retry failed media bounded
  backoff/dedupe on chat open/focus/foreground/`SyncDone` + canonical heal;
  core 213+26+6 / app 56 / ffi 22); desktop has no notification seed path.
- **Releases/versions:** OTA runtime **0.9.4** latest
  `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7`; APK **0.9.6/66** (`146a6be1`, APK
  47,367,770 B sha256
  `a0ef26a5388af202622894a3fb8f6a0bfdb4514e5eff65fb62e56767f22155f1`,
  signer debug cert `fac61745…` same, release `mobile-v0.9.6-beta`, rollback
  backup `/tmp/opencode/apk-0.9.5-backup-20261231-133506`; Cloudflare bare
  `/dl` stale 0.9.5 until TTL, self-updater OK via `latest.json` no-store +
  immutable GitHub asset); desktop **0.2.8** `3af7c6e3` (typing + media
  retry), **0.2.9** `4f906172` (voice playback + poll fix; workflow
  52963631046 success 5/5, 14 assets), **0.2.10** `53ef4db3` (voice
  transcription UI; workflow 52985262204 success 5/5, 14 assets); previous
  0.2.7/0.2.6 exist. Web deploys: 02:58:48 backup 025658 BUILD
  `5e3VNuDHYzo_434RWFB8B`; 10:11:33 backup 101133 BUILD
  `KbqGHeSluTL1EZ1hQxjul`; 10:37:17 backup 103717 BUILD
  `3XSN6qGYo7qd2h3loBMe-`; 13:24:44 backup 132444 BUILD
  `G6Q2oOIJT7teRnBmsBfPV`; 15:46:47 backup 154647 BUILD
  `j2dldlZpPMrBpbTCv12ZW`; 18:45:39 backup 184539 server proxy, web BUILD
  unchanged. Backups symlink `/tmp/opencode/ppipac-deploy-latest` (currently
  →132444 as of docs write); disk cleanup freed ~25.6G (185G used/26G free
  after cleanup; `df -h /` at docs write 194G used/17G free, 93%).
- **Laravel websites / countdown / perf / Caddy:** countdown release
  `2027-01-01T13:00+01:00` live on `ppipac.solta.tech` (feature card) +
  `clipspace.solta.tech` (compact band), config `RELEASE_AT`,
  `HandleInertiaRequests` `release` prop, `ReleaseCountdown.jsx` +
  `lib/countdown`, EN/CZ, hydration-safe, reduced-motion, PHPUnit 54/635 + JS
  7, Vite build, container bind-mount no restart, commit `4bbaf41` in
  `clipspace-laravel` main (no remote). Caddy perf:
  `/home/jachym/web/Caddyfile` backup `Caddyfile.bak-20261231-115133`,
  immutable cache `/build/assets/*` + OTA
  `assets/_expo/static/js/android/*`, `i.sh` `text/plain` compressed, encode
  zstd gzip already; reload OK; sizes HTML 3.1k→1.3k, Laravel JS 360k→116k,
  CSS 73k→15k, Next home 64.6k→13.7k, 15 chunks 3.81M→1.05M; Cloudflare TTL
  caveat for `/build/assets` & OTA. Earlier Laravel DNS blockers remain
  (`app.ppipac.solta.tech` NXDOMAIN; `clipspace.djt-group.com` old Vercel;
  `ppipac.djt-group.com` dead CNAME; steps for Jáchym recorded).
- **Orbit redesign (`beta-design` branch, worktree
  `/home/jachym/ai_slop/ppipac-beta-design`, standalone "Orbit / Soft Signal"
  no ppipac/PHP/Laravel context, Rust-only mock backend):** spec
  `/tmp/opencode/new-design-spec.md` 227 lines; separate branch `beta-design`
  pushed origin; docs `docs/NEW-DESIGN.md`,
  `ORBIT-UI-CHECKLIST.md` (82 items),
  `ORBIT-COMPONENT-ARCHITECTURE.md` (+§10 open-source strategy),
  `ORBIT-PERFORMANCE.md` + `scripts/orbit-budget-check.mjs`; Kotlin Compose
  app `mobile-kotlin/` (`dev.halo.newdesign`/Orbit; 50 components + catalog
  screen, all expanded screens/gestures/animations, data saver, bitmap LRU,
  R8 release APK 2.70MB, debug 13.14MB, 36 tests,
  `assembleDebug/Release --offline` pass; commit `d72a0dde`), JS engine
  `web/js/**` (core/gestures/components, low-data/lazy/net cache/ETag/
  compress, lab, 255 smoke + Chromium tests; `3fcc787a`), catalog
  `web/catalog.html` 48 components (`3910c182`), index `web/index.html`
  (`891c00fd`, lean HTML 3.1KB br/CSS 6.9KB/JS 14.8KB br), stories-reels
  prototype `00c6c8ee` (Embla+interact.js MIT vendored), gallery-media
  `5bba65de` (SortableJS MIT vendored), Rust Axum backend `backend-rust/`
  `3546b707` (13/13 tests, clippy/fmt, gzip/br/deflate, ETag/304, WS+SSE,
  perf script), open-source strategy/licenses per-component,
  `mobile-kotlin/OPEN-SOURCE.md`, `web/js/OPEN-SOURCE.md`; chat-extras
  prototype committed `e1b377cd` (pushed `origin/beta-design`, same as HEAD at
  docs verification). **Pending/honest gaps:** uncommitted worktree files
  (modular CSS split, threads-search prototype, vendored qrcode-generator,
  photos) still present at docs verification; full 82-check QA report pending;
  real backend not wired into web/Kotlin beyond typed placeholder/mock;
  WebRTC/calls placeholder; no real device/60fps/T-Mobile measurement; budget
  checker aggregate fails though index entry passes;
  `prototypes/threads-search.html` uncommitted.
- **Blood port prep:** Blood 0.0.28 installed `~/.blood` (`~/.blood/bin/blood`),
  skill read, worktree `/home/jachym/ai_slop/ppipac-blood` branch `blood-port`
  from beta `53ef4db3`, commit `cfb0814e` pushed (`origin/blood-port` same);
  `blood/BLOOD-PORT-PLAN.md` mapping 186,609 Rust LOC / 82 files (server
  142.5k/51/887 test markers, desktop 44k, Orbit backend-rust 11.6k/28/13
  tests); smoke `blood/smoke` `blood check` OK, `blood test --engine vm` 2/2,
  lint 0 errors; **blocker:** no clang/lld/wasm-ld/Vulkan/wgpu-native (needed
  for native/wasm/UI builds; VM tests work); no actual Rust port started
  (only after current batch done).
- **Other:** daily social-platforms update automation active (4 runs 0 fail,
  last 2026-12-31 05:00→05:19, next 2027-01-01 05:00; digest in session +
  daily Czech ppipac DM queued when vault locked; `.run/clip-pal-research.json`
  absent but automation DB active; findings today node-forge 1.7.0, js-yaml
  4.3.3, ws 8.23.4 (4 High), desktop zbus/zvariant RUSTSEC, form-data 2.5.7,
  fastify 5.12.10 pending; main session hadn't actively read digests — note
  ack pending).
- **Parity skips recorded with reason + user OK pending** (details in
  `docs/CLIENT-PARITY.md` §2 and below): desktop microphone recording/capture
  + countdown; OS notification sender avatars Android-native only; feed/reels
  UI absent on web+desktop (server proxy shared).
- **Open items/validation:** live vault unlock PIN after 18:45 deploy →
  verify transcription UI live + bridge-meta IG reconnect + Range 206 smoke
  through proxy; bad poll `73a3848e…` heal-write unobserved (reads normalize);
  desktop host offline self-update untested; Cloudflare TTL for `/dl` and
  `/build/assets`/OTA; Laravel djt-group domains + `app.ppipac.solta.tech` DNS
  still blockers; Orbit follow-up commit + 82-check QA + real backend wiring;
  Blood toolchain blocker; skip acknowledgments from user; digest
  acknowledgement; earlier open items remain (desktop Drive restore/offload
  UI, web/desktop residual parity, real device/OTP/Drive OAuth tests, 5,501
  old WA group rows replay, Wookie saved name, Snapchat live validation).

2026-12-31 release/web/Laravel batch: **web YORD redesign deployed, mobile
0.9.5/65 + OTA runtime 0.9.4 republished, desktop 0.2.6/0.2.7 released,
Laravel websites live on `solta.tech`**.
- **Strict parity rule codified (`40428852`)** in `AGENTS.md` and
  `apps/web/AGENTS.md`: every mobile request/change/fix/design change MUST be
  checked and implemented on desktop AND web in the same batch; skip only a
  platform that genuinely cannot support it, with gap + concrete reason in
  `TODO.md` + `docs/CLIENT-PARITY.md` and explicit user OK; pre-finish
  checklist (functional parity, UX/design-language parity, tests, docs,
  release/build). Recorded in CLIENT-PARITY.
- **Web redesign to mobile YORD design language** (`cc573a79..64c0375b`, ~74
  commits): design spec `docs/WEB-MOBILE-DESIGN-LANGUAGE.md` (`f5396d3f`),
  audits `docs/WEB-DESIGN-AUDIT.md` (`9d717e61`), `docs/WEB-PARITY-AUDIT.md`
  (`beb2891e`/`8b34bfe8`), `docs/WEB-A11Y-AUDIT.md` (`9ebd9c62`), reviews
  `docs/WEB-DESIGN-REVIEW.md` (`c3f746da`), `docs/WEB-CODE-REVIEW.md`
  (`469c78d3`), `docs/WEB-PARITY-REAUDIT.md` (`c5e19d59`), guard test
  `apps/web/lib/design-language.test.ts` (`39a6afb0`), screenshot harness
  `apps/web/scripts/capture-web-yord.mjs` (`150bd15f`; Chromium binary
  missing).
  Foundation `cc573a79`, shell `9e567778`, primitives `5c53ad3e`, appearance
  `5587f1cd`, i18n `bf38d311` (+52 keys → 2,295 keys each/19 locales, 0
  missing refs). Highlights: YORD tokens/palettes/dock/compact bubbles
  79%/20/9-6-8; chat list, conversation/bubbles, pill composer, Beeper polls
  (multi checkbox/round single/voters/footer/directory + helpers), media
  cards/lightbox/placeholder bounded layout, thread/reactions,
  details/members/group admin/media, workspace offline banner/encrypted cache
  hydration/offline unlock, settings hub/search/Genz/feedback/automation,
  sources/connections/WA phone pairing, Drive backup/server gate/restore/
  offload, rules/saved/legal/auth/register/setup/unlock, i18n, a11y fixes,
  security/cache fixes F1/F2/G (`f0c87aac`, `a444a50f`, `2fdda53c`,
  `64c0375b`: lock/logout timeout + zeroize, DEK-sealed cache/outbox, reject
  plaintext downgrade, authoritative empty chat wins, poll settle voting,
  view-once privacy, link-preview gating, URL allowlists, KDF caps, login
  fail-closed, Drive OAuth allowlist). Tests: web `tsc --noEmit` clean,
  vitest **62 files / 963 tests**, `next build` success (Next 16.5.0
  Turbopack, 22 static pages; local test BUILD_ID `WGkM4SOFVXSLyAkvJu70A`,
  production deploy BUILD_ID `5e3VNuDHYzo_434RWFB8B`).
- **Web deploy 2026-12-31 02:58:48 CET**: backup
  `/tmp/opencode/ppipac-deploy-20261231-025658` (`latest` symlink 349M),
  stack MainPID 966454; PIDs server 966461:18090, WA 966469:18091, chat
  966474:18101, meta 966477:18102, snap 966484:18103, web 966494:18092,
  clip-pal 966498; health 200; vault locked → user PIN unlock; DM sent
  (queued+push). Server/bridges unchanged from `82adaba2`; only web rebuilt.
  `app.ppipac.solta.tech` still NXDOMAIN (Jáchym DNS/tunnel blocker); new web
  verified via Caddy `:18099` Host; `ppipac.solta.tech/` serves Laravel
  showcase, legacy `/api/*` `/ws` `/downloads/*` `/dl` `/i*` preserved.
- **Laravel websites**: `/home/jachym/ai_slop/clipspace-laravel` `9c83bc4`
  (49 tests / 527 assertions), containers `clipspace-laravel-web-1` :8001
  ClipSpace and `clipspace-laravel-web-ppipac-1` :8002 preview; Caddy
  `/home/jachym/web/Caddyfile` edited with backups
  `Caddyfile.bak-20261230-223038` + `/tmp/opencode/…` + `ask.py` allowlist;
  live `clipspace.solta.tech` new Laravel (/, /team, /about, /articles,
  /login, /admin), `ppipac.solta.tech` new showcase + legacy routes; dead/old
  `clipspace.djt-group.com` still old Vercel, `ppipac.djt-group.com` dead
  CNAME (TLS EOF), `app.ppipac.solta.tech` NXDOMAIN. Blockers/steps for
  Jáchym: Cloudflare DNS/tunnel ingress for `app.ppipac.solta.tech`, GoDaddy
  → Cloudflare move + Vercel removal for djt-group, tunnel ingress
  `127.0.0.1:18099`, AAAA alternative
  `2a00:1028:8392:3156:ba85:84ff:fea0:afd5`; DM/ask sent
  `laravel-dns-blockers-20261230` (agent-notify ok; phone/mail failed).
- **Mobile**: notification-seed media real id/placeholder/friendly errors
  + canonical merge `7fdcd8f9`; server push media metadata `2468044e`;
  placeholder bounded layout + `isHeadStale` heal `cf1ad401`; Android native
  pending-push media metadata `1733f686` (APK needed); accounts
  OfflineBanner + poll directory `4c165763`; lean send UX + compact bubbles
  `ea4516f6`; desktop/web parity `7d3af735`. **OTA runtime 0.9.4
  republished** id `927a8b55-267b-526e-a0ee-0dfa9098a6e5`, createdAt
  `2026-12-31T01:57:27.746Z`, bundle 12,107,002 B sha256-b64url
  `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal`; old runtime
  manifests 200. **APK 0.9.5/65** released `9fff73c0`, runtimeVersion kept
  `0.9.4` (OTA applies to both 0.9.4/64 and 0.9.5/65), APK 47,330,226 B
  sha256 `086651e4937ca7a21c373c8b502c9e9b93463e162c056b46c28dc9ad4a39b2db`,
  signer cert SHA-256
  `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`
  (same debug cert as 0.9.4), release
  https://github.com/clipspace/ppipac/releases/tag/mobile-v0.9.5-beta;
  `latest.json` local/public + cache-busted new APK serve 0.9.5/65; bare
  `/dl` + `/downloads/ppipac-mobile-latest.apk` Cloudflare edge still HIT old
  0.9.4 until TTL (~3h15m from 03:10 CET); self-updater unaffected
  (`latest.json` no-store + immutable GitHub asset); rollback backup
  `/tmp/opencode/apk-0.9.4-backup-20261231-031026`. Built arm64-v8a only
  (`-PreactNativeArchitectures=arm64-v8a`). Tests: mobile **239 files / 3171
  tests**, tsc clean, Kotlin **20/20**.
- **Desktop releases**: 0.2.6 (`bb3f59d8`, tag, 14 assets, CI run
  52832249337 success after macos-arm64 rerun) lean-send parity; **0.2.7**
  (`94f35351`, tag `desktop-v0.2.7`, CI run 52882618016 success 5 platforms,
  14 assets, https://github.com/clipspace/ppipac/releases/tag/desktop-v0.2.7):
  auto-update parity `92b327de`, bounded placeholder `bffe8c1d`,
  poll/composer Beeper + sender avatars/IG identity/muted privacy `b99e2fea`,
  offline unlock/encrypted cache + backup gate `65fb38fc`/`e8af3698`; tests
  core 204 + 26 + 6 / app 52 / ffi 22, fmt clean; host `jachym-desktop`
  offline self-update untested.
- **Open blockers/gaps** (details active items + CLIENT-PARITY): desktop
  full Drive restore/offload/retention/media UI; desktop P1 private reply,
  reaction people/gallery, data saver, Wookie aliases, search folding,
  details tabs/group admin, rules editor, link previews, seen-by readers,
  a11y, etc.; web P2 residual (`RequireAuth` query/hash signedOut redirect,
  duplicate `components/poll-voters.ts`, server scheduler mentions/
  `mention_all` dropped, `appearance-preview` tail-corner mirror, nested
  cards in external settings components, residual a11y touch targets/
  radiogroups/tabs/toasts/raw exception copy, browser runtime pass); public
  `app.ppipac.solta.tech` DNS/tunnel; Cloudflare edge cache TTL; Laravel
  djt-group domains; msmtp/Twilio ask failures; vault PIN manual; real
  device/OTP/IPv6/Drive OAuth live tests pending; desktop host offline
  self-update pending; 5,501 old WA group rows empty sender history replay;
  Wookie saved name after app-state sync; Snapchat live validation.

2026-12-30 later batch: **deployed live 2026-12-30 13:28 CET** (backup
`/tmp/opencode/ppipac-deploy-20261230-132825`, `latest` symlink; server
136163:18090, WA 136172:18091, chat 136178:18101, meta 136182:18102, snapchat
136186:18103, web 136189:18092 BUILD_ID `M9uuBRtdQN5gb-JsTAPp52`, clip-pal
136204; all health 200, public health 200, latest 0.9.4/64, `/dl` 47,299,470
B sha `86a43321…`, vault locked post-restart; `origin/beta` = `5f138815`;
DM queued/push). **OTA 0.9.4 republished** id
`c8552e46-9530-5198-aa16-e232669f1d82`, createdAt
`2026-12-30T12:32:23.256Z`, bundle 12,099,322 B sha b64url
`tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets, prior
`b0fca453…`/`e2b32709…`, backup
`/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`; markers
`message.queued`, poll symbols, `decideRestoreFailure`,
`offline.unlockLocal`, `Reconnecting…`, `hasSenderIdentity`,
`backup.server`, `offline.outboxSendNow`. Shipped: WA pairing crash fix
(pino `.level`/WASM Noise) + `replace:true` pairing wipe-old-creds/fresh
code/`already linked` + `reconnecting` state with monotonic `sequence`/grace
and subtle clients + `WA_DEVICE_NAME=ppipac` → WhatsApp label `Android
(ppipac)` (`9253b1a4`, `1f76f666`, `1defb6ce`); mobile Beeper-like poll card
with square multi-choice/round single-choice (`90fd4cd7`); queue-first
sending (all sends persist to outbox first; 201 `pending` uncertain kept
queued same client_id; `unconfirmed`/retryable failed auto-requeue;
`dispatch_uncertain` + server reclaim `claim_pending_retry`/
`claim_failed_retry` single-flight; web/desktop parity) (`12e26b99`,
`bb420e0c`, `e2b6451f`); auto-offline startup + local offline unlock
(`03710787`); IG group sender avatars/emoji names (`29d714ef`, `c9f7de2b`,
`b1e4875d`); **desktop 0.2.5 released** `5f138815` (tag `desktop-v0.2.5`,
14 assets, workflow 52750417672; host offline); power outage ~11:36–12:46
`ppipac-stack.service` was disabled → user unit now enabled + linger so
reboots auto-start. Tests: mobile 238 files/3130, server 855/1 ignored,
whatsapp-bridge 378, bridge-meta 344, bridge-chat 214, snapchat-bridge 140,
web 50 files/600 + build, desktop core 159 (+21 `api_mock`, +6
`update_fixture`) / app 44 / ffi 22. **Open:** unlock PIN → test WA pairing
replace + Android (`ppipac`) label, offline startup/offline unlock, send
queue outage behavior, poll card, IG avatars/emoji names, Wookie app-state
resync (+ re-pair if keys invalid); real Google OAuth test/restore/offload;
Laravel websites `~/ai_slop/clipspace-laravel` awaits DNS/Vercel/Cloudflare
switch (`clipspace.*`/`ppipac.*`/`app.ppipac.*`); 5,501 old empty-sender rows
replay; server/web flaky tests; Snapchat real-account; live WA pin; mail 550;
desktop host offline; web/desktop poll UI gap; accounts OfflineBanner gap;
poll `directory` prop not wired. Branch `beta` at `5f138815` + docs.

**Parity rule update (2026-12-30, docs batch):** client parity is now
mandatory — every mobile request (change/feature/fix/design change) must be
checked and implemented on mobile + desktop + web in the same batch; skipping
a platform requires a recorded gap + concrete reason in `TODO.md` and
`docs/CLIENT-PARITY.md` plus explicit user OK; pre-finish checklist
(functional parity, UX/design-language parity, tests, docs, release/OTA/
desktop version/web build) added to `AGENTS.md` and `apps/web/AGENTS.md`. Web
design-language redesign is in progress (web-owned docs/WEB-* +
`apps/web/DESIGN-NOTES.md`). Open parity gaps carried: web/desktop poll UI
redesign port, desktop sender-avatar rendering, mobile accounts screen
`OfflineBanner`, poll `directory` prop wiring.

2026-12-30 (06:03 CET batch): **mobile 0.9.4 / versionCode 64 / runtime 0.9.4
released** (`63238ca9`, tag `mobile-v0.9.4-beta`, APK 47,299,470 B sha256
`86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`, OTA
runtime 0.9.4 `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03` createdAt
`2026-12-30T04:44:01.262Z`, bundle 12,070,017 B sha256-b64url
`pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`, 42 assets; `latest.json` +
`/dl` serve 0.9.4/64) and **deployed live 2026-12-30 06:03 CET** (backup
`/tmp/opencode/ppipac-deploy-20261230-055530`; server 608211:18090, WA
608215:18091, chat 608225:18101, meta 608228:18102, snapchat 608231:18103,
web 608234:18092 BUILD_ID `gPAanGAJmMPIFl_mgdIVY`, clip 608243; all health
200, vault locked, legacy `.bak` `jachymsolta` 2 files pending unlock).
Shipped: notification own inline reply/thread/reply nonce/instant message/
pending store/reliable sender avatars + clear on logout; reply quote snapshots
(mobile/web/desktop); chat photo auto-download + progress; Reels preload 5
ahead; GIF comments; Wookie/contact names saved>verified>notify + app-state
resync + `alias_ids` + push sender avatar prewarm; Google-only backups with
forced server backup move/delete + Drive restore/offload merge; update-flow
manifest 5xx transient/no same-build reinstall; carried 0.9.3 items. Tests:
server ~838 (flaky isolated)/1 ignored, whatsapp-bridge 360, bridge-meta 25
files/342, mobile 233 files/3067, web 49 files/584 + build, desktop 239.
**Open:** unlock vault PIN → verify `.bak` auto-move/forced modal +
app-state contact resync/Wookie (+ re-pair if sync keys invalid) + WA/IG
reconnect; install APK 0.9.4 device QA (notifications own reply/instant
message/avatars, photo auto-download/progress, Reels preload, GIF comments,
quote, backup modal/logout clears notif, Wookie); real Google OAuth test/
restore/offload; Laravel websites project `~/ai_slop/clipspace-laravel`
awaits DNS/Vercel/Cloudflare switch (`clipspace.*`/`ppipac.*`/`app.ppipac.*`)
and deploy; 5,501 old empty-sender history rows need replay; server/web flaky
tests under load; Snapchat real-account; live WA pin; mail 550; desktop host
offline. Branch `beta` at `63238ca9` + docs.

2026-12-29 (code on `claude/clip-pal`, NOT deployed; mobile OTA only): "Send
now" in the mobile queue banner works again when an older refused message sits
in the same chat (the queue passes over it), and when a retry fails the banner
names the chat and the reason instead of "sends when back online". Two commits
are cherry-picked from `claude/feed-fixes`. Tests: mobile 215 files / 2854.
**Not verified:** on a real phone. Web: the queue part is on
`claude/feed-fixes`; the web banner does not name the reason yet. Desktop is
untouched: it has "Send now" on each message, not in a banner.

2026-12-29 (code on `claude/clip-pal`, NOT deployed; needs a server restart and
a mobile OTA, no native change): messages for a locked vault survive a server
restart (sealed queue, bridge events too), the notification says "unlock to
read" and a tap opens the right chat after the unlock, ppipac-to-ppipac
messages now count as unread. Discord browser sign-in no longer claims to be
Safari on iPhone, waits for the old cookies to be gone and explains that
passkeys do not work there.
**Not verified:** the notification tap on a real phone, Discord with a real
account. Every account must unlock once after the deploy before its queue is
restart-proof. Web and desktop have no push tap to route, so only the server
part (unread, first chat list after unlock) reaches them.

2026-12-28 21:50 CET: Google Drive part A (media files uploaded one by one) and
Instagram feed fixes 1-6 (comments sheet, seen reels, swipe gestures, sound,
avatar retry) are live: server/bridges 18:55 CET at `127e9c88`, mobile as OTA
0.9.3 `182f39ff-2dd3-55e5-a0f7-6c1db9aae1d0` (21:50 CET, no APK change).
**Not verified yet:** Drive with a real Google account, Instagram seen reports
and comments against live Instagram, the OTA on a real phone.

2026-12-28 (code on `beta`, NOT deployed; needs a stack restart + vault PIN):
WhatsApp polls in LID groups: ballots are now opened through the LID↔PN store
(live + history) and our own vote is sealed with our LID when the poll creator
is a LID. Clip Pal agents only for `jachymsolta`, `ockotajny`, `dandul`
(`CLIP_PAL_CODER_USERS` overrides); other accounts get chat replies only.
Trusted accounts can also DM `zapni/vypni research agenty` / `stav research
agentů`: clip-pal-agent pauses/resumes the repo research/security-watch
OpenCode automation via `opencode api` and audits to
`.run/clip-pal-research.json` (13 tests in `scripts/clip-pal-research.test.mjs`;
needs clip-pal-agent restart, not deployed). Bridge/scripts only, no client
change. whatsapp-bridge 351 tests.

Last updated: 2026-12-28 (later batch: user-reported share/download, WA
view-once video/stub, photo lag/history batch ingest, search glitch, link
preview/IDN, contact-name validation + backfill migration deployed live
2026-12-28 03:47 CET from `origin/beta` = `bb14ad8`; OTA runtime 0.9.3
republished `b130cff3-60fe-583f-ad27-7c13000cd609` with latest fixes; watchdog
`whatsapp-disconnected` alert muted; daily social-platforms automation added;
Kotlin parallel port ongoing in `/home/jachym/ai_slop/ppipac-kotlin`. Current
test baselines: server 715 passed / 1 ignored, whatsapp-bridge 347, bridge-meta
293, bridge-chat 214, snapchat-bridge 140, mobile 205 files / 2758 tests (tsc
clean), web 34 files / 390 tests + build, desktop core 145 (+21 `api_mock`, +6
`update_fixture`) / app 37 / ffi 22. `latest.json` 0.9.3 / 63 unchanged, APK sha
`087ff2df…`; vault locked post-restart (unlock PIN runs contact backfill +
WA reconnect); `/tmp` 549M free after backup cleanup. Branch `beta`)
Earlier: 2026-12-28 00:01 CET (offline mode outbox + residual fixes deployed;
OTA runtime 0.9.3 republished `dddf7521-6a53-5b4a-ae24-582d510c4460` with
offline mode/avatars/update fallback; desktop 0.2.3 released `a7815b4`;
WhatsApp unlinked for fresh Android-companion re-pair. Test baselines then:
server 696/1 ignored, whatsapp-bridge 332, bridge-meta 291, bridge-chat 214,
mobile 200 files / 2668 tests, web 33 files / 384 tests + build, desktop core
145 (+21 `api_mock`, +6 `update_fixture`) / app 37 / ffi 22; `latest.json`
0.9.3 / 63 unchanged, APK sha `087ff2df…`; vault locked post-restart)
Earlier: 2026-12-27 (offline mode "WhatsApp-like queued send" on mobile/web/
desktop, `client_id` idempotency across bridge-meta/bridge-chat/server,
WhatsApp/sender avatar prewarm + mobile photo retry, and mobile self-update
transient network/DNS fallback; code complete on `beta`, backend deploy +
mobile OTA 0.9.3 republish pending at that time. Test baselines then: server
693/1 ignored, whatsapp-bridge 332, bridge-meta 291, bridge-chat 214, mobile
200 files / 2653 tests, web 32 files / 373 tests, desktop core 143 (+21
`api_mock`, +6 `update_fixture`) / app 35 / ffi 22. OTA runtime then 0.9.3
`95d7355e-3f04-57bb-a465-6435dc0cdd7c`; `latest.json` 0.9.3 / 63 unchanged)
Earlier: 2026-12-26 (after `6fa861b`; WhatsApp "Pin to chat" feature
deployed live 2026-12-26 22:57 CET and OTA runtime 0.9.3 republished with Pin
to chat + flat mobile action sheet; final guards mobile `1c61ad4` / desktop
`34765b3`; desktop 0.2.2 released `6fa861b`. Remaining open: vault PIN unlock +
per-user lazy DB migration verification, real WhatsApp group pin/unpin live
test, running-UI 409 pin_limit/403 copy, desktop `pinned_by`/pixel-scroll
polish, web/desktop English labels, and prior Snapchat/WA re-pair/Drive OAuth/
Resend/host offline items. Test baselines then: server 685/1 ignored,
whatsapp-bridge 332, mobile 193 files / 2556 tests, web 30 files / 353 tests,
desktop core 132 (+21 `api_mock`, +6 `update_fixture`) / app 31 / ffi 22.
OTA runtime 0.9.3 `95d7355e-3f04-57bb-a465-6435dc0cdd7c`; latest.json 0.9.3 /
63 unchanged, APK sha `087ff2df…`. Earlier state: camera black-preview-on-open
fix `e8f224e` + clipped heart/reaction-chip fixes `be6d903`; Snapchat live
deploy 2026-12-26 ~01:32 CET with all six listeners and WA `WA_BROWSER=android`;
vault locked pending PIN unlock; Snapchat real-account validation + WA re-pair
pending)
Branch: `beta` at `5f138815` + docs (2026-12-30 13:28 CET deploy, OTA 0.9.4
`c8552e46`, desktop 0.2.5). Shipped
batches and test/deploy records live in [DONE.md](DONE.md); per-client feature
parity lives in [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md).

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
- `apps/desktop` — pure-Rust iced desktop client (0.2.5, YORD appearance restored).
- `apps/mobile` — Expo / React Native client (primary surface; Android SMS
  gateway module; 0.9.4 / versionCode 64 / runtime 0.9.4).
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
   - 2026-12-31: web restyled to the mobile YORD design language
     (`cc573a79..64c0375b`, ~74 commits; spec `docs/WEB-MOBILE-DESIGN-LANGUAGE.md`,
     guard test `apps/web/lib/design-language.test.ts`, audits/reviews
     `docs/WEB-*.md`); deployed 02:58:48 CET BUILD_ID
     `5e3VNuDHYzo_434RWFB8B`. Residual design/a11y P2 tracked below and in
     CLIENT-PARITY §3.
2. **Google Drive encrypted per-user backups + Google-only backup policy
   (deployed; real-account restore/offload test pending).** Server `7af7925`: `PPIPACBK` archive (gzip + streaming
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
   - **Live state (2026-12-30): Google OAuth is configured and Drive is
     connected** (live `jachymsolta`: Drive connected, 5 `drive_backups`);
     `BACKUP_TOKEN_KEY` in `deploy/.env`; redirect
     `https://ppipac.solta.tech/api/v1/backup/drive/callback`, scopes
     `openid email drive.file`. **Google-only backups enforced** (`f62b30fa`):
     legacy server `messages.db.bak-*` snapshots must be moved to Drive
     (verified fresh archive) or deleted via forced UI modal (web `639aa025`,
     mobile `3ee3f40d`, desktop gap); legacy endpoints
     `/api/v1/backup/server/{status,move,delete}`, export returns `409
     server_backup_pending` while pending; auto-move after unlock. Live before
     unlock: `jachymsolta` still has 2 legacy `messages.db.bak-*` (12.5 MB) —
     verify auto-move/forced modal after PIN unlock. Drive restore B
     (`/backup/drive/restore/*`) and media offload C (`keep_old_only_on_drive`,
     fetch-back, `drive_offloaded`) merged (`548efc5f` + `f62b30fa`); real
     Google OAuth end-to-end restore/offload test still pending.
   - Desktop 0.2.7 added offline encrypted cache/unlock, Drive backup
     status/connect/run and the legacy server-backup gate (`65fb38fc`,
     `e8af3698`); full Drive restore/offload/retention/media UI and the
     remaining desktop P1s are still missing (server endpoints shared; tracked
     in CLIENT-PARITY §3).
3. **Mobile release 0.9.5/65 (runtimeVersion 0.9.4) published — current APK
   and OTA runtime 0.9.4; 0.9.4/64 superseded.**
   - **0.9.5 (`9fff73c0`)** `versionCode 65`, `versionName 0.9.5`,
     `runtimeVersion 0.9.4` (kept so one OTA runtime covers 0.9.4/64 and
     0.9.5/65); APK 47,330,226 B sha256
     `086651e4937ca7a21c373c8b502c9e9b93463e162c056b46c28dc9ad4a39b2db`,
     arm64-v8a only (built `-PreactNativeArchitectures=arm64-v8a`), debug cert
     `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`
     (same as 0.9.4); release `mobile-v0.9.5-beta`; native fix `1733f686`
     (Android pending-push media metadata) + JS `cf1ad401`/`7fdcd8f9`/
     `ea4516f6`/`4c165763`; `latest.json` local/public + cache-busted APK serve
     0.9.5/65; bare `/dl`/`/downloads/ppipac-mobile-latest.apk` Cloudflare edge
     stays HIT old 0.9.4 until TTL (~3h15m from 03:10 CET; self-updater
     unaffected); rollback backup
     `/tmp/opencode/apk-0.9.4-backup-20261231-031026`. Tests: mobile **239
     files / 3171 tests**, tsc clean, Kotlin **20/20**.
   - **Current OTA runtime 0.9.4** `927a8b55-267b-526e-a0ee-0dfa9098a6e5`,
     createdAt `2026-12-31T01:57:27.746Z`, bundle 12,107,002 B sha256-b64url
     `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets, backup
     `/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal`; replaces
     `c8552e46-9530-5198-aa16-e232669f1d82`; old 0.9.3/0.9.2/0.9.1 manifests
     200.
   - **Previous 0.9.4/64 (`63238ca9`, tag `mobile-v0.9.4-beta`)** APK
     47,299,470 B sha256
     `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`
     (arm64-v8a, debug cert `fac61745…`); superseded by 0.9.5/65 but kept
     under `mobile-v0.9.4-beta` and served by the same runtime 0.9.4 OTA.
   - Historical 0.9.4 release details below:
   - `63238ca9` (app.json bump `652f9cb1`), tag `mobile-v0.9.4-beta` (moved
     from interrupted `652f9cb1` before publish; no release existed); APK
     `ppipac-mobile-0.9.4-beta.apk` **47,299,470 B**, SHA-256
     `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`
     (arm64-v8a, debug cert `fac61745…`); GitHub release URL recorded in DONE;
     dex symbols `clearAllNotifications`, `appendSentMessage`,
     `clearChatNotification`, `consumePendingMessages`, `replyToken`,
     `notif-avatars`, `sender-`. Public `latest.json` + `/dl` serve 0.9.4 / 64.
   - **Current OTA runtime 0.9.4** `c8552e46-9530-5198-aa16-e232669f1d82`,
     createdAt `2026-12-30T12:32:23.256Z`, bundle 12,099,322 B, sha256-b64url
     `tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets; prior OTA
     `b0fca453…` then `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03` (createdAt
     `2026-12-30T04:44:01.262Z`, bundle 12,070,017 B, sha256-b64url
     `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`); backups
     `/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`,
     `/tmp/opencode/ota-0.9.4-interrupted-20261230-053742`,
     `latest.json.bak-20261230-054602-pre-0.9.4`; old 0.9.3/0.9.2/0.9.1
     manifests 200. Contains queue-first sending/uncertain retries, poll
     redesign, auto-offline + offline unlock, WA reconnecting state, plus all
     0.9.4 items (notifications, quote snapshots, photo auto-download/
     progress, Reels preload, GIF comments, Wookie/aliases, Google-only backup
     gate + Drive restore/offload, update manifest 5xx transient/no same-build
     reinstall).
   - **Superseded 0.9.3 (`320d4ca`)** release published
     2026-12-25T09:30:09Z; APK `ppipac-mobile-0.9.3-beta.apk` 46,399,658 B,
     SHA-256 `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`
     (arm64-v8a, debug cert `fac61745…`); public `latest.json` + `/dl` serve
     0.9.3 / 63 (`required: false`); DM sent. Only `apps/mobile/app.json`
     changed; no JS changes vs 0.9.2 (runtime bumped per convention). Keeps
     0.9.2 ultra-wide/1280px previews/system camera/framing and 0.9.1
     notification avatars/hideable login chrome. Native change requires APK 63.
   - **Final OTA runtime 0.9.3 republished** (2026-12-26; no APK or
     `latest.json` change: 0.9.3 / 63, APK 46,399,658 B sha
     `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`,
     `latest.json` sha prefix `8b99d15f…`): current OTA id
     `95d7355e-3f04-57bb-a465-6435dc0cdd7c`, createdAt
     `2026-12-26T21:52:06.172Z`, bundle 11,205,657 B sha256-b64url
     `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`, 42 assets, contains Pin to
     chat + flat action sheet (`PinDurationSheet`/`pinMessage`/`pin_limit`/
     `pinned_messages`/`pinned_until`, no `moreOpen`/`overflowOpen`/
     `hasOverflowActions`/`canMore`); old OTA backup
     `/tmp/opencode/ota-0.9.3-android-backup-pre-pin`. Supersedes
     `5d509f61-c67f-536d-a7f9-150d3a0ef43a` (createdAt
     `2026-12-26T14:15:14.692Z`, 42 assets, bundle 11,156,113 B sha256-b64url
     `OohD8V0GfPP4mw-DToD2ugiWdvl3LZNFQv5YNW5IKvk`, heart clamp helpers and no
     `pickCameraPictureSize`; old backup
     `/tmp/opencode/ota-0.9.3-android-backup-pre-heart-camera`), which
     superseded `90091c39-3e1e-588c-a3ac-3a0edcbbe917` (Snapchat UI, createdAt
     2026-12-26T00:43:09.338Z, 42 assets, bundle 11,157,091 B sha256-b64url
     `epv-TRuatN7AtOuogtS9A7-PlhaKZPGezm7Vzy9ZRr0`; contained
     `snapchat-login` / `snapchat-session` / `signInWithSnapchat`; old
     0.9.2/0.9.1 manifests still serve 200) and the earlier 0.9.3 manifest
     `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`.
   - **Camera black-preview-on-open fix (`e8f224e`, JS only):** in 0.9.2/0.9.3
     a JS effect auto-selected Android `pictureSize` after `onCameraReady` and
     immediately bumped `cameraKey`/remounted `CameraView` (`unbindAll` +
     immediate rebind during the screen animation) → black preview until flip.
     Removed `pictureSize` auto-selection/prop/helper (`pickCameraPictureSize`);
     single mount/bind on open; `cameraKey` only changes on mode switch/manual
     flip/mount-error retry; `selectedLens` stays undefined until chip tap. Kept
     3:4 frame / `ratio="4:3"` / lens chips / flip / `shrinkCapturedPhoto`
     4096. 28 camera tests including source regression test.
   - **Clipped reaction/like heart fixes (`be6d903`, JS only):** flying-heart
     overlay clamp `flyingLikeVisualRadius` (56.64 dp peak inset) /
     `clampFlyingLikePoint` / `clampFlyingLikePath` (from/to/Bezier control
     inside overlay bounds, narrow-axis centering, timing unchanged) so heart is
     not clipped at screen edges/picker bubble-corner; static `ReactionChip`
     emoji raw `Text` `allowFontScaling={false}` 13/18 (no `AppText` fontFamily),
     chip `minHeight` 26 / padding 3, band `paddingBottom` 4 / `marginBottom` −2,
     `ReactionsSheet` emoji `allowFontScaling={false}`; `lib/reaction-chip.ts`
     metrics + tests. Independent verify PASS; mobile **192 files / 2538 tests**,
     `tsc --noEmit` clean.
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
4. **Desktop release 0.2.7 published (`94f35351`, tag `desktop-v0.2.7`) —
   host self-update pending; supersedes 0.2.2–0.2.6.**
   0.2.7: CI 52882618016 success (5 platforms, 14 assets), auto-update parity
   `92b327de`, bounded placeholder `bffe8c1d`, poll/composer Beeper + sender
   avatars/IG identity/muted privacy `b99e2fea`, offline unlock/encrypted
   cache + backup gate `65fb38fc`/`e8af3698`; tests core 204+26+6 / app 52 /
   ffi 22, fmt clean. 0.2.6 `bb3f59d8` (tag, 14 assets, CI 52832249337
   success after macos-arm64 rerun) was lean-send parity. Historical 0.2.2
   notes follow.
   Commit `6fa861b` (`chore(desktop): 0.2.2`), tag `desktop-v0.2.2`, GitHub
   release with 10 assets (5 platform archives + `.sha256` sidecars); workflow
   run `52014189826` succeeded (attempt 4 after macOS runner waits), sha256
   checks OK, Linux binary `--help` reports 0.2.2 (sha `3d033c3b…`). Notes:
   Pin to chat parity, stale pin/jump completion guard, Snapchat source. Tests:
   core **132** (+21 `api_mock`, +6 `update_fixture`) / app **31** / ffi **22**.
   Supersedes 0.2.1 (`ded8d68`, tag `desktop-v0.2.1`, published
   2026-12-24T12:37:48Z, YORD restore); 0.2.0 (`f12f9df`) was the M3 release;
   0.1.4 (`71a0032`) older. Tailscale host `jachym-desktop` is offline: run
   `ppipac-desktop --self-update` when online.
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
   clients (deployed live 2026-12-26; real-account validation pending).**
   - Sidecar `services/snapchat-bridge` (`4e15751`, `54bd090`, `fc09804`,
     `f2b5b85`, `f28685a`): Fastify 5 + Playwright Chromium, loopback port `18103`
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
     are missed (restart re-baselines, no persistent cursor). `f28685a`: logout
     drains the event dispatcher and emit propagates queue rejection so the
     store observer retries; sidecar **13 files / 140 tests**.
   - Contracts/server/deploy (`e0f9d29`, `9c2d019`, `72142a7`, `2ff6614`): `snapchat` in
     `Source`/`BRIDGE_SOURCES`/`SOURCE_METADATA`/OpenAPI; caps text/media/replies
     only; credentials vault + normalization (empty account allowed for login);
     login start/verify pass-through with 30 s start / 75 s verify timeouts;
     events ingest incl outgoing self events `direction:"outgoing"` (no
     duplicate/unread/notification); unmatched receipts buffered TTL 120 s / 512
     per account and applied when the remote id/row appears (send response, self
     echo, scheduler, caption split, and rule-forward via the shared registry
     `2ff6614`; status promotion is forward-only); deploy env/port/run/systemd/
     compose/dev/CI (`BRIDGE_SNAPCHAT_URL`, `BRIDGE_TOKEN_SNAPCHAT`,
     `BRIDGE_SNAPCHAT_PORT=18103`); server **674 passed / 1 ignored**.
   - Clients: mobile `462531c`+`93ddd80`+`8e4cefc` (source/brand `#FFFC00` ghost/`SC` tile,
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
     decision. Mobile `8e4cefc` treats epoch-zero cookie expiry as expired;
     **191 files / 2528 tests**.
   - **Live deploy completed 2026-12-26 ~01:32 CET** (backup
     `/tmp/opencode/ppipac-deploy-20261226-013238/`): `origin/beta` pushed to
     `2ff6614`; server release + web YORD (Snapchat source) + WA bridge
     (`WA_BROWSER=android` config option) + Meta/chat bridges + new
     `services/snapchat-bridge` built; Playwright 1.66.1
     chromium-headless-shell rev 1260 installed at `.run/playwright-browsers`
     (gitignored) with `PLAYWRIGHT_BROWSERS_PATH`; `deploy/.env` (0600) gained
     `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_URL`, `WA_BROWSER=android`,
     `PLAYWRIGHT_BROWSERS_PATH`; all six listeners health 200 (18090 server,
     18091 WA, 18092 web, 18101 chat, 18102 Meta, 18103 Snapchat bridge;
     Snapchat bridge log clean/listening). Caveat from independent verification:
     root `node_modules/playwright` 1.65.2 vs bridge-local 1.66.1 (bridge-local
     correct). Vault is locked after restart (user must unlock PIN; IG
     auto-resume pending; WA live `disconnected` until unlock then old
     web-paired session reconnects — `WA_BROWSER=android` applies only after
     fresh re-pair; watchdog detected WA disconnected). No Snapchat account
     exists yet (user adds via mobile WebView or web/desktop paste). Rollback
     notes are in the backup dir.
   - **Pending real-account validation:** no live Snapchat account exists yet;
     5 blockers: mobile WebView Snapchat login+cookies on Android/iOS, live
     bundle string/export-key discovery, Fidelius text/send, snap media
     decrypt/peek/no-Opened on a second device, rate-limit/ban tolerance.

7. **Remaining user actions / ops.**
   - **Unlock vault with PIN after restarts** (the 2026-12-31 02:58:48 CET
     web deploy also restarted the stack; vault is locked post-restart; unlocks
     run the contact-name backfill migration,
     `.bak` auto-move/forced server-backup modal verification, audio resync and
     WA/IG reconnect); per-user `messages.db` migrations run lazily from
     `open_messages_pool` on unlock. Live before unlock: `jachymsolta` still
     has 2 legacy `messages.db.bak-*` (12.5 MB), Drive connected with 5
     `drive_backups`; after unlock verify auto-move verifies fresh archive +
     deletes or shows forced modal; verify app-state contact resync/Wookie
     (717 messages currently "Damian Losos"; may require re-pair if sync keys
     invalid); opaque group sender `d5ifz…` repaired. Verify WA/IG reconnect,
     Meta session auto-resume/self-heal, IG voice duration/MIME live, IG call
     events next real call, Slack/Discord WebView logins live. Test WA pairing
     replace flow + Android (`ppipac`) device label (fresh re-pair shows
     `Android (ppipac)`), offline startup/offline unlock, send queue outage
     behavior, poll card, IG group sender avatars/emoji names. Note: user DB
     files are not SQLCipher at file level (field-level app encryption), so file
     inspection alone does not verify migration; only `open_messages_pool` runs
     migrations on unlock.
   - **Real Google OAuth end-to-end test** remains: Drive is connected and
     OAuth configured (item 2); test real backup upload, restore from Drive and
     `keep_old_only_on_drive` offload/fetch-back with a real Google account.
     Mail channel is broken (`550 API key not authorized for bot.solta.tech`);
     `ask.mjs` phone/SMS channel also failed for `laravel-dns-blockers-20261230`
     (Twilio 572006 trial / mail), only agent-notify DM succeeded.
   - **Device QA/install of APK 0.9.5 / versionCode 65** (same runtime 0.9.4
     OTA; native pending-push media metadata `1733f686` + JS `cf1ad401`):
     notification own inline reply/thread/reply nonce/instant message/
     sender avatars, logout clears notification persistence, quote snapshots,
     photo auto-download + progress, Reels preload 5 ahead, GIF comments,
     Wookie/alias contact names, Google-only backup modal, update-flow 5xx,
     queue-first sending/uncertain retries/outage behavior, Beeper-like poll
     card (square multi-choice/round single-choice), auto-offline startup +
     offline unlock, WA reconnecting state/pairing replace/device label
     `Android (ppipac)`, IG group sender avatars/emoji names;
     camera open + ultra-wide (0.9.2 camera-open crash fixed in 0.9.3; `e8f224e`
     black-preview fix preview/capture), 1280px previews/data saver,
     notification icons/avatars, Stories/Reels, Drive UI, Slack/Discord hideable
     login chrome, WhatsApp group avatars, IG send collapse/voice, plus earlier
     SMS module/inline reply/image manipulator.
   - **Laravel websites are live** on `clipspace.solta.tech` (new Laravel,
     `9c83bc4`) and `ppipac.solta.tech` showcase + legacy routes; blockers
     remain for Jáchym: Cloudflare DNS/tunnel ingress for
     `app.ppipac.solta.tech` (tunnel `127.0.0.1:18099`, AAAA alternative
     `2a00:1028:8392:3156:ba85:84ff:fea0:afd5`), GoDaddy→Cloudflare move +
     Vercel removal for djt-group (`clipspace.djt-group.com` still old Vercel,
     `ppipac.djt-group.com` dead CNAME TLS EOF). See `docs/DEPLOYMENT.md` §11.
   - Snapchat deploy is done (2026-12-26 ~01:32 CET; backup
     `/tmp/opencode/ppipac-deploy-20261226-013238/`): add a real Snapchat
     account via mobile WebView or web/desktop cookie paste, then validate the
     5 blockers: mobile WebView Snapchat login+cookies on Android/iOS, live
     bundle discovery, Fidelius text/send, snap media decrypt/peek/no-Opened on
     a second device, rate-limit/ban tolerance; plus device QA on mobile/web/
     desktop.
   - Desktop host update to 0.2.7 (`ppipac-desktop --self-update` on
     `jachym-desktop` when online; 0.2.7 supersedes 0.2.6 `bb3f59d8`, 0.2.5
     `5f138815`, 0.2.4 `ea1d12a7`/0.2.3).
   - Mail channel broken: msmtp/Resend returns
     `550 API key not authorized for bot.solta.tech` (different from earlier
     unverified-domain error; fix API key/domain). Watchdog tolerates it.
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
   - Deploy cleanup verified: latest full stack deployed 2026-12-28 00:01 CET
     (backup `/tmp/opencode/ppipac-deploy-20261228-000148`; old 2026-12-24
     backups cleaned); PIDs server 2412043, WA 2412049, chat 2412054, meta
     2412057, snapchat 2412064, web 2412067, clip-pal 2412080; web BUILD_ID
     `Gn7e4SJy06sKL4NU3Fswg` (YORD + `outbox`/`Send now`/`Paused`); server
     binary contains sender avatar prewarm/stale refresh strings; meta+chat
     dists idempotency; all six listeners health 200 (18090/18091/18092/18101/
     18102/18103), logs clean, Caddy unchanged, public HTTPS health 200,
     `latest.json` 0.9.3/63 unchanged, Snapchat bridge healthy; vault locked
     pending PIN unlock; watchdog wa=disconnected (WhatsApp unlinked). Static
     web build can show stale chunks from an earlier build on cached tabs
     (unrelated existing behavior; refresh to load new bundle). Note `/tmp`
     tmpfs hit 100% during a test run (used `/var/tmp`); `/tmp/opencode` uses
     ~7.3 GB. Earlier 2026-12-26 22:57 CET deploy backup
     `/tmp/opencode/ppipac-deploy-20261226-225136`, 2026-12-26 ~01:32 CET
     backup `/tmp/opencode/ppipac-deploy-20261226-013238/` and 2026-12-24
     23:23 CET backup `/tmp/opencode/ppipac-deploy-20261224-231840/` remain;
     hotfix units `ppipac-bridge-meta-hotfix.service` +
     `ppipac-web-hotfix-20261224-18094.service` inactive/removed and port
     18094 closed at check; stack on 18092.
   - `system.auto_lock_minutes=0` disables idle auto-lock for that account
     (server-enforced `auto_lock_idle` returns `None`; manual lock still works;
     documented in API auth example). No action unless UI copy needs a note.
   - Optional cleanup of historical duplicate WhatsApp media rows (item 9).
8. **Remaining web/desktop parity gaps** (see CLIENT-PARITY §3):
   2026-12-31 update — closed in this batch: web/desktop poll card, web seen-by
   readers, web link previews, web/desktop offline unlock + encrypted cache,
   desktop backup gate/connect/run, desktop auto-update parity, mobile
   accounts `OfflineBanner`, mobile poll `directory` wiring. Still open:
   - **Desktop:** full Google Drive restore/offload/retention/media UI (backup
     gate/status/connect/run landed 0.2.7; server endpoints shared), private
     reply, reaction people/gallery, data saver/sync params + `?w=1280`/size
     variants, Wookie/contact aliases + `contact.updated`, partial "Seen by"
     reader names, details tabs/group admin/media/links/wallpaper, rules
     editor, link previews, call/profile cards, local search folding
     (NFD/diacritic), settings parity vs web, compact bubble metrics/meta
     placement, quote jump, Failed-media retry + friendly error copy,
     accessibility layer, inline Instagram carousel viewer, notification
     avatars (Android-specific), and camera/ultra-wide N/A.
   - **Web:** reaction details (people sheet/searchable gallery), per-chat
     wallpaper, data-saver enforcement + size/avatar variants/`?w=1280`,
     call/profile cards, appearance reset + GenZ prompt/curated set, custom
     emoji editor parity, inline Instagram carousel viewer, IG Sticker/album
     grid wiring, Wookie/contact aliases + `contact.updated`/name validation,
     browser runtime/E2E pass (screenshot harness needs Chromium), residual
     design/a11y P2 (touch targets <44 px, radiogroup roving/arrow keys, tab
     roles, toast overlay, skeleton/type tokens, `appearance-preview`
     tail-corner mirror, nested cards in external settings components), and
     code P2 residuals from `docs/WEB-CODE-REVIEW.md` still open:
     `RequireAuth` signedOut redirect drops query/hash (`usePathname` only),
     `components/poll-voters.ts` duplicate helper, server scheduler
     `mentions`/`mention_all` dropped, raw exception copy in some
     details/secret-settings surfaces, details/group-admin busy/race guards,
     media helper duplication, no browser E2E.
   - **Both:** `?w=1280` previews/data saver, cross-client QA of latest YORD
     batches, real-device OTP/IPv6/Drive OAuth/live WA validation; mobile-only
     feeds/native SMS/inline reply remain intentionally skipped (explicit
     skips + user OK pending, see skipped-platform list).

9. **Known limits / follow-ups.**
   - Saved failed rows without `client_id` are not retryable; needs server
     message-id retry/backfill or `remote_id`/`has_remote_id` exposure.
   - Old duplicate rows with different `remote_id`s are not hidden; historical
     duplicate-media cleanup optional.
   - Bridge `client_id` dedupe is in-memory and per bridge process (10 min
     TTL / 2000 entries): WhatsApp, Snapchat, bridge-meta and bridge-chat now
     dedupe sends; bridge-meta's session layer uses the stable token for
     reactions/votes, but server `ReactInput`/`VoteInput` +
     `ReactRequest`/`VoteRequest` don't carry `client_id` to the bridge, and
     scheduled/poll creation pass `client_id: None`. Meta derives a stable IG
     numeric token from `client_id` (same token across chats if the same
     `client_id` is reused; server key is unique per chat, live IG dedupe
     unverified).
   - Offline outbox limits: mobile has no background/headless task,
     in-flight cancel may still deliver, cold kill before cache flush may hide
     the optimistic row; web caption-retry is not queued (direct API, web
     IndexedDB `media_storage_failed` handling exists); desktop offline
     attachments are not queued (uploaded `media_ids` retry) and linked-
     caption/poll rows are manual retry.
   - Contact names/backfill limits: **5,501 old history group messages** have
     empty sender (`raw_metadata` encrypted) and need a history replay with the
     fixed bridge; legacy `title_custom=0` one-time rename policy tradeoff is
     documented; desktop search folding/contact names and web/desktop
     contact-map parity remain gaps; placeholder chars aligned server.
   - Share/download and view-once limits: Android gallery permission behaviour
     differs by API level (API≥30 skips runtime permission, API<30 keeps flow);
     WA view-once video live validation pending (neutral stub + fallback "open
     on phone" when unavailable); `content://` VIEW intent fallback exists.
   - Photo lag/perf limits: history media pauses after 25 failures; mobile
     thumbnail buckets are `{128,256,512,1280}`; web/desktop thumbnail
     variants/1280 not adopted.
   - Flaky tests observed under load: server
     `rule_forward_caption_failure_is_reported_and_retry_sends_only_caption`,
     `legacy_whatsapp_group_action_invalidates_and_prewarms_composite`,
     `a_refused_locked_vault_push_is_not_recorded_as_applied`, backup
     `auto_tick` flake
     (`backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
     web `appearance.test.ts` contrast timeout (run with `--testTimeout=0`).
   - `/tmp` disk pressure: 549M free after 2026-12-28 03:47 deploy backup
     cleanup; clean old ota/deploy backups before next release.
   - Kotlin port: parallel worktree `/home/jachym/ai_slop/ppipac-kotlin`
     branch `kotlin` (not `beta`); remaining rows (inbox, chat, camera,
     Snapchat, Drive, etc.) tracked in its `docs/KOTLIN-PORT.md` +
     `apps/android/port-status.json`.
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
     `1de2d66` + `9e1f5a8`, default deployment now sets `WA_BROWSER=android` but
     Business accounts still reject Android pairing and upstream pairing
     failures are reported); old placeholders cannot be recovered; bridge
     deployed 2026-12-26 ~01:32 CET, live fresh re-pair/view-once verification
     pending; 332 whatsapp-bridge tests after the pin batch
     (`f17be75`/`f87fa8d`; 315 after `9e1f5a8`). Outgoing view-once works.
   - Experimental Snapchat bridge v1 limits: no stories; no reactions, edits,
     deletes, polls, typing, presence, mentions, voice/stickers/attachments; no
     view-once sending; no new conversations; messages while the bridge is
     offline are missed (restart re-baselines, no persistent cursor);
     `client_id` idempotency is in-memory only (10 min TTL, lost on restart);
     outgoing media replies carry the quote only via a non-empty caption
     follow-up (`sendMediaMessage` has no quote argument); snaps/peek are not
     marked viewed per Cloakchat tests but may be server-blocked or
     payload-less (placeholders). Live deploy done 2026-12-26 ~01:32 CET;
     real-account validation pending (no Snapchat account yet); no warning UI
     per user decision.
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

10. **WhatsApp "Pin to chat" feature + flat mobile message action sheet
    (deployed live 2026-12-26 22:57 CET, OTA 0.9.3 republished, desktop 0.2.2
    released; live validation pending).**
    - **Final guard fixes:** mobile `1c61ad4` filters deleted pinned messages
      from the banner and `pinsAfterMessageUpdate` won't resurrect them; tests
      **193 files / 2556 tests**. Desktop `34765b3` ignores stale pin/jump
      completions from other chats; tests app **31**.
    - **Flat action sheet (`8670f47`, mobile):** removed More/Less toggle
      state/helpers `moreOpen`/`canMore`/`overflowOpen`/`"more"`/
      `hasOverflowActions`; rows are flat in order: Try again, Reply, Reply
      privately, Copy, Edit, Save/Saved, Pin/Unpin (new, `d9909e8`), Thread,
      Remind, Reveal, Delete for me, Delete for everyone; order/gating tests
      updated; `chat.action.more`/`chat.action.less` keys kept (`Less` used by
      Reels).
    - **Contract/API (`bc494cd`, hardened `e46d8e5`):** `Capabilities.pin`
      (WhatsApp only); `Message.pinned_at`/`pinned_until`/`pinned_by`
      (RFC3339|null); `Chat.pinned_messages` (`PinnedMessageSummary {id,
      sender_id?, sender_name?, snippet, kind, pinned_at, pinned_until,
      pinned_by?}`), ≤3 newest active, `[]` empty; snippets never expose
      view-once captions (generic "View-once photo/video" labels); additive DB
      columns via `ensure_column`. `POST /api/v1/messages/{id}/pin`
      `{pinned?: bool=true, duration_seconds?: 86400|604800|2592000 (default
      604800)}` (JSON body required even `{}`; `DELETE` alias unpin) returns
      updated `Message`; errors `409 pin_limit` (max 3 active, per-chat
      serialized gate), `409 unsupported_capability`, `400 bad_request`, bridge
      `403 forbidden`/`pin_failed`, `401 unauthorized`. Bridge request
      `{remote_id, message_remote_id, pinned, duration_seconds,
      sender_remote_id?, from_me}`; inbound `message_pin` event `{chat_remote_id,
      message_remote_id, pinned, pinned_at, duration_seconds?, expires_at?,
      actor_remote_id?, actor_name?, from_me?}` with `425 retry_later` if target
      not stored, `event_id` dedupe, >3 pins kept for WA accuracy, duration
      clamped max 2592000 / fallback 604800, LID duplicate merge unions pin
      fields; broadcasts `message.updated` + `chat.updated`; expiry via
      scheduler tick + bootstrap/sync/chat reads (clears `pinned_until <= now`,
      bumps `updated_at`, broadcasts); compact sync keeps pin fields; server
      **685 passed / 1 ignored**.
    - **WhatsApp bridge (`f17be75`, `f87fa8d`):** routes `POST
      /sessions/:userId/messages/pin`, `POST /accounts/:accountId/pin` (+ alias
      `/messages/pin`); JID/bool/duration validation (default 7 d); response
      `{status:"ok", remote_id, message_remote_id, pinned}`; Baileys
      `sock.sendMessage(jid, {pin: key, type: 1|2, time})`
      (`pinInChatMessage` + `messageAddOnDurationInSecs`; unpin type 2 no
      time), key `{remoteJid, id, fromMe, participant?}` with LID→PN; inbound
      `extractPinInfo` from `messages.upsert` before system drop (ephemeral
      wrappers; history outer pinInChat skipped); forbidden/403 → HTTP 403
      `{"error":{"code":"forbidden","message":"Only group admins can pin
      messages in this group."}}`, 401 → 401 unauthorized, bad input 400; mock
      echo; tests **332 / 27 files**.
    - **Mobile (`d9909e8`):** Pin/Unpin action after Save gated by capability/
      eligibility; `PinDurationSheet` 24 h/7 d/30 d default 7 d; API helpers;
      optimistic update + rollback + error mapping; pinned banner above
      messages (active-pin filter + local expiry timer, author/snippet, 1/3
      counter + prev/next cycle, tap jump via `messageContext` + centered
      scroll + highlight, missing-target notice, close unpins); realtime
      `message.updated`/`chat.updated` patches pins + chat summaries; small pin
      indicator in message row; 24+1 i18n keys × 19 locales; tests **193 files /
      2555 tests** (now 2556 with `1c61ad4`).
    - **Web+desktop (`78c9b4a`):** web `Capabilities.pin` fallback, pin/unpin
      API helpers, `lib/pinned.ts` helpers/tests, menu Pin/Unpin + 24 h/7 d
      (30 d) chooser + inline errors, conversation pinned banner (active
      filter, 1/3 cycle, jump, unpin), workspace refresh + WS sync; **30 files /
      353 tests** + Next build. Desktop core pinned fields/summary/helpers,
      `Capabilities.pin` + `Capability::Pin`, API methods, action-row Pin/Unpin
      + duration picker (7 d default), header pinned banner cycling/unpin,
      inline errors + toast, highlight/context jump (no pixel scroll offset in
      iced — documented limitation), WS/cache refresh; core **132** (+21
      `api_mock`, +6 `update_fixture`) / app **30** / ffi **22**, fmt clean
      (now app 31 with `34765b3`).
      Web/desktop labels English (consistent with existing UI); desktop banner
      doesn't show `pinned_by` display name.
    - **Docs updated:** `docs/API.md`, `docs/BETA-CONTRACT.md`,
      `docs/CHAT-PARITY.md` (row 10), `docs/CLIENT-PARITY.md` (pin matrix +
      flat sheet note), this TODO and DONE. Deployed live 2026-12-26 22:57 CET
      (backup `/tmp/opencode/ppipac-deploy-20261226-225136`, built from
      `1c61ad4`; all six listeners health 200, logs clean, Caddy unchanged,
      web BUILD_ID `SfgN3FmqkKidMrR0yvs5t`, chunk `1h6yba_-hhcq3.js` with Pin to
      chat/Unpin/Pinned, YORD; `clippal` + `jachymsolta` pin-column migration
      applied (38 cols), `ockotajny` migrates on unlock; public HTTPS health
      200, `latest.json` 0.9.3/63 unchanged APK sha `087ff2df…`, `/dl`
      302→200; independent verification PASS; vault locked post-restart). OTA
      runtime 0.9.3 republished `95d7355e-3f04-57bb-a465-6435dc0cdd7c` (created
      2026-12-26T21:52:06.172Z, 42 assets, bundle 11,205,657 B, sha256-b64url
      `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`; backup
      `/tmp/opencode/ota-0.9.3-android-backup-pre-pin`; old 0.9.2/0.9.1
      manifests 200). Desktop 0.2.2 released (`6fa861b`, tag
      `desktop-v0.2.2`, 10 assets; host self-update pending).
    - **Open live validation:** vault PIN unlock + per-user DB lazy migration
      verification; real WhatsApp group pin/unpin live test (admin vs member
      error copy, other member sees the pin banner, pin from another device
      syncs, LID/participant key, history pin state); `409 pin_limit`/403 copy
      in the running UI; desktop banner `pinned_by` display name + pixel scroll
      offset polish (documented limitations); web/desktop English labels.

11. **Offline mode, `client_id` idempotency, avatar prewarm and update fallback
    (deployed live 2026-12-28 00:01 CET, OTA 0.9.3 republished, desktop 0.2.3
    released; device validation still open).**
    - **Deploy/OTA/desktop state:** backend live 2026-12-28 00:01 CET (backup
      `/tmp/opencode/ppipac-deploy-20261228-000148`; PIDs server 2412043, WA
      2412049, chat 2412054, meta 2412057, snapchat 2412064, web 2412067,
      clip-pal 2412080; web BUILD_ID `Gn7e4SJy06sKL4NU3Fswg` with YORD +
      `outbox`/`Send now`/`Paused`; server binary contains sender avatar
      prewarm/stale refresh strings; meta+chat dists idempotency; all 6 ports
      health 200; public HTTPS health 200; `latest.json` 0.9.3/63 unchanged;
      Caddy unchanged; vault locked post-restart; watchdog wa=disconnected;
      independent verifications PASS). OTA runtime 0.9.3 republished id
      `dddf7521-6a53-5b4a-ae24-582d510c4460`, createdAt
      `2026-12-27T23:01:12.132Z`, bundle 11,344,412 B, sha256-b64url
      `wOBJNvGdXWGVCbOYDfkRlR_v_AhZ5aTT9ziAjQmJuzo`, 42 assets, contains
      `ppipac.outbox`/`offline.outbox`/`outbox`/`PinDurationSheet`/
      `AvatarLoadTracker`/`looksLikeNetworkError`/
      `shouldShowBlockingUpdateError`; no APK/latest.json change (0.9.3/63,
      APK 46,399,658 B sha `087ff2df…`); old 0.9.2/0.9.1 manifests 200; backup
      `/tmp/opencode/ota-0.9.3-android-backup-pre-offline`. Desktop 0.2.3
      released `a7815b4` (tag `desktop-v0.2.3`, 10 assets, workflow run
      52185162147, linux binary `--help` 0.2.3; notes offline queued auto-send
      parity + FIFO + paused auth/locked + classifier); host
      `jachym-desktop` offline self-update pending. Note `/tmp` tmpfs hit 100%
      during a test run (used `/var/tmp`); `/tmp/opencode` uses ~7.3 GB.
    - **Residual fixes:** mobile `7ecca2a` (avatar onLoad success/streak TTL
      escalation/logout reset/dead URI; update `unexpected end of file` not
      transient unless nested network cause), `2748f1e` (outbox failed media
      retention, `internal_error` retryable vs `bridge_config` permanent,
      paused 201 resume, strict per-chat FIFO, store read/write failure
      rollback/no media wipe, friendly thread errors, metadata refresh),
      `dbd79a7` (persist failure no FIFO head wedge, paused 201/401/423 wait
      for unlock/auth-change/manual retry no 2 s loop), `5d7db89` (classifier
      precedence permanent codes before status>=500, resume keeps paused on
      failed persist); server `3b73043` (stale sender avatar servable during
      90 s refresh backoff), `7ef5820` (sidecar written before mtime touch;
      stale bytes recovered/served across failed refresh windows, backoff
      restarts), `7944de0` (backoff clock via sidecar mtime; >30-day base never
      resurrected/extended); web+desktop `967507e` (web IndexedDB media save
      failure marks failed + toast; paused entries separate banner + resume;
      strict FIFO; unknown failures max 3 attempts; desktop paused persisted/
      excluded auto-retry/resumed; `send_in_flight` guard), `ae50b92` (web
      `resumePaused` during flush queued; 201 failed rows
      parsed/retried/reconciled/paused/permanent; `replaceOptimistic` failed
      rows; quota failures keep memory copy; desktop per-chat FIFO, paused
      preserved across sync/bootstrap, SQLite write failures toast/log),
      `d004037` (web 201-failed retry rekeys to server id + replaces same-id
      row; strict FIFO failed heads; classifiers aligned; auth unlocked
      transition resumes paused; desktop classifier aligned).
    - **Offline mode ("WhatsApp-like queued send").**
      - Mobile `211b079` + `7fd7801` (+ residual fixes): persistent per-user
        outbox kv-store `ppipac.outbox.v1:<userId>` (atomic serialized writes,
        epochs, orphan GC, cleanup on sent/fail/cancel/delete/logout, quota 200
        entries / 512 MiB); media copied to `document/outbox/<entryId>/` and
        prepared via `prepareUploadAsset`/`uploadAsset` persisted (JPEG convert/
        resize once, `view_once`/voice flags preserved, retries never re-upload,
        failed media retention); runner single-flight strict per-chat FIFO
        (global serialized), uploads media once storing `media_id`, same
        `client_id` on retries; triggers connectivity/`expo-network`/AppState/
        enqueue/banner/boot-after-hydrate+unlock; backoff 2/5/15/60 s;
        classification retryable network/timeout/5xx/`bridge_unavailable`/
        `not_connected`/`internal_error` vs paused 401/423/201-failed (locked
        vault pause/resume, waits for unlock/auth-change/manual retry) vs
        permanent 4xx/413/`bridge_config` (permanent codes checked before >=500);
        store read/write failure rollback/no media wipe; paused 201 resume;
        `201` with `status:failed` kept queued retryable via
        `parseServerSendError`/reconciled (no duplicate); failed-with-remote-id
        reconciled; failed-bubble retry re-enqueues local asset (no
        `local-media:` media_id); composer waits for durable persist before
        clearing draft; offline attach/capture/record via local staging;
        text/photo/video/voice/file/caption/reply/mentions/view-once/thread
        paths; `OfflineBanner` queued/locked counts + Send now; 7
        `offline.outbox*` keys × 19 locales; tests **200 files / 2668 tests**.
        Limits: no background/headless task (foreground/backoff/on-resume
        only); cancel while HTTP send is in flight can still deliver; cold kill
        before cache flush may hide optimistic row until send/chat reopen;
        permanent 4xx bubble after vault-lock cache purge may need refetch.
      - Web `607d715` + `967507e` + `ae50b92` + `d004037`: per-user persisted
        outbox (localStorage entries + IndexedDB blobs for not-yet-uploaded
        media), strict per-chat FIFO (failed heads block), exponential backoff,
        classification network/transient/auth-locked (paused shown separately,
        resumes on unlock/sign-in/online/visibility/reconnect/manual; auth
        unlocked transition resumes paused)/unknown (max 3 attempts then
        failed)/permanent; optimistic queued rows, 201-failed rows parsed/
        retried/reconciled/paused/permanent (retry rekeys to server id and
        replaces same-id row), `replaceOptimistic` failed rows, quota failures
        keep memory copy, retry/delete cleanup, banner counts/"Paused · unlock
        or sign in"/"Send now"; IndexedDB save failure marks failed + toast
        (`media_storage_failed`); caption-retry remains direct immediate API
        (limitation). Tests **33 files / 384 tests** with `--testTimeout=0`
        (unrelated `appearance.test.ts` contrast test flaked ~20 s under load
        with default timeout), Next build pass.
      - Desktop `170cfd2` + `967507e` + `ae50b92` + `d004037`: core outbox
        classification/backoff/candidates (classifier aligned); queued metadata
        persisted in SQLite `raw_metadata` (no schema migration); auto
        sequential retry of pending/queued/network-failed rows with same
        `client_id`, per-chat FIFO, `send_in_flight` guard; paused auth/locked
        rows stored `paused:true` excluded from auto-retry (no 1 s 401 loop),
        preserved across sync/bootstrap, resumed on unlock/sign-in/sync/
        reconnect; permanent failed manual retry; SQLite write failures
        toast/log; UI Queued actions Send now/Delete + banner queued/paused
        counts. Tests core **145** (+21 `api_mock`, +6 `update_fixture`) / app
        **37** / ffi **22**. Limits: attachments upload before compose (offline
        attach not queued; uploaded `media_ids` retry); linked-caption/poll
        rows manual retry.
    - **`client_id` idempotency for safe retries:** bridge-meta `78bac86` +
      `9b7dd8e` (optional `client_id` ≤200 codepoints, stable IG token
      `10^15 + (first8BytesBE(sha256(client_id)) & (2^63-1)) mod (2^63-10^15)`
      used for `client_context`/`mutation_token`/`offline_threading_id` across
      text/reply/first-contact/photo/video/voice, and reactions/votes at
      session layer; missing → random numeric token; per-account
      `SendIdempotency` key `JSON([remote_id, client_id])` TTL 10 min / 2000,
      in-flight coalesce, rejections not cached; tests **291 / 21 files**);
      bridge-chat `58ab64d` + `51a53a0` (`client_id` + `SendIdempotency` in
      `AccountManager.send`; tests **214 / 13 files**); server `f94a720`
      (serializes `client_id` for API send/forwards/poll/caption split/rule
      engine/scheduler; payload tests meta+chat + split caption ids; **696
      passed / 1 ignored**); `docs/BETA-CONTRACT.md` documents optional
      `client_id` + idempotency + stable token note. Wording fix: server
      `ReactInput`/`VoteInput` + `ReactRequest`/`VoteRequest` don't carry
      `client_id` to the bridge (bridge-meta's session layer already supports
      stable token for reactions/votes); scheduled/poll creation use
      `client_id: None`; same `client_id` across chats shares IG token (server
      unique per chat; IG behavior untested); provider-side IG stable-token
      dedupe unverified live; maps per bridge process.
    - **Avatar fixes (user report WA group initials):** root cause on-demand WA
      bridge profile-picture lookups ~1 s per sender. Mobile `fb7df57` +
      `a948fe1` + `7ecca2a` initials placeholder + bounded 3 retries 1 s/3 s
      backoff with cache-bust `&r=N` preserving `?v=&s=`, module-level
      `AvatarLoadTracker` across remounts/scroll (no burst restart), `mark()`
      timestamp refresh, onLoad success/streak TTL escalation, logout reset, dead
      URI handling, reset on URL change/foreground (`clearAvatarFailures`);
      avatar tests **29**. Server `f027dfd` + `1c3095e` + `3b73043` + `7ef5820` +
      `7944de0` prewarm on `GET /chats/:id/messages` and `GET /chats/:id` for
      last 20 distinct incoming senders (bounded 4 concurrent per user/source/
      account, in-flight dedupe, 20 s batch / 8 s per-sender timeout), legacy WA
      groups (`account_id=None`), fresh 7 d, stale served immediately +
      background refresh up to 30 d, transient TTL 90 s, variants s64/s128/s256,
      negative markers unchanged; stale sender avatar servable during 90 s
      refresh backoff, sidecar written before mtime touch, stale bytes
      recovered/served across failed refresh windows with backoff restarts,
      backoff clock via sidecar mtime, >30-day base never resurrected/extended;
      server **696 passed / 1 ignored**.
    - **Update fallback fix** `dcd1224` + `f715246` + `7ecca2a` (mobile-only
      JS/OTA; no version bump/OTA/APK): transient classification only on real
      DNS/offline/timeout/connection causes (not bare `checkForUpdateAsync`/
      `Failed to download remote update` wrappers; `unexpected end of file`
      not transient unless nested network cause; manifest signature/parse/
      checksum still fatal); transient errors no longer block app (quiet retry
      on foreground/reconnect/hourly; manual Settings inline dialog); required
      releases still block via `requiredRef` from `checkForMobileUpdate`/
      `latest.json`; targeted tests **7 files / 82**.
    - **Open follow-ups / validation:** device validation on OTA `b130cff3`
      (supersedes `dddf7521`): airplane-mode offline sends, app kill mid-queue,
      background limits, real `expo-network` reconnect, OTA download, zoom QA;
      optional background task for outbox; server reactions/votes request
      `client_id` + scheduled/poll creation follow-up; web caption retry queue;
      desktop attachment offline queue; flaky tests to watch: server
      `rule_forward_caption_failure_is_reported_and_retry_sends_only_caption`,
      `legacy_whatsapp_group_action_invalidates_and_prewarms_composite`,
      `a_refused_locked_vault_push_is_not_recorded_as_applied`, backup
      `auto_tick` flake (also
      `backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
      web `appearance.test.ts` timeout under load; desktop host
      `jachym-desktop` offline self-update to 0.2.3.

12. **WhatsApp unlinked (2026-12-28 00:10 CET), then re-paired with Android
    companion; view-once photo verified live, video validation pending.**
    - User asked "odpoj ten Wa" to re-pair with the Android companion for
      view-once media. Backup `/tmp/opencode/ppipac-unlink-backup-20261228-001052/`
      (`server.db`/`messages.db`/`vault.json`, 0700/0600). Called official
      `POST /api/v1/whatsapp/logout` via a temporary short-lived local session
      row (deleted after; session count unchanged 14); Baileys
      `Intentional Logout` → `WhatsApp session logged out`, `creds.enc`/poll
      state deleted, DB `whatsapp_status=disconnected`, phone NULL; chats
      preserved 368 total / 305 WA chats unchanged, messages 8687→8690 (3
      synced during brief auto-reconnect before logout, none deleted);
      `WA_BROWSER=android` active in running bridge.
    - **Live result:** fresh Android-companion pairing was completed and
      **view-once photos now work live** (validated); view-once video still
      needs validation and uses the neutral unavailable stub path when
      unavailable. If unavailable, document fallback "open on phone". After the
      03:47 deploy the vault is locked until the user unlocks PIN (WA reconnect
      then).

13. **UI/UX fixes, contact names/backfill, deploy and OTA (deployed live
    2026-12-28 03:47 CET; OTA 0.9.3 `b130cff3`; device/live QA pending).**
    - **Deploy/OTA state:** live 2026-12-28 03:47 CET (backup
      `/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; old backups cleaned,
      `/tmp` 549M free); `origin/beta` = `bb14ad8`; PIDs stack MainPID 2712680,
      server 2712689:18090, WA 2712698:18091, web 2712716:18092 (BUILD_ID
      `rO49OZW…`, NFD fold + `\p{L}` links + YORD), chat 2712704:18101, meta
      2712707:18102, snapchat 2712713:18103; all health 200, logs clean, Caddy
      unchanged; vault locked → unlock PIN (contact backfill migration + WA
      reconnect run on unlock); public health 200, latest.json 0.9.3/63
      unchanged; DM sent. OTA runtime 0.9.3 republished id
      `b130cff3-60fe-583f-ad27-7c13000cd609`, createdAt
      `2026-12-28T02:45:34.623Z`, bundle 11,432,809 B, sha256-b64url
      `0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`, 42 assets, markers
      (`genericViewOnce`/`isUnavailableViewOnceStub`, `thumbnailWidthFor`/
      `shouldUpgradeThumbnail`, `resolveDownloadFileName`,
      `validDisplayName`/`buildContactDirectory`, `foldSearchText`,
      `LinkPreview`/`extractUrls`, flying heart/pin/outbox retained); old
      0.9.2/0.9.1 manifests 200; backup
      `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`; no APK/latest.json
      change (0.9.3/63, APK 46,399,658 B sha `087ff2df…`).
    - **Share/download:** `0071783` + server/bridge `174aca5` filename
      normalization + `a59194a`: MIME-derived download filenames when
      `file_name` null/`"file"`/extensionless (`resolveDownloadFileName`,
      `extensionForMime`), server `to_ref`/parse_upload normalize, bridge
      uploaders send MIME filenames (WA/meta/graph/snapchat/chat); Android
      API≥30 skips runtime permission/API<30 keeps flow (`a59194a` fixes
      Android 10 `AssetLegacyFactory`), explicit Save denied retry + Open
      settings, auto-save vs Save dedupe, sync export ref lock + module share
      mutex, sheet fallback notice (`media.saveSheetFallback` 19 locales),
      `content://` VIEW intent fallback, opened view-once export freeze
      `reveal=1`, kept label only when `keep_view_once`.
    - **WA view-once video/stub:** `73fba544` + `174aca5` + `a59194a`:
      neutral stub `{kind:"system", view_once:true, text:"View-once media",
      raw_metadata.view_once_unavailable/media_unavailable}`; mobile
      unavailable card renders before SystemNotice
      (`isUnavailableViewOnceStub`); quote privacy for live/stub view-once
      (`{conversation:"View-once media"}`, no inner media/caption); server
      accepts `video/3gpp`/`video/3g2` as video; tests. WA Android pairing
      confirmed live after re-pair: view-once photos work (video validation
      pending).
    - **Photo lag/history/perf:** `174aca5` + `37edd9f` + `a59194a` +
      `bb14ad8`: backend history batch ingest (chunks 100, one transaction/
      dedupe, single `chat.updated` + `sync(reason:history)` per chat), WA creds
      limit 16 MiB + compaction (`processedHistoryMessages=200`,
      message-secret=1000, save retry 1→60 s backoff, warn once), bridge event
      queue 5000 + critical protection + low-priority eviction/throttled logs
      (`bb14ad8`: live failed-media stays critical/retries bounded), history
      media pauses after 25 failures, thumbnail 1280 cache hit skips base
      thumb/DB + global semaphore 2; mobile album cap 6, responsive thumbnail
      buckets `{128,256,512,1280}` (`thumbnailWidthFor`, no w=800),
      `shouldUpgradeThumbnail` no 512→1280 double fetch, memoized
      MediaView/MediaViewBody/AlbumRow, selector-based video visibility,
      stable mention map/renderItem refs, no render-phase setState, memoized
      sources/recyclingKey.
    - **Search glitch:** `36ab26c` mobile/web + server `0957ec7`: inbox no
      longer matches account `display_name`/source labels (cause: IG account
      display_name "Jáchym Šolta" matched every IG chat), global search
      abort/generation invalidation on query change/clear/unmount, NFD +
      special diacritic folding mobile/web/server `query_rank` + IG test,
      directory drops non-matching bridge results (`unwrap_or(2)`→drop);
      desktop folding still gap.
    - **Link preview/bare domains:** `d33444e` + `fb5ca7f` + server `0957ec7`:
      bare-domain scheme-optional detection/normalization to `https://` (mobile
      link-preview/format/chat-media + web format + server `parse_request_url`
      accepts scheme-less with SSRF intact), linkify clickable, card host/URL
      fallback when no OG/error, Unicode-aware boundaries + IDN punycode
      (`münich.com`/`české.cz`/`žluťoučký.cz` no partial `nich.com`), tests.
    - **Contact names/backfill:** `2876ab6` + `0a22dab` mobile; `0957ec7`,
      `8a6cc10`, `6cf72ca6`, `bb14ad8` server/bridge: placeholder validation
      (`∙•*●▪…`, phone-only/JID/LID/generic tokens), precedence saved contact >
      verifiedName > notify/push > username, custom `title_custom` preserved
      (legacy `title_custom=0` one-time rename policy documented), LID/PN merge
      with nickname copy + `chat_aliases` mapping, non-person JIDs dropped from
      contacts, `list_contacts`/participants/notifications/mentions/search
      valid names, bridge top-level `message.participant` for group history
      authors, replay/backfill existing rows, **backfill migration on user DB
      open** (drops/merges/repairs titles/masked `sender_name`; idempotent
      transaction; runs after vault unlock), mobile merged contact directory
      wired across chat screen/rows/mentions/sheets/seen-by/reactions/pins/
      threads/calls/media lists/notice copy; LID digits never formatted/dialable
      as phone; placeholder chars aligned server; tests. Known limit: **5,501
      old history group messages empty sender** (encrypted `raw_metadata`) need
      history replay with fixed bridge; legacy custom titles tradeoff.
    - **Watchdog spam silenced** `06abc70`: `whatsapp-disconnected` alert +
      recovery no longer notified (state still logged; opt-in
      `PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED=1`); other alerts
      (`stack-down`, `whatsapp-logged-out`, `whatsapp-pairing`,
      `whatsapp-status-unknown`) remain; test
      `scripts/ppipac-watchdog.test.mjs`; policy in `docs/DEPLOYMENT.md`.
    - **Daily social-platforms automation (ops):** OpenCode automation
      `aut_2b9d9ba6b001LVhjMd3802ysUq` "Daily social platforms update check
      (orchestrator)" cron `0 5 * * *` Europe/Prague → orchestrator session
      `ses_d4626465effeTAy5cw6wOaJhJL`; checks WhatsApp/Baileys,
      Instagram/Messenger private API, Snapchat (Cloakchat/snapcap-native),
      bridge-chat adapters, security advisories; posts per-platform report +
      max one inbox DM if actionable, silent quiet days. Documented in
      `docs/DEPLOYMENT.md`.
    - **Kotlin port (parallel, ongoing):** worktree
      `/home/jachym/ai_slop/ppipac-kotlin` branch `kotlin`, protocol
      `docs/PORT-WORKER-PROMPT.md` + `docs/KOTLIN-PORT.md` +
      `apps/android/port-status.json` (in that worktree); runs synced `beta`
      to `2876ab6`/intake rows 69–88; ported slices rows 16 realtime, 69 outbox
      (state machine+store/runner/runtime/composer), 19 media partial (cache
      policy/JPEG wiring), 17 cache partial, 70 pin, 1 auth, 31 notifications,
      21 polls, 29 receipts/contact names; JUnit ~596 green, debug APK ~15 MB;
      worker #4 continuing rows 4 inbox, 5 chat, 71 camera, 72 Snapchat, 73
      Drive. RN inventory context (~130k LOC non-test, 28 screens, 118
      components, 200 test files/2652 tests); Kotlin port is parallel, `beta`
      still ships.
    - **Tests:** mobile **205 files / 2758 tests** (tsc clean final), server
      **715 passed / 1 ignored** (flaky under load:
      `a_refused_locked_vault_push_is_not_recorded_as_applied`,
      `backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
      whatsapp-bridge **347**, bridge-meta **293**, bridge-chat **214**,
      snapchat-bridge **140**, web **34 files / 390 tests** + Next build;
      desktop unchanged core **145** (+21 `api_mock`, +6 `update_fixture`) /
      app **37** / ffi **22**; fmt/tsc clean.
    - **Open items / validation:** unlock vault PIN → verify contact backfill +
      WA reconnect (Android pairing intact, view-once photos verified live);
      live QA link preview/search/names/share-download/photo lag/offline
      outbox/WA view-once video/zoom; history replay for the 5,501 old group
      rows with empty sender; web/desktop contact-map + desktop search folding/
      contact names parity gaps; real Google OAuth restore/offload test; mail channel
      broken (`550 API key not authorized for bot.solta.tech`); desktop host
      offline 0.2.3 self-update; Snapchat real-account validation; live WA pin
      validation; `/tmp` disk pressure (549M free; clean ota/deploy backups);
      server flaky tests; Kotlin port remaining rows.

14. **0.9.4 release, notifications, reply quotes, media/Reels/GIF, Wookie
    names, Google-only backups + Drive merge, final deploy (2026-12-30 06:03
    CET).**
    - **Release/deploy state:** mobile 0.9.4 / 64 / runtime 0.9.4 `63238ca9`
      (app.json `652f9cb1`, tag moved from interrupted `652f9cb1`, no release
      existed before publish; APK 47,299,470 B sha
      `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`,
      arm64-v8a debug cert `fac61745…b9c`; dex symbols `clearAllNotifications`,
      `appendSentMessage`, `clearChatNotification`, `consumePendingMessages`,
      `replyToken`, `notif-avatars`, `sender-`; GitHub release URL in DONE).
      OTA 0.9.4 `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03` created
      `2026-12-30T04:44:01.262Z`, bundle 12,070,017 B sha256-b64url
      `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`, 42 assets; `latest.json` +
      `/dl` serve 0.9.4/64; backups
      `/tmp/opencode/ota-0.9.4-interrupted-20261230-053742`,
      `latest.json.bak-20261230-054602-pre-0.9.4`; old 0.9.3/0.9.2/0.9.1
      manifests 200. Final deploy 2026-12-30 06:03 CET (backup
      `/tmp/opencode/ppipac-deploy-20261230-055530`, STATE.txt; prev 20261229
      backup removed): server sha `f7d8e57e…` (backup/server/
      `server_backup_pending`/`gif_url`/backup/drive), web BUILD_ID
      `gPAanGAJmMPIFl_mgdIVY` (`server-backup`/`Export data`), bridge-meta
      `gif_url`, WA `quotedSnapshot`/`namePriority`/`resyncAppState`; PIDs
      server 608211:18090, WA 608215:18091, chat 608225:18101, meta
      608228:18102, snapchat 608231:18103, web 608234:18092, clip 608243; all
      health 200, logs clean, clip-pal-agent coder on allowlist; public health
      200, manifest 0.9.4, latest 0.9.4/64, `/dl` 47,299,470 B sha; backup
      routes 401 unauth; legacy `.bak` `jachymsolta` 2 files pending unlock;
      vault locked; DM sent (`deploy-63238ca9`); independent deploy
      verification all 8 groups PASS.
    - **Notifications:** native Kotlin `9fd5f48b`/`7b926ae9`/`9c87d0e3`/
      `63238ca9` (ThreadLine direction/status/clientId/replyToken backward
      compatible, dedupe/max 5/TTL 2 h; inline reply keeps thread/slot and
      appends outgoing pending "You" row with deterministic clientId + rotates
      replyToken (same-action replays reuse, repeated identical replies get
      unique client_id); `finishReply` keeps full MessagingStyle; methods
      `appendSentMessage`, `clearChatNotification`, `peekPendingMessages`,
      `consumePendingMessages`, `clearAllNotifications`; pending push store
      cap 50/TTL 24 h/dedupe; avatar reliability per-sender last-good
      `sender-<sha>` disk+memory, retry 3× 500/1500 ms for 408/425/429/5xx,
      connect 4 s/read 12 s, 4 workers, negative cache 12 s cleared on new
      push, shortcut `setPerson`; `:notification-reply` 16 + Kotlin compile).
      JS `a8571bbd`/`9c87d0e3`/`63238ca9`: `lib/notification-seed.ts` full FCM
      data (nested/queued) → pending BetaMessage/synthetic id/media meta + chat
      row preview/unread/order/title + dedupe/reconcile + `persistQueryCacheNow`;
      locked payloads in `notification-pending.ts` seeded on unlock/foreground;
      inline reply success `cacheSentNotificationMessage(saved,{clientId})`;
      pending consume optional-safe for old APKs; clear on chat focus/foreground/
      mark-read/mark-all-read + expo dismiss fallback;
      `appendSentNotificationForMessage` wired for direct/retry/thread/poll/
      outbox sent/share/feed send; clear on logout/account/server change.
    - **Reply quotes:** server `585b5e8e` + WA `ae94eff4`: `Message.reply` =
      `MessageReplyPreview { id?, direction?, sender_id?, sender_name?, kind?,
      text?, media?: {kind,mime_type?,width?,height?}, deleted, created_at? }`
      hydrated in chunks of 100 same-chat across list/context/sync/bootstrap/
      starred/search/export/get_message/broadcasts; deleted/hidden →
      `{id,deleted:true}`; view-once redacted; `raw_metadata.quoted_snapshot` +
      `reply_to_remote_id` contracts/models/compact allowlist/OpenAPI; WA
      `extractQuotedSnapshot`; mobile `1e74dd1b` preserves `reply`/snapshot,
      prefers snapshot, loading→resolved, lazy `messageContext(id,0,0)`
      concurrency 2/1 retry/404 cache/side map + tapped jump; web+desktop
      `74568b07` model/render/lazy context.
    - **Photo auto-download/progress** `d0409a45`: `shouldAutoLoadChatMedia`/
      `shouldAutoDownloadChatPhotoMedia` (chat photos on Wi-Fi/cellular/unknown
      unless `never`/offline; view-once/deleted/non-image unchanged); visible
      photos prefetch full-res via bounded queue limit 3, thumbnail/placeholder
      immediately + determinate/indeterminate progress strip bubble/viewer/
      video/attachment; `download-progress.ts` clamp/throttle; `ProgressBar`
      sliding indeterminate; web path XHR progress; tests 221/2906.
    - **Reels preload** `87602202`: `REEL_PRELOAD_AHEAD=5`,
      `REEL_PRELOAD_BEHIND=1`, `REEL_LOAD_MORE_AHEAD=5`, `reelPreloadRange()`,
      `shouldLoadMoreReels()` (remaining ≤5); feed-media-store priority queue
      (`high`/`normal`, active-first promotion, in-flight dedupe race fix,
      `prefetchFeedPostsMedia`); prefetch+pin active/next 5/behind 1, ReelPage
      cache re-resolve on active, early onLoadMore effect + fallback; players
      still mounted ±1; tests 221/2911.
    - **GIF comments** `169d6d38`: `gif_url?: string|null` from bridge-meta
      `giphy_media_info` (prefer `first_party_cdn_proxied_images.fixed_height.url`,
      fallback static, https-only/trim/4096 cap, text-only null) → server/
      contracts/OpenAPI → mobile normalizer/`commentVisual`/comments-sheet
      bounded expo-image GIF (200 dp/140 dp rounded, spinner, retry placeholder);
      bridge-meta **25 files / 342 tests**; composer GIF upload unsupported;
      signed CDN URLs can expire on long-open sheet; web/desktop no comments UI.
    - **Wookie/contact names/aliases** `0f435416`/`039bc4d0`/`33f6ddce` +
      `f0ac37c6`: root cause app-state `critical_unblock_low` contactAction
      decrypt failure after re-pair + name collapse/overwrite + username/opaque
      fallback/alias not exposed; bridge priority `saved>verified>notify`,
      `name_source/saved_name/verified_name/notify_name`, never overwrite saved
      with notify, never display `username`/opaque token; app-state failure
      clears only `app-state-sync-version` collection + `resyncAppState` fresh
      snapshot backoff up to 5 + retry on connect; server migration fields,
      priority saved/verified updates contact/direct chat title (except
      `title_custom`)/existing `messages.sender_name` + broadcasts
      contact.updated/chat.updated/message.updated; `Contact.alias_ids` from
      `chat_aliases` + OpenAPI; idempotent backfill; mobile alias matching/
      refreshes/realtime contact.updated/delta merge, profile/details/member
      sheets saved name+phone; tests bridge 360/server 776/mobile 2942 at
      commits; live 717 messages "Damian Losos" → "Wookie" after successful
      app-state sync (may need re-pair if keys invalid); opaque group sender
      `d5ifz…` repaired. `f0ac37c6` prewarms push sender avatars at group
      ingest (legacy WA incl `account_id=NULL`; 4-way sem, 8 s/20 s timeouts,
      backoff; absolute signed `sender_avatar` in push) + rejects LID/JID/
      opaque sender names in notification/resolved paths.
    - **Google-only backups + Drive restore/offload** `548efc5f` (Drive branch
      `f5469b8e` merge) + `f62b30fa`/`639aa025`/`3ee3f40d`: restore B
      `/backup/drive/restore/{backups,start,status,cancel,retry}` phases
      download/check/switch/files; offload C (`offload.rs`/`offload_store.rs`/
      `drive_offloaded` verified size/MD5/owner/tag + sample download/decrypt/
      SHA before delete, fetch-back on demand, `keep_old_only_on_drive`,
      `c02401cd` empty-DB restore keeps local files); removed
      `backup_messages_db`/`prune_messages_backups`/`MESSAGES_BACKUPS_KEPT`/
      `report.backup` and restore 7-day `previous` retention (transient staging
      only); legacy endpoints `GET /api/v1/backup/server/status`, `POST
      /backup/server/move` (409 vault_locked/drive_not_configured/
      drive_not_connected/plain_mode_unsupported/no_pending_backup, 502
      upload_failed/verify_failed; fresh archive verified Drive metadata SHA/
      size + `drive_backups` row then delete; single-flight), `POST
      /backup/server/delete {confirm:true}` (400 confirm_required), auto-move
      after unlock/first verified archive, `/api/v1/export` 409
      `server_backup_pending`; web UI `639aa025` forced non-dismissible gate
      (Move/Connect+Move/Delete confirm/logout escape, 10 s/foreground refresh,
      export renamed "Export data", 29 keys 19 locales); mobile `3ee3f40d`
      ServerBackupGate + API helpers/error mapping + settings banner + blocked
      export + 24 `backup.server.*` keys 19 locales; `63238ca9` old-server
      404/405 fallback + removed in-repo watermarks.
    - **Update flow** `80d62aea`: manifest 5xx treated transient; no same-build
      reinstall prompts. **Tests:** server ~838 (flaky isolated)/1 ignored,
      mobile 233 files/3067, web 49 files/584 + build, desktop 239, bridge-meta
      25 files/342.
    - **Open validation:** see 2026-12-30 final block at top and item 7.

15. **WA pairing/reconnecting/device name, poll redesign, queue-first sending,
    offline auto-start, deploy, OTA and desktop 0.2.5 (deployed 2026-12-30
    13:28 CET; live QA pending).**
    - **Deploy/OTA/releases:** deploy 2026-12-30 13:28 CET (backup
      `/tmp/opencode/ppipac-deploy-20261230-132825`, `latest` symlink): builds
      server (`dispatch_uncertain`/reclaim), web `M9uuBRtdQN5gb-JsTAPp52`, WA
      bridge (`WA_DEVICE_NAME`/`Android (ppipac)` tuple), meta/chat/snap;
      `deploy/.env` `WA_BROWSER=android`, `WA_DEVICE_NAME` unset (default
      `ppipac`); PIDs server 136163:18090, WA 136172:18091, chat 136178:18101,
      meta 136182:18102, snapchat 136186:18103, web 136189:18092, clip-pal
      136204; health 200/logs clean; public health 200, manifest 204 (until OTA
      update), latest 0.9.4/64, `/dl` 47,299,470 B; vault locked post-restart →
      unlock PIN; DM queued/push; `origin/beta` = `5f138815`). OTA 0.9.4
      republished `c8552e46-9530-5198-aa16-e232669f1d82`, createdAt
      `2026-12-30T12:32:23.256Z`, bundle 12,099,322 B sha b64url
      `tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, 42 assets; prior
      `b0fca453…`/`e2b32709…`; backup
      `/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`; markers
      `message.queued`, poll symbols, `decideRestoreFailure`,
      `offline.unlockLocal`, `Reconnecting…`, `hasSenderIdentity`,
      `backup.server`, `offline.outboxSendNow`; APK/latest unchanged 0.9.4/64
      sha `86a43321…`; old manifests 200. Desktop 0.2.5 released `5f138815`
      (0.2.4 `ea1d12a7` superseded), tag `desktop-v0.2.5`, 14 assets (5
      archives + 2 debs + sha), workflow 52750417672 success attempt 2
      (macos-arm64 rerun), linux/macos sha verified, `--help` 0.2.5; host
      offline self-update pending.
    - **WA pairing crash fix + reconnecting + device name (`9253b1a4`,
      `1f76f666`, `1defb6ce`):** crash since 06:03 deploy from
      `socketLogger()` wrapper missing pino `.level` → Baileys WASM Noise
      `Cannot read properties of undefined (reading 'length')`; wrapper/child
      forwards `.level` (fallback `info`), `LoggerLike` level, regression/WASM
      signature tests. Explicit phone pairing/QR restart sends `replace:true`;
      bridge wipes old registered creds only on explicit action and issues
      fresh code/QR; direct pair without replace returns 400 `already linked`;
      automatic reconnect never wipes creds. Bridge `reconnecting` state for
      transient auto-reconnect/start of registered accounts; `pairing` only
      unregistered; `disconnected` only explicit stop/logout; terminal
      401/device_removed/logged_out → error with code + wipe; socket identity
      guard; connection events carry `updated_at` + monotonic `sequence`,
      dispatcher coalesces stale connection retries. Server adds `reconnecting`
      (models/contracts/DB) + `last_error_code`/`sequence`, monotonic guard
      drops stale events, transient disconnected→reconnecting then disconnected
      after grace `WHATSAPP_DISCONNECT_GRACE_MS` default 15000 ms, terminal
      immediate; `start` idempotent/live-aware, `stop` protects live
      connected/reconnecting, `resume` uses live bridge or stored
      connected/reconnecting respecting `logged_out`. Clients mobile/web/desktop
      (`1f76f666`) subtle "Reconnecting…" state (not alarm/link-device;
      sends/composer/outbox usable), monotonic timestamp/sequence filter
      (camelCase aliases, sequence tie-break, missing timestamp compat), pairing
      copy `pairing.fail.networkBody` en/cs retry guidance, 4 new keys × 19
      locales. WA linked device name `1defb6ce`: Baileys `browser[0]`→
      DeviceProps.os / `browser[1]="Android"`; WhatsApp label `Android (<os>)`;
      Android tuple `[deviceName,"Android",androidVersion]`, Chrome/Ubuntu
      iteration preserved (`companion_platform_id=1`, view-once classification
      intact); env `WA_DEVICE_NAME` default `ppipac` (1–32 chars
      `[A-Za-z0-9 ._-]`, invalid fails android startup; `WA_BROWSER=web`
      unchanged); existing pair retains old label until fresh re-pair.
    - **Poll redesign `90fd4cd7`:** Beeper-like clear card
      (`components/poll-card.tsx`/`lib/poll-text.ts`): bold title/subtitle,
      larger option rows, selected-row highlight, bare counts, voter avatar
      stack (up to 3 `SenderAvatar` distinct + bold count, initials fallback,
      directory prop supported but not wired from message-row), compact footer
      `N votes ›`/`N votes · partial ›` opening votes sheet; **square checkbox
      for multiple choice (`poll.multiple`), round radio for single choice**;
      option logic/API unchanged; reused existing `poll.*` keys; +5 tests;
      web/desktop poll UI untouched (gap).
    - **Send queue/outbox outage fixes (`12e26b99` mobile, `bb420e0c` server,
      `e2b6451f` web+desktop):** mobile persists all sends (composer text/media/
      voice/polls/thread replies/failed-row retry) to outbox first and resolves
      after local storage only; optimistic bubbles instant; network send/retry
      background runner; composer clears/unlocks immediately; send button arrow
      after local persist (no stuck spinner); 201 `pending` rows treated as
      uncertain (kept queued, same `client_id` retried with backoff, reconciled
      on sent/WS/sync); `unconfirmed`/retryable failed server rows auto-requeue
      from wire/sync/realtime/cache refresh/boot; status-0 `aborted` retryable;
      5xx/network/timeout flip offline transiently; queued bubbles clock +
      "Queued — will send when online", retry subtle "Retrying…", legacy
      unconfirmed copy avoided; new keys `message.queued`,
      `message.sendError.pending` × 19 locales; linked-caption auto-requeue
      skipped (manual caption retry enqueues via media `client_id`). Server
      `bb420e0c`: per-`(chat_id, client_id)` single-flight gate across lookup/
      claim/dispatch; pending/no-remote rows reclaimed atomically via
      `claim_pending_retry` (`updated_at` CAS) + redispatched same `client_id`;
      failed/no-remote via `claim_failed_retry` clears `send_error`; derived
      `dispatch_uncertain: true` on `Message` (contracts/openapi) for outgoing
      non-SMS/non-local no-bridge-id `pending` or failed `unconfirmed`;
      concurrent retries share result; SMS excluded. Web: 201 pending without
      remote_id stays queued/retrying same `client_id`, unconfirmed/retryable
      failed auto-requeue on load/sync/WS/visible/retry, abort/fetch/5xx
      retryable, subtle queued copy + 19-locale `unconfirmed` string,
      non-blocking send. Desktop: pending no remote auto-retryable,
      unconfirmed/retryable failed requeued sync/cache/WS/load/focus, abort/5xx
      retryable, queues immediately via outbox worker, subtle copy.
    - **Auto-offline startup + offline unlock `03710787`:** `decideRestoreFailure`
      auto-continues stored plain/encrypted sessions on network failure/5xx/
      timeout; gate only no session/401 rejection/missing encrypted vault;
      startup pre-check `expo-network` (≤1 s) skips `/auth/session` when
      offline; restore deadline 10 s→6 s; timeout/failure marks connectivity
      offline → cached app (encrypted without device key → offline unlock
      screen); offline unlock allowed for password/vault PIN/quick PIN/
      biometrics locally (removed offline guards/`offline.unlock` refusal in
      unlock.tsx), auth skips doomed `/auth/unlock`, keeps
      `serverCheckPending`, auto-confirms on reconnect; offline banner inbox/
      chat with queued-send copy; new `offline.unlockLocal` en+cs/others
      fallback, `offline.unlock` kept for sign-in failure; accounts screen
      lacks OfflineBanner (gap).
    - **IG group sender avatars/emoji names `29d714ef`/`c9f7de2b`/`b1e4875d`:**
      server accepts emoji display names and backfills Instagram sender names;
      bridge-meta robust group sender fallback; mobile shows Instagram group
      sender avatars and emoji names.
    - **Power outage incident:** machine rebooted ~11:36 CET;
      `ppipac-stack.service` did not auto-start (unit disabled) → app "Server
      unreachable"; started manually 12:46, public health 200, **enabled user
      unit** (`~/.config/systemd/user/default.target.wants/ppipac-stack.service`,
      linger yes) so future reboots auto-start.
    - **Tests:** mobile **238 files / 3130 tests**, server **855 / 1 ignored**,
      whatsapp-bridge **378**, bridge-meta **344**, bridge-chat **214**,
      snapchat-bridge **140**, web **50 files / 600 tests** + build, desktop
      core **159** (+21 `api_mock`, +6 `update_fixture`) / app **44** / ffi 22.
    - **Open validation/gaps:** unlock PIN (see item 7); web/desktop poll UI
      gap; accounts screen OfflineBanner not mounted; poll `directory` prop not
      wired; desktop host offline; Laravel websites project awaiting
      DNS/Vercel/Cloudflare switch; real Google OAuth restore/offload; 5,501
      old empty-sender rows; flaky tests; Snapchat real account; live WA pin;
      mail 550.

### Skipped platforms recorded (same-batch rule)

- Notification inline reply, custom in-app camera (including Android/iOS lens
  chips and ultra-wide), SMS gateway pairing/import, experimental feed /
  TikTok chats / Reels pager / Instagram Stories, chat photo auto-download +
  progress, Reels preload, **experimental settings section**, **device
  address-book contacts**, **OS push / inline reply / avatars**, **quick
  unlock / biometrics / SecureStore**, **alternate app icon / haptics /
  pinch**, **OTA/APK self-update**, **share intent / gallery picker**,
  **IG/Snapchat/Slack/Discord WebView capture**, and **GIF comments UI** are
  mobile-only by design (native/phone surfaces); web push notification actions
  are n/a (no OS action surface). Notification avatar bitmaps/cache/shortcut
  icons are Android-specific; server composite group avatars and media
  thumbnail variants are shared. Rationale is in
  [docs/CLIENT-PARITY.md](docs/CLIENT-PARITY.md) §2. Server APIs for SMS and
  feed actions are shared so web/desktop can adopt them later. **Explicit user
  OK is still pending for these skips** under the strict same-batch rule
  (`40428852`); record OK before treating them as accepted skips.
- Reaction/like animation polish is mobile-only visual polish, not chat
  semantics.
- Reaction details on chip long-press shipped mobile-first (`0bba3e2`); web
  and desktop count-only reaction chips are a functional gap tracked in
  CLIENT-PARITY §3, not a deliberate skip.
- Desktop Google Drive backup settings UI is skipped in 0.2.0/0.2.1 (YORD
  restore scope; server endpoints shared) — tracked in CLIENT-PARITY §3.
- `docs/M3-DESIGN.md` is retained only as the M3 specification if M3 is ever
  revisited; current clients use restored YORD appearance.
- **Mandatory parity rule (2026-12-30):** a mobile-originated change cannot be
  marked skipped "where sensible" — desktop and web parity is required in the
  same batch. Only a platform that genuinely cannot support the change may be
  skipped, with gap + concrete reason recorded in `TODO.md` and
  `docs/CLIENT-PARITY.md` and explicit user acknowledgment. Do not mark a
  batch done without updating TODO.md, DONE.md and docs/CLIENT-PARITY.md
  together.

## Deployment notes

- **Current deployment (2026-12-31 02:58:48 CET):** stack MainPID 966454;
  server 966461:18090, WA 966469:18091, chat 966474:18101, meta 966477:18102,
  snap 966484:18103, web 966494:18092 BUILD_ID `5e3VNuDHYzo_434RWFB8B`,
  clip-pal 966498; health 200; vault locked post-restart → PIN unlock; DM sent
  (queued+push). Only web was rebuilt (backup
  `/tmp/opencode/ppipac-deploy-20261231-025658`, `latest` symlink 349M);
  server/bridges unchanged from `82adaba2`. `app.ppipac.solta.tech` still
  NXDOMAIN (Jáchym DNS/tunnel blocker); new web verified via Caddy `:18099`
  Host. `ppipac.solta.tech/` now serves the Laravel showcase (legacy
  `/api/*`, `/ws`, `/downloads/*`, `/dl`, `/i*` preserved).
- **Current mobile:** 0.9.5 / versionCode 65 / runtimeVersion 0.9.4 (`9fff73c0`,
  release `mobile-v0.9.5-beta`, APK 47,330,226 B sha256
  `086651e4…`, debug cert `fac61745…`, arm64-v8a); local+public `latest.json`
  and cache-busted APK serve 0.9.5/65, bare `/dl` Cloudflare edge HIT old 0.9.4
  until TTL; current OTA runtime 0.9.4 `927a8b55-267b-526e-a0ee-0dfa9098a6e5`
  (`2026-12-31T01:57:27.746Z`, 12,107,002 B sha b64url
  `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets; backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal`; rollback APK
  backup `/tmp/opencode/apk-0.9.4-backup-20261231-031026`). Details in
  `docs/DEPLOYMENT.md` §11.
- **Laravel websites:** `/home/jachym/ai_slop/clipspace-laravel` `9c83bc4`
  (49 tests/527 assertions), containers `clipspace-laravel-web-1`:8001 and
  `clipspace-laravel-web-ppipac-1`:8002, Caddy `/home/jachym/web/Caddyfile`
  backed up (`Caddyfile.bak-20261230-223038`, `/tmp/opencode/…`, `ask.py`
  allowlist). Live `clipspace.solta.tech` (/, /team, /about, /articles,
  /login, /admin) and `ppipac.solta.tech` showcase + legacy routes. Blockers:
  `app.ppipac.solta.tech` NXDOMAIN (Cloudflare DNS/tunnel ingress + AAAA
  alternative `2a00:1028:8392:3156:ba85:84ff:fea0:afd5`); djt-group still on
  old Vercel (`clipspace.djt-group.com`) / dead CNAME (`ppipac.djt-group.com`);
  DM/ask `laravel-dns-blockers-20261230` (agent-notify ok; phone/mail failed).
- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`; experimental opt-in Snapchat
  bridge `18103` — all six active as of 2026-12-26 ~01:32 CET.
- Downloads: `/home/jachym/web/site/downloads`; API serves the same folder at
  `/downloads/*` (`DOWNLOAD_DIR`), `/dl` redirects to
  `/downloads/ppipac-mobile-latest.apk`. Mobile release 0.9.3 (commit
  `320d4ca`, versionCode 63, runtime 0.9.3) published: public `latest.json` +
  `/dl` serve 0.9.3 / 63 (`required: false`, APK 46,399,658 B, SHA-256
  `087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`), GitHub
  release `mobile-v0.9.3-beta` (superseded by 0.9.4, then 0.9.5). Historical
  0.9.4 / 64 / runtime 0.9.4: commit `63238ca9` (app.json `652f9cb1`), tag
  `mobile-v0.9.4-beta`, APK `ppipac-mobile-0.9.4-beta.apk` 47,299,470 B,
  SHA-256
  `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`,
  arm64-v8a debug cert `fac61745…`; public `latest.json` + `/dl` served 0.9.4 /
  64. Historical OTA runtime 0.9.4 `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03`
  (superseded by `927a8b55…`; 42 assets, bundle 12,070,017 B,
  sha256-b64url `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`, createdAt
  2026-12-30T04:44:01.262Z; notifications/replies/quotes/photo progress/Reels
  preload/GIF comments/Wookie aliases/Google-only backup gate/Drive
  restore+offload; backups
  `/tmp/opencode/ota-0.9.4-interrupted-20261230-053742`,
  `latest.json.bak-20261230-054602-pre-0.9.4`; old 0.9.3/0.9.2/0.9.1
  manifests 200). Previous OTA runtime 0.9.3
  `b130cff3-60fe-583f-ad27-7c13000cd609` (42 assets, bundle 11,432,809 B,
  sha256-b64url `0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`, createdAt
  2026-12-28T02:45:34.623Z; share/download + view-once stub + photo
  lag/thumbnails + search folding + link preview/IDN + contact names/backfill
  + offline mode/avatars/update fallback retained: contains `genericViewOnce`/
  `isUnavailableViewOnceStub`, `thumbnailWidthFor`/`shouldUpgradeThumbnail`,
  `resolveDownloadFileName`, `validDisplayName`/`buildContactDirectory`,
  `foldSearchText`, `LinkPreview`/`extractUrls`, flying heart/pin/outbox
  markers; no APK/`latest.json` change; `latest.json` sha prefix `8b99d15f…`;
  old OTA backup `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`;
  supersedes `dddf7521-6a53-5b4a-ae24-582d510c4460`,
  `95d7355e-3f04-57bb-a465-6435dc0cdd7c` pin/action sheet,
  `5d509f61-c67f-536d-a7f9-150d3a0ef43a` heart/camera and
  `90091c39-3e1e-588c-a3ac-3a0edcbbe917` Snapchat UI and
  `a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`), runtime 0.9.2
  `8dfcb3a7-222f-58c8-a5f9-65de2a32402e`
  (created 2026-12-24T17:49:22Z), runtime 0.9.1
  `6bce6741-cac2-5443-a762-b8ca1162c09f`, runtime 0.9.0
  `ab1e32bb-f601-5941-a947-87810d191219`; 0.8.0 OTA
  `40d08070-6970-5840-a486-883b2ee42619` untouched. 0.9.0–0.9.2 APKs
  (`81fb6fd`/`d21bf11`/`86b00eb`) remain published but superseded (0.9.2
  camera-open crash fixed in 0.9.3 `320d4ca`/`63d9d62`; 0.9.3 APK had no JS
  changes vs 0.9.2 and runtime was bumped per convention; JS-only Snapchat UI,
  action/reaction, heart-clipping, camera black-preview, offline mode, avatar,
  update-fallback and UI/UX fixes shipped via the 0.9.3 OTA republishes). Caddy
  `/downloads/*`
  sends no-store for `latest.json`, no-cache for OTA manifests (APK ~4 h
  cache). Devices on 0.9.2/62 or older need manual APK 63 install (Play
  Protect bypass for SMS permissions) then Wi-Fi OTA. Latest full stack
  deployed 2026-12-30 13:28 CET (backup
  `/tmp/opencode/ppipac-deploy-20261230-132825`, `latest` symlink): server
  18090 PID 136163 (`dispatch_uncertain`/reclaim), WA 18091 PID 136172
  (`WA_DEVICE_NAME`/`Android (ppipac)` tuple), chat 18101 PID 136178, meta
  18102 PID 136182, snapchat 18103 PID 136186, web 18092 PID 136189 (BUILD_ID
  `M9uuBRtdQN5gb-JsTAPp52`), clip-pal 136204; `deploy/.env` `WA_BROWSER=android`,
  `WA_DEVICE_NAME` unset (default `ppipac`); health 200/logs clean; public
  health 200, manifest 204 (until OTA update), latest 0.9.4/64, `/dl`
  47,299,470 B; vault locked post-restart → unlock PIN; DM queued/push;
  `origin/beta` = `5f138815`. Power outage ~11:36 CET: `ppipac-stack.service`
  was disabled and did not auto-start; started manually 12:46, **enabled user
  unit + linger** so reboots auto-start. Earlier 2026-12-30 06:03 CET deploy
  (backup
  `/tmp/opencode/ppipac-deploy-20261230-055530`, STATE.txt; prev 20261229
  backup removed): server 18090 PID 608211 (sha `f7d8e57e…`:
  backup/server/`server_backup_pending`/`gif_url`/backup/drive), WA 18091 PID
  608215, chat 18101 PID 608225, meta 18102 PID 608228, snapchat 18103 PID
  608231, web 18092 PID 608234 (BUILD_ID `gPAanGAJmMPIFl_mgdIVY`,
  `server-backup`/`Export data`), clip-pal 608243; bridge-meta `gif_url`, WA
  `quotedSnapshot`/`namePriority`/`resyncAppState`; all health 200, logs
  clean, clip-pal-agent coder on allowlist, Caddy unchanged; public health
  200, manifest 0.9.4 id `e2b32709…`, latest 0.9.4/64, `/dl` 47,299,470 B
  sha; backup routes 401 unauth; legacy `.bak` `jachymsolta` 2 files pending
  unlock; vault locked; DM sent (`deploy-63238ca9`); independent deploy
  verification all 8 groups PASS. Earlier 2026-12-30 Drive branch deploys
  include Drive file backup part A + Instagram feed fixes (18:55 CET at
  `127e9c88`, mobile OTA 0.9.3 `182f39ff-2dd3-55e5-a0f7-6c1db9aae1d0`).
  Earlier 2026-12-28 03:47 CET deploy (backup
  `/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; old backups cleaned,
  `/tmp` 549M free): `origin/beta` = `bb14ad8`; stack MainPID 2712680, server
  18090 PID 2712689, WA 18091 PID 2712698, web 18092 PID 2712716 (BUILD_ID
  `rO49OZW…`, NFD fold + `\p{L}` links + YORD), chat 18101 PID 2712704, meta
  18102 PID 2712707, snapchat 18103 PID 2712713; all health 200, logs clean,
  Caddy unchanged; public HTTPS health 200, `latest.json` 0.9.3/63 unchanged
  (APK sha `087ff2df…`), DM sent; vault locked → unlock PIN (contact backfill
  migration + WA reconnect happen on unlock; Android WA pairing intact,
  watchdog `whatsapp-disconnected` muted). Earlier 2026-12-28 00:01 CET deploy
  (backup
  `/tmp/opencode/ppipac-deploy-20261228-000148`, old 2026-12-24 backups
  cleaned; stack restart ~00:01/00:07): server 18090 PID 2412043, WA 18091 PID
  2412049, chat 18101 PID 2412054, Meta 18102 PID 2412057, Snapchat 18103 PID
  2412064, web 18092 PID 2412067 (BUILD_ID `Gn7e4SJy06sKL4NU3Fswg`, YORD +
  `outbox`/`Send now`/`Paused`), clip-pal 2412080; server binary contains
  sender avatar prewarm/stale refresh strings; meta+chat dists idempotency;
  all six ports health 200, logs clean, Caddy unchanged, public HTTPS health
  200, `latest.json` 0.9.3/63 unchanged (APK sha `087ff2df…`), Snapchat bridge
  healthy; independent verification PASS; vault locked post-restart (user PIN
  unlock pending); WA unlinked 2026-12-28 00:10 CET for fresh Android-companion
  re-pair (backup `/tmp/opencode/ppipac-unlink-backup-20261228-001052/`,
  watchdog wa=disconnected). Note `/tmp` tmpfs hit 100% during a test run
  (used `/var/tmp`); `/tmp/opencode` uses ~7.3 GB. User DB files are not
  SQLCipher at file level (field-level app encryption); only
  `open_messages_pool` runs migrations on unlock. Earlier 2026-12-26 22:57 CET
  deploy (backup `/tmp/opencode/ppipac-deploy-20261226-225136`, built from
  `1c61ad4`) applied pin columns for `clippal` + `jachymsolta` (38 cols),
  `ockotajny` migrates on unlock. Earlier 2026-12-26 ~01:32 CET deploy (backup
  `/tmp/opencode/ppipac-deploy-20261226-013238/`): server `2ff6614`, contracts,
  WhatsApp bridge (`WA_BROWSER=android` config option), Meta/chat bridges, new
  `services/snapchat-bridge`, web YORD + Snapchat source, clip pal agent;
  Playwright 1.66.1 chromium-headless-shell rev 1260 installed at
  `.run/playwright-browsers` (gitignored) with `PLAYWRIGHT_BROWSERS_PATH`;
  `deploy/.env` (0600) gained `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_URL`,
  `WA_BROWSER=android`, `PLAYWRIGHT_BROWSERS_PATH`; all six listeners health
  200; Snapchat log clean/listening; no Snapchat account exists yet; rollback
  notes in backup dir. Independent verification caveat: root
  `node_modules/playwright` 1.65.2 vs bridge-local 1.66.1 (bridge-local
  correct). `GOOGLE_CLIENT_ID/SECRET` missing (Drive UI
  `drive_not_configured`). Previous 2026-12-24 23:23 CET deploy backup
  `/tmp/opencode/ppipac-deploy-20261224-231840/` remains; its hotfix units
  stayed stopped and port 18094 closed.
- Desktop releases: current version **0.2.7** (`94f35351`, tag
  `desktop-v0.2.7`, CI run 52882618016 success 5 platforms, 14 assets; notes
  auto-update parity, bounded placeholder, poll/composer Beeper + sender
  avatars/IG identity/muted privacy, offline unlock/encrypted cache + backup
  gate) and **0.2.6** (`bb3f59d8`, tag, 14 assets, CI run 52832249337 success
  after macos-arm64 rerun; lean-send parity). Host `jachym-desktop` offline
  pending 0.2.7 `ppipac-desktop --self-update`. Historical 0.2.5 (`5f138815`, `chore(desktop): 0.2.5`,
  annotated tag `desktop-v0.2.5`, GitHub release 14 assets: 5 archives + 2
  debs + `.sha256`, workflow 52750417672 success attempt 2 (macos-arm64
  rerun), linux/macos sha verified, `--help` 0.2.5; notes outbox uncertain/
  unconfirmed auto-retry parity). Host `jachym-desktop` offline pending 0.2.5
  self-update: run `ppipac-desktop --self-update` when online. 0.2.4
  (`ea1d12a7`) superseded. 0.2.3 (`a7815b4`, `chore(desktop): 0.2.3`,
  annotated tag `desktop-v0.2.3`, GitHub release 10 assets: 5 platforms +
  `.sha256` sidecars; workflow run 52185162147 success; linux binary `--help`
  reports 0.2.3; notes offline queued auto-send parity + FIFO + paused auth/
  locked + classifier). Host `jachym-desktop` offline pending 0.2.3
  self-update: run `ppipac-desktop --self-update` when online. 0.2.2
  (`6fa861b`, tag `desktop-v0.2.2`, Pin to chat parity + stale guard +
  Snapchat source; workflow run `52014189826` success attempt 4, linux binary
  sha `3d033c3b…`) superseded. 0.2.1 (`ded8d68`, tag `desktop-v0.2.1`, published
  2026-12-24T12:37:48Z, YORD restored) superseded. 0.2.0 (`f12f9df`, tag
  `desktop-v0.2.0`, published 2026-12-24T01:40:53Z) was the M3 release; 0.1.4
  was `71a0032`.
  Install once with `curl -fsSL https://ppipac.solta.tech/i | sh` (macOS +
  Linux) or `irm https://ppipac.solta.tech/i.ps1 | iex` (Windows PowerShell);
  the app updates itself from GitHub when its binary lives in a writable
  directory. Not in `/downloads`; workflow refuses to publish when
  `apps/desktop/Cargo.toml` does not match the pushed tag.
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
  `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_PORT=18103`,
  `PLAYWRIGHT_BROWSERS_PATH=.run/playwright-browsers`; WhatsApp Android
  companion env: `WA_BROWSER=android` (alias `WA_PAIRED_AS`),
  `WA_ANDROID_VERSION=13`.
- Health watchdog (`0b36efc`): `scripts/ppipac-watchdog.mjs` +
  `deploy/systemd/ppipac-watchdog.{service,timer}` every 30 s; alerts via
  ntfy + mail + ppipac inbox DM with 6 h dedup and recovery; mail currently
  fails (`550 API key not authorized for bot.solta.tech`); `whatsapp-disconnected`
  alert/recovery muted by default (`06abc70`, opt-in
  `PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED=1`), other alerts remain;
  details in `docs/DEPLOYMENT.md` §9.
- Daily social-platforms update automation (ops): OpenCode automation
  `aut_2b9d9ba6b001LVhjMd3802ysUq` "Daily social platforms update check
  (orchestrator)" cron `0 5 * * *` Europe/Prague → orchestrator session
  `ses_d4626465effeTAy5cw6wOaJhJL`; checks WhatsApp/Baileys,
  Instagram/Messenger private API, Snapchat (Cloakchat/snapcap-native),
  bridge-chat adapters and security advisories; posts per-platform report +
  max one inbox DM if actionable, silent on quiet days. Details in
  `docs/DEPLOYMENT.md`.
- Kotlin native Android port (parallel, ongoing): separate worktree
  `/home/jachym/ai_slop/ppipac-kotlin` branch `kotlin`; docs
  `docs/KOTLIN-PORT.md`, `docs/PORT-WORKER-PROMPT.md` and
  `apps/android/port-status.json` live in that worktree (not `beta`); `beta` /
  Expo React Native remains the shipping client. Current slices/rows and
  remaining worker queue are tracked there.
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
