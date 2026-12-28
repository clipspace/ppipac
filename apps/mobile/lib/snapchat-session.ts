/**
 * Pure decisions for the in-app Snapchat sign-in.
 *
 * Snapchat's own login page runs in a WebView with a desktop Chrome user
 * agent. After the person signs in, the native cookie reader harvests the
 * Snapchat cookies across accounts/web/www and the server's `/login/verify`
 * endpoint validates them in a throwaway Chromium context.
 *
 * Cookie values are secrets: they are copied into one request and must never
 * appear in a message or a log.
 */

import { translate, translateCurrent } from "./i18n/locales";

/** The login entry returned by the Snapchat bridge and opened in the WebView. */
export const SNAPCHAT_LOGIN_URL = "https://accounts.snapchat.com/v2/login";

/** Alias with a descriptive name, kept for callers/tests. */
export const SNAPCHAT_DEFAULT_LOGIN_URL = SNAPCHAT_LOGIN_URL;

/** The signed-in web app origin. */
export const SNAPCHAT_WEB_URL = "https://web.snapchat.com/";

/** The origins the native cookie reader checks after sign-in. */
export const SNAPCHAT_ACCOUNTS_ORIGIN = "https://accounts.snapchat.com/";
export const SNAPCHAT_WEB_ORIGIN = "https://web.snapchat.com/";
export const SNAPCHAT_WWW_ORIGIN = "https://www.snapchat.com/";

/**
 * A realistic desktop Chrome UA matching the Snapchat bridge's
 * `DESKTOP_CHROME_USER_AGENT`. Snapchat Web serves a reduced or blocked page
 * to a mobile WebView UA, so the login must look like desktop Chrome like the
 * bridge's verification context does.
 */
export const SNAPCHAT_DESKTOP_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36";

/** Cookie domains the bridge advertises from `login/start`. */
export const SNAPCHAT_COOKIE_DOMAINS = [
  "accounts.snapchat.com",
  "web.snapchat.com",
  ".snapchat.com",
  "www.snapchat.com",
] as const;

/** The host-only auth cookie Snapchat Web sets after a successful login. */
export const SNAPCHAT_AUTH_COOKIE = "__Host-sc-a-auth-session";

/**
 * Exact cookie names that prove an authenticated Snapchat Web session.
 * `sc-a-nonce` is a pre-login helper cookie and must never count as auth.
 */
export const SNAPCHAT_AUTH_COOKIE_NAMES = [
  "__Host-sc-a-auth-session",
  "sc-a-auth-session",
] as const;

/** Default origins to harvest cookies from. */
export const SNAPCHAT_COOKIE_ORIGINS = [
  SNAPCHAT_ACCOUNTS_ORIGIN,
  SNAPCHAT_WEB_ORIGIN,
  SNAPCHAT_WWW_ORIGIN,
] as const;

/** Message type the injected Snapchat page probe sends through the bridge. */
export const SNAPCHAT_SESSION_PROBE_TYPE = "ppipac-snapchat-session";
export const SNAPCHAT_PAGE_PROBE_TYPE = SNAPCHAT_SESSION_PROBE_TYPE;

/** How often the sheet checks the cookie jar and current page. */
export const SNAPCHAT_CAPTURE_POLL_MS = 800;

/** After this long without a detected session, the sheet offers retry. */
export const SNAPCHAT_CAPTURE_TIMEOUT_MS = 180_000;

/** Copy constants (English baseline, matching the locale keys). */
export const SNAPCHAT_NOT_SIGNED_IN = translate("en", "snapchat.notSignedIn");
export const SNAPCHAT_SESSION_REJECTED = translate(
  "en",
  "snapchat.sessionRejected",
);
export const SNAPCHAT_MISSING_COOKIE = translate("en", "snapchat.missingCookie");
export const SNAPCHAT_FINISH_SIGN_IN_HINT = translate(
  "en",
  "snapchat.finishSignInHint",
);
export const SNAPCHAT_BROWSER_STOPPED_HINT = translate(
  "en",
  "snapchat.browserStoppedHint",
);

/**
 * Hosts the Snapchat browser may visit inside the app, subdomains included.
 * Snapchat's login, web app and CDN all live under these domains.
 */
export const SNAPCHAT_ALLOWED_HOSTS = [
  "snapchat.com",
  "sc-cdn.net",
] as const;

/**
 * Identity/captcha hosts Snapchat's login may embed. They are allowed only
 * inside the sign-in WebView so the captcha challenge can finish; Google's own
 * sign-in page is handled separately and other sites open externally.
 */
export const SNAPCHAT_AUTH_HOSTS = [
  "google.com",
  "gstatic.com",
  "googleusercontent.com",
  "arkoselabs.com",
  "funcaptcha.com",
  "cloudflare.com",
] as const;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== "string") return null;
  if (CONTROL_CHARS.test(rawUrl)) return null;
  const url = rawUrl.trim();
  if (!url || /\s/.test(url)) return null;
  return url;
}

function normalizeHost(rawHost: string): string | null {
  const host = rawHost.toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253 || !HOST_RE.test(host)) return null;
  return host;
}

