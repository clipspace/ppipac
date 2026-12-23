/**
 * Which bundled font faces the active appearance mode paints with.
 *
 * The root layout used to load all 12 faces (both YORD's Jost/Unbounded and
 * ppipac's Bricolage/Instrument) on every cold start. A mode switch already
 * reloads the bundle, so only the current mode's faces are needed at boot.
 * Pure on purpose so tests can pin the split without loading native fonts.
 */

export const YORD_BOOT_FONTS = [
  "Jost_400Regular",
  "Jost_500Medium",
  "Jost_600SemiBold",
  "Unbounded_700Bold",
] as const;

export const PPIPAC_BOOT_FONTS = [
  "BricolageGrotesque_400Regular",
  "BricolageGrotesque_600SemiBold",
  "BricolageGrotesque_700Bold",
  "InstrumentSans_400Regular",
  "InstrumentSans_400Regular_Italic",
  "InstrumentSans_500Medium",
  "InstrumentSans_600SemiBold",
  "InstrumentSans_700Bold",
] as const;

// (8 faces: 3 Bricolage + 5 Instrument; YORD has 4; total 12.)

export type BootFontKey =
  | (typeof YORD_BOOT_FONTS)[number]
  | (typeof PPIPAC_BOOT_FONTS)[number];

/** The four YORD faces (default look) or the eight ppipac faces. */
export function bootFontKeysForMode(modeId: string): readonly BootFontKey[] {
  return modeId === "yord" ? YORD_BOOT_FONTS : PPIPAC_BOOT_FONTS;
}

/** Total bundled faces: every mode's set once, never duplicated. */
export const ALL_BOOT_FONT_KEYS: readonly BootFontKey[] = [
  ...YORD_BOOT_FONTS,
  ...PPIPAC_BOOT_FONTS,
];
