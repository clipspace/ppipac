# ppipac beta design language

Status: Beta 1, December 2026. This document defines the beta identity and the
interaction language for the workspace. It builds on `docs/DESIGN.md` and
`apps/web/DESIGN-NOTES.md`; it does not replace their product constraints.

**ClipSpace and ppipac share this language.** The showcase at
clipspace.solta.tech and this app are two views of one desk: same palette, same
type pair, same rules. `docs/CLIPSPACE.md` maps the promise to what ships here;
the values are in `brand/tokens.css` and the showcase's
`clipspace-web/src/app/globals.css`.

Read this with `brand/README.md` for asset files.

## The desk

ppipac is a self-hosted switchboard for correspondence. The conversation is
the cream page; the switchboard is the frame around it. The interface should
feel left running on a desk, not opened in a tab: green baize, cream ink, one
brass lamp, fine rules where a lesser product would put a card.

The beta adds something the phase-1 design only promised: **many lines**. A
WhatsApp chat, a Telegram group, a Discord server and a Matrix room can sit on
the same desk. That does not turn ppipac into a SaaS dashboard. It turns the
desk into a patch panel. The operator sees which lines are live, which are
reconnecting, and which source a conversation belongs to, without a wall of
third-party colour.

Three claims hold the system together:

1. **One desk, many lines.** Sources are ports, not features. A new network
   gets a port tag and the same treatment as every other source.
2. **State is content.** Vault, bridge, sync, source, account, ephemeral,
   view-once and archive state are readable in words, not inferred from colour.
3. **The conversation is the widest thing.** Chrome stays quiet. The reading
   column gets the measure; the switchboard gets the edges.

The beta posture is not a global banner. It is a small cut-corner `Beta` tag on
surfaces that are still moving. A feature that is not real is hidden, not
mocked.

---

## The port grammar

The identity is built from one repeated shape: the **square port**.

| Shape | Meaning | Where |
| --- | --- | --- |
| Filled square | present, connected, live | bridge state, source node |
| Hollow square | absent, disconnected, off | bridge state |
| Half-filled square | connecting, reconnecting, syncing | bridge state |
| Cross in a square | error, failed | bridge state |
| Dashed square | local, provisional, archived | local polls, sealed media, archive |
| Lock glyph | locked | vault circuit (existing app glyph) |
| Open lock glyph | unlocked or plain | vault circuit (existing app glyph) |

Rules:

- The shape always carries a word or an accessible name. Never colour alone.
- A port is not a notification dot. The signal port marks attention; ordinary
  metadata uses moss and rules.
- Ports are square. Do not round them into pills or circles. Source tags may
  have a cut corner; status rings may be a broken square. Those are the only
  deviations.
- A trace is 1.5 px in icons and 1 px as a structural rule. It turns at 90°,
  not at decorative angles.
- Brass is the **one lamp**. It appears in the i-dot, the bridge loop of the
  spectacles, unread counts, the active source underline, and focus. If
  everything is brass, nothing is.
- The spine uses short state words (`Live`, `Sync`, `Off`, `Error`) to fit 72
  px. Details and the status sheet use the full words (`Connected`, `Syncing`,
  `Disconnected`, `Error`). Vault state always uses the lock glyph and a word.

---

## Palette

Dark is the theme: a green baize ground, cream text, one brass lamp. The same
values are in the ClipSpace showcase, so the marketing page and the app read as
one product.

| Token | Value | Role |
| --- | --- | --- |
| `--pp-paper` | `#131f1a` | ground, reading surface |
| `--pp-paper-sunk` | `#0f1813` | list, archive, sealed states |
| `--pp-paper-raised` | `#1b2a23` | dialogs, writing surface |
| `--pp-ink` | `#f2ede0` | body, headings |
| `--pp-moss` | `#9daa9f` | metadata, timestamps |
| `--pp-rule` | `#f2ede01a` | cream hairlines |
| `--pp-edge` | `#7d8f82` | input boundaries, dashed edges |
| `--pp-signal` | `#d9a441` | attention, unread, focus, one action |
| `--pp-signal-ink` | `#e5b455` | brass-soft for signal text on raised/wash |
| `--pp-ok` | `#8fc9a8` | connected, live |
| `--pp-sync` | `#d8c07a` | syncing, reconnecting |
| `--pp-warn` | `#e0a06a` | plain storage, degraded |
| `--pp-danger` | `#e8897d` | error, destructive copy |
| `--pp-spine` | `#0b1511` | status column, a darker green |
| `--pp-spine-ink` | `#f2ede0` | status column text |
| `--pp-spine-soft` | `#9daa9f` | status column metadata |
| `--pp-spine-signal` | `#e5b455` | signal on spine |

Contrast notes (on paper `#131f1a`):

- ink 14.5:1; moss 7.0:1; danger 6.7:1; ok 8.9:1; sync 9.5:1.
- signal (brass) is 7.5:1 on paper, 6.7:1 on paper-raised and 5.9:1 on wash,
  so it may carry small text — but it is still the attention colour, not body.
- edge is 4.9:1 on paper; it is a boundary colour, not body text.
- green ink on brass is 7.5:1 too: primary buttons are cream or brass with
  green labels, never cream text on brass.

There are **no per-source colours**. WhatsApp does not get green, Telegram does
not get blue, Discord does not get blurple. The source tag is ink. The networks
do not get to paint the desk.

Status colour rules:

