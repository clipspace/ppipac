import { describe, expect, it } from "vitest";

import {
  APP_ICON_CHOICES,
  DEFAULT_DEVICE_PREFS,
  FEED_DOWNLOAD_POLICIES,
  FEED_INSTAGRAM_KINDS,
  FEED_MODES,
  HAPTIC_STRENGTHS,
  mergeDevicePrefs,
  normalizeAppIconChoice,
  normalizeExperimentalFeed,
  normalizeExperimentalFeedInstagramKind,
  normalizeExperimentalFeedMode,
  normalizeExperimentalFeedPlatforms,
  normalizeExperimentalInstagramFeed,
  normalizeExperimentalTikTokUrls,
  normalizeFeedDownloadPolicy,
  normalizeHapticStrength,
  normalizePinchZoom,
} from "./device-prefs";

describe("device preference values", () => {
  it("keeps every known choice", () => {
    for (const strength of HAPTIC_STRENGTHS) {
      expect(normalizeHapticStrength(strength)).toBe(strength);
    }
    for (const choice of APP_ICON_CHOICES) {
      expect(normalizeAppIconChoice(choice)).toBe(choice);
    }
  });

  it("falls back per key instead of dropping the whole map", () => {
    expect(normalizeHapticStrength("loud")).toBe(DEFAULT_DEVICE_PREFS.haptics);
    expect(normalizeHapticStrength(undefined)).toBe(DEFAULT_DEVICE_PREFS.haptics);
    expect(normalizeAppIconChoice("neon")).toBe(DEFAULT_DEVICE_PREFS.appIcon);
    expect(normalizeAppIconChoice(42)).toBe(DEFAULT_DEVICE_PREFS.appIcon);
  });

  it("merges a stored map over the defaults", () => {
    expect(mergeDevicePrefs({ haptics: "strong" })).toEqual({
      haptics: "strong",
      appIcon: "default",
      pinchZoom: true,
      experimentalInstagramFeed: false,
      experimentalFeed: false,
      experimentalFeedPlatforms: ["instagram"],
      experimentalTikTokUrls: [],
      experimentalFeedDownloadPolicy: "wifi",
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
    });
    expect(mergeDevicePrefs({ haptics: "off", appIcon: "mono" })).toEqual({
      haptics: "off",
      appIcon: "mono",
      pinchZoom: true,
      experimentalInstagramFeed: false,
      experimentalFeed: false,
      experimentalFeedPlatforms: ["instagram"],
      experimentalTikTokUrls: [],
      experimentalFeedDownloadPolicy: "wifi",
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
    });
  });

  it("normalizes the experimental feed preferences", () => {
    expect(DEFAULT_DEVICE_PREFS.experimentalFeed).toBe(false);
    expect(DEFAULT_DEVICE_PREFS.experimentalFeedPlatforms).toEqual([
      "instagram",
    ]);
    expect(DEFAULT_DEVICE_PREFS.experimentalTikTokUrls).toEqual([]);
    expect(DEFAULT_DEVICE_PREFS.experimentalFeedDownloadPolicy).toBe("wifi");
    expect(normalizeExperimentalTikTokUrls(undefined)).toEqual([]);
    expect(
      normalizeExperimentalTikTokUrls([
        " https://www.tiktok.com/@alice/video/42/ ",
        "https://www.tiktok.com/@alice/video/42",
        "https://evil.example/@alice/video/1",
        "https://vm.tiktok.com/ZM8abc123/",
      ]),
    ).toEqual([
      "https://www.tiktok.com/@alice/video/42",
      "https://vm.tiktok.com/ZM8abc123",
    ]);
    expect(normalizeExperimentalFeed(true)).toBe(true);
    expect(normalizeExperimentalFeed("true")).toBe(false);
    expect(normalizeExperimentalFeedPlatforms(["tiktok", "instagram", "x"])).toEqual([
      "instagram",
      "tiktok",
    ]);
    expect(normalizeExperimentalFeedPlatforms([])).toEqual(["instagram"]);
    expect(normalizeExperimentalFeedPlatforms("instagram")).toEqual([
      "instagram",
    ]);
    for (const policy of FEED_DOWNLOAD_POLICIES) {
      expect(normalizeFeedDownloadPolicy(policy)).toBe(policy);
    }
    expect(normalizeFeedDownloadPolicy("mobile")).toBe("wifi");
    expect(normalizeFeedDownloadPolicy(undefined)).toBe("wifi");
    expect(
      mergeDevicePrefs({
        experimentalFeed: true,
        experimentalFeedPlatforms: ["instagram"],
        experimentalFeedDownloadPolicy: "off",
      }),
    ).toMatchObject({
      experimentalFeed: true,
      experimentalFeedPlatforms: ["instagram"],
      experimentalFeedDownloadPolicy: "off",
    });
  });

  it("normalizes the remembered feed tab and ranking mode", () => {
    expect(DEFAULT_DEVICE_PREFS.experimentalFeedInstagramKind).toBe("feed");
    expect(DEFAULT_DEVICE_PREFS.experimentalFeedMode).toBe("forYou");
    for (const kind of FEED_INSTAGRAM_KINDS) {
      expect(normalizeExperimentalFeedInstagramKind(kind)).toBe(kind);
    }
    for (const mode of FEED_MODES) {
      expect(normalizeExperimentalFeedMode(mode)).toBe(mode);
    }
    expect(normalizeExperimentalFeedInstagramKind("reels")).toBe("reels");
    expect(normalizeExperimentalFeedInstagramKind("stories")).toBe("feed");
    expect(normalizeExperimentalFeedInstagramKind(undefined)).toBe("feed");
    expect(normalizeExperimentalFeedInstagramKind(true)).toBe("feed");
    expect(normalizeExperimentalFeedMode("following")).toBe("following");
    expect(normalizeExperimentalFeedMode("popular")).toBe("forYou");
    expect(normalizeExperimentalFeedMode(undefined)).toBe("forYou");
    expect(
      mergeDevicePrefs({
        experimentalFeedInstagramKind: "reels",
        experimentalFeedMode: "following",
      }),
    ).toMatchObject({
      experimentalFeedInstagramKind: "reels",
      experimentalFeedMode: "following",
    });
    expect(
      mergeDevicePrefs({
        experimentalFeedInstagramKind: "stories",
        experimentalFeedMode: 42,
      }),
    ).toMatchObject({
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
    });
  });

  it("normalizes and bounds curated TikTok URLs", () => {
    const many = Array.from(
      { length: 60 },
      (_, index) =>
        `https://www.tiktok.com/@user/video/${1000000000000 + index}`,
    );
    const normalized = normalizeExperimentalTikTokUrls(many);
    expect(normalized).toHaveLength(50);
    expect(normalized[0]).toBe("https://www.tiktok.com/@user/video/1000000000000");
    expect(mergeDevicePrefs({ experimentalTikTokUrls: many }).experimentalTikTokUrls).toHaveLength(50);
    expect(
      mergeDevicePrefs({ experimentalTikTokUrls: "not-an-array" })
        .experimentalTikTokUrls,
    ).toEqual([]);
  });

  it("keeps pinch on unless it was explicitly turned off", () => {
    expect(DEFAULT_DEVICE_PREFS.pinchZoom).toBe(true);
    expect(normalizePinchZoom(undefined)).toBe(true);
    expect(normalizePinchZoom("off")).toBe(true);
    expect(normalizePinchZoom(true)).toBe(true);
    expect(normalizePinchZoom(false)).toBe(false);
    expect(mergeDevicePrefs({ pinchZoom: false }).pinchZoom).toBe(false);
  });

  it("leaves the experimental Instagram feed off unless opted in", () => {
    expect(DEFAULT_DEVICE_PREFS.experimentalInstagramFeed).toBe(false);
    expect(normalizeExperimentalInstagramFeed(undefined)).toBe(false);
    expect(normalizeExperimentalInstagramFeed("true")).toBe(false);
    expect(normalizeExperimentalInstagramFeed(1)).toBe(false);
    expect(normalizeExperimentalInstagramFeed(true)).toBe(true);
    expect(
      mergeDevicePrefs({ experimentalInstagramFeed: true })
        .experimentalInstagramFeed,
    ).toBe(true);
    expect(
      mergeDevicePrefs({ experimentalInstagramFeed: "yes" })
        .experimentalInstagramFeed,
    ).toBe(false);
  });

  it("survives corrupt storage", () => {
    expect(mergeDevicePrefs(null)).toEqual(DEFAULT_DEVICE_PREFS);
    expect(mergeDevicePrefs("not a map")).toEqual(DEFAULT_DEVICE_PREFS);
    expect(mergeDevicePrefs([1, 2, 3])).toEqual(DEFAULT_DEVICE_PREFS);
    expect(mergeDevicePrefs({ haptics: 1, appIcon: {} })).toEqual(
      DEFAULT_DEVICE_PREFS,
    );
  });

  it("does not share the default object with a caller that mutates it", () => {
    const merged = mergeDevicePrefs(null);
    merged.haptics = "off";
    expect(DEFAULT_DEVICE_PREFS.haptics).toBe("medium");
  });
});

