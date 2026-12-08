#Co-created by ai DeepSeek V4.1 Flash 1017

# Warm charcoal + amber — mobile message surface

Status: proposal. Replaces the racing-green ground and ledger-style message rows in
`apps/mobile`. Dark theme only. Scope: chat list row, conversation screen, message
row, media rendering, composer. No code changes are made here; every instruction
names the file and the concrete change.

---

## 1. Design principles

- **The conversation is the object, not the container.** Bubbles are the only
  strong shape on screen. Headers, separators and composer recede to hairlines and
  value shifts; nothing frames the chat.
- **Warmth without decoration.** The ground is a brown-black neutral (`#141210`),
  not green and not blue-black. Warmth comes from hue and soft 18–20 pt corners,
  never from texture, gradients or drop shadows.
- **One accent, three jobs.** Amber means *send*, *unread* and *read*. Everything
  else — links, ticks in flight, reply rails — borrows amber at lower strength.
  Errors are coral, success is an 8 pt dot, never a surface.
- **Group by rhythm, not repetition.** Name once per group, time once per group,
  ticks once per outgoing group. Continuation bubbles tighten to 2 pt and lose
  their outer corner so the eye reads a paragraph, not a table.
- **Media gets the width; chrome gets the edges.** A photo may take 84% of the
  content column. Buttons stay at 44 pt targets and 11–13 pt labels, so the
  picture is the loudest thing in the row.

---

## 2. Tokens

All values are sRGB. Contrast ratios are measured against `ground` unless the row
says otherwise. `AA` = 4.5:1 for normal text, `AA-large` = 3:1.

| Token | Hex | Role | Contrast / notes |
| --- | --- | --- | --- |
| `ground` | `#141210` | app + conversation background | 15.8:1 with `text`; warm R>G>B, zero green cast |
| `surface` | `#221E19` | header, composer bar, day pill, pressed list row | 1.13:1 vs ground — a value step, not a card |
| `raised` | `#2D2822` | sheets, input pill, reaction chips, staged attachment | 1.28:1 vs ground; 12.4:1 with `text` |
| `bubble-in` | `#26211B` | incoming bubble | 1.17:1 vs ground; 13.5:1 with `text`; 1 pt `bubble-edge` outline |
| `bubble-out` | `#4B3A26` | outgoing bubble (desaturated clay-amber) | 1.72:1 vs ground; 9.2:1 with `text`; 1.47:1 vs `bubble-in`, so direction reads without alignment |
| `text` | `#F4EBDE` | message body, titles | 15.8:1 on ground; 9.2:1 on `bubble-out` |
| `muted` | `#A89B8A` | timestamps, metadata, placeholders | 6.9:1 on ground; 6.1:1 on surface; 5.9:1 on `bubble-in`; **4.0:1 on `bubble-out` — do not use there** |
| `muted-on-out` | `#D2C0A6` | time/ticks inside outgoing bubble | 6.1:1 on `bubble-out`; replaces `muted` there |
| `rule` | `#F4EBDE14` (8% cream) | hairlines, chip borders, separators | composites to `#262320` on ground; 1.2:1 — structural, never text |
| `rule-strong` | `#3B342C` | focused input, selected chip | opaque, 1.55:1 vs ground |
| `bubble-edge` | `#3A332B` | 1 pt outline around incoming bubbles | 1.28:1 vs `bubble-in`; a separator `rule` would vanish into the bubble fill |
| `accent` | `#E5A85D` | send, unread, read ticks, links, reply rail | 9.0:1 on ground; 7.1:1 on `raised`; 5.2:1 on `bubble-out` (AA at 11 pt semibold) |
| `accent-wash` | `#473A2A` | selected reaction chip, pressed accent button | `accent` at 14% over `raised`; use only behind accent text |
| `danger` | `#E58C79` | failed send, destructive copy | 7.4:1 on ground; never place on `bubble-out` (4.3:1) |
| `success` | `#9DC2A4` | connected dot, sync complete | 9.5:1 on ground; rendered as an 8 pt dot or 12 pt icon only, never as a label or fill |
| `boundary` | `#70655A` | inactive control outlines, input border | 3.3:1 — non-text only |
| `scrim` | `rgba(10,8,6,0.62)` | action sheet, full-screen backdrop | behind `raised` sheets |
| `media-scrim` | `rgba(20,18,16,0.62)` | play button / duration chip over posters | keeps `text` ≥ 8:1 on any photo |
| `highlight` | `#2D2419` | 3.2 s search-jump flash | bubble fill, 1.25 s ease out; no left border |

Direction is encoded twice: alignment and `bubble-out` value. Colour is never the
only signal.

Increase-contrast variant, applied only when the OS setting is on: `bubble-in`
`#2A241E` (1.22:1 vs ground), `bubble-edge` `#4A4136` (1.5:1 vs the fill).

