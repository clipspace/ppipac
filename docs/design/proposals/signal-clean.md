#Co-created by ai DeepSeek V4.1 Flash 1017

# Signal-clean

A dark, neutral, tool-like chat surface. Charcoal ground, white text, bubbles with
tails, and exactly one hue that never appears unless it means something. No green,
no gradients, no shadows, no decoration.

---

## 1. Design principles

- **The ground is a stage, not a colour.** `#0D0F11` carries no brand. Everything
  the eye lands on is content: text, media, a name, a time. If a surface is not
  carrying information, it gets no fill.
- **Shape before colour.** Direction is read from alignment and a tail; unread from
  a badge; failure from a word plus an icon. A monochrome screenshot must still be
  fully understandable. Colour is a second cue, never the only one.
- **One hue, one job.** Blue means *interactive or waiting for you*: unread count,
  links, read ticks, focus, the active reply/edit strip. Green means *succeeded*.
  Red means *failed or destructive*. Nothing else is coloured.
- **Hierarchy is typographic, not ornamental.** Four weights and eight steps do
  the work that borders, cards, and shadows do today. Metadata is 11 pt and quiet;
  message text is 16/23 and unmistakable.
- **Privacy is stated, not sold.** The server-local note is a one-time system line
  inside the conversation, not a permanent banner. View-once states are explicit
  and plain. The UI never pretends a feature exists.

---

## 2. Tokens

All values are solid hex, no alpha except where noted. The theme stays dark-only.
Contrast ratios are measured WCAG 2.1 against the stated background.

| Token | Hex | Role | Contrast |
|---|---|---|---|
| `ground` | `#0D0F11` | App background, chat canvas, full-screen viewer fallback | — |
| `surface` | `#14171A` | Header, composer, sheets, day pills, chat-list rows | 1.1:1 vs ground; separation by hairline, not fill |
| `raised` | `#1E2226` | Inputs, staged-attachment row, file icon tile, reaction pills | 1.2:1 vs ground; used for occlusion, not decoration |
| `bubble-in` | `#191C20` | Incoming bubble | 15.8:1 for `text`; 7.2:1 for `muted` |
| `bubble-out` | `#343A41` | Outgoing bubble | 10.6:1 for `text`; 4.8:1 for `muted`; 1.5:1 vs `bubble-in` |
| `text` | `#F4F6F7` | Message text, names, titles, icons on dark | 17.7:1 on ground; 10.6:1 on `bubble-out` |
| `muted` | `#A2A9B0` | Times, ticks, secondary meta, placeholders | 8.1:1 on ground; 4.8:1 on `bubble-out` (AA, never lower) |
| `rule` | `#2F343A` | Hairline dividers, bubble meta separators, sheet edges | 1.5:1; decorative only, never the sole boundary of a control |
| `accent` | `#8FB6FF` | Unread badge, links, read ticks, focus, reply/edit strip | 9.4:1 on ground; 5.6:1 on `bubble-out`; `ground` on accent = 9.4:1 |
| `danger` | `#FF837A` | Failed send, destructive actions, download errors | 8.0:1 on ground; 5.2:1 on `bubble-out` |
| `success` | `#65D695` | Confirmed actions, saved state, vote accepted | 10.6:1 on ground; 6.8:1 on `bubble-out` |

Supporting tokens (not new meanings, just work surfaces):

| Token | Hex | Use |
|---|---|---|
| `ruleStrong` | `#666D75` | 1 pt control outlines, selected chip edge, focus ring. 3.7:1 on ground, 3.4:1 on surface |
| `accentWash` | `#1B2738` | Background of "mine" reaction pill, 700 ms search-jump flash |
| `dangerWash` | `#2A1A1B` | Failed-bubble meta strip (optional); text stays `danger` |
| `successWash` | `#14251C` | Success toast background only |
| `scrim` | `#0D0F11E6` | Duration chip, viewer chrome, sheet backdrop basis |
| `highlight` | `#8FB6FF24` | Transient 14% accent flash behind a jumped-to message |

Rules of use:

