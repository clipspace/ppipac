# APPEARANCE V2 — the mode has to change the shape, not the paint

Status: research + proposal, `beta`, 2026-12-13. No app code changed. Read with
`docs/DESIGN-LANGUAGE.md`. Values marked **UNVERIFIED** need a real screenshot.

## 0. What a mode reaches today (the punchline)
`lib/appearance.ts` defines 26 values per mode (17 `BubbleTokens` + 9
`ChromeTokens`). **Three are read: `bubbleRadius`, `tailRadius`, `outgoingColor`.**

| State | Tokens | Evidence |
| --- | --- | --- |
| live | `bubbleRadius`, `tailRadius`, `outgoingColor` | `message-row.tsx:789,797,832,802` |
| **dead** | the other 14 `BubbleTokens` (`padX/padY`, fills, body/link/meta ink, sender, chip, `wallColor`, `timestamp`) | hard-coded `padding 11/8/10`, `bubbleIn: colors.raised`, `colorForKey()`, `colors.muted`, `colors.ground` + `#D9A44114`, local `TimePlacement` |
| **dead** | all 9 `ChromeTokens` (composer radius/fill, list, badge, send, send ink) | only the picker preview |
| **dead** | palette `wall`, `list` | `Screen` paints `colors.paper` |

A "Beeper" mode today = Beeper colours + Beeper bubble radius. Everything else
is ppipac's editorial layout: pill search, chip filters, inset hairlines,
left-aligned empty states, chevron settings, brass own-reactions. **23 of 26.**

## 1. Inventory — what is hard-coded, per surface
`S` = structure (needs a variant), `T` = token (colour/radius/number).

| # | Surface · file:line | Hard-coded today | WhatsApp | Beeper | Instagram | K |
| - | --- | --- | --- | --- | --- | - |
| 1 | Inbox row `chat-row:210` | pad 16/11, minH 68, gap 12, avatar 44 | taller, ~49 avatar, **no divider** | tighter, 40 avatar **U** | 56 avatar + ring, 72 row **U** | S+T |
| 2 | Row time `chat-row:164` | in `top` row, right | same | same | right of preview row | S |
| 3 | Unread `chat-row:263` | 21×21 pill r11 `accent` | ~20 pill | dot/count **U** | bold + blue dot, no count | S |
| 4 | Source tag `chat-row:224` | 18px badge, WhatsApp SVG, `#25D366` | n/a | network glyph only | none | S |
| 5 | Inbox header `index:940` | search **pill** r24 + hairline, ghost settings | title + 2 icons; search = row | full-width field | `user ▾` + compose | S |
| 6 | Filters `index:988` | filled chips r18, 5 tabs | underlined labels | chips + filter icon | **none** | S |
| 7 | Separator `index:1000` | hairline `marginLeft:71` | none | none **U** | none | S |
| 8 | FAB `index:899` | 3-item speed-dial, bottom-right | teal circle, 1 action | top-bar `+` **U** | top-right compose | S |
| 9 | Chat header `chat:1628` | 52 bar, avatar 32, meta line, search+more | avatar 40, **video+call** | avatar, meta, search+info | avatar 28, call/video/info | S |
| 10 | Bubble `message-row:791` | pad 11/8/10, gap 3, minW 56, maxW 82% | 9/6, maxW ~75% **U** | 14/9 | 14/8, maxW ~80% **U** | T |
| 11 | Tail `message-row:832` | rounded corner (`borderBottom*Radius`) | drawn SVG tail (**U** size) | none | none | S |
| 12 | Group sender `:482` | above bubble, `colorForKey`, ml 11 | inside bubble, 13 bold | above | above, 12 semibold | S |
| 13 | Time/ticks `:849` | one `timeRow`, inline/float/stacked | inline, ticks after | inline, no blue ticks | **no per-bubble time**, group dividers | S+T |
| 14 | Reply `:524` | 2px accent bar, author above | inset block, own fill | line w/ avatar | `Replying to…` above bubble | S |
| 15 | Reactions `:886` | 24 chip r12, `ground`, `#D9A44114` mine | 18 pill on bubble edge | pill on edge | bare emoji, no count | S |
| 16 | System/day `:268`,`chat:1671` | rule–text–rule, uppercase | centred translucent **chip** | rule | small grey text | S |
| 17 | Composer/attachments `composer:680,1020` | pill r22, **hairline border**, camera+attach left, 44 send, text menu → `MediaPicker` | r24 borderless, emoji left, camera inside, grid sheet | r22 borderless, `+`, popover | r22 borderless, camera left, grid sheet | S+T |
| 18 | Poll `poll-card:247` | 15px check, `rule` bar, Vote/Close text buttons | radio + green bar, no buttons | renders as text | options + %, no bar | S+T |
| 19 | Details `details-sheet:182` | 96 avatar centred, 4 circles, tab row, `Rule` sections | circles + icon rows | avatar + tabs | profile + rows | S |
| 20 | Settings `settings:1133` | label + `›` rows, hairlines, **no icons, no cards** | full-bleed rows, leading icons, chevron | section headers, chevrons | rows + chevron + hairline | S |
| 21 | Buttons `ui/button:173` | rect r6, 50px | pill r24 | r8 | r8–12 | T |
| 22 | Sheets `ui/sheet:215` | r16 top, 36×4 handle, shadow | r16 + handle | popover, **no handle U** | r16 + grabber | S+T |
| 23 | Empty `ui/empty-state:68` | brass 26×2 mark, **left-aligned** | centred on wall | centred | centred | S |
| 24 | Banners `ui/notice:47` | 2px left rule, quiet | full-width grey bar | "Connecting…" bar | red-tinted bar | S |
| 25 | Avatars `chat-avatar:78` | circle | circle | circle **U** | circle + ring | T |

