# Stories, Reels & Feed prototype — open-source components

`web/prototypes/stories-reels.html` is a standalone, offline-capable Orbit showcase page.
Everything it needs is vendored locally under `web/vendor/`; there are no CDN, font or API
calls at runtime. The page keeps Orbit's "Soft Signal" tokens (`web/css/tokens.css`) and all
motion, gesture and accessibility rules from the design spec.

## Vendored libraries (permissive licences, unmodified upstream builds)

| Library | Version | Licence | Copyright | Vendored file(s) | Used for |
| --- | --- | --- | --- | --- | --- |
| Embla Carousel | 8.5.2 | MIT | © 2014–2022 Dmitry Semenov / David Jerleke | `web/vendor/embla/embla-carousel.umd.js`, `web/vendor/embla/LICENSE` | Feed multi-image carousels and the post-detail carousel (drag/swipe, snap points, select events that drive dots, counter pill and arrow states). |
| interact.js | 1.10.27 | MIT | © 2012–present Taye Adeyemi | `web/vendor/interact/interact.min.js`, `web/vendor/interact/LICENSE` | Story editor overlays: drag to move, two-finger pinch (`gesturable` ds/da) to scale and rotate, tap-to-select, double-click to edit text. |

Both are loaded as classic deferred `<script>` tags before `stories-reels.js`, so the prototype
works from any static server with no build step. Opened straight from disk (`file://`) all
scripts and images still load; browsers may block the local `.woff2` files under `file://`
CORS rules, in which case the page falls back to system sans-serif faces. Serve it statically
(e.g. `python3 -m http.server`) for the exact Onest + Sora typography.

### Embla Carousel — MIT
Source: https://www.embla-carousel.com/ · https://github.com/davidjerleke/embla-carousel
Build: `https://unpkg.com/embla-carousel@8.5.2/embla-carousel.umd.js` (copy kept byte-identical).
Used in `initCarousels()` / `openPostDetail()` in `web/prototypes/stories-reels.js`. The
progress indicator, snap controls and keyboard-accessible arrow buttons are Orbit code on top
of Embla's `select` / `reInit` events.

### interact.js — MIT
Source: https://interactjs.io/ · https://github.com/taye/interact.js
Build: `https://unpkg.com/interactjs@1.10.27/dist/interact.min.js` (copy kept byte-identical).
Used inside the story editor (`renderOverlays()` in `web/prototypes/stories-reels.js`).
Scale/rotate also works with the visible white corner handle (plain Pointer Events) for mouse
and keyboard users, and keyboard toggles exist in the tool pane.

## Built in-house (no third-party code)

- **Story viewer** — segmented progress, tap zones, hold-to-pause, swipe-down dismiss, reply
  bar, reactions, next/previous story. Implemented with Pointer Events + rAF so gestures stay
  at 60 fps and respect `prefers-reduced-motion`.
- **Reels player** — vertical CSS scroll-snap pager, progress scrub, double-tap like burst,
  long-press pause, marquee audio, mute toggle, comments drawer, share sheet. Timeline is
  simulated with rAF over local posters (no video codec dependency in the prototype).
- **Reel recorder & create-post / share-to / edit-profile / new-highlight dialogs** — Orbit
  code and tokens only.
- **Lightbox** — small custom zoomable photo viewer (double-tap / ctrl+wheel zoom, pan, album
  arrows, focus handling) used from post detail and the profile Media tab.
- **Icon sprite** — 50+ hand-drawn inline SVG symbols in `stories-reels.html` (24 grid, 1.75
  stroke, round caps/joins). No icon font or third-party icon set.
- **Fonts** — Onest and Sora variable fonts (SIL OFL 1.1), already self-hosted in
  `web/assets/fonts/` and loaded through `web/css/tokens.css`.
- **Photos** — mock photos in `web/assets/photos/*.webp` (local, CC0/Unsplash-licensed assets
  bundled with the prototype scaffold).

## Alternatives for the Kotlin Compose port

| Prototype component | Compose replacement (no third-party dependency needed) | Optional OSS alternative |
| --- | --- | --- |
| Embla feed carousel | Foundation `HorizontalPager` with `rememberPagerState`; page counter from `currentPage`, arrows via `animateScrollToPage`. | Accompanist Pager (archived), Compose `HorizontalPager` in foundation is the maintained path. |
| interact.js editor overlays | `Modifier.pointerInput { detectTransformGestures { _, pan, zoom, rotation -> ... } }` plus `Modifier.graphicsLayer { translationX/Y, scaleX/Y, rotationZ }`; read state inside `graphicsLayer { }` for zero recomposition while dragging. | `rememberTransformableState` (foundation) for pinch/rotate. |
| Story viewer pager | `HorizontalPager` / manual `Animatable` + `pointerInput` for swipe-down dismiss; progress via `LaunchedEffect` + `Animatable.snapTo`. | — |
| Reels vertical pager | Foundation `VerticalPager` (`beyondViewportPageCount = 1`), `ExoPlayer`/Media3 for real video. | — |
| Custom lightbox | `Modifier.pointerInput` transform gestures on an `AsyncImage` (Coil 3). | `Telephoto` (Apache-2.0) zoomable image. |
| Share/edit sheets | Material3 `ModalBottomSheet` / `AlertDialog` with Orbit tokens overriding colours and shapes. | — |

## Alternatives for the Rust backend / web layer

| Prototype need | Rust-side option |
| --- | --- |
| Static or WASM web shell | Keep these vendored MIT UMD builds via `wasm-bindgen`/`web-sys` JS interop, or replace Embla with **Swiper** (MIT) / **Splide** (MIT), and interact.js with **@use-gesture/vanilla** (MIT) or **Hammer.js** (MIT, older). |
| Native Rust desktop (egui / iced / gpui) | Use built-in scroll areas with snap helpers and pointer/zoom events instead of JS libraries; no analogue of the vendored JS is required. |
| Media | Serve the same mock JSON (`GET /feed`, `/stories`, `/reels`, `POST …/like|save`, `…/comments`) from the standalone Rust service described in the design spec (axum + sqlx); the prototype's data shapes mirror that contract. |

## Considered but not vendored

- **PhotoSwipe 5 (MIT)** — excellent lightbox, but ESM-only distribution and a larger CSS/JS
  payload than this page needs; the custom lightbox is ~120 lines and matches the Orbit dark
  stage. Drop-in alternative if richer zoom/gesture polish is wanted later.
- **Swiper 11 (MIT)** — heavier (~150 KB UMD + CSS) than Embla for simple one-axis snap
  carousels; Embla (18 KB) covers the feed carousel cleanly.
- **Hammer.js (MIT)** — unmaintained; interact.js is actively maintained and handles both
  mouse and multi-touch pinch/rotate.
- No GPL/AGPL code, no CDN-required runtime, no framework/runtime dependency.

## Attribution checklist

- Keep `web/vendor/embla/LICENSE` and `web/vendor/interact/LICENSE` with their libraries.
- Keep the header comment in `web/prototypes/stories-reels.js` mentioning both libraries.
