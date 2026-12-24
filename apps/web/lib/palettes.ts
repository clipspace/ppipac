/**
 * User-selectable palettes for the web client.
 *
 * The five stock palettes are ported token-for-token from
 * `apps/mobile/lib/palettes.ts` (`USER_PALETTES`). They repaint ppipac mode
 * only; every other appearance mode pins its own measured colours.
 *
 * No palette was ever stored by the old web build, so the default is the
 * original ppipac house look (`null`): the registry's racing-green tokens stay
 * untouched until the user explicitly picks a palette or builds a custom one.
 */

import {
  CUSTOM_PALETTE_ID,
  defaultCustomChoice,
  deriveCustomPalette,
  type CustomPaletteChoice,
  type UserPaletteId,
} from "./palette-custom";
import type { Palette, PaletteColors } from "./palette-color";
import { schemePalette, type PaletteScheme } from "./palette-color";

export type { CustomPaletteChoice, UserPaletteId };
export type { Palette, PaletteColors, PaletteScheme } from "./palette-color";

export type PaletteId = UserPaletteId | typeof CUSTOM_PALETTE_ID;
/** `null` keeps the original racing-green ppipac look. */
export type PaletteSelection = PaletteId | null;

export const PALETTE_STORAGE_KEY = "ppipac.appearance.palette.v1";
export const CUSTOM_PALETTE_STORAGE_KEY = "ppipac.appearance.custom-palette.v1";
export const DEFAULT_PALETTE_SELECTION: PaletteSelection = null;

export const USER_PALETTES: Palette[] = [
  {
    id: "graphite",
    name: "Graphite",
    note: "Warm black and brass",
    scheme: "dark",
    colors: {
      ground: "#141312",
      sunk: "#0E0D0C",
      surface: "#1A1917",
      raised: "#26231F",
      bubbleIn: "#1F1D1A",
      bubbleOut: "#37302A",
      text: "#F2EDE4",
      muted: "#A29C92",
      mutedStrong: "#BDB6AA",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#4A4540",
      accent: "#D9A441",
      accentInk: "#171512",
      accentDim: "#8A6A2B",
      danger: "#E8897D",
      success: "#93C0A3",
      scrim: "rgba(11,10,9,0.72)",
      highlight: "#D9A44114",
      bubbleInText: "#F2EDE4",
      bubbleOutText: "#F2EDE4",
      wall: "#141312",
      list: "#141312",
      skeleton: "#FFFFFF12",
      link: "#D9A441",
      meta: "#A29C92",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#D9A44166",
    },
  },
  {
    id: "moss",
    name: "Moss",
    note: "Deep green and sage",
    scheme: "dark",
    colors: {
      ground: "#101512",
      sunk: "#0A0F0C",
      surface: "#161D18",
      raised: "#233028",
      bubbleIn: "#1B241E",
      bubbleOut: "#2E4234",
      text: "#ECF2E9",
      muted: "#9AA99E",
      mutedStrong: "#B8C5BB",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#46564B",
      accent: "#93C7A1",
      accentInk: "#0F1712",
      accentDim: "#4F7D5C",
      danger: "#E58E84",
      success: "#A7D6B4",
      scrim: "rgba(8,12,9,0.74)",
      highlight: "#93C7A114",
      bubbleInText: "#ECF2E9",
      bubbleOutText: "#ECF2E9",
      wall: "#101512",
      list: "#101512",
      skeleton: "#FFFFFF12",
      link: "#93C7A1",
      meta: "#9AA99E",
      metaOut: "#9FADA3",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#93C7A166",
    },
  },
  {
    id: "cobalt",
    name: "Cobalt",
    note: "Cool slate and blue",
    scheme: "dark",
    colors: {
      ground: "#0F1218",
      sunk: "#090C11",
      surface: "#161A22",
      raised: "#222836",
      bubbleIn: "#1A1F29",
      bubbleOut: "#293246",
      text: "#E9EDF5",
      muted: "#98A2B3",
      mutedStrong: "#B8C1CE",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#414B5E",
      accent: "#7FA9E8",
      accentInk: "#0B1018",
      accentDim: "#3C5E8F",
      danger: "#E8897D",
      success: "#8FC0A8",
      scrim: "rgba(8,10,14,0.74)",
      highlight: "#7FA9E814",
      bubbleInText: "#E9EDF5",
      bubbleOutText: "#E9EDF5",
      wall: "#0F1218",
      list: "#0F1218",
      skeleton: "#FFFFFF12",
      link: "#7FA9E8",
      meta: "#98A2B3",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#7FA9E866",
    },
  },
  {
    id: "violet",
    name: "Violet",
    note: "Plum and lilac",
    scheme: "dark",
    colors: {
      ground: "#141019",
      sunk: "#0C0911",
      surface: "#1B1622",
      raised: "#282132",
      bubbleIn: "#1F1928",
      bubbleOut: "#332843",
      text: "#EFEAF5",
      muted: "#A69BB3",
      mutedStrong: "#C3B9CE",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#4E425C",
      accent: "#B79BE8",
      accentInk: "#120D18",
      accentDim: "#6A4F93",
      danger: "#E58E9A",
      success: "#9DC7AE",
      scrim: "rgba(10,8,13,0.74)",
      highlight: "#B79BE814",
      bubbleInText: "#EFEAF5",
      bubbleOutText: "#EFEAF5",
      wall: "#141019",
      list: "#141019",
      skeleton: "#FFFFFF12",
      link: "#B79BE8",
      meta: "#A69BB3",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#B79BE866",
    },
  },
  {
    id: "clay",
    name: "Clay",
    note: "Terracotta and ember",
    scheme: "dark",
    colors: {
      ground: "#17110F",
      sunk: "#0F0B09",
      surface: "#201815",
      raised: "#2E231E",
      bubbleIn: "#241A16",
      bubbleOut: "#3D2A22",
      text: "#F2EAE4",
      muted: "#AC9B92",
      mutedStrong: "#C8B7AD",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#56453C",
      accent: "#E08C6A",
      accentInk: "#170D09",
      accentDim: "#8A4E36",
      danger: "#E8897D",
      success: "#A6C4A6",
      scrim: "rgba(14,10,8,0.74)",
      highlight: "#E08C6A14",
      bubbleInText: "#F2EAE4",
      bubbleOutText: "#F2EAE4",
      wall: "#17110F",
      list: "#17110F",
      skeleton: "#FFFFFF12",
      link: "#E08C6A",
      meta: "#AC9B92",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#E08C6A66",
    },
  },
];

