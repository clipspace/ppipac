# ppipac M3 implementation spec

Status: canonical, `beta`, 2026-12-24. Applies to **all three clients**
(mobile RN/Expo, web Next.js, desktop iced Rust). No code changes in this doc.

Decisions locked with Jáchym:

- **One visual system only: Material Design 3 baseline ("pure M3")**, no brand
  seed, no dynamic color/Monet, no YORD/ppipac/Beeper/WhatsApp/Instagram looks,
  no user palettes, wallpapers, avatar shapes, emoji-only background, or
  appearance onboarding/gallery.
- **Only user setting: color scheme mode** — `System | Light | Dark`
  (`appearanceScheme`, default `system`).
- **Full M3 motion** everywhere; reduced-motion is respected.
- Every color, type, shape, elevation, state and motion value lives in **one
  token module per client** with the exact values in this file. Components
  must not hard-code hexes, radii, durations or bezier curves.
- Token source: Material Web design tokens `v0.192` (Google Material 3
  baseline). Older docs list `surface #FFFBFE` / `#1C1B1F`; do **not** use
  those here — use the `surfaceContainer*`-era baseline values below.

Recommended token file per client (implementation agents may rename, but keep
one source):

| Client | Token module | Active scheme access |
| --- | --- | --- |
| mobile | `apps/mobile/lib/m3.ts` (+ `m3-motion.ts`) | `m3(scheme)` / `useM3()`; `lib/theme.ts` re-exports |
| web | `apps/web/lib/m3.ts` + `apps/web/app/m3-tokens.css` | CSS vars `--md-sys-*` on `<html data-m3-scheme>` |
| desktop | `apps/desktop/crates/app/src/m3.rs` | `m3::scheme(dark: bool)` passed through iced theme helpers |

---

## 1. Color tokens

Baseline scheme = the fixed M3 baseline palette (primary purple `#6750A4` light
/ `#D0BCFF` dark), **not** generated from ppipac's brand.

### 1.1 Core roles

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `primary` | `#6750A4` | `#D0BCFF` | Brand-neutral key actions, active/focus accents, links |
| `onPrimary` | `#FFFFFF` | `#381E72` | Content on `primary` |
| `primaryContainer` | `#EADDFF` | `#4F378B` | Outgoing chat bubble, active containers |
| `onPrimaryContainer` | `#21005D` | `#EADDFF` | Content on `primaryContainer` |
| `secondary` | `#625B71` | `#CCC2DC` | Secondary accents |
| `onSecondary` | `#FFFFFF` | `#332D41` | Content on `secondary` |
| `secondaryContainer` | `#E8DEF8` | `#4A4458` | Selected states: nav indicator, selected row/chip |
| `onSecondaryContainer` | `#1D192B` | `#E8DEF8` | Content on selected states |
| `tertiary` | `#7D5260` | `#EFB8C8` | Accent/attention, optional warning accent |
| `onTertiary` | `#FFFFFF` | `#492532` | Content on `tertiary` |
| `tertiaryContainer` | `#FFD8E4` | `#633B48` | Tertiary containers, warning containers |
| `onTertiaryContainer` | `#31111D` | `#FFD8E4` | Content on `tertiaryContainer` |
| `error` | `#B3261E` | `#F2B8B5` | Errors, destructive actions |
| `onError` | `#FFFFFF` | `#601410` | Content on `error` |
| `errorContainer` | `#F9DEDC` | `#8C1D18` | Error banners/fields/containers |
| `onErrorContainer` | `#410E0B` | `#F9DEDC` | Content on `errorContainer` |
| `surface` | `#FEF7FF` | `#141218` | Default screen/scaffold background |
| `onSurface` | `#1D1B20` | `#E6E0E9` | Primary text/icons on surface roles |
| `surfaceVariant` | `#E7E0EC` | `#49454F` | Legacy variant surface; prefer container roles |
| `onSurfaceVariant` | `#49454F` | `#CAC4D0` | Muted/secondary text, unselected icons, placeholders |
| `outline` | `#79747E` | `#938F99` | Input borders, unfocused outlines, strong boundaries |
| `outlineVariant` | `#CAC4D0` | `#49454F` | Dividers, hairlines, subtle separators |
| `scrim` | `#000000` | `#000000` | Modal scrims (32% opacity) |
| `inverseSurface` | `#322F35` | `#E6E0E9` | Snackbar/tooltip background |
| `inverseOnSurface` | `#F5EFF7` | `#322F35` | Snackbar/tooltip text |
| `inversePrimary` | `#D0BCFF` | `#6750A4` | Snackbar action text, inverse accents |
| `surfaceDim` | `#DED8E1` | `#141218` | Dimmed surface (low-emphasis panels) |
| `surfaceBright` | `#FEF7FF` | `#3B383E` | Bright surface (high-emphasis panels) |
| `surfaceContainerLowest` | `#FFFFFF` | `#0F0D13` | Lowest tonal container |
| `surfaceContainerLow` | `#F7F2FA` | `#1D1B20` | Cards (elevated), sheets, menus |
| `surfaceContainer` | `#F3EDF7` | `#211F26` | Nav bar, default containers, dialogs |
| `surfaceContainerHigh` | `#ECE6F0` | `#2B2930` | Incoming bubble, search bar, chips |
| `surfaceContainerHighest` | `#E6E0E9` | `#36343B` | Filled text field, filled card |
| `shadow` | `#000000` | `#000000` | Shadow base color |
| `surfaceTint` | `#6750A4` | `#D0BCFF` | Tonal elevation overlay color (same as `primary`) |
| `background` *(alias)* | `#FEF7FF` | `#141218` | Deprecated; alias of `surface` |
| `onBackground` *(alias)* | `#1D1B20` | `#E6E0E9` | Deprecated; alias of `onSurface` |

Optional fixed roles (only if a component genuinely needs a stable accent;
do not use for core surfaces): `primaryFixed #EADDFF/#EADDFF`,
`primaryFixedDim #D0BCFF/#D0BCFF`, `onPrimaryFixed #21005D/#21005D`,
`onPrimaryFixedVariant #4F378B/#4F378B`, and the equivalent secondary/tertiary
fixed roles from the baseline palette.

### 1.2 Elevation overlays (levels 0–5)

Overlay = `surfaceTint` composited at alpha over the base surface. Prefer
`surfaceContainer*` roles where a component maps to one; overlays are the
canonical tonal-elevation fallback and required for parity tests.

