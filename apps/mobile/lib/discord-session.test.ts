import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { loadAllDictionaries, SUPPORTED_LOCALES, translate } from "./i18n/locales";
import {
  DISCORD_ALLOWED_HOSTS,
  DISCORD_APP_URL,
  DISCORD_BROWSER_STOPPED_HINT,
  DISCORD_CAPTCHA_HOSTS,
  DISCORD_CAPTURE_POLL_MS,
  DISCORD_CAPTURE_TIMEOUT_MS,
  DISCORD_CLEAR_STORAGE_SCRIPT,
  DISCORD_DEFAULT_LOGIN_URL,
  DISCORD_FINISH_SIGN_IN_HINT,
  DISCORD_LOGIN_RECOVERY_INITIAL,
  DISCORD_LOGIN_URL,
  DISCORD_MISSING_TOKEN,
  DISCORD_NOT_SIGNED_IN,
  DISCORD_PAGE_PROBE_SCRIPT,
  DISCORD_PAGE_PROBE_TYPE,
  DISCORD_SESSION_PROBE_TYPE,
  DISCORD_SESSION_REJECTED,
  buildDiscordCredentials,
  buildDiscordWebSession,
  classifyDiscordNavigation,
  clearDiscordBrowserData,
  discordCleanupSettled,
  containsDiscordToken,
  discordAccountCredentials,
  discordAccountFailure,
  discordAuthPath,
  discordExternalUrl,
  discordFreshSessionScript,
  discordHostAllowed,
  discordIsAuthHost,
  discordIsCaptchaHost,
  discordIsDiscordHost,
  discordIssueLine,
  discordLoginCodeMessage,
  discordOriginWhitelist,
  discordPageProbeScript,
  discordPageUrl,
  discordRecoveryLoadStarted,
  discordRecoveryProcessGone,
  discordRecoveryReloadStarted,
  discordRecoveryReset,
  discordSessionError,
  discordSignInReady,
  discordSignedInUrl,
  discordUserIdFromToken,
  extractDiscordTokenFromStorage,
  findDiscordTokenInText,
  isDiscordToken,
  normalizeDiscordToken,
  parseDiscordProbeMessage,
  parseDiscordSessionProbe,
  parseDiscordStoredToken,
  redactDiscordSecrets,
} from "./discord-session";

beforeAll(async () => {
  await loadAllDictionaries();
});

/** Test-only synthetic credentials assembled at runtime from parts. */
const TOKEN_PART_A = "MTIzNDU2Nzg5MDEyMzQ1Njc4";
const TOKEN_PART_B = "Ga4xYz";
const TOKEN_PART_C = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789";
const TOKEN = [TOKEN_PART_A, TOKEN_PART_B, TOKEN_PART_C].join(".");
const TOKEN_2_PART_A = "OTg3NjU0MzIxMDk4NzY1NDMy";
const TOKEN_2_PART_B = "Hb5wZa";
const TOKEN_2_PART_C = "ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210";
const TOKEN_2 = [TOKEN_2_PART_A, TOKEN_2_PART_B, TOKEN_2_PART_C].join(".");

