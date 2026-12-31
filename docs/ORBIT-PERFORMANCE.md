# Orbit performance & lightweight delivery

Status: living contract for the standalone Orbit "Soft Signal" showcase
(`web/`, `mobile-kotlin/`, `backend-rust/`). Greenfield only — no other
product, brand, endpoint or framework is referenced. Default budgets are
enforced by `scripts/orbit-budget-check.mjs`.

The user-facing goal: Orbit must stay usable on a slow T-Mobile CZ mobile
connection — 4G in a crowded cell, 3G fallback, or an edge-like link with
high latency and a limited data allowance. "Lightweight" means **small
initial transfer, few requests, lazy media, cached responses and a real
data-saver mode** on every client — not only fast on fibre.

---

## 1 · Target network profiles

| Profile | Down / up | RTT | Realistic T-Mobile CZ situation | Design consequence |
| --- | --- | --- | --- | --- |
| Good 4G | ~10–30 Mbps / 5 Mbps | 40–80 ms | city centre | normal experience; assets still lazy |
| Typical 4G | ~4–8 Mbps / 1–3 Mbps | 80–150 ms | suburbs, train, indoor | initial shell must arrive in <2 s; images defer |
| 3G fallback | ~1.6 Mbps / 750 kbps | 150–300 ms | coverage edge, old radio | first screen <3 s; only above-the-fold media; no blocking third-party requests |
| Edge-like / congested | ~400 kbps / 200 kbps | 300–600 ms, jitter | tunnel, stadium, 2G fallback | initial HTML+CSS+JS must fit in a few hundred KB br; data-saver default; text-first |
| Metered data | capped plan | — | user enabled Data Saver | skip autoplay video, load thumbnails only, no prefetch |

**Rule of thumb:** every extra round trip costs 150–600 ms on these profiles.
Fewer requests and smaller responses beat micro-optimising CPU work.

---

## 2 · Budgets

Budgets are measured as **compressed transfer size** (Brotli q11 for text,
filesystem size for already-compressed binaries) unless stated otherwise.
Raw size is a secondary guard against oversized source that gzip/Brotli cannot
save.

### 2.1 Web initial transfer (per page load, cold cache)

| Asset group | Raw budget | Transfer budget (Brotli) | Notes |
| --- | --- | --- | --- |
| Entry HTML (`web/index.html` or built `index.html`) | ≤ 40 KB | ≤ 12 KB | critical CSS may be inlined; no large JSON blobs in HTML |
| All CSS shipped for the shell | ≤ 224 KB | ≤ 36 KB | split per screen/component; load below-the-fold CSS lazily |
| All JS for the shell + core engine | ≤ 320 KB | ≤ 72 KB | classic bootstrap + deferred ES modules; no vendor runtime |
| Vendored/optional JS (separate budget) | ≤ 256 KB | ≤ 96 KB | `web/vendor/**`, optional libs; never on the critical path; must be justified in `OPEN-SOURCE.md` |
| Fonts (local WOFF2 subsets) | ≤ 128 KB total | already compressed (WOFF2) | latin + latin-ext subsets only; `font-display: swap`; system fallback |
| Optional prototype pages (catalog/lab/prototypes) | ≤ 1536 KB | ≤ 384 KB | excluded by default; check with `--include-optional` |
| Any single image/photo | ≤ 150 KB | — | AVIF/WebP; thumbs much smaller (see §2.4) |
| Any single reel/story MP4 loop | ≤ 1.2 MB | — | short loop, faststart, no audio track unless required |
| **First meaningful screen (text + shell, no photos)** | — | **≤ 120 KB total** | within ~1 s on typical 4G, ~2–3 s on edge-like |

The current budget checker defaults (KB): `html 40/12`, `css 224/36`,
`js 320/72`, `vendor 256/96`, `font 128`, `image 150/file`, `optional
1536/384`. Override with `--html-br`, `--js-br`, etc. (see §8).

### 2.2 API JSON budgets (compressed response body)

