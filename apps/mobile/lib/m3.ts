/**
 * Material Design 3 baseline tokens for ppipac mobile.
 *
 * This is the single source for color, type, shape, elevation and state layer
 * values. Components must not hard-code hexes, radii or state opacities.
 * Source of truth: docs/M3-DESIGN.md §1–§4 (Material Web design tokens
 * v0.192 baseline, no brand seed, no dynamic color).
 */

export type M3Scheme = "light" | "dark";

export interface M3Colors {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  surface: string;
  onSurface: string;
  surfaceVariant: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  scrim: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;
  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  shadow: string;
  surfaceTint: string;
  /** Deprecated alias of `surface`. */
  background: string;
  /** Deprecated alias of `onSurface`. */
  onBackground: string;
}

export const m3Colors: Readonly<Record<M3Scheme, Readonly<M3Colors>>> = {
  light: Object.freeze({
    primary: "#6750A4",
    onPrimary: "#FFFFFF",
    primaryContainer: "#EADDFF",
    onPrimaryContainer: "#21005D",
    secondary: "#625B71",
    onSecondary: "#FFFFFF",
    secondaryContainer: "#E8DEF8",
    onSecondaryContainer: "#1D192B",
    tertiary: "#7D5260",
    onTertiary: "#FFFFFF",
    tertiaryContainer: "#FFD8E4",
    onTertiaryContainer: "#31111D",
    error: "#B3261E",
    onError: "#FFFFFF",
    errorContainer: "#F9DEDC",
    onErrorContainer: "#410E0B",
    surface: "#FEF7FF",
    onSurface: "#1D1B20",
    surfaceVariant: "#E7E0EC",
    onSurfaceVariant: "#49454F",
    outline: "#79747E",
    outlineVariant: "#CAC4D0",
    scrim: "#000000",
    inverseSurface: "#322F35",
    inverseOnSurface: "#F5EFF7",
    inversePrimary: "#D0BCFF",
    surfaceDim: "#DED8E1",
    surfaceBright: "#FEF7FF",
    surfaceContainerLowest: "#FFFFFF",
    surfaceContainerLow: "#F7F2FA",
    surfaceContainer: "#F3EDF7",
    surfaceContainerHigh: "#ECE6F0",
    surfaceContainerHighest: "#E6E0E9",
    shadow: "#000000",
    surfaceTint: "#6750A4",
    background: "#FEF7FF",
    onBackground: "#1D1B20",
  }),
  dark: Object.freeze({
    primary: "#D0BCFF",
    onPrimary: "#381E72",
    primaryContainer: "#4F378B",
    onPrimaryContainer: "#EADDFF",
    secondary: "#CCC2DC",
    onSecondary: "#332D41",
    secondaryContainer: "#4A4458",
    onSecondaryContainer: "#E8DEF8",
    tertiary: "#EFB8C8",
    onTertiary: "#492532",
    tertiaryContainer: "#633B48",
    onTertiaryContainer: "#FFD8E4",
    error: "#F2B8B5",
    onError: "#601410",
    errorContainer: "#8C1D18",
    onErrorContainer: "#F9DEDC",
    surface: "#141218",
    onSurface: "#E6E0E9",
    surfaceVariant: "#49454F",
    onSurfaceVariant: "#CAC4D0",
    outline: "#938F99",
    outlineVariant: "#49454F",
    scrim: "#000000",
    inverseSurface: "#E6E0E9",
    inverseOnSurface: "#322F35",
    inversePrimary: "#6750A4",
    surfaceDim: "#141218",
    surfaceBright: "#3B383E",
    surfaceContainerLowest: "#0F0D13",
    surfaceContainerLow: "#1D1B20",
    surfaceContainer: "#211F26",
    surfaceContainerHigh: "#2B2930",
    surfaceContainerHighest: "#36343B",
    shadow: "#000000",
    surfaceTint: "#D0BCFF",
    background: "#141218",
    onBackground: "#E6E0E9",
  }),
};

