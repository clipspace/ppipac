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
