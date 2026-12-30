# Web → mobile YORD design language (implementation spec)

Status: authoritative for the web restyle on `beta` (December 2026). The user
asked for the **web app to look and feel like the mobile app's design language**
— the mobile default is **YORD** (`apps/mobile/lib/appearance.ts:396`,
`DEFAULT_APPEARANCE = "yord"`). Mobile code is the source of truth. Historical
`docs/M3-DESIGN.md` / `docs/APPEARANCE-V2.md` are not the current client; do not
follow them.

Scope for restyling agents: `apps/web/**` components and pages only. Do **not**
edit `apps/web/app/globals.css`, `apps/web/app/layout.tsx`,
`apps/web/components/appearance-provider.tsx`, `apps/web/lib/appearance.ts`, or
`apps/web/lib/palettes.ts` from component batches — the foundation owns those.
Consume the semantic CSS variables and `.yord-*` / `.mobile-dock*` classes
documented here (see §5 for the fallback rule while foundation lands).

Mobile reference files:

| Area | File |
| --- | --- |
| YORD raw tokens + font roles | `apps/mobile/lib/yord.ts` |
| Palette mapping | `apps/mobile/lib/yord.ts:158`, `apps/mobile/lib/palettes.ts` |
| Theme scale / aliases | `apps/mobile/lib/theme.ts` |
| YORD mode bubble/chrome tokens | `apps/mobile/lib/appearance.ts:156` |
| Variant geometry | `apps/mobile/lib/variant.ts:107` |
| Dock tokens | `apps/mobile/lib/dock-tokens.ts:38` |
| Motion | `apps/mobile/lib/motion.ts` |
| Primitives | `apps/mobile/components/ui/*` |
| Inbox / chat / composer / polls | `app/(app)/index.tsx`, `chat/[id].tsx`, `components/*` |

---

## 1. Palettes and theme tokens

### 1.1 How theming works (preserve this)

- The web sets `data-appearance="<mode>"` and
  `data-appearance-scheme="dark|light"` on `<html>` (`apps/web/lib/appearance.ts:923`,
  boot script in `apps/web/app/layout.tsx`). Modes: `yord` (default), `ppipac`,
  `whatsapp`, `beeper`, `instagram` (`apps/web/lib/appearance.ts:39`).
- Every mode has dark and light tokens in `apps/web/app/globals.css` and
  `apps/web/lib/appearance.ts`. **Never hardcode a colour in a component** — a
  hardcoded hex breaks light mode, the four other appearance modes, and the
  ppipac custom palette (which may be written as inline CSS variables).
- Extra attributes: `data-avatar-shape`, `data-emoji-background`,
  `data-wallpaper` (`apps/web/lib/appearance.ts:832` and `globals.css`).
- Keep all existing appearance picker controls/modes working; do not introduce
  a second token system or rename existing variables.

### 1.2 YORD raw tokens (exact mobile values)

From `apps/mobile/lib/yord.ts:65-104` (`YORD_LIGHT`) and `:106-145`
(`YORD_DARK`). Dark is the default; light is derived.

| Mobile token | Dark (default) | Light | Role |
| --- | --- | --- | --- |
| `canvas` | `#000000` | `#f5f4f5` | wall / inbox list |
| `fill` | `#0b0b0b` | `#ededed` | sunk fill / search / chips |
| `surface` | `#100f11` | `#ffffff` | cards, bubbles-in, header, composer |
| `line` | `#212121` | `#e3e1e2` | hairlines / rules |
| `lineSoft` | `#18171a` | `#eeeced` | softer dividers |
| `stroke` | `#3a383b` | `#d6d3d5` | input/bubble edges |
| `ink` | `#ffffff` | `#161519` | primary text |
| `ink2` | `#c0b9bb` | `#3a3639` | strong secondary |
| `muted` | `#a4a3a6` | `#6b6669` | meta, placeholders |
| `faint` | `#939393` | `#8a8588` | faint hints |
| `accent` | `#ec2555` | `#d4174a` | the one hot signal |
| `accentHover` | `#f04a72` | `#971738` | hover / active accent |
| `accentTint6` | `#ec25550f` | `#d4174a0f` | 6 % tint |
| `accentTint10` | `#ec25551a` | `#d4174a1a` | 10 % tint |
| `accentTint15` | `#ec255526` | `#d4174a26` | 15 % tint (dock pill) |
| `accentTint90` | `#ec2555e6` | `#d4174ae6` | 90 % tint |
| `shell` | `#070707` | `#070707` | dock / rail / spine (both schemes) |
| `shell2` | `#1f1f1f` | `#1f1f1f` | shell raised |
| `shell3` | `#0b0b0b` | `#0b0b0b` | shell inset |
| `shellLine` | `#212121` | `#212121` | dock hairline (both schemes) |
| `shellText` | `#c0b9bb` | `#c0b9bb` | inactive dock icon (both) |
| `shellStrong` | `#ffffff` | `#ffffff` | active dock label (both) |
| `ok` | `#38ba51` | `#1f7a33` | success |
| `okSolid` | `#1f7a33` | `#1f7a33` | solid success |
| `bad` | `#ff6b81` | `#b8193f` | danger ink |
| `badSolid` | `#b8193f` | `#b8193f` | solid danger |
| `badBg` | `#2a0a12` | `#fde6ec` | danger wash |
| `badBorder` | `#5a1426` | `#f6bccb` | danger border |
| `warn` | `#ec2555` | `#d4174a` | warning accent |
| `warnText` | `#e6dfe1` | `#3a3639` | warning text |
| `warnBg` | `#161417` | `#f5f4f5` | warning surface / wash |
| `warnBorder` | `#2e2a2f` | `#e3e1e2` | warning border |
| `skeleton` | `#161519` | `#ededed` | skeleton fill |
| `shimmer` | `rgba(255,255,255,0.08)` | `rgba(255,255,255,0.85)` | sheen |
| `onSolid` | `#ffffff` | `#ffffff` | ink on solid fills |
| `backdrop` | `rgba(0,0,0,0.68)` | `rgba(0,0,0,0.5)` | modal scrim |
| `pressOverlay` | `rgba(255,255,255,0.1)` | `rgba(255,255,255,0.1)` | pressed overlay |

Bubble ink is contrast-corrected in `yordPaletteColors`
(`apps/mobile/lib/yord.ts:158-213`): `accentInk`/`bubbleOutText` are **`#000000`
in dark** (black on `#ec2555` = 4.96:1) and **`#ffffff` in light** (white on
`#d4174a` = 5.22:1). Never put white text on `#ec2555`.