- `accent` is never a large fill. The only accent-filled shapes allowed are the
  20 pt unread badge, the 40 pt send button when enabled, and 2 pt progress fills.
- Sender identity is **not** hue-coded. Names are `muted` at 600 weight; grouping
  and avatar position do the identification.
- No shadows. Elevation is a one-step surface change plus a hairline.
- No gradients. The only overlay is a flat scrim behind white glyphs on media.

Brass is removed from chat deliberately. A warm metal accent on charcoal reads
as decoration, collides with the amber convention for warnings, and cannot be
distinguished from "selected" at a glance. The cold blue is unambiguous for
interaction, and it is the only chroma left in the conversation surface.

---

## 3. Type, spacing, radius

**Font:** Instrument Sans (already bundled). Keep `Bricolage Grotesque` for
onboarding/empty-state display only; it never appears in chat, chat rows, or sheets.
Times, counts, and durations use `fontVariant: ["tabular-nums"]`.

| Role | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|
| `display` | 28 / 34 | 700 | −0.6 | Empty states, one per screen |
| `title` | 20 / 26 | 600 | −0.2 | Sheet titles |
| `header` | 17 / 22 | 600 | −0.1 | Chat header, sheet section headers |
| `message` | 16 / 23 | 400 | 0 | Bubble text, composer input |
| `body` | 15 / 21 | 400 | 0 | Buttons, menu rows, empty-state body |
| `name` | 13 / 17 | 600 | 0 | Sender name, file name, chat title in list |
| `caption` | 12 / 16 | 400 | 0 | Reply snippet, viewer subtitle, file meta |
| `micro` | 11 / 14 | 500 | +0.2 | Time, ticks, day pill, unread count, badges |

Minimum text size is 11 pt. Nothing informational goes below it. Text scales with
the OS setting; bubble height is content-driven, never fixed.

**Spacing scale (pt):** `2, 4, 8, 12, 16, 20, 24, 32, 40`.
Semantic use: 2 gap between consecutive bubbles; 8 bubble inner padding (text
only uses 14 × 9); 12 chat gutter and group gap; 16 list/sheet gutter; 24 around
day separators; 32/40 between empty-state blocks.

**Radius scale (pt):**

| Token | Value | Use |
|---|---|---|
| `bubble` | 18 | All bubble corners |
| `bubbleTail` | 4 | The one corner where the tail meets the bubble |
| `chip` | 10 | Staged thumb, file icon tile, reply block |
| `media` | 14 | Inline photo/video inside a bubble |
| `sheet` | 20 | Bottom sheets |
| `input` | 22 | Composer field (pill) |
| `control` | 12 | Icon buttons, small cards |
| `pill` | 999 | Day pill, reaction pill, unread badge |

**Layout constants:** touch target 44 pt everywhere (visual size may be smaller,
hit area may not); bubble max width `min(78% of list width, 520 pt)`; media max
`288 × 360 pt`; composer input `44–132 pt` tall; chat header 56 pt; chat row 72 pt;
list gutter 16 pt; chat gutter 12 pt.

---

## 4. Wireframes

Width represents a 390 pt phone. `╰ ╯` mark the 4 pt tail corner; the small wedge
is the SVG tail.

### 4.1 One-to-one chat

```text
┌────────────────────────────────────────┐
│ ‹   Maya Chen                     ⌕  ⋯ │ 56 pt
│     WhatsApp · work                    │
├────────────────────────────────────────┤
│                 Today                  │ day pill
│                                        │
│ ╭──────────────────────────╮           │
│ │ Did the keys get handed  │           │
│ │ over?                    │           │
│ ╰──────────────────────────╯           │
│ ╭────────────────────╮                 │
│ │ Yes — 14:00. All   │                 │
│ │ good.              │                 │
│ ╰────────────────────╯                 │
│                      ╭───────────────╮ │
│                      │ Great. I'll   │ │
│                      │ update the    │ │
│                      │ doc.          │ │
│                      ╰───────────────╯ │
│                      ╭───────────────╮ │
│                      │ Thanks        │ │
│                      │     18:42  ✓✓ │ │
│                      ╰───────────────╯ │
├────────────────────────────────────────┤
│  +   Message                        ↑  │ 44 pt
└────────────────────────────────────────┘
```

