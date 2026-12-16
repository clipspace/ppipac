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