### 1.3 Web semantic CSS variables (use these, not raw hex)

The variables below exist in `@theme` and in the
`html[data-appearance="yord"][data-appearance-scheme=…]` blocks in
`apps/web/app/globals.css` (and are overridden per mode/scheme).

| Web variable | Tailwind token | YORD dark | YORD light | Mobile source |
| --- | --- | --- | --- | --- |
| `--color-paper` | `bg-paper` | `#000000` | `#f5f4f5` | `canvas` = wall/list |
| `--color-paper-sunk` | `bg-paper-sunk` | `#0b0b0b` | `#f5f4f5` | `fill` (sunk) |
| `--color-paper-raised` | `bg-paper-raised` | `#100f11` | `#ffffff` | `surface` / cards |
| `--color-ink` | `text-ink` | `#ffffff` | `#161519` | `ink` |
| `--color-moss` | `text-moss` | `#a4a3a6` | `#6b6669` | `muted` |
| `--color-rule` | `border-rule` | `#212121` | `#e3e1e2` | `line` |
| `--color-edge` | `border-edge` | `#3a383b` | `#d6d3d5` | `stroke` |
| `--color-signal` | `bg-signal` / `text-signal` | `#ec2555` | `#d4174a` | `accent` |
| `--color-wash` | `bg-wash` | `#161417` | `#f5f4f5` | `warnBg` |
| `--color-danger` | `text-danger` | `#ff6b81` | `#b8193f` | `bad` |
| `--color-spine` | `bg-spine` | `#070707` | `#070707` | `shell` |
| `--color-spine-ink` | `text-spine-ink` | `#ffffff` | `#ffffff` | `shellStrong` |
| `--color-spine-soft` | `text-spine-soft` | `#c0b9bb` | `#c0b9bb` | `shellText` |
| `--color-spine-signal` | — | `#ec2555` | `#f04a72` | accent on shell (contrast-safe) |
| `--color-bubble-in` | `bg-bubble-in` | `#100f11` | `#ffffff` | incoming fill |
| `--color-bubble-in-ink` | `text-bubble-in-ink` | `#ffffff` | `#161519` | incoming text |
| `--color-bubble-in-soft` | `text-bubble-in-soft` | `#a4a3a6` | `#6b6669` | incoming meta |
| `--color-bubble-out` | `bg-bubble-out` | `#ec2555` | `#d4174a` | outgoing fill |
| `--color-bubble-out-ink` | `text-bubble-out-ink` | `#000000` | `#ffffff` | outgoing text |
| `--color-bubble-out-soft` | `text-bubble-out-soft` | `#000000` | `#ffffff` | outgoing meta/ticks |
| `--color-backdrop` | — | `#000000` | `#000000` | scrim base (use `--color-overlay`) |

Extra YORD variables are already defined per scheme and fall back with
`color-mix` for other modes: `--color-success`, `--color-success-solid`,
`--color-danger-solid`, `--color-danger-bg`, `--color-danger-border`,
`--color-warn`, `--color-warn-bg`, `--color-warn-border`,
`--color-warn-text`, `--color-ink-2`, `--color-faint`, `--color-rule-soft`,
`--color-fill`, `--color-accent-hover`, `--color-accent-tint-6/10/15/90`,
`--color-accent-ink`, `--color-on-solid`, `--color-shell`, `--color-shell-2`,
`--color-shell-3`, `--color-shell-line`, `--color-shell-text`,
`--color-shell-strong`, `--color-sheet`, `--color-overlay`,
`--color-skeleton`, `--color-shimmer`, `--color-press`, `--color-chip`,
`--color-chip-ink`.

### 1.4 Mode-specific chrome / bubble / dock tokens

YORD mode (`apps/mobile/lib/appearance.ts:156-213`):

| Token | Value |
| --- | --- |
| bubble radius / tail / padding | `16` / `0` (no tail corner) / `9px 6px 8px` (x/top/bottom) |
| bubble max-width / line-height | `79%` / `20` |
| incoming fill / ink / link / meta | `#100f11` / `#ffffff` / `#ec2555` / `#a4a3a6` |
| outgoing fill / ink / link / meta | `#ec2555` / `#000000` / `#000000` / `#000000` |
| sender name | `#ec2555` |
| reaction chip fill / ink | `#100f11` / `#c0b9bb` |
| wall | `#000000` |
| `listColor` / `listPressed` | `#000000` / `#100f11` |
| `unreadBadge` / `unreadBadgeText` | `#ec2555` / `#000000` |
| `composerColor` / radius | `#100f11` / `22` |
| `sendColor` / `sendInk` | `#ec2555` / `#000000` |
| inbox chip resting / ink | `#0b0b0b` / `#a4a3a6` |
| inbox chip active / ink | `#ec2555` / `#000000` |

In light YORD these mirror through the palette (`appearance.ts:623-651`): list
`#f5f4f5`, pressed `#ffffff`, composer `#ffffff`, send `#d4174a` on `#ffffff`,
incoming`#ffffff`/`#161519`, outgoing `#d4174a`/`#ffffff`, chips
`#ededed`/`#6b6669` resting and `#d4174a`/`#f5f4f5` active.

Quote wash: derived in `variant-style.ts` (`quoteWash`, `:106-120`) — mix the
bubble fill 10 % toward its ink when contrast ≥ 8:1, otherwise 10 % away from
the ink (YORD outgoing: 10 % toward black on `#ec2555`; incoming: 10 % toward
white on `#100f11`). On web use
`color-mix(in srgb, var(--color-bubble-in) 90%, var(--color-bubble-in-ink))`
or a 8–10 % current-text tint inside the bubble; keep contrast ≥ 4.5:1.

Dock tokens (`apps/mobile/lib/dock-tokens.ts:38-49`): YORD/light both use
`surface #070707`, `border #212121`, `pill #ec255526` (15 % accent),
`activeIcon #ec2555`, `inactiveIcon #c0b9bb`, `activeLabel #ffffff`. Other
looks keep `color-mix(wall, surface, 35%)` at 94 % + rule hairline + 15 %
accent pill.

Preserved non-YORD palettes (only for understanding; do not edit):
`apps/mobile/lib/palettes.ts:200-638` / `apps/web/lib/appearance.ts` keep
`ppipac` (graphite/moss/cobalt/violet/clay + custom), `whatsapp` (Linen/Pine),
`beeper` (Steel), `instagram` (Paper/Ink). Their web values live in the
existing `html[data-appearance]` blocks; components using semantic vars follow
them automatically. Custom ppipac palette derives 4 roles (`ground`, `surface`,
`ink`, `accent`) into the same vars (`apps/web/lib/palettes.ts`).

