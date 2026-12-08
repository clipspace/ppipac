#Co-created by ai DeepSeek V4.1 Flash 1017

# Paper mono — a neutral, dense chat surface

Direction: **paper mono + Telegram-like density.** Achromatic chrome, one muted
accent, bubbles as small paper slips, media as content. Dark only.

A note on the name: "mono" means *monochrome*, not monospace. No new font file
is introduced — Instrument Sans is already loaded and carries tabular figures
for time, size and ticks. Adding a mono face would mean a new APK and losing the
OTA path for a purely decorative gain.

---

## 1. Design principles

1. **Chrome is achromatic.** Ground, surfaces, rules and type are pure neutral
   (R=G=B). Saturation comes only from content: photos, video posters, avatars
   in group chats. The accent covers < 2 % of pixels on a normal screen.
2. **One bubble is one slip.** No full-width rows, no left rules, no per-message
   sender header. A bubble is only as wide as its text needs, capped at 76 % of
   the viewport.
3. **Time is metadata, not a header.** One timestamp per group, inside the last
   bubble, tabular. A 20-message conversation should show two timestamps, not
   twenty.
4. **Density beats air.** 2 pt inside a group, 10 pt between groups, 44 pt
   single-line bubbles, 68 pt list rows. Empty space is a cost paid only where
   it separates meaning.
5. **Media is content, not an attachment.** A photo renders at its own aspect
   ratio, a video as a poster with a play affordance. A file card is the
   fallback when there is no frame, never the default for video.

---

## 2. Tokens

All values are final; every existing colour call site maps onto this table (see
§8). Contrast ratios are computed against the surface named in the note.

| Token | Hex | Role | Contrast / note |
|---|---|---|---|
| `ground` | `#0B0B0C` | App and chat canvas, viewer backdrop is pure `#000000` | Reference black. Replaces `paper`. |
| `surface` | `#141416` | Header, composer bar, chat-list row, sheets | 1.07:1 vs ground — separation by tone, plus a hairline rule where a boundary must be read. |
| `raised` | `#202024` | Incoming bubble, input field, file icon tile, chips, pressed list row | 1.21:1 vs ground. Incoming bubbles also carry a 1 pt `rule` border (§5). |
| `bubble-in` | `#202024` | Incoming bubble fill | Same value as `raised` on purpose: elevation and bubble fill are one step. Text 13.8:1, muted 5.6:1. |
| `bubble-out` | `#2C2C31` | Outgoing bubble fill | 1.42:1 vs ground, clearly "mine" without colour. Text 11.8:1, muted 4.8:1. |
| `text` | `#ECECEE` | Message text, titles, primary labels | 16.7:1 on ground, 11.8:1 on bubble-out. |
| `muted` | `#979797` | Time, ticks, sender names, previews, placeholders, icons | 6.7:1 ground, 5.6:1 bubble-in, **4.8:1 bubble-out** — passes AA at 11 pt on the lightest bubble. |
| `rule` | `#2A2A2E` | Hairlines on ground, incoming-bubble border | 1.38:1 vs ground. Non-text; never used for text. |
| `rule-strong` | `#3A3A40` | Reply quote bar, sheet grabber, dividers on ground | 1.74:1 vs ground. |
| `rule-inner` | `#FFFFFF1A` | Dividers and bars *inside* a bubble, media inset ring | 10 % white ≈ `#414146` on `bubble-out` → 1.4:1, the same hairline weight as `rule` on ground. Solid greys vanish on a bubble. |
| `accent` | `#8FAFC8` | Links, unread dot, read ticks — nothing else | 8.6:1 ground, 7.1:1 bubble-in, 6.0:1 bubble-out. Desaturated slate; the only hue in chrome. |
| `danger` | `#D98A8A` | Failed send, destructive sheet rows, recording dot | 7.5:1 ground, 5.3:1 bubble-out. |
| `success` | `#86A88F` | "online" presence dot, upload complete flash | 7.5:1 ground, 5.3:1 bubble-out. Used at 6 pt dot size, never for text runs. |
| `scrim` | `#000000B3` | Media overlays (play badge, duration chip), sheet backdrop | 70 % black. White on it: 15.6:1. |

