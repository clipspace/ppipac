/**
 * Active ppipac theme facade: pure Material Design 3 baseline tokens from
 * `lib/m3.ts` and `lib/m3-motion.ts`, plus the live scheme store and the
 * backwards-compatible legacy token aliases screens still reference while the
 * M3 sweep lands.
 *
 * No palette, mode or user seed exists here. `colors` is a live Proxy over
 * `m3Colors[activeScheme]`; `createStyles(factory)` returns a style table that
 * rebuilds when the scheme version changes, and `useThemeVersion()` subscribes
 * components so a Light/Dark/System switch and OS color-scheme flips repaint
 * live without a reload.
 */

import { Platform, StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from "react-native";
import { useSyncExternalStore } from "react";

import {
  m3Colors,
  m3Elevation,
  m3Layout,
  m3Media,
  m3Shape,
  m3Spacing,
  m3State,
  m3TypeScale,
  withAlpha,
  type M3Colors,
  type M3Scheme,
  type M3TypeName,
} from "./m3";
import {
  getActiveScheme,
  getSchemePreference,
  getThemeVersion,
  subscribeTheme,
  type SchemePreference,
} from "./scheme";
import { META_GAP } from "./bubble-meta";

export {
  m3,
  m3Colors,
  m3TypeScale,
  m3Shape,
  m3State,
  m3Elevation,
  m3Layout,
  m3Media,
  compositeOverlay,
  withAlpha,
} from "./m3";
export type { M3Colors, M3Scheme, M3TypeName, SchemePreference };

/** Active color roles for the current scheme (live getter). */
export function useM3(): Readonly<M3Colors> {
  useThemeVersion();
  return m3Colors[getActiveScheme()];
}

/** Reactive hook: re-renders the component when the active scheme changes. */
export function useThemeVersion(): number {
  return useSyncExternalStore(subscribeTheme, getThemeVersion, getThemeVersion);
}

/** Current resolved scheme (live binding; also available via hook). */
export function useResolvedScheme(): M3Scheme {
  useThemeVersion();
  return getActiveScheme();
}

export function useSchemePreference(): SchemePreference {
  useThemeVersion();
  return getSchemePreference();
}

/** Re-exported live binding for callers that read scheme at render time. */
export function schemeNow(): M3Scheme {
  return getActiveScheme();
}

/**
 * Non-hook accessor for modules that build imperative values during render.
 * Components should prefer `useM3()` / `colors`.
 */
export function activeColors(): Readonly<M3Colors> {
  return m3Colors[getActiveScheme()];
}

type LegacyKey = keyof LegacyAliasMap;
type LegacyAliasMap = {
  paper: "surface";
  paperRaised: "surfaceContainerLow";
  paperSunk: "surfaceContainer";
  ground: "surface";
  wall: "surface";
  raised: "surfaceContainerLow";
  wash: "surfaceContainerHigh";
  sunk: "surfaceContainer";
  ink: "onSurface";
  text: "onSurface";
  moss: "onSurfaceVariant";
  muted: "onSurfaceVariant";
  mutedStrong: "onSurfaceVariant";
  signal: "primary";
  accent: "primary";
  accentInk: "onPrimary";
  accentDim: "primary";
  danger: "error";
  success: "primary";
  rule: "outlineVariant";
  ruleStrong: "outline";
  edge: "outline";
  highlight: "secondaryContainer";
  highlightStrong: "secondaryContainer";
  bubbleIn: "surfaceContainerHigh";
  bubbleInText: "onSurface";
  bubbleOut: "primaryContainer";
  bubbleOutText: "onPrimaryContainer";
  link: "primary";
  linkOut: "onPrimaryContainer";
  meta: "onSurfaceVariant";
  metaOut: "onPrimaryContainer";
  list: "surface";
  skeleton: "surfaceContainerHighest";
  tintSoft: "surfaceContainerHigh";
  tintSolid: "surfaceContainerLowest";
  sheen: "surfaceBright";
  accentTint15: "secondaryContainer";
  shell: "surfaceContainer";
  shellText: "onSurface";
  shellStrong: "onSurface";
  shellLine: "outlineVariant";
  spine: "surface";
  spineInk: "onSurface";
  spineSoft: "onSurfaceVariant";
  spineSignal: "primary";
};

const LEGACY_ALIASES: Record<LegacyKey, keyof M3Colors> = {
  paper: "surface",
  paperRaised: "surfaceContainerLow",
  paperSunk: "surfaceContainer",
  ground: "surface",
  wall: "surface",
  raised: "surfaceContainerLow",
  wash: "surfaceContainerHigh",
  sunk: "surfaceContainer",
  ink: "onSurface",
  text: "onSurface",
  moss: "onSurfaceVariant",
  muted: "onSurfaceVariant",
  mutedStrong: "onSurfaceVariant",
  signal: "primary",
  accent: "primary",
  accentInk: "onPrimary",
  accentDim: "primary",
  danger: "error",
  success: "primary",
  rule: "outlineVariant",
  ruleStrong: "outline",
  edge: "outline",
  highlight: "secondaryContainer",
  highlightStrong: "secondaryContainer",
  bubbleIn: "surfaceContainerHigh",
  bubbleInText: "onSurface",
  bubbleOut: "primaryContainer",
  bubbleOutText: "onPrimaryContainer",
  link: "primary",
  linkOut: "onPrimaryContainer",
  meta: "onSurfaceVariant",
  metaOut: "onPrimaryContainer",
  list: "surface",
  skeleton: "surfaceContainerHighest",
  tintSoft: "surfaceContainerHigh",
  tintSolid: "surfaceContainerLowest",
  sheen: "surfaceBright",
  accentTint15: "secondaryContainer",
  shell: "surfaceContainer",
  shellText: "onSurface",
  shellStrong: "onSurface",
  shellLine: "outlineVariant",
  spine: "surface",
  spineInk: "onSurface",
  spineSoft: "onSurfaceVariant",
  spineSignal: "primary",
};

export type ThemeColors = Readonly<M3Colors> &
  Readonly<Record<LegacyKey | "transparent", string>>;

function resolveColor(prop: string): string | undefined {
  const c = m3Colors[getActiveScheme()] as unknown as Record<string, string>;
  if (prop === "transparent") return "transparent";
  if (prop in c) return c[prop];
  const alias = (LEGACY_ALIASES as Record<string, keyof M3Colors>)[prop];
  return alias ? c[alias] : undefined;
}

/**
 * Live token color map. Includes the canonical M3 role names plus the legacy
 * aliases used by the final sweep; every value comes from `lib/m3.ts`.
 */
export const colors = new Proxy({} as ThemeColors, {
  get(_target, prop) {
    if (typeof prop !== "string") return undefined;
    return resolveColor(prop);
  },
  has(_target, prop) {
    return typeof prop === "string" && resolveColor(prop) !== undefined;
  },
  ownKeys() {
    return Object.keys(m3Colors[getActiveScheme()]);
  },
  getOwnPropertyDescriptor(_target, prop) {
    if (typeof prop === "string" && resolveColor(prop) !== undefined) {
      return { enumerable: true, configurable: true, value: resolveColor(prop) };
    }
    return undefined;
  },
});

/** M3 typography family: system Roboto on Android, system SF on iOS. */
const SYSTEM_FONT =
  typeof Platform !== "undefined" && typeof Platform.select === "function"
    ? (Platform.select({
        android: "Roboto",
        ios: "System",
        default: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      }) ?? "sans-serif")
    : "sans-serif";

/**
 * Legacy font key map. Values are one family because M3 typography is carried
 * by the type scale + fontWeight; new code should use `AppText` or
 * `m3TypeScale`, not these keys.
 */
export const fonts = {
  display: SYSTEM_FONT,
  displayBold: SYSTEM_FONT,
  displayRegular: SYSTEM_FONT,
  ui: SYSTEM_FONT,
  uiMedium: SYSTEM_FONT,
  uiSemibold: SYSTEM_FONT,
  uiBold: SYSTEM_FONT,
  reading: SYSTEM_FONT,
  readingItalic: SYSTEM_FONT,
  readingMedium: SYSTEM_FONT,
  family: SYSTEM_FONT,
} as const;

/** Legacy numeric scale derived from the M3 type scale. */
export const type = {
  micro: m3TypeScale.bodySmall.size,
  meta: m3TypeScale.bodyMedium.size,
  ui: m3TypeScale.bodyMedium.size,
  body: m3TypeScale.bodyLarge.size,
  message: m3TypeScale.bodyLarge.size,
  section: m3TypeScale.titleLarge.size,
  title: m3TypeScale.headlineMedium.size,
  display: m3TypeScale.displaySmall.size,
} as const;

export const space = m3Spacing;

/**
 * Shape ladder from the M3 spec plus legacy aliases:
 * none 0, extraSmall 4, small 8, medium 12, large 16, extraLarge 28, full.
 */
export const radius = {
  none: m3Shape.none,
  extraSmall: m3Shape.extraSmall,
  small: m3Shape.small,
  medium: m3Shape.medium,
  large: m3Shape.large,
  extraLarge: m3Shape.extraLarge,
  full: m3Shape.full,
  /* legacy names used by the remaining screen sweep */
  compact: m3Shape.small,
  control: m3Shape.medium,
  card: m3Shape.medium,
  sheet: m3Shape.extraLarge,
  pill: m3Shape.full,
} as const;

export const rules = {
  line: StyleSheet.hairlineWidth,
  visible: 1,
} as const;

export const layout = {
  screenPadding: 16,
  touch: m3Layout.touchTarget,
  composerMinHeight: m3Layout.fieldHeight,
} as const;

/* -------------------------------------------------------------------------- */
/* Chat bubble / chrome / dock compatibility tokens (all live M3 roles)      */
/* -------------------------------------------------------------------------- */

export interface BubbleTokens {
  bubbleRadius: number;
  tailRadius: number;
  padX: number;
  padY: number;
  padBottom: number;
  incomingColor: string;
  outgoingColor: string;
  incomingQuoteColor: string;
  outgoingQuoteColor: string;
  incomingText: string;
  outgoingText: string;
  incomingLink: string;
  outgoingLink: string;
  incomingMeta: string;
  outgoingMeta: string;
  senderNameColor: string;
  chipColor: string;
  chipText: string;
  wallColor: string;
  timestamp: "inline" | "stacked";
}

export interface ChromeTokens {
  scheme: M3Scheme;
  listColor: string;
  listPressed: string;
  unreadBadge: string;
  unreadBadgeText: string;
  composerColor: string;
  composerRadius: number;
  sendColor: string;
  sendInk: string;
  chipColor: string;
  chipInk: string;
  chipActive: string;
  chipActiveInk: string;
}

export interface DockTokens {
  surface: string;
  border: string;
  pill: string;
  activeIcon: string;
  inactiveIcon: string;
  activeLabel: string;
}

function makeBubbleTokens(): BubbleTokens {
  const c = m3Colors[getActiveScheme()];
  return {
    bubbleRadius: m3Shape.large,
    tailRadius: m3Shape.extraSmall,
    padX: 12,
    padY: m3Shape.small,
    padBottom: 10,
    incomingColor: c.surfaceContainerHigh,
    outgoingColor: c.primaryContainer,
    incomingQuoteColor: withAlpha(c.onSurface, 0.06),
    outgoingQuoteColor: withAlpha(c.onPrimaryContainer, 0.08),
    incomingText: c.onSurface,
    outgoingText: c.onPrimaryContainer,
    incomingLink: c.primary,
    outgoingLink: c.onPrimaryContainer,
    incomingMeta: c.onSurfaceVariant,
    outgoingMeta: c.onPrimaryContainer,
    senderNameColor: c.primary,
    chipColor: c.surfaceContainerHigh,
    chipText: c.onSurface,
    wallColor: c.surface,
    timestamp: "inline",
  };
}

function makeChromeTokens(): ChromeTokens {
  const s = getActiveScheme();
  const c = m3Colors[s];
  return {
    scheme: s,
    listColor: c.surface,
    listPressed: c.surfaceContainerHigh,
    unreadBadge: c.secondaryContainer,
    unreadBadgeText: c.onSecondaryContainer,
    composerColor: c.surfaceContainerHigh,
    composerRadius: m3Shape.extraLarge,
    sendColor: c.primary,
    sendInk: c.onPrimary,
    chipColor: c.surface,
    chipInk: c.onSurfaceVariant,
    chipActive: c.secondaryContainer,
    chipActiveInk: c.onSecondaryContainer,
  };
}

function makeDockTokens(): DockTokens {
  const c = m3Colors[getActiveScheme()];
  return {
    surface: c.surfaceContainer,
    border: c.outlineVariant,
    pill: c.secondaryContainer,
    activeIcon: c.onSecondaryContainer,
    inactiveIcon: c.onSurfaceVariant,
    activeLabel: c.onSurface,
  };
}

function liveObject<T extends object>(factory: () => T): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      return (factory() as Record<string, unknown>)[prop];
    },
    has(_target, prop) {
      return typeof prop === "string" && prop in factory();
    },
    ownKeys() {
      return Object.keys(factory());
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === "string" && prop in factory()) {
        return {
          enumerable: true,
          configurable: true,
          value: (factory() as Record<string, unknown>)[prop],
        };
      }
      return undefined;
    },
  });
}

