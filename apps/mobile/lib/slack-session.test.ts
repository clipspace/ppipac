import { beforeAll, describe, expect, it, vi } from "vitest";

import { loadAllDictionaries, SUPPORTED_LOCALES, translate } from "./i18n/locales";
import {
  SLACK_ALLOWED_HOSTS,
  SLACK_APP_ORIGIN,
  SLACK_AUTH_HOSTS,
  SLACK_BROWSER_STOPPED_HINT,
  SLACK_CAPTURE_POLL_MS,
  SLACK_CAPTURE_TIMEOUT_MS,
  SLACK_CLEAR_STORAGE_SCRIPT,
  SLACK_DEFAULT_LOGIN_URL,
  SLACK_LOGIN_RECOVERY_INITIAL,
  SLACK_LOGIN_URL,
  SLACK_MISSING_COOKIE,
  SLACK_MISSING_TOKEN,
  SLACK_MOBILE_USER_AGENT,
  SLACK_NOT_SIGNED_IN,
  SLACK_PAGE_PROBE_SCRIPT,
  SLACK_PAGE_PROBE_TYPE,
  SLACK_SESSION_PROBE_TYPE,
  SLACK_SESSION_REJECTED,
  buildSlackCredentials,
  buildSlackWebSession,
  classifySlackNavigation,
  clearSlackBrowserData,
  isSlackToken,
  normalizeSlackWorkspace,
  parseSlackProbeMessage,
  parseSlackSessionProbe,
  readSlackCookie,
  readSlackSessionCookie,
  redactSlackSecrets,
  slackAccountCredentials,
  slackAccountFailure,
  slackAuthPath,
  slackCookieAvailable,
  slackCookieOrigins,
  slackExternalUrl,
  slackHostAllowed,
  slackIsAuthHost,
  slackIsSlackHost,
  slackIssueLine,
  slackOriginWhitelist,
  slackRecoveryLoadStarted,
  slackRecoveryProcessGone,
  slackRecoveryReloadStarted,
  slackRecoveryReset,
  slackSessionCredentials,
  slackSessionError,
  slackSignInReady,
  slackSignedInUrl,
  slackTeamIdFromUrl,
  slackWorkspaceFromUrl,
  slackWorkspaceLabel,
} from "./slack-session";

beforeAll(async () => {
  await loadAllDictionaries();
});

describe("Slack workspace input", () => {
  it("normalizes a bare team name and team host to the team URL", () => {
    expect(normalizeSlackWorkspace("your-team")).toEqual({
      ok: true,
      url: "https://your-team.slack.com/",
      workspace: "your-team",
      teamId: null,
    });
    expect(normalizeSlackWorkspace("  Your-Team  ")).toEqual({
      ok: true,
      url: "https://your-team.slack.com/",
      workspace: "your-team",
      teamId: null,
    });
    expect(normalizeSlackWorkspace("your-team.slack.com")).toEqual({
      ok: true,
      url: "https://your-team.slack.com/",
      workspace: "your-team",
      teamId: null,
    });
    expect(
      normalizeSlackWorkspace("https://your-team.slack.com/messages"),
    ).toEqual({
      ok: true,
      url: "https://your-team.slack.com/",
      workspace: "your-team",
      teamId: null,
    });
  });

  it("accepts app.slack.com/client URLs and extracts the team id", () => {
    expect(
      normalizeSlackWorkspace("https://app.slack.com/client/T123ABC/C456"),
    ).toEqual({
      ok: true,
      url: "https://app.slack.com/client/T123ABC",
      workspace: "T123ABC",
      teamId: "T123ABC",
    });
  });

  it("uses Slack's sign-in entry for empty input and slack.com/signin", () => {
    for (const raw of ["", "   ", "https://slack.com/signin", "slack.com/signin"]) {
      const result = normalizeSlackWorkspace(raw);
      expect(result).toEqual({
        ok: true,
        url: SLACK_LOGIN_URL,
        workspace: null,
        teamId: null,
      });
    }
    expect(SLACK_DEFAULT_LOGIN_URL).toBe(SLACK_LOGIN_URL);
  });

  it("rejects lookalike hosts, wrong schemes and reserved subdomains", () => {
    for (const raw of [
      "https://slack.com.evil.com/",
      "https://evil-slack.com/",
      "https://evil.com/your-team.slack.com",
      "https://your-team.slack.com@evil.com/",
      "http://your-team.slack.com/",
      "ftp://your-team.slack.com/",
      "https://www.slack.com/",
      "https://api.slack.com/",
      "https://slack.com/pricing",
      "javascript:alert(1)",
      "your team",
      "-bad-",
      "https://app.slack.com/",
    ]) {
      expect(normalizeSlackWorkspace(raw), raw).toEqual({
        ok: false,
        reason: "invalid_workspace",
      });
    }
  });
});

