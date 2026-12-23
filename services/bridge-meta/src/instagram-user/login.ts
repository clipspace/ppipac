//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  IgActionSpamError,
  IgChallengeWrongCodeError,
  IgCheckpointError,
  IgLoginBadPasswordError,
  IgLoginInvalidUserError,
  IgLoginRequiredError,
  IgLoginTwoFactorRequiredError,
  IgNetworkError,
  IgNotFoundError,
} from "instagram-private-api";

import type { LoggerLike } from "../events.js";
import {
  loginErrorResult,
  type LoginInput,
  type LoginResult,
} from "../login.js";
import {
  applyInstagramAndroidProfile,
  applyInstagramRequestTimeout,
  defaultInstagramClientFactory,
  instagramSelfUser,
  instagramValidateSession,
  syncInstagramAuthorizationFromCookies,
  type InstagramClient,
  type InstagramClientFactory,
} from "./client.js";
import {
  hasWebSession,
  readWebSession,
  webSessionAuthorization,
  type WebSessionCookies,
} from "./web-session.js";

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

interface FailureResponse {
  statusCode?: unknown;
  headers?: unknown;
  body?: unknown;
}

function failureResponse(error: unknown): FailureResponse | null {
  if (typeof error !== "object" || error === null) return null;
  const response = (error as { response?: unknown }).response;
  if (typeof response !== "object" || response === null) return null;
  return response as FailureResponse;
}

function httpStatus(error: unknown): number | null {
  const status = failureResponse(error)?.statusCode;
  return typeof status === "number" ? status : null;
}

function bodyMessage(error: unknown): string | null {
  const body = failureResponse(error)?.body;
  if (typeof body !== "object" || body === null) return null;
  const message = (body as { message?: unknown }).message;
  return typeof message === "string" && message.trim() !== ""
    ? message.trim()
    : null;
}

function headerValue(headers: unknown, name: string): string | null {
  if (typeof headers !== "object" || headers === null) return null;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  }
  return null;
}

function retryAfterSeconds(error: unknown): number | null {
  const raw = headerValue(failureResponse(error)?.headers, "retry-after");
  if (raw === null) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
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
  if (error instanceof IgNotFoundError) {
    const status = httpStatus(error) ?? 404;
    return `Instagram refused the sign-in (HTTP ${status}). The private Instagram API this app uses no longer accepts logins.`;
  }
  if (error instanceof IgNetworkError) {
    return "Could not reach Instagram. Check your connection.";
  }
  const status = httpStatus(error);
  if (status === 429 || error instanceof IgActionSpamError) {
    const retryAfter = retryAfterSeconds(error);
    return retryAfter === null
      ? "Rate-limited by Instagram."
      : `Rate-limited by Instagram. Retry in ${retryAfter}s.`;
  }
  const name = error instanceof Error ? error.name : "unknown";
  return `Instagram sign-in failed (${name}${status === null ? "" : `, HTTP ${status}`}).`;
}

/**
 * A web session that Instagram no longer accepts is not a mystery failure: the
 * cookies expired or were signed out, and only a fresh browser sign-in helps.
 *
 * A 200 is the confusing one: Instagram answers a logged-out browser request
 * with its HTML login/checkpoint page, and the private API throws
 * `IgResponseError` because it expected JSON. The status alone says "success",
 * so the message has to explain that the session, not the request, is the
 * problem.
 */
function describeWebSessionFailure(error: unknown): string {
  const status = httpStatus(error);
  if (status === 200) {
    return "Instagram did not accept that session - it looks like you are not signed in in the browser. Sign in on Instagram's page, then try again.";
  }
  if (
    error instanceof IgLoginRequiredError ||
    status === 401 ||
    status === 403
  ) {
    return "Instagram rejected the browser session. The cookies have expired or were signed out; sign in to Instagram in ppipac again.";
  }
  if (error instanceof IgCheckpointError) {
    return "Instagram wants a security check for this session. Finish it in the browser in ppipac, then try again.";
  }
  if (error instanceof IgNetworkError) {
    return "Could not reach Instagram. Check your connection.";
  }
  return describeFailure(error);
}

const IG_COOKIE_HOST = "https://www.instagram.com/";

interface CookieJarLike {
  setCookie?: (
    cookie: string,
    url: string,
    callback: (error: Error | null) => void,
  ) => void;
  setCookieSync?: (cookie: string, url: string) => unknown;
}

/**
 * Put the browser cookies into the client's jar. The jar is a tough-cookie
 * instance, so the synchronous setter exists in production; the callback form
 * is the fallback (and what older versions expose).
 */
