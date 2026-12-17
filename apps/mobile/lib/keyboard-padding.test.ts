//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { chatKeyboardPadding } from "./keyboard-inset";

describe("chat keyboard padding", () => {
  it("is zero while the keyboard is closed, whatever the safe area", () => {
    expect(chatKeyboardPadding({ coveredHeight: 0 })).toBe(0);
    expect(
      chatKeyboardPadding({
        coveredHeight: 0,
        bottomInset: 48,
        containerExcludesBottomInset: true,
      }),
    ).toBe(0);
  });

  it("keeps the whole covered height for a column that reaches the bottom", () => {
    // Screen edges={["top"]}: the covered height already includes the bar band,
    // so subtracting the safe-area inset here would leave the composer under
    // the IME by exactly that amount.
    expect(
      chatKeyboardPadding({ coveredHeight: 348, bottomInset: 48 }),
    ).toBe(348);
    expect(
      chatKeyboardPadding({
        coveredHeight: 348,
        bottomInset: 48,
        containerExcludesBottomInset: false,
      }),
    ).toBe(348);
  });

  it("subtracts a bottom inset the container already excludes", () => {
    // Screen edges={["top","bottom"]}: the column stops above the nav bar, so
    // only the IME above it is left to pad.
    expect(
      chatKeyboardPadding({
        coveredHeight: 348,
        bottomInset: 48,
        containerExcludesBottomInset: true,
      }),
    ).toBe(300);
    // Never negative when the bar is taller than the reported coverage.
    expect(
      chatKeyboardPadding({
        coveredHeight: 20,
        bottomInset: 48,
        containerExcludesBottomInset: true,
      }),
    ).toBe(0);
  });

  it("works without a safe-area inset and ignores junk input", () => {
    expect(chatKeyboardPadding({ coveredHeight: 300 })).toBe(300);
    expect(
      chatKeyboardPadding({
        coveredHeight: Number.NaN,
        bottomInset: Number.NaN,
        containerExcludesBottomInset: true,
      }),
    ).toBe(0);
    expect(
      chatKeyboardPadding({
        coveredHeight: -40,
        bottomInset: 24,
        containerExcludesBottomInset: true,
      }),
    ).toBe(0);
  });
});
