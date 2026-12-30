/**
 * WhatsApp status classification and freshness rules shared by every screen.
 *
 * The bridge can briefly drop and re-open its socket while the phone stays
 * linked. A transient `reconnecting` (or `connecting`) state is not an alarm
 * and must not make the app look unlinked; only a real `disconnected`/`error`
 * is down. Status payloads also carry `updated_at` (and optionally a monotonic
 * sequence); older payloads without either keep working as before.
 */
import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  translate,
  type Locale,
  type TranslationKey,
} from "@/lib/i18n/locales";

export type WhatsAppUiState =
  | "connected"
  | "reconnecting"
  | "pairing"
  | "error"
  | "disconnected";

type LooseRecord = Record<string, unknown>;

function recordOf(value: unknown): LooseRecord | null {
  return value && typeof value === "object" ? (value as LooseRecord) : null;
}

export function whatsappStateWord(
  status: WhatsAppStatus | null | undefined,
): string {
  const record = recordOf(status);
  return typeof record?.state === "string" ? record.state : "";
}

export function whatsappUiState(
  status: WhatsAppStatus | null | undefined,
): WhatsAppUiState {
  switch (whatsappStateWord(status)) {
    case "connected":
      return "connected";
    case "reconnecting":
    case "connecting":
      return "reconnecting";
    case "pairing":
      return "pairing";
    case "error":
      return "error";
    default:
      return "disconnected";
  }
}

export function isWhatsAppConnected(
  status: WhatsAppStatus | null | undefined,
): boolean {
  return whatsappUiState(status) === "connected";
}

export function isWhatsAppReconnecting(
  status: WhatsAppStatus | null | undefined,
): boolean {
  return whatsappUiState(status) === "reconnecting";
}

export function isWhatsAppPairing(
  status: WhatsAppStatus | null | undefined,
): boolean {
  return whatsappUiState(status) === "pairing";
}

/** Still linked to WhatsApp: connected or briefly reconnecting. */
export function isWhatsAppLinked(
  status: WhatsAppStatus | null | undefined,
): boolean {
  const ui = whatsappUiState(status);
  return ui === "connected" || ui === "reconnecting";
}

/** Only a real outage is an alarm; transient reconnect/pairing is not. */
export function isWhatsAppDown(
  status: WhatsAppStatus | null | undefined,
): boolean {
  const ui = whatsappUiState(status);
  return ui === "disconnected" || ui === "error";
}