Legacy names that must not survive the migration: `paper`, `paperSunk`,
`paperRaised` (green), `moss`, `edge` (green-grey), `signal` as a different hex,
`wash`, and all `spine*` tokens.

---

## 3. Type, spacing, radius

### Type scale

The brand pair stays: **Bricolage Grotesque** for display, **Instrument Sans** for
everything else. Display is now reserved for sheet titles and empty states — a
chat does not need a display face.

| Role | Family | Size | Weight | Line height | Tracking | Colour |
| --- | --- | --- | --- | --- | --- | --- |
| Screen title | Instrument Sans | 17 | 600 | 22 | −0.1 | `text` |
| Header meta | Instrument Sans | 11.5 | 400 | 15 | 0 | `muted` |
| Sender (group start) | Instrument Sans | 13 | 600 | 17 | 0 | `text` at 88% |
| Message body | Instrument Sans | 16 | 400 | 23 (1.44) | 0 | `text` |
| Message body, outgoing | Instrument Sans | 16 | 400 | 23 | 0 | `text` |
| Reply author | Instrument Sans | 11.5 | 600 | 15 | 0 | `text` |
| Reply snippet | Instrument Sans | 12.5 | 400 | 17 | 0 | `muted` |
| Timestamp / ticks | Instrument Sans | 10.5 | 500 | 14 | 0, `tabular-nums` | `muted` or `muted-on-out` |
| Day separator | Instrument Sans | 11.5 | 600 | 15 | 0.3 | `muted` |
| List title | Instrument Sans | 16 | 500 (600 unread) | 21 | −0.1 | `text` |
| List preview | Instrument Sans | 14 | 400 | 19 | 0 | `muted` |
| List time | Instrument Sans | 11 | 500 | 15 | 0, tabular | `muted` |
| Button | Instrument Sans | 15 | 600 | 20 | 0.1 | per variant |
| Composer input | Instrument Sans | 16 | 400 | 22 | 0 | `text` |
| Chip / label | Instrument Sans | 11 | 500 | 15 | 0.2 | `muted` |
| Sheet title | Bricolage Grotesque | 22 | 600 | 27 | −0.3 | `text` |
| Empty-state title | Bricolage Grotesque | 20 | 600 | 26 | −0.2 | `text` |

Rules: body copy never goes below 10.5 pt; 8.5–10 pt is reserved for source tags
and avatar initials. No ALL CAPS except 9 pt source tags; no italic in the message
column. All sizes respect the OS font scale up to 130%, then clamp line height at
1.35× to protect bubble geometry.

### Spacing

Base unit 2 pt. Named steps: `2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40`.

| Use | Value |
| --- | --- |
| Screen gutter | 16 |
| Bubble inner padding (text) | 12 left/right, 9 top, 6 bottom |
| Gap: bubbles in same group | 2 |
| Gap: message groups | 12 |
| Gap: around day separator | 20 above / 16 below |
| Gap: bubble → reaction row | 6 |
| Gap: bubble → failed row | 4 |
| Header height | 56 |
| Composer top/bottom padding | 8 / 8 + safe area |
| Composer input min height | 44 |
| Composer input max height | 120 (≈5 lines) |
| List row height | 76 |
| Media caption padding | 10 horizontal, 8 vertical |

### Radius

| Token | Value | Use |
| --- | --- | --- |
| `bubble` | 20 | ungrouped text bubble; outer shell of a bubble with caption |
| `bubbleTight` | 6 | joined corner inside a group |
| `media` | 18 | image/video container, file card |
| `mediaInner` | 15 | image inside a 3 pt bubble inset |
| `card` | 14 | staged attachment, attach-menu tile, reply banner |
| `control` | 12 | buttons, search field |
| `pill` | 999 | chips, unread badge, avatars |
| `sheet` | 24 (top only) | action sheet, details sheet |

No shadows. Sheets sit on `scrim`; bubbles sit on a value step. Hairlines only
where a boundary must be named (incoming bubble edge, composer top, list
separator).

### Motion

Press: scale 0.97, 120 ms ease-out. Layout/grouping: 160 ms. Tick colour: 200 ms.
Sheet: 220 ms in, 180 ms out. Respect reduced motion by removing scale and slide,
keeping opacity.

---

## 4. Wireframes

`▓` = photo/poster, `▶` = play, `✓✓` = read tick, `(M)` = avatar initials.
Widths are illustrative at a 390 pt viewport. The media fragments show one
right-aligned outgoing bubble; incoming media mirrors them at the left gutter.

### 1:1 chat

