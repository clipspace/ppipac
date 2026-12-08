#Co-created by ai DeepSeek V4.1 Flash 1017

# Graphite Minimal — a quiet chat surface

Proposal for the mobile refresh. Warm graphite ground, one brass signal, bubbles
that earn their shape from alignment rather than borders. Every number here is
final: if it is not in this file, it is not part of the design.

Target: 375 × 812 pt baseline, dark only, touch targets ≥ 44 pt.

---

## 1. Design principles

- **The ground is silent.** No hue in the neutrals. Graphite is warm (a touch of
  red in the shadow), never green, never blue. Colour appears only when
  something has changed state.
- **One accent, spent carefully.** Brass is identity, not decoration. Per
  viewport it may mark: the send button, the unread count, links, the read
  ticks. Nothing else. Sender names stay neutral — colouring six people's names
  turns a conversation into a legend.
- **Alignment does the work.** Left/right position, grouping, and the single
  squared corner carry the meaning. No full-width rows, no left border spines,
  no wash panels, no boxes inside boxes.
- **Media is the message.** Photos bleed to the bubble edge; a caption is the
  only thing allowed under them. Files and audio are compact cards, not
  document dumps.
- **Quiet motion.** Transitions ≤ 180 ms, no spring bounce, no shimmer. Haptics
  only on send, reply-swipe, and long-press. If it moves for its own sake, it is
  cut.

---

## 2. Tokens

### Colour

| Role | Token | Hex | Used for | Contrast |
|---|---|---|---|---|
| Ground | `ground` | `#141312` | Screen background, list, header base | — |
| Ground, sunk | `sunk` | `#0E0D0C` | Full-screen viewer, scrims, pressed wells | text 16.65:1 |
| Surface | `surface` | `#1A1917` | Composer, sheets, header, banners | text 15.07:1 · muted 6.45:1 |
| Raised | `raised` | `#26231F` | Icon tiles, media placeholders, pressed rows | text 13.41:1 · muted 5.74:1 |
| Bubble, incoming | `bubbleIn` | `#1F1D1A` | Received bubbles | text 14.42:1 · muted 6.17:1 · accent 7.48:1 |
| Bubble, outgoing | `bubbleOut` | `#2A2620` | Sent bubbles | text 12.90:1 · muted 5.52:1 · accent 6.69:1 |
| Text | `text` | `#F2EDE4` | Bubble text, titles, icons | 12.9–15.9:1 on all grounds |
| Muted | `muted` | `#A29C92` | Time, meta, previews, placeholder, secondary icons | 5.52–6.81:1 on all grounds — AA at all sizes |
| Muted, strong | `mutedStrong` | `#BDB6AA` | Sender names, unread preview | 7.47:1 on bubbleOut · 9.22:1 on ground |
| Rule | `rule` | `#FFFFFF14` (8%) | Hairlines, separators, card borders | Decorative only |
| Rule, strong | `ruleStrong` | `#FFFFFF29` (16%) | Selected outline, sheet grabber | Decorative only |
| Edge | `edge` | `#4A4540` | Control borders, unfilled inputs | 2.2:1 vs ground — non-text only |
| Accent (brass) | `accent` | `#D9A441` | Send, unread, links, read ticks, active tab | 8.25:1 on ground · 6.69:1 on bubbleOut |
| Accent, ink | `accentInk` | `#171512` | Glyph/text on brass fills | 8.10:1 on accent |
| Accent, dim | `accentDim` | `#8A6A2B` | Brass at rest (inactive send ring, progress track) | 3.69:1 — non-text only |
| Danger | `danger` | `#E8897D` | Failed send, destructive rows | 7.34:1 on ground · 5.95:1 on bubbleOut |
| Success | `success` | `#93C0A3` | Online dot, connected server | 9.11:1 on ground |
| Scrim | `scrim` | `rgba(11,10,9,0.72)` | Media time pills, video controls, viewer chrome | White text ≥ 7:1 over any image |
| Highlight | `highlight` | `#D9A44114` (8% brass) | Search-jump flash, selected chat row | Decorative |

Rules:
- Opacity tokens are literal rgba so they compose on any ground; do not stack two
  translucent surfaces (bubble on card on sheet).
- `bubbleIn` vs `bubbleOut` is a 1.12:1 luminance step. **That is intentional** —
  side and the squared corner identify the sender, not brightness. Do not
  "fix" it by adding saturation.