function timestampOf(record: LooseRecord | null): number | null {
  if (!record) return null;
  const raw = record.updated_at ?? record.updatedAt;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function sequenceOf(record: LooseRecord | null): number | null {
  if (!record) return null;
  for (const key of ["sequence", "seq", "revision", "status_seq", "statusSeq"]) {
    const raw = record[key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      // Zero is the legacy "no sequence" value on the wire.
      return raw > 0 ? raw : null;
    }
    if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

function sameWhatsAppContent(
  current: LooseRecord | null,
  incoming: LooseRecord | null,
): boolean {
  if (!current || !incoming) return false;
  return (
    current.state === incoming.state &&
    Boolean(current.connected) === Boolean(incoming.connected) &&
    (current.phone_number ?? null) === (incoming.phone_number ?? null) &&
    (current.last_error ?? null) === (incoming.last_error ?? null) &&
    (current.last_error_code ?? null) === (incoming.last_error_code ?? null)
  );
}

function freshnessSaysStale(
  current: LooseRecord | null,
  incoming: LooseRecord | null,
  sameContent: boolean,
): boolean {
  if (!current || !incoming) return false;
  const currentTime = timestampOf(current);
  const incomingTime = timestampOf(incoming);
  // Older payloads without a timestamp keep existing behaviour.
  if (currentTime === null || incomingTime === null) return false;
  if (incomingTime < currentTime) return true;
  if (incomingTime > currentTime) return false;
  // Same timestamp: the monotonic sequence breaks ties. Zero means legacy.
  const currentSequence = sequenceOf(current);
  const incomingSequence = sequenceOf(incoming);
  if (currentSequence === null && incomingSequence === null) return false;
  const currentRank = currentSequence ?? 0;
  const incomingRank = incomingSequence ?? 0;
  if (incomingRank < currentRank) return true;
  if (incomingRank === currentRank) return !sameContent;
  return false;
}

export function isStaleWhatsAppStatus(
  current: WhatsAppStatus | null | undefined,
  incoming: WhatsAppStatus | null | undefined,
): boolean {
  const currentRecord = recordOf(current);
  const incomingRecord = recordOf(incoming);
  return freshnessSaysStale(
    currentRecord,
    incomingRecord,
    sameWhatsAppContent(currentRecord, incomingRecord),
  );
}

/** Return `current` when `incoming` would rewrite it with older state. */
export function selectWhatsAppStatus(
  current: WhatsAppStatus | null,
  incoming: WhatsAppStatus | null,
): WhatsAppStatus | null {
  if (!incoming) return current;
  return isStaleWhatsAppStatus(current, incoming) ? current : incoming;
}

export interface AccountOrderLike {
  status?: unknown;
  last_error?: string | null;
  updated_at?: string;
  updatedAt?: string;
  sequence?: unknown;
  seq?: unknown;
  revision?: unknown;
}

function sameAccountContent(
  current: LooseRecord | null,
  incoming: LooseRecord | null,
): boolean {
  if (!current || !incoming) return false;
  return (
    current.status === incoming.status &&
    (current.last_error ?? null) === (incoming.last_error ?? null)
  );
}

export function isStaleAccountUpdate(
  current: AccountOrderLike | null | undefined,
  incoming: AccountOrderLike | null | undefined,
): boolean {
  const currentRecord = recordOf(current);
  const incomingRecord = recordOf(incoming);
  return freshnessSaysStale(
    currentRecord,
    incomingRecord,
    sameAccountContent(currentRecord, incomingRecord),
  );
}

/**
 * Merge an authoritative account list with the current local list, keeping a
 * fresher local row when the response is older. New server rows still win and
 * removed ids still disappear.
 */
export function mergeAccountsByFreshness<T extends AccountOrderLike & { id: string }>(
  current: T[],
  incoming: T[],
): T[] {
  const byId = new Map(current.map((account) => [account.id, account]));
  return incoming.map((account) => {
    const existing = byId.get(account.id);
    return existing && isStaleAccountUpdate(existing, account)
      ? existing
      : account;
  });
}

/* ------------------------------------------------------------------------- */
/* Phone-number pairing (mobile connect.tsx parity)                          */
/* ------------------------------------------------------------------------- */

/**
 * The 8-character code WhatsApp shows under "Link with phone number instead".
 * It arrives over the WebSocket as `whatsapp.pairing_code`; it is never stored.
 */
export interface WhatsAppPairingCode {
  code: string;
  phone_number: string;
  expires_at: string;
}

/** Refresh this many seconds before expiry, matching mobile `pairing.ts`. */
export const PAIRING_REFRESH_LEAD_SECONDS = 15;

export interface WhatsAppPairingView {
  /** The raw code, without the dash. */
  code: string;
  /** `ABCD-EFGH`, the shape WhatsApp's screen shows. */
  shownCode: string;
  phoneNumber: string;
  expiresAt: number;
  /** Whole seconds, never negative. */
  secondsLeft: number;
  /** Close enough to expiry to ask for the next code. */
  expiring: boolean;
  /** At zero: the code is dead and must not be shown as usable. */
  expired: boolean;
  /** One refresh per code; a new code has a new key. */
  refreshKey: string;
}

export function formatPairingCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function pairingCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function pairingView(
  pairingCode: WhatsAppPairingCode | null | undefined,
  now: number,
): WhatsAppPairingView | null {
  if (!pairingCode || typeof pairingCode.code !== "string") return null;
  const code = pairingCode.code.trim();
  if (!code) return null;
  const expiresAt = Date.parse(pairingCode.expires_at);
  if (!Number.isFinite(expiresAt)) return null;
  const secondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1_000));
  return {
    code,
    shownCode: formatPairingCode(code),
    phoneNumber: pairingCode.phone_number,
    expiresAt,
    secondsLeft,
    expiring: secondsLeft > 0 && secondsLeft <= PAIRING_REFRESH_LEAD_SECONDS,
    expired: secondsLeft === 0,
    refreshKey: `${code}:${pairingCode.expires_at}`,
  };
}

/**
 * True once per code. The caller records `lastRefreshKey` *before* asking the
 * bridge, so a slow request cannot be started twice for the same code.
 */
export function shouldRefreshPairing(
  view: WhatsAppPairingView | null,
  lastRefreshKey: string | null,
): boolean {
  if (view === null) return false;
  if (view.refreshKey === lastRefreshKey) return false;
  return view.expiring || view.expired;
}

export type WhatsAppPairingFailureKind =
  | "expired"
  | "rejected"
  | "rate_limited"
  | "wrong_number"
  | "unavailable"
  | "device_removed"
  | "logged_out"
  | "network"
  | "unknown";

export type WhatsAppPairingFailureAction = "new_code" | "edit_number" | "qr";

export interface WhatsAppPairingFailureCopy {
  kind: WhatsAppPairingFailureKind;
  title: string;
  /** What to do next, always present: never a bare "something went wrong". */
  body: string;
  action: WhatsAppPairingFailureAction;
}

const PAIRING_COPY_KEYS: Record<
  WhatsAppPairingFailureKind,
  {
    title: TranslationKey;
    body: TranslationKey;
    action: WhatsAppPairingFailureAction;
  }
> = {
  expired: {
    title: "pairing.fail.expiredTitle",
    body: "pairing.fail.expiredBody",
    action: "new_code",
  },
  rejected: {
    title: "pairing.fail.rejectedTitle",
    body: "pairing.fail.rejectedBody",
    action: "new_code",
  },
  rate_limited: {
    title: "pairing.fail.rateTitle",
    body: "pairing.fail.rateBody",
    action: "qr",
  },
  wrong_number: {
    title: "pairing.fail.wrongTitle",
    body: "pairing.fail.wrongBody",
    action: "edit_number",
  },
  unavailable: {
    title: "pairing.fail.unavailableTitle",
    body: "pairing.fail.unavailableBody",
    action: "new_code",
  },
  device_removed: {
    title: "pairing.fail.removedTitle",
    body: "pairing.fail.removedBody",
    action: "new_code",
  },
  logged_out: {
    title: "pairing.fail.loggedOutTitle",
    body: "pairing.fail.loggedOutBody",
    action: "new_code",
  },
  network: {
    title: "pairing.fail.networkTitle",
    body: "pairing.fail.networkBody",
    action: "new_code",
  },
  unknown: {
    title: "pairing.fail.unknownTitle",
    body: "pairing.fail.unknownBody",
    action: "new_code",
  },
};

const PAIRING_ERROR_KINDS: Record<string, WhatsAppPairingFailureKind> = {
  pairing_expired: "expired",
  pairing_rejected: "rejected",
  pairing_rate_limited: "rate_limited",
  pairing_wrong_number: "wrong_number",
  pairing_unavailable: "unavailable",
  device_removed: "device_removed",
  logged_out: "logged_out",
  network: "network",
};

/**
 * The copy for a failed pairing attempt, or `null` while nothing failed.
 * `reconnecting` never shows a stale `last_error` from an earlier attempt.
 */
export function pairingFailureCopy(
  status: WhatsAppStatus | null | undefined,
  locale: Locale = "en",
): WhatsAppPairingFailureCopy | null {
  if (!status) return null;
  if (status.connected) return null;
  if (whatsappUiState(status) === "reconnecting") return null;

  const kind = status.last_error_code
    ? PAIRING_ERROR_KINDS[status.last_error_code]
    : undefined;
  const copyFor = (value: WhatsAppPairingFailureKind): WhatsAppPairingFailureCopy => {
    const keys = PAIRING_COPY_KEYS[value];
    return {
      kind: value,
      title: translate(locale, keys.title),
      body: translate(locale, keys.body),
      action: keys.action,
    };
  };
  if (kind !== undefined) return copyFor(kind);

  if (status.state === "error") {
    const unknown = copyFor("unknown");
    if (status.last_error) {
      return { ...unknown, body: `${status.last_error} ${unknown.body}` };
    }
    return unknown;
  }
  return null;
}

/** Stable status word shown in the panel header (mobile connect parity). */
export function whatsappStatusWord(
  status: WhatsAppStatus | null | undefined,
): string {
  switch (whatsappUiState(status)) {
    case "connected":
      return "Connected";
    case "reconnecting":
      return "Reconnecting…";
    case "pairing":
      return "Pairing";
    case "error":
      return "Error";
    default:
      return "Off";
  }
}

export const WHATSAPP_RECONNECTING_BODY =
  "WhatsApp is reconnecting. Messages will sync again when the link is back.";

/**
 * Reconnecting owns the message: a stale pairing error from an earlier
 * attempt (often with an older timestamp) must not replace it with an alarm.
 */
export function whatsappReconnectingCopy(
  status: WhatsAppStatus | null | undefined,
): string | null {
  return whatsappUiState(status) === "reconnecting"
    ? WHATSAPP_RECONNECTING_BODY
    : null;
}

/** Device-name hint: the bridge labels the linked device (`WA_DEVICE_NAME`). */
export const WHATSAPP_DEVICE_NAME = "ppipac";

export const WHATSAPP_DEVICE_NAME_NOTE =
  "WhatsApp lists this server as a linked device. Android companion pairings use the device name ppipac (shown as Android (ppipac)); re-pairing replaces the old linked device.";

export const WHATSAPP_PAIRING_STEPS: readonly string[] = [
  "Open WhatsApp on the phone with this number",
  "Tap Settings, then Linked devices",
  "Tap Link a device",
  "Tap Link with phone number instead",
  "Type the code above",
];

/* ------------------------------------------------------------------------- */
/* Phone field helpers (mobile `lib/phone.ts` parity)                        */
/* ------------------------------------------------------------------------- */

export interface WhatsAppCountry {
  region: string;
  name: string;
  dial: string;
}

const DIAL_CODES: Record<string, string> = {
  AR: "54", AT: "43", AU: "61", BA: "387", BE: "32", BG: "359",
  BR: "55", CA: "1", CH: "41", CN: "86", CY: "357", CZ: "420",
  DE: "49", DK: "45", EE: "372", EG: "20", ES: "34", FI: "358",
  FR: "33", GB: "44", GR: "30", HR: "385", HU: "36", IE: "353",
  IL: "972", IN: "91", IS: "354", IT: "39", JP: "81", KR: "82",
  LT: "370", LU: "352", LV: "371", MD: "373", ME: "382", MK: "389",
  MT: "356", MX: "52", NL: "31", NO: "47", NZ: "64", PL: "48",
  PT: "351", RO: "40", RS: "381", RU: "7", SA: "966", SE: "46",
  SI: "386", SK: "421", TR: "90", UA: "380", US: "1", ZA: "27",
  AE: "971",
};

export const DEFAULT_PHONE_REGION = "CZ";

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

export const WHATSAPP_COUNTRIES: readonly WhatsAppCountry[] = [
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

export function flagEmoji(region: string): string {
  const code = region.toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(
    ...Array.from(code, (letter) => 0x1f1a5 + letter.charCodeAt(0)),
  );
}

export function countryForRegion(region: string): WhatsAppCountry {
  const code = region.toUpperCase();
  return (
    WHATSAPP_COUNTRIES.find((country) => country.region === code) ??
    WHATSAPP_COUNTRIES.find(
      (country) => country.region === DEFAULT_PHONE_REGION,
    ) ??
    WHATSAPP_COUNTRIES[0]!
  );
}

export function regionFromLocale(locale: string | undefined): string {
  if (!locale) return DEFAULT_PHONE_REGION;
  const parts = locale.replace(/_/g, "-").split("-");
  for (const part of parts.slice(1)) {
    if (/^[A-Za-z]{2}$/.test(part)) return part.toUpperCase();
  }
  return DEFAULT_PHONE_REGION;
}

export function regionFromTimeZone(timeZone: string | undefined): string | null {
  if (!timeZone) return null;
  const exact = TIMEZONE_REGIONS[timeZone];
  if (exact !== undefined) return exact;
  const lower = timeZone.toLowerCase();
  for (const [zone, region] of Object.entries(TIMEZONE_REGIONS)) {
    if (zone.toLowerCase() === lower) return region;
  }
  return null;
}

export function dialCodeForRegion(region: string): string {
  return (
    DIAL_CODES[region.toUpperCase()] ??
    DIAL_CODES[DEFAULT_PHONE_REGION] ??
    "420"
  );
}

/** Best guess from the browser's clock zone, then locale (mobile parity). */
export function preferredPhoneRegion(
  locale?: string,
  timeZone?: string,
): string {
  const fromZone = regionFromTimeZone(timeZone);
  if (fromZone !== null) return fromZone;
  return regionFromLocale(locale);
}

/**
 * Digits with the country code, ready for `POST /whatsapp/session`
 * `{ phone_number }`. Mirrors mobile `lib/phone.ts:toInternationalDigits`.
 */
export function toInternationalDigits(
  raw: string,
  region: string = DEFAULT_PHONE_REGION,
): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";

  const explicit = trimmed.startsWith("+");
  let digits = trimmed.replace(/\D/g, "");
  if (explicit) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits === "") return "";

  if (digits.startsWith("0")) digits = digits.slice(1);

  const code = dialCodeForRegion(region);
  if (digits.length < 8) return code + digits;
  if (digits.length > 10 && !digits.startsWith(code)) return digits;
  if (digits.startsWith(code) && digits.length >= code.length + 7) {
    return digits;
  }
  return code + digits;
}