Deleted: `paperRaised`, `paperSunk`, `ink`, `moss`, `wash`, `edge`, `signal`,
`spine`, `spineInk`, `spineSoft`, `spineSignal`.

Delta from today that matters: `bubble-out` is *lighter* than `bubble-in`. On a
near-black ground, "mine" reads as the brighter slip; this avoids a coloured
outgoing bubble and keeps the accent for links, unread and read ticks.

---

## 3. Type, spacing, radius

### Type scale

Instrument Sans everywhere. Bricolage Grotesque stays only for empty-state and
settings display titles, so brand character survives in low-frequency screens.

| Role | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|
| `display` | 28 / 32 | 600 | −0.5 | Empty states, onboarding. Bricolage. |
| `title` | 20 / 26 | 600 | −0.3 | Sheet titles, settings section heads |
| `header` | 16 / 21 | 600 | −0.1 | Chat header title, chat-list title |
| `body-strong` | 15 / 20 | 600 | 0 | Emphasis in copy, primary buttons |
| `body` | 15 / 20 | 400 | 0 | Message text, primary copy |
| `file` | 14 / 18 | 500 | 0 | File-card name, sheet row label |
| `caption` | 13 / 17 | 400 | 0 | Chat-list preview, staged file name |
| `label` | 12 / 16 | 600 | 0 | Sender names, sheet section labels |
| `meta` | 12 / 16 | 400 | 0 | Reply snippets, secondary copy |
| `micro` | 11 / 14 | 500 | +0.1 | Time, ticks, day label, file meta, list time. `fontVariant: tabular-nums` |

Rules: one line of message text = 20 pt; micro is never smaller than 11 pt
(a11y floor); `allowFontScaling` stays on, and the bubble max width is measured
in `dp` so large type reflows to more lines instead of clipping.

### Spacing

4 pt grid, with 2 pt allowed for intra-group only.

| Token | pt | Where |
|---|---|---|
| `hair` | 2 | Between bubbles in a group, icon-to-count |
| `tight` | 4 | Bubble internal gaps, reaction offset |
| `xs` | 6 | Bubble padding vertical, avatar gap |
| `sm` | 8 | Screen gutter (chat), bubble horizontal padding, composer gap |
| `md` | 10 | Between message groups, list gutter, bubble inner edge |
| `lg` | 12 | Header padding, sheet padding, composer gaps |
| `xl` | 16 | Between day blocks, sheet sections |
| `xxl` | 24 | Empty-state blocks |

Vertical rhythm constants: intra-group gap **2 pt**, group gap **10 pt**, around
a day label **16 pt**, list top pad **10 pt**, composer top gap **8 pt**,
header height **52 pt**, chat-list row **68 pt**, sheet row **52 pt**.

### Radius

| Token | pt | Use |
|---|---|---|
| `tail` | 4 | The one corner of the last bubble in a group |
| `chip` | 6 | Duration chip, view-once toggle |
| `control` | 8 | Staged thumbnail, file icon tile, segmented controls |
| `input` | 12 | Composer field, reply strip, file card |
| `bubble` | 14 | Text and media bubbles |
| `sheet` | 18 | Bottom sheets (top corners only) |
| `round` | 999 | Avatars, send button, play button, unread dot |

No shadows anywhere. Separation is tone + 1 pt rules.

---

## 4. Wireframes

Legend: `v` sent, `vv` delivered, `vv*` read (drawn in `accent`). `(A)` is a
26 pt monogram avatar. Brackets are touch targets, not chrome.

### 1:1 chat

```
+------------------------------------------------+
| <   Mira                                   ... |  52
|     WhatsApp . online                          |
+------------------------------------------------+
|                     Today                      |  28
|                                                |
|  +-------------------------------------+       |
|  | are we still on for 7?              |       |
|  |                        18:58    vv* |       |
|  +-------------------------------------+       |
|                                                |
|                     +----------------------+   |
|                     | yes. i bring wine     |  |
|                     +----------------------+   |
|                     +----------------------+   |
|                     | you bring the glasses |  |
|                     |             19:02  vv*|  |
|                     +----------------------+   |
+------------------------------------------------+
```

