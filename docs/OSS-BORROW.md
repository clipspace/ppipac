# OSS borrowing policy and shortlist

Status: research, December 2026. Working document — act on §3, read §1 before adding
any dependency. Nothing here is committed to a manifest.

**Update 2026-12-24:** pure Material Design 3 baseline is now adopted across
all clients (`docs/M3-DESIGN.md`); the earlier "do not copy Material's palette
or type scale" rule is withdrawn (see §4). Provenance/licence policy below
still applies to any new borrowing or dependency.

#Co-created by ai DeepSeek V4.1 Flash 1017

## 0. The verdict in three lines

1. The quality Jachym is reacting to is not a component, it is a **spec**: spring
   constants, state-layer opacities, tonal ramps, wave geometry. That is portable,
   cheap and licence-clean. Porting it is the plan.
2. Almost all of the "beautiful Material 3 Expressive" open source is **Kotlin /
   Jetpack Compose**. We have no Android-native UI: mobile is Expo/React Native, web
   is Next.js, desktop is Rust `iced`. Those libraries are not merely awkward — they
   cannot be installed. We can read them, not depend on them.
3. So the honest version of "ber tyhle komponenty" is: take the numbers and the paths
   from Apache-2.0 upstreams, write 60–150 lines per feature, and add a dependency
   only where the work is genuinely non-visual (media decoding, phone numbers, OS
   notifications, protocol SDKs).

The claim "more packages = faster and safer" is false in this tree. Every native
module costs an APK rebuild and forks the OTA path; four surfaces means four
different looks unless the shared source of truth is tokens and maths, not packages.

## 1. Policy

### 1.1 Licence tiers

| Tier | Licences | Use |
| --- | --- | --- |
| **A — usable** | Apache-2.0, MIT, BSD-2/3, ISC, CC0, Unlicense | Yes, with the provenance header below. Apache-2.0 requires keeping `NOTICE`. |
| **B — never in-tree** | GPL-2.0/3.0, AGPL-3.0, SSPL, BUSL, Commons-Clause, "non-commercial", "free for personal use" | No. Not as a dependency, not as copied source. Sole exception: the GPL-3.0 deps already inside `services/whatsapp-bridge`, which stays AGPL-3.0-or-later. |
| **C — LGPL** | LGPL-2.1/3.0 | Only via dynamic linking. We have no such case; treat as "no". |
| **D — no licence file** | — | Assume proprietary. Do not use. A `license` field in `package.json`/`Cargo.toml` counts as a declaration but prefer a real `LICENSE` file; if both are absent, walk away. |

**Our own licence.** Root `package.json`, both Cargo workspaces and `LICENSE` are
FSL-1.1-Apache-2.0 (source-available; each release converts to Apache-2.0 after
two years), except `services/whatsapp-bridge`, which stays AGPL-3.0-or-later so it
is compatible with its GPL-3.0 dependencies (`@cryptography/aes`
GPL-3.0-or-later; `libsignal` 6.x was GPL-3.0, current 7.0.1 is MIT) under GPLv3
§13. The FSL is not GPL-compatible, so Tier B is a hard wall for all
new code: do not add GPL/AGPL dependencies outside that isolated bridge exception,
and do not let anyone reopen tier B on the grounds that "we're source-available
too".

### 1.2 Preference order (strongest first)

1. **Port the spec/maths** from an Apache-2.0 or MIT upstream. No supply chain, and it
   serves all four surfaces at once.
2. **Take an asset/table** — colour tokens, SVG paths, shape polygons. Keep our API.
3. **Add a pure-JS / Rust-crate dependency** that is tier A, pinned, alive.
4. **Add a native module** only when nothing else can do it: an APK rebuild per change,
   a split OTA path, a config-plugin tax on every Expo SDK bump.

### 1.3 Provenance header

```
// Borrowed from <upstream repo>/<path> @ <commit>
// Licence: <SPDX>. Copyright <upstream holder>.
// Taken: <the maths / the path data / the constants>. Rest is ours.
```

