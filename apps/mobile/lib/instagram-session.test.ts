import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  INSTAGRAM_BROWSER_STOPPED_HINT,
  INSTAGRAM_CLEAR_STORAGE_SCRIPT,
  INSTAGRAM_FINISH_SIGN_IN_HINT,
  clearInstagramBrowserData,
  INSTAGRAM_LOGIN_CLICK_SCRIPT,
  INSTAGRAM_LOGIN_RECOVERY_INITIAL,
  INSTAGRAM_LOGIN_URL,
  INSTAGRAM_MOBILE_USER_AGENT,
  INSTAGRAM_NOT_SIGNED_IN,
  INSTAGRAM_PAGE_PROBE_SCRIPT,
  INSTAGRAM_PASSWORD_ONLY_HINT,
  INSTAGRAM_PASSKEY_BLOCKED_HINT,
  INSTAGRAM_PASSKEY_BLOCKED_SCRIPT,
  INSTAGRAM_PASSKEY_BLOCKED_TYPE,
  INSTAGRAM_SESSION_REJECTED,
  instagramAccountCredentials,
  instagramAuthRoute,
  instagramFloatingBackVisible,
  instagramHostAllowed,
  instagramIsLoginUrl,
  instagramIssueLine,
  instagramLoginChromeVisible,
  instagramLoginClickNeeded,
  instagramLoginDetection,
  instagramLoginMessage,
  instagramLoginPhase,
  instagramOriginWhitelist,
  instagramRecoveryLoadStarted,
  instagramRecoveryProcessGone,
  instagramRecoveryReloadStarted,
  instagramRecoveryReset,
  instagramSessionAvailable,
  instagramSessionError,
  instagramSignInReady,
  isInstagramPasskeyBlockedMessage,
  readInstagramSession,
} from "./instagram-session";

const mobileRoot = decodeURIComponent(new URL("../", import.meta.url).pathname);
const repoRoot = decodeURIComponent(new URL("../../../", import.meta.url).pathname);

describe("Instagram host allow-list", () => {
  it("allows Instagram and its asset hosts, subdomains included", () => {
    expect(instagramHostAllowed("https://www.instagram.com/accounts/login/")).toBe(true);
    expect(instagramHostAllowed("https://instagram.com/")).toBe(true);
    expect(instagramHostAllowed("https://i.instagram.com/api/v1/")).toBe(true);
    expect(instagramHostAllowed("https://static.cdninstagram.com/rsrc.php")).toBe(true);
    expect(instagramHostAllowed("https://instagram.fprg1-1.fna.fbcdn.net/x.jpg")).toBe(true);
    expect(instagramHostAllowed("about:blank")).toBe(true);
  });

  it("rejects everything else", () => {
    expect(instagramHostAllowed("http://www.instagram.com/")).toBe(false);
    expect(instagramHostAllowed("https://evil.com/")).toBe(false);
    expect(instagramHostAllowed("https://instagram.com.evil.com/")).toBe(false);
    expect(instagramHostAllowed("https://evil-instagram.com/")).toBe(false);
    // Userinfo cannot smuggle another host past the check.
    expect(instagramHostAllowed("https://evil.com@instagram.com/")).toBe(false);
    expect(instagramHostAllowed("javascript:alert(1)")).toBe(false);
    expect(instagramHostAllowed("file:///etc/passwd")).toBe(false);
    expect(instagramHostAllowed("data:text/html,<h1>x</h1>")).toBe(false);
    expect(instagramHostAllowed("")).toBe(false);
  });

  it("builds https-only origin patterns for each allowed host", () => {
    const whitelist = instagramOriginWhitelist();
    expect(whitelist).toContain("https://instagram.com");
    expect(whitelist).toContain("https://*.instagram.com");
    expect(whitelist).toContain("https://*.cdninstagram.com");
    expect(whitelist).toContain("about:blank");
    expect(whitelist.every((entry) => entry === "about:blank" || entry.startsWith("https://"))).toBe(true);
    expect(whitelist.some((entry) => entry.startsWith("http://"))).toBe(false);
  });
});