| Endpoint / payload | Rows | Raw target | Brotli/gzip target |
| --- | --- | --- | --- |
| `GET /api/v1/chats` page | 20 rows (cursor) | ≤ 24 KB | ≤ 6 KB |
| `GET /api/v1/chats/{id}/messages` page | 50 messages | ≤ 48 KB | ≤ 12 KB |
| `GET /api/v1/feed` page | 10 posts | ≤ 40 KB | ≤ 10 KB |
| `GET /api/v1/reels` page | 6 reels | ≤ 24 KB | ≤ 6 KB |
| `GET /api/v1/stories` tray | all unexpired, slim DTO | ≤ 8 KB | ≤ 2 KB |
| Search results | 20 rows | ≤ 12 KB | ≤ 3 KB |
| Error envelope `{ error: { code, message, retryable } }` | 1 | ≤ 200 B | ≤ 200 B |
| Single WS event envelope | 1 | ≤ 300 B | ≤ 200 B (with deflate) |

Absolute ceilings: single JSON response **≤ 256 KB raw / ≤ 64 KB compressed**;
WS frame **≤ 4 KB raw**; uploaded image body **≤ 8 MB** (clients resize first,
server re-encodes and stores variants).

### 2.3 Kotlin app budgets

| Item | Target | Notes |
| --- | --- | --- |
| Release APK/AAB per ABI | ≤ 12 MB | app bundle splits by ABI/density; no debug assets |
| Release startup (cold, Pixel 6a class) | ≤ 500 ms to first frame | Baseline Profile, no blocking I/O on main thread |
| Scroll jank | < 1 % frames > 16 ms | Macrobenchmark gate per spec |
| Memory cache (images) | ≤ 10 % of heap | Coil 3 memory cache with size limits |
| Disk cache (images/HTTP) | ≤ 50 MB (evict LRU) | OkHttp cache + Coil disk cache |
| Bundled mock photos/loops | same as web (§2.1) | AVIF/WebP and faststart MP4 in `res/raw`/assets |
| Fonts | Onest + Sora variable/subset TTFs only | fallback `FontFamily.SansSerif` |

### 2.4 Media variants

| Use | Variant | Target size |
| --- | --- | --- |
| Avatar 26–52 dp | 64–96 px square WebP/AVIF | ≤ 6 KB |
| Avatar 88–96 dp | 192 px square | ≤ 15 KB |
| Feed photo 4:5 (600 px column) | 480 / 720 / 960 px widths, `srcset` | ≤ 45 / 80 / 150 KB |
| Chat thumbnail | ≤ 360 px wide | ≤ 25 KB |
| Story/reel poster | 540×960 (and 720×1280 for retina) | ≤ 60 / 120 KB |
| Reel/story loop | 480×854 or 540×960, 4–6 s, H.264/VP9, ~24 fps | ≤ 0.8–1.2 MB |

Deterministic colour placeholder (token surface) is shown while decoding; no
layout shift.

---

## 3 · Web (`web/`)

### 3.1 HTML / CSS / JS

- **Inline critical CSS** for the shell / first screen (tokens + layout +
  glass fallback) in `<head>` via a build step or hand-maintained block;
  load the rest non-blocking (`media="print" onload="this.media='all'"` or
  preload + swap). Never inline the full 180 KB stylesheet.
- **Defer modules and keep the bootstrap tiny.** `web/js/app.js` is a small
  classic script that dynamically imports `orbit.js`; keep it that way. Load
  screen/feature modules on demand with `import()` when a screen opens. No
  synchronous third-party scripts.
- **No heavy vendor libs / no CDN runtime.** No React/Vue/Tailwind/FontAwesome/
  Google Fonts/CDN calls. `web/vendor/**` is optional and must load lazily
  only on the prototype/catalog pages that need it; never from the showcase
  critical path.
- **One inline SVG sprite** for icons; no icon fonts. Icons ≤ 24 grid, stroke
  1.75, reuse via `<symbol>`/`<use>`.
- **Fonts:** self-hosted WOFF2 latin + latin-ext subsets only; `<link
  rel="preload" as="font" type="font/woff2" crossorigin>` for the 1–2 fonts
  used above the fold; `font-display: swap`; system fallback stack
  (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). Do not preload
  every weight; use variable fonts (Onest VF, Sora VF) instead of separate
  weight files.