export const bubbleTokens: BubbleTokens = liveObject(makeBubbleTokens);
export const chromeTokens: ChromeTokens = liveObject(makeChromeTokens);
export const dockTokens: DockTokens = liveObject(makeDockTokens);

export const bubble = {
  radius: m3Shape.large,
  tail: m3Shape.extraSmall,
} as const;


const AVATAR_ROLE_PAIRS = [
  ["primaryContainer", "onPrimaryContainer"],
  ["secondaryContainer", "onSecondaryContainer"],
  ["tertiaryContainer", "onTertiaryContainer"],
  ["surfaceContainerHigh", "onSurface"],
] as const;

/** Rounded-initial avatar roles from the M3 baseline palette (stable per id). */
export function avatarColorsForKey(key: string): {
  backgroundColor: string;
  color: string;
} {
  let hash = 2_166_136_261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  const pair =
    AVATAR_ROLE_PAIRS[(hash >>> 0) % AVATAR_ROLE_PAIRS.length] ??
    AVATAR_ROLE_PAIRS[0];
  const palette = m3Colors[getActiveScheme()];
  const [container, content] = pair;
  return {
    backgroundColor: palette[container],
    color: palette[content],
  };
}

export const sheetBackground = liveObject(() => ({
  backgroundColor: m3Colors[getActiveScheme()].surfaceContainerLow,
}));

