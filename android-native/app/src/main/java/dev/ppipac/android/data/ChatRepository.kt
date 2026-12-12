//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data

import dev.ppipac.android.data.api.ApiException
import dev.ppipac.android.data.api.Chat
import dev.ppipac.android.data.api.Message
import dev.ppipac.android.data.api.PpipacApi
import dev.ppipac.android.data.api.PpipacJson
import dev.ppipac.android.data.api.describeApiError
import dev.ppipac.android.data.realtime.ConnectionStatus
import dev.ppipac.android.data.realtime.RealtimeClient
import dev.ppipac.android.data.realtime.RealtimeFrame
import dev.ppipac.android.util.messageSnippet
import dev.ppipac.android.util.myReaction
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

data class ChatsState(
    val chats: List<Chat> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
)

data class ChatUiState(
    /** Newest first, exactly like `GET /chats/{id}/messages`. */
    val messages: List<Message> = emptyList(),
    val loading: Boolean = false,
    val loadingOlder: Boolean = false,
    val hasMore: Boolean = false,
    val error: String? = null,
    val typing: Boolean = false,
)

sealed interface RepoEvent {
    data object VaultLocked : RepoEvent
    data class Notice(val message: String) : RepoEvent
}

@Serializable
private data class MessageEventData(val message: Message)

@Serializable
private data class ChatEventData(val chat: Chat)

@Serializable
private data class MessageDeletedData(
    @SerialName("message_id") val messageId: String = "",
    @SerialName("chat_id") val chatId: String = "",
)

@Serializable
private data class ChatDeletedData(@SerialName("chat_id") val chatId: String = "")

@Serializable
private data class ReceiptData(
    @SerialName("chat_id") val chatId: String = "",
    @SerialName("message_ids") val messageIds: List<String> = emptyList(),
    val status: String = "sent",
)

@Serializable
private data class TypingData(
    @SerialName("chat_id") val chatId: String = "",
    @SerialName("is_typing") val isTyping: Boolean = false,
)

@Serializable
private data class ErrorData(val message: String = "")

/**
 * In-memory store for the inbox and open conversations, fed by REST for the
 * first page and by WebSocket hints afterwards. No database: the offline cache
 * is one of the pieces this slice deliberately leaves out (see README).
 */
