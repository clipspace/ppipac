//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data.api

import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class ApiException(
    val status: Int,
    val code: String,
    override val message: String,
) : IOException(message)

/** True when the server predates an optional endpoint; callers may ignore it. */
fun isUnsupported(error: Throwable): Boolean =
    error is ApiException && error.status in setOf(404, 405, 501)

/**
 * Small OkHttp facade over the documented API. No Retrofit: the surface is a
 * dozen calls and the wire models are already kotlinx.serialization classes.
 */
class PpipacApi(private val client: OkHttpClient) {

    @Volatile
    private var baseUrl: String? = null

    @Volatile
    private var token: String? = null

    fun configure(serverUrl: String, sessionToken: String?) {
        baseUrl = serverUrl.trimEnd('/')
        token = sessionToken
    }

    fun updateToken(sessionToken: String?) {
        token = sessionToken
    }

    fun currentBaseUrl(): String? = baseUrl

    /* ------------------------------------------------------------- system */

    suspend fun health(serverUrl: String): Health {
        val text = request(
            method = "GET",
            url = "${serverUrl.trimEnd('/')}/api/v1/health",
            authenticate = false,
        )
        return PpipacJson.decodeFromString(Health.serializer(), text)
    }

    /* --------------------------------------------------------------- auth */

    suspend fun login(serverUrl: String, username: String, password: String): LoginResponse {
        val body = PpipacJson.encodeToString(
            LoginRequest.serializer(),
            LoginRequest(username = username, password = password),
        )
        val text = request(
            method = "POST",
            url = "${serverUrl.trimEnd('/')}/api/v1/auth/login",
            body = body,
            authenticate = false,
        )
        return PpipacJson.decodeFromString(LoginResponse.serializer(), text)
    }

    suspend fun session(): SessionResponse {
        val text = request("GET", url("/api/v1/auth/session"))
        return PpipacJson.decodeFromString(SessionResponse.serializer(), text)
    }

    suspend fun unlock(dekB64: String) {
        val body = PpipacJson.encodeToString(UnlockRequest.serializer(), UnlockRequest(dekB64))
        request("POST", url("/api/v1/auth/unlock"), body)
    }

    suspend fun logout() {
        request("POST", url("/api/v1/auth/logout"))
    }

    /* -------------------------------------------------------------- chats */

    suspend fun chats(includeSnoozed: Boolean = true): ChatsResponse {
        val http = url("/api/v1/chats").toHttpUrl().newBuilder()
        if (includeSnoozed) http.addQueryParameter("include_snoozed", "1")
        val text = request("GET", http.build().toString())
        return PpipacJson.decodeFromString(ChatsResponse.serializer(), text)
    }

    suspend fun messages(
        chatId: String,
        before: String? = null,
        limit: Int = 50,
    ): MessagePage {
        val builder = url("/api/v1/chats/$chatId/messages")
            .toHttpUrl()
            .newBuilder()
            .addQueryParameter("limit", limit.toString())
        if (before != null) builder.addQueryParameter("before", before)
        val text = request("GET", builder.build().toString())
        return PpipacJson.decodeFromString(MessagePage.serializer(), text)
    }

    suspend fun sendMessage(chatId: String, text: String): Message {
        val body = PpipacJson.encodeToString(MessageCreate.serializer(), MessageCreate(text))
        val response = request("POST", url("/api/v1/chats/$chatId/messages"), body)
        return decodeMessageEnvelope(response)
    }

    suspend fun react(messageId: String, emoji: String): Message {
        val body = PpipacJson.encodeToString(
            ReactRequest.serializer(),
            ReactRequest(emoji = emoji, remove = null),
        )
        val response = request("POST", url("/api/v1/messages/$messageId/react"), body)
        return decodeMessageEnvelope(response)
    }

    suspend fun unreact(messageId: String, emoji: String): Message {
        val body = PpipacJson.encodeToString(
            ReactRequest.serializer(),
            ReactRequest(emoji = emoji, remove = true),
        )
        val response = request("POST", url("/api/v1/messages/$messageId/react"), body)
        return decodeMessageEnvelope(response)
    }

    /** Optional endpoints: typing and read receipts may be absent on old servers. */
    suspend fun markRead(chatId: String) {
        try {
            request("POST", url("/api/v1/chats/$chatId/read"))
        } catch (error: Throwable) {
            if (!isUnsupported(error)) throw error
        }
    }

    suspend fun sendTyping(chatId: String, isTyping: Boolean) {
        val body = """{"is_typing":$isTyping}"""
        try {
            request("POST", url("/api/v1/chats/$chatId/typing"), body)
        } catch (error: Throwable) {
            if (!isUnsupported(error) && !(error is ApiException && error.status == 0)) throw error
        }
    }

    /* ------------------------------------------------------------ helpers */

    private fun url(path: String): String {
        val base = baseUrl ?: throw ApiException(0, "not_configured", "No server is configured.")
        return "$base$path"
    }

    private fun decodeMessageEnvelope(text: String): Message {
        val element = PpipacJson.parseToJsonElement(text)
        val objectValue = element as? JsonObject
        val inner = objectValue?.get("message")
        return if (inner != null && inner is JsonObject) {
            PpipacJson.decodeFromJsonElement(Message.serializer(), inner)
        } else {
            PpipacJson.decodeFromJsonElement(Message.serializer(), element.jsonObject)
        }
    }

    private suspend fun request(
        method: String,
        url: String,
        body: String? = null,
        authenticate: Boolean = true,
    ): String = withContext(Dispatchers.IO) {
        val builder = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
        if (authenticate) {
            token?.let { builder.header("Authorization", "Bearer $it") }
        }
        val requestBody = body?.toRequestBody(JSON_MEDIA_TYPE)
        when (method) {
            "GET" -> builder.get()
            "POST" -> builder.post(requestBody ?: EMPTY_JSON_BODY)
            "PATCH" -> builder.patch(requestBody ?: EMPTY_JSON_BODY)
            "DELETE" -> builder.delete()
            else -> throw IllegalArgumentException("Unsupported method $method")
        }

        val response = try {
            client.newCall(builder.build()).execute()
        } catch (error: IOException) {
            throw ApiException(0, "network_error", error.message ?: "The server cannot be reached.")
        }
        response.use {
            val text = it.body?.string().orEmpty()
            if (it.isSuccessful) return@withContext text

            val envelope = runCatching {
                PpipacJson.decodeFromString(ApiErrorEnvelope.serializer(), text)
            }.getOrNull()
            throw ApiException(
                status = it.code,
                code = envelope?.error?.code?.takeIf { code -> code.isNotBlank() } ?: "http_${it.code}",
                message = envelope?.error?.message?.takeIf { message -> message.isNotBlank() }
                    ?: it.message.ifBlank { "The request failed (${it.code})." },
            )
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val EMPTY_JSON_BODY = "{}".toRequestBody(JSON_MEDIA_TYPE)
    }
}

/** Human-facing error text, matching the tone of the existing mobile client. */
fun describeApiError(error: Throwable): String = when (error) {
    is ApiException -> when {
        error.status == 0 -> "The server cannot be reached."
        error.status == 401 -> "Your session has ended. Sign in again."
        error.status == 403 -> "This action is not allowed on this account."
        error.status == 423 -> "The vault is locked. Unlock to continue."
        error.status == 404 -> "That item no longer exists on this server."
        error.status == 502 -> "The bridge for this source is not reachable."
        error.code == "index_building" -> "Search is still indexing. Try again in a moment."
        else -> error.message
    }
    else -> error.message ?: "The request failed."
}
