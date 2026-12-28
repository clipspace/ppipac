# ppipac beta brand

The beta identity for ppipac: a self-hosted switchboard for correspondence.
Racing green, cream, brass. One desk, many lines.

The mark is two lowercase p's read as a pair of spectacles and bent from one
continuous paperclip wire: two round bowls become lenses, the p descenders
become free arms, and a loop between them is the paperclip's inner coil. The
same wire also reads as the bridge of the glasses. Spectacles are how ppipac
reads correspondence: close, steady, and made for looking at one thing at a
time. A paperclip is how it holds the line.

This folder is the source of truth for the mark, the source port tags, the
interaction marks, and the token values. The web app consumes a generated
mirror from `apps/web/public/brand/`; the mobile and desktop apps consume the
same PNGs. Do not edit the copies.

Read `docs/DESIGN-LANGUAGE.md` for the full system: palette, type, layout,
status, voice messages, view-once, deleted archives, polls, statuses, channels,
motion, copy, and accessibility.

## The one idea

A **port** is the unit of the identity.

- A filled square is a live line. A hollow square is an absent line. A
  half-filled square is in between. A cross is an error. A dashed square is
  local, provisional, or archived.
- The wordmark's i-dot is a square port. It is the only brass mark in the
  wordmark.
- The compact mark is two p's bent from one paperclip wire and read as
  spectacles. The bowl of each p is a round lens; the descenders are the free
  arms; the loop between them is both the bridge and the paperclip's inner
  coil.
- The bridge loop is the mark's one lamp. In one-colour work it takes the ink.
- Source badges are port tags, not network logos.
- Status is a labelled circuit, not a row of coloured dots.

The brass loop is the **one lamp**. It appears on the live port, the unread
count, the active source, the focus ring, and as the bridge loop of the
spectacles. It is not decoration.

## Files

