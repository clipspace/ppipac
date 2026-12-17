import { describe, expect, it, vi } from "vitest";

import {
  afterGesture,
  allowsBackdropClose,
  closeAction,
  closeDecision,
} from "./close-guard";

describe("closeDecision", () => {
  it("closes when nothing is in the way", () => {
    expect(closeDecision(0, false)).toBe("close");
    expect(closeDecision(1, false)).toBe("close");
  });

  it("waits while a pinch is in flight", () => {
    expect(closeDecision(2, false)).toBe("defer");
    expect(closeDecision(3, false)).toBe("defer");
  });

  it("ignores a request while a close is already running", () => {
    expect(closeDecision(0, true)).toBe("ignore");
    expect(closeDecision(2, true)).toBe("ignore");
  });
});

describe("closeAction", () => {
  it("finishes a close that ran with no fingers on the photo", () => {
    expect(closeAction(0, "closing")).toBe("finish");
  });

  it("defers the unmount while a pinch is still on the photo", () => {
    expect(closeAction(1, "closing")).toBe("defer");
    expect(closeAction(2, "closing")).toBe("defer");
  });

  it("ignores the end of an animation when nothing is closing", () => {
    expect(closeAction(0, "idle")).toBe("ignore");
    expect(closeAction(2, "open")).toBe("ignore");
    expect(closeAction(0, "measuring")).toBe("ignore");
  });
});

describe("allowsBackdropClose", () => {
  it("allows a genuine single-pointer tap", () => {
    expect(allowsBackdropClose(0, 1)).toBe(true);
    expect(allowsBackdropClose(1, 1)).toBe(true);
  });

  it("refuses while a pinch is on the photo", () => {
    expect(allowsBackdropClose(2, 1)).toBe(false);
    expect(allowsBackdropClose(3, 0)).toBe(false);
  });

  it("refuses a tap that was ever multi-touch on the backdrop", () => {
    expect(allowsBackdropClose(0, 2)).toBe(false);
    expect(allowsBackdropClose(1, 2)).toBe(false);
  });
});

describe("afterGesture", () => {
  it("defers navigation or unmount past the gesture callback stack", () => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      afterGesture(() => order.push("deferred"));
      order.push("gesture");
      expect(order).toEqual(["gesture"]);
      vi.runAllTimers();
      expect(order).toEqual(["gesture", "deferred"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("can be cancelled before it runs", () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const cancel = afterGesture(run);
      cancel();
      vi.runAllTimers();
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
