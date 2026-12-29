/**
 * Pure decisions for the in-app Discord sign-in.
 *
 * Discord's own login page runs in a WebView so email/password, hCaptcha and
 * any verification happen in the real page on the person's own connection and
 * user agent. After sign-in the injected probe reads the session token from
 * the web client's storage and the account creator stores it as a user token.
 * Everything that can be decided without a device lives here: the navigation
 * allow-list (including hCaptcha's own frames), signed-in URL detection,
 * token/storage parsing, credentials building and safe error copy.
 *
 * Token values are secrets: they are copied into one request and must never
 * appear in a message or a log.
 */

import { translate, translateCurrent } from "./i18n/locales";

/** The page the sheet opens. */
export const DISCORD_LOGIN_URL = "https://discord.com/login";

/** Alias with a descriptive name, kept for callers/tests. */
export const DISCORD_DEFAULT_LOGIN_URL = DISCORD_LOGIN_URL;

/** The signed-in web app entry; Discord redirects it to login when needed. */
export const DISCORD_APP_URL = "https://discord.com/app";

/** Message type the injected Discord page probe sends through `ReactNativeWebView`. */
export const DISCORD_SESSION_PROBE_TYPE = "discord-token";

/** Alias for callers that refer to it as the page probe type. */
export const DISCORD_PAGE_PROBE_TYPE = DISCORD_SESSION_PROBE_TYPE;

/** How often the sheet asks the page whether the token is available. */
export const DISCORD_CAPTURE_POLL_MS = 500;

/** After this long without a captured session, the sheet offers the fallback. */
export const DISCORD_CAPTURE_TIMEOUT_MS = 180_000;

/** Copy constants (English baseline, matching the locale keys). */
export const DISCORD_NOT_SIGNED_IN = translate("en", "discord.notSignedIn");
export const DISCORD_SESSION_REJECTED = translate("en", "discord.sessionRejected");
export const DISCORD_MISSING_TOKEN = translate("en", "discord.missingToken");
export const DISCORD_BROWSER_STOPPED_HINT = translate(
  "en",
  "discord.browserStoppedHint",
);
export const DISCORD_FINISH_SIGN_IN_HINT = translate(
  "en",
  "discord.finishSignInHint",
);

/**
 * Hosts the Discord browser may visit inside the app, subdomains included.
 * Discord's web client, assets, media and invite shortener all live under
 * these domains.
 */
export const DISCORD_ALLOWED_HOSTS = [
  "discord.com",
  "discordapp.com",
  "discordapp.net",
  "discord.gg",
  "discord.media",
  "discordcdn.com",
] as const;

/**
 * hCaptcha hosts. Discord's login challenge renders in an iframe and loads
 * scripts/images from hCaptcha's asset hosts; these must stay inside the
 * WebView or the captcha cannot be solved. challenges.cloudflare.com is kept
 * for Cloudflare-backed verification frames.
 */
export const DISCORD_CAPTCHA_HOSTS = [
  "hcaptcha.com",
  "hcaptcha.co",
  "challenges.cloudflare.com",
] as const;

/**
 * Identity providers Discord's login may hand off to. They are allowed only
 * inside the sign-in WebView so a Google sign-in can finish; every other
 * external site opens in the system browser instead.
 */
export const DISCORD_AUTH_HOSTS = ["google.com", "gstatic.com"] as const;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * Discord user tokens are three base64url segments (user id, timestamp and
 * HMAC, roughly 24/6/27+ chars); multi-factor tokens carry an `mfa.` prefix.
 * The bounds accept every real token shape while rejecting short/garbage
 * strings that could match a random dotted blob.
 */
const DISCORD_TOKEN_RE =
  /^(?:mfa\.)?[A-Za-z0-9_-]{16,200}\.[A-Za-z0-9_-]{6,100}\.[A-Za-z0-9_-]{20,300}$/;
const DISCORD_TOKEN_ANY_RE =
  /(?:mfa\.)?[A-Za-z0-9_-]{16,200}\.[A-Za-z0-9_-]{6,100}\.[A-Za-z0-9_-]{20,300}/;

const DISCORD_TOKEN_MAX_LENGTH = 512;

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

function isDiscordHost(host: string): boolean {
  return hostMatches(host, DISCORD_ALLOWED_HOSTS);
}

function isCaptchaHost(host: string): boolean {
  return hostMatches(host, DISCORD_CAPTCHA_HOSTS);
}

