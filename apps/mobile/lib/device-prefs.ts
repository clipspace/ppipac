/**
 * Device-local preferences: they describe this phone, not the account, so they
 * never travel to the server (unlike the preferences in `@ppipac/contracts`).
 *
 * Pure decisions live here so the settings screen, the haptics wrapper and the
 * storage layer agree on the allowed values and the defaults, and so they can
 * be tested without a renderer.
 */

import type { FeedPlatform } from "./experimental-feed";
import type { InstagramFeedKind } from "./experimental-feed-source";
import type { FeedMode } from "./feed-mix";
import { normalizeTikTokUrlList } from "./tiktok-feed";

/** How much haptic feedback a direct interaction gives. */
export type HapticStrength = "off" | "light" | "medium" | "strong";

/** Which launcher icon the app wears. Android only; iOS keeps its own icon. */
export type AppIconChoice = "default" | "brass" | "mono";

/** Experimental feed download policy; downloading itself arrives later. */
export type FeedDownloadPolicy = "off" | "wifi" | "always";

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
   * Experimental multi-platform feed: adds the dock entry and the mixed feed.
   * Off by default and device-local.
   */
  experimentalFeed: boolean;
  /** Platforms chosen for the mixed feed. At least one is always kept. */
  experimentalFeedPlatforms: FeedPlatform[];
  /**
   * Curated device-local TikTok video URLs for the mixed feed (bounds: 50
   * normalized unique links). Full TikTok discovery arrives later.
   */
  experimentalTikTokUrls: string[];
  /** Intended download policy for feed media; enforced in a later phase. */
  experimentalFeedDownloadPolicy: FeedDownloadPolicy;
  /** Last Instagram tab the user picked in the feed (Feed or Reels). */
  experimentalFeedInstagramKind: InstagramFeedKind;
  /** Last ranking mode the user picked in the feed. */
  experimentalFeedMode: FeedMode;
  /**
   * Sound choice shared by reels and stories; absent until the person presses
   * the sound button, which means sound on. The old session-only "starts
   * muted" state was never stored, so it cannot leak in here.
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

export const FEED_DOWNLOAD_POLICIES: readonly FeedDownloadPolicy[] = [
  "off",
  "wifi",
  "always",
];

export const FEED_PLATFORM_CHOICES: readonly FeedPlatform[] = [
  "instagram",
  "tiktok",
];

export const FEED_INSTAGRAM_KINDS: readonly InstagramFeedKind[] = [
  "feed",
  "reels",
];

export const FEED_MODES: readonly FeedMode[] = ["forYou", "following"];

/** Medium: a noticeable tick without turning every tap into a buzz. */
export const DEFAULT_DEVICE_PREFS: DevicePrefs = {
  haptics: "medium",
  appIcon: "default",
  pinchZoom: true,
  experimentalInstagramFeed: false,
  experimentalFeed: false,
  experimentalFeedPlatforms: ["instagram"],
  experimentalTikTokUrls: [],
  experimentalFeedDownloadPolicy: "wifi",
  experimentalFeedInstagramKind: "feed",
  experimentalFeedMode: "forYou",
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

/** The mixed-feed dock entry stays off unless explicitly opted in. */
export function normalizeExperimentalFeed(value: unknown): boolean {
  return value === true;
}

/** Keep known platforms in canonical order; an empty choice falls back to Instagram. */
export function normalizeExperimentalFeedPlatforms(
  value: unknown,
): FeedPlatform[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_DEVICE_PREFS.experimentalFeedPlatforms];
  }
  const chosen = new Set<FeedPlatform>();
  for (const entry of value) {
    if (entry === "instagram" || entry === "tiktok") chosen.add(entry);
  }
  const ordered = FEED_PLATFORM_CHOICES.filter((platform) =>
    chosen.has(platform),
  );
  return ordered.length > 0 ? ordered : ["instagram"];
}

/** Curated TikTok URLs: valid TikTok video links, unique, capped at 50. */
export function normalizeExperimentalTikTokUrls(value: unknown): string[] {
  return normalizeTikTokUrlList(value);
}

export function normalizeFeedDownloadPolicy(
  value: unknown,
): FeedDownloadPolicy {
  return FEED_DOWNLOAD_POLICIES.includes(value as FeedDownloadPolicy)
    ? (value as FeedDownloadPolicy)
    : DEFAULT_DEVICE_PREFS.experimentalFeedDownloadPolicy;
}

/** Remembered Instagram tab: only Feed or Reels, defaulting to Feed. */
export function normalizeExperimentalFeedInstagramKind(
  value: unknown,
): InstagramFeedKind {
  return FEED_INSTAGRAM_KINDS.includes(value as InstagramFeedKind)
    ? (value as InstagramFeedKind)
    : DEFAULT_DEVICE_PREFS.experimentalFeedInstagramKind;
}

/** Remembered ranking mode: only For you or Following, defaulting to For you. */
export function normalizeExperimentalFeedMode(value: unknown): FeedMode {
  return FEED_MODES.includes(value as FeedMode)
    ? (value as FeedMode)
    : DEFAULT_DEVICE_PREFS.experimentalFeedMode;
}

/**
 * Defaults overlaid with whatever the stored JSON still has valid. A missing,
 * corrupt or older value falls back per key instead of dropping the whole map.
 */
export function mergeDevicePrefs(value: unknown): DevicePrefs {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      ...DEFAULT_DEVICE_PREFS,
      experimentalFeedPlatforms: [
        ...DEFAULT_DEVICE_PREFS.experimentalFeedPlatforms,
      ],
      experimentalTikTokUrls: [
        ...DEFAULT_DEVICE_PREFS.experimentalTikTokUrls,
      ],
    };
  }
  const record = value as Record<string, unknown>;
  return {
    haptics: normalizeHapticStrength(record.haptics),
    appIcon: normalizeAppIconChoice(record.appIcon),
    pinchZoom: normalizePinchZoom(record.pinchZoom),
    experimentalInstagramFeed: normalizeExperimentalInstagramFeed(
      record.experimentalInstagramFeed,
    ),
    experimentalFeed: normalizeExperimentalFeed(record.experimentalFeed),
    experimentalFeedPlatforms: normalizeExperimentalFeedPlatforms(
      record.experimentalFeedPlatforms,
    ),
    experimentalTikTokUrls: normalizeExperimentalTikTokUrls(
      record.experimentalTikTokUrls,
    ),
    experimentalFeedDownloadPolicy: normalizeFeedDownloadPolicy(
      record.experimentalFeedDownloadPolicy,
    ),
    experimentalFeedInstagramKind: normalizeExperimentalFeedInstagramKind(
      record.experimentalFeedInstagramKind,
    ),
    experimentalFeedMode: normalizeExperimentalFeedMode(
      record.experimentalFeedMode,
    ),
    ...(typeof record.experimentalFeedMuted === "boolean"
      ? { experimentalFeedMuted: record.experimentalFeedMuted }
      : {}),
  };
}
