# Web visual design audit — mobile / YORD parity

Date: 2026-12-30 · branch `beta` · audit snapshot: `cf1ad401` (latest web
commits `5587f1cd`, `cc573a79`, `9e567778`, `5c53ad3e`).
Read-only design-language audit. Feature/route parity lives in the companion
`docs/WEB-PARITY-AUDIT.md`; this document covers visual system, responsive
behaviour, accessibility and the prioritised restyle handoff.

Parallel restyle commits already landed for the foundation, UI primitives,
workspace shell and appearance picker. Findings below reflect the tree at the
snapshot and call out what remains, including integration gaps where the new
primitives exist but no component consumes them yet.

---

## 0. Mobile design language (the target)

Read these before restyling anything; they are the source of truth, not
`apps/web/DESIGN-NOTES.md` or `docs/DESIGN-LANGUAGE.md` (both describe the old
green "desk" language):

- `apps/mobile/lib/theme.ts:169-213` — type scale `11/13/14/15/16/20/26/34`,
  space `4/8/12/16/24/32`, radius ladder `0/6/12/12/16/999`, screen padding
  `20`, touch target `44`, composer min height `44`.
- `apps/mobile/lib/yord.ts:106-185` — default YORD palette: canvas `#000000`,
  surface `#100f11`, hairline `#212121`, ink `#ffffff`, muted `#a4a3a6`,
  accent `#ec2555`; Jost body, Unbounded 700 display.
- `apps/mobile/lib/theme.ts:150-168` — radii are
  `none 0 / compact 6 / control 12 / card 12 / sheet 16 / pill 999`;
  `sheet` is for bottom sheets (top corners only), cards and controls are 12.
- `apps/mobile/components/app-dock.tsx:94-150` — floating capsule dock:
  shell material, accent-tinted active pill that expands to reveal its label,
  unread badge, bottom safe area.
- `apps/mobile/components/chat-row.tsx:360-480` and mobile inbox styles
  `apps/mobile/app/(app)/index.tsx:1279-1375` — inbox wordmark 22 px accent,
  48 px search pill, scrollable pill filter chips, full-width rows
  (`--row-height` 56/72), hairline inset separators, avatar 38-40, unread
  count/dot, source tag corner badge.
- `apps/mobile/components/message-row.tsx:2819-2930` — 16 px bubbles with
  `--bubble-*` geometry, media padding 4, bubble meta/ticks inside the bubble,
  time placed per mode variant; bubble tail corner set from `tailRadius`.
- `apps/mobile/components/composer.tsx:2482-2550` — one rounded composer pill
  (`radius 22`) on the thread surface with the send/mic action slot at 44 px;
  attachment options live in a sheet, not in a permanent footer toolbar.
- `apps/mobile/components/auth-shell.tsx:57-130` — single-column letterhead:
  wordmark 34, statement 21, hairline `Rule`, form, aside, footer with
  language switcher and server URL.
- `apps/mobile/app/(app)/settings.tsx:155-240` and
  `components/settings/section.tsx:6-22`, `components/ui/settings-row.tsx:20-
  210` — settings is a searchable grouped index of 56 px hairline rows; each
  section is a separate screen; flat sections, not a wall of cards.
- `apps/mobile/app/(app)/saved.tsx:113-150`, `rules.tsx` — same `Screen` +
  header icon buttons + hairline + EmptyState rhythm on every route.

Two rules follow from the above: (1) every surface uses the token ladder
(canvas/surface/wash, 12/16/pill radii, 11-34 type, 44 touch), and (2) state is
a compact row or pill, not an editorial bordered callout or decorative spine.

---

## 1. Current styling system

### What is in place

- Tailwind v4 via `@tailwindcss/postcss` (`apps/web/postcss.config.mjs:1-7`),
  **no** `tailwind.config.js`; all tokens are CSS-first in
  `apps/web/app/globals.css` `@theme` (`apps/web/app/globals.css:56-209`).
- `globals.css:1-55` now documents the YORD token families, mobile geometry
  vars (`--bubble-*`, `--row-*`, `--screen-padding`, `--touch-target`,
  `--header-height`, `--safe-*`, `apps/web/app/globals.css:179-194`) and a
  reusable `.yord-*` primitive set (`globals.css:912-1457`).
- Five appearance modes (`yord` default, `ppipac`, `whatsapp`, `beeper`,
  `instagram`) in both schemes (`globals.css:281-602`); default tokens and
  extra semantic tokens in `globals.css:56-165`; `lib/appearance.ts` mirrors
  the registry and the pre-paint boot script (`app/layout.tsx:134-137`).
- Restyled foundation pieces: `components/ui/{button,field,switch,dialog,
  confirm,toast,icon-button}.tsx`, `components/loading-screen.tsx`,
  `components/appearance-picker.tsx`/`appearance-preview.tsx`, and the
  workspace shell (`components/shell-dock.tsx`, `components/workspace.tsx`).
- Theme switching is CSS-variable driven on `<html>`; custom palettes only
  apply in `ppipac` mode (`lib/appearance.ts`, `components/appearance-
  provider.tsx:223-250`). Light/dark values are pinned by
  `lib/appearance.test.ts:1454-1512`, which parses
  `html[data-appearance="x"][data-appearance-scheme="y"]` blocks and requires
  exactly 10 matching blocks with exact token values.

### Systemic gaps

1. **New primitives are defined but unused.** `grep` finds **zero** TSX usages
   of the `.yord-*` classes (`app/globals.css:912-1457`). Components still
   hand-roll `rounded-control border border-rule bg-paper`, `text-2xs`,
   `py-1.5`, etc. Every restyle agent should consume `.yord-screen`,
   `.yord-header`, `.yord-row`/`.yord-row-list`, `.yord-input`, `.yord-pill`,
   `.yord-chip`, `.yord-segmented`, `.yord-card`, `.yord-bubble*`,
   `.yord-composer*`, `.yord-notice*`, `.yord-display/title/section/body/
   meta/micro` and `pt-safe`/`pb-safe` instead of inventing a seventh variant.