function parseHttpUrl(
  url: string,
): { scheme: "http" | "https"; host: string; path: string } | null {
  if (url.includes("\\")) return null;
  const match = /^(https?):\/\/([^/?#:@\\]+)(?::\d+)?(?:[/?#]|$)/i.exec(url);
  if (!match) return null;
  const scheme = (match[1] ?? "").toLowerCase();
  if (scheme !== "http" && scheme !== "https") return null;
  const host = normalizeHost(match[2] ?? "");
  if (!host) return null;
  const rest = url.slice(
    match[0].length -
      (match[0].endsWith("/") ||
      match[0].endsWith("?") ||
      match[0].endsWith("#")
        ? 1
        : 0),
  );
  const pathMatch = /^([^?#]*)/.exec(rest);
  const path = pathMatch?.[1] || "/";
  return { scheme, host, path: path.startsWith("/") ? path : `/${path}` };
}

function parseHttpsUrl(
  rawUrl: string,
): { host: string; path: string } | null {
  const url = cleanUrl(rawUrl);
  if (!url) return null;
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.scheme !== "https") return null;
  return { host: parsed.host, path: parsed.path };
}

function hostMatches(host: string, domains: readonly string[]): boolean {
  return domains.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

function isSnapchatHost(host: string): boolean {
  return hostMatches(host, SNAPCHAT_ALLOWED_HOSTS);
}

function isSnapchatAuthHost(host: string): boolean {
  return hostMatches(host, SNAPCHAT_AUTH_HOSTS);
}

function isSnapchatDomain(rawDomain: string): boolean {
  const host = rawDomain.trim().toLowerCase().replace(/^\.+/, "").replace(/\.$/, "");
  return host === "snapchat.com" || host.endsWith(".snapchat.com");
}

/** Whether an https URL is on a Snapchat host or a supported login helper. */
export function snapchatHostAllowed(rawUrl: string): boolean {
  const url = cleanUrl(rawUrl);
  if (!url) return false;
  if (url === "about:blank" || url === "about:srcdoc") return true;
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.scheme !== "https") return false;
  return isSnapchatHost(parsed.host) || isSnapchatAuthHost(parsed.host);
}

/** Whether a host is Snapchat-owned (not a Google/captcha helper). */
export function snapchatIsSnapchatHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isSnapchatHost(parsed.host);
}

/** Whether a URL is on one of the supported helper hosts. */
export function snapchatIsAuthHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isSnapchatAuthHost(parsed.host);
}

/** Whether a URL is a Snapchat page (any Snapchat host). */
export function snapchatPageUrl(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isSnapchatHost(parsed.host);
}

export type SnapchatNavigationDecision =
  | { kind: "allow" }
  | { kind: "external"; url: string }
  | { kind: "googleSignIn" }
  | { kind: "block" };

export interface SnapchatNavigationOptions {
  /** Subframes may stay on allowed hosts only; external sites are blocked. */
  isTopFrame?: boolean;
}

/**
 * What the WebView should do with a navigation:
 * - `allow`: load inside ppipac (https Snapchat/helper host or about:blank);
 * - `external`: open in the system browser for top-level foreign sites;
 * - `googleSignIn`: stay on Snapchat's page and explain. Google refuses to sign
 *   people in inside an app's browser, and a system browser would keep the
 *   resulting Snapchat session to itself;
 * - `block`: dangerous/app schemes and external subframes.
 */
export function classifySnapchatNavigation(
  rawUrl: string,
  options: SnapchatNavigationOptions = {},
): SnapchatNavigationDecision {
  const isTopFrame = options.isTopFrame !== false;
  const url = cleanUrl(rawUrl);
  if (!url) return { kind: "block" };
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  if (!schemeMatch) return { kind: "block" };
  const scheme = (schemeMatch[1] ?? "").toLowerCase();

  if (scheme === "about") {
    const target = url.slice(schemeMatch[0].length).toLowerCase();
    return target === "blank" || target === "srcdoc"
      ? { kind: "allow" }
      : { kind: "block" };
  }

  if (scheme === "http" || scheme === "https") {
    const parsed = parseHttpUrl(url);
    if (!parsed) return { kind: "block" };
    if (isTopFrame && parsed.host === "accounts.google.com") {
      return { kind: "googleSignIn" };
    }
    if (
      parsed.scheme === "https" &&
      (isSnapchatHost(parsed.host) || isSnapchatAuthHost(parsed.host))
    ) {
      return { kind: "allow" };
    }
    if (!isTopFrame) return { kind: "block" };
    return { kind: "external", url };
  }

  if (!isTopFrame) return { kind: "block" };

  if (scheme === "mailto") {
    return url.length > "mailto:".length
      ? { kind: "external", url }
      : { kind: "block" };
  }

  if (scheme === "tel") {
    return /^tel:[+0-9().-]+$/i.test(url)
      ? { kind: "external", url }
      : { kind: "block" };
  }

  return { kind: "block" };
}

/** The sanitized URL to hand to `Linking.openURL`, or null when blocked. */
export function snapchatExternalUrl(rawUrl: string): string | null {
  const decision = classifySnapchatNavigation(rawUrl);
  return decision.kind === "external" ? decision.url : null;
}

/**
 * Origin patterns for the WebView. `*` routes every URL through
 * classifySnapchatNavigation first, before native intents can claim it.
 */
export function snapchatOriginWhitelist(): string[] {
  return ["*"];
}

/** Paths that mean the browser is still in an auth flow, not signed in. */
export function snapchatAuthPath(path: string): boolean {
  const clean = (path || "/").split(/[?#]/)[0] || "/";
  return /^\/(?:v2\/)?(?:login|logout|signin|sign-in|signup|sign-up|register|forgot|reset|password|verify(?:-email|_email)?|verification|mfa|two-factor|2fa|challenge|captcha|oauth|callback|connect)(?:\/|$)/i.test(
    clean,
  );
}

/** Whether a URL points at Snapchat's login/auth flow. */
export function snapchatIsLoginUrl(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return (
    parsed !== null &&
    isSnapchatHost(parsed.host) &&
    snapchatAuthPath(parsed.path)
  );
}

/**
 * Whether a URL is a Snapchat Web-app page that can follow login:
 * `web.snapchat.com` (not an auth path), or Snapchat's `/v2/welcome` landing.
 * A URL alone is only a page signal; readiness still requires the explicit
 * auth cookie so a bare redirect or pre-login nonce cannot look signed in.
 */
export function snapchatSignedInUrl(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return false;
  if (!isSnapchatHost(parsed.host)) return false;
  if (snapchatAuthPath(parsed.path)) return false;
  if (parsed.host === "web.snapchat.com") return true;
  if (/^\/v2\/welcome(?:\/|$)/i.test(parsed.path)) return true;
  if (parsed.host === "www.snapchat.com" && /^\/welcome(?:\/|$)/i.test(parsed.path)) {
    return true;
  }
  return false;
}

/** Origins to read for Snapchat cookies, always including the three core ones. */
export function snapchatCookieOrigins(
  cookieDomains?: readonly string[] | null,
): string[] {
  const origins: string[] = [...SNAPCHAT_COOKIE_ORIGINS];
  if (!Array.isArray(cookieDomains)) return origins;
  for (const raw of cookieDomains) {
    if (typeof raw !== "string") continue;
    const host = normalizeHost(raw.trim().replace(/^\.+/, ""));
    if (!host || !isSnapchatDomain(host)) continue;
    const origin = `https://${host}/`;
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

/** Server cookie fields we normalize; never logs the value. */
export interface SnapchatCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
  expirationDate?: number;
}

function normalizeSameSite(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  switch (raw.toLowerCase()) {
    case "strict":
      return "Strict";
    case "lax":
    case "unspecified":
      return "Lax";
    case "none":
    case "no_restriction":
      return "None";
    default:
      return raw.slice(0, 32);
  }
}

const EPOCH_SECONDS_MS_THRESHOLD = 1e12;

/**
 * Parse a cookie expiry from a number (seconds or milliseconds) or a date
 * string (ISO/RFC formats returned by @react-native-cookies on iOS/Android)
 * into epoch seconds, matching the server's `expirationDate` wire shape.
 * Missing or invalid values return undefined so the cookie stays a session
 * cookie instead of silently getting a bogus expiry.
 */
export function parseSnapchatCookieExpiry(value: unknown): number | undefined {
  const fromNumeric = (raw: number): number | undefined => {
    if (!Number.isFinite(raw)) return undefined;
    // Explicit epoch 0 / negative timestamps (for example
    // "Thu, 01 Jan 1970 00:00:00 GMT") mean already expired, not session.
    if (raw <= 0) return raw;
    const seconds =
      raw > EPOCH_SECONDS_MS_THRESHOLD ? raw / 1_000 : raw;
    if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
    // Reject clearly bogus far-future values (year > 9999 / overflow).
    if (seconds > 253_402_300_800) return undefined;
    return Math.floor(seconds);
  };
  if (typeof value === "number") return fromNumeric(value);
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? fromNumeric(ms / 1_000) : undefined;
  }
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(raw)) {
    return fromNumeric(Number(raw));
  }
  let parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) {
    // Some native formatters emit "GMT+02:00", "GMT", or a compact +0000.
    let normalized = raw;
    const gmt = /\s*(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(raw);
    if (gmt) {
      const hours = (gmt[2] ?? "0").padStart(2, "0");
      const minutes = gmt[3] ?? "00";
      normalized =
        raw.slice(0, gmt.index) + `${gmt[1]}${hours}:${minutes}`;
    } else if (/\s+(?:GMT|UTC)$/i.test(raw)) {
      normalized = raw.replace(/\s+(?:GMT|UTC)$/i, "Z");
    } else {
      normalized = raw.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
    }
    parsed = Date.parse(normalized);
  }
  if (!Number.isFinite(parsed)) return undefined;
  return fromNumeric(parsed / 1_000);
}

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
  }
  return undefined;
}

