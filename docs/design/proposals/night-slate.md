#Co-created by ai DeepSeek V4.1 Flash 1017

# Night slate + teal precision

Mobile chat, dark only. Ground is a cool blue-leaning slate; content is
alignment, spacing and media. One teal accent, used only for action, newness
and read state.

> Note for the review: `docs/design/2026-12-09-mobile-refresh.md` says "keep the
> brass signal unless the winning proposal argues otherwise". This proposal
> argues otherwise. See §2.1.

---

## 1. Design principles

1. **The ground is a shadow, not a colour.** `#0D1115`, hue 210°, chroma near
   zero. No gradients, no texture, no green cast. Every other surface is a
   measured step up from it (1.08 → 1.73 contrast ratios, never arbitrary).
2. **Alignment does the talking.** Incoming bubbles start at x = 12 pt,
   outgoing end at W − 12 pt. No left-border rails, no full-width message rows,
   no wash panels. You read a conversation's shape before its words.
3. **One accent, three jobs.** Teal marks (a) what is pressable, (b) what is
   new, (c) what has been read. It is never decoration, never a heading colour,
   never a background at scale. Target: < 3 % of lit pixels.
4. **Rhythm over ornament.** 2 pt inside a group, 12 pt between groups, 24 pt
   around a day. No shadows anywhere; separation is a surface step or a 1 pt
   rule that earns its place. Any line that does not separate two things is
   deleted.
5. **Say it once.** Sender name once per group, time once per group, file size
   once per file, "edited" once. Repetition is a defect, not a style.

---

## 2. Tokens

All values sRGB hex. Contrast is WCAG 2.1 against the ground `#0D1115` unless
the column says otherwise.

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `ground` | `#0D1115` | App background, chat canvas, full-screen viewer base | — |
| `surface` | `#151A20` | Chat-list substrate, sheet body, search row | 1.08 : 1 |
| `raised` | `#1C232B` | Composer field, chips, popovers, staged-attachment tile | 1.20 : 1 |
| `bubble-in` | `#202A35` | Incoming bubble bg | 1.30 : 1 |
| `bubble-out` | `#0F443E` | Outgoing bubble bg (desaturated teal, not leaf green) | 1.73 : 1 |
| `text` | `#E8EDF0` | Primary text on ground/surface/bubble-in | **16.07 : 1** |
| `muted` | `#8B98A5` | Timestamps, metadata, placeholders, inactive icons | **6.44 : 1** |
| `bubble-out-ink` | `#E8EDF0` | Text on `bubble-out` | **9.29 : 1** |
| `bubble-out-muted` | `#9FBFBB` | Time/ticks/secondary on `bubble-out` | **5.55 : 1** |
| `rule` | `#2A333C` | 1 pt separators, file-card border, field border | 1.48 : 1 vs ground |
| `rule-strong` | `#3D4854` | Focused field, pressed/selected controls, dividers in sheets | 2.03 : 1 vs ground |
| `accent` | `#2FC9BA` | Send button, unread pill, read ticks, links (incoming), focus | **9.19 : 1** |
| `accent-ink` | `#04100F` | Glyphs/text on `accent` | **9.38 : 1** on accent |
| `accent-wash` | `#2FC9BA14` | Reaction-mine fill, search highlight, message highlight fade | non-text |
| `read` | `#8FE7DC` | Read ticks on `bubble-out` (the one accent above a teal surface) | 7.63 : 1 on bubble-out |
| `danger` | `#F2777A` | Failed send, destructive actions, error copy | **6.94 : 1** |
| `success` | `#5FCF8F` | Online dot, sync-confirmed status | **9.75 : 1** |
| `scrim` | `#05080A` @ 72 % | Video poster overlay, viewer chrome, modal backdrop | non-text |

### 2.1 Why teal replaces brass

`#D9A441` brass sits at hue ~40°, the only warm pixel on a cool screen, so
*every* warm element competes for attention and the palette reads vintage. Teal
`#2FC9BA` sits at hue ~174°, adjacent to the 210° slate, so it reads as "cool
light" rather than gold. It also clears 9.19 : 1 as a text colour for links,
which brass also does but only by importing a warm cast. Exactly one chromatic
hue remains in the product, and the outgoing bubble uses the same hue family
(lower L, lower chroma), so the brand is one colour, not two.

### 2.2 Non-negotiable usage rules

- Never place `accent` on `bubble-out`. Links inside outgoing bubbles are
  `bubble-out-ink` with underline. Ticks are the single exception (§5.5).
- `muted` is never used for message content, only for ≤ 12 pt metadata.
- No pure `#000` or `#FFF` anywhere.
- One 1 pt inner top highlight on `bubble-out`
  (`rgba(255,255,255,0.06)`) keeps the deep teal from going flat on OLED.
- Text minimums: body 15 pt, message 16 pt, metadata 11 pt.

---

## 3. Type, spacing, radius

