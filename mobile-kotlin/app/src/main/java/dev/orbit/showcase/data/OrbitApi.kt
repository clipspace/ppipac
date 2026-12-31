package dev.orbit.showcase.data

import kotlinx.coroutines.delay
import kotlin.random.Random

data class ApiError(val code: String, val message: String, val retryable: Boolean = true)

class OrbitApiException(val apiError: ApiError) : Exception(apiError.message)

/**
 * The single seam for data. The showcase ships [MockOrbitApi] (in-memory, no network).
 * A future standalone Rust backend plugs in via an HTTP + WebSocket implementation;
 * screens never touch fixtures directly.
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

/** In-memory adapter with 240–420ms simulated latency and a tiny optimistic-send store. */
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
}

/**
 * Placeholder for the standalone Rust backend (axum). Not wired in the showcase:
 * demo mode always uses [MockOrbitApi]. Endpoint shapes follow /api/v1 in the spec.
 */
class HttpOrbitApi(
    private val baseUrl: String = OrbitApi.BASE_URL,
    private val tokenProvider: () -> String? = { null },
) : OrbitApi {
    private fun notWired(): Nothing =
        throw OrbitApiException(ApiError("not_configured", "Demo mode uses the local mock adapter. Server: $baseUrl", false))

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
