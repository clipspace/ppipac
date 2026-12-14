package dev.ppipac.spike.data

import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

class ApiException(
    val status: Int,
    val code: String,
    override val message: String,
) : Exception(message) {
    val isLocked: Boolean get() = status == 423
    val isUnauthorized: Boolean get() = status == 401
}

/**
 * The subset of `/api/v1` this spike calls, mirroring `apps/mobile/lib/api.ts`.
 * The token lives in memory only; nothing is written to disk.
 */
class Api {

    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .build()

    @Volatile
    var baseUrl: String = DEFAULT_SERVER
        private set

    @Volatile
    var token: String? = null
        private set

    /**
     * Every request reports its outcome here: `null` when the server answered,
     * the `ApiException` when the transport failed. Mirrors `guarded()` in the
     * RN client; a 4xx/5xx is not reported, because it says nothing about the
     * connection. Set once by the view model.
     */
    var onOutcome: ((Throwable?) -> Unit)? = null

    fun configure(url: String) {
        baseUrl = url.trim().trimEnd('/').ifEmpty { DEFAULT_SERVER }
    }

    fun clearSession() {
        token = null
    }

    /** Cheap reachability probe, used before a login attempt blames the password. */
    suspend fun health(): String = request("GET", "/health", auth = false)
        .let { JSONObject(it).optString("version", "ok") }

    suspend fun login(username: String, password: String): Session {
        val body = JSONObject()
            .put("username", username)
            .put("password", password)
        val json = JSONObject(request("POST", "/auth/login", auth = false, body = body))
        val issued = json.optString("token", "")
        if (issued.isEmpty()) throw ApiException(200, "invalid_response", "The server returned no token.")
        token = issued
        return Session(issued, json.optJSONObject("vault")?.toVault() ?: Vault(false, null, null, null, 0, 0, 0, null, null))
    }

    /** Hand the unwrapped DEK to the server for this session. TLS only. */
    suspend fun unlock(dek: ByteArray) {
        val body = JSONObject().put("dek_b64", android.util.Base64.encodeToString(dek, android.util.Base64.NO_WRAP))
        request("POST", "/auth/unlock", body = body)
        dek.fill(0)
    }

    suspend fun inbox(): List<Pair<Chat, Message?>> {
        val json = JSONObject(request("GET", "/bootstrap"))
        val chats = json.optJSONArray("chats") ?: return emptyList()
        val rows = ArrayList<Pair<Chat, Message?>>(chats.length())
        for (index in 0 until chats.length()) {
            val row = chats.optJSONObject(index) ?: continue
            val chatJson = row.optJSONObject("chat") ?: continue
            val chat = chatJson.toChat()
            val last = row.optJSONObject("last_message")?.toMessage()
            rows.add(
                chat.copy(
                    preview = chat.preview ?: previewOf(last),
                    lastMessageId = last?.id,
                    lastDirection = last?.direction,
                ) to last,
            )
        }
        return rows.sortedByDescending { parseInstant(it.first.lastMessageAt)?.toEpochMilli() ?: 0L }
    }

    suspend fun messages(chatId: String, before: String? = null, limit: Int = 50): MessagePage {
        val query = buildString {
            append("?limit=").append(limit)
            if (before != null) append("&before=").append(java.net.URLEncoder.encode(before, "UTF-8"))
        }
        val json = JSONObject(request("GET", "/chats/${enc(chatId)}/messages$query"))
        val array = json.optJSONArray("messages")
        val messages = if (array == null) emptyList() else buildList {
            for (index in 0 until array.length()) {
                array.optJSONObject(index)?.let { add(it.toMessage()) }
            }
        }
        return MessagePage(
            messages = messages,
            hasMore = json.optBoolean("has_more", false),
            nextCursor = json.optStringOrNull("next_cursor"),
        )
    }

    suspend fun send(chatId: String, text: String): Message {
        val body = JSONObject().put("text", text)
        val json = JSONObject(request("POST", "/chats/${enc(chatId)}/messages", body = body))
        // Some beta endpoints wrap the message in `{ "message": { … } }`.
        return (json.optJSONObject("message") ?: json).toMessage()
    }

    /** Best-effort: a server without the endpoint (404/405) is not an error here. */
    suspend fun markRead(chatId: String) {
        try {
            request("POST", "/chats/${enc(chatId)}/read")
        } catch (error: ApiException) {
            if (error.status !in intArrayOf(404, 405, 501)) throw error
        }
    }

    /** `wss://host/api/v1/ws?token=…`, exactly like `deriveWebSocketUrl`. */
    fun webSocketUrl(): String {
        val base = baseUrl
            .replaceFirst("https://", "wss://")
            .replaceFirst("http://", "ws://")
            .trimEnd('/')
        val current = token ?: throw ApiException(401, "unauthorized", "No session token.")
        return "$base/api/v1/ws?token=${java.net.URLEncoder.encode(current, "UTF-8")}"
    }

    fun openSocket(listener: WebSocketListener): WebSocket =
        http.newWebSocket(
            Request.Builder().url(webSocketUrl()).build(),
            listener,
        )

    /* ------------------------------------------------------------- plumbing */

    private suspend fun request(
        method: String,
        path: String,
        auth: Boolean = true,
        body: JSONObject? = null,
    ): String = withContext(Dispatchers.IO) {
        val url = if (path.startsWith("http")) path else "$baseUrl/api/v1$path"
        val builder = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
        val current = token
        if (auth && current != null) builder.header("Authorization", "Bearer $current")
        val payload = body?.toString()?.toRequestBody(JSON)
        when (method) {
            "GET" -> builder.get()
            "POST" -> builder.post(payload ?: "{}".toRequestBody(JSON))
            "PATCH" -> builder.patch(payload ?: "{}".toRequestBody(JSON))
            "DELETE" -> builder.delete()
            else -> error("unsupported method $method")
        }

        val response: Response = try {
            http.newCall(builder.build()).execute()
        } catch (error: IOException) {
            val failure = ApiException(0, "network_error", "The server cannot be reached.")
            onOutcome?.invoke(failure)
            throw failure
        }
        response.use { answer ->
            val text = answer.body?.string().orEmpty()
            if (!answer.isSuccessful) throw parseError(answer.code, text)
            onOutcome?.invoke(null)
            text
        }
    }

    private fun parseError(status: Int, text: String): ApiException {
        val envelope = try {
            JSONObject(text).optJSONObject("error")
        } catch (_: Exception) {
            null
        }
        val code = envelope?.optString("code").orEmpty().ifEmpty { "http_$status" }
        val message = envelope?.optString("message").orEmpty().ifEmpty { "The request failed ($status)." }
        return ApiException(status, code, message)
    }

    private fun enc(value: String): String = java.net.URLEncoder.encode(value, "UTF-8")

    companion object {
        const val DEFAULT_SERVER = "https://ppipac.solta.tech"
        private val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
