import { beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "@ppipac/client-core";

import {
  accountDisplayError,
  accountNeedsSignInAgain,
  accountRowAction,
  DISCORD_QR_FALLBACK_SENTENCE,
  isIncompleteCredentialsError,
  isInstagramSignInRequiredError,
  isSlackAuthFailureError,
  isSnapchatAuthFailureError,
  isTimeoutFailure,
  qrFailureCopy,
  SIGN_IN_AGAIN_SENTENCE,
  STILL_CONNECTING_SENTENCE,
} from "./accounts-copy";
import { loadAllDictionaries, SUPPORTED_LOCALES, translate } from "./i18n/locales";
import type { BridgeAccount } from "./types";

beforeAll(async () => {
  await loadAllDictionaries();
});

function account(overrides: Partial<BridgeAccount> = {}): BridgeAccount {
  return {
    id: "acc1",
    source: "discord",
    display_name: "Discord",
    remote_account_id: null,
    status: "error",
    last_error: null,
    capabilities: {
      text: true,
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      threads: true,
      edits: true,
      deletes: true,
      native_polls: true,
      local_polls: true,
      read_receipts: true,
      typing: true,
      presence: true,
      voice: true,
      stickers: true,
      mentions: true,
      private_reply: false,
      pin: false,
    },
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    mode: "user",
    ...overrides,
  };
}

describe("accounts copy", () => {
  it("maps incomplete Discord credentials to Sign in again", () => {
    const row = account({
      status: "error",
      last_error: "Discord: discord user credentials require user_token",
    });
    expect(accountDisplayError(row)).toBe(SIGN_IN_AGAIN_SENTENCE);
    expect(accountDisplayError(row)).not.toContain("user_token");
    expect(accountNeedsSignInAgain(row)).toBe(true);
    expect(accountRowAction(row)).toEqual({
      kind: "sign_in_again",
      label: "Sign in again",
      disabled: false,
    });
  });

  it("recognises generic incomplete credentials", () => {
    expect(isIncompleteCredentialsError("discord credentials require a token")).toBe(
      true,
    );
    expect(isIncompleteCredentialsError("incomplete credentials")).toBe(true);
    expect(accountDisplayError(account({ last_error: "incomplete credentials" }))).toBe(
      SIGN_IN_AGAIN_SENTENCE,
    );
  });

  it("does not offer Sign in again for a Discord bot error", () => {
    const row = account({
      mode: "bot",
      status: "error",
      last_error: "Discord: discord credentials require bot_token",
    });
    expect(accountNeedsSignInAgain(row)).toBe(false);
    expect(accountRowAction(row)).toEqual({
      kind: "reconnect",
      label: "Reconnect",
      disabled: false,
    });
  });

  it("turns an old stuck Instagram connecting row into an enabled Sign in again", () => {
    const row = account({
      source: "instagram",
      status: "connecting",
      last_error:
        "Finish the Instagram sign-in: press Sign in in the connection dialog.",
    });
    expect(isInstagramSignInRequiredError(row.last_error)).toBe(true);
    expect(accountDisplayError(row)).toBe(SIGN_IN_AGAIN_SENTENCE);
    expect(accountRowAction(row)).toEqual({
      kind: "sign_in_again",
      label: "Sign in again",
      disabled: false,
    });
  });

  it("recognises the raw InstagramSignInRequiredError class name", () => {
    const row = account({
      source: "instagram",
      status: "error",
      last_error: "InstagramSignInRequiredError: no saved session",
    });
    expect(accountDisplayError(row)).toBe(SIGN_IN_AGAIN_SENTENCE);
    expect(accountRowAction(row).kind).toBe("sign_in_again");
  });

  it("keeps Plain connecting Instagram rows on the disabled Reconnect path", () => {
    const row = account({
      source: "instagram",
      status: "connecting",
      last_error: null,
    });
    expect(accountDisplayError(row)).toBeNull();
    expect(accountRowAction(row)).toEqual({
      kind: "reconnect",
      label: "Reconnect",
      disabled: true,
    });
  });

  it("maps a rejected Discord browser session to friendly copy", () => {
    const row = account({
      source: "discord",
      mode: "user",
      status: "error",
      last_error: "Discord: discord authentication failed",
    });
    expect(accountNeedsSignInAgain(row)).toBe(true);
    expect(accountDisplayError(row)).toBe(
      translate("en", "discord.sessionRejected"),
    );
    expect(accountDisplayError(row)).not.toContain("authentication failed");
    const verification = account({
      source: "discord",
      mode: "user",
      status: "error",
      last_error: "verification_required",
    });
    expect(accountDisplayError(verification)).toBe(
      translate("en", "discord.verificationRequired"),
    );
    const rejected = account({
      source: "discord",
      mode: "user",
      status: "error",
      last_error: "login_rejected",
    });
    expect(accountDisplayError(rejected)).toBe(
      translate("en", "discord.loginRejected"),
    );
    // A Discord bot keeps its raw error and plain Reconnect.
    const bot = account({
      source: "discord",
      mode: "bot",
      status: "error",
      last_error: "Discord: discord authentication failed",
    });
    expect(accountDisplayError(bot)).toBe("Discord: discord authentication failed");
    expect(accountNeedsSignInAgain(bot)).toBe(false);
  });

  it("offers Sign in again for a rejected Slack session and hides the raw error", () => {
    const row = account({
      source: "slack",
      status: "error",
      last_error: "Slack: slack authentication failed",
    });
    expect(isSlackAuthFailureError(row.last_error)).toBe(true);
    expect(accountDisplayError(row)).toBe(
      translate("en", "slack.sessionRejected"),
    );
    expect(accountNeedsSignInAgain(row)).toBe(true);
    expect(accountRowAction(row)).toEqual({
      kind: "sign_in_again",
      label: "Sign in again",
      disabled: false,
    });
    // A Slack bot is not a web session and should not be sent to browser login.
    const bot = account({
      source: "slack",
      mode: "bot",
      status: "error",
      last_error: "Slack: slack authentication failed",
    });
    expect(accountNeedsSignInAgain(bot)).toBe(false);
    expect(accountRowAction(bot).kind).toBe("reconnect");
  });

  it("offers Sign in again for a rejected Snapchat session", () => {
    const row = account({
      source: "snapchat",
      mode: null,
      status: "error",
      last_error: "Snapchat did not accept these cookies. Sign in again.",
    });
    expect(isSnapchatAuthFailureError(row.last_error)).toBe(true);
    expect(accountDisplayError(row)).toBe(
      translate("en", "snapchat.sessionRejected"),
    );
    expect(accountNeedsSignInAgain(row)).toBe(true);
    expect(accountRowAction(row)).toEqual({
      kind: "sign_in_again",
      label: "Sign in again",
      disabled: false,
    });
    // A browser failure row is still an error the person can retry.
    const browser = account({
      source: "snapchat",
      mode: null,
      status: "error",
      last_error: "Snapchat Web could not be opened for verification.",
    });
    expect(accountNeedsSignInAgain(browser)).toBe(true);
    expect(accountRowAction(browser).kind).toBe("sign_in_again");
  });

  it("keeps generic errors readable and connected rows as logout", () => {
    expect(
      accountDisplayError(account({ source: "whatsapp", last_error: "Bridge offline" })),
    ).toBe("Bridge offline");
    expect(accountRowAction(account({ source: "discord", status: "connected" }))).toEqual({
      kind: "logout",
      label: "Log out",
      disabled: false,
    });
  });

  it("maps a refused QR start to the password fallback sentence", () => {
    expect(qrFailureCopy("Discord refused the QR sign-in request")).toBe(
      DISCORD_QR_FALLBACK_SENTENCE,
    );
    expect(qrFailureCopy("401 Unauthorized on /remote-auth")).toBe(
      DISCORD_QR_FALLBACK_SENTENCE,
    );
    expect(qrFailureCopy("")).toBe(DISCORD_QR_FALLBACK_SENTENCE);
    expect(qrFailureCopy("Network is unreachable")).toBe(
      "Network is unreachable",
    );
  });

  it("recognises client-side timeout failures only", () => {
    expect(isTimeoutFailure(new ApiError(0, "timeout", "Request timed out"))).toBe(
      true,
    );
    expect(isTimeoutFailure({ status: 0, code: "timeout" })).toBe(true);
    expect(
      isTimeoutFailure(new ApiError(0, "network_error", "Network request failed")),
    ).toBe(false);
    expect(isTimeoutFailure(new ApiError(504, "timeout", "Gateway timeout"))).toBe(
      false,
    );
    expect(isTimeoutFailure(new ApiError(408, "timeout", "Gateway timeout"))).toBe(
      false,
    );
    expect(isTimeoutFailure(new Error("timeout"))).toBe(false);
    expect(isTimeoutFailure(null)).toBe(false);
    expect(isTimeoutFailure(undefined)).toBe(false);
    expect(isTimeoutFailure("timeout")).toBe(false);
  });

  it("has the still-connecting sentence in every locale", () => {
    expect(STILL_CONNECTING_SENTENCE).toBe(
      "Still connecting — check Accounts in a moment.",
    );
    expect(translate("en", "accounts.stillConnecting")).toBe(
      STILL_CONNECTING_SENTENCE,
    );
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        translate(locale, "accounts.stillConnecting").trim(),
        locale,
      ).toBeTruthy();
    }
  });
});
