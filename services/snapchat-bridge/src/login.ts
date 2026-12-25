import { BridgeError, safeErrorMessage } from "./errors.js";
import {
  credentialsBlob,
  cookiesFromContext,
  normalizeCookies,
  parseCredentials,
  parseUserAgent,
  toPlaywrightCookies,
  toStorageState,
} from "./cookies.js";
import {
  DESKTOP_CHROME_USER_AGENT,
  SNAPCHAT_COOKIE_DOMAINS,
  SNAPCHAT_LOGIN_URL,
  SNAPCHAT_WEB_URL,
} from "./constants.js";
import type { LoggerLike } from "./events.js";
import type { SnapchatCredentials } from "./types.js";
import type { BrowserDriver, SnapBrowserLike, SnapContextLike, SnapPageLike } from "./snapchat/browser.js";
import { isSnapchatLoginUrl, waitForIdentity } from "./snapchat/probe.js";
import type { SnapchatBridgeConfig } from "./config.js";

export type LoginState =
  | "browser_required"
  | "connected"
  | "error"
  | "code_invalid";

export interface LoginStartResult {
  state: "browser_required";
  detail: string;
  login_url: string;
  user_agent: string;
  cookie_domains: string[];
}

export interface LoginResult {
  state: LoginState;
  detail: string;
  code?: string;
  credentials?: Record<string, unknown>;
  login_url?: string;
  user_agent?: string;
  cookie_domains?: string[];
}

export class LoginNotSupportedError extends BridgeError {
  constructor(message = "login is not supported for this source") {
    super("login_not_supported", message, 400);
    this.name = "LoginNotSupportedError";
  }
}

/**
 * Snapchat Web sign-in is performed by the mobile app's WebView (or any
 * browser): the bridge cannot drive Snapchat's Google/Arkose login reliably.
 * `login/start` returns everything the app needs to open the page and harvest
 * cookies; `login/verify` validates those cookies in a throwaway Chromium
 * context and returns the vaultable credential blob.
 */
export function loginStartResult(): LoginStartResult {
  return {
    state: "browser_required",
    detail:
      "Sign in to Snapchat Web in the app browser, then return to finish connecting the account.",
    login_url: SNAPCHAT_LOGIN_URL,
    user_agent: DESKTOP_CHROME_USER_AGENT,
    cookie_domains: [...SNAPCHAT_COOKIE_DOMAINS],
  };
}

export interface VerifyLoginOptions {
  accountId: string;
  rawCredentials: Record<string, unknown>;
  driver: BrowserDriver;
  config: SnapchatBridgeConfig;
  logger: LoggerLike;
}

export interface VerifyLoginOutcome {
  result: LoginResult;
  credentials: SnapchatCredentials | null;
  remoteUserId: string | null;
  displayName: string | null;
}

function errorResult(detail: string, code: string): LoginResult {
  return { state: "error", detail, code };
}

/**
 * Open web.snapchat.com in a short-lived context with the supplied cookies.
 * On success collects the live (possibly rotated) cookies and returns the
 * vaultable `{cookies, user_agent, storage_state}` blob. Always closes the
 * browser/context and never logs cookie values.
 */
export async function verifySnapchatLogin(
  options: VerifyLoginOptions,
): Promise<VerifyLoginOutcome> {
  const parsed = parseCredentials(options.rawCredentials);
  const userAgent = parseUserAgent(parsed.user_agent);
  let browser: SnapBrowserLike | null = null;
  let context: SnapContextLike | null = null;
  let page: SnapPageLike | null = null;
  try {
    browser = await options.driver.launch({
      headless: true,
      ...(options.config.chromiumExecutablePath === ""
        ? {}
        : { executablePath: options.config.chromiumExecutablePath }),
    });
    context = await browser.newContext({ userAgent });
    await context.addCookies(toPlaywrightCookies(parsed.cookies));
    page = await context.newPage();
    await page.goto(SNAPCHAT_WEB_URL, {
      waitUntil: "domcontentloaded",
      timeout: options.config.snapchatNavigationTimeoutMs,
    });
    if (isSnapchatLoginUrl(page.url())) {
      return {
        result: errorResult(
          "Snapchat did not accept these cookies. Sign in again.",
          "login_rejected",
        ),
        credentials: null,
        remoteUserId: null,
        displayName: null,
      };
    }
    const { probe, loginRedirect } = await waitForIdentity(page, {
      timeoutMs: options.config.snapchatStartTimeoutMs,
      intervalMs: 500,
      isLoginUrl: isSnapchatLoginUrl,
    });
    if (!probe.ok || !probe.authenticated || loginRedirect) {
      options.logger.warn(
        { accountId: options.accountId, reason: probe.reason, loginRedirect },
        "Snapchat login verification failed",
      );
      return {
        result: errorResult(
          "Snapchat did not accept these cookies. Sign in again.",
          "login_rejected",
        ),
        credentials: null,
        remoteUserId: null,
        displayName: null,
      };
    }

    let liveCookies;
    try {
      const rawContextCookies = await context.cookies();
      liveCookies = cookiesFromContext(rawContextCookies);
      if (liveCookies.length === 0) liveCookies = parsed.cookies;
    } catch {
      liveCookies = parsed.cookies;
    }
    const blob = credentialsBlob(liveCookies, userAgent);
    return {
      result: {
        state: "connected",
        detail: "Signed in to Snapchat Web.",
        credentials: blob,
      },
      credentials: {
        cookies: normalizeCookies(liveCookies),
        user_agent: userAgent,
        storage_state: toStorageState(liveCookies),
      },
      remoteUserId: probe.userId,
      displayName: probe.displayName || probe.username || null,
    };
  } catch (error) {
    options.logger.warn(
      { accountId: options.accountId, error: safeErrorMessage(error) },
      "Snapchat login verification failed to launch or load the page",
    );
    return {
      result: errorResult(
        "Snapchat Web could not be opened for verification. Try again.",
        "browser_unavailable",
      ),
      credentials: null,
      remoteUserId: null,
      displayName: null,
    };
  } finally {
    try {
      await page?.close();
    } catch {
      // ignore cleanup failures
    }
    try {
      await context?.close();
    } catch {
      // ignore cleanup failures
    }
    try {
      await browser?.close();
    } catch {
      // ignore cleanup failures
    }
  }
}