2. **Two typographic scales coexist.** Mobile tokens `--text-micro..display`
   are declared beside the legacy web scale (`--text-2xs..4xl`,
   `globals.css:111-167`). Components overwhelmingly use `text-2xs`/`text-xs`,
   producing 11/12/13/15 px ad hoc sizes; mobile body copy is 15 and meta is
   13. No component baseline maps headings to `text-section`/`text-title`/
   `font-display` consistently. `font-serif` still appears as a stand-in for
   reading/serif in empty states and thread/poll/legal copy
   (`components/conversation.tsx:329,638`, `components/thread-panel.tsx:138,
   159`, `components/poll-card.tsx:218`, `app/app/saved/page.tsx:146`,
   `app/app/rules/page.tsx:521`, `components/auth/auth-shell.tsx:28`): in YORD
   `--font-serif` is Jost, so these are not editorial serif any more, but they
   are also not using the display/reading roles consistently.
3. **Dead / duplicate CSS from the editorial era.** `.workspace-grid`
   (`globals.css:806-825`) and `.dialog-panel` / `dialog::backdrop`
   (`globals.css:871-886`) have no TSX consumers (the app uses `Modal` portal).
   `.message-body` hardcodes 17 px/1.7 (`globals.css:852-859`) and is
   overridden per mode later (`globals.css:1590-1622`). `.skeleton` loops a
   pulse (`globals.css:895-909`), unlike the old "nothing loops" note.
4. **Legacy appearance names are still described as default in docs.** YORD
   is the default in code (`lib/appearance.ts` `DEFAULT_APPEARANCE = "yord"`,
   `app/layout.tsx:123-129`), while `apps/web/DESIGN-NOTES.md` and
   `docs/DESIGN-LANGUAGE.md` describe light paper / green desk / Literata.
   Restyle decisions should follow mobile YORD and either update those docs or
   deliberately keep the green desk only in the non-default `ppipac` mode.
5. **Hardcoded colours leak past tokens.** `components/command-palette.tsx:343`
   uses `#0a120c` as backdrop; WhatsApp QR colours hardcode old house
   `#f2ede0`/`#131f1a` in `components/whatsapp-panel.tsx:263-264` and
   `components/connections-panel.tsx:934-935`; `components/new-chat-dialog.tsx:68`
   hardcodes an `hsl()` avatar fill; `source-badge.tsx:19-21` hardcodes the
   Snapchat brand yellow (acceptable as a brand exception, but document it);
   `app/manifest.ts:11-12` still paints PWA splash `#131f1a` while the new
   `viewport.themeColor` correctly follows light/dark (`app/layout.tsx:112-119`).
   `components/media-view.tsx:500` `bg-black` for video is fine.
6. **Switch / checkbox / icon-button duplication.** New `ui/switch.tsx` is
   used only by drive backup panels; inline switches with the old `h-6 w-11`
   remain in `components/preferences-panel.tsx:437-480`,
   `components/notification-sound-toggle.tsx:94-115` and
   `components/appearance-picker.tsx:714-730`. New `ui/icon-button.tsx` is
   imported nowhere; components still hand-roll `h-8 w-8`, `h-10 w-10`,
   `h-7 w-7` buttons with inconsistent mobile hit areas. Native checkboxes use
   `accent-ink` and `h-4 w-4` in six places (composer, export, poll composer,
   appearance, connections, rules).
7. **Radius drift.** Foundation defines `rounded-card/control = 12`,
   `rounded-sheet = 16`, `rounded-composer = 22`, `rounded-pill = 999`, but
   new shell panes use `rounded-[20px]` (`components/workspace.tsx:2615,2636,
   2700`, `components/loading-screen.tsx:44`), and components mix
   `rounded-control` (12) with custom `rounded-[2px]` (`components/composer.tsx:670`,
   `components/legal/markdown.tsx:44`, `components/command-palette.tsx:107`)
   and `rounded-xl` in primitives (`components/ui/field.tsx:3-4`).
8. **Focus-ring inconsistency.** Global `:focus-visible` is a 2 px signal
   outline + 2 px offset (`globals.css:723-726`); primitives replace it with a
   signal ring + offset, but `ui/field.tsx:3-4` uses
   `focus-visible:ring-signal/35` (35 % opacity) while buttons/switches use a
   full-opacity ring (`ui/button.tsx:30`, `ui/switch.tsx:34`). Many legacy
   controls rely only on the global outline or a 1 px border change; pick one
   ring recipe and use it everywhere.
9. **Touch targets are patched per-component, not globally.** The coarse
   pointer media query only raises inputs/selects to 2.75 rem
   (`globals.css:1499-1512`); buttons/links still need `max-md:` overrides.
   27 controls still have `min-h-7/min-h-8/h-7/h-8/h-10` without a mobile
   override (see ownership sections), and the fix only fires below `md`, not on
   touch tablets.

---

## 2. Per-route visual / UX gaps

### 2.1 Home / landing (`/`)

- `apps/web/app/page.tsx:6-23` redirects to loading state; `LoadingScreen` now
  matches mobile boot screen (wordmark 34, statement, ping) except
  `FullPaneState` uses an off-ladder `rounded-[20px] border bg-paper-raised`
  card (`components/loading-screen.tsx:44`) instead of a flat yord empty
  state/screen.
- `app/error.tsx:8-32` and `app/not-found.tsx:6-23` are still editorial:
  centered column, 40 px `text-3xl` wordmark, raw `rounded-control` links, no
  i18n, copy referencing "the desk". They do not reuse `FullPaneState` or the
  mobile EmptyState/header pattern. Convert to `yord-screen` + display
  wordmark 34 + `yord-button` links, localized copy.

### 2.2 Chat list / workspace (`/app`)

Current: `components/workspace.tsx:2598-2755`, `components/chat-list.tsx`.

