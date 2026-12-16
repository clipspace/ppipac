package dev.ppipac.spike

import dev.ppipac.spike.ui.AuthDecision
import dev.ppipac.spike.ui.AuthStatus
import dev.ppipac.spike.ui.AuthSurface
import dev.ppipac.spike.ui.decideAuthRoute
import dev.ppipac.spike.ui.redirectMessage
import org.junit.Assert.assertEquals
import org.junit.Test

/** The route table and its redirect copy from `apps/mobile/lib/auth-route.ts`. */
class AuthRouteTest {

    private fun route(
        status: AuthStatus,
        surface: AuthSurface,
        pathname: String = "",
    ): AuthDecision = decideAuthRoute(status, surface, pathname)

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
}