function originHostname(origin: string | undefined): string | null {
  if (!origin) return null;
  const match = /^https?:\/\/([^/?#:@]+)(?::\d+)?(?:[/?#]|$)/i.exec(
    origin.trim(),
  );
  if (!match) return null;
  const host = normalizeHost(match[1] ?? "");
  return host && isSnapchatDomain(host) ? host : null;
}

function parseMapValue(
  raw: string,
  nowSeconds: number,
): {
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
  expirationDate?: number;
} {
  const parts = raw.split(";");
  const result: {
    value: string;
    domain?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: string;
    expirationDate?: number;
  } = { value: (parts[0] ?? "").trim() };
  for (const tokenRaw of parts.slice(1)) {
    const token = tokenRaw.trim();
    const eq = token.indexOf("=");
    const key = (eq < 0 ? token : token.slice(0, eq)).trim().toLowerCase();
    const val = eq < 0 ? "" : token.slice(eq + 1).trim();
    if (key === "domain") result.domain = val;
    else if (key === "path") result.path = val;
    else if (key === "secure") result.secure = true;
    else if (key === "httponly") result.httpOnly = true;
    else if (key === "samesite") result.sameSite = val;
    else if (key === "expires") {
      const parsed = parseSnapchatCookieExpiry(val);
      if (parsed !== undefined) result.expirationDate = parsed;
    } else if (key === "max-age") {
      const seconds = Number.parseInt(val, 10);
      if (Number.isInteger(seconds)) {
        result.expirationDate = nowSeconds + seconds;
      }
    }
  }
  return result;
}

function normalizeCookieEntry(
  raw: unknown,
  fallbackName?: string,
  origin?: string,
  nowSeconds = Date.now() / 1_000,
): SnapchatCookie | null {
  let record: Record<string, unknown>;
  if (isRecord(raw)) {
    record = raw;
  } else if (typeof raw === "string" && fallbackName) {
    record = { name: fallbackName, ...parseMapValue(raw, nowSeconds) };
  } else {
    return null;
  }
  const name =
    typeof record.name === "string"
      ? record.name.trim()
      : typeof fallbackName === "string"
        ? fallbackName.trim()
        : "";
  if (
    !name ||
    name.length > 256 ||
    /[\u0000-\u001f\u007f;=,\s]/.test(name)
  ) {
    return null;
  }
  const value = record.value;
  if (typeof value !== "string" || value.length > 4_096) return null;
  if (/[\u0000-\u0008\u000a-\u001f\u007f;]/.test(value)) return null;

  let rawDomain =
    typeof record.domain === "string" && record.domain.trim().length > 0
      ? record.domain.trim().toLowerCase()
      : typeof record.host === "string" && record.host.trim().length > 0
        ? record.host.trim().toLowerCase()
        : typeof record.host_key === "string" && record.host_key.trim().length > 0
          ? record.host_key.trim().toLowerCase()
          : "";
  const hadExplicitDomain = rawDomain !== "";
  let domain = rawDomain.replace(/\.$/, "");
  if (hadExplicitDomain) {
    if (!/^\.?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) return null;
    if (!isSnapchatDomain(domain)) return null;
  }

  if (name.startsWith("__Host-")) {
    const bare = domain.replace(/^\.+/, "");
    if (!bare || bare === "snapchat.com" || !isSnapchatDomain(bare)) {
      // Explicit parent-domain mistakes follow the bridge rule (auth ->
      // accounts host, other __Host- -> web host). When Android omits the
      // domain, keep the host the cookie was read from for non-auth cookies.
      const originHost = originHostname(origin);
      domain =
        name === SNAPCHAT_AUTH_COOKIE || name === "sc-a-auth-session"
          ? "accounts.snapchat.com"
          : hadExplicitDomain
            ? "web.snapchat.com"
            : originHost && originHost !== "snapchat.com"
              ? originHost
              : "web.snapchat.com";
    } else {
      domain = bare;
    }
  } else if (!hadExplicitDomain) {
    // Native CookieManager may omit the domain (Android often returns only
    // name=value). Parent-scope non-__Host cookies so the sidecar's Chromium
    // sends them to both accounts.snapchat.com and web.snapchat.com, matching
    // the bridge's normalization of bare cookie maps. The explicit __Host-
    // auth cookie is still pinned host-only to accounts.snapchat.com above.
    domain = ".snapchat.com";
  } else if (domain === "snapchat.com") {
    domain = ".snapchat.com";
  }

  const rawPath =
    typeof record.path === "string" ? record.path.trim() : "";
  let path = rawPath || "/";
  if (!path.startsWith("/") || path.length > 1_024 || /[\u0000-\u001f\u007f;]/.test(path)) {
    path = "/";
  }
  if (name.startsWith("__Host-")) path = "/";

  const secureRaw = parseBoolean(record.secure);
  const httpOnlyRaw = parseBoolean(
    record.httpOnly ?? record.httponly,
  );
  const sameSite = normalizeSameSite(record.sameSite ?? record.samesite);
  const expirationDate = parseSnapchatCookieExpiry(
    record.expirationDate ?? record.expires ?? record.expiry,
  );
  if (expirationDate !== undefined && expirationDate <= nowSeconds) {
    return null;
  }

  const cookie: SnapchatCookie = {
    name,
    value,
    domain,
    path,
    secure: secureRaw ?? true,
    httpOnly: httpOnlyRaw ?? false,
  };
  if (sameSite) cookie.sameSite = sameSite;
  if (expirationDate !== undefined) {
    cookie.expirationDate = expirationDate;
  }
  return cookie;
}

function dedupeCookies(
  cookies: SnapchatCookie[],
): SnapchatCookie[] {
  const byKey = new Map<string, SnapchatCookie>();
  for (const cookie of cookies) {
    const key = `${cookie.name}|${cookie.domain ?? ""}|${cookie.path ?? "/"}`;
    byKey.delete(key);
    byKey.set(key, cookie);
  }
  return [...byKey.values()];
}

export interface SnapchatCookieOptions {
  /** Current time in epoch seconds; tests can pin expiry filtering. */
  nowSeconds?: number;
}

/**
 * Normalize a `CookieManager.get` map, a Playwright-like cookie array, or a
 * single cookie object into server-accepted Snapchat cookie objects.
 *
 * - explicit domains keep their scope (`.snapchat.com` parent, bare host for
 *   host-only cookies);
 * - Android maps without a domain scope non-__Host cookies to `.snapchat.com`
 *   (so Chromium sends them to accounts + web) while `__Host-` auth cookies
 *   are pinned host-only to `accounts.snapchat.com`;
 * - expired cookies are dropped, and invalid/missing expiry stays a session
 *   cookie; non-Snapchat domains are dropped.
 *
 * Residual limitation: when Android omits the domain completely, a host-only
 * non-__Host cookie cannot be distinguished from a parent-domain cookie and is
 * kept parent-scoped; `__Host-` cookies always keep exact host-only scope.
 */
export function normalizeSnapchatCookies(
  cookies: unknown,
  origin?: string,
  options: SnapchatCookieOptions = {},
): SnapchatCookie[] {
  if (cookies === null || cookies === undefined) return [];
  const nowSeconds = options.nowSeconds ?? Date.now() / 1_000;
  const out: SnapchatCookie[] = [];
  if (Array.isArray(cookies)) {
    for (const entry of cookies) {
      const cookie = normalizeCookieEntry(entry, undefined, origin, nowSeconds);
      if (cookie) out.push(cookie);
    }
  } else if (isRecord(cookies)) {
    if (cookies.cookies !== undefined) {
      return normalizeSnapchatCookies(cookies.cookies, origin, options);
    }
    if (
      typeof cookies.name === "string" &&
      typeof cookies.value === "string"
    ) {
      const cookie = normalizeCookieEntry(cookies, undefined, origin, nowSeconds);
      if (cookie) out.push(cookie);
    } else {
      for (const [name, raw] of Object.entries(cookies)) {
        const cookie = normalizeCookieEntry(raw, name, origin, nowSeconds);
        if (cookie) out.push(cookie);
      }
    }
  } else if (typeof cookies === "string") {
    for (const part of cookies.split(";")) {
      const token = part.trim();
      const eq = token.indexOf("=");
      if (eq <= 0) continue;
      const name = token.slice(0, eq).trim();
      const value = token.slice(eq + 1).trim();
      const cookie = normalizeCookieEntry(
        { name, value },
        undefined,
        origin,
        nowSeconds,
      );
      if (cookie) out.push(cookie);
    }
  }
  return dedupeCookies(out);
}

export interface SnapchatCookieJar {
  origin?: string;
  cookies: unknown;
}

/** Combine cookie jars from several origins; last one wins per name/domain/path. */
export function harvestSnapchatCookies(
  jars: readonly SnapchatCookieJar[],
  options: SnapchatCookieOptions = {},
): SnapchatCookie[] {
  const combined: SnapchatCookie[] = [];
  for (const jar of jars) {
    combined.push(
      ...normalizeSnapchatCookies(jar.cookies, jar.origin, options),
    );
  }
  return dedupeCookies(combined);
}

/** Whether a cookie name is an explicit Snapchat auth session cookie. */
export function isSnapchatAuthCookieName(name: string): boolean {
  const value = name.trim();
  return (SNAPCHAT_AUTH_COOKIE_NAMES as readonly string[]).includes(value);
}

/** Whether the cookie jar carries an explicit Snapchat auth session cookie. */
export function snapchatAuthCookiePresent(cookies: unknown): boolean {
  const list = normalizeSnapchatCookies(cookies);
  return list.some(
    (cookie) =>
      cookie.value.trim().length > 0 && isSnapchatAuthCookieName(cookie.name),
  );
}

/** Parsed payload from the injected Snapchat page probe. */
export interface SnapchatSessionProbe {
  url: string;
  signedInPage: boolean;
  hasAppShell: boolean;
}

/**
 * Injected page probe. It only reports the current Snapchat URL and a cheap
 * DOM presence signal; it never reads or posts cookies or page content.
 */
export function snapchatPageProbeScript(nonce?: string): string {
  const nonceField =
    typeof nonce === "string" && nonce
      ? `\n      nonce: ${JSON.stringify(nonce)},`
      : "";
  return `(function () {
  try {
    if (!window.ReactNativeWebView) return;
    var host = "";
    try { host = (location.hostname || "").toLowerCase(); } catch (e) {}
    if (host !== "snapchat.com" && !/\\.snapchat\\.com$/.test(host)) return;
    var path = "";
    try { path = location.pathname || ""; } catch (e) {}
    var domSignal = false;
    try {
      domSignal = !!document.querySelector(
        '[data-testid="chat-list"], [data-testid="conversation-list"], [aria-label*="Chat"], [class*="chat-list"], [class*="ChatList"], [data-testid="app-shell"]'
      );
    } catch (e) {}
    var href = "";
    try { href = location.href; } catch (e) {}
    if (!href) return;
    // A bare web.snapchat.com host is not proof of sign-in; wait for the
    // authenticated welcome landing or the real chat DOM shell.
    var signedInPage = /^\\/v2\\/welcome(?:\\/|$)/i.test(path) || domSignal;
    var last = window.__ppipacSnapchatPostedUrl + "|" + window.__ppipacSnapchatPostedState;
    var next = href + "|" + signedInPage;
    if (last === next) return;
    window.__ppipacSnapchatPostedUrl = href;
    window.__ppipacSnapchatPostedState = signedInPage;
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: "${SNAPCHAT_SESSION_PROBE_TYPE}",${nonceField}
      url: href,
      signedInPage: signedInPage,
      hasAppShell: domSignal
    }));
  } catch (e) {}
})();
true;`;
}

/** Baseline probe script (no nonce). */
export const SNAPCHAT_PAGE_PROBE_SCRIPT = snapchatPageProbeScript();

/** Parse and validate a message from the injected Snapchat probe. */
export function parseSnapchatProbe(
  raw: string,
  expectedNonce?: string,
): SnapchatSessionProbe | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.type !== SNAPCHAT_SESSION_PROBE_TYPE) return null;
  if (
    typeof expectedNonce === "string" &&
    expectedNonce.length > 0 &&
    parsed.nonce !== expectedNonce
  ) {
    return null;
  }
  const url =
    typeof parsed.url === "string" && parsed.url.length <= 2_048
      ? parsed.url
      : null;
  if (!url || !snapchatPageUrl(url)) return null;
  return {
    url,
    signedInPage: parsed.signedInPage === true,
    hasAppShell: parsed.hasAppShell === true,
  };
}

