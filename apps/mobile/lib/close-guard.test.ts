import { describe, expect, it } from "vitest";

import { allowsBackdropClose, closeDecision } from "./close-guard";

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
