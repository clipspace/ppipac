//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data.auth

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import dev.ppipac.android.data.api.PpipacJson
import dev.ppipac.android.data.api.User
import dev.ppipac.android.data.api.Vault
import java.io.File

data class StoredSession(
    val serverUrl: String,
    val token: String,
    val user: User,
    val vault: Vault?,
)

/**
 * The session token lives in EncryptedSharedPreferences (AES-256, key in the
 * Android Keystore). The vault descriptor is not secret but is stored next to
 * it so a returning locked session knows which secret it needs.
 *
 * The DEK is deliberately not stored here: it stays in memory and dies with the
 * process, exactly like the React Native client.
 */
class SessionStore(context: Context) {

    private val appContext = context.applicationContext

    private fun preferences(): SharedPreferences {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            appContext,
            FILE_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    fun read(): StoredSession? {
        val prefs = try {
            preferences()
        } catch (error: Exception) {
            // A restored backup can invalidate the Keystore key. Start clean
            // rather than crash on launch.
            Log.w(TAG, "encrypted preferences unavailable; clearing", error)
            appContext.deleteSharedPreferences(FILE_NAME)
            File(appContext.filesDir.parentFile, "shared_prefs/$FILE_NAME.xml").delete()
            return null
        }
        val serverUrl = prefs.getString(KEY_SERVER, null) ?: return null
        val token = prefs.getString(KEY_TOKEN, null) ?: return null
        val userJson = prefs.getString(KEY_USER, null) ?: return null
        val user = runCatching {
            PpipacJson.decodeFromString(User.serializer(), userJson)
        }.getOrNull() ?: return null
        val vault = prefs.getString(KEY_VAULT, null)?.let { json ->
            runCatching { PpipacJson.decodeFromString(Vault.serializer(), json) }.getOrNull()
        }
        return StoredSession(serverUrl, token, user, vault)
    }

    fun save(serverUrl: String, token: String, user: User, vault: Vault?) {
        preferences().edit()
            .putString(KEY_SERVER, serverUrl)
            .putString(KEY_TOKEN, token)
            .putString(KEY_USER, PpipacJson.encodeToString(User.serializer(), user))
            .apply {
                if (vault != null) {
                    putString(KEY_VAULT, PpipacJson.encodeToString(Vault.serializer(), vault))
                } else {
                    remove(KEY_VAULT)
                }
            }
            .apply()
    }

    fun clear() {
        runCatching { preferences().edit().clear().apply() }
        runCatching { appContext.deleteSharedPreferences(FILE_NAME) }
    }

    companion object {
        private const val TAG = "SessionStore"
        private const val FILE_NAME = "ppipac_session"
        private const val KEY_SERVER = "server_url"
        private const val KEY_TOKEN = "token"
        private const val KEY_USER = "user"
        private const val KEY_VAULT = "vault"
    }
}