describe("Discord navigation allow-list", () => {
  it("allows Discord hosts, hCaptcha hosts and supported identity hosts", () => {
    for (const url of [
      "https://discord.com/login",
      "https://discord.com:443/login",
      "https://discord.com/app",
      "https://canary.discord.com/channels/@me",
      "https://cdn.discordapp.com/avatars/x.png",
      "https://media.discordapp.net/x.png",
      "https://discordapp.com/login",
      "https://discord.gg/abc",
      "https://js.hcaptcha.com/1/api.js",
      "https://api.js.hcaptcha.com/1/api.js",
      "https://newassets.hcaptcha.com/captcha/x",
      "https://assets.hcaptcha.com/x",
      "https://imgs.hcaptcha.com/x",
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
      "https://accounts.google.com/o/oauth2/auth",
      "https://www.gstatic.com/x.js",
      "about:blank",
      "ABOUT:BLANK",
      "about:srcdoc",
    ]) {
      expect(discordHostAllowed(url), url).toBe(true);
    }
    expect(discordIsDiscordHost("https://discord.com/login")).toBe(true);
    expect(discordIsDiscordHost("https://js.hcaptcha.com/1/api.js")).toBe(false);
    expect(discordIsCaptchaHost("https://newassets.hcaptcha.com/x")).toBe(true);
    expect(discordIsAuthHost("https://accounts.google.com/x")).toBe(true);
    expect(DISCORD_ALLOWED_HOSTS).toContain("discord.com");
    expect(DISCORD_CAPTCHA_HOSTS).toContain("hcaptcha.com");
  });

  it("does not allow non-https, lookalikes or userinfo smuggling", () => {
    for (const url of [
      "http://discord.com/login",
      "http://hcaptcha.com/",
      "https://discord.com.evil.com/",
      "https://evil-discord.com/",
      "https://evil.com@discord.com/",
      "https://discord.com@evil.com/",
      "https://discord.com:443@evil.com/",
      "https://hcaptcha.com.evil.com/",
      "https://evil-hcaptcha.com/",
      "https://evil.com/discord.com",
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "file:///etc/passwd",
      "blob:https://discord.com/abc",
      "intent://discord.com#Intent;scheme=https;end",
      "discord://-",
      "exp+discord://login",
      "ftp://discord.com/",
      "https://discord.com\\@evil.com/",
      "https:\\\\discord.com/login",
      "https://discord.com/login with space",
      "",
    ]) {
      expect(discordHostAllowed(url), url).toBe(false);
    }
  });

  it("opens other https/http sites and mail/phone externally", () => {
    expect(classifyDiscordNavigation("https://example.com/")).toEqual({
      kind: "external",
      url: "https://example.com/",
    });
    expect(classifyDiscordNavigation("http://example.com/x")).toEqual({
      kind: "external",
      url: "http://example.com/x",
    });
    expect(classifyDiscordNavigation("https://discord.com.evil.com/")).toEqual({
      kind: "external",
      url: "https://discord.com.evil.com/",
    });
    expect(classifyDiscordNavigation("mailto:help@example.com")).toEqual({
      kind: "external",
      url: "mailto:help@example.com",
    });
    expect(classifyDiscordNavigation("tel:+420123456789")).toEqual({
      kind: "external",
      url: "tel:+420123456789",
    });
    expect(discordExternalUrl("https://example.com/")).toBe("https://example.com/");
    expect(discordExternalUrl("https://discord.com/login")).toBeNull();
  });

  it("blocks dangerous and app-claiming schemes", () => {
    for (const url of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>x</h1>",
      "intent://discord.com#Intent;end",
      "discord://-",
      "blob:https://discord.com/x",
      "content://x/y",
      "vbscript:msgbox(1)",
      "mailto:",
      "tel:abc",
    ]) {
      expect(classifyDiscordNavigation(url), url).toEqual({ kind: "block" });
    }
    expect(classifyDiscordNavigation("about:config")).toEqual({ kind: "block" });
  });

  it("allows hCaptcha subframes but never external subframes", () => {
    expect(
      classifyDiscordNavigation("https://newassets.hcaptcha.com/x", {
        isTopFrame: false,
      }),
    ).toEqual({ kind: "allow" });
    expect(
      classifyDiscordNavigation("https://js.hcaptcha.com/1/api.js", {
        isTopFrame: false,
      }),
    ).toEqual({ kind: "allow" });
    expect(
      classifyDiscordNavigation("https://discord.com/channels/@me", {
        isTopFrame: false,
      }),
    ).toEqual({ kind: "allow" });
    expect(
      classifyDiscordNavigation("https://example.com/frame", {
        isTopFrame: false,
      }),
    ).toEqual({ kind: "block" });
    expect(
      classifyDiscordNavigation("javascript:alert(1)", { isTopFrame: false }),
    ).toEqual({ kind: "block" });
    // Top-level external links still go to the system browser.
    expect(
      classifyDiscordNavigation("https://example.com/", { isTopFrame: true }),
    ).toEqual({ kind: "external", url: "https://example.com/" });
  });

  it("uses a permissive origin whitelist so the handler sees every scheme", () => {
    expect(discordOriginWhitelist()).toEqual(["*"]);
  });
});