- Brass never fills a surface larger than 44 × 44 pt except the unread pill and
  the reaction-chip tint. No brass headlines, no brass buttons in sheets.
- Derived tints, not new colours: `accent` at 8% (selected fill), 40% (selected
  border), `text` at 6% (icon tile over either bubble). Nothing else.

### Aliases kept for migration (so 36 files do not break at once)

`paper → ground`, `paperRaised → raised`, `paperSunk → sunk`, `ink → text`,
`moss → muted`, `signal → accent`, `wash → raised`, `edge → edge`.
`spine`, `spineInk`, `spineSoft`, `spineSignal` are deleted — no source uses them.

New group: `bubble = { in: bubbleIn, out: bubbleOut, radius: 18, tail: 4 }`,
`overlay = { text: "#FFFFFF", scrim }`.

---

## 3. Type, spacing, radius

### Type scale

Fonts stay: **Instrument Sans** for every piece of UI and reading text,
**Bricolage Grotesque** only for screen and sheet titles ≥ 20 pt. No display
face in bubbles.

| Token | Face | Size | Line | Weight | Tracking | Use |
|---|---|---|---|---|---|---|
| `display` | Bricolage | 30 | 34 | 600 | −0.8 | Onboarding, empty-state headline |
| `title` | Bricolage | 20 | 26 | 600 | −0.3 | Sheet titles |
| `headline` | Instrument | 16 | 21 | 600 | 0 | Chat header, chat-list title |
| `bubble` | Instrument | 16 | 23 | 400 | 0 | Message text (selectable) |
| `caption` | Instrument | 14 | 20 | 400 | 0 | Photo/file caption under media |
| `body` | Instrument | 15 | 22 | 400 | 0 | Sheet copy, settings |
| `meta` | Instrument | 13 | 18 | 400 | 0 | Chat-list preview, secondary |
| `micro` | Instrument | 11 | 15 | 500 | +0.2 | Section labels, chips |
| `day` | Instrument | 11 | 15 | 600 | +0.8 | Day separators, uppercase |
| `sender` | Instrument | 11.5 | 14.5 | 600 | +0.2 | Group sender name |
| `time` | Instrument | 10.5 | 14 | 500 | 0, tabular | Time inside bubbles |
| `button` | Instrument | 15 | 20 | 600 | 0 | Buttons, sheet rows |

Dynamic type: all text scales with the OS up to 1.4×. Bubble max width grows
with the font multiplier (`maxWidth × min(scale, 1.4)`); media boxes do not
scale (captions inside them do).
At scale > 1.2 the time and ticks wrap to their own line inside the bubble.

### Spacing

`2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 56`

| Use | Value |
|---|---|
| Bubble internal padding (text) | 12 h / 8 v |
| Bubble internal gap between children | 4 |
| Stacked bubbles, same sender | 2 |
| New group | 12 |
| Around a day separator | 20 top / 12 bottom |
| Chat list row | 16 h / 10 v (68 min height) |
| Screen gutter (chat) | 16 |
| Screen gutter (settings/sheets) | 20 |
| Composer | 8 h / 8 v |
| Header height | 52 |
| List bottom padding | 6 |

### Radius

| Token | Value | Use |
|---|---|---|
| `tail` | 4 | One corner of the group's last bubble |
| `bubble` | 18 | All other bubble corners |
| `pill` | 22 | Composer input pill (reaction chips use 13, §5) |
| `card` | 12 | File card, media well, thumbnails |
| `control` | 10 | Buttons, icon tiles |
| `sheet` | 20 | Top corners of sheets |
| `avatar` | 8 | Squircle avatars — not circles |
| `full` | 999 | Send button, play button, unread count |

Elevation: no drop shadows on messages or rows. Sheets only:
`0 -8 24 rgba(0,0,0,0.40)`, Android `elevation: 16`.

---

## 4. Wireframes

Legend: `◉` avatar · `✓✓` delivery · `(+)` attach · `(mic)` voice/send slot. The
corner nearest the sender on a group's last bubble is 4 pt (drawn square: `┘` /
`└`); every other corner is 18 pt.

### 4.1 One-to-one chat