/** Wipes page storage when the sheet closes or finishes. */
export const SNAPCHAT_CLEAR_STORAGE_SCRIPT = `(function () {
  try { window.localStorage.clear(); } catch (e) {}
  try { window.sessionStorage.clear(); } catch (e) {}
})();
true;`;

/** Result of the readiness check combining cookies, URL and page probe. */
export interface SnapchatSignInReadiness {
  hasCookies: boolean;
  hasAuthCookie: boolean;
  signedInPage: boolean;
  ready: boolean;
}

/** Whether the cookie jar, page URL and probe agree that login finished. */
export function snapchatSignInReady(
  cookies: unknown,
  url: string,
  probe?: SnapchatSessionProbe | null,
): SnapchatSignInReadiness {
  const list = normalizeSnapchatCookies(cookies);
  const hasCookies = list.length > 0;
  const hasAuthCookie = list.some(
    (cookie) =>
      cookie.value.trim().length > 0 && isSnapchatAuthCookieName(cookie.name),
  );
  const probeSignedIn = Boolean(
    probe?.signedInPage && probe.url && snapchatPageUrl(probe.url),
  );
  const signedInPage = snapchatSignedInUrl(url) || probeSignedIn;
  return {
    hasCookies,
    hasAuthCookie,
    signedInPage,
    ready: signedInPage && hasAuthCookie,
  };
}

