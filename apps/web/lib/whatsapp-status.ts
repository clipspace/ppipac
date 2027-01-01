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
 * True once per code key. A still-valid code is never rotated proactively:
 * the user keeps the same code for its full TTL and asks for another one only
 * with the explicit refresh action. Only an already-expired code reports
 * `true` here, so a caller can label its manual retry.
 */
export function shouldRefreshPairing(
  view: WhatsAppPairingView | null,
  lastRefreshKey: string | null,
): boolean {
  if (view === null) return false;
  if (view.refreshKey === lastRefreshKey) return false;
  return view.expired;
}

/* ------------------------------------------------------------------------- */
/* Recoverable pairing state (REST + WebSocket replay)                       */
/* ------------------------------------------------------------------------- */

export type WhatsAppPairingPhase =
  | "idle"
  | "requesting"
  | "waiting"
  | "expired"
  | "stopped"
  | "linked"
  | "error";

export interface WhatsAppPairingState {
  phase: WhatsAppPairingPhase;
  /** Raw server status/phase word, when one was sent. */
  status: string | null;
  code: string | null;
  phoneNumber: string | null;
  expiresAt: string | null;
  error: string | null;
  errorCode: string | null;
  deviceName: string | null;
  updatedAt: string | null;
  sequence: number | null;
  /** The payload carried pairing-specific fields (not only a bare status). */
  explicit: boolean;
}

const PHASE_ALIASES: Record<string, WhatsAppPairingPhase> = {
  idle: "idle",
  none: "idle",
  inactive: "idle",
  new: "idle",
  disconnected: "idle",
  stop: "stopped",
  stopped: "stopped",
  cancel: "stopped",
  cancelled: "stopped",
  canceled: "stopped",
  abandon: "stopped",
  abandoned: "stopped",
  off: "stopped",
  requesting: "requesting",
  requesting_code: "requesting",
  requestingcode: "requesting",
  preparing: "requesting",
  preparing_code: "requesting",
  starting: "requesting",
  pending_code: "requesting",
  connecting: "requesting",
  waiting: "waiting",
  waiting_for_approval: "waiting",
  waitingforapproval: "waiting",
  awaiting_approval: "waiting",
  awaitingapproval: "waiting",
  code_ready: "waiting",
  code_issued: "waiting",
  code_sent: "waiting",
  active: "waiting",
  pending: "waiting",
  expired: "expired",
  code_expired: "expired",
  timeout: "expired",
  timed_out: "expired",
  qr: "requesting",
  linked: "linked",
  connected: "linked",
  paired: "linked",
  complete: "linked",
  completed: "linked",
  finished: "linked",
  done: "linked",
  error: "error",
  failed: "error",
  rejected: "error",
  pairing_error: "error",
  unavailable: "error",
};

function normalizedWord(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  return trimmed.replace(/[\s-]+/g, "_");
}

/** `pairing`, `requesting`, `waiting`, `expired`, `stopped`, `linked`, `error`. */
export function normalizeWhatsAppPairingPhase(
  value: unknown,
): WhatsAppPairingPhase | null {
  const normalized = normalizedWord(value);
  if (normalized === null) return null;
  return PHASE_ALIASES[normalized] ?? null;
}

function firstString(
  sources: LooseRecord[],
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    for (const source of sources) {
      const raw = source[key];
      if (typeof raw === "string" && raw.trim() !== "") return raw.trim();
    }
  }
  return null;
}

function firstRaw(
  sources: LooseRecord[],
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    for (const source of sources) {
      if (source[key] !== undefined && source[key] !== null) return source[key];
    }
  }
  return undefined;
}

function firstNumber(
  sources: LooseRecord[],
  keys: readonly string[],
): number | null {
  const raw = firstRaw(sources, keys);
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isoFromUnknown(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1_000;
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  return null;
}

function normalizePairingCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toUpperCase();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\s-]+/g, "");
  if (/^[A-Z0-9]{8}$/.test(compact)) return compact;
  return trimmed;
}

function deviceNameFromValue(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  const record = recordOf(value);
  if (!record) return null;
  const label = firstString([record], [
    "label",
    "display_name",
    "displayName",
    "device_name",
    "deviceName",
    "name",
  ]);
  const platform = firstString([record], ["platform", "os", "browser"]);
  if (label && platform && label.toLowerCase() !== platform.toLowerCase()) {
    return `${platform} (${label})`;
  }
  return label ?? platform;
}