function isAuthHost(host: string): boolean {
  return hostMatches(host, DISCORD_AUTH_HOSTS);
}

function isAllowedHost(host: string): boolean {
  return isDiscordHost(host) || isCaptchaHost(host) || isAuthHost(host);
}

/** Whether an https URL is on a Discord, hCaptcha or supported identity host. */
export function discordHostAllowed(rawUrl: string): boolean {
  const url = cleanUrl(rawUrl);
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower === "about:blank" || lower === "about:srcdoc") return true;
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.scheme !== "https") return false;
  return isAllowedHost(parsed.host);
}

/** Whether a URL is on a Discord-owned host (including its CDN/discord.gg). */
export function discordIsDiscordHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isDiscordHost(parsed.host);
}

/** Whether a URL is on one of hCaptcha's hosts (main frame or iframe). */
export function discordIsCaptchaHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isCaptchaHost(parsed.host);
}

/** Whether a URL is on one of the supported identity providers. */
export function discordIsAuthHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isAuthHost(parsed.host);
}

export type DiscordNavigationDecision =
  | { kind: "allow" }
  | { kind: "external"; url: string }
  | { kind: "block" };

export interface DiscordNavigationOptions {
  /**
   * Whether this request is the top-level page. Subframes (hCaptcha's
   * challenge iframe) may only stay on allowed hosts; an external subframe is
   * blocked instead of opening the system browser.
   */
  isTopFrame?: boolean;
}

/**
 * What the WebView should do with a navigation:
 * - `allow`: load inside ppipac (https Discord/hCaptcha/identity host, or the
 *   WebView's blank document);
 * - `external`: open in the system browser (other http/https sites, mailto,
 *   tel) for top-level navigation;
 * - `block`: refuse dangerous or app-claiming schemes such as `javascript:`,
 *   `file:`, `data:`, `intent:`, `blob:` and `discord://`, and any external
 *   subframe.
 */
export function classifyDiscordNavigation(
  rawUrl: string,
  options: DiscordNavigationOptions = {},
): DiscordNavigationDecision {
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
    if (parsed.scheme === "https" && isAllowedHost(parsed.host)) {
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
export function discordExternalUrl(rawUrl: string): string | null {
  const decision = classifyDiscordNavigation(rawUrl);
  return decision.kind === "external" ? decision.url : null;
}

/**
 * Origin patterns for the WebView. `*` is deliberate, like the TikTok and
 * Slack browsers: react-native-webview hands URLs that miss originWhitelist to
 * native Linking (Android intents) before onShouldStartLoadWithRequest runs.
 * Accepting every scheme here routes it through classifyDiscordNavigation
 * first.
 */
export function discordOriginWhitelist(): string[] {
  return ["*"];
}

/** Whether a URL is a Discord app page where the token probe can run. */
export function discordPageUrl(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return (
    parsed !== null &&
    hostMatches(parsed.host, ["discord.com", "discordapp.com"])
  );
}

/** Paths that mean the browser is still in an auth flow, not signed in. */
export function discordAuthPath(path: string): boolean {
  const clean = (path || "/").split(/[?#]/)[0] || "/";
  return /^\/(?:login|logout|register|signup|verify|verification|forgot|reset|password|mfa|two-factor|2fa|oauth|authorize|authorize-ip|callback|sso|saml|invite|new|developers|nitro|shop|login-redirect|login-handoff)(?:\/|$)/i.test(
    clean,
  );
}

/**
 * Whether a URL is a signed-in Discord page: the app (`/app` or
 * `/channels/...`) on discord.com/discordapp.com, not an auth page and not a
 * captcha/identity host.
 */
export function discordSignedInUrl(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return false;
  if (!hostMatches(parsed.host, ["discord.com", "discordapp.com"])) {
    return false;
  }
  if (discordAuthPath(parsed.path)) return false;
  const appRest = parsed.path.replace(/^\/app(?=\/|$)/i, "") || "/";
  if (discordAuthPath(appRest)) return false;
  return /^\/(?:app|channels)(?:\/|$)/i.test(parsed.path);
}

/** Trim and validate a Discord user token shape. */
export function normalizeDiscordToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  if (
    token.length < 16 ||
    token.length > DISCORD_TOKEN_MAX_LENGTH ||
    !DISCORD_TOKEN_RE.test(token)
  ) {
    return null;
  }
  return token;
}

/** Whether a string looks like a Discord user token. */
export function isDiscordToken(raw: unknown): boolean {
  return normalizeDiscordToken(raw) !== null;
}

/** Whether a string contains a token anywhere in the text. */
export function containsDiscordToken(raw: string): boolean {
  return typeof raw === "string" && DISCORD_TOKEN_ANY_RE.test(raw);
}

/**
 * Parse a localStorage/sessionStorage value that should hold a Discord token:
 * raw, a JSON-quoted string, double-encoded JSON quotes, or a larger blob
 * carrying a token. Returns the validated token or null.
 */
export function parseDiscordStoredToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value || value.length > 65_536) return null;
  for (let depth = 0; depth < 3; depth += 1) {
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(value);
        if (typeof parsed === "string") {
          value = parsed.trim();
          continue;
        }
      } catch {
        // Not valid JSON quoting; fall through to raw/regex handling.
      }
    }
    break;
  }
  const direct = normalizeDiscordToken(value);
  if (direct) return direct;
  const match = DISCORD_TOKEN_ANY_RE.exec(value);
  if (!match) return null;
  return normalizeDiscordToken(match[0]);
}