No sender name in 1:1, ever. Two outgoing messages: 2 pt apart, tail only on the
second, timestamp only on the second.

### Group chat with sender grouping

```
+------------------------------------------------+
| <  Studio                        search   ...   |  52
|    8 people . 3 online                         |
+------------------------------------------------+
|                     Today                      |
|                                                |
|  Anya                                          |  12/16 600
|  +----------------------------------+          |
|  | render is up                     |          |
|  +----------------------------------+          |
|  +----------------------------------+          |
|  | the green one?                   |          |
|  +----------------------------------+          |
|  +--------------------------------------+ (A)  |
|  | no. paper. stills in a sec            |      |
|  |                          19:04   vv*  |      |
|  +--------------------------------------+      |
|                                                |
|                    +----------------------+    |
|                    | good. paper it is    |    |
|                    |             19:05 vv*|    |
|                    +----------------------+    |
```

Name once at group start, avatar once at group end. Middle bubbles are pure
text. The avatar sits outside the bubble, bottom-aligned, 6 pt away.

### Photo message

```
|                    +------------------------+  |
|                    | +--------------------+ |  |
|                    | |                    | |  |
|                    | |      [ photo ]     | |  |
|                    | |                    | |  |
|                    | +--------------------+ |  |
|                    | shot from the roof     |  |
|                    |            19:08   vv* |  |
|                    +------------------------+  |
```

Media bubble is 280 × (clamped) at 390 pt wide; the image is inset 2 pt, radius
12. Caption 15/20 below it, time on its own micro line.

### Video message

```
|  +----------------------------+                |
|  | +------------------------+ |                |
|  | |         ( > )          | |                |
|  | |  0:12                  | |                |
|  | +------------------------+ |                |
|  | clip from the shoot        |                |
|  |                 19:11   vv |                |
|  +----------------------------+                |
```

Poster, not a file card. 48 pt play circle on `scrim`, duration chip bottom-left.
No inline playback until `expo-video` exists.

### Document message

```
|  +------------------------------------+        |
|  | +------+  brief-v3.pdf             |        |
|  | | PDF  |  PDF . 1.2 MB        (d)  |        |
|  | +------+                           |        |
|  |                       19:14   vv*  |        |
|  +------------------------------------+        |
```

No outer border. The bubble *is* the card; a 36 pt tile carries the extension.

### Composer with a staged photo

```
+------------------------------------------------+
| +--------+  IMG_4821.jpg          [1x]     x   |
| | photo  |  1.4 MB . ready                    |
| +--------+                                     |
|  (+)  [ Add a caption...              ]   (^)  |
+------------------------------------------------+
```

The input keeps focus and becomes the caption field. Send is enabled with zero
text. `[1x]` arms view-once; `x` removes the attachment.

---

## 5. Component behaviour (exact)

### Bubble geometry

| Type | Max width | Padding (t/r/b/l) | Radius | Notes |
|---|---|---|---|---|
| Text | `min(0.76 × vw, 340)` → 296 at 390 | 6 / 10 / 5 / 10 | 14, tail 4 | `minWidth: 88` so a one-word bubble still holds the time line |
| Photo / video | `min(0.72 × vw, 300)` → 280 | 2 | 14, tail 4 | Inner media radius 12 |
| File | 300 | 8 | 14, tail 4 | 64 pt tall |
| Audio | 260 | 8 | 14, tail 4 | 56 pt tall |
| Poll | `min(0.80 × vw, 320)` | 10 | 14, tail 4 | Reuses the bubble shell |

Tail corner: outgoing bottom-right 4, incoming bottom-left 4. One tail per
group, on the newest bubble. Side gutter 8 pt; outgoing aligned right.
Incoming bubbles get a 1 pt `rule` border; outgoing do not (their lighter fill
is enough separation).

Height of a one-line text bubble: 6 + 20 + 1 + 12 + 5 = **44 pt**. Two lines: 64.
The 12 pt micro line is right-aligned inside the bubble and always occupies the
same height whether it holds a time, "sending", or a failure label — so bubbles
do not jump when a message is acked.

