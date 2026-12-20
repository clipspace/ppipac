package dev.ppipac.spike.ui

/**
 * One table that turns an auth status into a route decision, from
 * `apps/mobile/lib/auth-route.ts`.
 *
 * The RN client repeats the same if-chain in the entry redirect, the auth
 * group and the workspace group; two of them could disagree for a frame during
 * a status flip and leave the router with nothing to draw. Every surface asks
 * this function instead. The Kotlin port keeps no session on disk, so its route
 * is a single in-memory value today; the table is the rule a later session
 * store will ask, and the copy below is what a redirecting surface paints.
 */

/** Where the client is in the auth lifecycle. */
enum class AuthStatus {
    Booting,
    NeedsSetup,
    SignedOut,
    Locked,
    Unlocked,
    RestoreFailed,
}

/** Which navigator is asking: the entry redirect, the auth group, or the app. */
enum class AuthSurface { Entry, Auth, App }

/** What a surface should do for the current status. */
sealed interface AuthDecision {
    /** Keep the boot screen up. */
    data object Boot : AuthDecision

    /** Draw the surface's own screen. */
    data object Render : AuthDecision

    /** Unlocked with a share waiting: the share gate opens `/share` once. */
    data object PendingShare : AuthDecision

    /** Replace the route; the surface paints [redirectMessage] while it lands. */
    data class Redirect(val href: String) : AuthDecision
}

/** Options that affect the route decision. */
data class AuthRouteOptions(
    /** A share payload is waiting in the native receiver (status unlocked). */
    val pendingShare: Boolean = false,
)

const val UNLOCK_PATH = "/unlock"
const val WELCOME_PATH = "/welcome"
const val LOGIN_PATH = "/login"
const val SETUP_PATH = "/setup"

fun decideAuthRoute(
    status: AuthStatus,
    surface: AuthSurface,
    pathname: String = "",
    options: AuthRouteOptions = AuthRouteOptions(),
): AuthDecision {
    if (status == AuthStatus.Booting) return AuthDecision.Boot
    if (status == AuthStatus.NeedsSetup) return AuthDecision.Redirect(SETUP_PATH)
    if (status == AuthStatus.RestoreFailed) {
        // The entry screen owns the retry UI; the groups only send you back to it.
        return if (surface == AuthSurface.Entry) AuthDecision.Render
        else AuthDecision.Redirect("/")
    }
    if (status == AuthStatus.Unlocked) {
        if (surface == AuthSurface.App) return AuthDecision.Render
        if (surface == AuthSurface.Entry) {
            // Entry owns only the root (`/`). If it is still mounted underneath
            // `/share` or the workspace, stay quiet instead of pulling focus back.
            if (pathname.isNotEmpty() && !isRootPath(pathname)) {
                return if (options.pendingShare) AuthDecision.PendingShare
                else AuthDecision.Boot
            }
            return if (options.pendingShare) AuthDecision.PendingShare
            else AuthDecision.Redirect("/(app)")
        }
        // Auth layout: only act while one of its own screens is on top. A hidden
        // auth group behind `/share` or the workspace must not redirect to app.
        if (pathname.isNotEmpty() && !isAuthFormPath(pathname)) {
            return AuthDecision.Render
        }
        // A pending share wins over both the app redirect and the onboarding
        // picker; the share gate is the single navigator to `/share`.
        if (options.pendingShare) return AuthDecision.PendingShare
        // The first-run design picker is the one signed-in screen outside the app.
        if (pathname.endsWith(WELCOME_PATH)) {
            return AuthDecision.Render
        }
        return AuthDecision.Redirect("/(app)")
    }
    if (status == AuthStatus.Locked) {
        if (surface == AuthSurface.Auth && pathname.endsWith(UNLOCK_PATH)) {
            return AuthDecision.Render
        }
        return AuthDecision.Redirect("/(auth)/unlock")
    }
    // signed_out
    if (surface == AuthSurface.Auth && !pathname.endsWith(UNLOCK_PATH)) {
        return AuthDecision.Render
    }
    return AuthDecision.Redirect("/(auth)/login")
}

/** Screens owned by the auth group. */
private val AUTH_FORM_PATHS = setOf("/login", "/register", "/unlock", "/welcome")

private fun isAuthFormPath(pathname: String): Boolean =
    routeKey(pathname) in AUTH_FORM_PATHS

/** Exact entry root (not the `/(app)` index, which [routeKey] also folds to `/`). */
private fun isRootPath(pathname: String): Boolean {
    val clean = pathname.substringBefore("?").substringBefore("#").trimEnd('/')
    return clean.isEmpty() || clean == "/"
}