```
┌─────────────────────────────────────────────┐
│ ‹   Mira Lindqvist                       ⋯  │
│     WhatsApp · online                       │
│ ─────────────────────────────────────────── │
│                   ── TODAY ──               │
│                                             │
│  ╭──────────────────────────────────╮       │
│  │ Sent the contact sheet for the   │       │
│  │ printer.                         │       │
│  │                            09:41 │       │
│  └──────────────────────────────────╯       │
│                                             │
│       ╭──────────────────────────────────╮  │
│       │ Good. I'll pick them up at six.  │  │
│       │                        09:43  ✓✓ │  │
│       ╰──────────────────────────────────┘  │
│                                             │
│  ╭──────────────────────────────────╮       │
│  │ Perfect - see you then.          │       │
│  │                            09:44 │       │
│  └──────────────────────────────────╯       │
│                                             │
│                                             │
│ ─────────────────────────────────────────── │
│  (+)  Message                         (mic) │
└─────────────────────────────────────────────┘

```

No avatars in 1:1. No sender names. Time on the group's last bubble only. On a
375 pt screen the incoming and outgoing text bubbles are 292 pt wide max, both
with 16 pt gutters.

### 4.2 Group chat, sender grouping

```

┌─────────────────────────────────────────────┐
│ ‹   Studio - print run                   ⋯  │
│     6 people · Tomas is typing              │
│ ─────────────────────────────────────────── │
│                   ── TODAY ──               │
│                                             │
│  ◉  Tomas H.                                │
│  ╭──────────────────────────────────╮       │
│  │ Plates are at the studio.        │       │
│  ╰──────────────────────────────────╯       │
│  ╭──────────────────────────────────╮       │
│  │ Bring the 300 g stock, not the   │       │
│  │ 250.                             │       │
│  │                            10:12 │       │
│  └──────────────────────────────────╯       │
│                                             │
│       ╭──────────────────────────────────╮  │
│       │ Understood.                      │  │
│       │                        10:14  ✓✓ │  │
│       ╰──────────────────────────────────┘  │
│                                             │
│  ◉  Mira L.                                 │
│  ╭──────────────────────────────────╮       │
│  │ I'll be there at nine.           │       │
│  │                            10:16 │       │
│  └──────────────────────────────────╯       │
│                                             │
│  ╭──────────────────────────────────╮       │
│  │ ┌──────────────────────────────┐ │       │
│  │ │                              │ │       │
│  │ │        [ photo 3:4 ]         │ │       │
│  │ │                              │ │       │
│  │ │ 4.2 MB              10:18 ✓✓ │ │       │
│  │ └──────────────────────────────┘ │       │
│  └──────────────────────────────────╯       │
│  The 300 g, for reference.                  │
│                                             │
│ ─────────────────────────────────────────── │
│  (+)  Message                         (mic) │
└─────────────────────────────────────────────┘

```

Sender name + 24 pt avatar appear once, on the group's first (oldest) bubble.
Time appears once, on the group's last bubble. The second message in a group has
no header and sits 2 pt below the first. A two-line message stays one bubble.

### 4.3 Photo message

```

┌─────────────────────────────────────────────┐
│ ‹   Mira Lindqvist                       ⋯  │
│     WhatsApp · online                       │
│ ─────────────────────────────────────────── │
│                   ── TODAY ──               │
│                                             │
│     ╭────────────────────────────────────╮  │
│     │                                    │  │
│     │             [ photo ]              │  │
│     │            edge to edge            │  │
│     │                                    │  │
│     │  4.2 MB                  09:41  ✓✓ │  │
│     ╰────────────────────────────────────┘  │
│                     Printed on 300 g.       │
│                                             │
│                                             │
│ ─────────────────────────────────────────── │
│  (+)  Message                         (mic) │
└─────────────────────────────────────────────┘

```

Bubble padding is 0; the image fills the bubble and is clipped by the 18 pt
corners (4 pt on the tail). The size + time + ticks sit in a 24 pt scrim pill,
8 pt from the bottom-right. A caption, if present, sits *below* the image in the
bubble with 12 h / 9 v padding, 14/20 text; it is part of the bubble, not a
separate row.

### 4.4 Video message

```

┌─────────────────────────────────────────────┐
│ ‹   Studio - print run                   ⋯  │
│     6 people                                │
│ ─────────────────────────────────────────── │
│                   ── TODAY ──               │
│                                             │
│  ╭────────────────────────────────────╮     │
│  │                                    │     │
│  │               ( > )                │     │
│  │                                    │     │
│  │                                    │     │
│  │  0:24                    10:18  ✓✓ │     │
│  └────────────────────────────────────╯     │
│                                             │
│                                             │
│ ─────────────────────────────────────────── │
│  (+)  Message                         (mic) │
└─────────────────────────────────────────────┘

```

