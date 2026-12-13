package dev.ppipac.spike.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ppipac.spike.data.Api
import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.DemoData
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.Realtime
import dev.ppipac.spike.data.VaultCrypto
import dev.ppipac.spike.data.VaultException
import dev.ppipac.spike.data.parseInstant
import dev.ppipac.spike.data.previewOf
import dev.ppipac.spike.data.toChat
import dev.ppipac.spike.data.toMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

sealed interface Route {
    data object Connect : Route
    data object Inbox : Route
    data class Chat(val id: String, val title: String, val muted: Boolean) : Route
}

data class UiState(
    val route: Route = Route.Connect,
    val server: String = Api.DEFAULT_SERVER,
    val busy: Boolean = false,
    val notice: String? = null,
    val failure: String? = null,
    val connection: Realtime.State = Realtime.State.Idle,
    val chats: List<Chat> = emptyList(),
    val loadingChats: Boolean = false,
    val messages: List<Message> = emptyList(),
    val loadingMessages: Boolean = false,
    val loadingOlder: Boolean = false,
    val hasOlder: Boolean = false,
    val cursor: String? = null,
    val draft: String = "",
    val typing: Boolean = false,
    val vaultMs: Long? = null,
    /** Fixture mode: no server, no network, used to check the keyboard on a device. */
    val demo: Boolean = false,
)

/**
 * A deliberately small state holder: one screen at a time, no local database,
 * no cache, no offline story. Everything the spike needs to prove lives in the
 * screens; anything that needs a testable layer would need the real port.
 */
class SpikeViewModel : ViewModel() {

    private val api = Api()
    private val realtime = Realtime(api)
    private var pending = 0

    var state by mutableStateOf(UiState())
        private set

    init {
        realtime.onState = { connection ->
            state = state.copy(connection = connection)
            if (connection == Realtime.State.Open) refreshOpenChat()
        }
        realtime.onEvent = ::handleEvent
    }

    /* ------------------------------------------------------------- connect */

    fun connect(url: String, username: String, password: String) {
        if (state.busy) return
        state = state.copy(busy = true, failure = null, notice = null)
        viewModelScope.launch {
            try {
                api.configure(url)
                state = state.copy(server = api.baseUrl)
                api.health()

                val now = System.currentTimeMillis()
                val session = api.login(username.trim(), password)
                if (session.vault.encrypted) {
                    // Argon2id is deliberately slow; never on the main thread.
                    val dek = withContext(Dispatchers.Default) {
                        VaultCrypto.unlock(session.vault, password, username.trim())
                    }
                    api.unlock(dek)
                    state = state.copy(vaultMs = System.currentTimeMillis() - now)
                }

                val chats = api.inbox()
                state = state.copy(
                    busy = false,
                    chats = chats.map { it.first },
                    loadingChats = false,
                    route = Route.Inbox,
                    notice = null,
                )
                realtime.start(viewModelScope)
            } catch (error: ApiException) {
                state = state.copy(busy = false, failure = describe(error))
            } catch (error: VaultException) {
                state = state.copy(
                    busy = false,
                    failure = when (error.code) {
                        "wrong_secret" -> "The password did not open the vault."
                        else -> error.message
                    },
                )
            } catch (error: Exception) {
                state = state.copy(busy = false, failure = error.message ?: "The sign-in failed.")
            }
        }
    }

    private fun describe(error: Throwable): String = when (error) {
        is ApiException -> when {
            error.status == 0 -> error.message
            error.isUnauthorized -> "That username and password were refused."
            error.status == 423 -> "The vault is locked on the server."
            error.status == 502 -> "The bridge behind this server is not reachable."
            else -> error.message
        }
        else -> error.message ?: "The request failed."
    }

    /* ---------------------------------------------------------------- inbox */

