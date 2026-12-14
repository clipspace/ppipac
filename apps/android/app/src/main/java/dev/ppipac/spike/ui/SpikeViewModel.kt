package dev.ppipac.spike.ui

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.ppipac.spike.data.Api
import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.CacheFile
import dev.ppipac.spike.data.CacheStore
import dev.ppipac.spike.data.CachedWorkspace
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.ConnectivityChange
import dev.ppipac.spike.data.ConnectivitySnapshot
import dev.ppipac.spike.data.DemoData
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.OfflineAction
import dev.ppipac.spike.data.Realtime
import dev.ppipac.spike.data.VaultCrypto
import dev.ppipac.spike.data.VaultException
import dev.ppipac.spike.data.applyOutcome
import dev.ppipac.spike.data.isNetworkFailure
import dev.ppipac.spike.data.offlineCopy
import dev.ppipac.spike.data.parseInstant
import dev.ppipac.spike.data.previewOf
import dev.ppipac.spike.data.seedLastContact
import dev.ppipac.spike.data.toChat
import dev.ppipac.spike.data.toMessage
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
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
    /** Derived from request outcomes, never from a NetInfo module. */
    val connectivity: ConnectivitySnapshot = ConnectivitySnapshot(),
    val checkingConnection: Boolean = false,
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
) {
    val offline: Boolean get() = connectivity.state == dev.ppipac.spike.data.ConnectivityState.Offline
}

/**
 * One screen at a time, a small in-memory model, and a durable snapshot of what
 * the device has seen. The snapshot follows the RN client's query-cache rules:
 * versioned, written behind a one second debounce, dropped after 24 hours, and
 * stripped of message bodies when the vault locks.
 */
class SpikeViewModel(application: Application) : AndroidViewModel(application) {

    private val api = Api()
    private val realtime = Realtime(api)
    private val cacheStore: CacheStore =
        CacheFile(File(application.filesDir, "ppipac-query-cache.txt"))
    private var cache: CachedWorkspace? = null
    private var saveJob: Job? = null
    private var pending = 0

    var state by mutableStateOf(UiState())
        private set

