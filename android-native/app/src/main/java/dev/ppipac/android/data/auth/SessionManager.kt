//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data.auth

import dev.ppipac.android.data.api.ApiException
import dev.ppipac.android.data.api.PpipacApi
import dev.ppipac.android.data.api.User
import dev.ppipac.android.data.api.Vault
import dev.ppipac.android.data.api.describeApiError
import dev.ppipac.android.data.vault.VaultCrypto
import dev.ppipac.android.data.vault.VaultException
import dev.ppipac.android.util.ServerUrl
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext

sealed interface SessionState {
    data object Loading : SessionState

    data class SignedOut(
        val serverUrl: String = "",
        val error: String? = null,
    ) : SessionState

    /** Signed in, but the vault needs its PIN or password before content opens. */
    data class Locked(
        val user: User,
        val vault: Vault,
        val serverUrl: String,
        val secretKind: String,
        val error: String? = null,
    ) : SessionState

    data class Ready(
        val user: User,
        val serverUrl: String,
    ) : SessionState
}

class SessionManager(
    private val api: PpipacApi,
    private val store: SessionStore,
) {
    private val _state = MutableStateFlow<SessionState>(SessionState.Loading)
    val state: StateFlow<SessionState> = _state.asStateFlow()

    @Volatile
    private var token: String? = null

    @Volatile
    private var dek: ByteArray? = null

    @Volatile
    private var vault: Vault? = null

    fun tokenNow(): String? = token

    fun userId(): String? = (state.value as? SessionState.Ready)?.user?.id

    /** Restore the encrypted session token and ask the server whether it is still alive. */
    suspend fun restore() {
        _state.value = SessionState.Loading
        val stored = store.read()
        if (stored == null) {
            _state.value = SessionState.SignedOut()
            return
        }
        token = stored.token
        vault = stored.vault
        api.configure(stored.serverUrl, stored.token)
        try {
            val session = api.session()
            val user = session.user
            if (session.locked && user.storageMode == "encrypted" && stored.vault != null) {
                _state.value = SessionState.Locked(
                    user = user,
                    vault = stored.vault,
                    serverUrl = stored.serverUrl,
                    secretKind = stored.vault.secretKind,
                )
            } else {
                _state.value = SessionState.Ready(user = user, serverUrl = stored.serverUrl)
            }
        } catch (error: Throwable) {
            if (error is ApiException && error.status == 401) {
                clearLocal()
                _state.value = SessionState.SignedOut(
                    serverUrl = stored.serverUrl,
                    error = "Your session has ended. Sign in again.",
                )
            } else {
                // No offline inbox yet: be explicit instead of showing stale data.
                _state.value = SessionState.SignedOut(
                    serverUrl = stored.serverUrl,
                    error = "Could not reach the server. ${describeApiError(error)}",
                )
            }
        }
    }

    suspend fun login(rawUrl: String, username: String, password: String) {
        val serverUrl = try {
            ServerUrl.normalize(rawUrl)
        } catch (error: IllegalArgumentException) {
            _state.value = SessionState.SignedOut(serverUrl = rawUrl.trim(), error = error.message)
            return
        }

        _state.value = SessionState.Loading
        api.configure(serverUrl, null)
        token = null

        try {
            api.health(serverUrl)
        } catch (error: Throwable) {
            _state.value = SessionState.SignedOut(
                serverUrl = serverUrl,
                error = "That address did not answer as a ppipac server. ${describeApiError(error)}",
            )
            return
        }

        val response = try {
            api.login(serverUrl, username.trim(), password)
        } catch (error: Throwable) {
            val message = if (error is ApiException && error.status == 401) {
                "Incorrect username or password."
            } else {
                describeApiError(error)
            }
            _state.value = SessionState.SignedOut(serverUrl = serverUrl, error = message)
            return
        }

        token = response.token
        vault = response.vault
        api.updateToken(response.token)
        runCatching { store.save(serverUrl, response.token, response.user, response.vault) }

        if (response.user.storageMode != "encrypted") {
            _state.value = SessionState.Ready(user = response.user, serverUrl = serverUrl)
            return
        }

        val responseVault = response.vault
        if (responseVault == null) {
            _state.value = SessionState.SignedOut(
                serverUrl = serverUrl,
                error = "This encrypted account has no vault on the server.",
            )
            return
        }

        if (responseVault.secretKind == "password") {
            try {
                unlockVault(responseVault, response.user, serverUrl, password)
            } catch (error: Throwable) {
                // Signed in, but the vault did not open. Keep the session so the
                // unlock screen can retry rather than making the user type the
                // username again.
                _state.value = SessionState.Locked(
                    user = response.user,
                    vault = responseVault,
                    serverUrl = serverUrl,
                    secretKind = "password",
                    error = vaultError(error),
                )
            }
        } else {
            _state.value = SessionState.Locked(
                user = response.user,
                vault = responseVault,
                serverUrl = serverUrl,
                secretKind = "pin",
            )
        }
    }

    /** Retry unlock for a stored or freshly signed-in locked session. */
    suspend fun unlock(secret: String) {
        val locked = _state.value as? SessionState.Locked ?: return
        try {
            unlockVault(locked.vault, locked.user, locked.serverUrl, secret)
        } catch (error: Throwable) {
            _state.value = locked.copy(error = vaultError(error))
        }
    }

    /** A `vault.locked` event arrived over the WebSocket. */
    fun lockLocally() {
        val ready = _state.value as? SessionState.Ready ?: return
        val knownVault = vault ?: return
        dek?.fill(0)
        dek = null
        _state.value = SessionState.Locked(
            user = ready.user,
            vault = knownVault,
            serverUrl = ready.serverUrl,
            secretKind = knownVault.secretKind,
        )
    }

    suspend fun logout() {
        runCatching { api.logout() }
        clearLocal()
        _state.value = SessionState.SignedOut()
    }

    /** Return to the sign-in screen without touching the server (session expiry). */
    fun expireSession(message: String = "Your session has ended. Sign in again.") {
        clearLocal()
        _state.value = SessionState.SignedOut(error = message)
    }

    private suspend fun unlockVault(vault: Vault, user: User, serverUrl: String, secret: String) {
        val unwrapped = withContext(Dispatchers.Default) {
            VaultCrypto.unlock(vault, secret, user.username)
        }
        try {
            api.unlock(VaultCrypto.base64(unwrapped))
        } catch (error: Throwable) {
            unwrapped.fill(0)
            throw error
        }
        dek?.fill(0)
        dek = unwrapped
        this.vault = vault
        _state.value = SessionState.Ready(user = user, serverUrl = serverUrl)
    }

    private fun vaultError(error: Throwable): String = when (error) {
        is VaultException -> when (error.code) {
            "wrong_secret" -> "That secret did not open the vault."
            "verifier_mismatch" -> "The key does not match this vault. Ask the server owner."
            else -> error.message
        }
        else -> describeApiError(error)
    }

    private fun clearLocal() {
        dek?.fill(0)
        dek = null
        token = null
        vault = null
        api.updateToken(null)
        store.clear()
    }
}
