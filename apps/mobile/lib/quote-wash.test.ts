import { describe, expect, it } from "vitest";

import { contrastRatio } from "./scheme";
import { quoteWash } from "./variant-style";

describe("quoteWash", () => {
  it("shifts neutral dark bubbles toward their light ink", () => {
    const wash = quoteWash("#26231F", "#F2EDE4");
    expect(wash).not.toBe("#26231F");
    expect(contrastRatio("#F2EDE4", wash)).toBeGreaterThanOrEqual(4.5);
  });

  it("shifts light bubbles toward their dark ink", () => {
    const wash = quoteWash("#FFFFFF", "#111B21");
    expect(wash).not.toBe("#FFFFFF");
    expect(contrastRatio("#111B21", wash)).toBeGreaterThanOrEqual(4.5);
    // White has no room to lighten; the shade is visibly darker.
    expect(contrastRatio("#111B21", wash)).toBeLessThan(
      contrastRatio("#111B21", "#FFFFFF"),
    );
  });

  it("moves a saturated outgoing bubble away from its ink to keep contrast", () => {
    const blue = quoteWash("#1B6FC0", "#FFFFFF");
    expect(blue).not.toBe("#1B6FC0");
    expect(contrastRatio("#FFFFFF", blue)).toBeGreaterThan(
      contrastRatio("#FFFFFF", "#1B6FC0"),
    );

    const pink = quoteWash("#ec2555", "#000000");
    expect(pink).not.toBe("#ec2555");
    expect(contrastRatio("#000000", pink)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#000000", pink)).toBeGreaterThan(
      contrastRatio("#000000", "#ec2555"),
    );
  });

  it("derives the shade from its inputs rather than a fixed palette", () => {
    const a = quoteWash("#20272B", "#E9EDEF");
    const b = quoteWash("#144D37", "#E9EDEF");
    expect(a).not.toBe(b);
    expect(a).not.toBe("#20272B");
    expect(b).not.toBe("#144D37");
  });
});