- Signal only for the state that needs the operator: unread, active line,
  focus, a single primary action, an error that needs attention. It is not a
  success colour.
- Connected and live use `ok`; syncing uses `sync`; degraded/plain uses `warn`;
  error uses `danger`; offline/absent uses moss.
- Colour is the third signal, after shape and word.

---

## Type

Two families, the same pair as the ClipSpace showcase. Web loads them with
`next/font/google`; mobile loads the `@expo-google-fonts` packages.

| Family | Role | Weights |
| --- | --- | --- |
| **Bricolage Grotesque** | display: page and section headings; the live face behind the outlined wordmark | 400-700 |
| **Instrument Sans** | interface, labels, buttons, status, and the reading column | 400-700 |

Why: Bricolage gives headings the showcase's editorial edge and is the live
model for the outlined wordmark; Instrument Sans is a plain, high-x-height text
face that holds 17 px correspondence without a serif's extra weight. Familjen
Grotesk and Literata are retired on web and mobile. The desktop bundle still
embeds them until its TTF assets are replaced — its palette is already unified.

Scale:

| Role | Size / line | Family |
| --- | --- | --- |
| micro | 11 / 16 | Instrument 500 |
| meta | 12 / 18 | Instrument 500 |
| UI small | 13 / 20 | Instrument 500 |
| UI | 14 / 24 | Instrument 400-500 |
| message meta | 15 / 24 | Instrument 500 |
| message | 17 / 29 | Instrument 400 |
| section | 20 / 28 | Bricolage 600 |
| page | 26 / 31 | Bricolage 600 |
| display | 34-44 / 1.0-1.05 | Bricolage 700 |

Rules:

- Message measure 66-72ch. UI measure 44-60ch. Forms 44ch. No justified text.
- Left align everything. Do not centre message text.
- `font-variant-numeric: tabular-nums` for timestamps, counts, vote totals and
  durations.
- No all-caps labels. Source codes (`WA`, `TG`) are codes, not labels; they may
  use 0.02em tracking. Everything else is sentence case.
- No tracked-out eyebrow above sections. No monospace face for technical
  values; use Instrument Sans with tabular numerals.
- Italic is for titles, quotations and editorial emphasis, not for a single
  accented word in a heading.
- Do not use a third family. There is no "code" or "data" face in the brand.
- `.message-body` stays on the body face, not the display face: display is for
  headings and the wordmark.

---

## Space, layout, rules

Base unit: 4 px. Scale: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80.

Token reference (canonical values in `brand/tokens.css`):

| Token | Value | Use |
|---|---:|---|
| `--pp-space-0..20` | 0 / 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 80 px | spacing scale |
| `--pp-spine-width` / `-compact` | 72 / 56 px | status/source spine |
| `--pp-list-width` / `-compact` | 320 / 300 px | chat list |
| `--pp-details-width` | 300 px | details/thread pane |
| `--pp-row-height` | 64 px | chat rows |
| `--pp-header-height` | 56 px | pane headers |
| `--pp-measure` / `-wide` / `-form` | 68ch / 72ch / 44ch | reading / wide / form |
| `--pp-radius-none/compact/control/card/sheet/pill` | 0 / 6 / 12 / 12 / 16 / 999 px | planes / compact marks / controls and cards / sheet tops / chips and pills |
| `--pp-border-hairline/strong` | 1 / 2 px | rule / emphasis |
| `--pp-focus-ring/offset` | 2 / 2 px | keyboard focus |
| `--pp-dash-pattern` | `2.5 2` | provisional/local/archived edges |

Motion tokens: `--pp-dur-state` 120ms, `--pp-dur-reveal` 180ms, `--pp-dur-pane` 240ms; easings `--pp-ease-standard` `cubic-bezier(0.2,0,0,1)`, `--pp-ease-exit` `cubic-bezier(0.4,0,1,1)`, `--pp-ease-none` linear.

Desktop (≥1280 px) has four zones:

```
┌────────────────────────────────────────────────────────────────────────────┐
│ ppipac                         search                    vault · account   │
├──────────┬──────────────────┬──────────────────────────────┬───────────────┤
│ Sources  │ Conversations    │ Alice                        │ Alice         │
│          │ search           │ WhatsApp · online            │ WhatsApp      │
│ WA  Live │ All  WA  TG  DC  │                              │ Bridge Live   │
│ TG  Sync │ ───────────────  │ Tuesday, 2 December          │ Vault Locked  │
│ DC  Off  │ Alice        2   │ ───────────────────────────  │               │
│ + Add    │ WhatsApp  14:32  │ Alice                        │ [Lock now]    │
│          │ Yesterday I…     │ 14:30                        │               │
│ Vault    │                  │ Yesterday I walked to the…   │ Danger zone   │
│ Locked   │ Bob              │                              │ [Log out]     │
│ Sync Live│ Telegram  Mon    │ You                          │               │
│          │ The photos are…  │ 14:32 · Delivered            │               │
│ account  │                  │ Sounds good. See you there.  │               │
│          │                  │ [reply preview]              │               │
│          │                  │ Write a message…             │               │
└──────────┴──────────────────┴──────────────────────────────┴───────────────┘
```

### The spine is a patch column

The 72 px spine is still the signature element, but it now carries the beta's
lines. Top to bottom:

1. the compact mark or wordmark;
2. a `Sources` label in 11 px Instrument Sans 500, not all caps;
3. one row per source, up to three visible: a 18 px port tag, the source code
   or state word, and a 1 px trace that runs through the nodes;
