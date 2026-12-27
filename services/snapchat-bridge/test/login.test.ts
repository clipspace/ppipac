import { describe, expect, it } from "vitest";

import { DESKTOP_CHROME_USER_AGENT, SNAPCHAT_LOGIN_URL } from "../src/constants.js";
import { loginStartResult, verifySnapchatLogin } from "../src/login.js";
import { isSnapchatLoginUrl } from "../src/snapchat/probe.js";
import {
  FakeBrowserDriver,
  TOKEN,
  defaultIdentity,
  sampleCredentials,
  testConfig,
  testLogger,
} from "./helpers.js";

describe("Snapchat login URL detection", () => {
  it("requires an exact snapchat.com host or subdomain boundary", () => {
    expect(isSnapchatLoginUrl("https://accounts.snapchat.com/v2/login")).toBe(true);
    expect(isSnapchatLoginUrl("https://web.snapchat.com/login")).toBe(true);
    expect(isSnapchatLoginUrl("https://web.snapchat.com/")).toBe(false);
    expect(isSnapchatLoginUrl("https://evilsnapchat.com/v2/login")).toBe(false);
    expect(isSnapchatLoginUrl("https://snapchat.com.evil.example/login")).toBe(false);
  });
});

describe("Snapchat login handshake", () => {
  it("returns browser_required with login URL, desktop UA, and cookie domains", () => {
    expect(loginStartResult()).toEqual({
      state: "browser_required",
      detail: expect.any(String),
      login_url: SNAPCHAT_LOGIN_URL,
      user_agent: DESKTOP_CHROME_USER_AGENT,
      cookie_domains: [
        "accounts.snapchat.com",
        "web.snapchat.com",
        ".snapchat.com",
        "www.snapchat.com",
      ],
    });
  });

  it("verifies cookies in a throwaway context and returns a vaultable credential blob", async () => {
    const driver = new FakeBrowserDriver();
    driver.pageHandler = () => defaultIdentity();
    const outcome = await verifySnapchatLogin({
      accountId: "acc-1",
      rawCredentials: sampleCredentials(),
      driver,
      config: testConfig(),
      logger: testLogger(),
    });
    expect(outcome.result.state).toBe("connected");
    expect(outcome.result.credentials).toMatchObject({
      mode: "user",
      user_agent: expect.stringContaining("Chrome/"),
      cookies: expect.any(Array),
      storage_state: {
        cookies: expect.any(Array),
        origins: [],
      },
    });
    expect(outcome.remoteUserId).toBe("11111111-1111-4111-8111-111111111111");
    expect(outcome.displayName).toBe("Snap Tester");
    const context = driver.lastContext;
    expect(context?.addedCookies).toHaveLength(2);
    const auth = context?.addedCookies.find(
      (cookie) => cookie.name === "__Host-sc-a-auth-session",
    );
    expect(auth).toMatchObject({
      domain: "accounts.snapchat.com",
      path: "/",
      secure: true,
    });
    expect(driver.browsers[0]?.closed).toBe(true);
    expect(context?.closed).toBe(true);
    expect(context?.pages[0]?.closed).toBe(true);
  });

  it("rejects cookies when web.snapchat.com redirects to the login page", async () => {
    const driver = new FakeBrowserDriver();
    driver.pageHandler = (_script, _arg, page) => {
      page.urlValue = "https://accounts.snapchat.com/v2/login";
      return defaultIdentity({ ok: false, authenticated: false, reason: "not_snapchat" });
    };
    const outcome = await verifySnapchatLogin({
      accountId: "acc-1",
      rawCredentials: sampleCredentials(),
      driver,
      config: testConfig({ snapchatStartTimeoutMs: 40 }),
      logger: testLogger(),
    });
    expect(outcome.result).toMatchObject({
      state: "error",
      code: "login_rejected",
    });
    expect(outcome.credentials).toBeNull();
    expect(driver.browsers[0]?.closed).toBe(true);
  });

  it("rejects cookies when the store stays unauthenticated", async () => {
    const driver = new FakeBrowserDriver();
    driver.pageHandler = () =>
      defaultIdentity({ ok: true, authenticated: false, userId: "", reason: "unauthenticated" });
    const outcome = await verifySnapchatLogin({
      accountId: "acc-1",
      rawCredentials: sampleCredentials(),
      driver,
      config: testConfig({ snapchatStartTimeoutMs: 40 }),
      logger: testLogger(),
    });
    expect(outcome.result).toMatchObject({ state: "error", code: "login_rejected" });
    expect(driver.browsers[0]?.closed).toBe(true);
  });

  it("reports browser failures as a structured error without throwing", async () => {
    const driver = new FakeBrowserDriver();
    driver.launchFailure = new Error("browser missing");
    const outcome = await verifySnapchatLogin({
      accountId: "acc-1",
      rawCredentials: sampleCredentials(),
      driver,
      config: testConfig(),
      logger: testLogger(),
    });
    expect(outcome.result).toMatchObject({
      state: "error",
      code: "browser_unavailable",
    });
    expect(JSON.stringify(outcome.result)).not.toContain(TOKEN);
    expect(JSON.stringify(outcome.result)).not.toContain("session-cookie-value");
  });

  it("rejects missing cookies before launching a browser", async () => {
    const driver = new FakeBrowserDriver();
    await expect(
      verifySnapchatLogin({
        accountId: "acc-1",
        rawCredentials: { user_agent: "UA" },
        driver,
        config: testConfig(),
        logger: testLogger(),
      }),
    ).rejects.toThrow(/cookies/);
    expect(driver.launchCount).toBe(0);
  });
});