Poster frame fills the bubble using the same aspect rules as photos. 48 pt
circular play control centred, `scrim` at 72%, white triangle 18 pt. Duration
pill bottom-left, time/ticks bottom-right, same 24 pt scrim pill. No inline
autoplay.

### 4.5 Document message

```

┌─────────────────────────────────────────────┐
│ ‹   Mira Lindqvist                       ⋯  │
│     WhatsApp                                │
│ ─────────────────────────────────────────── │
│                   ── TODAY ──               │
│                                             │
│  ╭────────────────────────────────────────╮ │
│  │ ┌──────┐  Annual-report-2026.pdf       │ │
│  │ │ PDF  │  PDF · 2.4 MB                 │ │
│  │ └──────┘                       (v)     │ │
│  │                              11:02  ✓✓ │ │
│  └────────────────────────────────────────╯ │
│                                             │
│                                             │
│ ─────────────────────────────────────────── │
│  (+)  Message                         (mic) │
└─────────────────────────────────────────────┘

```

The card *is* the bubble: 0 bubble padding, card fills it, 12 pt internal
padding, 56 pt min height, 36 pt icon tile at `text` 6% (works over either bubble), name 14/19 semibold, meta 11/15 muted, 44 pt download target.
Two-line names truncate with an ellipsis and never push the card past 300 pt.

### 4.6 Composer with a staged photo

```
┌─────────────────────────────────────────────┐
│                                             │
│  ┌────────┐                                 │
│  │        │  (x)                            │
│  │ photo  │                                 │
│  │        │  [1x]                           │
│  └────────┘                                 │
│                                             │
│  ┌──────────────────────────────┐ ┌───┐     │
│  │ Add a caption…               │ │ ↑ │     │
│  └──────────────────────────────┘ └───┘     │
│                                             │
└─────────────────────────────────────────────┘
```

Thumbnail 60 × 60, radius 10, aligned to the input pill's left edge. Remove
badge 20 pt at top-right with 12 pt hitSlop (44 target). `1x` is the view-once
chip, 22 pt tall, only when the server allows it; on it is an `accent` border
and `accent` label with no fill. The caption is the normal input — there is no
second field. Send turns brass when text or an attachment exists.

---

## 5. Component behaviour

### Bubble geometry

| Property | Value |
|---|---|
| Max width, text | `min(screenWidth × 0.78, 520)` → 292 pt @375 |
| Max width, media/file/audio | `min(screenWidth × 0.82, 480)` → 307 pt @375 |
| Min width | 64 pt (a "Hi" is still a bubble) |
| Padding, text | 12 h / 8 v (6 v if a time row is inside) |
| Radius | 18 on three corners; 4 on the tail corner |
| Tail corner | bottom-right for outgoing, bottom-left for incoming |
| Tail applies to | only the **last** bubble of a group |
| Stacked gap | 2 pt |
| Group gap | 12 pt |
| Alignment | outgoing right, incoming left; never centred |
| Incoming gutter | 16 pt, plus 24 pt avatar + 6 pt gap when the group starts |
| Shadow / border | none |

### Grouping

Reuse `buildConversationItems`. A message joins the previous group when **all**
hold: same `direction`, same `sender_id`, same local day, ≤ 5 min apart, and the
message has no `reply_to`. A reply always starts a group.

Add a `showTime` flag (true on the **newest** message of a group, the opposite
of `showMeta`), because our list is inverted. Then:

- `showMeta` → incoming **and** `chat.kind !== "direct"`: render avatar + sender
  name above the first bubble. 1:1 chats never show a name.
- `showTime` → always render the time; outgoing also renders ticks.
- No repeated names, no per-message timestamps, no per-row borders.
- A failed message always shows its time and a danger "Not sent · Retry" line,
  even mid-group.
- Deleted placeholder, polls, and view-once blocks keep their own group.

### Time and delivery

Time 10.5/14 tabular, `muted`, 4 pt after the last text line, right aligned;
inside media it lives in the scrim pill.

| Status | Indicator | Colour |
|---|---|---|
| pending | clock glyph 12 pt | `muted` at 60% |
| sent | single check 12 pt | `muted` |
| delivered | double check 12 pt | `muted` |
| read | double check 12 pt | `accent` |
| failed | 6 pt dot + "Not sent" 11/14 | `danger` |

There is no word "Sent"/"Read" on screen; `deliveryLabel()` stays for
accessibility only. Ticks are `accessibilityElementsHidden`; the bubble label
carries "read at 09:43".