/** Find a token in arbitrary text (storage blob, JSON value, etc.). */
export function findDiscordTokenInText(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  const match = DISCORD_TOKEN_ANY_RE.exec(raw);
  if (!match) return null;
  return normalizeDiscordToken(match[0]);
}

const STORAGE_PRIORITY_KEYS = ["token", "tokens", "auth"] as const;

/**
 * Choose a token from storage entries. Known Discord keys (`token`, `tokens`,
 * `auth`) are checked first, then every other entry, so an unrelated blob
 * cannot shadow the real token.
 */
export function extractDiscordTokenFromStorage(
  entries: Record<string, string | null | undefined>,
): string | null {
  for (const key of STORAGE_PRIORITY_KEYS) {
    const value = entries[key];
    if (typeof value === "string") {
      const token = parseDiscordStoredToken(value);
      if (token) return token;
    }
  }
  for (const [key, value] of Object.entries(entries)) {
    if ((STORAGE_PRIORITY_KEYS as readonly string[]).includes(key)) continue;
    if (typeof value !== "string") continue;
    const token = parseDiscordStoredToken(value);
    if (token) return token;
  }
  return null;
}

/**
 * Best-effort user id from a user token's first base64url segment (Discord
 * encodes the numeric snowflake id there). Used only to spot an already
 * connected account; returns null for unusual tokens.
 */
export function discordUserIdFromToken(raw: unknown): string | null {
  const token = normalizeDiscordToken(raw);
  if (!token) return null;
  const body = token.startsWith("mfa.") ? token.slice(4) : token;
  const first = body.split(".")[0] ?? "";
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const ch of first) {
    const index = alphabet.indexOf(ch);
    if (index < 0) return null;
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return /^\d{15,25}$/.test(out) ? out : null;
}

/**
 * Injected page probe. It only reads localStorage/sessionStorage for a
 * Discord token and posts it through `ReactNativeWebView` once per token/page
 * URL. It only runs on Discord's own app hosts, skips huge storage values and
 * never posts cookies, passwords or page content. An optional per-session
 * `nonce` is echoed in the message so another frame cannot spoof the probe.
 */
