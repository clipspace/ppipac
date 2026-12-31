# Orbit interaction engine (`web/js/`)

Dependency-free, framework-free ES modules that power Orbit's gestures, motion
and UI components. Every piece is a small puzzle module: import only what you
need, or drop declarative markup (`data-component` / `data-gesture`) into any
page and let `app.js` auto-initialise it. No build step, no globals, no network.

```
web/js/
  core/         one job per file: dom, raf, pointer, spring, haptic, focus,
                reduced-motion, flip, registry
  gestures/     horizontal-swipe, swipe-reply, long-press, drag-sheet,
                pinch-zoom, reels-snap, multi-select, drag-reorder
  components/   sheet, menu (+ reaction tray), toast, picker, lightbox,
                story-viewer, voice-recorder, location-picker, upload-queue,
                gallery-multiselect, thread-panel, command-palette, autocomplete,
                resizable-panes, shortcuts, icons
  orbit.js      ES-module barrel + public API (import * as Orbit from './js/orbit.js')
  orbit.css     component styles using tokens.css variables with safe fallbacks
  app.js        zero-config bootstrap: auto-inits data-component / data-gesture
  api.js        classic script: REST/WS contract + offline mock adapter (window.OrbitAPI)
  data.js       small legacy mock used by static demos
  tests/        smoke.mjs — plain Node checks (no browser needed)
```

## Quick start

Static server required for ES modules / `app.js` (`python3 -m http.server` in
`web/`), or `file://` only if your page has no module scripts.

```html
<link rel="stylesheet" href="css/tokens.css">
<link rel="stylesheet" href="js/orbit.css">
<script src="js/app.js"></script>            <!-- classic or type="module" -->
...
<button data-sheet-open="share-sheet">Share</button>
```

```js
import * as Orbit from './js/orbit.js';
import { toast, openLightbox, spring, MOTION } from './js/orbit.js';

Orbit.init(document);           // attach all declarative components/gestures
const stop = Orbit.observe(document.body); // auto-attach nodes added later
```

Programmatic example:

```js
toast('Chat archived', { action: { label: 'Undo', onClick: restore } });
openLightbox({ items: [{ src: 'assets/photos/valley.webp', caption: 'Evening' }] });
await spring({ from: 0, to: 1, ...Orbit.SPRING_PRESETS.snappy, onUpdate: draw }).promise;
```

## Registry & auto-init (`core/registry.js`)

| Attribute | Meaning |
| --- | --- |
| `data-component="sheet"` (space-separated: `"sheet toast"`) | attaches the named component(s) |
| `data-gesture="swipe-reply"` (space-separated) | attaches the named gesture(s) |
| `data-*` options | camelCased into the options object (`data-detents="0.45,0.92"` → `{ detents: '0.45,0.92' }`, JSON parsed for `{`/`[`, numbers/booleans parsed) |

* **Idempotent**: calling `attach(el)` twice returns the same controller; `init()` never double-binds.
* **Tolerant**: unknown names are ignored; a throwing factory logs a warning and emits `orbit:error` without blocking the rest.
* **Events**: `orbit:attached` / `orbit:detached` `{kind, name, target}` on the element.
* **API**: `init(root, overrides?)`, `destroy(root)`, `observe(root)`, `attachNow(el, kind, name, options)`, `detachNow(el, kind, name)`, `getController(el, kind, name)`, `listAttached(root)`, `getRegistered(kind)`.
* Each factory is built with `makeAttachable(key, factory)` → exported `attach(el, options)` with `.detach(el)` / `.has(el)`.

## Tokens, motion & haptics

`core/spring.js` owns motion tokens (spec: Orbit "Soft Signal"):

| Token | ms | Use |
| --- | --- | --- |
| `d1` | 90 | press scale, ripple start |
| `d2` | 160 | hover, chips, toggles, toast |
| `d3` | 220 | pill indicator, reaction pop, reply spring-back |
| `d4` | 320 | list↔chat, sheet enter/dismiss, story slide |
| `d5` | 420 | reaction tray, heart burst, hero |
| `detent` | 280 | tab/pager settle, reel snap |
| `exit` | 180 | dismiss, snackbar out, scrim fade |

