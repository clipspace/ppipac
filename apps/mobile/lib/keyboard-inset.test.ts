//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  keyboardCoveredHeight,
  SYSTEM_BAR_BAND,
  usesNativeKeyboardAvoiding,
} from "./keyboard-inset";

describe("keyboard covered height", () => {
  it("adds the navigation bar back to the event height", () => {
    // 800pt screen, 48pt 3-button bar, IME 300pt above it: RN reports 300 and
    // puts the IME top at 452.
    expect(
      keyboardCoveredHeight({ height: 300, screenY: 452, screenHeight: 800 }),
    ).toBe(348);
  });

  it("does not double-count a bottom inset the caller already passed", () => {
    expect(
      keyboardCoveredHeight({
        height: 300,
        screenY: 452,
        screenHeight: 800,
        bottomInset: 48,
      }),
    ).toBe(348);
    expect(
      keyboardCoveredHeight({
        height: 300,
        screenY: 452,
        screenHeight: 800,
        bottomInset: 24,
      }),
    ).toBe(348);
  });

  it("falls back to the event when the screen frame already excludes the IME", () => {
    // adjustNothing: RN derives screenY from the frame minus the IME height, so
    // it is short by the bar and the screen term is the smaller one.
    expect(
      keyboardCoveredHeight({
        height: 300,
        screenY: 500,
        screenHeight: 800,
        bottomInset: 48,
      }),
    ).toBe(348);
  });

  it("ignores a zero or impossible screenY", () => {
    for (const screenY of [0, -12, 800, 1200, Number.NaN]) {
      expect(
        keyboardCoveredHeight({ height: 300, screenY, screenHeight: 800 }),
      ).toBe(300);
    }
  });

  it("bounds the screen measurement to the system-bar band", () => {
    // A bogus screenY near the top must not pad most of the screen.
    expect(
      keyboardCoveredHeight({ height: 300, screenY: 1, screenHeight: 800 }),
    ).toBe(300 + SYSTEM_BAR_BAND);
    // A genuinely tall IME is still reported in full when it is plausible.
    expect(
      keyboardCoveredHeight({ height: 500, screenY: 180, screenHeight: 700 }),
    ).toBe(520);
  });

  it("is zero while the keyboard is closed", () => {
    expect(
      keyboardCoveredHeight({ height: 0, screenY: 800, screenHeight: 800 }),
    ).toBe(0);
    expect(
      keyboardCoveredHeight({ height: Number.NaN, screenY: 452, screenHeight: 800 }),
    ).toBe(0);
  });
});

describe("native keyboard avoiding", () => {
  it("only mounts KeyboardAvoidingView on iOS", () => {
    expect(usesNativeKeyboardAvoiding("ios")).toBe(true);
    expect(usesNativeKeyboardAvoiding("android")).toBe(false);
    expect(usesNativeKeyboardAvoiding("web")).toBe(false);
  });
});
