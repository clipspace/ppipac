# ppipac for Android (native Kotlin + Compose)

A vertical-slice proof of concept: the ppipac core flow implemented natively,
against the real `/api/v1` HTTP and WebSocket contract. It is not a reskin and
not a WebView. It is also not the full app — see the gap list and estimate
below.

Status: **debug APK builds; 26 JVM unit tests pass.** Runtime on a device or
emulator was **not** exercised in this environment (no `/dev/kvm`, so the
emulator is unusable, and no physical device is attached). Treat UI behaviour
as compiled-and-reviewed, not demo-tested.

## What works

- **Server + password login.** Normalises the address the same way as
  `apps/mobile/lib/server-url.ts` (bare host → https, LAN hosts → http, strips
  `/api/v1`), probes `GET /api/v1/health`, then `POST /api/v1/auth/login`.
- **Vault unlock on the client.** Exact parity with
  `packages/client-core/src/vault.ts`:
  Argon2id → KEK, XChaCha20-Poly1305 (AAD `ppipac:v1:vault:<username>`) →
  DEK, HMAC-SHA256 verifier (`ppipac:v1:verifier:<username>`). Then
  `POST /api/v1/auth/unlock`.
  Password-wrapped vaults open during sign-in; PIN-wrapped vaults get an
  unlock screen. The format is checked against the XChaCha draft AEAD vector
  and the HChaCha20 vector in unit tests.
- **Token storage** in `EncryptedSharedPreferences` (AES-256, Android
  Keystore). The DEK is memory-only and zeroised on logout/lock, matching the
  React Native client. Session restore calls `GET /api/v1/auth/session`.
- **Chat list**, server order preserved (pinned, then newest), with avatar,
  source label, preview, unread badge, mute colour, and a manual refresh.
- **Chat view**, `GET /api/v1/chats/{id}/messages` with cursor pagination
  (`before`, newest-first), `LazyColumn(reverseLayout = true)`, auto-load when
  scrolled to the top plus an explicit "Load older".
- **Send text**, `POST /api/v1/chats/{id}/messages` with optimistic insertion
  of the server's response.
- **Long-press action sheet** with an emoji palette and copy. Reactions use
  `POST /api/v1/messages/{id}/react` (`remove: true` to clear). The server
  keeps one reaction per sender; the UI highlights your reaction and choosing
  another replaces it.
- **Live updates** over `GET /api/v1/ws?token=…`: `ready`, `sync`,
  `message.new`, `message.updated`, `message.deleted`, `chat.updated`,
  `chat.deleted`, `receipt`, `typing`, `vault.locked`, `error`. Exponential
  reconnect (500 ms–30 s) and a 25 s application ping, matching
  `packages/client-core/src/realtime.ts`.
- **Read receipts/typing** via the optional `POST …/read` and `…/typing`
  endpoints; 404/405 on older servers is ignored.
- **Visual language**: graphite ground `#141312`, cream `#F2EDE4`, brass
  `#D9A441`, with Bricolage Grotesque and Instrument Sans bundled as OFL
  fonts (licences in `licenses/`).

## What is missing (deliberately, for this slice)

- Registration, first-run setup, instance checks, server switching.
- Quick unlock: biometric (`BiometricPrompt`), PIN blob, attempt limits,
  auto-lock timer, `FLAG_SECURE`, screenshot policy.
- **Offline cache**: there is no Room/DataStore store. Process death loses the
  loaded pages; restore requires a reachable server. No outbox for failed
  sends.
- Media: upload with progress, images/video/audio, thumbnails, view-once
  reveal, voice notes. Coil is wired for avatars only.
- Notifications and background delivery (no FCM integration; the server
  currently gates ntfy).
- Search, saved messages, scheduled messages, reminders, rules editor, polls,
  threads, replies, edit/delete/star/forward, message context jumps.
- Bridge accounts, credential forms, WhatsApp QR/pairing flows, presence and
  `connection` events.
- Settings/preferences/export, multi-account, deep links, share intents,
  tablet layout, accessibility/localisation pass.
- No `androidTest`/Compose UI tests and no runtime smoke test.

## Build and run

The Gradle wrapper is committed. The build was verified with:

- JDK 17 (`JAVA_HOME` pointing at a Temurin 17 JDK)
- Android SDK with platform 35 and build-tools 35
- Gradle 8.13, AGP 8.9.2, Kotlin 2.2.0, Compose BOM 2025.05.01

```sh
cd android-native
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/android-sdk

./gradlew :app:assembleDebug        # -> app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest    # 26 tests

adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The app allows cleartext HTTP via `res/xml/network_security_config.xml` so a
LAN instance on `http://192.168.x.x:8080` works. Restrict or remove that for a
production build.