* `EASING`: `standard cubic-bezier(.2,.8,.2,1)`, `exit cubic-bezier(.4,0,1,1)`, `snappy cubic-bezier(.34,1.25,.64,1)`, `soft cubic-bezier(.22,1.15,.36,1)`, `linear`.
* `SPRING_PRESETS`: `snappy {k:700, ζ:.9}`, `soft {k:420, ζ:.82}`, `sheet {k:520, ζ:.9}`, `gentle {k:300, ζ:1}`.
* `spring({from,to,velocity,stiffness,damping,mass,onUpdate,onComplete})` → `{promise,cancel(),finish()}` (damping is the ratio ζ, converted to `c = 2ζ√(km)`). `tween({from,to,duration,easing,onUpdate,onComplete})`. `animate(el, keyframes, opts)` is a reduced-motion-aware WAAPI wrapper.
* **Only transform/opacity** are animated; distances are px, velocities px/s.
* **Reduced motion** (`core/reduced-motion.js`): resolution order `<html data-reduced-motion="on|off">` override, then `prefers-reduced-motion`. `prefersReducedMotion()`, `setReducedMotion(true|false|'system')`, `onReducedMotionChange(cb)`, `motionDuration(ms)` (≤120 ms). `spring`/`tween` jump to the final value; `animate` collapses to an opacity crossfade.
* **Haptics** (`core/haptic.js`): `haptic('light'|'medium'|'confirm')` → `8 / 14 / 20` ms via `navigator.vibrate` when available, throttled ≥80 ms; `setHapticsEnabled(bool)`, `isHapticsEnabled()`, `HAPTIC_PATTERNS`. Never required.
* **Focus** (`core/focus.js`): `createFocusTrap(container, {onEscape, initialFocus, returnFocus})`, `getFocusable(root)`, `lockScroll()/unlockScroll()` (nested-safe), `markOverlay(el)` (inert background). Overlays trap Tab, close on Esc, mark background inert and return focus to the trigger.

## Gestures (`web/js/gestures/`)

Each exports `attach(el, options)` (attachable) and is registered as `data-gesture="<name>"`.

| Gesture | Attributes / options | Events | Notes |
| --- | --- | --- | --- |
| `horizontal-swipe` | `data-mode="pager"\|"edge-back"`, `data-index`, `data-commit-ratio="0.25"`, `data-commit-velocity="450"`, `data-edge-zone="48"`, `data-mouse-drag`, `data-keys`. Pager: track `[data-swipe-track]`, indicator `[data-swipe-indicator]`. Edge-back: behind `[data-swipe-behind]`. | `orbit:swipe:start/move/change/end`, `orbit:swipe:edge-back`, `orbit:swipe:cancel` | 1:1 follow, rubber-band at edges, velocity/threshold commit, spring settle, ←/→ keys. |
| `swipe-reply` | `data-arm-distance="72"`, `data-max-translate="96"`, `data-resistance="0.45"`. Attach to one bubble or a list containing `[data-swipe-reply-item]`. Excludes `[data-no-swipe-reply]`, `[data-kind="image\|album\|reel\|media"]`, `[data-type="media"]` automatically. | `:start`, `:progress`, `:armed` (once per crossing), `:release`, `:arm` (committed), `:cancel` | Incoming right / outgoing left; haptic when armed; spring snap-back d3. |
| `long-press` | `data-duration="320"`, `data-move-tolerance="8"`, `data-contextmenu="true"`, `data-selector` (delegate), `data-ignore-selector`. | `orbit:long-press {x,y,target,source:'pointer'\|'context'\|'keyboard'}`, `orbit:long-press:cancel` | Right-click / Menu key supported; cancels on > tolerance; medium haptic. |
| `drag-sheet` | Apply to the handle/header: `data-sheet="#id"`, `data-scrim="#id"`, `data-detents="0.45,0.92"`, `data-index="1"`, `data-dismiss-velocity="700"`, `data-dismiss-fraction="0.35"`. | `orbit:drag-sheet:start/move/detent/dismiss/cancel/end` | Spring detents, scrim tracks drag, rubber-band past max, dismiss velocity >700 px/s or >35%. Controller: `openAt(i), setIndex(i), close(), sync()`. |
| `pinch-zoom` | On viewport containing stage (`[data-zoom-stage]` / first child): `data-min-scale="1"`, `data-max-scale="4"`, `data-double-tap-scale="2.5"`, `data-wheel`, `data-double-tap`. | `orbit:zoom:change/snap/double-tap/pinch-*/tap/drag` | 1–4× pinch, double-tap 1↔2.5× at focal point, bounded pan, wheel. Controller: `zoomTo, zoomBy, toggle, reset, getState`. |
| `reels-snap` | On scroll-snap container: `data-item-selector="[data-reel]"`, `data-hold-delay="380"`, `data-double-tap-ms="300"`. Progress bar `[data-reel-progress]` is scrubbable. | `orbit:reels:change/snap/tap/like/hold/seek/seek-end/toggle-play` | Vertical pager: snap, single tap, double-tap like, hold pause, drag seek, ↑/↓/Space. |
| `multi-select` | `data-max="6"`, `data-item-selector="[data-select-item]"`, `data-value='["a"]'`; items `data-id`, `data-selected="true"` preselects. | `orbit:multi-select:change`, `:limit` | Ordered selection, Shift-range, max cap; controller `getSelected(), clear(), selectAll()`. |
| `drag-reorder` | `data-item-selector="[data-reorder-item]"`, `data-handle-selector`, `data-axis="x\|y\|grid"`, `data-lift-delay="260"`. | `orbit:reorder:start/move/change/end/cancel` | Pointer drag (handle = immediate, else 260 ms hold), Alt+←/→ keyboard reorder; FLIP settle. |

