import { describe, expect, it } from "vitest";

import {
  accountDisplayError,
  accountNeedsSignInAgain,
  accountRowAction,
  DISCORD_QR_FALLBACK_SENTENCE,
  isIncompleteCredentialsError,
  isInstagramSignInRequiredError,
  qrFailureCopy,
  SIGN_IN_AGAIN_SENTENCE,
} from "./accounts-copy";
import type { BridgeAccount } from "./types";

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
});