Every borrowed file, inlined table and path block starts with this. For a package,
same block in the module that touches it, plus an entry in
`docs/OSS-BORROW-PROVENANCE.md` (create when the second item lands).

### 1.4 Dependency hygiene

- Pin exact versions (no `^` for anything new; the bridge already does this).
- No un-audited install scripts. Only `postinstall`s we have read; otherwise
  `--ignore-scripts` and a manual check.
- Alive = a release in 18 months **and** more than one maintainer or a company. A
  9-star 2026 port of a Google file is a *reference*, not a dep.
- Prefer the upstream of the upstream (`androidx` over a Compose library that vendors
  it, `pulldown-cmark` over a markdown wrapper).

## 2. Candidates, by surface

Licences below were read from repo metadata / `LICENSE` / registry fields on
2026-12-13 (§5). "Tier" uses §1.1.

### 2.1 Mobile + web — look and motion

| Item | Licence | Replaces here | Verdict |
| --- | --- | --- | --- |
| `androidx` `StateLayerTokens` | Apache-2.0 | ad-hoc `opacity` on press | **Take numbers.** hover 0.08, focus 0.10, pressed 0.10, dragged 0.16, disabled 0.38. |
| `androidx` `StandardMotionTokens` / `ExpressiveMotionTokens` | Apache-2.0 | hand-tuned durations | **Take.** standard spatial k/ζ = 700/0.9, 1400/0.9, 300/0.9; effects 1600/1.0, 3800/1.0, 800/1.0. expressive spatial 380/0.8, 800/0.6, 200/0.8. |
| `androidx` `RoundedPolygon` + `Morph` (`graphics-shapes` 1.1.0) | Apache-2.0 | `skeleton.tsx`, `progress-ring.tsx` | **Take the morph algorithm**, ~120 lines of cubic-splitting maths. |
| `material3` `MaterialShapes` (35 normalised polygons) + `LoadingIndicator` | Apache-2.0 | boot/typing/sync spinners | **Take the polygon table** (0..1 box). The indicator sequence is material3 1.5.0 *beta*; read `LoadingIndicatorAnimatorDelegate` for the 650 ms cycle and rotation formula. |
| `Aler1x/m3-loading-indicator` (JS port of the above) | Apache-2.0 | — | **Reference only**: 9 stars, one author, 2026. "Read it, don't depend on it." |
| `LinearProgressIndicatorTokens` / `CircularProgressIndicatorTokens` | Apache-2.0 | `progress-bar.tsx` (121 L) | **Take.** stroke 4dp; linear λ 40dp determinate, 20dp indeterminate; stop 4dp; circular λ 15/48/40dp; amplitude 0..1 of height, waveSpeed = one λ/s. |
| `material-color-utilities` (HCT, tonal palettes) | Apache-2.0 | source-port hues chosen by eye | **Take the maths** for accessible per-port accents if source hues return; the clients now ship the fixed M3 baseline palette (`docs/M3-DESIGN.md`). |
| Lucide | ISC (`LICENSE` is ISC; GitHub reports `NOASSERTION`) | `web/components/ui/icons.tsx` (398 L) + `mobile/.../icons.tsx` (333 L) | **Copy ≤20 generic paths** (chevron, mic, play, search, paperclip, x) with header, keep our 1.5 px stroke and API. No package, no wholesale swap. |
| Phosphor / Material Symbols | MIT / Apache-2.0 | — | Second reference for missing glyphs. **Do not ship the Symbols font**: weight drift and bundle cost. |
| Radix Primitives (`dialog`, `popover`, `menu`) | MIT | `web/components/ui/dialog.tsx` (142 L hand-rolled focus trap + restore) | **Adopt** these three; unstyled, so the palette is safe. ~6 call sites. |
| `motion`, `sonner`, `embla-carousel` | MIT | `web/components/ui/toast.tsx` (147 L, on-palette) | **Skip all three.** No keyframes to replace in `globals.css`, our toast is correct, no carousel exists; 20–34 kB each for nothing. |
| Already installed on mobile | MIT/Apache | — | `reanimated` 4.7.1, `gesture-handler` 3.3.0, `svg` 15.16, `flash-list` 2.3.2, `expo-haptics`, `expo-audio`, `expo-image`, `expo-updates`. Nothing missing for motion. |
| `expo-blur`, `@gorhom/bottom-sheet`, `react-native-haptic-feedback` | MIT | `mobile/components/ui/sheet.tsx` (244 L, Reanimated + Gesture, already themed); `expo-haptics` | **All skip.** Blur costs an APK rebuild for a scrim we have not designed; the sheet is a design regression; haptics is redundant. |
| Voice-note waveform | — | `mobile/lib/beta.ts:waveformBars()` is a **seeded hash**, not audio | **Fix the source, not the library**: compute peaks at ingest (server-side, `ffmpeg`/`symphonia`), send a 24–48 int array. Drawing is 40 lines of SVG/CSS. |

