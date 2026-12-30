# Client parity matrix — mobile · web · desktop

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
| Per-chat notification levels (`all` / `mentions` / `none`) | **Yes** | **Yes** | **Yes** | Yes | Server model, expiry, rules propagation and mention gating in `fc4384e`, `af372d7`; bridges in `8f875bf`, `42f4963`, `404905f`. Mobile `a28d4d6`, `ecdfd68`, `b2bc51a`. Web picker/API/hints/sound gating/indicators (`7570c3c`, `c131c43`); desktop picker/PATCH/legacy `muted`/hints/chime gating/`snoozed_until`/indicators (`bf5c65b`, `e802068`). |
| Server-side notification gating / rules / mute expiry | **Server** | **Server** | **Server** | n/a | Push/in-app suppression honours `notification_level`, mention-all and mute expiry; all clients read the same chat fields. |
| Unified **New chat** / directory search (`/directory/search`, `/chats/direct/start`) | **Yes** | **Yes** | **Yes** | Yes | Server `f1f66a5`, `cfd0d19`; bridges for WhatsApp/meta/chat across WhatsApp, Telegram, Discord, Slack, Matrix, Instagram (`1dae74e`, `ccf322b`, `73a9fc4`, `4f5165b`, `a42b5b5`, `8d496ab`). Mobile search across sources + SMS row/device contacts + ppipac fallback (`97906c2`, `59c34cd`, `2e11448`, `6ef6389`); web unified directory/start, SMS and ppipac (`7570c3c`, `c131c43`); desktop directory/start, `thread_id`, strict E.164 and error copy (`bf5c65b`, `e802068`). 2026-12-28 search hardening: inbox no longer matches account `display_name`/source labels (IG account name matched every IG chat), global search abort/generation invalidation on query change/clear/unmount, NFD + special diacritic folding mobile/web/server `query_rank` + IG test (`36ab26c`, `0957ec7`), directory drops non-matching bridge results (`6cf72ca6`, `0957ec7`); desktop folding still a gap. |
| `@all` in WhatsApp groups | **Yes** | **Yes** | **Yes** | Yes | Server/bridge/contracts `592c441`, `a80629a`; mobile virtualized mention list + `@all` row (`7281ce1`, `36feb4d`, `6b4ca14`). Web mentions picker/`@all` + global mentions-mode gating (`7570c3c`, `c131c43`); desktop mentions picker/`@all`, self-mention parity and word-boundary rules (`bf5c65b`, `e802068`). |
| Poll voters, including anonymous polls | **Yes** | **Yes** | **Yes** | Yes | Server/bridge keeps/names voters (`0f52715`, `a80629a`); mobile `3f951aa`, `36feb4d`; web `poll-card.tsx`/`polls.ts` + tests; desktop `Poll::voter_names_for_option` + view labels. 2026-12-30 mobile poll redesign `90fd4cd7` (Beeper-like clear card, bold title/subtitle, larger option rows, selected-row highlight, bare counts, voter avatar stack up to 3 distinct + bold count with initials fallback, footer `N votes ›`/`N votes · partial ›` opening votes sheet; **square checkbox for multiple choice, round radio for single choice**); option logic/API unchanged, reused `poll.*` keys, +5 tests; `directory` prop supported but not wired from message-row; web/desktop poll UI untouched (poll card redesign not ported — mandatory parity gap §3). |
| Instagram DM polls (read/vote; create unsupported) | **Yes** | **Yes** | **Yes** | Yes | Bridge ingest/vote + numeric expiry `3698be0`, `d80e116`, `6d02941`; mobile capability gating (`8150098`, `3bcf040`). Web poll capability gating + Instagram native voting (`7570c3c`, `c131c43`); desktop poll gating/IG voting (`bf5c65b`, `e802068`). |
| Custom emoji reaction palette | **Yes** | **Yes** | **Yes** | Yes | Mobile editor/store/apply (`1d0c4f9`, `aebc680`, `4a6f63d`); server pref validate `8ea9f9f`. Web palette + quick emojis + settings editor (`7570c3c`, `fcaf88e`); desktop palette + settings editor + `/react` route fix (`bf5c65b`, `e802068`); preference key registry `0c08a9b`. |
| WhatsApp LID merge, alias registration and deleted-chat sync hardening | **Server** | **Server** | **Server** | n/a | `5071120`, `0924b50`, `1867481`, `254d3bf`; also WhatsApp bridge no longer treats LID digits as phone numbers. LID-only DM send fallback remains a documented limit. |
| Send latch, idempotent `client_id`, failed-send retry/delete tombstones | **Yes** | **Yes** | **Yes** | Yes | Server idempotent `client_id` existed; mobile hardened duplicate sends, status/retry, saved-row merges and delete tombstones (`557bf2f`, `0deda98`, `a0e5c88`, `582d88f`), then retry latch, in-place retry, dedupe by `client_id`/`remote_id`/`media_group`, unconfirmed copy and focus-original UX (`1412923`, `7e06388`, `87521f7`). Server/bridge fixes (`4b34026`, `8392c7a`: ACK 120 s, no-remote-id expiry `unconfirmed`, retry refuses `remote_id`, media timeout 60 s, `client_id` echo merge, WA client_id dedupe/echo tagging) are shared. Web `client_id` latch, retry/delete, `send_error`, reconcile, `deleted_chat_ids`/WS (`7570c3c`, `c131c43`); desktop `client_id`/latch/reconcile, Retry/Delete, `send_error`, `deleted_chat_ids`/`chat.deleted` cleanup + canonical follow (`bf5c65b`, `e802068`). Mobile `ce7e15c` maps session-inactive errors to a safe reconnect message. 2026-12-27: optional `client_id` ≤200 codepoints now deduplicated across bridge-meta (`78bac86`/`9b7dd8e`: stable IG token `10^15 + (first8BytesBE(sha256(client_id)) & (2^63-1)) mod (2^63-10^15)` for `client_context`/`mutation_token`/`offline_threading_id`, per-account `SendIdempotency` `JSON([remote_id, client_id])` TTL 10 min / 2000, in-flight coalesce, rejections not cached; tests 291) and bridge-chat (`58ab64d`/`51a53a0`: `client_id` + `SendIdempotency` in `AccountManager.send`; tests 214); server (`f94a720`) serializes `client_id` for API send/forwards/poll/caption split/rule engine/scheduler (server 696/1 ignored). Deployed live 2026-12-28 00:01 CET. Gaps: bridge-meta's session layer uses the stable token for reactions/votes, but server `ReactInput`/`VoteInput` + `ReactRequest`/`VoteRequest` don't carry `client_id` to the bridge; scheduled/poll creation use `client_id: None`; same `client_id` across chats shares IG token; IG provider-side dedupe unverified live; maps per bridge process. |
| Queue-first sending / uncertain + unconfirmed auto-retry | **Yes** | **Yes** | **Yes** | Yes | 2026-12-30 `12e26b99` mobile, `bb420e0c` server, `e2b6451f` web+desktop: mobile persists all sends (composer text/media/voice/polls/thread replies/failed-row retry) to outbox first and resolves after local storage only; optimistic bubbles instant, network send/retry in background runner, composer clears/unlocks immediately, send button arrow after local persist (no stuck spinner); 201 `pending` rows treated as uncertain (kept queued, same `client_id` retried with backoff, reconciled on sent/WS/sync); `unconfirmed`/retryable failed server rows auto-requeue from wire/sync/realtime/cache refresh/boot; status-0 `aborted` retryable; 5xx/network/timeout flip offline transiently; queued bubbles clock + "Queued — will send when online", retry subtle "Retrying…", legacy unconfirmed copy avoided; keys `message.queued`/`message.sendError.pending` ×19 locales; linked-caption auto-requeue skipped (manual caption retry enqueues via media `client_id`); mobile 238/3118. Server `bb420e0c`: per-`(chat_id, client_id)` single-flight gate across lookup/claim/dispatch; pending/no-remote reclaimed atomically via `claim_pending_retry` (`updated_at` CAS) + redispatched same `client_id`; failed/no-remote via `claim_failed_retry` clears `send_error`; derived `dispatch_uncertain: true` on `Message` (contracts/openapi) for outgoing non-SMS/non-local no-bridge-id `pending` or failed `unconfirmed`; concurrent retries share result; SMS excluded; server 855/1 ignored. Web `e2b6451f`: 201 pending without remote_id stays queued/retrying same `client_id`, unconfirmed/retryable failed auto-requeue on load/sync/WS/visible/retry, abort/fetch/5xx retryable, subtle queued copy + 19-locale `unconfirmed` string, non-blocking send; web 50 files/600 + build. Desktop: pending no remote auto-retryable, unconfirmed/retryable failed requeued sync/cache/WS/load/focus, abort/5xx retryable, queues immediately via outbox worker, subtle copy; core 159 (+21, +6)/app 44/ffi 22. |
| Offline startup + local offline unlock | **Yes** | **No** | **No** | Mobile | `03710787`: `decideRestoreFailure` auto-continues stored plain/encrypted sessions on network failure/5xx/timeout; gate only no session/401 rejection/missing encrypted vault; startup pre-check `expo-network` (≤1 s) skips `/auth/session` when offline; restore deadline 10 s→6 s; timeout/failure marks connectivity offline → cached app (encrypted without device key → offline unlock screen); offline unlock allowed for password/vault PIN/quick PIN/biometrics locally (removed offline guards/`offline.unlock` refusal in `unlock.tsx`), auth skips doomed `/auth/unlock`, keeps `serverCheckPending`, auto-confirms on reconnect; offline banner inbox/chat with queued-send copy; new `offline.unlockLocal` en+cs/others fallback, `offline.unlock` kept for sign-in failure; accounts screen lacks OfflineBanner (gap); mobile 238/3130. |
| WhatsApp connection state `reconnecting` + pairing replace + device name | **Server** | **Server** | **Server** | Yes | `9253b1a4`/`1f76f666`/`1defb6ce`: WA pairing crash fix (pino `.level`/WASM Noise), explicit pairing/QR restart `replace:true` wipes old registered creds and issues fresh code, direct pair without replace 400 `already linked`, automatic reconnect never wipes; bridge `reconnecting` for transient auto-reconnect/start, `pairing` only unregistered, `disconnected` only explicit stop/logout, terminal 401/device_removed/logged_out → error + wipe; connection events carry `updated_at` + monotonic `sequence`, server monotonic guard, disconnected→reconnecting grace `WHATSAPP_DISCONNECT_GRACE_MS` 15000 ms; start idempotent/live-aware, stop protects live connected/reconnecting, resume respects `logged_out`; clients mobile/web/desktop subtle "Reconnecting…" (not alarm/link-device; sends/composer/outbox usable), monotonic timestamp/sequence filter (camelCase aliases, tie-break, missing timestamp compat), pairing copy `pairing.fail.networkBody` en/cs, 4 keys ×19 locales. Device name `1defb6ce`: Baileys browser[0]→DeviceProps.os, browser[1]="Android", label `Android (<os>)`; Android tuple `[deviceName,"Android",androidVersion]` preserves Chrome/Ubuntu iteration, `companion_platform_id=1`, view-once classification; env `WA_DEVICE_NAME` default `ppipac` (1–32 `[A-Za-z0-9 ._-]`, invalid fails android startup; web unchanged); existing pair keeps old label until fresh re-pair. Tests at commit mobile 234/3084, web 50/593, desktop core 154/app 43/ffi 22; WA 378. |
| Offline mode (queued send outbox) | **Yes** | **Yes** | **Yes** | Yes | Deployed live 2026-12-28 00:01 CET; OTA 0.9.3 republished `dddf7521-6a53-5b4a-ae24-582d510c4460`; desktop 0.2.3 released; device validation pending. Mobile `211b079`+`7fd7801`+`2748f1e`+`dbd79a7`+`5d7db89`: per-user `ppipac.outbox.v1:<userId>` kv-store (atomic serialized writes, epochs, orphan GC, cleanup on sent/fail/cancel/delete/logout, quota 200 entries/512 MiB); media copied to `document/outbox/<entryId>/` + `prepareUploadAsset`/`uploadAsset` persisted (JPEG convert/resize once, view_once/voice flags preserved, no re-upload on retry, failed media retention); single-flight strict per-chat FIFO (global serialized) runner, upload once storing `media_id`, same `client_id` on retries; triggers connectivity/expo-network/AppState/enqueue/banner/boot-after-hydrate+unlock; backoff 2/5/15/60 s; retryable network/timeout/5xx/`bridge_unavailable`/`not_connected`/`internal_error` vs paused 401/423/201-failed (locked vault pause/resume, waits for unlock/auth-change/manual retry no 2 s loop) vs permanent 4xx/413/`bridge_config` (permanent codes before >=500); store read/write failure rollback/no media wipe, paused 201 resume; `201 status:failed` kept queued via `parseServerSendError`/reconciled, failed-with-remote-id reconciled, failed-bubble retry re-enqueues local asset; composer waits for durable persist; offline attach/capture/record local staging; text/photo/video/voice/file/caption/reply/mentions/view-once/thread; `OfflineBanner` queued/locked counts + Send now; 7 `offline.outbox*` keys × 19 locales; tests 200 files/2668. Limits: no background/headless task, in-flight cancel may still deliver, cold kill before cache flush may hide optimistic row, permanent 4xx bubble after vault-lock cache purge may need refetch. Web `607d715`+`967507e`+`ae50b92`+`d004037`: per-user localStorage outbox + IndexedDB blobs (save failure marks failed + toast, quota failures keep memory copy), strict per-chat FIFO (failed heads block), exponential backoff, network/transient/auth-locked (paused separately, resumes on unlock/sign-in/online/visibility/reconnect/manual; auth unlocked transition resumes)/unknown (max 3 attempts)/permanent classification, optimistic queued rows, 201-failed rows parsed/retried/reconciled/paused/permanent with retry rekeying to server id + replacing same-id row, `replaceOptimistic` failed rows, retry/delete cleanup, banner counts/"Paused · unlock or sign in"/"Send now"; caption-retry remains direct immediate API (limitation); tests 33 files/384. Desktop `170cfd2`+`967507e`+`ae50b92`+`d004037`: core classification/backoff/candidates aligned, queued metadata in SQLite `raw_metadata` (no migration), auto sequential retry with same `client_id`, per-chat FIFO, `send_in_flight` guard, paused auth/locked rows `paused:true` excluded from auto-retry (no 1 s 401 loop) preserved across sync/bootstrap and resumed on unlock/sign-in/sync/reconnect, permanent manual retry, SQLite write failures toast/log, UI Queued Send now/Delete + banner counts; core 145/app 37/ffi 22; limits: attachments upload before compose (offline attach not queued, uploaded `media_ids` retry), linked-caption/poll rows manual retry. 2026-12-29 (not deployed): the mobile banner names the stuck chat and reason, and refused messages no longer block their chat; web queue part is on `claude/feed-fixes`, web reason text open. |
| Slack browser login via WebView session capture | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Workspace → web login, capture `xoxc` + `d` cookie, SSO hosts, manual fallback, 28 keys (`0190fec`, `08d4570`). `a8f287b` adds hideable header/hint notes with floating back/manual-fallback/restore controls, error Notice + Reload, WebView kept mounted, `slack.hideHeader`/`discord.hideHeader` in 19 locales and shared `lib/login-chrome.ts`. Token/cookie live verify pending; web/desktop keep their existing account forms. |
| Discord browser login via WebView token capture | **Yes** | **Mobile-only** | **Mobile-only** | Not now | `discord.com/login`, hCaptcha hosts, localStorage token capture, manual/captcha/bot fallback, 23 keys (`cc4863e`, `3c63c1f`); bridge diagnostics `185395b`. `a8f287b` adds hideable login chrome like Slack/Instagram (floating controls, Reload, WebView mounted). hCaptcha/token storage live verify pending; web/desktop keep their existing forms. |
| Instagram Stories tray + viewer | **Yes** (server proxy + mobile UI) | **No** | **No** | Feed is mobile-only | Server proxy `790609d`, bridge-meta `78a4c0e`; mobile tray in Feed header/Reels button, segmented viewer auto-advance/hold/tap/swipe, local seen, SWR cache, 16 keys (`ea586e1`, `4a584bf`); `9d64038` adds profile pictures (https-only avatars) and horizontal swipe (next/previous, vertical reserved for dismiss); `47c3da8`/`d05ac07` restore reduced-motion and interrupted-swipe reset, keep tray visible during refresh and avoid overwriting persisted tray on empty refresh. Does not call IG seen API (local seen only); web/desktop have no Stories surface yet. |
| View-once unavailable stubs / false view-once labels | **Yes** | **Partial** | **Partial** | Yes | Server/mobile fix `dc11418`; web/desktop keep their existing viewer/reveal paths and inherit the clearer server metadata — device/UI check still open. 2026-12-28: WA view-once video neutral stub `{kind:"system", view_once:true, text:"View-once media", raw_metadata.view_once_unavailable/media_unavailable}` (`73fba544`, `174aca5`), mobile unavailable card renders before SystemNotice (`isUnavailableViewOnceStub`, `a59194a`), quote privacy for live/stub view-once `{conversation:"View-once media"}` (no inner media/caption), server accepts `video/3gpp`/`video/3g2` as video, opened view-once export freeze `reveal=1` + kept label only when `keep_view_once` (`a59194a`). Live WA Android companion view-once photos verified; video validation pending (fallback "open on phone" if unavailable). |
| WhatsApp incoming view-once delivery (Android companion option) | **Server** | **Server** | **Server** | n/a | Bridge `1de2d66` + `9e1f5a8`: web companion keeps emitting honest "View-once photo" placeholders (`<unavailable type="view_once">` / `view_once_unavailable_fanout`) because WhatsApp withholds view-once media from web-class linked devices since Nov 2026 (Baileys #2930, whatsmeow #1362). Opt-in `WA_BROWSER=android` (alias `WA_PAIRED_AS`; `WA_ANDROID_VERSION=13` validated only for android) announces an experimental Android companion (PR #2201) with Chrome companion id 1; requires unlink + fresh pairing (phone code via Linked devices → Link with phone number instead, QR fallback if refused), default stays `web`; old placeholders cannot be recovered; Business accounts reject Android identity. Outgoing view-once already worked on all clients. Bridge deployed 2026-12-26 ~01:32 CET with `WA_BROWSER=android` in `deploy/.env`; WhatsApp was unlinked and re-paired live 2026-12-28 with the Android companion — **view-once photos now work live**; view-once video validation pending (neutral stub path above); whatsapp-bridge **347** tests. |
| Experimental Snapchat Web source (text/media/replies; no read/view receipts) | **Yes** | **Yes** | **Yes** | Yes | Sidecar `services/snapchat-bridge` (`4e15751`, `54bd090`, `fc09804`, `f2b5b85`, `f28685a`) + contracts/server/deploy (`e0f9d29`, `9c2d019`, `72142a7`, `2ff6614`): Fastify+Playwright Chromium on loopback `18103` (`BRIDGE_SNAPCHAT_URL`, `BRIDGE_TOKEN_SNAPCHAT`); interactive `login/start` → `browser_required` (`accounts.snapchat.com/v2/login`, desktop UA, cookie domains) → `login/verify` cookie handshake validates in a throwaway Chromium context and vaults `{mode:"user", cookies, user_agent, storage_state}`; capabilities text/media/replies only (every other flag false); page-context webpack source-string discovery + store observer; inbound text/chat media/snaps (`view_once` image/video via `downloadAndDecrypt`/`unzipSnap`; payload-less/decrypt failures → placeholders); `sendTextMessage`/`sendMediaMessage` with FIFO throttle, caption follow-up preserving reply, in-memory `client_id` idempotency (10 min), local `receipt: sent` only after confirmed remote id; self-authored events sync as outgoing `message` (`direction:"outgoing"`, `from_me:true`). **No read/view receipts** (never `displayedMessages`/`mark_viewed`/readreceipt viewhistory/screenshot/replay/`UpdateContentMessage`; `/read` and `/typing` no-ops; `read_receipts:false`; snaps/peek not marked viewed per Cloakchat tests though Snapchat may server-block/payload-less). Mobile `462531c`+`93ddd80`+`8e4cefc`: brand `#FFFC00` ghost/`SC` tile, desktop-UA WebView login sheet, `CookieManager` harvest with expiry parsing/auth-cookie detection (`__Host-sc-a-auth-session`/`sc-a-auth-session`, not `sc-a-nonce`), Android parent-scope mapping, hide chrome, 21 keys × 19 locales; web `03d640d`+`6cc7aec`: source/caps/yellow badge, connect opens login tab + paste Cookie header/JSON/storage-state → verify, trusted HTTPS Snapchat links; desktop `03d640d`+`6cc7aec`: `KNOWN_SOURCES`/caps/labels `SC`, `browser_required` phase + open/copy link + cookie paste, yellow chips. No warning UI per user decision. Live deploy completed 2026-12-26 ~01:32 CET (all six listeners health 200; Playwright 1.66.1 chromium-headless-shell rev 1260 at `.run/playwright-browsers`); no Snapchat account exists yet. Real-account/device validation pending (5 blockers: mobile WebView login+cookies on Android/iOS, live bundle discovery, Fidelius text/send, snap media decrypt/peek/no-Opened on 2nd device, rate-limit/ban tolerance). V1 limits: no stories, reactions/edits/deletes/polls/typing/presence, offline message catch-up, outgoing media replies only via non-empty caption, persisted `client_id` idempotency. |
| WhatsApp group all-read ticks + honest partial readers ("Seen by") | **Yes** | **Partial** | **Partial** | Yes | Server only marks a group message read when everyone read (`377e766`), recovers delivered on partial read (`f9a8c10`), mobile shows partial reader names (`859ab01`). Web/desktop inherit all-read aggregate ticks but do not render partial reader names yet. |
| Notification inline reply (Android) | **Yes** | **Mobile-only** | **Mobile-only** | No | Native `NotificationReply` module, headless/token generation, confirmation only after send result, empty-action drop (`d1488eb`, `250e1b2`, `703fec0`). No web/desktop OS-notification reply surface exists (web push actions n/a). `b7031ba` guards silent avatar re-posts with `ReplyConfirmation` banner token/slot checks. 2026-12-30 `9fd5f48b`/`7b926ae9`/`9c87d0e3`/`63238ca9`: ThreadLine direction/status/clientId/replyToken (backward compatible; dedupe/max 5/TTL 2 h); inline reply no longer removes thread/cancels slot, appends outgoing pending "You" row with deterministic clientId + rotates replyToken after accepted reply (identical repeated replies get unique client_id, same-action replays reuse), `finishReply` updates sent/failed keeping full MessagingStyle + actions/contentIntent; methods `appendSentMessage`, `clearChatNotification`, `peekPendingMessages`, `consumePendingMessages`, `clearAllNotifications` (logout/account/server/restore-adopt clears `ppipac.notifications` + pending payloads + cancels notifications); pending push payload store cap 50/TTL 24 h/dedupe. JS `a8571bbd`/`9c87d0e3`/`63238ca9`: `lib/notification-seed.ts` full FCM data → pending BetaMessage/synthetic id/media meta + chat preview/unread/order/title + dedupe/reconcile + `persistQueryCacheNow`; locked payloads in `notification-pending.ts` seeded on unlock/foreground; inline reply success `cacheSentNotificationMessage(saved,{clientId})`; pending consume optional-safe for old APKs; clear on chat focus/foreground/mark-read/mark-all-read + expo dismiss fallback; `appendSentNotificationForMessage` wired for direct/retry/thread/poll/outbox sent/share/feed send, clear on logout/account/server change. Android-only; web/desktop have no OS notification surface. |
| Notification avatars + composite WhatsApp group avatars | **Yes** (Android notification bitmaps; server composite groups) | **No** (server cache shared; no notification bitmaps) | **No** (server cache shared; no notification bitmaps/avatars) | Native bitmaps Android-only; server group cache shared | Server `9cacc95`: cached composite WhatsApp group avatars for groups without a usable photo (bounded member/sender photos excluding self, prewarm on ingest/membership invalidation, per-chat epoch/locks, transient short TTL vs stable explicit `NoAvatar`). WhatsApp bridge `81b85e7`: explicit no-photo `200 url:null` vs `429 rate_limited` vs `502 bridge_unavailable` (8 s bound, strict JID validation). Android `b7031ba`: async avatar fetch, disk URL/last-good cache, real-bitmap-only shortcut icon, bounded loader/negative cache, silent re-post while banner still current. 2026-12-30 `7b926ae9`/`9fd5f48b`/`63238ca9`: every `renderBanner` schedules missing loads, per-sender last-good bitmap cache (`sender-<sha>` disk+memory, prune, seeded on URL cache hit), retry 3× 500/1500 ms for 408/425/429/5xx, connect 4 s/read 12 s, 4 workers, negative cache 12 s cleared on new push, shortcut `setPerson`; server `f0ac37c6` prewarms push sender avatars at group ingest (legacy WA incl `account_id=NULL`; 4-way sem, 8 s/20 s timeouts, backoff; absolute signed `sender_avatar` in push) and rejects LID/JID/opaque sender names; tests `:notification-reply` 16 + Kotlin compile. |
| Custom in-app camera (photo/video) + ultra-wide | **Yes** | **Mobile-only** | **Mobile-only** | No (native capture; web/desktop use file pickers) | `expo-camera` screen, permissions, size limits, recording abort/duration/temp cleanup (`c4d5c89`, `28c4780`, `4dcbfe5`). `ce7e15c`: 3:4 preview frame/4:3 sensor framing, best 4:3 `pictureSize` ≤4096, `expo-image-manipulator` downscale to 4096 (q0.92), iOS 0.5×/1× lens chips, system camera ultra-wide fallback, safe session send-error mapping. `9154ea4` + `patches/expo-camera+58.0.15.patch`: Android `selectedLens`/`getAvailableLenses`/`onAvailableLensesChanged`, physical ultra-wide via Camera2 `intrinsicZoomRatio`/FOV + logical `minZoomRatio` fallback, safe bind fallback; `expo.autolinking.buildFromSource: ["expo-camera"]`; Android 0.5×/1× chips. `63d9d62` hardens the Android open path (0.9.2 camera-open crash): try/catch `Throwable` around physical-camera/zoom/FOV lookups, `getAvailableLenses` → `emptyList()` on failure, wrapped OPEN observer/event emission, fallback bind → `CameraOpenExceptions.CameraOpenFailed`/`onMountError`, `createCamera` cleanup, `setCameraZoom` NaN/inverted guards; shipped in 0.9.3. `e8f224e` (JS only) fixes the 0.9.2/0.9.3 black preview on open: removed `pictureSize` auto-selection/prop/helper (`pickCameraPictureSize`) that bumped `cameraKey` and remounted `CameraView` right after `onCameraReady` (`unbindAll` + immediate rebind during screen animation); single mount/bind, `cameraKey` only changes on mode switch/manual flip/mount-error retry, `selectedLens` stays undefined until chip tap; kept 3:4 frame / `ratio="4:3"` / lens chips / flip / `shrinkCapturedPhoto` 4096; 28 camera tests + source regression test. Device confirmation of preview/capture resolution pending. Web/desktop camera/ultra-wide N/A (native capture). |
| Sharper 1280px chat photo previews (`GET /media/:id/thumbnail?w=1280`) | **Yes** | **No** | **No** | Yes | Server `0fd303b`/`cd79b6e`/`3048b13`: `?w=128,256,512,1280`, 1280 JPEG q85 from encrypted original, never upscaled, single-flight, ETag/auth/view-once, fallback to base; 128/256 cached from base. Mobile `ce7e15c` requests 1280 on Wi-Fi/Ethernet/always and 512 under data saver/metered, with fallback. 2026-12-28 photo-lag batch (`174aca5`, `37edd9f`, `a59194a`, `bb14ad8`): server thumbnail 1280 cache hit skips base thumb/DB + global semaphore 2, history batch ingest (chunks 100, one txn/dedupe, single `chat.updated` + `sync(reason:history)`), WA creds 16 MiB + compaction (`processedHistoryMessages=200`, message-secret=1000, retry 1→60 s), bridge event queue 5000 + critical protection/eviction, history media pauses after 25 failures; mobile album cap 6, responsive buckets `{128,256,512,1280}` (`thumbnailWidthFor`, no w=800), `shouldUpgradeThumbnail` avoids 512→1280 double fetch, memoized MediaView/MediaViewBody/AlbumRow, selector video visibility, stable refs/no render-phase setState. Web/desktop still request base thumbnails (gap §3). |
| Share/download filenames + gallery save | **Yes** | **Yes** (server filenames) | **Yes** (server filenames) | Yes | `0071783`, server/bridge `174aca5`, `a59194a`: MIME-derived download filenames when `file_name` null/`"file"`/extensionless (`resolveDownloadFileName`, `extensionForMime`); server `to_ref`/parse_upload normalize; bridge uploaders send MIME filenames (WA/meta/graph/snapchat/chat). Android API≥30 skips runtime permission/API<30 keeps flow (`a59194a` fixes Android 10 `AssetLegacyFactory`), explicit Save denied retries + Open settings, auto-save vs Save dedupe, sync export ref lock + module share mutex, sheet fallback notice (`media.saveSheetFallback` × 19 locales), `content://` VIEW intent fallback. Web/desktop inherit server filename normalization. |
| Contact names / placeholders / LID-PN backfill / Wookie + aliases | **Yes** | **Partial** | **Partial** | Yes | `2876ab6`, `0a22dab` mobile; `0957ec7`, `8a6cc10`, `6cf72ca6`, `bb14ad8` server/bridge: placeholder validation (`∙•*●▪…`, phone-only/JID/LID/generic tokens), precedence saved contact > verifiedName > notify/push > username, custom `title_custom` preserved (legacy `title_custom=0` one-time rename policy documented), LID/PN merge with nickname copy + `chat_aliases`, non-person JIDs dropped from contacts, valid names in contacts/participants/notifications/mentions/search, bridge top-level `message.participant` for group history authors, replay/backfill existing rows + backfill migration on user DB open (idempotent transaction after vault unlock); mobile merged contact directory across chat/rows/mentions/sheets/seen-by/reactions/pins/threads/calls/media/notice, LID digits never dialable. 2026-12-30 Wookie/alias fix (`0f435416` bridge, `039bc4d0` server+contracts, `33f6ddce` mobile, `f0ac37c6` push): root cause app-state `critical_unblock_low` contactAction decrypt failure after re-pair + name collapse/overwrite + username/opaque fallback; bridge priority `saved>verified>notify` with `name_source/saved_name/verified_name/notify_name`, never overwrite saved with notify, never display username/opaque token; app-state failure clears only `app-state-sync-version` collection + `resyncAppState` fresh snapshot backoff up to 5 + retry on connect; server migration fields, priority saved/verified updates contact/direct chat title (except `title_custom`)/existing `messages.sender_name` + broadcasts contact.updated/chat.updated/message.updated; `Contact.alias_ids` from `chat_aliases` + OpenAPI; idempotent backfill; mobile alias matching/refreshes/realtime contact.updated/delta merge, profile/details/member sheets saved name+phone; push sender avatar prewarm at group ingest + rejects opaque/LID/JID sender names; tests bridge 360/server 776/mobile 2942. Live 717 messages "Damian Losos" → "Wookie" after successful app-state sync (may need re-pair if keys invalid); opaque group sender `d5ifz…` repaired. Known limit: 5,501 old history group messages with empty sender (encrypted `raw_metadata`) need history replay; desktop search folding/contact names + web/desktop contact-map parity gaps. |
| Reply quote snapshots / hydrated `Message.reply` | **Yes** | **Yes** | **Yes** | Yes | Server `585b5e8e`: `Message.reply?: MessageReplyPreview { id?, direction?, sender_id?, sender_name?, kind?, text?, media?: {kind,mime_type?,width?,height?}, deleted, created_at? }` hydrated in batches of 100 same-chat (list/context/sync/bootstrap/starred/search/export/get_message/broadcasts); deleted/hidden → `{id,deleted:true}`, view-once redacted; `raw_metadata.quoted_snapshot` + `reply_to_remote_id` contracts/models/compact allowlist/OpenAPI. WhatsApp bridge `ae94eff4` `extractQuotedSnapshot` (`contextInfo.quotedMessage` participant/stanza/pushName/contact, ephemeral/view-once unwrap, text cap 200, media kind/MIME only). Mobile `1e74dd1b` preserves `reply`/snapshot, prefers snapshot, loading→resolved, lazy `messageContext(id,0,0)` concurrency 2/1 retry/404 cache/side map, tapped jump; web+desktop `74568b07` model/render/lazy context. |
| Chat photo auto-download + progress | **Yes** | **No** | **No** | Mobile | `d0409a45`: default `media.auto_download="wifi"` + Wi-Fi gate caused "Open" placeholders; `shouldAutoLoadChatMedia`/`shouldAutoDownloadChatPhotoMedia` (chat photos on Wi-Fi/cellular/unknown unless `never`/offline; view-once/deleted/non-image unchanged); visible photos prefetch full-res via bounded queue limit 3, thumbnail/placeholder immediately + determinate/indeterminate progress strip in bubble/viewer/video/attachment; `lib/download-progress.ts` clamp/throttle; `ProgressBar` sliding indeterminate; `lib/media.ts` web path XHR progress (web UI not updated); tests 221/2906. |
| Reels preload next/behind + early load-more | **Yes** | **Mobile-only** | **Mobile-only** | No | `87602202`: `REEL_PRELOAD_AHEAD=5`, `REEL_PRELOAD_BEHIND=1`, `REEL_LOAD_MORE_AHEAD=5`, `reelPreloadRange()`, `shouldLoadMoreReels()` (remaining ≤5); feed-media-store priority queue (`high`/`normal`, active-first promotion, in-flight dedupe race fix, `prefetchFeedPostsMedia`); experimental-reels prefetch+pin active/next 5/behind 1, ReelPage cache re-resolve on active, early onLoadMore effect + fallback; players still mounted ±1; tests 221/2911. |
| GIF/media comments | **Yes** | **No** (no comments UI) | **No** (no comments UI) | Mobile; server/bridge shared | `169d6d38`: `gif_url?: string|null` from bridge-meta `giphy_media_info` (prefer `first_party_cdn_proxied_images.fixed_height.url`, fallback static, https-only/trim/4096 cap, text-only null) → server/contracts/OpenAPI → mobile normalizer/`commentVisual`/comments-sheet bounded expo-image GIF (200 dp/140 dp rounded, spinner, retry placeholder) alongside text; bridge-meta 25 files/342. Composer GIF upload unsupported; signed CDN URLs can expire on long-open sheet; web/desktop have no comments UI. |
| Link previews + bare-domain/IDN linkify | **Yes** | **Yes** | **Partial** | Yes | `d33444e`, `fb5ca7f`, server `0957ec7`: bare-domain scheme-optional detection/normalization to `https://` (mobile link-preview/format/chat-media + web format + server `parse_request_url` accepts scheme-less with SSRF intact), linkify clickable, card host/URL fallback when no OG/error, Unicode-aware boundaries + IDN punycode (`münich.com`/`české.cz`/`žluťoučký.cz` no partial `nich.com`), tests. Desktop inherits server preview but not the mobile/web linkify/format hardening. |
| SMS source (`sms`) | **Yes** (gateway + UI) | **Partial** (text-only) | **Partial** (text-only) | Gateway mobile-only | Server gateway/queue + contracts (`0741e85`, `254d3bf`); Android native SMS module + setup/import/new-SMS (`94ae948`, `e7e5c0a`, `b2bc51a`). Web/desktop know the text-only source, show its chats and can send text through the generic composer (`bd7722b`); pairing/SIM/import is Android-only by design. Needs a new APK. |
| Instagram caption grouping (media + linked caption rows) | **Yes** | **Yes** | **Yes** | Yes | Server `caption_split` linked rows, retries/races and forward/rules/scheduler/retry handling (`d80e116`, `940cd93`); bridge/media upload (`3698be0`, `dd7860c`); mobile `mediaGroup` pairing + JPEG conversion (`8150098`, `3bcf040`, `8431dfa`). Web media+caption grouping, thread pairing and per-half retry (`7570c3c`, `c131c43`); desktop caption/thread pairing and per-half retry (`bf5c65b`, `e802068`). `0fd303b` adds lazy session self-heal to API/scheduler caption sends; rules-engine forward/caption callers still skip it (TODO follow-up). |
| Safe, localized send-error display (`raw_metadata.send_error`) | **Yes** | **Yes** | **Yes** | Yes | Server records a safe error code/message in `raw_metadata.send_error` (`8150098` contract change); mobile maps codes to fixed strings (`send-error.ts`, `e5e3997`) and never renders provider text verbatim; `ce7e15c` classifies session-inactive errors as reconnect. Web safe copy + 19 locales (`7570c3c`, `fcaf88e`); desktop safe error detail (`bf5c65b`, `e802068`, fixed English copy). |
| Instagram send collapse fix + Meta session reliability/self-heal | **Server** | **Server** | **Server** | n/a | Bridge-meta `d795a42`: numeric 19-digit monotonic `client_context`/`offline_threading_id`/`mutation_token` (replaces UUIDs collapsed to `"0"`/`"4153"`). `4058bd1`: no `connection: disconnected` on graceful shutdown. Server `0fd303b`/`cd79b6e`/`3048b13`: internal `bridge_accounts.user_disconnected` migration, explicit stop/logout lock + marker, Meta auto-resume on unlock unless user-stopped, transient/permanent start classification, single-flight lazy send self-heal + one retry bounded by `SEND_SELF_HEAL_TIMEOUT_MS` (15 s default, 100..19000 ms), never overrides explicit stop, no duplicate row. Bridge-meta `9dbfec2`: `last_error_code` on start failures. Rules-engine forward/caption self-heal follow-up in TODO. |
| Instagram voice notes (duration + MIME) | **Yes** | **Yes** | **Yes** | Yes | Bridge-meta `0ff6831` + `cde1b28`: incoming `audio.duration` is milliseconds (prefer `duration_ms`, fallback `duration` numeric/string, clamp 1 h), not seconds; container sniffing Ogg/WAV/MP3/MP4/WebM before audio upload because IG CDNs mislabel voice notes; affected live `duration_ms` row repaired. Shared server/bridge behavior; old fallback placeholder rows cannot be backfilled. |
| Instagram shared post/reel preview + carousel viewer | **Yes** | **Partial** | **Partial** | Yes | Shared post/reel media resolution server/bridge (`3698be0`, `d80e116`); mobile carousel viewer + hardened preview (`c5f258a`, `78a9869`). Web/desktop still lack the inline post carousel viewer (remaining gap). |
| Profile photos, initials fallback, composite Instagram/WhatsApp group avatars | **Yes** | **Yes** | **No** | Yes | Bridge avatar refresh/composite avatars + honest misses (`3698be0`, `d80e116`, `bbbbfd6`, `1fbcdcb`, `1867481`); server `9cacc95` WhatsApp composite group avatars + transient/no-photo contract; WhatsApp bridge `81b85e7` explicit null vs 429/502; mobile cache-bust/retry (`8150098`, `3bcf040`, `582d88f`) plus search/avatar smoothness: stale-while-refresh New chat, stable keys/memo rows, InitialsAvatar under photo, `?s=` avatar variants, stale label gating, variant failure keys and token-keyed headers (`a313403`, `4c257db`); web profile photos + initials fallback (`b466e07`). 2026-12-27 WA group initials fix: root cause was on-demand WA bridge profile-picture lookups ~1 s per sender; mobile `fb7df57`+`a948fe1`+`7ecca2a` shows initials placeholder + bounded 3 retries 1 s/3 s backoff with cache-bust `&r=N` preserving `?v=&s=`, module-level `AvatarLoadTracker` across remounts/scroll (no burst restart), `mark()` timestamp refresh, onLoad success/streak TTL escalation/logout reset/dead URI, reset on URL change/foreground (`clearAvatarFailures`), avatar tests 29; server `f027dfd`+`1c3095e`+`3b73043`+`7ef5820`+`7944de0` prewarms avatars on `GET /chats/:id/messages` and `GET /chats/:id` for the last 20 distinct incoming senders (bounded 4 concurrent per user/source/account, in-flight dedupe, 20 s batch/8 s per-sender timeout), including legacy WA groups (`account_id=None`); fresh 7 d, stale served immediately + background refresh up to 30 d, transient TTL 90 s, variants s64/s128/s256, negative markers unchanged; stale sender avatar servable during 90 s refresh backoff, sidecar written before mtime touch, stale bytes recovered/served across failed refresh windows with backoff restarts, backoff clock via sidecar mtime, >30-day base never resurrected/extended; server 696 passed/1 ignored. 2026-12-30 IG group sender avatars/emoji names (`29d714ef`, `c9f7de2b`, `b1e4875d`): server accepts emoji display names and backfills Instagram sender names, bridge-meta robust group sender fallback, mobile shows Instagram group sender avatars and emoji names. Desktop carries `avatar_url` in models but does not render avatars yet (remaining gap). |
| YORD appearance system restored (default look + appearance modes, palettes/custom, wallpaper, avatar shapes, emoji-only, Gen-Z prompt) | **Yes** | **Yes** | **Yes** | Yes | M3 baseline reverted 2026-12-24; `docs/M3-DESIGN.md` is retained only as the M3 spec if M3 is revisited (not current visual system). Mobile `47c3da8` + `d05ac07` (restores YORD appearance/fonts/native splash canvas, keeps Drive/Stories/call/retry fixes); web `8662768` + `3d6dd7b` + `3989963` (YORD restored, Drive UI ported); desktop `3c55924` + `ded8d68` (0.2.1). M3-only visual audit residuals are obsolete; web still lacks browser E2E. |
| Google Drive encrypted per-user backups (settings UI + OAuth) | **Yes** | **Yes** | **No** (skipped) | Yes | Server `7af7925` (PPIPACBK encrypted archive, OAuth `drive.file`, auto/manual, retention). Web UI `09c6403` + translations `d928fa6`; mobile UI `55be8cb` + translations `2393920`; copy/privacy/deep-link fixes `3b1309d`, `a37a494`, `fa003a4`, `249789e`. Live: Google OAuth configured, Drive connected (`jachymsolta`, 5 `drive_backups`); desktop UI/restore/offload/forced server-backup modal skipped (server endpoints shared, gap §3). |
| Google Drive file backup (photos, videos, documents; progress, pause, failed files) | **Yes** | **Yes** | **No** (skipped) | Yes | Deployed 2026-12-30 (`993ecfad` + branch `claude/drive-media` merge `548efc5f` of `f5469b8e`, backup policy `f62b30fa`): server uploads files one by one, verified metadata/owner tag, `status.media`, pause/resume/retry/errors; web+mobile progress/pause cards; desktop has no Drive settings UI (gap §3). Live Drive connected, real-account test pending. |
| Google-only backups + forced server backup move/delete | **Yes** | **Yes** | **No** (skipped) | Yes | `f62b30fa`/`639aa025`/`3ee3f40d`: removed `backup_messages_db`/`prune_messages_backups`/`MESSAGES_BACKUPS_KEPT`/`report.backup`; legacy `GET /api/v1/backup/server/status`, `POST /backup/server/move` (409 vault_locked/drive_not_configured/drive_not_connected/plain_mode_unsupported/no_pending_backup, 502 upload_failed/verify_failed; fresh archive verified Drive metadata SHA/size + `drive_backups` row then delete; single-flight), `POST /backup/server/delete {confirm:true}` (400 confirm_required), auto-move after unlock/first verified archive, `/api/v1/export` 409 `server_backup_pending`. Web `639aa025` forced non-dismissible gate (Move/Connect+Move/Delete confirm/logout escape, 10 s/foreground refresh, export renamed "Export data", 29 keys 19 locales); mobile `3ee3f40d` ServerBackupGate + API helpers/error mapping + settings banner + blocked export + 24 `backup.server.*` keys × 19 locales; `63238ca9` old-server 404/405 fallback + removed in-repo watermarks. Live before unlock: `jachymsolta` 2 legacy `messages.db.bak-*` (12.5 MB) pending auto-move/forced modal; desktop skipped. |
| Restore an account from a Google Drive backup | **Yes** | **Yes** | **No** (skipped) | Yes | Deployed 2026-12-30 (restore B `/backup/drive/restore/{backups,start,status,cancel,retry}`, phases download/check/switch/files; `c02401cd` empty-DB restore keeps local files; removed 7-day `previous` retention, transient staging only). Client unlocks backup with old password/PIN; server never gets either. Desktop skipped with the rest of Drive UI (gap §3); real Google restore test pending. |
| Old files only on Google Drive (switch, download back, disconnect guard, other-account notice) | **Yes** | **Yes** | **No** (skipped) | Yes | Deployed 2026-12-30 (offload C `offload.rs`/`offload_store.rs`/`drive_offloaded` verified size/MD5/owner/tag + sample download/decrypt/SHA before delete, fetch-back on demand, `keep_old_only_on_drive`; offline/rate-limit/access-revoked states; disconnect guard `files_only_on_drive`). Off by default, hidden on servers without `status.offload`. Desktop skipped (gap §3); real Google offload/fetch-back test pending. |
| Reason + "try again" when a file cannot be opened (Drive unreachable, access lost, copy lost or damaged, archive locked, disk full, restore running) | **Yes** (bubbles, viewer, chat media tab, voice notes, save/share) | **Yes** (bubbles, downloads; no viewer or gallery exists) | **No** (not changed) | Yes | Deployed 2026-12-30 (`f0d4f75f` mobile, `1c15d0f3` web, `53a7a8f0` server). Previews always stay on the server. No client has message forwarding. |
| Experimental multi-platform feed (Instagram + TikTok) + TikTok chats WebView fallback | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Mobile P1–P5 feed/mix/actions/gestures/cache/save (`c6e3eb2`, `ee582ff`, `e6d5956`, `f0ab7f4`, fixes `b186f7d`, `02e578b`, `b0750db`, `a2a4670`); server Instagram like/save endpoints (`1659020`), TikTok oEmbed (`cfd0d19`). Web/desktop deliberately skipped: gesture-first phone surface; server APIs are reusable later. |
| Experimental Reels full-screen TikTok/IG-style pager | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Full-bleed vertical FlatList paging (one reel/page, 60% viewability, active ±1 players/prefetch, shared playback arbiter/should-play predicate, cached URI first, loop/cover/poster/firstFrame/error handling); transparent top overlay (back/tabs/Filters/mute/TikTok inbox); IG-style white tabs/rail, no grey circles, right rail (avatar, heart+count with big→small flying heart 96dp→28.8dp, comment only when data, send, save if supported, more); bottom author/caption 3-line See more/less (+ CJK width weighting); tap pause/double-tap like/long-press actions; no horizontal swipe in Reels; Reels/Following mode persisted (`edd5d5b`); reliable video scrubber (RNGH event x, live seek, pause/resume, pending-seek guards: `491db20`, `bd0faa4`, `8e7562f`); hold-to-2x playback gesture (`486dafd`, 280 ms hold, 2× rate, chrome long-press guard). Feed mode unchanged; source-agnostic mixed/TikTok posters allowed when IG is off (documented). `experimental.mixed.seeMore` i18n in 17 locales (`4a20988`, `ce32b05`, `c0ead41`, `882a5bf`, `5e683a4`, `7ac24ea`; mobile 188 files / 2486 tests at 0.9.2/0.9.3). Web/desktop skipped: gesture-first phone surface. |
| Data saver: compact/limit sync, size variants, Range/ETag, EXIF, cache GC, boot speed | **Yes** | **Partial** | **Partial** | Mostly server + mobile | Server `63f47eb`, `d334c83` (compact raw_metadata allowlist, sync cursor tie-break, size variants, conditional caching/range safety, EXIF orientation); mobile `e89f5dd`, `56fc947`, `fe32d5e`, `9ad01d4` wire compact/limit params, auto-download/save prefs, cache GC and faster boot; `ce7e15c` requests `w=1280` previews on Wi-Fi/Ethernet/always and keeps 512 under data saver/metered. Web API supports `compact`/`limit`/`messages` flags and uses `messages:false` sync, but workspace does not opt into compact/size variants and doesn't request `w=1280`; desktop still uses full payloads/base thumbnails. Both lack data-saver controls/avatar variants. |
| Custom emoji palette preference key in web/desktop registries | **Yes** | **Yes** | **Yes** | Yes | `0c08a9b` key validation/registry; superseded by palette editor/apply on web and desktop (`7570c3c`, `bf5c65b`). |
| WhatsApp LID-only DM send fallback / provider open-DM APIs | **Server** | **Server** | **Server** | n/a | Directory/direct-start APIs now let bridges resolve peers; `private_reply` remains WhatsApp-only until other bridges expose a safe open-DM route. |
| Reaction/like animation polish + unclipped hearts/reaction chips | **Yes** | **Mobile-only** | **Mobile-only** | No | Mobile Reanimated polish (`3c3e57d`, `599409d`, `a0e5c88`) refined in `06867ea`/`794f6e3` (bubble pulse, chip spring pop, 520 ms bottom-anchored burst, accepted-toggle gating, sheet `onClosed` cleanup, stale burst/recycle fixes). `be6d903` fixes clipped hearts/chips: flying-heart overlay clamp `flyingLikeVisualRadius` (56.64 dp peak inset), `clampFlyingLikePoint`/`clampFlyingLikePath` (from/to/Bezier control inside overlay bounds, narrow-axis centering, timing unchanged) so the heart is not clipped at screen edges/picker bubble-corner; static `ReactionChip` emoji raw `Text` `allowFontScaling={false}` 13/18 (no `AppText` fontFamily), chip `minHeight` 26/pad 3, band `paddingBottom` 4/`marginBottom` −2, `ReactionsSheet` emoji `allowFontScaling={false}`; `lib/reaction-chip.ts` metrics + tests. Device confirmation at screen edges and larger font scale pending. Web/desktop use their existing lightweight UI. No semantic gap. |
| Reaction details (who reacted with which emoji) | **Yes** | **No** | **No** | Yes | Mobile `0bba3e2`: long-press a reaction chip opens `components/reactions-sheet.tsx` (sections ordered like the chips, long-pressed emoji highlighted, avatar + resolved name/You rows, self first, name → phone → unknown fallbacks, legacy duplicate dedupe, deterministic order, 19 locales). Tap still toggles; chip stays long-pressable when toggling is disabled. Web reaction chips are count-only (`message-item.tsx` puts the count in `title`, no people list); desktop draws count chips with no tooltip (`view.rs`) and has no seen-by sheet. Backlog §3. |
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
- `docs/M3-DESIGN.md` is retained only if M3 is revisited; current clients use
  restored YORD appearance.

## 3. Web/desktop parity backlog (remaining)

YORD appearance and the earlier parity surface (mute levels, unified New chat,
send resilience, `@all`/mentions picker, custom emoji palette, caption pairing,
Instagram poll voting, profile photos on web, Drive backup settings on
web+mobile) shipped on the relevant clients. Remaining:

1. **Desktop:** sender-avatar rendering (models carry `avatar_url`, view does
   not draw avatars yet), inline Instagram carousel viewer,
   partial group "Seen by" reader names, reaction details (count-only chips,
   no tooltip; desktop also has no seen-by sheet), poll card redesign not
   ported (desktop poll UI untouched), data-saver sync params/size
   variants (and base thumbnails instead of `?w=1280`), full settings parity
   vs web where still short, Google Drive backup settings UI not added yet
   (also no Drive file backup progress card, restore, offload or forced
   server-backup move/delete modal; skipped in 0.2.0/0.2.1 — server endpoints
   shared), search folding
   (NFD/diacritic parity) and contact-map/contact-name parity, and
   notification avatars not implemented (Android-specific native bitmaps;
   desktop renders no avatars). Desktop camera/ultra-wide N/A.
2. **Web:** partial group "Seen by" reader names, reaction details
   (count-only chip title, no long-press people list), data-saver
   compact/limit sync wiring + size variants/avatar variants, inline Instagram
   carousel viewer, no `?w=1280` preview requests (uses base 512 thumbnail),
   contact-map parity, no comments UI (GIF comments mobile-only), no
   browser E2E, poll card redesign not ported (web/desktop poll UI untouched).
   Web design-language redesign is in progress (web-owned docs/WEB-* +
   `apps/web/DESIGN-NOTES.md`). Web camera/ultra-wide N/A;
   notification avatars Android-specific. Mobile gaps: accounts screen
   `OfflineBanner` not mounted; poll `directory` prop not wired from
   message-row.
3. **Both:** device/UI QA of restored YORD appearance, mobile 0.9.3 camera/
   ultra-wide (0.9.2 camera-open crash found and fixed in 0.9.3; verify open +
   lens chips + fallback to onMountError; confirm the `e8f224e` camera
   black-preview-on-open fix: preview opens immediately, capture resolution
   correct), 1280 previews/data saver, notification avatars/icons, Stories/
   Reels (profile pics/swipe/hold-to-2x), Drive UI, Slack/Discord hideable
   login chrome, Instagram send collapse/voice/auto-resume and WhatsApp group
   avatars; flying-heart clipping at screen edges and reaction chip at larger
   font scale (`be6d903`); pin-to-chat live validation (vault PIN unlock +
   per-user DB lazy migration verification, real WA group pin/unpin live test
   admin vs member error copy, another member sees the pinned banner, pin from
   another device syncs, LID/participant key, history pin state, `409
   pin_limit`/403 copy in running UI, desktop `pinned_by` display name +
   pixel scroll offset polish, web/desktop English labels; deployed live
   2026-12-26 22:57 CET, OTA `95d7355e`, desktop 0.2.2 released); 2026-12-27
   offline mode device validation on OTA `dddf7521` (airplane-mode offline
   sends, app kill mid-queue, background limits, real `expo-network` reconnect,
   OTA download, avatar retry/stale refresh); 2026-12-28 later batch live QA on
   OTA `b130cff3` (link preview/search/contact names/share-download/photo lag/
   offline outbox/WA view-once video/zoom, vault unlock PIN → contact backfill
   migration + WA reconnect); Snapchat
   mobile/web/desktop device QA (mobile WebView
   Snapchat login+cookies on Android/iOS, browser cookie paste, yellow badges,
   send/receive, live bundle discovery, Fidelius text/send, snap media
   decrypt/peek, no Opened on a second device, rate limits); WhatsApp
   re-paired live with the Android companion (photos verified; view-once video
   + fallback "open on phone" pending; backup
   `/tmp/opencode/ppipac-unlink-backup-20261228-001052/`; 368 chats / 305 WA
   chats preserved, messages 8687→8690); web experimental feed/TikTok
   chats, native SMS gateway, camera and notification inline reply stay
   mobile-only (web push actions n/a).
4. **Ops/parity follow-ups:** latest live full stack deployed 2026-12-30
   06:03 CET (backup `/tmp/opencode/ppipac-deploy-20261230-055530`, STATE.txt;
   prev 20261229 backup removed; `origin/beta` = `63238ca9`; PIDs server
   608211:18090, WA 608215:18091, chat 608225:18101, meta 608228:18102,
   snapchat 608231:18103, web 608234:18092 BUILD_ID
   `gPAanGAJmMPIFl_mgdIVY` (`server-backup`/`Export data`), clip 608243;
   server sha `f7d8e57e…`; bridge-meta `gif_url`, WA
   `quotedSnapshot`/`namePriority`/`resyncAppState`; all health 200, logs
   clean, clip-pal-agent coder on allowlist, Caddy unchanged; public health
   200, manifest 0.9.4, latest 0.9.4/64, `/dl` 47,299,470 B sha; backup routes
   401 unauth; legacy `.bak` `jachymsolta` 2 files pending unlock; vault
   locked; DM `deploy-63238ca9`; independent deploy verification all 8 groups
   PASS). Earlier 2026-12-28 03:47 CET deploy (backup
   `/tmp/opencode/ppipac-deploy-20261228-034706`, 2.6G; old
   backups cleaned, `/tmp` 549M free; `origin/beta` = `bb14ad8`; stack MainPID
   2712680, server 18090 PID 2712689, WA 18091 2712698, web 18092 2712716
   BUILD_ID `rO49OZW…` with NFD fold + `\p{L}` links + YORD, chat 18101
   2712704, meta 18102 2712707, snapchat 2712713; all health 200, logs clean,
   Caddy unchanged; public HTTPS health 200, `latest.json` 0.9.3/63 unchanged
   APK sha `087ff2df…`, DM sent; vault locked → unlock PIN (contact backfill
   migration + WA reconnect on unlock; WA Android pairing intact; watchdog
   `whatsapp-disconnected` muted per `06abc70`); independent verification
   PASS). Earlier 2026-12-28
   00:01 CET (backup `/tmp/opencode/ppipac-deploy-20261228-000148`, old
   2026-12-24 backups cleaned; stack restart ~00:01/00:07; server 18090 PID
   2412043, WA 18091 2412049, chat 18101 2412054, meta 18102 2412057, snapchat
   18103 2412064, web 18092 2412067, clip-pal 2412080; web BUILD_ID
   `Gn7e4SJy06sKL4NU3Fswg` with YORD + `outbox`/`Send now`/`Paused`; server
   binary has sender avatar prewarm/stale refresh strings; meta+chat dists
   idempotency; all 6 ports health 200; public HTTPS health 200;
   `latest.json` 0.9.3/63 unchanged APK sha `087ff2df…`; Caddy unchanged;
   vault locked post-restart; watchdog wa=disconnected; independent
   verifications PASS; `/tmp` tmpfs hit 100% during a test run, used
   `/var/tmp`, `/tmp/opencode` ~7.3 GB). Earlier 2026-12-26 22:57 CET deploy
   (backup `/tmp/opencode/ppipac-deploy-20261226-225136`, 1023M; built
   from `1c61ad4`; server 18090 PID 1630190, WA 18091 1630198, chat 18101
   1630202, meta 18102 1630206, snapchat 18103 1630208, web 18092 1630211
   BUILD_ID `SfgN3FmqkKidMrR0yvs5t`, chunk `1h6yba_-hhcq3.js` with Pin to
   chat/Unpin/Pinned, YORD, stack MainPID 1630183; all health 200, logs clean,
   Caddy unchanged; migration `clippal` + `jachymsolta` messages.db pin columns
   (38 cols), `ockotajny` migrates on unlock; public HTTPS health 200,
   `latest.json` 0.9.3/63 unchanged APK sha `087ff2df…`, `/dl` 302→200,
   Snapchat bridge healthy; independent verification PASS; vault locked
   post-restart pending PIN unlock; user DB files are not SQLCipher at file
   level — field-level app encryption, only `open_messages_pool` migrations
   run on unlock). Earlier 2026-12-26 ~01:32 CET deploy (backup
   `/tmp/opencode/ppipac-deploy-20261226-013238/`; server `2ff6614`, contracts,
   web YORD + Snapchat source, WA bridge with `WA_BROWSER=android`, Meta/chat
   bridges, new `services/snapchat-bridge`; all six listeners health 200;
   Playwright 1.66.1 chromium-headless-shell rev 1260 at
   `.run/playwright-browsers` (gitignored) with `PLAYWRIGHT_BROWSERS_PATH`;
   `deploy/.env` (0600) gained `BRIDGE_TOKEN_SNAPCHAT`,
   `BRIDGE_SNAPCHAT_URL`, `WA_BROWSER=android`, `PLAYWRIGHT_BROWSERS_PATH`; IG
   auto-resume pending; WA live `disconnected` until unlock then old web-paired
   session reconnects — `WA_BROWSER=android` applies only after fresh re-pair;
   no Snapchat account exists yet; rollback notes in backup dir; independent
   verification caveat: root `node_modules/playwright` 1.65.2 vs bridge-local
   1.66.1 (bridge-local correct)). Earlier 2026-12-24 23:23 CET deploy backup
   `/tmp/opencode/ppipac-deploy-20261224-231840/` remains (server `3048b13`,
   hotfix units inactive, port 18094 closed). Remaining Snapchat real-account
   validation blockers: mobile WebView login+cookies on Android/iOS, live
   bundle string/export-key discovery, Fidelius text/send, snap media
   decrypt/peek/no-Opened on a second device, rate limits/bans. `BACKUP_TOKEN_KEY` in
   `deploy/.env`, value not recorded; Google OAuth configured and Drive
   connected live (`jachymsolta`, 5 `drive_backups`); redirect
   `https://ppipac.solta.tech/api/v1/backup/drive/callback`, scopes
   `openid email drive.file`; real-account Drive restore/offload test pending;
   mobile 0.9.4 / 64 is `latest.json` (runtime 0.9.4 OTA
   `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03`, created
   `2026-12-30T04:44:01.262Z`, 42 assets, bundle 12,070,017 B sha256-b64url
   `pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`; previous 0.9.3 OTA
   `b130cff3-60fe-583f-ad27-7c13000cd609`, created
   2026-12-28T02:45:34.623Z, 42 assets, bundle 11,432,809 B sha256-b64url
   `0PiLKZly6etOwcBm5K9HJ28z2emKQZCgtqqklMUVQcc`, latest fixes + offline mode +
   avatars + update fallback + Pin to chat + flat action sheet:
   `genericViewOnce`/`isUnavailableViewOnceStub`, `thumbnailWidthFor`/
   `shouldUpgradeThumbnail`, `resolveDownloadFileName`,
   `validDisplayName`/`buildContactDirectory`, `foldSearchText`,
   `LinkPreview`/`extractUrls`, flying heart/pin/outbox retained, no
   `moreOpen`/`overflowOpen`/`hasOverflowActions`/`canMore`; no
   APK/`latest.json` change, backup
   `/tmp/opencode/ota-0.9.3-android-backup-pre-fixes`, supersedes
   `dddf7521-6a53-5b4a-ae24-582d510c4460` and `95d7355e-3f04-57bb-a465-6435dc0cdd7c`;
   0.9.2 camera-open crash fixed in
   0.9.3); unlock vault PIN, verify legacy `.bak` auto-move/forced modal +
   app-state contact resync/Wookie (+ re-pair if sync keys invalid) + WA/IG
   reconnect; install APK 0.9.4 device QA (notifications own reply/instant/
   avatars, photo progress, Reels preload, GIF comments, quote, backup modal/
   logout clears notif, Wookie); Laravel websites local project
   `~/ai_slop/clipspace-laravel` awaits DNS/Vercel/Cloudflare switch
   (`clipspace.*`/`ppipac.*`/`app.ppipac.*`) and deploy; real Google OAuth
   restore/offload test; 5,501 old empty-sender history rows need replay;
   re-add/verify Instagram session and self-heal, verify IG voice notes and
   next real IG call events; live verify Slack/Discord WebView logins +
   hideable chrome; live QA link preview/search/names/share-download/photo
   lag/offline outbox/WA view-once video/zoom; history replay for 5,501 old
   group messages with empty sender; desktop host `jachym-desktop` offline for
   0.2.3 self-update (`ppipac-desktop --self-update`); mail/Resend broken
   (`550 API key not authorized for bot.solta.tech`, fix API key/domain);
   YORD PNG logo/icon refresh and
   undecided untracked `docs/branding/yord/` concepts; `expo-font` direct dep
   check; release keystore; rules-engine forward/caption self-heal follow-up;
   optional historical duplicate-media cleanup; old IG voice fallback
   placeholder cannot be backfilled; `system.auto_lock_minutes=0` disables
   idle auto-lock for that account (manual lock still works); OpenAPI
   thumbnail `w` enum still 128/256/512 while server serves 1280; optional
   view-once archive setting/UI note; 2026-12-27 offline/idempotency/avatar/
   update batch deployed + OTA republished + desktop 0.2.3 released; remaining
   device validation (airplane-mode offline sends, app kill mid-queue,
   background limits, real expo-network reconnect, OTA download); optional
   background task
   for mobile outbox; server reactions/votes request `client_id` + scheduled/
   poll creation follow-up; web caption retry queue; desktop attachment offline
   queue; watch flaky tests
   (server `rule_forward_caption_failure_is_reported_and_retry_sends_only_caption`,
   `legacy_whatsapp_group_action_invalidates_and_prewarms_composite`,
   `a_refused_locked_vault_push_is_not_recorded_as_applied`, backup
   `auto_tick` flake
   (`backup::integration::auto_tick_tracks_changes_debounces_locked_and_resumes`),
   web `appearance.test.ts` timeout under load); `/tmp` disk pressure (549M
   free; clean ota/deploy backups); daily social-platforms update automation
   (OpenCode cron `0 5 * * *` Europe/Prague, documented in
   `docs/DEPLOYMENT.md`); Kotlin parallel port worktree
   `/home/jachym/ai_slop/ppipac-kotlin` branch `kotlin` (docs there; remaining
   rows inbox/chat/camera/Snapchat/Drive). Known
   limits: saved failed rows without `client_id` not retryable (needs server
   message-id retry/backfill or `remote_id`/`has_remote_id` exposure); old
   duplicate rows with different `remote_id`s not hidden; bridge `client_id`
   dedupe in-memory/per-process only (WhatsApp, Snapchat, meta, chat bridges;
   TTL 10 min / 2000; bridge-meta uses stable token for reactions/votes at
   session layer, but server `ReactInput`/`VoteInput` + `ReactRequest`/
   `VoteRequest` don't carry `client_id` to the bridge, scheduled/poll creation
   pass `client_id: None`, same `client_id` across chats shares IG token,
   provider-side IG stable-token dedupe unverified live);
   offline outbox limits (mobile no background task, in-flight cancel may
   deliver, cold-kill cache flush caveat, permanent 4xx bubble after vault cache
   purge; web caption retry not queued; desktop offline attach not queued,
   linked-caption/poll manual retry; contact names: 5,501 old history group
   messages with empty sender need history replay, legacy custom-title
   tradeoff, desktop search folding/contact names + web/desktop contact-map
   gaps; WA view-once video validation pending); IG Stories local seen only
   (no IG seen API); Snapchat v1 (no stories, reactions/edits/deletes/polls/
   typing/presence, offline catch-up, persisted `client_id` idempotency,
   outgoing media replies only via non-empty caption follow-up, no view-once
   sending).

## 4. Verification notes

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