### Reply quote

Inside the bubble above the content: 2 pt `accent` rule (no rounding), 8 pt
gap, author 11/14 semibold `accent`, body 12/16 `muted`, max 2 lines, max width
80% of the bubble. Tapping scrolls the list to the original and flashes it with
`highlight` for 1.2 s. On media bubbles the quote is a full-width strip on the
image, `scrim`, 10 pt inset, top corners 16.

### Reactions

Pills sit 6 pt under the bubble edge (overlapping nothing), height 26 pt,
radius 13, background `ground`, 1 px `rule`. Emoji 13 pt, count 10.5/14
`muted`. Mine: `accent` at 8% fill, 40% border. Max 3 groups shown,
then `+N`. Visual 26 pt but `hitSlop` brings the target to 44. Adding a
reaction opens the quick bar (❤️ 😂 👍 😮 😢 🙏) from the long-press sheet;
brass is never used on the emoji itself.

### Long-press

350 ms delay (unchanged), immediate `medium` haptic, bubble scales to 0.98 in
90 ms, then the actions sheet rises (surface, 20 pt top radius, 36 × 4 grabber
`ruleStrong`). Order: quick reactions row (6 × 44 pt), Reply, Copy, Forward if
the source supports it, Thread, Star, Remind, then Edit / Delete in `danger` for
own messages. 52 pt rows, 20 pt icons `muted`. Release without a selection
returns the bubble in 90 ms. Reduced motion: no scale, sheet still animates.

Swipe right 44 pt still replies: the action well is `ground`, icon 20 pt `text`,
label 11/15 `muted`, haptic on threshold. Swipe background must equal `ground`
so it does not flash a green/other-coloured strip.

### Header

52 pt: back 44, title 16/21 semibold, one meta line 11.5/15 `muted`
("WhatsApp · online"), search 44, more 44. Background `surface`, 1 px `rule`
bottom. Typing replaces "online" with three 4 pt dots animating 600 ms, brass
at 60% — the only place a dot may be brass.

### Day separator

`TODAY` / `YESTERDAY` / `12 NOV 2026`, 11/15 semibold, +0.8 tracking,
uppercase, `muted`, centred, with 24 pt `rule` lines either side, 20 pt above
and 12 pt below.

### Chat list row

68 pt min height, 16 h padding, no background fill, 1 px `rule` separator
inset 76 pt from the left. Avatar 44 × 44 radius 8, `raised`, initials 15/19
medium `mutedStrong`. Title 16/21 (600 when unread), preview 13/18 `muted`
(brass when it is a draft), time 11/15 `muted` top-right. Unread: 18 pt brass
pill, 10.5/13 bold `accentInk`, min width 18 with 5 pt side padding, "99+"
beyond. Source is a 9/11
uppercase, +0.6 tracking label at the end of the preview line, not a bubble on
the avatar. Pressed: `raised`.

---

## 6. Media rules

**Image.**
- Aspect from `media.width/height`; clamp to `[0.62, 1.91]` (5:8 portrait to
  1.91:1 landscape). Outside the clamp, crop with `contentFit="cover"`.
- `w = min(0.82 × screen, 480, availableWidth)`, where `availableWidth = screen −
  46` for incoming and `screen − 32` for outgoing;
  `h = min(w / aspect, 0.45 × screen height)`.
  If `h` hits the cap first, recompute `w = h × aspect`. Examples @375:
  3:4 → 274 × 365; 16:9 → 307 × 173; 1:1 → 307 × 307.
- Unknown dimensions: 240 × 180 `raised` well with a 20 pt `image` glyph at 20%
  until the first frame decodes. No shimmer, no spinner.
- Tap → viewer. Missing/failed: same well, "Photo unavailable" 11/15 `muted`,
  "Try again" text button. Never a dashed box.
- Edge-to-edge inside the bubble; no 2 pt frame; no border.

**Video.**
- Poster comes from the existing thumbnail endpoint when the bridge or server
  set `thumbnail_available` on the media record. Same geometry as images; when
  there is no poster, render a 16:9 well (307 × 173) with the video glyph and
  duration — never a fake frame.
- 48 pt play circle, `scrim`, centred; 18 pt white triangle offset +1 pt right
  for optical centring. Duration pill (real `duration_ms`) bottom-left.