| Level | dp | Overlay opacity | Light composited on `surface #FEF7FF` | Dark composited on `surface #141218` |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0% | `#FEF7FF` | `#141218` |
| 1 | 1 | 5% | `#F6EFFA` | `#1D1B24` |
| 2 | 3 | 8% | `#F2EAF8` | `#23202A` |
| 3 | 6 | 11% | `#EDE5F5` | `#292531` |
| 4 | 8 | 12% | `#ECE3F4` | `#2B2634` |
| 5 | 12 | 14% | `#E9E0F2` | `#2E2A38` |

### 1.3 App mapping notes

- **Scaffold / chat list / settings page:** `surface` with `onSurface`.
- **Incoming chat bubble:** `surfaceContainerHigh` background +
  `onSurface` body. **Outgoing bubble:** `primaryContainer` background +
  `onPrimaryContainer` body (not `primary`; `primary` is for actions/links).
  Links: incoming = `primary`; outgoing = `onPrimaryContainer` underlined (no
  raw `primary` on `primaryContainer`).
- **Bubble metadata (time, status ticks):** `onSurfaceVariant` on incoming;
  `onPrimaryContainer` at full opacity on outgoing, `labelSmall`/
  `bodySmall` (do not drop text opacity below 100% except disabled).
- **Selected states** (nav bar indicator, selected chat/list row, selected
  filter chip, segmented button): `secondaryContainer` container +
  `onSecondaryContainer` content. Selected nav unselected items use
  `onSurfaceVariant`; active label/icon `onSurface`/`onSecondaryContainer`.
- **Muted/secondary text** (previews, subtitles, supporting text,
  placeholders): `onSurfaceVariant`.
- **Dividers/hairlines:** `outlineVariant` (1dp). Input borders/unfocused
  outlines: `outline`; focused border/focus ring: `primary` (2dp).
- **Error states:** error text/icons `error`; error text field/supporting
  text `error`; error banner `errorContainer`/`onErrorContainer`; destructive
  confirm button = filled `error`/`onError`.
- **Success / warning / status dots:** baseline M3 has no green/amber tokens;
  do not add new hues. Map positive/connected = `primary` (icon/container:
  `primaryContainer`/`onPrimaryContainer`), warning/attention = `tertiary`
  (or `tertiaryContainer`/`onTertiaryContainer`), failure = `error`. Always
  pair status color with an icon/label, never color alone.
- **Status bar / nav bar:** edge-to-edge; status bar transparent over
  `surface` with system icon style dark-on-light / light-on-dark matching the
  active scheme; Android navigation bar `surface` (or `surfaceContainer`) with
  matching icon appearance (scrim `scrim` only if contrast is insufficient).
  Web `<meta name="theme-color">`: light `#FEF7FF`, dark `#141218`.
- **Inverse surfaces:** snackbar + tooltip use
  `inverseSurface`/`inverseOnSurface`; snackbar action `inversePrimary`.
- **Disabled:** content `onSurface` at 38%, container `onSurface` at 12%
  composited on its surface (see §4).

---

## 2. Typography

Font family:

- **Mobile:** `Roboto` on Android (system). iOS uses system SF Pro with the
  same scale; optionally bundle Roboto 400/500/700 via `expo-font` if exact
  parity is required. Remove Bricolage Grotesque, Instrument Sans, Jost,
  Unbounded and any YORD fonts from runtime/loading.
- **Web:** Roboto 400/500/700 loaded via `next/font/google` or self-hosted
  woff2; fallback `system-ui, -apple-system, "Segoe UI", sans-serif`.
- **Desktop:** system sans fallback (`-apple-system`/`Segoe UI`/DejaVu Sans)
  or bundled Roboto 400/500/700 `.ttf` if available in the iced app assets.
- No display/brand typeface. Sizes in px/sp; line heights absolute; tracking
  in px. Respect OS font scaling on mobile (`allowFontScaling`) and root rem on
  web; support 200% text scaling without clipping.

### 2.1 M3 type scale (baseline)

| Token | Size | Line height | Weight | Letter spacing |
| --- | --- | --- | --- | --- |
| `displayLarge` | 57 | 64 | 400 | -0.25 |
| `displayMedium` | 45 | 52 | 400 | 0 |
| `displaySmall` | 36 | 44 | 400 | 0 |
| `headlineLarge` | 32 | 40 | 400 | 0 |
| `headlineMedium` | 28 | 36 | 400 | 0 |
| `headlineSmall` | 24 | 32 | 400 | 0 |
| `titleLarge` | 22 | 28 | 400 | 0 |
| `titleMedium` | 16 | 24 | 500 | 0.15 |
| `titleSmall` | 14 | 20 | 500 | 0.1 |
| `bodyLarge` | 16 | 24 | 400 | 0.5 |
| `bodyMedium` | 14 | 20 | 400 | 0.25 |
| `bodySmall` | 12 | 16 | 400 | 0.4 |
| `labelLarge` | 14 | 20 | 500 | 0.1 |
| `labelMedium` | 12 | 16 | 500 | 0.5 |
| `labelSmall` | 11 | 16 | 500 | 0.5 |

### 2.2 App role mapping

| App role | Type token | Color |
| --- | --- | --- |
| Top app bar title (small) | `titleLarge` (22/28) | `onSurface` |
| Large/medium app bar title | `headlineMedium` (28/36) | `onSurface` |
| Chat header title | `titleLarge` (22/28, ellipsis) | `onSurface` |
| Chat list primary (name/title) | `titleMedium` (16/24, 500) | `onSurface` |
| Chat list secondary (preview) | `bodyMedium` (14/20) | `onSurfaceVariant` |
| Chat list timestamp | `labelSmall` (11/16) | `onSurfaceVariant` |
| Unread count badge | `labelSmall` (11/16, 500) | `onSecondaryContainer` |
| Message body | `bodyLarge` (16/24) | `onSurface` / `onPrimaryContainer` |
| Sender name (groups) | `titleSmall` (14/20, 500) | `primary` in incoming |
| Message timestamp/status | `labelSmall` (11/16) | `onSurfaceVariant` / `onPrimaryContainer` |
| Button label | `labelLarge` (14/20, 500) | per button variant |
| Text field input | `bodyLarge` (16/24) | `onSurface` |
| Text field label (resting → floated) | `bodyLarge` → `bodySmall` | `onSurfaceVariant` → `primary` (focus) |
| Text field supporting/error text | `bodySmall` (12/16) | `onSurfaceVariant` / `error` |
| Caption/helper | `bodySmall` (12/16) | `onSurfaceVariant` |
| Section/group header in settings | `titleSmall` (14/20, 500) | `primary` |
| Settings row primary / secondary | `bodyLarge` / `bodyMedium` | `onSurface` / `onSurfaceVariant` |
| Dialog title | `headlineSmall` (24/32) | `onSurface` |
| Dialog body | `bodyMedium` (14/20) | `onSurfaceVariant` |
| Bottom sheet title | `titleLarge` (22/28) | `onSurface` |
| Snackbar text / action | `bodyMedium` / `labelLarge` | `inverseOnSurface` / `inversePrimary` |
| Navigation bar label | `labelMedium` (12/16, 500) | `onSurface` (active) / `onSurfaceVariant` |
| Chip label | `labelLarge` (14/20, 500) | per chip variant |
| Tooltip | `bodySmall` (12/16) | `inverseOnSurface` |
| Empty-state title / body | `titleLarge` / `bodyMedium` | `onSurface` / `onSurfaceVariant` |