One-to-one has **no sender names and no avatars**. The header is the identity.

### 4.2 Group chat with sender grouping

```text
┌──────────────────────────────────────────┐
│ ‹   Studio (4)                    ⌕  ⋯   │
│     3 online                             │
├──────────────────────────────────────────┤
│                                          │
│  ◯A  Alice                               │
│ ╭────────────────────────╮               │
│ │ The roof shots are in. │               │
│ ╰────────────────────────╯               │
│ ╭────────────────────────╮               │
│ │ Second batch attached  │               │
│ │                 18:04  │               │
│ ╰────────────────────────╯               │
│                                          │
│  ◯B  Bob                                 │
│ ╭────────────────────────╮               │
│ │ These two are sharp.   │               │
│ ╰────────────────────────╯               │
│ ╭────────────────────────╮               │
│ │ Sending the selects    │               │
│ │               18:06    │               │
│ ╰────────────────────────╯               │
│                                          │
│                 ╭──────────────────────╮ │
│                 │ Perfect, thanks      │ │
│                 │     18:07  ✓✓        │ │
│                 ╰──────────────────────╯ │
│                                  ╭─────╮ │
│                                  │ 👍 2 │ │
│                                  ╰─────╯ │
│                                          │
├──────────────────────────────────────────┤
│ +   Message                        ↑     │
└──────────────────────────────────────────┘
```

Alice's two messages form one group: name and avatar once at the top, tail and
time only at the bottom. Bob starts a new group.

### 4.3 Photo message

```text
│ ╭──────────────────────────────╮       │
│ │ ┌──────────────────────────┐ │       │
│ │ │                          │ │       │
│ │ │      photo 288 × 192     │ │       │
│ │ │                          │ │       │
│ │ └──────────────────────────┘ │       │
│ │ Roof before the rain         │       │
│ │                    18:42  ✓✓ │       │
│ ╰──────────────────────────────╯       │
```

### 4.4 Video message

```text
│ ╭──────────────────────────────╮       │
│ │ ┌──────────────────────────┐ │       │
│ │ │         ▶ (56)           │ │       │
│ │ │  0:09                    │ │       │
│ │ └──────────────────────────┘ │       │
│ │ IMG_2041.mp4                 │       │
│ │ 0:09 · 4.2 MB      18:42  ✓✓ │       │
│ ╰──────────────────────────────╯       │
```

Tap the poster to open the OS player. There is no autoplay and no inline playback
in v1; the poster is the message.

### 4.5 Document message

```text
│ ╭────────────────────────────╮           │
│ │ ▤  contract-v3.pdf       ↓ │           │
│ │    PDF · 1.2 MB    18:42   │           │
│ ╰────────────────────────────╯           │
```

### 4.6 Composer with a staged photo

```text
├──────────────────────────────────────────┤
│ ╭──────╮  IMG_2041.jpg              ×    │ 64 pt
│ │ ▣▣▣▣ │  1.8 MB · Photo                 │
│ ╰──────╯  ▁▁▁▁▁▁▁▁▁▁▁▁▁▁ 100%            │
│                                          │
│ ┌────────────────────────────────┐  ↑    │
│ │ Add a caption…                 │       │
│ └────────────────────────────────┘       │
└──────────────────────────────────────────┘
```

The staged preview sits above the input. The caption is the input itself, not a
second field.

---

## 5. Component behaviour

### 5.1 Bubble geometry

- Incoming: left-aligned, `marginLeft: 12`, `marginRight: 56`.
- Outgoing: right-aligned, `marginLeft: 56`, `marginRight: 12`.
- `maxWidth: min(78% of list width, 520)`; `minWidth: 48`.
- Text-only padding: 14 horizontal × 9 vertical. Media bubble padding: 3 around
  the media, then 10 × 8 for the caption block; the meta line sits directly under
  the media at 8 horizontal / 3 bottom.
