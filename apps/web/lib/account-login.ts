//Co-created by ai DeepSeek V4.1 Flash 1017

import type {
  AccountLoginResult,
  AccountLoginVerifyRequest,
} from "@/lib/beta";
import { trustedSnapchatLoginUrl } from "@/lib/beta";

/**
 * The dialog shows one of these steps. `start` is before any code was sent;
 * `code` and `password` accept input; `captcha` waits for the hCaptcha
 * challenge; `browser` waits for a sign-in on the platform's website plus
 * pasted cookies (Snapchat); `connected` means the server has stored the
 * session and started the bridge.
 */
export type AccountLoginPhase =
  | "start"
  | "code"
  | "password"
  | "captcha"
  | "browser"
  | "connected"
  | "error";

export const ACCOUNT_LOGIN_METHODS = [
  "email",
  "sms",
  "totp",
  "backup",
  "webauthn",
  "unknown",
] as const;

export type AccountLoginMethod = (typeof ACCOUNT_LOGIN_METHODS)[number];

/** Accept only the known delivery methods from the server/bridge. */
export function normalizeLoginMethod(raw: unknown): AccountLoginMethod | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return (ACCOUNT_LOGIN_METHODS as readonly string[]).includes(value)
    ? (value as AccountLoginMethod)
    : null;
}

/** The hCaptcha challenge shape returned while `state == captcha_required`. */
export interface AccountLoginCaptcha {
  sitekey: string;
  service: string;
  session_id?: string | null;
  rqdata?: string | null;
  rqtoken?: string | null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** The server's captcha challenge, or null when it cannot be rendered. */
export function normalizeCaptchaChallenge(
  raw: unknown,
): AccountLoginCaptcha | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const sitekey = stringOrNull(record.sitekey);
  if (!sitekey) return null;
  return {
    sitekey,
    service: stringOrNull(record.service) ?? "hcaptcha",
    session_id:
      stringOrNull(record.session_id) ?? stringOrNull(record.sessionId),
    rqdata: stringOrNull(record.rqdata),
    rqtoken: stringOrNull(record.rqtoken),
  };
}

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
  /** The hCaptcha challenge while `phase == "captcha"`. */
  captcha: AccountLoginCaptcha | null;
  /** How the next code is delivered, when the network says. */
  method: AccountLoginMethod | null;
  /** Masked delivery target (e.g. `j***@gmail.com`), never a full address. */
  destination: string | null;
}

export const EMPTY_LOGIN_FLOW: AccountLoginFlow = {
  phase: "start",
  detail: null,
  error: null,
  browser: null,
  captcha: null,
  method: null,
  destination: null,
};

/**
 * Server result, including fields the older web `AccountLoginResult` type did
 * not declare yet (captcha, delivery method/destination). Mobile parity.
 */
export interface AccountLoginResultInput {
  state: string;
  detail?: string | null;
  login_url?: string | null;
  user_agent?: string | null;
  cookie_domains?: string[] | null;
  captcha?: unknown;
  method?: unknown;
  destination?: unknown;
  code?: string | null;
}

export function loginPhaseFor(state: string): AccountLoginPhase {
  switch (state) {
    case "code_sent":
      return "code";
    case "password_required":
      return "password";
    case "captcha_required":
      return "captcha";
    case "browser_required":
      return "browser";
    case "connected":
      return "connected";
    case "code_invalid":
      return "code";
    case "error":
      return "error";
    default:
      return "error";
  }
}

function sanitizeLoginUrl(raw: string | undefined | null): string | null {
  return trustedSnapchatLoginUrl(raw ?? undefined);
}

function browserInfo(
  result: Pick<
    AccountLoginResultInput,
    "login_url" | "user_agent" | "cookie_domains"
  >,
): AccountLoginBrowser {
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
 *   start -> captcha_required -> code|password -> connected
 *
 * `code_invalid` keeps the code step so the user can retry; `error` is a
 * terminal failure until the user asks for a new code. A rejected Snapchat
 * cookie paste stays on the browser step so the user can correct it. The
 * captcha step is answerable, not a failure, and a malformed challenge keeps
 * the previous one so the sheet can still be retried.
 */
export function applyLoginResult(
  flow: AccountLoginFlow,
  result: AccountLoginResultInput,
): AccountLoginFlow {
  const detail = result.detail?.trim() || null;
  const method = normalizeLoginMethod(result.method);
  const destination =
    typeof result.destination === "string"
      ? result.destination.trim().slice(0, 120) || null
      : null;

  if (result.state === "captcha_required") {
    return {
      phase: "captcha",
      detail,
      error: null,
      browser: null,
      captcha: normalizeCaptchaChallenge(result.captcha) ?? flow.captcha ?? null,
      method: null,
      destination: null,
    };
  }
  if (result.state === "code_invalid") {
    return {
      phase: "code",
      detail,
      error: detail ?? flow.error,
      browser: null,
      captcha: null,
      method: method ?? flow.method ?? null,
      destination: destination ?? flow.destination ?? null,
    };
  }
  if (result.state === "error") {
    if (flow.phase === "browser") {
      return {
        ...flow,
        detail,
        error: detail ?? "Snapchat did not accept these cookies. Try again.",
        captcha: null,
        method: flow.method ?? null,
        destination: flow.destination ?? null,
      };
    }
    return {
      phase: "error",
      detail,
      error: detail,
      browser: null,
      captcha: null,
      method: null,
      destination: null,
    };
  }
  if (result.state === "browser_required") {
    return {
      phase: "browser",
      detail,
      error: null,
      browser: browserInfo(result),
      captcha: null,
      method: null,
      destination: null,
    };
  }
  return {
    phase: loginPhaseFor(result.state),
    detail,
    error: null,
    browser: null,
    captcha: null,
    method,
    destination,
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

/**
 * The captcha step is interactive through its own browser: there is nothing
 * to type, and the button exists only when the challenge is renderable.
 */
export function loginWaitsForCaptcha(flow: AccountLoginFlow): boolean {
  return flow.phase === "captcha" && flow.captcha !== null;
}

/** What the login panel offers for the current phase. */
export interface LoginPanel {
  /** Heading above the input; `failed` replaces the code prompt on error. */
  heading: "code" | "password" | "failed" | null;
  /** Which input the phase accepts, if any. */
  input: "code" | "password" | null;
  /** Offer sending (or resending) a code. */
  resend: boolean;
}

export function loginPanelFor(flow: AccountLoginFlow): LoginPanel {
  switch (flow.phase) {
    case "code":
      return { heading: "code", input: "code", resend: false };
    case "password":
      return { heading: "password", input: "password", resend: false };
    case "error":
      return { heading: "failed", input: null, resend: false };
    // The captcha has its own browser, not a text input.
    case "captcha":
      return { heading: null, input: null, resend: false };
    case "start":
      return { heading: null, input: null, resend: true };
    default:
      return { heading: null, input: null, resend: false };
  }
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

// Re-export for callers that only need the result type.
export type { AccountLoginResult };
