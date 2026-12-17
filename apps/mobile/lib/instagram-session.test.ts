import { describe, expect, it } from "vitest";

import {
  INSTAGRAM_NOT_SIGNED_IN,
  INSTAGRAM_SESSION_REJECTED,
  instagramAccountCredentials,
  instagramHostAllowed,
  instagramLoginDetection,
  instagramLoginMessage,
  instagramOriginWhitelist,
  instagramSessionAvailable,
  instagramSessionError,
  readInstagramSession,
} from "./instagram-session";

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
