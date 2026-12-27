/**
 * Pure decisions for the in-app Slack sign-in.
 *
 * Slack's own web page runs in a WebView; the injected probe finds the `xoxc-`
 * session token in the page, and the native cookie reader collects the `d`
 * cookie Slack set. Everything that can be decided without a device lives
 * here: workspace input, the navigation allow-list (including common SSO
 * identity providers), signed-in URL detection, probe parsing, cookie reading,
 * credentials building and safe error copy.
 *
 * Token and cookie values are secrets: they are copied into one request and
 * must never appear in a message or a log.
 */

import { translate, translateCurrent } from "./i18n/locales";

/** The default entry when no team URL is known. */
export const SLACK_LOGIN_URL = "https://slack.com/signin";

/** Alias with a descriptive name, kept for callers/tests. */
export const SLACK_DEFAULT_LOGIN_URL = SLACK_LOGIN_URL;

/** The signed-in app origin whose cookie jar is read for the `d` cookie. */
export const SLACK_APP_ORIGIN = "https://app.slack.com/";

/**
 * A realistic mobile Safari UA. Slack serves its full web client to mobile
 * browsers, and a WebView default UA sometimes gets an "open in app" wall.
 */
export const SLACK_MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

/** Message type the injected Slack page probe sends through `ReactNativeWebView`. */
export const SLACK_SESSION_PROBE_TYPE = "ppipac-slack-session";

/** Alias for callers that refer to it as the page probe type. */
export const SLACK_PAGE_PROBE_TYPE = SLACK_SESSION_PROBE_TYPE;

/** How often the sheet asks the page/cookie jar whether sign-in is ready. */
export const SLACK_CAPTURE_POLL_MS = 500;

/** After this long without a captured session, the sheet offers the fallback. */
export const SLACK_CAPTURE_TIMEOUT_MS = 180_000;

/** Copy constants (English baseline, matching the locale keys). */
export const SLACK_NOT_SIGNED_IN = translate("en", "slack.notSignedIn");
export const SLACK_SESSION_REJECTED = translate("en", "slack.sessionRejected");
export const SLACK_MISSING_TOKEN = translate("en", "slack.missingToken");
export const SLACK_MISSING_COOKIE = translate("en", "slack.missingCookie");
export const SLACK_BROWSER_STOPPED_HINT = translate(
  "en",
  "slack.browserStoppedHint",
);
export const SLACK_FINISH_SIGN_IN_HINT = translate(
  "en",
  "slack.finishSignInHint",
);

/**
 * Hosts the Slack browser may visit inside the app, subdomains included.
 * Slack's web client, assets, files and edge endpoints all live under these.
 */
export const SLACK_ALLOWED_HOSTS = [
  "slack.com",
  "slack-edge.com",
  "slack-imgs.com",
  "slack-files.com",
] as const;

/**
 * Standard SSO identity providers Slack redirects to. They are allowed only
 * inside the sign-in WebView so a Google/Microsoft/Okta/Apple login can finish;
 * every other external site opens in the system browser instead.
 */
export const SLACK_AUTH_HOSTS = [
  "google.com",
  "microsoftonline.com",
  "microsoft.com",
  "okta.com",
  "appleid.apple.com",
] as const;