### Grouping

A new group starts when any of these is true:

- sender id changes (`direction` + `sender_id`);
- gap to the previous message > **5 min** (keep `GROUP_WINDOW_MS`);
- calendar day changes (a day separator always starts a new group);
- previous item is a system notice.

Inside a group: 2 pt gap, no radius change except the tail corner, no repeated
name, no repeated timestamp. Between groups: 10 pt.

| Element | 1:1 | Group | Placement |
|---|---|---|---|
| Sender name | never | group start only | above the bubble, 12/16 600, `muted`, 2 pt below |
| Time + ticks | group end | group end | inside the bubble, micro, right |
| Avatar (26 pt) | never | incoming, group end | outside the bubble, bottom-aligned, 6 pt gap |
| Tail | group end | group end | 4 pt corner |

`showMeta` in `lib/conversation.ts` currently means "group start" and is true in
1:1 as well; it must become `groupStart` (names, groups only) plus a new
`groupEnd` (time, ticks, tail, avatar).

### Reply quote

- Inside the bubble, above the content: 2 pt bar (`rule-strong` on incoming,
  `rule-inner` on outgoing — the solid grey disappears on `bubble-out`), 6 pt
  left pad, author `micro` 600 `muted`, snippet `meta`/16 one line, `muted`,
  ellipsis.
- Total block max 3 lines tall (author + snippet + 4 pt).
- Tap → scroll to the original, flash its bubble background to `#FFFFFF14` for
  800 ms; no navigation, no modal. If the original is unloaded, the quote is
  inert (no pressable, no hint).
- Composer reply strip: 36 pt tall, same bar, author + one-line snippet, X target
  44 pt. Title reads `Reply to Mira` (or `Reply to you` for your own message),
  never the current `Reply to your message`.

### Reactions

- Row below the bubble, 4 pt gap, aligned to the bubble edge (right for
  outgoing), wraps to max one line then a `+N` pill.
- Pill: 24 pt tall, 12 radius, `raised` fill, 1 pt `rule` border, emoji 13 pt,
  count 11 pt tabular `text`.
- Yours: border `#ECECEE66`, fill unchanged, count `text`. No colour fill, no accent
  (an own reaction is not worth the one hue).
- Touch: visual 24 pt, `hitSlop` 10 → 44 pt.
- Max 3 pills + `+N`; `+N` opens the actions sheet scrolled to the reaction row.

### Delivery ticks

| State | Glyph | Colour | Extra |
|---|---|---|---|
| pending | 10 pt ring, 1 pt stroke | `muted` @ 50 % | time shows `sending` in micro |
| sent | single check, 14 pt | `muted` | — |
| delivered | double check, 14 pt | `muted` | — |
| read | double check, 14 pt | `accent` | — |
| failed | 12 pt `!` in a 12 pt circle | `danger` | bubble border 1 pt `danger`; the whole micro line is tappable → retry |

Ticks are 3 pt after the time, `fontVariant: tabular-nums`, never labelled.

### Long-press

350 ms, `tapLight` haptic, then a bottom sheet (`sheet` radius 18, `surface`,
scrim). Contents, in order:

1. Emoji row: 6 × 44 pt targets, 24 pt glyphs, `tight` gaps.
2. Rows (52 pt, icon 18 `muted`, label 15 `text`): Reply, Copy, Star/Unstar,
   Edit (own, text only), Thread (if `thread_id`), Remind, Delete.
3. Delete row label and icon in `danger`; destructive confirm stays as is.

Unsupported actions are hidden, not disabled with an apology line. The current
inline "Reactions are not available on this server" text is deleted; the sheet
simply omits the emoji row.

### Swipe and press

- Swipe right ≥ 48 pt → reply; icon fades in from 12 pt, one `tapLight` at
  threshold, spring back on cancel. No sticky open state.
- Press on a bubble: no visible state change for text; media has its own press
  feedback (opacity 0.92, 80 ms). Long-press wins over press.
