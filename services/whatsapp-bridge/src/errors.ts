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

/** The network refused the operation because the account lacks permission. */
export class ForbiddenError extends BridgeError {
  constructor(message = "permission denied") {
    super("forbidden", message, 403);
    this.name = "ForbiddenError";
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

export class UnsupportedSourceError extends BridgeError {
  constructor(message = "source does not support this operation") {
    super("unsupported_source", message, 501);
    this.name = "UnsupportedSourceError";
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

export class LockedError extends BridgeError {
  constructor(message = "vault is locked") {
    super("locked", message, 423);
    this.name = "LockedError";
  }
}

export class UnsupportedCapabilityError extends BridgeError {
  constructor(message = "source does not support this capability") {
    super("unsupported_capability", message, 409);
    this.name = "UnsupportedCapabilityError";
  }
}

/**
 * The bridge no longer holds this poll's creation message and secret, so it
 * cannot encrypt a ballot. `PollState` is a bounded in-memory cache; a poll
 * that predates the session or fell out of it can only be voted on in
 * WhatsApp itself.
 */
export class PollTooOldError extends BridgeError {
  constructor(message = "This poll is too old to vote from here.") {
    super("poll_too_old", message, 410);
    this.name = "PollTooOldError";
  }
}

/**
 * The poll creation message was seen, but WhatsApp never shared its 32-byte
 * message secret with this linked device, so a ballot cannot be sealed. Kept
 * distinct from "this poll is too old" so the client can say what actually
 * failed.
 */
export class PollSecretUnavailableError extends BridgeError {
  constructor(
    message = "WhatsApp did not share this poll's message secret, so it cannot be voted from here",
  ) {
    super("poll_secret_unavailable", message, 409);
    this.name = "PollSecretUnavailableError";
  }
}

export class BridgeUnavailableError extends BridgeError {
  constructor(message = "bridge is unavailable", statusCode = 502) {
    super("bridge_unavailable", message, statusCode);
    this.name = "BridgeUnavailableError";
  }
}

/**
 * The ppipac server refused a media upload.
 *
 * Keeps the real HTTP status (413 too large, 423 locked, 400 bad MIME, ...)
 * and the server's short reason instead of collapsing everything into a 502,
 * so the log and the message metadata can say why the file was lost.
 */
export class MediaUploadError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    readonly sizeBytes: number,
  ) {
    super(`media upload rejected (${status}): ${reason}`);
    this.name = "MediaUploadError";
  }
}

export class InternalError extends BridgeError {
  constructor(message = "internal bridge error") {
    super("internal_error", message, 500);
    this.name = "InternalError";
  }
}

/**
 * Loggable error text.
 *
 * Never includes credentials or message content, and anything that looks like
 * a URL is redacted first: WhatsApp media URLs carry short-lived path tokens,
 * so they must not reach the log file. Output is length-capped so a hostile
 * payload cannot flood the logs.
 */
export function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof BridgeError
      ? `${error.code}: ${error.message}`
      : error instanceof Error
        ? error.message
        : "unknown error";
  return redactUrls(raw).slice(0, 500);
}

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;

function redactUrls(value: string): string {
  return value.replace(URL_PATTERN, "[url-redacted]");
}
