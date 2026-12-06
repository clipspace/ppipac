//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  IgChallengeWrongCodeError,
  IgCheckpointError,
  IgLoginBadPasswordError,
  IgLoginInvalidUserError,
  IgLoginTwoFactorRequiredError,
} from "instagram-private-api";

import type { LoggerLike } from "../events.js";
import {
  loginErrorResult,
  type LoginInput,
  type LoginResult,
} from "../login.js";
import {
  defaultInstagramClientFactory,
  type InstagramClient,
  type InstagramClientFactory,
} from "./client.js";

interface PendingLogin {
  ig: InstagramClient;
  username: string;
  password: string;
  /** Set when Instagram asked for a 2FA code. */
  twoFactorIdentifier: string | null;
  verificationMethod: string;
  /** Set when the account hit a checkpoint/security review instead. */
  checkpoint: boolean;
}

interface TwoFactorInfo {
  identifier: string;
  method: string;
  target: string | null;
}

function twoFactorInfo(error: unknown): TwoFactorInfo | null {
  if (!(error instanceof IgLoginTwoFactorRequiredError)) return null;
  const body = error.response.body as unknown as {
    two_factor_info?: {
      two_factor_identifier?: unknown;
      sms_two_factor_on?: unknown;
      totp_two_factor_on?: unknown;
      obfuscated_phone_number?: unknown;
    };
  };
  const info = body.two_factor_info;
  if (info === undefined || typeof info.two_factor_identifier !== "string") {
    return null;
  }
  const method = info.totp_two_factor_on === true ? "3" : "1";
  const target =
    typeof info.obfuscated_phone_number === "string"
      ? info.obfuscated_phone_number
      : null;
  return { identifier: info.two_factor_identifier, method, target };
}

/**
 * Turns a private-API failure into copy a person can act on. The raw error is
 * never returned: Meta's payloads can echo the username and request data.
 */
function describeFailure(error: unknown): string {
  if (error instanceof IgLoginBadPasswordError) {
    return "Instagram rejected that password.";
  }
  if (error instanceof IgLoginInvalidUserError) {
    return "Instagram did not recognise that username.";
  }
  if (error instanceof IgCheckpointError) {
    return "Instagram wants a security check. Open Instagram on your phone, approve the login, then press Retry.";
  }
  if (error instanceof IgChallengeWrongCodeError) {
    return "That security code was not accepted.";
  }
  return "Instagram sign-in failed. Try again in a minute.";
}

