/**
 * Phone-number pairing: the countdown on screen, when to ask for a new code,
 * and what a failure means.
 *
 * The bridge decides the lifetime and sends it as `expires_at`; this module
 * only counts down. A code stays on screen for its whole TTL and is never
 * refreshed silently: a new code wipes the old WhatsApp socket, so asking for
 * one is always an explicit New code / Refresh action from the user.
 */
import type { WhatsAppStatus } from "@ppipac/contracts";

import { formatCountdown, formatPhone } from "./format";
import { translateCurrent, type TranslationKey } from "./i18n/locales";
import { toInternationalDigits } from "./phone";
import type { PairingCode, PairingQr } from "./types";
import {
  isStaleWhatsAppStatus,
  isWhatsAppConnected,
  isWhatsAppPairing,
  whatsappUiState,
} from "./whatsapp-status";

export interface PairingView {
  /** The raw code, without the dash. */
  code: string;
  /** `ABCD-EFGH`, the shape WhatsApp's screen shows. */
  shownCode: string;
  phoneNumber: string;
  expiresAt: number;
  /** Whole seconds, never negative. */
  secondsLeft: number;
  /** At zero: the code is dead and must not be shown as usable. */
  expired: boolean;
  /** One refresh per code; a new code has a new key. */
  refreshKey: string;
}

export interface PairingQrView {
  qr: string;
  /** Epoch ms, or null when the bridge did not give an expiry. */
  expiresAt: number | null;
  secondsLeft: number;
  expired: boolean;
  refreshKey: string;
}

/** Seconds left and a `0:47` label for the countdown line. */
export function pairingCountdown(view: PairingView): string {
  return formatCountdown(view.secondsLeft);
}

/** Formats a server-stored phone number that may arrive as bare digits. */
export function pairingPhoneLabel(
  value: string | null | undefined,
): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const withPlus = raw.startsWith("+") ? raw : `+${raw.replace(/\D/g, "")}`;
  return formatPhone(withPlus);
}

/**
 * Resolve a typed national/local number with the selected country code for a
 * pairing refresh/retry. Server-normalized numbers already carry the country
 * code (with or without `+`) and stay unchanged.
 */
export function pairingInputDigits(
  raw: string | null | undefined,
  region: string,
): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  if (value.startsWith("+")) return value.replace(/\D/g, "");
  return toInternationalDigits(value, region).replace(/\D/g, "");
}

export function formatPairingCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function pairingView(
  pairingCode: PairingCode | null,
  now: number,
): PairingView | null {
  if (pairingCode === null) return null;
  const raw = typeof pairingCode.code === "string" ? pairingCode.code.trim() : "";
  if (!raw) return null;
  const expiresAt = new Date(pairingCode.expires_at).getTime();
  if (!Number.isFinite(expiresAt)) return null;
  const secondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1_000));
  return {
    code: raw,
    shownCode: formatPairingCode(raw),
    phoneNumber:
      typeof pairingCode.phone_number === "string"
        ? pairingCode.phone_number
        : "",
    expiresAt,
    secondsLeft,
    expired: secondsLeft === 0,
    refreshKey: `${raw}:${pairingCode.expires_at}`,
  };
}

export function pairingQrView(
  qr: PairingQr | null,
  now: number,
): PairingQrView | null {
  if (qr === null) return null;
  const payload = typeof qr.qr === "string" ? qr.qr.trim() : "";
  if (!payload) return null;
  const parsed = new Date(qr.expires_at).getTime();
  const expiresAt = Number.isFinite(parsed) ? parsed : null;
  const secondsLeft =
    expiresAt === null ? 0 : Math.max(0, Math.ceil((expiresAt - now) / 1_000));
  return {
    qr: payload,
    expiresAt,
    secondsLeft,
    expired: expiresAt !== null && secondsLeft === 0,
    refreshKey: `${payload}:${qr.expires_at}`,
  };
}

