import { beforeAll, describe, expect, it, vi } from "vitest";

import { loadAllDictionaries, translate } from "./i18n/locales";
import {
  loginChromeVisible,
  loginFloatingControlsVisible,
  loginFloatingIssueVisible,
} from "./login-chrome";
import {
  SNAPCHAT_ACCOUNTS_ORIGIN,
  SNAPCHAT_ALLOWED_HOSTS,
  SNAPCHAT_AUTH_COOKIE,
  SNAPCHAT_AUTH_COOKIE_NAMES,
  SNAPCHAT_AUTH_HOSTS,
  SNAPCHAT_BROWSER_STOPPED_HINT,
  SNAPCHAT_CAPTURE_POLL_MS,
  SNAPCHAT_CAPTURE_TIMEOUT_MS,
  SNAPCHAT_COOKIE_DOMAINS,
  SNAPCHAT_COOKIE_ORIGINS,
  SNAPCHAT_DEFAULT_LOGIN_CONFIG,
  SNAPCHAT_DEFAULT_LOGIN_URL,
  SNAPCHAT_DESKTOP_USER_AGENT,
  SNAPCHAT_FINISH_SIGN_IN_HINT,
  SNAPCHAT_LOGIN_RECOVERY_INITIAL,
  SNAPCHAT_LOGIN_URL,
  SNAPCHAT_MISSING_COOKIE,
  SNAPCHAT_NOT_SIGNED_IN,
  SNAPCHAT_PAGE_PROBE_SCRIPT,
  SNAPCHAT_PAGE_PROBE_TYPE,
  SNAPCHAT_SESSION_PROBE_TYPE,
  SNAPCHAT_SESSION_REJECTED,
  SNAPCHAT_WEB_ORIGIN,
  SNAPCHAT_WWW_ORIGIN,
  buildSnapchatWebSession,
  classifySnapchatNavigation,
  clearSnapchatBrowserData,
  harvestSnapchatCookies,
  isSnapchatAuthCookieName,
  normalizeSnapchatCookies,
  parseSnapchatCookieExpiry,
  parseSnapchatProbe,
  redactSnapchatSecrets,
  shouldDeletePendingSnapchatAccount,
  snapchatAccountFailure,
  snapchatAuthCookiePresent,
  snapchatAuthPath,
  snapchatCookieOrigins,
  snapchatExternalUrl,
  snapchatHostAllowed,
  snapchatIsAuthHost,
  snapchatIsLoginUrl,
  snapchatIsSnapchatHost,
  snapchatIssueLine,
  snapchatLoginCodeMessage,
  snapchatLoginConfig,
  snapchatOriginWhitelist,
  snapchatPageProbeScript,
  snapchatPageUrl,
  snapchatRecoveryLoadStarted,
  snapchatRecoveryProcessGone,
  snapchatRecoveryReloadStarted,
  snapchatRecoveryReset,
  snapchatSessionError,
  snapchatSignInReady,
  snapchatSignedInUrl,
  snapchatVerifyRequest,
  type SnapchatSessionProbe,
} from "./snapchat-session";

beforeAll(async () => {
  await loadAllDictionaries();
});

const BRIDGE_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36";

describe("Snapchat constants and copy", () => {
  it("matches the bridge desktop Chrome UA and login URL", () => {
    expect(SNAPCHAT_DESKTOP_USER_AGENT).toBe(BRIDGE_UA);
    expect(SNAPCHAT_LOGIN_URL).toBe("https://accounts.snapchat.com/v2/login");
    expect(SNAPCHAT_DEFAULT_LOGIN_URL).toBe(SNAPCHAT_LOGIN_URL);
    expect(SNAPCHAT_COOKIE_DOMAINS).toEqual([
      "accounts.snapchat.com",
      "web.snapchat.com",
      ".snapchat.com",
      "www.snapchat.com",
    ]);
    expect(SNAPCHAT_COOKIE_ORIGINS).toEqual([
      SNAPCHAT_ACCOUNTS_ORIGIN,
      SNAPCHAT_WEB_ORIGIN,
      SNAPCHAT_WWW_ORIGIN,
    ]);
    expect(SNAPCHAT_DEFAULT_LOGIN_CONFIG.userAgent).toBe(BRIDGE_UA);
    expect(SNAPCHAT_CAPTURE_POLL_MS).toBeGreaterThan(0);
    expect(SNAPCHAT_CAPTURE_TIMEOUT_MS).toBeGreaterThan(SNAPCHAT_CAPTURE_POLL_MS);
  });

  it("ships localized copy keys for all locales", () => {
    expect(translate("en", "snapchat.signInTitle")).toBe("Sign in to Snapchat");
    expect(translate("cs", "snapchat.signInTitle")).toContain("Snapchat");
    expect(translate("en", "accounts.signInWithSnapchat")).toBe(
      "Sign in with Snapchat",
    );
    expect(SNAPCHAT_NOT_SIGNED_IN).toBe(translate("en", "snapchat.notSignedIn"));
    expect(SNAPCHAT_SESSION_REJECTED).toBe(
      translate("en", "snapchat.sessionRejected"),
    );
    expect(SNAPCHAT_MISSING_COOKIE).toBe(translate("en", "snapchat.missingCookie"));
    expect(SNAPCHAT_FINISH_SIGN_IN_HINT).toBe(
      translate("en", "snapchat.finishSignInHint"),
    );
    expect(SNAPCHAT_BROWSER_STOPPED_HINT).toBe(
      translate("en", "snapchat.browserStoppedHint"),
    );
  });
});