- **Images:** AVIF/WebP only, local files; explicit `width`/`height` or
  `aspect-ratio`; `srcset` + `sizes`; `loading="lazy"` and
  `decoding="async"` for below-the-fold; `fetchpriority="high"` only on the
  first hero/above-the-fold image. Use `IntersectionObserver` (`rootMargin`
  ~200 px) to attach `src`/`srcset`, start decode or mount `<video>`, and
  unobserve once loaded. Never autoplay more than one muted reel; pause/clear
  `src` when offscreen or when the tab is hidden (`visibilitychange`).
- **Video:** `preload="none"` / `metadata`, poster image, `playsinline`,
  `muted`, `loop`; only create the `<video>` element when near viewport or
  user taps play; disable autoplay entirely in data-saver mode.
- **CSS:** animate `transform` + `opacity` only; `backdrop-filter` warms the
  GPU, so keep the whitelist (dock, chat top bar, composer, sheets, reaction
  tray, context menu) and provide the solid fallback for unsupported /
  low-power devices (`@supports not (backdrop-filter: blur(1px))` or
  `prefers-reduced-transparency`). No large `box-shadow` blurs on lists.
- **Content-visibility** for offscreen feed sections (`content-visibility:
  auto; contain-intrinsic-size: ...`) and `contain: layout paint` on isolated
  cards.
- **Prefers signals:** honour `prefers-reduced-motion` (motion tokens →
  ≤120 ms opacity or none) and `prefers-reduced-data: reduce` (start in
  data-saver mode by default when supported; combine with `navigator.connection.saveData`/`effectiveType`).

### 3.2 Caching, compression, HTTP

- Serve all text assets with **Brotli** (preferred) or **gzip**; static
  pre-compressed `.br`/`.gz` files where the host supports it (or
  `tower-http` compression in front). Targets: HTML ≥ 70 % reduction, CSS/JS
  ≥ 75 % reduction; fonts/images are already compressed.
- **Hashed filenames** under `assets/`/`js/`/`css/` (e.g. `app.a1b2c3.js`)
  with `Cache-Control: public, max-age=31536000, immutable`. `index.html`
  uses `Cache-Control: no-cache` (or `max-age=0, must-revalidate`) +
  `ETag`/`If-None-Match` → `304 Not Modified`.
- API responses: `ETag` (strong hash of canonical JSON or user-version),
  `Cache-Control: private, max-age=0, must-revalidate` for per-user data,
  `public, max-age=...` only for public catalogs; clients send
  `If-None-Match` and handle `304`.
- **HTTP/2 or HTTP/3** with keep-alive; multiplexing removes the need for
  domain sharding and sprite hacks. Avoid redirect chains; canonical trailing
  slash and `preconnect` only for the API origin when it differs.
- Set `Vary: Accept-Encoding` on compressed responses; don't compress tiny
  (<1 KB) or already-compressed bodies.
- Static hosting demo: a tiny Node/`npx serve`/nginx config with `gzip`/
  `brotli` enabled is enough; `python3 -m http.server` does **not** compress
  and must not be used to validate budgets over the wire.

### 3.3 Web data-saver / offline behaviour

- Toggle in Settings (persisted in `localStorage`, default on when
  `navigator.connection.saveData === true` or `prefers-reduced-data: reduce`).
- In data-saver mode: poster + tap-to-play instead of autoplay reels;
  thumbnails (small srcset candidate) only in feed/chat; no story preload of
  next item; no background prefetch of next feed page; pause and release
  offscreen videos; omit upload of full-resolution originals (resize first).
- **Offline:** cache the app shell + last-known list/message pages in
  Cache Storage (`orbit-v1`); show the offline banner from
  `web/components/offline-banner.js`; queue optimistic sends with `clientId`
  and replay via `/api/v1/sync?since=seq` on reconnect. The mock adapter
  stays fully offline with zero network calls.
- Do not register a service worker that caches large media by default; cache
  only shell + small JSON/text (cap ~5 MB, LRU evict).

---

## 4 · Network layer (all clients + server)

### 4.1 Payload shape and requests

- **Compact JSON:** no pretty-printing in production; omit `null`/empty
  optional fields (`skip_serializing_if` in Rust, `undefined` in JS);
  short but stable `camelCase` field names; timestamps as epoch millis or
  ISO-8601 UTC strings; IDs as opaque strings. Do **not** rename contract
  fields just to save bytes — contract stability beats a few bytes.
