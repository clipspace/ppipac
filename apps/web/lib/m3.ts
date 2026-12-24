/**
 * Material Design 3 baseline tokens for the web client.
 *
 * One source of truth for colors, type, shape, elevation, state layers and
 * motion. `app/m3-tokens.css` mirrors these values as `--md-sys-*` custom
 * properties on `<html data-m3-scheme="light|dark">`; components read the CSS
 * custom properties and never hard-code palette values.
 */

export type ResolvedScheme = "light" | "dark";
export type SchemePreference = "system" | "light" | "dark";

export const SCHEME_PREFERENCES: readonly SchemePreference[] = [
  "system",
  "light",
  "dark",
] as const;

export const DEFAULT_SCHEME_PREFERENCE: SchemePreference = "system";

/** Canonical web persistence key (docs/M3-DESIGN.md §7). */
export const SCHEME_STORAGE_KEY = "ppipac.m3.scheme";

/**
 * Legacy appearance keys. They are deleted on boot and never read: old modes,
 * palettes, scheme values and extras are dropped, not reinterpreted.
 */
export const LEGACY_APPEARANCE_STORAGE_KEYS = [
  "ppipac.appearance.v2",
  "ppipac.appearance.v1",
  "ppipac.appearance.scheme.v2",
  "ppipac.appearance.scheme.v1",
  "ppipac.appearance.extras.v1",
  "ppipac.appearance.palette.v1",
  "ppipac.appearance.custom-palette.v1",
] as const;

export const M3_LIGHT_COLORS = {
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
  // Optional fixed roles from the baseline palette.
  primaryFixed: "#EADDFF",
  primaryFixedDim: "#D0BCFF",
  onPrimaryFixed: "#21005D",
  onPrimaryFixedVariant: "#4F378B",
  secondaryFixed: "#E8DEF8",
  secondaryFixedDim: "#CCC2DC",
  onSecondaryFixed: "#1D192B",
  onSecondaryFixedVariant: "#4A4458",
  tertiaryFixed: "#FFD8E4",
  tertiaryFixedDim: "#EFB8C8",
  onTertiaryFixed: "#31111D",
  onTertiaryFixedVariant: "#633B48",
} as const;

export const M3_DARK_COLORS = {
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
  // Optional fixed roles from the baseline palette.
  primaryFixed: "#EADDFF",
  primaryFixedDim: "#D0BCFF",
  onPrimaryFixed: "#21005D",
  onPrimaryFixedVariant: "#4F378B",
  secondaryFixed: "#E8DEF8",
  secondaryFixedDim: "#CCC2DC",
  onSecondaryFixed: "#1D192B",
  onSecondaryFixedVariant: "#4A4458",
  tertiaryFixed: "#FFD8E4",
  tertiaryFixedDim: "#EFB8C8",
  onTertiaryFixed: "#31111D",
  onTertiaryFixedVariant: "#633B48",
} as const;

export type M3ColorRole = keyof typeof M3_LIGHT_COLORS;

export const M3_COLORS: Record<ResolvedScheme, Record<M3ColorRole, string>> = {
  light: M3_LIGHT_COLORS,
  dark: M3_DARK_COLORS,
};

export const META_THEME_COLOR: Record<ResolvedScheme, string> = {
  light: M3_LIGHT_COLORS.surface,
  dark: M3_DARK_COLORS.surface,
};

