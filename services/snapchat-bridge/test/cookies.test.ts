import { describe, expect, it } from "vitest";

import {
  cookiesFromContext,
  credentialsBlob,
  normalizeCookies,
  normalizeStorageState,
  parseCookieString,
  parseCredentials,
  parseStartCredentials,
  parseUserAgent,
  toPlaywrightCookies,
  toStorageState,
} from "../src/cookies.js";
import { DESKTOP_CHROME_USER_AGENT } from "../src/constants.js";
import { BadRequestError } from "../src/errors.js";
import { sampleCredentials } from "./helpers.js";

describe("cookie normalization", () => {
  it("keeps __Host- auth cookies host-only on accounts.snapchat.com", () => {
    const cookies = normalizeCookies([
      {
        name: "__Host-sc-a-auth-session",
        value: "secret",
        domain: ".snapchat.com",
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
      {
        name: "sc-a-nonce",
        value: "nonce",
        domain: ".snapchat.com",
        path: "/",
        httpOnly: false,
        secure: true,
        sameSite: "None",
      },
    ]);
    const auth = cookies.find((cookie) => cookie.name === "__Host-sc-a-auth-session");
    expect(auth).toMatchObject({
      domain: "accounts.snapchat.com",
      path: "/",
      secure: true,
      httpOnly: true,
      host_only: true,
      sameSite: "Lax",
    });
    const nonce = cookies.find((cookie) => cookie.name === "sc-a-nonce");
    expect(nonce).toMatchObject({
      domain: ".snapchat.com",
      host_only: false,
      sameSite: "None",
    });
    const pw = toPlaywrightCookies(cookies);
    expect(pw.find((c) => c.name === "__Host-sc-a-auth-session")).toMatchObject({
      domain: "accounts.snapchat.com",
      path: "/",
      secure: true,
    });
    expect(pw.find((c) => c.name === "__Host-sc-a-auth-session")?.expires).toBeUndefined();
  });

  it("accepts Android CookieManager map values with attributes", () => {
    const cookies = normalizeCookies({
      "__Host-sc-a-auth-session": "auth-value",
      "sc-a-nonce": "nonce-value; path=/; domain=.snapchat.com; secure; httpOnly; samesite=None",
    });
    expect(cookies).toHaveLength(2);
    expect(cookies.find((c) => c.name === "__Host-sc-a-auth-session")).toMatchObject({
      value: "auth-value",
      domain: "accounts.snapchat.com",
      host_only: true,
    });
    expect(cookies.find((c) => c.name === "sc-a-nonce")).toMatchObject({
      value: "nonce-value",
      domain: ".snapchat.com",
      host_only: false,
      httpOnly: true,
      sameSite: "None",
    });
  });

  it("accepts a Cookie header string and preserves base64-ish values", () => {
    const parsed = parseCookieString("a=abc==; b=def");
    expect(parsed).toEqual([
      { name: "a", value: "abc==" },
      { name: "b", value: "def" },
    ]);
    const cookies = normalizeCookies("__Host-sc-a-auth-session=a=bc; sc-a-nonce=xyz");
    expect(cookies.map((c) => [c.name, c.value, c.domain])).toEqual([
      ["__Host-sc-a-auth-session", "a=bc", "accounts.snapchat.com"],
      ["sc-a-nonce", "xyz", ".snapchat.com"],
    ]);
  });

  it("accepts host-only subdomain cookies and web host __Host- cookies", () => {
    const cookies = normalizeCookies([
      { name: "web_session", value: "1", domain: "web.snapchat.com", path: "/" },
      { name: "__Host-web-state", value: "1", domain: ".snapchat.com", path: "/" },
    ]);
    expect(cookies.find((c) => c.name === "web_session")).toMatchObject({
      domain: "web.snapchat.com",
      host_only: true,
    });
    expect(cookies.find((c) => c.name === "__Host-web-state")).toMatchObject({
      domain: "web.snapchat.com",
      host_only: true,
    });
  });

  it("normalizes apex domain cookies to a parent-domain cookie", () => {
    const cookies = normalizeCookies([
      { name: "sc-a-nonce", value: "1", domain: "snapchat.com", path: "/" },
      { name: "sc-other", value: "2", domain: "www.snapchat.com", path: "/" },
    ]);
    expect(cookies.find((c) => c.name === "sc-a-nonce")).toMatchObject({
      domain: ".snapchat.com",
      host_only: false,
    });
    expect(cookies.find((c) => c.name === "sc-other")).toMatchObject({
      domain: "www.snapchat.com",
      host_only: true,
    });
  });

  it("rejects non-snapchat domains and invalid names/values/paths", () => {
    expect(() =>
      normalizeCookies([{ name: "sid", value: "1", domain: "evil.example" }]),
    ).toThrow(BadRequestError);
    expect(() =>
      normalizeCookies([{ name: "bad name", value: "1" }]),
    ).toThrow(BadRequestError);
    expect(() =>
      normalizeCookies([{ name: "ok", value: "bad;value" }]),
    ).toThrow(BadRequestError);
    expect(() =>
      normalizeCookies([{ name: "ok", value: "1", path: "no-slash" }]),
    ).toThrow(BadRequestError);
    expect(() =>
      normalizeCookies([{ name: "__Host-bad", value: "1", path: "/x" }]),
    ).toThrow(BadRequestError);
  });

  it("drops expired cookies and fails when nothing usable remains", () => {
    const now = 1_700_000_000;
    const cookies = normalizeCookies(
      [
        { name: "old", value: "1", expires: now - 10 },
        { name: "fresh", value: "2", expires: now + 100 },
      ],
      { nowSeconds: now },
    );
    expect(cookies.map((c) => c.name)).toEqual(["fresh"]);
    expect(() =>
      normalizeCookies([{ name: "old", value: "1", expires: now - 10 }], {
        nowSeconds: now,
      }),
    ).toThrow(BadRequestError);
  });

  it("deduplicates by name/domain/path with the last value winning", () => {
    const cookies = normalizeCookies([
      { name: "sc-a-nonce", value: "first", domain: ".snapchat.com", path: "/" },
      { name: "sc-a-nonce", value: "second", domain: ".snapchat.com", path: "/" },
    ]);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]?.value).toBe("second");
  });

  it("enforces cookie count and value length limits", () => {
    expect(() =>
      normalizeCookies([{ name: "huge", value: "x".repeat(5000) }]),
    ).toThrow(BadRequestError);
    const many = Array.from({ length: 201 }, (_, index) => ({
      name: `c${index}`,
      value: "v",
    }));
    expect(() => normalizeCookies(many)).toThrow(BadRequestError);
  });
});