---

## 2. Typography, spacing, radii, elevation, motion

### 2.1 Fonts

YORD swaps the ppipac type pair (`apps/mobile/lib/yord.ts:230-243`):

- **Display / wordmark / headings / section titles / dialog titles:**
  `Unbounded` weight **700** only (`--font-display`; next/font `--font-unbounded`
  in `apps/web/app/layout.tsx`).
- **UI, body, reading, messages, metadata, buttons:** `Jost` weights
  **400 / 500 / 600** (`--font-sans`, `--font-serif`, `--font-ui`,
  `--font-reading`, `--font-reading-italic`; next/font `--font-jost`).
- Non-YORD modes restore Instrument Sans + Bricolage Grotesque via
  `html[data-appearance]:not([data-appearance="yord"])` — never hardcode
  `font-family` names in components; use `font-display`, `font-sans`,
  `font-serif`, `.yord-*` classes.
- Stack fallbacks: `var(--font-jost), ui-sans-serif, system-ui, sans-serif`
  and `var(--font-unbounded), var(--font-jost), ui-sans-serif, system-ui, sans-serif`.

### 2.2 Type scale

Mobile `theme.ts:169-178` + `components/ui/app-text.tsx:14-70`:

| Role | Face | Size / line-height | Weight / tracking | Use |
| --- | --- | --- | --- | --- |
| `display` | Unbounded | 34 / 36px (×1.05) | 700, −1.1px (`-0.03em`) | auth/boot wordmark, big titles |
| `title` | Unbounded | 26 / 30px (×1.15) | 700, −0.6px | page titles |
| `section` | Unbounded | 20 / 25px (×1.25) | 700, −0.2px | settings/chat screen headers, dialog titles |
| `statement` | Unbounded | 21 / 31px | 700 | auth tagline / boot statement |
| `readingTitle` | Unbounded | 26 / 34px | 700 | empty-state title (mobile overrides 23/32) |
| `reading` | Jost | 16 / 25.6px (×1.6) | 400 | long reading copy |
| `body` | Jost | 15 / 21.75px (×1.45) | 400 | default body |
| `meta` | Jost | 13 / 18.2px (×1.4) | 400 | secondary copy |
| `micro` | Jost | 11 / 15.4px (×1.4) | 400 | timestamps, hints, badges |
| `label` | Jost | 13 / 17.55px (×1.35) | 500 | field/section labels |
| `button` | Jost | 15 / 19.5px | 500 | button labels |
| message body | Jost | 16 / 20px | 400 | bubble text (mobile variant) |
| bubble meta | Jost | 11 / 15.4px, `tabular-nums` | 400 | timestamps/ticks/edited |
| composer input | Jost | 16 / 22px | 400 | pill field |
| inbox wordmark | Jost | 22 / 27px | 600, −0.2px, `text-signal` | inbox title (YORD) |
| auth wordmark | Jost | 34 / 36px | 600, −1.5px | auth/boot (mobile overrides display face) |
| list row title / preview / time | Jost | 16 / 21, 13.5 / 18, 11 / 15.4 | 400 (600 when unread) | chat row |
| poll question / option | Jost | 17 / 22 bold, 16 / 21 semibold→bold | | poll card |

Web Tailwind type tokens already exist: `--text-micro` (11/15.2), `--text-meta`
(13/18), `--text-ui` (14/20), `--text-message` (16/25.6), `--text-section`
(20/25), `--text-title` (26/30), `--text-display` (34/36). Prefer `.yord-display`,
`.yord-title`, `.yord-section`, `.yord-reading`, `.yord-body`, `.yord-meta`,
`.yord-micro`, `.yord-label`.

No italics as decoration, no all-caps eyebrows, no synthetic bold; Unbounded
is always 700. Keep letter-spacing returned to `0` inside bubbles.

### 2.3 Spacing, radii, borders

- Space scale: `4 / 8 / 12 / 16 / 24 / 32` (`--spacing-xs…2xl`). Screen padding
  **20**; auth shell padding **24** (top 22, bottom 28, gap 30); settings
  content `padding: 22px 20px 40px; gap: 18px` (`settings/[section].tsx:97-104`);
  section gap 7; sheet content padding 20 gap 16.
- Touch target: **44×44 minimum** (`--touch-target`), `--screen-padding: 20px`.
- Radius ladder (`theme.ts:194-201`): `0` planes · `6px` compact marks and
  checkboxes (`--radius-compact`) · `12px` controls/cards/panels
  (`--radius-control`, `--radius-card`) · `16px` sheets (top corners only),
  dialogs, YORD bubbles (`--radius-sheet`, `--radius-bubble`) · `22px` composer
  pill (`--radius-composer`) · `24px` search/inbox pill · `28px` dock capsule ·
  `999px` pills/chips/avatars. YORD bubbles are **16px on all four corners**
  (`tailRadius: 0`); do not zero a bottom corner in YORD. (The legacy generic
  `.msg-group-in/out` rule in `globals.css` currently zeroes a corner — the
  YORD bubble restyle must remove that for `data-appearance="yord"`.)
- Borders: 1px hairline rules `1px solid var(--color-rule)`; input/bubble edge
  `var(--color-edge)`. Use borders first; no double borders around panes and
  rows. Inbox row separator: hairline `rule`, inset `margin-left: 71px`
  (`index.tsx:1355-1359`). Settings row separator inset `margin-left: 47px`.
- Shadows/elevation (mobile): sheets `0 -6px 18px rgba(0,0,0,0.16/0.45)`
  (radius 18, elevation 12); dialogs `0 10px 24px … opacity .24` (radius 24,
  elevation 14); FAB `0 6px 12px rgba(0,0,0,.30)`; jump pill `0 3px 8px .28`;
  web tokens: `--shadow-card`, `--shadow-sheet`, `--shadow-dock`,
  `--shadow-bubble`. Everything else flat; hover uses surface tint not shadow.
- Blur/backdrop: **no glass/blur/gradients**. Sheets are solid
  `--color-sheet`; dialogs solid `--color-paper-raised`; scrim uses
  `--color-overlay` / `color-mix(in srgb, var(--color-backdrop) 62%, transparent)`
  (mobile YORD scrim `rgba(0,0,0,0.68)` dark / `rgba(0,0,0,0.5)` light; dialog
  backdrop opacity 0.42).

### 2.4 Motion (`apps/mobile/lib/motion.ts`)

