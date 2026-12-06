//Co-created by ai DeepSeek V4.1 Flash 1017
import type { LoggerLike } from "../events.js";
import { loginErrorResult, type LoginInput, type LoginResult } from "../login.js";
import {
  defaultTelegramUserClientFactory,
  maskPhone,
  parseTelegramUserCredentials,
  TelegramLoginFailure,
  type TelegramUserClient,
  type TelegramUserClientFactory,
} from "../adapters/telegram-user.js";

interface PendingLogin {
  client: TelegramUserClient;
  phone: string;
  phoneCodeHash: string;
  credentials: Record<string, unknown>;
  passwordRequired: boolean;
}

export interface TelegramLoginOptions {
  clientFactory?: TelegramUserClientFactory;
  logger: LoggerLike;
}

/**
 * Holds the half-authenticated gramjs clients for the split
 * `login/start` -> `login/verify` flow. Pending clients are keyed by account
 * id, never persisted, and dropped on verify success, stop, or shutdown.
 */
export class TelegramLoginManager {
  private readonly pending = new Map<string, PendingLogin>();
  private readonly factory: TelegramUserClientFactory;
  private readonly logger: LoggerLike;
  private shuttingDown = false;

  constructor(options: TelegramLoginOptions) {
    this.factory = options.clientFactory ?? defaultTelegramUserClientFactory;
    this.logger = options.logger;
  }

  async start(
    accountId: string,
    credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    if (this.shuttingDown) return loginErrorResult("bridge is shutting down");
    const parsed = parseTelegramUserCredentials(credentials);
    await this.clear(accountId);

    const client = this.factory({ apiId: parsed.apiId, apiHash: parsed.apiHash });
    try {
      await client.connect();
      const { phoneCodeHash } = await client.sendCode(parsed.phone);
      this.pending.set(accountId, {
        client,
        phone: parsed.phone,
        phoneCodeHash,
        credentials: { ...credentials },
        passwordRequired: false,
      });
      this.logger.info(
        { accountId, source: "telegram", state: "code_sent" },
        "telegram login code requested",
      );
      return {
        state: "code_sent",
        detail: `Telegram sent a code to ${maskPhone(parsed.phone)}`,
      };
    } catch (error) {
      await client.disconnect().catch(() => undefined);
      this.logger.warn(
        {
          accountId,
          source: "telegram",
          error: error instanceof Error ? error.name : "unknown",
        },
        "telegram login start failed",
      );
      return loginErrorResult("Telegram could not send a login code");
    }
  }

  async verify(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
  ): Promise<LoginResult> {
    const pending = this.pending.get(accountId);
    if (pending === undefined) {
      return loginErrorResult(
        "no Telegram login is in progress; request a new login code",
      );
    }

    const password = input.password?.trim();
    const code = input.code?.trim();
    const passwordStep =
      pending.passwordRequired ||
      (password !== undefined && password !== "" && code === undefined);

    if (passwordStep) {
      if (password === undefined || password === "") {
        return {
          state: "password_required",
          detail: "Two-step verification is on.",
        };
      }
      const failure = await this.submitPassword(accountId, pending, password);
      if (failure !== null) return failure;
    } else {
      if (code === undefined || code === "") {
        return { state: "code_invalid", detail: "a Telegram login code is required" };
      }
      const failure = await this.submitCode(accountId, pending, code);
      if (failure !== null) return failure;
    }

    const session = pending.client.saveSession();
    await pending.client.disconnect().catch(() => undefined);
    this.pending.delete(accountId);
    this.logger.info(
      { accountId, source: "telegram", state: "connected" },
      "telegram user login completed",
    );
    return {
      state: "connected",
      detail: "Signed in to Telegram",
      credentials: {
        ...pending.credentials,
        ...credentials,
        mode: "user",
        session,
      },
    };
  }

  /** Disconnect a pending half-authenticated client for an account. */
  async clear(accountId: string): Promise<void> {
    const pending = this.pending.get(accountId);
    if (pending === undefined) return;
    this.pending.delete(accountId);
    await pending.client.disconnect().catch(() => undefined);
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const pending = [...this.pending.values()];
    this.pending.clear();
    await Promise.all(
      pending.map((entry) => entry.client.disconnect().catch(() => undefined)),
    );
  }

  private async submitCode(
    accountId: string,
    pending: PendingLogin,
    code: string,
  ): Promise<LoginResult | null> {
    try {
      await pending.client.signIn(pending.phone, pending.phoneCodeHash, code);
      return null;
    } catch (error) {
      if (error instanceof TelegramLoginFailure) {
        if (error.kind === "password_required") {
          pending.passwordRequired = true;
          return {
            state: "password_required",
            detail: "Two-step verification is on.",
          };
        }
        if (error.kind === "code_invalid") {
          return {
            state: "code_invalid",
            detail: "Telegram rejected the login code or it expired",
          };
        }
      }
      await this.clear(accountId);
      return loginErrorResult("Telegram sign-in failed");
    }
  }

  private async submitPassword(
    accountId: string,
    pending: PendingLogin,
    password: string,
  ): Promise<LoginResult | null> {
    try {
      await pending.client.checkPassword(password);
      return null;
    } catch (error) {
      if (error instanceof TelegramLoginFailure) {
        if (error.kind === "password_invalid") {
          return {
            state: "code_invalid",
            detail: "Two-step verification password is incorrect",
          };
        }
      }
      await this.clear(accountId);
      return loginErrorResult("Telegram sign-in failed");
    }
  }
}