async function applyWebCookies(
  ig: InstagramClient,
  cookies: WebSessionCookies,
): Promise<void> {
  const jar = ig.state.cookieJar as unknown as CookieJarLike;
  const pairs: Array<[string, string]> = [
    ["sessionid", cookies.sessionid],
    ["ds_user_id", cookies.ds_user_id],
    ["csrftoken", cookies.csrftoken],
  ];
  if (cookies.mid !== null) pairs.push(["mid", cookies.mid]);
  if (cookies.ig_did !== null) pairs.push(["ig_did", cookies.ig_did]);
  if (cookies.rur !== null) pairs.push(["rur", cookies.rur]);

  for (const [name, value] of pairs) {
    const cookie = `${name}=${value}; Domain=.instagram.com; Path=/; Secure; HttpOnly; SameSite=Lax`;
    if (jar.setCookieSync !== undefined) {
      jar.setCookieSync(cookie, IG_COOKIE_HOST);
      continue;
    }
    if (jar.setCookie === undefined) {
      throw new Error("the Instagram client has no cookie jar");
    }
    await new Promise<void>((resolve, reject) => {
      jar.setCookie?.(cookie, IG_COOKIE_HOST, (error) =>
        error === null ? resolve() : reject(error),
      );
    });
  }
}

/**
 * Log-safe fields for a failed sign-in: the error name, the HTTP status and a
 * short body message. Never the raw body, headers or credentials.
 */
function failureLogFields(error: unknown): {
  error: string;
  status?: number;
  message?: string;
} {
  const fields: { error: string; status?: number; message?: string } = {
    error: error instanceof Error ? error.name : "unknown",
  };
  const status = httpStatus(error);
  if (status !== null) fields.status = status;
  const message = bodyMessage(error);
  if (message !== null) {
    fields.message =
      message.length > 200 ? `${message.slice(0, 200)}…` : message;
  }
  return fields;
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
  private readonly requestTimeoutMs: number;
  private readonly pending = new Map<string, PendingLogin>();

  constructor(options: {
    logger: LoggerLike;
    clientFactory?: InstagramClientFactory;
    requestTimeoutMs?: number;
  }) {
    this.logger = options.logger;
    this.clientFactory = options.clientFactory ?? defaultInstagramClientFactory;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  }

  async start(
    accountId: string,
    credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    if (hasWebSession(credentials)) {
      return this.startWebSession(accountId, credentials);
    }
    const username = text(credentials["username"]);
    const password = text(credentials["password"]);
    if (username === null || password === null) {
      return loginErrorResult("Enter the Instagram username and password.");
    }

    this.pending.delete(accountId);
    const ig = this.clientFactory();
    applyInstagramRequestTimeout(ig, this.requestTimeoutMs);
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
        { accountId, ...failureLogFields(error) },
        "Instagram user login failed",
      );
      return loginErrorResult(describeFailure(error));
    }
  }

  /**
   * Sign in with the cookies a real browser produced. The browser already
   * solved Instagram's captcha/challenge, so this only rebuilds the device
   * fingerprint, fills the cookie jar and proves the session works.
   */
  private async startWebSession(
    accountId: string,
    credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    this.pending.delete(accountId);
    let cookies: WebSessionCookies;
    try {
      cookies = readWebSession(credentials);
    } catch (error) {
      return loginErrorResult(
        error instanceof Error
          ? error.message
          : "The Instagram browser session is incomplete.",
      );
    }

    const ig = this.clientFactory();
    applyInstagramRequestTimeout(ig, this.requestTimeoutMs);
    try {
      // The device fingerprint stays stable across restarts; ds_user_id is
      // available even when the account has no username yet.
      ig.state.generateDevice(cookies.ds_user_id);
      applyInstagramAndroidProfile(ig);
      await applyWebCookies(ig, cookies);
      ig.state.authorization = webSessionAuthorization(cookies);
      // Validate against an authenticated endpoint before trusting public
      // profile data, which answers even for a signed-out session.
      await instagramValidateSession(ig);
      // Validation itself can rotate cookies. Rebuild the IGT:2 header from
      // the current jar and materialize the rotated state before asking who is
      // signed in, so the persisted session matches the validated cookies.
      syncInstagramAuthorizationFromCookies(ig);
      await ig.state.serialize();
      const user = await instagramSelfUser(ig);
      syncInstagramAuthorizationFromCookies(ig);
      // The browser session is the identity: the handle comes from Instagram
      // itself, falling back to ds_user_id if the payload has no username.
      const username =
        user.username.trim() === "" ? cookies.ds_user_id : user.username;
      return await this.finish(accountId, ig, credentials, username, null, {
        pk: user.pk,
        username,
        full_name: user.full_name,
      });
    } catch (error) {
      this.pending.delete(accountId);
      this.logger.info(
        { accountId, ...failureLogFields(error) },
        "Instagram web session sign-in failed",
      );
      return loginErrorResult(describeWebSessionFailure(error));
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
        { accountId, ...failureLogFields(error) },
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
    password: string | null,
    user: { pk: number; username: string; full_name: string },
  ): Promise<LoginResult> {
    this.pending.delete(accountId);
    let session: unknown;
    try {
      syncInstagramAuthorizationFromCookies(ig);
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
    // The browser cookies are replaced by the serialized state: never keep the
    // raw sessionid in the credentials the server stores.
    const stored: Record<string, unknown> = { ...credentials };
    delete stored["web_session"];
    return {
      state: "connected",
      detail: `Signed in as @${user.username}.`,
      credentials: {
        ...stored,
        mode: "user",
        username,
        ...(password === null ? {} : { password }),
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
