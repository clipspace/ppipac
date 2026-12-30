import { translate, translateCurrent } from "./i18n/locales";
import type { BridgeAccount } from "./types";

/** What the account list says instead of the bridge's internal error text. */
export const SIGN_IN_AGAIN_SENTENCE = translate("en", "accounts.signInAgainFinish");

/** Discord's remote-auth QR endpoint answers 401; password sign-in still works. */
export const DISCORD_QR_REFUSED_NOTE = translate("en", "accounts.discordQrRefused");

/** The Discord form's primary path is email + password, with a captcha if asked. */
export const DISCORD_PASSWORD_SIGN_IN_HINT = translate(
  "en",
  "accounts.discordPasswordHint",
);

/** The fallback line when the QR sheet cannot start or finish a handshake. */
export const DISCORD_QR_FALLBACK_SENTENCE = translate(
  "en",
  "accounts.discordQrFallback",
);

/** True when the request hit the client-side timeout (status 0, code timeout). */
export function isTimeoutFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { status?: unknown; code?: unknown };
  return record.status === 0 && record.code === "timeout";
}

/**
 * Honest sentence when a login call timed out: the server may already have
 * finished or be finishing the sign-in in the background.
 */
export const STILL_CONNECTING_SENTENCE = translate(
  "en",
  "accounts.stillConnecting",
);

function lastError(account: Pick<BridgeAccount, "last_error">): string {
  return (account.last_error ?? "").trim();
}

/** The bridge's incomplete-credentials messages, e.g. Discord's `{mode:"user"}`. */
export function isIncompleteCredentialsError(
  message: string | null | undefined,
): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  return /require(?:s)?\s+user_token|incomplete credentials|credentials require|missing credentials/i.test(
    text,
  );
}

/**
 * Instagram's bridge tells the app a browser session is needed. Old accounts
 * carry the raw `InstagramSignInRequiredError` text; keep matching both the
 * class name and the sentences so stale rows still get the recovery action.
 */
export function isInstagramSignInRequiredError(
  message: string | null | undefined,
): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  return /InstagramSignInRequiredError|finish the instagram sign-in|saved instagram session expired|sign in again from the connection dialog|Instagram requires sign-in|login_required/i.test(
    text,
  );
}

/**
 * Slack's bridge says the web session was rejected (expired xoxc token or d
 * cookie). Old rows may carry the raw adapter text; keep matching both.
 */
export function isSlackAuthFailureError(
  message: string | null | undefined,
): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  return /slack authentication failed|slack user credentials require|invalid_auth|not_authed|token_revoked|token_expired|account_inactive|invalid_cookie/i.test(
    text,
  );
}

/**
 * Discord's bridge says the stored user session/token was rejected. Old rows
 * may carry the raw adapter text; keep matching both.
 */
export function isDiscordAuthFailureError(
  message: string | null | undefined,
): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  return /discord authentication failed|discord user credentials require|verification_required|login_rejected|invalid token|unauthorized|token revoked|token expired|session rejected/i.test(
    text,
  );
}

/**
 * Snapchat's bridge reports a cookie/session refusal. Old rows may carry the
 * raw adapter text; keep matching both class-style and sentence messages.
 */
export function isSnapchatAuthFailureError(
  message: string | null | undefined,
): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  return /snapchat authentication failed|snapchat user credentials|snapchat web|did not accept these cookies|login_rejected|login_required|session rejected|invalid cookie|expired or signed out/i.test(
    text,
  );
}

/** True when the row must offer a fresh sign-in instead of a plain Reconnect. */
export function accountNeedsSignInAgain(
  account: Pick<BridgeAccount, "source" | "status" | "mode" | "last_error">,
): boolean {
  const error = lastError(account);
  if (account.source === "instagram") {
    return isInstagramSignInRequiredError(error);
  }
  if (account.source === "discord") {
    return (
      account.mode !== "bot" &&
      (account.status === "error" ||
        isIncompleteCredentialsError(error) ||
        isDiscordAuthFailureError(error))
    );
  }
  if (account.source === "slack") {
    return (
      account.mode !== "bot" &&
      (isIncompleteCredentialsError(error) ||
        isSlackAuthFailureError(error))
    );
  }
  if (account.source === "snapchat") {
    return (
      account.status === "error" ||
      isIncompleteCredentialsError(error) ||
      isSnapchatAuthFailureError(error)
    );
  }
  return false;
}

/** User-facing error copy; never leaks `require user_token` or class names. */
export function accountDisplayError(
  account: Pick<BridgeAccount, "source" | "mode" | "last_error">,
): string | null {
  const raw = lastError(account);
  if (!raw) return null;
  if (account.source !== "discord" || account.mode !== "bot") {
    if (isIncompleteCredentialsError(raw)) {
      return translateCurrent("accounts.signInAgainFinish");
    }
  }
  if (
    account.source === "instagram" &&
    isInstagramSignInRequiredError(raw)
  ) {
    return translateCurrent("accounts.signInAgainFinish");
  }
  if (
    account.source === "slack" &&
    account.mode !== "bot" &&
    isSlackAuthFailureError(raw)
  ) {
    return translateCurrent("slack.sessionRejected");
  }
  if (
    account.source === "snapchat" &&
    isSnapchatAuthFailureError(raw)
  ) {
    return translateCurrent("snapchat.sessionRejected");
  }
  if (
    account.source === "discord" &&
    account.mode !== "bot" &&
    isDiscordAuthFailureError(raw)
  ) {
    if (/verification_required|verification required/i.test(raw)) {
      return translateCurrent("discord.verificationRequired");
    }
    if (/login_rejected|invalid credentials/i.test(raw)) {
      return translateCurrent("discord.loginRejected");
    }
    return translateCurrent("discord.sessionRejected");
  }
  return raw;
}

export type AccountRowActionKind = "logout" | "sign_in_again" | "reconnect";

export interface AccountRowAction {
  kind: AccountRowActionKind;
  label: string;
  disabled: boolean;
}

/**
 * The one action on an account row. A sign-in-required error is actionable
 * even while the bridge still says `connecting`; a healthy `connecting` row
 * stays disabled just like before.
 */
export function accountRowAction(
  account: Pick<BridgeAccount, "source" | "status" | "mode" | "last_error">,
): AccountRowAction {
  if (account.status === "connected") {
    return {
      kind: "logout",
      label: translateCurrent("accounts.logOut"),
      disabled: false,
    };
  }
  if (accountNeedsSignInAgain(account)) {
    return {
      kind: "sign_in_again",
      label: translateCurrent("accounts.signInAgain"),
      disabled: false,
    };
  }
  return {
    kind: "reconnect",
    label: translateCurrent("connect.reconnect"),
    disabled:
      account.status === "connecting" || account.status === "reconnecting",
  };
}

/** An honest sentence for a failed QR start; unknown failures stay as sent. */
export function qrFailureCopy(detail: string | null | undefined): string {
  const raw = (detail ?? "").trim();
  if (!raw) return translateCurrent("accounts.discordQrFallback");
  if (
    /refused|401|unauthori[sz]ed|remote[- ]?auth|user_token|qr sign-in request/i.test(
      raw,
    )
  ) {
    return translateCurrent("accounts.discordQrFallback");
  }
  return raw;
}