## Components (`web/js/components/`)

All export `attach(el, options)` (attachable), most export a programmatic opener
(`openSheet`, `toast`, `openLightbox`, …). Declarative markup uses
`data-component="<name>"`.

### `sheet` — bottom sheet with detents
```html
<div class="orbit-sheet-root" data-component="sheet" id="share-sheet"
     data-detents="0.45,0.92" data-detent="0.92" hidden>
  <div class="orbit-sheet-scrim" data-sheet-scrim></div>
  <section class="orbit-sheet" role="dialog" aria-modal="true" aria-labelledby="share-title">
    <div class="orbit-sheet__handle" data-sheet-handle><span></span></div>
    <header><h2 id="share-title">Share</h2><button data-sheet-close aria-label="Close">×</button></header>
    <div class="orbit-sheet__body">…</div>
  </section>
</div>
<button data-sheet-open="share-sheet">Share</button>
```
* Programmatic: `createSheet({ title, content, actions, detents, detent })` → `.open(detent?)`, `.close(reason)`, `.toggle()`; `openSheet({...})` opens immediately.
* Events on root: `orbit:sheet:open`, `orbit:sheet:close` (started), `orbit:sheet:closed` (done); `{id, sheet, reason}`.
* Behaviour: spring-soft enter/exit, scrim tracks drag, Esc/scrim close, focus trap + restore, scroll lock, background inert, haptics on detent.

### `menu` — context menu, action menu, reaction tray
* Trigger markup: `data-component="menu" data-menu-trigger="click|context" data-menu-items='[{"id":"pin","label":"Pin","icon":"pin","danger":false}]'` (or child `[data-menu-item]` templates).
* Programmatic: `openMenu({ anchor, x, y, title, items, onSelect })`, `openReactionTray({ anchor, x, y, reactions, onPick })`, `REACTIONS` default `❤️ 😂 😮 😢 🙏 🔥`.
* Events: `orbit:menu:open/select/close`, `orbit:reaction:pick/close`. Keyboard ↑/↓/Home/End, Enter/Space, Esc, outside click; focus returns to trigger.

### `toast` — snackbar with action & swipe dismiss
* `<div data-component="toast" aria-live="polite"></div>` (host optional; a fixed host is created lazily).
* `toast(message, { type:'info'|'success'|'danger', action:{label,onClick}, duration:4000, dismissible:true })`; `dismissToast(id)`.
* Events: `orbit:toast:show {id,type,message}`, `orbit:toast:action {id,label}`, `orbit:toast:dismiss {id,reason}`. Hover/focus pauses the timer; swipe left/right dismisses.

### `picker` — single-choice sheet
* Trigger: `data-component="picker" data-title="Theme" data-picker-options='[{"id":"light","label":"Light"}]' data-picker-value="light"` → updates `data-value`, emits `orbit:picker:change {value, option}` on the trigger.
* Programmatic: `openPicker({ title, subtitle, options, value, onSelect, onClose })`.

### `lightbox` — zoomable album viewer
* Declarative image: `<img data-component="lightbox" data-lightbox-src="…">` or container `data-lightbox-items='[{src,alt,caption}]'` (children thumbnails `[data-lightbox-item]`).
* Programmatic: `openLightbox({ items:[{src,alt,caption,name,time}], index, onClose, onChange })` → `{ el, close(reason), goTo(index, opts), index, isOpen }`.
* Gestures: pinch 1–4×, double-tap 1↔2.5× at focal point, bounded pan, horizontal album swipe at 1×, drag-down dismiss at 1× (>96 px or >900 px/s), backdrop click, Esc. Keys ←/→ page, +/− zoom, 0 reset, Home/End. Events: `orbit:lightbox:open/change/close`, `orbit:zoom:*`.

