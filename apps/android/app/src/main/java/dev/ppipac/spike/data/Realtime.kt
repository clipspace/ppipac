//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.spike.data

import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * One WebSocket, mirroring `packages/client-core/src/realtime.ts`:
 *
 * - `wss://<host>/api/v1/ws?token=…`
 * - frames are `{"type": "...", "data": {…}}`
 * - the client sends `{"type":"ping"}` every 25 s; `pong` frames are dropped
 * - reconnect with jittered exponential backoff, 500 ms … 30 s
 *
 * The socket is a hint channel: REST pages stay the source of truth, and a
 * reconnect re-reads the open chat. That is enough to answer "can Compose do
 * realtime at all" without re-implementing the full delta-sync layer.
 */
class Realtime(private val api: Api) {

    sealed interface State {
        data object Idle : State
        data object Connecting : State
        data object Open : State
        data object Closed : State
    }

    var onEvent: (String, JSONObject?) -> Unit = { _, _ -> }
    var onState: (State) -> Unit = {}

    private var socket: WebSocket? = null
    private var scope: CoroutineScope? = null
    private var heartbeat: Job? = null
    private var reconnect: Job? = null
    private var attempts = 0
    private val stopped = AtomicBoolean(true)

    fun start(scope: CoroutineScope) {
        this.scope = scope
        stopped.set(false)
        open()
    }

    fun stop() {
        stopped.set(true)
        reconnect?.cancel()
        reconnect = null
        heartbeat?.cancel()
        heartbeat = null
        val current = socket
        socket = null
        current?.close(1000, "client close")
        onState(State.Idle)
    }

    private fun open() {
        if (stopped.get()) return
        onState(State.Connecting)
        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                attempts = 0
                onState(State.Open)
                heartbeat?.cancel()
                heartbeat = scope?.launch {
                    while (isActive) {
                        delay(HEARTBEAT_MS)
                        webSocket.send("""{"type":"ping"}""")
                    }
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val frame = try {
                    JSONObject(text)
                } catch (_: Exception) {
                    return
                }
                val type = frame.optString("type")
                if (type.isEmpty() || type == "pong") return
                onEvent(type, frame.optJSONObject("data"))
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (socket === webSocket) {
                    socket = null
                    scheduleReconnect()
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (socket === webSocket) {
                    socket = null
                    scheduleReconnect()
                }
            }
        }

        socket = try {
            api.openSocket(listener)
        } catch (_: Exception) {
            onState(State.Closed)
            scheduleReconnect()
            null
        }
    }

    private fun scheduleReconnect() {
        heartbeat?.cancel()
        heartbeat = null
        onState(State.Closed)
        if (stopped.get()) return
        if (reconnect?.isActive == true) return
        val exponential = RECONNECT_MIN_MS * 2.0.pow(min(attempts, 10))
        val jittered = exponential * (0.8 + Random.nextDouble() * 0.4)
        attempts += 1
        val wait = jittered.toLong().coerceIn(RECONNECT_MIN_MS, RECONNECT_MAX_MS)
        reconnect = scope?.launch {
            delay(wait)
            if (!stopped.get()) open()
        }
    }

    private companion object {
        const val HEARTBEAT_MS = 25_000L
        const val RECONNECT_MIN_MS = 500L
        const val RECONNECT_MAX_MS = 30_000L
    }
}