- Incoming message enter: opacity 0 → 1 over 120 ms, no translation. Outgoing
  renders instantly (it is already on screen from the optimistic insert).
- Reduced motion: no enter animation, no flash on jump-to (solid highlight for
  800 ms).

### System notices and day labels

- Day label: 28 pt block, `micro` 600 `muted`, centred, no flanking rules.
- System notice: centred `micro` `muted`, max width 280, no rules, 10 pt
  vertical. No timestamp (day label covers it).

---

## 6. Media rules

### Image

- Width = media bubble width (280 at 390 pt). Height =
  `clamp(round(width / (w/h)), 96, 340)`. Missing dimensions → 4:3 (210).
- `contentFit: cover`, radius 12, 1 pt `rule-inner` inset ring so a dark photo
  still separates from a dark bubble.
- Placeholder before bytes: `raised` block at the computed ratio, centred
  `micro` `muted` "Photo". No spinner.
- Optimistic send: render the local asset URI immediately, then swap to the
  server object; never show "Sending attachment…" as text.
- Tap → viewer. Long-press → Save / Share.

### Video

- Poster at the media ratio; if no poster, 16:9 `#141416` with a centred
  `video` icon 24 `muted`.
- Play: 48 pt circle, `scrim`, 1 pt `#FFFFFF80` border, 20 pt white triangle.
- Duration chip: bottom-left, 10 pt inset, 36 × 20, radius 6, `scrim`, 11 pt
  white tabular.
- Tap → OS player via the existing download/share path. **No inline playback**:
  `expo-video` is a native module, so inline play is a later APK, not this
  batch. Do not simulate a player.
- Muted/loop badges only when inline playback exists.

### Audio

- 260 × 56 card: 36 pt play circle (`text` fill, `ground` glyph), 32 bars at
  2 × 2 pt (`waveformBars` stays deterministic), duration 11 pt tabular right.
- Played bars `text`, unplayed `rule-inner`; a 2 pt progress line at the card
  bottom.
- If the decrypted file cannot be played in-app, the play button opens the OS
  audio app and the progress line is hidden. Never animate a fake timeline.
- Transcript: 11 pt `muted` "Transcript" toggle, 44 pt target, expands inline
  `meta` text.

### File card

- 300 × 64, bubble fill, no outer border.
- 36 × 36 tile, radius 8, `bubble-out` on outgoing / `surface` on incoming;
  extension 11 pt 600 tabular, max 4 chars (`PDF`, `DOCX`, `ZIP`).
- Name: 14/18 `file`, 2 lines, ellipsis in the middle for long names.
- Meta: 11/14 `muted`, `PDF · 1.2 MB`. Duration appended only for audio files.
- Trailing `download` 18 pt `muted`; during download it becomes a 16 pt
  progress ring, then a check for 600 ms.
- Whole card is the target (≥ 64 pt tall). Download errors use a 1 pt `danger`
  underline on the meta line, not a notice block.

### View-once

- Never fetch a thumbnail. Show a 180 × 96 `raised` block: `eye` 18, "1× photo ·
  18 KB" `meta`, "Open" text button 44 pt.
- After opening: dim block, `eye` 18 at 50 %, "Opened once" `micro` `muted`.
- The archived-copy sentence stays but moves to the viewer footer, not the
  bubble, so it does not repeat on every message.

### Full-screen viewer

- Backdrop `#000000`, fade 120 ms.
- Top bar 48 pt + safe area: close 44 left, title 15/20 600 (`Photo`, `Video`),
  subtitle 11/14 `muted` `Mira · 19:08`, `3 / 12` counter right.
- Image `contain`, pinch zoom to 4×, double-tap 2.5×, swipe down > 120 pt
  dismisses when at 1×.
- Bottom bar 52 pt + safe area: Share, Save, Info; icons 20 `muted`, targets 44.
- Info sheet: dimensions, size, sent time, view-once state, archived-copy note.

---

## 7. Composer

Layout: one 52 pt row, 8 pt side gutter, 6 pt gaps, bottom inset `max(inset, 8)`.
`surface` background, 1 pt `rule` top border.

