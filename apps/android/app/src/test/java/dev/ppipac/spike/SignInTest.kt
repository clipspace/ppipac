package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.VaultException
import dev.ppipac.spike.ui.SignInStage
import dev.ppipac.spike.ui.SignInStep
import dev.ppipac.spike.ui.apiDetails
import dev.ppipac.spike.ui.describeLoginFailure
import dev.ppipac.spike.ui.describeSignInFailure
import dev.ppipac.spike.ui.formatStamp
import dev.ppipac.spike.ui.signInErrorDetails
import dev.ppipac.spike.ui.signInStepLabel
import dev.ppipac.spike.ui.signInStepProgress
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The sign-in progress and failure copy from `apps/mobile/lib/sign-in.ts`. */
class SignInTest {

    private val at = Instant.parse("2026-12-16T09:12:00Z").toEpochMilli()
    private val stamp = "2026-12-16 09:12Z"

    @Test
    fun `steps are labelled in order and a missing one is signing in`() {
        assertEquals("Signing in…", signInStepLabel(null))
        assertEquals("Signing in…", signInStepLabel(SignInStep.SigningIn))
        assertEquals("Opening your vault…", signInStepLabel(SignInStep.OpeningVault))
        assertEquals("Unlocking on the server…", signInStepLabel(SignInStep.UnlockingServer))
    }

    @Test
    fun `progress never claims completion`() {
        assertEquals(0f, signInStepProgress(null), 0f)
        assertEquals(0.25f, signInStepProgress(SignInStep.SigningIn), 0f)
        assertEquals(0.5f, signInStepProgress(SignInStep.OpeningVault), 0f)
        assertEquals(0.75f, signInStepProgress(SignInStep.UnlockingServer), 0f)
    }

    @Test
    fun `the stamp is UTC and screenshot friendly`() {
        assertEquals(stamp, formatStamp(at))
    }

    @Test
    fun `api details keep the server text but drop its period`() {
        assertEquals(
            "HTTP 500 · internal · Something broke · $stamp",
            apiDetails(ApiException(500, "internal", "Something broke."), at),
        )
        assertEquals(
            "HTTP 401 · unauthorized · $stamp",
            apiDetails(ApiException(401, "unauthorized", ""), at),
        )
        // Status 0 is the client's own transport code: "HTTP 0" would be nonsense.
        assertEquals(
            "network_error · $stamp",
            apiDetails(ApiException(0, "network_error", "The server cannot be reached."), at),
        )
    }

    @Test
    fun `login maps 401 and 409 to their own lines`() {
        val refused = describeLoginFailure(ApiException(401, "unauthorized", "bad password"), at)
        assertEquals("Wrong username or password.", refused.message)
        assertEquals("HTTP 401 · unauthorized · bad password · $stamp", refused.details)

        val unavailable = describeLoginFailure(ApiException(409, "conflict", "gone"), at)
        assertEquals("This account cannot be opened.", unavailable.message)
        assertEquals("HTTP 409 · conflict · gone · $stamp", unavailable.details)
    }

    @Test
    fun `any other login error keeps its own message`() {
        val failed = describeLoginFailure(ApiException(502, "bridge_down", "Bridge down."), at)
        assertEquals("Bridge down.", failed.message)
        assertEquals("HTTP 502 · bridge_down · Bridge down · $stamp", failed.details)

        assertEquals("No answer. Check the address.", describeLoginFailure(RuntimeException(), at).message)
        val unknown = describeLoginFailure(IllegalStateException("unexpected"), at)
        assertEquals("unexpected", unknown.message)
        assertNull(unknown.details)
    }

    @Test
    fun `a vault that will not unwrap blames the password`() {
        for (code in listOf("wrong_secret", "wrong_pin", "verifier_mismatch")) {
            val failure = describeSignInFailure(VaultException(code, "nope"), SignInStage.Vault, at)
            assertEquals(
                "Signed in, but this password does not open the vault. Check the password, or ask the server owner.",
                failure.message,
            )
            assertEquals("vault · $code · $stamp", failure.details)
        }
    }

    @Test
    fun `a broken vault asks the server owner and an unknown one is generic`() {
        val broken = describeSignInFailure(VaultException("invalid_vault", "bad"), SignInStage.Vault, at)
        assertEquals(
            "Signed in, but the vault could not be opened on this device. Ask the server owner to check it.",
            broken.message,
        )
        assertEquals("vault · invalid_vault · $stamp", broken.details)

        val unexpected = describeSignInFailure(IllegalStateException("boom"), SignInStage.Vault, at)
        assertEquals("Signed in, but the vault did not open on this device.", unexpected.message)
        assertEquals("vault · unexpected error · $stamp", unexpected.details)
    }

    @Test
    fun `a transport failure on unlock reads as offline`() {
        val failure = describeSignInFailure(
            ApiException(0, "network_error", "The server cannot be reached."),
            SignInStage.Server,
            at,
        )
        assertEquals("You're offline. Unlocking needs a connection.", failure.message)
        assertEquals("network_error · $stamp", failure.details)
    }

    @Test
    fun `a server fault says to try again and a refusal quotes the server`() {
        val fault = describeSignInFailure(ApiException(503, "unavailable", "down."), SignInStage.Server, at)
        assertEquals(
            "The server could not unlock the vault (HTTP 503). Try again; if it keeps failing, tell the server owner.",
            fault.message,
        )
        assertEquals("HTTP 503 · unavailable · down · $stamp", fault.details)

        val refused = describeSignInFailure(ApiException(423, "locked", "The vault is locked."), SignInStage.Server, at)
        assertEquals("Could not unlock the vault: The vault is locked (HTTP 423).", refused.message)
        assertEquals("HTTP 423 · locked · The vault is locked · $stamp", refused.details)

        val empty = describeSignInFailure(ApiException(400, "bad_request", ""), SignInStage.Server, at)
        assertEquals("Could not unlock the vault: the server refused the unlock (HTTP 400).", empty.message)
    }

    @Test
    fun `a non api unlock error is generic`() {
        val failure = describeSignInFailure(IllegalStateException("boom"), SignInStage.Server, at)
        assertEquals("Could not unlock the vault. Try again.", failure.message)
        assertEquals("unlock · $stamp", failure.details)
    }

    @Test
    fun `details work for api and vault errors and nothing else`() {
        assertEquals(
            "HTTP 401 · unauthorized · $stamp",
            signInErrorDetails(ApiException(401, "unauthorized", ""), at),
        )
        assertEquals(
            "vault · verifier_mismatch · $stamp",
            signInErrorDetails(VaultException("verifier_mismatch", "nope"), at),
        )
        assertNull(signInErrorDetails(IllegalStateException("boom"), at))
    }
}
