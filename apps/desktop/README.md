# ppipac desktop

A native Rust desktop client for ppipac. The UI is built with
[iced 0.14](https://iced.rs) on wgpu. There is no Tauri, no webview, no HTML/JS,
and no Electron. The client talks directly to the ppipac Rust server over HTTP
and WebSocket and performs the vault cryptography locally.

## Downloads

Prebuilt binaries are attached to the GitHub releases:
<https://github.com/clipspace/ppipac/releases?q=desktop-v>.
Current release: **0.2.0** (tag `desktop-v0.2.0`).

| asset | platform | requirements |
| --- | --- | --- |
| `ppipac-desktop-linux-x86_64.tar.gz` | Linux x86_64 | glibc 2.35+ (Ubuntu 22.04+, Debian 12+, Fedora 36+) |
| `ppipac-desktop-linux-aarch64.tar.gz` | Linux arm64 | same glibc floor |
| `ppipac-desktop-macos-arm64.tar.gz` | macOS on Apple silicon | macOS 11+ |
| `ppipac-desktop-macos-x86_64.tar.gz` | macOS on Intel | macOS 11+ |
| `ppipac-desktop-windows-x86_64.zip` | Windows x86_64 | Windows 10+ |

Each asset has a matching `.sha256` file. The archives contain the binary,
`LICENSE`, and a short `README.txt`. `desktop-v0.1.0` ships only the Linux
x86_64 asset, and that one was built on Ubuntu 24.04, so it needs **glibc
2.39**; the supported Linux build is the CI one from `ubuntu-22.04` (glibc
2.35), which every later `desktop-v*` tag produces. Run:

```sh
sha256sum -c ppipac-desktop-linux-x86_64.tar.gz.sha256
tar xzf ppipac-desktop-linux-x86_64.tar.gz
./ppipac-desktop
```

### Install once, update in place

Put the binary in a directory you own, then it can replace itself:

```sh
mkdir -p ~/.local/bin
tar xzf ppipac-desktop-linux-x86_64.tar.gz -C ~/.local/bin ./ppipac-desktop
ppipac-desktop --check-update    # 0 = an update exists, 1 = up to date, 2 = could not check
ppipac-desktop --self-update     # download, verify sha256, replace this binary
```

Both flags run without a display (they are handled before iced starts). The
client also checks on launch — once, in the background, 10 s timeout — and shows
"Update available — vX.Y.Z" in the conversation list header; the same state
lives in Settings → Updates, including a "Check for updates automatically"
switch (on by default). Only `api.github.com` and the release asset it points at
are contacted: no telemetry, no update server of ours.

The update refuses, with a readable error, when the binary sits in a root-owned
directory (`/usr/local/bin` via `sudo`): a running binary can only be replaced
in a directory the user can write to. Move it to `~/.local/bin` (or any
directory you own and have on `PATH`) once, and every later release updates
itself.

The binaries are not code-signed. On macOS, Gatekeeper quarantines a
browser-downloaded binary; clear the flag once with
`xattr -dr com.apple.quarantine ppipac-desktop`. On Windows, SmartScreen shows
an "unknown publisher" prompt (More info → Run anyway). Neither is a missing
dependency.

The release workflow lives in `.github/workflows/desktop-release.yml`. It builds
every platform natively and uploads the archives when a `desktop-v*` tag is
pushed; it can also be run by hand against a tag
(`gh workflow run desktop-release.yml --ref <tag>`). CI attests only what it
built: these runners produce the assets, so a platform is "supported" once its
asset exists on the release page.

```
apps/desktop/
├── Cargo.toml                 # workspace: core + app
├── crates/core/               # no GUI dependencies; builds on headless hosts
│   ├── src/api.rs             # reqwest client, typed errors, media, accounts, polls
│   ├── src/realtime.rs        # tokio-tungstenite WS + backoff
│   ├── src/vault.rs           # Argon2id + XChaCha20-Poly1305 vault
│   ├── src/cache.rs           # rusqlite (bundled) local cache + local organisation
│   ├── src/config.rs          # 0600 desktop.json
│   ├── src/update.rs          # self-update: GitHub releases, sha256, in-place swap
│   ├── src/models.rs          # wire models (chats, messages, polls, accounts)
│   ├── src/sources.rs         # capability matrix, credential forms, account helpers
│   └── src/sync.rs            # idempotent merge + optimistic send
├── crates/app/                # the iced GUI
│   ├── src/app/mod.rs         # Elm state + update loop
│   ├── src/app/view.rs        # all screens
│   ├── src/m3.rs              # M3 baseline tokens: color, type, shape, elevation, state, motion
│   ├── src/theme.rs           # active scheme + iced widget style helpers
│   └── src/qr.rs              # QR, typing-dot, and voice-waveform canvases
```

## Build requirements

Rust 1.100 (the repository pins it in `rust-toolchain.toml`).

The core crate needs only a C toolchain (for bundled SQLite). The GUI crate
needs the native window/render development packages. On Debian/Ubuntu:

```sh
sudo apt install -y build-essential pkg-config libx11-dev libxkbcommon-dev \
  libwayland-dev libxrandr-dev libxi-dev libxcursor-dev libgl1-mesa-dev \
  libegl1-mesa-dev libfontconfig1-dev libfreetype6-dev
```

These packages are Linux-specific. The app itself is cross-platform: iced/wgpu
also builds on Windows and macOS with their respective toolchains. The desktop
does not require OpenSSL; reqwest and tokio-tungstenite use rustls.

## Run

Start a ppipac server first, then:

```sh
cd apps/desktop
cargo run -p ppipac-desktop-app
```

On first launch the app asks for the server origin. The default is
`https://ppipac.solta.tech`. The URL must be reachable from this machine and must
expose the public `/api/v1` API. After saving it you can create an account or
sign in.

The token is stored in the platform config directory
(`~/.config/ppipac/desktop.json` on Linux, `%APPDATA%` on Windows,
`~/Library/Application Support` on macOS) with `0600` permissions. The public
vault document (wrapped DEK + verifier) is stored there so a restart can show
the unlock screen. **The PIN and the unwrapped DEK are never written to disk.**
The DEK lives only in memory while unlocked, is sent to `POST /auth/unlock`,
and is dropped on lock, logout, or a server `vault.locked` event. Use an
`https://` URL for any server that is not on loopback: the unlock request is
only as private as the transport. The app warns in the setup copy but cannot
make an `http://` remote safe.

The HTTP client uses a bearer token. The WebSocket token is in the query string
because browser-style servers cannot set an Authorization header on the
handshake; redact proxy logs for `/api/v1/ws`.

## Test and verify

The core is designed to compile and test without GUI libraries:

```sh
cd apps/desktop
cargo fmt --all --check
cargo clippy -p ppipac-desktop-core --all-targets -- -D warnings
cargo clippy -p ppipac-desktop-app --all-targets -- -D warnings
cargo test -p ppipac-desktop-core
cargo test -p ppipac-desktop-app
cargo build -p ppipac-desktop-app
```

`cargo test -p ppipac-desktop-core` covers the vault roundtrip (including a
known vector generated by the web implementation), wrong PIN/username, wrong
verifier, cache roundtrips (accounts, polls, chat metadata, drafts, stars),
idempotent sync/WS merges, optimistic send reconciliation, config permissions,
capability gating, poll validation/state, account forms, and API
URL/header/status behavior against a local `wiremock` server. No real tokens are
used; every new HTTP route is exercised with mock responses.

The updater is covered without network access: version ordering (including
`0.1.10` > `0.1.9` and pre-release suffixes), asset selection for all five
targets plus the unknown-target error, refusal to replace a binary in a
read-only directory, a sha256 mismatch, and tar.gz/zip unpacking (stored and
deflated) against archives built in the test itself. `crates/core/tests/` parses
a recorded `/releases` body instead of calling GitHub.

## What is implemented

- Server setup with connection test.
- Login, encrypted and plain registration, unlock, lock, logout, session
  restore (locked is the normal resting state).
- Unified inbox: a source rail filters all chats by source, account chips
  filter a source's accounts, and every chat row carries source/account badges.
  Pinned chats sort first; archived, muted, labelled, starred, and draft states
  are stored in the local cache.
- Sources and accounts: the screen is driven by `GET /sources`, including the
  capability matrix and credential field metadata. It supports connect,
  start, stop, logout, rename (PATCH), and delete (DELETE), with per-account
  status and error text. WhatsApp keeps its dedicated pairing screen.
- Workspace: status spine, searchable/filterable chat list (All, Unread,
  Archived, Starred), message search across the local cache, conversation with
  day separators, sender grouping, replies, reactions (display plus a picker),
  edited and deleted markers, view-once placeholders/open/reveal, disappearing
  indicators, and a details drawer.
- Capability-aware composer and message actions. Attach, view-once, polls,
  replies, threads, edits, deletes, and reactions are hidden when the source
  (or account) does not advertise them. WhatsApp remains a source among many.
- Polls: create with question, 2–10 options, multiple choice, anonymous, and
  an optional expiry; native polls show network totals without pretending the
  bot can vote; local polls (including Instagram/Facebook cards) support
  create, vote, close, totals, and voter names where the API allows.
- Threads: Discord/Slack/Matrix thread replies open in a focused thread view;
  the composer sends `thread_id` and the channel list hides thread replies.
- Voice notes: duration, downloaded-file action, optional transcript, and a
  waveform when the bridge supplies a `waveform` array. View-once and
  disappearing semantics are shown honestly.
- Local organisation: pin, archive, mute, labels, drafts, starred messages,
  and JSON conversation export to the local data directory. Deleted content
  stays redacted in search and export.
- WhatsApp: status, pairing QR rendered with a native canvas, expiry countdown,
  connect/reconnect/logout, read-only statuses/channels, disappearing
  indicator, and a log-only call history.
- Composer: Enter sends, Shift+Enter newline, reply/edit previews, drag-and-drop
  or path attachment, real multipart upload progress, one attachment per
  message, view-once toggle, optimistic send with failed/retry state, and
  per-chat draft restore.
- Media: thumbnail first then full image; in-memory and on-disk cache;
  placeholders for video/audio/document/sticker; 410/Gone handling.
- Settings: account, honest storage-mode explanation, lock behavior, reduce
  motion, color scheme, updates, server URL, danger zone.
- Self-update: one non-blocking check on launch (10 s timeout, switchable),
  a single quiet line in the conversation list header, and the same state in
  Settings → Updates. `--check-update` and `--self-update` do the same headless.
  The archive is verified against its published sha256 before anything is
  unpacked, then renamed over the running binary (on Windows the old one is
  moved aside and removed on the next start).
- Realtime: one WebSocket subscription with exponential backoff, 25 s keepalive,
  sync-on-reconnect, no polling. Account, poll, connection, and QR events are
  merged into the cache; initial cache hydration happens before bootstrap.
- Motion: iced `Animation` + `window::frames()` for rail expansion, drawer
  slide, message arrival, QR reveal, view-once open, and typing dots. The
  reduce-motion setting (and all animation) is bypassed when enabled.

## Known limits (honest beta notes)

- The desktop follows `docs/BETA-CONTRACT.md`. It does not invent a source
  that the server has not published. If `/sources` or `/accounts` is missing,
  the screen says so and falls back to the built-in capability matrix.
- The self-update is verified on Linux only. The Windows path (rename the old
  `.exe` aside, move the new one in, delete the old copy on the next start) and
  macOS Gatekeeper behaviour for a replaced binary are not exercised here; the
  code is in `crates/core/src/update.rs` and is a direct transcription of those
  platform rules.
- Instagram/Facebook need Meta apps, permissions, and app review; Discord,
  Slack, and Telegram need bot/app tokens; Matrix needs a homeserver token.
  The client never labels an account connected unless the server says so.
- `POST /messages/:id/reactions` is not in the public beta contract. The
  picker is shown only where the source supports reactions; if the server has
  no endpoint the client reports that reactions are display-only instead of
  pretending the reaction was sent.
- Native poll voting is not offered. A bot usually cannot vote as a human.
  Local poll totals live in ppipac; the bridge may only post a readable summary.
- Voice playback, seek, and speed control are **not** implemented: there is no
  audio backend dependency (the development host has no ALSA), so the client
  shows duration, waveform metadata when supplied, download, and transcript.
  It does not pretend to play audio.
- WhatsApp statuses/channels are read-only and only appear when the bridge
  reports them. Calls are log-only; the client never places or answers calls.
- There is no native file-picker dependency. Attach uses drag-and-drop or a
  path field, deliberately avoiding GTK-only dependencies.
- Video, audio, documents, and stickers render as placeholders rather than
  players. Images render from thumbnails/full bytes.
- The message list paginates at 50 with “Load older”; it is not virtualized.
- The local SQLite cache stores message JSON so the UI hydrates instantly. It
  is cleared on logout, but it is not encrypted at the cache layer; use a disk
  with full-disk encryption if the machine itself is untrusted while the app is
  closed. Local labels, stars, and drafts live in that cache.
- Pin/archive/mute/labels are desktop-local; there is no server endpoint for
  them in the beta contract. They are not synced to other clients.
- Account deletion is not part of phase 1 for the user account; bridge account
  deletion is supported.
- Google Drive encrypted backups are Web + Mobile UI only for now; the desktop
  client does not have a Drive backup settings screen yet (the server endpoints
  are shared).
- This development host is headless, so the GUI was compiled and type-checked
  but not launched. No screenshots are included.

## Fonts and visual system

The desktop client uses the pure Material Design 3 baseline palette and type
scale (see `docs/M3-DESIGN.md` and `crates/app/src/m3.rs`). Only one user
setting exists: Color scheme (`System`, `Light`, `Dark`; `System` follows the
live OS appearance and falls back to Light when unknown). All five legacy
appearance palettes and their bundled brand fonts are removed; text uses
iced's system sans-serif fallback with the M3 type roles (weights 400/500) and
no font CDN or bundled TTF is needed. Motion uses the M3 easing/duration tokens
and respects the Reduce motion switch in Settings. Known M3 residuals in 0.2.0:
no ripple, focus ring or hover scale; OS-level reduced-motion is not wired;
typography letter-spacing/tracking tokens are not applied yet.