export function discordPageProbeScript(nonce?: string): string {
  const nonceField =
    typeof nonce === "string" && nonce
      ? `\n      nonce: ${JSON.stringify(nonce)},`
      : "";
  return `(function () {
  try {
    if (!window.ReactNativeWebView) return;
    var host = "";
    try { host = (location.hostname || "").toLowerCase(); } catch (e) {}
    if (host !== "discord.com" && !/\.discord\.com$/.test(host) && host !== "discordapp.com" && !/\.discordapp\.com$/.test(host)) return;
    var TOKEN_RE = ${JSON.stringify(DISCORD_TOKEN_RE.source)};
    var ANY_RE = ${JSON.stringify(DISCORD_TOKEN_ANY_RE.source)};
    var tokenRe = new RegExp(TOKEN_RE);
    var anyRe = new RegExp(ANY_RE);
    var MAX_VALUE = 65536;
    var clean = function (raw) {
      if (typeof raw !== "string") return "";
      if (raw.length > MAX_VALUE) return "";
      var value = raw.trim();
      if (!value) return "";
      for (var d = 0; d < 3; d++) {
        if (value.length >= 2 && value.charAt(0) === '"' && value.charAt(value.length - 1) === '"') {
          try {
            var parsed = JSON.parse(value);
            if (typeof parsed === "string") {
              value = parsed.trim();
              continue;
            }
          } catch (e) {}
        }
        break;
      }
      if (value.length <= 512 && tokenRe.test(value)) return value;
      var match = anyRe.exec(value);
      if (!match) return "";
      return match[0].length <= 512 && tokenRe.test(match[0]) ? match[0] : "";
    };
    var token = "";
    var scan = function (storage) {
      if (token || !storage) return;
      try {
        var keys = ["token", "tokens", "auth"];
        for (var p = 0; p < keys.length; p++) {
          var preferred = storage.getItem(keys[p]);
          if (preferred) {
            token = clean(preferred);
            if (token) return;
          }
        }
        for (var i = 0; i < storage.length; i++) {
          var key = storage.key(i);
          if (!key) continue;
          var value = storage.getItem(key);
          if (!value || value.length > MAX_VALUE) continue;
          token = clean(value);
          if (token) return;
        }
      } catch (e) {}
    };
    scan(window.localStorage);
    if (!token) scan(window.sessionStorage);
    if (!token) return;
    var href = "";
    try { href = location.href; } catch (e) {}
    var lastToken = window.__ppipacDiscordPostedToken;
    var lastUrl = window.__ppipacDiscordPostedUrl;
    if (lastToken === token && lastUrl === href) return;
    window.__ppipacDiscordPostedToken = token;
    window.__ppipacDiscordPostedUrl = href;
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: "${DISCORD_SESSION_PROBE_TYPE}",${nonceField}
      token: token,
      url: href
    }));
  } catch (e) {}
})();
true;`;
}

/** Baseline probe script (no nonce); the sheet passes its own per-open nonce. */
export const DISCORD_PAGE_PROBE_SCRIPT = discordPageProbeScript();

/**
 * Runs before content loads on the first document of each origin in a browser
 * mount (reloads get a fresh nonce): wipes any session storage left behind by
 * an app kill or an earlier Discord login so the sheet always starts signed
 * out, while leaving later navigations after login (same nonce/marker) alone.
 */
export function discordFreshSessionScript(nonce: string): string {
  return `(function () {
  try {
    var marker = ${JSON.stringify(`ppipac-discord-fresh:${nonce}`)};
    var key = "__ppipac_discord_fresh";
    var seen = "";
    try { seen = window.sessionStorage.getItem(key) || ""; } catch (e) {}
    if (seen !== marker) {
      try { window.localStorage.clear(); } catch (e) {}
      try { window.sessionStorage.clear(); } catch (e) {}
      try { window.sessionStorage.setItem(key, marker); } catch (e) {}
    }
  } catch (e) {}
})();
true;`;
}

/**
 * Wipes the WebView's own page storage (localStorage/sessionStorage) when the
 * sign-in sheet closes or finishes. Cookies are cleared separately through the
 * native cookie manager.
 */
export const DISCORD_CLEAR_STORAGE_SCRIPT = `(function () {
  try { window.localStorage.clear(); } catch (e) {}
  try { window.sessionStorage.clear(); } catch (e) {}
})();
true;`;

/** Parsed payload from the injected Discord page probe. */
export interface DiscordSessionProbe {
  token: string;
  /** Page URL reported by the probe (https Discord page only), if valid. */
  url: string | null;
}

/**
 * Parse and validate a message from the injected probe. Only the exact probe
 * type and a well-formed Discord token are accepted.
 */
export function parseDiscordSessionProbe(
  raw: string,
  expectedNonce?: string,
): DiscordSessionProbe | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (record.type !== DISCORD_SESSION_PROBE_TYPE) return null;
  if (
    typeof expectedNonce === "string" &&
    expectedNonce.length > 0 &&
    record.nonce !== expectedNonce
  ) {
    return null;
  }
  const token = normalizeDiscordToken(record.token);
  if (!token) return null;
  const url =
    typeof record.url === "string" &&
    record.url.length <= 2048 &&
    discordPageUrl(record.url)
      ? record.url
      : null;
  return { token, url };
}

/** Alias for callers treating the probe as a page message. */
export const parseDiscordProbeMessage = parseDiscordSessionProbe;

/** Result of the readiness check combining probe and page URL. */
export interface DiscordSignInReadiness {
  hasToken: boolean;
  signedInPage: boolean;
  ready: boolean;
}

