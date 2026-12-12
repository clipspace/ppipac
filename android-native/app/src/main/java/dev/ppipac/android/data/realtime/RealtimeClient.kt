//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data.realtime

import dev.ppipac.android.data.api.PpipacJson
import kotlin.math.min
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

enum class ConnectionStatus { Idle, Connecting, Open, Closed, Error }

data class RealtimeFrame(val type: String, val data: JsonElement?)

/** ws(s)://host/api/v1/ws?token=..., derived exactly like client-core. */
fun deriveWebSocketUrl(baseUrl: String, token: String?): String {
    val parsed = baseUrl.trimEnd('/').toHttpUrlOrNull()
        ?: throw IllegalArgumentException("baseUrl must be an http(s) URL")
    val builder = parsed.newBuilder()
        .addPathSegments("api/v1/ws")
    if (token != null) builder.addQueryParameter("token", token)
    val httpUrl = builder.build().toString()
    return if (parsed.isHttps) {
        httpUrl.replaceFirst("https://", "wss://")
    } else {
        httpUrl.replaceFirst("http://", "ws://")
    }
}

private const val RECONNECT_MIN_MS = 500L
private const val RECONNECT_MAX_MS = 30_000L

fun nextReconnectDelayMillis(attempt: Int, jitter: Double = Random.nextDouble(0.8, 1.2)): Long {
    val exponential = RECONNECT_MIN_MS * Math.pow(2.0, attempt.toDouble().coerceAtLeast(0.0))
    return min(RECONNECT_MAX_MS, (exponential * jitter).toLong().coerceAtLeast(RECONNECT_MIN_MS))
}

/**
 * One WebSocket for the whole app. Events are hints; the repository merges them
 * by id. Reconnects with the same exponential backoff as the RN client and
 * sends the application-level ping every 25 s.
 */
class RealtimeClient(
    private val client: OkHttpClient,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
) {
    private val _status = MutableStateFlow(ConnectionStatus.Idle)
    val status: StateFlow<ConnectionStatus> = _status.asStateFlow()

    private val _frames = MutableSharedFlow<RealtimeFrame>(extraBufferCapacity = 64)
    val frames: SharedFlow<RealtimeFrame> = _frames.asSharedFlow()

    private var socket: WebSocket? = null
    private var baseUrl: String? = null
    private var token: String? = null
    private var stopped = true
    private var attempts = 0
    private var pingJob: Job? = null
    private var reconnectJob: Job? = null

    fun start(serverUrl: String, sessionToken: String) {
        stop()
        baseUrl = serverUrl
        token = sessionToken
        stopped = false
        open()
    }

    fun stop() {
        stopped = true
        reconnectJob?.cancel()
        reconnectJob = null
        stopPing()
        val current = socket
        socket = null
        runCatching { current?.close(1000, "client close") }
        _status.value = ConnectionStatus.Idle
        attempts = 0
    }

    fun isOpen(): Boolean = _status.value == ConnectionStatus.Open

    private fun open() {
        val base = baseUrl ?: return
        val currentToken = token ?: return
        _status.value = ConnectionStatus.Connecting
        val url = try {
            deriveWebSocketUrl(base, currentToken)
        } catch (error: Exception) {
            _status.value = ConnectionStatus.Error
            return
        }
        val request = Request.Builder().url(url).build()
        socket = client.newWebSocket(request, listener)
    }

    private fun scheduleReconnect() {
        if (stopped) return
        if (reconnectJob?.isActive == true) return
        val delayMs = nextReconnectDelayMillis(attempts)
        attempts += 1
        reconnectJob = scope.launch {
            delay(delayMs)
            if (!stopped) open()
        }
    }

    private fun startPing() {
        stopPing()
        pingJob = scope.launch {
            while (isActive) {
                delay(25_000)
                val current = socket ?: break
                runCatching { current.send("""{"type":"ping"}""") }
            }
        }
    }

    private fun stopPing() {
        pingJob?.cancel()
        pingJob = null
    }

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            if (webSocket !== socket) return
            attempts = 0
            _status.value = ConnectionStatus.Open
            startPing()
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (webSocket !== socket) return
            val root = runCatching { PpipacJson.parseToJsonElement(text).jsonObject }.getOrNull()
                ?: return
            val type = runCatching { root["type"]?.jsonPrimitive?.content }.getOrNull() ?: return
            if (type == "pong") return
            _frames.tryEmit(RealtimeFrame(type, root["data"]))
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (webSocket !== socket) return
            socket = null
            stopPing()
            if (stopped) {
                _status.value = ConnectionStatus.Idle
            } else {
                _status.value = ConnectionStatus.Closed
                scheduleReconnect()
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (webSocket !== socket) return
            socket = null
            stopPing()
            _status.value = ConnectionStatus.Error
            scheduleReconnect()
        }
    }
}
