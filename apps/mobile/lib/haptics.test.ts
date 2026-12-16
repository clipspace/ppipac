/**
 * The one decision every haptic goes through: the Settings strength picks the
 * expo-haptics impact style, Off silences everything, and notifications keep
 * their own pattern because expo-haptics has no strength for them.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
  NotificationFeedbackType: { Success: "success", Warning: "warning" },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
  selectionAsync: vi.fn(async () => {}),
}));

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));

vi.mock("./local-prefs", () => ({
  getDevicePrefs: () => ({ haptics: "medium", appIcon: "default" }),
  ensureDevicePrefs: async () => {},
}));

import { hapticFor, type HapticEvent } from "./haptics";

const EVENTS: HapticEvent[] = [
  "tap",
  "confirm",
  "success",
  "warning",
  "selection",
];

describe("hapticFor", () => {
  it("plays nothing when the setting is Off", () => {
    for (const event of EVENTS) {
      expect(hapticFor("off", event)).toEqual({ kind: "none" });
    }
  });

  it("maps Light, Medium and Strong to expo-haptics impacts", () => {
    expect(hapticFor("light", "tap")).toEqual({ kind: "impact", impact: "light" });
    expect(hapticFor("medium", "tap")).toEqual({
      kind: "impact",
      impact: "medium",
    });
    expect(hapticFor("strong", "confirm")).toEqual({
      kind: "impact",
      impact: "heavy",
    });
  });

  it("keeps notification and selection patterns at every non-off strength", () => {
    for (const strength of ["light", "medium", "strong"] as const) {
      expect(hapticFor(strength, "success")).toEqual({
        kind: "notification",
        notification: "success",
      });
      expect(hapticFor(strength, "warning")).toEqual({
        kind: "notification",
        notification: "warning",
      });
      expect(hapticFor(strength, "selection")).toEqual({ kind: "selection" });
    }
  });

  it("defaults to a plain tap", () => {
    expect(hapticFor("medium")).toEqual({ kind: "impact", impact: "medium" });
  });
});
