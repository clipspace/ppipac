//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  createMeasureCache,
  fitMediaBox,
  mediaBoxWidth,
  META_GAP,
  META_GUTTER,
  metaFitsOnLastLine,
  metaReserve,
  nextTimeRowDecision,
  placeholderCardBox,
  PLACEHOLDER_CARD_FALLBACK_RATIO,
  PLACEHOLDER_CARD_MAX_HEIGHT,
  PLACEHOLDER_CARD_MAX_WIDTH,
  replyQuoteLayout,
  timePlacementFor,
  type CachedBubbleMeasure,
} from "./bubble-meta";

/** A 240 pt wide bubble, a 44 pt time+ticks row, the default gap. */
const base = {
  lastLineWidth: 60,
  containerWidth: 240,
  metaWidth: 44,
  gap: META_GAP,
};

describe("meta fits on the last line", () => {
  it("fits beside a short last line", () => {
    expect(metaFitsOnLastLine(base)).toBe(true);
  });

  it("does not fit beside a full last line", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: 240 })).toBe(false);
  });

  it("does not fit when the last line only leaves room for itself", () => {
    // 240 - 60 = 180 free, the row needs 44 + 4.
    expect(metaFitsOnLastLine({ ...base, metaWidth: 180 })).toBe(false);
  });

  it("treats an empty text bubble as stacked", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: 0 })).toBe(false);
  });

  it("fits a single character", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: 8 })).toBe(true);
  });

  it("counts the exact boundary as a fit", () => {
    // 240 - 200 = 40 free == 36 + 4.
    expect(
      metaFitsOnLastLine({ ...base, lastLineWidth: 200, metaWidth: 36 }),
    ).toBe(true);
  });

  it("refuses one point tighter than the boundary", () => {
    expect(
      metaFitsOnLastLine({ ...base, lastLineWidth: 201, metaWidth: 36 }),
    ).toBe(false);
  });

  it("never lets the row collide with the text", () => {
    for (let lastLineWidth = 1; lastLineWidth <= 240; lastLineWidth += 1) {
      for (let metaWidth = 1; metaWidth <= 60; metaWidth += 1) {
        if (
          metaFitsOnLastLine({
            lastLineWidth,
            containerWidth: 240,
            metaWidth,
            gap: META_GAP,
          })
        ) {
          // The row starts after the last glyph plus the gap...
          const rowStart = 240 - metaWidth;
          expect(rowStart).toBeGreaterThanOrEqual(lastLineWidth + META_GAP);
          // ...and it always keeps a strictly positive gap.
          expect(240 - lastLineWidth - metaWidth).toBeGreaterThan(0);
        }
      }
    }
  });

  it("answers stacked before anything is measured", () => {
    expect(metaFitsOnLastLine({ ...base, metaWidth: 0 })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, containerWidth: 0 })).toBe(false);
  });

  it("answers stacked when the free space is not on the right", () => {
    // RTL: the last line starts away from the left edge.
    expect(metaFitsOnLastLine({ ...base, lastLineX: 120 })).toBe(false);
    // A hair of rounding is still flush left.
    expect(metaFitsOnLastLine({ ...base, lastLineX: 0.25 })).toBe(true);
  });

  it("refuses nonsense numbers", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: Number.NaN })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, containerWidth: Infinity })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, metaWidth: -1 })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, gap: 0 })).toBe(false);
  });

  it("honours the measured WhatsApp gutter", () => {
    // 240 - 192 = 48 free: the row fits at 36 + 11, but not at 36 + 13.
    expect(META_GUTTER).toBe(11);
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 192,
        containerWidth: 240,
        metaWidth: 36,
        gap: META_GUTTER,
      }),
    ).toBe(true);
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 194,
        containerWidth: 240,
        metaWidth: 36,
        gap: META_GUTTER,
      }),
    ).toBe(false);
  });

  it("honours a custom gap", () => {
    // 240 - 200 = 40 free, 36 + 8 does not fit.
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 200,
        containerWidth: 240,
        metaWidth: 36,
        gap: 8,
      }),
    ).toBe(false);
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 196,
        containerWidth: 240,
        metaWidth: 36,
        gap: 8,
      }),
    ).toBe(true);
  });
});

