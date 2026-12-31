# Orbit mobile — Kotlin + Jetpack Compose

Native Android showcase for the Orbit "Soft Signal" design system: a calm porcelain/graphite
shell where chats, a photo feed with stories and short vertical reels share one canvas, and
cobalt is the single action signal. Standalone greenfield module: package `dev.orbit.showcase`,
app label **Orbit**. Demo mode runs entirely on a local mock adapter; there is no network call.

## Requirements

- JDK 17 — on this machine `~/.android-ppipac/jdk`
- Android SDK platform 36 — `~/.android-ppipac/sdk`
- Gradle wrapper 8.13 (bundled), AGP 8.9.2, Kotlin 2.2.0, Compose BOM 2025.05.01, Material3 1.4.0

## Build & test

```sh
export JAVA_HOME=$HOME/.android-ppipac/jdk
export ANDROID_HOME=$HOME/.android-ppipac/sdk
./gradlew :app:assembleDebug --offline
./gradlew :app:testDebugUnitTest --offline
# APK → app/build/outputs/apk/debug/app-debug.apk
```

Install on a device or emulator:

```sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

No new Gradle dependency was added; the build stays hermetic with `--offline`.

## What's inside

**Design system (`ui/theme/Theme.kt`)**
- Light "Porcelain" (`#F5F6F8`) and dark "Graphite" (`#0E1116`) `OrbitColors` tokens (cobalt
  `#2457F5` fill / `#2F5CF0` dark fill / `#7FA3FF` dark text, emerald online, danger, hairline,
  outline, glass fill + 96% fallback, avatar tones, story gradient).
- 9-size type scale 34→12 with bundled **Onest** (UI/body) and **Sora** (display/wordmark) fonts.
- 8 radii only: 4 tail, 8, 12, 14, 16, 20, 24, 28, 999; spacing scale; motion tokens d1–d5 +
  springs; `OrbitTheme(darkTheme, reducedMotion)` provides light/dark/type/reduced-motion
  CompositionLocals and overrides every Material3 colour/typography/shape role.
- `rememberReducedMotion()` reads `Settings.Global.ANIMATOR_DURATION_SCALE` and can be toggled in
  Settings or the developer panel; springs collapse to `tween(0)` / short fades.
- `OrbitHaptics` wrapper: light tick (`TextHandleMove`), medium (`LongPress`), confirm
  (`Confirm`), throttled ≥80ms.

**Component library (`ui/components/`, one file per component)**
- Primitives & inputs: `OrbitButton`, `OrbitIconButton`, `OrbitTextField`, `OrbitSearchField`,
  `OrbitSwitch`, `OrbitCheckbox`, `OrbitRadio`, `OrbitSlider`, `OrbitSegmented`,
  `OrbitSegmentedControl`, `OrbitTabs`, `OrbitChip`, `OrbitBadge`, `OrbitSkeleton`,
  `OrbitSpinner`, `OrbitAvatar`, `OrbitSnackbarHost`, `OrbitToast`, `OrbitEmptyState`,
  `OrbitErrorState`, `OrbitOfflineBanner`, `OrbitModal`, `OrbitSheet`, `OrbitScaffold`,
  `OrbitKeyValue`, `OrbitListRow`, `SettingsRow`, `GlassDock`, `NavRail`,
  `OrbitBottomDock`/`OrbitNavigationRail` (dock/rail), `OrbitPermissionPrimer`.
- Messaging: `OrbitBubble`/`MessageBubble` (in/out, reply quote, reactions, ticks, rich
  formatting, link previews, forwarded, scheduled, view-once, poll, voice, album, reel card,
  location, contact, document, sticker, deleted), `OrbitChatRow`, `OrbitStoryRing`,
  `OrbitPollCard`, `OrbitTypingBubble`, `OrbitVoiceNote`, `OrbitVoiceRecorder`,
  `OrbitComposer`, `OrbitAttachmentSheet`, `OrbitStickerPicker`, `OrbitLocationCard`,
  `OrbitContactCard`, `OrbitDocumentCard`, `OrbitLinkPreview`, `OrbitThreadPanel`,
  `OrbitCommentsSheet`, `OrbitReactionTray`.
- Media & creation: `OrbitImage` (local WebP + placeholder + color-matrix filters),
  `OrbitMediaCard`, `OrbitReelCard`, `OrbitGalleryGrid`, `OrbitPhotoPicker`, `OrbitStoryCanvas`,
  `OrbitStoryViewer`, `OrbitReelViewer`, `OrbitRecorderSheet`, `OrbitTrimRange`, `OrbitQrCode`.

**Playground — `ComponentCatalogScreen`**
Open **Settings → Developer → Component catalog** (or from the developer states panel). Every
component is shown with live variant/state toggles (loading, disabled, error, selection, sheets)
and a System/Light/Dark switch so pieces can be poked in isolation before editing a screen.