/** Whether the probe carries a valid token and the page is signed in. */
export function discordSignInReady(
  probe: DiscordSessionProbe | null,
  url: string,
): DiscordSignInReadiness {
  const hasToken = probe !== null && isDiscordToken(probe.token);
  const signedInPage = discordSignedInUrl(url);
  return {
    hasToken,
    signedInPage,
    ready: hasToken && signedInPage,
  };
}

/** The session handed to the account creator after a successful capture. */
export interface DiscordWebSession {
  token: string;
  /** Page URL where the token was captured, when known. */
  url?: string | null;
}

/**
 * Build a validated session from a probe and page URL. Returns null when the
 * token is missing/malformed or the page is not signed in.
 */
export function buildDiscordWebSession(
  probe: DiscordSessionProbe | null,
  url?: string | null,
): DiscordWebSession | null {
  if (!probe || !isDiscordToken(probe.token)) return null;
  const currentUrl = url ?? probe.url ?? null;
  if (currentUrl !== null && !discordSignedInUrl(currentUrl)) return null;
  return {
    token: probe.token.trim(),
    url: currentUrl,
  };
}

/**
 * The `credentials` object `POST /accounts` expects for a browser sign-in.
 * The token lives only in this request body.
 */
export function discordAccountCredentials(
  tokenOrSession: string | DiscordWebSession,
): Record<string, string> {
  const raw =
    typeof tokenOrSession === "string"
      ? tokenOrSession
      : tokenOrSession.token;
  return {
    mode: "user",
    user_token: raw.trim(),
  };
}

/** Alias for callers using a shorter helper name. */
export const buildDiscordCredentials = discordAccountCredentials;

/** Whether an error text/object describes a missing Discord token. */
export function discordSessionError(error: unknown): string | null {
  let record: {
    code?: unknown;
    message?: unknown;
    detail?: unknown;
    error?: unknown;
  } = {};
  if (typeof error === "string") {
    record = { message: error };
  } else if (error && typeof error === "object") {
    record = error as typeof record;
  } else {
    return null;
  }
  const parts = [record.code, record.message, record.detail, record.error]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  const text = parts.toLowerCase();
  if (!text.trim()) return null;
  if (
    /verification_required|verification required|requires? verification|verify your (?:account|email|phone)|captcha_required/.test(
      text,
    )
  ) {
    return translateCurrent("discord.verificationRequired");
  }
  if (
    /(?:require(?:s)?|missing|needs?)[^.]*\buser_token\b|user_token[^.]*\b(?:require|missing)|incomplete credentials|credentials require|missing credentials/.test(
      text,
    )
  ) {
    return translateCurrent("discord.missingToken");
  }
  if (/not signed in|sign in again/.test(text)) {
    return translateCurrent("discord.notSignedIn");
  }
  if (
    /login_rejected|invalid credentials|rejected that username|invalid form body|\b50035\b|captcha_rejected|rejected that captcha/.test(
      text,
    )
  ) {
    return translateCurrent("discord.loginRejected");
  }
  if (
    /discord authentication failed|invalid token|token revoked|token expired|session rejected|rejected the session|discord[^.]*\b(?:401|unauthorized)\b/.test(
      text,
    )
  ) {
    return translateCurrent("discord.sessionRejected");
  }
  return null;
}

/**
 * Friendly copy when a freshly created Discord account came back in `error`
 * (failed bridge start/auth). Non-auth bridge failures keep their own line.
 */
export function discordAccountFailure(account: {
  status?: string | null;
  last_error?: string | null;
}): string | null {
  const raw = (account.last_error ?? "").trim();
  const mapped = discordSessionError(raw ? { message: raw } : null);
  if (mapped) return mapped;
  if (account.status !== "error") return null;
  if (raw) return redactDiscordSecrets(raw, 300) || raw;
  return translateCurrent("discord.sessionRejected");
}

/** Map a bridge login result code to honest localized copy. */
export function discordLoginCodeMessage(code: unknown): string | null {
  if (typeof code !== "string") return null;
  switch (code.trim().toLowerCase()) {
    case "verification_required":
      return translateCurrent("discord.verificationRequired");
    case "login_rejected":
      return translateCurrent("discord.loginRejected");
    case "captcha_rejected":
      return translateCurrent("captcha.rejected");
    default:
      return null;
  }
}

