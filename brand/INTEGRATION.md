# ppipac brand integration (Beta 1)

Scope: brand/design handoff only. This file tells app agents where to copy assets and how to map tokens. Do **not** redesign assets; use the files in `brand/` as source of truth.

## Canonical sources

- Tokens: `brand/tokens.css` (canonical). Do not duplicate hex values in components.
- Design language: `docs/DESIGN-LANGUAGE.md`.
- Logos/marks: `brand/logo/*.svg` (+ PNG exports in `brand/app/`).
- Source port tags: `brand/source/*.svg`.
- UI marks: `brand/ui/*.svg`.
- Social/OG: `brand/social/og-1200x630.{svg,png}`.
- Reference sheets: `brand/brand-sheet.{svg,png}`, `brand/logo/ppipac-mark-construction.svg`, `brand/source/sources-sheet.svg`, `brand/ui/ui-sheet.svg` (reference only; not required in app bundles).

## Asset inventory (verified)

All SVGs parse as valid XML and have a `viewBox`; no external font/image URLs were found. PNGs have valid signatures and expected dimensions.

| Asset | Format | Dimensions / notes | Use |
|---|---:|---|---|
| `logo/ppipac-wordmark.svg` (+ light/mono) | SVG | viewBox `66 -832.52 3531 1040.52` | Primary name; use SVG, do not retype |
| `logo/ppipac-mark.svg` (+ light/mono) | SVG | 64x64 | Compact mark / chrome |
| `logo/ppipac-lockup.svg` (+ light/stacked) | SVG | horizontal `5004x1104` (viewBox), stacked `3600x2348` | Store/splash/docs lockup |
| `logo/ppipac-app-icon.svg` | SVG | 1024x1024, rounded tile | Master app icon |
| `logo/ppipac-app-icon-square.svg` | SVG | 1024x1024, full-bleed | Square/full-bleed export source |
| `logo/ppipac-app-icon-light.svg` | SVG | 1024x1024 | Light-tile variant (use only intentionally) |
| `logo/ppipac-app-icon-mono.svg` | SVG | 1024x1024, transparent | Android themed/monochrome source |
| `logo/favicon.svg` | SVG | 64x64, dark-mode media query | Web favicon (SVG-first) |
| `logo/android-adaptive-foreground.svg` | SVG | 432x432 | Adaptive foreground source |
| `logo/android-adaptive-background.svg` | SVG | 432x432 | Adaptive background source |
| `app/ios-1024.png` | PNG | 1024x1024, RGB (no alpha) | iOS App Store / Expo icon source |
| `app/apple-touch-icon-180.png` | PNG | 180x180, RGB | Apple touch icon |
| `app/icon-192.png` / `icon-512.png` | PNG | 192/512, RGB | PWA icons |
| `app/maskable-512.png` | PNG | 512x512, RGB, safe-zone respected | PWA maskable icon |
| `app/android-adaptive-foreground-432.png` | PNG | 432x432, RGBA | Android adaptive foreground |
| `app/android-adaptive-background-432.png` | PNG | 432x432, RGB | Android adaptive background |
| `app/android-monochrome-432.png` | PNG | 432x432, RGBA | Android themed icon |
| `app/favicon-16.png` / `favicon-32.png` | PNG | 16/32, RGBA | Favicon fallbacks |
| `social/og-1200x630.png` | PNG | 1200x630, RGB | OG/Twitter image; SVG is source |
| `social/og-1200x630.svg` | SVG | 1200x630 | OG source |
| `source/source-*.svg` | SVG | 24x24 tags; label variants 59-86x24 | Source port tags (currentColor) |
| `ui/*.svg` | SVG | mostly 24x24; strips 560x180/660x64; beta-tab 64x22 | UI state/feature marks |

## Exact source → destination mapping

### Web (Next.js) — `apps/web`

The app already has a brand mirror at `apps/web/public/brand/`. Keep it in sync by copying from `brand/`.

| Source (`brand/`) | Destination (`apps/web/`) | Notes |
|---|---|---|
| `logo/ppipac-wordmark*.svg`, `logo/ppipac-mark*.svg`, `logo/ppipac-lockup*.svg`, `logo/ppipac-app-icon*.svg`, `logo/favicon.svg`, `logo/android-adaptive-*.svg` | `public/brand/logo/` | Web currently missing lockup-light/stacked, app-icon variants, adaptive SVGs, construction; copy if needed by docs/press pages. |
| `app/favicon-16.png`, `app/favicon-32.png`, `app/apple-touch-icon-180.png`, `app/icon-192.png`, `app/icon-512.png`, `app/maskable-512.png`, `app/ios-1024.png` | `public/brand/app/` | Keep names stable. |
| `source/*.svg` | `public/brand/source/` | Use non-label SVGs in dynamic UI; label SVGs only for static/docs. |
| `ui/*.svg` | `public/brand/ui/` | currentColor icons. |
| `social/og-1200x630.{svg,png}` | `public/brand/social/` | PNG referenced by metadata. |
| `tokens.css` | **import from `brand/tokens.css` in CSS pipeline** (preferred) or copy to `apps/web/app/brand-tokens.css` and import | Canonical file is `brand/tokens.css`; do not edit a copy and leave canonical behind. |