    init {
        api.onOutcome = ::noteOutcome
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

                /*
                 * Hydrate before the network answers, so the last conversation
                 * list paints immediately and revalidates behind it. The port
                 * keeps no session on disk, so this happens after sign-in
                 * rather than at process start.
                 */
                val cached = withContext(Dispatchers.IO) {
                    MessageCache.load(cacheStore, System.currentTimeMillis())
                }
                if (cached != null) {
                    cache = cached
                    state = state.copy(
                        busy = false,
                        chats = cached.chats,
                        loadingChats = false,
                        route = Route.Inbox,
                        connectivity = seedLastContact(state.connectivity, cached.savedAt),
                    )
                }

                val chats = try {
                    api.inbox().map { it.first }
                } catch (error: ApiException) {
                    if (cached == null) throw error
                    // Cached rows stay on screen; the banner says why they are stale.
                    state = state.copy(
                        busy = false,
                        loadingChats = false,
                        failure = if (isNetworkFailure(error)) null else describe(error),
                    )
                    realtime.start(viewModelScope)
                    return@launch
                }

                state = state.copy(
                    busy = false,
                    chats = chats,
                    loadingChats = false,
                    route = Route.Inbox,
                    notice = null,
                )
                rememberWorkspace()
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

    /**
     * A request that reached the server proves contact; a transport failure may
     * flip the app offline. A 4xx/5xx leaves the snapshot alone.
     */
    private fun noteOutcome(error: Throwable?) {
        val at = System.currentTimeMillis()
        val change = if (error == null) ConnectivityChange.Contact(at)
        else ConnectivityChange.Failure(at, error)
        val next = applyOutcome(state.connectivity, change)
        if (next != state.connectivity) state = state.copy(connectivity = next)
    }

    /** The banner's Retry: ask the server directly, like `probeConnectivity`. */
    fun retryConnection() {
        if (state.checkingConnection) return
        state = state.copy(checkingConnection = true)
        viewModelScope.launch {
            try {
                api.health()
            } catch (error: ApiException) {
                if (isNetworkFailure(error)) {
                    state = state.copy(checkingConnection = false)
                    return@launch
                }
                // The server answered with an error: the route works.
                noteOutcome(null)
            } catch (_: Exception) {
                // Nothing learned; keep the last known state.
            }
            state = state.copy(checkingConnection = false)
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
                rememberWorkspace()
            } catch (error: Exception) {
                /*
                 * Offline, an empty list is a statement about the cache, not
                 * the account; the banner and the offline empty state say so.
                 */
                state = state.copy(
                    loadingChats = false,
                    failure = if (isNetworkFailure(error)) null else describe(error),
                )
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
        // What this device already saw, painted before the request answers.
        val stored = cache?.messages?.get(chat.id).orEmpty()
        state = state.copy(
            route = Route.Chat(chat.id, chat.title, chat.muted),
            messages = stored,
            loadingMessages = stored.isEmpty(),
            cursor = null,
            hasOlder = false,
            draft = "",
            failure = null,
        )
        viewModelScope.launch {
            try {
                val page = api.messages(chat.id, limit = 40)
                if ((state.route as? Route.Chat)?.id != chat.id) return@launch
                state = state.copy(
                    messages = mergeNewestPage(state.messages, page.messages),
                    loadingMessages = false,
                    hasOlder = page.hasMore,
                    cursor = page.nextCursor,
                )
                rememberWorkspace()
            } catch (error: Exception) {
                if ((state.route as? Route.Chat)?.id != chat.id) return@launch
                state = state.copy(
                    loadingMessages = false,
                    // With rows on screen the banner is reason enough; RN only
                    // shows the empty state's error when it has nothing to draw.
                    failure = when {
                        state.messages.isNotEmpty() -> null
                        isNetworkFailure(error) -> "Messages could not load."
                        else -> describe(error)
                    },
                )
            }
            // Marking read is a quiet background nicety; offline the copy is empty.
            try {
                api.markRead(chat.id)
                state = state.copy(
                    chats = state.chats.map { if (it.id == chat.id) it.copy(unreadCount = 0) else it },
                )
                rememberWorkspace()
            } catch (_: Exception) {
                // The banner already explains why the unread badge is not clearing.
            }
        }
    }

    fun back() {
        state = state.copy(route = Route.Inbox, messages = emptyList(), failure = null)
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
                rememberWorkspace()
            } catch (error: Exception) {
                state = state.copy(
                    loadingOlder = false,
                    hasOlder = false,
                    failure = if (isNetworkFailure(error)) null else describe(error),
                )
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
                    failure = null,
                )
                patchChatPreview(route.id, stored)
                rememberWorkspace()
            } catch (error: Exception) {
                state = state.copy(
                    messages = state.messages.map {
                        if (it.id == localId) it.copy(pending = false, failed = true) else it
                    },
                    failure = if (isNetworkFailure(error)) {
                        offlineCopy(OfflineAction.SendMessage)
                    } else {
                        describe(error)
                    },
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
                val optimistic = state.messages.filter { it.pending || it.failed }
                val history = state.messages.filterNot { it.pending || it.failed }
                state = state.copy(
                    messages = mergeNewestPage(history, page.messages) + optimistic,
                    hasOlder = page.hasMore,
                    cursor = page.nextCursor,
                )
                rememberWorkspace()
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
                rememberWorkspace()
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
                rememberWorkspace()
            }

            "chat.deleted" -> {
                val id = data?.optString("chat_id") ?: return
                state = state.copy(chats = state.chats.filterNot { it.id == id })
                cache = cache?.let { it.copy(messages = it.messages - id) }
                if ((state.route as? Route.Chat)?.id == id) back()
                rememberWorkspace()
            }

            "vault.locked" -> {
                api.clearSession()
                realtime.stop()
                // Plaintext bodies and media refs do not outlive the vault.
                cache = cache?.copy(messages = emptyMap())
                scheduleSave(0L)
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
        rememberWorkspace()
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

    /**
     * Merge a fresh head page into the pages the device already has, oldest
     * first like the list. The server's row wins for the same id; optimistic
     * rows are handled by the caller.
     */
    private fun mergeNewestPage(existing: List<Message>, page: List<Message>): List<Message> {
        if (page.isEmpty()) return existing
        val pageIds = page.mapTo(HashSet()) { it.id }
        return (existing.filterNot { it.id in pageIds } + page)
            .sortedBy { parseInstant(it.timestamp)?.toEpochMilli() ?: 0L }
    }

    /**
     * Snapshot what the device has seen. Written behind the same one second
     * debounce as `scheduleQueryCacheSave()` so a burst of events is one write.
     */
    private fun rememberWorkspace() {
        val openChat = state.route as? Route.Chat
        val messages = LinkedHashMap(cache?.messages ?: emptyMap())
        if (openChat != null) messages[openChat.id] = state.messages
        cache = CachedWorkspace(
            savedAt = System.currentTimeMillis(),
            chats = state.chats,
            messages = messages,
        )
        scheduleSave()
    }

    private fun scheduleSave(delayMs: Long = 1_000L) {
        saveJob?.cancel()
        val snapshot = cache ?: return
        saveJob = viewModelScope.launch {
            if (delayMs > 0L) delay(delayMs)
            withContext(Dispatchers.IO) { MessageCache.save(cacheStore, snapshot) }
        }
    }

    override fun onCleared() {
        saveJob?.cancel()
        realtime.stop()
        super.onCleared()
    }
}
