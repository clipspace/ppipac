/**
 * Device-local preferences: they describe this phone, not the account, so they
 * never travel to the server (unlike the preferences in `@ppipac/contracts`).
 *
 * Pure decisions live here so the settings screen, the haptics wrapper and the
 * storage layer agree on the allowed values and the defaults, and so they can
 * be tested without a renderer.
 */

/** How much haptic feedback a direct interaction gives. */
export type HapticStrength = "off" | "light" | "medium" | "strong";

/** Which launcher icon the app wears. Android only; iOS keeps its own icon. */
export type AppIconChoice = "default" | "brass" | "mono";

export interface DevicePrefs {
  haptics: HapticStrength;
  appIcon: AppIconChoice;
  /**
   * Whether the photo viewers mount the pinch gesture. Off leaves double-tap
   * zoom working, so a native pinch crash can be isolated without losing zoom.
   */
  pinchZoom: boolean;
  /**
   * Experimental: browse Instagram posts and reels inside ppipac. Off by
   * default. Device-local until the server grows a matching preference key.
   */
  experimentalInstagramFeed: boolean;
  /**
   * Sound choice shared by reels; absent until the person presses the sound
   * button, which means sound on. Never reset by opening, closing or switching
   * accounts.
   */
  experimentalFeedMuted?: boolean;
}

export const HAPTIC_STRENGTHS: readonly HapticStrength[] = [
  "off",
  "light",
  "medium",
  "strong",
];

export const APP_ICON_CHOICES: readonly AppIconChoice[] = [
  "default",
  "brass",
  "mono",
];

/** Medium: a noticeable tick without turning every tap into a buzz. */
export const DEFAULT_DEVICE_PREFS: DevicePrefs = {
  haptics: "medium",
  appIcon: "default",
  pinchZoom: true,
  experimentalInstagramFeed: false,
};

export function normalizeHapticStrength(value: unknown): HapticStrength {
  return HAPTIC_STRENGTHS.includes(value as HapticStrength)
    ? (value as HapticStrength)
    : DEFAULT_DEVICE_PREFS.haptics;
}

export function normalizeAppIconChoice(value: unknown): AppIconChoice {
  return APP_ICON_CHOICES.includes(value as AppIconChoice)
    ? (value as AppIconChoice)
    : DEFAULT_DEVICE_PREFS.appIcon;
}

/** Anything but an explicit `false` keeps pinch on: the safe, capable default. */
export function normalizePinchZoom(value: unknown): boolean {
  return value === false ? false : DEFAULT_DEVICE_PREFS.pinchZoom;
}

/** Experimental features stay off unless the stored map explicitly opts in. */
export function normalizeExperimentalInstagramFeed(value: unknown): boolean {
  return value === true;
}

/**
 * Defaults overlaid with whatever the stored JSON still has valid. A missing,
 * corrupt or older value falls back per key instead of dropping the whole map.
 */
export function mergeDevicePrefs(value: unknown): DevicePrefs {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_DEVICE_PREFS };
  }
  const record = value as Record<string, unknown>;
  return {
    haptics: normalizeHapticStrength(record.haptics),
    appIcon: normalizeAppIconChoice(record.appIcon),
    pinchZoom: normalizePinchZoom(record.pinchZoom),
    experimentalInstagramFeed: normalizeExperimentalInstagramFeed(
      record.experimentalInstagramFeed,
    ),
    ...(typeof record.experimentalFeedMuted === "boolean"
      ? { experimentalFeedMuted: record.experimentalFeedMuted }
      : {}),
  };
}
