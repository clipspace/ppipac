import { BadRequestError } from "./errors.js";
import {
  DESKTOP_CHROME_USER_AGENT,
  MAX_COOKIE_COUNT,
  MAX_COOKIE_STATE_CHARS,
  MAX_COOKIE_VALUE_CHARS,
  SNAPCHAT_AUTH_COOKIE,
} from "./constants.js";
import type {
  SameSite,
  SnapchatCookie,
  SnapchatCredentials,
  SnapchatStorageState,
  StorageStateCookie,
} from "./types.js";

export interface PlaywrightCookieParam {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: SameSite;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeSameSite(value: unknown): SameSite {
  if (typeof value !== "string") return "Lax";
  switch (value.trim().toLowerCase()) {
    case "strict":
      return "Strict";
    case "none":
    case "no_restriction":
      return "None";
    case "lax":
    case "unspecified":
    case "":
      return "Lax";
    default:
      return "Lax";
  }
}

function parseIntValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseBoolValue(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
  }
  return fallback;
}

function validateName(name: unknown): string {
  if (typeof name !== "string" || name.length === 0 || name.length > 256) {
    throw new BadRequestError("cookie name must be a non-empty string up to 256 characters");
  }
  if (/[\u0000-\u001f\u007f;=,\s]/.test(name)) {
    throw new BadRequestError("cookie name contains invalid characters");
  }
  return name;
}

function validateValue(value: unknown): string {
  if (typeof value !== "string") {
    throw new BadRequestError("cookie value must be a string");
  }
  if (value.length > MAX_COOKIE_VALUE_CHARS) {
    throw new BadRequestError("cookie value is too long");
  }
  if (/[\u0000-\u0008\u000a-\u001f\u007f;]/.test(value)) {
    throw new BadRequestError("cookie value contains invalid characters");
  }
  return value;
}

interface RawCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  hostOnly?: boolean;
}

/**
 * Normalize one cookie into the canonical Snapchat form.
 *
 * Key rules from the M0 spike:
 * - `__Host-` cookies are host-only, path `/`, Secure, and must never carry a
 *   leading-dot domain (a `.snapchat.com` domain makes Chromium reject the
 *   cookie with `Invalid cookie fields`).
 * - Parent-domain cookies keep their leading dot (`.snapchat.com`).
 * - Only snapchat.com hosts are accepted, and every cookie is Secure/SameSite
 *   normalized so Chromium accepts it on the HTTPS web app.
 */
function normalizeOne(raw: RawCookie, nowSeconds: number): SnapchatCookie | null {
  const name = validateName(raw.name);
  const value = validateValue(raw.value);
  const rawDomain = raw.domain?.trim().toLowerCase();
  if (rawDomain !== undefined && rawDomain.length > 0) {
    if (!/^\.?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(rawDomain)) {
      throw new BadRequestError("cookie domain is invalid");
    }
  }

  let host = rawDomain === undefined ? "" : rawDomain.replace(/^\.+/, "");
  const hadDomain = host !== "";
  const isHostPrefix = name.startsWith("__Host-");
  const explicitHostOnly =
    raw.hostOnly === true ||
    (rawDomain !== undefined && rawDomain.length > 0 && !rawDomain.startsWith("."));

  if (isHostPrefix) {
    // A __Host- cookie is always host-only; if the caller gave a parent
    // domain (the storageState mistake) put it on the Snapchat accounts host
    // for the auth-session cookie and on the web host otherwise.
    if (host === "" || host === "snapchat.com") {
      host = name === SNAPCHAT_AUTH_COOKIE ? "accounts.snapchat.com" : "web.snapchat.com";
    }
    if (host === "snapchat.com" || !host.endsWith(".snapchat.com")) {
      throw new BadRequestError("__Host- cookies must target a snapchat.com host");
    }
  } else if (!hadDomain) {
    // A bare CookieManager map/cookie string has no host metadata. Normal
    // Snapchat cookies are parent-domain cookies so both accounts.snapchat.com
    // and web.snapchat.com receive them.
    host = "snapchat.com";
  }

  if (host !== "snapchat.com" && !host.endsWith(".snapchat.com")) {
    throw new BadRequestError("cookies must belong to snapchat.com");
  }

  let hostOnly: boolean;
  let domain: string;
  if (isHostPrefix) {
    hostOnly = true;
    domain = host;
  } else if (host === "snapchat.com") {
    hostOnly = false;
    domain = ".snapchat.com";
  } else if (explicitHostOnly) {
    hostOnly = true;
    domain = host;
  } else {
    hostOnly = false;
    domain = `.${host}`;
  }

  const rawPath = raw.path?.trim();
  const path = rawPath === undefined || rawPath === "" ? "/" : rawPath;
  if (!path.startsWith("/") || path.length > 1_024 || /[\u0000-\u001f\u007f;]/.test(path)) {
    throw new BadRequestError("cookie path is invalid");
  }
  if (isHostPrefix && path !== "/") {
    throw new BadRequestError("__Host- cookies must use path /");
  }

  let expires = -1;
  if (raw.expires !== undefined && Number.isFinite(raw.expires)) {
    const value = raw.expires > 1e12 ? raw.expires / 1_000 : raw.expires;
    if (value > 0) expires = Math.floor(value);
  }
  // Drop cookies that are already expired; injecting them only produces
  // confusing Chromium failures.
  if (expires > 0 && expires <= nowSeconds) return null;

  const sameSite = normalizeSameSite(raw.sameSite);
  return {
    name,
    value,
    domain,
    path,
    expires,
    httpOnly: raw.httpOnly ?? false,
    // Snapchat only serves HTTPS; Secure is required for SameSite=None and by
    // the __Host- prefix rules.
    secure: true,
    sameSite,
    host_only: hostOnly,
  };
}