- Tap opens the full-screen viewer and hands the downloaded file to the OS
  player. **Inline playback is not shipped**: `expo-video` is not in
  `apps/mobile/package.json` and adding it costs a new APK + runtime version,
  which breaks the OTA path. The component takes a `player?` slot so inline
  playback can drop in later without a redesign.

**Audio (voice note).**
- Uses `expo-audio`'s `useAudioPlayer`, already a dependency — no new native
  module. First tap downloads to cache via `downloadMedia` (spinner inside the
  44 pt button, ≤ 1 s for a voice note), then plays the local file. Do not fake
  progress before the file exists.
- Layout inside the bubble: 44 pt play/pause circle (`accent` ring, `text`
  glyph), 28-bar waveform 3 pt wide / 2 pt gap / max 22 pt tall, elapsed
  `0:14` and total `0:32` in 11/15 tabular. Played bars `accent`, unplayed
  `muted` at 45%. Scrub by dragging the waveform; no scrub thumb.
- Transcript, when present, toggles under a 1 px `rule`; toggle is a 44 pt
  text button, not a 28 pt one.

**File card.** 56 pt min height, 36 pt icon tile radius 8 at `text` 6%,
extension label ("PDF", "DOCX", "ZIP") 9/11 bold in `accent`. Name 14/19
semibold, 2 lines max. Meta 11/15 `muted`:
`TYPE · 2.4 MB · 12 pages` when known. Download icon 18 pt in a 44 pt target;
while downloading it is replaced by a 16 pt spinner and a 2 pt `accent` bar
across the card's bottom edge. Completed: check + "Open". Video and audio never
render as file cards.

**Full-screen viewer.**
- Background `sunk`; header 52 pt, `scrim` 92%, close 44 pt left, title 13/18
  `text`, meta 11/15 `muted`; footer 44 pt with size and dimensions.
- Image `contentFit="contain"`, 12 pt inset. Double-tap zooms to 2.5× at the
  tap point; pinch 1–4×; pan only when zoomed; swipe down 120 pt dismisses with
  the backdrop fading to 60%.
- Chrome fades out after 3 s of no touch, returns on tap.
- View-once flow is preserved verbatim: Alert before opening, "Opened once"
  after, no screenshots promise. The "archived copy stays on your server" line
  moves to the footer at 11/15, once, not repeated in the bubble.

---

## 7. Composer

Row composition: `[+] [input pill] [mic | send]`, 8 pt screen padding, 6 pt
gaps, 44 pt controls. Chrome is 88 + 12 + 16 = 116 pt, leaving 259 pt of input
at 375 — no crowding.

| Element | Spec |
|---|---|
| Root | `surface`, 1 px `rule` top, 8 v + safe-area bottom (min 8) |
| Attach | 44 × 44, `muted` 21 pt glyph. Opens a 3-up sheet: Photo / File / Voice. Poll and Send later live in that sheet as 52 pt text rows; the inline text menu is deleted |
| Input | min 44, radius 22, `bubbleIn`, 1 px `ruleStrong`, 14 h padding, 16/22 `text`, placeholder `muted`; grows to 5 lines (max 120) then scrolls |
| Send | 44 pt circle, brass when active, `accentInk` 19 pt arrow (check when editing); inactive is `raised` with a `muted` mic |
| Mode switch | mic ↔ send in the same slot; mic becomes send the moment there is text or an attachment |
| Caption | the input itself. Placeholder becomes "Add a caption…" while staged |
| Staged photo | 60 × 60, radius 10, 8 pt above the row, aligned to the pill; no filename, no badge except Remove |
| Staged file/audio | chip 44 pt tall, radius 12, `raised`, 32 pt icon tile, name 13/17, size 11/15, max width 260 |
| Remove | 20 pt circle `scrim` with a 12 pt white ×, top-right (-6, -6), 12 pt hitSlop |
| Upload | 2 pt `accent` bar along the staged item's bottom edge; send shows a 2 pt brass ring and is disabled |
| View-once | 22 pt chip `1×` under the thumbnail; on it takes an `accent` border and `accent` label, no fill. Only when the server allows it |
| Send action | clears text, staged item, caption, upload state; optimistic bubble uses the local URI (see §8) |

One attachment at a time — the API takes a single `media_ids[0]` and the
existing composer enforces it; do not fake a multi-select.

Attach sheet: 3 tiles 72 × 72, radius 12, `raised`, glyph 22 `text`, label
11/15 `muted`; then 8 pt gap and two 52 pt rows. Sheet `surface`, top radius 20.
No border, no header, grabber only.

---