Tested on this machine with JDK 17 at `~/.android-ppipac/jdk` and the SDK at
`~/.android-ppipac/sdk`; those paths are machine-specific and are not
committed.

## Code map

```
app/src/main/java/dev/ppipac/android/
  MainActivity.kt / PpipacApplication.kt / AppContainer.kt
  data/api/Models.kt          wire types, snake_case, tolerant defaults
  data/api/PpipacApi.kt       OkHttp facade, exact documented paths
  data/auth/SessionStore.kt   EncryptedSharedPreferences
  data/auth/SessionManager.kt login, restore, vault unlock, logout
  data/vault/VaultCrypto.kt   Argon2id, HChaCha20, XChaCha20-Poly1305
  data/realtime/RealtimeClient.kt  WS, backoff, ping
  data/ChatRepository.kt      inbox/pages + WebSocket merge
  ui/…                        Login/Unlock, Chat list, Chat, theme
app/src/test/…                26 JVM tests (crypto vectors, URL rules,
                              wire models, API paths, reactions, formatting)
```

## Porting estimate

The existing React Native client is roughly 15k lines of screens/components
(19 route files, 37 components) plus `client-core`, storage and media layers.
The slice covers the spine of the daily flow, not the long tail.

Rough effort for a single experienced Android developer, feature parity and
basic hardening, no server changes:

| Area / screen | Person-days |
| --- | ---: |
| Auth, server normalise, session restore (this slice) | 3–5 |
| Vault: PIN/password (done) + biometrics, quick unlock, auto-lock, secure window | 5–8 |
| Inbox + chat list, unread, mute/pin/snooze | 3–4 |
| Chat: pagination, send, reactions (done) + replies, edit/delete/star/forward | 6–9 |
| Media: upload/progress, image/video/audio, thumbnails, view-once, voice notes | 8–12 |
| Offline cache + delta sync + outbox + attachment cache (Room/SQLite) | 8–12 |
| Search + message context | 3–4 |
| Polls | 3–4 |
| Scheduled messages + reminders | 3–4 |
| Rules editor + run history | 5–7 |
| Accounts/bridges + WhatsApp QR/pairing + connection state | 6–10 |
| Settings/preferences/export/import | 4–6 |
| Saved messages | 2 |
| Notifications (FCM/local, channels, background, Doze) | 5–8 |
| Assistant screen | 3–5 |
| Design system, a11y, localisation, device/tablet QA | 10–15 |
| **Total** | **~76–112** |

That is **~3.5–5.5 months for one developer**, or **~8–12 weeks with two**
plus QA. A first internal beta that is daily-usable (auth, inbox, chat, media,
push, offline cache) is roughly 30–40 person-days. The slice here is the first
~8–10 of those and de-risks the two hardest unknowns: the vault crypto and the
WebSocket/data-merge model.

### What is genuinely harder natively

- **Vault/quick unlock.** The crypto is portable and now proven, but the
  product behaviour is not: biometric enrolment changes, PIN retry counters,
  Keystore invalidation after backup restore, idle auto-lock across process
  death, and blocking screenshots. Android has better primitives than Expo
  SecureStore here, but the state machine is where bugs hide.
- **Offline cache.** React Query's persisted cache disappears; a native app
  needs Room entities, migrations, a merge that is idempotent against
  `GET /sync` (`updated_at >= since` can repeat rows), and an outbox for sends
  made while offline. This is the largest single chunk.
- **Media.** Permissions, Media3/ExoPlayer, MediaRecorder waveform capture,
  thumbnail generation, `FileProvider` sharing, resumable upload, view-once
  reveal semantics. More platform code than the RN picker-based path.
- **Notifications.** The current server pushes ntfy; FCM needs server work or
  a bridge. Android 13+ runtime permission, channels per account/chat, Doze and
  OEM battery killers, and a background reconnect strategy that does not lie
  about delivery.
- **WhatsApp bridge flows.** The server owns the session; the client only
  renders QR/pairing/connection state. Rendering a QR (ZXing) is trivial; the
  hard parts are live state over WS, reconnect after backgrounding, credential
  forms per source, and multi-account UX.
- **App updates.** Expo OTA becomes Play Store/Internal App Sharing or a
  self-hosted updater; that is a distribution decision, not just code.

## Honest verdict

The native route is viable. The API is clean and small enough that the wire
layer took a day; the vault crypto parity was the real risk and is now covered
by known-answer tests. Compose gives the graphite/cream/brass language without
fighting a cross-platform style layer. The cost is the long tail: offline
storage, media, notifications and QA roughly double the work compared with
shipping incremental screens in the existing RN app. If the goal is “same
product, best Android feel”, finish this vertical slice on a device, then port
in the order: media + offline cache + push, then rules/automation, then
bridge onboarding.
