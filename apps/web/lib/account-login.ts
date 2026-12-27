//Co-created by ai DeepSeek V4.1 Flash 1017

import type {
  AccountLoginResult,
  AccountLoginState,
  AccountLoginVerifyRequest,
} from "@/lib/beta";
import { trustedSnapchatLoginUrl } from "@/lib/beta";

/**
 * The dialog shows one of these steps. `start` is before any code was sent;
 * `code` and `password` accept input; `browser` waits for a sign-in on the
 * platform's website plus pasted cookies (Snapchat); `connected` means the
 * server has stored the session and started the bridge.
 */
export type AccountLoginPhase =
  | "start"
  | "code"
  | "password"
  | "browser"
  | "connected"
  | "error";

/** Details of a browser sign-in step returned by `login/start`. */
export interface AccountLoginBrowser {
  /** URL the user should open to sign in, when the server provided one. */
  loginUrl: string | null;
  /** User agent the server's WebView should present. */
  userAgent: string | null;
  /** Cookie domains to harvest from that browser session. */
  cookieDomains: string[];
}

export interface AccountLoginFlow {
  phase: AccountLoginPhase;
  /** Server-provided text, kept verbatim. */
  detail: string | null;
  /** Inline error for the user, usually the server detail. */
  error: string | null;
  /** Browser sign-in metadata while `phase == "browser"`. */
  browser: AccountLoginBrowser | null;
}

export const EMPTY_LOGIN_FLOW: AccountLoginFlow = {
  phase: "start",
  detail: null,
  error: null,
  browser: null,
};

export function loginPhaseFor(state: AccountLoginState): AccountLoginPhase {
  switch (state) {
    case "code_sent":
      return "code";
    case "password_required":
      return "password";
    case "browser_required":
      return "browser";
    case "connected":
      return "connected";
    case "code_invalid":
      return "code";
    case "error":
      return "error";
  }
}

function sanitizeLoginUrl(raw: string | undefined): string | null {
  return trustedSnapchatLoginUrl(raw);
}

function browserInfo(result: AccountLoginResult): AccountLoginBrowser {
  return {
    loginUrl: sanitizeLoginUrl(result.login_url),
    userAgent: result.user_agent?.trim() || null,
    cookieDomains: Array.isArray(result.cookie_domains)
      ? result.cookie_domains
          .filter((domain): domain is string => typeof domain === "string")
          .map((domain) => domain.trim())
          .filter(Boolean)
      : [],
  };
}

/**
 * Fold one server response into the dialog state machine:
 *
 *   start -> code_sent -> (password_required) -> connected
 *   start -> browser_required -> connected   (Snapchat cookies)
 *
 * `code_invalid` keeps the code step so the user can retry; `error` is a
 * terminal failure until the user asks for a new code. A rejected Snapchat
 * cookie paste stays on the browser step so the user can correct it.
 */
export function applyLoginResult(
  flow: AccountLoginFlow,
  result: AccountLoginResult,
): AccountLoginFlow {
  const detail = result.detail?.trim() || null;
  if (result.state === "code_invalid") {
    return {
      phase: "code",
      detail,
      error: detail ?? flow.error,
      browser: null,
    };
  }
  if (result.state === "error") {
    if (flow.phase === "browser") {
      return {
        ...flow,
        detail,
        error: detail ?? "Snapchat did not accept these cookies. Try again.",
      };
    }
    return { phase: "error", detail, error: detail, browser: null };
  }
  if (result.state === "browser_required") {
    return {
      phase: "browser",
      detail,
      error: null,
      browser: browserInfo(result),
    };
  }
  return {
    phase: loginPhaseFor(result.state),
    detail,
    error: null,
    browser: null,
  };
}

/** Build the body for `login/verify`, or null when the step needs no input. */
export function loginRequestFor(
  flow: AccountLoginFlow,
  code: string,
  password: string,
): AccountLoginVerifyRequest | null {
  if (flow.phase === "code") {
    const value = code.trim();
    return value ? { code: value } : null;
  }
  if (flow.phase === "password") {
    return password ? { password } : null;
  }
  return null;
}

/** True while the user can type and submit a code or password. */
export function loginAcceptsInput(flow: AccountLoginFlow): boolean {
  return flow.phase === "code" || flow.phase === "password";
}

export interface SnapchatVerifyResult {
  ok: boolean;
  request: AccountLoginVerifyRequest | null;
  error: string | null;
}

/**
 * Turn pasted Snapchat browser cookies into a `login/verify` body. Accepts a
 * raw `Cookie` header (`name=value; ...`), a cookie array/map as JSON, or a
 * Playwright storage-state JSON object with a `cookies` array. The server
 * normalizes the shapes; the web client only lifts storage state so it can be
 * stored for the bridge alongside the cookies.
 */
export function snapchatVerifyRequest(raw: string): SnapchatVerifyResult {
  let value = raw.trim();
  if (!value) {
    return {
      ok: false,
      request: null,
      error: "Paste the Snapchat cookies first.",
    };
  }
  value = value.replace(/^cookie:\s*/i, "");
  if (value.startsWith("{") || value.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return {
        ok: false,
        request: null,
        error: "Cookies must be a Cookie header or valid JSON.",
      };
    }
    if (!parsed || typeof parsed !== "object") {
      return {
        ok: false,
        request: null,
        error: "Cookies must be a Cookie header or valid JSON.",
      };
    }
    if (!Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if ("cookies" in record) {
        if (record.cookies === undefined || record.cookies === null) {
          return {
            ok: false,
            request: null,
            error: "The cookie JSON has no cookies list.",
          };
        }
        return {
          ok: true,
          request: {
            cookies: record.cookies,
            storage_state: record,
          },
          error: null,
        };
      }
    }
    return {
      ok: true,
      request: { cookies: parsed },
      error: null,
    };
  }
  return {
    ok: true,
    request: { cookies: value },
    error: null,
  };
}