4. an `Add source` row with a dashed tag;
5. a `More sources` row if there are more than three;
6. the vault circuit: lock/unlock mark + state word (`Locked`, `Unlocked`,
   `Plain`);
7. sync: state word (`Live`, `Syncing`, `Offline`);
8. the account cell at the bottom, username only.

Each row is a real button with an accessible name that includes the full source
name and state (`WhatsApp, connected`). The full name appears in the chat list,
conversation header and details; the spine can use the code because the same
tag is used everywhere else. This is the one place a code may stand without a
visible full name, because the spine is a summary and the accessible name is
complete. If a source code is ambiguous, add a small state word rather than a
second icon.

At tablet the spine narrows to 56 px and drops the state word; the tag keeps an
accessible name. At mobile the spine becomes a status button in the header and
a sheet with full labels.

### Conversation surface

- Chat list 320 px. One `h1`, a search filter, a source filter row, then rows
  separated by hairlines. Rows are not cards.
- Source filter: text buttons with a port tag; active is a 2 px signal rule
  under the label, not a filled pill. If the row overflows, scroll it; do not
  wrap it into a second row of chips.
- Chat row: title, source tag + source name, time, unread count, snippet. The
  source appears once per row, in the meta line. No repeated badge next to the
  title.
- Conversation: one reading column for both directions, 68ch. Incoming is
  plain. Outgoing gets a pale `wash` ground and a 2 px left rule in `rule`
  (signal only while sending). `You` is in the meta line. This is
  correspondence, not a bubble fight.
- Consecutive messages from one sender group under one meta line. Do not repeat
  avatars. Day separators are a hairline with the date set on it, not a pill.
- Composer is a writing surface: a top rule, a growing textarea, then Attach,
  the Enter/Shift+Enter hint, and Send. Reply/edit previews sit above the
  textarea. Upload progress replaces the hint.
- Details 300 px at ≥1280, overlay below. Contact, source, bridge state, vault
  state, then destructive actions after a rule and a confirmation that spells
  out consequences.

### Rules and surfaces

- 1 px `rule` separates genuinely different things. 2 px `edge` marks an input
  boundary. 2 px `signal` marks focus or the active line. 1 px dashed `edge`
  marks local, sealed, or archived.
- No shadows. Elevation is a tint (`paper-raised`) plus a 1 px boundary.
  Dialogs use a 1 px edge and a scrim; no blur, no glass.
- Radius: 0 for planes; 6 px for compact marks (checkbox, tag); 12 px for
  controls, inputs, cards and dialogs; 16 px for sheet tops; fully round for
  chips and pills.
- Table/list density: chat rows 64 px; message group gap 20 px; within-group
  gap 4 px; composer padding 16 px; pane gutters 20-24 px.
- 200% zoom and 320 px width must reflow without loss. The four zones become
  one pane plus a status sheet.

---

## Logo system

The short version; files and clear-space rules live in `brand/README.md`.

- **Primary wordmark:** lowercase `ppipac` in the geometric display cut
  (outlined Familjen Grotesk, drawn to sit close to Bricolage Grotesque), tight
  spacing, square i-dot in brass. This is the name when the name needs to be
  read. The web loads Bricolage Grotesque for live headings; the wordmark is
  always the outlined SVG, never retyped.
- **Compact mark:** two lowercase p's read as spectacles and as one continuous
  paperclip wire. Each bowl is a round lens, each descender is a free arm, and
  the loop between them is both the bridge and the paperclip's inner coil.
  This is the icon, favicon, and small chrome.
- **Lockup:** app tile + wordmark. Use where icon and name appear together.
- **App icon:** racing-green tile, brass wire, one cream bridge loop. No text.
- **Monochrome:** `-mono.svg` uses `currentColor`; the bridge loop stays part of
  the silhouette.
- **Clear space and minimums:** wordmark 120 px wide; mark 16 px; lockup 40 px
  high; source tag 16 px. No stretching, rotation, outline, shadow, gradient,
  or retyping.

The logo is not a chat bubble. The two p's are a pair of spectacles bent from
one paperclip wire; the loop between them is the bridge and the clip's inner
coil. That is the whole joke, and it is enough.

---

## Sources, status, and accounts

Use these words consistently:

| Word | Means | Not |
| --- | --- | --- |
| **source** | a connected network account, e.g. WhatsApp | "integration", "channel" |
| **bridge** | the process that connects a source to ppipac | "source" |
| **line** | brand copy for a source's route; not a UI noun | a chat |
| **account** | the ppipac user on this server | a network account |
| **vault** | encryption at rest for this account | E2E, zero-knowledge |
| **status** | WhatsApp Status, a type of update | a source |
| **channel** | WhatsApp Channels, one-way broadcast | a source |

### Source row

Every source appears the same way: port tag, full name, state word, last sync.

```
WA  WhatsApp        Connected       synced 2 min ago
TG  Telegram        Reconnecting    retrying in 5s
DC  Discord         Disconnected    —
MX  Matrix          Error           check the bridge
```

- The tag is 18-20 px, ink, cut corner. The name is 13-14 px. The state word is
  12 px in the state colour. Last sync is 11-12 px moss.
- No network colours, no official logos, no "connected" green dot alone.
- The state shape precedes the word: filled, half, hollow, cross, dashed.
- A reconnecting source says when it will retry, if known. A disconnected source
  says messages will sync when it reconnects. An error names the next action.

