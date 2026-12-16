import { describe, expect, it } from "vitest";

import {
  CAPTCHA_TOKEN_MAX_LENGTH,
  captchaHostAllowed,
  captchaHtml,
  captchaWidgetSupported,
  normalizeCaptchaChallenge,
  parseCaptchaMessage,
  validCaptchaToken,
} from "./captcha";

describe("captcha host allow-list", () => {
  it("allows hCaptcha and the Discord/Instagram hosts, subdomains included", () => {
    expect(captchaHostAllowed("https://hcaptcha.com/")).toBe(true);
    expect(captchaHostAllowed("https://js.hcaptcha.com/1/api.js")).toBe(true);
    expect(captchaHostAllowed("https://newassets.hcaptcha.com/x")).toBe(true);
    expect(captchaHostAllowed("https://discord.com/login")).toBe(true);
    expect(captchaHostAllowed("https://www.instagram.com/")).toBe(true);
    expect(captchaHostAllowed("about:blank")).toBe(true);
  });

  it("rejects everything else", () => {
    expect(captchaHostAllowed("http://hcaptcha.com/")).toBe(false);
    expect(captchaHostAllowed("https://evil.com/")).toBe(false);
    expect(captchaHostAllowed("https://hcaptcha.com.evil.com/")).toBe(false);
    expect(captchaHostAllowed("https://evil-hcaptcha.com/")).toBe(false);
    // Userinfo cannot smuggle another host past the check.
    expect(captchaHostAllowed("https://evil.com@hcaptcha.com/")).toBe(false);
    expect(captchaHostAllowed("javascript:alert(1)")).toBe(false);
    expect(captchaHostAllowed("file:///etc/passwd")).toBe(false);
    expect(captchaHostAllowed("data:text/html,<h1>x</h1>")).toBe(false);
    expect(captchaHostAllowed("")).toBe(false);
  });
});

describe("captcha challenge", () => {
  it("keeps the widget fields and defaults the service", () => {
    expect(
      normalizeCaptchaChallenge({
        sitekey: "site-key",
        session_id: "session-id",
        rqdata: "rq-data",
        rqtoken: "rq-token",
      }),
    ).toEqual({
      sitekey: "site-key",
      service: "hcaptcha",
      session_id: "session-id",
      rqdata: "rq-data",
      rqtoken: "rq-token",
    });
  });

  it("needs a sitekey", () => {
    expect(normalizeCaptchaChallenge({ service: "hcaptcha" })).toBeNull();
    expect(normalizeCaptchaChallenge(null)).toBeNull();
    expect(normalizeCaptchaChallenge("site-key")).toBeNull();
  });

  it("only renders hCaptcha", () => {
    expect(captchaWidgetSupported({ sitekey: "k", service: "hcaptcha" })).toBe(true);
    expect(captchaWidgetSupported({ sitekey: "k", service: "recaptcha" })).toBe(false);
    expect(captchaWidgetSupported(null)).toBe(false);
  });
});

describe("captcha token", () => {
  it("accepts an opaque printable token and trims it", () => {
    const token = "P1_eyJhbGciOiJIUzI1NiJ9.abc-def_ghi";
    expect(validCaptchaToken(` ${token} `)).toBe(token);
  });

  it("rejects what cannot be a token", () => {
    expect(validCaptchaToken("")).toBeNull();
    expect(validCaptchaToken("short")).toBeNull();
    expect(validCaptchaToken("two words in one token")).toBeNull();
    expect(validCaptchaToken("line\nbreak-token-value")).toBeNull();
    expect(validCaptchaToken("x".repeat(CAPTCHA_TOKEN_MAX_LENGTH + 1))).toBeNull();
    expect(validCaptchaToken(42)).toBeNull();
    expect(validCaptchaToken(null)).toBeNull();
  });

  it("reads the page's messages", () => {
    expect(parseCaptchaMessage(JSON.stringify({ token: "P1_token-value" }))).toEqual({
      kind: "token",
      token: "P1_token-value",
    });
    expect(parseCaptchaMessage(JSON.stringify({ error: "expired" }))).toEqual({
      kind: "error",
      message: "expired",
    });
    expect(parseCaptchaMessage("not json")).toBeNull();
    expect(parseCaptchaMessage(JSON.stringify({ token: "" }))).toBeNull();
    expect(parseCaptchaMessage(JSON.stringify({ other: 1 }))).toBeNull();
    expect(parseCaptchaMessage(undefined)).toBeNull();
  });
});

describe("captcha page", () => {
  const html = captchaHtml({
    sitekey: "site-key",
    service: "hcaptcha",
    rqdata: "rq-data",
  });

  it("renders hCaptcha with the challenge's sitekey and rqdata", () => {
    expect(html).toContain("https://js.hcaptcha.com/1/api.js");
    expect(html).toContain('"site-key"');
    expect(html).toContain('"rq-data"');
    expect(html).toContain("hcaptcha.render");
  });

  it("posts the token back and never asks for a password", () => {
    expect(html).toContain("ReactNativeWebView.postMessage");
    expect(html).toContain("post({ token: token })");
    expect(html).not.toMatch(/type=["']?password/i);
    expect(html).not.toContain("Discord password");
  });

  it("cannot break out of the inline script", () => {
    const evil = captchaHtml({
      sitekey: "</script><script>alert(1)</script>",
      service: "hcaptcha",
      rqdata: "\u2028</script>",
    });
    expect(evil).not.toContain("</script><script>alert(1)");
    expect(evil).toContain("\\u003c/script\\u003e");
    expect(evil).toContain("\\u2028");
  });
});