/** Active color roles for a scheme. */
export function m3(scheme: M3Scheme): Readonly<M3Colors> {
  return m3Colors[scheme];
}

export interface M3OverlayLevel {
  readonly level: 0 | 1 | 2 | 3 | 4 | 5;
  readonly dp: number;
  /** surfaceTint alpha composited over the base surface. */
  readonly opacity: number;
  /** Exact composited result on the baseline light surface. */
  readonly light: string;
  /** Exact composited result on the baseline dark surface. */
  readonly dark: string;
}

export const m3Overlays: readonly M3OverlayLevel[] = Object.freeze([
  { level: 0, dp: 0, opacity: 0, light: "#FEF7FF", dark: "#141218" },
  { level: 1, dp: 1, opacity: 0.05, light: "#F6EFFA", dark: "#1D1B24" },
  { level: 2, dp: 3, opacity: 0.08, light: "#F2EAF8", dark: "#23202A" },
  { level: 3, dp: 6, opacity: 0.11, light: "#EDE5F5", dark: "#292531" },
  { level: 4, dp: 8, opacity: 0.12, light: "#ECE3F4", dark: "#2B2634" },
  { level: 5, dp: 12, opacity: 0.14, light: "#E9E0F2", dark: "#2E2A38" },
]);

export interface M3TypeToken {
  readonly size: number;
  readonly lineHeight: number;
  readonly weight: 400 | 500;
  readonly letterSpacing: number;
}

export const m3TypeScale = Object.freeze({
  displayLarge: { size: 57, lineHeight: 64, weight: 400, letterSpacing: -0.25 },
  displayMedium: { size: 45, lineHeight: 52, weight: 400, letterSpacing: 0 },
  displaySmall: { size: 36, lineHeight: 44, weight: 400, letterSpacing: 0 },
  headlineLarge: { size: 32, lineHeight: 40, weight: 400, letterSpacing: 0 },
  headlineMedium: { size: 28, lineHeight: 36, weight: 400, letterSpacing: 0 },
  headlineSmall: { size: 24, lineHeight: 32, weight: 400, letterSpacing: 0 },
  titleLarge: { size: 22, lineHeight: 28, weight: 400, letterSpacing: 0 },
  titleMedium: { size: 16, lineHeight: 24, weight: 500, letterSpacing: 0.15 },
  titleSmall: { size: 14, lineHeight: 20, weight: 500, letterSpacing: 0.1 },
  bodyLarge: { size: 16, lineHeight: 24, weight: 400, letterSpacing: 0.5 },
  bodyMedium: { size: 14, lineHeight: 20, weight: 400, letterSpacing: 0.25 },
  bodySmall: { size: 12, lineHeight: 16, weight: 400, letterSpacing: 0.4 },
  labelLarge: { size: 14, lineHeight: 20, weight: 500, letterSpacing: 0.1 },
  labelMedium: { size: 12, lineHeight: 16, weight: 500, letterSpacing: 0.5 },
  labelSmall: { size: 11, lineHeight: 16, weight: 500, letterSpacing: 0.5 },
} satisfies Record<string, M3TypeToken>);

export type M3TypeName = keyof typeof m3TypeScale;

export const m3Shape = Object.freeze({
  none: 0,
  extraSmall: 4,
  small: 8,
  medium: 12,
  large: 16,
  extraSmallTop: 4,
  extraLarge: 28,
  extraLargeTop: 28,
  full: 9999,
  /** M3 checkbox box corner (spec §3 component mapping). */
  checkbox: 2,
});

/** Corner-specific shape values called out in the spec. */
export const m3ShapeEdges = Object.freeze({
  extraSmallTop: 4,
  extraLargeTop: 28,
});

