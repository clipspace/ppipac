package dev.ppipac.spike

import dev.ppipac.spike.ui.AuthDecision
import dev.ppipac.spike.ui.AuthRouteOptions
import dev.ppipac.spike.ui.AuthStatus
import dev.ppipac.spike.ui.AuthSurface
import dev.ppipac.spike.ui.RouteStateNode
import dev.ppipac.spike.ui.RouteStateRoute
import dev.ppipac.spike.ui.decideAuthRoute
import dev.ppipac.spike.ui.focusedPathFromRouteChain
import dev.ppipac.spike.ui.focusedRouteChain
import dev.ppipac.spike.ui.isSharePathname
import dev.ppipac.spike.ui.redirectAlreadyAt
import dev.ppipac.spike.ui.redirectMessage
import dev.ppipac.spike.ui.shouldIssueAuthRedirect
import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The route table and its redirect copy from `apps/mobile/lib/auth-route.ts`. */
class AuthRouteTest {

    private fun route(
        status: AuthStatus,
        surface: AuthSurface,
        pathname: String = "",
        pendingShare: Boolean = false,
    ): AuthDecision = decideAuthRoute(
        status,
        surface,
        pathname,
        AuthRouteOptions(pendingShare = pendingShare),
    )

    @Test
    fun `booting is always the boot screen`() {
        for (surface in AuthSurface.entries) {
            assertEquals(AuthDecision.Boot, route(AuthStatus.Booting, surface, "/unlock"))
        }
    }

    @Test
    fun `needs setup sends every surface to setup`() {
        for (surface in AuthSurface.entries) {
            assertEquals(AuthDecision.Redirect("/setup"), route(AuthStatus.NeedsSetup, surface))
        }
    }

    @Test
    fun `restore failed renders the entry and bounces the groups to it`() {
        assertEquals(AuthDecision.Render, route(AuthStatus.RestoreFailed, AuthSurface.Entry))
        assertEquals(AuthDecision.Redirect("/"), route(AuthStatus.RestoreFailed, AuthSurface.Auth))
        assertEquals(AuthDecision.Redirect("/"), route(AuthStatus.RestoreFailed, AuthSurface.App))
    }

