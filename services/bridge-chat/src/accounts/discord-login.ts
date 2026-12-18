//Co-created by ai DeepSeek V4.1 Flash 1017
import type { LoggerLike } from "../events.js";
import {
  loginErrorResult,
  type LoginCaptchaChallenge,
  type LoginInput,
  type LoginMethod,
  type LoginResult,
} from "../login.js";
import { asRecord, str } from "../util.js";

const AUTH_BASE = "https://discord.com/api/v9/auth";
/** Discord's auth endpoints answer a normal browser, not a bot client. */
const DISCORD_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CAPTCHA_DETAIL = "Discord wants a captcha; solve it to finish signing in.";
const CAPTCHA_REJECTED_DETAIL = "Discord rejected that captcha; try again";
const TWO_FACTOR_DETAIL = "Discord wants your 6-digit 2FA code.";

/**
 * A half-finished password sign-in. Either Discord asked for a 2FA code, or it
 * asked for a captcha the app solves in its own browser. Memory only.
 */
type PendingPasswordLogin =
  | {
      kind: "mfa";
      /** Discord hands out this ticket together with the 2FA challenge. */
      ticket: string;
    }
  | { kind: "captcha"; challenge: LoginCaptchaChallenge };

export interface DiscordPasswordLoginOptions {
  logger: LoggerLike;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

/** One auth call, normalized so a refusal can never surface as a success. */
type AuthOutcome =
  | { kind: "token"; token: string }
  | {
      kind: "mfa";
      ticket: string;
      method: LoginMethod;
      /** Only set when Discord (or the network) supplied a masked target. */
      destination?: string;
    }
  | {
      kind: "captcha";
      challenge: LoginCaptchaChallenge;
      /** Discord's `captcha_key` errors, for logs and rejection wording. */
      errors: string[];
    }
  | { kind: "rejected" }
  | { kind: "unreachable" };

/**
 * Username + password sign-in for Discord, with the 6-digit 2FA code as a
 * second step. The exchange happens once and only the resulting user token is
 * returned to the caller, so the password never reaches disk.
 *
 * Pending challenges live in memory by account id and are dropped on success,
 * stop, logout, or shutdown.
 */
export class DiscordPasswordLoginManager {
  private readonly pending = new Map<string, PendingPasswordLogin>();
  private readonly fetchImpl: typeof fetch;
  private readonly logger: LoggerLike;
  private shuttingDown = false;

  constructor(options: DiscordPasswordLoginOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger;
  }

  async start(
    accountId: string,
    credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    if (this.shuttingDown) return loginErrorResult("bridge is shutting down");
    // A new attempt supersedes whatever challenge was still open.
    this.clear(accountId);

    const login = str(credentials, "username")?.trim();
    const password = str(credentials, "password") ?? "";
    if (login === undefined || login === "" || password === "") {
      return loginErrorResult("Discord username and password are required");
    }

    const outcome = await this.post("/login", {
      login,
      password,
      captcha_key: null,
      undeclared: true,
      login_source: null,
      gift_code_sku_id: null,
    });

    switch (outcome.kind) {
      case "token":
        return this.connected(accountId, outcome.token);
      case "mfa":
        this.pending.set(accountId, { kind: "mfa", ticket: outcome.ticket });
        this.logger.info(
          { accountId, source: "discord", state: "code_sent" },
          "discord login needs a 2fa code",
        );
        return codeSentResult(outcome);
      case "captcha":
        this.pending.set(accountId, { kind: "captcha", challenge: outcome.challenge });
        this.logger.info(
          { accountId, source: "discord", state: "captcha_required" },
          "discord login needs a captcha",
        );
        return {
          state: "captcha_required",
          detail: CAPTCHA_DETAIL,
          captcha: outcome.challenge,
        };
      case "unreachable":
        return loginErrorResult("Discord did not answer the sign-in request");
      case "rejected":
        return loginErrorResult("Discord rejected that username or password");
    }
  }

  async verify(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
  ): Promise<LoginResult> {
    const pending = this.pending.get(accountId);
    if (pending === undefined) {
      return loginErrorResult("no Discord login is in progress; sign in again");
    }
    if (pending.kind === "captcha") {
      return this.verifyCaptcha(accountId, credentials, input, pending.challenge);
    }

    const code = input.code?.trim() ?? "";
    if (code === "") {
      return { state: "code_invalid", detail: "a 6-digit Discord 2FA code is required" };
    }

    const outcome = await this.post("/mfa/totp", {
      code,
      ticket: pending.ticket,
      login_source: null,
      gift_code_sku_id: null,
    });

    switch (outcome.kind) {
      case "token":
        this.pending.delete(accountId);
        return this.connected(accountId, outcome.token);
      case "mfa":
        // Discord rotates the ticket on a wrong code; keep the challenge open
        // so the person can simply retype the six digits.
        pending.ticket = outcome.ticket;
        return { state: "code_invalid", detail: "Discord rejected that 2FA code" };
      case "captcha":
        this.pending.set(accountId, { kind: "captcha", challenge: outcome.challenge });
        return {
          state: "captcha_required",
          detail: CAPTCHA_DETAIL,
          captcha: outcome.challenge,
        };
      case "unreachable":
        return loginErrorResult("Discord did not answer the sign-in request");
      case "rejected":
        return { state: "code_invalid", detail: "Discord rejected that 2FA code" };
    }
  }