Fonts stay as installed: **Instrument Sans** for all chat surfaces
(`ui`, `uiMedium`, `uiSemibold`); Bricolage Grotesque is demoted to settings,
onboarding and empty-state display only. Numbers are tabular
(`fontVariant: ["tabular-nums"]`) for timestamps, durations and progress.

| Style | Size / LH | Weight | Tracking | Use |
|---|---|---|---|---|
| `msg` | 16 / 23 | 400 | 0 | Bubble text, captions |
| `msgStrong` | 16 / 23 | 500 | −0.1 | Sender name in group bubbles, poll option |
| `body` | 15 / 21 | 400 | 0 | UI copy, chat-list preview, sheet rows |
| `meta` | 12 / 16 | 400 | +0.1 | File type/size, reply snippet, field helper |
| `micro` | 11 / 15 | 500 | +0.2 | Timestamp, ticks, day separator, tab label |
| `header` | 17 / 23 | 600 | −0.2 | Screen title |
| `title` | 20 / 26 | 600 | −0.3 | Sheet title, empty-state title |
| `display` | 26 / 32 | 600 | −0.4 | Settings/onboarding only |

Scale cap: `maxFontSizeMultiplier={1.6}` on `micro`/`meta`; bubbles scale freely
and use `maxWidth: 82 %` when the OS font scale exceeds 1.3 (via
`useWindowDimensions().fontScale`).

### Spacing scale

| Token | pt | Where |
|---|---|---|
| `s2` | 2 | Bubbles inside a group, time block gap |
| `s4` | 4 | Icon-to-label, bubble footer gap |
| `s6` | 6 | Reaction offset from bubble, chip inner gap |
| `s8` | 8 | Bubble vertical padding, field padding |
| `s12` | 12 | List gutter, bubble horizontal padding, group gap |
| `s16` | 16 | Screen edge, chat-row gutter, header sides |
| `s20` | 20 | Sheet body, composer container |
| `s24` | 24 | Day separator, section spacing |
| `s32` | 32 | Empty states, settings blocks |
| `s40` | 40 | Screen-level hero spacing |

### Radius scale

| Token | pt | Where |
|---|---|---|
| `tail` | 6 | Bubble corner facing into its group |
| `chip` | 10 | Staged thumb, source tag, type tile |
| `control` | 12 | Buttons, chips, segmented control |
| `avatar` | 14 | Squircle avatars (44 pt, 30 pt, 24 pt) |
| `bubble` | 18 | Bubble corners |
| `field` | 22 | Composer field, search field |
| `round` | 999 | Reaction pills, unread pill, play button |

Rules: **1 pt** (`rule`) for chat structure. `StyleSheet.hairlineWidth` is only
for dividers inside menus/sheets, never for bubbles or the header. Touch targets
are ≥ 44 × 44 pt everywhere; visual size may be smaller, `hitSlop` fills the
rest.

---

## 4. Wireframes

`▢` = avatar. Right column annotations are points. The list is inverted in
FlashList; the drawings read top-to-bottom for clarity.

### 4.1 1:1 chat

```
┌──────────────────────────────────────────┐
│ ‹   ▢  Mara Lindqvist                ⋯   │ 52
│       online · WhatsApp                  │
├──────────────────────────────────────────┤ 1 pt rule
│                                          │
│                 Today                    │ 11 / 24 above+below
│                                          │
│  ╭────────────────────────────╮          │ bubble-in, r18
│  │ Are we still on for 19:00? │          │ 12 h / 8 v
│  ╰────────────────────────────╯          │
│                                          │ 2
│  ╭──────────────────────────────╮        │
│  │ Sure. I have the keys.       │        │
│  ╰──────────────────────────────╯        │
│                                          │ 12
│          ╭─────────────────────────────╮ │ bubble-out, r18
│          │ Perfect, see you at the door│ │
│          │                   19:04  ✓✓ │ │ 11, bubble-out-muted
│          ╰─────────────────────────────╯ │
│                                          │
│  ╭──────────────────────────╮            │
│  │ New plan: I'll bring tea.│            │
│  ╰──────────────────────────╯            │
└──────────────────────────────────────────┘
```

### 4.2 Group chat, sender grouping

```
┌──────────────────────────────────────────┐
│ ‹   ▢  Dock crew · 5                 ⋯   │
│       4 online · Telegram                │
├──────────────────────────────────────────┤
│  ╭──────────────────────────────────╮    │
│  │ Tereza Nováková                  │    │ name only at group start
│  │ The dock is clear.               │    │ 16/500, 6 below name
│  ╰──────────────────────────────────╯    │ corners: 18 18 18 6
│  ╭──────────────────────────────────╮    │ 2
│  │ Berth 4, gate code 1180.         │    │ corners: 6 18 18 6
│  ╰──────────────────────────────────╯    │
│  ╭──────────────────────────────────╮    │ 2
│  │ Tomáš will bring the dolly.      │    │
│  │                          19:12   │    │ time only at group end
│  ╰──────────────────────────────────╯    │ corners: 6 18 18 18
│                                          │ 12
│          ╭───────────────────────────╮   │
│          │ On my way.                │   │
│          │                 19:14 ✓✓ │   │
│          ╰───────────────────────────╯   │
└──────────────────────────────────────────┘
```

