<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Client parity — mobile + desktop + web (mandatory)

The user's rule: **whenever a change, feature, fix or design change is
requested for mobile, it MUST be checked and implemented on web AND desktop in
the same batch.** Web is not a "where sensible" afterthought. Only a platform
that genuinely cannot support the change may be skipped, and a skip needs a
recorded gap + reason in `TODO.md` and `docs/CLIENT-PARITY.md` plus explicit
user OK.

When you change the web app for a mobile-originated request:

- **Functional parity:** mirror the mobile/desktop behaviour, API edge cases,
  states, capability gating and error copy.
- **Design-language parity:** keep the web surface consistent with the
  mobile/desktop intent — hierarchy, spacing, states, icons, copy — translated
  into the web design system (`DESIGN-NOTES.md`; web redesign in progress).
  Check the mobile and desktop implementation/screens before calling it done;
  do not leave a stale or untouched screen.
- **Tests:** add/update web tests and run the web suite + `next build`.
- **Docs:** update `TODO.md`, `DONE.md` and `docs/CLIENT-PARITY.md` in the same
  batch; never mark a mobile-originated batch done while web/desktop gaps are
  unrecorded.
- **Build/release:** web build/deploy for changed web code, alongside mobile
  OTA/APK and desktop version/tag as applicable.
