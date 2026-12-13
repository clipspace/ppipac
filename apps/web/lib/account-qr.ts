//Co-created by ai DeepSeek V4.1 Flash 1017

import type { AccountLoginQrStart, AccountLoginQrStatus } from "@/lib/beta";

/**
 * The QR dialog shows one of these. `idle` is before the server issued a
 * ticket, `pending` waits for the scan, the rest are terminal.
 */
export type AccountQrPhase = "idle" | "pending" | "connected" | "expired" | "error";

export interface AccountQrFlow {
  phase: AccountQrPhase;
  /** Ticket URL to render as a QR code. Never sent back to the server. */
  qr: string | null;
  /** Epoch milliseconds when the ticket stops being valid. */
  expiresAt: number | null;
  /** Server-provided text, kept verbatim. */
  detail: string | null;
  error: string | null;
}

export const EMPTY_QR_FLOW: AccountQrFlow = {
  phase: "idle",
  qr: null,
  expiresAt: null,
  detail: null,
  error: null,
};

/** Fold the `POST /login/qr` response into a fresh flow. */
export function applyQrStart(
  result: AccountLoginQrStart,
  nowMs: number = Date.now(),
): AccountQrFlow {
  if (!result.qr) {
    return {
      phase: "error",
      qr: null,
      expiresAt: null,
      detail: null,
      error: "The server did not return a QR code.",
    };
  }
  const expiresAt =
    typeof result.expires_in === "number" && result.expires_in > 0
      ? nowMs + result.expires_in * 1000
      : null;
  return {
    phase: result.state === "pending" ? "pending" : result.state,
    qr: result.qr,
    expiresAt,
    detail: null,
    error: result.state === "error" ? "The server could not start the QR sign-in." : null,
  };
}

/**
 * Fold one `GET /login/qr` poll into the flow. `pending` keeps the code on
 * screen, so a transient read leaves the QR untouched.
 */
export function applyQrStatus(
  flow: AccountQrFlow,
  result: AccountLoginQrStatus,
): AccountQrFlow {
  const detail = result.detail?.trim() || null;
  switch (result.state) {
    case "pending":
      return { ...flow, phase: "pending", detail: detail ?? flow.detail, error: null };
    case "connected":
      return { phase: "connected", qr: null, expiresAt: null, detail, error: null };
    case "expired":
      return {
        phase: "expired",
        qr: null,
        expiresAt: null,
        detail,
        error: detail ?? "The code expired before it was scanned.",
      };
    case "error":
      return {
        phase: "error",
        qr: flow.qr,
        expiresAt: flow.expiresAt,
        detail,
        error: detail ?? "The QR sign-in failed.",
      };
  }
}

/** True while the dialog should keep polling the server. */
export function qrKeepsPolling(flow: AccountQrFlow): boolean {
  return flow.phase === "pending";
}

/** Whole seconds left on the ticket, or 0 when it is gone. */
export function qrSecondsLeft(
  expiresAt: number | null,
  nowMs: number = Date.now(),
): number {
  if (expiresAt === null) return 0;
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
}

export function qrCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