```
brand/
  tokens.css                     CSS variables: colour, type, space, motion,
                                 source tags, voice, polls, threads, states
  README.md                      this file
  brand-sheet.svg / .png         one-page visual reference
  render.mjs                     regenerates every PNG and the app copies
  logo/
    ppipac-wordmark.svg          primary, racing green + brass i-dot
    ppipac-wordmark-light.svg    for racing-green/dark grounds
    ppipac-wordmark-mono.svg     currentColor, one-colour work
    ppipac-mark.svg              two p's as paperclip spectacles, green wire + brass loop
    ppipac-mark-light.svg        for dark grounds, brass wire + cream loop
    ppipac-mark-mono.svg         currentColor
    ppipac-mark-construction.svg grid, lens radii, stroke and the single-wire route
    ppipac-lockup.svg            app tile + wordmark, horizontal
    ppipac-lockup-light.svg      same, light wordmark
    ppipac-lockup-stacked.svg    tile above wordmark, for splash/store
    ppipac-app-icon.svg          rounded racing-green app tile
    ppipac-app-icon-square.svg   full-bleed, no rounded corners
    ppipac-app-icon-light.svg    cream tile, racing-green spectacles
    ppipac-app-icon-maskable.svg full-bleed, spectacles in the safe zone
    ppipac-app-icon-mono.svg     transparent single-colour
    favicon.svg                  racing-green tile, drawn for 16 to 32 px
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
`ppipac`, set in the product's geometric display cut (outlined from Familjen
Grotesk) with tight spacing. The i-dot is a square port and is brass in the
primary version.

The web app loads Bricolage Grotesque for display and Instrument Sans for
interface text through `next/font/google`. The wordmark itself is never live
text: use the outlined SVG so the spacing and square dot stay intact.

- Clear space: the height of the square i-dot on every side.
- Minimum width: 120 px digital, 30 mm print. Below that, use the compact mark.
- On cream grounds, use `ppipac-wordmark.svg`. On racing green, use
  `ppipac-wordmark-light.svg`. For one-colour work, use
  `ppipac-wordmark-mono.svg` and set `color`.
- The wordmark is already outlined. Do not retype it in Bricolage, Familjen, or
  any other face; the spacing and square dot are part of the mark.

### Compact mark

Use the spectacles when the name is already known: favicon, app icon, avatar
slot, loading state, small chrome.

- The mark is one continuous wire: free arm, 1½-turn lens loop, bridge loop,
  second lens loop, free arm. The construction sheet traces the route.
- Clear space: one bridge-loop height (8/64 of the artboard) on every side.
- Minimum size: 16 px digital, 5 mm print.
- `ppipac-mark.svg` is racing-green wire with a brass bridge loop.
  `ppipac-mark-light.svg` is brass wire with a cream bridge loop, for dark
  grounds. `ppipac-mark-mono.svg` is currentColor, bridge included.
- The two p's must stay paired. The bridge loop is the paperclip's inner coil
  and the port that makes them spectacles; do not remove it, square it off, or
  replace it with a circle.
- Keep both lens counters open. Do not fill them, add pupils or reflections,
  or turn the bowls into speech bubbles.
- The free arms are part of the glyph. Do not shorten or remove them. They are
  the paperclip's free ends as well as the p descenders.

### Lockup

Use the lockup when the icon and name need to appear together: app store,
splash, docs cover, press.

- `ppipac-lockup.svg`: app tile left, wordmark right. Use at 40 px height or
  more.
- `ppipac-lockup-stacked.svg`: tile above wordmark. Use when the lockup is
  square-ish (splash, store listing, merchandise).
- `ppipac-lockup-light.svg`: for dark grounds.
- Clear space: the tile corner radius (about 21.5% of the tile) on every side.
- Do not add a tagline inside the lockup. Set the tagline separately in the
  interface face.

### App icon

- iOS: `app/ios-1024.png`. Full-bleed square, RGB, no alpha. iOS applies the
  mask. Do not pre-round it for iOS.
- Android adaptive: `android-adaptive-foreground-432.png` (transparent) over
  `android-adaptive-background-432.png` (racing green). Keep the spectacles
  inside the central 66% safe zone. `android-monochrome-432.png` is the themed
  layer.
- Web/PWA: `icon-192.png`, `icon-512.png`, `maskable-512.png`.
- The app icon is a racing-green tile with brass spectacles.
  Do not add text, badges, or a second colour.
- Minimum app icon size: 48 px. At 16-32 px use the favicon, not the full icon.

### Favicon

`brand/logo/favicon.svg` and the 16/32 px PNGs are the app icon redrawn with
heavier strokes for small sizes: a racing-green tile with brass spectacles, the
same in light and dark mode. When it changes, raise `ICON_VERSION` in
`apps/web/app/layout.tsx`, because browsers cache favicons for a long time.

### Don't

- Don't stretch, rotate, outline, add a shadow, bevel, glow, or gradient.
- Don't recolour the wordmark or mark outside the palette. The mono versions
  may be set in `currentColor`.
- Don't place the wordmark on a busy photo or a tinted gradient. Use cream,
  racing green, or a flat brand colour.
- Don't recreate the logo with live text. Use the SVGs.
- Don't use the spectacles as a generic bullet or a UI icon; it is the brand
  mark.
- Don't add eyes, highlights, a nose, or a second pair of lenses.
- Don't add a second wire, a square bridge, or a paperclip handle outside the
  two lenses. The joke is that the glasses are the clip.
- Don't put the brass loop everywhere. One lamp.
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

| Token | Value | Role |
| --- | --- | --- |
| `--pp-paper` | `#131F1A` | racing-green ground |
| `--pp-paper-raised` | `#1B2A23` | dialogs, panels, writing surface |
| `--pp-ink` | `#F2EDE0` | cream text and rules |
| `--pp-moss` | `#9DAA9F` | metadata, timestamps |
| `--pp-signal` | `#D9A441` | brass: unread, focus, the one lamp |
| `--pp-ok` | `#8FC9A8` | connected |
| `--pp-spine` | `#0B1511` | status column |

The logo uses the same three anchors: racing green `#131F1A`, cream
`#F2EDE0`, brass `#D9A441`. On cream the wire is racing green and the bridge
loop is brass; on racing green the wire is brass and the loop is cream.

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
- Fonts: the web client loads Bricolage Grotesque and Instrument Sans through
  `next/font/google` (self-hosted by Next at build), with OFL texts in
  `apps/web/public/fonts/`. The brand assets do not load fonts at runtime.

## License

The brand assets are part of the ppipac repository and follow its license
(FSL-1.1-Apache-2.0) unless a file says otherwise. The fonts remain under their
own OFL licenses. Network names and marks remain the property of their owners.
