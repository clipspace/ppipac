import {
  BridgeError,
  BridgeUnavailableError,
  RateLimitedError,
} from "../errors.js";
import { mediaFailureStatus } from "./media-failure.js";

/**
 * Upper bound for the whole profile-picture lookup, passed into Baileys' final
 * query and also enforced around the entire adapter call.
 *
 * Baileys 7.2.3 may first await `buildTcTokenFromJid` → `getLIDForPN` → a USync
 * query with its own 60 s default before the picture IQ with our timeout even
 * starts, so the outer bound is required to keep the HTTP route bounded.
 */
export const PROFILE_PICTURE_TIMEOUT_MS = 8_000;

export class ProfilePictureTimeoutError extends Error {
  constructor(timeoutMs = PROFILE_PICTURE_TIMEOUT_MS) {
    super(`WhatsApp profile picture lookup timed out after ${timeoutMs}ms`);
    this.name = "ProfilePictureTimeoutError";
  }
}

/**
 * Bound the entire profile-picture call, including any Baileys preflight.
 *
 * The original promise stays subscribed by `Promise.race`, so a late rejection
 * after the timeout is handled rather than surfacing as an unhandled rejection.
 */
export async function withProfilePictureTimeout<T>(
  work: Promise<T>,
  timeoutMs = PROFILE_PICTURE_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new ProfilePictureTimeoutError(timeoutMs)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseErrorCode(value: unknown): number | null {
  let parsed: number;
  if (typeof value === "number") {
    parsed = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d{3}$/.test(trimmed)) return null;
    parsed = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(parsed)) return null;
  const code = Math.trunc(parsed);
  return code >= 400 && code <= 599 ? code : null;
}

/**
 * Status code of a Baileys/Boom profile-picture failure.
 *
 * Baileys' `assertNodeErrorFree` wraps an IQ `<error code="404" .../>` as
 * `new Boom(text, { data: 404 })` (or `429`), which leaves Boom's default
 * `statusCode` at 500. The IQ code can be numeric or a numeric string, either
 * directly in `data` or under an IQ error node's `attrs.code`.
 */
function profilePictureErrorStatus(error: unknown): number | null {
  if (isRecord(error)) {
    const directData = parseErrorCode(error["data"]);
    if (directData !== null) return directData;

    const data = error["data"];
    if (isRecord(data)) {
      const dataAttrs = isRecord(data["attrs"]) ? data["attrs"] : null;
      if (dataAttrs !== null) {
        const code = parseErrorCode(dataAttrs["code"]);
        if (code !== null) return code;
      }
      const dataCode = parseErrorCode(data["code"]);
      if (dataCode !== null) return dataCode;
    }

    const attrs = isRecord(error["attrs"]) ? error["attrs"] : null;
    if (attrs !== null) {
      const code = parseErrorCode(attrs["code"]);
      if (code !== null) return code;
    }

    const output = isRecord(error["output"]) ? error["output"] : null;
    if (output !== null) {
      const outputData = parseErrorCode(output["data"]);
      if (outputData !== null) return outputData;
      const outputAttrs = isRecord(output["attrs"]) ? output["attrs"] : null;
      if (outputAttrs !== null) {
        const code = parseErrorCode(outputAttrs["code"]);
        if (code !== null) return code;
      }
    }
  }
  return mediaFailureStatus(error);
}

function profilePictureErrorText(error: unknown): string {
  const parts: string[] = [];
  if (error instanceof Error && error.message !== "") {
    parts.push(error.message);
  } else if (isRecord(error) && typeof error["message"] === "string") {
    parts.push(error["message"]);
  }
  if (isRecord(error)) {
    const data = error["data"];
    if (typeof data === "string") {
      parts.push(data);
    } else if (isRecord(data)) {
      if (typeof data["message"] === "string") parts.push(data["message"]);
      const attrs = isRecord(data["attrs"]) ? data["attrs"] : null;
      if (attrs !== null) {
        if (typeof attrs["text"] === "string") parts.push(attrs["text"]);
        if (typeof attrs["error"] === "string") parts.push(attrs["error"]);
      }
    }
  }
  return parts.join(" ");
}

/** WhatsApp's explicit "this contact has no profile picture" answer. */
export function isExplicitNoPhotoError(error: unknown): boolean {
  if (profilePictureErrorStatus(error) === 404) return true;
  return /item[-_ ]?not[-_ ]?found/i.test(profilePictureErrorText(error));
}

export function isProfilePictureRateLimitError(error: unknown): boolean {
  if (profilePictureErrorStatus(error) === 429) return true;
  return /rate[-_ ]?overlimit|rate[-_ ]?limit/i.test(
    profilePictureErrorText(error),
  );
}

/** Trim a returned URL; empty or non-http(s) values mean "no usable photo". */
export function normalizeProfilePictureUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
  } catch {
    return null;
  }
  return trimmed;
}

/**
 * Map a thrown profile-picture failure to the bridge error contract.
 *
 * Returns `null` only for an explicit no-photo answer; transient failures
 * (timeouts, connection loss, rate limits) must stay visible to the caller.
 */
export function profilePictureError(error: unknown): BridgeError | null {
  if (isExplicitNoPhotoError(error)) return null;
  if (isProfilePictureRateLimitError(error)) {
    return new RateLimitedError(
      "WhatsApp profile picture lookup is rate limited; try again shortly",
    );
  }
  return new BridgeUnavailableError(
    "WhatsApp profile picture lookup failed",
    502,
  );
}