describe("Instagram cookie reader", () => {
  const full = {
    sessionid: { value: "sid-value", httpOnly: true },
    ds_user_id: { value: "42" },
    csrftoken: { value: "csrf-value" },
    mid: { value: "mid-value" },
    ig_did: { value: "did-value" },
    rur: { value: "rur-value" },
    datr: { value: "not-part-of-the-session" },
    empty: { value: "   " },
  };

  it("keeps the required cookies and the device hints", () => {
    expect(readInstagramSession(full)).toEqual({
      ok: true,
      session: {
        sessionid: "sid-value",
        ds_user_id: "42",
        csrftoken: "csrf-value",
        mid: "mid-value",
        ig_did: "did-value",
        rur: "rur-value",
      },
    });
  });

  it("accepts plain string values and leaves out the optional ones", () => {
    const result = readInstagramSession({
      sessionid: " sid ",
      ds_user_id: "42",
      csrftoken: "csrf",
    });
    expect(result).toEqual({
      ok: true,
      session: { sessionid: "sid", ds_user_id: "42", csrftoken: "csrf" },
    });
  });

  it("names only the required cookies that are missing", () => {
    expect(readInstagramSession({ csrftoken: "csrf" })).toEqual({
      ok: false,
      missing: ["sessionid", "ds_user_id"],
    });
    expect(readInstagramSession({ sessionid: "sid", ds_user_id: "42" })).toEqual({
      ok: false,
      missing: ["csrftoken"],
    });
  });

  it("treats empty, malformed and separator-carrying values as missing", () => {
    for (const bad of ["", "   ", "a;b", "line\nbreak", 42, null, undefined]) {
      expect(
        readInstagramSession({
          sessionid: typeof bad === "string" ? bad : { value: bad },
          ds_user_id: "42",
          csrftoken: "csrf",
        }),
      ).toEqual({ ok: false, missing: ["sessionid"] });
    }
    expect(readInstagramSession(null)).toEqual({
      ok: false,
      missing: ["sessionid", "ds_user_id", "csrftoken"],
    });
    expect(readInstagramSession("sessionid=sid")).toEqual({
      ok: false,
      missing: ["sessionid", "ds_user_id", "csrftoken"],
    });
  });

  it("never puts a cookie value in the failure", () => {
    const result = readInstagramSession({ sessionid: "secret" });
    const text = JSON.stringify(result);
    expect(text).not.toContain("secret");
    expect(text).toContain("ds_user_id");
  });
});

describe("Instagram session availability", () => {
  it("is true only when the handoff could succeed", () => {
    expect(
      instagramSessionAvailable({
        sessionid: "sid",
        ds_user_id: "42",
        csrftoken: "csrf",
      }),
    ).toBe(true);
    // Same rules as the reader: partial or unusable cookies are not a session.
    expect(instagramSessionAvailable({ sessionid: "sid" })).toBe(false);
    expect(
      instagramSessionAvailable({ sessionid: " ", ds_user_id: "42", csrftoken: "csrf" }),
    ).toBe(false);
    expect(instagramSessionAvailable({})).toBe(false);
    expect(instagramSessionAvailable(undefined)).toBe(false);
  });

  it("agrees with the reader for every jar", () => {
    const jars = [
      null,
      {},
      { sessionid: "sid" },
      { sessionid: "sid", ds_user_id: "42", csrftoken: "csrf" },
      { sessionid: "a;b", ds_user_id: "42", csrftoken: "csrf" },
    ];
    for (const jar of jars) {
      expect(instagramSessionAvailable(jar)).toBe(readInstagramSession(jar).ok);
    }
  });
});

