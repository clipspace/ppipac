# Gallery, Multi-photo Picker & Media Tools prototype — open-source components

`web/prototypes/gallery-media.html` is a standalone, offline-capable Orbit showcase page.
Everything it needs is local; there are no CDN, font, image or API calls at runtime. The page
keeps Orbit's "Soft Signal" tokens (`web/css/tokens.css`, read-only import) and all motion,
gesture and accessibility rules from the design spec.

## Vendored libraries (permissive licence, unmodified upstream build)

| Library | Version | Licence | Copyright | Vendored file(s) | Used for |
| --- | --- | --- | --- | --- | --- |
| SortableJS | 1.15.6 | MIT | © 2019 All contributors to Sortable | `web/prototypes/vendor/sortable/Sortable.min.js`, `web/prototypes/vendor/sortable/LICENSE` | Drag-reorder of the multi-photo picker's bottom preview strip (`#pickerTrack`) and the step-2 order list (`#arrangeTrack`) in `initPickerSortables()` (`gallery-media.js`). |

Loaded as a classic `<script>` tag before `gallery-media.js`, so the prototype works from any
static server with no build step. If the library is missing the page degrades gracefully: focus
any thumbnail in a strip and press Left / Right arrow to move it (`moveStripItem()`), or Delete
to remove it; each item is a real button with its own remove button, so that keyboard and
screen-reader path works the same whether SortableJS is present or not.

### SortableJS — MIT

- Source: https://github.com/SortableJS/Sortable
- Build: `Sortable.min.js` 1.15.6, upstream UMD build with its original `/*! Sortable 1.15.6 - MIT */`
  header retained. Not modified by Orbit.
- SHA-256: `Sortable.min.js` `6d0a831fc19b4bae851797ad3393157e861afb7862459c11226359b27e2c4337`;
  `LICENSE` `e94dfc31e800d169257569db270457c9f028440c9ccae41e7eb78b2db18f1298`.
- Licence text alongside in `vendor/sortable/LICENSE`.
- Used only for pointer drag sorting. Touch drag starts after a 110 ms hold (`delayOnTouchOnly`)
  so vertical page scrolling is not hijacked; `filter: '.strip-remove'` keeps the remove button
  clickable. Order changes are synced back to state in `syncPickerOrderFromTrack()` on `onEnd`.

## Built in-house (no third-party code)

- **Album grid & gallery** — albums (Recent, Camera, Screenshots, Videos, Favourites, Downloads),
  date / duration / live-photo / motion / view-once badges, search, filter chips, density
  toggle, multi-select (tap, shift-range, select-all, box drag), move / share / export / delete
  sheets, undo, empty and loading states, lazy thumbnails, and a persisted data-saver toggle
  (top bar) that renders procedural thumbnails at 40% resolution.
- **Procedural photos** — all mock imagery is generated at runtime as seeded SVG scenes encoded
  as small `data:image/svg+xml` URIs (`sceneSVG()`), so there are no image files or large base64
  blobs, and nothing is fetched over the network.
- **Multi-photo picker** — N-item limit counter, selection strip, per-photo captions, step 2
  (order / crop ratio / caption / quality), simulated upload queue with cancel / retry / success,
  per-item progress driven by a 240 ms interval, and a deterministic first-attempt failure on the
  second item so the retry path is demonstrable.
- **Camera mock** — permission primer, viewfinder with grid / flip / flash / timer, shutter
  flash animation, photo review (retake / use), simulated video record timer with pause/resume.
- **Image editor / cropper** — aspect chips (1:1, 4:5, 16:9, free), pointer crop handles,
  rotate / flip, filter presets with intensity slider, adjustment sliders, text and sticker
  overlays, a Compare toggle that shows the original before edits, save / copy.
- **Video trim** — filmstrip timeline generated from procedural frames, draggable trim handles
  and playhead, play / pause loop, mute / volume, cover picker, export progress sheet.
- **Lightbox / viewer** — Pointer Events swipe carousel, pinch and double-tap zoom (1–4×) at the
  focal point, bounded pan, drag-down dismiss, thumbnail strip, metadata sheet, download /
  share / copy link / favourite / delete, slideshow (disabled under reduced motion), hold-to-reveal
  view-once items, and file preview cards (PDF, audio, archive) whose audio waveform seeks on
  click or tap.
- **Icon sprite** — inline SVG symbols in `gallery-media.html` (24 grid, 1.75 stroke, round
  caps/joins). No icon font or third-party icon set.
- **Fonts** — Onest and Sora variable fonts (SIL OFL 1.1), already self-hosted in
  `web/assets/fonts/` and loaded through `web/css/tokens.css`; no Google Fonts request.

## Alternatives for the Kotlin Compose port

