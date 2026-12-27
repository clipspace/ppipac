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
  | "captcha_required"
  | "connected"
  | "code_invalid"
  | "error";

/**
 * What the app's in-app browser needs to render a captcha. `rqdata` and
 * `rqtoken` are handed to the widget, never logged, and never written to disk.
 */
export interface LoginCaptchaChallenge {
  sitekey: string;
  service: string;
  session_id?: string;
  rqdata?: string;
  rqtoken?: string;
}

export interface LoginInput {
  code?: string;
  password?: string;
  /** Token the captcha widget produced; sent back to the network once. */
  captcha?: string;
}

export type LoginMethod =
  | "email"
  | "sms"
  | "totp"
  | "backup"
  | "webauthn"
  | "unknown";

export interface LoginResult {
  state: LoginState;
  /** Human-readable hint for the UI. Never contains codes, passwords, or keys. */
  detail: string;
  /**
   * Stable machine-readable outcome code for UI mapping, e.g.
   * `captcha_rejected`, `login_rejected`, `verification_required`.
   */
  code?: string;
  /**
   * Where the next code comes from when the network tells us: an
   * authenticator app (`totp`), SMS, email, a backup code or a security key.
   */
  method?: LoginMethod;
  /** Masked delivery target (e.g. `j***@gmail.com`), never the full address. */
  destination?: string;
  /**
   * Full replacement credential blob. Only set when `state` is `connected`;
   * the server encrypts and persists it before starting the account.
   */
  credentials?: Record<string, unknown>;
  /** Challenge to render when `state` is `captcha_required`. */
  captcha?: LoginCaptchaChallenge;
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

export function loginErrorResult(detail = "sign-in failed", code?: string): LoginResult {
  return {
    state: "error",
    detail,
    ...(code !== undefined ? { code } : {}),
  };
}
