import type { WhatsAppStatus } from "@ppipac/contracts";

import { API_BASE, ApiError } from "@/lib/api";

export interface StartWhatsAppRequest {
  /** Digits with the country code; asks for a pairing code instead of a QR. */
  phoneNumber?: string;
  /** Drop the current pairing socket and issue a fresh code/QR. */
  restart?: boolean;
}

async function post(
  token: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const headers = new Headers({ Accept: "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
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
  return data;
}

/** Accept both the current `{ status }` envelope and a bare status payload. */
export function unwrapWhatsAppStatus(value: unknown): WhatsAppStatus {
  const record =
    value && typeof value === "object"
      ? (value as { status?: unknown })
      : null;
  const candidate = record?.status ?? value;
  if (
    candidate &&
    typeof candidate === "object" &&
    typeof (candidate as { state?: unknown }).state === "string"
  ) {
    return candidate as WhatsAppStatus;
  }
  throw new ApiError(
    500,
    "invalid_response",
    "The server did not return a WhatsApp status.",
  );
}

/**
 * `POST /whatsapp/session` with body support (phone pairing / fresh QR). The
 * existing `api.startWhatsApp` sends no body, so the phone flow cannot use it.
 */
export async function startWhatsAppSession(
  token: string | null,
  request?: StartWhatsAppRequest,
): Promise<WhatsAppStatus> {
  const body: Record<string, unknown> = {};
  if (request?.phoneNumber !== undefined) {
    const digits = request.phoneNumber.replace(/\D/g, "");
    if (digits) body.phone_number = digits;
  }
  if (request?.restart) body.restart = true;
  const response = await post(
    token ?? "",
    "/whatsapp/session",
    Object.keys(body).length > 0 ? body : undefined,
  );
  return unwrapWhatsAppStatus(response);
}

/** `POST /whatsapp/stop`: abandon an unfinished pairing attempt. */
export async function stopWhatsAppSession(
  token: string | null,
): Promise<WhatsAppStatus> {
  const response = await post(token ?? "", "/whatsapp/stop");
  return unwrapWhatsAppStatus(response);
}
