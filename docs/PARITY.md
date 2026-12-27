# Parity matrix — every surface, four modes

What it would take for **ppipac**, **Beeper**, **Instagram** and **WhatsApp** modes
to match their reference app screen by screen, not colour by colour. One row per
surface, one column per mode, and for every cell that is not already done, the
component, the element and the section of the reference doc that says so.

Sources of truth for the *references*:

- `docs/WHATSAPP-REFERENCE.md` — measured WhatsApp 2.26.48.78 (cited `WA §n`)
- `docs/INSTAGRAM-REFERENCE.md` — measured Instagram 374.0.0.43.67 (cited `IG §n`)
- `docs/BEEPER-REFERENCE.md` — Beeper 4.x, Compose build (cited `BP §n`)

Sources of truth for *ppipac*: the code, cited per row as `file:line`.

Research only, `beta`, 2026-12-14. No app code changed in this pass.

> **Update (2026-12-23, `beta` @ `a2a4670`).** This is the 2026-12-14 visual
> reference matrix and its measurements below are unchanged; it does **not**
> track functional/client parity. Since this pass: YORD became the default
> look on mobile, web and desktop (`a658591`, `bb2d34e`, `a892e46`) and web
> gained full appearance settings parity (`bb2d34e`, `02db981`), so the
> "ppipac is the control/defaults" baseline in §0 refers to the old pre-YORD
> look; new surfaces not in the 62 rows (SMS source, unified New chat,
> notification-level sheet, custom emoji editor, camera, experimental feed)
> are documented in [CLIENT-PARITY.md](CLIENT-PARITY.md). None of the B1–B15
> visual batches is recorded as closed in these docs; re-verify against the
> tree before starting one, and use TODO.md / DONE.md for current functional
> release status.

## 0. The punchline, measured from the code

| mode | colour tokens that differ from ppipac | structural keys it sets | what that means |
|---|---|---|---|
| ppipac | 0 of 31 (it *is* the defaults) | 0 of 26 | baseline |
| beeper | **24** | **0** | a recolour: same shapes, Beeper paint |
| instagram | **26** | **0** | a recolour: same shapes, Instagram paint |
| whatsapp | 28 | **22** | the only mode that also changes structure |

(`APPEARANCES` in `apps/mobile/lib/appearance.ts:128`; `MODE_VARIANTS` in
`apps/mobile/lib/variant.ts:133`; keys from `VARIANT_DEFAULTS`.)

`VARIANT_DEFAULTS` holds **26** structural keys. 25 of them reach a `StyleSheet`
through `lib/variant-style.ts` (`rowFrame`, `bubbleFrame`, `tickInk`). **One does
not:** `settings.rows` — declared at `variant.ts:121`, set to `"icon"` for
WhatsApp at `variant.ts:159`, and no settings screen reads it (`variant.ts:28`
says so out loud). Every settings row in every mode is still a chevron row.

So the honest starting point for this matrix is:

- **WhatsApp has 16 of 62 cells closed.** The inbox, the rows, the bubbles, the
  composer's height, the receipts and the reactions match. Its other 35 open
  cells are the rest of the app — chat header, day separator, sender placement,
  media, most sheets, both settings screens.
- **Instagram has 0 closed cells.** 51 of its 62 are `token` or `structure`, and
  every one of the 37 `structure` cells is work that does not exist yet, not
  work that is wrong.
- **Beeper has 3 closed cells** (bubble fills, reaction pills, palette). 47 are
  open, and 16 of those cannot even be specified — Beeper's reference is Compose
  and gives ratios, not dp.

## 1. How to read a cell

`status — element (citation)`

| status | meaning | who can do it |
|---|---|---|
| `same` | the mode already draws the reference's element with the reference's numbers | nobody |
| `token` | same structure, wrong value — a number/colour in `appearance.ts` or `variant.ts` | one agent, no device |
| `structure` | ppipac has something in that slot but it is composed differently — a different component tree | one agent + a screenshot to check |
| `absent` | no counterpart on one side. Marked `(keep)` when ppipac is the side that has something and the reference app simply has no such surface — those are not work | nobody |
| `UNVERIFIED` | the reference doc does not answer it. Needs a screenshot; never guessed | Jáchym's screenshot first |

The `file(s)` column is the ppipac side and is part of every cell: a cell that
says "structure — time into the preview line" means *that element inside that
file*. Where a cell needs a **different** file it names it inline.