---

## 3. Shape

| Token | Value | Primary uses |
| --- | --- | --- |
| `none` | 0 | app bar, full-screen dialog, list rows, split panes |
| `extraSmall` | 4 | menus, snackbar, tooltip, checkbox (2), filled text field top corners (4/4/0/0) |
| `small` | 8 | chips, small FAB (12 is medium), outlined text field, menu item highlight |
| `medium` | 12 | cards (filled/elevated/outlined), small FAB |
| `large` | 16 | FAB, extended FAB, chat bubbles (16 with 4 tail corner) |
| `extraLarge` | 28 | dialogs, bottom sheet top corners, large FAB, search bar (pill 28) |
| `extraLargeTop` | 28 top only | modal/standard bottom sheets |
| `full` | 9999 | pill buttons, icon-button touch/state layers, nav indicator, switch track/thumb, badges, avatars, sliders, progress, search bar |

Component mapping:

| Component | Shape |
| --- | --- |
| Filled / tonal / outlined / text / elevated buttons | `full` (40 high → 20 radius) |
| FAB / extended FAB | `large` 16 (small FAB 12, large FAB 28) |
| Cards (all variants) | `medium` 12 |
| Dialogs (basic) | `extraLarge` 28 |
| Bottom sheets | `extraLargeTop` 28 top, 0 bottom |
| Menus / dropdown | `extraSmall` 4 (item highlight 4; M3 menu is 4, not 12) |
| Filled text field | `extraSmallTop` 4 top, 0 bottom |
| Outlined text field | `extraSmall` 4 |
| Chips (assist/filter/input/suggestion) | `small` 8 |
| Snackbar | `extraSmall` 4 |
| Search bar | `full` 28 (56 high) |
| Navigation bar indicator | `full` (64×32 pill) |
| Navigation rail indicator | `full` (56×32 pill) |
| Side sheet / drawer | `large` 16 on the edge touching the screen (drawer 0 or 16 end) |
| Tooltip | `extraSmall` 4 |
| Switch | `full` track and thumb |
| Checkbox | `extraSmall` 2 (box) |
| Radio | `full` |
| Slider | `full` track/handle |
| Chat bubble | `large` 16; outgoing tail corner bottom-right 4, incoming tail corner bottom-left 4 |
| Badge / avatar | `full` (circle only — no avatar shape setting) |
| List item selected highlight (if any) | `full` or `medium` 12 |

---

## 4. Elevation and state layers

### 4.1 Elevation levels

| Level | dp | Tonal overlay | Shadow preset (CSS `box-shadow`, `shadow` at alpha) | Typical components |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0% | none | scaffold, flat app bar, filled/outlined cards, filled/tonal/outlined/text buttons, chips, nav bar, list |
| 1 | 1 | 5% | `0 1px 2px rgba(0,0,0,.30), 0 1px 3px 1px rgba(0,0,0,.15)` | elevated card, elevated button, bottom sheet, modal drawer |
| 2 | 3 | 8% | `0 1px 2px rgba(0,0,0,.30), 0 2px 6px 2px rgba(0,0,0,.15)` | menu, hovered elevated card, top app bar when scrolled/pinned |
| 3 | 6 | 11% | `0 1px 3px rgba(0,0,0,.30), 0 4px 8px 3px rgba(0,0,0,.15)` | FAB rest, dialog, snackbar, search bar floating, hovered FAB |
| 4 | 8 | 12% | `0 2px 3px rgba(0,0,0,.30), 0 6px 10px 4px rgba(0,0,0,.15)` | dragged card, hovered/focused FAB |
| 5 | 12 | 14% | `0 4px 4px rgba(0,0,0,.30), 0 8px 12px 6px rgba(0,0,0,.15)` | dragged surfaces, max transient lift |

Notes: FAB = level 3 rest, level 4 hover/focus (pressed returns to 3 with state
layer); elevated card = level 1 rest, 2 hover/focus, 1 pressed, 4 dragged.
Shadow alpha is `shadow #000000`; on dark surfaces shadows are subtle and the
tonal overlay/container token carries elevation. Implementation may use
`surfaceContainer*` directly (preferred for parity with M3 components) or
composite `surfaceTint` at the overlay opacity; never both on top of each
other.

### 4.2 State layers

State layer = content color (`on*` role of the component) drawn over the
container at these opacities:

| State | Opacity |
| --- | --- |
| Hover | 8% |
| Focus (keyboard) | 10% |
| Pressed | 10% |
| Dragged | 16% |
| Disabled content | 38% (`onSurface`) |
| Disabled container | 12% (`onSurface` over surface) |

> Canonical M3 design guidance uses focus 10% / pressed 10% (locked for
> ppipac). Some Material Web `v0.192` token files ship 0.12 for focus/pressed;
> keep 10% in the shared token module so all three clients match.

- Focus: 10% state layer + 2dp `primary` focus ring for keyboard focus
  (visible on web/desktop and mobile with keyboard/switch access).
- Disabled values apply to text, icons, containers and outlines; disabled
  controls are exempt from WCAG contrast minimums.
- Do not use opacity on enabled secondary text; use `onSurfaceVariant`
  instead (opacity would break 4.5:1).

### 4.3 Ripple

- Ripple is drawn **under content, clipped to the component shape**
  (`overflow: hidden` / `clipToBounds` / RN `Pressable` + `overflow: hidden`).
- Color = content color (`on*` role), alpha = pressed state layer 10%
  sustained while pressed; expand from touch point to farthest corner.
- Enter: `short2` 100ms `linear` fade/expand in; release: fade out over
  `medium2` 300ms (total ripple life ~200–300ms on quick taps).
