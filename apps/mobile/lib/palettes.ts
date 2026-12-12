//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Color palettes.
 *
 * React Native bakes `StyleSheet.create` values at module load, so a palette
 * cannot be swapped under a running JS bundle without stale styles. The chosen
 * id is stored synchronously and the app reloads once; that keeps every screen
 * consistent instead of half-recoloured.
 */

import { File, Paths } from "expo-file-system";

export type PaletteId = "graphite" | "moss" | "cobalt" | "violet" | "clay";

export interface PaletteColors {
  ground: string;
  sunk: string;
  surface: string;
  raised: string;
  bubbleIn: string;
  bubbleOut: string;
  text: string;
  muted: string;
  mutedStrong: string;
  rule: string;
  ruleStrong: string;
  edge: string;
  accent: string;
  accentInk: string;
  accentDim: string;
  danger: string;
  success: string;
  scrim: string;
  highlight: string;
}

export interface Palette {
  id: PaletteId;
  name: string;
  note: string;
  colors: PaletteColors;
}

export const PALETTES: Palette[] = [
  {
    id: "graphite",
    name: "Graphite",
    note: "Warm black and brass",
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
    },
  },
  {
    id: "moss",
    name: "Moss",
    note: "Deep green and sage",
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
    },
  },
  {
    id: "cobalt",
    name: "Cobalt",
    note: "Cool slate and blue",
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
    },
  },
  {
    id: "violet",
    name: "Violet",
    note: "Plum and lilac",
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
    },
  },
  {
    id: "clay",
    name: "Clay",
    note: "Terracotta and ember",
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
    },
  },
];

const DEFAULT_PALETTE: PaletteId = "graphite";
const PALETTE_FILE = "ppipac-palette.txt";

/** `null` on platforms without a document directory (web smoke build). */
function paletteFile(): File | null {
  try {
    return new File(Paths.document, PALETTE_FILE);
  } catch {
    return null;
  }
}

export function isPaletteId(value: string): value is PaletteId {
  return PALETTES.some((palette) => palette.id === value);
}

/** Read at module load; a missing or unreadable file falls back to graphite. */
export function readPaletteId(): PaletteId {
  try {
    const file = paletteFile();
    if (!file || !file.exists) return DEFAULT_PALETTE;
    const stored = file.textSync().trim();
    return isPaletteId(stored) ? stored : DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function writePaletteId(id: PaletteId): void {
  try {
    const file = paletteFile();
    if (!file) return;
    file.writeSync(id);
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

export function paletteById(id: PaletteId): Palette {
  return PALETTES.find((palette) => palette.id === id) ?? (PALETTES[0] as Palette);
}

/**
 * Persist the choice and restart the JS bundle. Styles are created once per
 * module, so a reload is the only way to repaint every screen consistently.
 */
export function applyPalette(id: PaletteId): void {
  writePaletteId(id);
  void import("expo-updates")
    .then((Updates) => Updates.reloadAsync())
    .catch(() => {
      void import("react-native")
        .then(({ DevSettings }) => {
          if (typeof DevSettings.reload === "function") DevSettings.reload();
        })
        .catch(() => {});
    });
}