### One place for status

The spine (desktop) and status sheet (mobile) are the one place to see vault,
source, bridge and sync state. Do not duplicate the same badge in the chat list,
header and details. The details pane may repeat the source's bridge state
because it is the place where the source is managed; it must not add a second
sync indicator.

### Account status

Account is a name and a server, not an avatar and a plan. Show the username, the
server origin, and the vault state (`Locked`, `Unlocked`, `Plain`). No "team
members", no usage graph, no fake plan badge. The account cell is the last thing
in the spine and the first thing in settings.

### Source filter

`All`, then each source in the operator's order, then `Add source`. Active is a
2 px signal underline. The filter is a view over the same chat list, not a
separate page. Empty state: "No conversations from Telegram yet. They will
appear when the bridge syncs."

---

## Conversation details

- **Threads.** A thread is a branch off the correspondence column, not a card.
  The parent shows a `3 replies` port tag in its meta line. The thread opens in
  the details pane at ≥1280 and as an overlay below that; the conversation
  stays behind it. Inside, replies are indented 24 px with a 1 px vertical rule
  that starts at the parent's meta line and ends after the last reply. The root
  is quoted at the top on `paper-sunk` with a 1 px rule. No nested cards, no
  shadows, no second reading column. If a thread is open, the details toggle
  becomes `Thread` and a back action returns to details.
- **Reactions.** A reaction row sits under the message meta: emoji, count, and
  a 1 px boundary with 12 px radius. The operator's own reaction gets a signal
  underline, not a filled pill. Reactions are never the only way to read
  a message; they are supplementary.
- **Quoted replies.** Quote block: `paper-sunk`, 1 px left rule in `edge`,
  sender in 12 px moss, one line of the quoted text in 15 px Instrument Sans. Tapping
  the quote jumps to the original; the jump is a focus move, not a new page.
- **Edited/deleted.** `Edited` is a 11 px moss word in the meta line. Deleted
  is handled below. Delivery state is a word (`Sending`, `Sent`, `Delivered`,
  `Read`), not a double-check icon alone.

---

## Voice messages

Voice is correspondence with a waveform. It is not a music player and not a
podcast card. The waveform is the message.

```
┌──────────────────────────────────────────────────────────────────────┐
│ [▶]  ▁▃▅▂▇▃▁▅▂▆▃▁▅▂▇▃▁        0:18 / 0:42      1×   Transcript  ⌄  │
│      played = signal, rest = rule                                    │
└──────────────────────────────────────────────────────────────────────┘
```

- **Container:** no bubble. The voice row sits in the same reading column as
  text, with a top rule if it follows a different sender. While playing, a 2 px
  signal left rule marks the row; no background wash, no glow.
- **Play/pause:** a circle, not a rounded square: 34 px on mobile, 36 px on the
  web (44×44 at mobile widths), 1 px edge on the web. The triangle is ink; pause
  is two 2 px bars. The button is labelled "Play voice message" / "Pause voice
  message".
- **Waveform:** 2 px bars, 2 px gaps, square ends, heights 3-22 px. Played bars
  are signal; unplayed bars are rule; the playhead is a 1.5 px ink line. No
  rounded bars, no gradient, no animated idle shimmer. Bars are decorative for
  screen readers; the slider carries the time.
- **Time:** `m:ss / m:ss`, 12 px moss, tabular numerals. The total is known
  before playback; the elapsed is not announced every second.
- **Speed:** a text button `1×` that opens `1×`, `1.5×`, `2×`. Keep pitch. The
  current speed stays visible next to the time; do not hide it in an overflow
  menu. The button's accessible name is "Playback speed, 1.5 times".
- **Transcript:** a disclosure labelled `Transcript`, 12 px. When open, the
  transcript uses Instrument Sans 15/1.6 at 66ch, with a 1 px left rule in `rule` and
  a 12 px moss label `Transcript`. If the transcript is local, say `Transcript
  on this device`; if it is from the source, say `Transcript from WhatsApp`. Do
  not claim a transcript exists if it does not. If unavailable: `No transcript
  for this voice message.` — not an error.
- **States:**
  - recording: a filled signal square, elapsed time, `Stop and send`; no
    looping waveform animation.
  - uploading: a row of square progress cells under the waveform; `Cancel`.
  - sending: muted row, `Sending`.
  - failed: `Voice message didn't upload.` + `Retry`.
  - played: the row stays. Do not collapse it or hide the waveform.
- **Accessibility:** the waveform is a slider with `aria-valuemin`,
  `aria-valuemax`, `aria-valuenow`, and `aria-valuetext="0:18 of 0:42"`.
  Arrow keys seek ±5 seconds; Home/End jump. The transcript toggle uses
  `aria-expanded`. Speed is a menu with checkmarks, not a cycling button that
  changes without announcement.

---

## View-once, ephemeral, deleted

These are three different promises. Do not use one visual for all three.

| State | Promise | Visual | After |
| --- | --- | --- | --- |
| **View once** | opens once, then unavailable | dashed square seal, numeral `1`, `View once · Photo` | `Opened once · not available` |
| **Disappearing** | disappears after a timer | square clock, dashed right edge, `Disappears in 7 days` | `Expired` or `Expired · archived copy` |
| **Deleted** | removed for others, retained on this server | open tray, `Deleted · archived copy` | `Reveal archived copy` |