describe("media box width", () => {
  it("fits WhatsApp's 79 % column at 360 dp", () => {
    // (360 - 24) * 0.79 = 265.4, minus the bubble's 4 + 4 media inset.
    expect(mediaBoxWidth(360, 79)).toBe(257);
    expect(mediaBoxWidth(360, 82)).toBe(267);
  });

  it("leaves the group avatar gutter out of the column", () => {
    // (360 - 24 - 36) * 0.79 = 237, minus 8.
    expect(mediaBoxWidth(360, 79, 36)).toBe(229);
  });

  it("never exceeds the 340 pt media cap", () => {
    expect(mediaBoxWidth(1200, 82)).toBe(340);
  });

  it("refuses nonsense", () => {
    expect(mediaBoxWidth(Number.NaN, 79)).toBe(0);
    expect(mediaBoxWidth(0, 79)).toBe(0);
  });
});

describe("media aspect fit", () => {
  it("keeps a tall screenshot's ratio by shrinking its width", () => {
    const box = fitMediaBox(257, 0.3);
    expect(box.height).toBe(340);
    expect(box.width).toBe(102);
    expect(box.width / box.height).toBeCloseTo(0.3, 2);
  });

  it("keeps a landscape photo inside the width", () => {
    const box = fitMediaBox(257, 2);
    expect(box.width).toBe(257);
    expect(box.height).toBe(129);
  });

  it("clamps an extreme ratio to the minimum height", () => {
    const box = fitMediaBox(257, 4);
    // 257 / 4 = 64, raised to 120; the width cannot exceed the column.
    expect(box.height).toBe(120);
    expect(box.width).toBe(257);
  });

  it("treats a missing ratio as square and a zero width as empty", () => {
    expect(fitMediaBox(200, 0)).toEqual({ width: 200, height: 200 });
    expect(fitMediaBox(200, Number.NaN)).toEqual({ width: 200, height: 200 });
    expect(fitMediaBox(0, 1)).toEqual({ width: 0, height: 120 });
  });
});

describe("placeholder card box", () => {
  it("uses the available media column without collapsing", () => {
    const box = placeholderCardBox(229, 1226 / 1280);
    expect(box.width).toBe(229);
    expect(box.height).toBe(Math.round(229 / (1226 / 1280)));
    expect(box.width).toBeGreaterThan(200);
    expect(box.height).toBeGreaterThan(120);
    expect(box.height).toBeLessThanOrEqual(PLACEHOLDER_CARD_MAX_HEIGHT);
  });

  it("caps wide available columns at the card max width", () => {
    expect(placeholderCardBox(340, 1).width).toBe(PLACEHOLDER_CARD_MAX_WIDTH);
  });

  it("falls back to 4:3 when dimensions are missing or nonsense", () => {
    for (const ratio of [0, Number.NaN, Infinity, -2]) {
      const box = placeholderCardBox(200, ratio);
      expect(box.width).toBe(200);
      expect(box.height).toBe(
        Math.round(200 / PLACEHOLDER_CARD_FALLBACK_RATIO),
      );
    }
    expect(placeholderCardBox(Number.NaN, 1).width).toBe(
      PLACEHOLDER_CARD_MAX_WIDTH,
    );
    expect(placeholderCardBox(0, 1).width).toBe(PLACEHOLDER_CARD_MAX_WIDTH);
    expect(placeholderCardBox(-50, 1).width).toBe(PLACEHOLDER_CARD_MAX_WIDTH);
  });

  it("clamps extreme ratios to bounded heights", () => {
    const tall = placeholderCardBox(240, 0.05);
    expect(tall.width).toBe(240);
    expect(tall.height).toBe(PLACEHOLDER_CARD_MAX_HEIGHT);
    const wide = placeholderCardBox(240, 100);
    expect(wide.width).toBe(240);
    expect(wide.height).toBeGreaterThanOrEqual(64);
    expect(wide.height).toBeLessThan(PLACEHOLDER_CARD_MAX_HEIGHT);
  });

  it("keeps a tiny available column within it", () => {
    const box = placeholderCardBox(120, 1);
    expect(box.width).toBe(120);
    expect(box.height).toBe(120);
  });
});

