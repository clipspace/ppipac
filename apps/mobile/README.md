# ppipac mobile

The phone client for ppipac, built with Expo SDK 58, React Native 0.88, Expo
Router and TypeScript. It talks to the same self-hosted server as the web and
desktop clients through `@ppipac/client-core` and `@ppipac/contracts`.

The look is **pure Material Design 3 baseline** (`docs/M3-DESIGN.md`), shared
with web and desktop; the only appearance setting is **Color scheme**
(`System` / `Light` / `Dark`, default System, Light fallback). Legacy looks
(YORD/ppipac/Beeper/Instagram/WhatsApp), wallpapers, avatar shapes, emoji-only
backgrounds and appearance galleries are removed. The app is the primary
client and also hosts the Android SMS gateway module.

This branch carries the multi-source beta: WhatsApp, Telegram, Discord, Slack,
Matrix, Instagram, Facebook and SMS share one inbox, and the UI only offers
actions each source advertises. The `main` branch remains the WhatsApp-first
MVP.

## What works

- Setup: server URL, connection test (`/api/v1/health`), saved locally.
- Auth: register (encrypted vault or plain), login, unlock, lock, logout,
  session restore. The vault is made on the device with Argon2id +
  XChaCha20-Poly1305; the PIN never leaves it. Only the wrapped vault is stored.
- Chat list: FlashList, search, unread/archived/starred filters, relative
  times, a source rail and account switcher, source/account badges, one compact
  status strip (vault / accounts / sync) that opens a sheet. WhatsApp remains
  one source among many.
- Accounts: `/api/v1/sources`-driven connect forms per source, credential
  fields with status/error, start, stop, logout, rename and delete. A 404 from
  an older server is remembered and explained instead of retried forever.
- Google Drive encrypted backups: connect/disconnect own Drive (`drive.file`
  OAuth via server), auto/manual backup toggle, include-media and retention
  settings, backup list; shows `drive_not_configured` until the server has
  Google OAuth credentials. Archives are encrypted with the vault; restore is
  manual (server doc).
- Conversation: inverted FlashList, grouped messages, day separators, replies,
  reactions, edits, deleted messages with reveal, view-once media, image
  thumbnails and full view, other media download/share, 50-message paging,
  typing indicator, read receipts, optimistic send/retry.
- New chat: unified directory search across sources, SMS row, device contacts
  and ppipac fallback.
- Polls: create a poll (question, 2–10 options, multiple, anonymous, expiry),
  render native or local poll state, vote on local and supported native polls
  (WhatsApp, Instagram user mode), close where allowed, show totals and voter
  names including anonymous polls where the API allows.
- Threads: reply within a thread on Discord, Slack and Matrix; existing
  replies are collected from the loaded log, with an optional thread-history
  endpoint when the server has one.
- Chat actions beyond WhatsApp: reaction picker and chips (including a custom
  emoji palette editor), thread replies, edit/delete gated by capability,
  in-conversation search over loaded messages, per-chat notification levels
  (`all`/`mentions`/`none`), and a text export of the loaded conversation
  through the share sheet.
- Instagram: caption grouping for split media+caption rows, native DM poll
  read/vote gating, safe localized send-error copy, JPEG photo conversion,
  composite group avatars, shared post/reel carousel viewer and inline reel
  playback.
- Message context: optional transcripts for voice notes, disappearing-message
  countdowns when the bridge supplies expiry metadata, channel badges, call
  rows/fallback Call action and the existing view-once open/consume/archive flow.
- Devices and sources: Android SMS gateway setup (permissions/SIM/history
  import/new SMS/send/receive, text only), custom in-app camera for photo and
  video, and a per-source capability-gated connect flow.
- Experimental feed (Settings → Experimental, opt-in): Instagram + TikTok
  curated feed via oEmbed, mix algorithm, likes/send/gestures/save-to-phone,
  cache/media LRU and TikTok chats WebView fallback. Mobile-only for now; web
  and desktop parity is tracked in docs/CLIENT-PARITY.md.