- Radius 18 on all corners, except the tail corner at 4. An 8 × 10 SVG tail
  (same fill as the bubble) overlaps the edge by 1 pt, bottom-aligned, pointing
  outward. The tail appears **only on the last bubble of a group**.
- Consecutive bubbles in a group: 2 pt apart. Between groups: 12 pt. Around a day
  separator: 24 pt.
- No border, no shadow. Pressed state is a 6% white overlay for 90 ms.
- Media-only bubbles keep the same max width; they do not stretch to full width.

### 5.2 Grouping rules

`lib/conversation.ts` produces two booleans per message instead of `showMeta`:

- **Same group** when all are true: same `sender_id`, same `direction`, same
  calendar day, gap ≤ 5 minutes, neither message is `kind: "system"`.
- `isGroupStart` (oldest in group): show sender name in groups and a 24 pt avatar
  aligned to the bubble's bottom edge. In 1:1, never show either.
- `isGroupEnd` (newest in group): show the tail, the time, and outgoing ticks.
- Time is inside the bubble, bottom-right, 11 pt tabular `muted`. It appears on
  group end only. A media bubble always reserves the 20 pt meta line so the time
  never floats over the image.
- Edited messages add `· edited` after the time, same size, `muted`.
- A failed send always shows its own danger row regardless of grouping.
- Day separators are centred 24 pt pills on `surface`, 11 pt `muted`, no rules on
  either side.

### 5.3 Reply quote

- Sits at the top inside the bubble: 2 pt left bar `ruleStrong`, radius 10,
  background `#FFFFFF0A` (6% white) over the bubble fill, padding 8.
- Author: 12/16, 600, `text`. Snippet: 12/16, 400, `muted`, max 2 lines.
- Max height 52; never pushes the bubble wider than its normal max.
- Tapping the quote scrolls to the original and flashes it with `highlight` for
  700 ms. If the original is outside loaded history: `Original not loaded`, no tap.
- In the composer, the reply strip is 48 pt high on `raised`, with a 2 pt `accent`
  left bar and a 44 pt close target. The accent bar means "this mode is active",
  not decoration.
- Replying to media shows `Photo` / `Video` / `Document`, never a blank quote.

### 5.4 Reactions

- Pill: 28 pt high visual, radius 999, `surface` fill, 1 pt `rule` border,
  8 pt horizontal padding; emoji 13 pt, count 11 pt tabular.
- Positioned 10 pt above the bubble bottom edge, offset outward by 8 pt so it
  overlaps the bubble. Below a media bubble it sits under the meta line instead.
- "Mine" state: `accentWash` fill, 1 pt `accent` border, count `accent`. This is
  the only place a bubble-adjacent fill uses colour, and it carries state.
- More than three groups: first three plus a `+n` pill; tapping opens the full list.
- Tap toggles. Hit area is 44 pt via 8 pt vertical hitSlop. Long-press on a pill
  shows who reacted in a 44 pt-row sheet.
- Enter animation 120 ms scale 0.9 → 1; skipped under reduced motion.

### 5.5 Delivery ticks

Rendered at the end of the meta line, 14 pt icon, 3 pt gap, no text.

| Status | Glyph | Colour | Label for screen readers |
|---|---|---|---|
| `pending` | clock | `muted` | "Sending" |
| `sent` | single check | `muted` | "Sent at 18:42" |
| `delivered` | double check | `muted` | "Delivered at 18:42" |
| `read` | double check | `accent` | "Read at 18:42" |
| `failed` | alert | `danger` | "Not sent" |

- Ticks appear only on the group-end outgoing bubble, plus any failed bubble.
- If the source has no read receipts, `read` is never shown; `delivered` stays
  double-muted.
- Failed bubble gets an 11 pt `danger` row under the bubble: `Not sent · Tap to
  retry`; the whole row is a 44 pt target. It is never placed inside the bubble.
- The old "Sent/Delivered/Read" word labels are removed.

### 5.6 Long-press and swipe

- Long-press 350 ms, light haptic, bubble scales to 0.97 for 100 ms, then a sheet.
- Sheet: 20 pt top radius, `surface`, 36 × 4 grabber on `ruleStrong`, rows 52 pt.
- Quick reaction row at the top: `👍 ❤️ 😂 😮 😢 🙏`, each 44 × 44, reacts
  immediately and closes the sheet.