- **Cursor pagination, small pages:** default limits chats 20, messages 50,
  feed 10, reels 6, comments 20, search 20; server clamps `limit` to ≤ 100
  and returns `{ items, nextCursor }`. No offset pagination (drifts on live
  data and forces deep scans).
- **Field selection / slim DTOs:** list endpoints return summary shapes
  (e.g. chat row has last-message preview, unread count, avatar URL variant
  — not full message history or user profile). Detail endpoints fetch the
  rest. Support `?fields=` only if a real screen needs it; prefer separate
  summary/detail DTOs.
- **Coalesce & debounce:** search input debounce 200–250 ms, cancel the
  in-flight request with `AbortController` (`cancel()` in Kotlin); dedupe
  identical in-flight GETs; batch read receipts/typing per chat; coalesce
  multiple WS events into one UI frame (`requestAnimationFrame`).
- **Timeouts & retries:** connect/read timeout ~10 s (shorter for search:
  5 s); retry only idempotent requests with exponential backoff + jitter
  (base 500 ms, cap 15–30 s, max 3–5 attempts); respect `Retry-After` on
  429/503; never retry non-idempotent sends without `clientId` idempotency.
- **WebSocket:** compact envelope `{ seq, type, ts, chatId?, data }`; send
  diffs/events only (never snapshots over WS); client→server typing/receipt
  events throttled (typing at most every 2–3 s while composing); reconnect
  with backoff + jitter and `since: seq` resume; fall back to SSE
  `GET /api/v1/events` with `Last-Event-ID` when WS fails; heartbeat ping
  ~25–30 s.
- **HTTP/2 / HTTP/3 keep-alive** everywhere; avoid polling loops — use WS
  with `sync?since=seq` after reconnect.

### 4.2 Media over the network

- Server stores variants and serves the right one: URL params or hashed
  filenames (`photo-480.avif`, `photo-960.avif`) + `srcset`/`sizes`; serve
  `Accept`-negotiated AVIF → WebP → JPEG fallback (AVIF only if measured
  smaller for that asset).
- Upload path: client compresses/resizes before upload — web uses
  `canvas`/`OffscreenCanvas` (or `createImageBitmap` + `convertToBlob` to
  WebP/AVIF at max 1600 px long edge, quality 0.82; video capped 720p /
  ≤ 15 s or trimmed); Kotlin uses `BitmapFactory` `inSampleSize` /
  `ImageDecoder` + JPEG/WebP re-encode at ≤ 1600 px. Server validates size
  (≤ 8 MB), strips EXIF, re-encodes `image` crate outputs and rejects
  oversized bodies with 413.
- **Client image cache:** memory LRU + disk cache keyed by URL hash, max
  50 MB, revalidate with ETag.

---

## 5 · Kotlin app (`mobile-kotlin/`)

Per the spec (Compose BOM + Material3 only, minSdk 26):

- **Lists:** `LazyColumn(key = { it.id }, contentType = { ... })` for chats,
  messages, feed; `HorizontalPager(key = ...)` for tabs; `VerticalPager(key
  = ...)` for reels/stories. Stable keys + immutable models
  (`kotlinx.collections.immutable`) prevent recomposition of whole lists.
  `contentPadding` handles the floating composer/dock; no nested scroll with
  unbounded lists.
- **Drag/animation cost:** read gesture offsets inside `graphicsLayer { }`
  lambdas, `Animatable`/`anchoredDraggable`, no state reads per frame in
  composition; `MotionDurationScale == 0` path.
- **Images (Coil 3):** `AsyncImage`/`ImageRequest` with `size()` or
  `Size.ORIGINAL` avoided — always downsample to the target composable size
  (`size(96.dp)` etc.), `crossfade(false)` for lists, `allowHardware(true)`,
  memory cache ≤ 10 % heap, disk cache ≤ 50 MB; reuse cached URLs so ETag /
  304 works. Prefetch only the next 1–2 feed items (and not in data-saver).
- **Video (Media3 ExoPlayer):** pool of ≤ 3 players, preload ±1 reel only,
  release offscreen; pause on lifecycle `ON_STOP`; in data-saver mode show
  poster and require tap-to-play, no preload, no autoplay. Use `PlayerView`
  with `surface_type=surface_view` not `texture_view` unless needed.
