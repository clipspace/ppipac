#Co-created by ai DeepSeek V4.1 Flash 1017

# Ink + One Blue

Proposal for the December 2026 mobile chat refresh. Dark only. Every number in
this document is a decision, not a range.

Scope: `chat/[id].tsx`, `message-row.tsx`, `media-view.tsx`, `voice-note.tsx`,
`composer.tsx`, `chat-row.tsx`, `lib/theme.ts`, and the grouping helpers in
`lib/conversation.ts`. Sheets keep their layout and inherit the tokens only.

---

## 1. Design principles

- **The conversation is the only lit surface.** Ground is near-black and nearly
  colourless. Chrome sits one step up; bubbles two steps up. No accent, logo or
  pattern in empty space. The eye lands on content, not on the frame.
- **Colour carries exactly one meaning: mine.** Blue means "sent by you" and
  nothing else. Links are blue because they are actionable. Everything else —
  names, times, ticks, metadata — is white at reduced opacity. A conversation
  with no outgoing messages has no blue on it at all.
- **Geometry separates; rules do not.** No full-width rules between messages, no
  left borders, no box inside a box. Gaps (3 pt inside a group, 12 pt between
  groups) and bubble shape carry the structure. A hairline is a last resort.
- **Media is the message.** A photo gets 68 % of the width and the best corner
  radius in the system. Text bubbles shrink to content; media bubbles do not
  shrink below a legible size.
- **Dense, not cramped.** 16/22 body, 12 pt gutters, 3 pt in-group gaps. It
  should feel like a tool opened forty times a day. Every tap target is ≥ 44 pt
  even when it looks smaller.

Non-goals: no light theme, no glass, no gradients except the media scrim, no
per-sender colours, no display face inside the conversation.

---

## 2. Tokens

Hex values are final. Contrast ratios are measured WCAG 2.1 contrast against the
surface named in the last column (composite values for alpha tokens, over
`ground`).

| Token | Hex | Use | Contrast |
| --- | --- | --- | --- |
| `ground` | `#0B0C0E` | App background, chat list, conversation ground | text on it: **18.4:1** |
| `surface` | `#141619` | Header, composer, sheets, selected row | text on it: **17.1:1** |
| `raised` | `#23262C` | Staged chips, file cards, quote strips, reaction pills, attach panel | text on it: **13.9:1** |
| `bubbleIn` | `#1C1F24` | Incoming bubble fill | text on it: **15.5:1** |
| `bubbleOut` | `#1558BD` | Outgoing bubble fill, only | `#FFFFFF` on it: **6.7:1** |
| `text` | `#F7F8FA` | Primary text, icons on dark | on ground: **18.4:1** |
| `muted` | `#9AA0A8` | Times, sender names, previews, placeholders, inactive icons | on ground **7.4:1**, on `bubbleIn` **6.3:1** |
| `rule` | `rgba(247,248,250,0.07)` | Hairlines only: header edge, sheet edge, card dividers | decorative, never text |
| `accent` | `#6BA6FF` | Links, send button, unread count, active state, focus ring | on ground **7.9:1**, on `raised` **6.0:1** |
| `danger` | `#FF6B6B` | Failed send, destructive actions, error text | on ground **7.1:1** |
| `success` | `#43D17A` | Online dot, delivered state in lists, success toast | on ground **9.9:1** |
| `ruleStrong` | `rgba(247,248,250,0.14)` | 1 px edges that must be visible (play ring, selected quote bar) | decorative |

Derived tokens, declared once and never re-inlined:

| Token | Value | Use |
| --- | --- | --- |
| `onAccent` | `#FFFFFF` | Text and ticks inside `bubbleOut` (6.7:1) |
| `onAccentMuted` | `rgba(255,255,255,0.80)` | Time inside `bubbleOut` (5.0:1) |
| `onAccentLink` | `#FFFFFF` + underline | Links inside outgoing bubbles; `accent` would drop to 2.7:1 |
| `accentSoft` | `rgba(107,166,255,0.14)` | Reply-jump highlight, pressed reaction of mine |
| `scrim` | `rgba(11,12,14,0.66)` | Play badge, media timestamp, viewer chrome |
| `viewer` | `#000000` | Full-screen viewer ground |
| `failedWash` | `rgba(255,107,107,0.12)` | Background of the failed-send row under a bubble |

Rules:

- `muted` is the floor for any text. Never render text in `rule`, `accentSoft`
  or `scrim`.
- Inside `bubbleOut`, only three inks exist: `onAccent`, `onAccentMuted`,
  `onAccentLink`. No `accent`, no `muted`, no `danger`.
- `success` is a 6 pt dot or a tick, never a sentence.
- The old names stay as aliases for one release so untouched screens do not
  break: `paper→ground`, `paperRaised→surface`, `paperSunk→ground`,
  `ink→text`, `moss→muted`, `signal→accent`, `wash→raised`. `spine*`, `edge`
  and `ruleStrong` (old value) are deleted after the periphery pass.