- Shell integration is partially done: `ShellDock` exists on mobile only when
  no chat is selected (`workspace.tsx:2749`, `shell-dock.tsx:73-125`), panes
  are card-rounded at `md+` (`workspace.tsx:2604-2700`). Issues:
  - `StatusSpine` is still the editorial labelled-circuit rail with 10 px
    Saved/Rules labels (`status-spine.tsx:195-270`, labels at 210 and 219),
    violating the 11 px minimum and mixing square circuit nodes with the YORD
    pill dock. On a YORD default it reads as a different app from the mobile
    shell; keep desktop navigation but use 11 px labels, 44 px rows and the
    dock's active pill semantics, or collapse it to the same destinations.
  - `MobileBar` still renders Saved, Rules, Sources and Settings icon buttons
    (`status-spine.tsx:304-352`) **in addition to** the bottom `ShellDock`
    with Chats, Sources, Saved, Rules, Settings (`shell-dock.tsx:75-125`).
    Duplicate destinations in two bars; mobile inbox header has only search /
    add / account actions. Trim `MobileBar` to status + inbox actions.
  - `ShellDock` hand-rolls its capsule (`shell-dock.tsx:90-124`) instead of
    using `.yord-dock`/`.mobile-dock` (`globals.css:1313-1366`) and adds an
    inline `ChatsIcon` (`shell-dock.tsx:18-39`) instead of the shared icon
    set.
- Chat list header/controls (`chat-list.tsx:190-337`):
  - `h2` is `text-xl` 20 px (`197`) with tiny `text-2xs` underlined Sources /
    Later links (`204-219`) instead of mobile's 22 px title row and 44 px
    icon buttons.
  - Search is a small `py-2 text-xs` field (`227-233`) instead of the mobile
    48 px pill (`apps/mobile/app/(app)/index.tsx:1300-1306`), followed by two
    stacked dashed full-width boxes (`238-253` search-all and new-chat) —
    three competing entry points. Replace with the mobile 48 px search pill and
    keep one create action (FAB/menu or header button).
  - Filter tabs are underline tabs in a **no-wrap** flex row (`259-300`) with a
    `select` (`max-w-[9.5rem]`) pushed to the same line (`286-299`); at 320 px
    / narrow pane this overflows. Mobile uses horizontally scrollable pill
    chips (`apps/mobile/app/(app)/index.tsx:684-710`, styles `1358-1372`).
    Source filters are square bordered buttons (`304-336`) — boxy and off the
    radius/`yord-chip` ladder.
  - Rows (`438-510`) are `px-4 py-3` (~48 px) vs mobile row height 72 and
    avatar 38-40; unread badge is a square `bg-signal` (`503`) instead of the
    mobile pill/count (`yord-badge`). The row shows a SourceBadge label on every
    row plus account text, making the three-line row louder than mobile.
  - List surface is `bg-paper-sunk` (`191`) while YORD mobile list is canvas
    (same black as ground); on YORD dark this creates an extra grey pane.
  - `DriveBackupCard` is pinned under the list (`591`) above/behind the new
    bottom dock on mobile — check safe-area stacking and whether it belongs in
    Settings; it uses old `border-t bg-paper text-sm/text-xs` styling
    (`drive-backup-card.tsx:146-165`).
- `NewChatDialog` uses the new bottom-sheet `Modal` (`new-chat-dialog.tsx:302`),
  but inner chrome still uses uppercase section labels (`361,402,431,453,501`),
  custom small inputs (`322,534,577`) rather than `yord-input`, and an
  `hsl()` avatar fallback (`57-68`).

### 2.3 Conversation (`/app/chat/[id]`)

Current: `components/conversation.tsx`, `components/message-item.tsx`,
`components/composer.tsx`, `components/thread-panel.tsx`.

- Header (`conversation.tsx:397-453`): fixed `h-16` (64 px) vs `--header-height`
  56; title `text-md` 15 px; "Details" rendered as a text button; subline appends
  `· online` for every source. Back button is 44 px good; details/search icons
  44 px good. Mobile header uses the title as the main hierarchy and icon
  actions, no "Details" label.
- Empty / loading / error states still use `font-serif text-xl` and a fixed
  `max-w-sm` text column (`327-342`, `638-651`), not `EmptyState`/`yord-title`.
- Pinned bar arrows and unpin are `h-8 w-8` (`473-495`), below 44 px touch
  target; local room/search bars are small underlined/naked inputs
  (`544-586`, search input `556-568`, close `577`).
- Reading column is `max-w-[72ch]` (`556,592`); desktop measure is fine, but
  messages are still composed with editorial classes: outgoing group carries
  `border-l-2 border-edge bg-wash` (`693-694`), hardcoded `my-2`/`px-3 py-1.5`,
  always-top `msg-meta` sender + time (`697-715`). CSS overrides in
  `globals.css:1525-1720` turn those into bubbles in YORD, but:
  - `.msg-meta` is always *above* the bubble with sender + time, whereas mobile
    YORD puts the time/ticks inside the bottom of the last bubble and sender
    only in groups (`apps/mobile/components/message-row.tsx:1811-1850,
    2819-2930`). The `variant` meta placement (`row/meta placement`) is not
    ported.
  - The wrappers don't use `.yord-bubble` / `.yord-bubble-out` helpers
    (`globals.css:1233-1272`), so bubble geometry depends on unlayered CSS
    overrides instead of component classes; `msg-group` hardcoded padding still
    overrides the var-driven padding in the component.
  - Thread panel maps `MessageItem` **without any `.msg-group` wrapper**
    (`thread-panel.tsx:166-204`), so in default YORD thread replies render as
    flat editorial rows inside an otherwise bubble-styled app. This is a P0
    visual break.