describe("reels and stories sound", () => {
  it("stays unset, meaning sound on, until there is a real choice", () => {
    expect(DEFAULT_DEVICE_PREFS.experimentalFeedMuted).toBeUndefined();
    for (const value of ["true", 1, null, undefined]) {
      expect(
        mergeDevicePrefs({ experimentalFeedMuted: value }).experimentalFeedMuted,
      ).toBeUndefined();
    }
  });

  it("keeps an explicit choice across a stored round trip", () => {
    for (const muted of [true, false]) {
      const stored = JSON.stringify(mergeDevicePrefs({ experimentalFeedMuted: muted }));
      expect(mergeDevicePrefs(JSON.parse(stored)).experimentalFeedMuted).toBe(muted);
    }
  });

  it("keeps sound on by default and never resets an explicit choice on reopen", () => {
    // A fresh install has no stored choice, so the viewer opens with sound on.
    const fresh = mergeDevicePrefs(null);
    expect(fresh.experimentalFeedMuted).not.toBe(true);

    // Muting persists and survives closing and reopening the viewer.
    const muted = mergeDevicePrefs({ ...fresh, experimentalFeedMuted: true });
    const afterReopenMuted = mergeDevicePrefs(JSON.parse(JSON.stringify(muted)));
    expect(afterReopenMuted.experimentalFeedMuted).toBe(true);

    // Explicitly unmuting is also a real choice, not a reset to the old
    // session-only "starts muted" state.
    const unmuted = mergeDevicePrefs({
      ...afterReopenMuted,
      experimentalFeedMuted: false,
    });
    const afterReopenUnmuted = mergeDevicePrefs(JSON.parse(JSON.stringify(unmuted)));
    expect(afterReopenUnmuted.experimentalFeedMuted).toBe(false);
  });
});
