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
const LOGIN_REJECTED_DETAIL =
  "Discord rejected the login details or requires verification — check email/password or verify in Discord";
const VERIFICATION_DETAIL =
  "Discord requires verification — check your email or verify in Discord";
const TWO_FACTOR_DETAIL = "Discord wants your 6-digit 2FA code.";

/** One sanitized nested validation error from Discord's `errors` object. */
interface DiscordFieldError {
  path: string;
  code?: string;
}

/** Discord's error code for malformed or missing form fields. */
const DISCORD_INVALID_FORM_BODY = 50035;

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
  | {
      kind: "rejected";
      /** Honest outcome for a non-captcha refusal. */
      code: "login_rejected" | "verification_required";
      detail: string;
    }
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
        return loginErrorResult(outcome.detail, outcome.code);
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
   * Discord reads it from the `X-Captcha-*` headers plus the null body field;
   * the token, rqdata and rqtoken are never placed in the body or logged.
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
        captcha_key: null,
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
          code: "captcha_rejected",
          captcha: nextChallenge,
        };
      }
      case "unreachable":
        return loginErrorResult("Discord did not answer the sign-in request");
      case "rejected":
        // Keep the challenge open so corrected credentials can be retried
        // without starting over, but report the real login problem honestly.
        return loginErrorResult(outcome.detail, outcome.code);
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
    const fieldErrors = record === null ? [] : nestedFieldErrors(record);
    const nestedCaptchaErrors = fieldErrors.filter(
      (entry) => entry.path === "captcha_key" || entry.path.startsWith("captcha_key."),
    );
    let challenge = record === null ? null : captchaChallenge(record);
    const topCaptchaErrors = record === null ? [] : captchaErrors(record);
    const errors = [
      ...topCaptchaErrors,
      ...nestedCaptchaErrors.map((entry) => (entry.code ?? entry.path).slice(0, 120)),
    ];
    const discordCode = discordErrorCode(record);
    const message = record === null ? null : str(record, "message");
    if (!response.ok) {
      // Log only Discord's error codes and nested field paths/codes:
      // captcha_rqdata/rqtoken, the solution, and field values stay out.
      this.logger.warn(
        {
          path,
          status: response.status,
          ...(discordCode !== null ? { discordCode } : {}),
          ...(errors.length > 0 ? { captchaErrors: errors } : {}),
          ...(fieldErrors.length > 0 ? { fieldErrors } : {}),
          ...(message !== null ? { discordMessage: message.slice(0, 200) } : {}),
        },
        "discord auth request refused",
      );
    }

    // A nested `errors.captcha_key` refusal still means the solved captcha was
    // rejected, even when the fresh challenge fields are absent.
    if (challenge === null && nestedCaptchaErrors.length > 0) {
      challenge = captchaChallengeFromFields(record ?? {});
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

    if (verificationRequired(message, fieldErrors)) {
      return {
        kind: "rejected",
        code: "verification_required",
        detail: VERIFICATION_DETAIL,
      };
    }
    if (
      fieldErrors.length > 0 ||
      discordCode === DISCORD_INVALID_FORM_BODY ||
      (message !== null && /invalid form body/i.test(message))
    ) {
      return {
        kind: "rejected",
        code: "login_rejected",
        detail: LOGIN_REJECTED_DETAIL,
      };
    }
    return {
      kind: "rejected",
      code: "login_rejected",
      detail: "Discord rejected that username or password",
    };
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
  return captchaChallengeFromFields(record);
}

function captchaChallengeFromFields(
  record: Record<string, unknown>,
): LoginCaptchaChallenge {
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

/** Keep only safe path-shaped keys; never include field values or messages. */
function sanitizeFieldPath(path: string): string {
  const cleaned = path.replace(/[^A-Za-z0-9_.\-]/g, "?").slice(0, 80);
  return cleaned === "" ? "?" : cleaned;
}

function sanitizeErrorCode(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const cleaned = String(value).replace(/[^A-Za-z0-9_]/g, "").slice(0, 48);
  return cleaned === "" ? undefined : cleaned;
}

/**
 * Walk Discord's nested `errors` tree and keep only sanitized paths plus
 * error codes (for example `login._errors[0].code`). Nested messages are
 * deliberately dropped because they can echo submitted values.
 */
function nestedFieldErrors(record: Record<string, unknown>): DiscordFieldError[] {
  const root = asRecord(record["errors"]);
  if (root === null) return [];
  const collected: DiscordFieldError[] = [];
  const maxEntries = 20;

  const add = (path: string, code: string | undefined): void => {
    if (collected.length >= maxEntries) return;
    const safePath = sanitizeFieldPath(path);
    collected.push(code !== undefined ? { path: safePath, code } : { path: safePath });
  };

  const walk = (node: Record<string, unknown>, prefix: string, depth: number): void => {
    if (depth > 6 || collected.length >= maxEntries) return;
    for (const [key, value] of Object.entries(node)) {
      if (collected.length >= maxEntries) return;
      const path = prefix === "" ? key : `${prefix}.${key}`;
      if (key === "_errors") {
        const entries = Array.isArray(value) ? value : [];
        for (const entry of entries) {
          if (collected.length >= maxEntries) return;
          const entryRecord = asRecord(entry);
          add(prefix === "" ? "root" : prefix, sanitizeErrorCode(entryRecord?.["code"]));
        }
        continue;
      }
      const child = asRecord(value);
      if (child !== null) {
        walk(child, path, depth + 1);
      } else if (Array.isArray(value)) {
        for (const entry of value.slice(0, 5)) {
          if (collected.length >= maxEntries) return;
          const entryRecord = asRecord(entry);
          add(path, sanitizeErrorCode(entryRecord?.["code"]));
        }
      }
    }
  };

  walk(root, "", 0);
  return collected;
}

function discordErrorCode(record: Record<string, unknown> | null): string | number | null {
  if (record === null) return null;
  const code = record["code"];
  if (typeof code === "number" && Number.isFinite(code)) return code;
  if (typeof code === "string" && code.trim() !== "") return code.trim().slice(0, 48);
  return null;
}

function verificationRequired(
  message: string | null,
  fieldErrors: DiscordFieldError[],
): boolean {
  if (message !== null && /verif|e-?mail|phone|new login|location|challenge|approv/i.test(message)) {
    return true;
  }
  return fieldErrors.some((entry) => {
    if (/verif|verify|challenge|new_login|location/i.test(entry.path)) return true;
    if (entry.code !== undefined && /VERIF|CHALLENGE|EMAIL_VERIFICATION/i.test(entry.code)) {
      return true;
    }
    return false;
  });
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