describe("Discord signed-in URL detection", () => {
  it("recognises the app and channel pages", () => {
    for (const url of [
      "https://discord.com/channels/@me",
      "https://discord.com/channels/123456789/987654321",
      "https://discord.com/app",
      "https://discord.com/app?x=1",
      "https://www.discord.com/channels/@me",
      "https://canary.discord.com/channels/@me",
      "https://ptb.discord.com/channels/@me",
      "https://discordapp.com/channels/@me",
    ]) {
      expect(discordSignedInUrl(url), url).toBe(true);
    }
    expect(DISCORD_APP_URL).toBe("https://discord.com/app");
  });

  it("rejects auth pages, captcha hosts, marketing pages and lookalikes", () => {
    for (const url of [
      "https://discord.com/login",
      "https://discord.com/login?redirect_to=/channels/@me",
      "https://discord.com/register",
      "https://discord.com/verify",
      "https://discord.com/verify/email",
      "https://discord.com/forgot",
      "https://discord.com/app/login",
      "https://discord.com/",
      "https://discord.com/download",
      "https://discord.com/invite/abc",
      "https://discord.gg/abc",
      "https://hcaptcha.com/channels/@me",
      "https://js.hcaptcha.com/channels/@me",
      "https://discord.com.evil.com/channels/@me",
      "https://discordapp.com.evil.com/channels/@me",
      "http://discord.com/channels/@me",
      "about:blank",
    ]) {
      expect(discordSignedInUrl(url), url).toBe(false);
    }
    expect(discordAuthPath("/login")).toBe(true);
    expect(discordAuthPath("/channels/@me")).toBe(false);
  });

  it("marks Discord pages (including login) as probe targets", () => {
    expect(discordPageUrl("https://discord.com/login")).toBe(true);
    expect(discordPageUrl("https://discord.com/channels/@me")).toBe(true);
    expect(discordPageUrl("https://discordapp.com/app")).toBe(true);
    expect(discordPageUrl("https://hcaptcha.com/x")).toBe(false);
    expect(discordPageUrl("https://example.com/")).toBe(false);
    expect(discordPageUrl("http://discord.com/login")).toBe(false);
  });
});