describe("Snapchat navigation allow-list", () => {
  it("allows Snapchat hosts, login helpers and blank documents", () => {
    for (const url of [
      "https://accounts.snapchat.com/v2/login",
      "https://web.snapchat.com/",
      "https://www.snapchat.com/",
      "https://sc-cdn.net/assets/app.js",
      "https://accounts.google.com/o/oauth2/auth",
      "https://www.gstatic.com/x.js",
      "https://client-api.arkoselabs.com/fc/gt2/public_key/x",
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
      "about:blank",
      "about:srcdoc",
    ]) {
      expect(snapchatHostAllowed(url), url).toBe(true);
    }
    expect(snapchatIsSnapchatHost("https://web.snapchat.com/")).toBe(true);
    expect(snapchatIsSnapchatHost("https://accounts.google.com/")).toBe(false);
    expect(snapchatIsAuthHost("https://accounts.google.com/")).toBe(true);
    expect(snapchatPageUrl("https://accounts.snapchat.com/v2/login")).toBe(true);
    expect(SNAPCHAT_ALLOWED_HOSTS).toContain("snapchat.com");
    expect(SNAPCHAT_AUTH_HOSTS).toContain("google.com");
  });

  it("rejects non-https, lookalikes, userinfo smuggling and dangerous schemes", () => {
    for (const url of [
      "https://web.snapchat.com.evil.com/",
      "https://evil-snapchat.com/",
    ]) {
      expect(snapchatHostAllowed(url), url).toBe(false);
      expect(classifySnapchatNavigation(url).kind, url).toBe("external");
    }
    for (const url of [
      "https://evil.com@accounts.snapchat.com/",
      "https://accounts.snapchat.com@evil.com/",
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "file:///etc/passwd",
      "snapchat://login",
      "intent://snapchat.com#Intent;end",
      "https://accounts.snapchat.com\\@evil.com/",
      "https://web.snapchat.com/login with space",
      "",
    ]) {
      expect(snapchatHostAllowed(url), url).toBe(false);
      expect(snapchatExternalUrl(url), url).toBeNull();
    }
    // Plain http to a Snapchat host is not allowed inside the WebView; it
    // falls back to the external-browser path like any other foreign URL.
    expect(snapchatHostAllowed("http://web.snapchat.com/")).toBe(false);
    expect(snapchatExternalUrl("http://web.snapchat.com/")).toBe(
      "http://web.snapchat.com/",
    );
  });

  it("opens other top-level sites externally and blocks external subframes", () => {
    expect(classifySnapchatNavigation("https://example.com/")).toEqual({
      kind: "external",
      url: "https://example.com/",
    });
    expect(classifySnapchatNavigation("mailto:help@example.com")).toEqual({
      kind: "external",
      url: "mailto:help@example.com",
    });
    expect(classifySnapchatNavigation("tel:+420123456789")).toEqual({
      kind: "external",
      url: "tel:+420123456789",
    });
    expect(
      classifySnapchatNavigation("https://example.com/", { isTopFrame: false }),
    ).toEqual({ kind: "block" });
    expect(snapchatExternalUrl("https://example.com/")).toBe("https://example.com/");
    expect(snapchatOriginWhitelist()).toEqual(["*"]);
  });
});

