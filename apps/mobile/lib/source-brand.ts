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

/**
 * Only WhatsApp and Instagram are stable in 1.0. Every other network works but
 * is marked experimental wherever it is listed or connected. Local ppipac rooms
 * are not a network, so they are never marked.
 */
export function isExperimentalSource(source: ChatSource | Source): boolean {
  return source !== "whatsapp" && source !== "instagram" && source !== "local";
}

export function sourceBrandName(source: ChatSource | Source): SourceBrand | null {
  return SOURCE_BRANDS[source] ?? null;
}

export function sourceMonogram(source: ChatSource | Source): string {
  return MONOGRAMS[source] ?? "PP";
}