Web code touchpoints (for web agent): `apps/web/app/layout.tsx` (metadata icons/OG), global CSS import, any component using old `--color-*` values.

### Mobile (Expo / React Native) — `apps/mobile`

| Source (`brand/`) | Destination (`apps/mobile/`) | Notes |
|---|---|---|
| `app/ios-1024.png` | `assets/icon.png` (replace) | Expo app icon; 1024x1024 RGB, no alpha. |
| `app/android-adaptive-foreground-432.png` | `assets/android-icon-foreground.png` (replace) | Adaptive foreground. |
| `app/android-adaptive-background-432.png` | `assets/android-icon-background.png` (add) OR set background color `#16241B` in app config | Prefer PNG for exact parity; color `#16241B` also matches. |
| `app/android-monochrome-432.png` | `assets/android-icon-monochrome.png` (replace) | Themed Android icon. |
| `app/favicon-32.png` (or regenerate 48px) | `assets/favicon.png` (replace) | Current favicon is 48x48; regenerate from `logo/favicon.svg` if you want exact 48x48. |
| `logo/ppipac-app-icon.svg` / `app/icon-512.png` | `assets/splash-icon.png` (replace, optional) | Keep splash simple: mark on spine/paper, no extra text. |
| `source/source-*.svg` (non-label) | `assets/brand/source/` (add) or inline SVG components | Use with text labels in UI; do not use `-label` SVGs for localized UI. |
| `logo/ppipac-mark.svg`, `ppipac-wordmark.svg` | `assets/brand/logo/` (add) as needed | For in-app headers/onboarding. |

Mobile config touchpoints: `apps/mobile/app.json` / `app.config.*` icon/adaptiveIcon/splash/favicon paths and background color (`#16241B`).

### Desktop (Rust / iced) — `apps/desktop`

| Source (`brand/`) | Destination (`apps/desktop/`) | Notes |
|---|---|---|
| `app/icon-512.png` | `assets/icon-512.png` (add) | Window/app icon source (runtime packaging may also need `.ico`/`.icns` generated outside this repo). |
| `app/icon-192.png` | `assets/icon-192.png` (optional) | Linux/icon size convenience. |
| `logo/ppipac-mark.svg` / `logo/ppipac-mark-light.svg` | `assets/brand/ppipac-mark*.svg` (optional) | Only if SVG rendering is added; current UI draws mostly with text/shapes. |
| `tokens.css` values | mirror into `crates/app/src/theme.rs` constants | Keep names/meaning aligned with `--pp-*` tokens. |

Desktop code touchpoints: `apps/desktop/crates/app/src/theme.rs` (colors), `apps/desktop/crates/app/src/main.rs` (fonts/window icon if added), `apps/desktop/assets/fonts/` (already has Familjen/Literata).

## Token mapping

### Web (CSS / Tailwind)

Import canonical tokens:

```css
@import "../../brand/tokens.css"; /* adjust relative path from app CSS */
```

Then alias legacy app variables (compat layer) instead of hardcoding hex:

```css
:root {
  --color-paper: var(--pp-paper);
  --color-paper-warm: var(--pp-paper-sunk); /* legacy name -> sunk */
  --color-ink: var(--pp-ink);
  --color-ink-soft: var(--pp-moss);
  --color-ink-muted: var(--pp-edge);
  --color-line: var(--pp-rule);
  --color-line-strong: var(--pp-edge);
  --color-signal: var(--pp-signal);
  --color-signal-hover: #8E430C; /* derived hover; consider adding --pp-signal-hover */
  --color-signal-soft: var(--pp-signal-wash);
  --color-danger: var(--pp-danger);
  --bg: var(--pp-bg);
  --fg: var(--pp-text);
  --muted: var(--pp-text-meta);
}
```

Tailwind (example):

```js
// tailwind.config.* theme.extend.colors
colors: {
  paper: "var(--pp-paper)",
  "paper-sunk": "var(--pp-paper-sunk)",
  "paper-raised": "var(--pp-paper-raised)",
  ink: "var(--pp-ink)",
  moss: "var(--pp-moss)",
  rule: "var(--pp-rule)",
  edge: "var(--pp-edge)",
  signal: "var(--pp-signal)",
  "signal-ink": "var(--pp-signal-ink)",
  ok: "var(--pp-ok)",
  warn: "var(--pp-warn)",
  danger: "var(--pp-danger)",
  spine: "var(--pp-spine)",
}
```

Font mapping: `font-sans`/UI = `var(--pp-font-ui)`; reading/message = `var(--pp-font-reading)`.

### React Native (theme object)

Create a single theme module (e.g. `apps/mobile/lib/theme.ts`) with the same values:

