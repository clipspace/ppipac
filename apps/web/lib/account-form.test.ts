import { describe, expect, it } from "vitest";

import type { BridgeAccount, SourceDefinition } from "@/lib/beta";
import {
  accountModeLabel,
  accountNeedsStart,
  accountStatusDetail,
  accountStatusLabel,
  credentialFieldId,
  defaultSignInMode,
  fieldsForMode,
  initialCredentialValues,
  qrLoginCredentials,
  requiresRiskAcknowledgement,
  showsModeSelector,
  supportsBrowserLogin,
  supportsInteractiveLogin,
  supportsQrLogin,
  supportsUserMode,
  validateAccountDisplayName,
  validateAccountForm,
} from "@/lib/account-form";
import { fallbackSource } from "@/lib/sources";

function source(): SourceDefinition {
  return {
    id: "matrix",
    label: "Matrix",
    description: "",
    docs_url: null,
    credentials: [
      {
        name: "homeserver_url",
        label: "Homeserver URL",
        type: "url",
        required: true,
      },
      {
        name: "access_token",
        label: "Access token",
        type: "password",
        required: true,
        secret: true,
      },
      {
        name: "user_id",
        label: "User id",
        type: "text",
        required: false,
      },
    ],
    capabilities: {},
  };
}

function account(overrides: Partial<BridgeAccount> = {}): BridgeAccount {
  return {
    id: "acc-1",
    source: "matrix",
    display_name: "Matrix",
    remote_account_id: null,
    status: "connected",
    last_error: null,
    capabilities: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("account connection form", () => {
  it("starts every credential value empty", () => {
    expect(initialCredentialValues(source())).toEqual({
      homeserver_url: "",
      access_token: "",
      user_id: "",
    });
  });

  it("requires required credentials and trims values", () => {
    const result = validateAccountForm(source(), "  Work Matrix  ", {
      homeserver_url: "  https://matrix.example.org  ",
      access_token: "  syt_token  ",
      user_id: "",
    });
    expect(result.ok).toBe(true);
    expect(result.displayName).toBe("Work Matrix");
    expect(result.credentials).toEqual({
      homeserver_url: "https://matrix.example.org",
      access_token: "syt_token",
      user_id: "",
      mode: "bot",
    });
  });

  it("reports missing required fields and does not echo secrets", () => {
    const result = validateAccountForm(source(), "", {});
    expect(result.ok).toBe(false);
    expect(result.errors.homeserver_url).toMatch(/required/i);
    expect(result.errors.access_token).toMatch(/required/i);
    expect(result.errors.user_id).toBeUndefined();
  });

  it("rejects a homeserver without a URL scheme", () => {
    const result = validateAccountForm(source(), "Matrix", {
      homeserver_url: "matrix.example.org",
      access_token: "token",
      user_id: "",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.homeserver_url).toMatch(/https/i);
  });

  it("falls back to the source label for an empty display name", () => {
    const result = validateAccountForm(source(), "   ", {
      homeserver_url: "https://matrix.example.org",
      access_token: "token",
      user_id: "",
    });
    expect(result.ok).toBe(true);
    expect(result.displayName).toBe("Matrix");
  });

  it("builds a stable DOM id for credential fields", () => {
    expect(credentialFieldId("matrix", "access_token")).toBe(
      "credential-matrix-access_token",
    );
    expect(credentialFieldId("meta", "page.id")).toBe("credential-meta-page-id");
  });
});

describe("account status copy", () => {
  it("names each state without relying on colour", () => {
    expect(accountStatusLabel("connected")).toBe("Connected");
    expect(accountStatusLabel("connecting")).toBe("Connecting");
    expect(accountStatusLabel("reconnecting")).toBe("Reconnecting…");
    expect(accountStatusLabel("disconnected")).toBe("Disconnected");
    expect(accountStatusLabel("error")).toBe("Error");
  });

  it("surfaces the bridge error text", () => {
    expect(
      accountStatusDetail(account({ status: "error", last_error: "Token expired" })),
    ).toBe("Token expired");
  });

  it("labels mock mode and start requirements", () => {
    expect(accountModeLabel(account({ mock: true }))).toBe("Mock bridge");
    expect(accountModeLabel(account({ mode: "simulated" }))).toBe("Mock bridge");
    expect(accountModeLabel(account())).toBeNull();
    expect(accountNeedsStart(account({ status: "disconnected" }))).toBe(true);
    expect(accountNeedsStart(account({ status: "connected" }))).toBe(false);
  });
});

describe("sign-in modes", () => {
  it("filters the Telegram form to the selected mode", () => {
    const telegram = fallbackSource("telegram");
    expect(fieldsForMode(telegram, "bot").map((field) => field.name)).toEqual([
      "bot_token",
    ]);
    expect(fieldsForMode(telegram, "user").map((field) => field.name)).toEqual([
      "phone",
      "api_id",
      "api_hash",
    ]);
  });

  it("keeps shared fields and drops the synthetic mode field", () => {
    const matrix = fallbackSource("matrix");
    expect(fieldsForMode(matrix, "bot").map((field) => field.name)).toEqual([
      "homeserver_url",
      "access_token",
      "user_id",
    ]);
    expect(fieldsForMode(matrix, "user").map((field) => field.name)).toEqual([
      "homeserver_url",
      "username",
      "password",
    ]);
  });

  it("sends mode and only the selected mode's credentials", () => {
    const telegram = fallbackSource("telegram");
    const bot = validateAccountForm(
      telegram,
      "Telegram bot",
      { bot_token: "  123:abc  ", phone: "ignored" },
      "bot",
    );
    expect(bot.ok).toBe(true);
    expect(bot.credentials).toEqual({ bot_token: "123:abc", mode: "bot" });

    const user = validateAccountForm(
      telegram,
      "My Telegram",
      { phone: " +420123456789 ", api_id: " 12345 ", api_hash: " hash " },
      "user",
    );
    expect(user.ok).toBe(true);
    expect(user.credentials).toEqual({
      phone: "+420123456789",
      api_id: "12345",
      api_hash: "hash",
      mode: "user",
    });
  });

  it("validates required fields per mode", () => {
    const telegram = fallbackSource("telegram");
    const user = validateAccountForm(telegram, "My Telegram", {}, "user");
    expect(user.ok).toBe(false);
    expect(user.errors.phone).toMatch(/required/i);
    expect(user.errors.api_hash).toMatch(/required/i);
    expect(user.errors.bot_token).toBeUndefined();
  });

  it("marks sources that cannot sign in as the user yet", () => {
    expect(supportsUserMode(fallbackSource("telegram"))).toBe(true);
    expect(supportsUserMode(fallbackSource("slack"))).toBe(true);
    expect(supportsUserMode(fallbackSource("instagram"))).toBe(true);
    expect(supportsUserMode(fallbackSource("facebook"))).toBe(false);
    expect(supportsInteractiveLogin("instagram")).toBe(true);
    expect(supportsInteractiveLogin("telegram")).toBe(true);
    expect(supportsInteractiveLogin("discord")).toBe(true);
    expect(supportsInteractiveLogin("slack")).toBe(true);
    expect(supportsInteractiveLogin("snapchat")).toBe(true);
    expect(supportsInteractiveLogin("facebook")).toBe(false);
  });

  it("offers a QR sign-in only where the platform app can scan one", () => {
    expect(supportsQrLogin("discord")).toBe(true);
    expect(supportsQrLogin("telegram")).toBe(false);
    expect(supportsQrLogin("slack")).toBe(false);
    expect(supportsQrLogin("whatsapp")).toBe(false);
  });

  it("offers browser sign-in for Snapchat without a warning checkbox", () => {
    const snapchat = fallbackSource("snapchat");
    expect(fieldsForMode(snapchat, "user").map((field) => field.name)).toEqual([
      "cookies",
      "user_agent",
      "storage_state",
    ]);
    expect(fieldsForMode(snapchat, "bot")).toEqual([]);
    expect(showsModeSelector(snapchat)).toBe(false);
    expect(defaultSignInMode(snapchat)).toBe("user");
    expect(supportsInteractiveLogin("snapchat")).toBe(true);
    expect(supportsBrowserLogin("snapchat")).toBe(true);
    expect(supportsBrowserLogin("discord")).toBe(false);
    expect(requiresRiskAcknowledgement(snapchat, "user")).toBe(false);
  });

  it("requires an explicit risk acknowledgement only for pasted self-bot sessions", () => {
    expect(requiresRiskAcknowledgement(fallbackSource("discord"), "user")).toBe(
      false,
    );
    expect(requiresRiskAcknowledgement(fallbackSource("slack"), "user")).toBe(
      true,
    );
    expect(requiresRiskAcknowledgement(fallbackSource("instagram"), "user")).toBe(
      true,
    );
    expect(requiresRiskAcknowledgement(fallbackSource("discord"), "bot")).toBe(
      false,
    );
    expect(requiresRiskAcknowledgement(fallbackSource("telegram"), "user")).toBe(
      false,
    );
  });
});

describe("discord sign-in fields", () => {
  it("asks for a username and password in user mode, plus an optional token", () => {
    const discord = fallbackSource("discord");
    const fields = fieldsForMode(discord, "user");
    expect(fields.map((field) => field.name)).toEqual([
      "username",
      "password",
      "user_token",
    ]);
    expect(fields.find((field) => field.name === "password")?.secret).toBe(true);
    expect(fields.every((field) => field.required === false)).toBe(true);
    // Discord is user-only now: there is no bot form to switch to.
    expect(fieldsForMode(discord, "bot")).toEqual([]);
    expect(showsModeSelector(discord)).toBe(false);
    expect(defaultSignInMode(discord)).toBe("user");
  });

  it("leaves the mode selector to sources that still have a bot form", () => {
    expect(showsModeSelector(fallbackSource("telegram"))).toBe(true);
    expect(defaultSignInMode(fallbackSource("telegram"))).toBe("bot");
    expect(showsModeSelector(fallbackSource("facebook"))).toBe(false);
    expect(defaultSignInMode(fallbackSource("facebook"))).toBe("bot");
  });

  it("sends whatever was typed and lets the server finish the sign-in", () => {
    const discord = fallbackSource("discord");
    const filled = validateAccountForm(
      discord,
      "My Discord",
      { username: "  yourname ", password: " hunter2 ", user_token: "" },
      "user",
    );
    expect(filled.ok).toBe(true);
    expect(filled.credentials).toEqual({
      username: "yourname",
      password: "hunter2",
      user_token: "",
      mode: "user",
    });

    // The fields are optional: an empty account is finished through login/qr,
    // login/start or login/verify, so nothing is required here.
    const empty = validateAccountForm(discord, "My Discord", {}, "user");
    expect(empty.ok).toBe(true);
    expect(empty.credentials.mode).toBe("user");
  });

  it("sends only the mode tag for a QR sign-in", () => {
    expect(qrLoginCredentials()).toEqual({ mode: "user" });
    expect(validateAccountDisplayName(fallbackSource("discord"), "   ")).toEqual({
      name: "Discord",
      error: null,
    });
    expect(
      validateAccountDisplayName(fallbackSource("discord"), "x".repeat(81))
        .error,
    ).toMatch(/80/);
  });
});

describe("fallback source metadata", () => {
  it("includes credential fields for every non-WhatsApp source", () => {
    for (const id of [
      "telegram",
      "discord",
      "slack",
      "matrix",
      "instagram",
      "facebook",
    ] as const) {
      expect(fallbackSource(id).credentials.length).toBeGreaterThan(0);
      expect(fallbackSource(id).docs_url).toBeTruthy();
    }
    expect(fallbackSource("whatsapp").credentials).toEqual([]);
  });

  it("tags fallback fields with their sign-in mode", () => {
    for (const id of ["telegram", "slack", "matrix"] as const) {
      const source = fallbackSource(id);
      expect(source.credentials.some((field) => field.name === "mode")).toBe(true);
      expect(source.credentials.some((field) => field.when === "bot")).toBe(true);
      expect(source.credentials.some((field) => field.when === "user")).toBe(true);
    }
    // Discord is user-only: no bot form and no pasted-token-only mode.
    const discord = fallbackSource("discord");
    expect(discord.credentials.every((field) => field.when === "user")).toBe(true);
    expect(discord.credentials.some((field) => field.when === "bot")).toBe(false);
    // Instagram now offers both a Graph token and the phone-style sign-in.
    const instagram = fallbackSource("instagram");
    expect(instagram.credentials.some((field) => field.when === "bot")).toBe(true);
    expect(instagram.credentials.some((field) => field.when === "user")).toBe(true);
    // Facebook stays bot-only: no user-mode session exists in this build.
    const facebook = fallbackSource("facebook");
    expect(facebook.credentials.some((field) => field.when === "user")).toBe(
      false,
    );
  });
});