    fun refreshInbox() {
        if (state.loadingChats) return
        state = state.copy(loadingChats = true)
        viewModelScope.launch {
            try {
                val chats = api.inbox().map { it.first }
                state = state.copy(chats = chats, loadingChats = false, failure = null)
            } catch (error: Exception) {
                state = state.copy(loadingChats = false, failure = describe(error))
            }
        }
    }

    fun lookAround() {
        state = UiState(
            route = Route.Inbox,
            server = state.server,
            chats = DemoData.chats(),
            demo = true,
            notice = "Fixture data · no server",
        )
    }

    fun openChat(chat: Chat) {
        if (state.demo) {
            val messages = DemoData.messages(chat.id)
            state = state.copy(
                route = Route.Chat(chat.id, chat.title, chat.muted),
                messages = messages,
                loadingMessages = false,
                chats = state.chats.map { if (it.id == chat.id) it.copy(unreadCount = 0) else it },
                draft = "",
            )
            return
        }
        state = state.copy(
            route = Route.Chat(chat.id, chat.title, chat.muted),
            messages = emptyList(),
            loadingMessages = true,
            cursor = null,
            hasOlder = false,
            draft = "",
        )
        viewModelScope.launch {
            try {
                val page = api.messages(chat.id, limit = 40)
                state = state.copy(
                    messages = page.messages,
                    loadingMessages = false,
                    hasOlder = page.hasMore,
                    cursor = page.nextCursor,
                )
                api.markRead(chat.id)
                state = state.copy(
                    chats = state.chats.map { if (it.id == chat.id) it.copy(unreadCount = 0) else it },
                )
            } catch (error: Exception) {
                state = state.copy(loadingMessages = false, failure = describe(error))
            }
        }
    }

    fun back() {
        state = state.copy(route = Route.Inbox, messages = emptyList())
    }

    /** Older page, for the lazy list's top edge. */
    fun loadOlder() {
        val route = state.route as? Route.Chat ?: return
        val cursor = state.cursor ?: return
        if (state.loadingOlder || !state.hasOlder) return
        state = state.copy(loadingOlder = true)
        viewModelScope.launch {
            try {
                val page = api.messages(route.id, before = cursor, limit = 40)
                val known = state.messages.mapTo(HashSet()) { it.id }
                val older = page.messages.filter { it.id !in known }
                state = state.copy(
                    messages = older + state.messages,
                    loadingOlder = false,
                    hasOlder = page.hasMore,
                    cursor = page.nextCursor,
                )
            } catch (_: Exception) {
                state = state.copy(loadingOlder = false, hasOlder = false)
            }
        }
    }

    fun updateDraft(text: String) {
        state = state.copy(draft = text)
    }

    /* ----------------------------------------------------------------- chat */

    fun send() {
        val route = state.route as? Route.Chat ?: return
        val text = state.draft.trim()
        if (text.isEmpty()) return
        if (state.demo) {
            val message = Message(
                id = "demo-sent-${pending++}",
                chatId = route.id,
                senderId = "me",
                senderName = null,
                direction = "outgoing",
                kind = "text",
                text = text,
                timestamp = java.time.Instant.now().toString(),
                status = "sent",
                deleted = false,
            )
            state = state.copy(draft = "", messages = state.messages + message)
            patchChatPreview(route.id, message)
            return
        }
        val localId = "local-${pending++}"
        val optimistic = Message(
            id = localId,
            chatId = route.id,
            senderId = "me",
            senderName = null,
            direction = "outgoing",
            kind = "text",
            text = text,
            timestamp = java.time.Instant.now().toString(),
            status = "pending",
            deleted = false,
            pending = true,
        )
        state = state.copy(draft = "", messages = state.messages + optimistic)
        viewModelScope.launch {
            try {
                val stored = api.send(route.id, text)
                state = state.copy(
                    messages = state.messages.map { if (it.id == localId) stored else it },
                )
                patchChatPreview(route.id, stored)
            } catch (error: Exception) {
                state = state.copy(
                    messages = state.messages.map {
                        if (it.id == localId) it.copy(pending = false, failed = true) else it
                    },
                    failure = describe(error),
                )
            }
        }
    }