class ChatRepository(
    private val api: PpipacApi,
    private val realtime: RealtimeClient,
    private val scope: CoroutineScope,
) {
    private val _chats = MutableStateFlow(ChatsState())
    val chats: StateFlow<ChatsState> = _chats.asStateFlow()

    private val _events = MutableSharedFlow<RepoEvent>(extraBufferCapacity = 8)
    val events: SharedFlow<RepoEvent> = _events.asSharedFlow()

    val connection: StateFlow<ConnectionStatus> = realtime.status

    private val chatStates = ConcurrentHashMap<String, MutableStateFlow<ChatUiState>>()
    private val typingJobs = ConcurrentHashMap<String, Job>()

    private var startKey: String? = null
    private var eventJob: Job? = null
    private var syncHintJob: Job? = null
    private var chatsLoading = false
    private var userId: String = ""

    @Volatile
    private var activeChatId: String? = null

    private val chatOrder = compareByDescending<Chat> { it.pinned }
        .thenBy { it.lastMessageAt == null }
        .thenByDescending { it.lastMessageAt ?: "" }
        .thenBy { it.id }

    fun start(serverUrl: String, token: String, currentUserId: String) {
        val key = "$serverUrl|$token|$currentUserId"
        if (key == startKey) return
        stop()
        startKey = key
        userId = currentUserId
        realtime.start(serverUrl, token)
        eventJob = scope.launch {
            realtime.frames.collect { frame -> handleFrame(frame) }
        }
        loadChats()
    }

    fun stop() {
        startKey = null
        eventJob?.cancel()
        eventJob = null
        syncHintJob?.cancel()
        syncHintJob = null
        typingJobs.values.forEach { it.cancel() }
        typingJobs.clear()
        realtime.stop()
        activeChatId = null
    }

    fun clearData() {
        _chats.value = ChatsState()
        chatStates.clear()
        typingJobs.values.forEach { it.cancel() }
        typingJobs.clear()
    }

    fun stateFor(chatId: String): StateFlow<ChatUiState> =
        chatStates.getOrPut(chatId) { MutableStateFlow(ChatUiState()) }.asStateFlow()

    fun loadChats() {
        if (chatsLoading) return
        chatsLoading = true
        _chats.update { it.copy(loading = true, error = null) }
        scope.launch {
            try {
                val response = api.chats()
                _chats.value = ChatsState(
                    chats = response.chats.sortedWith(chatOrder),
                    loading = false,
                )
            } catch (error: Throwable) {
                _chats.update {
                    it.copy(loading = false, error = describeApiError(error))
                }
            } finally {
                chatsLoading = false
            }
        }
    }

    fun openChat(chatId: String) {
        activeChatId = chatId
        markRead(chatId)
        val state = chatStates.getOrPut(chatId) { MutableStateFlow(ChatUiState()) }
        if (state.value.messages.isEmpty() && !state.value.loading) {
            loadFirstPage(chatId)
        } else {
            reloadOpenChatIfStale(chatId)
        }
    }

    fun closeChat(chatId: String) {
        if (activeChatId == chatId) activeChatId = null
    }

    fun loadOlder(chatId: String) {
        val state = chatStates[chatId] ?: return
        val current = state.value
        if (current.loading || current.loadingOlder || !current.hasMore) return
        val before = current.messages.lastOrNull()?.id ?: return
        state.update { it.copy(loadingOlder = true, error = null) }
        scope.launch {
            try {
                val page = api.messages(chatId = chatId, before = before, limit = PAGE_SIZE)
                state.update { existing ->
                    val known = existing.messages.mapTo(HashSet()) { it.id }
                    val older = page.messages.filter { it.id !in known }
                    existing.copy(
                        messages = existing.messages + older,
                        loadingOlder = false,
                        hasMore = page.hasMore,
                    )
                }
            } catch (error: Throwable) {
                state.update {
                    it.copy(loadingOlder = false, error = describeApiError(error))
                }
            }
        }
    }

    suspend fun sendMessage(chatId: String, text: String) {
        val message = api.sendMessage(chatId, text)
        insertMessage(chatId, message)
        touchChat(message, incrementUnread = false)
    }

    suspend fun toggleReaction(chatId: String, messageId: String, emoji: String) {
        val state = chatStates[chatId]
        val message = state?.value?.messages?.firstOrNull { it.id == messageId }
        val mine = message?.let { myReaction(it, userId) }
        val updated = if (mine == emoji) {
            api.unreact(messageId, emoji)
        } else {
            api.react(messageId, emoji)
        }
        replaceMessage(chatId, updated)
    }

    suspend fun sendTyping(chatId: String, isTyping: Boolean) {
        api.sendTyping(chatId, isTyping)
    }

    fun markRead(chatId: String) {
        _chats.update { state ->
            state.copy(
                chats = state.chats.map {
                    if (it.id == chatId && it.unreadCount > 0) it.copy(unreadCount = 0) else it
                },
            )
        }
        scope.launch {
            runCatching { api.markRead(chatId) }
        }
    }

    /* ------------------------------------------------------------ internals */

    private fun loadFirstPage(chatId: String) {
        val state = chatStates.getOrPut(chatId) { MutableStateFlow(ChatUiState()) }
        state.update { it.copy(loading = true, error = null) }
        scope.launch {
            try {
                val page = api.messages(chatId = chatId, limit = PAGE_SIZE)
                state.update {
                    it.copy(
                        messages = page.messages,
                        loading = false,
                        hasMore = page.hasMore,
                    )
                }
            } catch (error: Throwable) {
                state.update {
                    it.copy(loading = false, error = describeApiError(error))
                }
            }
        }
    }

    /** Reconnect has no replay guarantee; refresh a visible chat if it was open. */
    private fun reloadOpenChatIfStale(chatId: String) {
        val state = chatStates[chatId] ?: return
        if (state.value.loading) return
        val newest = state.value.messages.firstOrNull()?.timestamp
        if (newest == null) return
        scope.launch {
            runCatching {
                val page = api.messages(chatId = chatId, limit = PAGE_SIZE)
                state.update { existing ->
                    val known = existing.messages.mapTo(HashSet()) { it.id }
                    val fresh = page.messages.filter { it.id !in known }
                    existing.copy(messages = (fresh + existing.messages))
                }
            }
        }
    }

    private fun handleFrame(frame: RealtimeFrame) {
        val data = frame.data ?: return
        when (frame.type) {
            "ready" -> loadChats()
            "sync" -> {
                if (syncHintJob?.isActive == true) return
                syncHintJob = scope.launch {
                    delay(1_200)
                    loadChats()
                }
            }
            "message.new" -> decode(data, MessageEventData.serializer())?.let { event ->
                insertMessage(event.message.chatId, event.message)
                touchChat(event.message, incrementUnread = true)
                if (event.message.chatId == activeChatId) markRead(event.message.chatId)
            }
            "message.updated" -> decode(data, MessageEventData.serializer())?.let { event ->
                replaceMessage(event.message.chatId, event.message)
                touchChat(event.message, incrementUnread = false)
            }
            "message.deleted" -> decode(data, MessageDeletedData.serializer())?.let { event ->
                val state = chatStates[event.chatId]
                state?.update { existing ->
                    existing.copy(
                        messages = existing.messages.map { message ->
                            if (message.id == event.messageId) {
                                message.copy(deleted = true, text = null, media = null)
                            } else {
                                message
                            }
                        },
                    )
                }
                _chats.update { chats ->
                    chats.copy(
                        chats = chats.chats.map { chat ->
                            if (chat.id == event.chatId) {
                                chat.copy(lastMessagePreview = "Message deleted")
                            } else {
                                chat
                            }
                        },
                    )
                }
            }
            "chat.updated" -> decode(data, ChatEventData.serializer())?.let { event ->
                upsertChat(event.chat)
            }
            "chat.deleted" -> decode(data, ChatDeletedData.serializer())?.let { event ->
                if (event.chatId.isNotBlank()) {
                    _chats.update { state ->
                        state.copy(chats = state.chats.filterNot { it.id == event.chatId })
                    }
                    chatStates.remove(event.chatId)
                }
            }
            "receipt" -> decode(data, ReceiptData.serializer())?.let { event ->
                applyReceipt(event.chatId, event.messageIds, event.status)
            }
            "typing" -> decode(data, TypingData.serializer())?.let { event ->
                setTyping(event.chatId, event.isTyping)
            }
            "vault.locked" -> _events.tryEmit(RepoEvent.VaultLocked)
            "error" -> decode(data, ErrorData.serializer())?.let { event ->
                if (event.message.isNotBlank()) _events.tryEmit(RepoEvent.Notice(event.message))
            }
        }
    }

    private fun <T> decode(element: JsonElement, serializer: kotlinx.serialization.DeserializationStrategy<T>): T? =
        runCatching { PpipacJson.decodeFromJsonElement(serializer, element) }.getOrNull()

    private fun insertMessage(chatId: String, message: Message) {
        val state = chatStates[chatId] ?: return
        state.update { existing ->
            if (existing.messages.any { it.id == message.id }) {
                existing
            } else {
                existing.copy(messages = listOf(message) + existing.messages)
            }
        }
    }

    private fun replaceMessage(chatId: String, message: Message) {
        val state = chatStates[chatId] ?: return
        state.update { existing ->
            val index = existing.messages.indexOfFirst { it.id == message.id }
            if (index < 0) {
                existing.copy(messages = listOf(message) + existing.messages)
            } else {
                existing.copy(
                    messages = existing.messages.toMutableList().also { it[index] = message },
                )
            }
        }
    }

    private fun applyReceipt(chatId: String, messageIds: List<String>, status: String) {
        val state = chatStates[chatId] ?: return
        val wanted = messageIds.toHashSet()
        state.update { existing ->
            existing.copy(
                messages = existing.messages.map { message ->
                    if (message.id in wanted && statusRank(status) > statusRank(message.status)) {
                        message.copy(status = status)
                    } else {
                        message
                    }
                },
            )
        }
    }

    private fun setTyping(chatId: String, isTyping: Boolean) {
        val state = chatStates[chatId] ?: return
        typingJobs[chatId]?.cancel()
        state.update { it.copy(typing = isTyping) }
        if (!isTyping) return
        typingJobs[chatId] = scope.launch {
            delay(5_000)
            state.update { it.copy(typing = false) }
        }
    }

    private fun upsertChat(chat: Chat) {
        _chats.update { state ->
            val without = state.chats.filterNot { it.id == chat.id }
            state.copy(chats = (without + chat).sortedWith(chatOrder))
        }
    }

    private fun touchChat(message: Message, incrementUnread: Boolean) {
        _chats.update { state ->
            val chat = state.chats.firstOrNull { it.id == message.chatId } ?: return@update state
            val showUnread = incrementUnread &&
                !message.isOutgoing &&
                message.chatId != activeChatId
            state.copy(
                chats = (state.chats - chat + chat.copy(
                    lastMessageAt = message.timestamp,
                    lastMessagePreview = messageSnippet(message),
                    unreadCount = chat.unreadCount + if (showUnread) 1 else 0,
                )).sortedWith(chatOrder),
            )
        }
    }

    private fun statusRank(status: String): Int = when (status) {
        "failed" -> -1
        "pending" -> 0
        "sent" -> 1
        "delivered" -> 2
        "read" -> 3
        else -> 1
    }

    companion object {
        const val PAGE_SIZE = 50
    }
}
