/**
 * Paint for the loading spectacles. Brand brass is the first choice, but a
 * custom or light palette can have an accent too close to its ground to read
 * as a mark; fall back to the palette ink then. Contrast is WCAG 3:1, the
 * floor for graphical objects, not body text.
 */
import { contrastRatio } from "./scheme";

export function loadingMarkColor(
  background: string,
  text: string,
  accent: string,
): string {
  return contrastRatio(accent, background) >= 3 ? accent : text;
}
