# Web accessibility & responsive audit (YORD restyle)

> **Resolution note (2026-12-31, historical snapshot):** this audit is kept as
> the `d7e55fc9` snapshot. Later YORD commits (`4cec3019`, `3c491bd3`,
> `6576904f`, `75680b0c`, `f0c87aac`, `a444a50f`, `2fdda53c`, `64c0375b`,
> `bf38d311`) fixed several findings (Field aria wiring, Modal/Details inert,
> composer mention keyboard handling, QR countdown `aria-live="off"` on some
> surfaces, dock/routes, on-scrim contrast, bubble/touch/i18n). Residual issues
> still open: touch targets <44 px in places, custom radiogroup roving/arrow
> keys, `role="tab"` misuse/unmounted panels, toast overlay/dismiss, some
> `aria-live` countdowns, skeleton/type-token polish, raw exception copy, and no
> runtime 320/360/390 browser pass (Chromium missing). Current parity backlog
> lives in `docs/CLIENT-PARITY.md` §3 and `TODO.md`.

Date: 2026-12-30 · branch `beta` · snapshot: working tree at HEAD `d7e55fc9`
plus in-flight uncommitted restyle work (`details-*`, `media-lightbox`,
`avatar-viewer`, `chat-list`, `status-spine`, etc.). Parallel agents are
actively editing `apps/web/**`; line numbers can shift and some findings below
may already be fixed by the next restyle commit. **Status** marks residual
issues versus ones likely resolved by in-flight work.

Method: static review of every route/component under `apps/web/app` and
`components`, token contrast computed from `globals.css` YORD light/dark
values, and 320/360/390px layout math. No runtime browser pass was available in
this read-only audit slot.

## Top findings