### 4.3 Photo message

```
│  ╭──────────────────────────────╮        │ bubble-in, media bubble
│  │ ┌──────────────────────────┐ │        │ 3 inset, r15
│  │ │                          │ │        │
│  │ │        [ 4:3 photo ]     │ │        │ w ≤ 78 %, h 4:3
│  │ │                          │ │        │
│  │ └──────────────────────────┘ │        │
│  │ The new sign.          19:22 │        │ caption 16/23 + time 11
│  ╰──────────────────────────────╯        │
```

### 4.4 Video message

```
│  ╭──────────────────────────────╮        │
│  │ ┌──────────────────────────┐ │        │ 16:9 poster
│  │ │                          │ │        │
│  │ │          ( ▶ )           │ │        │ 52 circle, scrim 72 %
│  │ │                  0:09    │ │        │ chip 11, r6
│  │ └──────────────────────────┘ │        │
│  │ Sunrise timelapse     19:41✓✓│        │
│  ╰──────────────────────────────╯        │
```

### 4.5 Document message

```
│  ╭────────────────────────────────╮      │
│  │ ┌───┐  Lease-2027.pdf        ↓  │      │ 36 tile, r10, icon 18
│  │ │PDF│  PDF · 2.4 MB            │      │ name 15/500, meta 12
│  │ └───┘                          │      │ 12 pad, 60 min height
│  ╰────────────────────────────────╯      │
```

### 4.6 Composer with a staged photo

```
├──────────────────────────────────────────┤ 1 pt rule
│  ╭───────╮                               │
│  │       │ ╳  IMG_2481.HEIC              │ 56×56, r10, remove 44 hit
│  ╰───────╯    HEIC · 3.1 MB              │ 11 muted
│  ▬▬▬▬▬▬▬▬▬▬▬▬▬▬░░░░░░░░░░  62 %          │ 2 pt, accent
│                                          │ 8
│  ╭────────────────────────────────────╮  │ field r22, raised
│  │ Add a caption…                     │  │ 16/23
│  ╰────────────────────────────────────╯  │
│  ⊕   (1×)                     ( ↑ )      │ 44 targets
└──────────────────────────────────────────┘
```

---

## 5. Component behaviour

### 5.1 Bubble geometry

- List gutter 12 pt. Bubble x positions: incoming `12`, outgoing `W − 12`.
- `maxWidth = min((W − 24) × 0.78, 520)`. At 390 pt wide: 285 pt, ~28
  characters at 16 pt. At 430 pt: 317 pt. Tablets cap at 520.
- Padding: 12 horizontal, 7 top / 8 bottom (optical with 23 pt line height).
- Media bubbles: 3 pt inner padding, image radius 15, footer strip 28 pt tall
  with caption left and time right; no extra bubble padding.
- No avatars inside the message list in 1:1. Group chats show a 24 pt avatar
  only on the **last** bubble of a group, in the 12 pt gutter left of it;
  bubble x shifts to 44 and maxWidth drops by 32.
- Corners: the corner facing into a group is 6, all others 18.
  - incoming: solo `18 18 18 18`, start `18 18 18 6`, middle `6 18 18 6`,
    end `6 18 18 18`
  - outgoing mirrored (`start 18 18 6 18`, `middle 18 6 6 18`,
    `end 18 6 18 18`)
- Elevation: none. Outgoing has the 1 pt inner top highlight from §2.2.

### 5.2 Grouping and meta

A new group starts when any of these is true:
direction or `sender_id` differs; gap > **4 min** (from 5); day changes;
previous message had `reply_to`; previous message was deleted or system.
`showSender = groupStart && chat.kind !== "direct"`, rendered 16/500 at
`bubble-out-ink` (outgoing) or `text` (incoming), 6 pt above the text. Channel
posts keep the name because the author matters.
`showTime = groupEnd`. Time is 11/15 500 tabular, placed bottom-right **inside**
the bubble, 2 pt under the text, 2 pt above the bottom edge; for outgoing it is
followed by ticks. "edited" follows the time as `· edited`, 11 pt, no colour
change. Never render a time row above a bubble.

### 5.3 Reply quote

Inside the bubble, above the text: full-width minus 8, background
`rgba(255,255,255,0.05)` (outgoing `rgba(0,0,0,0.16)`), 2 pt left border
(`accent` incoming / `bubble-out-ink` 40 % outgoing), radius 8, padding 8 h/6 v,
min height 40 + `hitSlop` 4 so the tap target reaches 44. Author 12/500
(`accent` incoming, `bubble-out-ink` outgoing); snippet 1 line 12/16
(`muted` / `bubble-out-muted`). Tapping the quote scrolls to the original with
the highlight from §5.6; if it is not loaded, show a one-line 12 pt `muted`
notice above the composer ("That message isn't loaded here.").
No navigation guess.

### 5.4 Reactions