    @Test
    fun `unlocked renders the app, the welcome picker, and redirects elsewhere`() {
        assertEquals(AuthDecision.Render, route(AuthStatus.Unlocked, AuthSurface.App))
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Unlocked, AuthSurface.Auth, "/welcome"),
        )
        assertEquals(
            AuthDecision.Redirect("/(app)"),
            route(AuthStatus.Unlocked, AuthSurface.Auth, "/login"),
        )
        assertEquals(AuthDecision.Redirect("/(app)"), route(AuthStatus.Unlocked, AuthSurface.Entry))
    }

    @Test
    fun `locked keeps the unlock screen and redirects everywhere else`() {
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Locked, AuthSurface.Auth, "/(auth)/unlock"),
        )
        assertEquals(
            AuthDecision.Redirect("/(auth)/unlock"),
            route(AuthStatus.Locked, AuthSurface.Auth, "/login"),
        )
        assertEquals(
            AuthDecision.Redirect("/(auth)/unlock"),
            route(AuthStatus.Locked, AuthSurface.App),
        )
    }

    @Test
    fun `signed out renders the auth group except on unlock`() {
        assertEquals(AuthDecision.Render, route(AuthStatus.SignedOut, AuthSurface.Auth, "/login"))
        assertEquals(
            AuthDecision.Redirect("/(auth)/login"),
            route(AuthStatus.SignedOut, AuthSurface.Auth, "/unlock"),
        )
        assertEquals(
            AuthDecision.Redirect("/(auth)/login"),
            route(AuthStatus.SignedOut, AuthSurface.Entry),
        )
        assertEquals(
            AuthDecision.Redirect("/(auth)/login"),
            route(AuthStatus.SignedOut, AuthSurface.App),
        )
    }

    @Test
    fun `the redirect copy names the destination`() {
        assertEquals("Waiting for your key…", redirectMessage("/(auth)/unlock"))
        assertEquals("Opening sign-in…", redirectMessage("/(auth)/login"))
        assertEquals("Choosing a server…", redirectMessage("/setup"))
        assertEquals("Opening the workspace…", redirectMessage("/(app)"))
        assertEquals("Opening the workspace…", redirectMessage("/"))
    }

    @Test
    fun `redirectAlreadyAt ignores route groups, query and hash`() {
        assertTrue(redirectAlreadyAt("/(auth)/login", "/(auth)/login"))
        assertTrue(redirectAlreadyAt("/login", "/(auth)/login"))
        assertTrue(redirectAlreadyAt("/(auth)/login?next=1#top", "/(auth)/login"))
        assertTrue(redirectAlreadyAt("/(app)/settings", "/settings"))
    }

    @Test
    fun `redirectAlreadyAt rejects a different destination or an empty path`() {
        assertFalse(redirectAlreadyAt("", "/(auth)/login"))
        assertFalse(redirectAlreadyAt("/login", "/(auth)/unlock"))
        assertFalse(redirectAlreadyAt("/(auth)/unlock", "/(auth)/login"))
    }

    @Test
    fun `a root target is never already reached`() {
        assertFalse(redirectAlreadyAt("/", "/"))
        assertFalse(redirectAlreadyAt("/(app)", "/"))
        assertFalse(redirectAlreadyAt("/", "/(app)"))
    }

    @Test
    fun `a pending share wins over app and welcome redirects`() {
        for (pathname in listOf(
            "/(auth)/login",
            "/(auth)/unlock",
            "/(auth)/register",
            "/(auth)/welcome",
            "",
        )) {
            assertEquals(
                AuthDecision.PendingShare,
                route(AuthStatus.Unlocked, AuthSurface.Auth, pathname, pendingShare = true),
            )
        }
        assertEquals(
            AuthDecision.PendingShare,
            route(AuthStatus.Unlocked, AuthSurface.Entry, "/", pendingShare = true),
        )
        assertEquals(
            AuthDecision.PendingShare,
            route(AuthStatus.Unlocked, AuthSurface.Entry, "", pendingShare = true),
        )
        // The workspace stays mounted underneath; the gate pushes over it.
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Unlocked, AuthSurface.App, "/", pendingShare = true),
        )
    }

    @Test
    fun `other statuses still route normally while a share waits`() {
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.SignedOut, AuthSurface.Auth, "/(auth)/login", pendingShare = true),
        )
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Locked, AuthSurface.Auth, "/(auth)/unlock", pendingShare = true),
        )
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.RestoreFailed, AuthSurface.Entry, "/", pendingShare = true),
        )
    }

    @Test
    fun `normal login redirect stays without a pending share`() {
        assertEquals(
            AuthDecision.Redirect("/(app)"),
            route(AuthStatus.Unlocked, AuthSurface.Auth, "/(auth)/login", pendingShare = false),
        )
        assertEquals(
            AuthDecision.Redirect("/(app)"),
            route(AuthStatus.Unlocked, AuthSurface.Entry, "/", pendingShare = false),
        )
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Unlocked, AuthSurface.Auth, "/(auth)/welcome", pendingShare = false),
        )
    }

    @Test
    fun `hidden auth and entry groups stay quiet on share and workspace routes`() {
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Unlocked, AuthSurface.Auth, "/share"),
        )
        assertEquals(
            AuthDecision.Render,
            route(AuthStatus.Unlocked, AuthSurface.Auth, "/chat/abc"),
        )
        assertEquals(
            AuthDecision.Boot,
            route(AuthStatus.Unlocked, AuthSurface.Entry, "/share"),
        )
        assertEquals(
            AuthDecision.Boot,
            route(AuthStatus.Unlocked, AuthSurface.Entry, "/(app)/chat/abc"),
        )
    }

    @Test
    fun `isSharePathname strips query, hash and trailing slash`() {
        assertTrue(isSharePathname("/share"))
        assertTrue(isSharePathname("/share?x=1"))
        assertTrue(isSharePathname("/(app)/share#top"))
        assertTrue(isSharePathname("/share/"))
        assertFalse(isSharePathname("/share/a"))
        assertFalse(isSharePathname("/"))
        assertFalse(isSharePathname(""))
    }

    @Test
    fun `redirect guard never pulls off share or a deeper workspace screen`() {
        assertFalse(shouldIssueAuthRedirect("/share", "/(app)"))
        assertFalse(shouldIssueAuthRedirect("/share?x=1", "/(app)"))
        assertFalse(shouldIssueAuthRedirect("/chat/abc", "/(app)"))
        assertFalse(shouldIssueAuthRedirect("/settings", "/(app)"))
        assertFalse(shouldIssueAuthRedirect("/(app)/chat/abc", "/(app)"))
    }

    @Test
    fun `redirect guard still sends login unlock register and entry to the app`() {
        assertTrue(shouldIssueAuthRedirect("/login", "/(app)"))
        assertTrue(shouldIssueAuthRedirect("/(auth)/unlock", "/(app)"))
        assertTrue(shouldIssueAuthRedirect("/register", "/(app)"))
        assertTrue(shouldIssueAuthRedirect("/", "/(app)"))
        assertTrue(shouldIssueAuthRedirect("", "/(app)"))
    }

    @Test
    fun `redirect guard skips a redirect that already landed`() {
        assertFalse(shouldIssueAuthRedirect("/login", "/(auth)/login"))
        assertFalse(shouldIssueAuthRedirect("/unlock", "/(auth)/unlock"))
        assertFalse(shouldIssueAuthRedirect("/welcome", "/(auth)/welcome"))
    }

    @Test
    fun `redirect guard keeps onboarding and settings off share`() {
        assertFalse(shouldIssueAuthRedirect("/share", "/(auth)/welcome"))
        assertFalse(shouldIssueAuthRedirect("/share", "/(app)/settings"))
        assertTrue(shouldIssueAuthRedirect("/chat/abc", "/(auth)/welcome"))
        assertTrue(shouldIssueAuthRedirect("/", "/(auth)/welcome"))
    }

    @Test
    fun `redirect guard still lets auth and offline gates pull off share`() {
        assertTrue(shouldIssueAuthRedirect("/share", "/(auth)/login"))
        assertTrue(shouldIssueAuthRedirect("/share", "/(auth)/unlock"))
        assertTrue(shouldIssueAuthRedirect("/share", "/setup"))
        assertTrue(shouldIssueAuthRedirect("/share", "/"))
    }

    @Test
    fun `focused route chain walks nested state and strips root and index`() {
        val shareState = RouteStateNode(
            index = 1,
            routes = listOf(
                RouteStateRoute(name = "index"),
                RouteStateRoute(name = "share"),
            ),
        )
        assertEquals(listOf("share"), focusedRouteChain(shareState))
        assertEquals("/share", focusedPathFromRouteChain(listOf("share")))
        assertTrue(isSharePathname(focusedPathFromRouteChain(listOf("__root", "share"))))

        val authState = RouteStateNode(
            routes = listOf(
                RouteStateRoute(
                    name = "__root",
                    state = RouteStateNode(
                        index = 0,
                        routes = listOf(
                            RouteStateRoute(
                                name = "(auth)",
                                state = RouteStateNode(
                                    routes = listOf(RouteStateRoute(name = "login")),
                                ),
                            ),
                        ),
                    ),
                ),
            ),
        )
        assertEquals(listOf("__root", "(auth)", "login"), focusedRouteChain(authState))
        val authPath = focusedPathFromRouteChain(listOf("__root", "(auth)", "login"))
        assertEquals("/(auth)/login", authPath)
        assertTrue(shouldIssueAuthRedirect(authPath, "/(app)"))
        assertFalse(
            shouldIssueAuthRedirect(
                focusedPathFromRouteChain(listOf("__root", "share")),
                "/(app)",
            ),
        )
        assertEquals("/(app)", focusedPathFromRouteChain(listOf("__root", "(app)", "index")))
        assertEquals(emptyList<String>(), focusedRouteChain(null))
        assertEquals("", focusedPathFromRouteChain(emptyList()))
    }

    @Test
    fun `focused route chain falls back to the last route on a bad index`() {
        val state = RouteStateNode(
            index = 5,
            routes = listOf(
                RouteStateRoute(name = "first"),
                RouteStateRoute(name = "second"),
            ),
        )
        assertEquals(listOf("second"), focusedRouteChain(state))
        assertEquals(
            listOf("first"),
            focusedRouteChain(RouteStateNode(index = -1, routes = listOf(RouteStateRoute(name = "first")))),
        )
        assertEquals(
            listOf("last"),
            focusedRouteChain(RouteStateNode(index = null, routes = listOf(RouteStateRoute(name = "last")))),
        )
    }
}