| # | Sev | Finding | Evidence | Owner | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | P1 | **Thread and Details drawers are not modal/focus-managed on `<xl`.** They are fixed `aside`s with no `role="dialog"`/`aria-modal`, no focus move/trap, and the `aria-hidden` backdrop is a clickable `div`. Opening a thread unmounts the message menu, dropping focus to `<body>`; Tab reaches obscured chat content. Details `aria-controls="conversation-details"` references an unmounted node when closed. | `components/thread-panel.tsx:107-130`; `components/details-drawer.tsx:111-128,243-257`; `components/workspace.tsx:2690-2700`; `components/conversation.tsx:443-452` | conversation / details / workspace | Residual; details is being rebuilt (`details-member-sheet.tsx` correctly uses `Modal` — carry that over to the drawer) |
| 2 | P1 | **`Field` hints/errors are never wired to their controls.** `Field` renders `${htmlFor}-hint` / `${htmlFor}-error` ids and `role="alert"`, but does not inject `aria-describedby` or `aria-invalid` on children. Login has `id="login-error"` unused; register/rules/connections errors are visually adjacent but unassociated. `Field` also hardcodes English “optional”. | `components/ui/field.tsx:3-44`; `app/login/page.tsx:82-105,125`; `app/register/page.tsx:131-195`; `app/app/rules/page.tsx:714`; `components/connections-panel.tsx:1224-1377` (only `aria-invalid`) | UI primitives + all forms | Residual; fix once in `Field` (clone child or context) then clean up call sites |
| 3 | P1 | **QR countdowns update inside `aria-live="polite"` every second.** Screen readers will re-announce the full pairing sentence each tick. Put the live region on code-expired/status changes only; leave the countdown `aria-live="off"`. | `components/whatsapp-panel.tsx:270-273`; `components/connections-panel.tsx:941-944` | sources / connections | Residual |
| 4 | P1 | **Composer mention listbox is keyboard-inaccessible.** `handleKeyDown` only handles Enter-to-send; the listbox shows `role="option"` buttons with `aria-selected={false}` always, no active index, no ArrowUp/ArrowDown/Tab/Escape handling or `aria-activedescendant`. Keyboard users typing `@` cannot select a suggestion and Enter sends the raw text. | `components/composer.tsx:641-646,1000-1041` | composer | Residual; layout restyle landed in `f5af0843` |
| 5 | P1 | **Residual touch targets below 44 px on mobile.** Pinned-message nav/unpin `h-8 w-8`; conversation search Close `min-h-9`; drawer close buttons `h-10 w-10`; reaction menu emoji `h-8 w-8` (quick buttons have `max-md:h-11`, popup items do not); message pin-duration rows `max-md:min-h-10` (40 px); appearance picker controls `min-h-7`/`min-h-8`, 30 px color input and 32 px segmented radios; document Download `min-h-9`; voice seek track `h-8`; outbox “Send now” text button. The global coarse-pointer rule only raises `input`/`select`, not buttons/links. | `components/conversation.tsx:478-531,570-579`; `components/details-drawer.tsx:250-257`; `components/thread-panel.tsx:123-130`; `components/reaction-picker.tsx:103-113`; `components/message-item.tsx:710-716`; `components/appearance-picker.tsx:319-335,430-455,472-497,515-529,681-695`; `components/media-view.tsx:434-441,640-651`; `components/control-room.tsx:180-186`; `app/globals.css:1499-1511` | conversation / appearance / media / shell | Residual; some restyled surfaces (chat-list chips, command palette, composer tray, Modal close) already meet 44 px — don’t regress them |
| 6 | P1 | **Control-boundary contrast and light-mode placeholder contrast fail.** Measured YORD pairs: dark `edge` on `raised` **1.65:1**, dark `rule` on `paper` **1.30:1**, light `edge` on `raised` **1.49:1**, light `rule` on `paper` **1.19:1** (WCAG 1.4.11 requires 3:1 for input/control boundaries). `placeholder:text-moss/80` / `text-moss/80` in light = **3.44:1** on paper, **3.64:1** on raised (below 4.5:1); focus ring `signal` passes (4.76–4.96:1), body `moss` passes (5.13–8.37:1). | `app/globals.css:281-397`; `components/ui/field.tsx:4`; `components/conversation.tsx:563`; `components/message-item.tsx:159` | foundation (tokens) + call sites | Residual; use full `moss` for placeholders now, coordinate token strengthening in foundation-owned CSS |
| 7 | P2 | **Custom radiogroups lack arrow-key roving/tabindex.** `<button role="radio">` groups leave every option in the tab order and define no Arrow/Home/End handling (preferences, appearance scheme/mode/avatar, notification level, language sheet, connection mode). Use a shared RadioGroup primitive with roving `tabIndex`, or native `<input type="radio">`. | `components/appearance-picker.tsx:507-529,550-590,673-696`; `components/preferences-panel.tsx:432-459`; `components/notification-level-picker.tsx:47-77`; `components/language-switcher.tsx:127-178` | UI primitives / appearance / settings | Residual |
| 8 | P2 | **Command palette residual issues.** The new focus trap/backdrop/mobile sheet is good, but: Ctrl/Cmd+K still fires while a z-60 `Modal` is open (palette is z-50 and its setup timer steals focus behind the modal); `role="option"` on `<li>` wraps an interactive `<button tabIndex={-1}>` (invalid listbox/option content); no live result-count announcement; hover `onMouseEnter` overwrites keyboard active index. | `components/command-palette.tsx:324-329,668-690,800-809` (fixed trap at 335-352, mobile chips in `chipClass`) | command palette | Partially fixed (`a9df4abf`); residual items above |
| 9 | P2 | **`Modal` inert scope is `.app-shell`-only; footerless sheets miss bottom safe area.** Modals opened outside `ControlRoom` (login/register LanguageSwitcher, TranslationFeedback, unlock ConfirmDialog) get no background inert. Mobile sheet bottom padding only exists when `footer` is rendered; tall footerless sheets (StatusSheet, PollVotesSheet, LanguageSwitcher) can sit under the home indicator. | `components/ui/dialog.tsx:35-53,145,176-180` | UI primitives | Residual; reuse `lib/inert.ts` or inert all body siblings, and add bottom safe padding to the panel |
| 10 | P2 | **Focus visibility and transient-menu keyboard gaps.** Conversation search input has `focus-visible:outline-none` with no parent ring/border change (caret only). Message actions/reaction menus only handle Escape: no Arrow navigation, no initial focus/return to trigger after actions, main menu has no label. Desktop `ScheduleMenu` has `role="dialog"` but no focus trap/move; hardcoded `id="schedule-custom"` can collide across messages; error not `aria-describedby`. | `components/conversation.tsx:556-564`; `components/message-item.tsx:136-150,614-800`; `components/reaction-picker.tsx:50-63,96-116`; `components/schedule-menu.tsx:132-166,186-191` | conversation / message / composer | Residual |
| 11 | P2 | **Mobile navigation/overflow checks.** `ShellDock` is mounted only in `Workspace` when `!chatId`; `/app/saved`, `/app/rules`, `/app/sources`, `/app/settings` have no persistent mobile dock (only logo + status). Conversation search row uses `w-full` input without `min-w-0 flex-1` beside non-wrapping count/Close at 320 px. Restyled `MobileBar` and chat-list filter rows are now compact/scrollable — keep them that way. | `components/workspace.tsx:2749`; `components/shell-dock.tsx:89`; `components/control-room.tsx:140-143`; `components/conversation.tsx:554-579` | shell / ControlRoom / conversation | Residual + design decision |
| 12 | P3 | **Static/legal and toast polish.** Markdown tables lack `<caption>`/`scope="col"`; external links open `target="_blank"` with no accessible “opens in new tab” cue (`legal-links` Source too). Toast auto-dismisses after 6/10 s without pause on hover/focus, so its action button can disappear; timer effect depends on a fresh `onDismiss` closure. | `components/legal/markdown.tsx:62-70,162-190`; `components/legal/legal-links.tsx:21-28`; `components/ui/toast.tsx:94-99,126-136` | legal / UI primitives | Residual |

## Verified clear (don’t regress)