- `ruleStrong` changes meaning: it is now an alpha white, not `#F2EDE033`.

---

## 3. Type, space, radius

Fonts stay: Instrument Sans for everything in chat, Bricolage Grotesque only
outside the conversation (onboarding, settings headings). Sizes in pt/dp.

| Role | Family / weight | Size | Line | Tracking |
| --- | --- | --- | --- | --- |
| Screen title | Instrument Sans 600 | 17 | 22 | -0.2 |
| Sheet title | Instrument Sans 600 | 20 | 26 | -0.3 |
| Bubble body | Instrument Sans 400 | 16 | 22 | 0 |
| Bubble link | Instrument Sans 500 | 16 | 22 | 0 |
| Sender name | Instrument Sans 600 | 12.5 | 16 | 0 |
| Bubble time / ticks label | Instrument Sans 400, tabular | 11 | 14 | 0 |
| Day separator | Instrument Sans 500 | 11.5 | 14 | +0.3 |
| Reply author | Instrument Sans 600 | 12 | 15 | 0 |
| Reply body | Instrument Sans 400 | 13 | 17 | 0 |
| File name | Instrument Sans 500 | 14 | 18 | 0 |
| File meta | Instrument Sans 400 | 11.5 | 15 | 0 |
| File extension | Instrument Sans 700 | 10 | 12 | +0.4 |
| Chip / caption meta | Instrument Sans 400 | 12 | 15 | 0 |
| Button label | Instrument Sans 600 | 15 | 20 | 0 |
| Composer input | Instrument Sans 400 | 16 | 22 | 0 |
| Badge count | Instrument Sans 700 | 10.5 | 12 | 0 |
| Chat list title | Instrument Sans 600 (unread) / 400 | 15.5 | 20 | 0 |
| Chat list preview | Instrument Sans 400 | 13.5 | 18 | 0 |
| Chat list time | Instrument Sans 400, tabular | 11.5 | 15 | 0 |

Line-height floor: 1.35×. Body text is never below 16 pt except metadata.
`allowFontScaling` stays on; the layout must survive 1.3× without clipping
(short labels and single-line truncation, no fixed heights on text rows).

Spacing scale (only these values; no 5, 7, 9, 11, 13):

`2 · 4 · 6 · 8 · 10 · 12 · 16 · 20 · 24 · 32 · 40`

| Use | Value |
| --- | --- |
| Screen gutter (list edge → bubble) | 12 |
| In-group vertical gap | 3 |
| Between groups / senders | 12 |
| Around day separator | 24 above, 12 below |
| Bubble horizontal padding | 12 |
| Bubble top padding | 8 (text), 0 (media flush) |
| Bubble bottom padding | 6 |
| Composer outer padding | 8 top, 12 sides, 8 bottom + safe area |
| Header height | 56 |
| Chat row height | 72 (min) |
| Sheet padding | 20 |

Radius scale:

| Token | Value | Applies to |
| --- | --- | --- |
| `rTail` | 6 | One corner of the last bubble in a group |
| `rBubble` | 18 | Every bubble, media frame, thumbnail |
| `rCard` | 14 | File card, audio card, generated video poster |
| `rQuote` | 8 | Reply quote inside a bubble |
| `rChip` | 10 | Staged chip, extension tile |
| `rControl` | 12 | Attach panel, small surfaces |
| `rInput` | 22 | Composer pill |
| `rCircle` | 999 | Send button, play button, avatars, badges |
| `rSheet` | 20 | Top corners of every sheet |

The old 2 pt radii are gone. Nothing in the chat is square except the 2 pt
progress bar and the 3 pt tail marker in ASCII form.

---

## 4. Wireframes

Legend: `◣` = 6 pt tail, bottom-left (incoming); `◢` = 6 pt tail, bottom-right
(outgoing); `◍` = 30 pt avatar, bottom-aligned with the group's last bubble;
`░░` = photo; `▒▒` = video poster; `⊕` = 44 pt attach button.
One horizontal cell ≈ 6 dp on a 360 dp phone.

### 4.1 One-to-one chat

```
┌──────────────────────────────────────────────────────┐
│  ‹     Mia                                      ⌕  ⋯ │
│        Telegram · @mia · online                      │
├──────────────────────────────────────────────────────┤
│                                                      │
│                        ┌───────────────────────────┐ │
│                        │ thursday?                 │ │
│                        └───────────────────────────┘◢│
│                                                      │
│  ┌──────────────────────────────┐                    │
│  │ thursday works. i'll bring   │                    │
│  │ the wine                     │                    │
│  └──────────────────────────────┘                    │
│                                                      │
│  ┌────────────────────────────────────┐              │
│  │ dinner at ours, 8?                 │              │
│  │ thursday is better                 │              │
│  │                             19:04  │              │
│  └────────────────────────────────────┘◣             │
│                                                      │
│                        ┌─────────────────────────┐   │
│                        │ thursday then           │   │
│                        │            19:05 ✓✓     │   │
│                        └─────────────────────────┘◢  │
│                                                      │
├──────────────────────────────────────────────────────┤
│  ⊕   Message…                                  ( ↑ ) │
└──────────────────────────────────────────────────────┘
```

