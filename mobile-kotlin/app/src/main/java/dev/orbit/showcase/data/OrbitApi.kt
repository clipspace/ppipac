package dev.orbit.showcase.data

import kotlinx.coroutines.delay
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.GZIPInputStream
import kotlin.random.Random

data class ApiError(val code: String, val message: String, val retryable: Boolean = true)

class OrbitApiException(val apiError: ApiError) : Exception(apiError.message)

data class Page<T>(val items: List<T>, val nextCursor: String?)

/** Result of a conditional GET: [notModified] reuses the cached value. */
data class CachedResponse<T>(val value: T?, val etag: String, val notModified: Boolean)

/**
 * The single seam for data. The showcase ships [MockOrbitApi] (in-memory, no network).
 * A future standalone Rust backend plugs in via [HttpOrbitApi]; screens never touch fixtures.
 */
interface OrbitApi {
    suspend fun login(email: String, password: String): OrbitUser
    suspend fun register(name: String, handle: String, email: String, password: String): OrbitUser
    suspend fun chats(filter: String = "all", query: String = ""): List<Chat>
    suspend fun messages(chatId: String): List<Message>
    suspend fun sendMessage(chatId: String, clientId: String, body: String, replyToId: String?): Message
    suspend fun vote(pollId: String, optionId: String): Poll?
    suspend fun feed(tab: String = "for_you"): List<Post>
    suspend fun stories(): List<Story>
    suspend fun reels(): List<Reel>
    suspend fun callLogs(): List<CallLog>
    suspend fun users(): List<OrbitUser>

    companion object {
        const val BASE_URL = "http://10.0.2.2:8787/api/v1"
        const val WS_URL = "ws://10.0.2.2:8787/api/v1/ws"
    }
}

/**
 * In-memory adapter with 240–420ms simulated latency, idempotent send, small
 * paginated reads and ETag/304 cached feed responses for slow-network testing.
 */
class MockOrbitApi(
    private val latencyMs: LongRange = 240L..420L,
    private val fixtures: MockFixtures = MockFixtures,
) : OrbitApi {
    private val chatStore = fixtures.chats.toMutableList()
    private val messageStore = fixtures.messages.groupBy { it.chatId }.mapValues { it.value.toMutableList() }.toMutableMap()
    private val pollStore = fixtures.messages.mapNotNull { it.poll }.associateBy { it.id }.toMutableMap()

    private suspend fun latency() = delay(Random.nextLong(latencyMs.first, latencyMs.last + 1))

    override suspend fun login(email: String, password: String): OrbitUser {
        latency()
        if (email.isBlank() || password.length < 6) {
            throw OrbitApiException(ApiError("invalid_credentials", "Email or password is incorrect.", false))
        }
        return fixtures.me
    }

    override suspend fun register(name: String, handle: String, email: String, password: String): OrbitUser {
        latency()
        if (name.isBlank() || email.isBlank() || password.length < 6) {
            throw OrbitApiException(ApiError("invalid_input", "Check the fields above and try again.", false))
        }
        return fixtures.me.copy(name = name, handle = "@" + handle.removePrefix("@").ifBlank { "you" })
    }

    override suspend fun chats(filter: String, query: String): List<Chat> {
        latency()
        return OrbitLogic.filterChats(chatStore, filter, query)
    }

    override suspend fun messages(chatId: String): List<Message> {
        latency()
        return messageStore[chatId]?.toList() ?: emptyList()
    }

    override suspend fun sendMessage(chatId: String, clientId: String, body: String, replyToId: String?): Message {
        latency()
        val message = Message(
            id = "srv_$clientId", clientId = clientId, chatId = chatId, authorId = Message.ME,
            body = body, status = MessageStatus.SENT, sentAt = "now",
        )
        val list = messageStore.getOrPut(chatId) { mutableListOf() }
        val existing = list.indexOfFirst { it.clientId == clientId }
        if (existing >= 0) list[existing] = message else list.add(message)
        return message
    }

    override suspend fun vote(pollId: String, optionId: String): Poll? {
        latency()
        val poll = pollStore[pollId] ?: return null
        val updated = OrbitLogic.vote(poll, optionId)
        pollStore[pollId] = updated
        return updated
    }

    override suspend fun feed(tab: String): List<Post> = run { latency(); fixtures.posts }
    override suspend fun stories(): List<Story> = run { latency(); fixtures.stories }
    override suspend fun reels(): List<Reel> = run { latency(); fixtures.reels }
    override suspend fun callLogs(): List<CallLog> = run { latency(); fixtures.callLogs }
    override suspend fun users(): List<OrbitUser> = run { latency(); fixtures.users }

    /* ---------------- slow-network friendly helpers ---------------- */

    /** Small cursor-paginated chat list (default page size 20, 10 in Data saver). */
    suspend fun chatsPage(cursor: String? = null, limit: Int = OrbitPerf.pageSize(false)): Page<Chat> {
        latency()
        val visible = OrbitLogic.filterChats(chatStore, "all", "")
        val start = cursor?.toIntOrNull()?.coerceIn(0, visible.size) ?: 0
        val page = visible.drop(start).take(limit.coerceIn(1, 50))
        val next = (start + page.size).takeIf { it < visible.size }?.toString()
        return Page(page, next)
    }

    /** Older-history pagination, newest first in the page cursor, chronological in items. */
    suspend fun messagesPage(chatId: String, cursor: String? = null, limit: Int = OrbitPerf.pageSize(false)): Page<Message> {
        latency()
        val all = (messageStore[chatId] ?: emptyList()).asReversed()
        val start = cursor?.toIntOrNull()?.coerceIn(0, all.size) ?: 0
        val page = all.drop(start).take(limit.coerceIn(1, 50)).asReversed()
        val next = (start + page.size).takeIf { it < all.size }?.toString()
        return Page(page, next)
    }

    /**
     * Conditional GET simulation: repeated call with the returned ETag yields
     * 304-equivalent [CachedResponse.notModified] with no payload. Data saver
     * returns a compact first page (4 posts, one photo each).
     */
    suspend fun feedCached(dataSaver: Boolean = false, ifNoneMatch: String? = null): CachedResponse<List<Post>> {
        latency()
        val etag = "W/\"feed-${fixtures.posts.size}-${OrbitPerf.imageQuality(dataSaver)}\""
        if (OrbitPerf.ifNoneMatch(ifNoneMatch) == etag) {
            return CachedResponse(value = null, etag = etag, notModified = true)
        }
        val items = if (dataSaver) {
            fixtures.posts.take(4).map { it.copy(photos = it.photos.take(1)) }
        } else fixtures.posts
        return CachedResponse(value = items, etag = etag, notModified = false)
    }
}