describe("Slack navigation allow-list", () => {
  it("allows Slack hosts and supported SSO providers", () => {
    for (const raw of [
      "https://slack.com/signin",
      "https://app.slack.com/client/T123/C456",
      "https://your-team.slack.com/",
      "https://files.slack.com/files-pri/x",
      "https://a.slack-edge.com/abc/script.js",
      "https://slack-imgs.com/im/x.png",
      "https://slack-files.com/T123-F456",
      "https://accounts.google.com/o/oauth2/auth",
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      "https://login.live.microsoft.com/x",
      "https://your-team.okta.com/app",
      "https://appleid.apple.com/auth/authorize",
      "about:blank",
    ]) {
      expect(slackHostAllowed(raw), raw).toBe(true);
      expect(classifySlackNavigation(raw), raw).toEqual({ kind: "allow" });
    }
    expect(SLACK_ALLOWED_HOSTS).toContain("slack.com");
    expect(SLACK_AUTH_HOSTS).toContain("google.com");
    expect(slackIsSlackHost("https://app.slack.com/client/T1")).toBe(true);
    expect(slackIsSlackHost("https://accounts.google.com/")).toBe(false);
    expect(slackIsAuthHost("https://accounts.google.com/")).toBe(true);
    expect(slackIsAuthHost("https://evil.com/")).toBe(false);
  });

  it("does not allow non-https, lookalikes or userinfo smuggling", () => {
    for (const raw of [
      "http://app.slack.com/",
      "https://slack.com.evil.com/",
      "https://evil-slack.com/",
      "https://evil.com@slack.com/",
      "https://accounts.google.com.evil.com/",
      "https://slack.com:8443/signin",
    ]) {
      expect(slackHostAllowed(raw), raw).toBe(false);
    }
  });

  it("opens other https/http sites and mail/phone externally", () => {
    expect(classifySlackNavigation("https://example.com/docs")).toEqual({
      kind: "external",
      url: "https://example.com/docs",
    });
    expect(classifySlackNavigation("http://example.com/")).toEqual({
      kind: "external",
      url: "http://example.com/",
    });
    expect(classifySlackNavigation("mailto:help@example.com")).toEqual({
      kind: "external",
      url: "mailto:help@example.com",
    });
    expect(classifySlackNavigation("tel:+420123456789")).toEqual({
      kind: "external",
      url: "tel:+420123456789",
    });
    expect(slackExternalUrl("https://example.com")).toBe("https://example.com");
  });

  it("blocks dangerous and app-claiming schemes", () => {
    for (const raw of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>x</h1>",
      "intent://scan/#Intent;scheme=zxing;end",
      "slack://open",
      "blob:https://slack.com/x",
      "about:config",
      "",
      "not a url",
    ]) {
      expect(classifySlackNavigation(raw), raw).toEqual({ kind: "block" });
      expect(slackHostAllowed(raw), raw).toBe(false);
    }
    expect(slackExternalUrl("javascript:alert(1)")).toBeNull();
  });

  it("uses a permissive origin whitelist so the handler sees every scheme", () => {
    expect(slackOriginWhitelist()).toEqual(["*"]);
  });
});