/* -------------------------------------------------------------------------- */
/* Structural variant (fixed M3 geometry; kept while components migrate)      */
/* -------------------------------------------------------------------------- */

export interface Variant {
  "bubble.radius": number;
  "bubble.maxWidthPct": number;
  "bubble.padding": { x: number; top: number; bottom: number };
  "bubble.tail": "corner" | "none";
  "bubble.lineHeight": number;
  "meta.inline": boolean;
  "meta.gutter": number;
  "meta.tickColor": "accent" | "read";
  "meta.everyBubble": boolean;
  "separator.style": "rules" | "chip" | "text";
  "row.height": number;
  "row.avatar": number;
  "row.inset": number;
  "row.unread": number;
  "row.unreadPlacement": "preview" | "under-time" | "dot";
  "row.divider": boolean;
  "row.nameSize": number;
  "row.previewSize": number;
  "row.timeSize": number;
  "row.unreadTime": boolean;
  "row.senderPrefix": boolean;
  "row.entrance": boolean;
  "header.kind": "search" | "title";
  "chip.height": number;
  "chip.gap": number;
  "composer.shape": "pill" | "box";
  "composer.pillHeight": number;
  "composer.actionSize": number;
  "composer.lineHeight": number;
}

export const variant: Variant = Object.freeze({
  "bubble.radius": m3Shape.large,
  "bubble.maxWidthPct": 82,
  "bubble.padding": { x: 12, top: m3Shape.small, bottom: 10 },
  "bubble.tail": "corner",
  "bubble.lineHeight": m3TypeScale.bodyLarge.lineHeight,
  "meta.inline": true,
  "meta.gutter": META_GAP,
  "meta.tickColor": "accent",
  "meta.everyBubble": false,
  "separator.style": "rules",
  "row.height": m3Layout.listRowTwoLine,
  "row.avatar": 48,
  "row.inset": 16,
  "row.unread": 20,
  "row.unreadPlacement": "preview",
  "row.divider": true,
  "row.nameSize": m3TypeScale.titleMedium.size,
  "row.previewSize": m3TypeScale.bodyMedium.size,
  "row.timeSize": m3TypeScale.labelSmall.size,
  "row.unreadTime": false,
  "row.senderPrefix": false,
  "row.entrance": true,
  "header.kind": "search",
  "chip.height": m3Layout.chipHeight,
  "chip.gap": 8,
  "composer.shape": "pill",
  "composer.pillHeight": 48,
  "composer.actionSize": 48,
  "composer.lineHeight": m3TypeScale.bodyLarge.lineHeight,
});

export function useVariant(): Variant {
  return variant;
}

/** Active scheme live binding for render reads (`scheme`). */
export { activeScheme as scheme } from "./scheme";
export { getActiveScheme };

/**
 * Build a style table that rebuilds whenever the scheme version changes.
 * Use in place of module-scope `StyleSheet.create({...})` so theme colors
 * repaint live.
 */
type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function createStyles<
  T extends NamedStyles<T> | NamedStyles<Record<string, unknown>>,
>(factory: () => T & NamedStyles<Record<string, unknown>>): T {
  let builtVersion = -1;
  let built: T | null = null;
  const ensure = () => {
    const current = getThemeVersion();
    if (!built || builtVersion !== current) {
      built = StyleSheet.create(factory() as T);
      builtVersion = current;
    }
    return built;
  };
  return new Proxy({} as T, {
    get(_target, prop, receiver) {
      return Reflect.get(ensure() as object, prop, receiver);
    },
    has(_target, prop) {
      return prop in (ensure() as object);
    },
    ownKeys() {
      return Reflect.ownKeys(ensure() as object);
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(ensure() as object, prop);
    },
  });
}
