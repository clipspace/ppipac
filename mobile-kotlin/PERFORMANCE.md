# Orbit Kotlin — performance & slow-network notes

Goal: stay lightweight on slow mobile data (T-Mobile-class links) and on mid/low-end Android
devices. This file records what was audited, what changed, the budgets, and what is intentionally
left for a later device-backed pass.

## Budgets (targets)

| Area | Budget | Current implementation |
| --- | --- | --- |
| Debug APK | reference only | 13.14 MB (unminified, debuggable, includes full Compose debug dex) |
| Release APK (R8 + resource shrink) | < 4 MB | **2.70 MB** (`assembleRelease --offline`, unsigned) |
| Decoded bitmap cache | ≤ 24 MB or 1/8 heap | LRU keyed by `photo@reqWidth`, clamped 4–24 MB; RGB_565 |
| Local photo assets | ≤ 1.0 MB total | **944 KB** across 25 WebP files (max 900px long side, quality 70) |
| Fonts | needed weights only | Onest 400/500/600/700 + Sora 600/700 static TTF = 468 KB |
| Data-saver image decode | thumbnail | screen-width / 4, min 96px (e.g. 270px on a 1080px screen) |
| API page size | 10–20 items | 20 normal, 10 in Data saver; cursor-based |
| Reel preload | ≤ 1 page | 1 adjacent page normal, 0 in Data saver; offscreen pages stop progress/disc |
| Network timeouts | ≤ 8 s | 8 s connect + read, coroutine cancellation, 3 attempts for idempotent GETs |
| Retry backoff | ≤ 2 s | 300 ms → 800 ms → 2000 ms |
| Startup work | no main-thread decode | bitmap decode on `Dispatchers.IO`, LRU hits are synchronous; no network at startup |

## 1. Image pipeline (local WebP, no new dependency)

`ui/components/OrbitImage.kt` now uses `OrbitBitmapCache` + `rememberOrbitBitmap`:
- `BitmapFactory` two-pass decode (`inJustDecodeBounds`, then `inSampleSize` power-of-two via
  `OrbitPerf.sampleSizeFor`) targeting the **screen width in px** instead of full resolution.
- `Bitmap.Config.RGB_565` and `inDither = false` (photos have no alpha) → half the memory per image.
- `LruCache<String, Bitmap>` sized at `1/8 heap`, clamped **4–24 MB**, keyed by `photo@reqWidth`.
- Decode runs on `Dispatchers.IO`; cached hits are read synchronously in `remember` (no flash).
  While decoding, the exact final geometry shows a deterministic gradient placeholder (no CLS).
- Data saver: `OrbitPerf.imageRequestWidth` asks for **screen width / 4 (min 96px)** → small
  thumbnail decode; `rememberSystemDataSaver()` reads `ConnectivityManager.restrictBackgroundStatus`
  (uses normal `ACCESS_NETWORK_STATE`, no runtime prompt).
- `OrbitPhotoFilters` are applied as draw-time `ColorFilter`s, not baked into cached bitmaps.
- `OrbitBitmapCache.preload` is bounded to 3 keys and never called in Data saver.

Assets: all 25 `res/drawable-nodpi/*.webp` were re-encoded with ImageMagick
(`-strip -resize 900x900> -quality 70`), shrinking 1.32 MB → **944 KB** (-29%).
Font subsetting (`pyftsubset`) was not available on the machine and installing tooling outside
the sandbox was avoided; only the six weights actually used are bundled (468 KB). If a smaller
release is needed later, subsetting Onest/Sora to Latin + Latin-ext is the next easy win.

## 2. Recomposition, lists & offscreen work

- `@Immutable` on all UI data models (`data/Models.kt`) so Compose can skip unchanged rows.
- Stable keys + `contentType` on lazy lists: conversation bubbles (`contentType = kind`), inbox
  rows (`dm`/`group`), feed posts (`post`), story tray (`story`), reels `VerticalPager`
  (`key = reel.id`).
- Reels: `beyondViewportPageCount = OrbitPerf.reelPrefetch(dataSaver)` (1 normal, **0 Data saver**).
  Only the settled page advances progress/audio disc; offscreen pages reset `progress` to 0 in
  `LaunchedEffect(isCurrent)`, pause their animation loops and have no preload in Data saver.
