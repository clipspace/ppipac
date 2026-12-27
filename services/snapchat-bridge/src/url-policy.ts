import { BadRequestError } from "./errors.js";

export interface ServerUrlPolicy {
  /** Exact origins (scheme://host[:port]) explicitly allowed. */
  allowedOrigins: ReadonlySet<string>;
  /** Allow literal loopback hosts on any port (default true). */
  allowLoopback: boolean;
}

const LOOPBACK_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0:0:0:0:0:0:0:1",
]);

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host)) return true;
  // Only literal 127/8 addresses. Do not resolve DNS: a hostname that points
  // at loopback today could be rebound tomorrow.
  return (
    /^127(?:\.\d{1,3}){3}$/.test(host) &&
    host.split(".").every((part) => {
      const value = Number.parseInt(part, 10);
      return Number.isInteger(value) && value >= 0 && value <= 255;
    })
  );
}

/** Parse configured server origins into exact origins. */
export function parseAllowedOrigins(values: readonly string[]): Set<string> {
  const origins = new Set<string>();
  for (const raw of values) {
    for (const entry of raw.split(",")) {
      const value = entry.trim();
      if (value === "") continue;
      try {
        const url = new URL(value);
        if (url.protocol !== "http:" && url.protocol !== "https:") continue;
        if (url.username !== "" || url.password !== "") continue;
        origins.add(url.origin);
      } catch {
        // Ignore invalid configured values; startup rejects empty/malformed
        // origins only when a request actually uses them.
      }
    }
  }
  return origins;
}

/**
 * Accept only loopback or explicitly configured server origins. This runs
 * before the bridge ever attaches its token to an event or media request.
 */
export function validateServerUrl(
  raw: string,
  policy: ServerUrlPolicy,
): { ok: true; url: URL } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "must be an absolute http(s) URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "must use http or https" };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "must not contain credentials" };
  }
  if (url.hash !== "") {
    return { ok: false, reason: "must not contain a fragment" };
  }
  if (policy.allowedOrigins.has(url.origin)) {
    return { ok: true, url };
  }
  if (policy.allowLoopback && isLoopbackHostname(url.hostname)) {
    return { ok: true, url };
  }
  return {
    ok: false,
    reason:
      "origin is not an allowed server origin (loopback or BRIDGE_ALLOWED_ORIGINS)",
  };
}

export function requireAllowedServerUrl(
  raw: string,
  policy: ServerUrlPolicy,
): string {
  const result = validateServerUrl(raw, policy);
  if (!result.ok) {
    throw new BadRequestError(`url ${result.reason}`);
  }
  return result.url.toString().replace(/\/+$/, "");
}

export function originOf(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}
