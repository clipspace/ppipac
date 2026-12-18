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

    /** Replace the route; the surface paints [redirectMessage] while it lands. */
    data class Redirect(val href: String) : AuthDecision
}

const val UNLOCK_PATH = "/unlock"
const val WELCOME_PATH = "/welcome"
const val LOGIN_PATH = "/login"
const val SETUP_PATH = "/setup"

fun decideAuthRoute(
    status: AuthStatus,
    surface: AuthSurface,
    pathname: String = "",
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
        // The first-run design picker is the one signed-in screen outside the app.
        if (surface == AuthSurface.Auth && pathname.endsWith(WELCOME_PATH)) {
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
