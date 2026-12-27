import { beforeEach, describe, expect, it } from "vitest";

import {
  claimNotificationResponse,
  isAppUnlockedForNotifications,
  resetNotificationHandledForTests,
  setAppUnlockedForNotifications,
} from "./notification-handled";

beforeEach(() => {
  resetNotificationHandledForTests();
});

describe("shared notification response claim", () => {
  it("lets only the first path through for a replayed response", () => {
    expect(claimNotificationResponse("a:1:reply:hello")).toBe(true);
    // Listener + headless task or last-response replay see the same key.
    expect(claimNotificationResponse("a:1:reply:hello")).toBe(false);
    expect(claimNotificationResponse("a:1:reply:other")).toBe(true);
  });

  it("keeps recently seen keys bounded", () => {
    for (let index = 0; index < 100; index++) {
      expect(claimNotificationResponse(`key-${index}`)).toBe(true);
    }
    // The newest key stays live; the oldest was evicted.
    expect(claimNotificationResponse("key-99")).toBe(false);
    expect(claimNotificationResponse("key-0")).toBe(true);
  });
});

describe("app-unlocked flag for the headless task", () => {
  it("starts locked and follows the live auth status", () => {
    expect(isAppUnlockedForNotifications()).toBe(false);
    setAppUnlockedForNotifications(true);
    expect(isAppUnlockedForNotifications()).toBe(true);
    setAppUnlockedForNotifications(false);
    expect(isAppUnlockedForNotifications()).toBe(false);
  });
});
