# Open-source attribution and licence files

Orbit's catalog has **no third-party runtime and no build step**. This folder keeps the
licence text of every open-source project we vendored code from or adapted UI patterns from,
so the catalog stays honest and usable offline.

| Project | Licence | How Orbit uses it |
| --- | --- | --- |
| Lucide Icons 0.468.0 (`lucide-ISC-LICENSE.txt`) | ISC | **Vendored code.** Icon path geometry in `web/components/_kit.js` (`PATHS`). Orbit renders them at 1.75 stroke on a 24 grid. |
| Shoelace / Web Awesome (`shoelace-LICENSE.txt`) | MIT | Pattern reference only (no code copied): form control states, switch/checkbox/range anatomy, tooltip on focus. |
| Radix Primitives (`radix-primitives-LICENSE.txt`) | MIT | Pattern reference only: dialog focus return + Escape, tabs roving tabindex/arrow keys, switch/radio semantics, scroll containers. |
| shadcn/ui (`shadcn-ui-LICENSE.txt`) | MIT | Pattern reference only: skeleton/avatar/badge/card anatomy, empty-state composition. |
| Vaul (`vaul-LICENSE.txt`) | MIT | Pattern reference only: bottom-sheet drag handle and 45%/92% detents. |
| Sonner (`sonner-LICENSE.txt`) | MIT | Pattern reference only: inverted snackbar surface, action slot, enter/exit motion. |

Every component module in `web/components/*.js` also carries its own `source`, `compose` and
`alternative` fields, rendered in the catalog under "Docs, attributes and porting notes" and
collected in `web/catalog-sources.md`.

No GPL/AGPL code is used. All Orbit CSS (`.orbit-c-*`), copy, sticker drawings, map art and
component scripts are original work for this showcase unless a module comment says otherwise.