Row sits **under** the bubble, aligned to the bubble's outer edge, 6 pt below.
Pills: 28 pt tall, padding 6 h, gap 4, radius 999, 1 pt `rule`, bg transparent.
Mine: bg `accent-wash`, border `accent`. Emoji 14, count 11/15 500 `muted`
(`text` when mine). Tap target 44 via `hitSlop` 8 vertical. Show at most 3
pills plus `+N` (opens the actions sheet, "Reactions" section). Long-press a pill
lists reactors in a compact sheet. When reactions are unsupported, render
nothing — the current "Reactions are not available" line moves to chat details.

### 5.5 Delivery ticks

Inside the bubble footer, after the time, 3 pt gap, 13 pt icon, `strokeWidth`
1.8:

| State | Glyph | Colour |
|---|---|---|
| `pending` | clock | `bubble-out-muted` |
| `sent` | single check | `bubble-out-muted` |
| `delivered` | double check | `bubble-out-muted` |
| `read` | double check | `#8FE7DC` (single exception, 7.63 : 1 on bubble-out) |
| `failed` | none; 12 pt `danger` "Not sent" + "Try again" under the bubble | `danger` |

Remove the text labels ("Delivered", "Read") from the bubble; the accessibility
label keeps them (`"You, 19:04, read"`). Failed stays tappable at 44 pt.

### 5.6 Long-press, swipe, selection

- Long-press 350 ms → `tapLight()`; bubble dims to `opacity 0.96`; the actions
  sheet opens from the bubble's edge with the usual items. No context menu
  overlay on the message itself — one surface only.
- Swipe right ≥ 44 pt → reply (unchanged mechanics); the reveal action is a
  single 20 pt reply glyph at `muted`, no "Reply" caption.
- Highlighted message (search jump): `accent-wash` bubble background + 1 pt
  `accent` border, fading out over 3.2 s. Never a full-width highlight bar.
- Tap on text does nothing. URLs are `accent` + underline (incoming) or
  `bubble-out-ink` + underline (outgoing) and open in the browser. Long-press
  selection on text is disabled; copy is in the actions sheet so gestures stay
  unambiguous.

### 5.7 Day separators, system rows, typing

- Day: 11/15 500 `muted`, letterSpacing +0.2, 24 pt above and below, **no
  rules** on either side. Not sticky (inverted list makes it jitter).
- System: centered 11/15 `muted`, 20 pt vertical, max width 280, e.g.
  "Encryption keys changed · 19:40". No flanking lines.
- Typing: three 5 pt dots in a 44 × 32 `bubble-in` pill at the incoming x,
  `muted`, 1 200 ms stagger, static under reduced motion. Appears/disappears
  with a 120 ms fade, no layout animation on the list.
- Header: 52 pt, ground, 1 pt rule below, no shadow. Back 44, avatar 30
  squircle (`raised` bg, initials 12/600 `muted`), title 17/600, meta 11/15
  `muted` ("WhatsApp · work" / "online" with a 6 pt `success` dot). Right side:
  search 44, more 44, 20 pt icons at `muted`, 1.5 stroke.

---

## 6. Media rules

The media path keeps every existing capability: view-once, archive reveal,
download/share, error + retry, web object URLs. Only presentation changes.
All media widths use `min((W − 24) × 0.78, 336)`; media never exceeds its
bubble.

### 6.1 Images (including stickers)

- Single image: width `min(0.78 × (W − 24), 336)`; height
  `clamp(width / ratio, 96, 420)` where `ratio = width / height` from the
  payload; if dimensions are missing use 4:3 (height = width × 0.75).
- At the clamp, use `contentFit="cover"` and centre crop; never letterbox
  inside a bubble (the 3 pt bubble inset already frames it).
- Radius 15, bg `#0A0E12` while loading, `transition={120}`,
  `cachePolicy="memory-disk"` (unchanged).
- Multiple images: the contract carries one `MediaRef` per message, so a batch
  arrives as consecutive messages. When consecutive images from one sender land
  within 4 min, render each in its own bubble but replace the 2 pt group gap
  with 2 pt and use radius 12 on the touching corners (a stack, not a grid); no
  `+N` overlay — nothing is hidden.
- Sticker: no bubble, no inset, max 140 × 140, transparent background.
- Caption: 16/23 `msg`, 8 pt below the image, 0 horizontal extra (bubble
  padding only). Time stays in the footer row.

### 6.2 Video

- Poster comes from `thumbnail_available`; otherwise a `raised` frame with a
  24 pt video glyph and the duration. Default aspect 16:9 when dimensions are
  missing.
- Play control: 52 pt circle, `rgba(5,8,10,0.72)`, 1 pt
  `rgba(255,255,255,0.18)` border, 20 pt play glyph `#E8EDF0`, centred. Tap
  anywhere on the poster opens the viewer.
- Duration chip: bottom-right, 10 inset, 11/15 500 tabular `#E8EDF0`,
  `scrim` 72 %, radius 6, 4 h/1 v padding.
