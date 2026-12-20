/**
 * Pure decisions for the in-app Instagram sign-in.
 *
 * Instagram's own page runs in a WebView; the native cookie reader only
 * collects what it left behind. Everything that can be decided without a
 * device lives here: which hosts the browser may visit, which cookies make a
 * usable session, and what a failure means. Cookie values are secrets: they
 * are copied into one request and never appear in a message or a log.
 */

/** The page the sheet opens, and the URL the cookies are read for. */
export const INSTAGRAM_WEB_ORIGIN = "https://www.instagram.com/";

/** The login form itself; opening it directly skips the marketing landing page. */
export const INSTAGRAM_LOGIN_URL = "https://www.instagram.com/accounts/login/";

/**
 * A realistic mobile Safari UA. Instagram chooses between the marketing page
 * and the login form from the user agent and the URL; an empty WebView UA gets
 * the landing page with an "Open Instagram" button.
 */
export const INSTAGRAM_MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

/** Message type the injected page probe sends through `ReactNativeWebView`. */
export const INSTAGRAM_PAGE_PROBE_TYPE = "ppipac-instagram-page";

/**
 * Message type sent when the page tries to use a passkey. The WebView cannot
 * complete WebAuthn for instagram.com (Android's FOR_APP mode needs Digital
 * Asset Links that Instagram does not publish for ppipac), so the injected
 * script rejects the request and the sheet explains the password fallback.
 */
export const INSTAGRAM_PASSKEY_BLOCKED_TYPE = "ppipac-instagram-passkey-blocked";

/** Shown in the sheet before the person signs in. */
export const INSTAGRAM_PASSWORD_ONLY_HINT =
  "Passkeys aren't available in ppipac's browser. Type or paste your Instagram password and finish Instagram's 2FA step if it asks; if Instagram offers a passkey, choose 'Try another way' or 'Use password'.";

/** Shown when Instagram's page still tried to start a passkey flow. */
export const INSTAGRAM_PASSKEY_BLOCKED_HINT =
  "Passkeys aren't available in ppipac. Go back, choose 'Try another way', and sign in with your Instagram password and 2FA.";

/** Shown if Android or iOS kills the WebView renderer mid-sign-in. */
export const INSTAGRAM_BROWSER_STOPPED_HINT =
  "Instagram's page stopped unexpectedly. Tap Reload and sign in again.";

/** What Jáchym is told while the cookies exist but the page is not signed in. */
export const INSTAGRAM_FINISH_SIGN_IN_HINT =
  "Finish signing in on Instagram's page.";

/**
 * Hosts the Instagram browser may visit, subdomains included. The login and
 * challenge pages are on instagram.com, the page assets come from Instagram's
 * CDN and Meta's image CDN. Nothing else is reachable, so the sheet cannot
 * become a general-purpose browser.
 */
export const INSTAGRAM_ALLOWED_HOSTS = [
  "instagram.com",
  "cdninstagram.com",
  "fbcdn.net",
] as const;

/** The cookies the private API authenticates with. */
export const INSTAGRAM_REQUIRED_COOKIES = [
  "sessionid",
  "ds_user_id",
  "csrftoken",
] as const;

/** Device hints that make the session look like the browser that minted it. */
export const INSTAGRAM_OPTIONAL_COOKIES = ["mid", "ig_did", "rur"] as const;

/**
 * Cookies from a real Instagram sign-in. This object is the nested
 * `web_session` the server accepts in place of a password.
 */
export interface InstagramWebSession {
  sessionid: string;
  ds_user_id: string;
  csrftoken: string;
  mid?: string;
  ig_did?: string;
  rur?: string;
}

/** The session, or the names of the required cookies that were absent. */
export type InstagramCookieResult =
  | { ok: true; session: InstagramWebSession }
  | { ok: false; missing: string[] };

/** What the person is told when the browser has no Instagram session yet. */
export const INSTAGRAM_NOT_SIGNED_IN = "Not signed in on Instagram yet.";