describe("measure cache", () => {
  const measure = (metaWidth: number): CachedBubbleMeasure => ({
    lastLine: { count: 2, width: 80, x: 0 },
    textBoxWidth: 180,
    metaWidth,
    timeJoinsLine: false,
    timeRowWrapped: false,
  });

  it("returns what was stored for a message", () => {
    const cache = createMeasureCache();
    cache.set("m1", measure(40));
    expect(cache.get("m1")).toEqual(measure(40));
    expect(cache.get("m2")).toBeUndefined();
  });

  it("evicts the least recently used entry at the limit", () => {
    const cache = createMeasureCache(2);
    cache.set("a", measure(1));
    cache.set("b", measure(2));
    // Reading `a` makes `b` the oldest.
    cache.get("a");
    cache.set("c", measure(3));
    expect(cache.get("a")).toEqual(measure(1));
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toEqual(measure(3));
    expect(cache.size()).toBe(2);
  });

  it("replaces an entry without growing", () => {
    const cache = createMeasureCache(2);
    cache.set("a", measure(1));
    cache.set("a", measure(9));
    expect(cache.size()).toBe(1);
    expect(cache.get("a")).toEqual(measure(9));
  });
});

describe("meta reserve", () => {
  it("reserves only once a single line has latched and the meta is measured", () => {
    expect(metaReserve({ timeJoinsLine: false, metaWidth: 44 }, 11)).toBe(0);
    expect(metaReserve({ timeJoinsLine: true, metaWidth: 0 }, 11)).toBe(0);
    expect(metaReserve({ timeJoinsLine: true, metaWidth: 44 }, 11)).toBe(55);
  });
});

describe("time row latch", () => {
  it("tries the row on a one-line layout, then latches only under reserve", () => {
    const trial = nextTimeRowDecision({
      lineCount: 1,
      previousJoinsLine: false,
      previouslyWrapped: false,
      metaWidth: 44,
    });
    expect(trial).toEqual({ timeJoinsLine: true, timeRowWrapped: false });

    const latched = nextTimeRowDecision({
      lineCount: 1,
      previousJoinsLine: trial.timeJoinsLine,
      previouslyWrapped: trial.timeRowWrapped,
      metaWidth: 44,
    });
    expect(latched).toEqual({ timeJoinsLine: true, timeRowWrapped: false });
  });

  it("waits for the meta width before latching", () => {
    expect(
      nextTimeRowDecision({
        lineCount: 1,
        previousJoinsLine: true,
        previouslyWrapped: false,
        metaWidth: 0,
      }),
    ).toEqual({ timeJoinsLine: true, timeRowWrapped: false });
  });

  it("rejects the row when the reserve wraps the line, and never retries", () => {
    const wrapped = nextTimeRowDecision({
      lineCount: 2,
      previousJoinsLine: true,
      previouslyWrapped: false,
      metaWidth: 44,
    });
    expect(wrapped).toEqual({ timeJoinsLine: false, timeRowWrapped: true });

    // Without the reserve the text is one line again; the rejection keeps it
    // stacked instead of oscillating back to a reserved two-line layout.
    expect(
      nextTimeRowDecision({
        lineCount: 1,
        previousJoinsLine: wrapped.timeJoinsLine,
        previouslyWrapped: wrapped.timeRowWrapped,
        metaWidth: 44,
      }),
    ).toEqual({ timeJoinsLine: false, timeRowWrapped: true });
  });

  it("stays stacked for a message that is wrapped from the start", () => {
    expect(
      nextTimeRowDecision({
        lineCount: 3,
        previousJoinsLine: false,
        previouslyWrapped: false,
        metaWidth: 44,
      }),
    ).toEqual({ timeJoinsLine: false, timeRowWrapped: false });
  });

  it("waits for the reserve when inline meta caused a transient wrap", () => {
    expect(
      nextTimeRowDecision({
        lineCount: 2,
        previousJoinsLine: true,
        previouslyWrapped: false,
        metaWidth: 0,
      }),
    ).toEqual({ timeJoinsLine: true, timeRowWrapped: false });
  });
});