/** Alias kept for callers that expect the mobile `PALETTES` name. */
export const PALETTES: Palette[] = USER_PALETTES;

export const USER_PALETTE_IDS = USER_PALETTES.map(
  (palette) => palette.id,
) as UserPaletteId[];

export function isUserPaletteId(value: unknown): value is UserPaletteId {
  return (
    typeof value === "string" &&
    (USER_PALETTE_IDS as string[]).includes(value)
  );
}

export function isPaletteId(value: unknown): value is PaletteId {
  return (
    isUserPaletteId(value) ||
    (typeof value === "string" && value === CUSTOM_PALETTE_ID)
  );
}

/** Any stored value; missing, `house` and unknown values mean the house look. */
export function parsePaletteSelection(value: unknown): PaletteSelection {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (isPaletteId(normalized)) return normalized;
  return null;
}

/** The stock or derived palette for a selection. */
export function paletteById(
  id: PaletteId | string,
  custom: CustomPaletteChoice | null = null,
): Palette {
  if (id === CUSTOM_PALETTE_ID) {
    return deriveCustomPalette(
      custom ?? defaultCustomChoice(USER_PALETTES[0] as Palette),
    );
  }
  return (
    USER_PALETTES.find((palette) => palette.id === id) ??
    (USER_PALETTES[0] as Palette)
  );
}

/** The palette painted by ppipac at `scheme`; `null` means the house look. */
export function paletteForPpipac(
  selection: PaletteSelection,
  scheme: PaletteScheme,
  custom: CustomPaletteChoice | null = null,
): Palette | null {
  if (!selection) return null;
  if (selection === CUSTOM_PALETTE_ID && !custom) return null;
  return schemePalette(paletteById(selection, custom), scheme);
}

export { parseCustomPalette } from "./palette-custom";
