/**
 * Pure helpers for the account QR sign-in sheet (Discord remote auth).
 *
 * The sheet polls the server only while the ticket is pending and still inside
 * its own validity window; an expired QR waits for the explicit New QR code
 * action instead of being refreshed silently.
 */
import {
  applyQrResult,
  qrAcceptsScan,
  QR_POLL_MS,
  type AccountQrFlow,
} from "./beta";
import { translateCurrent } from "./i18n/locales";
import type { AccountQrStatus } from "./types";

export function qrShouldPoll(
  flow: AccountQrFlow | null,
  now = Date.now(),
): boolean {
  return flow?.phase === "pending" && qrAcceptsScan(flow, now);
}

export function qrPollDelay(
  flow: AccountQrFlow | null,
  now = Date.now(),
): number | null {
  return qrShouldPoll(flow, now) ? QR_POLL_MS : null;
}

export function qrAfterStatus(
  flow: AccountQrFlow,
  status: AccountQrStatus,
  now = Date.now(),
): { flow: AccountQrFlow; pollAgain: boolean } {
  const next = applyQrResult(flow, status);
  return { flow: next, pollAgain: qrShouldPoll(next, now) };
}

/** Localized copy for a failed explicit New QR request. */
export function qrStartErrorCopy(error: unknown, fallback: string): string {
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
  if (
    code.includes("timeout") ||
    status === 504
  ) {
    return translateCurrent("err.timeout");
  }
  if (
    code.includes("unsupported") ||
    code.includes("not_supported") ||
    status === 404 ||
    status === 405 ||
    status === 501
  ) {
    return translateCurrent("accounts.qrRefreshFailed");
  }
  if (status === 0 || code.includes("unreachable") || code.includes("network")) {
    return translateCurrent("err.unreachable");
  }
  return fallback;
}
