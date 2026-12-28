package dev.ppipac.spike.data

import java.io.File
import java.io.IOException
import java.util.Collections
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.BufferedSink
import okio.Buffer
import okio.source
import org.json.JSONArray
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

    /**
     * Attachments get the RN client's longer budget: `uploadMedia()` sends with
     * a 120 s XHR timeout and a download is a whole file, not a JSON answer.
     */
    private val mediaHttp = http.newBuilder()
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

    /** Shared by concurrent `downloadMedia()` calls for the same cache target. */
    private val mediaDownloads = MediaDownloadGate()
    /** Active media downloads, so a logout purge can cancel them too. */
    private val activeMediaCalls: MutableSet<Call> = Collections.synchronizedSet(HashSet())
    private val oneShot = NextOneShot()
    /** Bumped by [purgeMediaCache]; a pre-purge download must leave no bytes. */
    @Volatile
    private var mediaCacheEpoch: Long = 0L

    /**
     * `discardMediaDownload()`: best effort, and only a file inside the
     * one-shot folder is ever removed. The shared cache stays untouched.
     */
    fun discardMediaDownload(file: File, cacheRoot: File) {
        val onceDir = mediaCacheDirectory(cacheRoot, ephemeral = true)
        if (!isOneShotFile(file, onceDir)) return
        mediaDownloads.clearTainted(file)
        deleteIfPresent(file)
    }

    /**
     * `purgeMediaCache()`: drop every cached media file (both folders), cancel
     * in-flight downloads, and bump the epoch so a download that started before
     * the purge cannot leave its bytes behind after finishing.
     */
    fun purgeMediaCache(cacheRoot: File) {
        mediaCacheEpoch += 1
        mediaDownloads.clearAllTainted()
        val calls = synchronized(activeMediaCalls) { activeMediaCalls.toList() }
        calls.forEach { runCatching { it.cancel() } }
        synchronized(activeMediaCalls) { activeMediaCalls.clear() }
        purgeMediaDirectories(cacheRoot)
    }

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
        val user = json.optJSONObject("user")
        return Session(
            token = issued,
            vault = json.optJSONObject("vault")?.toVault()
                ?: Vault(false, null, null, null, 0, 0, 0, null, null),
            userId = user?.optStringOrNull("id"),
            username = user?.optStringOrNull("username"),
        )
    }

    /** Hand the unwrapped DEK to the server for this session. TLS only. */
    suspend fun unlock(dek: ByteArray) {
        val body = JSONObject().put("dek_b64", android.util.Base64.encodeToString(dek, android.util.Base64.NO_WRAP))
        request("POST", "/auth/unlock", body = body)
        dek.fill(0)
    }

    suspend fun inbox(): Bootstrap {
        val json = JSONObject(request("GET", "/bootstrap"))
        val chats = json.optJSONArray("chats")
        val rows = ArrayList<Pair<Chat, Message?>>(chats?.length() ?: 0)
        if (chats != null) {
            for (index in 0 until chats.length()) {
                val row = chats.optJSONObject(index) ?: continue
                val chatJson = row.optJSONObject("chat") ?: continue
                val chat = chatJson.toChat()
                val last = row.optJSONObject("last_message")?.toMessage()
                rows.add(
                    chat.copy(
                        preview = chatPreview(chat.preview, last),
                        lastMessageId = last?.id,
                        lastDirection = last?.direction,
                        lastKind = last?.kind,
                        lastMediaKind = last?.media?.kind,
                        lastHasPoll = last?.poll != null,
                        lastStatus = last?.status,
                        lastMessageText = last?.text,
                        lastMessageTimestamp = last?.timestamp,
                        lastMessageClientId = last?.clientId,
                    ) to last,
                )
            }
        }
        return Bootstrap(
            chats = rows.sortedByDescending { parseInstant(it.first.lastMessageAt)?.toEpochMilli() ?: 0L },
            contacts = json.optJSONArray("contacts")?.toContacts() ?: emptyList(),
            whatsappPhone = json.optJSONObject("whatsapp")?.optStringOrNull("phone_number"),
        )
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

    suspend fun send(
        chatId: String,
        text: String?,
        mediaId: String? = null,
        viewOnce: Boolean = false,
        clientId: String? = null,
    ): Message {
        val body = JSONObject()
        if (!text.isNullOrBlank()) body.put("text", text)
        if (mediaId != null) body.put("media_ids", JSONArray().put(mediaId))
        if (viewOnce) body.put("view_once", true)
        if (MessageCache.messageClientId(clientId) != null) body.put("client_id", clientId)
        val json = JSONObject(request("POST", "/chats/${enc(chatId)}/messages", body = body))
        // Some beta endpoints wrap the message in `{ "message": { … } }`.
        return (json.optJSONObject("message") ?: json).toMessage()
    }

    /* ---------------------------------------------------------------- media */

    /**
     * `POST /api/v1/media`, multipart like `uploadMedia()` in `lib/api.ts`:
     * `file` carries the bytes and their MIME type, `kind` lets the server tag a
     * sticker, `view_once` marks ephemeral media. The answer is `{ media }`.
     */
    suspend fun uploadMedia(
        asset: UploadAsset,
        kind: String,
        viewOnce: Boolean = false,
        voiceNote: Boolean = false,
        width: Int? = null,
        height: Int? = null,
        durationMs: Long? = null,
        onProgress: (Int) -> Unit = {},
    ): MediaRef = withContext(Dispatchers.IO) {
        val current = token ?: throw ApiException(401, "unauthorized", "No session token.")
        val type = asset.type.ifBlank { "application/octet-stream" }
        val fields = uploadFormFields(
            UploadFieldOptions(
                kind = kind,
                viewOnce = viewOnce,
                voiceNote = voiceNote,
                width = width,
                height = height,
                durationMs = durationMs,
            ),
        )
        val body = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart("file", asset.name, ProgressRequestBody(asset.file, type.toMediaType(), onProgress))
            .apply {
                for ((name, value) in fields) addFormDataPart(name, value)
            }
            .build()
        val request = Request.Builder()
            .url("$baseUrl/api/v1/media")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer $current")
            .post(body)
            .build()
        val response: Response = try {
            mediaHttp.newCall(request).execute()
        } catch (error: IOException) {
            val failure = ApiException(0, "network_error", "The server cannot be reached.")
            onOutcome?.invoke(failure)
            throw failure
        }
        response.use { answer ->
            val text = answer.body?.string().orEmpty()
            if (!answer.isSuccessful) throw parseError(answer.code, text)
            onOutcome?.invoke(null)
            val json = try {
                JSONObject(text)
            } catch (_: Exception) {
                throw ApiException(500, "invalid_response", "Upload response was empty.")
            }
            json.optJSONObject("media")?.toMediaRef()
                ?: throw ApiException(500, "invalid_response", "Upload response was empty.")
        }
    }

    /**
     * `api.mediaUri()`: `open=1` is the deliberate tap that spends a view-once
     * message's one view, `reveal=1` reads the archived copy instead.
     */
    fun mediaUri(
        mediaId: String,
        thumbnail: Boolean = false,
        reveal: Boolean = false,
        open: Boolean = false,
    ): String {
        val suffix = if (thumbnail) "/thumbnail" else ""
        val query = listOfNotNull(
            if (reveal) "reveal=1" else null,
            if (open) "open=1" else null,
        ).joinToString("&")
        val path = "$baseUrl/api/v1/media/${enc(mediaId)}$suffix"
        return if (query.isEmpty()) path else "$path?$query"
    }

    /**
     * Download the bytes under the cache root and answer the local file,
     * mirroring `downloadMedia()` in `lib/media.ts`: shared files land in
     * `ppipac-media/` with a cache hit, while a one-shot view-once fetch goes
     * to a unique file in `ppipac-once/` and never trusts a cached copy.
     */
    suspend fun downloadMedia(
        media: MediaRef,
        cacheRoot: File,
        reveal: Boolean = false,
        open: Boolean = false,
        onProgress: (Float) -> Unit = {},
    ): File = withContext(Dispatchers.IO) {
        val ephemeral = isEphemeralDownload(media, reveal, open)
        val directory = mediaCacheDirectory(cacheRoot, ephemeral)
        val suffix = if (ephemeral) oneShot.next() else null
        val target = mediaDownloadTarget(directory, media, suffix)
        val epoch = mediaCacheEpoch
        mediaDownloads.join(
            key = mediaDownloadKey(target, reveal = reveal, open = open),
            target = target,
            onProgress = onProgress,
        ) { emit ->
            downloadMediaTask(
                media = media,
                target = target,
                directory = directory,
                reveal = reveal,
                open = open,
                ephemeral = ephemeral,
                epoch = epoch,
                emit = emit,
            )
        }
    }

    /**
     * The task behind one cache target. Mirrors `downloadMedia()` in
     * `lib/media.ts`: the cache-hit check runs inside the shared task (shared
     * files only), a failed/interrupted write discards the partial file (and
     * remembers a target whose cleanup failed so a later attempt never trusts
     * it), a purge cancels the call and rejects a pre-purge result, and a
     * successful download clears the taint.
     */
    private suspend fun downloadMediaTask(
        media: MediaRef,
        target: File,
        directory: File,
        reveal: Boolean,
        open: Boolean,
        ephemeral: Boolean,
        epoch: Long,
        emit: (Float) -> Unit,
    ): File {
        val temporary = File(directory, "${target.name}.part")
        var writing = false
        fun cacheCleared(): ApiException =
            ApiException(500, "cache_cleared", MEDIA_CACHE_CLEARED)
        fun discardPartial() {
            val cleaned = deleteIfPresent(temporary) and deleteIfPresent(target)
            if (cleaned) mediaDownloads.clearTainted(target) else mediaDownloads.markTainted(target)
        }
        try {
            directory.mkdirs()
            if (mediaDownloads.isTainted(target)) {
                if (!deleteIfPresent(target) || !deleteIfPresent(temporary)) {
                    throw ApiException(500, "write_failed", "The media could not be saved.")
                }
                mediaDownloads.clearTainted(target)
            }
            if (!ephemeral && target.exists()) {
                if (epoch != mediaCacheEpoch) throw cacheCleared()
                emit(1f)
                return target
            }
            val current = token ?: throw ApiException(401, "unauthorized", "No session token.")
            val request = Request.Builder()
                .url(mediaUri(media.id, reveal = reveal, open = open))
                .header("Authorization", "Bearer $current")
                .get()
                .build()
            val call = mediaHttp.newCall(request)
            activeMediaCalls.add(call)
            val response: Response = try {
                call.execute()
            } catch (error: IOException) {
                activeMediaCalls.remove(call)
                if (epoch != mediaCacheEpoch) throw cacheCleared()
                val failure = ApiException(0, "network_error", "The server cannot be reached.")
                onOutcome?.invoke(failure)
                throw failure
            }
            try {
                response.use { answer ->
                    val text = if (answer.isSuccessful) "" else answer.body?.string().orEmpty()
                    if (!answer.isSuccessful) {
                        throw parseError(answer.code, text).let { error ->
                            if (answer.code == 410) {
                                ApiException(410, error.code, "This view-once media has already been opened.")
                            } else {
                                error
                            }
                        }
                    }
                    onOutcome?.invoke(null)
                    val bytes = answer.body ?: throw ApiException(500, "invalid_response", "The server returned no bytes.")
                    val total = bytes.contentLength()
                    writing = true
                    bytes.byteStream().use { input ->
                        temporary.outputStream().use { output ->
                            val buffer = ByteArray(16 * 1024)
                            var written = 0L
                            while (true) {
                                val read = input.read(buffer)
                                if (read == -1) break
                                output.write(buffer, 0, read)
                                written += read
                                if (total > 0) {
                                    emit((written.toDouble() / total).toFloat().coerceIn(0f, 1f))
                                }
                            }
                        }
                    }
                    if (epoch != mediaCacheEpoch) throw cacheCleared()
                    if (!temporary.renameTo(target)) {
                        target.delete()
                        if (!temporary.renameTo(target)) {
                            throw ApiException(500, "write_failed", "The media could not be saved.")
                        }
                    }
                    if (epoch != mediaCacheEpoch) throw cacheCleared()
                    mediaDownloads.clearTainted(target)
                    emit(1f)
                }
            } finally {
                activeMediaCalls.remove(call)
            }
            return target
        } catch (cause: Throwable) {
            if (writing) discardPartial()
            if (cause is IOException && epoch != mediaCacheEpoch) throw cacheCleared()
            throw cause
        }
    }

    /**
     * `GET /chats/:id/participants`: group members. Empty for a direct chat or
     * a source without the `mentions` capability, so callers treat it as "none
     * known", never as "the group is empty".
     */
    /** `GET /messages/{id}/context` for a search/pin jump to an unloaded row. */
    suspend fun messageContext(
        messageId: String,
        before: Int = 25,
        after: Int = 25,
    ): MessageContext {
        val json = JSONObject(
            request("GET", "/messages/${enc(messageId)}/context?before=$before&after=$after"),
        )
        val raw = json.optJSONObject("message")
            ?: throw ApiException(500, "invalid_response", "The message context was empty.")
        fun list(name: String): List<Message> {
            val array = json.optJSONArray(name) ?: return emptyList()
            return buildList {
                for (index in 0 until array.length()) {
                    array.optJSONObject(index)?.let { add(it.toMessage()) }
                }
            }
        }
        return MessageContext(
            message = raw.toMessage(),
            before = list("before"),
            after = list("after"),
            hasMoreBefore = json.optBoolean("has_more_before", false),
            hasMoreAfter = json.optBoolean("has_more_after", false),
        )
    }

    /**
     * `POST /messages/{id}/pin` (WhatsApp only). `pinned:false` unpins through
     * the same route; the server enforces the 3-pin cap and allowed durations.
     */
    suspend fun pinMessage(
        messageId: String,
        durationSeconds: Int = 604_800,
        pinned: Boolean = true,
    ): Message {
        val body = JSONObject()
        if (pinned) {
            body.put("pinned", true)
            body.put("duration_seconds", durationSeconds)
        } else {
            body.put("pinned", false)
        }
        val json = JSONObject(request("POST", "/messages/${enc(messageId)}/pin", body = body))
        return (json.optJSONObject("message") ?: json).toMessage()
    }

    /** `DELETE /messages/{id}/pin`: the unpin alias. */
    suspend fun unpinMessage(messageId: String): Message {
        val json = JSONObject(request("DELETE", "/messages/${enc(messageId)}/pin"))
        return (json.optJSONObject("message") ?: json).toMessage()
    }

    suspend fun participants(chatId: String): List<ChatParticipant> {
        val json = JSONObject(request("GET", "/chats/${enc(chatId)}/participants"))
        return json.optJSONArray("participants")?.toChatParticipants() ?: emptyList()
    }

    /** `api.markViewed()`: record the one view of a view-once message. */
    suspend fun markViewed(messageId: String) {
        request("POST", "/messages/${enc(messageId)}/viewed")
    }

    /** Best-effort: a server without the endpoint (404/405) is not an error here. */
    suspend fun markRead(chatId: String) {
        try {
            request("POST", "/chats/${enc(chatId)}/read")
        } catch (error: ApiException) {
            if (error.status !in intArrayOf(404, 405, 501)) throw error
        }
    }

    /**
     * `POST /chats/read` with `{}` (every chat; no source filter): the server
     * clears ppipac's unread counters, never sends a read receipt to a network,
     * and answers with the chats it cleared. Mirrors `api.markAllRead()`.
     */
    suspend fun markAllRead(): List<Chat> {
        val json = JSONObject(request("POST", "/chats/read", body = JSONObject()))
        val array = json.optJSONArray("chats") ?: return emptyList()
        return buildList {
            for (index in 0 until array.length()) {
                val chat = array.optJSONObject(index)?.toChat() ?: continue
                if (chat.id.isNotEmpty()) add(chat)
            }
        }
    }

    /* ---------------------------------------------------------------- polls */

    /** `POST /messages/:id/vote`; a ballot replaces this account's previous one. */
    suspend fun votePoll(messageId: String, optionIds: List<String>): Poll {
        val body = JSONObject().put("option_ids", JSONArray(optionIds))
        val json = JSONObject(request("POST", "/messages/${enc(messageId)}/vote", body = body))
        return (json.optJSONObject("poll") ?: json).toPoll()
            ?: throw ApiException(500, "invalid_response", "Vote response was invalid")
    }

    /** `POST /messages/:id/poll/close`. */
    suspend fun closePoll(messageId: String): Poll {
        val json = JSONObject(request("POST", "/messages/${enc(messageId)}/poll/close"))
        return (json.optJSONObject("poll") ?: json).toPoll()
            ?: throw ApiException(500, "invalid_response", "Poll response was invalid")
    }

    /** `GET /messages/:id/poll`: the server's poll, or null when it has none. */
    suspend fun poll(messageId: String): Poll? {
        val json = JSONObject(request("GET", "/messages/${enc(messageId)}/poll"))
        return (json.optJSONObject("poll") ?: json).toPoll()
    }

    /**
     * `POST /chats/:id/polls` (`PollCreateRequest`): the server creates the
     * poll, sends it where the chat lives and answers with the saved message.
     */
    suspend fun createPoll(chatId: String, poll: PollCreate): Message {
        val body = JSONObject()
            .put("question", poll.question)
            .put("options", JSONArray(poll.options))
            .put("multiple", poll.multiple)
            .put("anonymous", poll.anonymous)
            .put("expires_at", poll.expiresAt ?: JSONObject.NULL)
        val json = JSONObject(request("POST", "/chats/${enc(chatId)}/polls", body = body))
        return (json.optJSONObject("message") ?: json).toMessage()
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

/**
 * Streams a picked file with the upload's real byte counts, so the composer's
 * bar reports progress instead of a spinner that means "something is happening".
 */
private class ProgressRequestBody(
    private val file: java.io.File,
    private val type: MediaType,
    private val onProgress: (Int) -> Unit,
) : RequestBody() {

    override fun contentType(): MediaType = type

    override fun contentLength(): Long = file.length()

    override fun writeTo(sink: BufferedSink) {
        val total = file.length().coerceAtLeast(1L)
        var written = 0L
        var last = -1
        file.source().use { source ->
            val buffer = Buffer()
            while (true) {
                val read = source.read(buffer, 16 * 1024)
                if (read == -1L) break
                sink.write(buffer, read)
                written += read
                val percent = ((written * 100) / total).toInt().coerceIn(0, 100)
                if (percent != last) {
                    last = percent
                    onProgress(percent)
                }
            }
        }
        if (last != 100) onProgress(100)
    }
}
