import { describe, expect, it } from "vitest";

import {
  MAX_PIN_ATTEMPTS,
  QUICK_PIN_PATTERN,
  quickPinAttemptsLeft,
  quickPinProblem,
  recordWrongQuickPin,
} from "./quick-pin";

describe("quick PIN rules", () => {
  it("accepts 4 to 12 digits only", () => {
    expect(QUICK_PIN_PATTERN.test("1234")).toBe(true);
    expect(QUICK_PIN_PATTERN.test("12345")).toBe(true);
    expect(QUICK_PIN_PATTERN.test("123456789012")).toBe(true);
    expect(QUICK_PIN_PATTERN.test("123")).toBe(false);
    expect(QUICK_PIN_PATTERN.test("1234567890123")).toBe(false);
    expect(QUICK_PIN_PATTERN.test("12345a")).toBe(false);
    expect(QUICK_PIN_PATTERN.test(" 123456")).toBe(false);
  });

  it("explains a bad PIN and a mismatch", () => {
    expect(quickPinProblem("123")).toBe("Use 4 to 12 digits.");
    expect(quickPinProblem("1234", "6543")).toBe("The two PINs do not match.");
    expect(quickPinProblem("1234", "1234")).toBeNull();
    expect(quickPinProblem("12345", "12345")).toBeNull();
  });

  it("removes the saved key on the fifth wrong try", () => {
    let failed = 0;
    for (let attempt = 1; attempt < MAX_PIN_ATTEMPTS; attempt += 1) {
      const result = recordWrongQuickPin(failed);
      failed = result.failed;
      expect(result.wiped).toBe(false);
      expect(result.remaining).toBe(MAX_PIN_ATTEMPTS - attempt);
    }
    const last = recordWrongQuickPin(failed);
    expect(last).toEqual({ failed: 0, remaining: 0, wiped: true });
  });

  it("never reports negative attempts", () => {
    expect(quickPinAttemptsLeft(0)).toBe(MAX_PIN_ATTEMPTS);
    expect(quickPinAttemptsLeft(MAX_PIN_ATTEMPTS)).toBe(0);
    expect(quickPinAttemptsLeft(-3)).toBe(MAX_PIN_ATTEMPTS);
  });
});