- Web/desktop (pointer): hover 8% layer; pressed ripple; keyboard focus
  layer + ring. Mobile: Android native ripple where available or shared
  state-layer implementation; iOS uses press state layer + scale where
  specified.
- Reduced motion: no expanding ripple; state layer toggles immediately
  (pressed 10%, release 0ms).

---

## 5. Motion

All motion values live in `m3-motion` tokens. No component-local durations or
beziers.

### 5.1 Easing tokens

| Token | Cubic-bezier |
| --- | --- |
| `emphasized` | `cubic-bezier(0.2, 0, 0, 1)` |
| `emphasizedDecelerate` | `cubic-bezier(0.05, 0.7, 0.1, 1)` |
| `emphasizedAccelerate` | `cubic-bezier(0.3, 0, 0.8, 0.15)` |
| `standard` | `cubic-bezier(0.2, 0, 0, 1)` |
| `standardDecelerate` | `cubic-bezier(0, 0, 0, 1)` |
| `standardAccelerate` | `cubic-bezier(0.3, 0, 1, 1)` |
| `linear` | `cubic-bezier(0, 0, 1, 1)` |

(`emphasized` equal to `standard` is the official single-curve token; the
multi-segment Android emphasized path may be approximated with the token
above.)

### 5.2 Duration tokens (ms)

| short1 | short2 | short3 | short4 | medium1 | medium2 | medium3 | medium4 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 50 | 100 | 150 | 200 | 250 | 300 | 350 | 400 |

| long1 | long2 | long3 | long4 | extraLong1 | extraLong2 | extraLong3 | extraLong4 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 450 | 500 | 550 | 600 | 700 | 800 | 900 | 1000 |

### 5.3 Motion patterns

| Pattern | Timing / curve | Behavior |
| --- | --- | --- |
| **Fade through** | 300ms total (`medium2`): outgoing 0–90ms `short3` `emphasizedAccelerate`; incoming 90–300ms `emphasizedDecelerate` | Outgoing fades out; incoming fades in from 92% scale → 100% (no shared axis). For same-level top-level destinations/tabs. |
| **Fade** | 150ms (`short3`): in `emphasizedDecelerate`, out `emphasizedAccelerate` | Opacity only (0↔1), no scale. For overlays/tooltips/icon changes. |
| **Shared axis X** | 300ms (`medium2`): outgoing 0–90ms `emphasizedAccelerate`; incoming 90–300ms `emphasizedDecelerate` | Horizontal slide 30dp + fade; forward: old → -30dp, new from +30dp; back reversed. For sideways navigation / tabs / steps. |
| **Shared axis Y** | 300ms (`medium2`), same split/curves | Vertical slide 30dp + fade; forward (deeper): old → -30dp, new from +30dp; back reversed. For hierarchical screen push/pop. |
| **Container transform** | 300ms (`medium2`) for small/medium; up to 500ms (`long2`) for large surfaces; `emphasized` | Morph bounds/radius/color from source to destination (avatar → profile, chat preview → chat, card → detail); cross-fade content `short3`. |
| **Screen transitions** | 300ms shared axis X for top-level/tab switch; shared axis Y for push/pop; fade through only when no spatial relation | Never slide from off-screen full width; no old appearance restart flash. |
| **Bottom sheet enter** | 350ms (`medium3`) `emphasizedDecelerate`; translateY 100% → 0 | Scrim fades `scrim` 0 → 32% opacity over 300ms (`medium2`) `standard`; content fades in over last 150ms. |
| **Bottom sheet exit** | 250ms (`medium1`) `emphasizedAccelerate`; translateY 0 → 100% | Scrim fades 32% → 0 over 250ms. Drag-to-dismiss follows finger 1:1; on release settle with 250ms emphasized (threshold 50% or fling). |
| **Dialog enter** | 300ms (`medium2`) `emphasizedDecelerate` | Opacity 0 → 1 + scale 0.9 → 1.0; scrim 0 → 32% same duration. |
| **Dialog exit** | 200ms (`short4`) `emphasizedAccelerate` | Opacity 1 → 0 + scale 1.0 → 0.95; scrim out 200ms. |
| **Menu enter/exit** | Enter 200ms (`short4`) `emphasizedDecelerate` scale 0.9→1 + fade anchored at trigger; exit 100ms (`short2`) `emphasizedAccelerate` | Origin at anchor corner; no full-screen scrim on mobile menus. |
| **Snackbar enter** | 250ms (`medium1`) `emphasizedDecelerate` | translateY 100% → 0 + fade in; auto-dismiss after 4000ms (4000ms when action present ≥ 4000ms; hover/focus pauses timer on desktop/web). |
| **Snackbar exit** | 200ms (`short4`) `emphasizedAccelerate` | translateY 0 → 100% + fade out. |
| **Nav bar indicator** | 300ms (`medium2`) `emphasized` | Indicator pill slides/width-morphs between destinations; active icon cross-fades 150ms (`short3`); labels fade 200ms (`short4`). |
| **Nav rail indicator** | 300ms (`medium2`) `emphasized` | Same pill morph vertically/horizontally (56×32). |
| **List item appear** | 300ms (`medium2`) `standardDecelerate` | Fade in + translateY 8dp → 0; stagger 25ms per item for the first 8 items only (cap 200ms). Never animate recycled/off-screen rows or scroll re-entry. |
| **List item press / state** | State layer 100ms (`short2`) `linear`; ripple as §4.3 | Selection change used by filter chips: 150ms (`short3`) `emphasized`. |
| **Button press** | State layer in 100ms (`short2`) `linear`; out 200ms (`short4`) `linear` | Ripple ~200–300ms; elevated button elevation change 100ms; no scale bounce by default. |
| **FAB press** | 200ms (`medium1`) `emphasized` | Press scale 1.0 → 0.96 and hover: elevation 3 → 4 (100ms `short2`); release back to 1.0 / level 3. |
| **FAB hide/show** | 200ms (`short4`) `emphasized` | Scale 0.8 ↔ 1.0 + fade. |
| **FAB menu** | 300ms (`medium2`) `emphasizedDecelerate` open; 200ms (`short4`) `emphasizedAccelerate` close | Items scale/translate from FAB anchor + fade, 30ms stagger; scrim fade 200ms. |
| **Scrim fade** | In 300ms (`medium2`) `standard`; out 250ms (`medium1`) `standard` | 0 ↔ 32% `scrim` opacity over the current screen. |
| **Reaction / heart toggle** | 150ms (`short3`) `emphasized` | Chip/icon scale 1.0 → 1.2 → 1.0 (keyframe 300ms `medium2` `emphasized` for double-tap heart burst); color/bounce only on the reacted item. |
| **Flying reaction / heart burst** | 600ms (`long4`) `emphasizedDecelerate` (flight/arc); burst 300ms (`medium2`) `emphasized` | Opacity stays 1 during flight, fades in last 100ms. |
| **Feed / stories / reels** | Feed item enter 300ms `standardDecelerate` fade + 8dp Y; story/reel overlay enter 250ms `medium1` `emphasizedDecelerate`, exit 200ms `short4` `emphasizedAccelerate`; pager follows gesture + 300ms `emphasized` settle | Pull-to-refresh indicator rotates linear continuously; determinate progress animates 300ms `standard`. |
| **Tooltip** | In 150ms (`short3`) `emphasizedDecelerate`; out 75ms (`short2`) `emphasizedAccelerate` | Show delay 500ms on hover/long-press, hold 1500ms, fade only. |
| **Search bar → search view** | 300ms (`medium2`) `emphasized` container transform (bar expands to full view) | Back reverses 250ms (`medium1`) `emphasized`. |
| **Progress indicators** | Indeterminate rotation/arc `linear` continuous (circular ~1333ms rotation, 1500ms arc sweep per M3); determinate updates 300ms `standard` | Reduced motion: indeterminate becomes gentle opacity pulse (2s linear loop) or static. |