describe("credential parsing", () => {
  it("parses explicit cookies, user agent, and builds storage_state", () => {
    const credentials = parseCredentials(sampleCredentials());
    expect(credentials.cookies).toHaveLength(2);
    expect(credentials.user_agent).toContain("Chrome/");
    expect(credentials.storage_state?.origins).toEqual([]);
    expect(credentials.storage_state?.cookies.map((c) => c.domain)).toEqual([
      "accounts.snapchat.com",
      ".snapchat.com",
    ]);
  });

  it("accepts a Playwright storage_state with no explicit cookies", () => {
    const state = normalizeStorageState({
      cookies: [
        {
          name: "__Host-sc-a-auth-session",
          value: "v",
          domain: ".snapchat.com",
          path: "/",
          expires: 4_000_000_000,
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
        },
      ],
      origins: [],
    });
    expect(state?.cookies[0]).toMatchObject({
      domain: "accounts.snapchat.com",
      httpOnly: true,
    });
    const credentials = parseCredentials({
      user_agent: "Custom/1.0",
      storage_state: state,
    });
    expect(credentials.cookies).toHaveLength(1);
    expect(credentials.cookies[0]?.domain).toBe("accounts.snapchat.com");
    expect(credentials.user_agent).toBe("Custom/1.0");
    expect(credentials.storage_state?.cookies[0]?.expires).toBe(4_000_000_000);
  });

  it("lets explicit cookies override storage_state copies", () => {
    const credentials = parseCredentials(
      sampleCredentials({
        storage_state: {
          cookies: [
            {
              name: "__Host-sc-a-auth-session",
              value: "stale",
              domain: "accounts.snapchat.com",
              path: "/",
            },
          ],
          origins: [],
        },
      }),
    );
    const auth = credentials.cookies.find((c) => c.name === "__Host-sc-a-auth-session");
    expect(auth?.value).toBe("session-cookie-value");
  });

  it("rejects missing cookies and malformed credentials", () => {
    expect(() => parseCredentials({})).toThrow(BadRequestError);
    expect(() => parseCredentials(null)).toThrow(BadRequestError);
    expect(() => parseCredentials({ cookies: [], user_agent: "x" })).toThrow(BadRequestError);
    expect(() =>
      parseCredentials(sampleCredentials({ user_agent: "bad\nagent" })),
    ).toThrow(BadRequestError);
  });

  it("allows an empty credential blob only for start (account created before login)", () => {
    const empty = parseStartCredentials({});
    expect(empty).toEqual({
      cookies: [],
      user_agent: DESKTOP_CHROME_USER_AGENT,
      storage_state: null,
    });
    expect(parseStartCredentials({ mode: "user" }).cookies).toEqual([]);
    expect(parseStartCredentials(sampleCredentials()).cookies).toHaveLength(2);
    expect(() => parseStartCredentials({ cookies: [] })).toThrow(BadRequestError);
    expect(() => parseStartCredentials({ user_agent: "bad\nagent" })).toThrow(
      BadRequestError,
    );
  });

  it("defaults missing user agent to the desktop Chrome constant", () => {
    expect(parseUserAgent(undefined)).toBe(DESKTOP_CHROME_USER_AGENT);
    expect(parseUserAgent("")).toBe(DESKTOP_CHROME_USER_AGENT);
  });

  it("builds the vaultable connected login blob", () => {
    const cookies = normalizeCookies(sampleCredentials()["cookies"]);
    const blob = credentialsBlob(cookies, DESKTOP_CHROME_USER_AGENT);
    expect(blob).toMatchObject({
      mode: "user",
      user_agent: DESKTOP_CHROME_USER_AGENT,
    });
    expect(Array.isArray(blob["cookies"])).toBe(true);
    expect(blob["storage_state"]).toEqual(toStorageState(cookies));
  });

  it("accepts server-normalized expirationDate cookies and preserves host_only", () => {
    const cookies = normalizeCookies([
      {
        name: "sc-main",
        value: "abc",
        domain: ".snapchat.com",
        path: "/",
        expirationDate: 4_000_000_000,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
        host_only: false,
      },
    ]);
    expect(cookies[0]).toMatchObject({
      name: "sc-main",
      domain: ".snapchat.com",
      expires: 4_000_000_000,
      host_only: false,
    });
  });

  it("filters non-Snapchat cookies from a live browser context", () => {
    const cookies = cookiesFromContext([
      {
        name: "__Host-sc-a-auth-session",
        value: "v",
        domain: "accounts.snapchat.com",
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
      {
        name: "SAPISID",
        value: "google-cookie",
        domain: ".google.com",
        path: "/",
        secure: true,
      },
    ]);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]?.name).toBe("__Host-sc-a-auth-session");
    expect(cookiesFromContext([])).toEqual([]);
  });

  it("converts canonical cookies to storage state without internal host_only", () => {
    const state = toStorageState(normalizeCookies(sampleCredentials()["cookies"]));
    expect(state.cookies[0]).not.toHaveProperty("host_only");
    expect(state.cookies[0]?.domain).toBe("accounts.snapchat.com");
  });
});
