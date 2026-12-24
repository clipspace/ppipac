# APPEARANCE V2 — superseded by pure Material Design 3

Status: superseded, 2026-12-24. The canonical visual spec is
[`docs/M3-DESIGN.md`](M3-DESIGN.md).

The appearance-mode proposal (per-source modes, palettes, variant layer,
wallpapers, avatar shapes, emoji-only backgrounds and appearance galleries) was
not adopted. All appearance options were removed across mobile, web and desktop
in favor of **one visual system: pure Material Design 3 baseline** (fixed
baseline palette, Roboto/system sans, M3 type scale, shapes, elevation, state
layers and motion tokens). The only user setting is **Color scheme**:
`System | Light | Dark` (default `System`, Light fallback).

M3 shipped in mobile `a67a4c1` + `859e3da`, web `0e77ba0` + `9cd7ffe`, desktop
`106bfbd` + `03d7a4b`; spec `53a1326`. Legacy YORD/ppipac/Beeper/WhatsApp/
Instagram looks and their fonts are gone from the clients. No app code is
described by this file; keep `docs/M3-DESIGN.md` as the source of truth.
