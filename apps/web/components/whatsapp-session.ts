import type { WhatsAppStatus } from "@ppipac/contracts";

import { API_BASE, ApiError } from "@/lib/api";
import {
  mergeWhatsAppPairingState,
  parseWhatsAppPairingPayload,
  pairingStateFromStatus,
  whatsappDeviceName,
  type WhatsAppPairingState,
} from "@/lib/whatsapp-status";

export interface StartWhatsAppRequest {
  /** Digits with the country code; asks for a pairing code instead of a QR. */
  phoneNumber?: string;
  /** Drop the current pairing socket and issue a fresh code/QR. */
  restart?: boolean;
  /** Explicit action that may replace old linked credentials. */
  replace?: boolean;
}

export interface RefreshWhatsAppPairingRequest {
  /** Digits with the country code when the current phone is known. */
  phoneNumber?: string;
  /** Explicit action that may replace old linked credentials. */
  replace?: boolean;
}

export interface WhatsAppPairingSnapshot {
  pairing: WhatsAppPairingState | null;
  status: WhatsAppStatus | null;
  deviceName: string | null;
}

interface JsonResponse {
  data: unknown;
  response: Response;
}

async function sendJson(
  token: string | null,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<JsonResponse> {
  const headers = new Headers({ Accept: "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal,
    });
  } catch {
    throw new ApiError(
      0,
      "server_unreachable",
      "Could not reach the ppipac server.",
    );
  }

  let data: unknown = undefined;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      data = await response.json();
    } catch {
      data = undefined;
    }
  }

  if (!response.ok) {
    const envelope =
      data && typeof data === "object"
        ? (data as {
            error?: {
              code?: string;
              message?: string;
              details?: Record<string, unknown> | null;
            };
          })
        : null;
    throw new ApiError(
      response.status,
      envelope?.error?.code ?? `http_${response.status}`,
      envelope?.error?.message ?? response.statusText,
      null,
      envelope?.error?.details ?? null,
    );
  }
  return { data, response };
}

async function post(
  token: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  return (await sendJson(token, "POST", path, body)).data;
}

/** Accept both the current `{ status }` envelope and a bare status payload. */
export function unwrapWhatsAppStatus(value: unknown): WhatsAppStatus {
  const candidate = extractWhatsAppStatus(value);
  if (candidate) return candidate;
  throw new ApiError(
    500,
    "invalid_response",
    "The server did not return a WhatsApp status.",
  );
}

function extractWhatsAppStatus(value: unknown): WhatsAppStatus | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const nested =
    record.status && typeof record.status === "object"
      ? (record.status as Record<string, unknown>)
      : null;
  const candidate = nested ?? record;
  if (typeof candidate.state === "string") {
    return candidate as unknown as WhatsAppStatus;
  }
  if (record.data && typeof record.data === "object") {
    return extractWhatsAppStatus(record.data);
  }
  return null;
}

/** Parse any pairing/status envelope the server or a WS replay can send. */
export function parseWhatsAppPairingSnapshot(
  value: unknown,
): WhatsAppPairingSnapshot {
  const status = extractWhatsAppStatus(value);
  const direct = parseWhatsAppPairingPayload(value);
  const fromStatus = pairingStateFromStatus(status);
  const pairing = mergeWhatsAppPairingState(direct, fromStatus);
  const deviceName =
    pairing?.deviceName ??
    whatsappDeviceName(status) ??
    whatsappDeviceName(value);
  return { pairing, status, deviceName };
}

function normalizePhone(phoneNumber: string | undefined): string | null {
  if (phoneNumber === undefined) return null;
  const digits = phoneNumber.replace(/\D/g, "");
  return digits === "" ? null : digits;
}

/**
 * `POST /whatsapp/pairing/subscribe`: fetch the authoritative state and ask
 * the server to re-emit the current `pairing_state` / `pairing_code` events over
 * the WebSocket. Falls back to GET on older servers.
 */
export async function subscribeWhatsAppPairing(
  token: string | null,
  signal?: AbortSignal,
): Promise<WhatsAppPairingSnapshot | null> {
  try {
    const { data } = await sendJson(
      token,
      "POST",
      "/whatsapp/pairing/subscribe",
      undefined,
      signal,
    );
    return parseWhatsAppPairingSnapshot(data);
  } catch (cause) {
    if (
      cause instanceof ApiError &&
      (cause.status === 404 ||
        cause.status === 405 ||
        cause.status === 501 ||
        cause.code === "not_found" ||
        cause.code === "unsupported_capability" ||
        cause.code === "not_implemented")
    ) {
      return getWhatsAppPairing(token, signal);
    }
    throw cause;
  }
}