| Element | Spec |
|---|---|
| Attach | 44 × 44, `attach` 20 `muted`, opens a sheet (Photo / File / Audio, 56 pt rows) instead of the current inline text row |
| Input | flex, min 36 pt, max 120 pt then scrolls; fill `raised`, radius 12, padding 8/12, 15/20 `text`, placeholder `muted` |
| Send | 34 pt circle, `text` fill, `arrowUp` 18 `ground`; hit area 44; disabled = `raised` fill + `muted` glyph at 60 % |
| Send (empty, voice allowed) | same slot becomes a 20 pt `audio` glyph in `muted`; tap starts recording, second tap sends, X cancels |

Staged attachment (one only — the contract takes `media_ids: [id]`):

- Image/video: 56 × 56 thumbnail, radius 8, 1 pt `rule`, above the input row.
  Name `caption` in `text`, one line; meta 11/14 `muted` `1.4 MB · ready`.
- File: 44 pt chip, 36 pt icon tile, same text stack. Width caps at 70 % of the
  screen; long names ellipsize at the end.
- Remove: 20 pt `close` badge on the thumbnail's top-right (chip: trailing),
  `hitSlop` 12 → 44 pt. Removing clears the upload, the armed view-once state
  and the caption stays typed.
- View-once: `[1x]` chip 28 pt tall, radius 6, right of the staged row, 44 pt
  target. Armed state: `danger` border and text. Only shown when the source
  allows it; copy is just "1×", the archived-copy caveat lives in the details
  sheet.
- Upload: 2 pt line under the staged row, fill `text`, plus `micro` `muted`
  `Uploading 42%`. Send is disabled until 100 %; the strip cannot be dismissed
  mid-upload without cancelling it.
- Caption: the same input, placeholder changes to `Add a caption…`. Text +
  attachment send together as one message.
- Send: on press, clear staging and insert the optimistic bubble with a
  `local_uri` so the thumbnail appears in the thread in the same frame; then
  scroll to offset 0.

Recording strip replaces the input row (44 pt): 6 pt `danger` dot, `00:07`
tabular, spacer, Cancel / Stop as 44 pt text buttons.

Attach sheet rows: Photo (image 18), File (document 18), Audio (audio 18), and
Poll (poll 18) where the source allows it — Poll stops being a permanent icon.
Scheduled send moves to the send button's long-press menu (clock 18). The bar
stays at one icon plus send.

---

## 8. What changes, file by file

### `apps/mobile/lib/theme.ts`

Replace the palette with §2 and the scales with §3. Keep the export names
`colors`, `fonts`, `type`, `space`, `radius`, `rules`, `layout`. Add
`type.micro = 11`, `type.meta = 12`, `type.body = 15`, `type.header = 16`,
`type.title = 20`, `type.display = 28`; set `layout.touch = 44`,
`layout.row = 68`, `layout.header = 52`. Add `radius.bubble = 14`,
`radius.tail = 4`, `radius.input = 12`, `radius.sheet = 18`.
Delete the obsolete tokens listed in §2 and do one mechanical call-site pass
with this mapping: `paper → ground`, `paperSunk → surface`,
`paperRaised → surface`, `ink → text`, `moss → muted`, `signal → accent`,
`wash → raised`, `edge → ruleStrong`, `spine* → delete`.

### `apps/mobile/lib/conversation.ts`

Change `ConversationItem.message` to carry `groupStart`, `groupEnd`,
`showAvatar` and `isGroup`. `groupStart` = current `showMeta` **and** the chat is
a group. `groupEnd` = the next newer message does not continue the group (or the
message is the last loaded). Keep the 5-minute window; add the rule that a
system notice breaks a group. `replyLabel` stays.

### `apps/mobile/components/message-row.tsx`