- `MessageItem`:
  - Delivery/retry/thread links are `min-h-6` (~24 px) (`message-item.tsx:541,
    566,589,602`); they stack in the footer on mobile and are easy to miss;
    mobile uses larger hit areas / action sheet.
  - Reaction chips are small (`450-492`) and the picker popup items are
    `h-8 w-8` with no mobile override (`reaction-picker.tsx:109`), plus the
    absolute popover (`reaction-picker.tsx:100`) can clip or run off-screen at
    narrow widths. Quick emoji buttons are 28 px on desktop / 44 px on mobile.
  - More menu is `h-7 w-7` on desktop (`618`, patched to 44 below md); menu
    items are `text-xs` with `min-h-9` (patched). Delete confirmation reuses
    `Button`/`Modal` good, but copy and layout are dense 11 px text.
- `Composer` (`composer.tsx:602-995`):
  - Still an editorial writing surface: a full-width footer with top border
    (`621`) and a separate textarea + send button, with a permanent toolbar row
    of Attach/Voice/Sticker/Poll/Limits buttons underneath (`884-975`) and
    keyboard hints. Mobile is one 22 px pill (`inputPill`, styles 2482-2550)
    with an integrated 44 px action slot; attachments live in a sheet.
  - Focus ring is placed on the whole row via `focus-within:ring` (`802`) while
    textarea removes its own outline (`823`); in YORD the row is transparent
    (no pill background) so the focus affordance is invisible except the ring.
  - Locked/no-text states (`602-619`) and reply/edit/thread/file/recording
    banners (`624-745`) still use stacked bordered/border-l’ blocks; convert to
    compact `yord-notice`/composer context rows.
  - Square stop-recording glyph `rounded-[2px]` (`670`); small `min-h-8`
    buttons patched to 44 only below md.
- `ThreadPanel` (`thread-panel.tsx:110-204`):
  - Fixed right drawer `w-[min(24rem,100vw)]` covers the full mobile viewport
    from `inset-y-0` without a top safe-area pad or bottom sheet language;
    close is `h-10` (`126`); parent quote is editorial border-left + wash
    (`134-139`); "No replies yet" uses `font-serif` (`159`). Make mobile a
    full-screen/sheet surface with `.yord-header` + 44 px close, and give
    replies proper bubbles.

### 2.4 Details drawer, media, polls, scheduling

- `DetailsDrawer` (`details-drawer.tsx:246-635`): same fixed full-height right
  drawer on mobile, close `h-10` (`253`), `bg-paper-raised` overlay, dense
  `text-2xs` (11 px) for nearly all copy (`339-629`), editorial `border-t`
  sections, native `<details>`. On mobile it should be a sheet (or full-screen
  pane) with `yord-row`s, 13-15 px copy, 44 px controls, safe-area padding; on
  desktop the side column can remain but use `yord-panel`/token radii.
- `MediaView` (`media-view.tsx:50-68,420-432,456-505`): document tile is a
  square `h-10 w-10 border` (`420`), image/video are hard-bordered
  (`456-505`), `MediaProblem` is an editorial bordered card. Inside YORD
  bubbles these draw a black card inside a pink/outgoing bubble or inside the
  dark bubble; add bubble-aware surfaces (transparent/currentColor or bubble
  tokens), 12 px media corners, and compact error rows.
- `PollCard` (`poll-card.tsx:179-345`): editorial `border-l-2 border-edge
  bg-paper` container inside the message, `font-serif` question (`218`),
  bordered options with `text-2xs`; inside a YORD outgoing bubble the paper
  fill clashes. Needs the mobile poll-card treatment with bubble-safe surface
  and larger touch rows; status chips should become `yord-chip`/`yord-badge`.
- `PollComposer` (`poll-composer.tsx:113-283`): uses `Modal` (good) but
  checkboxes are native `h-4` (`222,238`) and option remove is `h-10` patched
  to 44 only on mobile; align with `yord-input` / shared checkbox.
- `ReactionPicker` (`reaction-picker.tsx:100-118`): absolute popover on
  message footer, 32 px menu items, no viewport collision handling; use a
  mobile sheet or a `.yord-popover` with 44 px targets.
- `ScheduleMenu` (`schedule-menu.tsx:80-135`): absolute `w-64` dialog attached
  to the composer button; can overflow the right edge on narrow screens, and
  custom datetime input is `text-2xs` with `py-1` (`116`). Use `Modal`/sheet on
  mobile or clamp within viewport; remove uppercase label (`86`).
- `ScheduledPanel` (`scheduled-panel.tsx:212-365`): uses `Modal` good; tab row
  is `min-h-9` without mobile override (`226`), `capitalize`, list rows use
  `text-xs`/`text-2xs` and `border-b/70`; move to `yord-row-list` and
  `yord-segmented`.
- `AvatarViewer` (`avatar-viewer.tsx:98-138`): uses `Modal` good; image frame
  `rounded-control` fine; footer status text is 11 px.

### 2.5 Settings (`/app/settings`)

Current: `app/app/settings/page.tsx`, `components/preferences-panel.tsx`,
`components/appearance-picker.tsx`, `components/connections-panel.tsx`,
`components/drive-*.tsx`, `components/notification-sound-toggle.tsx`, etc.

- **Structure differs from mobile.** Web renders one very long
  `max-w-3xl` page of `divide-y` sections (`settings/page.tsx:48-285`) with
  small `text-md` h2 headings; mobile is a searchable settings index of
  grouped, 56 px hairline rows leading to separate section screens
  (`apps/mobile/app/(app)/settings.tsx:155-240`,
  `app/(app)/settings/[section].tsx:40-110`). At minimum: add a settings
  header/back affordance, section search, `yord-row-list` rows, and standard
  `yord-section` heading rhythm; ideally split sections into sub-routes or
  anchored panels that mirror mobile groups (Account, Appearance,
  Preferences, Notifications, Backup, Sources, Legal, Danger).
- Section headings and body copy still mix legacy sizes: h1 `text-2xl` 26
  (matches title token) but section h2 `text-md` 15 and body `text-sm` 13 /
  `text-xs` 12 (`settings/page.tsx:50-55,57-105`), while mobile body is 15 and
  meta 13. Use `.yord-title`/`.yord-section`/`.yord-body`/`.yord-meta`.