## 8. Changes by file

### `apps/mobile/lib/theme.ts`
Replace the palette with §2 values; keep the alias names so the remaining 30
files compile. Update `type.message` 17 → 16, add `sender: 11.5`,
`time: 10.5`; `space` gains `xxs: 2`, `xs: 4`, `sm: 8`, `md: 12`, `lg: 16`,
`xl: 20`, `xxl: 24`; `radius` becomes `{ tail: 4, control: 10, card: 12,
bubble: 18, sheet: 20, pill: 22 }`. Add `bubble`, `overlay`, `highlight`,
`mutedStrong`, `success`, `accentInk`, `scrim`. Remove `spine*`. Update
`sheetBackground` to `surface`. Keep `Swipeable`-related colours out of theme.

### `apps/mobile/lib/conversation.ts`
Add `showTime: boolean` to the message item: true when the **newer** neighbour
(index − 1) is a different group. Break groups on `reply_to` as well. Export a
pure helper `isGroupEnd(messages, index)` so the rule is unit-testable. Keep the
5-minute window.

### `apps/mobile/components/message-row.tsx`
- Delete `styles.plane`, `styles.outgoing`, `styles.hiddenPlane` borders, the
  full-width row, and the `meta` row's repeated time.
- Wrap content in a bubble `View` with `alignSelf: "flex-end" | "flex-start"`,
  `maxWidth`, radius from §5, background `bubbleOut`/`bubbleIn`, and
  `borderBottomRightRadius: 4` / `borderBottomLeftRadius: 4` only when
  `showTime` (group end).
- Render avatar 24 + name only when `showMeta` and the chat is not direct; pass
  a new `isDirect` prop from the screen.
- Time inside the bubble, right aligned, with ticks; drop the `deliveryLabel`
  text.
- Reply quote restyle per §5 (accent rule, 2 lines).
- Reactions: 26 pt pills, 8 pt gap, brass tint when mine.
- Keep: swipeable reply, view-once, reveal, poll, thread link, failed/retry,
  accessibility label/actions, `FadeIn` (200 ms) — but the entering animation
  becomes opacity only (no scale) and is skipped under reduced motion.
- Highlight: `highlight` background with 2 pt `accent` left rule; no `wash`.

### `apps/mobile/components/media-view.tsx`
Split the single component into four render paths with one shell:
`MediaImage`, `MediaVideo`, `MediaAudio` (delegates to the audio player in
`voice-note.tsx`), `MediaFile`.
Remove `styles.file` borders and the dashed fallback; use the card rules in §6.
Photo bubble padding 0; caption handled by `message-row` (pass `hasCaption`).
Video: 48 pt play + duration pill, no inline player. Viewer: `sunk`, chrome
fade, double-tap zoom, swipe-down dismiss. Keep every view-once, reveal,
web-object-URL, and download code path — do not rewrite the auth plumbing.

### `apps/mobile/components/voice-note.tsx`
Rename to an audio player, keep the filename for accessibility. Add
`useAudioPlayer` from `expo-audio`; download-to-cache on first play; real
progress drives the bars; 44 pt play target; elapsed/total times; transcript
toggle 44 pt. Delete the "open in your audio app" footer and the fake
"first 6 bars are played" opacity trick.

### `apps/mobile/lib/types.ts`
Add `local_media?: { uri: string; kind: MediaKind; name: string; width: number | null;
height: number | null } | null` to the client `BetaMessage` only. It is never
serialised to the server; it exists so an optimistic bubble can render the
device-local photo before the upload round-trip finishes.

### `apps/mobile/components/composer.tsx`
- Staged state: extend `Staged` with `previewUri`, `mime`, `width`, `height`
  taken from the picked asset so the thumbnail renders before upload finishes.
- Replace the text `staged` row with the thumbnail/chip in §7; move upload
  progress onto the item.
- Delete the inline `attachMenu` row and `onceRow`; add the attach sheet.
- Move Poll and Send later into that sheet; keep their handlers.
- Send button: 44 pt circle, brass active / raised inactive, mic glyph when
  empty. Delete the separate 44 pt clock and poll icons from the input row.
- `onSend` gains an optional second argument `preview` (local URI + kind +
  name + dimensions); `[id].tsx` puts it on the optimistic message so the sent
  bubble shows the photo immediately instead of "Sending attachment…". The wire
  payload is unchanged — `preview` never leaves the device.
- Keep: edit mode, reply context (restyle to 2 pt accent rule), recording bar,
  errors, schedule, max length, draft sync.

