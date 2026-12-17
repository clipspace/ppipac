//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  REPLY_SWIPE_GIVE,
  REPLY_SWIPE_THRESHOLD,
  replySide,
  replySwipeDecision,
  replySwipeOffset,
} from "./swipe";

describe("reply swipe decision", () => {
  it("arms on the reply side past the threshold", () => {
    expect(replySwipeDecision(74, 0, 64, "ltr")).toBe("arm");
  });

  it("arms exactly at the threshold", () => {
    expect(replySwipeDecision(64, 0, 64, "ltr")).toBe("arm");
    expect(replySwipeDecision(63.9, 0, 64, "ltr")).toBe("hold");
  });

  it("holds while the drag is on the reply side but too short", () => {
    expect(replySwipeDecision(30, 0, 64, "ltr")).toBe("hold");
  });

  it("ignores the opposite direction, however far it goes", () => {
    expect(replySwipeDecision(-70, 0, 64, "ltr")).toBe("ignore");
    expect(replySwipeDecision(-5_000, 0, 64, "ltr")).toBe("ignore");
    expect(replySwipeDecision(5_000, 0, 64, "rtl")).toBe("ignore");
  });

  it("ignores a drag that travels further vertically than horizontally", () => {
    expect(replySwipeDecision(70, 120, 64, "ltr")).toBe("ignore");
    expect(replySwipeDecision(70, -120, 64, "ltr")).toBe("ignore");
    expect(replySwipeDecision(-70, 120, 64, "rtl")).toBe("ignore");
  });

  it("ignores a purely vertical drag", () => {
    expect(replySwipeDecision(0, 300, 64, "ltr")).toBe("ignore");
  });

  it("mirrors for a right-to-left layout", () => {
    expect(replySide("ltr")).toBe(1);
    expect(replySide("rtl")).toBe(-1);
    expect(replySwipeDecision(-74, 0, 64, "rtl")).toBe("arm");
    expect(replySwipeDecision(-64, 0, 64, "rtl")).toBe("arm");
    expect(replySwipeDecision(-30, 0, 64, "rtl")).toBe("hold");
    expect(replySwipeDecision(74, 0, 64, "rtl")).toBe("ignore");
  });
});

describe("reply swipe offset", () => {
  it("does not move the row on the wrong side", () => {
    expect(replySwipeOffset(-400, 0, 64, "ltr")).toBe(0);
    expect(replySwipeOffset(400, 0, 64, "rtl")).toBe(0);
  });

  it("follows the finger on the reply side, capped past the threshold", () => {
    expect(replySwipeOffset(30, 0, 64, "ltr")).toBe(30);
    expect(replySwipeOffset(400, 0, 64, "ltr")).toBe(88);
    expect(replySwipeOffset(-400, 0, 64, "rtl")).toBe(-88);
  });

  it("returns to rest when the drag turns vertical", () => {
    expect(replySwipeOffset(70, 200, 64, "ltr")).toBe(0);
  });
});

describe("threshold export", () => {
  it("stays a deliberate gesture", () => {
    expect(REPLY_SWIPE_THRESHOLD).toBeGreaterThanOrEqual(56);
  });
});

describe("worklet constant pins", () => {
  // The worklets inline these as literals because module constants in worklet
  // default parameters are unbound on the UI runtime.
  it("matches the literals in replySwipeDecision/replySwipeOffset", () => {
    expect(REPLY_SWIPE_THRESHOLD).toBe(64);
    expect(REPLY_SWIPE_GIVE).toBe(24);
  });
});