describe("Instagram sign-in detection", () => {
  it("reports a signed-in browser from sessionid + ds_user_id", () => {
    expect(
      instagramLoginDetection({
        sessionid: { value: "sid" },
        ds_user_id: { value: "42" },
      }),
    ).toEqual({ signedIn: true, userId: "42", username: null });
  });

  it("uses a handle cookie only when one is there", () => {
    expect(
      instagramLoginDetection({
        sessionid: "sid",
        ds_user_id: "42",
        username: "me",
      }),
    ).toEqual({ signedIn: true, userId: "42", username: "me" });
  });

  it("is not signed in while the jar is partial or unusable", () => {
    for (const jar of [
      null,
      {},
      { sessionid: "sid" },
      { ds_user_id: "42" },
      { sessionid: " ", ds_user_id: "42" },
      { sessionid: "a;b", ds_user_id: "42" },
    ]) {
      expect(instagramLoginDetection(jar).signedIn).toBe(false);
    }
  });

  it("is weaker than the handoff: csrftoken may still be missing", () => {
    const jar = { sessionid: "sid", ds_user_id: "42" };
    expect(instagramLoginDetection(jar).signedIn).toBe(true);
    expect(instagramSessionAvailable(jar)).toBe(false);
  });
});

describe("Instagram credentials and errors", () => {
  const session = {
    sessionid: "sid",
    ds_user_id: "42",
    csrftoken: "csrf",
    mid: "mid",
  };

  it("nests the cookies under web_session and tags the sign-in mode", () => {
    expect(instagramAccountCredentials("  me  ", session)).toEqual({
      mode: "user",
      username: "me",
      web_session: session,
    });
    // The browser session identifies the account; no username is sent when
    // the form has none.
    expect(instagramAccountCredentials(undefined, session)).toEqual({
      mode: "user",
      web_session: session,
    });
    expect(instagramAccountCredentials("   ", session)).toEqual({
      mode: "user",
      web_session: session,
    });
    // The optional hints travel only when the browser had them.
    expect(
      instagramAccountCredentials("me", {
        sessionid: "sid",
        ds_user_id: "42",
        csrftoken: "csrf",
      }).web_session,
    ).toEqual({ sessionid: "sid", ds_user_id: "42", csrftoken: "csrf" });
  });

  it("maps an incomplete session to the honest message", () => {
    expect(
      instagramSessionError({
        status: 400,
        code: "bad_request",
        message: "web_session needs sessionid, ds_user_id and csrftoken",
      }),
    ).toBe(INSTAGRAM_NOT_SIGNED_IN);
    expect(
      instagramSessionError({
        code: "bad_request",
        message: "web_session.sessionid is required",
      }),
    ).toBe(INSTAGRAM_NOT_SIGNED_IN);
  });

  it("maps a rejected or expired session, and leaves unknown errors alone", () => {
    expect(
      instagramSessionError({
        message: "Instagram rejected the browser session (HTTP 401).",
      }),
    ).toBe(INSTAGRAM_SESSION_REJECTED);
    expect(
      instagramSessionError({
        code: "login_required",
        message: "login required",
      }),
    ).toBe(INSTAGRAM_SESSION_REJECTED);
    expect(
      instagramSessionError({
        message:
          "Instagram did not accept that session - it looks like you are not signed in in the browser.",
      }),
    ).toBe(INSTAGRAM_SESSION_REJECTED);
    expect(instagramSessionError({ message: "The request failed." })).toBeNull();
    expect(instagramSessionError(new Error("boom"))).toBeNull();
    expect(instagramSessionError(null)).toBeNull();
  });

  it("keeps the bridge's sentence for a finished login", () => {
    const expired =
      "Instagram rejected the browser session (HTTP 401). The cookies have expired or were signed out; sign in to Instagram in ppipac again.";
    expect(instagramLoginMessage({ state: "error", detail: expired })).toBe(expired);
    expect(instagramLoginMessage({ state: "error", detail: "  " })).toBe(
      INSTAGRAM_SESSION_REJECTED,
    );
    expect(instagramLoginMessage({ state: "connected", detail: "Signed in as @me." })).toBeNull();
    expect(instagramLoginMessage({ state: "password_required" })).toBeNull();
  });
});