/**
 * Lightweight HTTP client for the standalone Rust backend (axum, `/api/v1`).
 * Built on [HttpURLConnection] so no extra dependency is needed:
 * - `Accept-Encoding: gzip` with manual `GZIPInputStream` decoding
 * - in-memory GET cache + `ETag` / `If-None-Match` → 304 reuses cached body
 * - AbortController-style connect/read timeouts (8s) and coroutine cancellation
 * - retry with backoff only for idempotent GETs (network error, 408, 429, 5xx)
 * - Data saver header + small page size (`limit` 10 vs 20) and quality hint
 * - compact JSON request bodies (no whitespace)
 */
class OrbitHttpClient(
    private val baseUrl: String = OrbitApi.BASE_URL,
    private val tokenProvider: () -> String? = { null },
    private val dataSaverProvider: () -> Boolean = { false },
    private val timeoutMs: Int = 8_000,
    private val maxAttempts: Int = 3,
) {
    private data class CacheEntry(val etag: String?, val body: String)
    private data class RawResponse(val code: Int, val etag: String?, val body: String)

    private val cache = ConcurrentHashMap<String, CacheEntry>()

    fun clearCache() = cache.clear()
    fun cachedKeys(): Set<String> = cache.keys.toSet()

    private fun buildUrl(path: String, query: Map<String, String>): String {
        val trimmed = baseUrl.trimEnd('/')
        val fullPath = if (path.startsWith("/")) path else "/$path"
        if (query.isEmpty()) return trimmed + fullPath
        val qs = query.entries.joinToString("&") { (k, v) ->
            URLEncoder.encode(k, "UTF-8") + "=" + URLEncoder.encode(v, "UTF-8")
        }
        return "$trimmed$fullPath?$qs"
    }

    private fun executeOnce(method: String, url: String, body: String?, ifNoneMatch: String?): RawResponse {
        val ds = dataSaverProvider()
        val conn = (URL(url).openConnection() as HttpURLConnection)
        try {
            conn.requestMethod = method
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs
            conn.instanceFollowRedirects = true
            conn.useCaches = false
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Accept-Encoding", "gzip")
            conn.setRequestProperty("X-Orbit-Data-Saver", if (ds) "1" else "0")
            conn.setRequestProperty("X-Orbit-Image-Quality", OrbitPerf.imageQuality(ds))
            tokenProvider()?.takeIf { it.isNotBlank() }?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
            ifNoneMatch?.let { conn.setRequestProperty("If-None-Match", it) }
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val etag = conn.getHeaderField("ETag")
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { input ->
                val gzip = conn.contentEncoding?.contains("gzip", ignoreCase = true) == true
                val decoded = if (gzip) GZIPInputStream(input) else input
                decoded.bufferedReader(Charsets.UTF_8).use { it.readText() }
            }.orEmpty()
            return RawResponse(code, etag, text)
        } finally {
            conn.disconnect()
        }
    }

    /** Cached GET with ETag revalidation and bounded retry/backoff. */
    suspend fun get(path: String, query: Map<String, String> = emptyMap()): String {
        val ds = dataSaverProvider()
        val url = buildUrl(path, query + ("limit" to OrbitPerf.pageSize(ds).toString()))
        val cached = cache[url]
        var lastError: Throwable? = null
        for (attempt in 0 until maxAttempts) {
            try {
                val res = executeOnce("GET", url, null, OrbitPerf.ifNoneMatch(cached?.etag))
                if (res.code == 304 || OrbitPerf.isNotModified(res.code, res.etag, cached?.etag)) {
                    return cached?.body ?: ""
                }
                if (res.code in 200..299) {
                    val etag = res.etag ?: cached?.etag
                    cache[url] = CacheEntry(etag, res.body)
                    return res.body
                }
                if (!OrbitPerf.shouldRetry(res.code, attempt, maxAttempts, idempotent = true)) {
                    throw OrbitApiException(ApiError("http_${res.code}", "Server returned ${res.code}.", res.code >= 500))
                }
            } catch (e: OrbitApiException) {
                throw e
            } catch (e: IOException) {
                lastError = e
                if (!OrbitPerf.shouldRetry(null, attempt, maxAttempts, idempotent = true)) break
            }
            delay(OrbitPerf.retryDelayMs(attempt))
        }
        throw OrbitApiException(ApiError("network", lastError?.message ?: "Can't reach your server.", true))
    }

    /** Single-shot mutation (not retried automatically so sends stay idempotent on clientId). */
    suspend fun send(method: String, path: String, jsonBody: String? = null, query: Map<String, String> = emptyMap()): String {
        val compact = jsonBody?.let { compactJson(it) }
        val url = buildUrl(path, query)
        val res = try {
            executeOnce(method, url, compact, null)
        } catch (e: IOException) {
            throw OrbitApiException(ApiError("network", e.message ?: "Can't reach your server.", true))
        }
        if (res.code !in 200..299) {
            throw OrbitApiException(ApiError("http_${res.code}", "Server returned ${res.code}.", res.code >= 500))
        }
        clearCache()
        return res.body
    }

    companion object {
        /** Removes insignificant whitespace outside string literals for smaller request bodies. */
        fun compactJson(json: String): String {
            val out = StringBuilder(json.length)
            var inString = false
            var escaped = false
            for (ch in json) {
                when {
                    escaped -> { out.append(ch); escaped = false }
                    ch == '\\' && inString -> { out.append(ch); escaped = true }
                    ch == '"' -> { inString = !inString; out.append(ch) }
                    inString -> out.append(ch)
                    ch == ' ' || ch == '\n' || ch == '\r' || ch == '\t' -> Unit
                    else -> out.append(ch)
                }
            }
            return out.toString()
        }
    }
}

