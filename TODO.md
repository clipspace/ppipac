# ppipac project status

Last updated: 2026-12-14
Branch: `beta` (0.6.1: bridge events and ticks, pairing code UX, clipboard paste, bolder ring)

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

1. **WhatsApp pass 2.** WhatsApp mode is still colour-only for links,
   mentions, sender names, reactions, day chips, the FAB and the chat header.
   `components/appearance-preview.tsx` still hardcodes the 10/8/11 bubble
   padding instead of reading the variant.
2. **Incoming-message anchor.** Sending at the tail pins to the newest bubble;
   a message *arriving* while the reader is scrolled up has no such guard.
3. **`autoResumedRef` re-arm.** `components/update-gate.tsx` sets it once and
   never clears it, so a second update in the same session does not
   auto-resume.
4. **LID vs. phone-JID chat duplication.** One WhatsApp account stored 39
   `@lid` chats, 8 duplicate 1:1 pairs and one history split 272/44; the
   canonicalisation in 0.6.1 keeps events attached but does not merge the rows.
5. **Instagram.** It cannot be linked at all: `instagram-private-api` 1.46.1 is
   the last release and its `qe/sync` login returns 404. Replace the private
   library or expose the Graph path that exists in the bridge but is not offered
   in the UI.
6. **Clip Pal profile picture** for a ppipac user — needs user avatars, and the
   server has none.
7. **Kotlin vs. React Native** for mobile — open decision; the `kotlin-spike`
   worktree is an experiment, not a plan.

## Deployment notes

- Public hostname: `ppipac.solta.tech` (IPv6 works; IPv4 blocked by CGNAT).
- Temporary quick tunnel (IPv4): the hostname changes on restart; read it from
  `docker logs ppipac-tunnel | grep trycloudflare`.
- Server `127.0.0.1:18090`, WhatsApp bridge `18091`, web `18092`,
  chat bridge `18101`, Meta bridge `18102`.
- Downloads: `/home/jachym/web/site/downloads`; the API serves the same
  folder at `/downloads/*` (`DOWNLOAD_DIR`), so self-update does not depend on
  Caddy. `/dl` redirects to `/downloads/ppipac-mobile-latest.apk`.
- `deploy/.env` is mode `0600`; never commit it.

## Useful docs

- `docs/BETA-CONTRACT.md` — multi-source/account/poll contract.
- `docs/API.md` — public API and WS events.
- `docs/FEATURE-PARITY.md` — Beeper comparison.
- `docs/FEATURE-IDEAS.md` — ranked feature backlog.
- `docs/SECURITY-REVIEW.md` — security findings.
- `docs/DESIGN-LANGUAGE.md` — visual system.
- `brand/INTEGRATION.md` — per-platform brand handoff.
