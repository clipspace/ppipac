//Co-created by ai DeepSeek V4.1 Flash 1017

import type {
  AccountLoginResult,
  AccountLoginState,
  AccountLoginVerifyRequest,
} from "@/lib/beta";

/**
 * The dialog shows one of these steps. `start` is before any code was sent;
 * `code` and `password` accept input; `connected` means the server has stored
 * the session and started the bridge.
 */
export type AccountLoginPhase =
  | "start"
  | "code"
  | "password"
  | "connected"
  | "error";

export interface AccountLoginFlow {
  phase: AccountLoginPhase;
  /** Server-provided text, kept verbatim. */
  detail: string | null;
  /** Inline error for the user, usually the server detail. */
  error: string | null;
}

export const EMPTY_LOGIN_FLOW: AccountLoginFlow = {
  phase: "start",
  detail: null,
  error: null,
};

export function loginPhaseFor(state: AccountLoginState): AccountLoginPhase {
  switch (state) {
    case "code_sent":
      return "code";
    case "password_required":
      return "password";
    case "connected":
      return "connected";
    case "code_invalid":
      return "code";
    case "error":
      return "error";
  }
}

/**
 * Fold one server response into the dialog state machine:
 *
 *   start -> code_sent -> (password_required) -> connected
 *
 * `code_invalid` keeps the code step so the user can retry; `error` is a
 * terminal failure until the user asks for a new code.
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
    };
  }
  if (result.state === "error") {
    return { phase: "error", detail, error: detail };
  }
  return {
    phase: loginPhaseFor(result.state),
    detail,
    error: null,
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