describe("Slack signed-in URL detection", () => {
  it("recognises the app client and team hosts", () => {
    expect(slackSignedInUrl("https://app.slack.com/client/T123/C456")).toBe(true);
    expect(slackSignedInUrl("https://app.slack.com/")).toBe(true);
    expect(slackSignedInUrl("https://your-team.slack.com/")).toBe(true);
    expect(slackSignedInUrl("https://your-team.slack.com/messages")).toBe(true);
    expect(slackWorkspaceFromUrl("https://app.slack.com/client/T123/C456")).toBe(
      "T123",
    );
    expect(slackTeamIdFromUrl("https://app.slack.com/client/T123/C456")).toBe(
      "T123",
    );
    expect(slackWorkspaceFromUrl("https://your-team.slack.com/messages")).toBe(
      "your-team",
    );
  });

  it("rejects auth pages, SSO hosts and non-Slack URLs", () => {
    for (const raw of [
      "https://app.slack.com/signin",
      "https://app.slack.com/signin?redir=%2F",
      "https://your-team.slack.com/signin",
      "https://your-team.slack.com/sso",
      "https://accounts.google.com/o/oauth2/auth",
      "https://login.microsoftonline.com/common/oauth2",
      "https://slack.com/signin",
      "http://app.slack.com/client/T123/C456",
      "https://evil.com/client/T123/C456",
    ]) {
      expect(slackSignedInUrl(raw), raw).toBe(false);
    }
    expect(slackWorkspaceFromUrl("https://slack.com/signin")).toBeNull();
    expect(slackWorkspaceFromUrl("https://accounts.google.com/")).toBeNull();
    expect(slackAuthPath("/signin")).toBe(true);
    expect(slackAuthPath("/client/T1/C2")).toBe(false);
  });
});

