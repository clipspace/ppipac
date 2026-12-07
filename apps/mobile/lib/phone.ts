//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * WhatsApp expects the full international number, but people type the number
 * the way they dial it at home. These helpers add the country code inferred
 * from the phone's locale, and the screen shows the resolved number before a
 * code is requested, so a wrong guess is visible and easy to fix.
 *
 * Nothing here is authoritative: WhatsApp still decides whether the number is
 * valid, and the UI always lets the person type "+…" themselves.
 */

/** Dial codes for the regions this beta realistically sees. */
const DIAL_CODES: Record<string, string> = {
  AR: "54",
  AT: "43",
  AU: "61",
  BA: "387",
  BE: "32",
  BG: "359",
  BR: "55",
  CA: "1",
  CH: "41",
  CN: "86",
  CY: "357",
  CZ: "420",
  DE: "49",
  DK: "45",
  EE: "372",
  EG: "20",
  ES: "34",
  FI: "358",
  FR: "33",
  GB: "44",
  GR: "30",
  HR: "385",
  HU: "36",
  IE: "353",
  IL: "972",
  IN: "91",
  IS: "354",
  IT: "39",
  JP: "81",
  KR: "82",
  LT: "370",
  LU: "352",
  LV: "371",
  MD: "373",
  ME: "382",
  MK: "389",
  MT: "356",
  MX: "52",
  NL: "31",
  NO: "47",
  NZ: "64",
  PL: "48",
  PT: "351",
  RO: "40",
  RS: "381",
  RU: "7",
  SA: "966",
  SE: "46",
  SI: "386",
  SK: "421",
  TR: "90",
  UA: "380",
  US: "1",
  ZA: "27",
  AE: "971",
};

/**
 * The instance is run from Czechia, so an unknown locale falls back to +420.
 * A person elsewhere sees the guessed number in the field hint and can type
 * "+" to override it.
 */
const DEFAULT_REGION = "CZ";

/** `"cs-CZ"` / `"en_US"` -> `"CZ"`; unknown input -> the default region. */
export function regionFromLocale(locale: string | undefined): string {
  if (!locale) return DEFAULT_REGION;
  const parts = locale.replace(/_/g, "-").split("-");
  for (const part of parts.slice(1)) {
    if (/^[A-Za-z]{2}$/.test(part)) return part.toUpperCase();
  }
  return DEFAULT_REGION;
}

/** Best guess from the device; `Intl` is available in Hermes and the browser. */
export function deviceRegion(): string {
  try {
    const locale =
      typeof Intl !== "undefined" &&
      typeof Intl.DateTimeFormat === "function"
        ? Intl.DateTimeFormat().resolvedOptions().locale
        : undefined;
    return regionFromLocale(locale);
  } catch {
    return DEFAULT_REGION;
  }
}

export function dialCodeForRegion(region: string): string {
  return DIAL_CODES[region.toUpperCase()] ?? DIAL_CODES[DEFAULT_REGION] ?? "420";
}

/**
 * Digits with the country code, ready for `requestPairingCode`.
 *
 * - `+420 777 123 456` and `00420777123456` are trusted as typed.
 * - A national trunk `0` (`020 7946 0958`) is dropped before the prefix.
 * - Numbers already carrying a country code (11+ digits) are left alone, so a
 *   person who types `420777123456` is not given `420420777123456`.
 * - Everything else gets the locale's dial code in front.
 */
export function toInternationalDigits(
  raw: string,
  region = deviceRegion(),
): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";

  const explicit = trimmed.startsWith("+");
  let digits = trimmed.replace(/\D/g, "");
  if (explicit) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits === "") return "";

  // National trunk prefix: 0 is never part of an international number.
  if (digits.startsWith("0")) digits = digits.slice(1);

  const code = dialCodeForRegion(region);
  if (digits.length < 8) return code + digits;
  if (digits.length > 10 && !digits.startsWith(code)) return digits;
  if (digits.startsWith(code) && digits.length >= code.length + 7) {
    return digits;
  }
  return code + digits;
}
