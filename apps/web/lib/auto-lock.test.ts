//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { autoLockDelayMs, isAutoLockDue } from "./auto-lock";

const MINUTE = 60_000;

describe("auto-lock timing", () => {
  it("treats 0 and invalid values as disabled", () => {
    expect(autoLockDelayMs(0)).toBeNull();
    expect(autoLockDelayMs(-5)).toBeNull();
    expect(autoLockDelayMs(Number.NaN)).toBeNull();
    expect(autoLockDelayMs(undefined)).toBeNull();
    expect(autoLockDelayMs("15")).toBeNull();
  });

  it("converts minutes to milliseconds and caps at a day", () => {
    expect(autoLockDelayMs(15)).toBe(15 * MINUTE);
    expect(autoLockDelayMs(5000)).toBe(24 * 60 * MINUTE);
    expect(autoLockDelayMs(1440)).toBe(24 * 60 * MINUTE);
    expect(autoLockDelayMs(1.9)).toBe(MINUTE);
  });

  it("treats a positive fraction under one minute as disabled, not instant", () => {
    expect(autoLockDelayMs(0.5)).toBeNull();
    expect(autoLockDelayMs(0.99)).toBeNull();
  });

  it("is due exactly at the boundary, not before", () => {
    expect(isAutoLockDue(0, 15 * MINUTE - 1, 15)).toBe(false);
    expect(isAutoLockDue(0, 15 * MINUTE, 15)).toBe(true);
    expect(isAutoLockDue(0, 30 * MINUTE, 15)).toBe(true);
  });

  it("never fires while disabled or when the clock jumps backwards", () => {
    expect(isAutoLockDue(0, 365 * 24 * 60 * MINUTE, 0)).toBe(false);
    expect(isAutoLockDue(0, 365 * 24 * 60 * MINUTE, Number.NaN)).toBe(false);
    expect(isAutoLockDue(10 * MINUTE, 0, 15)).toBe(false);
  });
});
