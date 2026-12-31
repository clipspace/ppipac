# Halo — design notes (standalone showcase)

Halo is a standalone greenfield showcase: an invented brand, invented demo
content, and a fresh interface. It is not tied to the host repository's app,
code, API, or design docs.

## 1. Design research (skill: `design-research`)

The direction is "clean social" — the calm, immediate feel of modern messaging
and photo-sharing apps (Beeper / WhatsApp / Instagram as *feel* references, not
assets). Three named references drive decisions; two sit outside web design.

| Reference | What it gives us |
| --- | --- |
| Braun ET66 calculator (Dieter Rams, 1987) | Few colours; one accent reserved for the primary action; every mark has a function. |
| Massimo Vignelli, *NYCTA Graphics Standards Manual* (1972) | One strong accent + neutral ground; clear wayfinding; typography does the organising before decoration does. |
| Instagram app shell (2021–2024 UI pattern, screen reference only) | Edge-to-edge media, minimal chrome, bottom tab bar, double-tap heart as a single memorable motion moment. |

Transfer decisions (reference → interface → what would break):
- **One accent (Braun / Vignelli) →** cobalt `#2F5BFF` only for active tab,
  unread, primary action, focus, own message bubble. **Breaks if** the accent
  starts decorating headings, badges, and cards at once.
- **Wayfinding by position (NYCTA) →** three stable destinations with a fixed
  bottom bar on mobile and an icon rail on desktop; back is always top-left.
  **Breaks if** tabs move or a fourth destination is squeezed in.
- **One motion moment (Instagram) →** the double-tap heart burst; everything
  else is 140–300 ms response animation. **Breaks if** every list row animates in.
- **Physical controls (Braun) →** hover/active states change at least two
  properties (colour + shape/scale); switches and segmented controls look
  pressable. **Breaks if** affordances rely on hover alone.

**Difference test:** the subject is "a personal social inbox + photo feed".
Swap it for a payroll dashboard and the bottom tab bar, story rings, bubble
thread, and double-tap heart are wrong. Good.

**Named risk:** *the interface will look cheap if there are more than two
accents or if the type scale drifts past four sizes.* Design against that:
cobalt + heart red are the only accents, and the scale is 12 / 13 / 15 / 22 / 28.

## 2. Tokens (skill: `frontend-design`)

Light is primary; dark mirrors roles under `prefers-color-scheme` or explicit
choice. Full values live in `web/css/tokens.css` and `mobile-kotlin/.../Theme.kt`.

| Token | Light | Dark | Job |
| --- | --- | --- | --- |
| ground | `#F1F3F6` | `#0D1015` | app canvas |
| surface | `#FFFFFF` | `#151A22` | panes, cards, incoming bubbles |
| ink | `#0F172A` | `#E9EDF4` | primary text |
| ink-3 | `#5F6B7D` | `#94A0B2` | metadata, timestamps (≥ 4.5:1) |
| line | `#E2E6EC` | `#262E3A` | hairline dividers |
| accent | `#2F5BFF` | `#7F97FF` | active tab, unread, send, own bubble |
| heart | `#E0245E` | `#FF5C85` | likes and reactions only |
| online | `#12A56A` | `#34C98A` | presence dot only |

- **Type:** platform-native sans stack (`ui-sans-serif` / SF Pro / Segoe UI
  Variable / Inter / Roboto), weights 500–750, tight tracking on titles,
  tabular numerals for times. No webfont download, so it feels native offline.
- **Shape:** pill controls; 20 px bubbles with a 7 px tail corner; 18 px rows;
  24 px desktop cards. One elevation token, used only on floating elements
  (toast, reaction chip, active segmented thumb).
- **Layout:** mobile = one pane + 62 px translucent bottom tab bar with safe
  areas; desktop ≥ 960 px = 72 px rail + 348 px conversation list + flexible
  main pane; feed/profile centre in a 600 px column. Breakpoints checked at
  360 / 768 / 960 / 1440 px.

## 3. Motion + gestures

One orchestrated moment (double-tap heart burst), everything else answers a
gesture. Motion never runs on its own after load.