function serializeState(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * Owns the short-lived `IgApiClient` between `login/start` and `login/verify`.
 * Nothing is written to disk; the Rust server holds the encrypted credentials.
 */
export class InstagramLoginManager {
  private readonly logger: LoggerLike;
  private readonly clientFactory: InstagramClientFactory;
  private readonly pending = new Map<string, PendingLogin>();

  constructor(options: {
    logger: LoggerLike;
    clientFactory?: InstagramClientFactory;
  }) {
    this.logger = options.logger;
    this.clientFactory = options.clientFactory ?? defaultInstagramClientFactory;
  }

  async start(
    accountId: string,
    credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    const username = text(credentials["username"]);
    const password = text(credentials["password"]);
    if (username === null || password === null) {
      return loginErrorResult("Enter the Instagram username and password.");
    }

    this.pending.delete(accountId);
    const ig = this.clientFactory();
    try {
      // Stable device data is part of the serialized state and reduces the
      // number of checkpoints on later logins.
      ig.state.generateDevice(username);
      const user = await ig.account.login(username, password);
      return await this.finish(accountId, ig, credentials, username, password, {
        pk: user.pk,
        username: user.username,
        full_name: user.full_name,
      });
    } catch (error) {
      const twoFactor = twoFactorInfo(error);
      if (twoFactor !== null) {
        this.pending.set(accountId, {
          ig,
          username,
          password,
          twoFactorIdentifier: twoFactor.identifier,
          verificationMethod: twoFactor.method,
          checkpoint: false,
        });
        const target =
          twoFactor.target === null ? "your authenticator app or phone" : twoFactor.target;
        return {
          state: "code_sent",
          detail: `Instagram sent a two-factor code to ${target}. Enter it to finish signing in.`,
        };
      }

      if (error instanceof IgCheckpointError) {
        const challenge = await this.tryChallenge(ig);
        if (challenge !== null && challenge.kind === "connected") {
          try {
            const user = await ig.account.currentUser();
            return await this.finish(
              accountId,
              ig,
              credentials,
              username,
              password,
              {
                pk: user.pk,
                username: user.username,
                full_name: user.full_name,
              },
            );
          } catch (inner) {
            return loginErrorResult(describeFailure(inner));
          }
        }
        if (challenge !== null) {
          this.pending.set(accountId, {
            ig,
            username,
            password,
            twoFactorIdentifier: null,
            verificationMethod: "1",
            checkpoint: true,
          });
          return { state: "code_sent", detail: challenge.detail };
        }
        return loginErrorResult(describeFailure(error));
      }

      this.pending.delete(accountId);
      this.logger.info(
        { accountId, error: error instanceof Error ? error.name : "unknown" },
        "Instagram user login failed",
      );
      return loginErrorResult(describeFailure(error));
    }
  }

  async verify(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
  ): Promise<LoginResult> {
    const pending = this.pending.get(accountId);
    if (pending === undefined) {
      return loginErrorResult("Start the sign-in again to get a new code.");
    }
    const code = input.code?.trim() || input.password?.trim() || "";
    if (code === "") {
      return { state: "code_invalid", detail: "Enter the code Instagram sent you." };
    }

    try {
      if (pending.twoFactorIdentifier !== null) {
        await pending.ig.account.twoFactorLogin({
          username: pending.username,
          verificationCode: code,
          twoFactorIdentifier: pending.twoFactorIdentifier,
          verificationMethod: pending.verificationMethod,
          trustThisDevice: "1",
        });
      } else {
        await pending.ig.challenge.sendSecurityCode(code);
      }
      const user = await pending.ig.account.currentUser();
      return await this.finish(
        accountId,
        pending.ig,
        credentials,
        pending.username,
        pending.password,
        {
          pk: user.pk,
          username: user.username,
          full_name: user.full_name,
        },
      );
    } catch (error) {
      if (error instanceof IgChallengeWrongCodeError) {
        return { state: "code_invalid", detail: describeFailure(error) };
      }
      this.pending.delete(accountId);
      this.logger.info(
        { accountId, error: error instanceof Error ? error.name : "unknown" },
        "Instagram user login verification failed",
      );
      return loginErrorResult(describeFailure(error));
    }
  }

  clear(accountId: string): void {
    this.pending.delete(accountId);
  }

  shutdown(): void {
    this.pending.clear();
  }

  /**
   * Ask Instagram to send a checkpoint code. Returns the hint for the UI, or
   * null when the account needs to approve the login in the app instead.
   */
  private async tryChallenge(
    ig: InstagramClient,
  ): Promise<{ kind: "connected" } | { kind: "code"; detail: string } | null> {
    try {
      const state = await ig.challenge.auto();
      if (state.action === "close") {
        // Instagram already accepted the login; finish without a code.
        return { kind: "connected" };
      }
      return {
        kind: "code",
        detail:
          "Instagram sent a security code. Enter it to finish signing in. If no code arrives, approve the login in the Instagram app and retry.",
      };
    } catch {
      return null;
    }
  }

  private async finish(
    accountId: string,
    ig: InstagramClient,
    credentials: Record<string, unknown>,
    username: string,
    password: string,
    user: { pk: number; username: string; full_name: string },
  ): Promise<LoginResult> {
    this.pending.delete(accountId);
    let session: unknown;
    try {
      session = await ig.state.serialize();
    } catch (error) {
      this.logger.warn(
        { accountId, error: error instanceof Error ? error.name : "unknown" },
        "could not serialize the Instagram session",
      );
      return loginErrorResult("Instagram signed in, but the session could not be saved.");
    }
    const displayName =
      user.full_name.trim() === "" ? user.username : user.full_name.trim();
    return {
      state: "connected",
      detail: `Signed in as @${user.username}.`,
      credentials: {
        ...credentials,
        mode: "user",
        username,
        password,
        session: serializeState(session),
        ig_user_id: String(user.pk),
        display_name: displayName,
      },
    };
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