- Playback: `expo-video` is **not** a dependency. Ship poster → full-screen
  viewer with the OS player (documented as "opens in your video app") and a
  44 pt "Open" affordance in the viewer. Do not fake inline playback. If the
  owner accepts a new APK, swap in `expo-video` behind the same poster without
  touching the bubble.
- Muted autoplay in the list is explicitly out of scope.

### 6.3 Audio

Use `expo-audio` (already installed for recording) for the player after the
file is downloaded locally; no waveform scrubbing pre-download.

- Row: 44 pt tall, play/pause 36 pt circle (`accent` bg, `accent-ink` glyph),
  10 pt gap, 2 pt track (`rule`) with played portion `accent`, 34 pt duration
  right-aligned 11/15 500 tabular `bubble-out-muted`/`muted`.
- Tap play → download with the progress ring on the button → play. Pause keeps
  position. Tap the track seeks. First play of a voice note shows a 6 pt
  `accent` dot before the duration until played.
- If playback fails, fall back to the current honest system handoff and hide
  the progress fill; never animate a fake progress bar.
- Transcript toggle stays as a 12/500 `muted` text button under the row,
  inside the bubble, 44 pt target.

### 6.4 Documents

- Card: 1 pt `rule`, radius 14, transparent fill (bubble bg shows through),
  12 h/10 v, min height 60, width full bubble.
- Left: 36 × 36 type tile, radius 10, `accent-wash` bg, 18 pt document glyph
  `accent` — but use `muted` glyph for unknown types.
- Middle: filename 15/21 500 `text`, one line, ellipsis in the middle
  (`Lease-2027….pdf`); meta line 12/16 `muted`: `PDF · 2.4 MB`
  (`formatBytes`, extension uppercased, no "file ·" prefix, no "Video" word
  for a video — videos are posters now).
- Right: 18 pt download glyph `muted`; becomes a 16 pt `accent` progress ring
  while downloading, `danger` retry glyph on failure. Whole card is the touch
  target.
- No file cards for video or audio. Only `document` kind renders this.

### 6.5 Full-screen viewer

- Modal over `scrim`/`#05080A`, status bar translucent.
- Top bar 52 pt: close 44 left, title 15/500 (filename or "Photo"), meta
  11 `muted` (sender · full timestamp). Right: share/download 44.
- Content: `contain` on `#05080A`, pinch and double-tap zoom via
  reanimated + gesture-handler (both installed). Single item per message; no
  pager, no swipe-to-dismiss until zoom is disabled (avoid gesture conflict).
- Footer 44 pt: size · dimensions 11/15 `muted`; view-once note if applicable.
- Images load the full asset (existing `fetchMediaObjectUrl` / `imageSource`);
  the thumbnail stays visible underneath until the full frame fades in
  (140 ms), so there is never a blank screen.

---

## 7. Composer

Single-media composer (`media_ids[0]`). The caption is the message text — no
separate field.

**State machine:** `idle → picked (local preview, uploading) → staged (ready) →
sending → idle`. A staged attachment is never invisible.

- **Staged strip**, above the input, 20 pt side padding, 8 pt top:
  - Photo/video: 56 × 56 thumbnail, radius 10, 1 pt `rule`, `cover`; video
    gets a 20 pt play overlay. Landscape media crops to square.
  - Document/audio: 40 × 40 type tile (as §6.4) instead of a thumbnail.
  - Filename 12/16 500 `text`, one line, ellipsis; meta 11/15 `muted`:
    `HEIC · 3.1 MB` or `3.1 MB · uploading 62 %`.
  - Remove: 24 pt `#0A0E12` circle with a 12 pt `close` glyph at the
    thumbnail's top-right, offset 6/−6; **44 × 44 hitSlop**. Removes the staged
    media and keeps the caption.
  - View-once: 28 pt pill `1×` (12/500) to the right of the filename, tap
    toggles, target 44. Replaces the full-width checkbox row. Only when the
    source allows it.
  - Upload progress: 2 pt track (`rule`) full strip width under the thumbnail,
    fill `accent`, no animation beyond width; percentage text is the only
    numeric noise.
- **Field**: `raised` bg, radius 22, 1 pt `rule`, min height 44, max 132,
  padding 10 h/11 v, 16/23 `text`, placeholder `muted`. Focus → border
  `rule-strong`, no glow. Placeholder in edit mode is normal; when a media is
  staged and the field is empty, placeholder becomes "Add a caption…"
  (`composer.addCaption`).
- **Send**: 44 × 44, radius 14. Enabled: `accent` bg + `accent-ink` arrow-up
  19 pt. Disabled: `raised` bg + 1 pt `rule` + `muted` arrow. Enabled when
  `text.trim() || staged` and not uploading/recording. Pressed: scale 0.98,
  80 ms. Saving an edit uses the check glyph, same geometry.