- **APK size:** enable R8 (`isMinifyEnabled = true`, `isShrinkResources =
  true`, `proguard-android-optimize.txt`) in release — the current
  `mobile-kotlin/app/build.gradle.kts` still has `isMinifyEnabled = false`
  and must be flipped and measured; ship an Android App Bundle (ABI/density
  splits); avoid any dependency not in the spec (no Hilt, no Retrofit if a
  small Ktor/OkHttp client suffices, no unused Material icons); compress
  bundled media to WebP/AVIF and faststart MP4; keep `res/` tiny; check with
  `./gradlew :app:assembleRelease` + `apkanalyzer apk summary`.
- **Startup:** Baseline Profile (`baseline-prof.txt`) + Macrobenchmark;
  lazy-init DI/analytics-free startup; no disk/network reads in
  `Application.onCreate`; first frame from local fixtures/tokens.
- **Networking:** OkHttp (or Ktor) with gzip/Brotli `Accept-Encoding`,
  transparent HTTP cache (`Cache(dir, 50 MB)`) honoring ETag /
  `Cache-Control`, 10 s timeouts, retry with backoff for idempotent calls,
  WS reconnect with `since=seq`; compact DTOs via `kotlinx.serialization`
  with `explicitNulls = false` / `encodeDefaults = false`; `MockApi` builds
  offline with zero network.
- **Data-saver toggle** in Settings (DataStore-backed, default follows
  `ConnectivityManager.isActiveNetworkMetered` or user choice): applies to
  Coil (`CachePolicy`/smaller size), media autoplay, prefetch and feed page
  size (e.g. 6 instead of 10). Expose state via `OrbitStore`.
- **Haptics/motion budgets:** light haptic only on real interactions; no
  continuous animation loops offscreen; pause typing dots when screen not
  resumed.

---

## 6 · Rust backend (`backend-rust/orbit-server`, Axum + Tokio)

Current state: `Cargo.toml` has `tower-http` with `cors`, `fs`, `trace`
only — **no compression, no cache headers/ETag layer yet**, and media is
re-encoded with the `image` crate (WebP/JPEG/PNG). Treat the items below as
the required hardening before release.

- **Response compression:** add `tower-http` features `compression-br`,
  `compression-gzip`, `compression-zstd` (Brotli preferred, gzip fallback,
  zstd optional) and wrap the router with `CompressionLayer::new()` — ensure
  it sits **inside/after** `TraceLayer` so the outer response is compressed,
  and that it applies to JSON + static + HTML, with `Vary: Accept-Encoding`.
  Skip compression for already-compressed media/fonts and tiny bodies.
- **Cache / ETag:**
  - JSON: compute a strong ETag (hash of canonical JSON bytes or a
    resource/user version counter); return `304` when `If-None-Match`
    matches; `Cache-Control: private, max-age=0, must-revalidate` for
    user-scoped data, `no-store` for auth tokens.
  - Static: hashed filenames → `public, max-age=31536000, immutable`;
    `index.html` → `no-cache` + ETag. `tower-http` `SetResponseHeaderLayer`
    or per-handler headers; `ServeDir` with precompressed variants where
    possible.
- **Compact DTOs:** `#[serde(skip_serializing_if = "Option::is_none")]` on
  optional fields, serialise compact JSON (no pretty print), no duplicated
  nested objects in list endpoints; add a `Summary` DTO for chat rows, feed
  cards, reel cards, user mini-profile. Keep `camelCase` contract fields
  matching the fixtures/OpenAPI.
- **Pagination & limits:** clamp `limit` (default as in §4.1, max 100);
  cursor-based (`nextCursor` opaque base64/seq); reject malformed cursors
  with 400 `error.code`; cap `GET /sync?since=` batches (e.g. 500 events per
  page).
- **Body limits:** `DefaultBodyLimit::max(8 * 1024 * 1024)` on uploads
  (lower, e.g. 256 KB, on JSON routes); enforce multipart field size and
  reject oversized bodies early with 413; validate content-type and
  dimensions before decoding images to avoid decompression bombs.