### 2.2 Desktop (iced 0.14, Rust)

`iced` 0.14 ships far more than the client currently uses. Most "add a crate" ideas
here are already in core and MIT.

| Item | Licence | Replaces here | Verdict |
| --- | --- | --- | --- |
| `iced::widget::markdown` (feature `markdown`, uses `pulldown-cmark`) | MIT | none — desktop has no markdown path | **Use core**, no separate crate. Incremental parsing, quotes, tasklists in 0.14. |
| `iced::widget::keyed::column` + `lazy` | MIT | hand-built list diffing in `app/view.rs` | **Use core** for long threads; continuity + O(1) diffing. |
| `iced` `tooltip` (with `delay`), `scrollable::auto_scroll`, `column::wrap`, `table`, `grid`, `Animation` | MIT | already partly used; manual interpolation | **Use core** — all new or improved in 0.14, and feed `Animation` the §2.1 springs. |
| `iced_aw` | MIT | date/number/colour pickers, tab bar, badge | **Only if** a scheduler date picker lands. Do not add for widgets core now owns. |
| `arboard` | MIT OR Apache-2.0 | text-only clipboard (`iced::clipboard::write`) | **Adopt** for image copy; small, 1Password-maintained. |
| `notify-rust` | MIT OR Apache-2.0 | no OS notifications on desktop | **Adopt.** Genuine gap, ~2 h, Linux-first. |
| `rfd` | MIT | no native file dialog | **Adopt** when attachments land. |
| `image`, `pulldown-cmark` direct | MIT OR Apache-2.0 / MIT | — | **Not direct**: both arrive via iced (`image` feature, `markdown` feature). |

### 2.3 Protocol / bridge side

| Item | Licence | Relevance | Verdict |
| --- | --- | --- | --- |
| `baileys` 7.1.1 (pinned) | MIT (`LICENSE` present in the 7.1.1 tarball; repo root 404 after the monorepo move) | the WhatsApp bridge we run | **Keep**, record the provenance gap. |
| `whatsapp-rust` (oxidezap) | MIT | pure-Rust WhatsApp client, 1217★, active | **Watch, don't adopt.** Would let the bridge drop Node, but it is a reverse-engineered protocol with one steward; a failed login = dead product. |
| `wa-rs`, `serenity`, `instaloader` | MIT / ISC / MIT | Rust WhatsApp fork (8★), Discord from Rust, Instagram (Python) | **Dismissed.** Wrong runtime or an 8-star fork; `bridge-chat`/`bridge-meta` already cover the last two in TS. |
| `matrix-sdk` (matrix-rust-sdk) | Apache-2.0 | real Matrix bridge instead of scraping | **Later.** The only protocol SDK here that is a first-class, well-funded upstream. Effort is weeks, not hours. |
| `sharp` | Apache-2.0 | no thumbnails anywhere today | **Adopt in the bridge/server** for EXIF-correct thumbs on ingest. Server-side only — no APK impact. |
| `libphonenumber-js` | MIT | `mobile/lib/phone.ts` (348 L hand-rolled zones/dial codes) | **Adopt** for parse/format/validate; keep our country picker UI. Share via `packages/client-core`. |

### 2.4 Assets worth taking (all tier A)