- **Row budget**: at most three trailing controls. Left: attach 44. Inside
  the field row right: send 44. Schedule and poll move behind the `+` when
  there is a staged attachment; visible icons otherwise are attach (left) and
  schedule (right, before send) only when they are enabled by capabilities.
  Remove the 44 pt audio-record button from the row — recording starts from
  the attach sheet ("Voice note") with the same permission flow. This keeps the
  row at 3 targets and the field at ≥ 60 % width on a 360 pt screen.
- **Attach sheet**: 3 rows, 56 pt each, 20 pt padding: Photo, File, Voice note.
  Each row: 20 pt icon `muted`, label 15/500, chevron none. Cancel is the
  scrim tap. No inline horizontal link row (current `attachMenu`).
- **Reply/edit context**: height 48, 2 pt left border `accent`, 8 pt padding,
  title 12/500 `text`, snippet 12/16 `muted` one line, close 44. Same strip
  geometry as staged files so the composer never jumps more than one row.
- **Recording bar**: 48 pt, 8 pt `danger` dot (pulsing 1.2 s, static under
  reduced motion), 13/21 tabular timer `text`, "Cancel" 44 and "Send" 44
  text buttons; waveform preview not faked.
- **Errors**: 1 line 12/16 `danger` above the field, 8 pt gap; no toast and no
  red border on the whole composer.

---

## 8. What changes, file by file

### 8.1 `apps/mobile/lib/theme.ts`

Rewrite the token block. Keep the export names stable for one pass by adding
**semantic aliases**, then delete the old ones in the same batch if the rename
is mechanical.

| Old | New | Note |
|---|---|---|
| `paper` | `ground` | Except 6 foreground uses (`button.tsx` solid/signal, `chat-row` unread text, nav) → `accent-ink` |
| `paperRaised` | `raised` | |
| `paperSunk` | `surface` | Chat rows stop painting their own bg |
| `ink` | `text` | |
| `moss` | `muted` | 37 files |
| `rule` | `rule` | same role, new value |
| `ruleStrong` | `rule-strong` | |
| `edge` | `rule-strong` | Fold; delete |
| `signal` | `accent` | 22 files |
| `wash` | `accent-wash` | Also used as pressed bg → `raised` where it was a press state |
| `danger` | `danger` | value change only |
| `spine*` | — | Delete all four (unused in chat) |

Add: `bubbleIn`, `bubbleOut`, `bubbleOutInk`, `bubbleOutMuted`, `success`,
`scrim`, `accentInk`.
Update `type.message` 17 → 16, add `type.msgLine = 23`; `radius` becomes
`tail 6, chip 10, control 12, avatar 14, bubble 18, field 22, pill 999`;
`space` gets `2` and `6`; `layout.screenPadding` 20 → 12 for the chat screen
(keep 20 for settings), `touch: 44` unchanged.

### 8.2 `apps/mobile/components/ui/app-text.tsx`

Add `msg` (16/23, 400) and `msgStrong` (16/23, 500); change `reading` to
16/23 (was 17/27) and keep the name for compatibility; set `micro` line height
to 15 and weight 500; `meta` stays 12/16. Add `tabular` prop that sets
`fontVariant: ["tabular-nums"]` instead of ad-hoc overrides in three files.

### 8.3 `apps/mobile/lib/conversation.ts`

- `GROUP_WINDOW_MS` 5 min → 4 min.
- Emit `groupPosition: "solo" | "start" | "middle" | "end"` and
  `showSender: boolean`, `showTime: boolean` instead of only `showMeta`
  (keep `showMeta` derived as `groupPosition === "start"` until callers are
  updated).
- Break groups on `reply_to`, `deleted`, and system messages.
- Export `bubbleRadii(direction, groupPosition)` returning the four corner
  radii (§5.1) so geometry is testable without React.
- Unit tests: 4 min boundary, day change, reply break, mixed senders.

### 8.4 `apps/mobile/components/message-row.tsx`

Replace the row/plane model with a bubble:

- Root `View`: `flexDirection: "row"`, `justifyContent: outgoing ? "flex-end" :
  "flex-start"`, `paddingHorizontal: 12`, margin top 2 or 12 per group.
- The Pressable wraps only the bubble, not the full width; `maxWidth` from
  §5.1; `alignSelf` per direction; the swipeable container stays but its bg
  becomes `ground` and the reveal action loses its "Reply" caption.
- Move the meta block into a footer row **inside** the bubble; delete the
  wrapped name/time/delivery header. Render `showSender` only when true, at
  16/500; render `showTime` only when true, 11/15 with ticks.
- Reply quote: restyle to §5.3 (translucent fill, 8 radius, 2 pt accent rule).
- Reactions: pills per §5.4, rendered outside the bubble.
- Deleted/hidden bubble: `bubble-in` + dashed 1 pt `rule`, 15/21 `muted`
  "Message deleted", "Reveal archived copy" as a 12/500 `accent` text button
  with a 44 pt target. Remove the "archived copy" accent label from meta.
- "Sending attachment…" becomes 15/21 `muted` inside the bubble and only for
  optimistic media without a local preview.
- Highlight: `accent-wash` bg + 1 pt `accent` border; delete
  `borderLeftWidth: 2`.
