# Open-source provenance — Orbit interaction engine (`web/js/`)

**Status:** the engine in `web/js/core/`, `web/js/gestures/`, `web/js/components/`
and `web/js/orbit.js` is **original, dependency-free code**. No third-party
source, minified bundle, CDN script or runtime package is bundled or required:
`web/js/tests/smoke.mjs` checks that no module imports an external URL or bare
specifier, and no build step or `node_modules` is needed to run the engine or
`web/lab.html`.

The brief allowed vendoring permissively licensed (MIT / Apache-2.0 / BSD /
ISC) libraries where that produces a better result. After review, each
algorithm here is small enough (roughly 90–450 lines per module), specific to
the Soft Signal gesture thresholds (8 px direction lock, 72 px reply arm,
35 % / 700 px/s sheet dismiss, 96 px / 900 px/s lightbox dismiss, 280 ms
detent), and easier to mirror 1:1 in Kotlin Compose and Rust by keeping it
original. No GPL/AGPL code is used anywhere.

## Reference libraries evaluated (ideas only — no code copied)

Licences and URLs are listed so a future maintainer can swap an original module
for a vendored library if a project needs more edge cases. If you do vendor
one, put it under `web/vendor/<name>/` with its `LICENSE`, keep `web/js/`
wrappers unchanged, and add a row below.

| Library | Licence | Source | What we took inspiration from | Orbit module / original stand-in | Kotlin Compose equivalent | Rust / later backend note |
| --- | --- | --- | --- | --- | --- | --- |
| Embla Carousel | MIT | https://github.com/davidjerleke/embla-carousel | Snap points, drag resistance, pager settle thinking | `gestures/horizontal-swipe.js`, `gestures/reels-snap.js`, `components/lightbox.js` | `HorizontalPager`, `VerticalPager` (`androidx.compose.foundation.pager`) | Snap index lives in UI state; server only stores ids/order |
| Swiper | MIT | https://github.com/nolimits4web/swiper | Touch pager + snap API vocabulary | same as above | `HorizontalPager` / `PagerState` | n/a |
| Hammer.js | MIT | https://github.com/hammerjs/hammer.js | Pointer recognizer naming (swipe, pinch, press) | `core/pointer.js` (`onPointerDrag`), `gestures/*.js` | `pointerInput` + `awaitEachGesture` / `detectDragGestures` / `detectTransformGestures` / `detectTapGestures` | Thresholds are shared constants; no backend gesture logic |
| @use-gesture / vanilla | MIT | https://github.com/pmndrs/use-gesture | Declarative gesture options (`axis`, `threshold`, `bounds`) | `core/pointer.js` options (`lockAxis`, `lockThreshold`) | Compose gesture detectors | n/a |
| PhotoSwipe | MIT | https://github.com/dimsemenov/PhotoSwipe | Lightbox zoom / pan / swipe-to-close UX | `gestures/pinch-zoom.js`, `components/lightbox.js` | `detectTransformGestures` + `TransformableState` + `Animatable` | Media served by backend; zoom state is client-only |
| focus-trap | MIT | https://github.com/focus-trap/focus-trap | Tab cycling, focus restore, overlay stacking | `core/focus.js` (`createFocusTrap`, `lockScroll`) | `FocusRequester`, `focusProperties`, `Dialog` semantics | n/a |
| Floating UI | MIT | https://github.com/floating-ui/floating-ui | Clamped / flipped floating positioning for menus, trays, autocomplete | `components/menu.js` (`positionFloating`), `components/autocomplete.js` | `Popup` / `DropdownMenu` with offset + flip | n/a |
| Motion One | MIT | https://github.com/motiondivision/motionone | WAAPI-first animation helpers | `core/spring.js` (`animate`, `tween`, `spring`) | `Animatable`, `animate*AsState`, `spring()` | n/a |
| Popmotion | MIT | https://github.com/Popmotion/popmotion | Spring presets (stiffness / damping ratio) | `core/spring.js` (`SPRING_PRESETS`, semi-implicit Euler integrator) | `androidx.compose.animation.core.Spring` | n/a |
| Lenis | MIT | https://github.com/darkroomengineering/lenis | Smooth-scroll inertia (not adopted: native scroll-snap is used) | `gestures/reels-snap.js` uses native `scroll-snap-type` | `VerticalPager` fling behaviour | n/a |
| yet-another-react-lightbox | MIT | https://github.com/igordanchenko/yet-another-react-lightbox | Album pager + zoom keyboard map | `components/lightbox.js` | `HorizontalPager` + transform state | n/a |

