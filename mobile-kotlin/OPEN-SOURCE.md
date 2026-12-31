# Orbit Kotlin showcase — open-source components & licenses

This module is a **standalone greenfield showcase**. It does not copy code, assets, icons or copy
from any other app. Everything either comes from the pre-cached AndroidX / Compose BOM already
used by the scaffold or is an Orbit component implemented in this repository and documented below.

## 1. Libraries actually used (resolve offline from the Gradle cache)

| Library / artifact | Version | URL | License | What Orbit uses it for | HTML / Rust equivalent or rewrite notes |
| --- | --- | --- | --- | --- | --- |
| Compose BOM `androidx.compose:compose-bom` | 2025.05.01 | https://developer.android.com/jetpack/androidx/releases/compose | Apache-2.0 | Pins every Compose artifact below | HTML: none (vanilla CSS/JS). Rust: none (server only). |
| Compose UI `androidx.compose.ui:ui` | via BOM (1.8.2) | https://developer.android.com/jetpack/androidx/releases/compose-ui | Apache-2.0 | `Text`, `BasicTextField`, `Canvas`, `graphicsLayer`, `pointerInput`, `semantics`, `LocalHapticFeedback`, `Dialog` (OrbitDialog / OrbitModal) | HTML: DOM + CSS + WAAPI. Rust: no UI. |
| Compose Foundation `androidx.compose.foundation:foundation` | via BOM (1.8.2) | https://developer.android.com/jetpack/androidx/releases/compose-foundation | Apache-2.0 | `HorizontalPager`, `VerticalPager`, `LazyColumn`, `LazyRow`, `clickable`/`combinedClickable`, `toggleable`/`selectable`, `transformable` (story canvas), `detectTapGestures`, `detectHorizontalDragGestures`, `detectVerticalDragGestures`, `LocalIndication` ripple, `BasicTextField` | HTML: CSS scroll-snap, Pointer Events, `<dialog>`; Rust: none. |
| Compose Animation `androidx.compose.animation:animation` | via BOM | https://developer.android.com/jetpack/androidx/releases/compose-animation | Apache-2.0 | `AnimatedContent` shared-axis transitions, `animateContentSize` composer, `Animatable`, `spring`, `tween`, `animateFloatAsState`, `rememberInfiniteTransition` | HTML: WAAPI/CSS spring approximations from the same tokens; Rust: none. |
| Material3 `androidx.compose.material3:material3` | 1.4.0 | https://developer.android.com/jetpack/androidx/releases/compose-material3 | Apache-2.0 | `MaterialTheme` (all colour/typography/shape roles overridden by Orbit tokens), `Text`, `CircularProgressIndicator` (OrbitSpinner), `PullToRefreshBox` (Feed + Inbox native pull-to-refresh), `Dialog` window host, default ripple indication | HTML: custom CSS components; Rust: none. Material defaults never define Orbit colours or type. |
| Activity Compose `androidx.activity:activity-compose` | 1.10.1 | https://developer.android.com/jetpack/androidx/releases/activity | Apache-2.0 | `ComponentActivity.setContent`, `enableEdgeToEdge`, `BackHandler` (predictive-edge-friendly back on Android) | HTML: History API + `Esc`; Rust: none. |
| Core KTX `androidx.core:core-ktx` | 1.16.0 | https://developer.android.com/jetpack/androidx/releases/core | Apache-2.0 | AndroidX baseline required by Activity/Compose | n/a |
| Lifecycle Runtime KTX `androidx.lifecycle:lifecycle-runtime-ktx` | 2.9.1 | https://developer.android.com/jetpack/androidx/releases/lifecycle | Apache-2.0 | Coroutine scope / lifecycle baseline used by the scaffold | n/a |
| JUnit `junit:junit` | 4.13.2 | https://junit.org/junit4/ | EPL-1.0 | Pure unit tests for `OrbitLogic`, fixtures contract and `MockOrbitApi` | Rust: `cargo test` contract tests validate the same fixture shapes. |

No GPL/AGPL dependency is present. All runtime libraries above are Apache-2.0.

## 2. Assets & fonts

