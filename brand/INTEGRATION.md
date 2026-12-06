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
| `logo/ppipac-wordmark*.svg`, `logo/ppipac-mark*.svg`, `logo/ppipac-lockup*.svg`, `logo/ppipac-app-icon*.svg`, `logo/favicon.svg`, `logo/android-adaptive-*.svg` | `public/brand/logo/` | `render.mjs` copies the wordmarks, marks, lockups, app-icon variants, favicon and adaptive SVGs; the construction sheet stays in `brand/` for docs. |
| `app/favicon-16.png`, `app/favicon-32.png`, `app/apple-touch-icon-180.png`, `app/icon-192.png`, `app/icon-512.png`, `app/maskable-512.png`, `app/ios-1024.png`, `app/android-*-432.png` | `public/brand/app/` | Keep names stable. |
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
| `app/android-adaptive-background-432.png` | `assets/android-icon-background.png` (replace) OR set background color `#131F1A` in app config | Prefer PNG for exact parity; racing green `#131F1A` also matches. |
| `app/android-monochrome-432.png` | `assets/android-icon-monochrome.png` (replace) | Themed Android icon. |
| `app/favicon-32.png` (or regenerate 48px) | `assets/favicon.png` (replace) | Current favicon is 48x48; regenerate from `logo/favicon.svg` if you want exact 48x48. |
| `logo/ppipac-app-icon.svg` / `app/icon-512.png` | `assets/splash-icon.png` (replace, optional) | Keep splash simple: mark on spine/paper, no extra text. |
| `source/source-*.svg` (non-label) | `assets/brand/source/` (add) or inline SVG components | Use with text labels in UI; do not use `-label` SVGs for localized UI. |
| `logo/ppipac-mark.svg`, `ppipac-wordmark.svg` | `assets/brand/logo/` (add) as needed | For in-app headers/onboarding. |

Mobile config touchpoints: `apps/mobile/app.json` / `app.config.*` icon/adaptiveIcon/splash/favicon paths and background color (`#131F1A`; icons sit on `#0B1511`).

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
// Dark is the only theme: a racing-green baize, cream text, one brass lamp.
export const pp = {
  paper: "#131F1A",
  paperSunk: "#0F1813",
  paperRaised: "#1B2A23",
  ink: "#F2EDE0",
  moss: "#9DAA9F",
  rule: "#F2EDE01A",
  edge: "#7D8F82",
  signal: "#D9A441",
  signalInk: "#E5B455",
  signalWash: "#22332B",
  ok: "#8FC9A8",
  sync: "#D8C07A",
  warn: "#E0A06A",
  danger: "#E8897D",
  spine: "#0B1511",
  spineInk: "#F2EDE0",
  spineSoft: "#9DAA9F",
  spineSignal: "#E5B455",
  radiusControl: 2,
  borderHairline: 1,
  borderStrong: 2,
  focusRing: 2,
  focusOffset: 2,
} as const;
```

RN notes: use `fontFamily` names matching bundled fonts (Familjen Grotesk / Literata). Use `tabular-nums` equivalent via font variant where supported for timestamps/counts. No shadows/elevation for brand surfaces; use borders/tints.

### Desktop (iced / Rust)

Map to `crates/app/src/theme.rs` constants (existing names already close). Recommended alignment:

| `--pp-*` token | Rust constant (`theme.rs`) |
|---|---|
| `--pp-paper` | `PAPER = 0x131F1A` |
| `--pp-paper-sunk` | `PAPER_SUNK = 0x0F1813` |
| `--pp-paper-raised` | `PAPER_RAISED = 0x1B2A23` |
| `--pp-ink` | `INK = 0xF2EDE0` |
| `--pp-moss` | `MOSS = 0x9DAA9F` |
| `--pp-rule` | `RULE = 0xF2EDE0 @ 10%` |
| `--pp-edge` | `EDGE = 0x7D8F82` |
| `--pp-signal` | `SIGNAL = 0xD9A441` |
| `--pp-signal-wash` | `WASH = 0x22332B` |
| `--pp-danger` | `DANGER = 0xE8897D` |
| `--pp-spine` | `SPINE = 0x0B1511` |
| `--pp-spine-ink` | `SPINE_INK = 0xF2EDE0` |
| `--pp-spine-soft` | `SPINE_SOFT = 0x9DAA9F` |
| `--pp-spine-signal` | `SPINE_SIGNAL = 0xE5B455` |

The desktop theme already carries the dark palette; keep new state colours matched to `tokens.css`.

Fonts (already bundled): `FamiljenGrotesk-Variable.ttf` for UI, `Literata-Variable.ttf` for reading/messages.

## Copy/paste checklist for app agents

1. **Web:** import `brand/tokens.css`; replace hardcoded hex/old token values with `--pp-*` aliases; wire favicon/apple-touch/OG metadata to `/brand/...` paths; use non-label source SVGs + live text labels.
2. **Mobile:** replace Expo icon/adaptive/monochrome/favicon assets with files from `brand/app/`; set the adaptive background `#131F1A`; add a `pp` theme module with token values above; render source tags as SVG + localized text.
3. **Desktop:** keep `theme.rs` values aligned to tokens; add missing state colors (`ok/sync/warn/signal-ink`) when needed; use 2px focus ring/signal, 1px rules, no shadows.
4. **All:** keep name `ppipac` lowercase; brass is the one lamp (focus/active/unread/live port), not decoration; racing green, cream and brass only; no network brand colors/logos.

## Audit notes (no code changes made outside scope)

- The SVGs/PNGs in `brand/` are structurally valid and dimensions match their intended use.
- `brand/` exports are production-ready for the requested set: mark, wordmark/lockup, app icon, favicon, social/OG, and small SVG/PNG UI/source assets.
- `render.mjs` now mirrors the wordmarks, marks, lockups, app-icon variants, favicon and adaptive SVGs into `apps/web/public/brand/`. The construction sheet stays in `brand/` because it uses live annotation text.
- Desktop `theme.rs` already carries the racing-green/cream/brass palette and matches `tokens.css`.
- `social/og-1200x630.png` was originally 3333x1750 (wrong for its filename); corrected to exact 1200x630 RGB.
- `favicon-16.png` / `favicon-32.png` have transparent corners (expected for rounded tile); on dark browser tabs the SVG favicon is preferred (it has dark-mode styling). Keep PNG fallback.