## Original modules and porting notes

| Orbit module | Approx. size | Port target | Notes for reimplementation |
| --- | --- | --- | --- |
| `core/spring.js` | 270 lines | Compose `Animatable`; Rust integrator | Damping ratio ζ converted to `c = 2ζ√(km)`; semi-implicit Euler sub-stepped at 240 Hz; reduced motion jumps to `to` |
| `core/pointer.js` | 260 lines | Compose `awaitEachGesture` | Pointer capture, 8 px direction lock, latest-wins rAF coalescing, 100 ms velocity window |
| `core/registry.js` | 250 lines | Compose `data-component` → explicit composable wiring | WeakMap idempotent attach/detach; `data-*` options → camelCase; MutationObserver auto-init |
| `gestures/horizontal-swipe.js` | 345 lines | `HorizontalPager` + predictive back | 25 % or 450 px/s commit, edge resistance .35, 280 ms snap, inert inactive panels |
| `gestures/swipe-reply.js` | 190 lines | `anchoredDraggable` / `detectHorizontalDragGestures` | 72 px arm, max translate 96 px, resistance .45, incoming right / outgoing left, media excluded |
| `gestures/drag-sheet.js` | 350 lines | `AnchoredDraggable` + sheet detents | Detents are viewport fractions; dismiss >35 % or >700 px/s; scrim opacity follows progress |
| `gestures/pinch-zoom.js` | 490 lines | `detectTransformGestures` + `TransformableState` | 1–4×, double-tap 1↔2.5× at focal point, bounded pan; at 1× emits drag events for lightbox paging |
| `gestures/reels-snap.js` | 415 lines | `VerticalPager` | Native scroll-snap; tap/double-tap/hold timers; progress scrub is `[data-reel-progress]` |
| `gestures/multi-select.js` | 200 lines | Selected-id `Set` in state | Ordered selection, Shift range, max cap; callbacks + CustomEvents |
| `gestures/drag-reorder.js` | 450 lines | `Reorderable` / drag-and-drop list | Pointer lift (handle or 260 ms hold), FLIP sibling shift, Alt+Arrow keyboard reorder |
| `components/lightbox.js` | 465 lines | Full-screen dialog + pager | Composes `pinch-zoom`; drag-down dismiss 96 px / 900 px/s |
| `components/story-viewer.js` | 640 lines | Full-screen pager + progress | Tap thirds / hold pause / swipe-down / reply; reduced motion = manual taps, static bars |
| `components/voice-recorder.js` | 300 lines | `MediaRecorder` (web) / `MediaRecorder` (Android) | Simulated waveform by default; `useMic: true` opts into real capture with graceful fallback |
| `components/thread-panel.js` | 370 lines | Docked pane (expanded) / modal sheet (compact) | Composes `resizable-panes` + `autocomplete`; Enter send / Shift+Enter newline |
| `components/shortcuts.js` | 310 lines | `onPreviewKeyEvent` | Modifier matching, help sheet, palette lookup through the registry |
| `components/gallery-multiselect.js` | 315 lines | Grid + selected tray | Composes `multi-select` + `drag-reorder` + `lightbox` |
| `components/location-picker.js` | 315 lines | Sheet + list | Static map preview (no map SDK); geolocation failure falls back to an inline message |

## Other vendored assets in `web/` (not part of the engine)

Photo/video/font assets used by the showcase are documented separately by the
asset owners (see `web/CREDITS.md` if present, `web/prototypes/*OPEN-SOURCE.md`
for prototype-specific vendor notes). `web/vendor/` is reserved for any future
permissively licensed library vendored for the web UI; nothing in `web/js/`
depends on it today.

## Rules for adding a library later

1. Prefer MIT / Apache-2.0 / BSD-2/3-Clause / ISC; **never** GPL/AGPL for the web client.
2. Vendor the source + `LICENSE` under `web/vendor/<package>/`; no CDN/network
   dependency at runtime; keep it tree-shakeable and small (budget: < 15 KB
   min+gzip per library, no 100 KB+ bundle).
3. Wrap it behind an existing module API (`attach(el, options)` + `orbit:*`
   events + `data-*` options) so the rest of the engine, `lab.html`, and the
   Kotlin/Rust ports stay unchanged.
4. Add the source URL, exact version/commit, licence, what was adapted and the
   Kotlin/Rust alternative to the table above, and keep `smoke.mjs` green.
