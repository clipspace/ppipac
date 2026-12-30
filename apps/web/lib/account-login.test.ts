//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import {
  applyLoginResult,
  EMPTY_LOGIN_FLOW,
  loginAcceptsInput,
  loginPanelFor,
  loginPhaseFor,
  loginRequestFor,
  loginWaitsForCaptcha,
  normalizeCaptchaChallenge,
  normalizeLoginMethod,
  snapchatVerifyRequest,
  type AccountLoginFlow,
} from "@/lib/account-login";
import { ApiError } from "@/lib/api";

function flow(overrides: Partial<AccountLoginFlow> = {}): AccountLoginFlow {
  return { ...EMPTY_LOGIN_FLOW, ...overrides };
}

describe("interactive login state machine", () => {
  it("maps every server state to a visible step", () => {
    expect(loginPhaseFor("code_sent")).toBe("code");
    expect(loginPhaseFor("password_required")).toBe("password");
    expect(loginPhaseFor("browser_required")).toBe("browser");
    expect(loginPhaseFor("connected")).toBe("connected");
    expect(loginPhaseFor("code_invalid")).toBe("code");
    expect(loginPhaseFor("error")).toBe("error");
    expect(loginPhaseFor("captcha_required")).toBe("captcha");
    expect(loginPhaseFor("some_future_state")).toBe("error");
  });

  it("treats a captcha challenge as an answerable step, not a failure", () => {
    const next = applyLoginResult(flow(), {
      state: "captcha_required",
      detail: "Solve the captcha.",
      captcha: {
        sitekey: "site-key",
        service: "hcaptcha",
        rqdata: "rq-data",
      },
    });
    expect(next.phase).toBe("captcha");
    expect(next.error).toBeNull();
    expect(next.captcha).toMatchObject({
      sitekey: "site-key",
      rqdata: "rq-data",
    });
    expect(loginWaitsForCaptcha(next)).toBe(true);
    expect(loginPanelFor(next)).toEqual({
      heading: null,
      input: null,
      resend: false,
    });
    expect(loginAcceptsInput(next)).toBe(false);

    // A malformed challenge keeps the previous one for a retry.
    const again = applyLoginResult(next, {
      state: "captcha_required",
      captcha: null,
    });
    expect(again.captcha?.sitekey).toBe("site-key");

    const code = applyLoginResult(again, {
      state: "code_sent",
      detail: "2FA code sent",
    });
    expect(code.phase).toBe("code");
    expect(code.captcha).toBeNull();
    expect(loginWaitsForCaptcha(code)).toBe(false);
    expect(loginPanelFor(flow())).toEqual({
      heading: null,
      input: null,
      resend: true,
    });
    expect(loginPanelFor(flow({ phase: "error" }))).toEqual({
      heading: "failed",
      input: null,
      resend: false,
    });
    expect(normalizeCaptchaChallenge({ sitekey: "  " })).toBeNull();
  });

  it("keeps the delivery method and masked destination through a rejected code", () => {
    const sent = applyLoginResult(flow(), {
      state: "code_sent",
      detail: "Discord wants your 6-digit 2FA code.",
      method: "sms",
      destination: "+420 *** 789",
    });
    expect(sent.phase).toBe("code");
    expect(sent.method).toBe("sms");
    expect(sent.destination).toBe("+420 *** 789");

    const wrong = applyLoginResult(sent, {
      state: "code_invalid",
      detail: "Discord rejected that 2FA code",
    });
    expect(wrong.phase).toBe("code");
    expect(wrong.method).toBe("sms");
    expect(wrong.destination).toBe("+420 *** 789");

    const done = applyLoginResult(wrong, {
      state: "connected",
      detail: null,
    });
    expect(done.method).toBeNull();
    expect(done.destination).toBeNull();
    expect(normalizeLoginMethod("SMS")).toBe("sms");
    expect(normalizeLoginMethod("telegram")).toBeNull();
    expect(normalizeLoginMethod(null)).toBeNull();
  });

  it("keeps the browser step and its metadata for Snapchat", () => {
    const browser = applyLoginResult(flow(), {
      state: "browser_required",
      detail: "Sign in to Snapchat in the browser.",
      login_url: "https://accounts.snapchat.com/v2/login",
      user_agent: "Mozilla/5.0 SnapWeb",
      cookie_domains: ["accounts.snapchat.com", ".snapchat.com"],
    });
    expect(browser.phase).toBe("browser");
    expect(browser.browser?.loginUrl).toBe(
      "https://accounts.snapchat.com/v2/login",
    );
    expect(browser.browser?.userAgent).toBe("Mozilla/5.0 SnapWeb");
    expect(browser.browser?.cookieDomains).toEqual([
      "accounts.snapchat.com",
      ".snapchat.com",
    ]);
    expect(browser.error).toBeNull();
  });

  it("stays on the browser step when pasted cookies are rejected", () => {
    const browser = flow({
      phase: "browser",
      browser: {
        loginUrl: "https://accounts.snapchat.com/v2/login",
        userAgent: null,
        cookieDomains: [],
      },
    });
    const rejected = applyLoginResult(browser, {
      state: "error",
      detail: "Snapchat did not accept these cookies.",
    });
    expect(rejected.phase).toBe("browser");
    expect(rejected.error).toContain("did not accept");
    expect(rejected.browser?.loginUrl).toContain("accounts.snapchat.com");
  });

  it("rejects unsafe browser login URLs from the server", () => {
    for (const url of [
      "javascript:alert(1)",
      "http://accounts.snapchat.com/v2/login",
      "https://accounts.snapchat.com.evil.test/v2/login",
      "https://example.test/login",
    ]) {
      const browser = applyLoginResult(flow(), {
        state: "browser_required",
        detail: null,
        login_url: url,
      });
      expect(browser.phase).toBe("browser");
      expect(browser.browser?.loginUrl, url).toBeNull();
    }
    const valid = applyLoginResult(flow(), {
      state: "browser_required",
      detail: null,
      login_url: "https://web.snapchat.com/",
    });
    expect(valid.browser?.loginUrl).toBe("https://web.snapchat.com/");
  });

  it("shows a fallback error when rejected cookies have no server detail", () => {
    const rejected = applyLoginResult(flow({ phase: "browser" }), {
      state: "error",
      detail: null,
    });
    expect(rejected.phase).toBe("browser");
    expect(rejected.error).toMatch(/did not accept/i);
  });

  it("walks code_sent -> password_required -> connected", () => {
    const codeSent = applyLoginResult(flow(), {
      state: "code_sent",
      detail: "Telegram sent a code to +420…",
    });
    expect(codeSent.phase).toBe("code");
    expect(codeSent.detail).toContain("Telegram");
    expect(codeSent.error).toBeNull();

    const password = applyLoginResult(codeSent, {
      state: "password_required",
      detail: "Two-step verification is on.",
    });
    expect(password.phase).toBe("password");
    expect(password.error).toBeNull();

    const done = applyLoginResult(password, {
      state: "connected",
      detail: null,
    });
    expect(done.phase).toBe("connected");
    expect(done.detail).toBeNull();
  });

  it("keeps the code step for a rejected code and allows retry", () => {
    const code = flow({ phase: "code", detail: "Code sent" });
    const next = applyLoginResult(code, {
      state: "code_invalid",
      detail: "That code was not accepted.",
    });
    expect(next.phase).toBe("code");
    expect(next.error).toMatch(/not accepted/i);
    expect(next.detail).toBe("That code was not accepted.");
  });

  it("surfaces a terminal error with the server detail", () => {
    const next = applyLoginResult(flow({ phase: "code" }), {
      state: "error",
      detail: "The bridge rejected the session.",
    });
    expect(next.phase).toBe("error");
    expect(next.error).toBe("The bridge rejected the session.");
  });
});