| Asset | Licence | Note |
| --- | --- | --- |
| Material shape polygons (35) | Apache-2.0 | normalised 0..1; scale to the draw box or you get a 1 px shape in the corner. |
| `androidx` token tables (opacity, spring, wave) | Apache-2.0 | copy as constants, cite `VERSION: 41.1.19`. |
| CC0 UI sounds | CC0-1.0 | `soundza/soundkit` (MIT code, CC0 audio) or `Tguntenaar/opus-sound-directory`. One bell + one pop, re-encode to OGG, keep the CC0 text. "blub": not identified (§5). |

## 3. Ranked shortlist (gain ÷ effort)

Gain is judged on design / speed / safety; effort in engineer-hours; "APK" = needs a
native rebuild.

| # | Item | Replaces | Gain | Effort | APK | Licence |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `packages/client-core/src/motion.ts`: 6 springs + 5 opacities, mirrored as Rust consts in `apps/desktop/crates/app/src/theme.rs` and CSS vars in `globals.css` | ad-hoc durations and opacities on all four surfaces | design: one feel everywhere; speed: nothing to sync by hand | 3 h | no | Apache-2.0 (spec) |
| 2 | Wavy + morphing progress port (linear + circular, 4dp stroke, λ 40/20dp) | `progress-bar.tsx`, `progress-ring.tsx`, desktop canvas bar | design: the single most visible "Expressive" win; speed: pure maths, no dep | 6 h | no | Apache-2.0 |
| 3 | Lucide path sourcing for ~15 generic glyphs, our API, 1.5 px stroke | ~300 lines of bespoke off-grid glyphs in web + mobile | design: fewer malformed icons; speed: smaller bundles | 4 h | no | ISC |
| 4 | `sharp` thumbnails at ingest | full-res images in chat lists | speed: chat list payload drops ~20×; safety: no full-res leaks to a preview | 6 h | no (server) | Apache-2.0 |
| 5 | Shape-morph loading indicator for boot/typing/sync | `skeleton.tsx`, `progress-ring.tsx` indeterminate use | design: high | 5 h | no | Apache-2.0 |
| 6 | Radix `dialog`/`popover`/`menu` in web | 142-line focus trap, hand popover positioning | safety: correct `inert`, scroll lock, collision; design: unchanged (unstyled) | 8 h | no | MIT |
| 7 | `notify-rust` in desktop | silence when a message arrives while unfocused | safety/parity: a messenger that cannot notify is broken | 3 h | no | MIT OR Apache-2.0 |
| 8 | `libphonenumber-js` in `packages/client-core` | 348-line zone map | safety: real validation; design: none | 5 h | no | MIT |
| 9 | `material-color-utilities` HCT for source-tag accent ramps | hues picked by eye per source | design: distinguishable ports inside one palette | 8 h | no | Apache-2.0 |
| 10 | iced `keyed::column` + `lazy` + core `markdown` for the thread view | hand-built list + plain text | speed: long threads; design: parity with mobile/web markdown | 12 h | no | MIT |
| 11 | `arboard` + `rfd` in desktop | text-only clipboard, no dialogs | parity | 4 h | no | MIT OR Apache-2.0 |
| 12 | `matrix-sdk` bridge | none | design/safety: a real Matrix port | 120 h+ | no | Apache-2.0 |

**Not worth it, said plainly:** `motion`, `sonner`, `embla-carousel`,
`@gorhom/bottom-sheet`, `react-native-haptic-feedback`, `expo-blur`,
`react-native-paper`, `whatsapp-rust`, and any Compose library. Each replaces
something we already do well, costs a rebuild, or saves less code than its upgrade
tax. `matrix-sdk` is worth it eventually but is a project, not a batch.

## 4. Do not do

- **Any Jetpack Compose / Android library.** MorphBar, mochi-compose, Petal,
  JustForPixel ExpressiveLab, `ShapeMorphView`. Wrong runtime — it cannot be linked
  into Expo, Next or `iced`. Petal/Spectra are also GPL-3.0: do not even copy.
- **GPL-3.0 app source:** Telegram Desktop (`tdesktop`, verified GPL-3.0) and any
  `Morph` fork — the `Morph` in the brief (`mennovogel/Morph`) has **no licence file**
  and has been dead since 2021, which disqualifies it twice.