```
┌────────────────────────────────────────────────┐
│ ‹   Mira                              ⌕    ⋯  │
│     WhatsApp · Personal                        │
├────────────────────────────────────────────────┤
│                                                │
│                    Today                       │
│                                                │
│  ┌──────────────────────────────┐              │
│  │ The deploy finished at 09:12.│              │
│  │ All green.                   │              │
│  └──────────────────────────────┘              │
│  ┌───────────────────────────┐                 │
│  │ Perfect. I'll tell the     │                 │
│  │ team.                      │                 │
│  │                  09:13     │                 │
│  └───────────────────────────┘                 │
│                                                │
│              ┌─────────────────────────────┐   │
│              │ Send me the dashboard link  │   │
│              │ when you're back.           │   │
│              │                  09:14  ✓✓   │   │
│              └─────────────────────────────┘   │
│                                                │
│  ┌──────────────────────────────┐              │
│  │ Here it is.                  │              │
│  │                      09:15   │              │
│  └──────────────────────────────┘              │
│                                                │
├────────────────────────────────────────────────┤
│  (+)   Write a message…                  (↑)   │
└────────────────────────────────────────────────┘
```

### Group chat with sender grouping

```
┌────────────────────────────────────────────────┐
│ ‹   Design crew                       ⌕    ⋯  │
│     Telegram · Design                          │
├────────────────────────────────────────────────┤
│                                                │
│                    Today                       │
│                                                │
│  (M)  Mira                                     │
│       ┌───────────────────────────┐            │
│       │ The new ground is warmer, │            │
│       │ right? No green left.     │            │
│       └───────────────────────────┘            │
│       ┌─────────────────────────┐              │
│       │ Bubbles feel human.     │              │
│       │                 09:02   │              │
│       └─────────────────────────┘              │
│                                                │
│              ┌─────────────────────────────┐   │
│              │ Agreed. Ship it.            │   │
│              │                  09:05  ✓✓   │   │
│              └─────────────────────────────┘   │
│                                                │
│  (T)  Tom                                      │
│       ┌─────────────────────────┐              │
│       │ One thing: check        │              │
│       │ contrast in sunlight.   │              │
│       │                 09:07   │              │
│       └─────────────────────────┘              │
│                                                │
├────────────────────────────────────────────────┤
│  (+)   Write a message…                  (↑)   │
└────────────────────────────────────────────────┘
```

### Photo message

```
│            ┌────────────────────────────────┐  │
│            │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │  │
│            │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │  │
│            │ ▓▓▓▓▓▓▓▓▓  photo, cover  ▓▓▓▓▓ │  │
│            │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │  │
│            │ Rooftop, 07:40      07:41 ✓✓   │  │
│            └────────────────────────────────┘  │
│                     (❤ 2)   (😂 1)             │
```

### Video message

```
│            ┌────────────────────────────────┐  │
│            │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │  │
│            │ ▓▓▓▓▓▓▓▓▓▓  ( ▶ )  ▓▓▓▓▓▓▓▓▓▓ │  │
│            │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │  │
│            │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │  │
│            │  0:42                      🔇  │  │
│            │ Crossing the bridge  07:45 ✓✓  │  │
│            └────────────────────────────────┘  │
```

### Document message

```
│            ┌──────────────────────────────┐    │
│            │ ┌──────┐  Proposal-v3.pdf     │    │
│            │ │ PDF  │  PDF · 2.4 MB  ( ↓ )│    │
│            │ └──────┘                     │    │
│            │                   07:47 ✓✓   │    │
│            └──────────────────────────────┘    │
```

### Composer with a staged photo

```
├────────────────────────────────────────────────┤
│ ┌────────────────────────────────────────────┐ │
│ │ ┌────────┐  IMG_2043.jpg              (×) │ │
│ │ │  ▓▓▓▓  │  1.8 MB · ready                 │ │
│ │ │  ▓▓▓▓  │  ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬     │ │
│ │ └────────┘                                │ │
│ └────────────────────────────────────────────┘ │
│  [ ] View once                                 │
│  (+)   Add a caption…                    (↑)   │
├────────────────────────────────────────────────┤
```

After typing, the pill reads `Rooftop at seven.` and `(↑)` is solid `accent`.
Removing the thumbnail returns the pill placeholder to `Write a message…` and the
send button to its disabled state.

---

## 5. Component behaviour

### Bubble geometry

- Text bubble max width: `min(0.76 × (viewport − 32), 540)`; at 390 pt that is
  272 pt.
- Media bubble max width: `min(0.84 × (viewport − 32), 340)`; at 390 pt that is
  300 pt.
- File bubble max width: `min(0.80 × (viewport − 32), 320)`.
- Minimum width 56 pt; single short messages do not stretch or centre.
- Corner shaping, by group position on the sender's side:

| Position | Corners (top-left, top-right, bottom-right, bottom-left) |
| --- | --- |
| Single | 20, 20, 20, 20 |
| First | 20, 20, 6, 20 (incoming) / 20, 20, 20, 6 (outgoing) |
| Middle | 20, 6, 6, 20 (incoming) / 6, 20, 20, 6 (outgoing) |
| Last | 6, 20, 20, 20 (incoming) / 20, 6, 20, 20 (outgoing) |

  Set the four `border…Radius` props explicitly; keep the *outer* edge round and
  the *joined* edge at 6.