export const M3_ELEVATION = [
  {
    level: 0,
    dp: 0,
    overlayOpacity: 0,
    light: "#FEF7FF",
    dark: "#141218",
    shadow: "none",
  },
  {
    level: 1,
    dp: 1,
    overlayOpacity: 0.05,
    light: "#F6EFFA",
    dark: "#1D1B24",
    shadow: "0 1px 2px rgba(0,0,0,.30), 0 1px 3px 1px rgba(0,0,0,.15)",
  },
  {
    level: 2,
    dp: 3,
    overlayOpacity: 0.08,
    light: "#F2EAF8",
    dark: "#23202A",
    shadow: "0 1px 2px rgba(0,0,0,.30), 0 2px 6px 2px rgba(0,0,0,.15)",
  },
  {
    level: 3,
    dp: 6,
    overlayOpacity: 0.11,
    light: "#EDE5F5",
    dark: "#292531",
    shadow: "0 1px 3px rgba(0,0,0,.30), 0 4px 8px 3px rgba(0,0,0,.15)",
  },
  {
    level: 4,
    dp: 8,
    overlayOpacity: 0.12,
    light: "#ECE3F4",
    dark: "#2B2634",
    shadow: "0 2px 3px rgba(0,0,0,.30), 0 6px 10px 4px rgba(0,0,0,.15)",
  },
  {
    level: 5,
    dp: 12,
    overlayOpacity: 0.14,
    light: "#E9E0F2",
    dark: "#2E2A38",
    shadow: "0 4px 4px rgba(0,0,0,.30), 0 8px 12px 6px rgba(0,0,0,.15)",
  },
] as const;

export const M3_TYPE_SCALE = {
  displayLarge: { size: 57, lineHeight: 64, weight: 400, tracking: -0.25 },
  displayMedium: { size: 45, lineHeight: 52, weight: 400, tracking: 0 },
  displaySmall: { size: 36, lineHeight: 44, weight: 400, tracking: 0 },
  headlineLarge: { size: 32, lineHeight: 40, weight: 400, tracking: 0 },
  headlineMedium: { size: 28, lineHeight: 36, weight: 400, tracking: 0 },
  headlineSmall: { size: 24, lineHeight: 32, weight: 400, tracking: 0 },
  titleLarge: { size: 22, lineHeight: 28, weight: 400, tracking: 0 },
  titleMedium: { size: 16, lineHeight: 24, weight: 500, tracking: 0.15 },
  titleSmall: { size: 14, lineHeight: 20, weight: 500, tracking: 0.1 },
  bodyLarge: { size: 16, lineHeight: 24, weight: 400, tracking: 0.5 },
  bodyMedium: { size: 14, lineHeight: 20, weight: 400, tracking: 0.25 },
  bodySmall: { size: 12, lineHeight: 16, weight: 400, tracking: 0.4 },
  labelLarge: { size: 14, lineHeight: 20, weight: 500, tracking: 0.1 },
  labelMedium: { size: 12, lineHeight: 16, weight: 500, tracking: 0.5 },
  labelSmall: { size: 11, lineHeight: 16, weight: 500, tracking: 0.5 },
} as const;

export type M3TypeRole = keyof typeof M3_TYPE_SCALE;

export const M3_SHAPE = {
  none: "0px",
  extraSmall: "4px",
  extraSmallTop: "4px 4px 0 0",
  small: "8px",
  medium: "12px",
  large: "16px",
  extraLarge: "28px",
  extraLargeTop: "28px 28px 0 0",
  full: "9999px",
} as const;

export const M3_MOTION = {
  easing: {
    emphasized: "cubic-bezier(0.2, 0, 0, 1)",
    emphasizedDecelerate: "cubic-bezier(0.05, 0.7, 0.1, 1)",
    emphasizedAccelerate: "cubic-bezier(0.3, 0, 0.8, 0.15)",
    standard: "cubic-bezier(0.2, 0, 0, 1)",
    standardDecelerate: "cubic-bezier(0, 0, 0, 1)",
    standardAccelerate: "cubic-bezier(0.3, 0, 1, 1)",
    linear: "cubic-bezier(0, 0, 1, 1)",
  },
  duration: {
    short1: 50,
    short2: 100,
    short3: 150,
    short4: 200,
    medium1: 250,
    medium2: 300,
    medium3: 350,
    medium4: 400,
    long1: 450,
    long2: 500,
    long3: 550,
    long4: 600,
    extraLong1: 700,
    extraLong2: 800,
    extraLong3: 900,
    extraLong4: 1000,
  },
} as const;