  /**
   * Retry the password sign-in with the token the captcha widget produced.
   * Discord reads it from the `X-Captcha-*` headers; the deprecated body
   * fields are not sent. The token, rqdata and rqtoken are never logged.
   */
  private async verifyCaptcha(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
    challenge: LoginCaptchaChallenge,
  ): Promise<LoginResult> {
    const token = input.captcha?.trim() ?? "";
    if (token === "") {
      return {
        state: "captcha_required",
        detail: "solve the Discord captcha to continue",
        captcha: challenge,
      };
    }

    const login = str(credentials, "username")?.trim();
    const password = str(credentials, "password") ?? "";
    if (login === undefined || login === "" || password === "") {
      this.clear(accountId);
      return loginErrorResult("Discord username and password are required");
    }

    const outcome = await this.post(
      "/login",
      {
        login,
        password,
        undeclared: true,
        login_source: null,
        gift_code_sku_id: null,
      },
      captchaHeaders(challenge, token),
    );

    switch (outcome.kind) {
      case "token":
        return this.connected(accountId, outcome.token);
      case "mfa":
        this.pending.set(accountId, { kind: "mfa", ticket: outcome.ticket });
        return codeSentResult(outcome);
      case "captcha": {
        // Discord wants another captcha after the solved one; the fresh
        // challenge must replace the old rqdata/rqtoken for the next retry.
        const nextChallenge =
          outcome.challenge.sitekey !== "" ? outcome.challenge : challenge;
        this.pending.set(accountId, { kind: "captcha", challenge: nextChallenge });
        this.logger.warn(
          {
            accountId,
            source: "discord",
            state: "captcha_rejected",
            captchaErrors: outcome.errors,
          },
          "discord rejected the solved captcha",
        );
        return {
          state: "captcha_required",
          detail: CAPTCHA_REJECTED_DETAIL,
          captcha: nextChallenge,
        };
      }
      case "unreachable":
        return loginErrorResult("Discord did not answer the sign-in request");
      case "rejected":
        // Keep the challenge open so a mistyped password or a stale token can
        // be retried without starting over.
        return {
          state: "captcha_required",
          detail: CAPTCHA_REJECTED_DETAIL,
          captcha: challenge,
        };
    }
  }

  /** Forget a half-finished challenge; safe to call for any account. */
  clear(accountId: string): void {
    this.pending.delete(accountId);
  }

  shutdown(): void {
    this.shuttingDown = true;
    this.pending.clear();
  }

  private connected(accountId: string, token: string): LoginResult {
    this.pending.delete(accountId);
    this.logger.info(
      { accountId, source: "discord", state: "connected" },
      "discord user login completed",
    );
    // Only the session token is stored; the password is not part of the blob.
    return {
      state: "connected",
      detail: "Signed in to Discord",
      credentials: { mode: "user", user_token: token },
    };
  }