```ts
export const pp = {
  paper: "#E8ECE4",
  paperSunk: "#E1E7DD",
  paperRaised: "#F2F4EE",
  ink: "#17211A",
  moss: "#55645A",
  rule: "#C2CCBD",
  edge: "#6F7F70",
  signal: "#A8500F",
  signalInk: "#8F3F08",
  signalWash: "#E2DCCF",
  ok: "#2F5D45",
  sync: "#7A5A18",
  warn: "#8A4B12",
  danger: "#9B2C1F",
  spine: "#16241B",
  spineInk: "#E6EBDD",
  spineSoft: "#A9B8A9",
  spineSignal: "#F0A35F",
  radiusControl: 2,
  borderHairline: 1,
  borderStrong: 2,
  focusRing: 2,
  focusOffset: 2,
} as const;

export const ppDark = {
  paper: "#111711",
  paperSunk: "#0D130E",
  paperRaised: "#172017",
  ink: "#E3E9DF",
  moss: "#A3B0A5",
  rule: "#2E3B31",
  edge: "#7C8B7C",
  signal: "#E39A5C",
  signalInk: "#F2B27F",
  signalWash: "#332C1D",
  ok: "#8FC9A8",
  sync: "#D8B26A",
  warn: "#E0A06A",
  danger: "#E88978",
  spine: "#0B100C",
  spineInk: "#DCE5D8",
  spineSoft: "#93A394",
  spineSignal: "#F0A35F",
} as const;
```

RN notes: use `fontFamily` names matching bundled fonts (Familjen Grotesk / Literata). Use `tabular-nums` equivalent via font variant where supported for timestamps/counts. No shadows/elevation for brand surfaces; use borders/tints.

### Desktop (iced / Rust)

Map to `crates/app/src/theme.rs` constants (existing names already close). Recommended alignment:

| `--pp-*` token | Rust constant (`theme.rs`) |
|---|---|
| `--pp-paper` | `PAPER = 0xE8ECE4` |
| `--pp-paper-sunk` | `PAPER_SUNK = 0xE1E7DD` |
| `--pp-paper-raised` | `PAPER_RAISED = 0xF2F4EE` |
| `--pp-ink` | `INK = 0x17211A` |
| `--pp-moss` | `MOSS = 0x55645A` |
| `--pp-rule` | `RULE = 0xC2CCBD` |
| `--pp-edge` | `EDGE = 0x6F7F70` |
| `--pp-signal` | `SIGNAL = 0xA8500F` |
| `--pp-signal-wash` | `WASH` (current `0xDFE7DC`; canonical mix is `#E2DCCF` - align when touching code) |
| `--pp-danger` | `DANGER = 0x9B2C1F` |
| `--pp-spine` | `SPINE = 0x16241B` |
| `--pp-spine-ink` | `SPINE_INK = 0xE6EBDD` |
| `--pp-spine-soft` | `SPINE_SOFT = 0xA9B8A9` |
| `--pp-spine-signal` | `SPINE_SIGNAL = 0xF0A35F` |

Add when implementing dark mode / full parity: `OK=#2F5D45/#8FC9A8`, `SYNC=#7A5A18/#D8B26A`, `WARN=#8A4B12/#E0A06A`, `SIGNAL_INK=#8F3F08/#F2B27F`, dark surface/text variants.

Fonts (already bundled): `FamiljenGrotesk-Variable.ttf` for UI, `Literata-Variable.ttf` for reading/messages.

## Copy/paste checklist for app agents

1. **Web:** import `brand/tokens.css`; replace hardcoded hex/old token values with `--pp-*` aliases; wire favicon/apple-touch/OG metadata to `/brand/...` paths; use non-label source SVGs + live text labels.
2. **Mobile:** replace Expo icon/adaptive/monochrome/favicon assets with files from `brand/app/`; set adaptive background `#16241B`; add a `pp` theme module with token values above; render source tags as SVG + localized text.
3. **Desktop:** keep `theme.rs` values aligned to tokens; add missing state colors (`ok/sync/warn/signal-ink`) when needed; use 2px focus ring/signal, 1px rules, no shadows.
4. **All:** keep name `ppipac` lowercase; signal amber is the one lamp (focus/active/unread/live port), not decoration; no network brand colors/logos.

## Audit notes (no code changes made outside scope)

- The SVGs/PNGs in `brand/` are structurally valid and dimensions match their intended use.
- `brand/` exports are production-ready for the requested set: mark, wordmark/lockup, app icon, favicon, social/OG, and small SVG/PNG UI/source assets.
- Web mirror (`apps/web/public/brand/`) is missing some non-critical logo variants present in `brand/` (lockup-light/stacked, app-icon light/square/mono, android adaptive SVGs, construction). Canonical files exist in `brand/`.
- Desktop theme currently hardcodes a light palette only and uses `WASH=0xDFE7DC` (very close to canonical light signal-wash `#E2DCCF`); align when desktop code is touched.
- `social/og-1200x630.png` was originally 3333x1750 (wrong for its filename); corrected to exact 1200x630 RGB.
- `favicon-16.png` / `favicon-32.png` have transparent corners (expected for rounded tile); on dark browser tabs the SVG favicon is preferred (it has dark-mode styling). Keep PNG fallback.
