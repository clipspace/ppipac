/**
 * Pure dock material tokens for the active palette.
 *
 * Other looks keep the existing flattened capsule: the wall with one step of
 * surface mixed in at 94 %, a rule hairline, a 15 % accent pill, accent active
 * icon, muted inactive icon and text-coloured label. The YORD palette carries
 * yotim's shell tokens, so its dock becomes the black `#070707` capsule with
 * the `#212121` hairline, the exact `#ec255526` accent-tint pill, accent icon,
 * `#c0b9bb` inactive icons and the white active label — in both schemes, as on
 * yordstudio.com.
 */

import type { Palette } from "./palettes";
import { mixColors } from "./scheme";

export interface DockTokens {
  surface: string;
  border: string;
  /** The active pill fill (split into base + alpha by the dock). */
  pill: string;
  activeIcon: string;
  inactiveIcon: string;
  activeLabel: string;
}

/** `#RRGGBB` at `alpha` as `#RRGGBBAA`; same shape the dock always used. */
function withAlpha(color: string, alpha: number): string {
  const hex = color.trim().replace(/^#/, "").slice(0, 6).toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return color;
  const channel = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `#${hex}${channel}`;
}

/** Material for one palette. Palettes without shell tokens keep today's dock. */
export function dockTokensFor(palette: Palette): DockTokens {
  const colors = palette.colors;
  return {
    surface:
      colors.shell ??
      withAlpha(mixColors(colors.wall, colors.surface, 0.35), 0.94),
    border: colors.shellLine ?? colors.rule,
    pill: colors.accentTint15 ?? withAlpha(colors.accent, 0.15),
    activeIcon: colors.accent,
    inactiveIcon: colors.shellText ?? colors.muted,
    activeLabel: colors.shellStrong ?? colors.text,
  };
}