describe("Snapchat signed-in detection", () => {
  it("keeps the person on Snapchat's page when Google sign-in would be refused", () => {
    const google = "https://accounts.google.com/v3/signin/identifier?flowName=x";
    expect(classifySnapchatNavigation(google)).toEqual({ kind: "googleSignIn" });
    expect(classifySnapchatNavigation(google, { isTopFrame: false })).toEqual({
      kind: "allow",
    });
    expect(
      classifySnapchatNavigation("https://www.google.com/recaptcha/api2/anchor"),
    ).toEqual({ kind: "allow" });
  });

  it("recognises web.snapchat.com and the welcome landing pages", () => {
    for (const url of [
      "https://web.snapchat.com/",
      "https://web.snapchat.com/chat",
      "https://accounts.snapchat.com/v2/welcome",
      "https://www.snapchat.com/v2/welcome",
    ]) {
      expect(snapchatSignedInUrl(url), url).toBe(true);
    }
    for (const url of [
      "https://accounts.snapchat.com/v2/login",
      "https://accounts.snapchat.com/v2/login?continue=web",
      "https://web.snapchat.com/login",
      "https://accounts.snapchat.com/",
      "https://web.snapchat.com.evil.com/",
      "http://web.snapchat.com/",
      "https://snapchat.com/",
    ]) {
      expect(snapchatSignedInUrl(url), url).toBe(false);
    }
  });

  it("identifies auth paths and login URLs", () => {
    expect(snapchatAuthPath("/v2/login")).toBe(true);
    expect(snapchatAuthPath("/v2/login?x=1")).toBe(true);
    expect(snapchatAuthPath("/v2/verify-email")).toBe(true);
    expect(snapchatAuthPath("/v2/welcome")).toBe(false);
    expect(snapchatIsLoginUrl(SNAPCHAT_LOGIN_URL)).toBe(true);
    expect(snapchatIsLoginUrl("https://web.snapchat.com/")).toBe(false);
  });

  it("requires both a signed-in page and a cookie auth signal", () => {
    const authMap = { [SNAPCHAT_AUTH_COOKIE]: "auth-value" };
    const ready = snapchatSignInReady(authMap, "https://web.snapchat.com/");
    expect(ready).toEqual({
      hasCookies: true,
      hasAuthCookie: true,
      signedInPage: true,
      ready: true,
    });

    expect(
      snapchatSignInReady(authMap, "https://accounts.snapchat.com/v2/login"),
    ).toMatchObject({ hasAuthCookie: true, signedInPage: false, ready: false });
    expect(
      snapchatSignInReady({ "sc-other": "1" }, "https://web.snapchat.com/"),
    ).toMatchObject({ hasCookies: true, hasAuthCookie: false, ready: false });
  });

  it("accepts a verified DOM probe signal only with an explicit auth cookie", () => {
    const probe: SnapchatSessionProbe = {
      url: "https://accounts.snapchat.com/v2/welcome",
      signedInPage: true,
      hasAppShell: true,
    };
    const ready = snapchatSignInReady(
      { [SNAPCHAT_AUTH_COOKIE]: "auth-value" },
      "https://accounts.snapchat.com/v2/welcome",
      probe,
    );
    expect(ready).toMatchObject({ hasAuthCookie: true, signedInPage: true, ready: true });
    // A DOM signal alone without the auth cookie is not signed in.
    const domOnly = snapchatSignInReady(
      { "sc-a-nonce": "nonce-value" },
      "https://accounts.snapchat.com/v2/welcome",
      probe,
    );
    expect(domOnly).toMatchObject({
      hasCookies: true,
      hasAuthCookie: false,
      signedInPage: true,
      ready: false,
    });
  });

  it("never treats a bare web.snapchat.com URL or nonce cookie as authenticated", () => {
    const readiness = snapchatSignInReady(
      { "sc-a-nonce": "nonce-value" },
      "https://web.snapchat.com/",
    );
    expect(readiness).toEqual({
      hasCookies: true,
      hasAuthCookie: false,
      signedInPage: true,
      ready: false,
    });
    expect(snapchatSignInReady({}, "https://web.snapchat.com/")).toMatchObject({
      hasCookies: false,
      hasAuthCookie: false,
      ready: false,
    });
    expect(
      snapchatSignInReady(
        { [SNAPCHAT_AUTH_COOKIE]: "auth-value" },
        "https://web.snapchat.com/",
      ),
    ).toMatchObject({ hasAuthCookie: true, signedInPage: true, ready: true });
  });

  it("recognises only explicit auth cookie names", () => {
    expect(SNAPCHAT_AUTH_COOKIE_NAMES).toEqual([
      "__Host-sc-a-auth-session",
      "sc-a-auth-session",
    ]);
    expect(isSnapchatAuthCookieName(SNAPCHAT_AUTH_COOKIE)).toBe(true);
    expect(isSnapchatAuthCookieName("sc-a-auth-session")).toBe(true);
    expect(isSnapchatAuthCookieName("sc-a-nonce")).toBe(false);
    expect(isSnapchatAuthCookieName("sc-a")).toBe(false);
    expect(isSnapchatAuthCookieName("sc-other")).toBe(false);
    expect(snapchatAuthCookiePresent({ [SNAPCHAT_AUTH_COOKIE]: "x" })).toBe(true);
    expect(snapchatAuthCookiePresent({ "sc-a-auth-session": "x" })).toBe(true);
    expect(snapchatAuthCookiePresent({ "sc-a-nonce": "x" })).toBe(false);
    expect(snapchatAuthCookiePresent({ "sc-a-nonce": "" })).toBe(false);
    expect(snapchatAuthCookiePresent({ other: "x" })).toBe(false);
  });
});

