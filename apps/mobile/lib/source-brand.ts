import type { ChatSource, Source } from "./types";

/**
 * The real brand mark for a network, when one ships in `brand-icons.tsx`.
 * Kept outside the component so node-based tests can check the mapping.
 */
export type SourceBrand =
  | "whatsapp"
  | "telegram"
  | "discord"
  | "slack"
  | "matrix"
  | "instagram"
  | "facebook"
  | "snapchat";

const SOURCE_BRANDS: Partial<Record<ChatSource, SourceBrand>> = {
  whatsapp: "whatsapp",
  telegram: "telegram",
  discord: "discord",
  slack: "slack",
  matrix: "matrix",
  instagram: "instagram",
  facebook: "facebook",
  snapchat: "snapchat",
};

/** Fallback letters for a source with no brand mark (or local rooms). */
const MONOGRAMS: Record<ChatSource, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  slack: "SL",
  matrix: "MX",
  instagram: "IG",
  facebook: "FB",
  snapchat: "SC",
  sms: "SMS",
  local: "PP",
};

export function sourceBrandName(source: ChatSource | Source): SourceBrand | null {
  return SOURCE_BRANDS[source] ?? null;
}

export function sourceMonogram(source: ChatSource | Source): string {
  return MONOGRAMS[source] ?? "PP";
}