Note: the two incoming bubbles form one group (same sender, 2 min apart) — only
the last carries the time and the tail. No sender name in a 1:1.

### 4.2 Group chat with sender grouping

```
┌──────────────────────────────────────────────────────┐
│  ‹     Team standup · 6                      ⌕  ⋯    │
│        Telegram · 6 people                           │
├──────────────────────────────────────────────────────┤
│                                                      │
│                  Thursday, 4 December                │
│                                                      │
│  ┌───────────────────────────┐                       │
│  │ Ana                       │                       │
│  │ build is green            │                       │
│  └───────────────────────────┘                       │
│  ┌─────────────────────────────────┐                 │
│  │ deploy at 10                    │                 │
│  └─────────────────────────────────┘                 │
│ ◍┌──────────────────────────────────┐                │
│  │ and staging is up too            │                │
│  │                           09:12  │                │
│  └──────────────────────────────────┘◣               │
│                                                      │
│                        ┌───────────────────────┐     │
│                        │ nice                  │     │
│                        │              09:14 ✓✓ │     │
│                        └───────────────────────┘◢    │
│                                                      │
│  ┌────────────────────────┐                          │
│  │ Jo                     │                          │
│  │ lunch?                 │                          │
│  │                11:58   │                          │
│  └────────────────────────┘◣                         │
└──────────────────────────────────────────────────────┘
```

Rules visible here: name on the first incoming bubble only; one avatar per
group; outgoing bubbles are never labelled; the second sender starts a new
group with 12 pt of air and its own name.

### 4.3 Photo message

```
│                        ┌──────────────────────┐      │
│                        │░░░░░░░░░░░░░░░░░░░░░░│      │
│                        │░░░░░░░░░░░░░░░░░░░░░░│      │
│                        │░░░░░ 4:5 photo ░░░░░░│      │
│                        │░░░░░░░░░░░░░░░░░░░░░░│      │
│                        │░░░░░░░░░░░░░░░░░░░░░░│      │
│                        ├──────────────────────┤      │
│                        │ the light here       │      │
│                        │              19:22 ✓✓│      │
│                        └──────────────────────┘◢     │
```

Flush media on top (18 pt radius on the three top corners), caption in the
bubble fill, tail on the caption's bottom-right. No border, no frame, no
"IMAGE" chip.

### 4.4 Video message

```
│  ┌────────────────────────────┐                      │
│  │▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒│                      │
│  │▒▒▒▒▒▒▒▒▒  ( ▶ )  ▒▒▒▒▒▒▒▒▒▒│  52 pt play          │
│  │▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒│                      │
│  │ 0:14                19:31  │  duration · time     │
│  └────────────────────────────┘◣                     │
```

Poster is the thumbnail; duration pill bottom-left; time bottom-right over a
24 pt scrim. Tap opens the OS player; there is no in-app decoder yet.

### 4.5 Document message

```
│                ┌──────────────────────────┐          │
│                │ ┌────┐                   │          │
│                │ │PDF │  invoice-12.pdf   │          │
│                │ └────┘  PDF · 248 KB  ↓  │          │
│                │                  19:31 ✓✓│          │
│                └──────────────────────────┘◢         │
```

Card sits inside the bubble, 64 pt tall, `raised` fill with no stroke, 40 pt
extension tile on the left, download glyph on the right.

### 4.6 Composer with a staged photo

```
├──────────────────────────────────────────────────────┤
│  ⊕  ┌────────┐                                       │
│     │░░░░░░░░│  Photo · 1.8 MB                 ⊗     │
│     │░░░░░░░░│  ☐ View once · server keeps a copy    │
│     └────────┘                                       │
│     ┌───────────────────────────────┐        ( ↑ )   │
│     │ Add a caption…                │                │
│     └───────────────────────────────┘                │
└──────────────────────────────────────────────────────┘
```

The strip is 72 pt tall, the thumbnail 56 × 56 with a 20 pt remove badge
(44 pt hit area), and the caption is the normal input with a different
placeholder. The send button is a 44 pt circle.

---

## 5. Bubble and row behaviour

### Geometry

- Text bubble max width: `min(0.76 × usableWidth, 480)`, where
  `usableWidth = screenWidth − 24`. On a 360 dp phone that is 255 dp.
- Media bubble max width: `min(0.68 × screenWidth, 340)`; the media frame
  inside it is `min(0.68 × screenWidth, 320)` and never narrower than 180.
- Incoming left edge: 12 dp (1:1) or 12 + 42 dp when the chat is a group and
  the sender column exists (30 avatar + 12 gap). Outgoing right edge: 12 dp.