### View once

- Sealed state: no thumbnail, no blur, no filename. A dashed 1 px `edge` square
  on `paper-sunk`, a 11 px `1`, and a label: `View once · Photo` or `View once ·
  Video`. The row is 44 px tall.
- Opening is a deliberate act. Use a dialog: `Open view-once photo? It can be
  opened once. Opening it now uses your one view.` Buttons: `Open` (primary)
  and `Keep sealed` (secondary). Escape keeps it sealed; focus returns to the
  row. Do not auto-open on tap.
- Opened: `Opened once · not available` with the dashed seal dimmed to `rule`.
  No thumbnail, no download, no forward, no transcript. If the media is still
  being fetched, say `Opening…`; if it fails, say `This view-once photo was
  already opened.` and do not offer retry.
- Owner reveal: a separate action, `Reveal archived copy`. Warning: `Reveal
  archived copy? This was meant to be viewed once. Revealing keeps it in your
  history.` After reveal, show the media with a `paper-raised` tab labelled
  `Archived copy` and a 2 px signal left rule. The copy is retained; do not say
  "secure erase" or "gone forever".
- Never use an eye icon. The eye promises looking; the seal promises a limit.

### Disappearing messages

- Per conversation: `Disappearing messages: 7 days`. The setting is a line in
  details, not a global toggle with a flame.
- A disappearing message shows a square-clock mark and `Disappears in 7 days`
  in the meta line. The timer is not counted down per second; show the absolute
  expiry on focus/hover (`Expires 9 December, 14:32`).
- A dashed right edge on the message row marks ephemeral content. When it
  expires, the row becomes `Expired` on `paper-sunk`; if the server retained a
  copy, add `Expired · archived copy` and the same reveal path as deleted. Do
  not imply that expiry is secure erasure.
- Do not use a flame, a bomb, or a countdown ring.

### Deleted messages

- Deleted row: open-tray mark, `Deleted · archived copy`, 1 px dashed `edge`,
  `paper-sunk`. No fake blank bubble, no "This message was deleted" alone. The
  row explains what happened and what can be done.
- `Reveal archived copy` opens a confirmation: `Reveal archived copy? This
  message was deleted for everyone. A copy stays on your server.` After reveal:
  the original content, a `paper-raised` tab `Archived copy`, a 1 px rule, and
  moss meta. Reactions and edits are hidden. No forward.
- Delete actions:
  - `Delete for me` hides it locally.
  - `Delete for everyone` removes it for other people. The confirmation says:
    `Delete for everyone? It will be removed for other people. A copy stays
    encrypted on your server.`
  - Destructive copy uses `danger`; ordinary state does not.
- Retained is not recoverable-forever. Use "retained" and "archived copy", not
  "secure deletion".

---

## Polls

Polls are tallies, not progress bars. Native polls come from the source; local
polls exist only on this server and must say so.

```
Poll  [WA]  WhatsApp                                    9 votes
Which evening works?

[■] Thursday 19:00      ████░░░░░░   4   44%
[ ] Friday 19:00        ███░░░░░░░   3   33%
[ ] Saturday 19:00      ██░░░░░░░░   2   22%
```

- **Native poll:** source tag + `Poll` label, question in Instrument Sans 17-19, total
  votes at the right. Options are rows, not cards. Each row has a square
  selection control, the option text, a 10-cell tally, the vote count and the
  percentage. The leading option's filled cells use signal; other filled cells
  use ink. The selected row has a filled control and a 2 px signal left rule.
- **Local poll:** a 1 px dashed `edge` boundary around the poll, label
  `Local poll · not sent`, and a line `Only people on this server can see this
  poll.` Never show local results as if they came from the network. The
  `poll-local.svg` mark and dashed boundary carry this state.
- **Single vs multi:** single choice uses a square radio (filled centre);
  multi-choice uses a square checkbox (filled square). Both are square; do not
  mix circles and squares in one poll.
- **Closed:** `Closed` in the meta line; no voting controls; results stay.
  A closed local poll also says `Local poll · not sent`.
- **No votes:** `No votes yet.` + `Vote` on the first option. Do not show empty
  bars as if they were data.
- **Accessibility:** `fieldset`/`legend`, real radios/checkboxes, results as
  text (`4 votes, 44 percent`), and a polite live region only after the
  operator's own vote. Do not announce every tally change.

---

## WhatsApp statuses, channels, disappearing

WhatsApp adds three types that are not sources. Keep the distinction.

### Status

- A status is a ring of updates under a source, not a new source. The mark is a
  broken square ring with a centre port (`status-ring.svg`); unseen uses a
  signal segment, seen uses `rule`. Do not copy WhatsApp's green ring.
- The status viewer is full-bleed media on `spine` with the source tag, a name,
  a time, and a row of square progress ticks at the top. Tap/hold pauses; arrow
  keys move; Escape closes. Auto-advance is expected, but respect reduced motion
  by disabling transitions, not by removing the timer; always offer pause.
- Status is one-way. Do not show a composer. A reply, if supported, opens a
  normal conversation and says so.

### Channels

- A channel is one-to-many. The mark is one port broadcasting to three
  (`channel.svg`); label `Channel`, always with the source tag.
- The composer is replaced by `Channel · read only` (or `React` if the source
  supports reactions). Do not show a send button that cannot send.