- Rows: Reply, Copy, Star/Unstar, Remind, Edit (own only), Delete (own only,
  `danger`), Open thread (if `thread_id`). Icons 20 pt at 1.6 stroke, labels 15/21.
- Backdrop: `#000000` at 60%; sheet enters with 220 ms translate; under reduced
  motion it fades only.
- Swipe right to reply: threshold 56 pt (up from 44), rubber-band, haptic at
  threshold, reply icon appears at 12 pt from the left. Swipe left does nothing
  in v1.

### 5.7 Header, day pill, system lines

- Header 56 pt on `ground`, one hairline `rule` at the bottom. Back 44, title
  17/22 600, subtitle 11/14 `muted`, search and more 44 each.
- Subtitle: `WhatsApp · work`, then `· typing` or `· online` in the same line.
  Presence is a word, not a coloured dot.
- Day pill: 24 pt high, 10 pt horizontal padding, `surface`, 11 pt `muted`.
- System messages: centred, max 280 pt, 11/14 `muted`, no side rules, 24 pt
  vertical padding. No colour.
- The permanent server-local banner in the chat is deleted; it becomes one
  dismissible system pill at the top of the history the first time the chat opens.

---

## 6. Media rules

All media lives inside the bubble. The bubble does not become a card.

### 6.1 Image

- Fit within `288 × 360 pt`, preserving aspect: width = min(288, 360 × aspect),
  height = width / aspect, then clamp height to 120–360. Unknown aspect uses 4:3.
- Extreme panoramas crop with `contentFit: cover`; everything else is exact-fit.
- Radius 14 inside the 3 pt bubble padding. Caption 10 × 8 below. No caption:
  20 pt meta strip still sits under the image.
- Loading: `raised` block, 20 pt `accent` spinner. Failure: `Photo unavailable`
  plus a 44 pt `Try again` button. The dashed fallback box is deleted.
- Tap opens the full-screen viewer. Alt text is the caption or `Photo from Maya`.

### 6.2 Video

- Poster: `thumbnail_available` image, same 288 × 162 (16:9) box, radius 14.
  Without a poster: `#1A1D20` frame with a 56 pt centred play circle
  (`scrim` fill, white glyph).
- Duration chip bottom-left: 20 pt high, 6 pt padding, radius 4, `scrim` fill,
  11 pt tabular white, e.g. `0:09`. This flat scrim is functional contrast, not a
  decorative gradient.
- Under the poster: filename 13/18 600 (one line) and `0:09 · 4.2 MB` in 11/14
  `muted`, merged with the time line.
- Tap downloads then hands the file to the OS player/share sheet. While opening,
  the chip reads `Opening…`; failure shows `Couldn't open · Retry` in `danger`.
- No autoplay, no inline player. If `expo-video` is added later, the poster is
  replaced in place and the duration chip remains.

### 6.3 Audio

- 260 × 56 card inside the bubble: 36 pt play/pause circle on `text` fill with a
  `ground` glyph; 28 static waveform bars (2 × 18, `ruleStrong` unplayed,
  `accent` played); elapsed / total 11 pt tabular (`0:04 / 0:12`); 1× speed
  button 32 pt.
- Playback uses `expo-audio` on the downloaded local file. The waveform is a
  static signature, not fake progress; only the played portion fills.
- If playback cannot start: replace the controls with a 44 pt `Open in audio app`
  row. Never show a play button that does nothing.
- Transcript (when supplied): `Transcript` 12/16 600, body 13/18 `muted`, max 4
  lines with a `Show more` 44 pt row. No "supplied by the bridge" chip in the
  bubble; that belongs in details.
- The old "Voice note · open in your audio app" footer is deleted.

### 6.4 Document

- 260 × 64, padding 10: 40 pt icon tile (`raised`, radius 10, document icon 20),
  10 pt gap, filename 14/18 600 one line, meta 11/14 `muted` as
  `PDF · 1.2 MB`. Trailing 20 pt download icon, `muted`.
