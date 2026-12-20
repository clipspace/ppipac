# ppipac project status

Last updated: 2026-12-20
Branch: `beta` (0.6.28: emoji gallery, link previews, poll persistence, Instagram feed/reels, media tab, notification previews, update fallback, unlimited users, Gboard paste, private replies, typing, local photos, clip pal, APK 57 / OTA `423490c0`)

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

License: AGPL-3.0. Public repo: <https://github.com/clipspace/ppipac>.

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

## Post-0.6.28 — Jáchym's requests checklist (2026-12-20)

Status snapshot for the in-flight batch after 0.6.28 (APK 57 / OTA `423490c0`).
Every request Jáchym made is listed with its status; this checklist must be
kept updated as each item completes.

### DONE (committed on `beta`, pending deploy/OTA)

1. [x] **IG login timeout after „hotovo" — fixed** (mobile 60 s timeouts + honest still-connecting + refetch `7d394f2`; bridge-meta async start/background sync + IG request timeout + events concurrency 1/425 retry `553783b`; server detached login start + 30/60 s timeouts + race-safe upsert `c87090e`).
2. [x] **Clip pal avatar same as clipspace-web** — `6ab091f` + OTA `eaa493e0…` (server-served avatar after next restart).
3. [x] **Attach sheet: removed „Paste photo from clipboard" tile** — `708494b`.
4. [x] **Send later tile enabled on empty composer + inline `composer.nothingToSchedule`** (`0919502`); actual scheduled send still device-check.
5. [x] **Attach sheet: removed „Voice note" tile, mic stays only in composer bar** — `708494b`.
6. [x] **Gen Z locale: Chats → „DMs 💬", lots of emoji (mobile + web)** — `329a3c5`.
7. [x] **Quick PIN allowed to be 4 digits (4–12)** — `3925c10`.
8. [x] **Settings search finds „language" (indexes section rows, translated labels, synonyms)** — `404631c` + `f753d5c`.
9. [ ] **Translations fix — IN PROGRESS:** done auth/onboarding/accounts/connections/update-gate (`ef95be1`/`31ede01`), settings index/sections/components + cold-start flash (`dc90444`), chat/composer/media/sheets (`dad669e`); pending: remaining screens (rules, details sheet, search, reminders, scheduled, saved, assistant, picker, lib error copy), translation of new keys into 18 non-English locales; WIP in working tree (rules, search, reminders, scheduled, saved, assistant, picker, lib copy; new locale keys English placeholders).

### PENDING / IN PROGRESS

10. [ ] **Voice recording bar:** icons for pause/discard (and stop) instead of words + pause/resume support.
11. [ ] **Voice notes sent as real voice notes, not audio files** (`voice_note` through contracts/server/bridges/mobile).
12. [ ] **Experimental settings don't work and crash the app** — fix. Diagnosis: (a) gate misclassifies connected IG account as bot because server `BridgeAccount` has no `mode` and stored caps are source defaults → `personal-session-required`, „Open feed" disabled; (b) `isPersonalInstagramAccount` reads `account.capabilities` unguarded → TypeError on stale cache; (c) `loadMore` in feed/reels has no empty-page hop limit → unbounded request loop (ANR/OOM); (d) no local error boundary around feed/reels; (e) `services/bridge-meta/dist` older than src → rebuild on deploy. Next: fix gate + guards + loop cap + error boundary + tests; also tell Jachym to tap „Restart now" on the pending OTA modal.
13. [ ] **Send glitch:** duplicate → disappear → reappear, ghost in typing bar; fix + refine existing message-entrance animation (`0e196f6`) so the bubble slides up/grows into the real message and composer unlocks for next typing (client_id reconcile).
14. [ ] **Instagram Reels broken despite 0.6.28 experimental feed/reels:** make reels play; shared reel links as inline video in chat (Beeper-style); ideally full Reels integration.
15. [ ] **Contact search** on phone number, username, nickname, contact name + **message search** in chats (server + mobile; nickname storage).
16. [ ] **WhatsApp calls through ppipac — decision needed from Jáchym:** quick fallback (Call button deep-link to WhatsApp + incoming/missed call notifications) vs full real calls via `baileys-voip` (new APK with native audio/WebRTC, ban risk).
17. [ ] **Deploy:** rebuild server + bridge-meta + bridge-chat, restart stack (locks vault → Jáchym unlock), publish combined OTA on top of `eaa493e0` (which only carries `6ab091f`) (runtime 0.6.0, version 0.6.28) — pending.
18. [ ] **Documentation rule:** every request + progress documented in TODO.md/DONE.md and verified at the end of the batch — checklist added (`ff479ed`); mark [x] after final verification at end of batch.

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