/** The session handed to the account creator after a successful capture. */
export interface SnapchatWebSession {
  cookies: SnapchatCookie[];
  userAgent: string;
  /** Page URL where the cookies were captured, when known. */
  loginUrl?: string | null;
}

/**
 * Build a validated session from harvested cookies and the WebView UA.
 * Expired cookies are dropped even if a caller passes already-normalized data.
 */
export function buildSnapchatWebSession(
  cookies: readonly SnapchatCookie[],
  userAgent: string,
  loginUrl?: string | null,
  nowSeconds = Date.now() / 1_000,
): SnapchatWebSession | null {
  const normalized = dedupeCookies(
    cookies.filter(
      (cookie): cookie is SnapchatCookie =>
        isRecord(cookie) &&
        typeof cookie.name === "string" &&
        cookie.name.trim().length > 0 &&
        typeof cookie.value === "string" &&
        cookie.value.length <= 4_096 &&
        !(
          typeof cookie.expirationDate === "number" &&
          Number.isFinite(cookie.expirationDate) &&
          cookie.expirationDate <= nowSeconds
        ),
    ),
  );
  if (normalized.length === 0) return null;
  const ua = userAgent.trim();
  if (!ua || ua.length > 512 || /[\r\n\u0000]/.test(ua)) return null;
  return {
    cookies: normalized,
    userAgent: ua,
    ...(loginUrl ? { loginUrl } : {}),
  };
}

