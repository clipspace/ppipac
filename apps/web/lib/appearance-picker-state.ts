import { paletteById } from "@/lib/palettes";
import { customChoiceFrom, type CustomPaletteChoice } from "@/lib/palette-custom";
import type { Palette } from "@/lib/palette-color";
import type { PaletteSelection } from "@/lib/palettes";

/**
 * The custom-palette draft starts from the saved custom palette, or from the
 * currently selected stock palette (Graphite when the house look is active).
 */
export function customDraftFor(
  saved: CustomPaletteChoice | null,
  selection: PaletteSelection,
): CustomPaletteChoice {
  return (
    saved ??
    customChoiceFrom(
      paletteById(selection && selection !== "custom" ? selection : "graphite"),
    )
  );
}

/** The palette tile previews the saved custom palette, never an unsaved draft. */
export function customTilePalette(
  saved: CustomPaletteChoice | null,
): Palette | null {
  return saved ? paletteById("custom", saved) : null;
}

/** Cancel throws away the draft and returns to the saved/normal seed choice. */
export function customDraftAfterCancel(
  saved: CustomPaletteChoice | null,
  selection: PaletteSelection,
): CustomPaletteChoice {
  return customDraftFor(saved, selection);
}