| Token | Value | Use |
| --- | --- | --- |
| duration press | `120ms` | pressed tint/opacity, rail chip |
| duration quick | `160ms` | small state swaps |
| duration base | `220ms` | panels, sheets, images |
| duration entrance | `260ms` | section/row entrance |
| easing out | `cubic-bezier(0.2, 0, 0.2, 1)` | arrivals, everything default |
| easing in | `cubic-bezier(0.4, 0, 1, 1)` | dismissals only |
| press scale | button `0.97`, row/card `0.985` | CSS `active:scale-[0.97]` |
| skeleton | opacity .30 ↔ .55, 900 ms ease-in-out | ambient only |
| list entrance | 10 px translateY, 55 ms stagger capped at 8 rows | first paint only |
| dialog/sheet | transform/opacity only; spring snap damping 22/stiffness 300/mass .8 | no bounce on content |

`prefers-reduced-motion` is globally honoured in `globals.css`; any new
animation must also jump to its end state when reduced. Never animate layout
properties (height/width); use transform/opacity. Web CSS vars:
`--motion-press/quick/base/entrance`, `--ease-out`, `--ease-in`.

---

## 3. Layout and navigation

### 3.1 Mobile screens (what to mirror)

**Inbox (`app/(app)/index.tsx`)**
- Header: `background: listColor (#000)`, `padding-top: 6`, `padding-bottom: 4`.
  Default `header.kind = "search"`: search pill height **48**, radius **24**,
  bg `paperSunk` (`#0b0b0b`), hairline `rule` border, padding `0 6px 0 14px`,
  gap 6, 18px search glyph in moss, input 15px Jost ink, clear 36×36, trailing
  settings IconButton 44×44. Margins: horizontal `row.inset` 16.
- Filter chips: horizontal scroll, height **36**, radius **18**, gap **8**,
  padding-x 14, gap 6; resting `chipColor #0b0b0b` / `chipInk #a4a3a6`; active
  `chipActive #ec2555` / `chipActiveInk #000000`; label 14/18.
- List rows (`components/chat-row.tsx:361-457`): min-height **72**, inset 16,
  gap 12, avatar **48**, row surface = list `#000`, pressed `#100f11`; title
  16/21, preview 13.5/18, time 11/15.4; unread title weight 600 + **10px
  accent dot** on the preview line (YORD default placement `preview`; muted
  chats show no unread marker); source tag 18×18 radius 6 anchored
  bottom-right of avatar with 2px list-colour border; hairline separator
  `margin-left: 71px`. Rows are not cards.
- Empty/loading: skeleton rows 76px with 38px circle + two bars (10px); empty
  state uses the accent rule mark (26×2px) + title 23/32 + body moss max-w 330.
- Offline/bridge notice sits inside `padding: 8px 16px 0`.
- FAB: **60px circle**, bg `signal`, glyph 26px `accentInk`, right 16px,
  bottom 18px above dock; expands into 48px pills radius 24 bg `paper`,
  hairline `rule` border, gap 10, 14px above FAB. (Bottom dock occupies bottom
  on top-level destinations.)

**Bottom dock (`components/app-dock.tsx`, `lib/app-dock.ts:88-134`)**
- Floating capsule: height **56** (44pt row + 6pt pad ×2), radius **28**,
  bg `shell #070707`, hairline border `shellLine #212121`, padding 6,
  horizontal inset **12**; bottom offset `max(safe-area-bottom, 8px)`.
- Items: 44pt height, icon 22px, gap 2; active pill = `accentTint15 #ec255526`,
  icon `#ec2555`, label 13/20 Jost 600 `#ffffff` inline; inactive icons
  `#c0b9bb`; unread badge 15px min-width/height, radius 8, bg `#ec2555`, text
  9/12 `#000000` at top/right −5/−10. On normal conversations the dock hides
  (composer owns the bottom); it stays on top-level destinations only.

**Chat screen (`app/(app)/chat/[id].tsx:3931-4050, 4406-4520`)**
- Header min-height **52** (56 with mode override), bg `surface` (`#100f11`
  dark / `#ffffff` light), padding-left 4 right 6, gap 2; back IconButton 44;
  avatar **32**; title 16/21 Jost 600; meta micro 11/15.4 moss, typing in
  `signal`; actions 44×44. Below header a `1px` rule.
- Thread: wall `#000` dark / `#f5f4f5` light. Day separators = rules +
  centered micro label (`padding: 10px 24px`). Message rows `padding: 1px 12px`,
  group start margin-top 10. Pinned/local/search strips use `paperSunk`,
  hairline bottom rule, 5–8px vertical padding.
- Composer is docked over the bottom of the list (`position: absolute; bottom:
  0`) on the wall, no top border; list gets bottom padding equal to composer
  height. Jump-to-latest pill: radius 999, bg `signal`, ink `accentInk`,
  padding `7px 12px 7px 10px`.

**Details / thread (`components/details-sheet.tsx`, `thread-sheet.tsx`)**
- Details is a bottom sheet (snap points) with 16px top radius, sheet header
  "close + title", identity avatar 96, action circles 52px (radius 26) bg
  raised + hairline `ruleStrong`, label micro; underline tabs gap 26 with 3px
  active accent underline; sections gap 5.
- Thread sheet is a bottom sheet with parent quote (left 2px rule, padding-left
  10), replies list, 44px input; reuse composer pill styling.

**Auth / boot / update (`components/auth-shell.tsx`, `boot-screen.tsx`,
`update-screen.tsx`)**
- Auth: full-height column, `padding: 22px 24px 28px`, `justify-content:
  space-between`, gap 30. Wordmark "ppipac" 34/36 Jost 600 tracking −1.5;
  statement 21/31 Unbounded max-width 290; hairline rule then title 26
  Unbounded, lede body moss max-width 340, fields margin-top 18 gap 18;
  aside after rule gap 12; footer micro gap 4. Desktop web may be a two-column
  split (form side raised surface), but both columns use YORD tokens, 1px
  rules, no card shadows/hero.
- Boot: same wordmark/statement top, status meta bottom, space-between.
- Update: header logo 46px circle, section title + meta; centered progress
  ring; primary action height **54** radius **27** bg `signal` ink
  `accentInk`; secondary 54 radius 27 hairline `ruleStrong`; link micro accent.

### 3.2 Web responsive mapping (3 surfaces)

Breakpoints match current Tailwind (`md = 768`, `xl = 1280`):

