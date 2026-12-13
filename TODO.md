# ppipac project status

Last updated: 2026-12-13
Branch: `beta` (0.5.0 native push via FCM, queued messages for a locked vault)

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

### Requested next (open)

The 2026-12-13 batches shipped: appearance modes, native poll voting, effective
mute, Beeper-shaped notifications, the Material 3 progress ring, the rebuilt
FAB, pinned send-scroll, the corrected keyboard inset and offline entry — see
[DONE.md](DONE.md) §"0.5.1c" and §"0.5.1b". What is still open, messaging only:

1. **Chat parity — implementation pass.** The research is done in
   `docs/CHAT-PARITY.md` (WhatsApp) and
   `docs/CHAT-PARITY-DISCORD-INSTAGRAM.md` (Discord, Instagram). Implement
   the rows those documents mark **P0**, starting with the ones that lose
   data or endanger an account: WhatsApp on-demand history backfill,
   disappearing-message expiry, group admin actions and the web mention
   picker; Discord's DM list at startup, history paging, rate-limit queue,
   own-message echo and multi-attachment; Instagram's MQTT realtime, modern
   attachment items, pending inbox, thread history and spam-block handling.
2. **Migrate from Beeper.** `docs/BEEPER-MIGRATION.md` explains why "scan one
   QR and adopt the setup" does not exist on either side (Beeper has no QR
   login) and what a per-network reconnect wizard would have to do instead.
   No code yet.
3. Anything else `docs/CHAT-PARITY*.md` lists as **P0** and is not named
   above.
4. **Kotlin vs. React Native** for mobile is an open decision — the
   `kotlin-spike` worktree is an experiment, not a plan; do not build on it
   until it is chosen.

## What is already done

Shipped batches moved to [DONE.md](DONE.md) so this file stays a list of what is
still open. The short version: the WhatsApp MVP, every 0.4.x release, and
`0.5.0`–`0.5.0c` are all done and described there.

## Next steps

1. `system.auto_update` is still inert for mobile: forced vs. voluntary now
   comes from the manifest's `required` flag (0.4.13), not from a preference.
   Decide whether the setting should mirror the manifest or be retired.
2. Finish 0.5.0: desktop voice recorder (cpal + opus), Web Push (VAPID) next
   to ntfy, restore verification, and enforcement for the remaining pending
   preferences (`archive.keep_*`, `media.*`, `notifications.sound`,
   `notifications.vibration`, `system.auto_update`,
   `system.update_channel`).
3. Close the security-audit run pinned to `38e003f` (findings + report under
   `~/ai_slop/security-audit/ppipac/run-1`) and fix what it confirms.
4. Get the real “Clip Space” page URL/source from Jachym; then merge its
   promises and add release notes, update feed and APK/build links to that page.
5. Keep `latest.json` and `ppipac-mobile-latest.apk` current on every mobile
   release (`/dl` already redirects to the latter).
6. Give the desktop client a preferences panel; it renders none of the 18
   keys today, so auto-lock there follows the server default until one exists.
7. Continue the improvement sweep (see `docs/FEATURE-IDEAS.md`).
8. Resolve public IPv4 for `ppipac.solta.tech` (ISP public IPv4/port
   forwarding or a Cloudflare named tunnel). CGNAT blocks external IPv4;
   IPv6 works today.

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
