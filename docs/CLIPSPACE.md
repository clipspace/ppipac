# ClipSpace promises → ppipac status

*Co-created by ai DeepSeek V4.1 Flash 1017*

ClipSpace (`github.com/clipspace/clipspace-web`) is the public-facing promise:
a social network that belongs to the people on it. ppipac is the shipping
implementation of that promise. This page maps each promise to what exists
today, so the showcase site and this repo cannot drift into marketing.

| ClipSpace promise | ppipac today | Where |
| --- | --- | --- |
| **Your space, your people** — small circles, not an algorithmic feed | Chats and accounts from seven sources; a server-local **ppipac lobby** where every account on an instance can talk without WhatsApp, plus private **1:1 ppipac rooms** opened by username. Both are text-only and stay on the instance. | `apps/server/src/local.rs`, `docs/LOCAL-MESSAGING.md` |
| **End-to-end encrypted** | Honest status: **encrypted at rest**, with a vault key derived from the account password (legacy vaults can still use a PIN). The server can read messages while the vault is unlocked, exactly like a self-hosted hub must to sync with bridges. E2EE between people is not shipped. | `apps/server/src/crypto`, `docs/SECURITY.md` |
| **Source available** | Server, web, desktop, mobile and all three bridges are in this repo: FSL-1.1-Apache-2.0 (source-available, converts to Apache-2.0 after two years), except the WhatsApp bridge under AGPL-3.0-or-later. | `LICENSE` |
| **Free forever** | No paid tier, no ads, no telemetry in the clients or the server. | repo-wide |
| **Self-hostable** | One Rust server + SQLite; Docker Compose for the bridges and web; first-run setup asks for the domain and the owner account. | `deploy/`, `docs/ARCHITECTURE.md` |
| **No phone number** | Username + password accounts. Phone numbers only appear when *you* link a WhatsApp account. | `docs/API.md` |
| **Clients everywhere** | Next.js web, pure-Rust iced desktop, Expo/React Native Android (with self-update). iOS is planned. | `apps/` |
| **Works with the networks you already use** | WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook — native where the API allows, local ppipac equivalents (polls, threads, labels) where it does not. Each account can sign in as **you** (Beeper-style user session: MTProto, `xoxc`+cookie, self-bot token, password login) or as a bot; see `docs/USER-SESSIONS.md`. | `services/`, `docs/FEATURE-PARITY.md`, `docs/USER-SESSIONS.md` |

## What the showcase site should say

- ClipSpace is the vision; ppipac is what you can install **now** (beta,
  version 0.4.x).
- Link to the real builds:
  - Android APK: <https://ppipac.solta.tech/downloads/ppipac-mobile-latest.apk>
  - Update manifest: <https://ppipac.solta.tech/downloads/latest.json>
  - Live web app: <https://ppipac.solta.tech>
  - Releases: <https://github.com/clipspace/ppipac/releases>
  - Source: <https://github.com/clipspace/ppipac>
- Do not claim E2EE for the shipping build. Say “encrypted at rest,
  password-derived keys; E2EE is the goal.”
- The beta is reachable over IPv6; external IPv4 is blocked by CGNAT at the
  current host. Put that in a footnote, not in the hero.

## Not yet true

- End-to-end encryption between two ppipac accounts.
- Attachments inside local ppipac rooms (text is copied; media is not).
- Read receipts across accounts, edit/delete fan-out, and typing in 1:1 rooms.
- iOS client.

When one of these ships, update this table and the showcase copy in the same
change.
