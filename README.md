# Orbit — standalone social showcase

Orbit ("Soft Signal", early docs use the Halo working name) is a **standalone
greenfield showcase prototype** for a clean, modern social + messaging
interface. It is not connected to, derived from, or integrated with ppipac's
app, API, code, or design system. Everything inside it is an invented demo
brand and mock content.

The showcase exists to answer one question: what should a calm, native-feeling
social app look and move like across mobile, web, and desktop?

## Surfaces

| Path | What it is | Status |
| --- | --- | --- |
| `web/` | Plain HTML/CSS/JS clickable showcase (mobile + desktop responsive) | Active: entry shell (`index.html`), component catalog (`catalog.html`), interaction lab (`lab.html`), and prototypes `stories-reels`, `gallery-media`, `chat-extras`; CSS split into base/components/overlays/performance/screens. `threads-search.html` + CSS are uncommitted and pending JS. |
| `mobile-kotlin/` | Kotlin + Jetpack Compose Android app (`dev.orbit.showcase`) | Builds debug/release APK; 50 components + catalog, screens/gestures/animations, data saver, 36 tests |
| `backend-rust/` | Standalone Rust + Axum service (REST + WebSocket/SSE, seeded demo data, slow-network caching) | Implemented and tested (13 tests, clippy/fmt); clients still use mock/placeholder API rather than live wiring |
| `desktop/` | Plan + placeholder for the desktop shell (HTML/WebView now, native Rust shell later) | Plan only |
| `docs/` | `NEW-DESIGN.md`, `ORBIT-COMPONENT-ARCHITECTURE.md`, `ORBIT-PERFORMANCE.md`, `ORBIT-UI-CHECKLIST.md`, `API.md`, `ARCHITECTURE.md` | Reference |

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
- **Backend — Rust only.** A standalone Rust Axum service in `backend-rust/`
  exposes REST and WebSocket endpoints for chat, feed, typing indicators,
  reactions, mock media and slow-network caching. It uses in-memory seeded
  fixtures (no database, no external services).
- **Desktop — HTML shell first, native Rust later.** The desktop showcase reuses
  the web build inside a thin WebView shell. The end state is a native Rust
  shell (see `desktop/README.md`), not Electron.

## How to run

```sh
# Web showcase — no install, no build
open web/index.html            # or: python3 -m http.server 8080 --directory web

# Orbit Rust backend (optional; http://127.0.0.1:8090)
cd backend-rust && cargo run

# Kotlin Android app
cd mobile-kotlin
JAVA_HOME=$HOME/.android-ppipac/jdk ANDROID_HOME=$HOME/.android-ppipac/sdk \
  ./gradlew :app:assembleDebug
# APK: mobile-kotlin/app/build/outputs/apk/debug/app-debug.apk
```

See each folder's README for details:
[web/README.md](web/README.md) · [mobile-kotlin/README.md](mobile-kotlin/README.md) ·
[backend-rust/README.md](backend-rust/README.md) ·
[desktop/README.md](desktop/README.md).

## Design skills applied

Available project-local skills were read and applied (no OS packages installed):

- `design-research` — named references, transfer table, difference test, risk.
- `frontend-design` — single accent, deliberate type scale, restraint, copy rules.
- `design-critique` — contrast/tap-target/reduced-motion hard-fail checklist.
- `ui-ux-pro-max` — ran its design-system search for the social/messaging brief.

`find-skills` was checked (available as a harness skill only; no extra skills
were installed). Full notes and decisions live in `docs/NEW-DESIGN.md`.

## Status (2026-12-31)

Branch `beta-design`, HEAD `8d8e9f2a` (pushed to `origin/beta-design`).

1. **Done — static clickable showcase + standalone backend.** HTML/CSS/JS
   showcase (entry shell with clickable app shell, component catalog, lab,
   stories-reels, gallery-media and chat-extras prototypes) with mock data,
   animations and gestures; mirrored in Kotlin Compose; standalone Rust Axum
   backend committed.
2. **Pending — pending integration/QA.** `web/prototypes/threads-search.html`
   and `threads-search.css` are uncommitted and still need JS; full 82-item
   `ORBIT-UI-CHECKLIST.md` QA report and aggregate budget check (index entry
   passes) remain pending; clients are not wired to the Rust backend beyond
   typed placeholder/mock; calls/WebRTC are placeholder; no real-device 60 fps
   or T-Mobile measurement yet.
3. **Then — wire clients.** Replace mock data with the Rust API; keep the
   static showcase path as a fallback (`?mock=1` / `MockOrbitApi`) for design
   reviews and offline demos.
