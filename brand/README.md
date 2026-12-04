# ppipac beta brand

The beta identity for ppipac: a self-hosted switchboard for correspondence.
Paper, ink, signal. One desk, many lines.

This folder is the source of truth for the mark, the source port tags, the
interaction marks, and the token values. The web app is **not** edited by this
work; the UI agent can consume the files from `apps/web/public/brand/` and the
values in `tokens.css`.

Read `docs/DESIGN-LANGUAGE.md` for the full system: palette, type, layout,
status, voice messages, view-once, deleted archives, polls, statuses, channels,
motion, copy, and accessibility.

## The one idea

A **port** is the unit of the identity.

- A filled square is a live line. A hollow square is an absent line. A
  half-filled square is in between. A cross is an error. A dashed square is
  local, provisional, or archived.
- The wordmark's i-dot is a square port. It is the only amber mark in the
  wordmark.
- The compact mark is a P whose bowl terminates in a square port: a patch cord
  plugged into the desk.
- Source badges are port tags, not network logos.
- Status is a labelled circuit, not a row of coloured dots.

The amber square is the **one lamp**. It appears on the live port, the unread
count, the active source, and the focus ring. It is not decoration.

## Files

```
brand/
  tokens.css                     CSS variables: colour, type, space, motion,
                                 source tags, voice, polls, threads, states
  README.md                      this file
  brand-sheet.svg / .png         one-page visual reference
  logo/
    ppipac-wordmark.svg          primary, ink + signal i-dot
    ppipac-wordmark-light.svg    for spine/dark grounds
    ppipac-wordmark-mono.svg     currentColor, one-colour work
    ppipac-mark.svg              P + port, ink + signal
    ppipac-mark-light.svg        for dark grounds
    ppipac-mark-mono.svg         currentColor
    ppipac-mark-construction.svg grid and proportions
    ppipac-lockup.svg            app tile + wordmark, horizontal
    ppipac-lockup-light.svg      same, light wordmark
    ppipac-lockup-stacked.svg    tile above wordmark, for splash/store
    ppipac-app-icon.svg          rounded app tile
    ppipac-app-icon-square.svg   full-bleed, no rounded corners
    ppipac-app-icon-light.svg    paper tile, ink P
    ppipac-app-icon-mono.svg     transparent single-colour
    favicon.svg                  paper tile, dark-mode media query
    android-adaptive-foreground.svg
    android-adaptive-background.svg
  app/
    ios-1024.png                 RGB, no alpha
    apple-touch-icon-180.png     RGB, no alpha
    icon-192.png / icon-512.png  PWA, flattened
    maskable-512.png             full-bleed, safe zone respected
    android-adaptive-foreground-432.png
    android-adaptive-background-432.png
    android-monochrome-432.png
    favicon-16.png / favicon-32.png
  source/
    source-<name>.svg            port tag, currentColor
    source-<name>-label.svg      port tag + baked text label
    source-add.svg               dashed add-source tag
    sources-sheet.svg            overview
  ui/
    voice-wave.svg
    voice-transcript.svg
    voice-strip.svg              anatomy: play, waveform, time, speed
    view-once.svg                sealed
    view-once-spent.svg          opened
    disappearing.svg
    deleted-archive.svg
    poll.svg
    poll-local.svg
    poll-strip.svg               anatomy: native poll with tally cells
    status-ring.svg
    channel.svg
    beta-tab.svg
    state-connected.svg
    state-syncing.svg
    state-error.svg
    state-offline.svg
    state-local.svg
    ui-sheet.svg                 overview
  social/
    og-1200x630.svg / .png
```

`apps/web/public/brand/` is a web-ready mirror of the logo, source, UI, social,
and app-icon files. It does not include the brand sheet or construction file.

## Logo usage

### Primary wordmark

Use the wordmark when the product name needs to be read. It is lowercase
`ppipac`, set in Familjen Grotesk Bold with tight spacing. The i-dot is a square
port and is signal amber in the primary version.

- Clear space: the height of the square i-dot on every side.
- Minimum width: 120 px digital, 30 mm print. Below that, use the compact mark.
- On paper, use `ppipac-wordmark.svg`. On spine, use
  `ppipac-wordmark-light.svg`. For one-colour work, use
  `ppipac-wordmark-mono.svg` and set `color`.
