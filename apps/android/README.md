# ppipac android spike (Kotlin + Compose)

A three-screen native Android client that answers one question: **can ppipac be
Kotlin + Compose instead of Expo/React Native, and does the keyboard behave?**

It is a spike, not a port. It talks to the same server as the Expo app with the
same endpoints, installs alongside it (`dev.ppipac.spike`), and shares nothing
with the shipping client.

## What is here

| Screen | Real endpoints |
| --- | --- |
| Connect | `GET /health`, `POST /auth/login`, `POST /auth/unlock` |
| Inbox | `GET /bootstrap` (chats + last message) |
| Chat | `GET /chats/:id/messages`, `POST /chats/:id/messages`, `POST /chats/:id/read` |
| Live | `wss://<host>/api/v1/ws?token=…`, `{"type","data"}` frames, 25 s `ping` |

The vault is opened on the phone exactly like the Expo client does it: Argon2id
over the password, then XChaCha20-Poly1305 to unwrap the DEK, then the DEK is
sent to `/auth/unlock` once. `app/src/test/.../VaultCryptoTest.kt` checks this
against values produced by `@noble/ciphers` + `@noble/hashes`, i.e. against the
real client.

## Build and install

```sh
export JAVA_HOME=$HOME/.android-ppipac/jdk
export ANDROID_HOME=$HOME/.android-ppipac/sdk
cd apps/android
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Toolchain: AGP 8.9.2, Kotlin 2.2.0, Gradle 8.13, compileSdk/targetSdk 35,
minSdk 26. These match what `expo prebuild` produces in `apps/mobile/android`,
so the machine already has the SDK and caches for them.

## The keyboard

`MainActivity` calls `WindowCompat.setDecorFitsSystemWindows(window, false)` and
the activity is `adjustResize`. The chat screen computes one value:

```kotlin
val bottomInset = WindowInsets.ime.union(WindowInsets.navigationBars)
```

and applies it with `Modifier.windowInsetsPadding(bottomInset)` to the composer.
The message list is a `LazyColumn(reverseLayout = true)` whose index 0 is the
newest message, so the list is anchored to the bottom by construction and the
IME only shrinks the viewport. There is no keyboard-height arithmetic, no
`keyboardDidShow`, and no JS bridge in the path. Long-press "ppipac" (inbox) or
the chat title to show a live inset readout: `ime.bottom`,
`navigationBars.bottom`, `safeDrawing.bottom`, and the padding actually applied.

## Deliberately skipped

Media, polls, reactions, threads, search, settings, i18n, light theme,
notifications/push, OTA/updater, appearance modes, mute, archive/pin, local
cache, offline queue, multi-account, and the delta-sync layer (the socket
patches the open chat and re-reads it after a reconnect).

## Notes

- Dark "graphite" palette and the `ppipac` bubble geometry are translated from
  `apps/mobile/lib/palettes.ts` and `lib/appearance.ts`; sizes from `theme.ts`.
- Fonts: Bricolage Grotesque and Instrument Sans, both SIL OFL 1.1, licence
  texts in `apps/web/public/fonts/`. They are bundled as variable TTFs.
- Material 3 1.4.0 from Google Maven. `CircularWavyProgressIndicator` only
  exists in material3 1.5.0, which requires AGP 9.1+; the spike uses the plain
  `CircularProgressIndicator` rather than a half-finished toolchain upgrade.
- The token is memory only, on purpose: a spike should not leave credentials on
  a test device.