| Viewport | Layout |
| --- | --- |
| **< 768px (narrow web / PWA)** | Single pane: inbox **or** chat **or** settings. Bottom **ShellDock** capsule (mobile language above) on top-level destinations; hidden inside a conversation (composer owns bottom). Chat header = 56px with back button + title + status/details action. Details/thread/sheets open as **bottom sheets** (16px top radius). No left rail. Safe areas: `viewport-fit=cover`; header `pt-safe`, composer `pb-safe`, dock `pb-[max(0.5rem,env(safe-area-inset-bottom))]`. |
| **768–1279px** | Two panes: left **rail** (56–72px) + conversation column; inbox pane 300–320px when list visible (master/detail: list + chat can show as 2 panes, details/thread open as overlay panel/sheet from right). Rail is the vertical version of the dock (below). |
| **≥ 1280px** | Three panes: rail (72px) + list (320px / 20rem) + conversation (flex) + optional right panel 352px (22rem) for details or thread (not both). Panes are full-height planes separated by 1px `rule`; use `--color-paper` wall for conversation, `--color-paper` / `--color-paper-sunk` for list, optional cards only inside settings/content with radius 12 and 1px rule. Do not use floating 20px-radius panes; max radius 16. |

**Rail (desktop navigation)** replaces the old decorative spine with the mobile
dock material in vertical form:
- Width 72px at `xl`, 56px at `md`; background `--color-shell #070707`;
  border-right `1px solid var(--color-shell-line) #212121`; text/icon
  `--color-shell-text #c0b9bb`; active pill `--color-accent-tint-15 #ec255526`,
  icon `#ec2555`, label `#ffffff` (13px Jost 600).
- Items: Chats, Saved, Rules, Sources, Settings, Account — 44px targets,
  icon 22px, label micro 11px; status circuits (vault/sync/bridge) may live in
  the rail as compact cells using `--color-shell-text` and signal for
  attention; on <md they move to a header status button + bottom sheet.
- At narrow widths the **ShellDock** mirrors `AppDock`: capsule radius 28, bg
  `--color-shell`, border `--color-shell-line`, padding 6, active item pill
  `--color-accent-tint-15`, active label inline white, inactive `#c0b9bb`,
  unread badge 15px signal with `accentInk` text, horizontal inset 12, bottom
  `max(env(safe-area-inset-bottom), 8px)`, max width ~26rem centred.

**Inbox column on web** keeps the mobile hierarchy: wordmark/title + search
pill (48/radius 24, `paper-sunk`), filter chips row (36/radius 18),
72px rows, source tag on avatar, 71px inset separators, 60px signal FAB at
bottom-right of the list pane (above dock on mobile). Header action icons
44px.

---

## 4. Component patterns (web mapping)

Use existing web primitives where they exist: `ui/button.tsx` (`buttonClass`),
`ui/icon-button.tsx`, `ui/field.tsx` (`inputClass`, `Field`), `ui/switch.tsx`,
`ui/dialog.tsx` (`Modal`), `ui/confirm.tsx`, `ui/toast.tsx`, `ui/icons.tsx`,
`source-badge.tsx`, `avatar.tsx`, `loading-screen.tsx`. Restyle them through
the foundation classes/tokens; keep props/behaviour intact.

### 4.1 Chat row / avatar / source / unread (mobile `chat-row.tsx:361-457`)

- Row: flex, centre, gap 12, padding `0 16px`, min-height **72**, bg
  `--color-paper` (list), hover/pressed `--color-paper-raised`
  (`#100f11` dark / `#fff`), transition `120ms`.
- Avatar: **48px** default inbox, **32px** chat header, **96px** details,
  24px poll voters. Shape controlled by `data-avatar-shape` (circle default,
  rounded 12, square 0). Initials fallback: bg `--color-wash`, ink
  `--color-ink`, 600 weight.
- Source tag: 18×18, radius 6, positioned bottom-right (−2,−2) of avatar,
  2px border in list colour, bg `--color-paper-raised`, monogram 9/11 Jost
  600; keep word/label accessible. SourceBadge in text contexts: micro 11px,
  moss, hairline rule border, 1px radius 6, padding 2px 6px — not a loud
  colour chip.
- Title 16/21 Jost 400 (unread 600); timestamp 11/15.4 moss tabular; second
  line preview 13.5/18 moss truncated, optional 12px receipt glyph/prefix;
  draft preview in `signal`; labels/micro chips 10.5/14 accent; pinned/star
  icons 12px; snoozed clock/star accent; mentions chip micro in raised pill.
- Unread in YORD: 10px accent dot at the end of the preview line; muted chats
  never show unread markers/dots/counts. Keep aria-label unread suffix.
- Hairline separator: `height:1px; background:var(--color-rule);
  margin-left:71px`; no separator after last row.

### 4.2 Bubbles (`components/message-row.tsx:2821-3115`)

- Row: `padding: 1px 12px`; incoming align-start, outgoing align-end; group
  start margin-top 10; max-width **79%** of thread (`min(34rem, 79%)` on
  desktop); min-width 56.
- YORD bubble: radius **16px all corners**, no tail; padding **9px 6px 8px**
  (horizontal 9, top 6, bottom 8); display flex column gap 3; background
  `--color-bubble-in` / `--color-bubble-out`; text `--color-bubble-in-ink` /
  `--color-bubble-out-ink`; font Jost 16px / **20px** line-height; links
  underlined inherit/`link`; mentions 500 weight.
- Meta/time: inside bubble, micro 11/15.4, `font-variant-numeric:
  tabular-nums`, ink `--color-bubble-in-soft` / `--color-bubble-out-soft`;
  inline on last line with at least 4px gutter (grid/flex wrap, not absolute
  overlap); if it does not fit, stack as a footer row aligned end. Only the
  newest message of a sender group needs a stamp by default
  (`meta.everyBubble: false`), inline `meta.inline: true`. Icons: pin 11px,
  edited micro, pending clock, sent check, delivered/read double-check 11–12px
  colored `signal`; failed = 6px danger dot + "Not sent" in danger + retry
  TextButton; timestamps remain visible; include accessible status text.
- Reply quote: `border-left: 2px solid var(--color-signal)`, radius 8,
  padding `4px 8px`, gap 1, margin-bottom 2, background quote wash (10% ink
  mix on bubble fill); author one line Jost 600, snippet max 2 lines, micro
  11–13px.
- Reactions: row wraps gap 4, overlaps bubble bottom by **−12px** margin-top,
  band padding-bottom 4; chip min-height **26**, radius **12**, padding
  `3px 7px`, gap 3, hairline border transparent, bg bubble chip
  (`#100f11` dark / `#ededed` light), text `#c0b9bb`/`#6b6669`, emoji 13;
  "mine" border `var(--color-signal)`; count micro tabular.