export type PairingFailureKind =
  | "expired"
  | "rejected"
  | "rate_limited"
  | "wrong_number"
  | "unavailable"
  | "timeout"
  | "already_linked"
  | "unsupported"
  | "device_removed"
  | "logged_out"
  | "network"
  | "refresh_failed"
  | "unknown";

export type PairingFailureAction = "new_code" | "edit_number" | "qr" | "unlink";

export interface PairingFailureCopy {
  kind: PairingFailureKind;
  title: string;
  /** What to do next, always present: never a bare "something went wrong". */
  body: string;
  action: PairingFailureAction;
}

const COPY_KEYS: Record<
  PairingFailureKind,
  { title: TranslationKey; body: TranslationKey; action: PairingFailureAction }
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
  timeout: {
    title: "pairing.fail.timeoutTitle",
    body: "pairing.fail.timeoutBody",
    action: "new_code",
  },
  already_linked: {
    title: "pairing.fail.alreadyLinkedTitle",
    body: "pairing.fail.alreadyLinkedBody",
    action: "unlink",
  },
  unsupported: {
    title: "pairing.fail.unsupportedTitle",
    body: "pairing.fail.unsupportedBody",
    action: "qr",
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
  refresh_failed: {
    title: "pairing.fail.refreshTitle",
    body: "pairing.fail.refreshBody",
    action: "new_code",
  },
  unknown: {
    title: "pairing.fail.unknownTitle",
    body: "pairing.fail.unknownBody",
    action: "new_code",
  },
};

function copyFor(kind: PairingFailureKind): PairingFailureCopy {
  const keys = COPY_KEYS[kind];
  return {
    kind,
    title: translateCurrent(keys.title),
    body: translateCurrent(keys.body),
    action: keys.action,
  };
}

const CODE_TO_KIND: Record<string, PairingFailureKind> = {
  pairing_expired: "expired",
  pairing_rejected: "rejected",
  pairing_rate_limited: "rate_limited",
  pairing_wrong_number: "wrong_number",
  pairing_unavailable: "unavailable",
  pairing_timeout: "timeout",
  pairing_timed_out: "timeout",
  timeout: "timeout",
  pairing_already_linked: "already_linked",
  already_linked: "already_linked",
  already_connected: "already_linked",
  pairing_unsupported: "unsupported",
  pairing_not_supported: "unsupported",
  unsupported: "unsupported",
  unsupported_capability: "unsupported",
  not_supported: "unsupported",
  not_implemented: "unsupported",
  not_found: "unsupported",
  device_removed: "device_removed",
  logged_out: "logged_out",
  network: "network",
  refresh_failed: "refresh_failed",
  rate_limited: "rate_limited",
  bridge_unavailable: "unavailable",
  pairing_not_available: "unavailable",
  locked: "unavailable",
  vault_locked: "unavailable",
  invalid_number: "wrong_number",
  forbidden: "rejected",
  unauthorized: "rejected",
};

/**
 * The copy for a failed attempt, or `null` while nothing failed.
 *
 * The bridge's machine `last_error_code` wins; when only a human sentence
 * arrived (for example after reloading the app) that sentence is shown with a
 * generic next step instead of hiding the failure.
 */
export function pairingFailureCopy(
  status: WhatsAppStatus | null,
): PairingFailureCopy | null {
  if (status === null) return null;
  if (status.connected) return null;
  if (whatsappUiState(status) === "reconnecting") return null;

  const kind = status.last_error_code
    ? CODE_TO_KIND[status.last_error_code]
    : undefined;
  if (kind !== undefined) return copyFor(kind);

  if (status.state === "error") {
    const unknown = copyFor("unknown");
    if (status.last_error) {
      return {
        ...unknown,
        body: `${status.last_error} ${unknown.body}`,
      };
    }
    return unknown;
  }
  return null;
}

/**
 * Localized copy for a failed start/refresh request. The API error's machine
 * code wins over HTTP status so `pairing_expired`, `already_linked`, timeout
 * and unsupported all get an actionable sentence instead of a raw message.
 */