### 5.4 Reduced motion

Detect via:

- Web: `window.matchMedia("(prefers-reduced-motion: reduce)")` (live listener).
- Mobile: `AccessibilityInfo.isReduceMotionEnabled()` + change listener;
  also honor Android `animator_duration_scale = 0` (treat as reduced).
- Desktop: system setting where available (or a single `reduce_motion` helper
  in the app; at minimum check OS query exposed by the windowing layer). If
  unavailable, expose detection through one shared helper so it can be wired
  without touching components.

Fallback rules when reduced motion is on:

- Replace all pattern durations with `short1` 50ms or instant (1ms); prefer
  opacity-only fades of 100–150ms (`short2`/`short3`) for enter/exit.
- No shared-axis slide, container transform, scale/zoom, staggered list
  appear, FAB scale/bounce, flying reaction paths, parallax or burst; no
  sliding sheet/dialog transforms (fade scrim + content in place).
- Ripple expansion disabled; pressed state layer appears/disappears
  immediately.
- Nav indicator and selection move without animated pill morph (instant or
  100ms cross-fade).
- Indeterminate progress uses opacity pulse or static frame; essential loading
  still indicates activity.
- Functional feedback (pressed/selected/error) must still be visible.

---

## 6. Component quick spec

All touch targets ≥ 48×48dp. Sizes in dp/px. Colors use §1 tokens; elevation
levels refer to §4.

