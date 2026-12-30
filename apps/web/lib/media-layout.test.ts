import { describe, expect, it } from "vitest";

import {
  clampRatio,
  fileCardLayout,
  fitMediaBox,
  fitStickerBox,
  mediaBoxWidth,
  PLACEHOLDER_CARD_FALLBACK_RATIO,
  PLACEHOLDER_CARD_MAX_HEIGHT,
  PLACEHOLDER_CARD_MAX_WIDTH,
  placeholderCardBox,
} from "./media-layout";

describe("media column width", () => {
  it("matches mobile for a 360 px phone with and without a group gutter", () => {
    expect(mediaBoxWidth(360, 79)).toBe(257);
    expect(mediaBoxWidth(360, 82)).toBe(267);
    expect(mediaBoxWidth(360, 79, 36)).toBe(229);
  });

  it("caps at 340 and refuses nonsense", () => {
    expect(mediaBoxWidth(1200, 82)).toBe(340);
    expect(mediaBoxWidth(Number.NaN, 79)).toBe(0);
    expect(mediaBoxWidth(0, 79)).toBe(0);
  });
});

describe("fitMediaBox", () => {
  it("keeps tall and landscape ratios inside the column without cropping", () => {
    const tall = fitMediaBox(257, 0.3);
    expect(tall).toEqual({ width: 102, height: 340 });
    expect(fitMediaBox(257, 2)).toEqual({ width: 257, height: 129 });
    expect(fitMediaBox(257, 4)).toEqual({ width: 257, height: 120 });
  });

  it("clamps extreme tall/narrow ratios instead of producing a sliver", () => {
    const sliver = fitMediaBox(257, 0.01);
    expect(sliver.height).toBe(340);
    expect(sliver.width).toBeGreaterThanOrEqual(80);
    expect(sliver.width / sliver.height).toBeGreaterThanOrEqual(0.24);
    expect(clampRatio(0.01)).toBe(0.25);
    expect(clampRatio(100)).toBe(4);
    expect(clampRatio(0, 4 / 3)).toBe(4 / 3);
    expect(clampRatio(Number.NaN, 4 / 3)).toBe(4 / 3);
  });

  it("uses a square fallback for a missing ratio and handles zero width", () => {
    expect(fitMediaBox(200, 0)).toEqual({ width: 200, height: 200 });
    expect(fitMediaBox(200, Number.NaN)).toEqual({ width: 200, height: 200 });
    expect(fitMediaBox(0, 1)).toEqual({ width: 0, height: 120 });
  });
});

describe("placeholderCardBox", () => {
  it("uses the available column without collapsing and caps at 260", () => {
    const box = placeholderCardBox(229, 1226 / 1280);
    expect(box.width).toBe(229);
    expect(box.height).toBe(Math.round(229 / (1226 / 1280)));
    expect(placeholderCardBox(400, 1).width).toBe(PLACEHOLDER_CARD_MAX_WIDTH);
  });

  it("falls back to 4:3 for missing/nonsense ratios and width", () => {
    for (const ratio of [0, Number.NaN, Infinity, -2]) {
      expect(placeholderCardBox(200, ratio)).toEqual({
        width: 200,
        height: Math.round(200 / PLACEHOLDER_CARD_FALLBACK_RATIO),
      });
    }
    for (const width of [Number.NaN, 0, -50]) {
      expect(placeholderCardBox(width, 1).width).toBe(
        PLACEHOLDER_CARD_MAX_WIDTH,
      );
    }
  });

  it("never becomes absurdly tall or wide", () => {
    const tall = placeholderCardBox(240, 0.05);
    expect(tall).toEqual({ width: 240, height: PLACEHOLDER_CARD_MAX_HEIGHT });
    const wide = placeholderCardBox(240, 100);
    expect(wide.width).toBe(240);
    expect(wide.height).toBeGreaterThanOrEqual(64);
    expect(wide.height).toBeLessThan(PLACEHOLDER_CARD_MAX_HEIGHT);
    expect(placeholderCardBox(120, 1)).toEqual({ width: 120, height: 120 });
  });
});

describe("fitStickerBox", () => {
  it("caps the long edge at min(148, 34% of screen) and keeps the ratio", () => {
    expect(fitStickerBox(360, 1)).toEqual({ width: 122, height: 122 });
    expect(fitStickerBox(1200, 2)).toEqual({ width: 148, height: 74 });
    const tall = fitStickerBox(360, 0.5);
    expect(tall).toEqual({ width: 61, height: 122 });
    expect(fitStickerBox(360, 0.01).width).toBeGreaterThanOrEqual(48);
  });
});

describe("fileCardLayout", () => {
  const documentMedia = {
    kind: "document" as const,
    file_name: "notes.pdf",
    size_bytes: 0,
    duration_ms: null,
  };

  it("dedupes the label and hides 0 B in the subtitle", () => {
    const layout = fileCardLayout({
      media: documentMedia,
      label: "Document",
      availableWidth: 400,
    });
    expect(layout.title).toBe("notes.pdf");
    expect(layout.subtitle).toBe("Document");
    expect(layout.subtitleLines).toBe(2);
    expect(layout.width).toBe(260);
    expect(layout.height).toBeLessThanOrEqual(160);
  });

  it("omits the subtitle when there is nothing to say", () => {
    const layout = fileCardLayout({
      media: { kind: "video", file_name: null, size_bytes: 0, duration_ms: null },
      label: "Video",
    });
    expect(layout.title).toBe("Video");
    expect(layout.subtitle).toBe("");
    expect(layout.subtitleLines).toBe(0);
    expect(layout.width).toBe(260);
  });

  it("keeps the card compact and inside the available column", () => {
    const tight = fileCardLayout({
      media: documentMedia,
      label: "Document",
      availableWidth: 150,
      ratio: 0.1,
    });
    expect(tight.width).toBe(150);
    expect(tight.height).toBe(160);
    expect(tight.height).toBeGreaterThanOrEqual(56);
    const tiny = fileCardLayout({
      media: documentMedia,
      label: "Document",
      availableWidth: 40,
    });
    expect(tiny.width).toBe(40);
  });
});