/** Result the accounts screen returns so a rejected session stays in the sheet. */
export interface SnapchatConnectOutcome {
  ok: boolean;
  error?: string | null;
}

/**
 * Whether cancelling the Snapchat browser should delete a brand-new pending
 * account. It is only safe before any verify request, or after the server
 * explicitly rejected the cookies; a timeout/network failure after verify
 * started may have completed login server-side and must keep the row.
 */
export function shouldDeletePendingSnapchatAccount(state: {
  reconnecting: boolean;
  verifyAttempted: boolean;
  clearRejection: boolean;
}): boolean {
  if (state.reconnecting) return false;
  if (!state.verifyAttempted) return true;
  return state.clearRejection;
}

/** Body for `POST /accounts/{id}/login/verify` from a captured session. */
export function snapchatVerifyRequest(session: SnapchatWebSession): {
  cookies: SnapchatCookie[];
  user_agent: string;
} {
  return {
    cookies: session.cookies,
    user_agent: session.userAgent,
  };
}

/** Login handshake values from `/login/start`, validated and with defaults. */
export interface SnapchatLoginConfig {
  loginUrl: string;
  userAgent: string;
  cookieDomains: string[];
}

export const SNAPCHAT_DEFAULT_LOGIN_CONFIG: SnapchatLoginConfig = {
  loginUrl: SNAPCHAT_LOGIN_URL,
  userAgent: SNAPCHAT_DESKTOP_USER_AGENT,
  cookieDomains: [...SNAPCHAT_COOKIE_DOMAINS],
};