export interface M3ElevationToken {
  readonly level: 0 | 1 | 2 | 3 | 4 | 5;
  readonly dp: number;
  readonly overlayOpacity: number;
  readonly shadow: string;
}

export const m3Elevation: readonly M3ElevationToken[] = Object.freeze([
  { level: 0, dp: 0, overlayOpacity: 0, shadow: "none" },
  {
    level: 1,
    dp: 1,
    overlayOpacity: 0.05,
    shadow:
      "0 1px 2px rgba(0,0,0,.30), 0 1px 3px 1px rgba(0,0,0,.15)",
  },
  {
    level: 2,
    dp: 3,
    overlayOpacity: 0.08,
    shadow:
      "0 1px 2px rgba(0,0,0,.30), 0 2px 6px 2px rgba(0,0,0,.15)",
  },
  {
    level: 3,
    dp: 6,
    overlayOpacity: 0.11,
    shadow:
      "0 1px 3px rgba(0,0,0,.30), 0 4px 8px 3px rgba(0,0,0,.15)",
  },
  {
    level: 4,
    dp: 8,
    overlayOpacity: 0.12,
    shadow:
      "0 2px 3px rgba(0,0,0,.30), 0 6px 10px 4px rgba(0,0,0,.15)",
  },
  {
    level: 5,
    dp: 12,
    overlayOpacity: 0.14,
    shadow:
      "0 4px 4px rgba(0,0,0,.30), 0 8px 12px 6px rgba(0,0,0,.15)",
  },
]);

export const m3State = Object.freeze({
  hover: 0.08,
  focus: 0.1,
  pressed: 0.1,
  dragged: 0.16,
  disabledContent: 0.38,
  disabledContainer: 0.12,
  ripplePressed: 0.1,
  scrim: 0.32,
  focusRingWidth: 2,
});

export const m3Spacing = Object.freeze({
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
});

/** Headless elevation overlay fallback: tint composited over a base color. */
export function compositeOverlay(
  base: string,
  tint: string,
  opacity: number,
): string {
  const parse = (value: string): [number, number, number, number] => {
    const hex = value.replace("#", "");
    const alpha =
      hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
      alpha,
    ];
  };
  const [br, bg, bb, ba] = parse(base);
  const [tr, tg, tb] = parse(tint);
  const a = Math.min(1, Math.max(0, opacity));
  const mix = (b: number, t: number) => Math.round(b + (t - b) * a);
  const rgb = [mix(br, tr), mix(bg, tg), mix(bb, tb)];
  void ba;
  return `#${rgb
    .map((channel) => channel.toString(16).padStart(2, "0").toUpperCase())
    .join("")}`;
}

/** `#RRGGBB` with an alpha channel, as an `#RRGGBBAA` string. */
export function withAlpha(color: string, alpha: number): string {
  const hex = color.trim().replace(/^#/, "").slice(0, 6).toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return color;
  const channel = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `#${hex}${channel}`;
}

/** M3 component geometry shared by the primitives. */
/** Full-bleed media overlay chrome (same ink/scrim in both schemes). */
export const m3Media = Object.freeze({
  ink: m3Colors.light.onPrimary,
  scrim: m3Colors.light.scrim,
});

export const m3Layout = Object.freeze({
  touchTarget: 48,
  appBarSmall: 64,
  appBarMedium: 112,
  appBarLarge: 152,
  navBar: 80,
  navIndicatorWidth: 64,
  navIndicatorHeight: 32,
  buttonHeight: 40,
  fabSize: 56,
  fieldHeight: 56,
  chipHeight: 32,
  listRowOneLine: 56,
  listRowTwoLine: 72,
  listRowThreeLine: 88,
  dialogPadding: 24,
  dialogMaxWidth: 560,
  sheetMaxWidth: 640,
  sheetHandleWidth: 32,
  sheetHandleHeight: 4,
  snackbarMinHeight: 48,
  switchTrackWidth: 52,
  switchTrackHeight: 32,
});
