//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * WhatsApp expects the full international number, but people type the number
 * the way they dial it at home. These helpers add the country code inferred
 * from where the phone is (its time zone) and, failing that, its locale. The
 * screen shows the resolved number before a code is requested, so a wrong
 * guess is visible and easy to fix.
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
 * The instance is run from Czechia, so an unknown device falls back to +420.
 * A person elsewhere sees the guessed number in the field hint and can pick
 * their country from the list.
 */
const DEFAULT_REGION = "CZ";

/**
 * Where the phone is says more about the number than the language it is set
 * to: a Czech number on a phone switched to English still lives in Prague.
 * Time zones are set automatically from the mobile network, so this catches
 * the same thing an IP lookup would, without sending the address anywhere.
 */
const TIMEZONE_REGIONS: Record<string, string> = {
  "Africa/Cairo": "EG",
  "Africa/Johannesburg": "ZA",
  "America/Argentina/Buenos_Aires": "AR",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Mexico_City": "MX",
  "America/New_York": "US",
  "America/Sao_Paulo": "BR",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "Asia/Dubai": "AE",
  "Asia/Jerusalem": "IL",
  "Asia/Kolkata": "IN",
  "Asia/Riyadh": "SA",
  "Asia/Seoul": "KR",
  "Asia/Shanghai": "CN",
  "Asia/Tokyo": "JP",
  "Atlantic/Reykjavik": "IS",
  "Australia/Melbourne": "AU",
  "Australia/Sydney": "AU",
  "Europe/Amsterdam": "NL",
  "Europe/Athens": "GR",
  "Europe/Belgrade": "RS",
  "Europe/Berlin": "DE",
  "Europe/Bratislava": "SK",
  "Europe/Brussels": "BE",
  "Europe/Bucharest": "RO",
  "Europe/Budapest": "HU",
  "Europe/Copenhagen": "DK",
  "Europe/Dublin": "IE",
  "Europe/Helsinki": "FI",
  "Europe/Istanbul": "TR",
  "Europe/Kyiv": "UA",
  "Europe/Kiev": "UA",
  "Europe/Lisbon": "PT",
  "Europe/Ljubljana": "SI",
  "Europe/London": "GB",
  "Europe/Luxembourg": "LU",
  "Europe/Madrid": "ES",
  "Europe/Malta": "MT",
  "Europe/Minsk": "BY",
  "Europe/Moscow": "RU",
  "Europe/Oslo": "NO",
  "Europe/Paris": "FR",
  "Europe/Podgorica": "ME",
  "Europe/Prague": "CZ",
  "Europe/Riga": "LV",
  "Europe/Rome": "IT",
  "Europe/Sarajevo": "BA",
  "Europe/Skopje": "MK",
  "Europe/Sofia": "BG",
  "Europe/Stockholm": "SE",
  "Europe/Tallinn": "EE",
  "Europe/Vienna": "AT",
  "Europe/Vilnius": "LT",
  "Europe/Warsaw": "PL",
  "Europe/Zagreb": "HR",
  "Europe/Zurich": "CH",
  "Pacific/Auckland": "NZ",
};

export interface Country {
  region: string;
  name: string;
  dial: string;
}

/** The picker list, alphabetical by English name. */
export const COUNTRIES: readonly Country[] = [
  { region: "AE", name: "United Arab Emirates", dial: "971" },
  { region: "AR", name: "Argentina", dial: "54" },
  { region: "AT", name: "Austria", dial: "43" },
  { region: "AU", name: "Australia", dial: "61" },
  { region: "BA", name: "Bosnia and Herzegovina", dial: "387" },
  { region: "BE", name: "Belgium", dial: "32" },
  { region: "BG", name: "Bulgaria", dial: "359" },
  { region: "BR", name: "Brazil", dial: "55" },
  { region: "CA", name: "Canada", dial: "1" },
  { region: "CH", name: "Switzerland", dial: "41" },
  { region: "CN", name: "China", dial: "86" },
  { region: "CY", name: "Cyprus", dial: "357" },
  { region: "CZ", name: "Czechia", dial: "420" },
  { region: "DE", name: "Germany", dial: "49" },
  { region: "DK", name: "Denmark", dial: "45" },
  { region: "EE", name: "Estonia", dial: "372" },
  { region: "EG", name: "Egypt", dial: "20" },
  { region: "ES", name: "Spain", dial: "34" },
  { region: "FI", name: "Finland", dial: "358" },
  { region: "FR", name: "France", dial: "33" },
  { region: "GB", name: "United Kingdom", dial: "44" },
  { region: "GR", name: "Greece", dial: "30" },
  { region: "HR", name: "Croatia", dial: "385" },
  { region: "HU", name: "Hungary", dial: "36" },
  { region: "IE", name: "Ireland", dial: "353" },
  { region: "IL", name: "Israel", dial: "972" },
  { region: "IN", name: "India", dial: "91" },
  { region: "IS", name: "Iceland", dial: "354" },
  { region: "IT", name: "Italy", dial: "39" },
  { region: "JP", name: "Japan", dial: "81" },
  { region: "KR", name: "South Korea", dial: "82" },
  { region: "LT", name: "Lithuania", dial: "370" },
  { region: "LU", name: "Luxembourg", dial: "352" },
  { region: "LV", name: "Latvia", dial: "371" },
  { region: "MD", name: "Moldova", dial: "373" },
  { region: "ME", name: "Montenegro", dial: "382" },
  { region: "MK", name: "North Macedonia", dial: "389" },
  { region: "MT", name: "Malta", dial: "356" },
  { region: "MX", name: "Mexico", dial: "52" },
  { region: "NL", name: "Netherlands", dial: "31" },
  { region: "NO", name: "Norway", dial: "47" },
  { region: "NZ", name: "New Zealand", dial: "64" },
  { region: "PL", name: "Poland", dial: "48" },
  { region: "PT", name: "Portugal", dial: "351" },
  { region: "RO", name: "Romania", dial: "40" },
  { region: "RS", name: "Serbia", dial: "381" },
  { region: "RU", name: "Russia", dial: "7" },
  { region: "SA", name: "Saudi Arabia", dial: "966" },
  { region: "SE", name: "Sweden", dial: "46" },
  { region: "SI", name: "Slovenia", dial: "386" },
  { region: "SK", name: "Slovakia", dial: "421" },
  { region: "TR", name: "Türkiye", dial: "90" },
  { region: "UA", name: "Ukraine", dial: "380" },
  { region: "US", name: "United States", dial: "1" },
  { region: "ZA", name: "South Africa", dial: "27" },
];

