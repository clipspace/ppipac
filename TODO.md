# ppipac project status

Last updated: 2026-12-14
Branch: `beta` (0.6.2: correct senders, real media, mentions by name, design picker, no lost messages)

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

1. **Structural parity, in `docs/PARITY.md` order.** §10 ranks 15 batches by
   visible impact: **B1** WhatsApp chat header (avatar 40, participants,
   video/call/⋮) · **B2** IG inbox row tokens · **B3** IG light block · **B4**
   IG bubble geometry · **B5** WhatsApp day separator + sender inside the bubble
   · **B6** IG composer · **B7** IG inbox header and no FAB · **B8** settings
   rows (`settings.rows` is still a dead key) · **B9** IG `Seen by` + centred
   separators · **B10** Beeper inbox · **B11** IG chat details · **B12** IG
   long-press · **B13** IG media + reactions · **B14** Beeper composer toolbar ·
   **B15** motion. B3, B5, B8 and B15 are pure token work and need no device;
   the other nine each wait for one reference screenshot (PARITY.md §11).
2. **LID merge.** Duplicate `@lid` chats are still two rows (39 `@lid` chats,
   8 duplicate 1:1 pairs, one history split 272/44). 0.6.1 only keeps new
   events attached to the canonical row; the plan is `docs/LID-MERGE-PLAN.md`.
3. **Incoming-message anchor.** Sending at the tail pins to the newest bubble;
   a message *arriving* while the reader is scrolled up has no such guard.
4. **`autoResumedRef` re-arm.** `components/update-gate.tsx` sets it once and
   never clears it, so a second update in the same session does not auto-resume.
5. **Review 3 remainders** (`docs/REVIEW-3-VERDICT.md`; #1, #7, #8 are fixed).
   Fix now: **#2** `expires_at` in `raw_metadata` + read-time scrub, **#4**
   `sleep_until(expires_at)` arm in the WS handler. Fix soon: **#3** voice notes
   (`ptt` + ogg/opus), **#10** scheduler error classification and backoff,
   **#6** per-message mutex in the three read-modify-write sites, the WS token
   in the query string (desktop + native), **#9** `sync` hint on `Lagged`,
   **#12** limiter sweep, **#11** call the pruners. Accepted, not to build:
   **#5** per-user ntfy topic — document the `MAX_USERS>1` interaction instead;
   WhatsApp `starred` import — ppipac's "Saved" is intentional.
6. **Instagram cannot be linked at all.** `instagram-private-api` 1.46.1 is the
   last release and its `qe/sync` login returns 404; the Graph path exists in
   the bridge but is not offered in the UI. Either replace the private library
   or expose Graph.
7. **Clip Pal profile picture** for a ppipac user — needs user avatars, and the
   server has none.
8. **Kotlin spike** — an experiment in the sibling `ppipac-kotlin` worktree, not
   a plan; the React Native client is still the shipping one.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): the hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; the API serves the same
  folder at `/downloads/*` (`DOWNLOAD_DIR`), so self-update does not depend on
  Caddy. `/dl` redirects to `/downloads/ppipac-mobile-latest.apk`.
- Desktop releases: `desktop-v0.1.0` on GitHub carries only
  `linux-x86_64` (built locally, glibc 2.39). A `desktop-v*` tag builds
  linux-x86_64 (ubuntu-22.04, glibc 2.35), linux-aarch64, macOS arm64/x86_64
  and windows-x86_64 natively, and attaches the archives to that release. The
  desktop app is not in the `/downloads` self-update flow.
- `deploy/.env` is mode `0600`; never commit it.

## Useful docs

- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events.
- `docs/FEATURE-PARITY.md` — Beeper comparison.
- `docs/PARITY.md` — per-surface, per-mode parity matrix + the batch queue.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `docs/DESIGN-LANGUAGE.md` — visual system.
- `brand/INTEGRATION.md` — per-platform brand handoff.
