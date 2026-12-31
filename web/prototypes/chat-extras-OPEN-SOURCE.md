# Chat extras prototype: open-source and port notes

`web/prototypes/chat-extras.html` is a standalone Orbit showcase of chat extras. It runs from any
static server with no build step and no network calls. The page imports `web/css/tokens.css`
read-only, uses local photos from `web/assets/photos/`, and keeps all mock data inside
`chat-extras.js`.

## What ships in this prototype

| Piece | Source | Licence / notes |
| --- | --- | --- |
| Chat extras UI, state and mock data | `web/prototypes/chat-extras.css`, `chat-extras.js` | Written for this prototype, no third-party runtime code. |
| Design tokens and self-hosted fonts | `web/css/tokens.css` (Onest, Sora WOFF2 in `web/assets/fonts/`) | Onest and Sora are SIL OFL 1.1. Imported read-only; no Google Fonts or CDN requests. |
| Icon sprite | Inline at the top of `chat-extras.html` | Own 24-grid SVG symbols, no icon font and no third-party icon package. |
| Photos | `web/assets/photos/*.webp` | Existing local Orbit fixture photos; lazy-loaded, with a data-saver placeholder mode. No hotlinks. |
| Reaction tray glyphs | Inline SVG inside `chat-extras.js` (`REACTION_ART`) | Own-drawn reactions so the six quick reactions render consistently even without a system emoji font. |
| QR share code | `qrSvg()` in `chat-extras.js` | Deterministic mock matrix drawn locally from a seeded pattern. It is a visual mock, not a scannable QR standard implementation. |

The emoji grid in the Stickers tab is drawn with the same local SVG art (`REACTION_ART`) and
inserts the matching Unicode emoji into the composer; the composer itself uses the viewer's system
emoji font. Everything else, including the quick reaction tray and reaction pills, is self-contained.

## Open-source options for a real product

These are not bundled here; they are the recommended replacements when moving from mock to
production. Check each project's current licence and security advisories before shipping.

| Prototype area | Recommended open-source option | Licence | Why |
| --- | --- | --- | --- |
| Scannable QR sharing | `qrcode-generator` (Kazuhiko Arase) or `qr-code-styling` | MIT | Standards-compliant QR payloads, error correction and downloadable SVG/PNG. Replace `qrSvg()` and keep the same sheet UI. |
| Icon set | Lucide | ISC | Same 24-grid, 1.75 stroke language as the inline sprite. Tree-shake only the icons used. |
| Compose bottom sheets and dialogs | Material 3 `ModalBottomSheet`, `AlertDialog`, `SnackbarHost` with Orbit tokens | Apache-2.0 | Handles accessibility, insets and predictive back; keep the detent and drag thresholds from the design spec. |
| Compose camera mock / real capture | CameraX `PreviewView`, `ImageCapture`, `Recorder` | Apache-2.0 | Real capture, flip and pause/resume recording; request camera and microphone permissions with `ActivityResultContracts`. |
| Compose audio recording | `MediaRecorder` or `AudioRecord` plus a waveform view | Apache-2.0 / platform | Hold-to-record, slide-cancel and pause/resume map to `detectDragGestures` and a foreground service. |
| Compose local media thumbnails | Coil 3 (`coil-compose`, `coil-video`) | Apache-2.0 | Lazy thumbnails, video frames, memory and disk cache for gallery and file previews. |
| Compose drag-to-dismiss sheet | Material 3 `ModalBottomSheet` or `org.burnoutcrew.composereorderable` / `sh.calvin.reorderable` for lists | Apache-2.0 | Provides fling detents and accessibility without custom pointer handling. |
| Web camera/gallery (production) | `navigator.mediaDevices.getUserMedia` and `<input type="file" multiple accept="image/*,video/*">` | Platform | The prototype uses a mock viewfinder and local fixture tiles on purpose so the demo stays offline. |
| Web QR display | `qrcode-generator` | MIT | Small, dependency-free browser build. Expose the contact invite URL only after user confirmation. |

## Parity notes

- **Location:** permission primer, static place card, live card with timer, Stop sharing confirm and
  Open in maps are all mocked in memory. Compose should use `ActivityResultContracts.RequestMultiplePermissions`
  and stop live sharing on a foreground-service timeout.
- **View once:** reveal, countdown and consumed state are enforced in the client state. Production
  needs the server to revoke the media URL after first read and never expose it again.
- **Calls:** the call screen is a visual state machine only. Real calls need WebRTC signalling and
  TURN credentials from the backend.
- **Uploads:** optimistic `uploading → sent → delivered → read`, pause while offline and Retry are
  simulated with timers. Replace with the real upload endpoint and idempotent client IDs.
- **Data saver:** pauses chat photos until tapped. Production can combine it with the system
  Data Saver flag and lower-resolution thumbnails.