| Prototype component | Compose replacement (foundation / AndroidX, no third-party dependency needed) | Optional OSS alternative |
| --- | --- | --- |
| SortableJS strip / order reorder | `LazyRow` / `LazyColumn` + `Modifier.pointerInput { detectDragGesturesAfterLongPress { … } }` with `graphicsLayer { translationX/Y }` on the dragged item; persist order on drop. Same Left / Right arrow-key reorder and Delete-to-remove semantics as the accessible path. | `sh.calvin.reorderable` (Apache-2.0) or `org.burnoutcrew.composereorderable` (Apache-2.0). |
| Procedural photo thumbnails | `Canvas` / `drawBehind` gradients or bundled AVIF/WebP via Coil 3 with `crossfade`, memory + disk cache and data-saver override (`ImageRequest.Builder.dataSource(DataSource.DISK)`). | Coil 3 (Apache-2.0), Landscapist (Apache-2.0). |
| Multi-photo picker | `ActivityResultContracts.PickMultipleVisualMedia(maxItems)` (AndroidX Activity 1.7+) → selected URIs as the system picker; custom in-app grid for the showcase. | AndroidX PhotoPicker (Apache-2.0), Matisse (Apache-2.0). |
| Camera capture | CameraX `PreviewView` + `ImageCapture` / `Recorder` (video with pause/resume) and `PermissionController`; `LifecycleCameraController`. | CameraX (Apache-2.0). |
| Image cropper | Custom `Canvas` with `graphicsLayer { scaleX, scaleY, translationX/Y, rotationZ }` and `CropRect` mapping; aspect chips set a `clip` shape. | `com.vanniktech:android-image-cropper` (Apache-2.0), `uCrop` (Apache-2.0). |
| Filters & adjustments | `ColorMatrixColorFilter` / `ColorMatrix` on `ImageFilter` (`AndroidImageBitmap`), or `RenderEffect` (API 31+) for blur; slider maps to matrix values. | GPUImage 3 for Android (Apache-2.0), Coil filters transform. |
| Text / sticker overlays | `Box` + `Modifier.offset` / `graphicsLayer` and `detectTransformGestures` for move, pinch-scale, rotate. | — |
| Video trim & export | Media3 `Transformer` with `MediaItem.ClippingConfiguration(startPositionMs, endPositionMs)` and `OverlayEffect` for cover; ExoPlayer preview with `PlayerView`. | Media3 (Apache-2.0), FFmpegKit (LGPL, kept out of the prototype). |
| Lightbox zoom / pan / dismiss | `Modifier.pointerInput` with `detectTransformGestures`, `TransformableState`, vertical-drag dismiss on `graphicsLayer { translationY, alpha }`; `HorizontalPager` for the album. | Telephoto (Apache-2.0) `ZoomableAsyncImage` — drop-in for zoom + pan + subsampling. |
| Sheets / dialogs / toasts | Material3 `ModalBottomSheet`, `AlertDialog`, `SnackbarHost` with Orbit tokens overriding colours and shapes. | — |
| File previews (PDF / audio / archive) | `PdfRenderer` / `AndroidView(PDFView)`, Media3 `ExoPlayer` for audio, archive listing via `java.util.zip`. | AndroidX PDF (Apache-2.0). |

## Alternatives for the Rust backend / web layer

| Prototype need | Rust-side option |
| --- | --- |
| Web shell | Keep this vendored MIT UMD build via `wasm-bindgen` / `web-sys` JS interop, or replace SortableJS with **Swiper** (MIT) / **dnd-kit** (MIT, React only) / **@use-gesture/vanilla** (MIT) if the page moves to a framework. |
| Server-side thumbnails & crop | `image` crate (MIT/Apache-2.0) for decode, resize, crop, rotate/flip and WebP/AVIF encoding; `fast_image_resize` (MIT) for speed. |
| Server-side filters | `image` + `imageproc` (MIT/Apache-2.0) `filter3x3`, `brightness`/`huerotate` equivalents, or send the `ColorMatrix` from the client and re-apply authoritatively. |
| Metadata (EXIF, device, GPS) | `kamadak-exif` (BSD-2-Clause) or `rexif` (MIT) — parse on `POST /media`, store place/device alongside `Media`. |
| Video trim & filmstrip | `ffmpeg` sidecar (LGPL/GPL build depending on codecs) invoked with `-ss/-to -c copy` or re-encode; `ffprobe` for duration/keyframes; `ffmpeg-next` (MIT) bindings if in-process is preferred. |
| Streaming upload with progress | `axum` multipart (`axum::extract::Multipart`) to local `./data/media`, optional `tower-http` `RequestBodyLimitLayer`, resumable chunk endpoint for large files. |
| Native Rust desktop (egui / iced / gpui) | Built-in drag-and-drop and pointer/zoom events replace JS libraries; render filmstrip/crop on GPU textures directly. |

## Considered but not vendored

- **PhotoSwipe 5 (MIT)** — excellent lightbox, but ESM-only distribution plus its own CSS; the
  in-house lightbox matches the Orbit stage tokens and reuses the same tokens for reduced motion.
- **Cropper.js 2 (MIT)** — capable but heavier than the crop box needed here; the in-house
  cropper keeps the crops aspect-locked to the selected chip with keyboard-accessible handles.
- **hammer.js (MIT)** — unmaintained; Pointer Events cover swipe, pinch, pan and drag-dismiss.
- No GPL/AGPL code, no CDN-required runtime, no framework/runtime dependency.

## Attribution checklist

- Keep `web/prototypes/vendor/sortable/LICENSE` next to `Sortable.min.js`.
- Keep the header comment in `web/prototypes/gallery-media.js` mentioning SortableJS 1.15.6 (MIT).
- Keep the `<script>` comment in `web/prototypes/gallery-media.html` pointing at this file.
