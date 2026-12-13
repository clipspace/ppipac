//Co-created by ai DeepSeek V4.1 Flash 1017
import type { LoggerLike } from "../events.js";
import { loginErrorResult, type LoginInput, type LoginResult } from "../login.js";
import { asRecord, str } from "../util.js";

const AUTH_BASE = "https://discord.com/api/v9/auth";
/** Discord's auth endpoints answer a normal browser, not a bot client. */
const DISCORD_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CAPTCHA_DETAIL =
  "Discord wants a captcha from this server. Use the QR code instead.";
const TWO_FACTOR_DETAIL = "Discord wants your 6-digit 2FA code.";

interface PendingPasswordLogin {
  /** Discord hands out this ticket together with the 2FA challenge. */
  ticket: string;
}

export interface DiscordPasswordLoginOptions {
  logger: LoggerLike;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

/** One auth call, normalized so a refusal can never surface as a success. */
type AuthOutcome =
  | { kind: "token"; token: string }
  | { kind: "mfa"; ticket: string }
  | { kind: "captcha" }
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
        this.pending.set(accountId, { ticket: outcome.ticket });
        this.logger.info(
          { accountId, source: "discord", state: "code_sent" },
          "discord login needs a 2fa code",
        );
        return { state: "code_sent", detail: TWO_FACTOR_DETAIL };
      case "captcha":
        return loginErrorResult(CAPTCHA_DETAIL);
      case "unreachable":
        return loginErrorResult("Discord did not answer the sign-in request");
      case "rejected":
        return loginErrorResult("Discord rejected that username or password");
    }
  }

  async verify(
    accountId: string,
    _credentials: Record<string, unknown>,
    input: LoginInput,
  ): Promise<LoginResult> {
    const pending = this.pending.get(accountId);
    if (pending === undefined) {
      return loginErrorResult("no Discord login is in progress; sign in again");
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
        this.clear(accountId);
        return loginErrorResult(CAPTCHA_DETAIL);
      case "unreachable":
        return loginErrorResult("Discord did not answer the sign-in request");
      case "rejected":
        return { state: "code_invalid", detail: "Discord rejected that 2FA code" };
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

  private async post(path: string, body: Record<string, unknown>): Promise<AuthOutcome> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${AUTH_BASE}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": DISCORD_USER_AGENT,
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

    // Discord answers with `captcha_key` and no token when it wants a captcha;
    // reporting that honestly is the only option on a server without a browser.
    if (record !== null && record["captcha_key"] !== undefined && record["captcha_key"] !== null) {
      return { kind: "captcha" };
    }

    const token = str(record, "token")?.trim() ?? "";
    if (response.ok && token !== "") return { kind: "token", token };

    const ticket = str(record, "ticket")?.trim() ?? "";
    if (response.ok && record !== null && record["mfa"] === true && ticket !== "") {
      return { kind: "mfa", ticket };
    }
    return { kind: "rejected" };
  }
}