- Data saver pauses decorative/heavy motion: reel audio disc static, heart bursts become short
  fades, skeleton pulse static, story viewer requires manual taps (no auto-advance), reel
  autoplay off until the user taps ("Data saver: tap to play").
- `derivedStateOf` for feed scroll-to-bottom pill, `graphicsLayer { }` lambdas for drag/zoom/
  scale motion (zero recomposition per frame), `LazyColumn(reverseLayout = true)` chat list with
  stable keys.
- No startup network work: `OrbitStore` starts from bundled fixtures; onboarding is fully local.

## 3. Data saver mode

Toggle: **Settings → Chats & media → Data saver** (persists for the session; Android system Data
Saver is auto-detected and OR-ed via `OrbitPerf.effectiveDataSaver(store.dataSaver, systemDataSaver)`).
It is exposed through `OrbitTheme(dataSaver = …)` / `Orbit.dataSaver`.

When active:
- Reels do not autoplay and prefetch nothing; tap starts playback explicitly; audio disc is static.
- Stories do not auto-advance (static bars, manual next/previous controls).
- Images decode as ~quarter-width thumbnails (min 96px), placeholders shown until ready.
- Heart bursts, skeleton pulses and disc rotation fall back to short/instant states.
- HTTP requests send `X-Orbit-Data-Saver: 1`, `X-Orbit-Image-Quality: eco` and `limit=10`
  (vs `limit=20`); the mock feed returns a compact first page (4 posts, one photo each) with a
  distinct ETag so switching saver mode invalidates the cached response.
- Battery of mock helpers: `MockOrbitApi.chatsPage`, `messagesPage`, `feedCached`.

## 4. Network layer (typed placeholder, real client mechanics)

`data/OrbitApi.kt` — `OrbitHttpClient` (HttpURLConnection, zero extra deps):
- `Accept-Encoding: gzip` + manual `GZIPInputStream` decode.
- In-memory GET cache with `ETag` storage and `If-None-Match`; `304` reuses the cached body.
- 8 s connect/read timeouts (AbortController-style cancellation via coroutine cancellation).
- Retry with backoff only for idempotent GETs on network error / 408 / 429 / 5xx:
  300 ms → 800 ms → 2000 ms, max 3 attempts. Mutations are not retried so `clientId`
  idempotency stays on the server/send path.
- Compact JSON request bodies (`OrbitHttpClient.compactJson`, whitespace stripped outside strings).
- Data saver headers + small page limit appended to GET queries.
- `HttpOrbitApi.health()` is a real `/health` probe; data endpoints remain typed placeholders
  until the Rust `/api/v1` contract is wired (demo mode always uses `MockOrbitApi`).

## 5. Packaging

- Release build: `isMinifyEnabled = true`, `isShrinkResources = true` with the default
  `proguard-android-optimize.txt` + module rules; verified with
  `./gradlew :app:assembleRelease --offline` → **2.70 MB** unsigned APK (debug stays 13.14 MB).
- No new Gradle dependency; `assembleDebug --offline` and `testDebugUnitTest --offline` stay green.
- Baseline profile generation is not enabled (requires a device/emulator run and is out of scope
  for the offline showcase batch); add Macrobenchmark + baseline profile once the release is
  installed on a Pixel 6a-class device.

## 6. Tests

`OrbitPerformanceTest` (11 tests) + `OrbitLogicTest` (25 tests) cover:
- Data-saver OR-ing (user toggle + system saver), image request widths, quality label,
  paging sizes, reel prefetch count, autoplay policy, bitmap cache clamp.
- Subsampling (`sampleSizeFor`) for typical photo sizes and edge inputs.
- Retry/backoff policy, conditional GET/ETag helpers, compact JSON.
- `MockOrbitApi` cursor paging for chats/messages, ETag 304 reuse, Data saver compact feed.

## 7. Known gaps / next steps

- No on-device Macrobenchmark / frame-timing trace in this batch; jank is addressed structurally
  (stable keys, immutable models, draw-phase state reads) but not measured on hardware.
- Release APK is unsigned (debug-signed debug APK remains the install target for the showcase).
- Feed posts are 6 local fixtures, so `LazyColumn` recycling is exercised only lightly; cursor
  pagination is implemented in the mock API but the screen still loads the full demo list.
- A real network inspector / bandwidth test on T-Mobile is not possible from this sandbox.
