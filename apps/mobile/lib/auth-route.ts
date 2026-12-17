/**
 * One table that turns an auth status into a route decision.
 *
 * The entry redirect, the auth group and the workspace group used to repeat the
 * same if-chain. Two of them could disagree for a frame during a status flip
 * (locked -> unlocked, for example), and opposing Redirects left the router with
 * nothing to draw. Every surface now asks this function instead.
 */

export type AuthStatus =
  | "booting"
  | "needs_setup"
  | "signed_out"
  | "locked"
  | "unlocked"
  | "restore_failed";

/** Which navigator is asking: the entry redirect, the auth group, or the app. */
export type AuthSurface = "entry" | "auth" | "app";

export type AuthDecision =
  | { kind: "boot" }
  | { kind: "render" }
  | { kind: "redirect"; href: string };

const UNLOCK_PATH = "/unlock";
const WELCOME_PATH = "/welcome";
const LOGIN_PATH = "/login";
const SETUP_PATH = "/setup";

export function decideAuthRoute(
  status: AuthStatus,
  surface: AuthSurface,
  pathname = "",
): AuthDecision {
  if (status === "booting") return { kind: "boot" };
  if (status === "needs_setup") return { kind: "redirect", href: "/setup" };
  if (status === "restore_failed") {
    // The entry screen owns the retry UI; the groups only send you back to it.
    return surface === "entry"
      ? { kind: "render" }
      : { kind: "redirect", href: "/" };
  }
  if (status === "unlocked") {
    if (surface === "app") return { kind: "render" };
    // The first-run design picker is the one signed-in screen outside the app.
    if (surface === "auth" && pathname.endsWith(WELCOME_PATH)) {
      return { kind: "render" };
    }
    return { kind: "redirect", href: "/(app)" };
  }
  if (status === "locked") {
    if (surface === "auth" && pathname.endsWith(UNLOCK_PATH)) {
      return { kind: "render" };
    }
    return { kind: "redirect", href: "/(auth)/unlock" };
  }
  // signed_out
  if (surface === "auth" && !pathname.endsWith(UNLOCK_PATH)) {
    return { kind: "render" };
  }
  return { kind: "redirect", href: "/(auth)/login" };
}

/**
 * What a redirecting surface paints while the replace is in flight.
 *
 * `<Redirect>` itself renders null: for a frame before the router swaps the
 * screen, and forever when the navigation is a no-op (after a resume, say).
 * Every surface pairs the redirect with this copy, so a stuck redirect shows a
 * boot screen instead of the bare window colour.
 */
export function redirectMessage(href: string): string {
  if (href.includes(UNLOCK_PATH)) return "Waiting for your key…";
  if (href.includes(LOGIN_PATH)) return "Opening sign-in…";
  if (href.includes(SETUP_PATH)) return "Choosing a server…";
  return "Opening the workspace…";
}

const GROUP_SEGMENT = /^\([^)]+\)$/;

/** Path without route-group segments, query or hash, for destination checks. */
function routeKey(value: string): string {
  const clean = value.split("?")[0]?.split("#")[0] ?? "";
  const parts = clean
    .split("/")
    .filter((part) => part.length > 0 && !GROUP_SEGMENT.test(part));
  return `/${parts.join("/")}`;
}

/**
 * Whether `pathname` is already the redirect target.
 *
 * The entry screen (`/`) and the app group index (`/(app)`) share `/` once
 * group segments are stripped, so they are never treated as a match; skipping
 * the replace there would strand `app/index.tsx` on its redirect fallback.
 */
export function redirectAlreadyAt(pathname: string, href: string): boolean {
  if (!pathname) return false;
  const target = routeKey(href);
  if (target === "/") return false;
  return routeKey(pathname) === target;
}