- Channel messages are still correspondence: one reading column, source tag,
  no card. A channel is not a "feed" and gets no special accent colour.

### Disappearing messages

- Covered above: square clock, dashed edge, absolute expiry, no flame, no
  per-second countdown. The setting lives in details, per conversation. The
  source may impose its own timer; if so, say `Set by WhatsApp` instead of
  implying ppipac controls it.

---

## Motion

Motion explains a change. It does not decorate arrival.

- **No ambient motion.** No looping shimmer, no breathing status dots, no
  autoplay video, no parallax.
- **One orchestrated moment.** The lock engaging may draw a 1 px rule across the
  conversation, then settle into the locked state. A source connecting fills
  one port node. The first-run desk may assemble its rules once. Nothing else
  loops.
- **Durations:** 120 ms for state and focus; 180 ms for reveal, transcript,
  sealed-to-open; 240 ms for pane/drawer. Nothing over 300 ms.
- **Easing:** `cubic-bezier(0.2, 0, 0, 1)` for enters;
  `cubic-bezier(0.4, 0, 1, 1)` for exits. No spring, no bounce.
- **Message arrival:** only when the conversation is open and the operator is
  at the bottom: 120 ms opacity and a 4 px settle. No slide-up on every row, no
  stagger across the list.
- **Voice:** only the played waveform changes; no idle animation. Poll results
  fill once over 180 ms, no loop. View-once reveal draws a rule, not a flash.
- **Reduced motion:** `prefers-reduced-motion: reduce` removes transforms and
  transitions, keeps focus and state changes immediate. Do not remove the
  status timer; offer pause.

---

## Iconography

- 24×24 grid, 20 px live area, 1.5 px stroke, square ends. Round caps only where
  an organic curve is the meaning (play, reply); never mix within an icon.
- Filled shapes are ports, state nodes, or the live portion of a waveform. A
  fill that is only decoration is wrong.
- Icons are paired with text when the meaning is not universal. The source tag
  is always paired with the source name in the list/header/details; `Status`,
  `Channel`, `View once`, `Disappears` and `Poll` always carry words. State
  icons that are universally readable (loading, offline, tick, clock, typing
  dots) may stand alone with an accessible name — see `docs/UI-GUIDELINES.md`.
- The `ui/` set is the reference. If an icon is missing, draw it on the same
  grid; do not import a rounded icon library.
- Do not use the spectacles mark as a UI icon. Do not use a chat bubble for
  "message"; the conversation is already on screen.

---

## Quiet states: icon/logo first, text last

Whenever one icon, logo or illustration communicates the state, do not add
explanation text. Hierarchy: **logo > icon > short noun/action > sentence**
(a sentence only for a complex failure or decision the user must understand).
Full rule, examples and checklist: `docs/UI-GUIDELINES.md`.

- **Loading / splash:** ppipac mark (or Šolta.tech logo where that is the
  brand in context) + one subtle indeterminate cue or nothing; no multi-line
  copy, status paragraphs, jokes or version strings. Accessible label via
  `role="status"`/visually hidden text.
- **Empty / permission:** one icon + short label + at most one action.
- **Error:** icon + what failed in a few words + `Retry`; never raw errors,
  stacktraces, internal paths or technical URLs.
- **Offline / queued / sync / typing:** minimal one-line or icon-only state
  (offline icon, clock on the bubble, spinner/port shape, typing dots); no
  repeated "Waiting for…" or "Queued — will send when online" paragraphs.
- **Success:** tick/icon or one-word toast (`Copied`, `Saved`), no sentence.

Accessibility keeps `aria-label`/live regions for icon-only states; motion is
restrained and respects `prefers-reduced-motion`.

---

## Voice and copy

Plain, specific, calm. Sentence case. Active voice. Name things by what the
person controls. Keep an action's name through the flow.

Preferred nouns:

- source, bridge, account, vault, conversation, message, thread, poll, status,
  channel, archived copy.
- Not: integration, connector, workspace (as a product noun), inbox zero,
  AI assistant, secure erase.

Preferred actions:

- `Connect WhatsApp`, `Add source`, `Reconnect`, `Lock now`, `Unlock`, `Show
  transcript`, `Play`, `Pause`, `Open once`, `Keep sealed`, `Reveal archived
  copy`, `Delete for me`, `Delete for everyone`, `Vote`, `Close poll`,
  `Follow channel`, `Mute source`.

Empty states lead with an icon and a short label plus at most one action; add
one short sentence only when orientation is genuinely needed:

- `No conversations from Telegram yet. They will appear when the bridge syncs.`
- `No polls yet. Ask a question or wait for one from the source.`
- `No voice messages here. Record one with the microphone button.`

Errors say what happened and what to do; prefer icon + one short action when
that is enough. No apologies, no vague "Something went wrong":

- `Voice message didn't upload. Retry.`
- `This view-once photo was already opened.`
- `The archived copy could not be revealed. Check that the vault is unlocked.`
- `Telegram is disconnected. Messages will sync when it reconnects.`
- `This poll is local. Only people on this server can see it.`

Honesty rules:

- Say `encrypted at rest`, never `end-to-end encrypted`, unless the transport
  itself is E2E and you name whose encryption it is.
- Say `archived copy` and `retained`, not `secure erase` or `recoverable
  forever`.
- Say `source` for the network account and `bridge` for the connector. Do not
  call a source a channel.
- Do not use "AI" as a feature name or a gradient as an explanation. If a
  transcript is machine-generated, say where it came from and that it can be
  wrong.