- Media: `bubbleMedia` padding 4, overflow hidden; album gap 2, cells radius
  10; missing-media row min-width 190, icon 34 radius 9 bg white 6 %; caption
  keeps 20px line-height; caption state right-aligned. Keep existing
  view-once / deleted / missing copy intact. Staged attachment thumb 60×60
  radius 12; staged chip height 44 radius 12 bg raised; remove 20px circle
  bg scrim.
- Emoji-only: bare glyph on wall (no bubble) when `data-emoji-background="on"`,
  tiers 64/78 (single), 40/50 (few), 24/31 (many) (`lib/emoji-size.ts`).

### 4.3 Composer (`components/composer.tsx:2288-2553`)

- Root sits on wall/ground, **no top border**, gap 4.
- Input row: `display:flex; align-items:flex-end; gap:8px; padding: 6px 8px 0`.
- Pill: flex 1, min-height **44**, radius **22**, bg composer surface
  (`#100f11` dark / `#ffffff` light; use `--color-paper-raised` /
  `--color-bubble-in` for YORD or `--color-chip`), padding-inline-start 12,
  hairline optional none; textarea 16/22 Jost, max-height 120, padding block
  `11px` single-line; placeholder moss.
- Paperclip/camera inside the pill as 44×44 ghost icon targets (20px glyph,
  moss); send/mic share one **44px circle** at the end: when active bg
  `sendColor #ec2555`, icon `sendInk #000000`; idle bg `--color-paper-raised`
  (or wash), icon moss. Keep schedule button 44×44 ghost icon outside the
  pill on web (clock icon), keeping parity with mobile composer actions.
- Above the pill: reply/edit context bar = 2px left `signal` border,
  padding-left 8, gap 1, title 13–15 Jost 500, snippet micro moss, close 44
  ghost; thread context same with rule border; staged attachments horizontal
  row padding `8px 14px`, gap 8, 60px thumbs/add tile radius 12; upload
  progress = 4px track `ruleStrong` with signal/accent fill; error text micro
  danger under bar. Keep all existing functions (files, voice, poll,
  schedule, mentions, view-once).
- Mobile bottom safe area `padding-bottom: max(8px, env(safe-area-inset-bottom))`.

### 4.4 Polls — Beeper-like card and composer (`poll-card.tsx:385-477`, `poll-composer.tsx:180-330`)

Poll card inside a bubble (inherits bubble surface/ink):
- container gap 6, padding-top 1; question Jost **700 17/22** ink; prompt
  micro 11 moss with margin-top −2.
- Options gap 4 margin-top 2. Option row: flex centre gap 10, padding
  `8px 8px`, radius **12**; selected bg `var(--color-rule)` (dark `#212121` /
  light `#e3e1e2`); hover/press opacity .72 (or wash). Text Jost 600 16/21,
  checked 700.