- Notifications: Android notification service with inline reply (confirmed only
  after send result), Beeper-style previews, per-chat notification levels and
  in-app gating; foreground in-app banners for active chats.
- Performance/data: data-saver auto-download/save prefs, compact sync params,
  raw_metadata trimming, media cache GC, parallel auth/lazy locales and faster
  boot.
- Device-local extras: drafts are saved per chat, and chats can be starred,
  pinned or labelled on this phone. These stay on the device; the beta API has
  no write endpoints for them.
- WhatsApp: pairing screen with QR from the WebSocket, expiry countdown,
  connected state, unlink; bridge status and errors are honest.
- Settings: color scheme (System/Light/Dark), Google Drive backups, accounts,
  storage mode, vault lock, server address, WhatsApp, SMS, sync, experimental
  feed, danger zone.
- One bootstrap at launch, then the WebSocket. A delta sync runs after
  reconnect and on foreground; nothing polls.
- Query cache is persisted and hydrated before the workspace renders, so a
  cold launch paints the last conversation list immediately and revalidates in
  the background. Locking and signing out purge message bodies from the cache.

### Beta source limits

These are the same limits the app shows in the connect flow and details sheet.

- **WhatsApp** — the original bridge. One number per account, threads are not
  available, and chats keep `account_id: null` until migrated.
- **Telegram** — a bot cannot vote in native polls or read other bots' messages;
  it only sees chats it has been added to.
- **Discord** — the bot only sees invited channels and cannot vote in native
  polls. Read receipts and voice are partial.
- **Slack** — needs a bot token and an app token (Socket Mode). No native poll
  API and no typing indicator, so ppipac uses local polls and hides typing.
- **Matrix** — needs a homeserver URL and access token. Native polls use
  MSC3381 and may not render on older homeservers.
- **Instagram** — personal DMs use the unofficial private API (ban risk);
  Graph requires a Meta app, a professional account, permissions and app
  review. Threads, edits and creating native polls are not exposed; DM poll
  read/vote and replies/quotes are supported. Typing is not exposed.
- **Facebook** — Messenger requires a Meta app, a Page, permissions and app
  review. Threads, edits and native polls are not exposed.
- **SMS** — text only through this Android phone's SIM (no MMS, RCS, media,
  reactions or polls); needs a new APK with the native SMS module and Android
  permissions.

## Requirements

- Node 20.19 is what this repo declares. Expo SDK 58's CLI asks for Node
  >=22.13 and prints a warning on 20.x; the app still typechecked, exported and
  ran in this environment. Use Node 22 LTS if you can.
- npm 9+. This is an npm workspace. Do not use pnpm.
- Expo Go on the phone, matching SDK 58.
- A reachable ppipac server, and `@ppipac/contracts` / `@ppipac/client-core`
  built (`npm run build --workspace @ppipac/contracts`, same for client-core) if
  their `dist/` folders are missing.

## Install and run

From the repository root:

```sh
npm install
cd apps/mobile
npx expo start
```

Or from the root: `npm run start --workspace @ppipac/mobile`.

Scan the QR with Expo Go (Android) or the Camera app (iOS). The phone and the
computer running Expo must be able to reach each other. If they are on different
networks, run Tunnel mode for Metro (`npx expo start --tunnel`) but still enter
the server's real address in the app.

### Server address

The app is a native client: there is no CORS layer, but the URL must be
reachable from the phone.

- Android emulator: `http://10.0.2.2:8080` (the default).
- iOS simulator: `http://localhost:8080`.
- Physical phone: `http://<computer-LAN-IP>:8080`, for example
  `http://192.168.1.20:8080`, or the machine's Tailscale address.
- Remote: put the server behind HTTPS (Caddy, nginx, Tailscale Serve). Use plain
  HTTP only on a trusted local network; the session token travels with requests.