/**
 * `GET /whatsapp/pairing`: recover the current code/expiry/phase/error after
 * a reload, WS reconnect, or tab resume. Older servers without the route
 * return `null` so the panel can fall back to status + WS replay.
 */
export async function getWhatsAppPairing(
  token: string | null,
  signal?: AbortSignal,
): Promise<WhatsAppPairingSnapshot | null> {
  try {
    const { data } = await sendJson(
      token,
      "GET",
      "/whatsapp/pairing",
      undefined,
      signal,
    );
    return parseWhatsAppPairingSnapshot(data);
  } catch (cause) {
    if (
      cause instanceof ApiError &&
      (cause.status === 404 || cause.status === 405 || cause.status === 501)
    ) {
      return null;
    }
    if (
      cause instanceof ApiError &&
      (cause.code === "not_found" ||
        cause.code === "unsupported_capability" ||
        cause.code === "not_implemented")
    ) {
      return null;
    }
    throw cause;
  }
}

/**
 * `POST /whatsapp/pairing/refresh`: explicit user-requested new code. The old
 * server fallback starts a fresh phone session only when the route is absent.
 */
export async function refreshWhatsAppPairing(
  token: string | null,
  request?: RefreshWhatsAppPairingRequest,
): Promise<WhatsAppPairingSnapshot> {
  const digits = normalizePhone(request?.phoneNumber);
  const body =
    digits === null && !request?.replace
      ? undefined
      : {
          ...(digits === null ? {} : { phone_number: digits }),
          ...(request?.replace ? { replace: true } : {}),
        };
  try {
    const { data } = await sendJson(
      token,
      "POST",
      "/whatsapp/pairing/refresh",
      body,
    );
    return parseWhatsAppPairingSnapshot(data);
  } catch (cause) {
    const unsupported =
      cause instanceof ApiError &&
      (cause.status === 404 ||
        cause.status === 405 ||
        cause.status === 501 ||
        cause.code === "not_found" ||
        cause.code === "unsupported_capability" ||
        cause.code === "not_implemented");
    if (!unsupported) throw cause;
    return startWhatsAppSessionWithPairing(token, {
      ...(digits === null ? {} : { phoneNumber: digits }),
      restart: true,
    });
  }
}

async function startWithSnapshot(
  token: string | null,
  request?: StartWhatsAppRequest,
): Promise<WhatsAppPairingSnapshot> {
  const body: Record<string, unknown> = {};
  if (request?.phoneNumber !== undefined) {
    const digits = normalizePhone(request.phoneNumber);
    if (digits) body.phone_number = digits;
  }
  if (request?.restart) body.restart = true;
  if (request?.replace) body.replace = true;
  const response = await post(
    token ?? "",
    "/whatsapp/session",
    Object.keys(body).length > 0 ? body : undefined,
  );
  const snapshot = parseWhatsAppPairingSnapshot(response);
  snapshot.status = unwrapWhatsAppStatus(response);
  return snapshot;
}

export async function startWhatsAppSessionWithPairing(
  token: string | null,
  request?: StartWhatsAppRequest,
): Promise<WhatsAppPairingSnapshot> {
  return startWithSnapshot(token, request);
}

/**
 * `POST /whatsapp/session` with body support (phone pairing / fresh QR). The
 * existing `api.startWhatsApp` sends no body, so the phone flow cannot use it.
 */
export async function startWhatsAppSession(
  token: string | null,
  request?: StartWhatsAppRequest,
): Promise<WhatsAppStatus> {
  const snapshot = await startWithSnapshot(token, request);
  return unwrapWhatsAppStatus(snapshot.status);
}

/** `POST /whatsapp/stop`: abandon an unfinished pairing attempt. */
export async function stopWhatsAppSession(
  token: string | null,
): Promise<WhatsAppStatus> {
  const response = await post(token ?? "", "/whatsapp/stop");
  return unwrapWhatsAppStatus(response);
}

export async function stopWhatsAppSessionWithPairing(
  token: string | null,
): Promise<WhatsAppPairingSnapshot> {
  const response = await post(token ?? "", "/whatsapp/stop");
  const snapshot = parseWhatsAppPairingSnapshot(response);
  snapshot.status = unwrapWhatsAppStatus(response);
  return snapshot;
}
