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
import { translateCurrent, type TranslationKey } from "./i18n/locales";
import type { PairingCode } from "./types";
import { whatsappUiState } from "./whatsapp-status";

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