| Component | Size / shape | Colors / states / notes |
| --- | --- | --- |
| **Top app bar — small** | 64 high, radius 0; leading icon 48 touch; title `titleLarge` 22/28; padding 16 | `surface`/`onSurface` resting, `surfaceContainer` on scroll, level 0 (level 2 when scrolled/pinned with shadow); trailing icons 48 touch |
| **Top app bar — medium** | 112 high, title `headlineMedium` 28/36 bottom-aligned; leading 48 | Same colors; level 0 / 2 on scroll |
| **Top app bar — large** | 152 high, title `headlineMedium` 28/36 bottom-aligned; padding 16 | Same colors; collapses to small with shared-axis/fade on scroll |
| **Navigation bar (mobile)** | 80 high (+ bottom safe area); 3–5 destinations; indicator 64×32 `full` `secondaryContainer`; icon 24; label `labelMedium` 12/16 | Bar `surfaceContainer`; active icon `onSecondaryContainer`, label `onSurface`; inactive `onSurfaceVariant`; no elevation (level 0); indicator motion §5.3 |
| **Navigation rail (desktop/tablet)** | 80 wide; indicator 56×32 `full` `secondaryContainer`; icon 24; label `labelMedium` | `surface`/`surfaceContainer`; active `onSecondaryContainer`; level 0 |
| **Navigation drawer (mobile/web)** | Modal: width 360, `surfaceContainerLow`, level 1, radius 0/16 end; standard: same width, level 0 | Scrim 32%; active item `secondaryContainer`/`onSecondaryContainer` height 56 `full`; inactive `onSurfaceVariant` |
| **FAB** | 56×56 (small 40×40 radius 12; large 96×96 radius 28); icon 24; radius 16 | Container `primaryContainer`, icon `onPrimaryContainer`; level 3 rest, 4 hover; state layers §4.2; motion §5.3 |
| **Extended FAB** | 56 high, radius 16, padding 16/20 (icon + label), gap 12; label `labelLarge` | Same colors/elevation as FAB |
| **Filled button** | 40 high, radius `full` (20), padding 24 horizontal (16 with icon if space-tight), icon 18, gap 8; label `labelLarge` | `primary`/`onPrimary`; level 0; disabled container `onSurface` 12%, label `onSurface` 38%; state layer `onPrimary` |
| **Tonal button** | Same geometry | `secondaryContainer`/`onSecondaryContainer`; level 0; state layer `onSecondaryContainer` |
| **Outlined button** | Same geometry; 1dp border | Transparent/`primary`, border `outline`; level 0; disabled border `onSurface` 12%, label 38% |
| **Text button** | 40 high, padding 12 horizontal, radius `full` | Transparent/`primary`; no border; dialog actions use text buttons; state layer `primary` |
| **Elevated button** | Same as filled; level 1 rest (2 hover) | `surfaceContainerLow`/`primary`; state layer `primary` |
| **Icon button — standard** | Visual container 40×40, touch 48×48, radius `full`, icon 24 | Transparent/`onSurfaceVariant`; state layer `onSurfaceVariant`; disabled 38% |
| **Icon button — filled** | Same geometry | `primary`/`onPrimary`; disabled container 12% |
| **Icon button — tonal** | Same geometry | `secondaryContainer`/`onSecondaryContainer` |
| **Icon button — outlined** | Same geometry + 1dp `outline` border | Transparent/`onSurfaceVariant`; disabled border 12% |
| **Text field — filled** | 56 high, radius extraSmallTop 4/4/0/0, padding 16 horizontal; container `surfaceContainerHighest`; bottom 1dp `onSurfaceVariant`, 2dp `primary` focused (1dp `error` error) | Input `bodyLarge`/`onSurface`; label resting `bodyLarge`/`onSurfaceVariant`, floated `bodySmall` (primary focus, error error); supporting/error `bodySmall` below; cursor `primary`; selection `primaryContainer`; leading/trailing icon 24 `onSurfaceVariant` |
| **Text field — outlined** | 56 high, radius 4, 1dp `outline` border (2dp `primary` focus, 2dp `error` error), padding 16 horizontal; label notch `bodyLarge` resting → `bodySmall` floated with `surface` background gap | Same content colors; disabled container `onSurface` 12%, content 38% |
| **Chips** | 32 high, radius 8, padding 16 horizontal (with leading icon: 8 + 18 icon + 8 gap), label `labelLarge` 14/20 | Assist/input/suggestion: `surface`/`onSurfaceVariant` + 1dp `outline`; Filter unselected same, selected `secondaryContainer`/`onSecondaryContainer` with check icon; disabled 12%/38%; state layer content color |
| **Cards** | Radius 12, padding 16, optional 1dp outline; content `onSurface`, supporting `onSurfaceVariant` | Filled: `surfaceContainerHighest`, level 0; Elevated: `surfaceContainerLow`, level 1 (hover 2); Outlined: `surface`, 1dp `outlineVariant`, level 0 |
| **List items** | 1-line 56, 2-line 72, 3-line 88; padding 16 horizontal; leading 24 icon or 40 avatar, gap 16; trailing 24 icon/meta; divider 1dp `outlineVariant` inset 16 | Primary `bodyLarge`/`onSurface`; secondary `bodyMedium`/`onSurfaceVariant`; selected `secondaryContainer`/`onSecondaryContainer`; disabled 38%; min touch 48 |
| **Dialogs** | Radius 28, padding 24, max width 560, min side margin 24 (mobile full-width minus 48), level 3 | Container `surfaceContainerHigh` (M3 basic dialog); title `headlineSmall`/`onSurface`; body `bodyMedium`/`onSurfaceVariant`; actions text buttons (`primary`) right-aligned, gap 8, 48 touch; scrim 32% `scrim`; motion §5.3 |
| **Bottom sheets** | Modal/standard radius 28 top corners only; drag handle 32×4 radius `full`, `onSurfaceVariant` at 40%, centered with 22 top offset; padding 16 horizontal / 24 top; max content width 640 | Container `surfaceContainerLow`, level 1; title `titleLarge`; scrim 32% for modal; motion §5.3; no vertical drag when content scrolls at top |
| **Menus** | Container radius 4, padding 8 vertical, min width 112, max width 280; item height 48, radius 4, padding 12 horizontal; leading icon 24, gap 12; divider 1dp `outlineVariant` | Container `surfaceContainer`, level 2; item label `bodyLarge`/`onSurface`; icon `onSurfaceVariant`; state layer `onSurface`; selected item `secondaryContainer`/`onSecondaryContainer`; motion §5.3 |
| **Snackbar** | Radius 4, min height 48, padding 12 vertical / 16 horizontal, level 3, max width 672 (single-line) / 344 min on desktop; mobile margin 16 | `inverseSurface`/`inverseOnSurface`, text `bodyMedium`, action `labelLarge` `inversePrimary`; optional leading icon 24; motion §5.3; no swipe on web/desktop, swipe-dismiss mobile |
| **Switch** | Track 52×32 radius `full`; thumb 24 unchecked / 28 checked (optional 16 icon); touch 48 | Off: track `surfaceContainerHighest` + 2dp `outline`, thumb `outline`; On: track `primary`, thumb `onPrimary`; state layer 40 circle on thumb; disabled 12%/38%; thumb eases 200ms `short4` `emphasized` |
| **Checkbox** | Box 18×18, radius 2, 2dp border; touch 48; icon 18 | Unchecked border `onSurfaceVariant`; checked container `primary` with `onPrimary` check; indeterminate same as checked; state layer `onSurface`/`onPrimary` 40 circle; disabled 38% |
| **Radio button** | Outer 20, inner 10; touch 48 | Unselected 2dp `onSurfaceVariant` ring; selected `primary` ring + `primary` dot; state layer `primary` 40; disabled 38% |
| **Slider** | Track 4dp height, handle 20×20 circle; touch height 48; value indicator optional | Active track `primary`, inactive `secondaryContainer`; handle `primary`; stop indicators `surfaceContainerHighest` (or `outlineVariant`); state layer 40 circle `primary`; disabled 38%; continuous updates follow drag, settle 200ms |
| **Progress** | Circular: 40/48 diameter, 4dp stroke; Linear: height 4, radius `full`, 1dp gap/stop | Active indicator `primary`; track `surfaceContainerHighest` (linear) / `secondaryContainer` (circular track optional); determinate/indeterminate motion §5.3 |
| **Search bar** | Height 56, radius `full` 28, padding 16 horizontal, leading icon 24, trailing 24/avatar, placeholder `bodyLarge`/`onSurfaceVariant`, input `bodyLarge`/`onSurface` | Container `surfaceContainerHigh`, level 2 when floating over content (0 docked); search view full-screen `surfaceContainer`; motion §5.3 |
| **Tooltip** | Padding 8 vertical / 12 horizontal, radius 4, max width 320, label `bodySmall` 12/16 | `inverseSurface`/`inverseOnSurface`; no elevation shadow; motion §5.3 |

---

## 7. Removal / migration plan

Goal: every client exposes exactly one control — **Appearance → Color scheme**
with `System`, `Light`, `Dark` — and nothing else. The setting persists under
the canonical key `appearanceScheme` with values `system | light | dark`,
default `system`. Old stored values are **dropped**, not reinterpreted; on
startup old keys/fields are deleted and the app runs with `system`.

Naming per platform (keep one logical key `appearanceScheme`):

| Client | Persistence | Values |
| --- | --- | --- |
| mobile | file `ppipac-m3-scheme.txt` (replaces `ppipac-appearance-v2.txt`, `ppipac-palette.txt`, `ppipac-scheme.txt`) | `system` \| `light` \| `dark` |
| web | `localStorage["ppipac.m3.scheme"]` (replaces `ppipac.appearance.v2`, `ppipac.appearance.v1`, `ppipac.appearance.scheme.v2`, `ppipac.appearance.scheme.v1`, palette/custom keys) | `system` \| `light` \| `dark` |
| desktop | `DesktopConfig.appearance_scheme` (serde default `System`; replaces `appearance`, `appearance_version`, `appearance_dark`, custom palette fields) | `System` \| `Light` \| `Dark` |

