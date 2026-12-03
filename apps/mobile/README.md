# ppipac mobile

The phone client for ppipac, built with Expo SDK 58, React Native 0.88, Expo
Router and TypeScript. It talks to the same self-hosted server as the web and
desktop clients through `@ppipac/client-core` and `@ppipac/contracts`.

The design carries the web system onto a phone: cool paper (#E8ECE4), ink
(#17211A), moss metadata, one signal amber for attention, fine rules instead of
cards, Familjen Grotesk for the interface and Literata for message text.

## What works

- Setup: server URL, connection test (`/api/v1/health`), saved locally.
- Auth: register (encrypted vault or plain), login, unlock, lock, logout,
  session restore. The vault is made on the device with Argon2id +
  XChaCha20-Poly1305; the PIN never leaves it. Only the wrapped vault is stored.
- Chat list: FlashList, search, unread filter, relative times, WhatsApp/Local
  source, one compact status strip (vault / WhatsApp / sync) that opens a sheet.
- Conversation: inverted FlashList, grouped messages, day separators, replies,
  reactions, edits, deleted messages with reveal, view-once media, image
  thumbnails and full view, other media download/share, 50-message paging,
  typing indicator, read receipts, optimistic send/retry.
- WhatsApp: pairing screen with QR from the WebSocket, expiry countdown,
  connected state, unlink; bridge status and errors are honest.
- Settings: account, storage mode, vault lock, server address, WhatsApp, sync,
  danger zone.
- One bootstrap at launch, then the WebSocket. A delta sync runs after
  reconnect and on foreground; nothing polls.
- Query cache is persisted and hydrated before the workspace renders, so a
  cold launch paints the last conversation list immediately and revalidates in
  the background. Locking and signing out purge message bodies from the cache.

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
npx expo export --platform web        # passes, static bundle in dist/
npx expo-doctor                       # 20/20 checks pass
```

A Playwright smoke run against a local mock server covered setup, login,
unlock (real Argon2id vault), chat list, conversation, details sheet, message
actions, send, view-once lightbox and the status sheet at 390px and 320px. The
mock server is not part of the repository.

## Architecture

```
app/
  _layout.tsx            fonts, splash, providers, gesture root, stack
  index.tsx              session/setup/lock redirect + server-unreachable screen
  setup.tsx              server URL and connection test
  (auth)/login|register|unlock
  (app)/index           chat list
  (app)/chat/[id]       conversation
  (app)/settings        account and controls
  (app)/connect         WhatsApp pairing (modal)
components/              chat rows, messages, composer, media, sheets, UI
lib/
  settings.ts           server URL (kv-store) + session token (SecureStore)
  auth.tsx              session, vault, DEK in memory, 401/423 handling
  api.ts                typed facade over client-core ApiClient
  query.ts              TanStack Query + SQLite persistence + cache helpers
  realtime.tsx          one WebSocket, cache patches, typing/presence, QR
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
cd android
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > local.properties
./gradlew assembleRelease
# app/build/outputs/apk/release/app-release.apk
```

The project enables the New Architecture (`newArchEnabled`) because Reanimated 4
requires it. For testing against a local `http://` server, the generated release
manifest must allow cleartext traffic (the test build script patches
`android:usesCleartextTraffic="true"`); for anything beyond a trusted LAN use
HTTPS and leave cleartext disabled. `eas.json` has `development`, `preview`
(Android APK) and `production` profiles.

## Testing on a phone

1. Start the server on an address the phone can reach. On a Tailscale/LAN host,
   set `BIND_ADDR=0.0.0.0` (or the Tailscale IP) and a free port, for example
   `PORT=18090`, `INTERNAL_URL=http://127.0.0.1:18090`, `MAX_USERS=1`.
2. Start the bridge with the same `BRIDGE_TOKEN`. Use `MOCK_WHATSAPP=1` for a UI
   test without WhatsApp, or `MOCK_WHATSAPP=0` for real pairing.
3. Install the APK (allow installation from unknown sources) and open the app.
4. Enter the server URL in the setup screen, e.g.
   `http://100.x.y.z:18090`, and press **Test connection**.
5. Create the first account. It becomes the owner; registration is limited by
   `MAX_USERS` (default 1).
6. For real WhatsApp, open **Connect WhatsApp**, scan the QR, and test text,
   media, edit/delete, deleted reveal, and view-once.

The test APK allows cleartext HTTP for a local/Tailscale server. For anything
beyond a trusted LAN, use HTTPS and leave cleartext disabled.

## Known gaps

- No inline video/audio player; those download to the cache and open through the
  system share/open sheet.
- Reactions are displayed but cannot be sent: the public contract has no
  reaction write endpoint yet.
- Read/typing calls tolerate 404/405 from older servers.
- Plain accounts cannot be converted to encrypted in-app; account deletion is
  not offered because the API does not expose it.
- The persisted chat list (titles, previews) remains on disk between launches.
  Message bodies are purged on lock; device disk encryption is still part of the
  threat model.
- The web export is a bundling smoke test, not a supported target. SQLite has a
  localStorage fallback there; use the phone app for real use.