/** Read `login_url`/`user_agent`/`cookie_domains` from a login start result. */
export function snapchatLoginConfig(result: {
  login_url?: string | null;
  user_agent?: string | null;
  cookie_domains?: readonly string[] | null;
} | null | undefined): SnapchatLoginConfig {
  const rawUrl =
    typeof result?.login_url === "string" ? cleanUrl(result.login_url) : null;
  const parsedUrl = rawUrl ? parseHttpsUrl(rawUrl) : null;
  const loginUrl =
    rawUrl &&
    rawUrl.length <= 2_048 &&
    parsedUrl &&
    isSnapchatHost(parsedUrl.host) &&
    snapchatAuthPath(parsedUrl.path)
      ? rawUrl
      : SNAPCHAT_LOGIN_URL;
  const rawUa =
    typeof result?.user_agent === "string" ? result.user_agent.trim() : "";
  const userAgent =
    rawUa && rawUa.length <= 512 && !/[\r\n\u0000]/.test(rawUa)
      ? rawUa
      : SNAPCHAT_DESKTOP_USER_AGENT;
  const domains: string[] = [];
  if (Array.isArray(result?.cookie_domains)) {
    for (const entry of result.cookie_domains) {
      if (typeof entry !== "string") continue;
      const domain = entry.trim().toLowerCase();
      if (!domain || !/^\.?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) continue;
      if (!isSnapchatDomain(domain)) continue;
      if (!domains.includes(domain)) domains.push(domain);
    }
  }
  return {
    loginUrl,
    userAgent,
    cookieDomains:
      domains.length > 0 ? domains : [...SNAPCHAT_COOKIE_DOMAINS],
  };
}

function errorText(error: unknown): string {
  let record: {
    code?: unknown;
    message?: unknown;
    detail?: unknown;
    error?: unknown;
  } = {};
  if (typeof error === "string") record = { message: error };
  else if (isRecord(error)) record = error as typeof record;
  else return "";
  return [record.code, record.message, record.detail, record.error]
    .filter((part): part is string => typeof part === "string")
    .join(" ")
    .toLowerCase();
}

/** Map server/bridge error text to honest localized Snapchat copy. */
export function snapchatSessionError(error: unknown): string | null {
  const text = errorText(error);
  if (!text.trim()) return null;
  if (
    /browser_unavailable|could not be opened for verification|browser missing|failed to launch|chromium/i.test(
      text,
    )
  ) {
    return translateCurrent("snapchat.verifyUnavailable");
  }
  if (
    /cookies? (?:are|is) required|no usable snapchat cookies|missing cookies|cookies missing|cookies are missing|storage_state contains no usable/i.test(
      text,
    )
  ) {
    return translateCurrent("snapchat.missingCookie");
  }
  if (
    /login_rejected|did not accept these cookies|invalid cookie|session rejected|rejected the session|authentication failed|unauthorized|login_required|expired or signed out|cookies? (?:have )?expired|signed out/i.test(
      text,
    )
  ) {
    return translateCurrent("snapchat.sessionRejected");
  }
  if (/not signed in|sign in again/.test(text)) {
    return translateCurrent("snapchat.notSignedIn");
  }
  return null;
}

/** Map a bridge login result code to localized copy. */
export function snapchatLoginCodeMessage(code: unknown): string | null {
  if (typeof code !== "string") return null;
  switch (code.trim().toLowerCase()) {
    case "login_rejected":
      return translateCurrent("snapchat.sessionRejected");
    case "browser_unavailable":
      return translateCurrent("snapchat.verifyUnavailable");
    default:
      return null;
  }
}

