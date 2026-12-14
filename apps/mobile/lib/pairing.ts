/**
 * Phone-number pairing: the countdown on screen, when to ask for a new code,
 * and what a failure means.
 *
 * The bridge decides the lifetime and sends it as `expires_at`; this module
 * only counts down. `PAIRING_REFRESH_LEAD_SECONDS` is the one number here: ask
 * for a fresh code while the current one still works, because a code that
 * hits zero is already dead on WhatsApp's side and typing it fails.
 */
import type { WhatsAppStatus } from "@ppipac/contracts";

import { formatCountdown } from "./format";
import type { PairingCode } from "./types";

/**
 * Refresh this many seconds before expiry. The code lives about a minute
 * (whatsapp-bridge `PAIRING_CODE_TTL_MS`), which leaves 45 s of usable code
 * after the first request.
 */
export const PAIRING_REFRESH_LEAD_SECONDS = 15;

export interface PairingView {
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

/** Seconds left and a `0:47` label for the countdown line. */
export function pairingCountdown(view: PairingView): string {
  return formatCountdown(view.secondsLeft);
}

export function formatPairingCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function pairingView(
  pairingCode: PairingCode | null,
  now: number,
): PairingView | null {
  if (pairingCode === null) return null;
  const expiresAt = new Date(pairingCode.expires_at).getTime();
  if (!Number.isFinite(expiresAt)) return null;
  const secondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1_000));
  return {
    code: pairingCode.code,
    shownCode: formatPairingCode(pairingCode.code),
    phoneNumber: pairingCode.phone_number,
    expiresAt,
    secondsLeft,
    expiring: secondsLeft > 0 && secondsLeft <= PAIRING_REFRESH_LEAD_SECONDS,
    expired: secondsLeft === 0,
    refreshKey: `${pairingCode.code}:${pairingCode.expires_at}`,
  };
}

/**
 * True once per code. The caller records `lastRefreshKey` *before* asking the
 * bridge, so a slow request cannot be started twice for the same code.
 */
export function shouldRefreshPairing(
  view: PairingView | null,
  lastRefreshKey: string | null,
): boolean {
  if (view === null) return false;
  if (view.refreshKey === lastRefreshKey) return false;
  return view.expiring || view.expired;
}

export type PairingFailureKind =
  | "expired"
  | "rejected"
  | "rate_limited"
  | "wrong_number"
  | "unavailable"
  | "device_removed"
  | "logged_out"
  | "network"
  | "unknown";

export type PairingFailureAction = "new_code" | "edit_number" | "qr";

export interface PairingFailureCopy {
  kind: PairingFailureKind;
  title: string;
  /** What to do next, always present: never a bare "something went wrong". */
  body: string;
  action: PairingFailureAction;
}

const COPIES: Record<PairingFailureKind, PairingFailureCopy> = {
  expired: {
    kind: "expired",
    title: "That code expired",
    body:
      "WhatsApp ended the attempt before the code was confirmed. Get a new code and type it straight away.",
    action: "new_code",
  },
  rejected: {
    kind: "rejected",
    title: "WhatsApp refused the attempt",
    body:
      "Usually this means too many codes in a row. Wait a minute, then try again, or scan the QR code.",
    action: "new_code",
  },
  rate_limited: {
    kind: "rate_limited",
    title: "Too many attempts",
    body:
      "WhatsApp is limiting pairing right now. Wait a few minutes, or scan the QR code instead.",
    action: "qr",
  },
  wrong_number: {
    kind: "wrong_number",
    title: "WhatsApp didn't accept this number",
    body:
      "Check that the number has WhatsApp and includes the country code, or scan the QR code instead.",
    action: "edit_number",
  },
  unavailable: {
    kind: "unavailable",
    title: "WhatsApp didn't send a code",
    body: "The handshake stalled. Try again, or scan the QR code instead.",
    action: "new_code",
  },
  device_removed: {
    kind: "device_removed",
    title: "Device removed",
    body:
      "This device was unlinked from another phone. Link again to reconnect.",
    action: "new_code",
  },
  logged_out: {
    kind: "logged_out",
    title: "Logged out",
    body: "WhatsApp logged this device out. Link it again.",
    action: "new_code",
  },
  network: {
    kind: "network",
    title: "Connection lost",
    body:
      "The link to WhatsApp dropped. Try again — a code is only good for about a minute.",
    action: "new_code",
  },
  unknown: {
    kind: "unknown",
    title: "The link didn't finish",
    body: "Get a new code and type it straight away, or scan the QR code instead.",
    action: "new_code",
  },
};

const CODE_TO_KIND: Record<string, PairingFailureKind> = {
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

  const kind = status.last_error_code
    ? CODE_TO_KIND[status.last_error_code]
    : undefined;
  if (kind !== undefined) return COPIES[kind];

  if (status.state === "error") {
    if (status.last_error) {
      return {
        ...COPIES.unknown,
        body: `${status.last_error} Get a new code and type it straight away, or scan the QR code instead.`,
      };
    }
    return COPIES.unknown;
  }
  return null;
}
