import { describe, expect, it } from "vitest";

import {
  customDraftAfterCancel,
  customDraftFor,
  customTilePalette,
} from "./appearance-picker-state";
import {
  customChoiceFrom,
  deriveCustomPalette,
  type CustomPaletteChoice,
} from "./palette-custom";
import { paletteById, type PaletteSelection } from "./palettes";

const SAVED: CustomPaletteChoice = {
  base: "moss",
  colors: {
    ground: "#101820",
    surface: "#1B2630",
    ink: "#F1F5F9",
    accent: "#4FC3F7",
  },
};

describe("appearance picker custom palette state", () => {
  it("seeds an unsaved draft from the selected stock palette", () => {
    expect(customDraftFor(null, "moss")).toEqual(
      customChoiceFrom(paletteById("moss")),
    );
    expect(customDraftFor(null, "clay")).toEqual(
      customChoiceFrom(paletteById("clay")),
    );
    // The house look and `custom` without saved colours both fall back to
    // Graphite, matching the mobile editor seed.
    expect(customDraftFor(null, null)).toEqual(
      customChoiceFrom(paletteById("graphite")),
    );
    expect(customDraftFor(null, "custom")).toEqual(
      customChoiceFrom(paletteById("graphite")),
    );
  });

  it("prefers the saved custom palette over the current selection", () => {
    for (const selection of [
      null,
      "graphite",
      "moss",
      "custom",
    ] as PaletteSelection[]) {
      expect(customDraftFor(SAVED, selection)).toEqual(SAVED);
    }
  });

  it("returns a defensive copy so unsaved edits never mutate the saved choice", () => {
    const draft = customDraftFor(SAVED, "moss");
    expect(draft).not.toBe(SAVED);
    expect(draft.colors).not.toBe(SAVED.colors);
    draft.colors.ground = "#FF0000";
    draft.base = "clay";
    expect(SAVED.base).toBe("moss");
    expect(SAVED.colors.ground).toBe("#101820");

    const seeded = customDraftFor(null, "moss");
    seeded.colors.ground = "#00FF00";
    expect(customChoiceFrom(paletteById("moss")).colors.ground).not.toBe(
      "#00FF00",
    );
  });

  it("previews the saved custom palette only", () => {
    expect(customTilePalette(null)).toBeNull();
    expect(customTilePalette(SAVED)).toEqual(deriveCustomPalette(SAVED));
    const draft = customDraftFor(SAVED, "moss");
    draft.colors.accent = "#FF0000";
    expect(customTilePalette(SAVED)).not.toEqual(deriveCustomPalette(draft));
  });

  it("cancel restores the saved or seeded choice without sharing references", () => {
    const cancelled = customDraftAfterCancel(SAVED, "moss");
    expect(cancelled).toEqual(SAVED);
    expect(cancelled).not.toBe(SAVED);
    cancelled.colors.surface = "#FFFFFF";
    expect(SAVED.colors.surface).toBe("#1B2630");

    expect(customDraftAfterCancel(null, "cobalt")).toEqual(
      customChoiceFrom(paletteById("cobalt")),
    );
    expect(customDraftAfterCancel(null, null)).toEqual(
      customChoiceFrom(paletteById("graphite")),
    );
  });
});