function cookieFromObject(record: UnknownRecord, fallbackName?: string): RawCookie {
  const name = record["name"] ?? fallbackName;
  if (typeof name !== "string") {
    throw new BadRequestError("cookie is missing a name");
  }
  const rawValue = record["value"];
  if (typeof rawValue !== "string") {
    throw new BadRequestError("cookie is missing a value");
  }
  const rawDomain =
    record["domain"] ?? record["host"] ?? record["host_key"] ?? undefined;
  const rawPath = record["path"] ?? undefined;
  const expires =
    parseIntValue(record["expires"]) ??
    parseIntValue(record["expirationDate"]) ??
    parseIntValue(record["expiry"]) ??
    undefined;
  const hostOnlyRaw = record["hostOnly"] ?? record["host_only"];
  const raw: RawCookie = {
    name,
    value: rawValue,
  };
  if (typeof rawDomain === "string") raw.domain = rawDomain;
  if (typeof rawPath === "string") raw.path = rawPath;
  if (typeof expires === "number") raw.expires = expires;
  if (record["httpOnly"] !== undefined || record["httponly"] !== undefined) {
    raw.httpOnly = parseBoolValue(record["httpOnly"] ?? record["httponly"], false);
  }
  if (record["secure"] !== undefined) {
    raw.secure = parseBoolValue(record["secure"], true);
  }
  if (typeof record["sameSite"] === "string") raw.sameSite = record["sameSite"];
  else if (typeof record["samesite"] === "string") raw.sameSite = record["samesite"];
  if (typeof hostOnlyRaw === "boolean") raw.hostOnly = hostOnlyRaw;
  else if (typeof hostOnlyRaw === "string") raw.hostOnly = parseBoolValue(hostOnlyRaw, false);
  return raw;
}

const ATTRIBUTE_NAMES = new Set([
  "domain",
  "path",
  "expires",
  "max-age",
  "secure",
  "httponly",
  "samesite",
  "priority",
  "partitioned",
]);

/**
 * Parse a cookie header (`a=b; c=d`) or a single Set-Cookie-like string with
 * `; domain=...; path=...` attributes. CookieManager maps often carry the
 * latter as the value, so attribute tokens are folded into the preceding
 * cookie instead of becoming bogus cookies.
 */
export function parseCookieString(input: string): RawCookie[] {
  const cookies: RawCookie[] = [];
  let current: RawCookie | null = null;
  for (const tokenRaw of input.split(";")) {
    const token = tokenRaw.trim();
    if (token === "") continue;
    const eq = token.indexOf("=");
    const key = (eq < 0 ? token : token.slice(0, eq)).trim();
    const value = eq < 0 ? "" : token.slice(eq + 1).trim();
    const lower = key.toLowerCase();
    if (ATTRIBUTE_NAMES.has(lower) && current !== null) {
      switch (lower) {
        case "domain":
          current.domain = value;
          break;
        case "path":
          current.path = value;
          break;
        case "expires": {
          const parsed = Date.parse(value);
          if (Number.isFinite(parsed)) current.expires = parsed / 1_000;
          break;
        }
        case "max-age": {
          const seconds = Number.parseInt(value, 10);
          if (Number.isInteger(seconds)) current.expires = Date.now() / 1_000 + seconds;
          break;
        }
        case "secure":
          current.secure = true;
          break;
        case "httponly":
          current.httpOnly = true;
          break;
        case "samesite":
          current.sameSite = value;
          break;
        default:
          break;
      }
      continue;
    }
    if (eq < 0) continue;
    // `name=value` token: a new cookie.
    current = { name: key, value: value.replace(/^"|"$/g, "") };
    cookies.push(current);
  }
  return cookies;
}