Migration rules:

- Delete legacy keys/files/localStorage entries after reading nothing from
  them; do not migrate YORD/ppipac/etc. or old scheme values. Default
  `system` (Light/Dark follow OS; if OS detection is unavailable, fall back
  to **Light**).
- Desktop config: unknown old fields are ignored on load and omitted on next
  save; remove `migrate_appearance`; add test for a legacy config fixture
  (old `appearance: Yord`) loading as `appearance_scheme: System`.
- Web: pre-paint inline script in `app/layout.tsx` reads only
  `ppipac.m3.scheme` (default `system`) and sets `<html data-m3-scheme>` before
  paint; remove old `data-appearance` / `data-appearance-scheme` attributes and
  CSS.
- No restart or reload prompt when switching scheme; active scheme updates
  live (System reacts to OS scheme changes live).

### 7.1 Mobile (`apps/mobile`)

Remove (and their tests/fixtures):

- `lib/appearance.ts`, `lib/appearance.test.ts`
- `lib/yord.ts`, `lib/yord.test.ts`
- `lib/palettes.ts`, `lib/palettes.test.ts`
- `lib/palette-custom.ts`, `lib/palette-custom.test.ts`
- `lib/appearance-choices.ts` + test, `lib/appearance-extras.ts`,
  `lib/appearance-preview.ts` + test
- `lib/emoji-palette.ts`, `lib/custom-emoji-palette.ts`,
  `lib/custom-emoji-palette-store.ts` + tests
- `components/settings/appearance-section.tsx`,
  `components/settings/appearance-options.tsx`,
  `components/settings/palette-strip.tsx`,
  `components/settings/palette-editor.tsx`,
  `components/settings/emoji-palette-editor.tsx`,
  `components/appearance-preview.tsx`
- Appearance cards/onboarding choices in `app/(auth)/welcome.tsx` (welcome
  screen stays, without appearance cards)
- Appearance/palette/wallpaper/avatar-shape/emoji-background references in
  chat/settings screens; old appearance font packages (`bricolage-grotesque`,
  `instrument-sans`, `jost`, `unbounded`) if unused elsewhere
- i18n appearance keys in all 19 `lib/i18n/locales/*.ts`
  (`settings.section.appearance.*`, `settings.appearance.*`, onboarding
  appearance/palette/yord copy, wallpaper/avatar/emoji-palette keys)

Keep / add:

- `lib/m3.ts` (tokens), `lib/m3-motion.ts`, rewritten `lib/theme.ts`
  (active scheme only via `useColorScheme` + stored preference)
- `app.json` `userInterfaceStyle: "automatic"` (remove hard-coded `dark`)
- Settings Appearance section: title + 3-way scheme control (`System`, `Light`,
  `Dark`) using M3 segmented/radio rows; status bar style synced to active
  scheme
- i18n: only scheme keys (e.g. `settings.appearance.title`,
  `settings.appearance.schemeSystem/Light/Dark`), remove all others

### 7.2 Web (`apps/web`)

Remove (and tests):

- `lib/appearance.ts` + `lib/appearance.test.ts` (modes, YORD tokens, CSS var
  registry, presets), `lib/palettes.ts`, `lib/palette-custom.ts`,
  `lib/palette-color.ts`, `lib/appearance-choices.ts`,
  `lib/appearance-picker-state.ts`, `lib/custom-emoji-palette.ts` (+ tests)
- `components/appearance-picker.tsx`, `components/appearance-provider.tsx`
  (replace provider with M3 scheme provider)
- `app/globals.css`: all `data-appearance` / `data-appearance-scheme` blocks,
  YORD/ppipac/Beeper etc. vars, old palette/custom CSS vars, old fonts
- Appearance picker/gallery/onboarding UI and settings appearance controls;
  pre-paint appearance script in `app/layout.tsx` (replace per migration)
- i18n appearance keys in all 19 `lib/i18n/locales/*.ts` (same key families)

Keep / add:

- `lib/m3.ts` + `app/m3-tokens.css` with `--md-sys-color-*`,
  `--md-sys-typescale-*`, `--md-sys-shape-*`, `--md-sys-motion-*`,
  `--md-sys-state-*` for `html[data-m3-scheme="light"]` and `"dark"`
- New provider (`components/m3-theme-provider.tsx`) exposing
  `appearanceScheme`, `resolvedScheme`, setter; live `matchMedia` listener for
  `system`; persists `ppipac.m3.scheme`; sets `data-m3-scheme` and
  `color-scheme: light/dark`
- Settings Appearance → Color scheme 3-option control; theme-color meta
  updated on scheme change; Roboto via `next/font/google` or self-hosted
- i18n: only scheme keys

### 7.3 Desktop (`apps/desktop`)

Remove:

- `crates/app/src/theme.rs` old palette registry: `AppearanceMode` variants
  (`yord`, `ppipac`, `beeper`, `whatsapp`, `instagram`), `palette_for`,
  `set_appearance` palette selection, `APPEARANCE_MODES` picker metadata,
  custom palette handling, old tokens (`paper`, `ink`, `moss`, `brass`,
  `spine`, `bubble_out`, etc.)
- `crates/core/src/config.rs`: `AppearanceMode`, `appearance`,
  `appearance_version`, `appearance_dark`, `CURRENT_APPEARANCE_VERSION`,
  `migrate_appearance`, custom palette fields
- `crates/app/src/app/view.rs`: `appearance_section` (~4328, ~4523–4663),
  palette swatches, dark-palette toggle, custom palette input/emoji palette;
  all `Message` variants for appearance picker/custom palette
- Tests asserting old appearances (e.g. `appearance: Beeper` config fixtures);
  replace with legacy-config migration test

Keep / add:

- `crates/app/src/m3.rs` (or rewritten `theme.rs`) with all §1–§5 tokens and
  light/dark scheme structs; helper accessors returning token colors
  (`surface`, `on_surface`, `primary_container`, etc.)
- `config.appearance_scheme: AppearanceScheme` (`System | Light | Dark`,
  default `System`, `#[serde(default)]`); resolve `System` from OS/window theme
  with live update if available, else Light
- Settings appearance: only "Color scheme" row with System / Light / Dark
- Replace all `theme::*` calls in `view.rs`/components with M3 roles; remove
  old fonts/palettes

### 7.4 Shared docs and i18n follow-ups (implementation batches)