describe("Snapchat cookie normalization and harvesting", () => {
  it("normalizes CookieManager maps and preserves sameSite/expiration", () => {
    const cookies = normalizeSnapchatCookies(
      {
        "sc-a-nonce":
          "nonce-value; path=/; domain=.snapchat.com; secure; httpOnly; samesite=None; max-age=3600",
        "sc-preferences": {
          value: "prefs",
          path: "/chat",
          domain: ".snapchat.com",
          httpOnly: false,
          secure: true,
          sameSite: "no_restriction",
          expirationDate: 1_900_000_000,
        },
        "__Host-sc-a-auth-session": "auth-value",
        "google-cookie": {
          value: "drop-me",
          domain: ".google.com",
        },
      },
      "https://accounts.snapchat.com/",
    );
    expect(cookies).toHaveLength(3);
    const nonce = cookies.find((cookie) => cookie.name === "sc-a-nonce");
    expect(nonce).toMatchObject({
      name: "sc-a-nonce",
      value: "nonce-value",
      domain: ".snapchat.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "None",
    });
    expect(nonce?.expirationDate).toBeGreaterThan(1_700_000_000);
    const prefs = cookies.find((cookie) => cookie.name === "sc-preferences");
    expect(prefs).toMatchObject({
      value: "prefs",
      path: "/chat",
      sameSite: "None",
      expirationDate: 1_900_000_000,
    });
    expect(cookies.find((cookie) => cookie.name === SNAPCHAT_AUTH_COOKIE)).toMatchObject({
      domain: "accounts.snapchat.com",
      path: "/",
      secure: true,
    });
    expect(cookies.find((cookie) => cookie.name === "google-cookie")).toBeUndefined();
  });

  it("keeps Android name=value cookies parent-scoped and __Host- auth host-only", () => {
    const cookies = normalizeSnapchatCookies(
      {
        "web_session": {
          name: "web_session",
          value: "session-value",
          domain: null,
          path: null,
          secure: false,
          httpOnly: false,
        },
        [SNAPCHAT_AUTH_COOKIE]: {
          name: SNAPCHAT_AUTH_COOKIE,
          value: "auth-value",
          domain: null,
          path: null,
          secure: false,
          httpOnly: false,
        },
      },
      "https://web.snapchat.com/",
    );
    expect(cookies.find((cookie) => cookie.name === "web_session")).toEqual({
      name: "web_session",
      value: "session-value",
      domain: ".snapchat.com",
      path: "/",
      secure: false,
      httpOnly: false,
    });
    expect(cookies.find((cookie) => cookie.name === SNAPCHAT_AUTH_COOKIE)).toMatchObject({
      domain: "accounts.snapchat.com",
      path: "/",
    });
    // Other __Host- cookies keep the origin host when Android omits domain.
    const fromWeb = normalizeSnapchatCookies(
      { "__Host-web-state": "state" },
      "https://web.snapchat.com/",
    );
    expect(fromWeb[0]?.domain).toBe("web.snapchat.com");
    // Explicit iOS domain scopes are preserved.
    const parent = normalizeSnapchatCookies(
      [{ name: "sc-a-nonce", value: "1", domain: ".snapchat.com", path: "/" }],
      "https://web.snapchat.com/",
    );
    expect(parent[0]?.domain).toBe(".snapchat.com");
    const hostOnly = normalizeSnapchatCookies(
      [{ name: "host_only_cookie", value: "1", domain: "accounts.snapchat.com" }],
      "https://accounts.snapchat.com/",
    );
    expect(hostOnly[0]?.domain).toBe("accounts.snapchat.com");
  });

  it("parses iOS/Android expires strings into epoch seconds and drops expired cookies", () => {
    expect(parseSnapchatCookieExpiry(1_900_000_000)).toBe(1_900_000_000);
    expect(parseSnapchatCookieExpiry(1_900_000_000_000)).toBe(1_900_000_000);
    expect(parseSnapchatCookieExpiry("1900000000")).toBe(1_900_000_000);
    expect(parseSnapchatCookieExpiry("2030-03-17T17:46:40.000Z")).toBe(
      1_900_000_000,
    );
    expect(parseSnapchatCookieExpiry("2030-03-17T19:46:40.000+02:00")).toBe(
      1_900_000_000,
    );
    expect(parseSnapchatCookieExpiry("2030-03-17T19:46:40.000 GMT+02:00")).toBe(
      1_900_000_000,
    );
    expect(parseSnapchatCookieExpiry(undefined)).toBeUndefined();
    expect(parseSnapchatCookieExpiry("")).toBeUndefined();
    expect(parseSnapchatCookieExpiry("not-a-date")).toBeUndefined();
    expect(parseSnapchatCookieExpiry(0)).toBe(0);
    expect(parseSnapchatCookieExpiry(-1)).toBe(-1);
    expect(parseSnapchatCookieExpiry("0")).toBe(0);
    expect(parseSnapchatCookieExpiry("Thu, 01 Jan 1970 00:00:00 GMT")).toBe(0);
    expect(parseSnapchatCookieExpiry("1970-01-01T00:00:00.000Z")).toBe(0);

    const now = 1_700_000_000;
    const cookies = normalizeSnapchatCookies(
      {
        "sc-iso-expiry": {
          name: "sc-iso-expiry",
          value: "1",
          domain: ".snapchat.com",
          expires: "2030-03-17T17:46:40.000Z",
        },
        "sc-numeric-expiry": {
          name: "sc-numeric-expiry",
          value: "1",
          domain: ".snapchat.com",
          expirationDate: 1_900_000_000,
        },
        "sc-expired": {
          name: "sc-expired",
          value: "1",
          domain: ".snapchat.com",
          expires: "2020-01-01T00:00:00.000Z",
        },
        "sc-epoch-zero": {
          name: "sc-epoch-zero",
          value: "1",
          domain: ".snapchat.com",
          expires: "Thu, 01 Jan 1970 00:00:00 GMT",
        },
        "sc-expired-number": {
          name: "sc-expired-number",
          value: "1",
          domain: ".snapchat.com",
          expirationDate: 0,
        },
        "sc-invalid-expiry": {
          name: "sc-invalid-expiry",
          value: "1",
          domain: ".snapchat.com",
          expires: "not-a-date",
        },
        "sc-session": {
          name: "sc-session",
          value: "1",
          domain: ".snapchat.com",
        },
        [SNAPCHAT_AUTH_COOKIE]: {
          name: SNAPCHAT_AUTH_COOKIE,
          value: "auth",
          expires: "2030-03-17T17:46:40.000Z",
        },
      },
      "https://accounts.snapchat.com/",
      { nowSeconds: now },
    );
    expect(cookies.map((cookie) => cookie.name).sort()).toEqual([
      "__Host-sc-a-auth-session",
      "sc-invalid-expiry",
      "sc-iso-expiry",
      "sc-numeric-expiry",
      "sc-session",
    ]);
    expect(cookies.find((cookie) => cookie.name === "sc-iso-expiry")?.expirationDate).toBe(
      1_900_000_000,
    );
    expect(cookies.find((cookie) => cookie.name === "sc-numeric-expiry")?.expirationDate).toBe(
      1_900_000_000,
    );
    expect(cookies.find((cookie) => cookie.name === "sc-invalid-expiry")).not.toHaveProperty(
      "expirationDate",
    );
    expect(cookies.find((cookie) => cookie.name === "sc-session")).not.toHaveProperty(
      "expirationDate",
    );
    expect(cookies.find((cookie) => cookie.name === SNAPCHAT_AUTH_COOKIE)?.domain).toBe(
      "accounts.snapchat.com",
    );
  });

  it("normalizes RFC-style and max-age expiry strings", () => {
    const now = 1_700_000_000;
    const cookies = normalizeSnapchatCookies(
      {
        "sc-rfc": "v; expires=Wed, 21 Oct 2030 07:28:00 GMT; domain=.snapchat.com",
        "sc-age": "v; max-age=3600; domain=.snapchat.com",
        "sc-dead": "v; max-age=-1; domain=.snapchat.com",
      },
      "https://web.snapchat.com/",
      { nowSeconds: now },
    );
    expect(cookies.find((cookie) => cookie.name === "sc-rfc")?.expirationDate).toBe(
      Math.floor(Date.parse("Wed, 21 Oct 2030 07:28:00 GMT") / 1000),
    );
    expect(cookies.find((cookie) => cookie.name === "sc-age")?.expirationDate).toBe(
      now + 3600,
    );
    expect(cookies.find((cookie) => cookie.name === "sc-dead")).toBeUndefined();
  });

  it("keeps __Host- auth cookies host-only even with a parent domain", () => {
    const cookies = normalizeSnapchatCookies(
      [
        {
          name: "__Host-sc-a-auth-session",
          value: "auth",
          domain: ".snapchat.com",
          path: "/",
          secure: true,
          httpOnly: true,
        },
        {
          name: "__Host-web-state",
          value: "state",
          domain: ".snapchat.com",
          path: "/",
        },
      ],
      "https://accounts.snapchat.com/",
    );
    expect(cookies.find((cookie) => cookie.name === SNAPCHAT_AUTH_COOKIE)?.domain).toBe(
      "accounts.snapchat.com",
    );
    expect(cookies.find((cookie) => cookie.name === "__Host-web-state")?.domain).toBe(
      "web.snapchat.com",
    );
  });

  it("normalizes arrays, single objects and drops malformed entries", () => {
    const cookies = normalizeSnapchatCookies([
      { name: "sc-a-one", value: "1", domain: "web.snapchat.com" },
      { name: "sc-a-one", value: "2", domain: "web.snapchat.com" },
      { name: "", value: "bad" },
      { name: "bad name", value: "bad" },
      { name: "sc-bad", value: "x", domain: "evil.com" },
      "not-a-cookie",
    ]);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatchObject({ name: "sc-a-one", value: "2" });
    expect(
      normalizeSnapchatCookies({
        name: "sc-single",
        value: "v",
        domain: ".snapchat.com",
        sameSite: "strict",
      }),
    ).toEqual([
      {
        name: "sc-single",
        value: "v",
        domain: ".snapchat.com",
        path: "/",
        secure: true,
        httpOnly: false,
        sameSite: "Strict",
      },
    ]);
  });

  it("harvests across origins, dedupes by name/domain/path and keeps host-only cookies", () => {
    const cookies = harvestSnapchatCookies([
      {
        origin: "https://accounts.snapchat.com/",
        cookies: {
          [SNAPCHAT_AUTH_COOKIE]: "auth-value",
          "sc-a-nonce": {
            value: "first",
            domain: ".snapchat.com",
            path: "/",
          },
        },
      },
      {
        origin: "https://web.snapchat.com/",
        cookies: {
          "sc-a-nonce": {
            value: "second",
            domain: ".snapchat.com",
            path: "/",
          },
          web_session: {
            value: "web-value",
            domain: "web.snapchat.com",
            path: "/",
          },
        },
      },
      {
        origin: "https://www.snapchat.com/",
        cookies: {
          "sc-a-nonce": {
            value: "third",
            domain: ".snapchat.com",
            path: "/",
          },
        },
      },
    ]);
    expect(cookies.map((cookie) => cookie.name).sort()).toEqual([
      "__Host-sc-a-auth-session",
      "sc-a-nonce",
      "web_session",
    ]);
    expect(cookies.find((cookie) => cookie.name === "sc-a-nonce")?.value).toBe(
      "third",
    );
    expect(cookies.find((cookie) => cookie.name === SNAPCHAT_AUTH_COOKIE)?.domain).toBe(
      "accounts.snapchat.com",
    );
    expect(cookies.find((cookie) => cookie.name === "web_session")?.domain).toBe(
      "web.snapchat.com",
    );
  });

  it("adds configured Snapchat cookie domains to the read origins", () => {
    const origins = snapchatCookieOrigins([
      "accounts.snapchat.com",
      ".snapchat.com",
      "evil.com",
    ]);
    expect(origins.slice(0, 3)).toEqual([
      SNAPCHAT_ACCOUNTS_ORIGIN,
      SNAPCHAT_WEB_ORIGIN,
      SNAPCHAT_WWW_ORIGIN,
    ]);
    expect(origins).toContain("https://snapchat.com/");
    expect(origins).not.toContain("https://evil.com/");
  });
});