describe("Instagram login page direct entry", () => {
  it("opens the login form with a realistic mobile user agent", () => {
    expect(INSTAGRAM_LOGIN_URL).toBe("https://www.instagram.com/accounts/login/");
    expect(INSTAGRAM_MOBILE_USER_AGENT).toContain("Mobile");
    expect(INSTAGRAM_MOBILE_USER_AGENT).toMatch(/iPhone|Android/);
  });

  it("recognises the login URL separately from auth routes", () => {
    expect(instagramIsLoginUrl("https://www.instagram.com/accounts/login/")).toBe(true);
    expect(instagramIsLoginUrl("https://www.instagram.com/accounts/login/?next=%2F")).toBe(true);
    expect(instagramIsLoginUrl("https://www.instagram.com/")).toBe(false);
    expect(instagramIsLoginUrl("https://www.instagram.com/challenge/")).toBe(false);

    expect(instagramAuthRoute("https://www.instagram.com/accounts/login/")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/accounts/login")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/challenge/")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/two_factor/")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/accounts/emailsignup/")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/emailsignup/")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/accounts/password/reset/")).toBe(true);
    expect(instagramAuthRoute("https://www.instagram.com/")).toBe(false);
    expect(instagramAuthRoute("https://www.instagram.com/someone/p/")).toBe(false);
  });

  it("clicks the landing page login link once, never on the login form", () => {
    const landing = {
      url: "https://www.instagram.com/",
      hasLoginLink: true,
      loginLinkText: "Log in or sign up",
      pageText:
        "Share everyday moments with your close friends. Open Instagram. Log in or sign up",
      hasLoginForm: false,
      hasProfileLink: false,
    };
    expect(instagramLoginClickNeeded(landing, false)).toBe(true);
    // A second navigation must not click again; the sheet's guard stops loops.
    expect(instagramLoginClickNeeded(landing, true)).toBe(false);
    // Already on the login form.
    expect(
      instagramLoginClickNeeded(
        { ...landing, url: "https://www.instagram.com/accounts/login/" },
        false,
      ),
    ).toBe(false);
    // No login link or wrong page.
    expect(instagramLoginClickNeeded({ ...landing, hasLoginLink: false }, false)).toBe(false);
    expect(
      instagramLoginClickNeeded(
        { ...landing, loginLinkText: "Sign up", pageText: "Share everyday moments." },
        false,
      ),
    ).toBe(false);
    expect(
      instagramLoginClickNeeded({ ...landing, url: "https://evil.example/" }, false),
    ).toBe(false);
  });

  it("recognises the landing page text in the page body too", () => {
    expect(
      instagramLoginClickNeeded(
        {
          url: "https://www.instagram.com/",
          hasLoginLink: true,
          loginLinkText: "",
          pageText: "Share everyday moments with your close friends. Log in or\nsign up",
        },
        false,
      ),
    ).toBe(true);
  });

  it("ships guarded probe and click scripts", () => {
    expect(INSTAGRAM_PAGE_PROBE_SCRIPT).toContain('a[href*="/accounts/login"]');
    expect(INSTAGRAM_PAGE_PROBE_SCRIPT).toContain("ReactNativeWebView.postMessage");
    expect(INSTAGRAM_PAGE_PROBE_SCRIPT).toContain("hasProfileLink");
    expect(INSTAGRAM_PAGE_PROBE_SCRIPT.trimEnd().endsWith("true;")).toBe(true);
    expect(INSTAGRAM_LOGIN_CLICK_SCRIPT).toContain(
      'document.querySelector(\'a[href*="/accounts/login"]\')',
    );
    expect(INSTAGRAM_LOGIN_CLICK_SCRIPT).toContain("__ppipacInstagramLoginClicked");
    expect(INSTAGRAM_LOGIN_CLICK_SCRIPT).toContain(".click()");
    expect(INSTAGRAM_LOGIN_CLICK_SCRIPT.trimEnd().endsWith("true;")).toBe(true);
  });

  it("blocks WebAuthn before the page loads and reports the attempt", () => {
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("PublicKeyCredential");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("navigator.credentials");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("NotSupportedError");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain(
      INSTAGRAM_PASSKEY_BLOCKED_TYPE,
    );
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain(
      "ReactNativeWebView.postMessage",
    );
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT.trimEnd().endsWith("true;")).toBe(
      true,
    );

    expect(
      isInstagramPasskeyBlockedMessage(
        JSON.stringify({ type: INSTAGRAM_PASSKEY_BLOCKED_TYPE }),
      ),
    ).toBe(true);
    expect(
      isInstagramPasskeyBlockedMessage(JSON.stringify({ type: "other" })),
    ).toBe(false);
    expect(isInstagramPasskeyBlockedMessage("not json")).toBe(false);
    expect(isInstagramPasskeyBlockedMessage("null")).toBe(false);

    expect(INSTAGRAM_PASSWORD_ONLY_HINT).toMatch(/password/i);
    expect(INSTAGRAM_PASSWORD_ONLY_HINT).toMatch(/2FA/i);
    expect(INSTAGRAM_PASSWORD_ONLY_HINT).toMatch(/aren't available/i);
    expect(INSTAGRAM_PASSWORD_ONLY_HINT).toMatch(/Try another way/i);
    expect(INSTAGRAM_PASSKEY_BLOCKED_HINT).toMatch(/password/i);
    expect(INSTAGRAM_PASSKEY_BLOCKED_HINT).toMatch(/2FA/i);
    expect(INSTAGRAM_PASSKEY_BLOCKED_HINT).toMatch(/Try another way/i);

    // The dead passkey control is hidden, not offered as a working button.
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("hidePasskeyButtons");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toMatch(/querySelectorAll/);
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toMatch(/\/passkey\/i/);
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain('style.display = "none"');
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("aria-label");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("hasInteractiveDescendant");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain('role="link"');
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("passkeyHiddenDisplay");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("MutationObserver");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).toContain("observer.disconnect");
    expect(INSTAGRAM_PASSKEY_BLOCKED_SCRIPT).not.toContain(
      "setTimeout(hidePasskeyButtons",
    );
    expect(INSTAGRAM_BROWSER_STOPPED_HINT).toMatch(/Reload/);
  });
});