Rebuild the shell: outer `View` (row, `paddingHorizontal: 8`, `marginTop: 10` for
group start, `2` otherwise), inner `View` aligned left/right with bubble fill,
max width, radius and tail. Move sender name above the bubble (group start,
group chats only). Move time + ticks into a bottom micro line inside the bubble.
Delete `styles.plane`, `styles.outgoing`, `styles.hiddenPlane`, `styles.row`,
`styles.groupStart`, the left borders everywhere, and the meta flex-wrap block.
Keep: swipeable reply, accessibility label/actions, poll, reactions, thread link
(restyle to `micro` `muted` `3 replies ›`, 44 pt target), failed retry, reveal.
`highlighted` becomes a background flash `#FFFFFF14` for 800 ms instead of a
2 pt left bar. The accessibility label drops the repeated sender/time per
message when the message is mid-group (keeps it only when it is visible on
screen).

### `apps/mobile/components/media-view.tsx`

- Delete the `styles.file` bordered card and the dashed `mediaFallback`.
- `wrap` becomes `gap: 4`, no `marginBottom` (the bubble owns spacing).
- Compute width from the bubble width prop instead of `screenWidth - 48`;
  `MediaView` should accept `maxWidth` from `message-row`.
- Image/video heights per §6; play badge 48 pt centred; duration chip.
- Add `localUri?: string` to props and prefer it when `!media`.
- View-once block: `raised`, radius 12, no left bar; move the archived-copy
  sentence into the viewer footer.
- Viewer: `#000000` background, 48 pt bar, 52 pt footer, close 44, swipe-down
  dismiss, counter.
- Keep every existing capability gate (`media`, `view_once`, reveal).

### `apps/mobile/components/composer.tsx`

- Remove the always-visible poll / clock / voice icon buttons; one attach button
  opens a sheet (§7). Keep `canAttach`/`canVoice` gates.
- Delete `styles.staged` icon+text row in favour of the 56 pt thumbnail strip
  with the remove badge and `[1x]` chip.
- Delete the 44 pt view-once checkbox row; the armed state is the `[1x]` chip.
- Delete `styles.rule` (`colors.edge` 1 pt) → `rule`.
- Delete the inline text attach menu; add a 56 pt-row sheet component.
- Input: `raised` fill, radius 12, 15/20, min 36 / max 120.
- Reply/editing strip: 36 pt, `rule-strong` bar, X 44.
- Keep upload progress, recording strip (restyle 44 pt), schedule, i18n keys.

### `apps/mobile/app/(app)/chat/[id].tsx`

- Header 52 pt: back 44, title 16/21 600, meta 11/14 `muted` (`WhatsApp ·
  online · typing`), search 44, more 44; 1 pt `rule` below.
- Day separator: drop `dayRule` views; 28 pt block, `micro` centred.
- List: `contentContainerStyle` top 10, bottom 6; pass `isGroup`
  (`chat.kind === "group"`) and the new grouping flags from `items`.
- Optimistic media: extend `optimisticMessage()` to accept the staged local URI
  (`local_uri`) and pass it into `MessageRow` → `MediaView`.
- Delete `styles.localBanner` background/border; render as a 28 pt inline note
  (no fill) that can be dismissed for the session.
- Search row: 44 pt, no bottom border, input 15/20 `text`, count `micro`.
- Error notices: 44 pt min height, `danger` left bar becomes a 1 pt top rule
  (no card).

### `apps/mobile/components/chat-row.tsx`

```
+----------------------------------------------+
| (MR)  Mira                        WA  12:04  |
|       see you at 7                    (dot)   |
+----------------------------------------------+
```

- Row 68 pt, padding 10/14, avatar 40 pt radius 20, gap 12.
- Title 15/20 (600 when unread), preview 13/17 `muted`, gap 3.
- Time 11/14 `muted`; source tag becomes `micro` `muted` text before the time
  (`WA 12:04`), not the 18 pt corner badge on the avatar — delete
  `styles.sourceTag`/`sourceTagText`.
- Unread: 8 pt `accent` dot, vertically centred with the preview, no count
  pill. The count stays in the accessibility label. (`chat.unread_count > 0`.)
- Draft preview: a `micro` `muted` "Draft" label before the text, text in
  `text`. No accent — a draft is content, not an alert.
- Pressed row: `raised`, 0 ms delay; no ripple.

### `apps/mobile/components/voice-note.tsx`

