# ppipac project status

Last updated: 2026-12-17
Branch: `beta` (0.6.18: gallery picker and save, Instagram direct login, honest Discord/Instagram account errors)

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

1. **Raw Instagram cookie import.** A plain `sessionid` cookie is not
   supported: the bridge would have to build the cookie jar, device data and
   the `IGT` authorization header from it. Importing the serialized
   `instagram-private-api` session already works.
2. **SMS source.** Blocked on a real number and gateway; reading the SMS OTP
   would additionally need a native module.
3. **The remaining parity batches** in `docs/PARITY.md` §10 (B1–B15), in rank
   order; most wait for one reference screenshot each.
4. **`autoResumedRef` re-arm.** `components/update-gate.tsx` sets it once and
   never clears it, so a second update in the same session does not auto-resume.
5. **Review the "fix soon" items** in `docs/REVIEW-3-VERDICT.md` (#2, #4 and
   the rest of the list).
6. **Device-check the native flows.** The 0.6.13 notification service (inline
   reply, stacking, group icon), the 0.6.14 Instagram WebView login and
   Discord hCaptcha sheet, the 0.6.15 inline video player, the 0.6.16
   pinch-zoom toggle, passkey sign-in and upload progress ring, and the 0.6.17
   group-icon/stale-action notification fix are reviewed and unit-tested only;
   nobody has run them on a phone yet.
7. **Device-check group administration and the chat keyboard gap.** The bridge
   routes, the server authorisation and the sheet helpers are unit-tested, but
   promoting/removing a member, the announce/locked/approval toggles and
   leaving a group still need one pass on a real group. The composer-to-keyboard
   gap fix (`chatKeyboardPadding`, one inset owner in the chat screen) is
   likewise only verified by unit tests — it needs an actual IME.
8. **Device-check view-once, the honest tick and the 0.6.17 offline fixes.**
   Baileys 7.2.3 and the server's acked-only tick are unit-tested; whether a
   view-once photo really arrives and a grey tick stops lying needs a real
   WhatsApp account. Opening the vault in airplane mode and skipping a repeated
   pending-bundle download are likewise device checks.
9. **Direct Discord password re-login.** Re-logging in an existing dead Discord
   account with a password without deleting it first is not wired through the
   API.
10. **Wi-Fi-only update downloads.** The setting/mode for only downloading
   updates over Wi-Fi is still not implemented.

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