- Update `docs/CLIENT-PARITY.md`, `TODO.md`, `DONE.md`, `docs/I18N.md`,
  `docs/DESIGN-LANGUAGE.md`, `docs/DESIGN.md` to point to this spec; mark
  `docs/APPEARANCE-V2.md` superseded.
- Do not commit code changes with this doc; implementation batches follow
  repo rules (mobile + web + desktop parity, explicit paths on `beta`, full
  test matrix before push).

---

## 8. Verification checklist

Run for **each** client (mobile, web, desktop) plus shared parity:

### Tokens & color

- [ ] Exact hex table §1.1 + overlay composited hexes §1.2 exists in client
      tests/snapshots and matches this doc byte-for-byte for both schemes.
- [ ] No hard-coded hex/rule/palette values outside the client's M3 token
      module (grep outside `m3.*`/design tokens; allow test fixtures).
- [ ] Both schemes render every screen: auth/onboarding (no appearance
      cards), chat list, chat thread (incoming/outgoing bubbles, links,
      timestamps, reactions, media, composer), settings, dialogs, sheets,
      menus, snackbar, search, empty/error/loading states.
- [ ] WCAG contrast: normal text ≥ 4.5:1, large text (≥ 24px or ≥ 18.66px
      bold) ≥ 3:1, UI borders/icons ≥ 3:1; verify at least: `onPrimary`/
      `primary`, `onPrimaryContainer`/`primaryContainer`,
      `onSecondaryContainer`/`secondaryContainer`,
      `onTertiaryContainer`/`tertiaryContainer`, `onError`/`error`,
      `onErrorContainer`/`errorContainer`, `onSurface`/`surface`,
      `onSurface`/`surfaceContainerLow/Container/High/Highest`,
      `onSurfaceVariant`/`surface`, `onSurfaceVariant`/
      `surfaceContainerHigh`, `onSurfaceVariant`/`surfaceContainerHighest`,
      `inverseOnSurface`/`inverseSurface`, `outline`/`surface`,
      `primary`/`surface`. Disabled pairs exempt.
- [ ] Status bar / nav bar / `theme-color` icons and colors match active
      scheme; no white-on-white or dark-on-dark system bars.

### Appearance removal & scheme setting

- [ ] Only scheme options `System`, `Light`, `Dark` remain; default `system`;
      switching updates live with no restart and persists across reload.
- [ ] `System` follows OS light/dark changes live.
- [ ] No leftover old palette/theme labels, fonts, assets, CSS selectors,
      `data-appearance`, `AppearanceMode`, YORD/ppipac/Beeper/WhatsApp/
      Instagram theme strings, wallpaper/avatar-shape/emoji-background/
      custom-palette UI in any of the 19 locale files or source (`grep -ri`
      checks pass; only historical docs/tests may mention old names).
- [ ] Old storage keys/config fields are deleted/ignored; legacy config
      fixture loads as `System` without crash; no stale palette reappears.
- [ ] No FOUC on web pre-paint; app does not start with old dark-only lock.

### Typography & shape

- [ ] M3 type scale tokens (§2.1) used; no legacy display/brand fonts loaded.
- [ ] Role mapping (§2.2) applied; 200% text scale / large system font does
      not clip buttons, nav labels, chips, or list rows.
- [ ] Shape values (§3) match per component; bubbles 16 with 4 tail corner;
      dialogs/bottom sheets 28; menus 4; buttons full.

### Elevation, state layers, components

- [ ] Elevation levels (§4.1) match component table; no ad-hoc box-shadows.
- [ ] State layers 8/10/10/16% and disabled 38%/12% implemented; focus-visible
      ring present for keyboard users.
- [ ] Ripple clipped to shape, under content, correct timing; disabled controls
      inert; touch targets ≥ 48×48 (desktop pointer targets may be 40 visual
      but 48 hit area).
- [ ] Component geometry/colors (§6) checked against M3: app bar 64/112/152,
      nav bar 80 with 64×32 indicator, FAB 56 radius 16 level 3, buttons 40,
      fields 56, chips 32, cards radius 12, dialogs radius 28/padding 24,
      sheets radius 28 top/handle 32×4/scrim 32%, snackbar
      inverseSurface/inverseOnSurface, switch 52×32.

### Motion

- [ ] All durations/easings come from §5 tokens; grep finds no ad-hoc
      `cubic-bezier`/ms values outside the motion token module (except
      platform config).
- [ ] Patterns implemented for: screen transitions (shared axis X/Y, fade
      through), dialogs, bottom sheets, snackbars, menus, search bar/view,
      nav bar/rail indicator, list appear, button/FAB press, FAB menu, scrim
      fade, ripple, reactions/hearts/flying reactions, feed/stories/reels,
      tooltips, progress indicators.
- [ ] Reduced motion: toggle OS reduced-motion on/off live; verify durations
      collapse to ≤ 50ms/opacity-only, no transforms/slides/scales/stagger/
      burst/ripple expansion, no stuck UI, all state feedback still visible.
- [ ] No motion jank: animations run on transform/opacity where possible;
      recycling lists do not replay appear animations.

### Tests & build

- [ ] Remove/replace appearance tests; add tests for token values, contrast
      pairs, scheme persistence/migration, motion token lookup and
      reduced-motion resolver.
- [ ] Mobile: `npx tsc --noEmit`, Jest suite, Expo build/smoke on device/emulator
      (light, dark, system, reduced motion).
- [ ] Web: typecheck, Vitest/Jest, production build, browser smoke (light,
      dark, system, reduced motion, no FOUC).
- [ ] Desktop: `cargo test`, `cargo clippy`/build, iced smoke with legacy and
      fresh configs (light, dark, system).
- [ ] `docs/CLIENT-PARITY.md`, `TODO.md`, `DONE.md`, `docs/I18N.md` updated in
      the implementation batches; preflight release rules untouched.

### Values to confirm before implementation

1. **Baseline version:** hex values above are Material Web `v0.192` baseline
   (`surface #FEF7FF/#141218`, container roles present). Older M3 snapshots use
   `surface #FFFBFE/#1C1B1F`; this spec locks `v0.192`.
2. **State layer focus/pressed:** 10% per M3 design guidance (and this brief);
   Material Web `v0.192` token file uses 12% for focus/pressed. Keep 10% in
   the shared tokens unless design signs off on 12%.
3. **System fallback when OS scheme is unknown:** this spec chooses Light;
   confirm if Dark is preferred for desktop startup.
4. **Success/warning without new hues:** mapped to `primary`/`tertiary`
   containers; if design wants distinct green/amber status colors, they must
   be added as documented semantic extras in all three token modules.