describe("interactive login request bodies", () => {
  it("sends a trimmed code only on the code step", () => {
    const code = flow({ phase: "code" });
    expect(loginRequestFor(code, "  12345 ", "")).toEqual({ code: "12345" });
    expect(loginRequestFor(code, "   ", "")).toBeNull();
    expect(loginAcceptsInput(code)).toBe(true);
  });

  it("sends the password only on the two-step step", () => {
    const password = flow({ phase: "password" });
    expect(loginRequestFor(password, "12345", "hunter2")).toEqual({
      password: "hunter2",
    });
    expect(loginRequestFor(password, "12345", "")).toBeNull();
    expect(loginAcceptsInput(password)).toBe(true);
  });

  it("sends nothing before the server asks for input", () => {
    expect(loginRequestFor(flow(), "12345", "hunter2")).toBeNull();
    expect(loginAcceptsInput(flow())).toBe(false);
  });
});

describe("Snapchat cookie paste", () => {
  it("accepts a Cookie header, optionally prefixed with Cookie:", () => {
    expect(snapchatVerifyRequest("  sc-main=abc; sc-aux=def  ")).toEqual({
      ok: true,
      request: { cookies: "sc-main=abc; sc-aux=def" },
      error: null,
    });
    expect(
      snapchatVerifyRequest("Cookie: __Host-sc-a-auth-session=secret"),
    ).toEqual({
      ok: true,
      request: { cookies: "__Host-sc-a-auth-session=secret" },
      error: null,
    });
  });

  it("accepts cookie JSON arrays and maps", () => {
    const array = snapchatVerifyRequest(
      '[{"name":"sc-main","value":"abc","domain":".snapchat.com"}]',
    );
    expect(array.ok).toBe(true);
    expect(array.request?.cookies).toEqual([
      { name: "sc-main", value: "abc", domain: ".snapchat.com" },
    ]);
    expect(array.request?.storage_state).toBeUndefined();

    const map = snapchatVerifyRequest('{"sc-main":"abc"}');
    expect(map.ok).toBe(true);
    expect(map.request?.cookies).toEqual({ "sc-main": "abc" });
  });

  it("lifts cookies out of a Playwright storage state", () => {
    const parsed = snapchatVerifyRequest(
      JSON.stringify({
        cookies: [{ name: "sc-main", value: "abc", domain: ".snapchat.com" }],
        origins: [],
      }),
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.request?.cookies).toEqual([
      { name: "sc-main", value: "abc", domain: ".snapchat.com" },
    ]);
    expect(parsed.request?.storage_state).toEqual({
      cookies: [{ name: "sc-main", value: "abc", domain: ".snapchat.com" }],
      origins: [],
    });
  });

  it("rejects empty input and malformed JSON before calling the server", () => {
    const empty = snapchatVerifyRequest("   ");
    expect(empty.ok).toBe(false);
    expect(empty.request).toBeNull();
    expect(empty.error).toMatch(/Paste/);

    const bad = snapchatVerifyRequest("{not json");
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/valid JSON/);
  });
});

describe("409 login_not_supported", () => {
  it("turns the code into a readable sentence, not the raw code", () => {
    const error = new ApiError(409, "login_not_supported", "login_not_supported");
    expect(error.displayMessage).toContain("no login code");
    expect(error.displayMessage).not.toContain("login_not_supported");
  });
});