| Asset | Source | License | Notes |
| --- | --- | --- | --- |
| **Onest** (400/500/600/700 static TTF) | https://fonts.google.com/specimen/Onest (fetched from `fonts.gstatic.com` during the build batch) | SIL Open Font License 1.1 | Bundled in `app/src/main/res/font/onest_*.ttf`; UI/body face. Same family as the HTML WOFF2 subsets. |
| **Sora** (600/700 static TTF) | https://fonts.google.com/specimen/Sora | SIL Open Font License 1.1 | Bundled in `app/src/main/res/font/sora_*.ttf`; wordmark, display, headline. |
| **Local photos** (`res/drawable-nodpi/*.webp`) | Copied from the showcase's own `web/assets/photos/` local set (see `CREDITS.md` in the web batch) | Local showcase assets | Bundled offline; `OrbitImage` also keeps a deterministic surface-2 placeholder while decoding and when a key is unknown. |
| **Orbit icons** (`ui/icons/OrbitIcons.kt`) | Own-drawn on a 24 grid with 1.75 stroke, round caps/joins | Project code | No third-party icon font or copied icon set; active nav/heart/bookmark use a filled variant. |
| **Fake QR** (`OrbitQrCode`) | Deterministic Canvas pattern seeded by the data string | Project code | Mock only; replace with a real QR encoder when contact exchange becomes real. |

## 3. Vendored / reimplemented patterns (small, dependency-free, MIT/Apache-compatible style)

Because the offline Gradle cache contains only AndroidX/Compose artifacts, the following
well-known component patterns were written directly in `ui/components/` as Orbit-token
components instead of adding jars:

| Orbit component | Pattern it follows | File | HTML equivalent | Rust rewrite note |
| --- | --- | --- | --- | --- |
| `OrbitSwitch`, `OrbitCheckbox`, `OrbitRadio`, `OrbitSlider` | Material You selection controls with 48dp targets | `OrbitSwitch.kt`, `OrbitCheckbox.kt`, `OrbitRadio.kt`, `OrbitSlider.kt` | `<button role=switch>`, styled inputs, `input[type=range]`/custom track | n/a (server serves values only) |
| `OrbitSegmented` / `OrbitSegmentedControl` | iOS/Material segmented control with sliding thumb | `Components.kt` (`OrbitSegmented`) | Radio group with animated thumb | n/a |
| `OrbitTabs` | Material tab row with underline indicator | `OrbitTabs.kt` | ARIA tablist | n/a |
| `OrbitSearchField` | Material 3 search bar (48dp pill) | `OrbitSearchField.kt` | `<input type=search>` pill | `/search?q=` in Rust API |
| `OrbitSheet` / `OrbitModal` / `OrbitScaffold` | Material bottom sheet + dialog + top-app-bar scaffolds | `Components.kt` (`OrbitSheet`, `OrbitDialog`), `OrbitModal.kt`, `OrbitScaffold.kt` | `<dialog>` / bottom sheet with focus trap | n/a |
| `OrbitPermissionPrimer` | Android 13+ notification runtime-permission rationale | `OrbitPermissionPrimer.kt` | In-page primer before Notifications API | Rust: none |
| `OrbitVoiceNote` / `OrbitVoiceRecorder` | WhatsApp-style waveform + hold/slide-cancel recorder | `OrbitVoiceNote.kt`, `OrbitVoiceRecorder.kt` | Canvas/Element waveform, Pointer Events hold/slide | `POST /media` multipart, `Message.kind=voice` |
| `OrbitPollCard` | Telegram/WhatsApp optimistic poll with fill + check | `OrbitPollCard.kt` | Same state model | `POST /polls/{id}/votes` |
| `OrbitStickerPicker` | Emoji/sticker/GIF tabbed picker | `OrbitStickerPicker.kt` | Tabbed grid; replace GIF mock with licensed assets | `GET /search` or media list later |
| `OrbitLocationCard`, `OrbitContactCard`, `OrbitDocumentCard`, `OrbitLinkPreview` | WhatsApp rich attachment bubbles | `OrbitLocationCard.kt`, `OrbitContactCard.kt`, `OrbitDocumentCard.kt`, `OrbitLinkPreview.kt` | Cards rendered from message payload | Message payload extensions in Rust contract |
| `OrbitGalleryGrid`, `OrbitPhotoPicker`, `OrbitMediaCard` | Instagram gallery multi-select + reorder strip + filter mock | `OrbitGalleryGrid.kt`, `OrbitPhotoPicker.kt`, `OrbitMediaCard.kt` | Grid + selection state | `POST /media`, `POST /posts` |
| `OrbitStoryCanvas`, `OrbitStoryViewer`, `OrbitReelViewer`, `OrbitReelCard` | Instagram story creator/player and reel card/player patterns | `OrbitStoryCanvas.kt`, `OrbitStoryViewer.kt`, `OrbitReelViewer.kt`, `OrbitReelCard.kt` | CSS snap + Pointer Events | `GET /stories`, `GET /reels` |
| `OrbitThreadPanel`, `OrbitCommentsSheet` | Slack thread panel and Instagram comments sheet | `OrbitThreadPanel.kt`, `OrbitCommentsSheet.kt` | Sheet/panel with inline composer | `GET/POST /posts/{id}/comments`, thread replies later |
| `OrbitQrCode`, `OrbitKeyValue`, `OrbitListRow` | Contact QR and metadata rows | `OrbitQrCode.kt`, `OrbitKeyValue.kt`, `OrbitListRow.kt` | Canvas/SVG equivalent | `GET /users/{handle}` |
| `OrbitToast`, `OrbitEmptyState`, `OrbitErrorState`, `OrbitOfflineBanner` | Snackbar / empty / error / offline patterns | `OrbitToast.kt` etc. | Existing HTML equivalents | `503`/network errors drive offline + Retry |