| Interaction | Web (Pointer Events / WAAPI / CSS) | Kotlin (Compose) |
| --- | --- | --- |
| Open chat | Thread slides in from right 24 px + fade, 320 ms `cubic-bezier(0.2, 0.8, 0.2, 1)` | `AnimatedContent` with `slideInHorizontally` + fade |
| Swipe to reply | Horizontal drag on a bubble translates up to 96 px with resistance; release past 56 px arms reply, springs back to 0 (`cubic-bezier(0.34, 1.4, 0.64, 1)`) | `detectHorizontalDragGestures` + `Animatable` spring, `dampingRatio = 0.58` |
| Double-tap like / react | Heart burst scales in with spring and fades out in ~600 ms; reaction chip pops | `spring(dampingRatio = 0.5)` scale-in, 160 ms fade-out; haptic `LongPress` |
| Send message | New bubble rises 12 px and scales 0.96 → 1 with spring; typing dots, then simulated reply | Same entrance in Compose; typing row; simulated reply after delay |
| Feed pinch zoom | Two-pointer pinch scales post media 1×–2.5×; springs back under 1.05× | Planned for the feed pass (documented in `mobile-kotlin/README.md`) |
| Tab switch | Slide/fade view entrance; tab icon bumps with spring; badge pulse | `AnimatedContent` cross-fade; `NavigationBarItem` |
| Haptics | `navigator.vibrate(8)` on react/swipe/tab (guarded and toggleable in Profile) | `LocalHapticFeedback.performHapticFeedback` |
| Reduced motion | `@media (prefers-reduced-motion: reduce)` disables all animation/transition/scroll-behavior | `rememberReducedMotion()` reads `ANIMATOR_DURATION_SCALE`; springs/tweens become no-ops |

Rules: animations 140–320 ms; transform/opacity only (no layout thrash); never
gate content behind hover; tap targets ≥ 44 px; touch-action pan-y on bubbles
so vertical scrolling still wins; drag locks to the dominant axis.

## 4. Design critique checklist (skill: `design-critique`)

Hard fails to re-check each round:
- body text ≥ 4.5:1; large text ≥ 3:1; interactive borders/icons ≥ 3:1
- no horizontal scroll at 360 px; no hover-only content
- focus ring visible on every interactive element (never `outline: none`)
- every animation and transition disabled under reduced motion
- no UI text below 12 px (11 px only for tab labels/badges inside controls; raise to 12 px if flagged)
- hover changes more than one property
- one dominant element per screen; accent on fewer than five elements at rest

Review cadence: measure at 360 / 768 / 1440 px, fix top three findings, delete
one thing per round. Stop when two consecutive rounds surface no hard fail.

## 5. Skills log

- **Used:** `.opencode/skills/design-research/SKILL.md`,
  `.opencode/skills/frontend-design/SKILL.md`,
  `.opencode/skills/design-critique/SKILL.md`,
  `.opencode/skills/ui-ux-pro-max/SKILL.md` (ran
  `scripts/search.py "social messaging app chat feed mobile clean modern"
  --design-system -p "Halo"` read-only for colour/type/anti-pattern input;
  the accent/typography were then chosen from the references above, and the
  generated "App Store landing" pattern was rejected as not fitting an app UI).
- **Checked, nothing installed:** `find-skills` exists as a harness skill;
  no additional skills were installed. No OS packages were installed.
- **Not used:** `security-audit` (not a security review).

## 6. Backend contract — standalone Rust service (plan)

The standalone Rust service in `backend-rust/` (separate builder) is the only
planned backend. Suggested mock contract for the showcase:

```
GET  /api/chats                    -> Chat[]
GET  /api/chats/:id/messages       -> Message[]
POST /api/chats/:id/messages       -> Message            { text, replyToId? }
POST /api/messages/:id/reactions   -> Reaction           { emoji }
GET  /api/feed                     -> Post[]
POST /api/posts/:id/like           -> { liked, likes }
POST /api/posts/:id/comments       -> Comment            { text }
GET  /api/me                       -> Profile
GET  /api/media/:id                -> mock image/svg bytes
WS   /ws                           -> events:
       message.created, message.reaction, typing.start, typing.stop,
       presence.changed, post.liked, post.comment.created
```

- Seed with the same invented demo data as `MockData.kt` / `web/js/data.js`.
- Typing: server echoes `typing.start` / `typing.stop`; the showcase may also
  simulate a reply client-side until the API is wired.
- Media: served as generated SVG/placeholder bytes under `/api/media/:id` so
  there are no third-party assets or hotlinks.
- Auth: mock bearer token for the showcase; real accounts are out of scope.
- Clients keep an offline/mock mode (`MockHaloApi`, or a `?mock=1` flag on web)
  so design reviews work without the service running.

## 7. Status

- [x] Worktree + side branch `beta-design` (never merged into `beta`/`main`)
- [x] Web HTML/CSS/JS clickable showcase (owned and iterated by the web builder)
- [x] Kotlin Compose scaffold that compiles to a debug APK
- [x] Design research, tokens, motion rules, skill log
- [ ] Rust backend endpoints (separate builder)
- [ ] Wire web + Kotlin clients to the Rust service
- [ ] Desktop shell (HTML wrapper → native Rust later)