- Skip link + `#main` present on app shell (`control-room.tsx:196`), auth
  (`auth-shell.tsx:26`), unlock, legal, error/not-found and loading screens;
  `html[lang]` is kept in sync by `lib/i18n/provider.tsx:50-62`.
- Global focus ring (`globals.css:706-709`) and reduced-motion override
  (`globals.css:1488-1496`); spinners use `motion-safe:animate-spin`, and
  loading-screen ping is neutralised by the global rule.
- `Modal` focus trap/Escape/scroll-lock/focus restore (`ui/dialog.tsx:74-127`),
  command-palette trap + body scroll lock (`command-palette.tsx:335-380`),
  media lightbox/avatar-viewer dialog traps and safe areas.
- Icon-only controls have accessible names (audit found no unlabeled
  icon-only `button`/`Link`); avatar images default `alt=""` (decorative) and
  standalone viewer/media images carry labels; Markdown/code/table wrappers
  scroll horizontally instead of overflowing.
- Composer/dock/auth/landing/media lightbox use safe-area padding; ShellDock
  and header/menu controls are 44 px; restyled chat-list/command-palette chips
  add pseudo-element hit areas to reach 44 px.

## Remediation checklist by owner

**Foundation / globals (foundation agent only)**
- [ ] Raise control-boundary contrast to >=3:1 in YORD light/dark (e.g. adjust
      `--color-edge`/form-border token or add an ink-mix input border), without
      breaking `lib/appearance.test.ts` pinned token blocks; document any
      intended hairline exception.
- [ ] Consider a `.yord-touch`/coarse-pointer minimum hit-area utility for
      icon buttons and compact chips; do not blanket-size inline links.

**UI primitives (`components/ui/*`)**
- [ ] `Field`: auto-wire `aria-describedby` (`-hint -error`), `aria-invalid`,
      and localise the `optional` label.
- [ ] `Modal`: inert all background siblings safely (reuse `inertSiblings`),
      add bottom safe-area padding for footerless mobile sheets.
- [ ] Add a `RadioGroup` primitive (roving tabIndex + Arrow/Home/End) and
      migrate custom `role="radio"` groups.
- [ ] `Toast`: pause timer on hover/focus/hold, stabilise `onDismiss` effect,
      keep action reachable for keyboard/AT.
- [ ] Replace `placeholder:text-moss/80` in `inputClass` with full `moss`.

**Shell / ControlRoom**
- [ ] Decide persistent mobile dock on secondary routes (or document the
      StatusSheet path); verify 320 px header/search overflow.
- [ ] Give outbox banner actions 44 px target height and focus-visible styling.

**Conversation / messages / composer / details**
- [ ] Mobile `<xl` Thread/Details: `role="dialog"` + `aria-modal` or sheet
      pattern, focus move/trap/restore, inert background, make backdrop a
      button or remove from focus order; make Details `aria-controls` valid.
- [ ] Conversation search: visible focus ring, `min-w-0 flex-1` input,
      wrap/truncate count + Close at 320 px; pinned buttons and Close 44 px.
- [ ] Message/reaction menus: aria-label main menu, Arrow/Home/End + Escape,
      restore focus to trigger; pin-duration rows 44 px.
- [ ] Composer mentions: active index, ArrowUp/Down/Enter/Tab/Escape,
      `aria-selected`/`aria-activedescendant` (or combobox pattern); don’t
      send raw `@` on Enter when suggestions are open.
- [ ] `ScheduleMenu`: `useId()` for custom input, associate error, move/trap
      focus in desktop popover.

**Appearance / preferences / settings / connections**
- [ ] Appearance picker: 44 px controls (custom toggle, save/cancel, scheme/
      avatar segments, color input hit area); arrow-key radio semantics.
- [ ] Fix Field error/hint wiring in login/register/rules/connections/secret/
      instance forms; check `aria-invalid` on all fields with errors.
- [ ] QR countdown live-region fix (WhatsApp + Discord/Snapchat panels).

**Legal / static**
- [ ] Add table `scope="col"` + visually-hidden caption; add “(opens in new
      tab)” sr-only cue to external links (and explicit `rel="noopener"`).

## Suggested verification before claiming a11y-complete

1. Keyboard-only pass: skip link → palette (⌘/Ctrl+K) → message menu → thread →
   details → each modal/sheet; Escape closes topmost only and restores focus.
2. 320/360/390 px screenshots with horizontal-overflow check
   (`document.documentElement.scrollWidth <= innerWidth`) on chat, search,
   composer, details, settings, appearance, legal tables and dialogs.
3. Contrast spot-check against YORD dark/light for input borders, placeholders,
   hints/errors, signal badges and focus rings.
4. Screen-reader spot-check: QR countdown silence, mention announcement,
   unread badges, live result counts, toasts with actions, `html[lang]` after
   switching languages.
5. Reduced-motion + 200% zoom/reflow pass; rerun `apps/web` vitest and
   `next build` after fixes.