## 2. Inbox

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 1 | header | `app/(app)/index.tsx:465` | same — search pill + two icon buttons | structure — `Inbox ⌄` title + compose icon right, no search field (BP §Screens shot 1) | structure — pencil left, `username ⌄` centre-left, and **no right-side icon** in either tablet render (the call+video pair belongs to the chat header; the phone header's right side is not measured); `header.kind` has no compose-left kind (IG §5, corrected in pass 2) | same — wordmark left + search + ⋮ via `header.kind: "title"` (WA §5) |
| 2 | search field | `app/(app)/index.tsx` `styles.header` | same — pill inline in the header | structure — no field in the inbox; search is its own screen behind a pill (BP §Screens shot 3) | structure — full-width `#EFEFEF`/`#262626` pill, magnifier, 36–38 dp tall (IG §5) | same — search is a screen behind the icon (WA §5) |
| 3 | filter chips | `app/(app)/index.tsx:1049` | same — 5 tabs, 36 dp, radius = height/2 | structure — taxonomy `all/dm/unread/groups/drafts/unanswered` and the chips live on the search screen (BP §Settings taxonomy, shot 3) | structure — capsule pills, radius 99 dp, 8 dp band margins (IG §5) | token — 32 dp chips (WA §5); taxonomy beyond All/Unread UNVERIFIED (WA §13 gap 3) |
| 4 | row pitch + avatar | `components/chat-row.tsx:227` | same — 68 dp pitch, 44 dp avatar | token — ≈180 px pitch, avatar not convertible (BP §Geometry: ratios only) | token — 72 dp pitch, 56 dp avatar (IG §5; the iPad render's 67 ÷ 52 px = 1.288 confirms the 72/56 pair without a 1:1 shot) | same — 77 dp / 49 dp wired (WA §5) |
| 5 | unread badge | `components/chat-row.tsx` `frame.badge` | same — 21 dp count pill, accent fill | structure — ≈78×58 px blue pill at the preview's trailing edge (BP §Geometry, shot 1) | structure — 8 dp `#0095F6` dot, **no count**, list trailing edge (IG §5; measured 6–7 px on a 52 px avatar = 7–7.5 dp, colour `#0095F6` exact) | same — 20 dp badge under the time (WA §5) |
| 6 | row preview | `components/chat-row.tsx:86` | same — one line, 13.5 dp, optional sender prefix | structure — **two-line** grey preview (BP §Screens shot 1, §Geometry) | structure — one line, `sender: ` prefix, 14 dp (IG §5) | same — 14 dp one line with bold sender prefix (WA §5) |
| 7 | row timestamp | `components/chat-row.tsx:182` | same — top-right, 11 dp | token — ≈13 sp, on the name's baseline, right (BP §Geometry) | structure — **inline at the end of the preview line**, grey (IG §5) | same — top-right, accent while unread (WA §5) |
| 8 | divider + selected row | `app/(app)/index.tsx:97` | same — inset hairline | structure — hairline inset to the text start, **no chevrons**, selected row a grey rounded inset card (BP §Screens shots 1, 5) | structure — no divider at all; selected row a grey rounded inset rect, shipped `#EFEFEF`, render `#F3F5F7` (IG §5) | same — `row.divider: false` (WA §5) |
| 9 | FAB | `components/fab-menu.tsx` | same — 3-item speed dial | structure — no FAB; compose is a header icon, bottom is a floating pinned-chats toolbar (BP §Screens shots 0, 1) | structure — none; compose in the header (IG §5) | structure — one 56 dp circle, no speed dial (WA §5, WA §12 #8) |
| 10 | empty inbox | `components/ui/empty-state.tsx` | same — brass mark + copy, left | structure — UNVERIFIED (BP has no empty-inbox shot) | structure — UNVERIFIED (IG §5 does not cover it) | structure — UNVERIFIED (WA §13 gap 3) |
| 11 | account / network rail | `components/source-rail.tsx` | same — pill rail above the list | structure — "Switch chat" **sheet** with avatar + network badge rows (BP §Screens shots 2, 5) | absent — Instagram has one network; the switcher is the header's `username ⌄` (keep) (IG §5) | absent — single account (keep) (WA §5) |
| 12 | offline banner | `components/offline-banner.tsx` | same — pill above the list | absent — no such banner in BP's screens (keep) | absent — no such banner in IG's DM (keep) | absent — WhatsApp shows a bar under the header, geometry UNVERIFIED (WA §13) |

## 3. Search

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 13 | search screen | `app/(app)/search.tsx` | same — field + result list | structure — grey pill with back ‹ inside, All/Inbox chips, 6 grey category circles, then rows (BP §Screens shot 3) | structure — UNVERIFIED (IG §8 does not cover DM search) | structure — field + result rows, no chips; UNVERIFIED (WA §13 gap 3) |
| 14 | result row | `components/chat-row.tsx` | same — chat row + snippet | structure — inbox rows under the category circles (BP §Screens shot 3) | structure — UNVERIFIED (IG §8) | structure — UNVERIFIED (WA §13 gap 3) |

## 4. Chat thread

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 15 | header actions | `app/(app)/chat/[id].tsx:1456` | same — search + more | structure — call + ⓘ (BP §Screens shot 2) | structure — voice call + video (IG §6) | structure — video + call + ⋮ (WA §12 #9, not done) |
| 16 | header type | `chat/[id].tsx` `headerTitle` | same — 16 dp title + micro meta line | token — ≈16 sp name, 13 sp network caption (BP §Geometry) | token — 14 sp bold title (**IG §12 conflict 1**), 12 sp handle (IG §6) | token — name + participants; sizes UNVERIFIED (WA §6) |
| 17 | day separator | `chat/[id].tsx:148` | same — rule, text, rule | structure — small centred grey chip/caption between groups (BP §Screens shot 2) | structure — centred 12 sp grey text, no chip, no rules (IG §6) | structure — centred chip (WA §12 #10, not done; WA §13 gap 5) |
| 18 | bubble shape | `message-row.tsx:879` | same — 16 dp, 4 dp tail, 11/8/10, 82 % | token — radius ≈8 % of content width, padding UNVERIFIED (BP §Geometry) | token — 17.5 dp, no tail, 13/10/8, 79 % (IG §6) | same — 10/0/10·6·6/79 % wired (WA §6) |
| 19 | bubble fills | `appearance.ts` bubble block | same — ppipac palette | same — `#1B6FC0` out, `#2E2E2E` in, white ink (BP §Colours) | token — incoming must be `#EFEFEF` in **light** (today `#262626` in both schemes); outgoing **`#4A5DF9`**, flat, no gradient (IG §3.5, settled in pass 2 at ~0.8) | same — `#144D37` / `#20272B`, `#E9EDEF` ink (WA §3) |
| 20 | time placement | `message-row.tsx:374` | same — inline on the last text line | token — inline bottom-right, ≈13 sp (BP §Screens shot 2) | structure — no per-bubble time and **no right-aligned stamp** either: centred 12 sp time/date separators only (IG §6, corrected in pass 2) | same — inline bottom-right (WA §6) |
| 21 | read receipts | `message-row.tsx:393` | same — accent ticks | structure — none; ppipac draws ticks (BP §Screens shot 2 has none) | structure — no ticks; a `Seen by A, B +3` line, 12 sp, right-aligned (IG §6) — needs bridge read receipts | same — `#53BDEB` ticks (WA §3) |
| 22 | group sender name | `message-row.tsx` sender row | same — 13 dp, per-sender colour, above the bubble | token — per-sender coloured name, ≈16 sp (BP §Colours, shot 1) | token — 12 sp `#999999` above the first bubble of a run (IG §6) | structure — name **inside** the bubble, coloured (WA §12 #10, not done) |
| 23 | reaction pills | `message-row.tsx:750` | same — chip on the bubble's bottom edge | same — pill straddling the edge (BP §Screens shot 2) | token — 24 dp pill, `#EFEFEF`/`#262626`, emoji + count (IG §6) | token — pill on the edge, dark fill (WA §12 #5) |
| 24 | long-press menu | `components/message-actions-sheet.tsx` | same — bottom sheet | structure — UNVERIFIED (BP §Screens has no long-press shot) | structure — a floating reaction capsule **above** the message plus a white **card anchored to it**, first row the message's own time, then 5 glyph rows that differ by build: not a sheet, and not the 44 dp bar pass 1 guessed (IG §8, measured in pass 2) | structure — UNVERIFIED (WA has no long-press shot) |
| 25 | media bubble | `message-row.tsx` media branch | same — media card, caption below | token — media inside the bubble, radius ≈8 % (BP §Geometry) | structure — caption **inside** the image over a scrim, handle chip, heart button (IG §6) | structure — caption below the image, time overlay (WA §13 gap 7) |
| 26 | media album | `message-row.tsx` album branch | same — grid | structure — UNVERIFIED (BP §Screens) | token — stacked images, `layout_marginVertical 6 dp` (IG §6) | structure — UNVERIFIED (WA §13 gap 7) |
| 27 | voice note | `components/voice-note.tsx` | same — waveform row | structure — UNVERIFIED (BP §Screens) | structure — 48 dp bar: play 48, mic 16, title, timer, reply glyph (IG §6) | token — waveform + timer; sizes UNVERIFIED (WA §4) |
| 28 | poll card | `components/poll-card.tsx` | same — bar + percents | absent — no polls in Beeper (keep) | token — bar radius from `poll_vote_bar_corner_radius`, value UNVERIFIED (IG §6) | structure — UNVERIFIED (WA §8 does not cover polls) |
| 29 | reply quote | `message-row.tsx` reply block | same — 2 dp accent bar inside the bubble | structure — UNVERIFIED (BP §Screens) | structure — `Replying to…` author line **above** the bubble (IG §6, §7) | structure — quote bar inside the bubble (WA §13 gap 4) |
| 30 | typing indicator | `components/typing-indicator.tsx` | same — dots in the header meta line | structure — UNVERIFIED (BP §Screens) | structure — 36 dp Lottie bubble in the thread at a 56 dp inset, avatar at the left (IG §6) | token — dots inside the incoming bubble (WA §6) |
| 31 | new-message jump | `chat/[id].tsx:228` | same — floating jump chip | structure — UNVERIFIED (BP §Screens) | structure — floating 32 dp avatar bubble, not a divider (IG §6) | structure — "Unread messages" divider chip (WA §13 gap 5) |
| 32 | link / XMA card | `message-row.tsx` link branch | same — preview row inside the bubble | token — grey inline card, ≈13 sp caption (BP §Screens shot 2) | structure — `direct_standard_dxma_background` + CTA row (IG §6); rows UNVERIFIED | token — WA link card; layout UNVERIFIED (WA §6) |
| 33 | sticker | `message-row.tsx:280` | same — bare sticker, no bubble | token — UNVERIFIED (BP §Screens) | token — bare on the wall, no bubble (IG §6) | same — bare, no bubble (WA §6) |

## 5. Composer and attachments

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 34 | composer bar | `composer.tsx:1273` | same — 44 dp pill, radius = height/2 | token — floating pill + black circle ‹; dp UNVERIFIED (BP §Screens shot 3) | token — 48 dp (declared 50), no border, `#EFEFEF`/`#262626` (IG §7) | same — 48 dp pill (WA §7) |
| 35 | left actions | `composer.tsx` | same — camera + attach **inside** the pill | structure — circular `+` **outside** the pill at the left (BP §Screens shot 1) | structure — blue camera circle **inside** the pill at the left (IG §7) | structure — emoji inside-left, attach/camera right (WA §7, §12 #6) |
| 36 | right actions | `composer.tsx:1033` | same — one 44 dp circle outside | structure — toolbar: GIF, gear, image-search, sticker, ⋯, mic (BP §Screens shot 3) | structure — mic, gallery, sticker inside the pill and a `+` on newer builds (4 glyphs, pass 2); arrow replaces the mic when typing (IG §7) | same — one mic↔send circle (WA §7) |
| 37 | empty-field affordance | `composer.tsx:1042` | same — disabled send circle always drawn | structure — mic/glyph row with no send until there is text (BP §Screens shot 3) | structure — **no send** while empty; the mic sits there instead (IG §7) | same — mic↔arrow swap (WA §7) |
| 38 | reply / edit banner | `chat/[id].tsx` banner | same — sender + snippet + close | structure — UNVERIFIED (BP §Screens) | token — 12 sp `Replying to…` + one-line quote, 40 dp close, 1 px divider (IG §7) | structure — quote bar, author line and close (WA §13 gap 4) |
| 39 | staged attachments | `composer.tsx` staged strip | same — thumbnail strip above the field | structure — UNVERIFIED (BP §Screens) | token — `direct_composer_selected_media_layout`; sizes UNVERIFIED (IG §7) | structure — WA attachment grid (WA §13 gap 2) |
| 40 | recording state | `composer.tsx` recorder | same — in-bar timer + stop | structure — UNVERIFIED (BP §Screens) | structure — separate drag-to-lock sheet, not the same bar (IG §7) | structure — hold-to-record bar (WA §7) |
| 41 | attachment menu | `composer.tsx:860` | same — text menu anchored above the pill | structure — sheets with a grid behind the toolbar (BP §Screens shot 3) | structure — gallery grid sheet (IG §8) | structure — 4-column grid sheet (WA §13 gap 2) |
| 42 | gallery picker | `app/(app)/picker.tsx` | same — full-screen picker with rails | structure — UNVERIFIED (BP §Screens) | structure — 16:9 grid cells, ✕ / title / gear header, 76 dp delete bar (IG §8) | structure — UNVERIFIED (WA §13 gap 2) |
| 43 | photo viewer | `components/media-view.tsx` | same — full-screen zoom viewer | structure — UNVERIFIED (BP §Screens) | structure — UNVERIFIED (IG §8 has no viewer) | structure — UNVERIFIED (WA §8) |
| 44 | poll composer | `components/poll-composer.tsx` | same — question + option rows | absent — no polls in Beeper (keep) | structure — UNVERIFIED (IG §8) | structure — UNVERIFIED (WA §8) |

## 6. Sheets

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 45 | chat details | `components/details-sheet.tsx` | same — 96 dp avatar, 4 action circles, tabs | structure — "Switch chat" sheet: avatar + network badge rows, active row a grey inset rect (BP §Screens shots 2, 5) | structure — rows of 24 dp icon + 12 dp gap + title/subtitle, padding 16 × 11, blue unread dot (IG §8) | structure — WA details list; layout UNVERIFIED (WA §13 gap 1) |
| 46 | member list | `components/member-sheet.tsx` | same — avatar rows | structure — network rows with brand glyph and mute glyph (BP §Screens shot 5) | structure — `direct_thread_details_home_item` rows, no circles (IG §8) | structure — WA participant rows; UNVERIFIED (WA §13) |
| 47 | threads sheet | `components/thread-sheet.tsx` | same — reply threads | absent — Beeper shows "View Replies" inline, no sheet (keep) (BP §Screens) | absent — replies are a separate thread in IG, no sheet (keep) (IG §8) | absent — WhatsApp has no threads (keep) |
| 48 | schedule sheet | `components/schedule-sheet.tsx` | same — date/time rows | absent — no scheduling sheet in BP's screens (keep) | absent — IG has no scheduling (keep) | absent — WA scheduling is a separate flow, not in WA §8 (keep) |
| 49 | status / ephemeral sheet | `components/status-sheet.tsx` | same — disappearing-message rows | absent — no equivalent in BP (keep) | absent — IG's ephemeral mode is a chat-level toggle, no sheet (keep) (IG §8) | absent — WA has no ephemeral sheet (keep) (WA §8) |
| 50 | pairing / QR sheet | `components/account-qr-sheet.tsx` | same — QR + code | absent — Beeper signs in per network, no QR sheet (keep) | absent — IG signs in with a password (keep) | absent — WA pairing is linked devices (keep) (WA §8) |
| 51 | gallery albums rail | `components/gallery-albums-sheet.tsx` | same — album list sheet | structure — UNVERIFIED (BP §Screens) | structure — UNVERIFIED — IG §8 measures the grid only, not the album rail | structure — UNVERIFIED (WA §13 gap 2) |

## 7. App screens

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 52 | settings index | `app/(app)/settings.tsx` | same — grouped rows, chevrons, no icons | structure — section titles + rows + dividers, **no chevrons** (BP §Settings taxonomy) — `settings.rows` is declared and unread (`variant.ts:28`) | structure — UNVERIFIED (IG settings is Bloks, not XML) (IG §8) | structure — leading icons, no chevrons (WA §8, WA §13 gap 1) |
| 53 | settings section | `app/(app)/settings/[section].tsx` | same — label + value + chevron | structure — label + switch/segment, no chevron (BP §Settings taxonomy) | structure — UNVERIFIED (IG §8) | structure — label + switch, no chevron (WA §8) |
| 54 | appearance picker | `components/appearance-preview.tsx` | same — mode cards + live preview | absent — no counterpart (keep) | absent — no counterpart (keep) | absent — no counterpart (keep) |
| 55 | accounts / connect | `app/(app)/accounts.tsx`, `connect.tsx` | same — WhatsApp pairing flow | absent — Beeper pairs per network in its own UI (keep) | absent — Instagram has no pairing (keep) | absent — WA's own pairing, outside the visual scope of WA §8 (keep) |
| 56 | saved / scheduled / reminders / rules / assistant | `app/(app)/{saved,scheduled,reminders,rules,assistant}.tsx` | same — header, list, empty states | absent — Beeper has no such screens (keep) | absent — Instagram has no such screens (keep) | absent — WA has Starred and Scheduled, but WA §8 does not measure them (keep, UNVERIFIED) |
| 57 | auth (unlock, login, register) | `app/(auth)/*.tsx` | same — PIN + credentials | absent — Beeper's own login (keep) | absent — Instagram's own login (keep) | absent — WhatsApp has no account here (keep) |
| 58 | boot / update gate / in-app notice | `components/boot-screen.tsx`, `update-gate.tsx`, `in-app-notice.tsx` | same — branded chrome | absent — Beeper's own (keep) | absent — Instagram's own (keep) | absent — WhatsApp's own (keep) |

## 8. Global chrome

| # | surface | file(s) | ppipac | beeper | instagram | whatsapp |
|---|---|---|---|---|---|---|
| 59 | colour ladder | `appearance.ts:128` | same — ppipac graphite | same — 24 tokens ported (BP §Colours) | token — 6 roles are wrong for IG: incoming `#262626` in light should be `#EFEFEF`, unread badge `#D81B60` should be `#0095F6`, chip active pink, wall has no light `#FFFFFF` block (IG §3) | same — 2026 ladder (WA §3) |
| 60 | type scale | `app-text.tsx`, `appearance.ts` | same — Instrument Sans scale | token — ≈16 sp title, ≈15 sp preview, 13 sp timestamp (BP §Geometry) | token — body 16 sp, name/stamp 12 sp, header 14 sp (IG §4) | token — body 16, preview 14, name 17 wired; header UNVERIFIED (WA §4, §6) |
| 61 | icon set | `components/ui/icons.tsx` | same — 24 dp line icons | structure — Material Symbols rounded + per-network brand glyphs (BP §Geometry) | structure — filled 24 dp set, camera aperture, sticker face (IG §10) | structure — WA's own set (WA §10) |
| 62 | motion | `chat-row.tsx:69`, sheets | same — 55 ms stagger, sheet spring | structure — no row stagger in an imitation mode (BP §Screens shows none) | structure — reaction bar springs over a dimmer, typing is a Lottie, no row stagger (IG §9) | structure — WA motion; only the stagger removal is measured (WA §9) |

## 9. Counts

62 surfaces × 4 modes = **248 cells**, counted from the tables above by script
(every cell begins with its status, so this is re-runnable, not an estimate):

| column | same | token | structure | absent (keep) | UNVERIFIED inside |
|---|---|---|---|---|---|
| ppipac | 62 | 0 | 0 | 0 | 0 |
| beeper | 3 | 11 | 36 | 12 | 16 |
| instagram | 0 | 14 | 37 | 11 | 11 |
| whatsapp | 16 | 7 | 28 | 11 | 19 |

Reading it:

- **ppipac is the control column.** It *is* the defaults, so `same` there means
  "this is what ppipac does", not "this matches someone".
- **WhatsApp: 16 closed, 35 open, 19 of the open ones UNVERIFIED.** The
  remaining WhatsApp work is mostly "we know the structure, we lack the pixel",
  which is why ranks 9–10 in §11 are WhatsApp shots.
- **Instagram: nothing closed, 51 open, 37 structural.** 11 open cells cannot be
  specified at all today; they are the ones §11's ranks 1–8 unlock (pass 2
  closed the twelfth, the outgoing fill, from web assets).
- **Beeper: 3 closed, 47 open, 16 unspecified.** Its reference has no dp
  anywhere, so its numbers can only come from screenshots.

`token` means **no new composition**, not "a key already exists". Row pitch,
avatar, badge, bubble radius/padding/max width, chip height, composer height and
the meta gap *are* variant keys a mode can override today; a header title size,
a sender-name size or a reaction-pill radius are hard-coded in a component style
and need a key before a mode can own them. The `file(s)` column says which.

Open cells, by row number:

| column | token | structure |
|---|---|---|
| beeper | 4, 7, 16, 18, 20, 22, 25, 32, 33, 34, 60 | 1, 2, 3, 5, 6, 8, 9, 10, 11, 13, 14, 15, 17, 21, 24, 26, 27, 29, 30, 31, 35, 36, 37, 38, 39, 40, 41, 42, 43, 45, 46, 51, 52, 53, 61, 62 |
| instagram | 4, 16, 18, 19, 22, 23, 26, 28, 33, 34, 38, 39, 59, 60 | 1, 2, 3, 5, 6, 7, 8, 9, 10, 13, 14, 15, 17, 20, 21, 24, 25, 27, 29, 30, 31, 32, 35, 36, 37, 40, 41, 42, 43, 44, 45, 46, 51, 52, 53, 61, 62 |
| whatsapp | 3, 16, 23, 27, 30, 32, 60 | 9, 10, 13, 14, 15, 17, 22, 24, 25, 26, 28, 29, 31, 35, 38, 39, 40, 41, 42, 43, 44, 45, 46, 51, 52, 53, 61, 62 |

Ten surfaces are `absent (keep)` in all three reference columns — row 12 (the
offline banner) and rows 47–50 plus 54–58, the ppipac-only features (threads,
schedules, status, pairing, the appearance picker, accounts, five list screens,
auth, boot/update). They are not work; they are why the matrix has 62 rows and
not 90.

## 10. Work queue — ordered by visible impact per hour

A **batch** is one screen family × one mode, small enough to ship alone and to
review in one screenshot. Order is impact ÷ hours, not severity: what a person
notices in the first three seconds comes first.

| # | batch | surfaces | h | safe (tokens) or device | why it ranks here |
|---|---|---|---|---|---|
| B1 | **WhatsApp chat header**: avatar 40, name + participants, video + call + ⋮ | 15, 16 | 2 | device (WA §13 gap 3 for sizes; structure is WA §6) | every conversation, most-seen row of pixels, and the mode already claims WhatsApp |
| B2 | **Instagram inbox row tokens**: 72 dp pitch, 56 dp avatar, 8 dp dot, no divider, 14 dp preview | 4, 5, 6, 8 | 2 | safe for pitch/avatar/divider; dot needs the "no count" branch (structure) | first screen; makes IG mode stop reading as a recoloured ppipac |
| B3 | **Instagram light block**: `#FFFFFF` wall, `#EFEFEF` incoming/pill, outgoing `#4A5DF9`, `#0095F6` badge, drop the pink | 19, 59 | 1.5 | safe (IG §3, IG §3.5 — outgoing settled in pass 2) | six wrong colours, pure data, zero device risk |
| B4 | **Instagram bubble geometry**: radius 17.5, tail 0, padding 13/10/8, max width 79 % | 18 | 1 | safe (IG §6, sampled at 2.91 px/dp) | one token block; bubble shape *is* the mode |
| B5 | **WhatsApp day separator + sender inside bubble** | 17, 22 | 2 | safe (WA §12 #10) | two of the four things still visibly non-WhatsApp in a chat |
| B6 | **Instagram composer**: camera inside left, mic/gallery/sticker right, no send when empty | 34–37 | 3 | device (IG §12 gap 4) | second-most-looked-at bar; blocks 4 cells |
| B7 | **Instagram inbox header + no FAB**: compose left, `username ⌄` (no right-side icon is confirmed; the phone header's right side is not measured), kill the speed dial | 1, 9 | 2 | device (IG §12 gap 2) | header + FAB are the two loudest ppipac tells on the first screen |
| B8 | **Settings rows**: wire `settings.rows` — icon rows, no chevrons, for WhatsApp and Beeper | 52, 53 | 2 | safe for WA/BP (WA §8, BP §Settings); IG waits for gap 7 | one dead key lights up two modes at once |
| B9 | **Instagram `Seen by` + centred time separators** | 20, 21 | 2 | device (IG §12 gap 1); the read line also needs bridge receipts | changes every sent message; the per-run stamp pass 1 assumed does not exist, which is what made this cheaper |
| B10 | **Beeper inbox**: two-line preview, 2-line pitch, timestamp on the name baseline | 4, 6, 7 | 2 | device (BP §Geometry gives ratios, not dp) | Beeper's strongest structural difference from ppipac |
| B11 | **Instagram chat details**: rows with 24 dp icon + title/subtitle, 16 × 11 padding | 45, 46 | 2 | device (IG §12 gap 6) | details is reachable from every chat |
| B12 | **Instagram long-press**: the anchored card with its reaction capsule, instead of a bottom sheet | 24 | 2.5 | device (IG §12 gap 5 — the shape is measured, the row set is not) | biggest single structural surprise, hence lower |
| B13 | **Instagram media + reactions**: caption on a scrim inside the image, 24 dp pill | 23, 25 | 1.5 | device (IG §12 gaps 1, 8) | affects media-heavy chats only |
| B14 | **Beeper composer toolbar**: circular `+` outside, six-glyph toolbar | 35, 36, 41 | 2.5 | device (BP §Screens shot 3) | one bar, but Beeper's chrome is a different design language |
| B15 | **Motion**: no row stagger or rise in the imitation modes | 62 | 0.25 | safe | 15 minutes for the "this is a port, not a template" feel |

**Totals**: 15 batches, **28.25 h** of work. **5 of them (B3, B4, B5, B8, B15,
6.75 h) are pure token work with no device involved**, and B2's token half adds
another 1.5 h — so 8.25 h across 6 batches can land without anything being
looked at. The other **9 batches / 20.0 h** each need one screenshot before they
can be drawn; those are the rows in §11.

Do them in the order above and the first six cost ~11.5 h for 3 modes' worth of
difference; do them by mode instead and Instagram only starts to read as
Instagram at batch 7.

Two batches are worth splitting out and landing today because they are 100 %
data: **B3** (Instagram's six wrong colours) and **B15** (the stagger). Neither
can regress another mode, because `MODE_VARIANTS` is a partial merge and the
palette blocks are per mode.

## 11. What blocks the queue — screenshots, ranked

IG gaps are `INSTAGRAM-REFERENCE.md` §12, WA gaps are
`WHATSAPP-REFERENCE.md` §13, Beeper has no measured dp anywhere
(`BEEPER-REFERENCE.md` §Geometry), so its rows are ratios only.

| rank | screenshot | unblocks | cells |
|---|---|---|---|
| 1 | Instagram DM thread, **light**, with an outgoing and an incoming message, a reaction and a `Seen` line | IG radius, padding, time/receipt placement, reaction geometry (the outgoing fill is settled, IG §3.5) | 8 |
| 2 | Instagram DM inbox, **light**, with an unread, a pinned and a selected chat | row pitch, avatar, timestamp placement, dot, pin glyph, selection | 7 |
| 3 | the same two screens **dark** | dark parity of ranks 1–2 | 16 |
| 4 | Instagram composer with text typed, and while recording | send affordance, mic swap, recording sheet | 5 |
| 5 | Instagram long-press on a message | which row set the build ships, and the card's dp (its shape is measured) | 3 |
| 6 | Instagram chat details | details rows and tabs | 3 |
| 7 | Instagram settings (profile → ☰ → Settings) | 14 sp rows, no chevron, section headers | 3 |
| 8 | Instagram media message with a caption, and a voice note | media radius/caption scrim, voice bar | 4 |
| 9 | WhatsApp settings and attachment sheet | WA §13 gaps 1–2 | 4 |
| 10 | WhatsApp inbox with an unread chat, dark | WA §13 gap 3 | 2 |

Rank 3 closes 16 cells because it darkens both rank-1 and rank-2 surfaces; if
only one screenshot is available, send **rank 3 with rank 1 and 2 content**.

## 12. Not measured in this pass (so it is not silently missing)

Components that exist and were deliberately left out of the matrix because they
are ppipac-only plumbing with no reference counterpart, or their purpose was not
established here: `direct-sheet.tsx`, `translation-feedback.tsx`,
`push-bridge.tsx`, `auto-lock.tsx`, `language-picker.tsx`, `add-apps.tsx`,
`auth-shell.tsx`, `progress-bar/ring.tsx`, `reveal.tsx`, `skeleton.tsx`,
`pressable-scale.tsx`, `rule.tsx`, `screen.tsx`, `zoomable-image.tsx`,
`gallery-scroll-rail.tsx`, `gallery-video-thumb.tsx`, `photo-action.tsx`,
`notice.tsx`, `field.tsx`, `button.tsx`. They inherit the mode's palette and
nothing else; if one of them later turns out to carry structure, it gets a row.

`direct-sheet.tsx` is the one to check first: the name suggests it is ppipac's
own Instagram-Direct-shaped sheet, and if so it belongs in §6.
