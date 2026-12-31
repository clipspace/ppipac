package dev.halo.newdesign.data

/**
 * Backend contract placeholder for the standalone Rust service (backend-rust/).
 * The UI only talks to this interface; a Ktor/OkHttp implementation lands when
 * the REST + WebSocket endpoints are ready.
 */
interface HaloApi {
    suspend fun listChats(): List<Chat>
    suspend fun listFeed(): List<Post>
    suspend fun sendMessage(chatId: String, text: String, replyToId: String?): Message

    companion object {
        const val BASE_URL = "http://10.0.2.2:8787" // Android emulator -> host loopback
        const val WS_URL = "ws://10.0.2.2:8787/ws"
    }
}

/** In-memory implementation used by the static showcase. */
class MockHaloApi : HaloApi {
    override suspend fun listChats(): List<Chat> = MockData.chats
    override suspend fun listFeed(): List<Post> = MockData.posts
    override suspend fun sendMessage(chatId: String, text: String, replyToId: String?): Message =
        Message(id = "local-${System.currentTimeMillis()}", fromMe = true, text = text, time = "now", replyTo = replyToId)
}
