import type { BridgeErrorCode } from "./types.js";

/** An error that maps directly onto the internal error envelope. */
export class BridgeError extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "BridgeError";
  }
}

export class BadRequestError extends BridgeError {
  constructor(message = "invalid request") {
    super("bad_request", message, 400);
    this.name = "BadRequestError";
  }
}

export class UnauthorizedError extends BridgeError {
  constructor(message = "invalid or missing bridge token") {
    super("unauthorized", message, 401);
    this.name = "UnauthorizedError";
  }
}

export class NotFoundError extends BridgeError {
  constructor(message = "not found") {
    super("not_found", message, 404);
    this.name = "NotFoundError";
  }
}

export class UnsupportedCapabilityError extends BridgeError {
  constructor(message = "source does not support this operation") {
    super("unsupported_capability", message, 409);
    this.name = "UnsupportedCapabilityError";
  }
}

export class BridgeUnavailableError extends BridgeError {
  constructor(message = "bridge is unavailable", statusCode = 502) {
    super("bridge_unavailable", message, statusCode);
    this.name = "BridgeUnavailableError";
  }
}

export class InternalError extends BridgeError {
  constructor(message = "internal bridge error") {
    super("internal_error", message, 500);
    this.name = "InternalError";
  }
}

/**
 * An upstream network/API error. The message contains only the provider, HTTP
 * status, and provider error code — never request content, tokens, or message
 * text.
 */
export class UpstreamError extends BridgeUnavailableError {
  /** HTTP status returned by the provider, or null for a network failure. */
  readonly status: number | null;

  constructor(provider: string, status: number | null, code?: string | null) {
    const suffix = code === undefined || code === null || code === "" ? "" : ` (${code})`;
    const where = status === null ? "network error" : `HTTP ${status}`;
    super(`${provider} API error: ${where}${suffix}`, 502);
    this.name = "UpstreamError";
    this.status = status;
  }
}

/** Never include credentials, message content, or tokens in error logs. */
export function safeErrorMessage(error: unknown): string {
  if (error instanceof BridgeError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) {
    // Generic errors from libraries can embed URLs/tokens. Keep only the type.
    return error.name === "Error" ? "upstream request failed" : error.name;
  }
  return "unknown error";
}