- `PreferencesPanel` (`preferences-panel.tsx:239-550`):
  - Uppercase tracked group legends (`276`) conflict with mobile's plain
    `AppText label` (13 px muted, no all-caps).
  - Rows are `py-3` flex rows (`337-410`) rather than 56 px `yord-row` with
    inset hairline; labels/hints use `text-sm`/`text-xs`.
  - Its private `Switch` (`437-480`) duplicates `ui/switch.tsx` with the old
    `h-6 w-11` dimensions and `onToggle` API.
  - Selects and auto-lock input use hand-rolled classes (`~410-430`,
    `500-550`) instead of `inputClass`/`.yord-input`; the `0.5.0` pending badge
    is a pill (fine) but uses `tracking-[0.08em]`.
- `NotificationSoundToggle` (`notification-sound-toggle.tsx:66-115`): another
  inline `h-6 w-11` switch; row uses `text-sm`/`text-xs`; replace with
  `ui/switch.tsx` and a `yord-row`.
- `AppearancePicker` (restyled, but remaining): remove-wallpaper button
  `min-h-7` (`328`), custom palette Save/Cancel and mode tiles use `min-h-8`
  (`482,494,521,642,687`), and inline emoji-only switch still `h-6 w-11`
  (`714-730`); use `yord-chip`/`yord-segmented`/`ui/switch`, 44 px targets.
- **Card stack mismatch:** `DriveBackupSettings` uses nested
  `rounded-card border bg-paper-sunk/raised p-4` boxes (`643,671,686,711,
  727,740,783,936,1094`), `DriveRestoreSection` another card
  (`drive-restore-section.tsx:102`), `ServerBackupNotice` a signal-bordered
  card (`server-backup-actions.tsx:277`), while the rest of settings is flat
  `divide-y` sections. Mobile settings uses flat sections + hairline rows;
  either convert these to flat sections/rows or consistently use `.yord-card`
  with the token radius, not a mix.
- `ConnectionsPanel` (`connections-panel.tsx`): compact branch is identical
  (`153`: `compact ? "py-2" : "py-2"`); QR frame colours hardcoded
  (`930-935`); account rows (`418-460`) use 11-13 px text and small inline
  actions; capability `<details>` (`491-503`) is tiny; align with `yord-row`,
  `yord-chip`, `ui/icon-button` and `yord-notice`. `WhatsAppPanel` has the
  same QR hardcode (`whatsapp-panel.tsx:263-264`) and status chip (`170-190`).
- Smaller settings components: `language-switcher.tsx:30` select `py-1 text-xs`
  (too small; 44 px min); `export-backup.tsx:85-100` native checkbox + editorial
  left-border notes; `translation-feedback.tsx:95-137` mixes hand-rolled
  inputs; `secret-settings.tsx`, `display-name-settings.tsx`,
  `instance-settings.tsx` use `inputClass` (good) but section chrome/heading
  sizes and `border-l-2` notices are not aligned to `.yord-notice`/rows.

### 2.6 Auth (`/login`, `/register`, `/setup`, `/unlock`)

Current: `components/auth/auth-shell.tsx`, `storage-mode-fieldset.tsx`,
`app/login/page.tsx`, `app/register/page.tsx`, `app/setup/page.tsx`,
`app/unlock/page.tsx`.

- `AuthShell` is a two-column desktop split with a raised right panel
  (`bg-paper-raised border-l`, `auth-shell.tsx:19-57`). Mobile is a single
  `Screen` letterhead: wordmark 34 (`AuthShell` style 34 uiSemibold), display
  statement 21, hairline rule, form, aside, footer with language switcher and
  server URL (`apps/mobile/components/auth-shell.tsx:57-130`). On web the
  tagline uses `font-serif` at 22/26 px (`auth-shell.tsx:28`) and the wordmark
  is `text-4xl` 52 px (`25`), not matching mobile's 34/21 scale; server URL is
  missing; the raised side panel contradicts the flat YORD surface language.
  Restyle to the mobile single-column letterhead (a centered max-w column on
  wide screens is fine) with `Rule` dividers, Jost/Unbounded scale, and the
  same footer.
- `StorageModeFieldset` (`storage-mode-fieldset.tsx:27-85`) renders two
  bordered cards with native radio `h-4 w-4 accent-ink` (`39-85`); use the
  mobile row/selectable-card language (`yord-row`/`yord-card`, radio indicator,
  selected border signal) and 44 px rows.
- Forms use `Field`/`inputClass` good, but the `Field` primitive does not wire
  `aria-describedby`/`aria-invalid` automatically (`ui/field.tsx:28-43`);
  register manually wires two hints and then renders duplicate hint `<p>`
  with `-mt-3` hacks (`register/page.tsx:142-164`); password min hint copy is
  shown as a hint even on valid input. Login/unlock/register error and note
  blocks use editorial `border-l-2 border-signal/danger` (`login:75`,
  `register:102,183-195`, `unlock:104`) — replace with `.yord-notice*`.
- Setup (`app/setup/page.tsx:183-383`) is a long multi-section form inside the
  right column of the split shell; on mobile this pushes the form below the
  whole letterhead. Use the single-column mobile auth shell and compact
  sections with `yord-input` + row spacing; preserve field focus order.

### 2.7 Rules, Saved, Sources

- Shared scaffolding: `rules/page.tsx:462-480`, `saved/page.tsx:107-119`,
  `sources/page.tsx:28-45` all repeat a `max-w-3xl/4xl` page header with
  `text-2xl` h1, a 11 px underlined "Back to conversations" link, and
  `border-b` header. Mobile uses a `Screen` header with 44 px back/refresh icon
  buttons, title + micro status line, and a hairline (e.g.
  `apps/mobile/app/(app)/saved.tsx:113-150`). All three pages are hardcoded
  English (no `useI18n`), unlike their mobile counterparts.