---

## Accessibility

WCAG 2.2 AA is the floor, not the aspiration.

- Contrast: body 4.5:1, non-text 3:1. Brass signal is 7.5:1 on paper and
  8.1:1 on paper-sunk, so it can carry small text; it is still the attention
  colour. Never use colour alone for state.
- Focus: 2 px `signal` ring, 2 px offset, on every interactive element. The
  ring must survive on paper, paper-sunk and spine.
- Targets: 44×44 px on touch. Voice play, source rows, poll options, status
  controls and composer actions all meet this.
- Keyboard: tab order follows visual order. Arrow keys move the chat list and
  the status viewer where it helps. Escape closes drawers, dialogs, transcript
  disclosures and the status viewer; focus returns to the trigger.
- Screen readers: one `h1` per page. Real buttons and links. `aria-current` on
  the active conversation. `role="log"` and polite announcements for new
  messages only when the conversation is open and unmuted. Announce a source
  state change once; do not announce a timer every second.
- Voice: slider semantics, `aria-valuetext`, keyboard seek, transcript
  `aria-expanded`, speed menu with checkmarks.
- View-once: the warning is a dialog with a focus trap; `Open` and `Keep
  sealed` are both keyboard reachable; the consumed state has a text
  description, not just a dimmed image.
- Polls: fieldset/legend, real inputs, results as text, live region only after
  the operator's vote.
- Status viewer: pause control, keyboard navigation, alt text for media where
  available, otherwise `Status video from Alice, 12 seconds`.
- Timers: absolute expiry is available in text; countdowns are not announced
  continuously. `prefers-reduced-motion` is respected without removing the
  ability to pause.
- Zoom 200% and 320 px width: no loss of content, no horizontal scroll for the
  reading column, source filters reflow or scroll with visible affordance.

---

## Component recipes (implementation-ready)

Do/Don't rules for the components used on every platform. Keep structure with borders/tints, not elevation.

### Button and focus

```css
/* Do */
.pp-button {
  font: 500 14px/24px var(--pp-font-ui);
  color: var(--pp-ink);
  background: transparent;
  border: 1px solid var(--pp-edge);
  border-radius: 12px;
  padding: 8px 12px;
  box-shadow: none;
}
.pp-button:focus-visible { outline: 2px solid var(--pp-signal); outline-offset: 2px; }
.pp-button[data-variant="primary"] { background: var(--pp-signal); color: var(--pp-paper); }
/* Don't: border-radius: 999px; box-shadow: 0 4px 12px rgba(...); gradient backgrounds; all-caps labels */
```

Do: sentence-case action, 12 px radius, signal used once. Don't: pill, shadow, gradient, or signal on every control.

### Rule, row, incoming/outgoing message

```css
/* Do: rows are separated by hairlines; no card surfaces */
.pp-row { min-height: 64px; border-bottom: 1px solid var(--pp-rule); background: transparent; }
.pp-message--incoming { background: transparent; }
.pp-message--outgoing { background: var(--pp-signal-wash); border-left: 2px solid var(--pp-rule); }
.pp-message--sending { border-left-color: var(--pp-signal); }
/* Don't: .pp-row { border-radius: 12px; box-shadow: ...; background: white; } */
```

Do: outgoing uses wash + short left rule; longest line 68ch. Don't: chat bubbles, card grid, or centre-aligned message text.

### Source tag, state, active filter

```css
/* Do */
.pp-source { display: inline-flex; gap: 8px; color: var(--pp-ink); font: 500 13px/20px var(--pp-font-ui); }
.pp-source img { width: 18px; height: 18px; }
.pp-filter[aria-current="true"] { box-shadow: inset 0 -2px var(--pp-signal); border-radius: 0; }
/* Don't: network colours, filled pills, rounded tags, or colour-only state */
```

STATE_SHAPE_ORDER: filled=connected, half=syncing, hollow=offline, cross=error, dashed=local/archived. Always pair shape with a word.

### Dialog / sheet

```css
/* Do: tint + hairline + scrim; no glass */
.pp-dialog { background: var(--pp-paper-raised); border: 1px solid var(--pp-edge); border-radius: 12px; }
.pp-scrim { background: color-mix(in srgb, var(--pp-spine) 42%, transparent); }
/* Don't: backdrop-filter: blur(...); box-shadow; 24px radius; nested cards */
```

Do: Escape closes and focus returns. Don't: animated entrance over 240ms, pulsing badges, or fake affordances.

## Implementation handoff (exact tokens)

Use `brand/tokens.css` as the only source of truth. Do not copy hex values into components except in platform theme modules that mirror these tokens.

