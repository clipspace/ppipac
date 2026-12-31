# Halo desktop — plan

The desktop showcase reuses the exact same HTML/CSS/JS interface in `web/` —
no separate UI code to keep in sync. This folder is a placeholder until the
desktop shell is built.

## Phase 1 — HTML preview (now)

Open `web/index.html` in a browser, or serve `web/` with any static server.
At widths ≥ 960 px the layout switches to the desktop frame: icon rail +
conversation list + main pane. The same file also covers the mobile breakpoint.

## Phase 2 — thin WebView shell

Wrap the web build in a small native window that loads the local `web/` assets
(or the built bundle served by the standalone Rust backend). The shell owns
window chrome, keyboard shortcuts, deep links, and notifications; the interface
stays in HTML/CSS/JS. No Electron; the wrapper is expected to be Rust (e.g.
`wry` + `tao`) with a system WebView.

## Phase 3 — native Rust shell

Final target: a native Rust desktop client sharing the standalone Rust
service's REST + WebSocket contract with mobile and web.

- **UI layer:** native Rust widgets (e.g. `iced` or `slint`) or a Rust-owned
  WebView shell with native integration points for notifications, tray, and
  file drops — chosen after the Rust backend and API contract stabilize.
- **Shared logic:** API client, models, and realtime channel live in Rust, so
  mobile/web/desktop all speak to one contract.
- **Parity checklist:** same conversation list, feed, profile, typing/reaction
  states, reduced-motion behavior, keyboard navigation, and focus rings.
- **Not in scope yet:** full feature implementation. The goal of this branch
  is a clickable showcase and a clean hand-off into the Kotlin and Rust builds.

## Backend

Desktop talks only to the standalone Rust service (`backend-rust/`), never to
any external or existing backend. See `docs/NEW-DESIGN.md` for the planned
REST + WebSocket endpoints (chats, feed, messages, typing, reactions, mock media).