/** What the person is told when Instagram refused the cookies. */
export const INSTAGRAM_SESSION_REJECTED =
  "Instagram rejected the session. Sign in again.";

/**
 * Whether a navigation inside the Instagram browser is allowed.
 *
 * Only https on an allow-listed host (or its subdomains) passes. The blank
 * documents are the WebView's own initial page. Parsing is done by hand
 * instead of with `URL`: React Native ships a partial polyfill, and the check
 * must behave exactly the same in tests.
 */
export function instagramHostAllowed(rawUrl: string): boolean {
  const url = rawUrl.trim();
  if (url === "about:blank" || url === "about:srcdoc") return true;
  const match = /^https:\/\/([^/?#:@]+)(?:[:/?#]|$)/i.exec(url);
  if (!match) return false;
  const host = (match[1] ?? "").toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  return INSTAGRAM_ALLOWED_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/** The WebView's origin patterns: https only, one pair per allowed host. */
export function instagramOriginWhitelist(): string[] {
  const origins = INSTAGRAM_ALLOWED_HOSTS.flatMap((host) => [
    `https://${host}`,
    `https://*.${host}`,
  ]);
  return ["about:blank", ...origins];
}

/** The path of an Instagram page URL, or null for any other host. */
function instagramPath(rawUrl: string): string | null {
  const url = rawUrl.trim();
  const match = /^https:\/\/([^/?#:@]+)([^?#]*)/i.exec(url);
  if (!match) return null;
  const host = (match[1] ?? "").toLowerCase().replace(/\.$/, "");
  if (host !== "instagram.com" && !host.endsWith(".instagram.com")) return null;
  return match[2] || "/";
}

/** Whether the URL is the login form itself. */
export function instagramIsLoginUrl(rawUrl: string): boolean {
  const path = instagramPath(rawUrl);
  return path !== null && /^\/accounts\/login(?:\/|$)/i.test(path);
}

/**
 * Routes that mean the browser is still in an auth flow, not signed in:
 * login, signup, password reset, challenge/checkpoint, 2FA. Cookies can exist
 * here (stale cookies from an earlier visit, or a half-finished login), so the
 * page alone must never enable the sheet's Done button.
 */
export function instagramAuthRoute(rawUrl: string): boolean {
  const path = instagramPath(rawUrl);
  if (path === null) return false;
  return (
    /^\/accounts\/login(?:\/|$)/i.test(path) ||
    /^\/accounts\/(?:emailsignup|signup|password|forgot_password|two_factor|onetap|confirm_email|security)(?:\/|$)/i.test(
      path,
    ) ||
    /^\/(?:challenge|two_factor|checkpoint|emailsignup)(?:\/|$)/i.test(path)
  );
}

/**
 * What the injected probe sees on the current Instagram page. Every flag is
 * read from the DOM in one cheap query batch after load.
 */
export interface InstagramPageState {
  url: string;
  /** An anchor to `/accounts/login` exists. */
  hasLoginLink?: boolean;
  /** Its visible text, usually "Log in or sign up". */
  loginLinkText?: string | null;
  /** A username/password form is on the page. */
  hasLoginForm?: boolean;
  /** A logged-in navigation anchor (profile/inbox/explore) exists. */
  hasProfileLink?: boolean;
  /** Truncated visible text, used to recognise the landing page. */
  pageText?: string | null;
}

/**
 * Delivered as `injectJavaScript` after each load. It reports both the landing
 * page's login link and the logged-in chrome so the same probe drives both the
 * login click and the Done-button decision.
 */
export const INSTAGRAM_PAGE_PROBE_SCRIPT = `(function () {
  try {
    var loginLink = document.querySelector('a[href*="/accounts/login"]');
    var loginForm = document.querySelector('input[name="username"], input[name="password"]');
    var profileLink = document.querySelector(
      'a[href*="/direct/inbox"], a[href="/explore/"], a[href*="/accounts/edit"]'
    );
    var body = document.body ? (document.body.innerText || document.body.textContent || "") : "";
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: "${INSTAGRAM_PAGE_PROBE_TYPE}",
      url: location.href,
      hasLoginLink: !!loginLink,
      loginLinkText: loginLink ? (loginLink.textContent || "") : "",
      hasLoginForm: !!loginForm,
      hasProfileLink: !!profileLink,
      pageText: body.slice(0, 4000)
    }));
  } catch (e) {}
})();
true;`;

/**
 * Clicks Instagram's own login link once. The window flag guards against a
 * loop inside the page, and the sheet keeps its own guard across reloads.
 */
export const INSTAGRAM_LOGIN_CLICK_SCRIPT = `(function () {
  try {
    if (window.__ppipacInstagramLoginClicked) return;
    var link = document.querySelector('a[href*="/accounts/login"]');
    if (!link) return;
    window.__ppipacInstagramLoginClicked = true;
    link.click();
  } catch (e) {}
})();
true;`;

/**
 * Wipes the WebView's own page storage (localStorage/sessionStorage) when the
 * sign-in sheet closes or finishes. Cookies are cleared separately through the
 * native cookie manager.
 */
export const INSTAGRAM_CLEAR_STORAGE_SCRIPT = `(function () {
  try { window.localStorage.clear(); } catch (e) {}
  try { window.sessionStorage.clear(); } catch (e) {}
})();
true;`;

/** Dependencies for clearing the Instagram login WebView; kept injectable for tests. */
export interface InstagramBrowserClearDeps {
  cookieManager: {
    clearAll: (useWebKit?: boolean) => Promise<boolean>;
    flush?: () => Promise<void>;
  } | null;
  injectScript?: (script: string) => void;
  clearCache?: (includeDiskFiles: boolean) => void;
  clearHistory?: () => void;
  clearFormData?: () => void;
}

/**
 * Clear everything the login WebView could have kept: cookies, WebView
 * history/disk cache, form data, and DOM storage. Every step is best effort so
 * one failed native bridge cannot leave the sheet open or crash sign-out.
 */
export async function clearInstagramBrowserData(
  deps: InstagramBrowserClearDeps,
): Promise<void> {
  for (const step of [
    () => deps.injectScript?.(INSTAGRAM_CLEAR_STORAGE_SCRIPT),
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

/**
 * Runs before Instagram's own scripts. Plain Android WebView WebAuthn either
 * refuses or hands off to Credential Manager, which fails for instagram.com
 * because our package is not in Instagram's Digital Asset Links. Removing the
 * WebAuthn surface makes Instagram fall back to its password form, and any
 * remaining passkey call rejects immediately instead of opening the broken
 * system prompt. The rejection also tells the sheet to explain the fallback.
 */
export const INSTAGRAM_PASSKEY_BLOCKED_SCRIPT = `(function () {
  try {
    var notify = function () {
      try {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: "${INSTAGRAM_PASSKEY_BLOCKED_TYPE}"
          }));
        }
      } catch (e) {}
    };
    var reject = function () {
      notify();
      try {
        return Promise.reject(new DOMException("Passkeys are not available in this browser.", "NotSupportedError"));
      } catch (e) {
        return Promise.reject(new Error("Passkeys are not available in this browser."));
      }
    };
    try {
      Object.defineProperty(window, "PublicKeyCredential", {
        value: undefined,
        configurable: true,
        writable: true
      });
    } catch (e) {}
    var credentials = navigator.credentials;
    if (credentials) {
      try {
        Object.defineProperty(credentials, "get", {
          value: reject,
          configurable: true,
          writable: true
        });
        Object.defineProperty(credentials, "create", {
          value: reject,
          configurable: true,
          writable: true
        });
      } catch (e) {}
    }
    // Instagram can still render a "Use passkey" button before it notices the
    // browser has no WebAuthn. Hide that dead control so the page points at
    // the password + 2FA path instead. Only leaf-like controls are touched
    // (never a container holding a form or "Try another way"), the hider can
    // restore a node if the label changes, and a bounded observer follows SPA
    // route changes such as login -> 2FA.
    var passkeyHiddenFlag = "__ppipacPasskeyHidden";
    var passkeyHiddenDisplay = "__ppipacPasskeyHiddenDisplay";
    var hasInteractiveDescendant = function (node) {
      try {
        return !!node.querySelector(
          'input, textarea, select, form, button, a, [role="button"], [role="link"], [contenteditable="true"]'
        );
      } catch (e) {
        return true;
      }
    };
    var passkeyLabel = function (node) {
      try {
        var aria = node.getAttribute ? (node.getAttribute("aria-label") || "") : "";
        var text = node.textContent || "";
        return (aria + " " + text).replace(/\s+/g, " ").trim();
      } catch (e) {
        return "";
      }
    };
    var shouldHidePasskey = function (node) {
      if (!node || !node.style) return false;
      try {
        if (node === document.body || node === document.documentElement) return false;
      } catch (e) {}
      if (hasInteractiveDescendant(node)) return false;
      var label = passkeyLabel(node);
      if (!label || label.length > 120) return false;
      if (!/passkey/i.test(label)) return false;
      // Never hide a wrapper/row that also carries the password fallback.
      if (/try another way|use password|password|2fa|two-factor/i.test(label)) return false;
      return true;
    };
    var hidePasskeyButtons = function () {
      try {
        var nodes = document.querySelectorAll('button, a, [role="button"], [role="link"]');
        for (var i = 0; i < nodes.length; i++) {
          var node = nodes[i];
          if (shouldHidePasskey(node)) {
            if (!node[passkeyHiddenFlag]) {
              node[passkeyHiddenFlag] = true;
              node[passkeyHiddenDisplay] = node.style.display || "";
            }
            node.style.display = "none";
          } else if (node[passkeyHiddenFlag]) {
            node[passkeyHiddenFlag] = false;
            node.style.display = node[passkeyHiddenDisplay] || "";
          }
        }
      } catch (e) {}
    };
    try {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", hidePasskeyButtons);
      }
      hidePasskeyButtons();
      var observer = null;
      var pendingScan = null;
      var scanCount = 0;
      var MAX_SCANS = 240;
      var scheduleScan = function () {
        if (pendingScan !== null) return;
        pendingScan = setTimeout(function () {
          pendingScan = null;
          scanCount += 1;
          hidePasskeyButtons();
          if (observer && scanCount >= MAX_SCANS) {
            try { observer.disconnect(); } catch (e) {}
            observer = null;
          }
        }, 50);
      };
      if (window.MutationObserver && document.documentElement) {
        observer = new MutationObserver(scheduleScan);
        observer.observe(document.documentElement, {
          childList: true,
          characterData: true,
          subtree: true
        });
        setTimeout(function () {
          try { if (observer) observer.disconnect(); } catch (e) {}
          observer = null;
        }, 60000);
      }
    } catch (e) {}
  } catch (e) {}
})();
true;`;

/** Whether an injected-page message reports a blocked passkey attempt. */
export function isInstagramPasskeyBlockedMessage(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return false;
    return (
      (parsed as Record<string, unknown>).type === INSTAGRAM_PASSKEY_BLOCKED_TYPE
    );
  } catch {
    return false;
  }
}

const LOGIN_LINK_LABEL = /log\s*in\s+or\s+sign\s+up/i;

/**
 * Whether the injected click should run: an Instagram page that is not the
 * login form, with the landing page's "Log in or sign up" link, and only once
 * per sheet opening.
 */
export function instagramLoginClickNeeded(
  page: InstagramPageState,
  alreadyTried: boolean,
): boolean {
  if (alreadyTried) return false;
  if (instagramPath(page.url) === null) return false;
  if (instagramIsLoginUrl(page.url)) return false;
  if (!page.hasLoginLink) return false;
  const text = `${page.loginLinkText ?? ""}\n${page.pageText ?? ""}`;
  return LOGIN_LINK_LABEL.test(text);
}

/** Whether the cookie jar and the current page agree that the account is in. */
export interface InstagramSignInReadiness {
  /** `sessionid` + `ds_user_id` are in the jar. */
  hasCookies: boolean;
  /** Safe to enable Done: cookies exist and the page is a signed-in page. */
  ready: boolean;
  /** Cookies exist, but Instagram still shows a login/challenge page. */
  needsPageSignIn: boolean;
}

/**
 * Cookies alone are not enough: Instagram can leave stale `sessionid` +
 * `ds_user_id` in the WebView jar, or set them before the login finishes. The
 * page must also be past every auth route and either show logged-in chrome or
 * have neither a login form nor a login link. The probe is one DOM pass after
 * load, so it stays cheap.
 */
export function instagramSignInReady(
  cookies: unknown,
  page: InstagramPageState | null,
): InstagramSignInReadiness {
  const hasCookies = instagramLoginDetection(cookies).signedIn;
  if (!hasCookies) {
    return { hasCookies: false, ready: false, needsPageSignIn: false };
  }
  if (!page) {
    return { hasCookies: true, ready: false, needsPageSignIn: true };
  }
  if (instagramPath(page.url) === null) {
    return { hasCookies: true, ready: false, needsPageSignIn: false };
  }
  if (instagramAuthRoute(page.url)) {
    return { hasCookies: true, ready: false, needsPageSignIn: true };
  }
  const pageSignedIn =
    page.hasProfileLink === true ||
    (page.hasLoginLink === false && page.hasLoginForm === false);
  return {
    hasCookies: true,
    ready: pageSignedIn,
    needsPageSignIn: !pageSignedIn,
  };
}

/**
 * One cookie value, trimmed, or null when it cannot be used. The bridge
 * rejects values with a cookie separator as well; dropping them here means a
 * broken cookie is reported as missing instead of smuggling extra cookies
 * into the session.
 */
function cookieValue(raw: unknown): string | null {
  const value =
    typeof raw === "string"
      ? raw
      : raw &&
          typeof raw === "object" &&
          typeof (raw as { value?: unknown }).value === "string"
        ? (raw as { value: string }).value
        : null;
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || /[;\r\n]/.test(trimmed)) return null;
  return trimmed;
}

/**
 * The usable cookie values from the WebView's jar.
 *
 * `CookieManager.get` returns `{ name: { value, ... } }`, but the reader only
 * needs the values, so plain strings are accepted too (and make the tests
 * readable). Unknown cookies are ignored: a real browser session carries many
 * more than the private API needs.
 */
function cookieJar(cookies: unknown): Map<string, string> {
  const jar = new Map<string, string>();
  if (cookies && typeof cookies === "object") {
    for (const [name, raw] of Object.entries(cookies as Record<string, unknown>)) {
      const value = cookieValue(raw);
      if (value !== null) jar.set(name, value);
    }
  }
  return jar;
}

/**
 * Read the cookie jar the WebView left behind.
 */
export function readInstagramSession(cookies: unknown): InstagramCookieResult {
  const jar = cookieJar(cookies);

  const missing = INSTAGRAM_REQUIRED_COOKIES.filter((name) => !jar.has(name));
  if (missing.length > 0) return { ok: false, missing };

  const sessionid = jar.get("sessionid") ?? "";
  const ds_user_id = jar.get("ds_user_id") ?? "";
  const csrftoken = jar.get("csrftoken") ?? "";
  if (!sessionid || !ds_user_id || !csrftoken) {
    return {
      ok: false,
      missing: INSTAGRAM_REQUIRED_COOKIES.filter((name) => !jar.has(name)),
    };
  }

  const session: InstagramWebSession = { sessionid, ds_user_id, csrftoken };
  const mid = jar.get("mid");
  const ig_did = jar.get("ig_did");
  const rur = jar.get("rur");
  if (mid) session.mid = mid;
  if (ig_did) session.ig_did = ig_did;
  if (rur) session.rur = rur;
  return { ok: true, session };
}

/**
 * Whether the browser already holds a usable session.
 *
 * The sheet polls the cookie jar after navigations and enables its finish
 * button only when this is true, so a person is not sent into the "not signed
 * in yet" error with an empty jar. It shares the reader's rules: empty,
 * malformed or separator-carrying cookies count as absent, and no value ever
 * leaves this function.
 */
export function instagramSessionAvailable(cookies: unknown): boolean {
  return readInstagramSession(cookies).ok;
}

/** What the sheet can say about the browser jar without submitting it. */
export interface InstagramLoginDetection {
  /** Instagram set both cookies that identify a signed-in account. */
  signedIn: boolean;
  /** The numeric account id (`ds_user_id`), when the jar carries it. */
  userId: string | null;
  /**
   * The handle, when a cookie happens to carry it. Instagram's web jar usually
   * has only the numeric id, so this is null on most sign-ins.
   */
  username: string | null;
}

/**
 * Whether the browser has finished signing in, decided from the cookie jar
 * alone. It is deliberately weaker than {@link instagramSessionAvailable}:
 * `sessionid` and `ds_user_id` appear as soon as the account is known, while
 * `csrftoken` can land a moment later. The sheet uses this to show "signed in"
 * and enable its finish button; the finish itself still validates the whole
 * session before anything is sent.
 */
export function instagramLoginDetection(
  cookies: unknown,
): InstagramLoginDetection {
  const jar = cookieJar(cookies);
  const userId = jar.get("ds_user_id") ?? null;
  // Best effort: some Instagram surfaces set a handle cookie, the main web
  // login does not. No value ever leaves this function.
  const username = jar.get("username") ?? jar.get("ds_user") ?? null;
  return {
    signedIn: jar.has("sessionid") && userId !== null,
    userId,
    username,
  };
}

/**
 * Which presentation the Instagram sign-in sheet shows: the fullscreen
 * browser while the person signs in, or the compact confirmation panel with
 * Done once the cookies and the loaded page both prove the account is in.
 */
export type InstagramLoginPhase = "signingIn" | "signedIn";

/**
 * Whether the fullscreen sign-in shows the header and hint block above the
 * WebView. Tapping the X collapses that chrome for the rest of the opening so
 * Instagram's own page fills the screen; each new opening starts expanded.
 */
export function instagramLoginChromeVisible(chromeHidden: boolean): boolean {
  return !chromeHidden;
}

/**
 * The floating back arrow stays over the fullscreen Instagram page after the
 * header X collapses it. It is only for the signing-in phase; the confirmation
 * panel already has its own Cancel button.
 */
export function instagramFloatingBackVisible(
  chromeHidden: boolean,
  phase: InstagramLoginPhase,
): boolean {
  return chromeHidden && phase === "signingIn";
}

function scrubLogText(value: string, max: number): string {
  return value
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi, "Cookie: [redacted]")
    .replace(
      /\bAuthorization\s*:\s*Bearer\s+\S+/gi,
      "Authorization: Bearer [redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /\b[\w.-]*(?:token|secret|sessionid|password|passwd|ds_user_id)=([^\s&;]+)/gi,
      (match) => `${match.slice(0, match.indexOf("=") + 1)}[redacted]`,
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * A single log-safe line for a handled sign-in error. It keeps the stage and
 * the error name/message but drops URLs, headers, cookies and anything that
 * looks like a session token so logcat never carries credentials.
 */
export function instagramIssueLine(stage: string, error: unknown): string {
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
  const safeName = scrubLogText(name, 80) || "Error";
  const cleaned = scrubLogText(message, 180);
  return `ppipac instagram-login ${stage}: ${safeName}${cleaned ? `: ${cleaned}` : ""}`;
}

export function instagramLoginPhase(
  detection: InstagramLoginDetection,
  readiness: InstagramSignInReadiness,
): InstagramLoginPhase {
  return detection.signedIn && readiness.ready ? "signedIn" : "signingIn";
}

/**
 * State machine for the WebView renderer lifecycle. It keeps the current
 * generation (WebView key), whether the person must tap Reload, and the auth
 * readiness that a reload wipes back to "not signed in yet". Pure so iOS
 * termination and reload races can be tested without a device.
 */
export interface InstagramLoginRecovery {
  generation: number;
  stopped: boolean;
  reloading: boolean;
  detection: InstagramLoginDetection;
  readiness: InstagramSignInReadiness;
}

const EMPTY_DETECTION: InstagramLoginDetection = {
  signedIn: false,
  userId: null,
  username: null,
};

const EMPTY_READINESS: InstagramSignInReadiness = {
  hasCookies: false,
  ready: false,
  needsPageSignIn: false,
};

export const INSTAGRAM_LOGIN_RECOVERY_INITIAL: InstagramLoginRecovery = {
  generation: 0,
  stopped: false,
  reloading: false,
  detection: EMPTY_DETECTION,
  readiness: EMPTY_READINESS,
};

function clearedRecovery(
  state: InstagramLoginRecovery,
): InstagramLoginRecovery {
  return {
    ...state,
    stopped: false,
    reloading: false,
    detection: EMPTY_DETECTION,
    readiness: EMPTY_READINESS,
  };
}

/** A new opening or a normal close starts from a clean auth state. */
export function instagramRecoveryReset(
  state: InstagramLoginRecovery,
): InstagramLoginRecovery {
  return clearedRecovery(state);
}

/** Reloading replaces the WebView generation and clears stale readiness. */
export function instagramRecoveryReloadStarted(
  state: InstagramLoginRecovery,
): InstagramLoginRecovery {
  return {
    ...clearedRecovery(state),
    generation: state.generation + 1,
    reloading: true,
  };
}

/** `onLoadStart` on the current generation ends the reloading window. */
export function instagramRecoveryLoadStarted(
  state: InstagramLoginRecovery,
): InstagramLoginRecovery {
  return clearedRecovery(state);
}

/**
 * Renderer termination is only real when the sheet is visible, the event
 * belongs to the current WebView generation, and no reload is already in
 * flight. Normal unmounts and the reload key change can fire termination
 * callbacks on iOS, so those must be ignored.
 */
export function instagramRecoveryProcessGone(
  state: InstagramLoginRecovery,
  event: { visible: boolean; generation: number },
): InstagramLoginRecovery {
  if (!event.visible) return state;
  if (event.generation !== state.generation) return state;
  if (state.reloading || state.stopped) return state;
  return { ...state, stopped: true };
}

/**
 * The `credentials` object `POST /accounts` expects for a browser sign-in.
 * The cookie object is nested exactly as the bridge reads it, and lives only
 * in this request body. The username is optional: the bridge resolves it from
 * the cookies (`currentUser()`), so the form does not have to know it.
 */
export function instagramAccountCredentials(
  username: string | null | undefined,
  session: InstagramWebSession,
): Record<string, string | InstagramWebSession> {
  const handle = (username ?? "").trim();
  return {
    mode: "user",
    ...(handle === "" ? {} : { username: handle }),
    web_session: session,
  };
}

/**
 * A readable sentence for a failed account creation, or null when the generic
 * error already says everything. Only the server's code and message are
 * inspected; the error never carries a cookie.
 */
export function instagramSessionError(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const record = error as { code?: unknown; message?: unknown };
  const code = typeof record.code === "string" ? record.code : "";
  const message = typeof record.message === "string" ? record.message : "";
  const text = `${code} ${message}`.toLowerCase();
  if (/web_session|sessionid|ds_user_id|csrftoken/.test(text)) {
    return INSTAGRAM_NOT_SIGNED_IN;
  }
  if (
    /expired or signed out|rejected the browser session|did not accept that session|not signed in in the browser|login_required|checkpoint/.test(
      text,
    )
  ) {
    return INSTAGRAM_SESSION_REJECTED;
  }
  return null;
}

/**
 * The message for a finished `login/start`: the bridge's own sentence when it
 * has one (a rejected session says "expired or signed out"), otherwise the
 * generic rejection. Null while the login is not an error.
 */
export function instagramLoginMessage(result: {
  state: string;
  detail?: string | null;
}): string | null {
  if (result.state !== "error") return null;
  const detail = result.detail?.trim();
  return detail ? detail : INSTAGRAM_SESSION_REJECTED;
}