- Rules (`app/app/rules/page.tsx`): empty state uses `font-serif text-lg`
  (`521`); rule rows are flat `divide-y` good, but builder is a large
  `rounded-panel border bg-paper-raised` card (`658`) that conflicts with the
  flat settings/rules list; selects/inputs are hand-styled
  `rounded-control border border-edge bg-paper py-1.5 text-xs` (`705,731,750,
  767,779,839,858,869,908,918`) instead of `inputClass`/`.yord-input`; native
  checkboxes at `694-700`; status badges are `rounded-pill` tiny text. Convert
  builder to grouped `yord-card`/rows with shared inputs, 44 px controls, and
  localize strings.
- Saved (`app/app/saved/page.tsx:146-207`): `font-serif` empty title, remove
  button `min-h-8` (`184`), chat link `min-h-8` (`169`), timestamps/11 px
  metadata (`174,196,202`). Use `yord-row`/`yord-list` with 44 px actions and
  `yord-title/body/meta`.
- Sources (`app/app/sources/page.tsx`): max width 4xl differs from settings
  3xl; body copy 13 px; header link tiny. The real work is
  `ConnectionsPanel` as above.

### 2.8 Legal (`/legal`, `/legal/[slug]`)

- `app/legal/layout.tsx:16-52`: header wordmark is `text-lg` 18 px (not display
  scale), nav links are 11 px underlined (touch/size below mobile standards),
  footer 11 px; no safe-area padding.
- `app/legal/page.tsx:8-45`: uppercase tracked eyebrow "LEGAL" (conflicts with
  mobile plain label style), 40 px `text-3xl` h1, 11 px read links/footer.
- `app/legal/[slug]/page.tsx:44-72`: 11 px back link/file label, editorial
  signal-bordered notice block, `max-w-3xl`.
- `components/legal/markdown.tsx:44,88-160`: `text-3xl` heading, monospace code
  `rounded-[2px]`, raw bordered `<pre>`, `text-sm`/`text-xs` body. Legal is
  text-first so keep the measure, but adopt YORD typography (`font-display`
  26 px title, body 15/line-height 24), 12 px radii, `.yord-notice` for the
  template warning, and the mobile header/back pattern. Ensure code blocks
  scroll horizontally on mobile (already `overflow-x-auto`).

### 2.9 Overlays and shared dialogs

- `Modal` (`ui/dialog.tsx:139-190`) now works as a bottom sheet on mobile
  (`rounded-t-2xl`, grip, safe-area footer) and centered dialog on `sm+`;
  `ConfirmDialog`, `PollComposer`, `ScheduledPanel`, `WhatsAppPanel`,
  `AvatarViewer`, `NewChatDialog`, `DriveRestoreDialog`, rename/disconnect
  dialogs use it. Keep this as the single dialog primitive.
- `CommandPalette` (`command-palette.tsx:343-531`) is the main exception: a
  custom fixed overlay with hardcoded green-black backdrop (`343`), top-aligned
  `pt-[10vh]` instead of a mobile sheet, `min-h-7` filter chips (`397,417,434`)
  below 44 px, `rounded-[2px]` highlight (`107`), and no shared `Modal` focus
  trap/inert handling. Rebuild on `Modal`/sheet or port the same focus handling
  and use `var(--color-overlay)` + `yord-chip`.
- `DriveRestoreDialog`/`DriveDisconnectDialog` use `Modal`; inner radio rows
  `rounded-control border` are fine but touch height and typography should use
  token classes.
- `Toasts` (`ui/toast.tsx:70-149`) now bottom-anchored on mobile above
  safe-area; good. Ensure z-index does not collide with the bottom dock when it
  is visible (toast z-50, dock in flow; okay) and that `shadow-lg` stays subtle.

---

## 3. Accessibility, responsive and technical constraints

### Accessibility / usability checklist

- **Touch targets:** enforce 44×44 on mobile via a shared primitive
  (`IconButton`/`Button`) or global coarse-pointer rule for interactive
  controls; do not rely on `max-md:` sprinkles. Current offenders to fix while
  restyling: `status-spine.tsx:210,219` (10 px labels),
  `conversation.tsx:473-495`, `message-item.tsx:541,566,589,602,618`,
  `reaction-picker.tsx:109`, `appearance-picker.tsx:328,482,494,521,642,687,
  714`, `details-drawer.tsx:253`, `thread-panel.tsx:126`,
  `saved/page.tsx:169,184`, `command-palette.tsx:397,417,434`,
  `schedule-menu.tsx:96,116`, `scheduled-panel.tsx:226`,
  `language-switcher.tsx:30`, `export-backup.tsx:87` checkbox label,
  `storage-mode-fieldset.tsx:51,76` radios.
- **Contrast:** YORD token pairs are checked by `lib/appearance.test.ts`; watch
  raw classes that bypass tokens: `text-paper` on signal in light modes (use
  `text-accent-ink`), `text-moss/80` placeholders in light scheme (use
  `--color-moss` full opacity, already default via `::placeholder`), hardcoded
  `#131f1a`/`#f2ede0` QR and avatar fills under light/custom palettes,
  `border-rule/70` hairlines on non-paper surfaces (low contrast in light).
- **Focus visibility:** unify ring recipe (`ring-2 ring-signal ring-offset-2
  ring-offset-paper` or global outline), including `Field` inputs (currently
  35 % ring), selects, checkboxes, and menu items. `Modal` has focus trap and
  restore; `ThreadPanel` and `DetailsDrawer` have Escape only for thread
  (`thread-panel.tsx:88-98`), no focus trap/inert for the overlay drawer; add
  role dialog/aria-modal or use `Modal` on mobile.
- **Narrow viewport / overflow:** chat-list filter tabs + account select in
  one non-wrapping row (`chat-list.tsx:259-300`), source filter scroll
  (`304-336`), command palette `max-w-[42rem]` with `px-3`, schedule menu
  `w-64`, reaction popover, legal tables, and `max-w-[11rem]` truncation in
  details. Prefer `min-w-0` + `flex-wrap` or horizontal scroll chips; test at
  320/360/768/1280.
