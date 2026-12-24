import { describe, expect, it, vi } from "vitest";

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
  Appearance: {
    getColorScheme: () => "dark",
    addChangeListener: () => ({ remove: () => {} }),
  },
  Platform: { select: (values: Record<string, string>) => values.default },
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));

import { m3Shape } from "./m3";
import { radius, colors } from "./theme";

describe("theme shape facade", () => {
  it("uses the M3 shape ladder", () => {
    expect(m3Shape).toMatchObject({
      none: 0,
      extraSmall: 4,
      small: 8,
      medium: 12,
      large: 16,
      extraLarge: 28,
      full: 9999,
    });
    expect(radius.none).toBe(0);
    expect(radius.extraSmall).toBe(4);
    expect(radius.small).toBe(8);
    expect(radius.medium).toBe(12);
    expect(radius.large).toBe(16);
    expect(radius.extraLarge).toBe(28);
    expect(radius.full).toBe(9999);
    expect(radius.card).toBe(12);
    expect(radius.sheet).toBe(28);
    expect(radius.pill).toBe(9999);
  });

  it("maps legacy aliases and canonical M3 roles to baseline colors", () => {
    expect(colors.primary).toBe("#D0BCFF");
    expect(colors.onSurface).toBe("#E6E0E9");
    expect(colors.ink).toBe("#E6E0E9");
    expect(colors.paper).toBe("#141218");
    expect(colors.moss).toBe("#CAC4D0");
    expect(colors.signal).toBe("#D0BCFF");
    expect(colors.danger).toBe("#F2B8B5");
    expect(colors.rule).toBe("#49454F");
    expect(colors.bubbleIn).toBe("#2B2930");
    expect(colors.bubbleOut).toBe("#4F378B");
  });
});