describe("Slack injected probe", () => {
  const valid = JSON.stringify({
    type: SLACK_SESSION_PROBE_TYPE,
    token: "xoxc-1234-5678-abcd",
    workspace: "T123ABC",
    teamId: "T123ABC",
    workspaceName: "Acme HQ",
    url: "https://app.slack.com/client/T123ABC/C999",
  });

  it("parses a valid probe and drops malformed identifiers", () => {
    expect(parseSlackProbeMessage(valid)).toEqual({
      token: "xoxc-1234-5678-abcd",
      workspace: "T123ABC",
      teamId: "T123ABC",
      workspaceName: "Acme HQ",
      url: "https://app.slack.com/client/T123ABC/C999",
    });
    const badMeta = parseSlackSessionProbe(
      JSON.stringify({
        type: SLACK_SESSION_PROBE_TYPE,
        token: "xoxc-abc",
        workspace: "bad workspace!",
        workspaceName: "  My   Team\u0000  ",
        url: "javascript:alert(1)",
      }),
    );
    expect(badMeta).toEqual({
      token: "xoxc-abc",
      workspace: null,
      teamId: null,
      workspaceName: "My Team",
      url: null,
    });
    // A probe cannot point the URL at an unrelated host.
    expect(
      parseSlackSessionProbe(
        JSON.stringify({
          type: SLACK_SESSION_PROBE_TYPE,
          token: "xoxc-abc",
          url: "https://evil.example/client/T1",
        }),
      )?.url,
    ).toBeNull();
  });

  it("rejects wrong types, non-xoxc tokens and invalid JSON", () => {
    expect(parseSlackSessionProbe("not json")).toBeNull();
    expect(parseSlackSessionProbe("null")).toBeNull();
    expect(
      parseSlackSessionProbe(
        JSON.stringify({ type: SLACK_PAGE_PROBE_TYPE, token: "xoxp-123" }),
      ),
    ).toBeNull();
    expect(
      parseSlackSessionProbe(
        JSON.stringify({ type: SLACK_PAGE_PROBE_TYPE, token: "xoxc-" }),
      ),
    ).toBeNull();
    expect(
      parseSlackSessionProbe(
        JSON.stringify({ type: "other", token: "xoxc-1234" }),
      ),
    ).toBeNull();
    expect(
      parseSlackSessionProbe(
        JSON.stringify({ type: SLACK_PAGE_PROBE_TYPE, token: " xoxc-1234 " }),
      )?.token,
    ).toBe("xoxc-1234");
  });

  it("never reads document.cookie and covers boot_data/storage/HTML", () => {
    expect(SLACK_PAGE_PROBE_SCRIPT).toContain("boot_data");
    expect(SLACK_PAGE_PROBE_SCRIPT).toContain("localStorage");
    expect(SLACK_PAGE_PROBE_SCRIPT).toContain("sessionStorage");
    expect(SLACK_PAGE_PROBE_SCRIPT).toContain("document.documentElement");
    expect(SLACK_PAGE_PROBE_SCRIPT).toContain("xoxc-");
    expect(SLACK_PAGE_PROBE_SCRIPT).not.toContain("document.cookie");
    expect(SLACK_PAGE_PROBE_SCRIPT).toContain(SLACK_SESSION_PROBE_TYPE);
    expect(SLACK_PAGE_PROBE_SCRIPT.endsWith("true;")).toBe(true);
    expect(SLACK_MOBILE_USER_AGENT).toContain("Mobile");
    expect(SLACK_CAPTURE_POLL_MS).toBe(500);
    expect(SLACK_CAPTURE_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
    expect(SLACK_CAPTURE_TIMEOUT_MS).toBeLessThanOrEqual(300_000);
    expect(SLACK_CLEAR_STORAGE_SCRIPT).toContain("localStorage.clear");
  });

  it("redacts tokens, cookies and URLs before logging", () => {
    const line = slackIssueLine(
      "probe",
      new Error(
        "failed xoxc-secret-token Cookie: d=xoxd-secret https://app.slack.com/client/T1",
      ),
    );
    expect(line).toContain("ppipac slack-login probe");
    expect(line).not.toContain("xoxc-secret-token");
    expect(line).not.toContain("xoxd-secret");
    expect(line).not.toContain("app.slack.com");
    expect(redactSlackSecrets("user_token=xoxc-abc cookie=d=xyz")).not.toContain(
      "xoxc-abc",
    );
    expect(redactSlackSecrets("user_token=xoxc-abc cookie=d=xyz")).not.toContain(
      "xyz",
    );
    expect(isSlackToken("xoxc-123")).toBe(true);
    expect(isSlackToken("xoxb-123")).toBe(false);
  });
});

describe("Slack cookie reader and credentials", () => {
  it("reads the d cookie from native or plain jars", () => {
    expect(readSlackCookie({ d: { value: "xoxd-abc%2F123==", httpOnly: true } })).toEqual({
      ok: true,
      cookie: "xoxd-abc%2F123==",
    });
    expect(readSlackSessionCookie({ d: " xoxd-plain " })).toEqual({
      ok: true,
      cookie: "xoxd-plain",
    });
    expect(readSlackCookie({ d: "d=xoxd-prefixed" })).toEqual({
      ok: true,
      cookie: "xoxd-prefixed",
    });
    expect(slackCookieAvailable({ d: { value: "xoxd-1" } })).toBe(true);
  });

  it("rejects missing, empty or malformed d cookies", () => {
    for (const jar of [
      {},
      null,
      undefined,
      { d: "" },
      { d: "   " },
      { d: "a;b" },
      { d: "line\nbreak" },
      { d: "has space" },
      { other: "xoxd-x" },
    ]) {
      expect(readSlackCookie(jar), JSON.stringify(jar)).toEqual({
        ok: false,
        missing: ["d"],
      });
      expect(slackCookieAvailable(jar)).toBe(false);
    }
  });

  it("builds the mode=user credentials and strips a d= prefix", () => {
    expect(
      slackAccountCredentials(" xoxc-1234 ", "d=xoxd-abc%2F=="),
    ).toEqual({
      mode: "user",
      user_token: "xoxc-1234",
      cookie: "xoxd-abc%2F==",
    });
    expect(
      buildSlackCredentials("xoxc-1234", "xoxd-abc", " https://slack.example/api "),
    ).toEqual({
      mode: "user",
      user_token: "xoxc-1234",
      cookie: "xoxd-abc",
      api_base: "https://slack.example/api",
    });
    const session = {
      token: "xoxc-999",
      cookie: "d=xoxd-session",
      workspace: "acme",
      teamId: null,
      workspaceName: "Acme",
    };
    expect(slackAccountCredentials(session)).toEqual({
      mode: "user",
      user_token: "xoxc-999",
      cookie: "xoxd-session",
    });
    expect(slackSessionCredentials(session, "")).toEqual({
      mode: "user",
      user_token: "xoxc-999",
      cookie: "xoxd-session",
    });
  });

  it("combines probe, cookie and signed-in URL into readiness/session", () => {
    const probe = parseSlackSessionProbe(
      JSON.stringify({
        type: SLACK_SESSION_PROBE_TYPE,
        token: "xoxc-1234",
        workspace: "acme",
        workspaceName: "Acme",
      }),
    );
    const cookies = { d: { value: "xoxd-abc" } };
    expect(slackSignInReady(probe, cookies, "https://app.slack.com/client/T1/C2")).toEqual({
      hasToken: true,
      hasCookie: true,
      signedInPage: true,
      ready: true,
    });
    expect(slackSignInReady(probe, {}, "https://app.slack.com/client/T1/C2")).toEqual({
      hasToken: true,
      hasCookie: false,
      signedInPage: true,
      ready: false,
    });
    expect(slackSignInReady(probe, cookies, "https://app.slack.com/signin")).toEqual({
      hasToken: true,
      hasCookie: true,
      signedInPage: false,
      ready: false,
    });
    expect(slackSignInReady(null, cookies, "https://app.slack.com/client/T1/C2").ready).toBe(
      false,
    );
    const session = buildSlackWebSession(
      probe,
      { ok: true, cookie: "xoxd-abc" },
      "https://app.slack.com/client/T1/C2",
    );
    expect(session).toEqual({
      token: "xoxc-1234",
      cookie: "xoxd-abc",
      workspace: "acme",
      teamId: "acme",
      workspaceName: "Acme",
    });
    expect(buildSlackWebSession(probe, { ok: false, missing: ["d"] })).toBeNull();
    expect(slackWorkspaceLabel(session!)).toBe("Acme");
  });

  it("lists app/team cookie origins for native cookie reads", () => {
    const origins = slackCookieOrigins(
      "https://acme.slack.com/messages",
      { workspace: "acme", teamId: null },
    );
    expect(origins[0]).toBe(SLACK_APP_ORIGIN);
    expect(origins).toContain("https://acme.slack.com/");
    expect(new Set(origins).size).toBe(origins.length);
    const teamIdOrigins = slackCookieOrigins("https://app.slack.com/client/T123ABC", {
      workspace: "T123ABC",
      teamId: "T123ABC",
    });
    expect(teamIdOrigins).not.toContain("https://t123abc.slack.com/");
  });
});

describe("Slack error copy and recovery", () => {
  it("maps missing token/cookie and rejected sessions to localized copy", () => {
    expect(slackSessionError({ message: "Slack: slack user credentials require user_token" })).toBe(
      SLACK_MISSING_TOKEN,
    );
    expect(slackSessionError({ message: "Slack: slack user credentials require cookie" })).toBe(
      SLACK_MISSING_COOKIE,
    );
    expect(slackSessionError({ message: "Slack: slack authentication failed" })).toBe(
      SLACK_SESSION_REJECTED,
    );
    expect(slackSessionError({ code: "invalid_auth", message: "invalid_auth" })).toBe(
      SLACK_SESSION_REJECTED,
    );
    expect(slackSessionError({ message: "incomplete credentials" })).toBe(
      SLACK_NOT_SIGNED_IN,
    );
    expect(slackSessionError({ message: "Bridge offline" })).toBeNull();
    expect(slackSessionError(new Error("boom"))).toBeNull();
    expect(slackSessionError(null)).toBeNull();
    expect(SLACK_BROWSER_STOPPED_HINT).toContain("Slack");
    expect(SLACK_MISSING_TOKEN.length).toBeGreaterThan(0);
  });

  it("maps a failed Slack account start and keeps non-auth bridge errors", () => {
    expect(
      slackAccountFailure({
        status: "error",
        last_error: "Slack: slack authentication failed",
      }),
    ).toBe(SLACK_SESSION_REJECTED);
    expect(
      slackAccountFailure({
        status: "connecting",
        last_error: null,
      }),
    ).toBeNull();
    expect(
      slackAccountFailure({
        status: "error",
        last_error: "Slack: bridge unavailable",
      }),
    ).toBe("Slack: bridge unavailable");
    expect(slackAccountFailure({ status: "error", last_error: null })).toBe(
      SLACK_SESSION_REJECTED,
    );
  });

  it("advances the WebView recovery state machine safely", () => {
    let state = slackRecoveryReset(SLACK_LOGIN_RECOVERY_INITIAL);
    state = slackRecoveryProcessGone(state, { visible: true, generation: 0 });
    expect(state.stopped).toBe(true);
    // A second termination while stopped is ignored.
    expect(
      slackRecoveryProcessGone(state, { visible: true, generation: 0 }),
    ).toBe(state);
    const reloaded = slackRecoveryReloadStarted(state);
    expect(reloaded.generation).toBe(1);
    expect(reloaded.reloading).toBe(true);
    expect(reloaded.stopped).toBe(false);
    expect(slackRecoveryLoadStarted(reloaded)).toEqual({
      generation: 1,
      stopped: false,
      reloading: false,
    });
    expect(
      slackRecoveryProcessGone(SLACK_LOGIN_RECOVERY_INITIAL, {
        visible: false,
        generation: 0,
      }),
    ).toBe(SLACK_LOGIN_RECOVERY_INITIAL);
    expect(
      slackRecoveryProcessGone(SLACK_LOGIN_RECOVERY_INITIAL, {
        visible: true,
        generation: 2,
      }),
    ).toBe(SLACK_LOGIN_RECOVERY_INITIAL);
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
    await clearSlackBrowserData({
      cookieManager,
      injectScript,
      clearCache,
      clearHistory,
      clearFormData,
    });
    expect(injectScript).toHaveBeenCalledWith(SLACK_CLEAR_STORAGE_SCRIPT);
    expect(clearHistory).toHaveBeenCalled();
    expect(clearFormData).toHaveBeenCalled();
    expect(clearCache).toHaveBeenCalledWith(true);
    expect(cookieManager.clearAll).toHaveBeenCalledWith(true);
    expect(cookieManager.flush).toHaveBeenCalled();
    await clearSlackBrowserData({ cookieManager: null });
  });

  it("ships every Slack locale key in every locale", () => {
    const keys = [
      "accounts.signInWithSlack",
      "slack.workspaceLabel",
      "slack.workspacePlaceholder",
      "slack.workspaceHelp",
      "slack.workspaceInvalid",
      "slack.signInTitle",
      "slack.hint",
      "slack.detecting",
      "slack.detectedTitle",
      "slack.detectedWorkspace",
      "slack.detectedFallback",
      "slack.manualFallback",
      "slack.manualHint",
      "slack.missingToken",
      "slack.missingCookie",
      "slack.notSignedIn",
      "slack.timeout",
      "slack.sessionRejected",
      "slack.alreadyConnected",
      "slack.pageLoadFailed",
      "slack.browserStoppedHint",
      "slack.unavailable",
      "slack.reload",
      "slack.cookiesFailed",
      "slack.finishSignInHint",
      "slack.signInAgain",
      "slack.finishing",
      "slack.hideHeader",
    ] as const;
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(translate(locale, key).trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(translate("cs", "slack.signInTitle")).not.toBe(
      translate("en", "slack.signInTitle"),
    );
  });
});