- Incoming bubbles get a 1 pt `bubble-edge` outline; outgoing bubbles get none.
  This is enough seam in sunlight without a border on both sides. Do **not** use
  `rule` here: it composites to almost exactly the bubble fill.
- Pressed state: `opacity 0.94` + scale 0.99, 90 ms.

### Grouping

- Group = same `sender_id`, same `direction`, same calendar day, and
  `Δt ≤ 180 s` (change `GROUP_WINDOW_MS` from 5 min to 3 min).
- **Sender name:** only at group start, incoming only, and only when `chat.kind`
  is `"group"` or `"unknown"`. `"direct"` chats and all outgoing messages never
  show a name. 13 pt semibold, `text` at 88%, 4 pt above the bubble.
- **Avatar:** 26 pt circle, group start only, incoming only, 8 pt gutter. The
  bubble column starts at x = 50 (16 screen + 26 avatar + 8 gap). Continuation
  bubbles align at the same x. Avatars are initials on `raised`, 10 pt semibold
  `muted`; no photos in the bubble column.
- **Time:** once per group, inside the last bubble's footer, right-aligned.
  10.5 pt tabular. Never repeat it on every bubble; never show it outside a bubble.
- **Ticks:** on the last outgoing bubble only, immediately after the time, 3 pt gap.
- **Direction change** always breaks the group and adds 12 pt.
- Messages older than a day break automatically via the day separator.
- Consecutive media without captions may still group; the 2 pt gap is the only
  separation, and each image keeps 18 pt radius (no corner tightening on media).

### Reply quote

- Rendered inside the bubble, above the text, full inner width.
- 2.5 pt `accent` rail at 70% opacity, radius 2; fill `rgba(244,235,222,0.06)`;
  radius 10; padding 6 vertical, 8 horizontal.
- Author 11.5 pt semibold `text` ("Mira" / "You"); snippet 12.5 pt `muted`,
  2 lines max with ellipsis.
- Tap the quote → scroll to the original (`scrollToIndex`, `viewPosition 0.4`)
  and flash the original bubble with `highlight` for 3.2 s.
- If the original is outside the loaded window: snippet becomes "Earlier message"
  and the tap opens a context fetch; no dead tap.
- In the composer: a 40 pt banner above the input, same rail, "Replying to Mira"
  11.5 semibold + one-line snippet 12.5 `muted`, X button 44 pt.

### Reactions

- Chips sit 6 pt below the bubble, left-aligned to the bubble edge (outgoing
  right-aligned).
- Chip: height 26 pt, radius 999, background `raised`, 1 pt `rule`, padding 0 8,
  emoji 13 pt, count 11 pt `muted`, gap 3.
- Mine: background `accent-wash`, border `accent`, count `accent`.
- Tap toggles. Visual height is 26 pt but `hitSlop` brings the target to 44 pt.
- Show at most 3 chips, then a `+N` chip opens the reaction sheet.
- Long-press opens the action sheet with a 6-emoji quick row at the top
  (❤️ 😂 👍 😮 😢 🙏) above Reply / Copy text / Save message / Delete.
- No inline sentence about unavailable reactions; if the source has no reaction
  capability, hide the quick row and leave the chip row read-only.

### Delivery ticks

States render at 12 pt, 1.6 pt stroke, in the footer after the timestamp:

| Status | Glyph | Colour | Copy |
| --- | --- | --- | --- |
| `pending` | clock | `muted-on-out` / `muted` | none |
| `sent` | single check | `muted-on-out` | none |
| `delivered` | double check | `muted-on-out` | none |
| `read` | double check | `accent` | none |
| `failed` | none | — | "Not sent" + "Retry" row below bubble |

- Failed row: 4 pt below the bubble, `danger` dot 6 pt, "Not sent" 11.5 pt
  `danger`, "Retry" 11.5 pt semibold `danger` with 44 pt hit target.
- Read ticks fade from `muted-on-out` to `accent` over 200 ms when the receipt
  arrives; when reduced motion is on, switch instantly.
- Never show the words "Delivered" or "Read" in the message list. Screen readers
  get the word through `accessibilityLabel`.

### Long-press and swipe

- Long-press delay 350 ms, on the bubble surface only (not the row gutter).
- Haptic `tapLight` at recognition; bubble scales to 0.97 for 120 ms.
- Opens the existing action sheet at the medium detent: background `raised`,
  top radius 24, scrim `scrim`, 220 ms slide. Sheet actions keep their current
  order; restyle to 44 pt rows, 16 pt body, icon 20 pt `muted`, destructive row
  `danger`.