## 2. A variant layer that does not explode
One file, one flat object, no per-mode components, no `if (mode)` in JSX:
`apps/mobile/lib/variant.ts`

```ts
export type Variant = {
  // inbox
  header: "flat" | "titled" | "elevated";      inboxSearch: "pill" | "field" | "icon";
  inboxFilters: "chips" | "underline" | "none"; inboxSeparator: "inset" | "full" | "none";
  rowTime: "row" | "preview" | "none";        rowUnread: "badge" | "dot" | "bold";
  rowSourceTag: "monogram" | "glyph" | "none"; tabs: "none" | "bottom";
  // bubble
  bubbleTail: "corner" | "svg" | "none";      bubbleMeta: "stacked" | "inline" | "float";
  groupSender: "above" | "inside";            groupAvatar: boolean;
  reply: "bar" | "block" | "quote";           reaction: "chip" | "pill" | "emoji";
  daySeparator: "rule" | "chip" | "text";     pollBar: "track" | "fill" | "none";
  // composer
  composer: "pill" | "box";                   composerBorder: boolean;
  composerIcons: "left" | "inside" | "right"; composerSend: "circle" | "text";
  composerSheet: "grid" | "list";
  // chrome
  detailsActions: "circles" | "rows";         settingsRow: "chevron" | "iconChevron" | "plain";
  settingsDividers: "inset" | "full" | "none"; emptyState: "editorial" | "centred";
  banner: "rule" | "bar";                     buttons: "rect" | "pill";
  sheetHandle: boolean;
};
```

- **Defaults = ppipac = today's behaviour**, so an unported component that never
  imports `variant` renders exactly what it renders now: porting is incremental
  and cannot regress a mode. Each mode is `Partial<Variant>` and
  `variantFor(id)` = `{ ...DEFAULTS, ...mode }` — flat keys, shallow merge, no
  helper, no null checks.
- Resolved **once at bundle load** in `theme.ts`, like `colors`
  (`export const variant = variantFor(mode.id)`). A mode switch reloads the
  bundle anyway, and this keeps `StyleSheet.create` at module scope — a hook
  would force every style table into render. `useVariant()` returns the same
  const; components import the hook, so live switching later touches one file.
- Measured geometry (`padX/padY`, `composerRadius`, `bubbleRadius`) stays in
  `bubbleTokens`/`chromeTokens`; **`variant` holds only enums and booleans.**
- Tests mirror `appearance.test.ts`: ppipac deep-equals `DEFAULTS`, plus a
  `Record<keyof Variant, true>` so a renamed key fails the build instead of
  silently doing nothing — the exact rot that killed `chrome`.

**Consumers: 14 files** — `chat-row`, `(app)/index`, `(app)/chat/[id]`,
`message-row`, `composer`, `poll-card`, `details-sheet`, `(app)/settings`,
`ui/{sheet,empty-state,notice}`, `offline-banner`, `source-rail`,
`appearance-picker` (its preview must preview shape, not only colour).