- The wordmark is already outlined. Do not retype it in Familjen or any other
  face; the spacing and square dot are part of the mark.

### Compact mark

Use the P when the name is already known: favicon, app icon, avatar slot,
loading state, small chrome.

- Clear space: half the port square (5/64 of the mark height) on every side.
- Minimum size: 16 px digital, 5 mm print.
- `ppipac-mark.svg` is ink + signal. `ppipac-mark-light.svg` is for dark
  grounds. `ppipac-mark-mono.svg` is currentColor.
- The port square is not a notification badge. Do not move it, shrink it below
  the construction, or replace it with a circle.

### Lockup

Use the lockup when the icon and name need to appear together: app store,
splash, docs cover, press.

- `ppipac-lockup.svg`: app tile left, wordmark right. Use at 40 px height or
  more.
- `ppipac-lockup-stacked.svg`: tile above wordmark. Use when the lockup is
  square-ish (splash, store listing, merchandise).
- `ppipac-lockup-light.svg`: for dark grounds.
- Clear space: the tile corner radius (about 21.5% of the tile) on every side.
- Do not add a tagline inside the lockup. Set the tagline separately in Literata.

### App icon

- iOS: `app/ios-1024.png`. Full-bleed square, RGB, no alpha. iOS applies the
  mask. Do not pre-round it for iOS.
- Android adaptive: `android-adaptive-foreground-432.png` (transparent) over
  `android-adaptive-background-432.png` (spine). Keep the P inside the central
  66% safe zone. `android-monochrome-432.png` is the themed layer.
- Web/PWA: `icon-192.png`, `icon-512.png`, `maskable-512.png`.
- The app icon uses the same P, paper on spine, one signal port. Do not add
  text, badges, or a second colour.
- Minimum app icon size: 48 px. At 16-32 px use the favicon, not the full icon.

### Favicon

`brand/logo/favicon.svg` and the 16/32 px PNGs are a paper tile with the ink P
and signal port. The SVG switches to a spine tile in dark mode. If the browser
does not support SVG favicons, serve the 32 px PNG; it is the light version and
remains visible on dark tabs because the tile is paper.

### Don't

- Don't stretch, rotate, outline, add a shadow, bevel, glow, or gradient.
- Don't recolour the wordmark or mark outside the palette. The mono versions
  may be set in `currentColor`.
- Don't place the wordmark on a busy photo or a tinted gradient. Use paper,
  spine, or a flat brand colour.
- Don't recreate the logo with live text. Use the SVGs.
- Don't use the P as a generic bullet or a UI icon; it is the brand mark.
- Don't put the amber square everywhere. One lamp.
- Don't use the source tags as official network logos. See trademarks below.

## Source port tags

Seven source tags are provided: WhatsApp (WA), Telegram (TG), Discord (DC),
Slack (SL), Matrix (MX), Instagram (IG), Facebook (FB). They are **ppipac's own
lettermarks**, not the networks' logos.

- Shape: 24 px artboard, 1.25 px cut-corner tag, 7.4 px two-letter code. Display
  at 18-20 px in the UI.
- Colour: `currentColor`. The border is 55% opacity; the code is full ink. No
  network colours, no gradients, no official marks.
- Label: always pair the tag with the source name in sentence case, 11-13 px.
  The `-label.svg` files bake the name for docs and static surfaces; in the app,
  render the tag SVG plus live text so it can be translated and announced.
- Active source: do not recolour the tag. Use a 2 px signal rule under the
  source name, or a signal port node next to the active filter row.
- Clear space: 4 px around the tag. Minimum tag size: 16 px.
- Do not use a tag as an avatar, a send button, or a decorative pattern.
- Adding a source: keep the same shape, use a two-letter code, add the text
  label, and update `sources-sheet.svg` and `tokens.css` only if a new semantic
  colour is genuinely needed (it usually is not).

### Trademarks

WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, Facebook and their marks
belong to their owners. The tags are original lettermarks used nominatively to
identify a connected service. They do not imply affiliation or endorsement. Do
not substitute the official logos or brand colours. If a rights holder objects
to a tag, change the code or remove the tag; the rest of the system is
unaffected.