describe("Instagram sign-in readiness", () => {
  const signedCookies = { sessionid: "sid", ds_user_id: "42", csrftoken: "csrf" };
  const loggedInPage = {
    url: "https://www.instagram.com/",
    hasLoginLink: false,
    hasLoginForm: false,
    hasProfileLink: true,
    pageText: "",
  };

  it("is ready only with cookies on a logged-in page", () => {
    expect(instagramSignInReady(signedCookies, loggedInPage)).toEqual({
      hasCookies: true,
      ready: true,
      needsPageSignIn: false,
    });
    // Absence of the login form/link is enough on a non-auth URL.
    expect(
      instagramSignInReady(signedCookies, {
        url: "https://www.instagram.com/",
        hasLoginLink: false,
        hasLoginForm: false,
      }).ready,
    ).toBe(true);
  });

  it("stays unready with no cookies even on a logged-in page", () => {
    expect(instagramSignInReady({}, loggedInPage)).toEqual({
      hasCookies: false,
      ready: false,
      needsPageSignIn: false,
    });
  });

  it("is not ready when cookies exist but the URL is login, challenge or 2FA", () => {
    for (const url of [
      "https://www.instagram.com/accounts/login/",
      "https://www.instagram.com/challenge/",
      "https://www.instagram.com/two_factor/",
      "https://www.instagram.com/accounts/emailsignup/",
    ]) {
      const state = instagramSignInReady(signedCookies, {
        ...loggedInPage,
        url,
        hasProfileLink: false,
      });
      expect(state).toEqual({
        hasCookies: true,
        ready: false,
        needsPageSignIn: true,
      });
    }
    // Even if the probe's DOM heuristics would say signed in, an auth URL wins.
    expect(
      instagramSignInReady(signedCookies, {
        ...loggedInPage,
        url: "https://www.instagram.com/accounts/login/",
      }).ready,
    ).toBe(false);
  });

  it("is not ready while the page still shows the login form or link", () => {
    expect(
      instagramSignInReady(signedCookies, {
        ...loggedInPage,
        hasProfileLink: false,
        hasLoginForm: true,
        hasLoginLink: false,
      }),
    ).toEqual({ hasCookies: true, ready: false, needsPageSignIn: true });
    expect(
      instagramSignInReady(signedCookies, {
        ...loggedInPage,
        hasProfileLink: false,
        hasLoginForm: false,
        hasLoginLink: true,
      }),
    ).toEqual({ hasCookies: true, ready: false, needsPageSignIn: true });
  });

  it("waits for the page probe, and does not trust other hosts or blank pages", () => {
    expect(instagramSignInReady(signedCookies, null)).toEqual({
      hasCookies: true,
      ready: false,
      needsPageSignIn: true,
    });
    expect(
      instagramSignInReady(signedCookies, {
        ...loggedInPage,
        url: "about:blank",
      }).ready,
    ).toBe(false);
    expect(
      instagramSignInReady(signedCookies, {
        ...loggedInPage,
        url: "https://evil.example/",
      }).ready,
    ).toBe(false);
  });

  it("keeps the hint copy for an unfinished sign-in", () => {
    expect(INSTAGRAM_FINISH_SIGN_IN_HINT).toBe("Finish signing in on Instagram's page.");
  });
  it("shows the header and hints until the X collapses them", () => {
    expect(instagramLoginChromeVisible(false)).toBe(true);
    expect(instagramLoginChromeVisible(true)).toBe(false);
  });

  it("keeps a floating back arrow after the header collapses", () => {
    expect(instagramFloatingBackVisible(false, "signingIn")).toBe(false);
    expect(instagramFloatingBackVisible(true, "signingIn")).toBe(true);
    // The confirmation panel has its own Cancel button.
    expect(instagramFloatingBackVisible(true, "signedIn")).toBe(false);
    expect(instagramFloatingBackVisible(false, "signedIn")).toBe(false);
  });
});