    fun retryFailed() {
        val route = state.route as? Route.Chat ?: return
        val failed = state.messages.filter { it.failed }
        if (failed.isEmpty()) return
        state = state.copy(messages = state.messages - failed.toSet())
        failed.forEach { message ->
            message.text?.let { text ->
                state = state.copy(draft = text)
                send()
            }
        }
    }

    private fun refreshOpenChat() {
        val route = state.route as? Route.Chat ?: return
        if (state.loadingMessages) return
        viewModelScope.launch {
            try {
                val page = api.messages(route.id, limit = 40)
                state = state.copy(
                    messages = page.messages + state.messages.filter { it.pending || it.failed },
                    hasOlder = page.hasMore,
                    cursor = page.nextCursor,
                )
            } catch (_: Exception) {
                // The socket will deliver what it can; REST stays the fallback.
            }
        }
    }

    private fun handleEvent(type: String, data: JSONObject?) {
        when (type) {
            "ready" -> state = state.copy(connection = Realtime.State.Open)

            "message.new", "message.updated" -> {
                val message = data?.optJSONObject("message")?.let {
                    try {
                        it.toMessage()
                    } catch (_: Exception) {
                        null
                    }
                } ?: return
                ingest(message)
            }

            "receipt" -> {
                val event = data ?: return
                val chatId = event.optString("chat_id")
                val status = event.optString("status")
                val ids = event.optJSONArray("message_ids") ?: return
                val set = buildSet { for (i in 0 until ids.length()) add(ids.optString(i)) }
                state = state.copy(
                    messages = state.messages.map {
                        if (it.chatId == chatId && it.id in set) it.copy(status = status) else it
                    },
                )
            }

            "typing" -> {
                val event = data ?: return
                val route = state.route as? Route.Chat ?: return
                if (event.optString("chat_id") != route.id) return
                val typing = event.optBoolean("is_typing", false)
                state = state.copy(typing = typing)
            }

            "chat.updated" -> {
                val chat = data?.optJSONObject("chat") ?: return
                val updated = try {
                    chat.toChat()
                } catch (_: Exception) {
                    return
                }
                state = state.copy(
                    chats = state.chats.map { if (it.id == updated.id) updated.copy(preview = it.preview) else it },
                )
            }

            "chat.deleted" -> {
                val id = data?.optString("chat_id") ?: return
                state = state.copy(chats = state.chats.filterNot { it.id == id })
                if ((state.route as? Route.Chat)?.id == id) back()
            }

            "vault.locked" -> {
                api.clearSession()
                realtime.stop()
                state = UiState(server = state.server, failure = "The vault was locked. Sign in again.")
            }
        }
    }

    private fun ingest(message: Message) {
        val known = state.messages.any { it.id == message.id }
        if (!known) {
            if ((state.route as? Route.Chat)?.id == message.chatId) {
                state = state.copy(messages = state.messages + message)
            }
        } else {
            state = state.copy(
                messages = state.messages.map {
                    if (it.id == message.id) message.copy(pending = it.pending) else it
                },
            )
        }
        patchChatPreview(message.chatId, message)
    }

    private fun patchChatPreview(chatId: String, message: Message) {
        val chats = state.chats.map { chat ->
            if (chat.id != chatId) chat
            else chat.copy(
                preview = previewOf(message),
                lastMessageAt = message.timestamp,
                lastMessageId = message.id,
                lastDirection = message.direction,
                unreadCount = if ((state.route as? Route.Chat)?.id == chatId) 0
                else if (message.direction == "incoming" && !message.pending) chat.unreadCount + 1
                else chat.unreadCount,
            )
        }
        state = state.copy(
            chats = chats.sortedByDescending {
                parseInstant(it.lastMessageAt)?.toEpochMilli() ?: 0L
            },
        )
    }

    override fun onCleared() {
        realtime.stop()
        super.onCleared()
    }
}