### `story-viewer` — stories with progress, hold-pause, reply
* Trigger: `data-component="story-viewer" data-story='{"name":"Mira","items":[{"src":"…","caption":"…","durMs":5000}]}'` or `data-stories='[ {group}, … ]'` with `[data-story-group]` children.
* Programmatic: `openStoryViewer({ stories:[{id,name,avatar,time,items:[{src,caption,durMs}]}], startIndex, startItem, onReply, onClose, onSeen })`. A flat item array is wrapped in one story.
* Tap left third = previous, right = next, centre = pause; press-hold pauses; swipe down dismisses (>96 px or >600 px/s); reply pill; ←/→, Space, Esc. Reduced motion: manual taps only, static bars.
* Events: `orbit:story:open/change/pause/reply/close/seen`.

### `voice-recorder` — hold-to-record, slide-to-cancel, release-to-send
* `<button data-component="voice-recorder" data-use-mic="false" data-max-duration="60000" data-cancel-distance="110">Hold to record</button>` (or `attach(button, { useMic, onComplete })`). `data-use-mic="true"` uses `MediaRecorder` when available, else simulated waveform.
* Pointer press-hold, or hold Space/Enter on the focused button; slide left past cancelDistance to arm cancel; Esc cancels. Short taps (<300 ms) emit `:short`.
* Events: `orbit:voice:start/move/cancel/short/complete {durationMs, waveform, blob, url, simulated}`. A recording HUD `.orbit-voice-rec` is appended to `<body>` while active.

### `location-picker` — share a place
* Trigger: `data-component="location-picker" data-places='[{...}]'`; programmatic `openLocationPicker({ title, places, onPick(place,{source}), onClose })`; `DEFAULT_PLACES` included.
* Static map preview with real buttons as pins, search/filter, nearby list, optional "Use my location" geolocation with graceful fallback. Keyboard type-to-filter, ↑/↓, Enter, Esc.
* Events: `orbit:location:pick {place, source}`, `orbit:location:error {reason}`.

### `upload-queue` — progress, retry, cancel
* Host: `<div data-component="upload-queue" data-simulate="true"></div>` → controller `add({name,size,thumb,failFirst})`, `retry(id)`, `remove(id)`, `clear()`. Pass `uploader(item, {onProgress, signal})` for real uploads.
* Simulated rows advance ~1.6–2.4 s; `failFirst: true` fails once at 62 % so Retry is testable.
* Events: `orbit:upload:add/progress/done/error/retry/remove`. Tracks are `role="progressbar"` with `aria-valuenow`.

### `gallery-multiselect` — multi-photo picker
```html
<div data-component="gallery-multiselect" data-max="5"
     data-gallery-items='[{"id":"a","src":"assets/photos/valley.webp","thumb":"…"}]'></div>
```
* Also reads children `[data-gallery-item data-id data-src data-thumb data-alt]`.
* Tap/click select with order badges, Shift range, ordered tray with drag reorder (Alt+←/→ keyboard, Delete removes), swipe preview lightbox, Done button. Controller: `getSelected(), clear(), openPreview(startId)`.
* Events: `orbit:gallery:change {ids,items,count,max}`, `:reorder`, `:limit`, `:preview`, `:done`.
* Composes `multi-select` + `drag-reorder` + `lightbox`.

### `thread-panel` — Slack-style thread side panel
```html
<button data-thread-open="design" data-thread-title="Thread" data-thread-subtitle="#design-review">3 replies</button>
<aside class="orbit-thread" id="thread-panel" data-component="thread-panel"
       data-thread-name="design" data-people='[…]' data-commands='[…]' hidden>
  <header>…<button data-thread-close aria-label="Close thread">×</button></header>
  <div class="orbit-thread__body" data-thread-body><ol data-thread-replies></ol><p data-thread-empty>No replies yet</p></div>
  <form data-thread-form><textarea data-thread-input data-composer></textarea><button type="submit">Send</button></form>
</aside>
```
* Desktop: slides in beside content with resizable width (persisted); compact (≤720 px): modal with focus trap, scroll lock, inert background. Enter sends, Shift+Enter newline, Esc closes, `@` people / `/` commands via `autocomplete`.
* Events: `orbit:thread:open {id,title}`, `:close {id,reason}`, `:closed`, `:reply {id,text,reply}`.