- **Safe areas:** mobile shell header/composer/dock account for safe areas
  (`status-spine.tsx:296`, `composer.tsx:621`, `shell-dock.tsx:90`), but
  full-height overlays (`details-drawer.tsx:246`, `thread-panel.tsx:110`,
  `command-palette.tsx:343`) and auth/legal pages do not; add `pt-safe`/
  `pb-safe` when they cover the viewport.
- **Screen-reader semantics:** `Modal` wraps `aria-modal`/labelledby; bottom
  dock uses `role="tab"` on links with `aria-selected` but `role="tablist"`
  without panels — simpler `nav` + `aria-current="page"` (already present) is
  clearer; ensure keyed menus (`role=menu`) manage focus/arrow keys or use
  plain buttons/lists.

### Technical / build constraints

- Next 16.5 / React 19.3 (`apps/web/package.json:16-20`); Tailwind 4.3.5 via
  PostCSS (`postcss.config.mjs:1-7`); no Tailwind config file; `next.config.ts`
  only strict mode. Do **not** add dependencies (no icon/UI library; inline
  SVGs in `components/ui/icons.tsx` + `shell-dock.tsx` are the pattern).
- `npm run typecheck` = `tsc --noEmit`; `npm run test` = Vitest node only
  (`vitest.config.ts:6-11`, includes `lib/**/*.test.ts`; no DOM/component test
  environment). `npm run build` must pass; keep CSS classes static strings so
  Tailwind emits them (avoid runtime string concatenation for new token names).
- Appearance registry invariants: do not add/remove
  `html[data-appearance="..."][data-appearance-scheme="..."] {` blocks or
  change their registered token values without mirroring `lib/appearance.ts`
  (`lib/appearance.test.ts:1454-1495` asserts exactly 10 blocks and exact
  token values). Other CSS additions belong in `:root`/`@layer components`/
  other selectors, not another matching mode block. Keep
  `appearanceBootScript()` in sync if adding tokens applied by inline palette
  overrides (`lib/appearance.ts:1020-1090`).
- Existing helper classes `.yord-*` (`globals.css:912-1457`) are the intended
  reuse layer; when adding classes, use token vars and `color-mix` over fixed
  hex. Verify `focus-visible`, `prefers-reduced-motion` (global kill switch
  `globals.css:1488-1497`), and `@media (pointer: coarse)`.
- Preserve `data-appearance` boot attributes and `suppressHydrationWarning` on
  `<html>` (`app/layout.tsx:123-137`); theme-color/viewport must stay dynamic.
- Update `TODO.md`, `DONE.md`, `docs/CLIENT-PARITY.md` per repo parity rules
  in the implementation batch (not in this audit-only commit).

---

## 4. Prioritised fix list by file ownership

### P0 — blocks visual parity / broken in default YORD

**Foundation / globals**
- Replace hardcoded backdrops/colours with tokens: `components/command-palette.tsx:343`,
  `app/manifest.ts:11-12` (PWA splash still `#131f1a`), QR palette in
  `whatsapp-panel.tsx:263-264` / `connections-panel.tsx:934-935` (pick
  readable ink/paper from current scheme or pass resolved colours).
- Add a coarse-pointer/touch-target rule or enforce via primitives; document
  `yord-*` usage; remove or retire dead `.workspace-grid`/`.dialog-panel`
  CSS once no consumers (`globals.css:806,871`); reconcile `rounded-[20px]`
  with `--radius-sheet`/`--radius-card`.
- Align `Field` focus ring with buttons (`ui/field.tsx:3-4`) and wire
  `aria-describedby`/`aria-invalid` (`ui/field.tsx:28-43`).
- Consolidate switches: replace private switches in
  `preferences-panel.tsx:437-480`, `notification-sound-toggle.tsx:94-115`,
  `appearance-picker.tsx:714-730` with `ui/switch.tsx`; add a small shared
  checkbox/radio row primitive and adopt it in composer/export/appearance/
  poll-composer/connections/rules/storage-mode.
- Adopt `.yord-*` helpers in components (currently zero TSX usages).

**Workspace shell**
- Remove duplicate nav destinations from `MobileBar` (`status-spine.tsx:304-352`)
  or from `ShellDock` (`shell-dock.tsx:75-125`); align `ShellDock` to
  `.yord-dock`/`.mobile-dock` and shared icons; restyle desktop `StatusSpine`
  labels to ≥11 px and 44 px targets (`status-spine.tsx:195-270`).
- Make `ShellDock` + `StatusSpine` active-state/radius/token behavior
  consistent with mobile dock; verify mobile chat route hides dock (already
  `workspace.tsx:2749`).
- Replace error/not-found editorial screens with mobile-style empty/boot
  compositions and i18n (`app/error.tsx:8-32`, `app/not-found.tsx:6-23`).

**Chat list**
- Rebuild header/search/filters per mobile: 22 px title row + 44 px icon
  actions; 48 px search pill; scrollable `yord-chip` filters; move account
  filter to its own row or wrap; remove stacked dashed boxes
  (`chat-list.tsx:190-336`).
- Restyle rows to `yord-row`/row-height tokens with pill unread badge, 38-40
  avatar, proper list surface (`chat-list.tsx:438-510`); adopt mobile header
  hierarchy and avoid SourceBadge+account over-noise; check
  `DriveBackupCard` placement vs bottom dock (`chat-list.tsx:591`).

**Conversation / message / composer / thread**
- Fix thread bubbles: wrap thread `MessageItem` rows in the `msg-group`/
  `yord-bubble` container or port bubble CSS to thread rows
  (`thread-panel.tsx:166-204` + `globals.css:1525-1720`).
- Port bubble meta placement/variant (time/ticks inside last bubble, sender
  only in groups) and move `conversation.tsx:693-715` to `.yord-bubble*`
  classes with token geometry; keep ppipac editorial only for ppipac mode.
