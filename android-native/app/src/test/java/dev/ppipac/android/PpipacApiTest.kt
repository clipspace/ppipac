//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import dev.ppipac.android.data.api.ApiException
import dev.ppipac.android.data.api.PpipacApi
import dev.ppipac.android.data.realtime.ConnectionStatus
import dev.ppipac.android.data.realtime.deriveWebSocketUrl
import dev.ppipac.android.data.realtime.nextReconnectDelayMillis
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PpipacApiTest {
    private lateinit var server: MockWebServer
    private lateinit var api: PpipacApi
    private lateinit var baseUrl: String

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        baseUrl = server.url("/").toString().trimEnd('/')
        api = PpipacApi(OkHttpClient())
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun loginPostsToTheDocumentedPath() = runTest {
        server.enqueue(
            MockResponse().setBody(
                """{"user":{"id":"u1","username":"alice","storage_mode":"plain",
                   "created_at":"2026-01-01T00:00:00Z"},"token":"tok"}""",
            ),
        )
        val response = api.login(baseUrl, "alice", "password")
        assertEquals("tok", response.token)

        val recorded = server.takeRequest()
        assertEquals("POST", recorded.method)
        assertEquals("/api/v1/auth/login", recorded.path)
        assertTrue(recorded.body.readUtf8().contains("\"username\":\"alice\""))
    }

    @Test
    fun messagesUseTheBeforeCursorAndBearerToken() = runTest {
        api.configure(baseUrl, "session-token")
        server.enqueue(
            MockResponse().setBody(
                """{"messages":[],"has_more":false,"next_cursor":null}""",
            ),
        )
        api.messages(chatId = "chat-1", before = "msg-9", limit = 25)

        val recorded = server.takeRequest()
        assertEquals("/api/v1/chats/chat-1/messages?limit=25&before=msg-9", recorded.path)
        assertEquals("Bearer session-token", recorded.getHeader("Authorization"))
    }

    @Test
    fun reactSendsTheRemoveFlagOnlyWhenRemoving() = runTest {
        api.configure(baseUrl, "session-token")
        val message = """{"id":"m1","chat_id":"c1","sender_id":"u1",
            "timestamp":"2026-12-12T10:00:00Z","reactions":[]}"""
        server.enqueue(MockResponse().setBody(message))
        server.enqueue(MockResponse().setBody(message))

        api.react("m1", "❤️")
        api.unreact("m1", "❤️")

        val add = server.takeRequest().body.readUtf8()
        val remove = server.takeRequest().body.readUtf8()
        assertTrue(add.contains("\"emoji\":\"❤️\""))
        assertTrue(!add.contains("\"remove\""))
        assertTrue(remove.contains("\"remove\":true"))
    }

    @Test
    fun serverErrorEnvelopeBecomesAnApiException() = runTest {
        api.configure(baseUrl, "session-token")
        server.enqueue(
            MockResponse()
                .setResponseCode(423)
                .setBody("""{"error":{"code":"locked","message":"The vault is locked."}}"""),
        )
        val error = runCatching { api.chats() }.exceptionOrNull()
        assertTrue(error is ApiException)
        assertEquals(423, (error as ApiException).status)
        assertEquals("locked", error.code)
    }

    @Test
    fun websocketUrlFollowsTheClientCoreRule() {
        assertEquals(
            "wss://ppipac.example.org/api/v1/ws?token=tok",
            deriveWebSocketUrl("https://ppipac.example.org/", "tok"),
        )
        assertEquals(
            "ws://192.168.1.20:8080/api/v1/ws?token=tok",
            deriveWebSocketUrl("http://192.168.1.20:8080", "tok"),
        )
        assertEquals(
            "wss://ppipac.example.org/api/v1/ws",
            deriveWebSocketUrl("https://ppipac.example.org", null),
        )
    }

    @Test
    fun reconnectDelayIsClamped() {
        assertEquals(500L, nextReconnectDelayMillis(0, 0.8))
        assertEquals(30_000L, nextReconnectDelayMillis(20, 1.0))
        assertTrue(nextReconnectDelayMillis(3, 1.0) in 500..30_000)
        assertTrue(ConnectionStatus.entries.isNotEmpty())
    }
}