**Screens (`ui/screens/`)**
1. Onboarding (3-slide pager, photo collages) → Auth (sign in / sign up, password strength,
   self-hosted server disclosure) → Interests → notification permission primer.
2. Home feed: wordmark bar, story tray with long-press preview card, For you/Following chips,
   frameless 4:5 carousels with double-tap like burst, comments sheet, pull-to-refresh,
   expanded right rail (Active now, Suggested, Saved).
3. Story viewer: segmented progress, tap thirds, hold pause, swipe-down dismiss, reply to story,
   own-story "Add to story", reduced-motion manual mode.
4. Reels: full-bleed `VerticalPager`, tap pause, double-tap heart burst, seek hairline, action
   rail, rotating audio disc, Open chat, mute persistence, theatre layout on expanded widths.
5. Inbox: workspace switcher, large title, call-log entry (hidden when no chat supports calls),
   search pill, filter sheet (All/Unread/Groups), swipe-left Pin/Archive, swipe-right unread,
   full-swipe archive + Undo, long-press menu, pull-to-refresh.
6. Conversation: glass top bar (avatar/status/typing/call gated/info), pinned banner,
   disappearing-messages banner, blocked banner, grouped bubbles with tail corners, swipe-to-
   reply (72dp arm, .45 resistance, disabled on media), long-press reaction tray (react, reply,
   edit, copy, forward, thread, pin, info, delete), double-tap heart, tap reply to jump + flash,
   voice note playback/seek/speed, poll voting, typing indicator, rich text and link previews,
   mention autocomplete, floating glass composer with reply/edit bar, schedule send, attachment
   sheet (photo/gallery, camera, video, view-once, voice, audio, poll, document, contact,
   location, stickers, GIF), gallery multi-select, mock recorder, hold-to-record voice with
   slide-cancel, forward picker, thread panel, message info, info sheet (mute, search, pinned,
   block, clear, disappearing off/24h/7d, shared media, call/huddle gated), optimistic send
   sending→sent→delivered→read and Retry.
7. Lightbox: album pager at 1×, pinch 1–4×, bounded pan, double-tap 1↔2.5× at focal point,
   drag-down dismiss, caption + like/save/share actions.
8. Profile: story-ring avatar, stats sheets, Message/Follow (optimistic + Undo) or Edit/Share
   (QR share sheet), segmented Posts/Reels/Saved/Media grids, edit-profile sheet.
9. Settings: Account, Appearance (System/Light/Dark, Comfortable/Compact, reduce motion),
   Notifications, Chats & media, Privacy & security, Saved, Data & backup, Storage, Server
   connection test, Developer (component catalog, shortcuts), About (long-press version opens
   developer states), Sign out confirm dialog.
10. Create, New chat (message yourself, new group, new broadcast, people), Search (recent chips,
    sectioned People/Chats/Posts/Reels), Saved, Explore grid.
11. Calls: call log with missed/failed labels, simulated incoming call, incoming Accept/Decline,
    active call with mute/speaker/end, timer, ended/failed Retry; group calls labelled Huddle;
    capability-gated per chat.

**Developer states**
Long-press Version in Settings (or open Developer states) to switch Ready / Loading / Empty /
Error / Offline, toggle reduced motion, haptics, pause timers, theme and open the catalog.
Screens react to the shared state: skeletons, designed empties, error + Retry, offline banner.

**Data & backend seam**
`data/Models.kt`, `data/MockFixtures.kt` (6 chats, 8 stories, 6 posts, 5 reels, 8 users, 6 call
logs, full Mira conversation), `data/OrbitApi.kt` (`OrbitApi`, `MockOrbitApi`,
`HttpOrbitApi` placeholder pointing at `http://10.0.2.2:8787/api/v1`) and pure
`data/OrbitLogic.kt` transitions covered by unit tests.

**Open-source, fonts & credits**
See [`OPEN-SOURCE.md`](OPEN-SOURCE.md) for every library, version, URL, license, what is used,
what was evaluated and not added because of the offline Gradle cache, and HTML/Rust rewrite
notes. In short: AndroidX Compose BOM + Material3 (Apache-2.0) and bundled Onest/Sora (OFL 1.1);
icons, QR mock, zoom, gallery, thread, comments and pickers are Orbit implementations.

## Notes & intentional deviations

- Glass uses translucent fill + hairline (no backdrop blur) to keep performance safe on low-end
  devices; only dock, composer, chat top bar, sheets and trays use it.
- Reels/stories play poster simulations with a progress hairline (no bundled video files);
  Media3 is intentionally not wired.
- Document download, comments like counts, map opening and backups are local mock interactions
  (no backend), clearly labelled where relevant.
- `HttpOrbitApi` is a typed placeholder; demo mode always uses `MockOrbitApi`.
- Tablets/landscape: ≥600dp switches to a navigation rail; Inbox becomes list + conversation
  pane; ≥1024dp expands Home with a right rail, Reels in a 9:16 theatre layout and 4-column
  profile grids.