describe("Discord token validation and parsing", () => {
  it("accepts realistic user and mfa token shapes and trims whitespace", () => {
    expect(normalizeDiscordToken(` ${TOKEN} `)).toBe(TOKEN);
    expect(isDiscordToken(TOKEN)).toBe(true);
    expect(isDiscordToken(`mfa.${TOKEN}`)).toBe(true);
    expect(normalizeDiscordToken(`mfa.${TOKEN}`)).toBe(`mfa.${TOKEN}`);
    expect(isDiscordToken(TOKEN_2)).toBe(true);
  });

  it("rejects short, garbled or oversized values", () => {
    for (const value of [
      "",
      " ",
      "abc",
      "abc.def.ghi",
      "short.abc.def",
      `${TOKEN_PART_A}.${TOKEN_PART_B}`,
      `${TOKEN_PART_A}.${TOKEN_PART_B}.short`,
      `${TOKEN_PART_A}.Ga4x!z.aBcDeFgHiJkLmNoPqRsTuVwXy`,
      `${TOKEN_PART_A}.${TOKEN_PART_B}.aBcDeFgHiJkLmNoPqRsTuVwXy!`,
      `${TOKEN}.extra`,
      `${TOKEN}\nMORE`,
      null,
      undefined,
      123,
      { token: TOKEN },
    ]) {
      expect(isDiscordToken(value), String(value)).toBe(false);
    }
    expect(isDiscordToken("A".repeat(600))).toBe(false);
  });

  it("parses raw, JSON-quoted and double-encoded stored values", () => {
    expect(parseDiscordStoredToken(TOKEN)).toBe(TOKEN);
    expect(parseDiscordStoredToken(JSON.stringify(TOKEN))).toBe(TOKEN);
    expect(parseDiscordStoredToken(JSON.stringify(JSON.stringify(TOKEN)))).toBe(
      TOKEN,
    );
    expect(parseDiscordStoredToken(`  ${JSON.stringify(TOKEN)}  `)).toBe(TOKEN);
    expect(
      parseDiscordStoredToken(JSON.stringify({ token: TOKEN, theme: "dark" })),
    ).toBe(TOKEN);
    expect(parseDiscordStoredToken(`prefix ${TOKEN} suffix`)).toBe(TOKEN);
    expect(parseDiscordStoredToken(JSON.stringify({ token: "garbage" }))).toBeNull();
    expect(parseDiscordStoredToken("")).toBeNull();
    expect(parseDiscordStoredToken(null)).toBeNull();
    expect(findDiscordTokenInText(`{"t":${JSON.stringify(TOKEN)}}`)).toBe(TOKEN);
    expect(containsDiscordToken(`abc ${TOKEN} def`)).toBe(true);
    expect(containsDiscordToken("nothing here")).toBe(false);
  });

  it("prefers Discord's known storage keys and falls back to a scan", () => {
    expect(
      extractDiscordTokenFromStorage({
        theme: "dark",
        unrelated: TOKEN_2,
        token: JSON.stringify(TOKEN),
      }),
    ).toBe(TOKEN);
    expect(
      extractDiscordTokenFromStorage({
        token: "not-a-token",
        tokens: JSON.stringify(TOKEN_2),
      }),
    ).toBe(TOKEN_2);
    expect(
      extractDiscordTokenFromStorage({
        theme: "dark",
        blob: `{"access_token":"${TOKEN}"}`,
      }),
    ).toBe(TOKEN);
    expect(extractDiscordTokenFromStorage({ token: "", other: "garbage" })).toBeNull();
  });

  it("decodes the user id from the first segment when present", () => {
    expect(discordUserIdFromToken(TOKEN)).toBe("123456789012345678");
    expect(discordUserIdFromToken(`mfa.${TOKEN}`)).toBe("123456789012345678");
    expect(discordUserIdFromToken(TOKEN_2)).toBe("987654321098765432");
    expect(
      discordUserIdFromToken(
        "c2hvcnQ.Ga4xYz.aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789",
      ),
    ).toBeNull();
    expect(discordUserIdFromToken("not-a-token")).toBeNull();
  });
});