- Delete styles: `row` background/border, `plane`, `outgoing` (border rail),
  `hiddenPlane`, `groupStart` (margin computed), `meta`, `delivery`,
  `replyQuote` (replaced), `reaction` radius 2, `systemRule`.
- Keep: swipe, appear animation (200 ms, reduced-motion guard), poll card
  placement, thread link (restyle to 12/500 `accent`, 44 target), failed
  retry, a11y labels (add "You" and delivery state).

### 8.5 `apps/mobile/components/media-view.tsx`

- Replace `const width = Math.min(screenWidth - 48, 288)` with the §6.1
  formula and clamp; radius 15, inset 3.
- Route video to the poster path: widen the `thumbSource` condition from
  `image | sticker` to `thumbnail_available && (image | video | sticker)` and
  draw the 52 pt play button + 11 pt duration chip over the poster; keep
  `openFile` as the OS handoff from the viewer.
- Keep the file card for documents only; restyle per §6.4; change
  `formatBytes` line to `EXT · 2.4 MB` (uppercase extension) and drop the
  `label · ` prefix.
- Replace the 30 pt waveform card with the 44 pt audio row (§6.3); keep the
  transcript and the honest fallback.
- Viewer: 52 pt top bar, 44 targets, `#05080A`, title/meta typography,
  140 ms full-image fade over the thumbnail, 1 pt rules removed in favour of
  spacing. Keep `Modal`, view-once gating, `onViewed`, archive reveal.
- Delete `styles.once` left border (use `raised` card, radius 14), `file`
  radius 2, `playBadge` 28, `modalBar` bare layout.

### 8.6 `apps/mobile/components/composer.tsx`

- Implement the staged strip (§7): thumbnail via `expo-image` from the local
  asset URI (`asset.uri`) the moment a file is picked; keep `uploadAsset` in
  the background and disable send until staged.
- Replace the text-only `staged` row and the `viewOnce` checkbox row with the
  strip + `1×` pill.
- Field: radius 22, `raised`, 1 pt `rule`, focus `rule-strong`, height 44–132.
- Send: 44 × 44, radius 14, `accent`/`accent-ink` when enabled; delete the
  square (`radius: 2`) and the `colors.ink` fill.
- Replace the inline `attachMenu` link row with the 3-row attach sheet; add
  "Voice note" there and remove the record button from the input row.
- Reply/edit context: accent left rule, 48 pt, remove the 2 pt brass
  `signal` colour.
- Upload bar: 2 pt, `accent` on `rule`, percentage 11/15 `muted`; never a
  full-width block that shifts the composer.
- Keep scheduling, error handling, i18n, the 8 000-char limit and the draft
  hooks untouched. New i18n keys: `composer.addCaption`, `composer.remove`,
  `composer.viewOnceChip`, `media.play`, `media.openInApp`.

### 8.7 `apps/mobile/components/chat-row.tsx`

- Row: bg `ground` (delete per-row `paperSunk`); height 68; padding 16;
  pressed → `surface`; separator 1 pt `rule` inset left 72 (avatar 44 + 12 +
  16). Rows currently double as cards — that ends.
- Avatar: 44 squircle radius 14, `raised`, initials 13/600 `muted`; source tag
  16 × 16 radius 8, border 1.5 `ground`, bg `#0A0E12`, text 8/600 `text`
  (16.4 : 1 on the tag). Keep the two-letter tags — they are the cheapest
  network identity and they are ppipac-specific.
- Title 16/21 500 (`600` unread), time 11/15 `muted` tabular; preview 13/18
  `muted` (draft preview `accent`); unread pill: min 20, height 20, radius 999,
  `accent` bg, `accent-ink` 11/600, padding 6. No brass stars: pin/star/clock
  icons 12 pt `muted` (`accent` only for snooze-until-time text).
- Labels (up to 2) 11/500 `muted`, no accent.

### 8.8 `apps/mobile/app/(app)/chat/[id].tsx`

- Header 52 pt per §5.7; there is no top rule today, so nothing to remove. Add
  an explicit 1 pt `rule` under the bar (replacing the standalone `<Rule />`
  and its default margin) and delete the `Rule` import if it becomes unused.
- List: `contentContainerStyle={{ paddingTop: 8, paddingBottom: 4 }}`; no
  horizontal padding on the list (rows own 12).
- `DaySeparator`: delete the two flanking rules and the 20 pt padding; 11/15
  500 `muted`, 24 pt vertical.
- `localBanner`: delete the full-bleed banner; show a one-time 11 pt
  `muted` line under the header for local rooms and move the full explanation
  to `DetailsSheet`.
- `MessageSkeleton`: 3 bubble shapes (in/out/in) 60/40 % width, radius 18,
  `raised`, no thin second line.
- `footer`: "Beginning of the conversation" 11 pt `muted`, no rules.
- `renderItem`: pass `groupPosition`, `showSender = item.showSender &&
  chat?.kind !== "direct"`, `showTime = item.showTime`. Delete the
  `threadCount`-only styling assumptions if the bubble width changes.