### `command-palette` — ⌘/Ctrl+K search
* Host: `<div data-component="command-palette" data-palette-items='[{"id":"mira","label":"Mira Chen","section":"People","description":"@mira","icon":"users"}]'></div>` or children `[data-palette-item]`.
* Controller: `open()`, `close()`, `toggle()`, `setItems(items)`, `isOpen`, `el`. Opened by `shortcuts` on Cmd/Ctrl+K (or `/`). Type-to-filter, ↑/↓/Home/End, Enter, Esc.
* Events: `orbit:palette:open {count}`, `orbit:palette:select {id,item,index,query}`, `orbit:palette:close {reason}`.

### `autocomplete` — inline @mention / slash menu for inputs & textareas
* `attach(input, { triggers, sources, onSelect })` or `data-component="autocomplete"` with `data-*` options. Keyboard ↑/↓, Enter/Tab insert (does not submit the form), Esc closes. Emits `orbit:autocomplete:*`.

### `resizable-panes` — draggable divider
* `attach(handle, { container, pane, min, max, axis, keyboard })` or `data-component="resizable-panes"` on the divider. Pointer drag + keyboard ←/→ (Shift = larger step), double-click resets, ratio persisted. Emits `orbit:resize:change`.

### `shortcuts` — global keyboard shortcuts + help sheet
* Attach to `<body>` or `<html>`: `<body data-component="shortcuts" data-shortcuts-extra='{"mod+shift+p":"Palette"}'>`.
* Defaults: `Mod/Ctrl+K` or `/` search, `?` help sheet, `Esc`, `↑/↓` + `j/k` navigate, `Enter` open, `R` reply, `E` react, `Space` pause, `Alt+←/→` reorder/resize. All skipped while typing unless noted.
* Events: `orbit:shortcuts:search/navigate/open/reply/react/escape/help-open/help-close/space/action`. `DEFAULT_SHORTCUTS` exported.

### `icons`
`icon(name, {size=20, className='orbit-icon', strokeWidth=1.75})` returns an inline SVG string; `iconNames()` lists names. 24 grid, 1.75 stroke, round caps.

## Styling

`orbit.css` styles the engine's own DOM (prefixed `.orbit-*`) using the shared
Orbit tokens (`css/tokens.css`: `--bg, --surface, --text, --cobalt, --font-ui, …`)
with safe fallbacks, so it also works standalone. Glass (`backdrop-filter`) is
limited to sheets, menu/reaction tray, autocomplete; everything else is flat
with hairlines. Reduced-motion overrides live in `orbit.css` and `tokens.css`.

## Keyboard, a11y & performance checklist

* Focus rings on every interactive control; overlays use `role="dialog"`,
  `aria-modal="true"`, focus trap, background `inert`, focus return.
* Hit targets ≥44 px on web. Every icon-only button has `aria-label`.
* Pointer Events only (mouse, touch, pen), passive listeners unless a
  `preventDefault` is required, layout read once per gesture start (never in
  the rAF move loop), transforms/opacity only, `prefers-reduced-motion`
  honoured in both CSS and JS.

## API adapter (`api.js`)

Classic script exposing `window.OrbitAPI` (`REST_BASE='/api/v1'`):
`ENDPOINTS`, `WS_EVENTS`, `ApiError`, `createHttpAdapter({baseUrl, fetchImpl, tokens, wsBase})`,
`createMockAdapter({fixtures, latency})`, `createApi({mode:'mock'|'http'})`,
`legacyToOrbit(mock)`. REST errors are `{error:{code,message,retryable}}`;
lists are `{items, nextCursor}`; realtime uses `GET /api/v1/ws?ticket=` (resume
with `since`, `sync` on reconnect, SSE fallback `/api/v1/events`). UI code only
talks to the adapter, so swapping mock → Rust `orbit-server` is
`createApi({mode:'http', baseUrl:'/api/v1'})`.

## Tests

```sh
node web/js/tests/smoke.mjs     # or: cd web/js && npm test
```

Checks module reachability from `orbit.js`, registry wiring, token values,
spring/tween physics, reduced-motion shortcuts, idempotent attach/detach, and
absence of network/third-party imports. Browser behaviour is exercised by
`web/lab.html` and the catalog/prototypes in `web/`.

## Lab

`web/lab.html` is a standalone playground: motion tokens, sheets, menus,
reaction tray, toasts, picker, lightbox, stories, voice recorder, location
picker, upload queue, gallery multiselect, thread panel + command palette, and
theme / reduced-motion / haptics toggles. Serve `web/` over HTTP and open
`/lab.html`.