describe("Discord injected probe and readiness", () => {
  it("parses a valid probe message and drops invalid urls", () => {
    expect(
      parseDiscordSessionProbe(
        JSON.stringify({
          type: DISCORD_SESSION_PROBE_TYPE,
          token: TOKEN,
          url: "https://discord.com/channels/@me",
        }),
      ),
    ).toEqual({ token: TOKEN, url: "https://discord.com/channels/@me" });
    expect(
      parseDiscordSessionProbe(
        JSON.stringify({
          type: "discord-token",
          token: TOKEN,
          url: "https://evil.com/",
        }),
      ),
    ).toEqual({ token: TOKEN, url: null });
    expect(
      parseDiscordSessionProbe(
        JSON.stringify({ type: "discord-token", token: TOKEN }),
      ),
    ).toEqual({ token: TOKEN, url: null });
    expect(parseDiscordProbeMessage).toBe(parseDiscordSessionProbe);
    expect(DISCORD_PAGE_PROBE_TYPE).toBe("discord-token");
  });

  it("requires the per-open probe nonce when one is expected", () => {
    const raw = JSON.stringify({
      type: "discord-token",
      token: TOKEN,
      url: "https://discord.com/channels/@me",
      nonce: "nonce-123",
    });
    expect(parseDiscordSessionProbe(raw, "nonce-123")).toEqual({
      token: TOKEN,
      url: "https://discord.com/channels/@me",
    });
    expect(parseDiscordSessionProbe(raw, "other")).toBeNull();
    expect(
      parseDiscordSessionProbe(
        JSON.stringify({ type: "discord-token", token: TOKEN }),
        "nonce-123",
      ),
    ).toBeNull();
  });

  it("rejects wrong types, invalid tokens and invalid JSON", () => {
    for (const raw of [
      "",
      "not json",
      "null",
      JSON.stringify({ type: "other", token: TOKEN }),
      JSON.stringify({ type: "discord-token", token: "abc" }),
      JSON.stringify({ type: "discord-token", token: `${TOKEN}.x` }),
      JSON.stringify({ token: TOKEN }),
    ]) {
      expect(parseDiscordSessionProbe(raw), raw).toBeNull();
    }
  });

  it("reads localStorage/sessionStorage token keys and posts the probe", () => {
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("window.ReactNativeWebView.postMessage");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("window.localStorage");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("window.sessionStorage");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain('["token", "tokens", "auth"]');
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("JSON.parse");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain('"discord-token"');
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("__ppipacDiscordPostedToken");
    expect(DISCORD_PAGE_PROBE_SCRIPT).not.toContain("document.cookie");
    expect(DISCORD_PAGE_PROBE_SCRIPT).not.toContain("console.");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("true;");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("host !== \"discord.com\"");
    expect(DISCORD_PAGE_PROBE_SCRIPT).toContain("MAX_VALUE = 65536");
    const nonced = discordPageProbeScript("nonce-abc");
    expect(nonced).toContain('nonce: "nonce-abc"');
    expect(DISCORD_PAGE_PROBE_SCRIPT).not.toContain("nonce:");
    expect(DISCORD_CLEAR_STORAGE_SCRIPT).toContain("localStorage.clear()");
    expect(DISCORD_CLEAR_STORAGE_SCRIPT).toContain("sessionStorage.clear()");
  });

  it("clears old storage once per browser mount via a fresh-session script", () => {
    const script = discordFreshSessionScript("abc123");
    expect(script).toContain("localStorage.clear()");
    expect(script).toContain("sessionStorage.clear()");
    expect(script).toContain("ppipac-discord-fresh:abc123");
    expect(script).toContain("__ppipac_discord_fresh");
    expect(discordFreshSessionScript("other")).not.toBe(script);
  });

  it("builds readiness/session only with a token and a signed-in page", () => {
    const probe = { token: TOKEN, url: "https://discord.com/channels/@me" };
    expect(
      discordSignInReady(probe, "https://discord.com/channels/@me"),
    ).toEqual({ hasToken: true, signedInPage: true, ready: true });
    expect(
      discordSignInReady(probe, "https://discord.com/login"),
    ).toEqual({ hasToken: true, signedInPage: false, ready: false });
    expect(
      discordSignInReady(null, "https://discord.com/channels/@me"),
    ).toEqual({ hasToken: false, signedInPage: true, ready: false });
    expect(
      buildDiscordWebSession(probe, "https://discord.com/channels/@me"),
    ).toEqual({ token: TOKEN, url: "https://discord.com/channels/@me" });
    expect(buildDiscordWebSession(probe, "https://discord.com/login")).toBeNull();
    expect(buildDiscordWebSession(null, "https://discord.com/channels/@me")).toBeNull();
    expect(buildDiscordWebSession(probe)).toEqual({
      token: TOKEN,
      url: "https://discord.com/channels/@me",
    });
    expect(buildDiscordWebSession({ token: TOKEN, url: null })).toEqual({
      token: TOKEN,
      url: null,
    });
  });

  it("builds the mode=user credentials and trims the token", () => {
    expect(discordAccountCredentials(` ${TOKEN} `)).toEqual({
      mode: "user",
      user_token: TOKEN,
    });
    expect(buildDiscordCredentials({ token: TOKEN, url: null })).toEqual({
      mode: "user",
      user_token: TOKEN,
    });
    expect(DISCORD_LOGIN_URL).toBe("https://discord.com/login");
    expect(DISCORD_DEFAULT_LOGIN_URL).toBe(DISCORD_LOGIN_URL);
    expect(DISCORD_CAPTURE_POLL_MS).toBe(500);
    expect(DISCORD_CAPTURE_TIMEOUT_MS).toBe(180_000);
  });
});