- **AGPL app source:** `Signal-Android`, `Signal-Desktop`, `element-web` (all verified
  AGPL-3.0). Reading behaviour is fine; copying is not, and "I retyped it" is still a
  derivative work.
- **`amansxcalibur/expressive-shapes`** — GPL-3.0, and the most convenient shape-morph
  maths on the internet. Take the algorithm from `androidx` instead.
- **Third-party design-system packages:** the visual system is now the pure M3
  baseline (`docs/M3-DESIGN.md`), adopted across all clients — still don't add
  `react-native-paper`, `nativebase`, `tamagui`, `gluestack` or shadcn theme
  packs to replace it; they would own palette/type scale/radius outside our M3
  token modules.
- **"Free UI kit" repos with no `LICENSE`** or "free for personal use" assets. If the
  licence is only a README sentence, it is not a licence.
- **Native modules added to save ~30 lines** (a blur for one scrim, a haptics wrapper,
  a duplicate sheet) and **packages whose `postinstall` we have not read**, or single
  maintainer + no release in 18 months.
- **Material Design 3 is adopted** (2026-12-24): pure M3 baseline palette, type
  scale, shapes, state layers and motion are the single visual system on all
  clients — see `docs/M3-DESIGN.md`. The old rule against copying Material's
  palette/type scale is withdrawn; the policy above still applies to third-party
  design-system packages and non-M3 branding.

## 5. Verification

Checked 2026-12-13. Licences read from the source, not from memory:

| Checked how | Result |
| --- | --- |
| GitHub API `license.spdx_id` + `archived` + `pushed_at` | lucide `NOASSERTION` → **ISC** confirmed by fetching `LICENSE`; phosphor/radix/motion/embla/sonner MIT; material-color-utilities, material-web, material-design-icons, androidx **Apache-2.0**; Signal-Android, Signal-Desktop, element-web **AGPL-3.0**; tdesktop **GPL-3.0**; `expressive-shapes` **GPL-3.0**; `mennovogel/Morph` **no licence**; `whatsapp-rust` MIT |
| crates.io `versions[0].license` | iced 0.14.0 MIT, iced_aw MIT, pulldown-cmark MIT, arboard/notify-rust/image MIT OR Apache-2.0, matrix-sdk Apache-2.0, serenity ISC, rfd MIT |
| npm registry `/latest` → `license` | baileys MIT, sharp Apache-2.0, libphonenumber-js MIT, lucide-react ISC, radix/motion/embla/sonner/expo-blur/bottom-sheet MIT |
| Upstream source fetched | `StateLayerTokens.kt`, `StandardMotionTokens.kt`, `ExpressiveMotionTokens.kt`, `LinearProgressIndicatorTokens.kt`, `CircularProgressIndicatorTokens.kt`, `WavyProgressIndicator.kt`, `MotionScheme.kt` — every constant in §2.1 comes from these. |
| Local inspection | `node_modules/baileys` ships `LICENSE` + `"license": "MIT"`; repo root `LICENSE` 404s after the monorepo move. iced 0.14.2 source confirms `markdown` = `pulldown-cmark`, plus `keyed`, `lazy`, `auto_scroll`, `column::wrap`. |

**Unverified / open:**
- `blub` sound set: no matching project found. Unidentified; use §2.4 CC0 sources.
- "Morph is GPL-3.0": not confirmed for any `Morph` repo. The GPL-3.0 item I did
  confirm is `expressive-shapes`. Do not repeat the claim without a link.
- CC0 claims of the sound packs come from their READMEs; no audio file was opened.
- Material Symbols' optical fit against `brand/ui/` was not measured — only grid and
  licence.
- `WavyProgressIndicatorDefaults.indicatorAmplitude` at rest was not read line by
  line: units and defaults are exact, the amplitude profile is not.
- Effort estimates are judgement, not measurement.

Co-created by ai DeepSeek V4.1 Flash 1017. Research only: no app code, manifests or
`TODO.md` touched. Re-check anything tier C/D or marked "reference only".