## 3. Honest delta — ten changes, ranked by visible impact per hour
| # | Change | Moves | K | h |
| - | --- | --- | - | - |
| 1 | Bubble padding from `padX/padY`, maxW per mode | all | T | 0.5 |
| 2 | Own-reaction chip from `chipColor/chipText` (kill `#D9A441`) | all | T | 0.5 |
| 3 | Composer radius from `chrome`, border off for WA/IG/Beeper | WA/B/IG | T | 1 |
| 4 | Outgoing meta + read tick from `outgoingMeta` (WA read is blue, not green) | all | T | 0.5 |
| 5 | Group sender from `senderNameColor` (`message-row:485` uses `colorForKey`) | all | T | 0.5 |
| 6 | Inbox header variant: pill / field / icon (+ filters) | WA/B/IG | S | 3 |
| 7 | Chat header action icons per mode (WA video+call, IG call+video+info) | WA/IG | S | 2 |
| 8 | WhatsApp tail as drawn SVG; IG/Beeper square off | WA | S | 2 |
| 9 | Day separator: chip / text / rule | WA/IG | S | 1.5 |
| 10 | Settings rows: leading icon + chevron, dividers on/off | all | S | 2 |

Then: reaction pill (1.5), composer icon layout (2), details circles vs rows (2),
centred empty state (1), banner as bar (1), IG time dividers (3), poll bar (1.5),
`tabs: "bottom"` (product). Mode-defining: **WA** real tail + day chips + call
icons + teal pencil FAB + borderless r24 composer + list (`#111B21`) vs wall
(`#0B141A`); **Beeper** flatness — no separators, no tails, wide bubbles, search
field, filter chips (all `UNVERIFIED — needs screenshot`, client unpublished);
**Instagram** 18px, no tails, **no per-bubble time** (group dividers), bare emoji
reactions, 56px avatar + ring, no filter row; **ppipac** byte-identical by test.

## 4. What must not be imitated
- **Assets:** WhatsApp's doodle wallpaper, any IG gradient, the proprietary icon
  sets and wordmarks. Keep drawn `ui/icons.tsx` and the `WA`/`IG` monograms;
  walls come from the palette or plain `wallColor`.
- **Type:** Instagram Sans / Meta typefaces cannot ship. A mode changes sizes and
  weights, never families — Instrument Sans + Bricolage stay.
- **Material:** no global ripples, no `elevation: 6` everywhere, no shadow on
  every card. One shadow level: sheets and the jump pill.
- **Beeper's Electron shell:** 3-pane desktop, titlebar, hover states, `⌘K`, 1px
  borders round every box. Borrow density and flatness, not chrome.
- **Fake data:** never draw ticks or receipts the network did not give us; the
  `supports(capabilities, …)` gates stay.

## 5. Phases, effort, risk
| Phase | Work | h | Kind | Device check |
| - | --- | - | - | --- |
| 0 | `variant.ts` + tests + `theme` export + `useVariant` | 0.5 | pure | no |
| 1 | Wire the dead tokens (§0) — items 1–5 | 2 | pure token | screenshot |
| 2 | Inbox: header, filters, separator, row time/unread, FAB | 3–4 | structural | yes |
| 3 | Chat: header icons, tail SVG, meta placement, separators, composer | 5–7 | structural | yes |
| 4 | Settings, sheets, details, empty, banners, buttons | 5–6 | structural | yes |
| 5 | Polls, reactions, reply block, IG time dividers | 3–4 | structural | yes |
| — | `tabs: "bottom"` | — | product | — |

**18–25 h total; ~2.5 h is risk-free token work that already fixes five visible
bugs** (brass own-reaction, green read tick, ignored sender colours, composer
radius, missing bubble padding). Phases 2–5 each need a device pass; no fork.

## 6. Summary
**Three biggest structural gaps:** (a) the inbox is a ppipac editorial header —
pill search, chip filters, inset hairlines, a 3-item FAB — unchanged by every
mode; (b) the bubble is one hard-coded shape using a *rounded corner* as a
"tail", so WhatsApp's tail and inline time can never appear; (c) settings,
sheets, empty states and banners are one editorial family (chevrons, rules,
left-aligned brass mark), so every mode's "settings" is ppipac's.

**Cheapest ten wins:** padX/padY · chip ink · composer radius + border · outgoing
meta/tick colour · sender-name token · reaction pill radius · list vs wall plane
· day chip · settings leading icons · centred empty state. First five are pure
token wiring (<3 h) and show on every screen.
