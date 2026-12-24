import { describe, expect, it, vi } from "vitest";

/**
 * `theme.ts` reads the palette file and the OS scheme at module load, so the
 * native modules are faked just enough to import the ladder in a node test.
 */
vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    constructor(_directory: string, _name: string) {}
    get exists() {
      return false;
    }
    textSync() {
      throw new Error("missing");
    }
  },
}));

vi.mock("react-native", () => ({
  Appearance: { getColorScheme: () => "dark" },
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));

import { radius } from "./theme";

describe("radius ladder", () => {
  it("maps the steps: planes 0, marks 6, controls and cards 12, sheets 16, pills full", () => {
    expect(radius).toEqual({
      none: 0,
      compact: 6,
      control: 12,
      card: 12,
      sheet: 16,
      pill: 999,
    });
  });

  it("leaves no interactive step square", () => {
    const steps = [
      radius.compact,
      radius.control,
      radius.card,
      radius.sheet,
      radius.pill,
    ];
    for (const step of steps) {
      expect(step).toBeGreaterThan(radius.none);
    }
  });
});