- Swipe right 44 pt to reply: `accent` reply glyph 20 pt and "Reply" 10.5 pt
  revealed on `ground`; haptic at threshold; bubble returns in 120 ms.
- Double-tap a bubble is **not** a like. It does nothing; reactions are explicit.

### Header and day separators

- Header 56 pt: back 44, title block, search 44, more 44. Title 17/22 semibold.
  Meta 11.5 `muted`: source · account, then `· online` or typing dots.
- One 1 pt `rule` under the header, full bleed; no shadow.
- Day separator: centred pill, background `surface`, radius 999, padding 4/10,
  11.5 semibold `muted`, sentence case ("Today", "Yesterday", "3 Dec"). No
  flanking rules.
- Search-jump highlight: bubble fill `highlight`, no border, 3.2 s then 1.25 s
  fade. Never a left bar.

---

## 6. Media rules

### Images

- Bubble width as above; height = `width / aspect`, clamped 140–380 pt.
  If metadata is missing, assume 4:3 and reserve the height before load.
- `contentFit: cover` in the bubble with a centre focal crop. Extreme aspect
  ratios (<0.6 or >2.2) clamp to 4:5 / 2:1 in the list; the viewer always shows
  the full frame.
- Image touches the bubble with a 3 pt inset; outer radius 18, inner radius 15.
  No border, no caption strip behind the image.
- Caption, when present, is a normal text block in the same bubble, 4 pt below
  the image, 12/10 padding. Caption + image share one bubble, one time, one tick.
- Loading: `bubble-in` fill with a 2 pt `rule` shimmer; never a spinner over a
  photo. Error: same-size block, `image` icon 20 `muted`, "Photo unavailable",
  "Retry" 11.5.
- Tap → full-screen viewer. Long-press → viewer with the action sheet available.

### Video

- Always render a poster. If `thumbnail_available`, use the thumbnail; otherwise
  a neutral `bubble-in` tile with a 20 pt `video` icon — never a bare file card.
- 48 pt play button, centred, background `media-scrim`, 1 pt `rgba(244,235,222,0.2)`,
  `text` triangle 18 pt.
- Duration chip bottom-left: 11 pt tabular `text` on `media-scrim`, radius 6,
  padding 2/6, 8 pt inset.
- Muted badge top-right, 12 pt `muted-on-out` on `media-scrim`; only when known.
- Tap → full-screen player with native controls; if the build has no decoder,
  hand the file to the system player and keep the poster in the list. Never show
  an inline fake scrubber.
- Caption and footer as for images.

### Audio / voice notes

- Player card inside the bubble: max 280 pt wide, min height 64.
- 34 pt play/pause circle `accent`, icon `ground`; 28 waveform bars, 2 pt wide,
  2 pt gap, height 4–26 from `media.waveform` (fallback: deterministic hash).
  Played bars `accent`, unplayed `boundary`; no rounded caps.
- Duration 11 pt tabular right; progress is the bar fill, not a second line.
- 1× speed label 11 pt `muted` on the right, tap cycles 1× → 1.5× → 2×; 44 pt
  hit area even though the label is 11 pt.
- Transcript toggle 11.5 pt `accent` with a 44 pt row; transcript body 14/21
  `text` on `raised`, radius 10, 8 pt padding. If playback is unavailable, the
  card keeps the play button but opens the system audio app and adds "Opens in
  your audio app" at 10.5 pt `muted`; no fake progress.

### Documents

- File card is a bubble: `media` radius 18, background `bubble-in` (outgoing:
  `bubble-out`), padding 10/12, max 320 pt, min height 60.
- Left tile 36×36, radius 10, background `rgba(229,168,93,0.14)`, extension text
  9 pt semibold `accent` ("PDF", "DOC", "ZIP").
- Filename 14 pt medium `text`, 2 lines max; meta 11 pt `muted` ("PDF · 2.4 MB").
- Trailing 32 pt download circle: icon 16 `muted`; while downloading, an
  `accent` 2 pt ring and the meta becomes "Downloading 42%".
- Tap opens the share/open sheet. No in-app preview for documents.

### Full-screen viewer

- Background `#0E0C0B`; no card, no border. Status bar hidden.
- Top bar 52 pt + safe area: close 44 (left), title 14 medium, meta 11 `muted`
  (sender · full timestamp), counter "3 / 7" 11 tabular right.
- Image: `contain`, pinch/double-tap zoom, pan when zoomed. Swipe down to dismiss
  with scrim fade and a 0.94 scale on the photo.
- Video: native controls, tap to toggle chrome, auto-hide after 3 s.
- Bottom bar 64 pt: Share, Save, Reply, each 44 pt target, icon 20 + label 10.5.
  File name and size 11 `muted` above the actions.
- On dismiss, return focus to the originating bubble.

---

## 7. Composer

### Structure