describe("time placement", () => {
  const fit = {
    metaInline: true,
    timeInside: true,
    timeCanHugText: true,
    hasQuote: false,
    timeJoinsLine: false,
    lastLine: { count: 1, width: 60, x: 0 },
    textBoxWidth: 240,
    metaWidth: 44,
    gutter: META_GAP,
  };

  it("puts a quoted reply's time on its own footer row, never on the text line", () => {
    // Short reply text ("Jasně") with a quote above it: still stacked.
    expect(timePlacementFor({ ...fit, hasQuote: true })).toBe("stacked");
    // Even a latched single-line latch cannot pull a quote's meta inline.
    expect(
      timePlacementFor({ ...fit, hasQuote: true, timeJoinsLine: true }),
    ).toBe("stacked");
    // A long reply that wraps gets a footer as well, never a floating meta.
    expect(
      timePlacementFor({
        ...fit,
        hasQuote: true,
        lastLine: { count: 2, width: 60, x: 0 },
      }),
    ).toBe("stacked");
  });

  it("keeps media, voice notes and polls stacked even with a quote", () => {
    expect(timePlacementFor({ ...fit, timeCanHugText: false })).toBe("stacked");
    expect(
      timePlacementFor({ ...fit, hasQuote: true, timeCanHugText: false }),
    ).toBe("stacked");
  });

  it("still shares a single non-quote line with the time", () => {
    expect(timePlacementFor({ ...fit, timeJoinsLine: true })).toBe("row");
  });

  it("floats the time only in the empty corner of a wrapped last line", () => {
    expect(
      timePlacementFor({ ...fit, lastLine: { count: 2, width: 60, x: 0 } }),
    ).toBe("float");
    expect(
      timePlacementFor({ ...fit, lastLine: { count: 2, width: 200, x: 0 } }),
    ).toBe("stacked");
    expect(
      timePlacementFor({ ...fit, lastLine: { count: 2, width: 60, x: 20 } }),
    ).toBe("stacked");
  });

  it("answers stacked when the mode or bubble does not allow inline meta", () => {
    expect(timePlacementFor({ ...fit, metaInline: false, timeJoinsLine: true })).toBe(
      "stacked",
    );
    expect(timePlacementFor({ ...fit, timeInside: false, timeJoinsLine: true })).toBe(
      "stacked",
    );
  });
});

describe("reply quote layout", () => {
  it("keeps a short reply under a media quote content-sized", () => {
    const layout = replyQuoteLayout({
      author: "Damian Losos",
      snippet: "Photo",
      quotedHasMedia: true,
    });
    expect(layout).toEqual({
      maxWidthPercent: null,
      showAuthor: true,
      authorNumberOfLines: 1,
      showSnippet: true,
      snippetNumberOfLines: 2,
    });
  });

  it("caps a very long quote to one author line and two snippet lines", () => {
    const layout = replyQuoteLayout({
      author: "A really extremely long display name that would never fit on one line",
      snippet:
        "A very long quoted paragraph that keeps going and going well past the width of the bubble",
    });
    expect(layout.maxWidthPercent).toBeNull();
    expect(layout.authorNumberOfLines).toBe(1);
    expect(layout.snippetNumberOfLines).toBe(2);
  });

  it("omits an empty or whitespace author without blanking the snippet", () => {
    for (const author of ["", "   ", null, undefined]) {
      const layout = replyQuoteLayout({ author, snippet: "tufff" });
      expect(layout.showAuthor).toBe(false);
      expect(layout.authorNumberOfLines).toBe(0);
      expect(layout.showSnippet).toBe(true);
      expect(layout.snippetNumberOfLines).toBe(2);
    }
  });

  it("falls back to a media label when the quoted snippet is empty", () => {
    const media = replyQuoteLayout({
      author: "Damian Losos",
      snippet: "   ",
      quotedHasMedia: true,
    });
    expect(media.showSnippet).toBe(true);
    const empty = replyQuoteLayout({ author: "Damian Losos", snippet: "" });
    expect(empty.showSnippet).toBe(false);
  });
});