export function pairingRequestFailure(error: unknown): PairingFailureCopy {
  const record =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
  const code =
    typeof record?.code === "string" ? record.code.toLowerCase() : "";
  const status =
    typeof record?.status === "number" && Number.isFinite(record.status)
      ? record.status
      : null;
  const message =
    typeof record?.message === "string" ? record.message.toLowerCase() : "";

  if (code) {
    const direct = CODE_TO_KIND[code];
    if (direct !== undefined) return copyFor(direct);
  }
  if (
    code === "timeout" ||
    code.includes("timeout") ||
    code.includes("timed_out") ||
    status === 504 ||
    /timeout|timed out/.test(message)
  ) {
    return copyFor("timeout");
  }
  if (
    code.includes("already_linked") ||
    code.includes("already_connected") ||
    status === 409 ||
    /already linked|already connected/.test(message)
  ) {
    return copyFor("already_linked");
  }
  if (status === 429 || code.includes("rate_limit")) {
    return copyFor("rate_limited");
  }
  if (
    code.includes("unsupported") ||
    code.includes("not_supported") ||
    status === 404 ||
    status === 405 ||
    status === 501
  ) {
    return copyFor("unsupported");
  }
  if (
    code === "network" ||
    code === "server_unreachable" ||
    status === 0 ||
    /network|unreachable|failed to fetch/.test(message)
  ) {
    return copyFor("network");
  }
  if (status === 423 || status === 502 || code.includes("bridge_unavailable")) {
    return copyFor("unavailable");
  }
  if (
    status === 400 ||
    status === 422 ||
    code.includes("wrong_number") ||
    /phone number|country code/.test(message)
  ) {
    return copyFor("wrong_number");
  }
  return copyFor("refresh_failed");
}

export type PairingPhase =
  | "idle"
  | "requesting"
  | "waiting_approval"
  | "stopped"
  | "expired"
  | "linked"
  | "failed";

export type PairingScreenBranch =
  | "connected"
  | "failure"
  | "code"
  | "code_expired"
  | "stopped"
  | "qr"
  | "qr_expired"
  | "requesting"
  | "form";

export interface PairingFlowInput {
  status: WhatsAppStatus | null;
  codeView: PairingView | null;
  qrView: PairingQrView | null;
  showQr: boolean;
  starting: boolean;
  stopped: boolean;
  failure: PairingFailureCopy | null;
}

/**
 * Named pairing phases shown to the user. The code/QR is only declared live
 * until its own expiry; nothing here starts a new socket or asks for a fresh
 * code by itself.
 */
export function pairingFlowPhase(input: PairingFlowInput): PairingPhase {
  if (isWhatsAppConnected(input.status)) return "linked";
  if (input.failure) return "failed";
  if (input.stopped) return "stopped";
  const liveCode = input.codeView !== null && !input.codeView.expired;
  const liveQr =
    input.showQr && input.qrView !== null && !input.qrView.expired;
  if (liveCode || liveQr) return "waiting_approval";
  if (
    (input.codeView !== null && input.codeView.expired) ||
    (input.showQr && input.qrView !== null && input.qrView.expired)
  ) {
    return "expired";
  }
  if (input.starting || isWhatsAppPairing(input.status)) return "requesting";
  return "idle";
}

/** Which panel the connect screen renders for the current pairing state. */
export function pairingScreenBranch(
  input: PairingFlowInput,
): PairingScreenBranch {
  if (isWhatsAppConnected(input.status)) return "connected";
  if (input.failure) return "failure";
  if (input.stopped) return "stopped";
  if (input.codeView !== null && !input.codeView.expired) return "code";
  if (input.codeView !== null && input.codeView.expired) return "code_expired";
  if (input.showQr && input.qrView !== null && !input.qrView.expired) {
    return "qr";
  }
  if (input.showQr && input.qrView !== null && input.qrView.expired) {
    return "qr_expired";
  }
  if (input.starting || input.showQr || isWhatsAppPairing(input.status)) {
    return "requesting";
  }
  return "form";
}

