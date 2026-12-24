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
  /** Unlocked with a share waiting: ShareIntentGate opens /share once. */
  | { kind: "pending-share" }
  | { kind: "redirect"; href: string };

export interface AuthRouteOptions {
  /** A share payload is waiting in the native receiver (status unlocked). */
  pendingShare?: boolean;
}

const UNLOCK_PATH = "/unlock";
const WELCOME_PATH = "/welcome";
const LOGIN_PATH = "/login";
const SETUP_PATH = "/setup";

export function decideAuthRoute(
  status: AuthStatus,
  surface: AuthSurface,
  pathname = "",
  options: AuthRouteOptions = {},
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
    if (surface === "entry") {
      // Entry owns only the root (`/`). If it is still mounted underneath
      // /share or the workspace, stay quiet instead of pulling focus back.
      if (pathname !== "" && !isRootPath(pathname)) {
        return options.pendingShare === true
          ? { kind: "pending-share" }
          : { kind: "boot" };
      }
      return options.pendingShare === true
        ? { kind: "pending-share" }
        : { kind: "redirect", href: "/(app)" };
    }
    // Auth layout: only act while one of its own screens is on top. A hidden
    // (auth) group behind /share or the workspace must not redirect to app.
    if (pathname !== "" && !isAuthFormPath(pathname)) {
      return { kind: "render" };
    }
    // A pending share wins over both the app redirect and the onboarding
    // picker; ShareIntentGate is the single navigator to /share.
    if (options.pendingShare === true) return { kind: "pending-share" };
    // The first-run design picker is the one signed-in screen outside the app.
    if (pathname.endsWith(WELCOME_PATH)) {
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

/** Whether a pathname is one of the screens owned by the (auth) group. */
const AUTH_FORM_PATHS = new Set(["/login", "/register", "/unlock", "/welcome"]);
function isAuthFormPath(pathname: string): boolean {
  return AUTH_FORM_PATHS.has(routeKey(pathname));
}

/** Exact entry root (not the `/(app)` index, which routeKey also folds to `/`). */
function isRootPath(pathname: string): boolean {
  const clean = pathname.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
  return clean === "" || clean === "/";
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


/** Whether a pathname is the transient share screen (with optional query). */
export function isSharePathname(value: string): boolean {
  const clean = value.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
  return routeKey(clean) === "/share";
}

/**
 * Whether an AuthRedirect should still issue its replace.
 *
 * The mount/resume replace used to run from every AuthRedirect, including a
 * hidden (auth) or (app) layout left underneath /share: its AppState listener
 * then called `replace("/(app)")` on every resume and covered the share
 * screen. Re-issuing is only useful while the redirect is still the right
 * decision for the current route.
 */
export function shouldIssueAuthRedirect(pathname: string, href: string): boolean {
  if (!pathname) return true;
  if (redirectAlreadyAt(pathname, href)) return false;
  const current = routeKey(pathname);
  const target = routeKey(href);
  if (href === "/(app)") {
    // Auth/entry → workspace only. Never pull someone off /share or out of a
    // deeper workspace screen from a stale redirect.
    return (
      isRootPath(pathname) ||
      AUTH_FORM_PATHS.has(current) ||
      current === SETUP_PATH
    );
  }
  if (target === WELCOME_PATH) {
    // Onboarding is a workspace decision; do not clobber /share or auth forms.
    return !isSharePathname(current) && !AUTH_FORM_PATHS.has(current);
  }
  if (isSharePathname(current)) {
    // Auth/offline/setup gates may still pull a signed-out or locked person
    // off the share screen; app/settings redirects may not.
    return (
      target === "/" ||
      target === "/share" ||
      target === SETUP_PATH ||
      target === LOGIN_PATH ||
      target === UNLOCK_PATH
    );
  }
  return true;
}

interface RouteStateNode {
  index?: unknown;
  routes?: unknown;
}

interface RouteStateRoute {
  name?: unknown;
  state?: unknown;
}

/**
 * The focused route names from a React Navigation state, root first.
 * Used at AppState resume time to read the live route even while a hidden
 * screen is frozen and its render-time pathname props are stale.
 */
export function focusedRouteChain(state: unknown): string[] {
  const chain: string[] = [];
  let node: unknown = state;
  for (let depth = 0; depth < 32; depth += 1) {
    if (!node || typeof node !== "object") break;
    const routes = (node as RouteStateNode).routes;
    if (!Array.isArray(routes) || routes.length === 0) break;
    const rawIndex = (node as RouteStateNode).index;
    const index =
      typeof rawIndex === "number" &&
      Number.isInteger(rawIndex) &&
      rawIndex >= 0 &&
      rawIndex < routes.length
        ? rawIndex
        : routes.length - 1;
    const route = routes[index] as RouteStateRoute | undefined;
    if (!route || typeof route !== "object") break;
    if (typeof route.name === "string" && route.name.length > 0) {
      chain.push(route.name);
    }
    node = route.state;
  }
  return chain;
}

/** A pathname-like key for the focused route chain (groups are stripped later). */
export function focusedPathFromRouteChain(chain: readonly string[]): string {
  if (chain.length === 0) return "";
  const names = chain.filter((name, index) => {
    if (name === "__root") return false;
    if (name === "index" && index === chain.length - 1) return false;
    return true;
  });
  if (names.length === 0) return "/";
  return `/${names.join("/")}`;
}