- **WS:** enable `permessage-deflate` (Axum/Tokio-Tungstenite
  `WebSocketConfig` + `deflate` feature) with a sensible window; cap frame
  size (≤ 4 KB client→server, server messages ≤ 16 KB); throttle typing /
  presence broadcasts server-side; send `seq` on every event; heartbeat.
- **Handler efficiency:** avoid cloning large vectors; paginate at storage
  layer (don't load all messages then slice); use `Arc`/immutable snapshots;
  cache seeded fixtures; no blocking `image` work on the Tokio runtime
  (`spawn_blocking`); release profile with `lto = "thin"`, `codegen-units =
  1`, `strip = true`.
- **Benchmarks / tests:** add a `criterion` bench or lightweight integration
  test asserting serialized sizes per endpoint (e.g. feed page ≤ 10 KB br,
  chat page ≤ 6 KB br), compression round-trip (`Accept-Encoding: br` →
  `Content-Encoding: br`), ETag/304 flow, pagination clamp, 413 on oversized
  upload, and WS deflate negotiated. Run `cargo test` in `backend-rust/`.

---

## 7 · Data-saver mode behaviour matrix

| Behaviour | Web (`web/`) | Kotlin (`mobile-kotlin/`) | Rust (`backend-rust/`) |
| --- | --- | --- | --- |
| Default activation | `navigator.connection.saveData`, `prefers-reduced-data: reduce`, or Settings toggle (`localStorage`) | Settings toggle in DataStore; suggested when `isActiveNetworkMetered` | n/a (client-driven), but accepts `?saver=1` / `X-Orbit-Data-Saver: 1` header to tailor responses |
| Reels/stories autoplay | off; poster + tap-to-play; no preload | off; ExoPlayer poster + tap; no preload; pool releases players | serves poster URL only when client asks for list (`saver` → poster instead of preview URL) |
| Feed/chat images | smallest `srcset` candidate / thumbnail (≤ 360 px); no full-res lightbox prefetch | Coil requests thumbnail size, no prefetch beyond viewport | list DTO returns `thumbUrl`; full media only on detail request |
| Video preload | none; `<video preload="none">`, element created on play | ±1 preload disabled; `preload=none` | omit `previewUrl` in saver mode if not needed |
| Fonts | system fallback first; font files still loaded only if not `save-data`? keep local subsets (small) but no extra weights | bundled variable font only, no extra downloads | n/a |
| Background prefetch | none (no next feed/chat page prefetch, no link prefetch) | none | cursor pages stay small; server doesn't push |
| API page size | defaults (20/50/10/6) — can request smaller | feed 6, messages 30, chats 15 | accepts smaller `limit`, clamps max 100 |
| Uploads | client resize/re-encode: img ≤ 1600 px WebP q0.82; video ≤ 720p / ≤ 15 s | `inSampleSize`/`ImageDecoder` → ≤ 1600 px JPEG/WebP q0.82 | enforces ≤ 8 MB, re-encodes and stores variants |
| WS / realtime | WS compact events, reconnect backoff, no polling; typing throttled | OkHttp WS, backoff + jitter, `since=seq`; typing throttled | permessage-deflate, compact envelope, server throttles typing/presence, seq on every event |
| Offline | Cache Storage shell + last pages, sync on reconnect, offline banner | Room/in-memory last pages + offline banner, retry queue with `clientId` | `GET /sync?since=seq` resumable, idempotent send on `clientId` |
| Caching | immutable hashed assets, ETag/304 API | OkHttp cache + Coil disk cache, ETag/304 | ETag + Cache-Control + compression |
| Indication | small "Data saver" toggle state in Settings; no nag screen | same in Settings/Data & storage | `X-Orbit-Data-Saver` response header when honoured (optional) |

Changing data-saver state must not require an app restart; visible layout and
copy stay identical (same components/states), only media quality/fetching
changes.

---

## 8 · Measurement & verification

There is **no browser available in this CI/sandbox session**, so runtime
measurements below are documented procedures + static budget checks that can
run here. Record actual numbers in `web/REPORT.md` / `mobile-kotlin/REPORT.md`
/ `backend-rust/REPORT.md` when measured on a real machine/device.

### 8.1 Static budget checker (runs here)

```sh
# from the repo root (or worktree)
node scripts/orbit-budget-check.mjs                 # human table + exit 1 on fail
node scripts/orbit-budget-check.mjs --json          # machine-readable JSON
node scripts/orbit-budget-check.mjs --limit 5       # top 5 offenders
node scripts/orbit-budget-check.mjs --include-optional   # also check catalog/lab/prototypes
node scripts/orbit-budget-check.mjs --root web/dist # scan built output instead of source
node scripts/orbit-budget-check.mjs --js-br 48 --css-br 28 --html-br 9  # tighten/relax in KB
node scripts/orbit-budget-check.mjs --js-br 0 --css-br 0 --html-br 0 --js-raw 0 --css-raw 0 --html-raw 0 --vendor-br 0 --vendor-raw 0 --image-kb 0  # disable a check
```

It scans `web/**` (skipping `node_modules`) and classifies:
`html` (entry pages), `css`, `js`, `vendor` (separate budget — `vendor/`,
`prototypes/**/vendor`, `threads-search-vendor`), `optional`
(`prototypes/**`, `catalog.*`, `lab.*`, `components/**` — excluded by default),
`font`, `image`. Text assets are measured raw + **gzip (level 9)** + **Brotli
(q11)** via Node's `zlib.gzipSync` / `zlib.brotliCompressSync`; binaries are
measured raw. Exit code `0` pass, `1` any enforced budget failed, `2` bad
args/root. Run it before every web build/commit and in CI; a release is
blocked on a failing budget unless an explicit, documented exception is
recorded in `TODO.md`/report.

### 8.2 Browser throttling (Chrome/Chromium DevTools)

1. Open DevTools → Network → disable cache for a cold-load run, enable
   "Disable cache", throttle "Fast 4G", then custom:
   - **Slow 4G (T-Mobile-like):** 1.6 Mbps down / 750 kbps up / 150 ms RTT
     (Lighthouse "Slow 4G" preset; typical 3G fallback).
   - **Edge-like:** 400 kbps down / 200 kbps up / 400 ms RTT, 2× CPU
     slowdown.
2. Reload, check Network panel totals: **transferred** bytes for document +
   CSS + JS + fonts must be ≤ 120 KB compressed for the shell; images/video
   counted separately and only when visible.
3. Record LCP (< 2.5 s normal 4G, < 4 s edge-like acceptable for showcase),
   CLS (< 0.1), INP (< 200 ms), total requests (< 15 for first paint),
   long tasks, and whether any request hits a CDN/third party (must be 0).
4. Throttle, then toggle data-saver: verify no `<video>` network request
   until tap, only thumbnail `srcset` candidates load, and no prefetch fires.
5. Offline test: DevTools → Offline after first load → shell + cached pages
   still render with offline state/banner; reconnect replays queued sends.

### 8.3 Lighthouse / WebPageTest

- Lighthouse (mobile preset, simulated throttling, single run + median of 3):
  Performance ≥ 90 target; "Avoid enormous network payloads" clean; no
  render-blocking resources beyond critical CSS; proper image sizing/format;
  font-display swap present; text compression enabled.
- WebPageTest: Moto G4 / Slow 4G (1.6 Mbps, 150 ms) or custom 3G profile;
  look at Speed Index, start render, bytes by content type, 304 ratio,
  waterfall request count and compression headers.
- Curl spot-check:
  `curl -sI -H 'Accept-Encoding: br,gzip' https://<host>/` → expect
  `content-encoding: br`, `cache-control`, `etag`, `vary`; API: first GET
  returns ETag, second with `If-None-Match` returns `304`.

### 8.4 Kotlin / Rust

- Kotlin: `./gradlew :app:assembleRelease` then `apkanalyzer apk summary`
  (size per ABI) and `./gradlew :app:assembleRelease` + Macrobenchmark
  (`StartupTimingMetric`, `FrameTimingMetric`) on a Pixel 6a class device;
  verify jank < 1 % on chat scroll / reels pager; Studio Network Inspector /
  OkHttp logs confirm gzip + 304 + WS reconnect.
- Rust: `cargo test` plus benchmarks; `curl -sI -H 'Accept-Encoding: br'`
  against each route; measure serialized size of fixture pages; check
  `Content-Encoding`, `ETag`, `Cache-Control`, `Vary` headers and 413 on
  > 8 MB upload; `cargo build --release` and compare binary size.

---

## 9 · QA checklist (per batch / release)

- [ ] `node scripts/orbit-budget-check.mjs` passes (or documented exception
      with numbers); HTML ≤ 12 KB br, CSS ≤ 36 KB br, JS ≤ 72 KB br,
      vendor separate; no single image > 150 KB; no single reel > 1.2 MB.
- [ ] No third-party script, font, CDN, analytics or runtime CDN call in
      `web/index.html` or critical JS/CSS; fonts and icons are local.
- [ ] Images use AVIF/WebP + `srcset`/`sizes` + explicit dimensions +
      `loading="lazy"` below the fold; offscreen media pauses/releases.
- [ ] Critical CSS inlined or small; non-critical CSS/JS deferred; initial
      requests < 15; no blocking render resources.
- [ ] Static assets hashed + immutable cache; `index.html` + API send ETag
      and answer `If-None-Match` with 304; Brotli/gzip enabled on server/CDN
      (`Vary: Accept-Encoding`); HTTP/2 or 3.
- [ ] API list endpoints are paginated (cursor, clamped limit), return slim
      DTOs, compact JSON; no endpoint returns > 256 KB raw; errors ≤ 200 B.
- [ ] Search is debounced and cancels in-flight requests; identical GETs
      coalesced; no polling loops; WS reconnects with backoff + `since=seq`
      and falls back to SSE.
- [ ] Uploads are resized/compressed client-side; server enforces 8 MB limit
      and re-encodes; media variants served by size.
- [ ] Data-saver mode works on web + Kotlin (toggle persists, no autoplay,
      thumbnails only, no prefetch, smaller pages) and Rust honours it where
      applicable; offline/error/loading states still render.
- [ ] Kotlin release build: R8 + resource shrinking on, App Bundle per-ABI
      size ≤ 12 MB, Baseline Profile, cold start ≤ 500 ms, LazyColumn/Pager
      keys + contentType, Coil downsampling + cache limits, offscreen
      players released.
- [ ] Rust: tower-http compression-br/gzip enabled, ETag/Cache-Control,
      `DefaultBodyLimit`, WS deflate, sync batching, no blocking work on
      Tokio, size tests green.
- [ ] DevTools Slow 4G (1.6 Mbps / 150 ms) + edge-like profile measured and
      numbers recorded; Lighthouse mobile ≥ 90 target; no browser here means
      those runtime numbers must be marked unverified until run.
- [ ] Docs updated with any budget exception or intentional skip; no secrets
      in config/logs; standalone Orbit only.

---

## 10 · Anti-patterns (do not ship)

- Bundling a framework/vendor runtime or CDN-hosted fonts/icons on the
  showcase critical path; "just lazy-load a 250 KB carousel library".
- Inlining the full stylesheet/JS into every HTML file, or shipping one
  un-split bundle with every screen/prototype/catalog script.
- Loading all feed/chat images eagerly, no `srcset`/dimensions, PNG/JPEG
  originals (> 150 KB), or autoplaying multiple videos.
- Full-resolution uploads from clients; server accepting unbounded bodies;
  decoding huge images on the async runtime.
- Unpaginated lists, offset pagination, pretty-printed JSON, nested
  duplication in list DTOs, 200 KB snapshot pushes over WebSocket.
- Polling every second instead of WS + `sync?since=`; retrying non-idempotent
  POSTs; reconnect storms without backoff/jitter.
- Missing compression or cache headers; `Cache-Control: no-store` on hashed
  static assets; `no-cache` on everything or `immutable` on `index.html`.
- Data-saver as a cosmetic label with no behaviour change; prefetching next
  pages/media in data-saver or metered mode.
- Kotlin: `LazyColumn` without keys, loading original-size bitmaps into
  memory, R8 disabled in release, multiple ExoPlayers kept alive offscreen,
  blocking work in `onCreate`.
- Rust: compression added outside tracing/static layers incorrectly,
  blocking image resize inside a Tokio task, loading all rows then slicing in
  memory, missing body limit, WS without frame cap.
- Testing only on localhost/fast Wi-Fi or `python3 -m http.server` (no
  compression) and calling it "fast enough for mobile".