describe("Snapchat page probe", () => {
  it("parses valid probe messages and rejects spoofed ones", () => {
    const probeScript = snapchatPageProbeScript("nonce-1");
    expect(probeScript).toContain(SNAPCHAT_SESSION_PROBE_TYPE);
    expect(probeScript).toContain("nonce-1");
    expect(probeScript).not.toContain("document.cookie");
    expect(SNAPCHAT_PAGE_PROBE_SCRIPT).toContain(SNAPCHAT_PAGE_PROBE_TYPE);
    expect(SNAPCHAT_PAGE_PROBE_SCRIPT).not.toContain("document.cookie");

    const valid = JSON.stringify({
      type: SNAPCHAT_SESSION_PROBE_TYPE,
      nonce: "nonce-1",
      url: "https://web.snapchat.com/",
      signedInPage: true,
      hasAppShell: true,
    });
    expect(parseSnapchatProbe(valid, "nonce-1")).toEqual({
      url: "https://web.snapchat.com/",
      signedInPage: true,
      hasAppShell: true,
    });
    expect(parseSnapchatProbe(valid, "other-nonce")).toBeNull();
    expect(parseSnapchatProbe("not-json")).toBeNull();
    expect(
      parseSnapchatProbe(
        JSON.stringify({
          type: SNAPCHAT_SESSION_PROBE_TYPE,
          nonce: "nonce-1",
          url: "https://web.snapchat.com.evil.com/",
          signedInPage: true,
        }),
        "nonce-1",
      ),
    ).toBeNull();
  });
});

