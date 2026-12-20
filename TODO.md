# ppipac project status

Last updated: 2026-12-19
Branch: `beta` (0.6.27: feedback e-mail, seen-by on real read, view-once, share search, viewer swipe, poll votes, APK 56)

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
6. **Device-check the native flows.** The notification service (inline
   reply, stacking, 1:1 group layout, Instagram icon, history cleared on mute,
   the MIUI contextual Open action), the clipboard-paste module, device-contact
   mentions, the native share-intent text flow, the fullscreen
   Instagram WebView/password login, gallery pick/save, Wi-Fi-only update
   downloads, the inline expo-video player, pinch-zoom/swipe-down closing,
   upload progress ring, leave group, group admin sheet, the chat keyboard gap
   and the Discord captcha flow
   are reviewed and unit-tested only; nobody has run them on a phone yet.
7. **Device-check the messaging and offline fixes.** View-once send/view (strict
   no-thumbnail placeholder, single open, Already viewed, delete when
   `archive.keep_view_once` is off), the acknowledged-only tick, offline vault
   unlock, skipping a repeated pending-bundle download, muted chats revealing
   nothing missed, the chat wrap/Latest-pill/catch-up fixes, clipboard-only-on-paste
   and Instagram xma/reaction rendering are unit- and server-tested; real
   WhatsApp and notifications need a phone.
8. **Direct Discord password re-login.** Re-logging in an existing dead Discord
   account with a password without deleting it first is not wired through the
   API.
9. **Device-check the 0.6.24+ beta batch.** Instagram avatars after the server
   rebuild/restart and vault unlock (chat list, header, sender rows, signed
   notification avatar), reaction gallery, Gen Z mode prompt/toggle/palette/
   clip pal voice, smooth send animation, settings search, and the first real
   clip pal coder job from a phone DM; these are unit-tested only and the
   batch shipped in 0.6.27 (APK 56 / OTA `615a0cfc`).
10. **Device-check the poll fix.** Real WhatsApp ballots now hash with the full
    32-byte SHA-256 option digest (votes cast in WhatsApp → ppipac, and
    ppipac → WhatsApp), and poll notifications say "Kubík: sent a poll".
    Unit/server-tested; needs a real phone vote plus an unlocked vault to
    confirm live. Old votes cast while the hashes were truncated are not
    recoverable from WhatsApp and stay unknown (`counts_partial`). Shipped in
    0.6.27 (APK 56 / OTA `615a0cfc`).
11. **Device-check 0.6.27.** Feedback e-mail compose/send and the Haptics
    label, seen-by only after a real read, view-once send/open/Already viewed
    end to end, share-screen chat search, viewer swipe between photos/videos,
    and poll votes plus the "sent a poll" notification are unit/server-tested
    only; shipped in 0.6.27 (APK 56 / OTA `615a0cfc`) and need a phone.
12. **Rebuild the stack for poll state recovery.** Poll state now persists to
    `.run/polls-<user>.json` (debounced, atomic, 0600) in addition to the auth
    store, rehydrates on bridge start, replays ballots after on-demand history,
    recovers poll secrets from Baileys' `message-secret` store/cache, and the
    server refuses all-zero partial overwrites. Needs the Rust server and
    WhatsApp bridge rebuilt/restarted, then a real vote in WhatsApp on a poll
    created after the restart → visible in ppipac, and a vote from ppipac →
    visible in WhatsApp. Old ballots lost before persistence stay unknown.
13. **Poll merge/race hardening.** Server and mobile only
    accept a complete native snapshot as authoritative; partial nonzero
    updates merge monotonically (max counts, union voters) and stay
    `counts_partial`. Per-poll locks serialize vote/update/replay writes.
    Bridge clears poll state on device wipe, persists partial tallies across
    restarts, keeps `remoteJidAlt` in resend keys and anchors unknown-poll
    history at the poll timestamp. Unit/server tests cover corrupt-file
    quarantine, 0600/atomic saves, retry, cleanup, alternate JID and concurrent
    merges.
14. **Private reply from a group message.** Server/contracts expose
    `POST /api/v1/chats/direct/from-message` and `capabilities.private_reply`
    (WhatsApp only; others need bridge create-DM calls). Mobile UI wiring and a
    real-WhatsApp send check are pending. Cross-chat quoting is not supported
    by the WhatsApp bridge, so the DM must send plain text (optionally with a
    textual quote prefix).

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
