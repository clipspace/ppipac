# OSS borrow provenance

The record `docs/OSS-BORROW.md` §1.3 asks for: every borrowed file, inlined
table and copied constant, with its upstream, licence and what was taken.

One entry per item, newest first. A new port starts by adding a row here and a
matching header in the file (`// Borrowed from …`). If the licence is not tier A
(`docs/OSS-BORROW.md` §1.1), it does not get an entry — it does not go in.

## 1. Wavy progress ring

| | |
| --- | --- |
| **Our files** | `apps/mobile/lib/progress-ring.ts` (geometry, pure), `apps/mobile/components/ui/progress-ring.tsx` (React Native component) |
| **Upstream** | `androidx/androidx`, branch `androidx-main`, fetched 2026-12-13 |
| **Licence** | Apache-2.0, Copyright 2024 The Android Open Source Project |
| **Upstream paths** | `compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/WavyProgressIndicator.kt`, `.../internal/CircularWavyProgressModifiers.kt`, `.../ProgressIndicator.kt`, `.../tokens/CircularProgressIndicatorTokens.kt`, `.../tokens/ProgressIndicatorTokens.kt` |
| **Upstream URLs** | <https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/WavyProgressIndicator.kt> · <https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/internal/CircularWavyProgressModifiers.kt> · <https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/ProgressIndicator.kt> |
| **What we render** | The updater's circular progress ring; determinate while bytes arrive, indeterminate when the size is unknown. |

**Taken — the constants and rules, not the code:**

| Symbol upstream | Value | Where it lands | Why it matters |
| --- | --- | --- | --- |
| `CircularShapes.update` / `numVertices = max(5, round(2πr / λ))` | integer crests per ring | `quantiseWave()` | A whole number of waves fit the circumference, so crests never crowd or stretch at the seam. `λ` is only a preference. |
| `WavyProgressIndicatorDefaults.CircularWavelength` | 15 dp on a 48 dp container | `M3_WAVE.wavelengthRatio = 15 / 48` | ~10 crests at any size; the wave reads the same on a 32 dp and a 200 dp ring. |
| `CircularProgressIndicatorTokens.ActiveWaveAmplitude` / `ActiveThickness` | 1.6 dp / 4 dp | `M3_WAVE.amplitudeRatio = 0.4` | Sine amplitude is 0.4 × stroke; peak-to-trough ~0.8 strokes. |
| `CircularProgressIndicatorTokens.TrackActiveSpace` + `trackSpacing = 2·strokeCapWidth + gapSize` | 4 dp gap, round caps | `M3_WAVE.gapRatio = 1`, `trackPath()` pad | The track is cut back `stroke + gap` around the active arc, so the two colours never touch. |
| `ActiveWaveWavelength` travel | one wavelength per second | `M3_WAVE.waveSpeed = 1` | The crests move at the speed the eye expects from Material. |
| `CircularAnimationProgressDuration` / `ProgressAnimationSpec` | 300 ms (`DurationLong2`) | `M3_WAVE.progressMs` | A byte burst eases into the ring instead of snapping. |
| `CircularIndeterminateMin/MaxProgress` | 0.10 → 0.87 | `INDETERMINATE.minProgress/maxProgress` | The indeterminate arc grows and shrinks over the cycle. |
| `CircularGlobalRotationDegreesTarget` / `CircularIndeterminateBaseRotation` | 1080° per cycle, base 90° | `INDETERMINATE.globalRotationDegrees/baseRotationDegrees` | Three slow turns underneath the stepped sweep. |
| `CircularAnimationAdditionalRotationDuration` / `_Delay` | 300 ms step, 1500 ms hold | `INDETERMINATE.stepMs/holdMs` | Four eased 90° steps with holds, exactly Material's keyframe table. |
| `MotionTokens.EasingStandardCubicBezier` | `(0.2, 0, 0, 1)` | `easeStandard()` | Base curve for the sweep. |
| `MotionTokens.EasingEmphasizedDecelerateCubicBezier` | `(0.05, 0.7, 0.1, 1)` | `easeEmphasizedDecelerate()` | Each 90° rotation step. |
| `Easing.FastOutSlowInEasing` | `(0.4, 0, 0.2, 1)` | `easeFastOutSlowIn()` | The shrink-back half of the sweep. |
| Reduced-motion gate | still ring | `useReducedMotion()` in the component | No spin, no travelling wave when the system asks for less motion. |

**Ours — the deviations, stated plainly:**

- **A sine, not `RoundedPolygon` + `Morph`.** Material samples a rounded star
  polygon and interpolates it with the `graphics-shapes` morph maths. We sample
  `sin` along the arc. Same wavelength and amplitude, a fraction of the code, and
  nothing to vendor. It is why this file is ~430 lines instead of a shape
  library.
- **An end taper.** The amplitude is multiplied by a smoothstep that is 0 at both
  ends of the active arc (`taperEnvelope()`). Material keeps the amplitude
  uniform and gates the whole wave on total progress. The taper is what lets the
  wave leave and rejoin the circular track tangentially, with no crest cut in half
  at the join. This is a deliberate visual difference, not a bug.
- **The track is a plain circle cut as a segment** around the active arc, not a
  second wavy path. At zero progress it is a closed circle, which is what Material
  draws before any bytes arrive.
- **The plumbing.** `useAnimatedProps` rebuilds the SVG `d` string from shared
  values on the UI thread, so no React render, JS-thread work or layout pass
  happens per frame; the wave phase is snapped to 30 fps
  (`WAVE_FPS`) because more is invisible on a phone ring.

**Not taken:** Material's palette, type scale, container sizes or the
`LoadingIndicator` shape sequence. We borrow physics and geometry, not identity
(`docs/OSS-BORROW.md` §4, `docs/DESIGN-LANGUAGE.md`).

### How to extend this file

1. Every constant copied from upstream goes in the `M3_WAVE` or `INDETERMINATE`
   table in `lib/progress-ring.ts`, with the upstream symbol name in a comment —
   the same style as the rows above.
2. Any second surface that draws the ring (web, desktop) must take the numbers
   from this table, not re-derive them. The point of porting the spec is one
   feel everywhere (`docs/OSS-BORROW.md` §3 item 1).
3. A new borrowed file gets its own `## N.` section here and a
   `// Borrowed from <repo>/<path> @ <commit>` header in the source. Apache-2.0
   means keeping the notice; if you cannot name the commit, you cannot ship it.
4. When the upstream moves, re-read the five paths above and update the values
   and this table together. Do not add a constant you did not read.