## 4. Evaluated and intentionally NOT added

| Candidate library | Why not added | What Orbit uses instead |
| --- | --- | --- |
| **Coil 3** (`io.coil-kt.coil3`) | Not in the offline Gradle cache; adding it would require an online resolve and Ktor/OkHttp transitive stack. All photos are bundled WebP drawables. | `OrbitImage` with `painterResource` + deterministic placeholder + `ColorMatrix` filters. Swap to Coil `AsyncImage` later for remote URLs; API surface is one composable. |
| **Haze** (backdrop blur) | Not cached; blur also conflicts with the spec's low-end performance risk. | Whitelisted translucent glass fill + hairline (`Modifier.glass`, 72% fill, 96% fallback). Only dock, composer, chat top bar and sheets use it. |
| **Lottie** | No Lottie animations are needed; Orbit motion is spring/tween token-driven. | Compose `Animatable` / `animateFloatAsState` / `AnimatedContent`. |
| **Zoomable** / photo-view | Not cached; lightbox needs custom drag-dismiss + bounded pan + album pager handoff. | `LightboxScreen` custom `awaitEachGesture` pinch/pan + double-tap + drag-dismiss; `ZoomablePhoto` is self-contained. |
| **Media3 ExoPlayer** | Present in cache only as transitive session artifacts, no bundled videos in the showcase assets; reels/stories use poster simulation. | `OrbitReelViewer` / `ReelsScreen` poster playback with draggable seek hairline; drop in Media3 player later behind one slot. |
| **Navigation Compose** | Not cached in this scaffold's cache. | Small sealed `Route` + back stack in `OrbitStore` + `AnimatedContent` shared-axis; add Navigation Compose when the cache allows. |
| **kotlinx.collections.immutable** | Not cached. | Immutable `List`/`Map` copies in `OrbitStore` (small demo data). |
| **Material Icons Extended** | Icons are Orbit's own set. | `OrbitIcon` Canvas glyphs (24 grid, 1.75 stroke). |
| **Accompanist** | Archived, and its remaining features (permissions, pager) are either in Compose Foundation/Material3 or handled by the in-app primer. | `OrbitPermissionPrimer`, `HorizontalPager`, `VerticalPager`. |

## 5. Component catalog (playground)

Open **Settings → Developer → Component catalog** or **Component catalog** from the developer states
panel. `ComponentCatalogScreen` renders every Orbit component with live state/variant toggles and a
System/Light/Dark switch, so components can be adjusted in isolation before screens are touched.

## 6. License hygiene

- Keep the Apache-2.0 notice for AndroidX/Compose and the OFL notice for Onest/Sora when shipping a
  release build. Sources: Android Open Source Project and Google Fonts.
- Photos are local showcase assets; check `CREDITS.md` in the web batch before public distribution.
- "Orbit" is a placeholder brand; all copy is written for this showcase.