describe("Discord error copy and recovery", () => {
  it("maps bridge refusals to honest localized copy", () => {
    expect(
      discordSessionError({ message: "discord user credentials require user_token" }),
    ).toBe(DISCORD_MISSING_TOKEN);
    expect(discordSessionError({ message: "incomplete credentials" })).toBe(
      DISCORD_MISSING_TOKEN,
    );
    expect(discordSessionError({ message: "not signed in" })).toBe(
      DISCORD_NOT_SIGNED_IN,
    );
    expect(discordSessionError({ code: "verification_required" })).toBe(
      translate("en", "discord.verificationRequired"),
    );
    expect(discordSessionError({ message: "login_rejected" })).toBe(
      translate("en", "discord.loginRejected"),
    );
    expect(discordSessionError({ message: "Discord: discord authentication failed" })).toBe(
      DISCORD_SESSION_REJECTED,
    );
    // A bare ppipac API 401 must not be misreported as a Discord session error.
    expect(discordSessionError({ message: "401: Unauthorized" })).toBeNull();
    expect(discordSessionError({ message: "Discord: 401 Unauthorized" })).toBe(
      DISCORD_SESSION_REJECTED,
    );
    expect(discordSessionError({ message: "token revoked" })).toBe(
      DISCORD_SESSION_REJECTED,
    );
    expect(discordSessionError("discord authentication failed")).toBe(
      DISCORD_SESSION_REJECTED,
    );
    expect(discordSessionError({ message: "Bridge offline" })).toBeNull();
    expect(discordSessionError(new Error("boom"))).toBeNull();
    expect(discordSessionError(null)).toBeNull();
    expect(DISCORD_BROWSER_STOPPED_HINT).toContain("Discord");
    expect(DISCORD_FINISH_SIGN_IN_HINT).toContain("Discord");
  });

  it("maps login codes and failed accounts while keeping non-auth errors", () => {
    expect(discordLoginCodeMessage("verification_required")).toBe(
      translate("en", "discord.verificationRequired"),
    );
    expect(discordLoginCodeMessage("login_rejected")).toBe(
      translate("en", "discord.loginRejected"),
    );
    expect(discordLoginCodeMessage("captcha_rejected")).toBe(
      translate("en", "captcha.rejected"),
    );
    expect(discordLoginCodeMessage("other")).toBeNull();
    expect(
      discordAccountFailure({
        status: "error",
        last_error: "Discord: discord authentication failed",
      }),
    ).toBe(DISCORD_SESSION_REJECTED);
    expect(
      discordAccountFailure({ status: "connecting", last_error: null }),
    ).toBeNull();
    expect(
      discordAccountFailure({
        status: "error",
        last_error: "Discord: bridge unavailable",
      }),
    ).toBe("Discord: bridge unavailable");
    expect(discordAccountFailure({ status: "error", last_error: null })).toBe(
      DISCORD_SESSION_REJECTED,
    );
    const leaked = discordAccountFailure({
      status: "error",
      last_error: `bridge said ${TOKEN} failed`,
    });
    expect(leaked).not.toContain(TOKEN);
    expect(leaked).toContain("[redacted-token]");
  });

  it("redacts tokens and URLs before logging", () => {
    const line = redactDiscordSecrets(
      `failed at https://discord.com/channels/@me?token=secret Bearer abc.def ${TOKEN} password=hunter2`,
    );
    expect(line).not.toContain(TOKEN);
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain("discord.com/channels");
    expect(line).toContain("[redacted-token]");
    const issue = discordIssueLine("message", new Error(`bad ${TOKEN}`));
    expect(issue).toContain("ppipac discord-login message");
    expect(issue).not.toContain(TOKEN);
    expect(discordIssueLine("finish", "plain url https://discord.com/login")).not.toContain(
      "https://discord.com/login",
    );
  });

  it("advances the WebView recovery state machine safely", () => {
    let state = discordRecoveryReset(DISCORD_LOGIN_RECOVERY_INITIAL);
    state = discordRecoveryProcessGone(state, { visible: true, generation: 0 });
    expect(state.stopped).toBe(true);
    expect(
      discordRecoveryProcessGone(state, { visible: true, generation: 0 }),
    ).toBe(state);
    const reloaded = discordRecoveryReloadStarted(state);
    expect(reloaded.generation).toBe(1);
    expect(reloaded.reloading).toBe(true);
    expect(reloaded.stopped).toBe(false);
    expect(discordRecoveryLoadStarted(reloaded)).toEqual({
      generation: 1,
      stopped: false,
      reloading: false,
    });
    expect(
      discordRecoveryProcessGone(DISCORD_LOGIN_RECOVERY_INITIAL, {
        visible: false,
        generation: 0,
      }),
    ).toBe(DISCORD_LOGIN_RECOVERY_INITIAL);
    expect(
      discordRecoveryProcessGone(DISCORD_LOGIN_RECOVERY_INITIAL, {
        visible: true,
        generation: 2,
      }),
    ).toBe(DISCORD_LOGIN_RECOVERY_INITIAL);
  });

  it("clears browser data best-effort even when native steps throw", async () => {
    const cookieManager = {
      clearAll: vi.fn().mockRejectedValue(new Error("no store")),
      flush: vi.fn().mockResolvedValue(undefined),
    };
    const injectScript = vi.fn();
    const clearCache = vi.fn();
    const clearHistory = vi.fn(() => {
      throw new Error("unsupported");
    });
    const clearFormData = vi.fn();
    await clearDiscordBrowserData({
      cookieManager,
      injectScript,
      clearCache,
      clearHistory,
      clearFormData,
    });
    expect(injectScript).toHaveBeenCalledWith(DISCORD_CLEAR_STORAGE_SCRIPT);
    expect(clearHistory).toHaveBeenCalled();
    expect(clearFormData).toHaveBeenCalled();
    expect(clearCache).toHaveBeenCalledWith(true);
    expect(cookieManager.clearAll).toHaveBeenCalledWith(true);
    expect(cookieManager.flush).toHaveBeenCalled();
    await clearDiscordBrowserData({ cookieManager: null });
  });

  it("loads the login page only after the old cookies are gone", async () => {
    const order: string[] = [];
    let finish = () => {};
    const cleanup = new Promise<void>((resolve) => {
      finish = () => {
        order.push("cleared");
        resolve();
      };
    });
    const page = discordCleanupSettled(cleanup).then(() => order.push("page"));
    await Promise.resolve();
    expect(order).toEqual([]);
    finish();
    await page;
    expect(order).toEqual(["cleared", "page"]);
    // A stuck or failing cookie store cannot block the sign-in.
    await discordCleanupSettled(new Promise(() => {}), 5);
    await discordCleanupSettled(Promise.reject(new Error("no jar")));
  });

  it("does not pretend to be another browser", () => {
    const sheet = readFileSync(
      fileURLToPath(
        new URL("../components/discord-login-sheet.tsx", import.meta.url).href,
      ),
      "utf8",
    );
    expect(sheet).not.toMatch(/userAgent=/);
  });

  it("ships every Discord locale key in every locale", () => {
    const keys = [
      "accounts.signInWithDiscord",
      "discord.signInTitle",
      "discord.hideHeader",
      "discord.hint",
      "discord.passkeyHint",
      "discord.loading",
      "discord.detecting",
      "discord.detectedTitle",
      "discord.detectedFallback",
      "discord.manualFallback",
      "discord.manualHint",
      "discord.missingToken",
      "discord.notSignedIn",
      "discord.timeout",
      "discord.sessionRejected",
      "discord.loginRejected",
      "discord.verificationRequired",
      "discord.alreadyConnected",
      "discord.pageLoadFailed",
      "discord.browserStoppedHint",
      "discord.unavailable",
      "discord.reload",
      "discord.finishSignInHint",
      "discord.signInAgain",
      "discord.finishing",
    ] as const;
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(translate(locale, key).trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(translate("cs", "discord.signInTitle")).not.toBe(
      translate("en", "discord.signInTitle"),
    );
    expect(translate("cs", "discord.hideHeader")).not.toBe(
      translate("en", "discord.hideHeader"),
    );
    expect(translate("cs", "accounts.signInWithDiscord")).not.toBe(
      translate("en", "accounts.signInWithDiscord"),
    );
  });
});