describe("Snapchat login handshake and session helpers", () => {
  it("validates login/start values and falls back to defaults", () => {
    expect(
      snapchatLoginConfig({
        login_url: "https://accounts.snapchat.com/v2/login?continue=x",
        user_agent: BRIDGE_UA,
        cookie_domains: ["accounts.snapchat.com", "web.snapchat.com", "evil.com"],
      }),
    ).toEqual({
      loginUrl: "https://accounts.snapchat.com/v2/login?continue=x",
      userAgent: BRIDGE_UA,
      cookieDomains: ["accounts.snapchat.com", "web.snapchat.com"],
    });
    expect(
      snapchatLoginConfig({
        login_url: "https://evil.com/login",
        user_agent: "bad\nua",
        cookie_domains: null,
      }),
    ).toEqual(SNAPCHAT_DEFAULT_LOGIN_CONFIG);
    expect(snapchatLoginConfig(null)).toEqual(SNAPCHAT_DEFAULT_LOGIN_CONFIG);
  });

  it("builds a validated session and verify request", () => {
    const cookies = normalizeSnapchatCookies(
      { [SNAPCHAT_AUTH_COOKIE]: "auth-value" },
      "https://accounts.snapchat.com/",
    );
    const session = buildSnapchatWebSession(
      cookies,
      BRIDGE_UA,
      SNAPCHAT_LOGIN_URL,
    );
    expect(session).toMatchObject({
      userAgent: BRIDGE_UA,
      loginUrl: SNAPCHAT_LOGIN_URL,
      cookies: [{ name: SNAPCHAT_AUTH_COOKIE }],
    });
    expect(snapchatVerifyRequest(session!)).toEqual({
      cookies: session!.cookies,
      user_agent: BRIDGE_UA,
    });
    expect(buildSnapchatWebSession([], BRIDGE_UA)).toBeNull();
    expect(buildSnapchatWebSession(cookies, "bad\nua")).toBeNull();
  });

  it("maps bridge codes and errors to localized copy", () => {
    expect(snapchatLoginCodeMessage("login_rejected")).toBe(
      translate("en", "snapchat.sessionRejected"),
    );
    expect(snapchatLoginCodeMessage("browser_unavailable")).toBe(
      translate("en", "snapchat.verifyUnavailable"),
    );
    expect(snapchatLoginCodeMessage("other")).toBeNull();
    expect(
      snapchatSessionError(
        new Error("Snapchat did not accept these cookies. Sign in again."),
      ),
    ).toBe(translate("en", "snapchat.sessionRejected"));
    expect(snapchatSessionError({ message: "browser_unavailable" })).toBe(
      translate("en", "snapchat.verifyUnavailable"),
    );
    expect(snapchatSessionError("cookies are required")).toBe(
      translate("en", "snapchat.missingCookie"),
    );
    expect(snapchatSessionError("something else")).toBeNull();
    expect(
      snapchatAccountFailure({
        status: "error",
        last_error: "Snapchat did not accept these cookies",
      }),
    ).toBe(translate("en", "snapchat.sessionRejected"));
    expect(snapchatAccountFailure({ status: "connecting", last_error: null })).toBeNull();
  });

  it("redacts cookies and query values from issue lines", () => {
    const line = snapchatIssueLine(
      "finish",
      new Error(
        "failed cookies=secret-value __Host-sc-a-auth-session=abc123 https://web.snapchat.com/x",
      ),
    );
    expect(line).toContain("ppipac snapchat-login finish:");
    expect(line).not.toContain("secret-value");
    expect(line).not.toContain("abc123");
    expect(line).not.toContain("https://web.snapchat.com");
    expect(redactSnapchatSecrets("sc-a-nonce=xyz")).not.toContain("xyz");
  });

  it("clears the browser storage even when individual steps fail", async () => {
    const clearAll = vi.fn().mockResolvedValue(true);
    const flush = vi.fn().mockRejectedValue(new Error("flush failed"));
    const injectScript = vi.fn();
    const clearCache = vi.fn();
    const clearHistory = vi.fn(() => {
      throw new Error("no history");
    });
    const clearFormData = vi.fn();
    await clearSnapchatBrowserData({
      cookieManager: { clearAll, flush },
      injectScript,
      clearCache,
      clearHistory,
      clearFormData,
    });
    expect(injectScript).toHaveBeenCalledTimes(1);
    expect(clearCache).toHaveBeenCalledWith(true);
    expect(clearHistory).toHaveBeenCalled();
    expect(clearFormData).toHaveBeenCalled();
    expect(clearAll).toHaveBeenCalledWith(true);
    expect(flush).toHaveBeenCalled();
  });

  it("only deletes a pending Snapchat account when cancellation is safe", () => {
    expect(
      shouldDeletePendingSnapchatAccount({
        reconnecting: false,
        verifyAttempted: false,
        clearRejection: false,
      }),
    ).toBe(true);
    expect(
      shouldDeletePendingSnapchatAccount({
        reconnecting: false,
        verifyAttempted: true,
        clearRejection: false,
      }),
    ).toBe(false);
    expect(
      shouldDeletePendingSnapchatAccount({
        reconnecting: false,
        verifyAttempted: true,
        clearRejection: true,
      }),
    ).toBe(true);
    expect(
      shouldDeletePendingSnapchatAccount({
        reconnecting: true,
        verifyAttempted: false,
        clearRejection: true,
      }),
    ).toBe(false);
  });

  it("keeps a Snapchat session's expired cookies out of verification", () => {
    const cookies = normalizeSnapchatCookies(
      [
        {
          name: SNAPCHAT_AUTH_COOKIE,
          value: "live-auth",
          expires: "2030-03-17T17:46:40.000Z",
        },
        {
          name: "sc-expired",
          value: "old",
          expires: "2020-01-01T00:00:00.000Z",
        },
      ],
      "https://accounts.snapchat.com/",
      { nowSeconds: 1_700_000_000 },
    );
    const session = buildSnapchatWebSession(
      cookies,
      BRIDGE_UA,
      SNAPCHAT_LOGIN_URL,
      1_700_000_000,
    );
    expect(session?.cookies.map((cookie) => cookie.name)).toEqual([
      SNAPCHAT_AUTH_COOKIE,
    ]);
    expect(
      buildSnapchatWebSession(
        [
          {
            name: "sc-expired",
            value: "old",
            expirationDate: 1_600_000_000,
          },
        ],
        BRIDGE_UA,
        null,
        1_700_000_000,
      ),
    ).toBeNull();
  });

  it("tracks the WebView renderer recovery lifecycle", () => {
    let state = SNAPCHAT_LOGIN_RECOVERY_INITIAL;
    state = snapchatRecoveryLoadStarted(state);
    expect(state).toMatchObject({ stopped: false, reloading: false });
    state = snapchatRecoveryProcessGone(state, { visible: true, generation: 0 });
    expect(state.stopped).toBe(true);
    // A stale generation or hidden sheet does not mark it stopped.
    expect(
      snapchatRecoveryProcessGone(state, { visible: true, generation: 1 }).stopped,
    ).toBe(true);
    const reset = snapchatRecoveryReset(state);
    expect(reset.stopped).toBe(false);
    const reloaded = snapchatRecoveryReloadStarted(reset);
    expect(reloaded).toMatchObject({ generation: 1, reloading: true, stopped: false });
    expect(
      snapchatRecoveryProcessGone(reloaded, { visible: true, generation: 1 }).stopped,
    ).toBe(false);
    expect(
      snapchatRecoveryProcessGone(state, { visible: false, generation: 0 }).stopped,
    ).toBe(true);
    expect(
      snapchatRecoveryProcessGone(snapchatRecoveryReset(state), {
        visible: false,
        generation: 0,
      }).stopped,
    ).toBe(false);
  });

  it("works with the shared login chrome visibility rules", () => {
    expect(loginChromeVisible(false)).toBe(true);
    expect(loginChromeVisible(true)).toBe(false);
    expect(loginFloatingControlsVisible(true, "signingIn")).toBe(true);
    expect(loginFloatingControlsVisible(true, "detected")).toBe(false);
    expect(loginFloatingIssueVisible(true, "signingIn", true)).toBe(true);
    expect(loginFloatingIssueVisible(false, "signingIn", true)).toBe(false);
  });
});