```
root: surface, top 1 pt rule, padding 8 12 (bottom + safe area)
├─ reply/edit banner (optional), 40 pt
├─ staged attachment card (optional), 72 pt
├─ view-once chip (only with attachment), 28 pt
└─ input row: attach 40 · pill flex · send 36
```

### Input pill

- Background `raised`, radius 22, min height 44, max height 120, padding 10/14,
  gap 6.
- Text 16/22 `text`; placeholder `muted`; caret `accent`; selection `accent` at
  30%.
- With empty text and voice enabled: a 20 pt mic `muted` sits inside the pill at
  the right, 44 pt target; tapping starts recording. With text: the mic
  disappears and the external send button becomes enabled.
- Attach button: 40 pt circle, 1 pt `boundary` outline, 20 pt `attach` icon
  `muted`, 44 pt hit area. Opens a 3-tile row above the input.
- Send: 36 pt circle, `accent` when enabled, `raised` at 45% opacity when
  disabled, icon 18 `ground` / `muted`. 44 pt hit area, 4 pt right margin.
  Press: scale 0.94.

### Staged attachment

- Card background `raised`, radius 14, 1 pt `rule`, padding 8, gap 10, 72 pt tall.
- Thumbnail 56×56, radius 10, `cover`; documents get the same 36 pt extension
  tile treatment scaled to 56 with 10 pt text.
- Body: filename 13 medium `text`, 1 line ellipsis; meta 11 `muted`
  ("1.8 MB · ready"). During upload the meta becomes "Uploading 42%" and a 2 pt
  `accent` track runs along the card's bottom edge (4 pt inset, radius 1).
- Remove: 28 pt circle at the card's right edge, `rgba(20,18,16,0.82)`,
  10 pt X `text`, 44 pt hit area. Removing clears the staged media, resets
  view-once, and restores the placeholder.
- One attachment per message in this pass: keep the existing single-slot
  `Staged` model. A horizontal strip of up to 4 thumbnails is a follow-up, not
  part of this migration.

### Caption and send

- The caption is the main input, not a second field. When media is staged, the
  placeholder changes to "Add a caption…". Text and media send as one message.
- Send builds the same `BetaMessageCreate` (text + `media_ids` + `reply_to` +
  `view_once`) and clears caption, staged media and view-once together.
- After send: card fades and collapses over 160 ms; the optimistic bubble appears
  with a `pending` clock, then ticks update in place.
- View-once chip: 16 pt rounded square (radius 4), 1 pt `boundary` when off,
  `accent` fill + 11 pt `ground` check when on; label 11.5 `muted` "View once".
  The whole 28 pt row is tappable with a 44 pt hit area. Keep the archived-copy
  explanation in the details sheet, not in the composer.
- Attach menu: three tiles in one row (Photo, File, Voice), each 64 pt tall,
  background `raised`, radius 14, icon 22 `text`, label 11 `muted`, 44 pt target.
  Replaces the current text-button row. Dismiss on selection or on scroll.

---

## 8. Changes by file

### `apps/mobile/lib/theme.ts`

- Replace the `colors` object with the token table above. Keep legacy keys as
  aliases for one release so unrelated screens still compile:
  `paper → ground`, `paperRaised → raised`, `paperSunk → ground`,
  `ink → text`, `moss → muted`, `signal → accent`, `danger` unchanged,
  `rule → #F4EBDE14`, `edge → boundary`, `wash → #2B251F`.
- Delete `spine`, `spineInk`, `spineSoft`, `spineSignal` (unused).
- `type`: `micro 11, meta 12, ui 14, body 15, message 16, section 20, title 22,
  display 30`.
- `space`: add `2, 6, 10`; keep the rest.
- `radius`: add `bubble: 20`, `bubbleTight: 6`, `media: 18`, `mediaInner: 15`,
  `card: 14`, `pill: 999`, `sheet: 24`; change `control` to 12.
- `layout`: `screenPadding: 16`; add `bubbleTextMax: 0.76`, `bubbleMediaMax: 0.84`,
  `bubbleFileMax: 0.8`, `header: 56`, `bubbleTextCap: 540`,
  `bubbleMediaCap: 340`.
- Update the file header comment: it currently says "Racing-green ground, cream
  ink, one brass signal" — make it describe the warm charcoal system.

### `apps/mobile/lib/conversation.ts`

- `GROUP_WINDOW_MS`: `5 * 60 * 1000` → `3 * 60 * 1000`.
- Extend `ConversationItem` message variant with
  `position: "single" | "start" | "middle" | "end"` and `showName: boolean`.
  Derive both from the same adjacency check used for `showMeta`; `showName` is
  `position === "start"` and the chat is a group.
- Pass the chat kind into `buildConversationItems` so `direct` conversations
  never set `showName`; treat `unknown` as a group.
- Delete the unused `replyLabel` export; `MessageRow` already derives the label.