/* -------------------------------------------------------------------------
 * Recoverable pairing state (GET /whatsapp/pairing and WS replay)
 * ---------------------------------------------------------------------- */

/** True when an open pairing attempt should be abandoned on screen exit. */
export function pairingAttemptIsActive(input: {
  connected: boolean;
  stopped: boolean;
  phase: ServerPairingPhase | null;
  hasCode: boolean;
  hasQr: boolean;
}): boolean {
  if (input.connected || input.stopped) return false;
  if (
    input.phase === "failed" ||
    input.phase === "expired" ||
    input.phase === "abandoned" ||
    input.phase === "linked"
  ) {
    return false;
  }
  return (
    input.phase === "starting" ||
    input.phase === "code_ready" ||
    input.phase === "qr" ||
    input.hasCode ||
    input.hasQr
  );
}

export type ServerPairingPhase =
  | "idle"
  | "starting"
  | "code_ready"
  | "qr"
  | "linked"
  | "expired"
  | "failed"
  | "abandoned"
  | "unavailable";

export interface PairingSnapshot {
  status: WhatsAppStatus | null;
  /** True when `status` was derived from a pairing phase rather than sent. */
  statusSynthesized: boolean;
  pairingCode: PairingCode | null;
  pairingCodePresent: boolean;
  qr: PairingQr | null;
  qrPresent: boolean;
  deviceLabel: string | null;
  deviceLabelPresent: boolean;
  phoneNumber: string | null;
  phase: ServerPairingPhase | null;
  /** Server `updated_at` of the pairing payload, for out-of-order replay. */
  updatedAt: string | null;
}

export interface PairingLiveState {
  status: WhatsAppStatus | null;
  pairingCode: PairingCode | null;
  qr: PairingQr | null;
  deviceLabel: string | null;
  phoneNumber: string | null;
  phase: ServerPairingPhase | null;
  pairingUpdatedAt: string | null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(
  record: Record<string, unknown> | null,
  keys: readonly string[],
): string | null {
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function hasAnyKey(
  record: Record<string, unknown> | null,
  keys: readonly string[],
): boolean {
  if (!record) return false;
  return keys.some((key) => Object.prototype.hasOwnProperty.call(record, key));
}

function isoFromExpiry(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    const raw = value.trim();
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? raw : null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1_000_000_000_000 ? value : value * 1_000;
    return new Date(ms).toISOString();
  }
  return null;
}

function isoFromTtl(
  record: Record<string, unknown> | null,
  now: number,
): string | null {
  if (!record) return null;
  const keys = [
    "expires_in",
    "expires_in_seconds",
    "ttl_seconds",
    "ttl",
    "remaining_seconds",
  ] as const;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return new Date(now + value * 1_000).toISOString();
    }
  }
  return null;
}

function parsePairingCodeValue(
  value: unknown,
  fallback: {
    phone: string | null;
    expires: string | null;
    now: number;
  },
  extra?: Record<string, unknown> | null,
): PairingCode | null {
  if (typeof value === "string") {
    const code = value.trim();
    if (!code || !/^[A-Za-z0-9-]{4,12}$/.test(code)) return null;
    const expires =
      isoFromExpiry(extra?.expires_at ?? extra?.expiresAt) ??
      isoFromTtl(extra ?? null, fallback.now) ??
      fallback.expires ??
      "";
    return {
      code,
      phone_number:
        stringField(extra ?? null, [
          "phone_number",
          "phoneNumber",
          "phone",
        ]) ??
        fallback.phone ??
        "",
      expires_at: expires,
    };
  }
  const record = recordOf(value);
  if (!record) return null;
  const code = stringField(record, ["code", "pairing_code", "value"]);
  if (!code) return null;
  const expires =
    isoFromExpiry(
      record.expires_at ??
        record.expiresAt ??
        record.expiry ??
        record.expires,
    ) ??
    isoFromTtl(record, fallback.now) ??
    fallback.expires ??
    "";
  return {
    code,
    phone_number:
      stringField(record, ["phone_number", "phoneNumber", "phone"]) ??
      fallback.phone ??
      "",
    expires_at: expires,
  };
}

