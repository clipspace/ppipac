import { identityScript } from "./page-scripts.js";
import type { SnapPageLike } from "./browser.js";

export interface IdentityProbe {
  ok: boolean;
  reason: string;
  authenticated: boolean;
  userId: string;
  displayName: string;
  username: string;
  helperStatus: { ok: boolean; missing: string[] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

export function parseIdentityProbe(value: unknown): IdentityProbe {
  if (!isRecord(value)) {
    return {
      ok: false,
      reason: "invalid_probe",
      authenticated: false,
      userId: "",
      displayName: "",
      username: "",
      helperStatus: { ok: false, missing: [] },
    };
  }
  const rawHelpers = isRecord(value["helperStatus"]) ? value["helperStatus"] : {};
  const missing = Array.isArray(rawHelpers["missing"])
    ? rawHelpers["missing"].filter((item): item is string => typeof item === "string")
    : [];
  return {
    ok: value["ok"] === true,
    reason: stringField(value, "reason") || (value["ok"] === true ? "ok" : "unknown"),
    authenticated: value["authenticated"] === true,
    userId: stringField(value, "userId"),
    displayName: stringField(value, "displayName"),
    username: stringField(value, "username"),
    helperStatus: {
      ok: rawHelpers["ok"] === true,
      missing,
    },
  };
}

export async function probeIdentity(page: SnapPageLike): Promise<IdentityProbe> {
  const raw = await page.evaluate<unknown>(identityScript());
  return parseIdentityProbe(raw);
}

export interface WaitForIdentityOptions {
  timeoutMs: number;
  intervalMs?: number;
  /** Classifies a fatal page URL (for example the Snapchat login page). */
  isLoginUrl?: (url: string) => boolean;
  /** Returns true when the caller was stopped/cancelled and polling should end. */
  isCancelled?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

export function isSnapchatLoginUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "snapchat.com" && !host.endsWith(".snapchat.com")) return false;
    if (host.startsWith("accounts.")) return true;
    return parsed.pathname.startsWith("/login") || parsed.pathname.startsWith("/v2/login");
  } catch {
    return false;
  }
}

/**
 * Poll the page until the Snapchat Web store is present and authenticated, or
 * the timeout expires. Returns the last probe plus whether the page landed on
 * the logged-out accounts login page.
 */
export async function waitForIdentity(
  page: SnapPageLike,
  options: WaitForIdentityOptions,
): Promise<{ probe: IdentityProbe; loginRedirect: boolean }> {
  const sleep = options.sleep ?? defaultSleep;
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + options.timeoutMs;
  let last: IdentityProbe = {
    ok: false,
    reason: "no_probe",
    authenticated: false,
    userId: "",
    displayName: "",
    username: "",
    helperStatus: { ok: false, missing: [] },
  };
  let loginRedirect = false;
  let loginSince: number | null = null;
  for (;;) {
    if (options.isCancelled?.() === true) {
      return { probe: last, loginRedirect };
    }
    const isLogin = options.isLoginUrl ?? isSnapchatLoginUrl;
    if (isLogin(page.url())) {
      loginRedirect = true;
      if (loginSince === null) loginSince = Date.now();
    } else {
      loginRedirect = false;
      loginSince = null;
    }
    try {
      last = await probeIdentity(page);
    } catch (error) {
      last = {
        ok: false,
        reason: "probe_failed",
        authenticated: false,
        userId: "",
        displayName: "",
        username: "",
        helperStatus: { ok: false, missing: [] },
      };
    }
    if (last.ok && last.authenticated) {
      return { probe: last, loginRedirect: false };
    }
    // A stable redirect to the accounts login page means the cookies are
    // logged out; give it one short beat for a transient chain, then stop
    // waiting instead of burning the full app-start timeout.
    if (loginRedirect && loginSince !== null && Date.now() - loginSince >= 1_500) {
      return { probe: last, loginRedirect: true };
    }
    if (Date.now() >= deadline) {
      return { probe: last, loginRedirect };
    }
    if (options.isCancelled?.() === true) {
      return { probe: last, loginRedirect };
    }
    await sleep(Math.min(intervalMs, Math.max(1, deadline - Date.now())));
  }
}