/** Regional indicator pair; Android and iOS both render these as flags. */
export function flagEmoji(region: string): string {
  const code = region.toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(
    ...Array.from(code, (letter) => 0x1f1a5 + letter.charCodeAt(0)),
  );
}

export function countryForRegion(region: string): Country {
  const code = region.toUpperCase();
  return (
    COUNTRIES.find((country) => country.region === code) ??
    COUNTRIES.find((country) => country.region === DEFAULT_REGION) ??
    COUNTRIES[0]!
  );
}

// The picker's choice survives while the app runs, so a person who is not in
// Czechia does not have to pick their country again on every visit.
let rememberedRegion: string | null = null;

export function preferredRegion(): string {
  return rememberedRegion ?? deviceRegion();
}

export function rememberRegion(region: string): void {
  rememberedRegion = region.toUpperCase();
}

/** `"cs-CZ"` / `"en_US"` -> `"CZ"`; unknown input -> the default region. */
export function regionFromLocale(locale: string | undefined): string {
  if (!locale) return DEFAULT_REGION;
  const parts = locale.replace(/_/g, "-").split("-");
  for (const part of parts.slice(1)) {
    if (/^[A-Za-z]{2}$/.test(part)) return part.toUpperCase();
  }
  return DEFAULT_REGION;
}

/** `"Europe/Prague"` -> `"CZ"`; an unknown or aliased zone returns null. */
export function regionFromTimeZone(timeZone: string | undefined): string | null {
  if (!timeZone) return null;
  const exact = TIMEZONE_REGIONS[timeZone];
  if (exact !== undefined) return exact;
  // iOS and Android occasionally disagree on capitalisation.
  const lower = timeZone.toLowerCase();
  for (const [zone, region] of Object.entries(TIMEZONE_REGIONS)) {
    if (zone.toLowerCase() === lower) return region;
  }
  return null;
}

/** The device time zone; `Intl` is available in Hermes and the browser. */
export function deviceTimeZone(): string | undefined {
  try {
    const zone =
      typeof Intl !== "undefined" &&
      typeof Intl.DateTimeFormat === "function"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined;
    return typeof zone === "string" && zone !== "" ? zone : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Best guess from the device: time zone first (it follows the network, so it
 * is right even when the phone's language is English), then the locale.
 */
export function deviceRegion(): string {
  const fromTimeZone = regionFromTimeZone(deviceTimeZone());
  if (fromTimeZone !== null) return fromTimeZone;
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
/**
 * The part of an international number after the dial code, so a field can be
 * prefilled with something the person can edit (`792 266 256`, not
 * `420 792 266 256`).
 */
export function nationalDigits(digits: string, region = deviceRegion()): string {
  const code = dialCodeForRegion(region);
  if (digits.startsWith(code) && digits.length > code.length + 6) {
    return digits.slice(code.length);
  }
  return digits;
}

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

/**
 * E.164 from what the person typed plus the picked country. Returns null when
 * the result is too short/long to be a real number, so a screen can say so
 * before calling the server. Shared by SMS and the unified New chat screen;
 * `sms.ts` re-exports it under its historical name.
 */
export function smsPhoneToE164(
  raw: string,
  region: string,
): string | null {
  const digits = toInternationalDigits(raw, region);
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  return `+${digits}`;
}