- Choice marker 20×20, border **1.5px**, flex-shrink 0: **multiple →
  square radius 6**; **single → round radius 10**; active border
  `--color-signal`; selected = filled `--color-signal` with check icon 12px
  `--color-accent-ink` (#000 dark / #fff light); read-only = hollow border
  `--color-rule-strong` (edge) and no accent ring. Use real checkbox/radio
  semantics (`role`/`aria-checked`).
- Trailing per option: voter avatar stack 24px circles with 2px bubble-fill
  border, overlap −7px; count Jost 700 15 min-width tabular.
- Footer: flex space-between wrap gap 8 min-height 18; votes link TextButton
  15 medium signal/accent; hint micro moss; error micro danger; meta "X
  votes" etc existing i18n. Voter sheet uses 24px avatars, row min-height 52,
  names body, micro secondary.
- Poll composer is a sheet/dialog (max height 90 %): header section title +
  micro subtitle + cancel TextButton moss; fields underline labels 13/17.55
  Jost 500 moss, input 16/22 min-height 44 with bottom border edge→signal;
  option rows: index label right-aligned width 20 + input + 44×44 remove
  icon; add-option TextButton moss; divider rule; allow-multiple checkbox row
  min-height 44, box 16 radius 6 border edge, checked bg ink/check paper
  (web use `--color-signal`/`--color-accent-ink` for consistency with card);
  audience/expiry chips min-height 32 radius 999 border edge padding-x 10,
  active bg ink/`--color-signal` and ink accent; footer primary `signal`
  button full width.

### 4.5 Settings (`settings.tsx`, `settings/[section].tsx`, `ui/settings-row.tsx`)

- Shell: header min-height **54**, back 44 + title `section` (Unbounded
  20/25) padding-x 4; hairline rule; search pill 48/radius 24 in
  `paper-sunk` with margin `10px 20px`; content `22px 20px 40px`, gap 18.
- Group: optional rule between groups, Section label 13/17.55 Jost 500 moss,
  7px gaps. RowList: hairline between rows (margin-left 47), none after last.
- Settings row: flex centre justify-between gap 12, min-height **56**,
  padding-block 6; leading icon 24 moss; title body 15/21.75 ink; subtitle
  meta 13/18.2 moss (gap 2); trailing value meta moss truncated right + 16px
  chevron moss; danger rows ink + icon + chevron danger (not filled red).
  Pressed opacity .7; disabled .45.
- Switch row same 56 min-height; switch: web `ui/switch.tsx` — 28×48 track
  radius full, border, checked bg `--color-signal` border signal, off bg
  `--color-wash` border `--color-edge`; thumb 20px circle `--color-ink`
  (checked `--color-paper`/white), translate 3→23px, transition 160ms;
  focus ring signal 2px offset 2; 44px touch via pseudo hit area.
- Segmented control (settings appearance/avatar/expiry): track height 44,
  radius 12 border edge, segments flex-1 radius 10, active bg ink / text
  paper; pill variant: track bg raised padding 2 radius 999, active bg signal
  / ink accentInk. `aria-pressed`/radio semantics.
- Stepper: −/+ 44px buttons, input width ~56 centre ink, min-height 44,
  hairline/edge borders radius 12/compact; keep auto-lock.
- Appearance picker: keep mode gallery and palette tiles; style tiles as
  cards radius 12 border rule bg paper-raised, selected border signal 2px,
  swatches radius 6; section rows follow settings rhythm. Do not remove any
  mode or palette.

### 4.6 Buttons / inputs / tabs (mobile `ui/button.tsx`, `ui/field.tsx`)

- Buttons radius **12**, border 1px, gap 8, icon 17px, Jost 500 15/label.
  Sizes: md min-height **50** (dialog actions 48; update primary 54),
  padding-x 18; sm min-height **44**, padding-x 14. Pressed scale .97;
  disabled opacity .45.
  - **primary/solid**: bg `--color-ink`, border ink, text `--color-paper`
    (dark: white button black text; light: black button white text).
  - **signal**: bg `--color-signal`, border signal, text `--color-accent-ink`
    (#000 dark / #fff light).
  - **secondary/outline**: transparent, border `--color-edge`, text ink.
  - **quiet/ghost**: transparent border, text ink (or moss for secondary
    actions), hover bg paper-sunk.
  - **danger**: transparent, border `--color-danger`, text danger; hover bg
    danger, text paper/accentInk.
  - **IconButton**: 44×44 (sm) / 48×48 (md), radius 12, icon 18–20px,
    ghost hover `paper-sunk`, pressed scale .97, focus ring.
  - **TextButton**: min-height 44, Jost 500 15 ink/moss/signal, pressed opacity
    .6.
- Inputs/Field: label Jost 500 13/17.55 moss, gap 6; filled control min-height
  **48**, radius **12**, bg raised, border 1 transparent → focus `signal`,
  error `danger`, padding-x 12, input 16/22 Jost ink, placeholder moss;
  underline control min-height 44, only border-bottom 1px edge → signal/danger,
  padding-block 10. Hint/error micro 11/15.4, danger for error. Search pill:
  height 48 radius 24 bg paper-sunk hairline rule border, padding `0 6px 0
  14px`, gap 6, glyph 18 moss, input 15, clear 36.
- Tabs/segmented: filter chips as §3.1; underline tabs (details) text body
  15, inactive moss, active ink Jost 600, 3px signal underline gap 8; segmented
  as §4.5.

### 4.7 Notices / banners / toasts (`ui/notice.tsx`, `ui/toast.tsx`)

- Notice: `border-left: 2px solid <tone>`, padding-left 12, padding-block 2,
  flex gap 12, copy flex 1 gap 2, meta 13/18.2 ink or moss; tones: plain =
  rule+moss; warn/signal = signal+ink; danger = danger+danger; offline =
  moss+moss (quiet, not error).
- In-app banners/strips (offline/outbox/local/pinned/search): use
  `--color-paper-sunk` bg, 1px bottom rule, padding 8–10px 16–20px, micro/meta
  copy, 44px action buttons; full-width, not floating cards.
- Toasts: bottom on mobile/desktop narrow (`inset-x-3 bottom-4`), top-right
  `22rem` on `sm+` per current `ui/toast.tsx`; surface radius 12, border
  `rule`, 3px left tone bar (signal info/success ink, danger error), bg
  `paper-raised`, text body 15/21 ink, shadow `--shadow-card`, close IconButton
  36/44. Auto-dismiss 6s (errors 10s) unchanged. Keep `role=status/alert`.

### 4.8 Dialogs, sheets, command palette

- **Bottom sheet (mobile/narrow)**: fixed bottom, width 100 %, max-height
  86–92dvh, bg `--color-sheet` (`#000` dark / `#f5f4f5` light), top corners
  **16px**, no bottom radius, border-top optional rule, shadow
  `--shadow-sheet`; grab handle 36×4 radius 2 `--color-rule`, 18px drag area;
  content padding 20px gap 16; header padding 20px bottom 4; footer padding
  20px top 12 gap 10 plus safe-area bottom. Scrim `--color-overlay`. Dismiss
  by backdrop/swipe-down (threshold 96px), Escape, focus trap preserved.
- **Dialog (desktop ≥640px)**: centered card max-width **420px** (forms may
  be wider: 30rem for poll composer / modal `md`), radius **16**, bg
  `--color-paper-raised`, border 1px `--color-edge`, padding 24, gap 24,
  shadow dialog (`0 10px 24px rgba(0,0,0,.24)`); title Unbounded section
  20/25 ink, message body 15/21.75 moss; actions row (or column for >2)
  gap 8, buttons min-height 48 radius 12, flex-1 when two: primary solid ink,
  cancel outline edge, danger outline danger. Backdrop `rgba(0,0,0,.42)`
  over `--color-backdrop`.
- On web, `ui/dialog.tsx` already switches bottom-sheet under `sm` and centred
  from `sm+`; align its radii/borders/padding to the above and keep focus
  trap/inert/escape logic.
- **Command palette** (web only, `command-palette.tsx`): centred dialog
  surface at top 10vh, width max 42rem, radius 16, bg `--color-sheet` /
  `paper-sunk`, border 1px rule, shadow sheet; search row 48 with 16px glyph,
  filter chips 28 radius 999/token, results list 44px rows with hover
  `paper-raised`, footer micro with kbd chips (kbd 1px rule, radius 6,
  padding 2px 6px). Uses same tokens; never a separate look.

### 4.9 Loading, skeleton, empty, auth, boot, update

- Skeleton: block radius 4, bg `--color-skeleton` (YORD dark `#161519`,
  light `#ededed`) or `rule`, opacity pulse .30↔.55 over 900ms ease-in-out;
  reduced motion stays at .46. Inbox skeleton row = 76px, 38px avatar circle,
  two 10px bars, hairline separator. Prefer static/one-line states for
  full-pane loading; no spinner loops beyond progress ring/shimmers already
  present.
- Empty state: **accent rule mark 26×2px radius 1**, gap 10, title 23/32
  Unbounded 700, body Jost 15/21.75 moss max-width 330, action button
  margin-top 8; padding `48px 28px`; align left. (Current web full-pane state
  is a centered card — restyle to plain wall + rule mark, no card.)
- Auth/unlock/register/setup: use `auth-shell.tsx` layout described in §3.1;
  error text = left 2px danger border + body/meta danger (mobile inline error
  style) or micro danger under field; helper copy moss; no alert cards.
- Boot (`loading-screen.tsx`): wordmark 34/36 Jost 600 tracking −1.5,
  statement 21/31 Unbounded max-width 290, status meta moss at bottom with a
  quiet signal dot (not a loop beyond a small pulse that respects reduced
  motion), padding 24/22.
- Update gate: ring/progress centered, primary 54/radius 27 signal accentInk,
  secondary 54/radius 27 border `ruleStrong`, required note micro centered;
  keep forced-update logic and accessibility live regions.

---

## 5. Web-specific mapping guidelines

### 5.1 Foundation classes and variables (consume, do not redefine)

`apps/web/app/globals.css` foundation exposes (names in its header; if a
class is not present yet in the working tree, use the equivalent Tailwind
semantic utilities with the CSS vars below and do not add a competing class in
another file):

- Surfaces: `.yord-card`, `.yord-panel` (radius 12, bg raised, 1px rule),
  `.yord-sheet` (bottom sheet: top radius 16, bg sheet, shadow sheet),
  `.yord-sheet-grip` (36×4 rule pill), `.yord-dialog` (radius 16, bg raised,
  border edge, padding 24, shadow), `.yord-overlay` (scrim), `.yord-divider`
  (1px rule).
- Controls: `.yord-input`, `.yord-input-underline`, `.yord-pill` (search pill
  48/radius 24 bg paper-sunk), `.yord-chip` / `.yord-chip-active` (36/radius
  18), `.yord-segmented` / `.yord-segment` / `.yord-segment-active`,
  `.yord-button` + `-solid`, `-signal`, `-outline`, `-quiet`, `-danger`, `-md`,
  `.yord-badge`.
- Lists/headers: `.yord-row`, `.yord-row-list`, `.yord-row-icon`,
  `.yord-row-copy`, `.yord-row-title`, `.yord-row-subtitle`,
  `.yord-row-value`, `.yord-row-danger`, `.yord-header` (min-height 54,
  padding-x 4), `.yord-screen` (bg wall, padding-x 20, padding-top 22,
  padding-bottom 40, gap 18).
- Chat: `.yord-bubble`, `.yord-bubble-in`, `.yord-bubble-out`,
  `.yord-bubble-meta`, `.yord-composer`, `.yord-composer-field` (min-height
  44, radius 22, bg composer surface), `.yord-composer-send` (44px circle
  signal / accentInk).
- Dock: `.yord-dock`, `.mobile-dock`, `.mobile-dock-fixed`,
  `.yord-dock-item` (+ `.is-active` / `[aria-current="page"]`), `.yord-avatar`,
  `.yord-notice` (+ `-danger`, `-warn`, `-plain`).
- Type: `.yord-display`, `.yord-title`, `.yord-section`, `.yord-reading`,
  `.yord-body`, `.yord-meta`, `.yord-micro`, `.yord-label`.
- Safe areas: `.pt-safe`, `.pb-safe`, `.pl-safe`, `.pr-safe`, `.px-safe`,
  `.py-safe`, `.mt-safe`, `.mb-safe`.

Geometry vars: `--bubble-radius: 16px`, `--bubble-tail-radius: 0px`,
`--bubble-max-width: 79%`, `--bubble-pad-x: 9px`, `--bubble-pad-y: 6px`,
`--bubble-pad-bottom: 8px`, `--row-height: 72px` (YORD), `--row-inset: 16px`,
`--screen-padding: 20px`, `--touch-target: 44px`, `--dock-height: 56px`,
`--header-height: 56px`, `--safe-top/right/bottom/left`.

Fallback when a utility is absent locally:

```css
/* inline in JSX with Tailwind arbitrary values — always reference vars */
className="rounded-[var(--radius-sheet)] bg-[var(--color-paper-raised)]
           border border-rule text-ink shadow-[var(--shadow-card)]"
```

Do not paste raw hex into components/pages; the only acceptable exception is
presentation data driven by JS (palette swatches, source brand marks) which
already lives in `lib/` / existing components.

### 5.2 Do / Don't

**Do**
- Use semantic vars/utilities (`bg-paper`, `bg-paper-raised`, `bg-paper-sunk`,
  `text-ink`, `text-moss`, `border-rule`, `border-edge`, `bg-signal`,
  `text-signal`, `bg-bubble-*`, `text-danger`) and the `.yord-*` helpers.
- Keep every appearance mode/light scheme working: check your component with
  `data-appearance="yord"` dark + light, and spot-check `ppipac`,
  `whatsapp`, `beeper`, `instagram`. Prefer `--color-bubble-*` over
  hardcoded dark/light values for bubble content.
- Use existing primitives (`Button`, `IconButton`, `Field`, `Switch`, `Modal`,
  `ConfirmDialog`, `Toast`, icons) and extend variants backward-compatibly.
- Keep the YORD hierarchy: canvas `#000`, hairline `#212121` separators, raised
  `#100f11` only for cards/fields/sheets, **one** hot signal `#ec2555` per
  action/state (read receipts, focus, send, active chip, dock pill, unread dot).
- Preserve all functional behaviour, i18n keys, aria labels/live regions,
  focus management, `data-*` hooks, and test expectations.
- Make every interactive target ≥ 44×44px on touch, show a visible 2px
  `--color-signal` focus ring with 2px offset, and honour reduced motion.
- Run `npm --prefix apps/web test`, `npm --prefix apps/web run typecheck` and
  `npm --prefix apps/web run build` (or workspace equivalents) after edits.

**Don't**
- Don't hardcode `#ec2555`, `#000`, `#100f11`, `#212121`, `#a4a3a6` or
  `rgba(...)` in JSX; don't add gradients, glass/blur, glows, coloured icon
  tiles, decorative shadows or all-caps eyebrows.
- Don't invent new colours, fonts, icon styles or radii outside the ladder;
  don't use Bricolage/Instrument explicitly (they return for other modes).
- Don't edit `globals.css`, `layout.tsx`, appearance provider/lib, palette
  files, or Tauri/desktop code in component batches.
- Don't drop/replace existing components, remove appearance modes or custom
  palette support, change API calls, or rewrite copy/i18n.
- Don't use cards for every section: rules and planes are structure; cards
  (`paper-raised` + 1px rule + radius 12) are for dialogs, sheets, menus,
  fields, poll/attachment tiles and auth/form panels only.
- Don't zero a bubble tail corner in YORD (no tail; 16px all corners), and
  don't use white text on `#ec2555` (use `--color-accent-ink`).
- Don't rely on colour alone: keep words/aria/state icons for unread, status
  ticks, online/offline, danger and selection.
- Don't use nested scroll containers, fixed pixel widths that overflow narrow
  viewports, or text smaller than 11px. Test 360px, 768px, 1280px widths.

### 5.3 Acceptance checklist per touched surface

1. At 360–767px: single pane + bottom dock/sheet language, safe areas, 44px
   targets, no horizontal overflow.
2. At 768–1279px: rail/list/chat layout, dock hidden, details/thread overlay
   or sheet, panes separated with 1px rules.
3. At ≥1280px: rail + list + chat (+ details/thread) with YORD surfaces, no
   old editorial/paper/border-l-heavy styling, no 20px rounded floating panes.
4. YORD dark and light both pass 4.5:1 body text; signal ink uses
   `--color-accent-ink`; focus ring visible on all controls.
5. Other appearance modes still render correctly through the same semantic
   variables (no per-mode branches in components).
6. Keyboard/screen-reader semantics preserved; reduced-motion respected;
   tests/typecheck/build pass.