- A one-line bubble is 44–52 dp tall: 8 top + 22 line + 2 + 14 time + 6 bottom.
- Bubbles are hugging (`alignSelf: flex-start|flex-end`), never full width.

### Grouping (the whole rule set)

A new group starts when any of these is true:

1. direction changes (`incoming ↔ outgoing`);
2. `sender_id` changes;
3. the day changes;
4. the gap to the previous message exceeds **5 minutes**;
5. the previous message is a `system` notice, a poll, or a deleted stub;
6. the message has `reply_to` (a quote is always visually separate).

Inside a group:

- vertical gap **3 dp**, no meta, no avatar, no tail;
- the **last** bubble gets `rTail` (6 dp) on the outer bottom corner, the time
  row, and (outgoing) the delivery ticks;
- incoming groups in a group chat show the sender name **once**, on the first
  bubble, 12.5/16 semibold, `muted`; outgoing is never labelled, whatever the
  account display name is;
- one 30 dp avatar, bottom-aligned to the group's last bubble, incoming only;
- `@you` mentions flip the name to `accent` for that bubble only.

Between groups: **12 dp**. If the previous group has reactions, **18 dp** so the
pills do not collide.

`lib/conversation.ts` changes `showMeta: boolean` into
`group: "single" | "first" | "middle" | "last"` and adds `isGroupChat`; the row
derives name/avatar/time/tail from that single field. Keep `GROUP_WINDOW_MS`
at 5 minutes but export it so the tests can pin it.

### Time and delivery

- Time is **never inline with the text**. It is its own row, right-aligned,
  11/14 tabular, 2 dp below the last line, `muted` (incoming) or
  `onAccentMuted` (outgoing). This avoids text-measurement hacks and survives
  RTL and font scaling.
- Edited: append ` · edited` to the time row at 11/14, `muted`.
- Ticks are 12 × 12, 3 dp after the time, all on the outgoing side:
  - `pending` → 12 dp clock glyph at 50 % opacity, no label;
  - `sent` → single check `onAccentMuted`;
  - `delivered` → double check `onAccentMuted`;
  - `read` → double check `onAccent` (full white);
  - `failed` → no tick; a row below the bubble on `failedWash` carries
    `Not sent` (11/14, `danger`) + `Retry` (15/20, 600, `danger`, 44 dp tall,
    8 dp left padding). The bubble itself keeps its blue.
- The word "Delivered"/"Read" is deleted from the bubble. It belongs in the
  actions sheet, not next to every message.

### Reply quote

- Inside the bubble, above the body: full-width strip, `rQuote` 8, padding
  8/10, min height 34, max 2 lines of 13/17.
- Incoming strip: `raised` fill, 3 dp left bar in `accent`.
- Outgoing strip: `rgba(255,255,255,0.14)` fill, 3 dp left bar in
  `rgba(255,255,255,0.72)`; author `onAccent`, body `onAccentMuted`.
- Author line: `You` or the sender's name, 12/15, 600.
- Tap scrolls to the original and paints `accentSoft` behind it for 1.2 s.
- If the original is outside the loaded window, body reads
  "Earlier message" and the strip is not tappable (no dead affordance).

### Reactions

- One row below the bubble, pushed up 10 dp so the pills straddle its bottom
  edge; max 3 pills plus `+n`; height 26, `rCircle`, `raised` fill, 1 px `rule`
  (the only permitted pill border, needed to survive on top of media).
- Mine: `accentSoft` fill, `ruleStrong` border, count in `accent`.
- Each pill: emoji 14/18 + count 11/14, 6 dp horizontal gap. `hitSlop` brings
  the target to 44 dp vertically.
- Adding a reaction is never done by double-tap. It is one tap in the actions
  sheet, so no accidental reactions while scrolling.

### Long press, swipe, press states

- Long press **350 ms** → `tapLight()` → `MessageActionsSheet`. The bubble
  scales to 0.98 in 120 ms and returns; no floating context menu.
- Swipe right 44 dp on any bubble = reply; the swipe action area is `ground`
  with a `reply` glyph in `muted`; threshold unchanged, spring back on cancel.
- Pressed state: opacity 0.86 on the bubble, no ripple, no background change.
- Delivered/read changes animate opacity only, 160 ms, skipped when
  `useReducedMotion()` is true.
- Failed outgoing bubble: tap the "Retry" row; the whole bubble is not the
  retry target (avoid accidental duplicates).

### System notices and days

- Day separator: centred text only, 11.5/14 `muted`, no pill, no rules on
  either side; 24 dp above, 12 dp below.
- System rows: centred, 11/14 `muted`, `surface` chip, max 2 lines, never a
  bubble.
- Archived/deleted stubs: `raised` bubble, `Message deleted` 16/22 `muted`,
  one 12/15 line of explanation, `Reveal` as a 44 dp text button in `accent`.

---

## 6. Media rules

All media keeps the existing authenticated endpoints; nothing here requires a
new native module except the honest video limitation.