/** Friendly copy when a freshly created Snapchat account came back in error. */
export function snapchatAccountFailure(account: {
  status?: string | null;
  last_error?: string | null;
}): string | null {
  const raw = (account.last_error ?? "").trim();
  const mapped = snapchatSessionError(raw ? { message: raw } : null);
  if (mapped) return mapped;
  if (account.status !== "error") return null;
  if (raw) return raw;
  return translateCurrent("snapchat.sessionRejected");
}

function scrubSnapchatText(value: string, max: number): string {
  return value
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi, "Cookie: [redacted]")
    .replace(
      /\bAuthorization\s*:\s*Bearer\s+\S+/gi,
      "Authorization: Bearer [redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /\b(?:__Host-[A-Za-z0-9_-]+|sc-a-[A-Za-z0-9_-]+|sc-[A-Za-z0-9_-]+)=([^\s&;]+)/gi,
      (match) => `${match.slice(0, match.indexOf("=") + 1)}[redacted]`,
    )
    .replace(
      /\b(?:cookies|user_agent|session|token|secret|password)=([^\s&;]+)/gi,
      (match) => `${match.slice(0, match.indexOf("=") + 1)}[redacted]`,
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Redact Snapchat cookies/URLs/headers before any text can reach a log. */
export function redactSnapchatSecrets(value: string, max = 180): string {
  return scrubSnapchatText(value, max);
}

/** A single log-safe line for a handled sign-in error. */
export function snapchatIssueLine(stage: string, error: unknown): string {
  let name = "Error";
  let message = "";
  if (error instanceof Error) {
    name = error.name || "Error";
    message = error.message || "";
  } else if (typeof error === "string") {
    message = error;
  } else if (isRecord(error)) {
    const record = error as { name?: unknown; message?: unknown };
    if (typeof record.name === "string" && record.name) name = record.name;
    if (typeof record.message === "string") message = record.message;
  }
  const safeName = scrubSnapchatText(name, 80) || "Error";
  const cleaned = scrubSnapchatText(message, 180);
  return `ppipac snapchat-login ${stage}: ${safeName}${cleaned ? `: ${cleaned}` : ""}`;
}

/** Dependencies for clearing the Snapchat login WebView; injectable for tests. */
export interface SnapchatBrowserClearDeps {
  cookieManager: {
    clearAll: (useWebKit?: boolean) => Promise<boolean>;
    flush?: () => Promise<void>;
  } | null;
  injectScript?: (script: string) => void;
  clearCache?: (includeDiskFiles: boolean) => void;
  clearHistory?: () => void;
  clearFormData?: () => void;
}

/** Clear everything the Snapchat sign-in WebView could have kept. */
export async function clearSnapchatBrowserData(
  deps: SnapchatBrowserClearDeps,
): Promise<void> {
  for (const step of [
    () => deps.injectScript?.(SNAPCHAT_CLEAR_STORAGE_SCRIPT),
    () => deps.clearHistory?.(),
    () => deps.clearFormData?.(),
    () => deps.clearCache?.(true),
  ]) {
    try {
      step();
    } catch {
      // Best effort; continue clearing the remaining stores.
    }
  }
  if (!deps.cookieManager) return;
  try {
    await deps.cookieManager.clearAll(true);
  } catch {
    // A cookie store that cannot be cleared must not crash the sheet.
  }
  try {
    await deps.cookieManager.flush?.();
  } catch {
    // Flushing is best effort; the in-memory jar was still cleared.
  }
}

/** State machine for the Snapchat WebView renderer lifecycle. */
export interface SnapchatLoginRecovery {
  generation: number;
  stopped: boolean;
  reloading: boolean;
}

export const SNAPCHAT_LOGIN_RECOVERY_INITIAL: SnapchatLoginRecovery = {
  generation: 0,
  stopped: false,
  reloading: false,
};

function snapchatRecoveryCleared(
  state: SnapchatLoginRecovery,
): SnapchatLoginRecovery {
  return { ...state, stopped: false, reloading: false };
}

export function snapchatRecoveryReset(
  state: SnapchatLoginRecovery,
): SnapchatLoginRecovery {
  return snapchatRecoveryCleared(state);
}

export function snapchatRecoveryReloadStarted(
  state: SnapchatLoginRecovery,
): SnapchatLoginRecovery {
  return {
    ...snapchatRecoveryCleared(state),
    generation: state.generation + 1,
    reloading: true,
  };
}

export function snapchatRecoveryLoadStarted(
  state: SnapchatLoginRecovery,
): SnapchatLoginRecovery {
  return snapchatRecoveryCleared(state);
}

export function snapchatRecoveryProcessGone(
  state: SnapchatLoginRecovery,
  event: { visible: boolean; generation: number },
): SnapchatLoginRecovery {
  if (!event.visible) return state;
  if (event.generation !== state.generation) return state;
  if (state.reloading || state.stopped) return state;
  return { ...state, stopped: true };
}