function pairingSources(value: unknown): {
  sources: LooseRecord[];
  root: LooseRecord | null;
  nested: boolean;
} {
  const root = recordOf(value);
  if (!root) return { sources: [], root: null, nested: false };
  const pairing = recordOf(root.pairing) ?? recordOf(root.pairingState) ?? recordOf(root.pairing_state);
  const data = recordOf(root.data);
  const codeObject = recordOf(root.pairing_code) ?? recordOf(root.pairingCode);
  const statusObject = recordOf(root.status);
  const sources: LooseRecord[] = [];
  if (codeObject) sources.push(codeObject);
  if (pairing) sources.push(pairing);
  if (data) {
    const nestedData = pairingSources(data);
    for (const source of nestedData.sources) {
      if (source !== data && !sources.includes(source)) sources.push(source);
    }
    sources.push(data);
  }
  if (statusObject) sources.push(statusObject);
  sources.push(root);
  return {
    sources,
    root,
    nested: Boolean(pairing || codeObject || data || statusObject),
  };
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

function explicitPairingFields(record: LooseRecord | null): boolean {
  if (!record) return false;
  const recordSources = pairingSources(record);
  for (const source of recordSources.sources) {
    for (const key of [
      "phase",
      "pairing_state",
      "pairingState",
      "pairing_status",
      "pairingStatus",
      "code",
      "pairing_code",
      "pairingCode",
      "shown_code",
      "shownCode",
      "expires_at",
      "expiresAt",
      "code_expires_at",
      "codeExpiresAt",
      "device_name",
      "deviceName",
      "linked_device",
      "linkedDevice",
      "linked_device_name",
      "linkedDeviceName",
    ]) {
      if (hasMeaningfulValue(source[key])) return true;
    }
  }
  return recordSources.sources.some(
    (source) =>
      recordOf(source.pairing) !== null ||
      recordOf(source.pairing_state) !== null ||
      recordOf(source.pairingState) !== null,
  );
}

/**
 * Read pairing state from any of the server's documented/flexible shapes:
 * `{ pairing: {...} }`, `{ status: {...} }`, a bare payload, camelCase or
 * snake_case fields, and legacy `whatsapp.pairing_code` event data.
 */
export function parseWhatsAppPairingPayload(
  value: unknown,
  options: { requireExplicit?: boolean; now?: number } = {},
): WhatsAppPairingState | null {
  const { sources, root, nested } = pairingSources(value);
  if (!root) return null;

  const explicit = explicitPairingFields(root);
  if (options.requireExplicit && !explicit) return null;

  const rawPhase =
    firstString(sources, [
      "phase",
      "pairing_phase",
      "pairingPhase",
      "pairing_state",
      "pairingState",
      "pairing_status",
      "pairingStatus",
      "status",
      "state",
    ]) ?? null;

  const code = normalizePairingCode(
    firstRaw(sources, [
      "code",
      "pairing_code",
      "pairingCode",
      "shown_code",
      "shownCode",
    ]),
  );
  const phoneNumber = firstString(sources, [
    "phone_number",
    "phoneNumber",
    "phone",
    "number",
  ]);
  const expiresAt = isoFromUnknown(
    firstRaw(sources, [
      "expires_at",
      "expiresAt",
      "expires",
      "code_expires_at",
      "codeExpiresAt",
    ]),
  );

  const errorEnv = firstRaw(sources, ["error", "pairing_error", "pairingError"]);
  const errorRecord = recordOf(errorEnv);
  const errorCode =
    firstString(sources, [
      "error_code",
      "errorCode",
      "last_error_code",
      "lastErrorCode",
    ]) ??
    firstString(errorRecord ? [errorRecord] : [], ["code", "error_code", "errorCode"]);
  const error =
    typeof errorEnv === "string" && errorEnv.trim() !== ""
      ? errorEnv.trim()
      : firstString(sources, [
          "last_error",
          "lastError",
          "error_message",
          "errorMessage",
        ]) ??
        firstString(errorRecord ? [errorRecord] : [], ["message", "error"]);
  const deviceName = deviceNameFromValue(
    firstRaw(sources, [
      "linked_device_name",
      "linkedDeviceName",
      "linked_device",
      "linkedDevice",
      "device_name",
      "deviceName",
      "device",
    ]),
  );
  const updatedAt = isoFromUnknown(
    firstRaw(sources, ["updated_at", "updatedAt"]),
  );
  const sequence =
    firstNumber(sources, ["sequence", "seq", "revision", "status_seq", "statusSeq"]) ??
    null;

  const normalizedPhase = normalizeWhatsAppPairingPhase(rawPhase);
  const normalized = normalizedWord(rawPhase);
  const hasPairingSignal =
    explicit ||
    code !== null ||
    expiresAt !== null ||
    deviceName !== null ||
    error !== null ||
    errorCode !== null ||
    nested;

  if (!hasPairingSignal) return null;

  const now = options.now ?? Date.now();
  const expiryMs = expiresAt === null ? Number.NaN : Date.parse(expiresAt);
  const expiredByClock =
    Number.isFinite(expiryMs) && expiryMs <= now;

  let phase: WhatsAppPairingPhase;
  if (normalizedPhase !== null) {
    phase = normalizedPhase;
  } else if (normalized === "pairing") {
    phase = code !== null ? "waiting" : "requesting";
  } else if (error !== null || errorCode !== null) {
    phase = "error";
  } else if (code !== null) {
    phase = expiredByClock ? "expired" : "waiting";
  } else if (normalized === "reconnecting") {
    phase = "requesting";
  } else {
    phase = "idle";
  }

  if (
    phase === "waiting" &&
    expiredByClock &&
    expiresAt !== null
  ) {
    phase = "expired";
  }
  if (phase === "requesting" && code !== null) {
    phase = expiredByClock ? "expired" : "waiting";
  }
  if (
    (phase === "waiting" || phase === "requesting") &&
    errorCode === "pairing_expired"
  ) {
    phase = "expired";
  }
  if (
    phase === "waiting" &&
    expiresAt !== null &&
    Number.isFinite(expiryMs) &&
    expiryMs <= now
  ) {
    phase = "expired";
  }

  return {
    phase,
    status: rawPhase,
    code,
    phoneNumber,
    expiresAt,
    error,
    errorCode,
    deviceName,
    updatedAt,
    sequence,
    explicit,
  };
}

/** Extended status payloads may carry pairing fields; plain statuses do not. */
export function pairingStateFromStatus(
  status: WhatsAppStatus | null | undefined,
): WhatsAppPairingState | null {
  const state = parseWhatsAppPairingPayload(status, { requireExplicit: true });
  if (state) return state;
  if (whatsappStateWord(status) === "pairing") {
    const record = recordOf(status);
    if (!record) return null;
    return parseWhatsAppPairingPayload(
      { ...record, phase: "pairing" },
      { requireExplicit: true },
    );
  }
  return null;
}

/** Pairing phase with the clock applied, so an unrefreshed UI expires exactly. */
export function pairingPhaseAt(
  state: WhatsAppPairingState | null | undefined,
  now: number,
): WhatsAppPairingPhase {
  if (!state) return "idle";
  if (
    (state.phase === "waiting" || state.phase === "requesting") &&
    state.expiresAt !== null
  ) {
    const expiry = Date.parse(state.expiresAt);
    if (Number.isFinite(expiry) && expiry <= now) return "expired";
  }
  if (
    state.phase === "waiting" &&
    state.code === null &&
    state.expiresAt === null
  ) {
    return state.status && normalizeWhatsAppPairingPhase(state.status) === "waiting"
      ? "waiting"
      : state.phase;
  }
  return state.phase;
}

function pairingStatesEqual(
  a: WhatsAppPairingState,
  b: WhatsAppPairingState,
): boolean {
  return (
    a.phase === b.phase &&
    a.status === b.status &&
    a.code === b.code &&
    a.phoneNumber === b.phoneNumber &&
    a.expiresAt === b.expiresAt &&
    a.error === b.error &&
    a.errorCode === b.errorCode &&
    a.deviceName === b.deviceName &&
    a.updatedAt === b.updatedAt &&
    a.sequence === b.sequence &&
    a.explicit === b.explicit
  );
}

/**
 * Merge a fresh pairing snapshot over the previous one. A replay without the
 * code never erases a still-valid code, and older REST/WS payloads never
 * overwrite newer phases. New codes always replace old ones.
 */
export function mergeWhatsAppPairingState(
  current: WhatsAppPairingState | null,
  incoming: WhatsAppPairingState | null,
): WhatsAppPairingState | null {
  if (!current) return incoming;
  if (!incoming) return current;

  const currentTime =
    current.updatedAt === null ? null : Date.parse(current.updatedAt);
  const incomingTime =
    incoming.updatedAt === null ? null : Date.parse(incoming.updatedAt);
  if (
    currentTime !== null &&
    incomingTime !== null &&
    Number.isFinite(currentTime) &&
    Number.isFinite(incomingTime)
  ) {
    if (incomingTime < currentTime) return current;
    if (incomingTime === currentTime) {
      const currentSeq = current.sequence ?? 0;
      const incomingSeq = incoming.sequence ?? 0;
      if (incomingSeq > 0 && currentSeq > 0 && incomingSeq < currentSeq) {
        return current;
      }
    }
  }

  const keepCode =
    incoming.code === null &&
    (incoming.phase === "waiting" ||
      incoming.phase === "requesting" ||
      incoming.phase === "expired");
  if (
    incoming.phase === "idle" &&
    incoming.code === null &&
    current.code !== null &&
    current.expiresAt !== null &&
    incoming.updatedAt === null
  ) {
    // A bare legacy/empty snapshot must not erase a still-usable recovered code.
    return current;
  }
  const code = keepCode ? current.code : incoming.code;
  const expiresAt = keepCode
    ? incoming.expiresAt ?? current.expiresAt
    : incoming.expiresAt;
  const phase =
    keepCode &&
    incoming.phase === "requesting" &&
    current.code !== null &&
    (current.phase === "waiting" || current.phase === "expired")
      ? current.phase
      : incoming.phase;
  const phoneNumber = incoming.phoneNumber ?? current.phoneNumber;
  const deviceName = incoming.deviceName ?? current.deviceName;
  const error =
    incoming.phase === "error"
      ? incoming.error ?? current.error
      : incoming.error;
  const errorCode =
    incoming.phase === "error"
      ? incoming.errorCode ?? current.errorCode
      : incoming.errorCode;

  const merged: WhatsAppPairingState = {
    phase,
    status: incoming.status ?? current.status,
    code,
    phoneNumber,
    expiresAt,
    error,
    errorCode,
    deviceName,
    updatedAt: incoming.updatedAt ?? current.updatedAt,
    sequence: incoming.sequence ?? current.sequence,
    explicit: incoming.explicit || current.explicit,
  };
  return pairingStatesEqual(current, merged) ? current : merged;
}

/** Normalize a WS event: `whatsapp.pairing_code` or `whatsapp.pairing_state`. */
export function pairingStateFromEvent(
  type: string,
  data: unknown,
  now = Date.now(),
): WhatsAppPairingState | null {
  if (type === "whatsapp.pairing_code" || type === "pairing_code") {
    const state = parseWhatsAppPairingPayload(data, { now });
    if (!state || state.code === null) return null;
    return {
      ...state,
      phase:
        state.phase === "idle" || state.phase === "requesting"
          ? "waiting"
          : state.phase,
      explicit: true,
    };
  }
  if (
    type === "whatsapp.pairing_state" ||
    type === "whatsapp.pairing" ||
    type === "pairing_state"
  ) {
    return parseWhatsAppPairingPayload(data, { now });
  }
  return null;
}

export function pairingCodeFromState(
  state: WhatsAppPairingState | null | undefined,
): WhatsAppPairingCode | null {
  if (!state || !state.code || !state.expiresAt) return null;
  return {
    code: state.code,
    phone_number: state.phoneNumber ?? "",
    expires_at: state.expiresAt,
  };
}

/** True while a presented code is still usable and has not expired. */
export function hasValidPairingCode(
  state: WhatsAppPairingState | null | undefined,
  now: number,
): boolean {
  if (!state || !state.code || !state.expiresAt) return false;
  const phase = pairingPhaseAt(state, now);
  if (phase !== "waiting" && phase !== "requesting") return false;
  return Date.parse(state.expiresAt) > now;
}

/** Localized header word for the connection status. */
export function whatsappStatusKey(
  status: WhatsAppStatus | null | undefined,
): TranslationKey {
  switch (whatsappUiState(status)) {
    case "connected":
      return "connect.statusConnected";
    case "reconnecting":
      return "connect.statusReconnecting";
    case "pairing":
      return "connect.statusPairing";
    case "error":
      return "connect.statusError";
    default:
      return "connect.statusOff";
  }
}

/** Real linked-device label supplied by the bridge, never guessed. */
export function whatsappDeviceName(value: unknown): string | null {
  const record = recordOf(value);
  if (!record) return null;
  const sources = pairingSources(value).sources;
  const explicitDevice = firstRaw(sources, [
    "linked_device_name",
    "linkedDeviceName",
    "linked_device",
    "linkedDevice",
    "device_name",
    "deviceName",
    "device",
  ]);
  const device = deviceNameFromValue(explicitDevice);
  if (device) return device;
  return deviceNameFromValue(firstRaw(sources, ["linked_device_info", "linkedDeviceInfo"]));
}

export function linkedDeviceLabel(
  status: WhatsAppStatus | null | undefined,
  pairingState: WhatsAppPairingState | null | undefined,
): string {
  return (
    pairingState?.deviceName ??
    whatsappDeviceName(status) ??
    WHATSAPP_DEVICE_NAME
  );
}

export type WhatsAppActionErrorKind =
  | "already_linked"
  | "unsupported"
  | "locked"
  | "unauthorized"
  | "unavailable"
  | "rate_limited"
  | "network"
  | "expired"
  | "refresh_failed"
  | "stop_failed"
  | "generic";

export type WhatsAppAction = "start" | "refresh" | "stop" | "unlink";

const ACTION_ERROR_KEYS: Record<WhatsAppActionErrorKind, TranslationKey> = {
  already_linked: "connect.errors.alreadyLinked",
  unsupported: "connect.errors.unsupported",
  locked: "connect.errors.locked",
  unauthorized: "connect.errors.unauthorized",
  unavailable: "connect.errors.unavailable",
  rate_limited: "connect.errors.rateLimited",
  network: "connect.errors.network",
  expired: "connect.errors.expired",
  refresh_failed: "connect.errors.refreshFailed",
  stop_failed: "connect.errors.stopFailed",
  generic: "connect.errors.generic",
};

export function whatsappActionErrorKind(
  error: unknown,
  action: WhatsAppAction = "start",
): WhatsAppActionErrorKind {
  const record = recordOf(error);
  const code = String(record?.code ?? "").trim().toLowerCase();
  const kind = String(record?.kind ?? "").trim().toLowerCase();
  const rawStatus = record?.status;
  const status =
    typeof rawStatus === "number"
      ? rawStatus
      : typeof rawStatus === "string" && rawStatus.trim() !== ""
        ? Number(rawStatus)
        : Number.NaN;
  const message = String(record?.message ?? "").toLowerCase();

  if (
    code === "already_linked" ||
    code.startsWith("already_linked") ||
    code === "already_linked_other" ||
    (status === 409 && message.includes("already linked"))
  ) {
    return "already_linked";
  }
  if (
    code === "unsupported" ||
    code === "unsupported_capability" ||
    code === "not_implemented" ||
    code === "method_not_allowed" ||
    status === 405 ||
    status === 501 ||
    kind === "unsupported"
  ) {
    return "unsupported";
  }
  if (
    code === "locked" ||
    code === "vault_locked" ||
    code === "vault_locked_encrypted" ||
    status === 423 ||
    kind === "locked"
  ) {
    return "locked";
  }
  if (
    code === "unauthorized" ||
    code === "invalid_token" ||
    code === "session_expired" ||
    status === 401 ||
    kind === "unauthorized"
  ) {
    return "unauthorized";
  }
  if (
    code === "pairing_expired" ||
    code === "expired" ||
    kind === "expired"
  ) {
    return "expired";
  }
  if (
    code === "pairing_timeout" ||
    code === "pairing_rejected" ||
    code === "pairing_wrong_number"
  ) {
    if (action === "refresh") return "refresh_failed";
    if (action === "stop") return "stop_failed";
    return "generic";
  }
  if (code === "pairing_rate_limited" || code === "rate_limited" || code === "too_many_requests" || status === 429) {
    return "rate_limited";
  }
  if (
    code === "bridge_unavailable" ||
    code === "bridge_not_configured" ||
    code === "unsupported_bridge" ||
    code === "pairing_unavailable" ||
    status === 502 ||
    kind === "bridge_unavailable"
  ) {
    return action === "refresh" ? "refresh_failed" : "unavailable";
  }
  if (
    code === "server_unreachable" ||
    code === "network" ||
    code === "network_error" ||
    code === "timeout" ||
    status === 0 ||
    status === 503 ||
    status === 504 ||
    kind === "server_unreachable"
  ) {
    return "network";
  }
  if (action === "refresh") return "refresh_failed";
  if (action === "stop") return "stop_failed";
  return "generic";
}

export function whatsappActionErrorKey(
  error: unknown,
  action: WhatsAppAction = "start",
): TranslationKey {
  return ACTION_ERROR_KEYS[whatsappActionErrorKind(error, action)];
}

export function whatsappActionErrorMessage(
  error: unknown,
  locale: Locale = "en",
  action: WhatsAppAction = "start",
): string {
  return translate(locale, whatsappActionErrorKey(error, action));
}

export type WhatsAppPairingFailureKind =
  | "expired"
  | "rejected"
  | "rate_limited"
  | "wrong_number"
  | "unavailable"
  | "device_removed"
  | "logged_out"
  | "already_linked"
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
  already_linked: {
    title: "connect.alreadyLinkedTitle",
    body: "connect.alreadyLinkedBody",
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
  pairing_timeout: "unavailable",
  unsupported: "unavailable",
  device_removed: "device_removed",
  logged_out: "logged_out",
  already_linked: "already_linked",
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
