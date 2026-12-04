import { BadRequestError } from "./errors.js";

/**
 * Allowlist for caller-supplied bridge URLs.
 *
 * The bridge attaches its bearer token to every server request and posts full
 * message events to `event_url`, so both must resolve to the configured server
 * or loopback. Accepting an arbitrary origin turns `/sessions/:id/start` into
 * an SSRF/token-exfiltration primitive (see docs/SECURITY-REVIEW.md B-3).
 */

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "localhost"]);

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[/u, "").replace(/\]$/u, "").toLowerCase();
  return LOOPBACK_HOSTNAMES.has(host) || host.endsWith(".localhost");
}

/** Exact scheme+host+port origin, or null when the value is not a bare origin. */
export function normalizeOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.search !== "" || url.hash !== "") return null;
  return url.origin;
}

/** Parse a comma-separated origin list from configuration. */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  const origins: string[] = [];
  for (const value of raw.split(",")) {
    const trimmed = value.trim();
    if (trimmed === "") continue;
    const origin = normalizeOrigin(trimmed);
    if (origin === null) {
      throw new Error(
        "BRIDGE_ALLOWED_ORIGINS must contain exact http(s) origins, e.g. http://127.0.0.1:3000",
      );
    }
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

export function isAllowedBridgeUrl(
  raw: string,
  allowedOrigins: readonly string[],
): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  if (isLoopbackHost(url.hostname)) return true;
  return allowedOrigins.includes(url.origin);
}

/**
 * Validate a start-request URL and return it unchanged. Loopback targets are
 * always allowed; anything else must match `BRIDGE_ALLOWED_ORIGINS` (or the
 * configured server/event origin) exactly.
 */
export function assertAllowedBridgeUrl(
  raw: string,
  field: string,
  allowedOrigins: readonly string[],
): string {
  if (!isAllowedBridgeUrl(raw, allowedOrigins)) {
    throw new BadRequestError(
      `${field} must point at the configured ppipac server or loopback`,
    );
  }
  return raw;
}