function parseCookieMap(record: UnknownRecord): RawCookie[] {
  // A storage_state/credentials wrapper is handled by the caller; here the
  // keys are cookie names.
  const result: RawCookie[] = [];
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === "string") {
      // The entry may be a bare value or "value; path=/; domain=..." from an
      // Android CookieManager map.
      const parsed = parseCookieString(`${key}=${entry}`);
      if (parsed.length === 0) continue;
      const first = parsed[0];
      if (first === undefined) continue;
      // If the entry itself had a name=value prefix matching key, strip it
      // (handled by the synthetic `${key}=` above); keep attributes of the
      // first cookie only.
      if (parsed.length > 1) {
        for (const extra of parsed.slice(1)) {
          if (extra.domain !== undefined) first.domain = extra.domain;
          if (extra.path !== undefined) first.path = extra.path;
          if (extra.expires !== undefined) first.expires = extra.expires;
          if (extra.secure === true) first.secure = true;
          if (extra.httpOnly === true) first.httpOnly = true;
          if (extra.sameSite !== undefined) first.sameSite = extra.sameSite;
        }
      }
      result.push(first);
    } else if (isRecord(entry)) {
      result.push(cookieFromObject(entry, key));
    } else {
      throw new BadRequestError("cookie values must be strings or objects");
    }
  }
  return result;
}

function rawCookiesFromUnknown(value: unknown, allowMap: boolean): RawCookie[] {
  if (typeof value === "string") {
    return parseCookieString(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) => {
      if (!isRecord(entry)) {
        throw new BadRequestError(`cookie #${index + 1} must be an object`);
      }
      return cookieFromObject(entry);
    });
  }
  if (isRecord(value)) {
    if (value["cookies"] !== undefined) {
      return rawCookiesFromUnknown(value["cookies"], true);
    }
    if (allowMap) return parseCookieMap(value);
  }
  throw new BadRequestError("cookies must be an array, cookie map, or Cookie header string");
}

export interface NormalizeCookieOptions {
  /** Current time in seconds; tests can pin it. */
  nowSeconds?: number;
}

/**
 * Normalize any accepted cookie representation into canonical Snapchat
 * cookies. Deduplicates by name/domain/path (last one wins) and enforces a
 * bounded size before the blob reaches Chromium or the server vault.
 */
export function normalizeCookies(
  value: unknown,
  options: NormalizeCookieOptions = {},
): SnapchatCookie[] {
  const raw = rawCookiesFromUnknown(value, true);
  if (raw.length > MAX_COOKIE_COUNT * 2) {
    throw new BadRequestError("too many cookies");
  }
  const nowSeconds = options.nowSeconds ?? Date.now() / 1_000;
  const byKey = new Map<string, SnapchatCookie>();
  let totalChars = 0;
  for (const item of raw) {
    const normalized = normalizeOne(item, nowSeconds);
    if (normalized === null) continue;
    const key = `${normalized.name}|${normalized.domain}|${normalized.path}`;
    byKey.delete(key);
    byKey.set(key, normalized);
    totalChars += normalized.name.length + normalized.value.length;
    if (totalChars > MAX_COOKIE_STATE_CHARS) {
      throw new BadRequestError("cookie state is too large");
    }
    if (byKey.size > MAX_COOKIE_COUNT) {
      throw new BadRequestError("too many cookies");
    }
  }
  const cookies = [...byKey.values()];
  if (cookies.length === 0) {
    throw new BadRequestError("no usable Snapchat cookies were provided");
  }
  return cookies;
}

export function parseUserAgent(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return DESKTOP_CHROME_USER_AGENT;
  }
  if (typeof value !== "string") {
    throw new BadRequestError("user_agent must be a string");
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 512 || /[\r\n\u0000]/.test(trimmed)) {
    throw new BadRequestError("user_agent is invalid");
  }
  return trimmed;
}

export function toStorageStateCookie(cookie: SnapchatCookie): StorageStateCookie {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    expires: cookie.expires,
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    sameSite: cookie.sameSite,
  };
}

export function toStorageState(cookies: readonly SnapchatCookie[]): SnapchatStorageState {
  return {
    cookies: cookies.map(toStorageStateCookie),
    origins: [],
  };
}