describe("Instagram login issue logging", () => {
  it("names the stage and keeps errors useful", () => {
    expect(
      instagramIssueLine("message", new TypeError("Cannot read null")),
    ).toBe(
      "ppipac instagram-login message: TypeError: Cannot read null",
    );
    expect(instagramIssueLine("inject", "injectJavaScript failed")).toBe(
      "ppipac instagram-login inject: Error: injectJavaScript failed",
    );
    expect(instagramIssueLine("message", { name: "RangeError", message: "bad" })).toBe(
      "ppipac instagram-login message: RangeError: bad",
    );
  });

  it("never logs URLs, cookies or typed secrets", () => {
    const line = instagramIssueLine(
      "navigation",
      new Error(
        "failed https://www.instagram.com/accounts/login/?sessionid=SECRET&next=/x password=hunter2 csrftoken=abc123",
      ),
    );
    expect(line).toContain("ppipac instagram-login navigation: Error:");
    expect(line).toContain("[url]");
    expect(line).toContain("password=[redacted]");
    expect(line).not.toContain("SECRET");
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain("abc123");
    expect(line).not.toContain("instagram.com");
  });

  it("redacts Cookie and Authorization headers and key=value secrets", () => {
    const cookieLine = instagramIssueLine(
      "cookie",
      new Error("Cookie: sessionid=SECRETVALUE; csrftoken=CSRFVALUE; ds_user_id=42"),
    );
    expect(cookieLine).toContain("Cookie: [redacted]");
    expect(cookieLine).not.toContain("SECRETVALUE");
    expect(cookieLine).not.toContain("CSRFVALUE");
    expect(cookieLine).not.toContain("ds_user_id=42");

    const authLine = instagramIssueLine(
      "auth",
      new Error(
        "Authorization: Bearer bearer-secret access_token=TOPVALUE my.secret=HIDDEN x-password=PW Bearer another.token",
      ),
    );
    expect(authLine).toContain("Authorization: Bearer [redacted]");
    expect(authLine).toContain("access_token=[redacted]");
    expect(authLine).toContain("my.secret=[redacted]");
    expect(authLine).toContain("x-password=[redacted]");
    expect(authLine).toContain("Bearer [redacted]");
    expect(authLine).not.toContain("bearer-secret");
    expect(authLine).not.toContain("TOPVALUE");
    expect(authLine).not.toContain("HIDDEN");
    expect(authLine).not.toContain("another.token");

    const nameLine = instagramIssueLine("name", {
      name: "Error sessionid=NAMESECRET",
      message: "",
    });
    expect(nameLine).toContain("sessionid=[redacted]");
    expect(nameLine).not.toContain("NAMESECRET");
  });

  it("survives odd error values and bounded length", () => {
    const throwing = {
      toString() {
        throw new Error("nope");
      },
    };
    expect(instagramIssueLine("message", throwing)).toBe(
      "ppipac instagram-login message: Error",
    );
    expect(instagramIssueLine("message", null)).toBe(
      "ppipac instagram-login message: Error",
    );
    const long = instagramIssueLine("message", new Error("x".repeat(500)));
    expect(long.length).toBeLessThan(230);
  });
});