Keep the file name and API. Restyle to the 260 × 56 audio card in §6; delete the
footer line ("open in your audio app") and the card border; keep the transcript
toggle and `waveformBars`.

### `apps/mobile/components/ui/screen.tsx`

`backgroundColor: colors.paper` → `ground`. `Pane` too.

### `apps/mobile/components/ui/button.tsx`

Radius `control` 8, heights stay 44/50. `IconButton` default colour `muted`,
icon size 20. Delete the `signal` variant (replace usages with `solid`) so no
button paints in the accent. Pressed state opacity 0.7, no other effect.

### `apps/mobile/components/ui/app-text.tsx`

Map variants onto §3: `micro` 11/14, `meta` 12/16, `caption` 13/17, `body` 15/20,
`label` 12/16 600, `file` 14/18 500, and add `header` 16/21 600 (`section`
becomes `title` 20/26). `reading` becomes an alias of `body`; its 17/27 setting
is removed. Bubble text needs no variant beyond `body`.

### Sheets (`message-actions-sheet.tsx`, `details-sheet.tsx`, `thread-sheet.tsx`, `schedule-sheet.tsx`, `poll-composer.tsx`)

Top radius 18, `surface`, 1 pt `rule` top edge, 36 × 4 grabber `rule-strong`,
title 20/26 600, rows 52 with 18 pt icons, scrim `#000000B3`, slide-up 180 ms.
No brass anywhere; destructive rows `danger`.

### Delete outright

- `colors.paperRaised`, `colors.paperSunk`, `colors.spine*`, `colors.wash`,
  `colors.edge`, `colors.signal`.
- Every `borderLeftWidth` used as a message marker or quote (5 sites).
- The dashed media fallback, the video file card path, the inline attach menu.
- The per-message "Reactions are not available…" and per-message "archived
  copy" lines.
- `styles.dayRule`, the header rule duplication, the `sourceTag` corner badge.
- The 44 pt view-once checkbox row in the composer (replaced by `[1x]`).

---

## 9. Self-critique

**1. Incoming bubbles are almost invisible at 1.21:1.** On a cheap OLED in
daylight, `#202024` on `#0B0B0C` can read as a text block floating on black,
which weakens the "slip" metaphor and makes group boundaries harder to parse.
Mitigation: every incoming bubble carries a 1 pt `#2A2A2E` border (visible at
1.38:1), and the 2/10 pt rhythm plus the avatar column give a second cue that
does not depend on luminance. If device testing still shows mush, the fallback
is to lift `bubble-in` to `#242428` — one token change, no layout impact.

**2. Achromatic chrome throws away the brand.** Racing green was wrong as a
ground, but it was recognisably ppipac; a fully grey app can read as "any
messenger". Mitigation: identity moves to typography and geometry — Bricolage on
empty states and settings, the 14/4 slip radius, tabular micro type, and the
`ppipac` wordmark on the lock screen. The accent stays slate rather than brass
so it reads as a link, not decoration. If the owner wants one brand signal back,
the cheapest place is the unread dot only, which is already accent and appears
once per chat.

Watch item, not a weakness: at 44 pt per line and 2 pt gaps, a fast scroll has
fewer visual anchors. The day labels and the avatar column are the anchors; the
list must not also add sticky headers in this batch.

---

## 10. Why this beats the current design

The current screen is a document: full-width rows, a green ground, a sender and
timestamp repeated on every message, and an outgoing indent bar that reads like
a blockquote. It makes the eye re-read the same metadata 20 times and gives no
shape to a conversation. Paper mono turns each message into an object with a
size, a side and a tail: you scan who spoke, where a thought ended and what is
new in one pass, because the eye follows bubble edges and the 10 pt group gaps
instead of a wall of text on green. It also removes the two worst failures in
the media path — a video that presents itself as a file named "file · Video ·
418 KB" and a photo that only appears if the server set a thumbnail flag — by
making the poster and the aspect-ratio frame the default and the file card the
fallback. Nothing in the palette competes with a photograph, one slate accent
marks exactly three things (links, unread, read receipts), and the composer
finally shows what you are about to send. It is denser and quieter at the same
time, which is the whole point: less interface, more conversation.