/** Convert canonical cookies to the exact shape `context.addCookies` accepts. */
export function toPlaywrightCookies(
  cookies: readonly SnapchatCookie[],
): PlaywrightCookieParam[] {
  return cookies.map((cookie) => {
    const param: PlaywrightCookieParam = {
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: cookie.sameSite,
    };
    if (cookie.expires > 0) param.expires = cookie.expires;
    return param;
  });
}

export function normalizeStorageState(
  value: unknown,
): SnapchatStorageState | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    throw new BadRequestError("storage_state must be a JSON object");
  }
  const rawCookies = value["cookies"];
  if (rawCookies === undefined || rawCookies === null) return null;
  return toStorageState(normalizeCookies(rawCookies));
}

/**
 * Start-request credentials. The server creates a Snapchat account with an
 * empty blob before the browser sign-in completes and starts the bridge to
 * probe status; that is valid and yields no cookies (the session reports
 * `connecting` without launching Chromium). Any present cookie material is
 * validated/normalized strictly.
 */
export function parseStartCredentials(value: unknown): SnapchatCredentials {
  if (!isRecord(value)) {
    throw new BadRequestError("credentials must be a JSON object");
  }
  const hasCookies = value["cookies"] !== undefined && value["cookies"] !== null;
  const hasStorageState =
    value["storage_state"] !== undefined && value["storage_state"] !== null;
  if (!hasCookies && !hasStorageState) {
    return {
      cookies: [],
      user_agent: parseUserAgent(value["user_agent"] ?? value["userAgent"]),
      storage_state: null,
    };
  }
  return parseCredentials(value);
}

/**
 * Build the vaultable credential blob from start/login input. `storage_state`
 * is accepted for compatibility with Playwright exports, but the canonical
 * `cookies` list is always present and drives injection.
 */
export function parseCredentials(value: unknown): SnapchatCredentials {
  if (!isRecord(value)) {
    throw new BadRequestError("credentials must be a JSON object");
  }
  const sizeCheck = JSON.stringify(value);
  if (sizeCheck.length > MAX_COOKIE_STATE_CHARS * 2) {
    throw new BadRequestError("credentials are too large");
  }
  const userAgent = parseUserAgent(value["user_agent"] ?? value["userAgent"]);
  let storageState: SnapchatStorageState | null = null;
  if (value["storage_state"] !== undefined && value["storage_state"] !== null) {
    storageState = normalizeStorageState(value["storage_state"]);
  }
  const fromState =
    storageState === null
      ? []
      : normalizeCookies(storageState.cookies);
  const explicitRaw = value["cookies"];
  let cookies: SnapchatCookie[];
  if (explicitRaw === undefined || explicitRaw === null) {
    if (fromState.length === 0) {
      if (storageState !== null) {
        throw new BadRequestError("storage_state contains no usable Snapchat cookies");
      }
      throw new BadRequestError("cookies are required");
    }
    cookies = fromState;
  } else {
    const explicit = normalizeCookies(explicitRaw);
    // Explicit cookies win over stale copies in storage_state.
    const merged = new Map<string, SnapchatCookie>();
    for (const cookie of fromState) {
      merged.set(`${cookie.name}|${cookie.domain}|${cookie.path}`, cookie);
    }
    for (const cookie of explicit) {
      merged.set(`${cookie.name}|${cookie.domain}|${cookie.path}`, cookie);
    }
    cookies = [...merged.values()];
  }
  return {
    cookies,
    user_agent: userAgent,
    storage_state: toStorageState(cookies),
  };
}

/** Extract Snapchat cookie array from a Playwright `context.cookies()` result. */
export function cookiesFromContext(value: unknown, nowSeconds?: number): SnapchatCookie[] {
  if (!Array.isArray(value)) return [];
  // A real context can also hold cookies for Google's sign-in iframes; only
  // Snapchat cookies belong in the vaulted blob.
  const snapchatCookies = value.filter((entry) => {
    if (!isRecord(entry) || typeof entry["domain"] !== "string") return false;
    const host = entry["domain"].toLowerCase().replace(/^\.+/, "");
    return host === "snapchat.com" || host.endsWith(".snapchat.com");
  });
  if (snapchatCookies.length === 0) return [];
  return normalizeCookies(
    snapchatCookies,
    nowSeconds === undefined ? {} : { nowSeconds },
  );
}

/** Build the `connected` login/verify credential response blob. */
export function credentialsBlob(
  cookies: readonly SnapchatCookie[],
  userAgent: string,
): Record<string, unknown> {
  return {
    mode: "user",
    cookies: cookies.map((cookie) => ({ ...cookie })),
    user_agent: userAgent,
    storage_state: toStorageState(cookies),
  };
}