function parseQrValue(
  value: unknown,
  fallback: { expires: string | null; now: number },
  extra?: Record<string, unknown> | null,
): PairingQr | null {
  if (typeof value === "string") {
    const qr = value.trim();
    if (!qr) return null;
    const expires =
      isoFromExpiry(
        extra?.qr_expires_at ?? extra?.qrExpiresAt ?? extra?.expires_at,
      ) ??
      isoFromTtl(extra ?? null, fallback.now) ??
      fallback.expires ??
      "";
    return { qr, expires_at: expires };
  }
  const record = recordOf(value);
  if (!record) return null;
  const qr = stringField(record, ["qr", "payload", "code", "url"]);
  if (!qr) return null;
  const expires =
    isoFromExpiry(
      record.expires_at ?? record.expiresAt ?? record.expiry ?? record.expires,
    ) ??
    isoFromTtl(record, fallback.now) ??
    fallback.expires ??
    "";
  return { qr, expires_at: expires };
}

const DEVICE_LABEL_KEYS = [
  "linked_device_name",
  "linkedDeviceName",
  "linked_device",
  "linkedDevice",
  "linked_device_label",
  "linkedDeviceLabel",
  "device_label",
  "deviceLabel",
  "device_name",
  "deviceName",
] as const;

const SERVER_PHASE_ALIASES: Record<string, ServerPairingPhase> = {
  idle: "idle",
  none: "idle",
  cleared: "idle",
  starting: "starting",
  requesting: "starting",
  pending: "starting",
  connecting: "starting",
  awaiting_handshake: "starting",
  code_ready: "code_ready",
  code: "code_ready",
  pairing_code: "code_ready",
  awaiting_code: "code_ready",
  awaiting_confirmation: "code_ready",
  ready: "code_ready",
  waiting: "code_ready",
  qr: "qr",
  awaiting_scan: "qr",
  scan_qr: "qr",
  linked: "linked",
  connected: "linked",
  paired: "linked",
  expired: "expired",
  pairing_expired: "expired",
  code_expired: "expired",
  failed: "failed",
  error: "failed",
  timeout: "failed",
  pairing_timeout: "failed",
  abandoned: "abandoned",
  stopped: "abandoned",
  cancelled: "abandoned",
  canceled: "abandoned",
  unavailable: "unavailable",
  pairing_unavailable: "unavailable",
  disconnected: "unavailable",
};

function normalizeServerPhase(raw: unknown): ServerPairingPhase | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return SERVER_PHASE_ALIASES[key] ?? null;
}

/** The device label the bridge/server actually sent, never a made-up one. */
export function pairingDeviceLabel(value: unknown): string | null {
  const record = recordOf(value);
  if (!record) return null;
  const direct = stringField(record, DEVICE_LABEL_KEYS);
  if (direct) return direct;
  const nested =
    recordOf(record.pairing) ??
    recordOf(record.pairing_state) ??
    recordOf(record.status) ??
    recordOf(record.data);
  return stringField(nested, DEVICE_LABEL_KEYS);
}

/**
 * Normalize the recoverable pairing payload. The server returns a
 * `WhatsAppPairing` directly from GET `/whatsapp/pairing` and nests it under
 * `pairing` in refresh/subscribe/stop responses; older shapes are accepted too.
 */