  private async post(
    path: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<AuthOutcome> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${AUTH_BASE}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": DISCORD_USER_AGENT,
          ...headers,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return { kind: "unreachable" };
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const record = asRecord(payload);
    const challenge = record === null ? null : captchaChallenge(record);
    const errors = record === null ? [] : captchaErrors(record);
    if (!response.ok) {
      // Log only Discord's error codes: captcha_rqdata/rqtoken and the
      // solution stay out of the logs.
      const message = str(record, "message");
      this.logger.warn(
        {
          path,
          status: response.status,
          ...(errors.length > 0 ? { captchaErrors: errors } : {}),
          ...(message !== null ? { discordMessage: message.slice(0, 200) } : {}),
        },
        "discord auth request refused",
      );
    }

    // Discord answers with `captcha_key` and no token when it wants a captcha.
    if (challenge !== null) return { kind: "captcha", challenge, errors };

    const token = str(record, "token")?.trim() ?? "";
    if (response.ok && token !== "") return { kind: "token", token };

    const ticket = str(record, "ticket")?.trim() ?? "";
    if (response.ok && record !== null && record["mfa"] === true && ticket !== "") {
      const method = discordMfaMethod(record);
      const destination = discordMfaDestination(record, method);
      return {
        kind: "mfa",
        ticket,
        method,
        ...(destination !== undefined ? { destination } : {}),
      };
    }
    return { kind: "rejected" };
  }
}

/**
 * Discord's MFA login response carries booleans (`totp`, `sms`, `backup`) and
 * sometimes a WebAuthn challenge, but no masked email or phone. The bridge's
 * verify step posts the entered code to `/auth/mfa/totp`, so TOTP (the
 * authenticator app) is preferred when both it and SMS are enabled.
 */
function discordMfaMethod(record: Record<string, unknown>): LoginMethod {
  if (record["totp"] === true) return "totp";
  if (
    record["email"] === true ||
    nonEmptyString(record["masked_email"]) !== null ||
    nonEmptyString(record["email"]) !== null
  ) {
    return "email";
  }
  if (
    record["sms"] === true ||
    nonEmptyString(record["masked_phone"]) !== null ||
    nonEmptyString(record["phone"]) !== null
  ) {
    return "sms";
  }
  if (record["backup"] === true) return "backup";
  if (record["webauthn"] !== undefined && record["webauthn"] !== null) {
    return "webauthn";
  }
  return "unknown";
}

function discordMfaDestination(
  record: Record<string, unknown>,
  method: LoginMethod,
): string | undefined {
  if (method === "email") {
    const value =
      nonEmptyString(record["masked_email"]) ?? nonEmptyString(record["email"]);
    return value === null ? undefined : maskEmail(value);
  }
  if (method === "sms") {
    const value =
      nonEmptyString(record["masked_phone"]) ?? nonEmptyString(record["phone"]);
    return value === null ? undefined : maskPhone(value);
  }
  return undefined;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Mask a full email address before it leaves the bridge; keep a mask intact. */
function maskEmail(value: string): string | undefined {
  const trimmed = value.trim().slice(0, 200);
  if (trimmed === "" || trimmed.includes("*") || trimmed.includes("…")) {
    return trimmed === "" ? undefined : trimmed;
  }
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return undefined;
  return `${trimmed[0]}***${trimmed.slice(at)}`;
}

/** Keep only the start and end of a phone number, never the full number. */
function maskPhone(value: string): string | undefined {
  const trimmed = value.trim().slice(0, 40);
  if (trimmed === "" || trimmed.includes("*") || trimmed.includes("…")) {
    return trimmed === "" ? undefined : trimmed;
  }
  if (trimmed.length < 6) return undefined;
  return `${trimmed.slice(0, 3)} *** ${trimmed.slice(-3)}`;
}

function codeSentResult(outcome: {
  method: LoginMethod;
  destination?: string;
}): LoginResult {
  return {
    state: "code_sent",
    detail: TWO_FACTOR_DETAIL,
    method: outcome.method,
    ...(outcome.destination !== undefined
      ? { destination: outcome.destination }
      : {}),
  };
}

/**
 * Discord's 400 body: `captcha_key` plus everything the widget needs. The
 * session/rq values are optional and stay in memory with the challenge.
 */
function captchaChallenge(record: Record<string, unknown>): LoginCaptchaChallenge | null {
  const key = record["captcha_key"];
  if (key === undefined || key === null) return null;
  const challenge: LoginCaptchaChallenge = {
    sitekey: str(record, "captcha_sitekey") ?? "",
    service: str(record, "captcha_service") ?? "hcaptcha",
  };
  const sessionId = str(record, "captcha_session_id");
  if (sessionId !== null && sessionId !== "") challenge.session_id = sessionId;
  const rqdata = str(record, "captcha_rqdata");
  if (rqdata !== null && rqdata !== "") challenge.rqdata = rqdata;
  const rqtoken = str(record, "captcha_rqtoken");
  if (rqtoken !== null && rqtoken !== "") challenge.rqtoken = rqtoken;
  return challenge;
}

function captchaErrors(record: Record<string, unknown>): string[] {
  const key = record["captcha_key"];
  const values = Array.isArray(key) ? key : [key];
  return values
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.slice(0, 120))
    .slice(0, 10);
}

/** Headers Discord reads on the retry; the body form is deprecated. */
function captchaHeaders(
  challenge: LoginCaptchaChallenge,
  token: string,
): Record<string, string> {
  const headers: Record<string, string> = { "x-captcha-key": token };
  if (challenge.session_id !== undefined) {
    headers["x-captcha-session-id"] = challenge.session_id;
  }
  if (challenge.rqtoken !== undefined) {
    headers["x-captcha-rqtoken"] = challenge.rqtoken;
  }
  return headers;
}