- Replace editorial composer with mobile pill composer: single rounded field
  + 44 px send/mic action, attachment menu/sheet, no permanent footer toolbar
  (`composer.tsx:621-995`); keep safe-area bottom.
- Raise footer/link touch targets and use `IconButton`/44 px in message actions
  (`message-item.tsx:541,566,589,602,618`); sheet-ify reaction picker popup
  (`reaction-picker.tsx:100-118`).
- Make mobile ThreadPanel and DetailsDrawer sheets/full-screen panes with
  44 px close and safe-area padding; remove dense 11 px body copy
  (`thread-panel.tsx:110-204`, `details-drawer.tsx:246-635`).

### P1 — visible inconsistency across routes

**Chat list / overlays**
- Align `NewChatDialog` internals to `yord-input`, plain section labels,
  token avatar fallback (`new-chat-dialog.tsx:57-68,322,361,402,431,453,501,
  534,577`).
- Rebuild `CommandPalette` on shared `Modal`/sheet + token overlay + 44 px
  chips (`command-palette.tsx:107,343-531`).
- Align `ScheduledPanel` tabs/rows (`scheduled-panel.tsx:212-365`) and
  `ScheduleMenu` mobile placement/input sizing (`schedule-menu.tsx:80-135`).

**Media / poll / details**
- Make `MediaView` and `PollCard` bubble-aware, token-radius/touch-sized
  (`media-view.tsx:50-68,420-505`, `poll-card.tsx:179-345`); port mobile poll
  card surface treatment (design parity companion covers feature details).
- Standardize `PollComposer`, `AvatarViewer`, drive dialogs on `Modal` +
  shared inputs/radios (`poll-composer.tsx:113-283`, `avatar-viewer.tsx:98-138`).
- Convert `DetailsDrawer` sections/rows to `yord-row`/`yord-panel` with 13-15
  px copy and 44 px controls (`details-drawer.tsx:262-635`).

**Settings panels**
- Restructure `/app/settings` toward mobile settings index: header/back,
  search, grouped `yord-row-list` index or section routes, consistent
  `yord-section` headings (`settings/page.tsx:48-285`); align legacy heading
  sizes.
- Preferences: plain label legends, `yord-row-list`, shared switches/inputs,
  56 px rows (`preferences-panel.tsx:239-550`).
- Flatten/standardize backup/offload/restore cards to `.yord-card` or flat
  sections; remove nested card stacks (`drive-backup-settings.tsx:643-1199`,
  `drive-offload-section.tsx:68-95`, `drive-restore-section.tsx:102`,
  `server-backup-actions.tsx:277`).
- Connections/WhatsApp panels: rows, chips, QR framing, shared buttons
  (`connections-panel.tsx:153,418-503,930-953`,
  `whatsapp-panel.tsx:170-190,255-290`); remove dead `compact` branch.
- Small controls cleanup: language select 44 px (`language-switcher.tsx:30`),
  checkboxes (`export-backup.tsx:85-100`), translation feedback inputs
  (`translation-feedback.tsx:95-137`), notice blocks → `yord-notice`.

**Auth / legal**
- Rebuild `AuthShell` as mobile single-column letterhead (34 wordmark, 21
  display statement, Rule, form, aside, footer with language + server URL)
  (`auth-shell.tsx:19-57`); update `storage-mode-fieldset.tsx:27-85` to
  row/selectable tokens; replace editorial side-border error/note blocks with
  `yord-notice` in login/register/unlock/setup; fix register duplicate hints
  and `Field` wiring (`register/page.tsx:142-195`, `setup/page.tsx:183-383`,
  `login/page.tsx:75`, `unlock/page.tsx:104`).
- Legal pages: token typography/header/back affordances/notices
  (`app/legal/layout.tsx:16-52`, `page.tsx:8-45`, `[slug]/page.tsx:44-72`,
  `components/legal/markdown.tsx:44,88-160`).

**Rules / Saved / Sources**
- Shared page header/back pattern matching mobile `Screen` header; localize
  hardcoded English; replace `font-serif` empty titles; convert rules builder
  selects/inputs to shared `inputClass`/`yord-input` and flat section/rows
  (`rules/page.tsx:462-480,520-535,658-970`, `saved/page.tsx:107-207`,
  `sources/page.tsx:28-45`).

### P2 — polish and cleanup

- Remove dead editorial CSS (`.workspace-grid`, `.dialog-panel`), retire
  legacy type scale aliases once components migrate, add token-backed
  `rounded-*` uses instead of arbitrary radii.
- Update `apps/web/DESIGN-NOTES.md` / docs references to reflect YORD default
  and the mobile language (or explicitly scope old desk to `ppipac` mode).
- Replace inline `ChatsIcon` in `shell-dock.tsx:18-39` with shared icon; audit
  remaining `font-serif`, `uppercase tracking`, `text-[10px]`, arbitrary
  `rounded-[...]`, and `#hex` occurrences.
- Review `LoadingScreen`/`FullPaneState` off-ladder `rounded-[20px]`
  (`loading-screen.tsx:44`), keep reduced-motion/ping behavior consistent with
  mobile boot screen.
- Run a visual pass at 320/360/768/1024/1280/1440 in YORD dark/light, ppipac,
  whatsapp, beeper, instagram, and a custom palette; verify focus rings,
  overflow, safe areas, and bottom-dock/composer interaction.

---

## 5. Verification for implementation batches

1. `cd apps/web && npm run typecheck && npm run test && npm run build`.
2. `lib/appearance.test.ts` must stay green (exact CSS mode blocks/tokens and
   boot script invariants).
3. Spot-check every touched route at 360 px width (single-pane chat, chat list,
   settings, rules, saved, sources, auth, legal, error/not-found) with a
   keyboard (Tab/Shift+Tab/Escape) and with reduced motion.
4. Confirm no new dependencies and no secrets committed; update
   `TODO.md`/`DONE.md`/`docs/CLIENT-PARITY.md` in the same feature batch.