### `apps/mobile/app/(app)/chat/[id].tsx`
- Header 52 pt, one meta line, background `surface`, 1 px `rule`; drop the
  separate `Rule` under it.
- `DaySeparator`: uppercase 11/15, 24 pt rules, new spacing.
- `FlatList`/`FlashList` `contentContainerStyle`: 6 pt top, 8 pt bottom.
- Pass `showTime` to `MessageRow`; pass `isDirect` from `chat.kind`.
- `optimisticMessage` takes the `preview` argument and stores it on the temp
  message (new optional client field `local_media`), so `MediaView` renders the
  local URI while `status === "pending"`.
- Restyle `localBanner` to `surface`, 11/16 `muted` with a 600-weight
  "Server-local" label; remove the fill.
- `MessageSkeleton`: right-align alternate lines to preview the bubble rhythm.
- Keep every data path (jump-to-message, threads, polls, scheduling, export).

### `apps/mobile/components/chat-row.tsx`
Ground row, no `paperSunk` fill, 68 pt, hairline separator inset left 76,
avatar 44 radius 8, initials 15/19 medium, pressed `raised`. Unread pill 18 pt
brass, text `accentInk`. Replace the 18 pt `SOURCE_TAG` bubble with a 9/11
uppercase label appended to the preview (e.g. "· WA") so multi-network context
survives without a second badge. Draft preview `accent`.

### `apps/mobile/components/ui/button.tsx`, `ui/app-text.tsx`
`radius.control` 10; `solid` stays off-white on graphite (do not make every
primary button brass), `signal` becomes the brass fill with `accentInk` label.
`IconButton` unchanged at 44. Add `sender`, `time`, `day` variants to `AppText`
so message-row stops hardcoding sizes.

### Periphery
`message-actions-sheet.tsx`: 52 pt rows, 20 pt `muted` icons, `danger` for
destructive, quick-reaction row 6 × 44. `details-sheet.tsx`, `thread-sheet.tsx`,
`poll-card.tsx`, `schedule-sheet.tsx`: replace `paper`/`wash`/`edge` with the
new tokens, radius 20, 1 px `rule` dividers only. `thread-sheet` reuses
`MessageRow`, passing the parent chat's `isDirect`, no avatar column.

### Delete
- `colors.spine*` (unused), `styles.plane`, the outgoing left-border spine, the
  `wash` panel behind messages, the 640 pt row cap.
- The repeated sender/time header on every message.
- The "Sending attachment…" placeholder text.
- The inline attach text menu and the full-width view-once checkbox row.
- The dashed media fallback box and file-card borders.
- "Open in your audio app" copy.
- The avatar-bubble source tag.

---

## 9. Self-critique

**Weakness 1 — bubble separation is almost invisible.** `bubbleIn` vs
`bubbleOut` is a 1.12:1 luminance step, and on a sunlit phone, or for a
low-vision user, a run of same-sender messages can read as one slab. The
alignment and the tail carry the meaning, but they are subtle; for screen
readers the label says "You" or the sender, so this is a visual-only risk.
*Mitigation:*
the 2 pt stack gap plus a 12 pt group gap already bracket each group; the tail
appears only at group end; and if device QA shows mush, raise `bubbleOut` to
`#37302A` (1.30:1, muted still 4.76:1) — a one-line token change, not a layout
change. Do not add borders as the fix.

**Weakness 2 — brass competes with itself.** Send, unread count, links, and read
ticks can all appear in one viewport, which flattens the hierarchy and drifts
toward "luxury template" cliché. *Mitigation:* a hard brass budget — at most two
brass *surfaces* per screen (send + unread pill); links are 16 pt underlined
text (small area), read ticks are 12 pt (texture, not accent), and no other
element may take brass. If a third brass surface appears in review, it loses.

---

## 10. Why this beats the current design

Today the screen is a wall of full-width green rows where every message repeats
its sender, time, and a left border that encodes "outgoing" as a stripe — the
layout carries no conversational rhythm, and media is a file listing. Graphite
Minimal removes the colour cast, the borders, and the repetition, and lets
position, grouping, and one squared corner do the work, so a thread reads as a
conversation at arm's length. Photos become the bubble, video becomes a poster
with an honest play control, files become compact cards, and the composer shows
what you are about to send. The result is quieter, denser where it matters, and
premium without imitating any one messenger: neutral ground, warm text, one
brass signal, nothing else.