/** Workspace subdomains that are Slack infrastructure, not a team name. */
const RESERVED_SLACK_SUBDOMAINS = new Set([
  "app",
  "www",
  "api",
  "files",
  "hooks",
  "status",
  "download",
  "downloads",
  "edge",
  "slack",
  "my",
  "auth",
  "login",
  "accounts",
  "get",
  "store",
  "careers",
  "blog",
  "help",
  "community",
  "events",
  "partners",
  "premium",
  "pricing",
  "sales",
  "security",
  "trust",
  "support",
  "brand",
  "brandfolder",
  "a",
  "b",
  "cdn",
]);

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const SLACK_TOKEN_RE = /^xoxc-[0-9A-Za-z-]+$/;
const SLACK_TOKEN_ANY_RE = /xoxc-[0-9A-Za-z-]+/;
const SLACK_IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const WORKSPACE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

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
  const match = /^(https?):\/\/([^/?#:@\\]+)(?:[/?#]|$)/i.exec(url);
  if (!match) return null;
  const scheme = (match[1] ?? "").toLowerCase();
  if (scheme !== "http" && scheme !== "https") return null;
  const host = normalizeHost(match[2] ?? "");
  if (!host) return null;
  const rest = url.slice(match[0].length - (match[0].endsWith("/") || match[0].endsWith("?") || match[0].endsWith("#") ? 1 : 0));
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

function hostMatches(
  host: string,
  domains: readonly string[],
): boolean {
  return domains.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

function isSlackHost(host: string): boolean {
  return hostMatches(host, SLACK_ALLOWED_HOSTS);
}

function isSlackAuthHost(host: string): boolean {
  return hostMatches(host, SLACK_AUTH_HOSTS);
}

function workspaceSubdomain(host: string): string | null {
  if (!host.endsWith(".slack.com")) return null;
  const sub = host.slice(0, -".slack.com".length);
  if (!WORKSPACE_SLUG_RE.test(sub)) return null;
  if (RESERVED_SLACK_SUBDOMAINS.has(sub)) return null;
  return sub;
}

/** Whether an https URL is on a Slack host or a supported SSO provider. */
export function slackHostAllowed(rawUrl: string): boolean {
  const url = cleanUrl(rawUrl);
  if (!url) return false;
  if (url === "about:blank" || url === "about:srcdoc") return true;
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.scheme !== "https") return false;
  return isSlackHost(parsed.host) || isSlackAuthHost(parsed.host);
}

/** Whether a host is a Slack-owned host (not an SSO provider). */
export function slackIsSlackHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isSlackHost(parsed.host);
}

/** Whether a URL is on one of the supported SSO identity providers. */
export function slackIsAuthHost(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  return parsed !== null && isSlackAuthHost(parsed.host);
}

export type SlackNavigationDecision =
  | { kind: "allow" }
  | { kind: "external"; url: string }
  | { kind: "block" };

/**
 * What the WebView should do with a top-level navigation:
 * - `allow`: load inside ppipac (https Slack host, supported SSO provider, or
 *   the WebView's blank document);
 * - `external`: open in the system browser (other http/https sites, mailto,
 *   tel);
 * - `block`: refuse dangerous or app-claiming schemes such as `javascript:`,
 *   `file:`, `data:`, `intent:`, `blob:` and `slack://`.
 */
export function classifySlackNavigation(
  rawUrl: string,
): SlackNavigationDecision {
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
    if (
      parsed.scheme === "https" &&
      (isSlackHost(parsed.host) || isSlackAuthHost(parsed.host))
    ) {
      return { kind: "allow" };
    }
    return { kind: "external", url };
  }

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
export function slackExternalUrl(rawUrl: string): string | null {
  const decision = classifySlackNavigation(rawUrl);
  return decision.kind === "external" ? decision.url : null;
}

/**
 * Origin patterns for the WebView. `*` is deliberate, like TikTok's browser:
 * react-native-webview hands URLs that miss originWhitelist to native Linking
 * (Android intents) before onShouldStartLoadWithRequest runs. Accepting every
 * scheme here routes it through classifySlackNavigation first.
 */
export function slackOriginWhitelist(): string[] {
  return ["*"];
}

/** Result of normalizing what the person typed as a workspace. */
export type SlackWorkspaceResult =
  | {
      ok: true;
      /** The URL the WebView opens. */
      url: string;
      /** A workspace slug or team id, when known. */
      workspace: string | null;
      /** Slack team id from an `app.slack.com/client/<team>` URL, if any. */
      teamId: string | null;
    }
  | { ok: false; reason: "invalid_workspace" };

function invalidWorkspace(): SlackWorkspaceResult {
  return { ok: false, reason: "invalid_workspace" };
}

/**
 * Normalize a workspace name or URL:
 * - `your-team` or `your-team.slack.com` -> `https://your-team.slack.com/`
 * - `https://<team>.slack.com[/...]` -> `https://<team>.slack.com/`
 * - `https://app.slack.com/client/<team>[/...]` -> keeps the app URL, team id
 * - empty input or `https://slack.com/signin` -> Slack's sign-in entry
 * - anything else (including lookalike hosts) is rejected.
 */
export function normalizeSlackWorkspace(raw: string): SlackWorkspaceResult {
  const input = (raw ?? "").trim();
  if (!input) {
    return {
      ok: true,
      url: SLACK_LOGIN_URL,
      workspace: null,
      teamId: null,
    };
  }
  if (CONTROL_CHARS.test(input) || /\s/.test(input)) return invalidWorkspace();

  let candidate: string;
  if (/^https?:\/\//i.test(input)) {
    if (!/^https:\/\//i.test(input)) return invalidWorkspace();
    candidate = input;
  } else if (input.includes("://")) {
    return invalidWorkspace();
  } else if (/^[a-z0-9-]+$/i.test(input)) {
    const slug = input.toLowerCase();
    if (
      !WORKSPACE_SLUG_RE.test(slug) ||
      RESERVED_SLACK_SUBDOMAINS.has(slug)
    ) {
      return invalidWorkspace();
    }
    return {
      ok: true,
      url: `https://${slug}.slack.com/`,
      workspace: slug,
      teamId: null,
    };
  } else {
    candidate = `https://${input}`;
  }

  const parsed = parseHttpsUrl(candidate);
  if (!parsed) return invalidWorkspace();
  const { host, path } = parsed;

  if (host === "slack.com") {
    // Only Slack's own sign-in entry is a workspace input; anything else on
    // the marketing host is not a team URL.
    if (path === "/" || /^\/signin(?:\/|$)/i.test(path)) {
      return {
        ok: true,
        url: SLACK_LOGIN_URL,
        workspace: null,
        teamId: null,
      };
    }
    return invalidWorkspace();
  }

  if (host === "app.slack.com") {
    const match = /^\/client\/([A-Za-z0-9_-]{1,64})(?:\/|$)/i.exec(path);
    if (!match?.[1]) return invalidWorkspace();
    const team = match[1];
    return {
      ok: true,
      url: `https://app.slack.com/client/${team}`,
      workspace: team,
      teamId: team,
    };
  }

  const sub = workspaceSubdomain(host);
  if (!sub || !isSlackHost(host)) return invalidWorkspace();
  return {
    ok: true,
    url: `https://${sub}.slack.com/`,
    workspace: sub,
    teamId: null,
  };
}

/** Paths that mean the browser is still in an auth flow, not signed in. */
export function slackAuthPath(path: string): boolean {
  const clean = (path || "/").split(/[?#]/)[0] || "/";
  return /^\/(?:signin|sign-in|signout|sign-out|login|logout|signup|sign-up|join|get-started|getstarted|confirm|forgot|reset|sso|saml|openid|oauth|workspace-signin|worksignin|workspaces|password|2fa|verify|checkin|auth|magic)(?:\/|$)/i.test(
    clean,
  );
}

/**
 * Whether a URL is a signed-in Slack page: `app.slack.com` or a team host
 * `<team>.slack.com`, not an auth path and not an SSO provider.
 */
export function slackSignedInUrl(rawUrl: string): boolean {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return false;
  if (isSlackAuthHost(parsed.host)) return false;
  if (slackAuthPath(parsed.path)) return false;
  if (parsed.host === "app.slack.com") return true;
  return workspaceSubdomain(parsed.host) !== null;
}

/** Extract the workspace slug or team id from a Slack URL, when present. */
export function slackWorkspaceFromUrl(rawUrl: string): string | null {
  const parsed = parseHttpsUrl(rawUrl);
  if (!parsed) return null;
  if (isSlackAuthHost(parsed.host)) return null;
  if (parsed.host === "app.slack.com") {
    const match = /^\/client\/([A-Za-z0-9_-]{1,64})(?:\/|$)/i.exec(
      parsed.path,
    );
    return match?.[1] ?? null;
  }
  return workspaceSubdomain(parsed.host);
}

/** Same as {@link slackWorkspaceFromUrl}, named for team-id callers. */
export function slackTeamIdFromUrl(rawUrl: string): string | null {
  return slackWorkspaceFromUrl(rawUrl);
}

/**
 * Cookie origins to read for the `d` cookie. The logged-in web client lives
 * on app.slack.com and the team host; the cookie is usually on `.slack.com`,
 * so reading both (and slack.com itself) is robust across platforms.
 */
export function slackCookieOrigins(
  currentUrl?: string | null,
  probe?: Pick<SlackSessionProbe, "workspace" | "teamId"> | null,
): string[] {
  const origins: string[] = [SLACK_APP_ORIGIN, "https://slack.com/"];
  const addHost = (host: string) => {
    const origin = `https://${host}/`;
    if (!origins.includes(origin)) origins.push(origin);
  };
  if (currentUrl) {
    const parsed = parseHttpsUrl(currentUrl);
    if (
      parsed &&
      (isSlackHost(parsed.host) || workspaceSubdomain(parsed.host))
    ) {
      addHost(parsed.host);
    }
  }
  const rawWorkspace = probe?.workspace?.trim();
  // `workspace` is often a Slack team id (T123ABC), not a subdomain slug;
  // reading `t123abc.slack.com` just adds a pointless native cookie read.
  if (
    rawWorkspace &&
    !/^[TGE][0-9A-Z]{5,}$/.test(rawWorkspace) &&
    WORKSPACE_SLUG_RE.test(rawWorkspace.toLowerCase())
  ) {
    addHost(`${rawWorkspace.toLowerCase()}.slack.com`);
  }
  return origins;
}

/**
 * Injected page probe. It only reads the page and storage for an `xoxc-`
 * token, workspace/team id and URL, then posts them through
 * `ReactNativeWebView`. It never reads or posts `document.cookie`; the native
 * cookie reader is solely responsible for the `d` cookie.
 */
export const SLACK_PAGE_PROBE_SCRIPT = `(function () {
  try {
    if (!window.ReactNativeWebView) return;
    var token = "";
    var teamId = "";
    var teamName = "";
    var TOKEN_RE = /xoxc-[0-9A-Za-z-]+/;
    var boot = window.boot_data;
    if (boot && typeof boot === "object") {
      if (typeof boot.api_token === "string" && /^xoxc-[0-9A-Za-z-]+$/.test(boot.api_token)) {
        token = boot.api_token;
      }
      if (typeof boot.team_id === "string") teamId = boot.team_id;
      else if (typeof boot.teamId === "string") teamId = boot.teamId;
      if (typeof boot.team_name === "string") teamName = boot.team_name;
      else if (typeof boot.team === "string") teamName = boot.team;
    }
    var scan = function (value) {
      if (token || typeof value !== "string" || !value) return;
      var match = TOKEN_RE.exec(value);
      if (match) token = match[0];
    };
    if (!token) {
      try {
        for (var i = 0; i < localStorage.length; i++) {
          var key = localStorage.key(i);
          if (key) scan(localStorage.getItem(key));
          if (token) break;
        }
      } catch (e) {}
    }
    if (!token) {
      try {
        for (var j = 0; j < sessionStorage.length; j++) {
          var skey = sessionStorage.key(j);
          if (skey) scan(sessionStorage.getItem(skey));
          if (token) break;
        }
      } catch (e) {}
    }
    if (!token) {
      try {
        var scripts = document.scripts || [];
        for (var k = 0; k < scripts.length; k++) {
          scan(scripts[k] && scripts[k].textContent);
          if (token) break;
        }
      } catch (e) {}
    }
    if (!token) {
      try {
        // Scan the document HTML on the first probe and periodically after an
        // SPA transition, without re-serialising the DOM every 500 ms.
        var htmlScans = (window.__ppipacSlackHtmlScans || 0) + 1;
        window.__ppipacSlackHtmlScans = htmlScans;
        if (htmlScans === 1 || htmlScans % 10 === 0) {
          var html = document.documentElement ? document.documentElement.innerHTML : "";
          scan(html);
        }
      } catch (e) {}
    }
    try {
      var parts = (location.pathname || "").split("/");
      if (!teamId && parts[1] === "client" && parts[2]) teamId = parts[2];
    } catch (e) {}
    if (!token) return;
    var last = window.__ppipacSlackPostedToken;
    var lastTeam = window.__ppipacSlackPostedTeam;
    if (last === token && lastTeam === teamId + "|" + teamName) return;
    window.__ppipacSlackPostedToken = token;
    window.__ppipacSlackPostedTeam = teamId + "|" + teamName;
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: "${SLACK_SESSION_PROBE_TYPE}",
      token: token,
      workspace: teamId || null,
      teamId: teamId || null,
      workspaceName: teamName || null,
      url: location.href
    }));
  } catch (e) {}
})();
true;`;

/**
 * Wipes the WebView's own page storage (localStorage/sessionStorage) when the
 * sign-in sheet closes or finishes. Cookies are cleared separately through the
 * native cookie manager.
 */
export const SLACK_CLEAR_STORAGE_SCRIPT = `(function () {
  try { window.localStorage.clear(); } catch (e) {}
  try { window.sessionStorage.clear(); } catch (e) {}
})();
true;`;

/** Parsed payload from the injected Slack page probe. */
export interface SlackSessionProbe {
  token: string;
  /** Workspace slug or Slack team id, when the page exposed one. */
  workspace: string | null;
  /** Slack team id, when present. */
  teamId: string | null;
  /** Human-readable workspace name, when boot_data carries it. */
  workspaceName: string | null;
  /** Page URL reported by the probe (https only), if valid. */
  url: string | null;
}

function cleanIdentifier(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || !SLACK_IDENTIFIER_RE.test(value)) return null;
  return value;
}

function cleanWorkspaceName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return value || null;
}

function isValidSlackToken(raw: unknown): raw is string {
  return (
    typeof raw === "string" &&
    raw.length <= 512 &&
    SLACK_TOKEN_RE.test(raw.trim())
  );
}

/**
 * Parse and validate a message from the injected probe. Only the exact probe
 * type and a well-formed `xoxc-` token are accepted; malformed identifiers are
 * dropped rather than rejecting an otherwise usable token. Cookie fields are
 * deliberately ignored: the cookie is only read through the native reader.
 */
export function parseSlackSessionProbe(
  raw: string,
): SlackSessionProbe | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (record.type !== SLACK_SESSION_PROBE_TYPE) return null;
  const rawToken = typeof record.token === "string" ? record.token.trim() : "";
  if (!isValidSlackToken(rawToken)) return null;
  const workspace =
    cleanIdentifier(record.workspace) ??
    cleanIdentifier(record.teamId) ??
    cleanIdentifier(record.team_id);
  const teamId =
    cleanIdentifier(record.teamId) ??
    cleanIdentifier(record.team_id) ??
    workspace;
  const workspaceName =
    cleanWorkspaceName(record.workspaceName) ??
    cleanWorkspaceName(record.teamName) ??
    cleanWorkspaceName(record.team_name) ??
    cleanWorkspaceName(record.team);
  const probeUrl = typeof record.url === "string" ? parseHttpsUrl(record.url) : null;
  const url =
    typeof record.url === "string" &&
    record.url.length <= 2048 &&
    probeUrl !== null &&
    (isSlackHost(probeUrl.host) || isSlackAuthHost(probeUrl.host))
      ? record.url
      : null;
  return {
    token: rawToken,
    workspace,
    teamId,
    workspaceName,
    url,
  };
}

/** Alias for callers treating the probe as a page message. */
export const parseSlackProbeMessage = parseSlackSessionProbe;

/** Cookie reader result for Slack's `d` cookie. */
export type SlackCookieResult =
  | { ok: true; cookie: string }
  | { ok: false; missing: string[] };

function slackCookieValue(raw: unknown): string | null {
  const value =
    typeof raw === "string"
      ? raw
      : raw &&
          typeof raw === "object" &&
          typeof (raw as { value?: unknown }).value === "string"
        ? (raw as { value: string }).value
        : null;
  if (value === null) return null;
  let trimmed = value.trim();
  if (trimmed.startsWith("d=")) trimmed = trimmed.slice(2).trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 8192 ||
    /[;\r\n\s]/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

/** Read and validate Slack's `d` cookie from the WebView cookie jar. */
export function readSlackCookie(cookies: unknown): SlackCookieResult {
  if (cookies && typeof cookies === "object") {
    const record = cookies as Record<string, unknown>;
    const value = slackCookieValue(record.d);
    if (value !== null) return { ok: true, cookie: value };
  }
  return { ok: false, missing: ["d"] };
}

/** Alias used by session-oriented callers. */
export const readSlackSessionCookie = readSlackCookie;

/** Whether the cookie jar carries a usable `d` cookie. */
export function slackCookieAvailable(cookies: unknown): boolean {
  return readSlackCookie(cookies).ok;
}

/** Result of the readiness check combining probe, cookie jar and page URL. */
export interface SlackSignInReadiness {
  hasToken: boolean;
  hasCookie: boolean;
  signedInPage: boolean;
  ready: boolean;
}

/** Whether the token, `d` cookie and signed-in page all agree. */
export function slackSignInReady(
  probe: SlackSessionProbe | null,
  cookies: unknown,
  url: string,
): SlackSignInReadiness {
  const hasToken = probe !== null && isValidSlackToken(probe.token);
  const hasCookie = slackCookieAvailable(cookies);
  const signedInPage = slackSignedInUrl(url);
  return {
    hasToken,
    hasCookie,
    signedInPage,
    ready: hasToken && hasCookie && signedInPage,
  };
}

/** The session handed to the account creator after a successful capture. */
export interface SlackWebSession {
  token: string;
  /** Bare `d` cookie value (no `d=` prefix; the bridge adds it). */
  cookie: string;
  workspace: string | null;
  teamId: string | null;
  workspaceName: string | null;
  /** Optional Slack API base override (server accepts it even though UI omits). */
  apiBase?: string | null;
}

/**
 * Build a validated session from a probe and a cookie result. Returns null
 * when the token or cookie is missing/malformed.
 */
export function buildSlackWebSession(
  probe: SlackSessionProbe | null,
  cookie: SlackCookieResult | null,
  url?: string | null,
): SlackWebSession | null {
  if (!probe || !isValidSlackToken(probe.token)) return null;
  if (!cookie || !cookie.ok) return null;
  const workspace =
    probe.workspace ?? (url ? slackWorkspaceFromUrl(url) : null);
  const teamId = probe.teamId ?? workspace;
  return {
    token: probe.token.trim(),
    cookie: cookie.cookie,
    workspace,
    teamId,
    workspaceName: probe.workspaceName,
  };
}

/**
 * The `credentials` object `POST /accounts` expects for a browser sign-in.
 * Accepts either positional values or a `SlackWebSession` object. The cookie
 * is stored without a `d=` prefix (the bridge accepts either and strips it);
 * it lives only in this request body.
 */
export function slackAccountCredentials(
  tokenOrSession: string | SlackWebSession,
  cookie?: string,
  apiBase?: string | null,
): Record<string, string> {
  let rawToken = "";
  let rawCookie = "";
  let rawBase: string | null | undefined = apiBase;
  if (typeof tokenOrSession === "string") {
    rawToken = tokenOrSession;
    rawCookie = cookie ?? "";
  } else {
    rawToken = tokenOrSession.token;
    rawCookie = tokenOrSession.cookie;
    rawBase = tokenOrSession.apiBase ?? apiBase;
  }
  let cleanCookie = rawCookie.trim();
  if (cleanCookie.startsWith("d=")) cleanCookie = cleanCookie.slice(2).trim();
  const base = (rawBase ?? "").trim();
  return {
    mode: "user",
    user_token: rawToken.trim(),
    cookie: cleanCookie,
    ...(base ? { api_base: base } : {}),
  };
}

/** Alias for callers using a shorter helper name. */
export const buildSlackCredentials = slackAccountCredentials;

/** Extra explicit helper to make `api_base` support visible in callers. */
export function slackSessionCredentials(
  session: SlackWebSession,
  apiBase?: string | null,
): Record<string, string> {
  return slackAccountCredentials(session, undefined, apiBase);
}

/** Whether an error text/object describes a missing Slack session. */
export function slackSessionError(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const record = error as {
    code?: unknown;
    message?: unknown;
    detail?: unknown;
    error?: unknown;
  };
  const parts = [record.code, record.message, record.detail, record.error]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  const text = parts.toLowerCase();
  if (!text.trim()) return null;
  if (
    /(?:require(?:s)?|missing|needs?)[^.]*\buser_token\b|user_token[^.]*\b(?:require|missing)|require(?:s)?\s+user_token|missing\s+user_token|session token[^.]*\b(?:require|missing)/.test(
      text,
    )
  ) {
    return translateCurrent("slack.missingToken");
  }
  if (
    /(?:require(?:s)?|missing|needs?)[^.]*\bcookie\b|cookie[^.]*\b(?:require|missing)|missing\s+cookie|d=\s*cookie[^.]*\b(?:require|missing)/.test(
      text,
    )
  ) {
    return translateCurrent("slack.missingCookie");
  }
  if (
    /incomplete credentials|credentials require|missing credentials|not signed in|slack user credentials/.test(
      text,
    )
  ) {
    return translateCurrent("slack.notSignedIn");
  }
  if (
    /slack authentication failed|invalid_auth|not_authed|token_revoked|token_expired|account_inactive|invalid_cookie|expired or signed out|rejected the session|session rejected|unauthorized|rejected/.test(
      text,
    )
  ) {
    return translateCurrent("slack.sessionRejected");
  }
  return null;
}

/**
 * Friendly copy when a freshly created Slack account came back in `error`
 * (failed bridge start/auth). Non-auth bridge failures keep their own line.
 */
export function slackAccountFailure(account: {
  status?: string | null;
  last_error?: string | null;
}): string | null {
  const raw = (account.last_error ?? "").trim();
  const mapped = slackSessionError(raw ? { message: raw } : null);
  if (mapped) return mapped;
  if (account.status !== "error") return null;
  if (raw) return raw;
  return translateCurrent("slack.sessionRejected");
}

function scrubSlackText(value: string, max: number): string {
  return value
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi, "Cookie: [redacted]")
    .replace(
      /\bAuthorization\s*:\s*Bearer\s+\S+/gi,
      "Authorization: Bearer [redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/xoxc-[0-9A-Za-z-]+/gi, "xoxc-[redacted]")
    .replace(/xoxd-[0-9A-Za-z%._~+/=-]+/gi, "xoxd-[redacted]")
    .replace(
      /\b(?:d|xoxc|user_token|cookie|token|secret|session|password)=([^\s&;]+)/gi,
      (match) => `${match.slice(0, match.indexOf("=") + 1)}[redacted]`,
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Redact Slack tokens/cookies/URLs before any text can reach a log. */
export function redactSlackSecrets(value: string, max = 180): string {
  return scrubSlackText(value, max);
}

/**
 * A single log-safe line for a handled sign-in error. Keeps the stage and
 * error name/message but drops URLs, headers, cookies and token shapes.
 */
export function slackIssueLine(stage: string, error: unknown): string {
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
  const safeName = scrubSlackText(name, 80) || "Error";
  const cleaned = scrubSlackText(message, 180);
  return `ppipac slack-login ${stage}: ${safeName}${cleaned ? `: ${cleaned}` : ""}`;
}

/** Dependencies for clearing the Slack login WebView; injectable for tests. */
export interface SlackBrowserClearDeps {
  cookieManager: {
    clearAll: (useWebKit?: boolean) => Promise<boolean>;
    flush?: () => Promise<void>;
  } | null;
  injectScript?: (script: string) => void;
  clearCache?: (includeDiskFiles: boolean) => void;
  clearHistory?: () => void;
  clearFormData?: () => void;
}

/** Clear everything the Slack sign-in WebView could have kept. */
export async function clearSlackBrowserData(
  deps: SlackBrowserClearDeps,
): Promise<void> {
  for (const step of [
    () => deps.injectScript?.(SLACK_CLEAR_STORAGE_SCRIPT),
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

/** State machine for the Slack WebView renderer lifecycle. */
export interface SlackLoginRecovery {
  generation: number;
  stopped: boolean;
  reloading: boolean;
}

export const SLACK_LOGIN_RECOVERY_INITIAL: SlackLoginRecovery = {
  generation: 0,
  stopped: false,
  reloading: false,
};

function slackRecoveryCleared(state: SlackLoginRecovery): SlackLoginRecovery {
  return { ...state, stopped: false, reloading: false };
}

export function slackRecoveryReset(
  state: SlackLoginRecovery,
): SlackLoginRecovery {
  return slackRecoveryCleared(state);
}

export function slackRecoveryReloadStarted(
  state: SlackLoginRecovery,
): SlackLoginRecovery {
  return {
    ...slackRecoveryCleared(state),
    generation: state.generation + 1,
    reloading: true,
  };
}

export function slackRecoveryLoadStarted(
  state: SlackLoginRecovery,
): SlackLoginRecovery {
  return slackRecoveryCleared(state);
}

export function slackRecoveryProcessGone(
  state: SlackLoginRecovery,
  event: { visible: boolean; generation: number },
): SlackLoginRecovery {
  if (!event.visible) return state;
  if (event.generation !== state.generation) return state;
  if (state.reloading || state.stopped) return state;
  return { ...state, stopped: true };
}

/** Extract the label to show for a detected workspace. */
export function slackWorkspaceLabel(session: {
  workspace?: string | null;
  workspaceName?: string | null;
  teamId?: string | null;
}): string | null {
  const name = (session.workspaceName ?? "").trim();
  if (name) return name;
  const workspace = (session.workspace ?? "").trim();
  if (workspace) return workspace;
  const teamId = (session.teamId ?? "").trim();
  return teamId || null;
}

/** Whether a string looks like a Slack web token (used by manual fallback). */
export function isSlackToken(raw: string): boolean {
  return isValidSlackToken(raw);
}

/** Whether a string looks like a token anywhere in the text. */
export function containsSlackToken(raw: string): boolean {
  return SLACK_TOKEN_ANY_RE.test(raw);
}
