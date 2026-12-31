# Halo — standalone social showcase

Halo is a **standalone greenfield showcase prototype** for a clean, modern
social + messaging interface. It is not connected to, derived from, or
integrated with any existing app, API, code, or design system in this
repository. Everything inside it is an invented demo brand and mock content.

The showcase exists to answer one question: what should a calm, native-feeling
social app look and move like across mobile, web, and desktop?

## Surfaces

| Path | What it is | Status |
| --- | --- | --- |
| `web/` | Plain HTML/CSS/JS clickable showcase (mobile + desktop responsive) | In progress — built first, actively being iterated |
| `mobile-kotlin/` | Kotlin + Jetpack Compose Android app (`dev.halo.newdesign`) | Scaffold translated from the web showcase; builds to a debug APK |
| `desktop/` | Plan + placeholder for the desktop shell (HTML/WebView now, native Rust shell later) | Plan only |
| `backend-rust/` | Standalone Rust service (REST + WebSocket, typing, media mock) | Owned by a separate builder; placeholder contract only |
| `docs/NEW-DESIGN.md` | Design research, tokens, motion/gesture rules, skill log, backend contract | Reference |

## Stack rationale

- **Mobile — Kotlin + Jetpack Compose.** The final product is a native Android
  app. Compose gives real native scrolling, spring physics, haptics, gesture
  handling, edge-to-edge insets, and Android's own reduced-motion signal
  (`Settings.Global.ANIMATOR_DURATION_SCALE`). We deliberately skip React
  Native / Flutter: a web bridge would fight the native feel the brief asks for.
- **Web + desktop preview — plain HTML, CSS, and vanilla JS.** No build step,
  no framework, no package install. Opens from `file://` or any static server,
  loads offline, responsive from 360 px to wide desktop. The web prototype is
  the design playground where animations and gestures are proven first.
- **Backend — Rust only.** A standalone Rust service (Axum + Tokio, in-memory
  or SQLite storage) will expose REST and WebSocket endpoints for chat, feed,
  typing indicators, reactions, and mock media. No other backend stack is
  planned. The existing `backend-rust/` directory belongs to another builder;
  see `docs/NEW-DESIGN.md` for the mock contract the clients are written against.
- **Desktop — HTML shell first, native Rust later.** The desktop showcase reuses
  the web build inside a thin WebView shell. The end state is a native Rust
  shell (see `desktop/README.md`), not Electron.

## How to run

```sh
# Web showcase — no install, no build
open web/index.html            # or: python3 -m http.server 8080 --directory web

# Kotlin Android app
cd mobile-kotlin
JAVA_HOME=$HOME/.android-ppipac/jdk ANDROID_HOME=$HOME/.android-ppipac/sdk \
  ./gradlew :app:assembleDebug
# APK: mobile-kotlin/app/build/outputs/apk/debug/app-debug.apk
```

See each folder's README for details:
[web/README.md](web/README.md) · [mobile-kotlin/README.md](mobile-kotlin/README.md) ·
[desktop/README.md](desktop/README.md).

## Design skills applied

Available project-local skills were read and applied (no OS packages installed):

- `design-research` — named references, transfer table, difference test, risk.
- `frontend-design` — single accent, deliberate type scale, restraint, copy rules.
- `design-critique` — contrast/tap-target/reduced-motion hard-fail checklist.
- `ui-ux-pro-max` — ran its design-system search for the social/messaging brief.

`find-skills` was checked (available as a harness skill only; no extra skills
were installed). Full notes and decisions live in `docs/NEW-DESIGN.md`.

## Status

1. **Now — static clickable showcase.** HTML/CSS/JS prototype with mock data,
   animations, and gestures; mirrored in Kotlin Compose.
2. **Next — standalone Rust backend.** REST + WebSocket service with seeded
   demo data, simulated typing, reactions, mock media, and in-memory state.
3. **Then — wire clients.** Replace mock data with the Rust API; keep the
   static showcase path as a fallback (`?mock=1` / `MockHaloApi`) for design
   reviews and offline demos.
