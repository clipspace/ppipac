package dev.ppipac.spike

import dev.ppipac.spike.data.SNAPCHAT_AUTH_COOKIE
import dev.ppipac.spike.data.SNAPCHAT_AUTH_COOKIE_NAMES
import dev.ppipac.spike.data.SNAPCHAT_BROWSER_STOPPED_HINT
import dev.ppipac.spike.data.SNAPCHAT_DESKTOP_USER_AGENT
import dev.ppipac.spike.data.SNAPCHAT_DEFAULT_LOGIN_CONFIG
import dev.ppipac.spike.data.SNAPCHAT_LOGIN_RECOVERY_INITIAL
import dev.ppipac.spike.data.SNAPCHAT_LOGIN_URL
import dev.ppipac.spike.data.SNAPCHAT_MISSING_COOKIE
import dev.ppipac.spike.data.SNAPCHAT_NOT_SIGNED_IN
import dev.ppipac.spike.data.SNAPCHAT_SESSION_REJECTED
import dev.ppipac.spike.data.SNAPCHAT_SESSION_PROBE_TYPE
import dev.ppipac.spike.data.SNAPCHAT_VERIFY_UNAVAILABLE
import dev.ppipac.spike.data.SnapchatCookieJar
import dev.ppipac.spike.data.SnapchatNavigationDecision
import dev.ppipac.spike.data.SnapchatSessionProbe
import dev.ppipac.spike.data.SnapchatWebSession
import dev.ppipac.spike.data.buildSnapchatWebSession
import dev.ppipac.spike.data.classifySnapchatNavigation
import dev.ppipac.spike.data.harvestSnapchatCookies
import dev.ppipac.spike.data.isSnapchatAuthCookieName
import dev.ppipac.spike.data.normalizeSnapchatCookies
import dev.ppipac.spike.data.parseSnapchatCookieExpiry
import dev.ppipac.spike.data.parseSnapchatProbe
import dev.ppipac.spike.data.redactSnapchatSecrets
import dev.ppipac.spike.data.snapchatAccountFailure
import dev.ppipac.spike.data.snapchatAuthCookiePresent
import dev.ppipac.spike.data.snapchatAuthPath
import dev.ppipac.spike.data.snapchatCookieOrigins
import dev.ppipac.spike.data.snapchatExternalUrl
import dev.ppipac.spike.data.snapchatHostAllowed
import dev.ppipac.spike.data.snapchatIsAuthHost
import dev.ppipac.spike.data.snapchatIsLoginUrl
import dev.ppipac.spike.data.snapchatIsSnapchatHost
import dev.ppipac.spike.data.snapchatIssueLine
import dev.ppipac.spike.data.snapchatLoginCodeMessage
import dev.ppipac.spike.data.snapchatLoginConfig
import dev.ppipac.spike.data.snapchatOriginWhitelist
import dev.ppipac.spike.data.snapchatPageUrl
import dev.ppipac.spike.data.snapchatRecoveryLoadStarted
import dev.ppipac.spike.data.snapchatRecoveryProcessGone
import dev.ppipac.spike.data.snapchatRecoveryReloadStarted
import dev.ppipac.spike.data.snapchatRecoveryReset
import dev.ppipac.spike.data.snapchatSessionError
import dev.ppipac.spike.data.snapchatSignInReady
import dev.ppipac.spike.data.snapchatSignedInUrl
import dev.ppipac.spike.data.snapchatVerifyRequest
import dev.ppipac.spike.data.shouldDeletePendingSnapchatAccount
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/snapchat-session.ts` pure rules. */
class SnapchatTest {

    private val bridgeUa = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36"

    @Test
    fun constantsAndNavigationAllowList() {
        assertEquals(bridgeUa, SNAPCHAT_DESKTOP_USER_AGENT)
        assertEquals("https://accounts.snapchat.com/v2/login", SNAPCHAT_LOGIN_URL)
        assertEquals("__Host-sc-a-auth-session", SNAPCHAT_AUTH_COOKIE)
        assertTrue(SNAPCHAT_AUTH_COOKIE_NAMES.contains("sc-a-auth-session"))
        assertTrue(SNAPCHAT_NOT_SIGNED_IN.isNotEmpty())
        assertTrue(SNAPCHAT_SESSION_REJECTED.isNotEmpty())
        assertTrue(SNAPCHAT_MISSING_COOKIE.isNotEmpty())
        assertTrue(SNAPCHAT_BROWSER_STOPPED_HINT.isNotEmpty())
        assertEquals(bridgeUa, SNAPCHAT_DEFAULT_LOGIN_CONFIG.userAgent)

        for (url in listOf(
            "https://accounts.snapchat.com/v2/login",
            "https://web.snapchat.com/",
            "https://www.snapchat.com/",
            "https://sc-cdn.net/assets/app.js",
            "https://accounts.google.com/o/oauth2/auth",
            "https://www.gstatic.com/x.js",
            "https://client-api.arkoselabs.com/fc/gt2/public_key/x",
            "https://challenges.cloudflare.com/turnstile/v0/api.js",
            "about:blank",
            "about:srcdoc",
        )) {
            assertTrue(url, snapchatHostAllowed(url))
        }
        assertTrue(snapchatIsSnapchatHost("https://web.snapchat.com/"))
        assertFalse(snapchatIsSnapchatHost("https://accounts.google.com/"))
        assertTrue(snapchatIsAuthHost("https://accounts.google.com/"))
        assertTrue(snapchatPageUrl("https://accounts.snapchat.com/v2/login"))
        assertEquals(SnapchatNavigationDecision.Allow, classifySnapchatNavigation("about:blank"))
        assertEquals(SnapchatNavigationDecision.Allow, classifySnapchatNavigation("https://web.snapchat.com/"))
        assertEquals(
            SnapchatNavigationDecision.External("https://example.com/"),
            classifySnapchatNavigation("https://example.com/"),
        )
        assertEquals(
            SnapchatNavigationDecision.External("mailto:help@example.com"),
            classifySnapchatNavigation("mailto:help@example.com"),
        )
        assertEquals(
            SnapchatNavigationDecision.External("tel:+420123456789"),
            classifySnapchatNavigation("tel:+420123456789"),
        )
        assertEquals(
            SnapchatNavigationDecision.Block,
            classifySnapchatNavigation("https://example.com/", isTopFrame = false),
        )
        assertNull(classifySnapchatNavigation("https://evil.com@accounts.snapchat.com/").let { d -> (d as? SnapchatNavigationDecision.External)?.url })
        assertNull(snapchatExternalUrl("https://evil.com@accounts.snapchat.com/"))
        assertNull(snapchatExternalUrl("https://accounts.snapchat.com@evil.com/"))
        assertNull(snapchatExternalUrl("javascript:alert(1)"))
        assertNull(snapchatExternalUrl("data:text/html,<h1>x</h1>"))
        assertNull(snapchatExternalUrl("file:///etc/passwd"))
        assertNull(snapchatExternalUrl("snapchat://login"))
        assertNull(snapchatExternalUrl("intent://snapchat.com#Intent;end"))
        assertNull(snapchatExternalUrl("https://accounts.snapchat.com\\@evil.com/"))
        assertNull(snapchatExternalUrl("https://web.snapchat.com/login with space"))
        assertNull(snapchatExternalUrl(""))
        assertEquals("http://web.snapchat.com/", snapchatExternalUrl("http://web.snapchat.com/"))
        assertFalse(snapchatHostAllowed("https://web.snapchat.com.evil.com/"))
        assertFalse(snapchatHostAllowed("https://evil-snapchat.com/"))
        assertEquals(
            SnapchatNavigationDecision.External("https://web.snapchat.com.evil.com/"),
            classifySnapchatNavigation("https://web.snapchat.com.evil.com/"),
        )
        assertEquals(listOf("*"), snapchatOriginWhitelist())
    }

    @Test
    fun signedInDetectionAndAuthPaths() {
        for (url in listOf(
            "https://web.snapchat.com/",
            "https://web.snapchat.com/chat",
            "https://accounts.snapchat.com/v2/welcome",
            "https://www.snapchat.com/v2/welcome",
        )) assertTrue(url, snapchatSignedInUrl(url))
        for (url in listOf(
            "https://accounts.snapchat.com/v2/login",
            "https://accounts.snapchat.com/v2/login?continue=web",
            "https://web.snapchat.com/login",
            "https://accounts.snapchat.com/",
            "https://web.snapchat.com.evil.com/",
            "http://web.snapchat.com/",
            "https://snapchat.com/",
        )) assertFalse(url, snapchatSignedInUrl(url))
        assertTrue(snapchatAuthPath("/v2/login"))
        assertTrue(snapchatAuthPath("/v2/login?x=1"))
        assertTrue(snapchatAuthPath("/v2/verify-email"))
        assertFalse(snapchatAuthPath("/v2/welcome"))
        assertTrue(snapchatIsLoginUrl("https://accounts.snapchat.com/v2/login?continue=web"))
        assertFalse(snapchatIsLoginUrl("https://accounts.snapchat.com/v2/welcome"))
        assertFalse(snapchatIsLoginUrl("https://evil.com/v2/login"))
        val origins = snapchatCookieOrigins(listOf("accounts.snapchat.com", ".snapchat.com", "evil.com"))
        assertEquals("https://accounts.snapchat.com/", origins[0])
        assertEquals("https://web.snapchat.com/", origins[1])
        assertEquals("https://www.snapchat.com/", origins[2])
        assertTrue(origins.contains("https://snapchat.com/"))
        assertFalse(origins.contains("https://evil.com/"))
    }

    @Test
    fun cookieExpiryAndNormalization() {
        assertEquals(1_900_000_000.0, parseSnapchatCookieExpiry(1_900_000_000L)!!, 0.0)
        assertEquals(1_900_000_000.0, parseSnapchatCookieExpiry(1_900_000_000_000L)!!, 0.0)
        assertEquals(1_900_000_000.0, parseSnapchatCookieExpiry("1900000000")!!, 0.0)
        assertEquals(1_900_000_000.0, parseSnapchatCookieExpiry("2030-03-17T17:46:40.000Z")!!, 0.0)
        assertEquals(1_900_000_000.0, parseSnapchatCookieExpiry("2030-03-17T19:46:40.000+02:00")!!, 0.0)
        assertEquals(1_900_000_000.0, parseSnapchatCookieExpiry("2030-03-17T19:46:40.000 GMT+02:00")!!, 0.0)
        assertNull(parseSnapchatCookieExpiry(null))
        assertNull(parseSnapchatCookieExpiry(""))
        assertNull(parseSnapchatCookieExpiry("not-a-date"))
        assertEquals(0.0, parseSnapchatCookieExpiry(0)!!, 0.0)
        assertEquals(-1.0, parseSnapchatCookieExpiry(-1)!!, 0.0)
        assertEquals(0.0, parseSnapchatCookieExpiry("0")!!, 0.0)
        assertEquals(0.0, parseSnapchatCookieExpiry("Thu, 01 Jan 1970 00:00:00 GMT")!!, 0.0)
        assertEquals(0.0, parseSnapchatCookieExpiry("1970-01-01T00:00:00.000Z")!!, 0.0)

        val now = 1_700_000_000.0
        val cookies = normalizeSnapchatCookies(
            mapOf(
                "sc-iso-expiry" to mapOf("name" to "sc-iso-expiry", "value" to "1", "domain" to ".snapchat.com", "expires" to "2030-03-17T17:46:40.000Z"),
                "sc-numeric-expiry" to mapOf("name" to "sc-numeric-expiry", "value" to "1", "domain" to ".snapchat.com", "expirationDate" to 1_900_000_000L),
                "sc-expired" to mapOf("name" to "sc-expired", "value" to "1", "domain" to ".snapchat.com", "expires" to "2020-01-01T00:00:00.000Z"),
                "sc-epoch-zero" to mapOf("name" to "sc-epoch-zero", "value" to "1", "domain" to ".snapchat.com", "expires" to "Thu, 01 Jan 1970 00:00:00 GMT"),
                "sc-expired-number" to mapOf("name" to "sc-expired-number", "value" to "1", "domain" to ".snapchat.com", "expirationDate" to 0),
                "sc-invalid-expiry" to mapOf("name" to "sc-invalid-expiry", "value" to "1", "domain" to ".snapchat.com", "expires" to "not-a-date"),
                "sc-session" to mapOf("name" to "sc-session", "value" to "1", "domain" to ".snapchat.com"),
                SNAPCHAT_AUTH_COOKIE to mapOf("name" to SNAPCHAT_AUTH_COOKIE, "value" to "auth", "expires" to "2030-03-17T17:46:40.000Z"),
            ),
            "https://accounts.snapchat.com/",
            now,
        )
        assertEquals(
            listOf(
                "__Host-sc-a-auth-session",
                "sc-invalid-expiry",
                "sc-iso-expiry",
                "sc-numeric-expiry",
                "sc-session",
            ),
            cookies.map { it.name }.sorted(),
        )
        assertEquals(1_900_000_000.0, cookies.first { it.name == "sc-iso-expiry" }.expirationDate!!, 0.0)
        assertEquals(1_900_000_000.0, cookies.first { it.name == "sc-numeric-expiry" }.expirationDate!!, 0.0)
        assertNull(cookies.first { it.name == "sc-invalid-expiry" }.expirationDate)
        assertNull(cookies.first { it.name == "sc-session" }.expirationDate)
        assertEquals("accounts.snapchat.com", cookies.first { it.name == SNAPCHAT_AUTH_COOKIE }.domain)

        val rfc = normalizeSnapchatCookies(
            mapOf(
                "sc-rfc" to "v; expires=Wed, 21 Oct 2030 07:28:00 GMT; domain=.snapchat.com",
                "sc-age" to "v; max-age=3600; domain=.snapchat.com",
                "sc-dead" to "v; max-age=-1; domain=.snapchat.com",
            ),
            "https://web.snapchat.com/",
            now,
        )
        assertEquals(
            Math.floor(Instant.parse("2030-10-21T07:28:00Z").toEpochMilli() / 1000.0),
            rfc.first { it.name == "sc-rfc" }.expirationDate!!,
            0.0,
        )
        assertEquals(now + 3600, rfc.first { it.name == "sc-age" }.expirationDate!!, 0.0)
        assertNull(rfc.firstOrNull { it.name == "sc-dead" })

        val androidMap = normalizeSnapchatCookies(
            mapOf(
                "web_session" to mapOf(
                    "name" to "web_session", "value" to "session-value",
                    "domain" to null, "path" to null, "secure" to false, "httpOnly" to false,
                ),
                SNAPCHAT_AUTH_COOKIE to mapOf(
                    "name" to SNAPCHAT_AUTH_COOKIE, "value" to "auth-value",
                    "domain" to null, "path" to null, "secure" to false, "httpOnly" to false,
                ),
            ),
            "https://web.snapchat.com/",
        )
        assertEquals("accounts.snapchat.com", androidMap.first { it.name == SNAPCHAT_AUTH_COOKIE }.domain)
        assertEquals("/", androidMap.first { it.name == SNAPCHAT_AUTH_COOKIE }.path)
        val web = androidMap.first { it.name == "web_session" }
        assertEquals(".snapchat.com", web.domain)
        assertEquals(false, web.secure)
        assertEquals(false, web.httpOnly)
        assertEquals(
            "web.snapchat.com",
            normalizeSnapchatCookies(mapOf("__Host-web-state" to "state"), "https://web.snapchat.com/").first().domain,
        )
        assertEquals(
            ".snapchat.com",
            normalizeSnapchatCookies(
                listOf(mapOf("name" to "sc-a-nonce", "value" to "1", "domain" to ".snapchat.com", "path" to "/")),
                "https://web.snapchat.com/",
            ).first().domain,
        )
        assertEquals(
            "accounts.snapchat.com",
            normalizeSnapchatCookies(
                mapOf(
                    SNAPCHAT_AUTH_COOKIE to mapOf("name" to SNAPCHAT_AUTH_COOKIE, "value" to "auth", "domain" to ".snapchat.com", "path" to "/"),
                    "__Host-web-state" to mapOf("name" to "__Host-web-state", "value" to "state", "domain" to ".snapchat.com", "path" to "/"),
                ),
                "https://accounts.snapchat.com/",
            ).first { it.name == SNAPCHAT_AUTH_COOKIE }.domain,
        )
        assertEquals(
            "web.snapchat.com",
            normalizeSnapchatCookies(
                listOf(mapOf("name" to "__Host-web-state", "value" to "state", "domain" to ".snapchat.com", "path" to "/")),
                "https://accounts.snapchat.com/",
            ).first().domain,
        )
        val array = normalizeSnapchatCookies(
            listOf(
                mapOf("name" to "sc-a-one", "value" to "1", "domain" to "web.snapchat.com"),
                mapOf("name" to "sc-a-one", "value" to "2", "domain" to "web.snapchat.com"),
                mapOf("name" to "", "value" to "bad"),
                mapOf("name" to "bad name", "value" to "bad"),
                mapOf("name" to "sc-bad", "value" to "x", "domain" to "evil.com"),
                "not-a-cookie",
            ),
        )
        assertEquals(1, array.size)
        assertEquals("2", array[0].value)
        assertEquals(
            "Strict",
            normalizeSnapchatCookies(
                mapOf("name" to "sc-single", "value" to "v", "domain" to ".snapchat.com", "sameSite" to "strict"),
            ).first().sameSite,
        )
    }

    @Test
    fun cookieHarvestAuthReadinessAndSession() {
        val cookies = harvestSnapchatCookies(
            listOf(
                SnapchatCookieJar(
                    origin = "https://accounts.snapchat.com/",
                    cookies = mapOf(
                        SNAPCHAT_AUTH_COOKIE to "auth-value",
                        "sc-a-nonce" to mapOf("value" to "first", "domain" to ".snapchat.com", "path" to "/"),
                    ),
                ),
                SnapchatCookieJar(
                    origin = "https://web.snapchat.com/",
                    cookies = mapOf(
                        "sc-a-nonce" to mapOf("value" to "second", "domain" to ".snapchat.com", "path" to "/"),
                        "web_session" to mapOf("value" to "web-value", "domain" to "web.snapchat.com", "path" to "/"),
                    ),
                ),
                SnapchatCookieJar(
                    origin = "https://www.snapchat.com/",
                    cookies = mapOf(
                        "sc-a-nonce" to mapOf("value" to "third", "domain" to ".snapchat.com", "path" to "/"),
                    ),
                ),
            ),
        )
        assertEquals(listOf("__Host-sc-a-auth-session", "sc-a-nonce", "web_session"), cookies.map { it.name }.sorted())
        assertEquals("third", cookies.first { it.name == "sc-a-nonce" }.value)
        assertEquals("accounts.snapchat.com", cookies.first { it.name == SNAPCHAT_AUTH_COOKIE }.domain)
        assertEquals("web.snapchat.com", cookies.first { it.name == "web_session" }.domain)
        assertTrue(isSnapchatAuthCookieName(SNAPCHAT_AUTH_COOKIE))
        assertTrue(isSnapchatAuthCookieName("sc-a-auth-session"))
        assertFalse(isSnapchatAuthCookieName("sc-a-nonce"))
        assertTrue(snapchatAuthCookiePresent(mapOf(SNAPCHAT_AUTH_COOKIE to "auth")))
        assertFalse(snapchatAuthCookiePresent(mapOf("sc-a-nonce" to "nonce")))

        val readiness = snapchatSignInReady(
            mapOf(SNAPCHAT_AUTH_COOKIE to "auth"),
            "https://web.snapchat.com/",
        )
        assertTrue(readiness.hasCookies)
        assertTrue(readiness.hasAuthCookie)
        assertTrue(readiness.signedInPage)
        assertTrue(readiness.ready)
        val nonceOnly = snapchatSignInReady(mapOf("sc-a-nonce" to "1"), "https://web.snapchat.com/")
        assertFalse(nonceOnly.hasAuthCookie)
        assertFalse(nonceOnly.ready)
        val probeOnly = snapchatSignInReady(
            mapOf(SNAPCHAT_AUTH_COOKIE to "auth"),
            "https://accounts.snapchat.com/v2/login",
            SnapchatSessionProbe("https://web.snapchat.com/", signedInPage = true, hasAppShell = true),
        )
        assertTrue(probeOnly.ready)
        val noPage = snapchatSignInReady(
            mapOf(SNAPCHAT_AUTH_COOKIE to "auth"),
            "https://accounts.snapchat.com/v2/login",
        )
        assertFalse(noPage.ready)

        val normalized = normalizeSnapchatCookies(
            listOf(
                mapOf("name" to SNAPCHAT_AUTH_COOKIE, "value" to "live-auth", "expires" to "2030-03-17T17:46:40.000Z"),
                mapOf("name" to "sc-expired", "value" to "old", "expires" to "2020-01-01T00:00:00.000Z"),
            ),
            "https://accounts.snapchat.com/",
            1_700_000_000.0,
        )
        val session = buildSnapchatWebSession(normalized, bridgeUa, SNAPCHAT_LOGIN_URL, 1_700_000_000.0)
        assertNotNull(session)
        assertEquals(SNAPCHAT_LOGIN_URL, session!!.loginUrl)
        assertEquals(bridgeUa, session.userAgent)
        assertEquals(listOf(SNAPCHAT_AUTH_COOKIE), session.cookies.map { it.name })
        assertEquals(bridgeUa, snapchatVerifyRequest(session).userAgent)
        assertNull(buildSnapchatWebSession(emptyList(), bridgeUa))
        assertNull(buildSnapchatWebSession(normalized, "bad\nua"))
        assertNull(
            buildSnapchatWebSession(
                listOf(dev.ppipac.spike.data.SnapchatCookie("sc-expired", "old", expirationDate = 1_600_000_000.0)),
                bridgeUa,
                null,
                1_700_000_000.0,
            ),
        )
        assertNull(buildSnapchatWebSession(emptyList(), bridgeUa)?.let { snapchatVerifyRequest(it) })
    }

    @Test
    fun loginConfigProbeErrorsRedactionAndRecovery() {
        val config = snapchatLoginConfig(
            "https://accounts.snapchat.com/v2/login?continue=x",
            bridgeUa,
            listOf("accounts.snapchat.com", "web.snapchat.com", "evil.com"),
        )
        assertEquals("https://accounts.snapchat.com/v2/login?continue=x", config.loginUrl)
        assertEquals(bridgeUa, config.userAgent)
        assertEquals(listOf("accounts.snapchat.com", "web.snapchat.com"), config.cookieDomains)
        assertEquals(
            SNAPCHAT_DEFAULT_LOGIN_CONFIG,
            snapchatLoginConfig("https://evil.com/login", "bad\nua", null),
        )
        assertEquals(SNAPCHAT_DEFAULT_LOGIN_CONFIG, snapchatLoginConfig())

        val valid = """{"type":"$SNAPCHAT_SESSION_PROBE_TYPE","nonce":"nonce-1","url":"https://web.snapchat.com/","signedInPage":true,"hasAppShell":true}"""
        assertEquals(
            SnapchatSessionProbe("https://web.snapchat.com/", true, true),
            parseSnapchatProbe(valid, "nonce-1"),
        )
        assertNull(parseSnapchatProbe(valid, "other-nonce"))
        assertNull(parseSnapchatProbe("not-json"))
        assertNull(
            parseSnapchatProbe(
                """{"type":"$SNAPCHAT_SESSION_PROBE_TYPE","nonce":"nonce-1","url":"https://web.snapchat.com.evil.com/","signedInPage":true}""",
                "nonce-1",
            ),
        )

        assertEquals(SNAPCHAT_SESSION_REJECTED, snapchatLoginCodeMessage("login_rejected"))
        assertEquals(SNAPCHAT_VERIFY_UNAVAILABLE, snapchatLoginCodeMessage("browser_unavailable"))
        assertNull(snapchatLoginCodeMessage("other"))
        assertEquals(
            SNAPCHAT_SESSION_REJECTED,
            snapchatSessionError(message = "Snapchat did not accept these cookies. Sign in again.".lowercase()),
        )
        assertEquals(SNAPCHAT_VERIFY_UNAVAILABLE, snapchatSessionError(message = "browser_unavailable"))
        assertEquals(SNAPCHAT_MISSING_COOKIE, snapchatSessionError(message = "cookies are required"))
        assertEquals(SNAPCHAT_NOT_SIGNED_IN, snapchatSessionError(message = "not signed in"))
        assertNull(snapchatSessionError(message = "something else"))
        assertEquals(
            SNAPCHAT_SESSION_REJECTED,
            snapchatAccountFailure("error", "Snapchat did not accept these cookies"),
        )
        assertNull(snapchatAccountFailure("connecting", null))

        val line = snapchatIssueLine(
            "finish",
            errorMessage = "failed cookies=secret-value __Host-sc-a-auth-session=abc123 https://web.snapchat.com/x",
        )
        assertTrue(line.contains("ppipac snapchat-login finish:"))
        assertFalse(line.contains("secret-value"))
        assertFalse(line.contains("abc123"))
        assertFalse(line.contains("https://web.snapchat.com"))
        assertFalse(redactSnapchatSecrets("sc-a-nonce=xyz").contains("xyz"))

        assertTrue(shouldDeletePendingSnapchatAccount(false, false, false))
        assertFalse(shouldDeletePendingSnapchatAccount(false, true, false))
        assertTrue(shouldDeletePendingSnapchatAccount(false, true, true))
        assertFalse(shouldDeletePendingSnapchatAccount(true, false, true))

        var state = SNAPCHAT_LOGIN_RECOVERY_INITIAL
        state = snapchatRecoveryLoadStarted(state)
        assertFalse(state.stopped)
        assertFalse(state.reloading)
        state = snapchatRecoveryProcessGone(state, visible = true, generation = 0)
        assertTrue(state.stopped)
        assertTrue(snapchatRecoveryProcessGone(state, visible = true, generation = 1).stopped)
        val reset = snapchatRecoveryReset(state)
        assertFalse(reset.stopped)
        val reloaded = snapchatRecoveryReloadStarted(reset)
        assertEquals(1, reloaded.generation)
        assertTrue(reloaded.reloading)
        assertFalse(reloaded.stopped)
        assertFalse(snapchatRecoveryProcessGone(reloaded, visible = true, generation = 1).stopped)
        assertTrue(snapchatRecoveryProcessGone(state, visible = false, generation = 0).stopped)
        assertFalse(snapchatRecoveryProcessGone(snapchatRecoveryReset(state), visible = false, generation = 0).stopped)
    }
}