### Image

- Frame width `min(0.68 × screenWidth, 320)`, never below 180; height
  `clamp(width / ratio, 140, 380)`; missing dimensions assume 4:3. The bubble
  wraps the frame with zero padding on the media side.
- Aspect handling: ratios wider than 16:9 are cropped to 16:9; ratios taller
  than 4:5 are cropped to 4:5; everything in between is shown intact. The crop
  is `contentFit="cover"`, centred; full image is always available in the
  viewer (`contain`).
- Top corners 18; bottom corners 18 unless there is a caption, then 0 on the
  bottom (the caption box owns them), and 6 on the tail corner when last.
- No visible border. A 1 px `rule` inset is allowed only while the thumbnail is
  loading over `bubbleIn`.
- Placeholder: `bubbleIn` block, 120 ms fade-in, no shimmer under reduced
  motion.
- Timestamp on a caption-less photo: overlay bottom-right, 11/14 `onAccent`,
  over a 24 dp bottom scrim. With a caption, the timestamp moves into the
  caption box.

### Video

- Poster uses the same frame and aspect rules as images.
- Play badge: 52 dp circle, `scrim` fill, 1 px `ruleStrong` ring, 22 dp white
  play glyph, dead centre.
- Duration pill: bottom-left, `scrim`, 3/8 padding, `rChip`, 11/14 white
  tabular (`0:14`).
- No thumbnail available: render a generated poster, 16:9 by default, fill
  `raised`, 28 dp `video` icon + file name at 13/17 `muted`. Never a blank
  rectangle and never a fake still.
- Tap: download (progress ring replaces the play glyph) then hand off to the OS
  player / share sheet. Inline playback is explicitly out of scope until
  `expo-video` is accepted as a native rebuild; the UI must not pretend.

### Audio

- Card inside the bubble, width `min(0.68 × screenWidth, 260)`, `rCard`.
- 44 dp play circle in `accent` with `ground` glyph; 28-bar waveform, 2 dp
  bars, 2 dp gap, `muted` for unplayed and `text` for played; elapsed / total
  on the right, 11/14 tabular.
- No seek bar and no scrubber: the app cannot decode audio, so there is no fake
  progress. Tapping the circle downloads and opens the OS audio app.
- Footer, once per card: `Opens in your audio app` 11/14 `muted`.
- Transcript: 44 dp text toggle, transcript body 15/22 in `raised` block,
  labelled `Transcript · supplied by the bridge`.

### Document

- Card 64 dp tall, width `min(0.68 × screenWidth, 300)`, `raised`, `rCard`,
  no stroke.
- Left: 40 × 40 `rChip` tile in `ground`, extension text 10/12/700 `text`
  (`PDF`, `DOCX`, `ZIP`, `XLS`, `CSV`, fallback `FILE`).
- Middle: name 14/18 500, one line, middle-ellipsis; meta
  `PDF · 248 KB` at 11.5/15 `muted`.
- Right: 20 dp download glyph, or a 20 dp progress ring while downloading.
- Download progress: 2 dp `accent` bar pinned to the card's bottom edge, full
  width, no percentage text inside the card.
- Tap downloads, then opens the share sheet. Long press = message actions.

### Full-screen viewer

- Ground `#000000`, status bar hidden except the Android gesture bar.
- Top bar 56: 44 dp close (left), title `Photo` / `Video` 15/20 600 centred,
  counter `3 / 7` 12/15 `muted` (right).
- Bottom bar: caption 15/21 `text`, max 3 lines; `Save` and `Share` as 44 dp
  icon buttons; sender + full timestamp in 11/14 `muted` above the caption.
- Paging: horizontal `FlatList` of the images already loaded in the
  conversation, `pagingEnabled`, 12 dp gutter between pages.
- Pinch 1–4×, double-tap toggles 2.5×, drag down dismisses only at scale 1.
  Close button and Android back always work.
- View-once stays exactly as today: centred reveal card, confirm dialog, no
  thumbnail in the message list, archived copy note preserved.

---

## 7. Composer

### Structure, top to bottom

1. Optional 36 dp context row (reply or edit): 3 dp `accent` bar, title
   12/16 600, one-line snippet 13/17 `muted`, 44 dp X.
2. Optional staged strip, 72 dp tall, horizontal, 4 dp gaps, max 4 items.
3. Optional upload line: 2 dp `accent` track + `Uploading 42 %` 11/14.
4. Input row: 44 dp attach `⊕`, pill, 44 dp send circle.
5. Safe-area padding, minimum 8 dp.

### Staged attachment preview

- Model change: `staged: Staged | null` becomes `staged: Staged[]` (cap 4) so
  `media_ids` can carry more than one. Send body uses `staged.map(s => s.media.id)`.
- Photo / video: 56 × 56 thumbnail, `rBubble` 18, `raised` placeholder, 4 dp
  gap. A 20 dp remove badge sits at the top-right with `hitSlop` 12 → 44 dp
  target. The badge is `scrim` with a white X.