- Errors/notices: 12 pt, full-width row with `surface` bg, radius 12, 12 pt
  gutter — not edge-to-edge.
- Remove the `colors.edge` import usage; keep behavior, retries, search,
  scheduled notice, thread/poll sheets.

### 8.9 Supporting files (only what the palette/geometry breaks)

- `components/ui/button.tsx`: `solid` bg `accent`, glyph/text `accent-ink`;
  `signal` variant → teal, radius 12, min height 44; outline border
  `rule-strong`.
- `components/ui/sheet.tsx`: bg `surface`, top radius 20, grabber 32 × 4
  `rule-strong`, title 20/26.
- `components/ui/notice.tsx`: bg `raised`, 1 pt `rule`, radius 12, text 12/16;
  danger text `danger`, no red fill.
- `components/ui/empty-state.tsx`: title 20/26 600, body 15/21 `muted`, 32 pt
  padding, no rules.
- `components/poll-card.tsx`: options 44 pt, radius 12, `raised`; selected
  border `accent` + `accent-wash`; bar fill `accent` at 72 % opacity.
- `components/voice-note.tsx`: either becomes the §6.3 row (preferred) or is
  reduced to a type tile + duration; no 2 pt boxes.
- `components/ui/icons.tsx`: default colour `muted`, `strokeWidth` 1.5 for
  16–20 pt icons; add no new glyphs except an optional `pause`.
- `components/thread-sheet.tsx`, `details-sheet.tsx`,
  `message-actions-sheet.tsx`, `schedule-sheet.tsx`: inherit tokens; replace
  any `colors.paper` foreground with `accent-ink`, any 2 pt radius with 12,
  any brass with `accent`. No layout redesign in this batch.

### 8.10 Delete

- The entire green/cream/brass palette, including `spine*`.
- Full-width row backgrounds and the 2 pt left border (message + composer
  context).
- The per-message sender/time/delivery header block.
- Video and audio file cards ("file · Video · 418 KB · 0:09").
- The square 2 pt radii, 28 pt play badge, dashed media fallback box.
- The inline attach link row and the composer view-once checkbox row.
- The chat screen's full-bleed local banner and day-separator rules.
- `Rule` imports that become unused; `colors.edge`; `fonts.display` inside
  chat surfaces.

Migration order: tokens → `app-text` → `conversation.ts` → `message-row` →
`media-view` → `composer` → header/list → periphery. Screenshot after each
step at 360 × 800, 1× and with font scale 1.3.

---

## 9. Self-critique

**1. It can read as "every dark dev tool".** Slate + teal + 1 pt rules is the
Linear/Slack night dialect; at a glance it risks looking like a dashboard, not a
messenger, and losing the ppipac character the green at least had. Mitigation:
make the teal family the one brand constant — `#0F443E` for the outgoing
bubble, `#2FC9BA` for action/read, same hue, no second chromatic hue anywhere —
and let the distinctive parts be structural: no-rules day separators,
timestamps inside the bubble, the two-letter network tag. Brand recall then
comes from a repeatable hue plus rhythm, not from a coloured ground.

**2. Contrast budget on cheap panels and in sunlight.** Surface steps are
1.08–1.30 : 1 and rules are 1.48 : 1; on a 350-nit LCD in daylight, incoming
bubbles can merge with the ground and hairlines can disappear, and the
outgoing/incoming difference is only 1.33 : 1 (alignment is the real cue).
Mitigation: floor every adjacent surface pair at 1.18 : 1, keep text ≥ 4.9 : 1
(`bubble-out-muted` is 5.55, which is why it exists), add a "High contrast"
preference that raises `rule` to `#4A5765`, `bubble-in` to `#242F3B` and text to
`#F2F6F8`, and verify on the emulator at 350 nits rather than a desktop monitor.
If testing shows bubbles still merge, the fallback is a 1 pt `rgba(255,255,255,0.06)`
border on incoming bubbles only — one token, one line.

---

## 10. Why this beats the current design

The current screen spends its colour budget on a green ground, its structure on
a left border that says "outgoing" in the least legible way possible, and its
attention on repeating the sender's name and a time on every single row. This
design removes all three: a near-neutral slate ground lets the only two
surfaces that matter — your bubble and theirs — carry the hierarchy, with
left/right alignment and a single hue step doing instantly what a border rail
did slowly. One teal accent is reserved for the four things a thumb cares about
(press, new, read, link), so colour becomes information instead of atmosphere.
The measured rhythm (2 pt inside a group, 12 between, 24 around a day) plus
16/23 text at 78 % width gives more messages per screen than the current 17/27
full-width rows while reading calmer, and photos, video posters, a real audio
row and precise file cards replace the "file · Video · 418 KB" dead end. The
composer finally shows what you attached — a 56 pt thumbnail with a 44 pt
remove target and a 2 pt progress line — so the most anxious moment in a
messenger (did it attach?) is answered before send, not after.
