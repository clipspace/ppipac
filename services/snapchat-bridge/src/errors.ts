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

export class InvalidRequestError extends BridgeError {
  constructor(message = "invalid request") {
    super("invalid_request", message, 400);
    this.name = "InvalidRequestError";
  }
}

export class RateLimitedError extends BridgeError {
  constructor(message = "too many requests; try again shortly") {
    super("rate_limited", message, 429);
    this.name = "RateLimitedError";
  }
}

export class UnsupportedError extends BridgeError {
  constructor(message = "operation is not supported") {
    super("unsupported", message, 501);
    this.name = "UnsupportedError";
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

export class BridgeUnavailableError extends BridgeError {
  constructor(message = "bridge is unavailable", statusCode = 502) {
    super("bridge_unavailable", message, statusCode);
    this.name = "BridgeUnavailableError";
  }
}

export class UnsupportedCapabilityError extends BridgeError {
  constructor(message = "capability is not supported by this source") {
    super("unsupported_capability", message, 409);
    this.name = "UnsupportedCapabilityError";
  }
}

export class InternalError extends BridgeError {
  constructor(message = "internal bridge error") {
    super("internal_error", message, 500);
    this.name = "InternalError";
  }
}

/** The vaulted Snapchat Web cookies are no longer accepted; sign in again. */
export class LoginRequiredError extends BridgeError {
  constructor(message = "Snapchat Web session is not signed in; sign in again.") {
    super("login_required", message, 502);
    this.name = "LoginRequiredError";
  }
}

/**
 * Never include credentials, cookies, message content, or tokens in error logs.
 * Only bridge-authored errors are considered safe to echo; an arbitrary Error
 * message may contain request/page data, so log its type instead.
 */
export function safeErrorMessage(error: unknown): string {
  if (error instanceof BridgeError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.name === "" ? "error" : error.name;
  return "unknown error";
}