Make the server listen on all interfaces, not loopback only. In the server's
environment set `BIND_ADDR=0.0.0.0` (or the project's equivalent) and allow the
port through the host firewall. Keep `/internal/*` and the bridge port off the
public network. `EXPO_PUBLIC_SERVER_URL` can pre-fill the setup field
(`.env.example`), but the value is still stored and validated on the device.

## Validation performed

```sh
cd apps/mobile
npx tsc --noEmit                      # passes
npx vitest run                        # full suite passes (2314 tests)
npx expo export --platform web        # passes, static bundle in dist/
npx expo-doctor                       # 20/20 checks pass
```

The beta tests cover capability gating, source/account normalisation, poll
validation/totals/expiry/voting, thread collection, reaction toggling and chat
filters. They run against the pure `lib/beta.ts` helpers with no React or
network.

A Playwright smoke run against a local mock server covered setup, login,
unlock (real Argon2id vault), chat list, conversation, details sheet, message
actions, send, view-once lightbox and the status sheet at 390px and 320px. The
mock server is not part of the repository. The beta paths were checked with
TypeScript and the static web export, not against a live beta server.

## Architecture

```
app/
  _layout.tsx            M3 scheme/splash, providers, gesture root, stack
  index.tsx              session/setup/lock redirect + server-unreachable screen
  setup.tsx              server URL and connection test
  (auth)/login|register|unlock
  (app)/index           unified inbox: source rail, account filter, filters
  (app)/chat/[id]       conversation, polls, threads, search, export
  (app)/accounts        sources/accounts, credential forms, lifecycle actions
  (app)/settings        account and controls
  (app)/connect         WhatsApp pairing (modal)
components/
  chat-row              source/account badges, unread, draft, pin/star/labels
  source-rail           source filter and account switcher
  composer              capability-aware attach/poll/view-once actions
  poll-card             native/local polls, vote, close, totals
  poll-composer         question/options/multiple/anonymous/expiry
  thread-sheet          loaded thread replies and thread reply composer
  voice-note            waveform, duration, transcript, external open
  in-app-notice         foreground new-message banner
  message-row           messages, media, polls, reactions, thread links
  message-actions-sheet capability-gated reply/edit/delete/react/thread
  media-view            images, files, view-once, voice notes
  details-sheet         source/account status, export, device-local prefs
  ui/                   text, buttons, fields, sheet, icons, notice, rules
lib/
  settings.ts           server URL (kv-store) + session token (SecureStore)
  auth.tsx              session, vault, DEK in memory, 401/423 handling
  api.ts                typed facade, beta endpoints, old-server fallbacks
  beta.ts               pure sources/capabilities/polls/threads/reactions
  beta.test.ts          vitest coverage for the pure helpers
  use-beta.ts           sources/accounts queries and cache helpers
  local-prefs.ts        device-local drafts, stars, pins and labels
  query.ts              TanStack Query + SQLite persistence + cache helpers
  realtime.tsx          one WebSocket, cache patches, accounts/polls, notice
  sync.ts               /bootstrap, /sync?since=, fallback to /chats
  message-cache.ts      pure optimistic/pagination cache transforms
  conversation.ts       inverted-list grouping and day separators
  media.ts              authenticated images, pickers, download/share
```

The token is in SecureStore under `ppipac.session` (web smoke builds fall back
to `sessionStorage`, never `AsyncStorage`). The DEK exists only in a ref inside
`AuthProvider`; it is zeroized on lock, logout and provider teardown. The server
can read content while the vault is unlocked — the UI says so rather than
implying end-to-end encryption.

## Performance notes

- One `GET /bootstrap` on launch, then WebSocket hints. `/sync?since=` only on
  reconnect/foreground. Fallback to `/chats` + `/whatsapp/status` if a server
  does not have `/bootstrap` yet.
- FlashList v2 is used for both lists. v2 measures rows automatically;
  `estimatedItemSize` was removed from its API, so it is not passed. Rows are
  memoized and keyed by stable ids.
- Messages load 50 at a time via `before` cursors. No full-history fetch.
- Thumbnails use `expo-image` with an `Authorization` header and memory+disk
  cache; full images load only when opened. Web uses authenticated object URLs.
- The query cache lives in `expo-sqlite/kv-store` on device, hydrates before
  first paint, and is written with a short debounce.
- Typing is sent at most once per burst and cleared 1.5s after the last key.
  Read receipts go once per conversation open/foreground, not per message.

## Motion

Reanimated 4 worklets throughout: message fade/scale on arrival, layout
transitions for the message log, swipe-to-reply via Gesture Handler, a custom
Reanimated bottom sheet (drag-to-close, backdrop, spring), typing dots with a
repeat, QR fade/zoom, and haptics on send/lock. `useReducedMotion` disables
entrance and loop animation; there are no ambient background loops.

## Native builds

This folder intentionally has no committed `ios/` or `android/` directory. Expo Go
can run everything used here. A standalone APK/IPA needs EAS or a local native
toolchain.

EAS (cloud, easiest):

```sh
npx eas-cli@latest build --platform android --profile preview   # APK
npx eas-cli@latest build --platform ios --profile production
```

Local Android release APK (JDK 17, Android SDK 36, NDK 27.1.12297006, CMake
3.22.1):

```sh
npx expo prebuild --platform android --no-install
node scripts/sync-android-icons.mjs   # after any change under assets/
cd android
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > local.properties
./gradlew assembleRelease
# app/build/outputs/apk/release/app-release.apk
```

`android/` is a gitignored prebuild artifact and Expo only writes the launcher
and splash mipmaps during `prebuild`. Re-run `scripts/sync-android-icons.mjs`
after changing `assets/icon.png`, the adaptive layers or the splash mark,
otherwise the APK keeps the previous artwork (this is how 0.4.9 shipped the old
`pp` icon). The same script writes the alternate launcher icons
(`ic_launcher_brass`, `ic_launcher_mono`) and their previews
(`assets/icon-brass.png`, `assets/icon-mono.png`) used by Settings → This device
→ App icon. The manifest aliases come from `plugins/with-app-icons.js`, so a
fresh prebuild keeps them; the Kotlin switch lives in `modules/app-icon`.

### Self-update

A standalone Android build updates itself from the user's own server. At launch
and whenever the app returns to the foreground it fetches
`<server>/downloads/latest.json`:

```json
{
  "version": "0.2.2",
  "versionCode": 5,
  "apk_url": "https://ppipac.example/downloads/ppipac-mobile-latest.apk",
  "sha256": "…",
  "notes": "What changed",
  "required": false
}
```

If `versionCode` is greater than the running build, the app offers the update.
`required` defaults to `true`: those builds download automatically, show a real
progress bar with downloaded/total megabytes, cannot be swiped away, and block
the app until Android's installer has run - there is no "later". The 45-second
stall watchdog turns a dead connection into a visible retry, and if the install
is canceled the sheet keeps an "Open installer again" button.

Set `"required": false` for a cosmetic drop (icon, copy, a new optional
screen). The sheet is dismissible, nothing downloads until **Install update**
is tapped, and **Later** hides it for three days or until a newer build
appears. Never mark a release optional when older clients would lose
compatibility with the server.

Android always shows one confirmation for installing an unknown app, so grant
ppipac the "install unknown apps" permission once. The download and manifest
come only from the configured ppipac server; nothing is fetched from a
third-party update service. Expo Go and the
web preview cannot replace themselves and skip the check entirely.

Self-update is enabled when the app runs a production Android bundle with the
real package id (`dev.ppipac.mobile`) and a package id other than Expo Go's.
It deliberately does not read `Constants.executionEnvironment`: expo-constants
hard-codes that to `bare` for Android builds without `expo-updates`, which
silently disabled updates in every released APK before 0.4.9. Settings → Updates
shows the running build and a link to `<server>/dl` as a manual fallback.

### JavaScript updates

Most releases only change screens, copy or styles, and a new APK for those is
overkill: the universal APK was 116 MB and even an arm64-only one is ~41 MB.
The app ships `expo-updates`, so those releases are a Hermes bundle (~6 MB)
plus a few images and apply without Android's installer.

`app.json` holds the update URL and `runtimeVersion`:

```json
"runtimeVersion": "0.4.20",
"updates": {
  "url": "https://ppipac.solta.tech/api/v1/updates/manifest",
  "enabled": true,
  "checkAutomatically": "ON_LOAD",
  "fallbackToCacheTimeout": 0
}
```

Publish a JavaScript-only release (about 7 MB) with:

```sh
DOWNLOAD_DIR=/home/jachym/web/site/downloads node scripts/publish-ota.mjs
```

The script exports the Android bundle, writes the protocol-v1 manifest and
copies every file under `downloads/ota/<runtimeVersion>/android/`. The server
serves that manifest at `/api/v1/updates/manifest` (`apps/server/src/updates.rs`)
and Caddy serves the bundle/assets as immutable files. Settings → Updates shows
whether the running JavaScript came from the build or from an update, and
"Check for updates" can fetch and restart immediately.

`expo-updates` checks at launch (`ON_LOAD`); `UpdateGate` adds a check when the
app returns to the foreground and once an hour in a long session. A downloaded
bundle starts on the next launch, with Expo's anti-bricking rollback if it
crashes twice.

`fallbackToCacheTimeout` stays `0`: a cold start must not wait seconds for a
~7 MB bundle that a mobile link rarely finishes in that window. The supported
way to apply an update in the same session is Settings → Updates → *Check for
updates*, which downloads the bundle and offers **Restart now**; the same sheet
appears by itself as soon as a bundle is waiting. `UpdateGate` reads
`useUpdates().isUpdatePending`, so a bundle fetched during launch (before the
screen mounted) is surfaced instead of only applying on some future cold start.

The runtime rule is the other half of "it will not update": a bundle is only
served to the APK whose `runtimeVersion` matches, so a build on `0.5.0` never
receives the `0.6.0` JavaScript even when the APK feed advertises `0.6.0`.
Settings → Updates prints the running runtime, the short `updateId`, whether
the last check found anything, and — if the newest APK is newer — "this build
is too old for the current JavaScript. Install APK x.y.z". Read that line
before assuming the updater is broken.

The update URL is compiled into the APK (it must be fixed for rollback to be
safe), so JavaScript updates always come from `ppipac.solta.tech` even when the
account is pointed at a LAN or Tailscale server. The APK feed, by contrast,
follows the configured server.

Bump `runtimeVersion` **together with** `versionCode` whenever native code
changes; a bundle is only offered to the APK whose runtime version matches.
Keep the previous runtime's OTA directory for one release so devices that have
not installed the new APK keep getting fixes.

The project enables the New Architecture (`newArchEnabled`) because Reanimated 4
requires it. For testing against a local `http://` server, the generated release
manifest must allow cleartext traffic (the test build script patches
`android:usesCleartextTraffic="true"`); for anything beyond a trusted LAN use
HTTPS and leave cleartext disabled. `eas.json` has `development`, `preview`
(Android APK) and `production` profiles.

### Automatic unlock and quick unlock

An encrypted vault would otherwise ask for the account password after every
lock, which means Argon2id every time. So after a successful unlock the app
copies the DEK into the OS keystore, and the next launch sends it to
`POST /auth/unlock`:

- **Automatic unlock** (on by default) — the phone opens straight to the inbox.
  Settings → **Quick unlock** → *Ask for the password on launch* turns it off.
  An explicit **Lock** drops the copy, so the next launch asks once.
- **Quick PIN** — 4–12 digits seal a copy of the key with Argon2id. Five wrong
  tries delete it; the account password always works.
- **Fingerprint / face / device PIN** — the key sits behind the OS prompt
  (Android Keystore / iOS Keychain via `expo-secure-store`).

Every path still sends the DEK to `POST /auth/unlock`, so the server verifies it
before any content is readable. This is a convenience, not a second factor:
anyone who can pass the device lock and the quick PIN, or who can read the
keystore, can unlock. Signing out, a 401, five wrong quick PINs, or switching
servers deletes the saved key. Web and desktop do not offer it. See
`docs/SECURITY.md`.

## Testing on a phone

1. Start the server on an address the phone can reach. On a Tailscale/LAN host,
   set `BIND_ADDR=0.0.0.0` (or the Tailscale IP) and a free port, for example
   `PORT=18090`, `INTERNAL_URL=http://127.0.0.1:18090` (`MAX_USERS=0` or unset
   for unlimited accounts).
2. Start the bridge with the same `BRIDGE_TOKEN`. Use `MOCK_WHATSAPP=1` for a UI
   test without WhatsApp, or `MOCK_WHATSAPP=0` for real pairing.
3. Install the APK (allow installation from unknown sources) and open the app.
4. Enter the server URL in the setup screen, e.g.
   `http://100.x.y.z:18090`, and press **Test connection**.
5. Create the first account. It becomes the owner; registration is unlimited
   by default (`MAX_USERS=0`), or capped by a positive `MAX_USERS`.
6. For real WhatsApp, open **Connect WhatsApp**, scan the QR, and test text,
   media, edit/delete, deleted reveal, and view-once.

The test APK allows cleartext HTTP for a local/Tailscale server. For anything
beyond a trusted LAN, use HTTPS and leave cleartext disabled.

## Known gaps

- Voice notes can be recorded/sent/received; inline audio playback with seek and
  speed still uses the system audio app on this build (adding an audio player
  dependency is future work).
- Native Android notifications are implemented (with inline reply); release
  `342c795` (0.8.0 / versionCode 59 / runtime 0.8.0) is published with the M3
  native config/splash/Kotlin colors and the latest native modules (SMS/
  camera/NotificationReply/image-manipulator; install APK 59 manually, then
  Wi-Fi OTA). Foreground in-app banners still cover the active app.
- Reaction and thread-history writes use `/messages/:id/reactions` and
  `/messages/:id/thread`; if an older server answers 404 the UI says so; thread
  replies still send through the documented `thread_id` field.
- Native poll voting is capability-gated per source (WhatsApp, Instagram user
  mode); Telegram, Discord and Matrix bots cannot vote as a human. The card
  shows network totals and points to the source where voting is unsupported.
- Pin, star, labels, snoozes and drafts are device-local; archive/read-state and
  per-chat notification levels now use server fields.
- WhatsApp statuses, channels and full protocol calls have no public endpoint in
  this beta (only the quick fallback Call button + call rows/notifications).
  Channel chats get a badge; disappearing-message countdowns appear when the
  bridge supplies `expires_at`/`ephemeral`.
- Pure M3 baseline, Drive backup UI and the earlier parity surfaces (mute
  levels, New chat, `@all` picker, Instagram caption grouping/errors, custom
  emoji palette) shipped on web/desktop; remaining gaps (web/desktop partial
  "Seen by", sync params, IG carousel, desktop avatars/Drive UI) are tracked
  in `docs/CLIENT-PARITY.md`.
- Instagram/Facebook require Meta apps, permissions and app review; Discord,
  Slack and Telegram need bot/app tokens; Matrix needs a homeserver token. The
  connect screen says this rather than showing a fake connected state.
- Video and documents use the custom `expo-video` player / system share/open
  sheet; inline Instagram reels play through `expo-video`. Voice playback still
  lacks seek/speed controls in the in-app card (see above).
- Read/typing calls tolerate 404/405 from older servers. Polls, accounts and
  thread history also fall back gracefully, but an old server has no such data.
- Plain user accounts cannot be converted to encrypted in-app, and the user
  account itself cannot be deleted because the API does not expose it. Bridge
  accounts can be deleted (credentials are removed on the server).
- The persisted chat list (titles, previews) remains on disk between launches.
  Message bodies are purged on lock; device disk encryption is still part of the
  threat model.
- The web export is a bundling smoke test, not a supported target. SQLite has a
  localStorage fallback there; use the phone app for real use.