export function normalizePairingSnapshot(
  raw: unknown,
  now = Date.now(),
): PairingSnapshot {
  const outer = recordOf(raw);
  const data = recordOf(outer?.data);
  const root =
    data && !outer?.status && !outer?.pairing && !outer?.pairing_code
      ? data
      : outer;
  if (!root) {
    return {
      status: null,
      statusSynthesized: false,
      pairingCode: null,
      pairingCodePresent: false,
      qr: null,
      qrPresent: false,
      deviceLabel: null,
      deviceLabelPresent: false,
      phoneNumber: null,
      phase: null,
      updatedAt: null,
    };
  }

  const pairingContainer =
    recordOf(root.pairing) ?? recordOf(root.pairing_state) ?? null;
  const pairingSource = pairingContainer ?? root;
  const statusRecord =
    recordOf(root.status) ??
    recordOf(root.whatsapp_status) ??
    recordOf(root.whatsapp) ??
    (typeof root.state === "string" ? root : null);
  const status =
    statusRecord && typeof statusRecord.state === "string"
      ? (statusRecord as unknown as WhatsAppStatus)
      : null;

  const phone =
    stringField(root, [
      "phone_number",
      "phoneNumber",
      "phone",
      "pairing_phone_number",
      "pairingPhoneNumber",
    ]) ??
    stringField(pairingContainer, [
      "phone_number",
      "phoneNumber",
      "phone",
      "pairing_phone_number",
      "pairingPhoneNumber",
    ]) ??
    status?.phone_number ??
    null;

  const codeKeys = ["pairing_code", "pairingCode"] as const;
  const rootCodePresent =
    hasAnyKey(root, codeKeys) ||
    hasAnyKey(root, ["code"]) ||
    hasAnyKey(pairingContainer, codeKeys) ||
    hasAnyKey(pairingContainer, ["code"]);
  const rootCodeValue =
    root.pairing_code !== undefined
      ? root.pairing_code
      : root.pairingCode !== undefined
        ? root.pairingCode
        : root.code !== undefined
          ? root.code
          : pairingContainer?.pairing_code !== undefined
            ? pairingContainer.pairing_code
            : pairingContainer?.pairingCode !== undefined
              ? pairingContainer.pairingCode
              : pairingContainer?.code;
  const codeExpires =
    isoFromExpiry(root.expires_at ?? root.expiresAt) ??
    isoFromExpiry(pairingContainer?.expires_at ?? pairingContainer?.expiresAt) ??
    null;
  let pairingCode = rootCodePresent
    ? parsePairingCodeValue(
        rootCodeValue,
        { phone, expires: codeExpires, now },
        {
          ...(pairingContainer ?? {}),
          ...(root.code !== undefined || root.expires_at !== undefined
            ? root
            : {}),
        },
      )
    : null;
  // A false positive (e.g. `{ code: "pairing_expired" }`) is not a code.
  if (pairingCode && !pairingCode.expires_at) pairingCode = null;
  const pairingCodePresent = rootCodePresent || pairingCode !== null;

  const qrKeys = ["qr", "pairing_qr", "pairingQr", "qr_code"] as const;
  const rootQrPresent =
    hasAnyKey(root, qrKeys) ||
    hasAnyKey(pairingContainer, qrKeys) ||
    hasAnyKey(root, ["qr_expires_at"]);
  const qrValue =
    root.qr !== undefined
      ? root.qr
      : root.pairing_qr !== undefined
        ? root.pairing_qr
        : root.pairingQr !== undefined
          ? root.pairingQr
          : root.qr_code !== undefined
            ? root.qr_code
            : pairingContainer?.qr !== undefined
              ? pairingContainer.qr
              : pairingContainer?.pairing_qr !== undefined
                ? pairingContainer.pairing_qr
                : pairingContainer?.qr_code;
  const qrExpires =
    isoFromExpiry(
      root.qr_expires_at ?? root.qrExpiresAt ?? root.expires_at,
    ) ??
    isoFromExpiry(
      pairingContainer?.qr_expires_at ??
        pairingContainer?.qrExpiresAt ??
        pairingContainer?.expires_at,
    ) ??
    null;
  const qr = rootQrPresent
    ? parseQrValue(
        qrValue,
        { expires: qrExpires, now },
        {
          ...(pairingContainer ?? {}),
          ...(root.qr_expires_at !== undefined ? root : {}),
        },
      )
    : null;
  const qrPresent = rootQrPresent || qr !== null;

  const phase =
    normalizeServerPhase(pairingSource.phase) ??
    normalizeServerPhase(root.phase) ??
    normalizeServerPhase(root.pairing_phase) ??
    normalizeServerPhase(pairingContainer?.phase) ??
    normalizeServerPhase(root.status_phase) ??
    null;

  const errorRecord =
    recordOf(pairingSource.error) ??
    recordOf(root.error) ??
    null;
  const errorCode =
    stringField(pairingSource, ["error_code", "errorCode"]) ??
    stringField(root, ["error_code", "errorCode"]) ??
    stringField(errorRecord, ["code", "reason"]) ??
    (phase === "expired" ? "pairing_expired" : null);
  const errorMessage =
    (typeof pairingSource.error === "string"
      ? pairingSource.error.trim()
      : "") ||
    (typeof root.error === "string" ? root.error.trim() : "") ||
    stringField(errorRecord, ["message"]) ||
    (errorCode === "pairing_expired"
      ? "The pairing code expired. Get a new code."
      : phase === "failed" || phase === "unavailable"
        ? "Pairing did not complete. Try again with a fresh code."
        : null);

  const deviceLabel =
    stringField(pairingSource, DEVICE_LABEL_KEYS) ??
    stringField(root, DEVICE_LABEL_KEYS) ??
    stringField(statusRecord, DEVICE_LABEL_KEYS);
  const deviceLabelPresent =
    hasAnyKey(pairingSource, DEVICE_LABEL_KEYS) ||
    hasAnyKey(root, DEVICE_LABEL_KEYS) ||
    hasAnyKey(statusRecord, DEVICE_LABEL_KEYS) ||
    deviceLabel !== null;

  let normalizedStatus = status;
  let statusSynthesized = false;
  if (normalizedStatus === null && phase !== null) {
    statusSynthesized = true;
    const updatedAt =
      isoFromExpiry(
        root.updated_at ?? root.updatedAt ?? pairingSource.updated_at,
      ) ?? new Date(now).toISOString();
    if (phase === "linked") {
      normalizedStatus = {
        state: "connected",
        connected: true,
        phone_number: phone,
        last_error: null,
        last_error_code: null,
        updated_at: updatedAt,
      } as WhatsAppStatus;
    } else if (
      phase === "failed" ||
      phase === "expired" ||
      phase === "unavailable"
    ) {
      normalizedStatus = {
        state: "error",
        connected: false,
        phone_number: phone,
        last_error: errorMessage,
        last_error_code: errorCode ?? "pairing_unavailable",
        updated_at: updatedAt,
      } as WhatsAppStatus;
    } else if (
      phase === "starting" ||
      phase === "code_ready" ||
      phase === "qr"
    ) {
      normalizedStatus = {
        state: "pairing",
        connected: false,
        phone_number: phone,
        last_error: null,
        last_error_code: null,
        updated_at: updatedAt,
      } as WhatsAppStatus;
    } else if (phase === "idle" || phase === "abandoned") {
      normalizedStatus = {
        state: "disconnected",
        connected: false,
        phone_number: phone,
        last_error: null,
        last_error_code: null,
        updated_at: updatedAt,
      } as WhatsAppStatus;
    }
  }

  const updatedAt =
    isoFromExpiry(root.updated_at ?? root.updatedAt) ??
    isoFromExpiry(pairingContainer?.updated_at ?? pairingContainer?.updatedAt) ??
    isoFromExpiry(statusRecord?.updated_at ?? statusRecord?.updatedAt) ??
    null;

  return {
    status: normalizedStatus,
    statusSynthesized,
    pairingCode,
    pairingCodePresent,
    qr,
    qrPresent,
    deviceLabel,
    deviceLabelPresent,
    phoneNumber: phone,
    phase,
    updatedAt,
  };
}