### `apps/mobile/components/message-row.tsx`

- Delete `styles.plane`, `styles.outgoing`, `styles.hiddenPlane` and their
  `borderLeftWidth` / `borderLeftColor` rules. Delete the `maxWidth: 640`.
- Row becomes `alignItems: outgoing ? "flex-end" : "flex-start"`, horizontal
  padding 16, vertical 0; group gap 12 is owned by the row (`marginTop` only on
  `position === "start"`).
- Wrap content in a bubble `View` with `backgroundColor:
  outgoing ? colors.bubbleOut : colors.bubbleIn`, the four radii from §5, padding
  9/12/6, max width from §5, and a 1 pt `bubble-edge` outline for incoming only.
- Replace `showMeta` rendering: name (13/17, 600) only when `showName`; avatar
  26 pt only at group start for incoming groups. Remove the per-row time; render
  time + ticks in a `footer` inside the bubble when `position === "end"`.
- Footer: `alignSelf: "flex-end"`, `flexDirection: "row"`, gap 3, marginTop 2.
  Timestamp 10.5 tabular; ticks 12 pt. Colour `muted-on-out` on outgoing,
  `muted` on incoming.
- Move reactions out of the bubble into a row 6 pt below, chip styling from §5.
  Keep `groupReactions`, `onToggleReaction` and the accessibility labels.
- Reply quote: replace `styles.replyQuote` (2 pt rule border, 8 padding) with the
  2.5 pt `accent` rail at 70% + `rgba(244,235,222,0.06)` fill + radius 10;
  author `text`, snippet `muted`.
- Delete the "Reactions are not available on this server." block. Capability is
  communicated in the action sheet, not the message stream.
- Failed state: remove the inline "Not sent" from the meta row; render the row
  under the bubble from §5. Keep `onRetry`.
- `swipeContainer` background → `ground`; reply glyph → `accent`; width 72.
- Highlight: `backgroundColor: colors.highlight` on the bubble, radius 20, no
  left border; remove after the existing 3.2 s timer.
- System notices: replace the two flanking rules with a centred 11.5 pt `muted`
  label and 12 pt vertical padding.
- Keep the existing reanimated enter/layout transitions but reduce the appear
  scale to 0.99–1 and respect `useReducedMotion`.

### `apps/mobile/components/media-view.tsx`

- `width`: `Math.min((screenWidth - 32) * 0.84, 340)`; drop the `−48` and `288`.
- `ratio` fallback `1` → `4 / 3`; height clamp `120–300` → `140–380`.
- Include video in `thumbSource` when `media.thumbnail_available` so videos get a
  poster; keep `contentFit: "cover"`.
- `imageFrame`: `borderRadius: 2` → 18, remove the border, background
  `bubble-in`.
- `playBadge`: 28 pt/radius 14 → 48 pt/radius 24, centred, `media-scrim`, icon
  18. Add the duration chip and mute badge from §6.
- File card: radius 18, padding 10/12, 36 pt extension tile, filename 14/2 lines,
  meta 11, download circle 32. Remove the 1 pt full border; use the bubble fill.
- `VoiceNote` card: remove its hairline border and background; it should sit
  inside the bubble using §6. Play 34 pt `accent`, bars `accent`/`boundary`.
- View-once blocks: replace the `borderLeftWidth: 2` media card with a centred
  `raised` card, radius 14, 12 padding, title 14 medium, body 12 `muted`.
- Full-screen viewer: background `#0E0C0B`; top bar 52; add counter and a bottom
  64 pt action row; `contentFit: "contain"` stays. Remove the `Rule` divider.
- Error text: 11.5 `danger` under the media, not a `Notice` box inside the bubble.

### `apps/mobile/components/composer.tsx`

- Root background `surface`; top rule `rule`; padding 8/12 plus safe area.
- Staged block: replace the icon + two text lines with the thumbnail card from
  §7. Use `expo-image` with `imageSource(staged.media.id, { thumbnail: true })`;
  for documents render the extension tile.
- Remove `stagedIcon` and the "once" text badge; view-once becomes the chip.
- Upload progress: 2 pt `accent` track along the card's bottom edge; meta copy
  "Uploading N%".
- Attach menu: replace the `TextButton` row with the three 64 pt tiles.
- Input row: attach `IconButton` at 40 pt, input pill with `raised` background and
  radius 22, send button 36 pt radius 999. Move the mic inside the pill.
- `checkbox`: radius 4, 16 pt; checked fill `accent`, check `ground`.
- Shorten "View once · the server keeps an archived copy" to "View once"; keep
  the explanation in the details sheet.
- Keep all upload/record/schedule logic unchanged; this is a surface change.

### `apps/mobile/app/(app)/chat/[id].tsx`

- Header: `minHeight: 54` → 56; title 16 → 17, line height 22; meta 11.5.
  Keep the back/search/more buttons at 44.