describe("Instagram login presentation phase", () => {
  const signedIn = { signedIn: true, userId: "42", username: null };
  const signedOut = { signedIn: false, userId: null, username: null };
  const ready = { hasCookies: true, ready: true, needsPageSignIn: false };
  const waiting = { hasCookies: true, ready: false, needsPageSignIn: true };
  const noCookies = { hasCookies: false, ready: false, needsPageSignIn: false };

  it("shrinks to the done panel only when cookies and page agree", () => {
    expect(instagramLoginPhase(signedIn, ready)).toBe("signedIn");
  });

  it("stays fullscreen while signing in or if the page goes back", () => {
    expect(instagramLoginPhase(signedOut, noCookies)).toBe("signingIn");
    expect(instagramLoginPhase(signedOut, ready)).toBe("signingIn");
    // Cookies exist but the page is still login/challenge/2FA or unprobed.
    expect(instagramLoginPhase(signedIn, waiting)).toBe("signingIn");
    // The state transition back from signed in to signing in returns to the
    // fullscreen WebView.
    const phases = [
      instagramLoginPhase(signedIn, ready),
      instagramLoginPhase(signedIn, waiting),
    ];
    expect(phases).toEqual(["signedIn", "signingIn"]);
  });
});

describe("Instagram login recovery state machine", () => {
  const signedInRecovery = {
    ...INSTAGRAM_LOGIN_RECOVERY_INITIAL,
    detection: { signedIn: true, userId: "42", username: "me" },
    readiness: { hasCookies: true, ready: true, needsPageSignIn: false },
  };

  it("ignores termination while hidden, stale or already stopped", () => {
    expect(
      instagramRecoveryProcessGone(INSTAGRAM_LOGIN_RECOVERY_INITIAL, {
        visible: false,
        generation: 0,
      }),
    ).toBe(INSTAGRAM_LOGIN_RECOVERY_INITIAL);
    expect(
      instagramRecoveryProcessGone(INSTAGRAM_LOGIN_RECOVERY_INITIAL, {
        visible: true,
        generation: 1,
      }),
    ).toBe(INSTAGRAM_LOGIN_RECOVERY_INITIAL);

    const stopped = instagramRecoveryProcessGone(
      INSTAGRAM_LOGIN_RECOVERY_INITIAL,
      { visible: true, generation: 0 },
    );
    expect(stopped.stopped).toBe(true);
    expect(
      instagramRecoveryProcessGone(stopped, { visible: true, generation: 0 }),
    ).toBe(stopped);
  });

  it("ignores termination while reloading and clears readiness on reload", () => {
    const reloaded = instagramRecoveryReloadStarted(signedInRecovery);
    expect(reloaded.generation).toBe(signedInRecovery.generation + 1);
    expect(reloaded.reloading).toBe(true);
    expect(reloaded.stopped).toBe(false);
    expect(reloaded.detection).toEqual({
      signedIn: false,
      userId: null,
      username: null,
    });
    expect(reloaded.readiness).toEqual({
      hasCookies: false,
      ready: false,
      needsPageSignIn: false,
    });

    // iOS can fire termination for the old WebView as the key changes.
    expect(
      instagramRecoveryProcessGone(reloaded, {
        visible: true,
        generation: signedInRecovery.generation,
      }),
    ).toBe(reloaded);
    // Even a same-generation termination is ignored until load starts.
    expect(
      instagramRecoveryProcessGone(reloaded, {
        visible: true,
        generation: reloaded.generation,
      }),
    ).toBe(reloaded);

    const loaded = instagramRecoveryLoadStarted(reloaded);
    expect(loaded.reloading).toBe(false);
    expect(loaded.stopped).toBe(false);
    const stopped = instagramRecoveryProcessGone(loaded, {
      visible: true,
      generation: loaded.generation,
    });
    expect(stopped.stopped).toBe(true);
  });

  it("reset keeps the generation and clears auth for the next opening", () => {
    const reset = instagramRecoveryReset(signedInRecovery);
    expect(reset.generation).toBe(signedInRecovery.generation);
    expect(reset.stopped).toBe(false);
    expect(reset.reloading).toBe(false);
    expect(reset.readiness.ready).toBe(false);
    expect(reset.detection.signedIn).toBe(false);
  });
});