- Document / audio: a chip 44 dp tall, max 280 wide, `raised`, `rChip`, 20 dp
  kind glyph, name 13/17 one line, size 11.5 `muted`, remove X 44 dp.
- Under the strip, one meta line: `Photo · 1.8 MB` 12/15 `muted`. For video add
  ` · 0:14`. Never a filename for photos; filename only for documents.
- Upload in progress: chip at 60 % opacity, 2 dp `accent` progress along its
  bottom edge, meta becomes `Uploading 42 %`.
- Tapping a staged photo opens a preview sheet (the same viewer, minus chrome).
  Long press removes it (with haptic), in addition to the X.

### Caption and send

- Caption is the normal text field; placeholder switches to `Add a caption…`
  when something is staged. Text becomes the caption, not a separate bubble.
- Send enabled when `text.trim().length > 0 || staged.length > 0`, not
  uploading, not recording.
- Send button: 44 dp circle. Disabled: `bubbleIn` fill, `muted` arrow. Enabled:
  `accent` fill, `ground` arrow. Press scales to 0.94; no colour change.
- On send: strip clears, keyboard stays up, the optimistic bubble appears
  immediately with the **local** `file://` thumbnail, a 2 dp `accent` progress
  bar at its bottom edge and no ticks. When the server answers, swap the source
  and remove the bar **without changing the frame height** (store the aspect
  ratio before upload). The phrase "Sending attachment…" is deleted.
- Reply/edit mode swaps the send glyph for a check and disables attach;
  cancel restores the draft exactly.

### Attach panel

- `⊕` toggles a `raised`, `rControl` panel above the input (not a sheet):
  3 × 2 grid of 44 dp icon tiles — Photo, File, Poll, Voice, Send later.
  Labels 12/15, 8 dp gaps, 12 dp panel padding.
- Availability still follows `supports(capabilities, …)`; hidden, not disabled,
  when the source cannot do it.
- The old inline text-button row (`Photo File Audio Cancel`) is deleted, and
  the standalone poll / voice / schedule icons leave the input row. The input
  row is attach + pill + send, nothing else.

### View once

- Row appears only while something is staged and the source allows it:
  20 dp checkbox, `View once` 12/15, hint 11/14 `muted`
  `server keeps an archived copy`. 44 dp tall, one line, no second banner.

---

## 8. Component changes

### `apps/mobile/lib/theme.ts`

- Replace the contents of `colors` with the table in §2. Keep the seven legacy
  aliases; delete `spine`, `spineInk`, `spineSoft`, `spineSignal`, `edge`, and
  the old `ruleStrong` hex.
- `type`: keep the existing keys, change `message: 17 → 16`, add
  `bubbleMeta: 11`, `sender: 12.5`, `day: 11.5`, `fileMeta: 11.5`.
- `space`: keep 4/8/12/16/24/32, add `xxs: 2`, `xxl: 40`; no other values.
- `radius`: `control 6 → 12`, `card 12 → 14`, `sheet 16 → 20`, add
  `bubble: 18`, `tail: 6`, `quote: 8`, `chip: 10`, `input: 22`.
- `layout`: `screenPadding 20 → 12`, add `header: 56`, `bubbleMax: 0.76`,
  `mediaMax: 0.68`, `groupGap: 3`, `bubbleGap: 12`, `groupWindowMs: 300000`.
- Delete `sheetBackground` if nothing uses it; otherwise point it at `surface`.

### `apps/mobile/lib/conversation.ts`

- Replace `showMeta` with `group: "single" | "first" | "middle" | "last"`.
  Compute in one pass: reset on the six rules in §5, then mark position.
- Export `GROUP_WINDOW_MS`. Add a pure helper `groupPosition(prev, current)`
  so the rules are unit-testable without a component.
- Keep day logic untouched except the label is rendered as text-only.

### `apps/mobile/components/message-row.tsx`

- Delete `styles.row`, `styles.plane`, `styles.outgoing`,
  `styles.hiddenPlane`, `styles.groupStart`, `styles.meta`,
  `styles.sender`, `styles.delivery` and the whole `showMeta` block.