- `DaySeparator`: remove `styles.dayRule`; render a `surface` pill with radius
  999 and 11.5 semibold `muted`, padding 4/10, vertical margin 20/16.
- `FlashList`: `contentContainerStyle` paddingTop 10; remove the horizontal
  padding assumptions (rows own 16).
- `MessageSkeleton`: replace three lines per row with one bubble-shaped block
  (60% width, 56 pt tall, radius 20, `rule` fill); alternate alignment.
- Pass `position` and `showName` into `MessageRow` instead of `showMeta`.
- Local banner: background `surface`, 11.5/16 `muted`, no bold title, 8/16 padding.
- Footer "Beginning of the conversation": drop the 40 pt rules; 11 `muted`,
  16 pt vertical padding.
- Highlight state stays in the screen; the row consumes `highlighted`.

### `apps/mobile/components/chat-row.tsx`

- Row background `paperSunk` → `ground`; min height 72 → 76; padding 16/10;
  pressed `surface`.
- Add a 1 pt `rule` bottom border inset 70 pt (or an ItemSeparator in the list)
  so rows read as one column, not slabs.
- Avatar 44 → 42, radius 21; initials 14 → 13.
- Source tag: 18 → 16 pt, background `raised`, border `ground`, text 8.5
  `muted`; keep the two-letter tags.
- Title 16/21; unread weight 600. Preview 14/19 `muted`; draft `accent`.
- Unread badge: 21 → 20, background `accent`, text 11 `ground`; cap "99+".
- Time 11 tabular; pin/snooze/star icons 12 pt `muted` (star/snooze `accent`).
- Remove per-row `row` background slab; the list owns the ground.

### Screens that inherit the palette

`components/ui/button.tsx`, `ui/screen.tsx`, `ui/notice.tsx`, `details-sheet.tsx`,
`message-actions-sheet.tsx`, `poll-card.tsx`, `typing-indicator.tsx` and auth
screens consume `colors` directly. After the alias swap, audit them for
`borderLeftWidth: 2` motifs, `radius.control` on pills, and `colors.ink` used as a
button fill. Buttons become `accent` fills with `ground` labels; outline buttons
use `boundary`; destructive copy uses `danger`; no brass-on-green combinations
remain.

### Delete

- The green ground tokens and every `spine*` token.
- The 2 pt left-border message motif in `message-row.tsx`, `media-view.tsx`
  (`once`), and `composer.tsx` (`context`).
- The 640 pt row cap and the `wash` outgoing plane.
- Sender names and timestamps on every message.
- The `moss`-on-`wash` sender/metadata colour pairing.
- The text-button attachment menu and the `stagedIcon` helper.
- The inline "Reactions are not available on this server." sentence.
- `replyLabel` (dead export).
- Square 2 pt media/file radii and dashed media fallback borders.

---

## 9. Self-critique

**1. Warm charcoal is low-separation by design, and low separation dies in
sunlight.** `bubble-in` is only 1.17:1 against `ground`. On a dim phone at 40%
brightness the bubble edge can disappear, and photos with dark edges bleed into
the ground. Mitigation: ship the 1 pt `bubble-edge` outline from day one (it lifts
the edge to 1.5:1 against the ground and 1.28:1 against the fill), raise
`bubble-in` to `#2A241E` when the OS "increase contrast" setting is on, and put a
1 pt `rgba(244,235,222,0.12)` inner stroke around media. Test on a 250-nit panel
in direct sun before calling it done.

**2. Amber carries too many meanings at full strength.** Send, unread, read
receipts, links, the reply rail and the video chip all want `accent`; if all of
them are `#E5A85D`, the eye cannot tell "tap this" from "this happened".
Mitigation: keep saturated amber for exactly three interactive/attention roles
(send, unread, read), render decorative rails at 60% opacity, make the outgoing
bubble a desaturated clay (`#4B3A26`) rather than amber, and never use amber for
errors. A one-page audit of every `colors.accent` call site should be part of the
migration, not an afterthought.

---

## 10. Why this beats the current design

The current screen is a ledger: every message is a full-width row with a left
border, every sender name and timestamp repeats, and a racing-green ground tints
the whole product. That makes a conversation read like a log file, wastes vertical
space on metadata the eye already infers, and reduces photos and videos to file
cards — the worst possible treatment for the content people actually send. Warm
charcoal removes the green cast and lets cream text sit at 15.8:1; 20 pt bubbles
with 2 pt intra-group rhythm and one name/time per group cut the chrome roughly in
half while keeping every state readable; a 300 pt media column with real posters,
centred play, duration chips and a staged thumbnail in the composer makes sending
and receiving a photo feel like the primary act rather than an attachment flow.
It is more minimal because it deletes structure (no borders, no repeated labels,
no slabs), not because it makes things smaller.