- Extension is derived from the filename's last segment, uppercased, max 5 chars;
  if absent, use the kind label (`Document`).
- Whole row is the tap target (min 44). Downloading: trailing icon becomes a 20 pt
  determinate ring in `accent`, meta reads `Downloading 42%` in `accent`.
- Success opens the share sheet. Failure: `Couldn't open · Retry` in `danger`,
  replacing the meta line. No border-only file cards floating on the canvas.

### 6.5 Full-screen viewer

- Background `#000000`, light status bar. Top chrome 56 pt: close 44 at left,
  title `Maya Chen` 13/18 600, subtitle `18:42 · 1 of 3` 11/14 `#A2A9B0`.
- Media `contain` with 12 pt padding. Bottom chrome 44 pt: `1.2 MB · 3024 × 4032`
  left, Share 44 right.
- Chrome hides 3 s after a tap; any tap restores it. Swipe down > 120 pt or
  velocity > 800 dismisses with a functional backdrop fade. No decorative blur.
- Albums: horizontal paging, three dots max, `accent` active dot.
- **No pinch zoom in v1.** `expo-image` cannot zoom and adding a gesture stack is
  out of scope. Double-tap does nothing; do not imply zoom with a hint.
- View-once keeps its own opaque card: 44 pt `Open once` button, `eye` icon,
  text "Opening consumes it. Screenshots cannot be prevented." After opening:
  `Opened` in `muted` and no thumbnail.

---

## 7. Composer

Anatomy, top to bottom:

1. **Top hairline** `rule` (1 pt). Root background `surface`, 8 pt top padding,
   8 pt horizontal, bottom `max(safe-area inset, 8)`.
2. **Reply/edit strip** (when active): 48 pt, `raised`, radius 10, 2 pt `accent`
   left bar, title 12/16 600, snippet 12/16 `muted` one line, 44 pt close.
3. **Staged attachment** (when present): 64 pt row, 8 pt gap, 56 × 56 thumb
   radius 10, name 13/18 600 one line, meta 11/14 `muted` (`1.8 MB · Photo`),
   44 pt remove target containing a 24 pt circle on `raised` with a 12 pt close.
   For a document, the thumb is a 56 pt `raised` tile with a 24 pt document icon.
4. **Upload progress**: 2 pt full-width track `rule`, `accent` fill, 11 pt
   `Uploading 42%` under the staged row. Cancel appears as a 44 pt text action.
5. **Input row**: attach 44; field `raised`, radius 22, min 44 / max 132, padding
   12 horizontal × 10 vertical, text 16/23 `text`, placeholder `muted`; send 40
   circle. Row gap 8.
6. **Send button**: enabled = `accent` fill, 20 pt `arrowUp` in `ground`; disabled
   = `raised` fill, `muted` glyph, 40% opacity; 44 pt hit area. When the field is
   empty, no attachment, and voice is available, the mic button occupies the same
   40 pt slot. The clock (schedule) stays 44 pt to the left of send.
7. **Attach sheet** (replaces the inline Photo/File/Voice text row): 20 pt radius,
   rows 56 pt: Photo, File, Voice note, plus a `View once` toggle row when the
   source allows it. No checkbox under the input.

Staged flow:

- Pick a photo → upload starts immediately → thumb shows local preview with a
  `scrim` overlay and 20 pt spinner → at 100% the overlay clears and the row
  becomes `1.8 MB · Photo`.
- The input placeholder switches from `Message` to `Add a caption…` while an
  attachment is staged. Caption is optional.
- Remove (`×`) clears the staged item and the view-once flag, keeps the caption.
  No confirmation; the item was never sent.
- Send is enabled when `text.trim()` is non-empty **or** a staged item exists.
  Sending clears both, keeps the keyboard open, fires a light haptic, and inserts
  the optimistic bubble immediately. The optimistic bubble uses the local thumb,
  not the "Sending attachment…" text.
- If upload failed, the staged row stays with `Couldn't upload · Retry` in
  `danger`; Send is disabled until retried or removed.