| Category | Tokens (exact) |
|---|---|
| Colour | `--pp-paper #131F1A`, `--pp-paper-sunk #0F1813`, `--pp-paper-raised #1B2A23`, `--pp-ink #F2EDE0`, `--pp-moss #9DAA9F`, `--pp-rule #F2EDE01A`, `--pp-edge #7D8F82`, `--pp-signal #D9A441`, `--pp-signal-ink #E5B455`, `--pp-ok #8FC9A8`, `--pp-sync #D8C07A`, `--pp-warn #E0A06A`, `--pp-danger #E8897D`, `--pp-spine #0B1511`, `--pp-spine-ink #F2EDE0`, `--pp-spine-soft #9DAA9F`, `--pp-spine-signal #E5B455` |
| Type | `--pp-font-ui "Instrument Sans", ui-sans-serif, system-ui, sans-serif`; `--pp-font-reading "Instrument Sans", ...`; `--pp-font-display "Bricolage Grotesque", "Instrument Sans", ...`; sizes 11/12/13/14/15/17/20/26/44 with line tokens as in `tokens.css`; weights 400/500/600/700 |
| Space/radii/layout | 4px base (`--pp-space-*`), radii 0/6/12/12/16/pill, borders 1/2, focus 2+2, row 64, header 56, spine 72/56, list 320/300, details 300, measures 68/72/44ch |
| Motion | 120/180/240ms; standard `cubic-bezier(0.2,0,0,1)`; exit `cubic-bezier(0.4,0,1,1)`; no loops/bounce; honor `prefers-reduced-motion` |

Platform notes:
- **Web (Next.js/Tailwind):** `apps/web/app/globals.css` aliases `--color-*` to these values; fonts come from `next/font/google` (Bricolage Grotesque + Instrument Sans); use SVG assets from `/brand/...`; use non-label source SVG + live text.
- **Mobile (React Native/Expo):** `apps/mobile/lib/theme.ts` mirrors the palette; `@expo-google-fonts/bricolage-grotesque` and `instrument-sans` load the same pair; icons come from `brand/app/*`; Android adaptive background `#131F1A`.
- **Desktop (iced, pure Rust):** `apps/desktop/crates/app/src/theme.rs` mirrors the palette and the 6 px control radius; no shadows/gradients; 2 px brass focus ring. Its bundled fonts are still Familjen Grotesk and Literata until the font assets are swapped.

See `brand/INTEGRATION.md` for exact source→destination paths and code touchpoints.

## Beta posture

Beta is a posture, not a badge on every screen.

- Use `beta-tab.svg` only on a surface whose behaviour may still change:
  local polls, transcripts, a new source in preview. The tag is a 1 px
  cut-corner outline with `Beta` in 9 px; it does not pulse.
- Do not put a global "Beta" banner over the workspace. The product is the
  workspace; a banner is marketing chrome.
- Do not ship fake affordances for features that are not real. If a source is
  not connected, say so; if a transcript is not available, say so; if a poll is
  local, say so.
- A beta label is not an excuse for a broken empty, error, locked or offline
  state. Hide the feature until the state is designed.
- Version the system in docs and release notes (`Beta 1`), not in the interface
  unless the operator is looking at About.

---

## What was rejected

- **Generic chat bubbles.** Right-aligned bubbles break the reading column and
  make long correspondence feel like a toy. One column, pale outgoing wash,
  short left rule.
- **Per-network colours and official logos.** They make the desk look like a
  integration directory and create trademark and contrast problems. Port tags
  carry identity; text carries the name.
  Exception, at the owner's request: inbox chat rows keep their source badge
  (the WhatsApp mark on a green circle, a monogram for the rest).
- **Cream + serif + terracotta.** It is the default "calm" costume. The
  ground is racing green, the ink is cream, the accent is brass, and the
  display face does the editorial work — no serif and no oxide orange.
- **Light paper as the primary theme.** The desk is dark-first: green baize
  and cream, as on the ClipSpace showcase. A light theme would need its own
  palette, not an inversion, and is not shipped.
- **SaaS cards, shadows, gradients, glass.** Rules and tints are structure.
  One radius does not fit every surface, and a shadow is not hierarchy.
- **A grid of source logos.** The sources are ports in one system, not a logo
  wall.
- **A cartoon pair of glasses.** The mark is two p's first and spectacles
  second: no eyes, highlights, nose piece, or literal frame. The bridge loop is
  the paperclip's inner coil, not a container.
- **Rounded progress bars for polls.** Tallies are square cells; a bar chart is
  a different promise.
- **A flame for disappearing messages, an eye for view-once, a spinner for
  status.** Use a square clock, a seal, and a broken square ring.
- **Fake screenshots and placeholder social proof.** The product is the
  workspace; no marketing hero, no testimonials, no fake members.
- **All-caps tracked eyebrows and middle-dot meta strings.** Sentence case;
  separate spans or rules for metadata.
- **Numbered onboarding (01/02/03).** The content is not a sequence.

---

## Extending the system

When adding a source:

1. Use the same 24 px cut-corner tag, a two-letter code, and a text label.
2. Use ink, not the network's colour. Add a state row to the spine.
3. Add the tag and a label lockup to `source/`, and update `sources-sheet.svg`.
4. Add the full name to the source filter and the accessible name.
5. Check that the source can be disconnected, reconnected and errored without
   a new colour or shape.

When adding a state:

1. Choose one of the five shapes (filled, hollow, half, cross, dashed).
2. Pair it with a word and a colour token. If none fit, add a semantic token,
   not a raw hex.
3. Design the empty, loading, error and recovery states before the happy path —
   icon/logo first, copy last (`docs/UI-GUIDELINES.md`).

When adding an interaction:

1. Decide whether it is correspondence, a control, or a state.
2. If it is correspondence, it uses the reading column and Instrument Sans.
3. If it is a state, it uses a port shape, a word, and a token.
4. If it is provisional, use the dashed edge or the beta tag, not a new colour.
5. Add the asset to `ui/` on the 24 px grid, and a line to this document.

The system scales by sameness, not novelty. A new network should look like it
belongs on the same desk, not like a new app inside it.
