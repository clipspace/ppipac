# Halo mobile — Kotlin + Jetpack Compose

Native Android shell for the Halo showcase. It mirrors the web prototype:
three top-level destinations (Chats, Feed, Profile), a conversation thread,
swipe-to-reply, double-tap reactions with a heart burst and haptics, and a
typing indicator with a simulated reply. Package: `dev.halo.newdesign`.

## Requirements

- JDK 17 — on this machine `~/.android-ppipac/jdk`
- Android SDK with platform 36 — `~/.android-ppipac/sdk`
- Gradle wrapper 8.13 (bundled), AGP 8.9.2, Kotlin 2.2.0, Compose BOM 2025.05.01

## Build

```sh
export JAVA_HOME=$HOME/.android-ppipac/jdk
export ANDROID_HOME=$HOME/.android-ppipac/sdk
./gradlew :app:assembleDebug --offline
# APK → app/build/outputs/apk/debug/app-debug.apk
```

Drop `--offline` if the Gradle cache is cold and network access to Google
Maven / Maven Central is available.

Install on a device or emulator:

```sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`local.properties` is git-ignored; export `ANDROID_HOME` or write
`sdk.dir=...` locally. Build output (`build/`, `app/build/`, `.gradle/`,
`.kotlin/`) is git-ignored.

## Structure

```
app/src/main/java/dev/halo/newdesign/
  MainActivity.kt          edge-to-edge entry point
  data/MockData.kt         invented demo chats, stories, posts
  data/HaloApi.kt          API interface + in-memory MockHaloApi
  ui/HaloApp.kt            Compose shell: tabs, list, thread, feed, profile
  ui/theme/Theme.kt        light/dark colour schemes, type scale, reduced-motion
```

## Motion + gesture rules (mirrored on web)

- **Tokens:** accent cobalt `#2F5BFF`; light ground `#F1F3F6`; surface white;
  ink `#0F172A`; heart `#E0245E`; online `#12A56A`. Dark mode inverts surfaces.
- **Tab + thread transitions:** `AnimatedContent` with 180–300 ms slide/fade;
  opening a chat slides in from the end edge, back slides out.
- **Swipe to reply:** horizontal drag on a message bubble (`detectHorizontalDragGestures`)
  moves the bubble up to 96 px with resistance; past 56 px it arms a reply,
  then an `Animatable` spring (`dampingRatio 0.58`) returns it to 0.
- **Double-tap reaction:** my own bubble toggles a heart reaction; the burst
  scales in with `spring(dampingRatio 0.5)` and fades out in 160 ms. Haptics via
  `LocalHapticFeedback` (`LongPress` for reactions, `TextHandleMove` for tabs/reply).
- **Feed:** double-tap on media likes the post and bursts a white heart; heart
  button pops with a spring. Media placeholders are gradient blocks — no
  external images or trademarked assets.
- **Reduced motion:** `rememberReducedMotion()` reads
  `Settings.Global.ANIMATOR_DURATION_SCALE`; when it is `0`, transitions and
  springs are replaced with `tween(0)` / no-op transitions.
- **Next gesture to port:** pinch-to-zoom on feed media (already in the web
  prototype using Pointer Events; Compose version lands with the feed pass).

## Backend

`HaloApi` is the seam. `MockHaloApi` serves local demo data today. When the
standalone Rust service (`backend-rust/`) is ready, implement `HaloApi` with an
HTTP + WebSocket client (`BASE_URL` / `WS_URL` constants already point at the
emulator's host loopback `10.0.2.2:8787`). The app never talked to any other
backend.