- One attachment in v1. The row is specified to become a 56 pt horizontal strip
  with a `+n` counter when `media_ids` accepts more than one; no layout change.

---

## 8. Changes per existing component

| File | Concrete change |
|---|---|
| `lib/theme.ts` | Replace the racing-green palette with the 11 required tokens + supporting set. Keep one `colors` object export, but rename keys to semantic names (`paper` → `ground`, `paperRaised` → `raised`, `paperSunk` → `surface`, `ink` → `text`, `moss` → `muted`, `signal` → `accent`, `wash` → `raised`, `edge` → `ruleStrong`) and update every import in the same batch. No compatibility aliases: a stale green token must not survive. Delete `spine`, `spineInk`, `spineSoft`, `spineSignal`. Change `radius` to `{bubble: 18, tail: 4, chip: 10, media: 14, sheet: 20, input: 22, control: 12, pill: 999}`. Keep `type`, but add `name: 13` and change `message` to 16; `micro` stays 11. Add `layout.bubbleMaxWidth = "78%"`, `layout.mediaMax = 288`. |
| `lib/conversation.ts` | Replace `showMeta` with `isGroupStart` and `isGroupEnd`. Compute both in `buildConversationItems`: group on same sender/direction/day and ≤ 5 min; `isGroupStart` on the oldest, `isGroupEnd` on the newest. Export a pure `sameGroup(a, b)` helper for tests. Keep `GROUP_WINDOW_MS`. |
| `components/message-row.tsx` | Remove the full-width `plane`, the left-border outgoing treatment, and per-message meta. Render a bubble `View` aligned by direction with maxWidth 78%, radius 18/4, optional SVG tail on `isGroupEnd`. Move sender name, time, edited and ticks into a single 20 pt meta line inside the bubble; show the name only on `isGroupStart` and only in groups. Put reactions in an absolutely-positioned row overlapping the bubble bottom. Failed row moves outside the bubble. Keep swipe-to-reply but raise threshold to 56. Keep accessibility labels, but read the full timestamp, edited state and status once. Delete `styles.plane`, `styles.outgoing`, `styles.highlighted` border, `styles.groupStart`, `styles.reactionMine` (replace with accent pill), `styles.threadLink` height 34. |
| `components/media-view.tsx` | Render image/video inside the bubble as a 14-radius preview, never a bordered file card. Use the aspect-fit clamp (288 × 360) instead of fixed 288 × 120–300. Add the 56 pt play circle, duration chip and filename/meta line for video. Replace the audio branch with the new player or `Open in audio app` fallback. Rebuild the document branch as the 260 × 64 row with extension + size, progress state and danger retry. Replace the `Modal` paper viewer with the black viewer spec, keep view-once gating. Delete `mediaFallback` dashed box, `file` border card, `once` left-border card, `playBadge` 28 pt badge, and the `wrap` bottom margin. |
| `components/voice-note.tsx` | Rebuild as the 56 pt player: 36 pt play/pause, 28-bar waveform with real played fill, elapsed/total, speed. Remove the bordered card, the "open in your audio app" footer, and the transcript footer duplication. Keep the transcript, but collapse it behind a 44 pt `Transcript` row and render it at 13/18 `muted`. If playback is unavailable, render the single `Open in audio app` row instead of fake controls. |
| `components/composer.tsx` | Extend `Staged` with `localUri` and `kind` so the row can show a real 56 pt thumbnail. Replace the 24 pt flat `staged` row with the 64 pt row + remove + progress + caption placeholder. Delete the inline `attachMenu` text row; open the 3-row attach sheet instead. Move `viewOnce` from the always-visible checkbox row into that sheet and show a `1×` badge on the thumb. Restyle input to `raised` radius 22, send to a 40 pt accent circle, and the root to `surface` + hairline. Delete `localNote`, `onceRow`, `checkbox`, `sendDisabled` border box, and the old `rule` colour. |
| `app/(app)/chat/[id].tsx` | Header to 56 pt: back 44, title 17/22 600, subtitle 11 `muted`, search/more 44; hairline only. Delete the permanent `localBanner`; inject a one-time system item instead. Day separator becomes a 24 pt pill with no side rules. Remove the brass selection colour from search (`accent` instead). Keep list inverted, `contentContainerStyle` top padding 8, but set the list background to `ground`. Skeleton bars use `raised`, not `rule` at 45% opacity. |
| `components/chat-row.tsx` | Keep 72 pt row, but background `ground`, pressed `surface`, separator inset 76 pt starting after the avatar. Avatar 44 on `raised`, initials `muted` 600. Unread badge 20 pt `accent` fill with `ground` text; title 600 only when unread. Time and source tag stay `muted`, source tag becomes a plain 18 pt `ruleStrong` text mark (no coloured disc). Remove the permanent row fill and the brass draft colour; drafts use `muted` with a `Draft` 600 prefix. |
| `components/poll-card.tsx`, `components/message-actions-sheet.tsx`, `components/ui/button.tsx`, `components/ui/notice.tsx` | Token pass only: replace `paper/ink/moss/signal/edge` with the new names; set sheet radius 20, menu rows 52, icon buttons 44. Poll bars become `rule` track + `accent` fill; the winning option is not colour-coded, it gets a `✓` and 600 weight. No layout redesign in this batch. |