describe("Instagram WebView autofill patch", () => {
  it("keeps the patch filename pinned to the installed webview version", () => {
    const pkg = JSON.parse(
      readFileSync(`${mobileRoot}package.json`, "utf8"),
    ) as { dependencies?: Record<string, string> };
    const version = pkg.dependencies?.["react-native-webview"];
    expect(version).toBe("14.0.1");
    const patches = readdirSync(`${repoRoot}patches`);
    const filename = `react-native-webview+${version}.patch`;
    expect(patches).toContain(filename);

    const patch = readFileSync(`${repoRoot}patches/${filename}`, "utf8");
    expect(patch).toContain("IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS");
    expect(patch).toContain("importantForAutofill");
    // The trade-off is documented: in-page HTML autofill is intentionally off.
    expect(patch).toMatch(/virtual HTML password\/OTP fields/);
  });
});

describe("Instagram browser data clearing", () => {
  it("wipes localStorage and sessionStorage in the WebView script", () => {
    expect(INSTAGRAM_CLEAR_STORAGE_SCRIPT).toContain("localStorage.clear()");
    expect(INSTAGRAM_CLEAR_STORAGE_SCRIPT).toContain("sessionStorage.clear()");
  });

  it("clears cookies, DOM storage, cache, history and form data", async () => {
    const events: string[] = [];
    const clearAll = vi.fn(async () => {
      events.push("cookies");
      return true;
    });
    const flush = vi.fn(async () => {
      events.push("flush");
    });
    await clearInstagramBrowserData({
      cookieManager: { clearAll, flush },
      injectScript: (script) => {
        events.push(script === INSTAGRAM_CLEAR_STORAGE_SCRIPT ? "storage" : "other");
      },
      clearCache: (includeDiskFiles) => {
        events.push(includeDiskFiles ? "cache-disk" : "cache-memory");
      },
      clearHistory: () => events.push("history"),
      clearFormData: () => events.push("form"),
    });
    expect(clearAll).toHaveBeenCalledWith(true);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      "storage",
      "history",
      "form",
      "cache-disk",
      "cookies",
      "flush",
    ]);
  });

  it("continues clearing when one native bridge throws", async () => {
    const clearAll = vi.fn(async () => true);
    await expect(
      clearInstagramBrowserData({
        cookieManager: { clearAll },
        injectScript: () => {
          throw new Error("torn down");
        },
        clearCache: () => {
          throw new Error("old build");
        },
        clearHistory: () => undefined,
      }),
    ).resolves.toBeUndefined();
    expect(clearAll).toHaveBeenCalledWith(true);
  });
});
