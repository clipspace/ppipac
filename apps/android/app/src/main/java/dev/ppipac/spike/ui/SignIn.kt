package dev.ppipac.spike.ui

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.OfflineAction
import dev.ppipac.spike.data.VaultException
import dev.ppipac.spike.data.offlineCopy
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * Sign-in progress and failure copy, translated from `apps/mobile/lib/sign-in.ts`.
 *
 * The RN client walks [SignInStep]s while `auth.signIn` runs and maps a thrown
 * error to one readable sentence plus a technical line behind "Details". The
 * Kotlin port keeps the same pure rules here so the screen only renders them.
 */

/** Where a failed sign-in happened: unwrapping the vault or asking the server. */
enum class SignInStage { Vault, Server }

/**
 * The steps a password sign-in waits on, in the order they happen. A plain
 * account skips the vault steps; a PIN-wrapped vault would skip the server
 * unlock, but this port has no PIN path.
 */
enum class SignInStep { SigningIn, OpeningVault, UnlockingServer }

val SIGN_IN_STEPS: List<SignInStep> = listOf(
    SignInStep.SigningIn,
    SignInStep.OpeningVault,
    SignInStep.UnlockingServer,
)

fun signInStepLabel(step: SignInStep?): String = when (step) {
    SignInStep.OpeningVault -> "Opening your vault…"
    SignInStep.UnlockingServer -> "Unlocking on the server…"
    else -> "Signing in…"
}

/**
 * 0..1 for a thin progress bar. Reaching the last step is not completion, so
 * the bar never claims 100% while work is still running.
 */
fun signInStepProgress(step: SignInStep?): Float {
    if (step == null) return 0f
    val index = SIGN_IN_STEPS.indexOf(step)
    if (index < 0) return 0f
    return (index + 1).toFloat() / (SIGN_IN_STEPS.size + 1)
}

/** One sentence a person can act on, plus the line behind "Details". */
data class SignInFailure(val message: String, val details: String?)

private val STAMP: DateTimeFormatter =
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneOffset.UTC)

/** `2026-12-14 09:12Z` — compact, unambiguous and screenshot-friendly. */
fun formatStamp(at: Long): String = STAMP.format(Instant.ofEpochMilli(at)) + "Z"

private fun trimPeriod(message: String): String = message.trim().removeSuffix(".")

/** `HTTP 500 · internal · Something broke · 2026-12-14 09:12Z`; status 0 has no HTTP line. */
fun apiDetails(error: ApiException, at: Long): String {
    val stamp = formatStamp(at)
    // "HTTP 0" would be nonsense: status 0 is the client's own transport code.
    val head = if (error.status == 0) error.code else "HTTP ${error.status} · ${error.code}"
    // A login 401/409 is shown as a translated line, so the server's own text
    // has to survive here or it is lost entirely.
    val server = if (error.status == 0) "" else trimPeriod(error.message)
    return if (server.isNotEmpty()) "$head · $server · $stamp" else "$head · $stamp"
}

private fun vaultFailure(error: Throwable, at: Long): SignInFailure {
    if (error is VaultException) {
        val details = "vault · ${error.code} · ${formatStamp(at)}"
        // `wrong_secret` is this port's password equivalent of RN's `wrong_pin`.
        if (error.code == "wrong_secret" ||
            error.code == "wrong_pin" ||
            error.code == "verifier_mismatch"
        ) {
            return SignInFailure(
                "Signed in, but this password does not open the vault. Check the password, or ask the server owner.",
                details,
            )
        }
        return SignInFailure(
            "Signed in, but the vault could not be opened on this device. Ask the server owner to check it.",
            details,
        )
    }
    return SignInFailure(
        "Signed in, but the vault did not open on this device.",
        "vault · unexpected error · ${formatStamp(at)}",
    )
}

private fun serverFailure(error: Throwable, at: Long): SignInFailure {
    if (error is ApiException) {
        val details = apiDetails(error, at)
        if (error.status == 0) {
            return SignInFailure(offlineCopy(OfflineAction.Unlock), details)
        }
        if (error.status >= 500) {
            return SignInFailure(
                "The server could not unlock the vault (HTTP ${error.status}). Try again; if it keeps failing, tell the server owner.",
                details,
            )
        }
        val reason = if (error.message.isNotBlank()) {
            trimPeriod(error.message)
        } else {
            "the server refused the unlock"
        }
        return SignInFailure("Could not unlock the vault: $reason (HTTP ${error.status}).", details)
    }
    return SignInFailure("Could not unlock the vault. Try again.", "unlock · ${formatStamp(at)}")
}

fun describeSignInFailure(
    error: Throwable,
    stage: SignInStage,
    at: Long = System.currentTimeMillis(),
): SignInFailure = if (stage == SignInStage.Vault) vaultFailure(error, at) else serverFailure(error, at)

/**
 * The login step before any vault work. RN's `login.tsx` maps a 401/409 to its
 * own line and otherwise shows the error's message.
 */
fun describeLoginFailure(
    error: Throwable,
    at: Long = System.currentTimeMillis(),
): SignInFailure {
    val message = when {
        error is ApiException && error.status == 401 -> "Wrong username or password."
        error is ApiException && error.status == 409 -> "This account cannot be opened."
        else -> error.message ?: "No answer. Check the address."
    }
    return SignInFailure(message, signInErrorDetails(error, at))
}

/** The line behind "Details"; null when there is nothing technical worth naming. */
fun signInErrorDetails(
    error: Throwable,
    at: Long = System.currentTimeMillis(),
): String? = when (error) {
    is ApiException -> apiDetails(error, at)
    is VaultException -> "vault · ${error.code} · ${formatStamp(at)}"
    else -> null
}
