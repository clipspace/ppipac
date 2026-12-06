//Co-created by ai DeepSeek V4.1 Flash 1017
import { BridgeError } from "./errors.js";

/**
 * Interactive sign-in states shared by the bridge and the Rust server.
 * `password_required` means the network accepted the code but the account has
 * two-step verification; call `loginVerify` again with `password`.
 */
export type LoginState =
  | "code_sent"
  | "password_required"
  | "connected"
  | "code_invalid"
  | "error";

export interface LoginInput {
  code?: string;
  password?: string;
}

export interface LoginResult {
  state: LoginState;
  /** Human-readable hint for the UI. Never contains codes, passwords, or keys. */
  detail: string;
  /**
   * Full replacement credential blob. Only set when `state` is `connected`;
   * the server encrypts and persists it before starting the account.
   */
  credentials?: Record<string, unknown>;
}

export interface InteractiveLogin {
  loginStart(accountId: string, credentials: Record<string, unknown>): Promise<LoginResult>;
  loginVerify(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
  ): Promise<LoginResult>;
}

/** The network has no interactive sign-in flow (its `user` mode is a token). */
export class LoginNotSupportedError extends BridgeError {
  constructor(message = "login is not supported for this source") {
    super("login_not_supported", message, 400);
    this.name = "LoginNotSupportedError";
  }
}

export function loginErrorResult(detail = "sign-in failed"): LoginResult {
  return { state: "error", detail };
}