/**
 * Typed placeholder for the standalone Rust backend (axum). Demo mode always uses
 * [MockOrbitApi]. The shared [OrbitHttpClient] already implements gzip, ETag cache,
 * timeouts, retry/backoff, Data saver headers and compact JSON; wire each response
 * parser when the server endpoints are frozen.
 */
class HttpOrbitApi(
    private val baseUrl: String = OrbitApi.BASE_URL,
    private val tokenProvider: () -> String? = { null },
    private val dataSaverProvider: () -> Boolean = { false },
) : OrbitApi {
    val client = OrbitHttpClient(baseUrl, tokenProvider, dataSaverProvider)

    private fun notWired(): Nothing =
        throw OrbitApiException(ApiError("not_configured", "Demo mode uses the local mock adapter. Server: $baseUrl", false))

    /** Real liveness probe over the shared client (gzip, timeout, retry). */
    suspend fun health(): String = client.get("/health")

    override suspend fun login(email: String, password: String): OrbitUser = notWired()
    override suspend fun register(name: String, handle: String, email: String, password: String): OrbitUser = notWired()
    override suspend fun chats(filter: String, query: String): List<Chat> = notWired()
    override suspend fun messages(chatId: String): List<Message> = notWired()
    override suspend fun sendMessage(chatId: String, clientId: String, body: String, replyToId: String?): Message = notWired()
    override suspend fun vote(pollId: String, optionId: String): Poll? = notWired()
    override suspend fun feed(tab: String): List<Post> = notWired()
    override suspend fun stories(): List<Story> = notWired()
    override suspend fun reels(): List<Reel> = notWired()
    override suspend fun callLogs(): List<CallLog> = notWired()
    override suspend fun users(): List<OrbitUser> = notWired()
}
