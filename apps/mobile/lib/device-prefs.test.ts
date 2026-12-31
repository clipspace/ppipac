import { describe, expect, it } from "vitest";

import {
  APP_ICON_CHOICES,
  DEFAULT_DEVICE_PREFS,
  HAPTIC_STRENGTHS,
  mergeDevicePrefs,
  normalizeAppIconChoice,
  normalizeExperimentalInstagramFeed,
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
    });
    expect(mergeDevicePrefs({ haptics: "off", appIcon: "mono" })).toEqual({
      haptics: "off",
      appIcon: "mono",
      pinchZoom: true,
      experimentalInstagramFeed: false,
    });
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

describe("reels sound", () => {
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
      const stored = JSON.stringify(
        mergeDevicePrefs({ experimentalFeedMuted: muted }),
      );
      expect(mergeDevicePrefs(JSON.parse(stored)).experimentalFeedMuted).toBe(
        muted,
      );
    }
  });

  it("keeps sound on by default and never resets an explicit choice on reopen", () => {
    const fresh = mergeDevicePrefs(null);
    expect(fresh.experimentalFeedMuted).not.toBe(true);

    const muted = mergeDevicePrefs({ ...fresh, experimentalFeedMuted: true });
    const afterReopenMuted = mergeDevicePrefs(
      JSON.parse(JSON.stringify(muted)),
    );
    expect(afterReopenMuted.experimentalFeedMuted).toBe(true);

    const unmuted = mergeDevicePrefs({
      ...afterReopenMuted,
      experimentalFeedMuted: false,
    });
    const afterReopenUnmuted = mergeDevicePrefs(
      JSON.parse(JSON.stringify(unmuted)),
    );
    expect(afterReopenUnmuted.experimentalFeedMuted).toBe(false);
  });
});