## UI marks

The `ui/` set is drawn on a 24 px grid with a 1.5 px stroke and square ends.
`currentColor` lets the app set ink, moss, or a state colour. Fill is reserved
for state and ports, not decoration.

- `voice-wave`, `voice-transcript`, `voice-strip`: voice message and transcript.
- `view-once`, `view-once-spent`: sealed and opened one-time media.
- `disappearing`: disappearing messages (a square clock, not a flame).
- `deleted-archive`: retained deleted message (an open tray, not an eye).
- `poll`, `poll-local`, `poll-strip`: native and local polls, tally cells.
- `status-ring`: a status ring with a gap and a live port; not a spinner.
- `channel`: one port broadcasting to three.
- `state-*`: filled, half, cross, hollow, dashed.
- `beta-tab`: a small cut-corner tag for provisional surfaces.

Always pair a mark with a word when the meaning is not universal. Do not use
colour alone for state.

## Tokens

`tokens.css` defines the beta palette, type roles, spacing, layout widths,
radii, focus, motion, source tags, voice, polls, threads, status, and archive
treatments. The app can:

1. Import `brand/tokens.css` before app CSS (adjust the relative path), or
2. Copy the `--pp-*` values into its theme and alias `--color-*` to them.

Do not duplicate hex values in components. If a value is missing, add a named
token here and document it in `docs/DESIGN-LANGUAGE.md`.

Key values:

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `--pp-paper` | `#E8ECE4` | `#111711` | ground |
| `--pp-ink` | `#17211A` | `#E3E9DF` | text and rules |
| `--pp-moss` | `#55645A` | `#A3B0A5` | metadata |
| `--pp-signal` | `#A8500F` | `#E39A5C` | one lamp |
| `--pp-ok` | `#2F5D45` | `#8FC9A8` | connected |
| `--pp-spine` | `#16241B` | `#0B100C` | status column |

## Web integration

These are notes for the web UI agent; they are not applied here.

```html
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml" />
<link rel="icon" href="/brand/app/favicon-32.png" sizes="32x32" />
<link rel="apple-touch-icon" href="/brand/app/apple-touch-icon-180.png" />
<!-- tokens: import brand/tokens.css at build time, or copy it to public/brand -->
```

`brand/tokens.css` is the canonical token file. It is not duplicated in
`apps/web/public/brand/` because tokens should be in the app's CSS pipeline;
the example above assumes the app copies or imports it. Do not edit a copy and
leave the canonical file behind.

Next.js metadata (example):

```ts
export const metadata = {
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/app/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: "/brand/app/apple-touch-icon-180.png",
  },
  openGraph: {
    images: ["/brand/social/og-1200x630.png"],
  },
};
```

PWA manifest icons:

```json
[
  { "src": "/brand/app/icon-192.png", "sizes": "192x192", "type": "image/png" },
  { "src": "/brand/app/icon-512.png", "sizes": "512x512", "type": "image/png" },
  { "src": "/brand/app/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
]
```

Source tag in React:

```tsx
<span className="source">
  <img src="/brand/source/source-whatsapp.svg" alt="" aria-hidden="true" />
  <span>WhatsApp</span>
</span>
```

The tag SVG uses `currentColor`; set the colour on the wrapper with
`--pp-source-code`. Do not use the `-label.svg` in dynamic UI: it bakes English
text and cannot be translated.

## Asset rules

- Keep SVG view boxes as shipped. Do not re-export with a different artboard
  unless you update every variant.
- PNGs are generated from the SVGs. If you change the mark, regenerate all app
  icons, favicon, lockups, and the brand sheet.
- No raster logos at sizes above 128 px. Use the SVG.
- Keep files small: the wordmark and mark are outlined paths, not embedded
  fonts or images.
- Fonts: Familjen Grotesk and Literata are already self-hosted in
  `apps/web/public/fonts/` under the OFL. The brand assets do not load fonts at
  runtime.

## License

The brand assets are part of the ppipac repository and follow its license
(AGPL-3.0-or-later) unless a file says otherwise. The fonts remain under their
own OFL licenses. Network names and marks remain the property of their owners.