/**
 * What a redirecting surface paints while the replace is in flight: a redirect
 * renders nothing, so a stuck one would leave the bare window colour.
 */
fun redirectMessage(href: String): String = when {
    href.contains(UNLOCK_PATH) -> "Waiting for your key…"
    href.contains(LOGIN_PATH) -> "Opening sign-in…"
    href.contains(SETUP_PATH) -> "Choosing a server…"
    else -> "Opening the workspace…"
}

private val GROUP_SEGMENT = Regex("^\\([^)]+\\)$")

/** Path without route-group segments, query or hash, for destination checks. */
private fun routeKey(value: String): String {
    val clean = value.substringBefore("?").substringBefore("#")
    val parts = clean.split("/").filter { it.isNotEmpty() && !GROUP_SEGMENT.matches(it) }
    return "/" + parts.joinToString("/")
}

/**
 * Whether [pathname] is already the redirect target.
 *
 * The entry screen (`/`) and the app group index (`/(app)`) share `/` once
 * group segments are stripped, so they are never treated as a match; skipping
 * the replace there would strand `app/index.tsx` on its redirect fallback.
 */
fun redirectAlreadyAt(pathname: String, href: String): Boolean {
    if (pathname.isEmpty()) return false
    val target = routeKey(href)
    if (target == "/") return false
    return routeKey(pathname) == target
}

/** Whether a pathname is the transient share screen (with optional query). */
fun isSharePathname(value: String): Boolean {
    val clean = value.substringBefore("?").substringBefore("#").trimEnd('/')
    return routeKey(clean) == "/share"
}

/**
 * Whether a redirect should still issue its replace.
 *
 * A hidden auth or app layout left underneath `/share` used to re-issue its
 * redirect on every resume and cover the share screen. Re-issuing is only
 * useful while the redirect is still the right decision for the current route.
 */
fun shouldIssueAuthRedirect(pathname: String, href: String): Boolean {
    if (pathname.isEmpty()) return true
    if (redirectAlreadyAt(pathname, href)) return false
    val current = routeKey(pathname)
    val target = routeKey(href)
    if (href == "/(app)") {
        // Auth/entry to workspace only. Never pull someone off `/share` or out
        // of a deeper workspace screen from a stale redirect.
        return isRootPath(pathname) || current in AUTH_FORM_PATHS ||
            current == SETUP_PATH
    }
    if (target == WELCOME_PATH) {
        // Onboarding is a workspace decision; do not clobber `/share` or auth forms.
        return !isSharePathname(current) && current !in AUTH_FORM_PATHS
    }
    if (isSharePathname(current)) {
        // Auth/offline/setup gates may still pull a signed-out or locked person
        // off the share screen; app/settings redirects may not.
        return target == "/" || target == "/share" ||
            target == SETUP_PATH || target == LOGIN_PATH || target == UNLOCK_PATH
    }
    return true
}

/** One node of a navigation state, as far as the focused chain needs. */
data class RouteStateNode(
    val index: Int? = null,
    val routes: List<RouteStateRoute> = emptyList(),
)

/** One route in a [RouteStateNode]. */
data class RouteStateRoute(
    val name: String? = null,
    val state: RouteStateNode? = null,
)

/**
 * The focused route names from a nested navigation state, root first.
 * Used at resume time to read the live route even while a hidden screen is
 * frozen and its rendered pathname is stale.
 */
fun focusedRouteChain(state: RouteStateNode?): List<String> {
    val chain = mutableListOf<String>()
    var node = state
    for (depth in 0 until 32) {
        if (node == null) break
        val routes = node.routes
        if (routes.isEmpty()) break
        val rawIndex = node.index
        val index = if (rawIndex != null && rawIndex >= 0 && rawIndex < routes.size) {
            rawIndex
        } else {
            routes.size - 1
        }
        val route = routes[index]
        val name = route.name
        if (!name.isNullOrEmpty()) chain.add(name)
        node = route.state
    }
    return chain
}

/** A pathname-like key for the focused route chain (groups are stripped later). */
fun focusedPathFromRouteChain(chain: List<String>): String {
    if (chain.isEmpty()) return ""
    val names = chain.filterIndexed { index, name ->
        if (name == "__root") return@filterIndexed false
        if (name == "index" && index == chain.size - 1) return@filterIndexed false
        true
    }
    if (names.isEmpty()) return "/"
    return "/" + names.joinToString("/")
}
