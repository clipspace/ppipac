/**
 * Pure decisions for the TikTok web-inbox fallback.
 *
 * TikTok has no maintained OSS DM API, so the experimental feed opens
 * TikTok's own web inbox in a WebView. This module owns the navigation policy
 * and the copy keys that make the fallback honest: TikTok's inbox is not the
 * unified ppipac inbox and does not feed notifications or push.
 *
 * Parsing is done by hand instead of with `URL`: React Native ships a partial
 * polyfill, and this check must behave exactly the same in tests.
 */

import type { TranslationKey } from "./i18n/locales";

/** The page the fallback opens. TikTok may redirect to its login page. */
export const TIKTOK_WEB_INBOX_URL = "https://www.tiktok.com/messages";

/**
 * Hosts the web inbox may visit inside ppipac, subdomains included. App,
 * login and asset infrastructure all live under these TikTok domains; any
 * other host is handed to the system browser instead of becoming an
 * in-app general-purpose browser.
 */
export const TIKTOK_ALLOWED_HOSTS = [
  "tiktok.com",
  "tiktokv.com",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "ttwstatic.com",
  "byteoversea.com",
  "ibytedtos.com",
  "byteimg.com",
] as const;

export type TikTokNavigationDecision =
  | { kind: "allow" }
  | { kind: "external"; url: string }
  | { kind: "block" };

/**
 * User-facing copy for the fallback. Kept here so the screen and the tests
 * agree on the honest-labeling keys (web inbox, not unified, no push).
 */
export const TIKTOK_BANNER_KEYS = {
  title: "experimental.tiktok.title",
  lede: "experimental.tiktok.lede",
  banner: "experimental.tiktok.banner",
  loading: "experimental.tiktok.loading",
  openInBrowser: "experimental.tiktok.openInBrowser",
  reload: "experimental.tiktok.reload",
  loadFailed: "experimental.tiktok.loadFailed",
  httpError: "experimental.tiktok.httpError",
  unavailable: "experimental.tiktok.unavailable",
  stopped: "experimental.tiktok.stopped",
  settingsOpen: "settings.experimental.openTiktokChats",
  settingsHint: "settings.experimental.tiktokChatsHint",
  feedAction: "experimental.feedScreen.openTiktokChats",
  mixedHint: "experimental.mixed.tiktokWebInboxHint",
} as const satisfies Record<string, TranslationKey>;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

function cleanUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== "string") return null;
  if (CONTROL_CHARS.test(rawUrl)) return null;
  const url = rawUrl.trim();
  if (!url) return null;
  if (/\s/.test(url)) return null;
  return url;
}

function normalizeHost(rawHost: string): string | null {
  const host = rawHost.toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253 || !HOST_RE.test(host)) return null;
  return host;
}

function parseHttpUrl(
  url: string,
): { scheme: "http" | "https"; host: string } | null {
  if (url.includes("\\")) return null;
  const match = /^(https?):\/\/([^/?#:@\\]+)(?::\d+)?(?:[/?#]|$)/i.exec(url);
  if (!match) return null;
  const scheme = match[1]?.toLowerCase();
  if (scheme !== "http" && scheme !== "https") return null;
  const host = normalizeHost(match[2] ?? "");
  if (!host) return null;
  return { scheme, host };
}

function hostAllowed(host: string): boolean {
  return TIKTOK_ALLOWED_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/** Whether the URL is an https page on a TikTok-owned host. */
export function tiktokHostAllowed(rawUrl: string): boolean {
  const url = cleanUrl(rawUrl);
  if (!url) return false;
  const parsed = parseHttpUrl(url);
  return (
    parsed !== null && parsed.scheme === "https" && hostAllowed(parsed.host)
  );
}

/**
 * What the WebView should do with a top-level navigation:
 * - `allow`: load inside ppipac (https on a TikTok host, or the blank page);
 * - `external`: open in the system browser (other http/https sites, mail,
 *   phone);
 * - `block`: refuse dangerous or app-claiming schemes such as `javascript:`,
 *   `file:`, `data:`, `intent:` and `tiktok://`.
 */
export function classifyTikTokNavigation(
  rawUrl: string,
): TikTokNavigationDecision {
  const url = cleanUrl(rawUrl);
  if (!url) return { kind: "block" };

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  if (!schemeMatch) return { kind: "block" };
  const scheme = (schemeMatch[1] ?? "").toLowerCase();

  if (scheme === "about") {
    const target = url.slice(schemeMatch[0].length).toLowerCase();
    return target === "blank" || target === "srcdoc"
      ? { kind: "allow" }
      : { kind: "block" };
  }

  if (scheme === "http" || scheme === "https") {
    const parsed = parseHttpUrl(url);
    if (!parsed) return { kind: "block" };
    if (parsed.scheme === "https" && hostAllowed(parsed.host)) {
      return { kind: "allow" };
    }
    return { kind: "external", url };
  }

  if (scheme === "mailto") {
    return url.length > "mailto:".length
      ? { kind: "external", url }
      : { kind: "block" };
  }

  if (scheme === "tel") {
    return /^tel:[+0-9().-]+$/i.test(url)
      ? { kind: "external", url }
      : { kind: "block" };
  }

  return { kind: "block" };
}

/** The sanitized URL to hand to `Linking.openURL`, or null when blocked. */
export function tiktokExternalUrl(rawUrl: string): string | null {
  const decision = classifyTikTokNavigation(rawUrl);
  return decision.kind === "external" ? decision.url : null;
}

/**
 * Origin patterns for the WebView. `*` is deliberate: react-native-webview
 * hands URLs that miss originWhitelist to native Linking (Android intents)
 * before onShouldStartLoadWithRequest runs. Accepting all origins here routes
 * every scheme through classifyTikTokNavigation first.
 */
export function tiktokOriginWhitelist(): string[] {
  return ["*"];
}