function scrubDiscordText(value: string, max: number): string {
  return value
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi, "Cookie: [redacted]")
    .replace(
      /\bAuthorization\s*:\s*Bearer\s+\S+/gi,
      "Authorization: Bearer [redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /(?:mfa\.)?[A-Za-z0-9_-]{16,200}\.[A-Za-z0-9_-]{6,100}\.[A-Za-z0-9_-]{20,300}/g,
      "[redacted-token]",
    )
    .replace(
      /\b(?:user_token|token|secret|session|password|authorization)=([^\s&;]+)/gi,
      (match) => `${match.slice(0, match.indexOf("=") + 1)}[redacted]`,
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Redact Discord tokens/URLs/headers before any text can reach a log. */
export function redactDiscordSecrets(value: string, max = 180): string {
  return scrubDiscordText(value, max);
}

/**
 * A single log-safe line for a handled sign-in error. Keeps the stage and
 * error name/message but drops URLs, headers and token shapes.
 */
export function discordIssueLine(stage: string, error: unknown): string {
  let name = "Error";
  let message = "";
  if (error instanceof Error) {
    name = error.name || "Error";
    message = error.message || "";
  } else if (typeof error === "string") {
    message = error;
  } else if (error && typeof error === "object") {
    const record = error as { name?: unknown; message?: unknown };
    if (typeof record.name === "string" && record.name) name = record.name;
    if (typeof record.message === "string") message = record.message;
  }
  const safeName = scrubDiscordText(name, 80) || "Error";
  const cleaned = scrubDiscordText(message, 180);
  return `ppipac discord-login ${stage}: ${safeName}${cleaned ? `: ${cleaned}` : ""}`;
}

/** Dependencies for clearing the Discord login WebView; injectable for tests. */
export interface DiscordBrowserClearDeps {
  cookieManager: {
    clearAll: (useWebKit?: boolean) => Promise<boolean>;
    flush?: () => Promise<void>;
  } | null;
  injectScript?: (script: string) => void;
  clearCache?: (includeDiskFiles: boolean) => void;
  clearHistory?: () => void;
  clearFormData?: () => void;
}

/** Clear everything the Discord sign-in WebView could have kept. */
export async function clearDiscordBrowserData(
  deps: DiscordBrowserClearDeps,
): Promise<void> {
  for (const step of [
    () => deps.injectScript?.(DISCORD_CLEAR_STORAGE_SCRIPT),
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

/** A cookie store that never answers must not keep the sign-in page away. */
export const DISCORD_CLEANUP_WAIT_MS = 3_000;

/**
 * Wait until the previous session's cleanup is done before the login page
 * loads. Clearing cookies is asynchronous: started together with a reload it
 * would also delete the cookies Discord has just set for the new sign-in, and
 * the verification that follows would no longer belong to it.
 */
export async function discordCleanupSettled(
  cleanup: Promise<void>,
  waitMs = DISCORD_CLEANUP_WAIT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    cleanup.catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    }),
  ]);
  clearTimeout(timer);
}

/** State machine for the Discord WebView renderer lifecycle. */
export interface DiscordLoginRecovery {
  generation: number;
  stopped: boolean;
  reloading: boolean;
}

export const DISCORD_LOGIN_RECOVERY_INITIAL: DiscordLoginRecovery = {
  generation: 0,
  stopped: false,
  reloading: false,
};

function discordRecoveryCleared(
  state: DiscordLoginRecovery,
): DiscordLoginRecovery {
  return { ...state, stopped: false, reloading: false };
}

export function discordRecoveryReset(
  state: DiscordLoginRecovery,
): DiscordLoginRecovery {
  return discordRecoveryCleared(state);
}

export function discordRecoveryReloadStarted(
  state: DiscordLoginRecovery,
): DiscordLoginRecovery {
  return {
    ...discordRecoveryCleared(state),
    generation: state.generation + 1,
    reloading: true,
  };
}

export function discordRecoveryLoadStarted(
  state: DiscordLoginRecovery,
): DiscordLoginRecovery {
  return discordRecoveryCleared(state);
}

export function discordRecoveryProcessGone(
  state: DiscordLoginRecovery,
  event: { visible: boolean; generation: number },
): DiscordLoginRecovery {
  if (!event.visible) return state;
  if (event.generation !== state.generation) return state;
  if (state.reloading || state.stopped) return state;
  return { ...state, stopped: true };
}
