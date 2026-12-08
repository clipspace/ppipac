#Co-created by ai DeepSeek V4.1 Flash 1017

# Vote — warm charcoal

Judged on the five criteria: inline-readable media without a native video rebuild,
real minimalism, tonight's React Native implementation, recognisable ppipac, and
whether it kills the messy full-width rows / repeated names / green ground.

## Ranking

1. **warm-charcoal**
2. graphite-minimal
3. night-slate
4. paper-mono
5. signal-clean
6. ink-blue

**Winner: warm-charcoal.**

## Why

Warm-charcoal is the only proposal that fixes the mess without replacing the
product's identity: the amber stays the single accent, the outgoing bubble is a
desaturated clay rather than a saturated fill, and every screen is still
recognisably ppipac. It and graphite-minimal are the only two that make media a
message instead of a preview — photos and posters get 300 pt at 390 (307 at 375)
— while ink-blue (265), paper-mono (280), night-slate (285) and signal-clean
(288) still read as thumbnails. On implementation it is the lowest-risk: it
keeps the existing single staged attachment, Bricolage and Instrument Sans,
`expo-audio`, and the current token names through aliases; graphite swaps the
attach menu for a new three-up sheet, and ink-blue adds a four-item staging strip
the composer does not have. Its grouping is the most direct answer to "repeated
names": name and avatar once at group start, one time and one tick row on the
last bubble, a 3-minute window, a 6 pt joined corner — one header per group, not
per message. Night-slate is the best-engineered runner-up but its teal outgoing
bubble risks repeating the green-ground complaint; paper-mono is the calmest, yet
its achromatic chrome leaves almost no brand signal on screen.

## Biggest risk

The palette can fold in on itself: the clay outgoing bubble (`#4B3A26`), the
amber accent (`#E5A85D`) and the warm muted text all sit in the same narrow hue
band, so a photo-heavy chat can read as one orange-brown wash — the same
"muddy" failure as the green, in a new colour. It only holds if the build keeps
`bubble-out` low-chroma, never fills a shape larger than 44 pt with `accent`, and
lets the 1 pt incoming bubble edge carry separation; drift on any of those three
and the calm disappears.