/**
 * Merge a recovered/WS pairing snapshot into live state. Older status payloads
 * never overwrite newer ones, and a snapshot without a code/QR field leaves the
 * current one alone (so a partial event cannot wipe a code mid-render).
 */
export function mergePairingSnapshot(
  current: PairingLiveState,
  incoming: PairingSnapshot,
): PairingLiveState {
  const incomingMs = incoming.status
    ? Date.parse(incoming.status.updated_at)
    : Number.NaN;
  const currentMs = current.status
    ? Date.parse(current.status.updated_at)
    : Number.NaN;
  const timestampNotOlder =
    !Number.isFinite(incomingMs) ||
    !Number.isFinite(currentMs) ||
    incomingMs >= currentMs;
  const incomingSnapshotMs = incoming.updatedAt
    ? Date.parse(incoming.updatedAt)
    : Number.NaN;
  const currentSnapshotMs = current.pairingUpdatedAt
    ? Date.parse(current.pairingUpdatedAt)
    : Number.NaN;
  const snapshotNotOlder =
    !Number.isFinite(incomingSnapshotMs) ||
    !Number.isFinite(currentSnapshotMs) ||
    incomingSnapshotMs >= currentSnapshotMs;

  let status =
    incoming.status &&
    (!isStaleWhatsAppStatus(current.status, incoming.status) ||
      (incoming.statusSynthesized && timestampNotOlder))
      ? incoming.status
      : current.status;
  if (
    status === incoming.status &&
    incoming.statusSynthesized &&
    current.status &&
    incoming.status &&
    isStaleWhatsAppStatus(current.status, incoming.status)
  ) {
    // Keep the monotonic sequence when a synthesized phase update ties the
    // real status timestamp, so delayed bridge events cannot regress it.
    status = {
      ...incoming.status,
      sequence: current.status.sequence,
    };
  }

  let pairingCode = current.pairingCode;
  if (incoming.pairingCodePresent) {
    const sameCode =
      pairingCode !== null &&
      incoming.pairingCode !== null &&
      pairingCode.code === incoming.pairingCode.code &&
      pairingCode.expires_at === incoming.pairingCode.expires_at;
    if (sameCode) {
      pairingCode = incoming.pairingCode;
    } else if (incoming.pairingCode === null) {
      if (snapshotNotOlder) pairingCode = null;
    } else if (snapshotNotOlder) {
      pairingCode = incoming.pairingCode;
    }
  }
  let qr = current.qr;
  if (incoming.qrPresent) {
    const sameQr =
      qr !== null &&
      incoming.qr !== null &&
      qr.qr === incoming.qr.qr &&
      qr.expires_at === incoming.qr.expires_at;
    if (sameQr) {
      qr = incoming.qr;
    } else if (incoming.qr === null) {
      if (snapshotNotOlder) qr = null;
    } else if (snapshotNotOlder) {
      qr = incoming.qr;
    }
  }
  const ui = whatsappUiState(status);
  if (ui === "connected" || ui === "disconnected" || ui === "error") {
    pairingCode = null;
    qr = null;
  }
  const deviceLabel = !snapshotNotOlder
    ? current.deviceLabel
    : incoming.deviceLabelPresent
      ? incoming.deviceLabel
      : current.deviceLabel;
  const phoneNumber = !snapshotNotOlder
    ? current.phoneNumber
    : incoming.phoneNumber ?? current.phoneNumber;
  let phase = !snapshotNotOlder
    ? current.phase
    : incoming.phase ?? current.phase;
  if (incoming.phase === null) {
    if (ui === "connected") phase = "linked";
    else if (ui === "reconnecting") phase = "linked";
    else if (ui === "pairing" && phase === null) phase = "starting";
  }
  const pairingUpdatedAt =
    incoming.updatedAt && snapshotNotOlder
      ? incoming.updatedAt
      : current.pairingUpdatedAt;
  return {
    status,
    pairingCode,
    qr,
    deviceLabel,
    phoneNumber,
    phase,
    pairingUpdatedAt,
  };
}