**Delete outright**

- Green palette keys and every `spine*` token.
- Full-width row backgrounds, left borders, and the `wash` highlight border.
- Repeated sender/time on every message; the "Sent/Delivered/Read" text labels.
- The dashed media fallback, bordered file card, and left-border view-once card.
- The inline attach text menu, the always-on view-once checkbox row, and the
  "Sending attachment…" placeholder bubble.
- The permanent server-local banner in the chat.
- The 28 pt play badge, the 30 pt voice play circle, and any border radius of 2.
- Brass `signal` used for links, labels, focus, and unread; brass survives only
  in onboarding assets if they are not in this batch.

---

## 9. Self-critique

**Weakness 1 — the two bubble fills are close (1.5:1).** In sunlight, at low
brightness, or for a user with reduced contrast sensitivity, `#191C20` and
`#343A41` may read as the same block, leaving alignment alone to carry direction.
That is a real failure mode for a chat app used outdoors.
*Mitigation:* direction is already redundantly encoded by alignment, tail side,
and avatar/name position; never use fill alone in tests. Ship a grayscale
screenshot check (Android emulator, saturation 0) for every message state. If
device feedback still shows ambiguity, raise `bubble-out` to `#383E45` and
re-check: `text` is 10.0:1 and `muted` is 4.55:1, both still AA for normal text.
Do not add a coloured outline to compensate.

**Weakness 2 — minimal chrome hides affordances.** With no cards, no shadows, and
only one accent, tappable things (reply quote, time, file row, reaction pill) can
look like static text, especially for new users. The design is calm at the cost of
discoverability.
*Mitigation:* every tappable text gets an explicit state: links are underlined,
the file row has a trailing download glyph, the reaction pill has a border, the
quote gets a press overlay and a 44 pt row. Long-press is taught once by a
one-time system line in an empty chat (`Long-press a message for actions`), not by
permanent hint text. The accessibility labels state the action, and the first-run
coach mark is dismissible and never returns.

A smaller known trade-off: removing the brass identity makes ppipac look less
"branded" in the chat itself. That is intentional — the brand lives in onboarding
and the lock screen; the conversation should look like a tool the owner trusts.

---

## 10. Why this beats the current design

The current screen spends its strongest signals on decoration: a green ground that
lowers text contrast, brass used for links and unread alike, and full-width rows
with a left border that make every message look like a form entry. Sender and time
repeat on every line, so the actual message is the third thing the eye reads, and
videos/documents collapse into bordered file cards that hide the content the user
was sent. Signal-clean removes all of that: a neutral charcoal ground pushes body
text to 17.7:1, bubbles restore the social geometry people already understand
(left/right, tail, grouping), inline posters make media recognisable before a tap,
and the single accent makes "unread", "read", and "tap me" instant while danger
and success stay reserved for failure and confirmation. It is calmer because there
is less to parse, and more trustworthy because every colour and every line on
screen means exactly one thing.
