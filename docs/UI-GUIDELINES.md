# ppipac UI guidelines — quiet, icon-first states

Status: 2027-01-01. Applies to **mobile, desktop and web** in the same batch
(client parity rule). Read with `docs/DESIGN-LANGUAGE.md` (palette, logo
system, motion, accessibility) and `docs/CLIENT-PARITY.md`.

## Core rule: icon/logo first, text last

Whenever one icon, logo or illustration already communicates the state, **do
not add explanation text**. Text is the last resort, not the default.

Hierarchy, strongest to weakest:

1. **Logo / brand mark** — loading, splash, boot, empty first run.
2. **Icon** — state, action result, empty list, offline, queued, synced.
3. **Short noun or short action** — `Retry`, `Offline`, `No messages`,
   `Open settings` (one to three words).
4. **One short sentence** — only when the user must understand a complex
   failure or decision (irreversible delete, vault lock/decrypt failure,
   external-service limit). Never a paragraph.

Use design tokens/palette and the existing icon set; restrained motion with
`prefers-reduced-motion` respected (see `docs/DESIGN-LANGUAGE.md`).

## Loading and splash screens

A loading screen is a **brand mark plus a subtle activity cue** — not a status
report.

- Show the ppipac mark/wordmark (or the Šolta.tech logo where that is the
  brand in context), centered, with one restrained indeterminate cue
  (subtle spinner, port half-fill, progress rule) or none when the wait is
  imperceptible.
- **No** multi-line copy, status paragraphs, version/build strings, "Please
  wait", "Connecting to server…", "Fetching conversations…", jokes or poetry.
- A tiny short label is allowed only if genuinely needed; otherwise put the
  state in an accessible label/live region (`role="status"`,
  `aria-label="Loading"` / localized equivalent) that may be visually hidden.
- Never a wall of text; if a long wait needs explanation, show the brand mark
  and let the recovery state (icon + one action) carry the message.

Do: `[ppipac mark]  ·  subtle indicator` + visually hidden `Loading`.
Don't: logo, headline, three-line welcome/status paragraph, progress essay.

Implemented on all three clients (2027-01-01 final batch): mobile `9b67623d`
(BootScreen/layout/update/restore, PpipacMark, hidden a11y label, reduce
motion), web `2ed37f58` (`LoadingScreen` + `app/loading.tsx`, logo only, hidden
load copy, a11y), desktop `170ee058` (`Screen::Loading` vector spectacles mark
in `app/loading.rs`, title ppipac, theme-aware accent/ink, 1.4 s breathing,
reduce motion). See `docs/CLIENT-PARITY.md` for the batch matrix.

## Empty, error, offline, permission, queued, sync

- **Empty state:** one clear icon + a short label, optionally one short action
  (`Add source`, `Start chat`). Not a paragraph explaining the feature.
- **Error:** error icon/port cross + what failed in a few words + one action
  (`Retry`). No raw exceptions, stacktraces, HTTP statuses, internal paths or
  technical URLs — log those, never show them. If detail is needed, one short
  localized sentence.
- **Offline:** one-line minimal banner or icon (`Offline`), not a paragraph.
  Reuse the same string as the sending state where possible.
- **Permission:** icon + short ask + one action (`Open settings`).
- **Queued / outbox:** a clock icon on the bubble (accessible label
  `Queued`) is enough; do not repeat "Queued — will send when online" under
  every bubble. Reserve text for a real failure + `Retry`.
- **Sync / connecting:** the source port shape or a small spinner; no
  repeated "Syncing…"/"Waiting for…" sentences beside it.
- **Typing:** three dots in a bubble, not a header sentence "Alice is
  typing…" (the live label can still announce it for screen readers).
- **Success:** icon/tick or a one-word toast (`Copied`, `Saved`, `Shared`);
  no confirmation paragraph.
- **Copy:** concise, calm, localized Czech/English (and all 19 locales where
  keys exist); same short wording across surfaces. Delete duplicate status
  strings when the icon already says it.

## Accessibility

Accessibility does not require visible prose: keep `aria-label`, `role="status"`,
polite live regions and visually hidden text for icon-only states. Announce a
state change once, never colour alone, and keep targets/keyboard/focus rules
from `docs/DESIGN-LANGUAGE.md`.

## Review checklist

Ask for every new or changed state:

- [ ] Can this be a single icon or logo instead of text?
- [ ] Is the text redundant with the icon/logo? If yes, remove it.
- [ ] Is any remaining copy a few words, not a sentence or paragraph?
- [ ] Does the loading screen show only the brand mark + indicator (no copy
      wall)?
- [ ] Would a new user understand that something is happening / what to do
      without reading a paragraph?
- [ ] Is there an accessible label/live region for icon-only states, and does
      reduced-motion still work?