- New tree: `Pressable` (full row, 12 dp gutters) → `View` with
  `alignItems: outgoing ? "flex-end" : "flex-start"` → optional avatar
  (absolute, 30 dp) → `View` bubble (`bg = bubbleIn|bubbleOut`, radius 18,
  `rTail 6` on the group's last bubble) → optional quote → optional media →
  optional text → optional time/tick row → optional reactions.
- `maxWidth: min(0.76 * usableWidth, 480)`; media child uses its own max.
- Keep the swipe-to-reply wrapper, the enter animation (200 ms fade + 0.99
  scale), `LinearTransition`, `useReducedMotion`, the accessibility label
  composition and the accessibility actions. Change nothing about behaviour
  there; only the visuals.
- Move the "Reactions are not available on this server" sentence out of the
  row. `MessageActionsSheet` disables the reaction row instead.
- Move the failed state out of the meta block into its own row under the
  bubble (`Not sent` + `Retry`).
- Bubble press: `opacity 0.86`; long press 350 ms unchanged.
- Deleted/archived stub becomes a `raised` bubble; text 16/22 `muted`;
  `Reveal` as a 44 dp `accent` text button.
- Ephemeral label: 11/14 `muted` with a 12 dp clock glyph, one line, under the
  bubble, not inside it.

### `apps/mobile/components/media-view.tsx`

- Delete the `styles.file` bordered card, the dashed `mediaFallback`, the
  `borderRadius: 2` image frame and the `wrap` bottom margin.
- Image: new geometry per §6; `contentFit="cover"` inline and `"contain"` in the
  viewer; keep `expo-image`, `transition={120}`, `cachePolicy`.
- Video: render poster when `media.thumbnail_available`; otherwise the generated
  poster; add the 52 dp play badge, the duration pill and the scrim timestamp.
- Audio: replace the bordered `VoiceNote` card with the bubble-native player
  in §6 (keep `waveformBars`, keep the honest "opens in your audio app" line
  once).
- Document: new 64 dp card with extension tile; delete the file-name-as-title
  fallback styling and the second line's `·`-joined label — use
  `PDF · 248 KB` only.
- Viewer: black ground, 56 dp bar, paging list, counter, pinch/double-tap,
  bottom caption bar. Keep the view-once branch and `markOpened()` exactly.
- Delete the `Rule` import if the viewer bar no longer needs it.
- Keep `onViewed`, `downloadMedia`, `Sharing`, `Alert` and the view-once
  confirmation text byte-for-byte.

### `apps/mobile/components/voice-note.tsx`

- Rebuild on §6: 44 dp accent play circle, 28 bars, tabular duration, footer
  line once, transcript in a `raised` block.
- Delete the hairline card border, the 30 dp play circle and the
  "Voice note · open in your audio app" duplication on every card.

### `apps/mobile/components/composer.tsx`

- Change `staged` to `staged: Staged[]`; cap at 4; update `buildBody()` to
  `media_ids: staged.map(...)`, `canSend`, and all three places that clear it.
- Delete `styles.staged`, `styles.attachMenu`, the `borderRadius: 2` on
  `styles.send`, the square `styles.checkbox`, and the `stagedIcon` constant.
- New `StagedStrip` inside the file: 56 dp thumbnails / 44 dp document chips,
  20 dp remove badge with 44 dp hit area, 12/15 meta line, 2 dp upload bar.
- Attach button: 44 dp, opens the 3 × 2 `raised` panel (§7) instead of the
  text-button row. Delete the standalone poll, voice and schedule `IconButton`s
  from `styles.inputRow`; `onCreatePoll`, recording and `onSchedule` are now
  triggered from panel tiles.
- Send: 44 dp circle, `accent`/`bubbleIn` states, 19 dp `arrowUp`/`check`.
- Input: `rInput 22`, `bubbleIn` fill, 12 dp horizontal / 10 dp vertical
  padding, min 44, max 132,
  placeholder `muted`, `selectionColor = accent`.
- Placeholder: `Message…` normally, `Add a caption…` when staged.
  Delete `composer.writeMessage` usage for the staged case only.
- Keep schedule, poll, recording, error and i18n behaviour untouched. Add the
  new strings (`Add a caption…`, `Photo`, `Video`, `View once`) to `en` and
  `cs`.

### `apps/mobile/app/(app)/chat/[id].tsx`

- Header: 56 dp, `surface` background, no bottom `Rule`; add a 1 px `rule`
  line only when `scrollY > 4`. Title 17/22 600, meta 12/15 `muted`.
  Back/search/more stay 44 dp.
- Delete the `<Rule />` under the header, the two `dayRule` flex lines in
  `DaySeparator`, and `styles.dayRule`. Day label is plain centred text.
- `contentContainerStyle`: `paddingTop: 8`, `paddingBottom: 8`; keep `inverted`.
- Delete the `<Rule />`s around "Beginning of the conversation"; keep the text.
- Local-room banner: keep it, `surface`, no border, 11.5/15 `muted`, one line
  plus a 11/14 second line at most; 8 dp vertical padding under the header.
- Skeleton: `bubbleIn` blocks at 12 dp radius, alternating 76 % / 48 % widths,
  left/right aligned, no text lines.
- Keep `KeyboardAvoidingView`, FlashList props, pagination and all handlers.
- Pass `group` and `isGroupChat` to `MessageRow` instead of `showMeta`.

### `apps/mobile/components/chat-row.tsx`

- Delete the per-row `paperSunk` background and the filled `sourceTag` badge.
  Rows sit on `ground`; pressed = `surface`.
- Unread: replace the 21 dp `signal` pill with an 8 dp `accent` dot placed
  after the time (or a 18 dp badge for counts > 1; keep `99+`).
- Title 15.5/20, 600 when unread; preview 13.5/18 `muted`, one line;
  time 11.5/15 tabular. Row min height 72, gutters 12, no separators.
- Avatar: 44 dp, radius 14 (squircle, not circle), fill `raised`, initials
  `muted`; the source tag survives as a 9/11 letter pair in `muted` under the
  avatar, with no badge behind it.
- Draft preview in `accent`, not `signal`.

### `apps/mobile/components/message-actions-sheet.tsx`

- Only token work: the reaction row stays 44 dp; selected reaction uses
  `accentSoft`; `Rule` stays but is now the alpha `rule`.
- When `!supports(capabilities, "reactions")`, render the row disabled with a
  single 12/15 `muted` line instead of hiding it silently.

### `apps/mobile/components/ui/app-text.tsx`

- Add `bubble` (16/22, `text`) and `bubbleMeta` (11/14, tabular, `muted`)
  variants. Point `reading` at 16/22 so anything still using it does not
  look larger than the new bubbles.

### `apps/mobile/components/ui/icons.tsx`

- No new glyphs required. Add `checkCircle` only if the pending clock reads
  poorly at 12 dp; otherwise reuse `clock`.

### Delete outright

- `colors.spine*`, `colors.edge`, and the old `ruleStrong` hex.
- `message-row`: left-border "outgoing" treatment, full-width planes, the
  "You / chatTitle" label on every message, the words `Delivered` / `Read`,
  the inline `· edited` dot separators, the inline reaction-unavailable note.
- `media-view`: dashed fallback box, bordered file row, 2 dp radii,
  "IMAGE / VIDEO" kind labels as visible text on cards.
- `composer`: "Sending attachment…", the staged single-file icon row, the
  square send button, the text-button attach row, the square checkbox.
- `chat/[id].tsx`: header rule, day rules, "Beginning of the conversation"
  rules.
- `chat-row`: filled source badge, the 21 dp unread pill, per-row backgrounds.
- Any remaining `borderLeftWidth` in message/media/composer as a decorative
  device. Keep exactly three left bars in the system: reply quote (3 dp),
  reply-jump bar (3 dp), and the composer context bar (3 dp) — all inside
  surfaces, none on a full row.

---

## 9. Self-critique

**Weakness 1 — blue is the most generic choice in messaging.** Replacing brass
with `#6BA6FF/#1558BD` buys trust and readability, but it also makes ppipac look
like every other client; the "desk" identity disappears and the app loses the
one thing the old palette did well (being unmistakable). *Mitigation:* restrict
blue to four places (outgoing fill, send button, links, unread count) and move
brand recognition into shape, not hue: the square port becomes the unread mark
(8 × 8 square, 2 dp radius), the presence dot, and the day-divider tick. The
product then reads as "ink with one blue signal" rather than "another blue chat".
If the owner rejects it, swapping `accent` for the old brass is a five-token
change because nothing else in the system is coloured.

**Weakness 2 — near-black surfaces hide their own elevation.** `#0B0C0E` ground
against `#1C1F24` bubbles is roughly 1.4:1; on a cheap LCD in daylight, or with
an aggressive battery-saver dim, bubbles can merge into one column and the
grouping collapses. *Mitigation:* separation is geometric first (3 vs 12 dp gaps,
tails, avatar column), and every bubble gets a 1 px inner top highlight
`rgba(255,255,255,0.045)` that survives dimming without reading as a border.
Ship a `highContrast` preference that raises `bubbleIn` to `#262A31` and
`muted` to `#ABB1B9`; verify both on the emulator screenshot pass and on the
real device via OTA. Do not raise the ground — that would undo the OLED win.

Third risk, accepted: the timestamp-on-its-own-row rule costs 14–16 dp per
group and makes very short exchanges slightly taller than iMessage. That is the
price of correct RTL and font-scaling behaviour; do not "fix" it with absolute
positioning.

---

## 10. Why this beats the current design

The current chat is a document, not a conversation: every message is a
full-width row with a racing-green ground, a cream left border on outgoing, a
repeated sender name and a repeated time, so the eye reads the chrome before the
words and a five-message exchange looks like a log file. Ink + One Blue turns the
ground nearly black, removes the rules that were doing the structural work,
and lets the only saturated colour in the product mean "this is yours" —
incoming content becomes a calm grey column, outgoing becomes a confident blue
bubble, and photos, posters, audio and files finally get the width and the corner
radius they deserve instead of being flattened into bordered file cards. It is
denser than iMessage (16/22 body, 3 dp in-group gaps, tokens on the last bubble
of a group rather than beside every line) and more Android-native (no floating
context menu, no inline timestamps, no fake inline video), while staying honest
about what the app cannot do. The result is a chat that looks like a messenger,
not a green ledger — and it is achievable in the existing JS-only stack, because
every change is layout, colour and a two-line data-model change (`staged[]`,
`group` position).