export type M3DurationName = keyof typeof M3_MOTION.duration;
export type M3EasingName = keyof typeof M3_MOTION.easing;

export const M3_STATE = {
  hover: 0.08,
  focus: 0.1,
  pressed: 0.1,
  dragged: 0.16,
  disabledContent: 0.38,
  disabledContainer: 0.12,
} as const;

export const M3_EASING_VARS: Record<M3EasingName, string> = {
  emphasized: "--md-sys-motion-easing-emphasized",
  emphasizedDecelerate: "--md-sys-motion-easing-emphasized-decelerate",
  emphasizedAccelerate: "--md-sys-motion-easing-emphasized-accelerate",
  standard: "--md-sys-motion-easing-standard",
  standardDecelerate: "--md-sys-motion-easing-standard-decelerate",
  standardAccelerate: "--md-sys-motion-easing-standard-accelerate",
  linear: "--md-sys-motion-easing-linear",
};

export const M3_DURATION_VARS: Record<M3DurationName, string> = {
  short1: "--md-sys-motion-duration-short1",
  short2: "--md-sys-motion-duration-short2",
  short3: "--md-sys-motion-duration-short3",
  short4: "--md-sys-motion-duration-short4",
  medium1: "--md-sys-motion-duration-medium1",
  medium2: "--md-sys-motion-duration-medium2",
  medium3: "--md-sys-motion-duration-medium3",
  medium4: "--md-sys-motion-duration-medium4",
  long1: "--md-sys-motion-duration-long1",
  long2: "--md-sys-motion-duration-long2",
  long3: "--md-sys-motion-duration-long3",
  long4: "--md-sys-motion-duration-long4",
  extraLong1: "--md-sys-motion-duration-extra-long1",
  extraLong2: "--md-sys-motion-duration-extra-long2",
  extraLong3: "--md-sys-motion-duration-extra-long3",
  extraLong4: "--md-sys-motion-duration-extra-long4",
};

/** CSS variable name for a camelCase token key, e.g. onPrimary -> on-primary. */
export function kebabCase(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** Resolves a motion duration; reduced motion collapses to ≤ short1 (50ms). */
export function motionDuration(
  name: M3DurationName,
  reduced = false,
): number {
  const ms = M3_MOTION.duration[name];
  return reduced ? Math.min(ms, M3_MOTION.duration.short1) : ms;
}

/** Reduced motion prefers linear easing (opacity-only feedback). */
export function motionEasing(
  name: M3EasingName,
  reduced = false,
): string {
  if (reduced) return M3_MOTION.easing.linear;
  return M3_MOTION.easing[name];
}

export function colorVar(role: M3ColorRole): string {
  return `--md-sys-color-${kebabCase(role)}`;
}

/** Parses a stored scheme preference. Unknown values mean `system`. */
export function parseSchemePreference(value: unknown): SchemePreference {
  if (typeof value !== "string") return DEFAULT_SCHEME_PREFERENCE;
  const normalized = value.trim().toLowerCase();
  if (normalized === "light" || normalized === "dark" || normalized === "system") {
    return normalized;
  }
  return DEFAULT_SCHEME_PREFERENCE;
}

/**
 * Resolves the concrete scheme. `systemDark` is `true` for a dark OS,
 * `false` for a light OS and `null`/`undefined` when the OS preference is
 * unknown. Unknown always falls back to Light (docs/M3-DESIGN.md §7).
 */
export function resolveScheme(
  preference: SchemePreference,
  systemDark: boolean | null | undefined,
): ResolvedScheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemDark === true ? "dark" : "light";
}

/** Returns true/false for the OS dark preference, or null when unavailable. */
export function detectSystemDark(
  target: Pick<Window, "matchMedia"> | null | undefined = typeof window === "undefined"
    ? null
    : window,
): boolean | null {
  try {
    if (!target || typeof target.matchMedia !== "function") return null;
    const media = target.matchMedia("(prefers-color-scheme: dark)");
    if (typeof media.matches !== "boolean") return null;
    return media.matches;
  } catch {
    return null;
  }
}

function safeStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function cleanupLegacyAppearanceStorage(
  storage: Storage | null | undefined = undefined,
): void {
  const target = safeStorage(storage);
  if (!target) return;
  for (const key of LEGACY_APPEARANCE_STORAGE_KEYS) {
    try {
      target.removeItem(key);
    } catch {
      // Private mode or full storage: ignore.
    }
  }
}

/** Reads only the canonical key; legacy keys are removed, never migrated. */
export function readSchemePreference(
  storage: Storage | null | undefined = undefined,
): SchemePreference {
  const target = safeStorage(storage);
  cleanupLegacyAppearanceStorage(target);
  if (!target) return DEFAULT_SCHEME_PREFERENCE;
  try {
    const raw = target.getItem(SCHEME_STORAGE_KEY);
    if (raw === null) return DEFAULT_SCHEME_PREFERENCE;
    const normalized = raw.trim().toLowerCase();
    if (normalized !== "system" && normalized !== "light" && normalized !== "dark") {
      target.removeItem(SCHEME_STORAGE_KEY);
      return DEFAULT_SCHEME_PREFERENCE;
    }
    const parsed = parseSchemePreference(raw);
    if (raw !== parsed) {
      try {
        target.setItem(SCHEME_STORAGE_KEY, parsed);
      } catch {
        // Storage may be full; the resolved preference still applies.
      }
    }
    return parsed;
  } catch {
    return DEFAULT_SCHEME_PREFERENCE;
  }
}

export function writeSchemePreference(
  preference: SchemePreference,
  storage: Storage | null | undefined = undefined,
): boolean {
  const target = safeStorage(storage);
  if (!target) return false;
  const next = parseSchemePreference(preference);
  try {
    target.setItem(SCHEME_STORAGE_KEY, next);
    return true;
  } catch {
    return false;
  }
}

/** Applies the resolved scheme to the document (colors, meta, theme-color). */
export function applySchemeToDocument(
  doc: Document,
  scheme: ResolvedScheme,
): void {
  const root = doc.documentElement;
  root.setAttribute("data-m3-scheme", scheme);
  root.style.colorScheme = scheme;
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", META_THEME_COLOR[scheme]);
}

/**
 * Pre-paint inline script. Runs before the body paints so there is no flash.
 * Reads only `ppipac.m3.scheme`, defaults to `system`, falls back to light when
 * the OS preference is unavailable, removes every legacy appearance key and
 * updates `<meta name="theme-color">`.
 */
export function schemeBootScript(): string {
  const storageKey = JSON.stringify(SCHEME_STORAGE_KEY);
  const legacyKeys = JSON.stringify(LEGACY_APPEARANCE_STORAGE_KEYS);
  const light = JSON.stringify(META_THEME_COLOR.light);
  const dark = JSON.stringify(META_THEME_COLOR.dark);
  return `(function(){try{var d=document.documentElement;var ls=null;try{ls=window.localStorage}catch(e){}var g=function(k){try{return ls?ls.getItem(k):null}catch(e){return null}};var r=function(k){try{if(ls)ls.removeItem(k)}catch(e){}};var legacy=${legacyKeys};for(var i=0;i<legacy.length;i++)r(legacy[i]);var p=null;var raw=g(${storageKey});if(typeof raw==="string"){var v=raw.trim().toLowerCase();if(v==="light"||v==="dark"||v==="system")p=v}if(p===null)p="system";var darkOS=null;try{if(window.matchMedia){var mq=window.matchMedia("(prefers-color-scheme: dark)");if(typeof mq.matches==="boolean")darkOS=mq.matches}}catch(e){}var s=p==="light"||p==="dark"?p:(darkOS===true?"dark":"light");d.setAttribute("data-m3-scheme",s);try{d.style.colorScheme=s}catch(e){}try{var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute("content",s==="dark"?${dark}:${light})}catch(e){}}catch(e){}})();`;
}
