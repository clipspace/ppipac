package dev.orbit.showcase.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import dev.orbit.showcase.data.ApiError
import dev.orbit.showcase.data.BubbleDensity
import dev.orbit.showcase.data.Call
import dev.orbit.showcase.data.CallLog
import dev.orbit.showcase.data.Capabilities
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.MessageKind
import dev.orbit.showcase.data.MessageStatus
import dev.orbit.showcase.data.MockFixtures
import dev.orbit.showcase.data.OrbitApi
import dev.orbit.showcase.data.OrbitApiException
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Poll
import dev.orbit.showcase.data.PollOption
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.data.PreviewKind
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.data.ReplyRef
import dev.orbit.showcase.data.SearchResults
import dev.orbit.showcase.data.Story
import dev.orbit.showcase.data.StoryItem
import dev.orbit.showcase.data.ThemeMode
import dev.orbit.showcase.data.VoiceNote
import dev.orbit.showcase.data.ContactData
import dev.orbit.showcase.data.DocumentData
import dev.orbit.showcase.data.LinkPreviewData
import dev.orbit.showcase.data.LocationData
import dev.orbit.showcase.ui.components.OrbitTab
import dev.orbit.showcase.ui.components.SnackbarData
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

sealed interface Route {
    data object Onboarding : Route
    data object SignIn : Route
    data object SignUp : Route
    data object Interests : Route
    data object Shell : Route
    data class Chat(val chatId: String) : Route
    data class Story(val storyId: String) : Route
    data class ReelsAt(val reelId: String, val fromChat: Boolean = false) : Route
    data class Lightbox(val photos: List<String>, val index: Int) : Route
    data object Settings : Route
    data object Search : Route
    data object NewChat : Route
    data object Saved : Route
    data object Catalog : Route
    data object Explore : Route
    data object CallLog : Route
    data class ActiveCall(val callId: String) : Route
    data class UserProfile(val userId: String) : Route
}

data class PrimerRequest(
    val key: String,
    val title: String? = null,
    val body: String? = null,
    val onGranted: () -> Unit = {},
)

/**
 * Single UI state holder for the showcase. Local, optimistic mock state only;
 * data access still goes through [OrbitApi] (mock adapter in demo mode).
 */
class OrbitStore(
    private val scope: CoroutineScope,
    private val api: OrbitApi = dev.orbit.showcase.data.MockOrbitApi(),
    initialTheme: ThemeMode = ThemeMode.SYSTEM,
) {
    /* ---------------- navigation ---------------- */
    var route by mutableStateOf<Route>(Route.Onboarding)
        private set
    private val backStack = mutableStateListOf<Route>()
    val canGoBack: Boolean get() = backStack.isNotEmpty()
    var tab by mutableStateOf(OrbitTab.HOME)
    var selectedChatId by mutableStateOf<String?>(null)
    var inboxFilter by mutableStateOf("all")

    fun push(r: Route) {
        if (backStack.lastOrNull() != route) backStack.add(route)
        route = r
    }

    fun resetTo(r: Route) {
        backStack.clear()
        route = r
    }

    fun pop() {
        route = if (backStack.isNotEmpty()) backStack.removeAt(backStack.lastIndex) else Route.Shell
    }

    fun selectTab(t: OrbitTab) {
        tab = t
        if (route != Route.Shell) {
            backStack.clear()
            route = Route.Shell
        }
    }

    /* ---------------- dev + appearance ---------------- */
    var dataState by mutableStateOf(DataState.READY)
    var devReducedMotion by mutableStateOf(false)
    var hapticsEnabled by mutableStateOf(true)
    var pauseTimers by mutableStateOf(false)
    var dataSaver by mutableStateOf(false)
    var showDevPanel by mutableStateOf(false)
    var themeMode by mutableStateOf(initialTheme)
    var bubbleDensity by mutableStateOf(BubbleDensity.COMFORTABLE)
    var reducedMotionSetting by mutableStateOf(false)
    var settings by mutableStateOf(
        mapOf(
            "notifications" to true,
            "sounds" to true,
            "previews" to true,
            "autoDownload" to true,
            "saveGallery" to false,
            "readReceipts" to true,
        ),
    )
    var reelsMuted by mutableStateOf(true)
    var searchHistory by mutableStateOf(listOf("Mira", "fjord", "coffee"))
    var workspace by mutableStateOf("Orbit Home")
    val workspaces = listOf("Orbit Home", "Studio", "Book club")
    var permissions by mutableStateOf(
        mapOf(
            "notifications" to false,
            "camera" to false,
            "microphone" to false,
            "location" to false,
            "photos" to true,
        ),
    )
    var primer by mutableStateOf<PrimerRequest?>(null)
    var blockedChats by mutableStateOf(setOf<String>())
    var disappearing by mutableStateOf<Map<String, Int>>(emptyMap()) // chatId -> seconds (0 = off)
    var threads by mutableStateOf<Map<String, List<Message>>>(emptyMap())
    var scheduledMessages by mutableStateOf(listOf<Triple<String, String, String>>()) // chatId, body, whenLabel

    fun requestPermission(key: String, title: String? = null, body: String? = null, onGranted: () -> Unit = {}) {
        if (permissions[key] == true) onGranted() else primer = PrimerRequest(key, title, body, onGranted)
    }

    fun allowPrimer() {
        val p = primer ?: return
        permissions = permissions + (p.key to true)
        primer = null
        p.onGranted()
    }

    fun dismissPrimer() {
        primer = null
    }

    fun switchWorkspace(name: String) {
        workspace = name
        showSnackbar("Switched to $name.")
    }

    fun toggleBlock(chatId: String) {
        val name = chat(chatId)?.title ?: "this person"
        val blocked = chatId in blockedChats
        blockedChats = if (blocked) blockedChats - chatId else blockedChats + chatId
        showSnackbar(if (blocked) "Unblocked $name." else "Blocked $name. They can't message you in this demo.")
    }

    fun setDisappearing(chatId: String, seconds: Int) {
        disappearing = disappearing + (chatId to seconds)
        showSnackbar(
            when (seconds) {
                0 -> "Disappearing messages turned off."
                86400 -> "Disappearing messages set to 24 hours."
                else -> "Disappearing messages set to 7 days."
            },
        )
    }

    fun clearChat(chatId: String) {
        messages = messages + (chatId to emptyList())
        showSnackbar("Chat cleared.")
    }

    fun togglePinMessage(chatId: String, messageId: String) {
        var nowPinned = false
        updateMessage(chatId, messageId) {
            nowPinned = !it.pinned
            it.copy(pinned = nowPinned)
        }
        showSnackbar(if (nowPinned) "Message pinned." else "Message unpinned.")
    }

    fun addThreadReply(chatId: String, parentId: String, text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        val reply = Message(
            id = newId("tr"), clientId = newId("tc"), chatId = chatId, authorId = me.id,
            body = trimmed, status = MessageStatus.SENT, sentAt = "now",
        )
        threads = threads + (parentId to ((threads[parentId] ?: emptyList()) + reply))
        updateMessage(chatId, parentId) { it.copy(threadCount = it.threadCount + 1) }
    }

    fun toggleDataSaver() {
        dataSaver = !dataSaver
        showSnackbar(if (dataSaver) "Data saver on. Reels play only when you tap, images load as thumbnails." else "Data saver off.")
    }

    fun toggleSetting(key: String) {
        settings = settings + (key to !(settings[key] ?: false))
    }

    /* ---------------- data ---------------- */
    var users by mutableStateOf(MockFixtures.users)
    var me by mutableStateOf(MockFixtures.me)
    var chats by mutableStateOf(MockFixtures.chats)
    var stories by mutableStateOf(MockFixtures.stories)
    var posts by mutableStateOf(MockFixtures.posts)
    var reels by mutableStateOf(MockFixtures.reels)
    var callLogs by mutableStateOf(MockFixtures.callLogs)
    var messages by mutableStateOf(MockFixtures.messages.groupBy { it.chatId })
    var drafts by mutableStateOf<Map<String, String>>(emptyMap())
    var followed by mutableStateOf(setOf("u_anna"))
    var call by mutableStateOf<Call?>(null)
    var snackbar by mutableStateOf<SnackbarData?>(null)
        private set

    private var nextId = 1L
    private fun newId(prefix: String): String = "${prefix}_${nextId++}_${System.currentTimeMillis() % 100000}"

    fun user(id: String): OrbitUser? = if (id == me.id) me else users.firstOrNull { it.id == id }
    fun userMap(): Map<String, OrbitUser> = users.associateBy { it.id } + (me.id to me)
    fun chat(id: String): Chat? = chats.firstOrNull { it.id == id }
    fun messagesFor(chatId: String): List<Message> = messages[chatId].orEmpty()
    fun reelMap(): Map<String, Reel> = reels.associateBy { it.id }
    val unreadTotal: Int get() = OrbitLogic.unreadTotal(chats)
    val anyCallCapable: Boolean get() = chats.any { it.capabilities.call }

    fun showSnackbar(message: String, actionLabel: String? = null, onAction: (() -> Unit)? = null) {
        snackbar = SnackbarData(newId("sb").hashCode().toLong(), message, actionLabel, onAction)
    }

    fun dismissSnackbar(id: Long? = null) {
        if (id == null || snackbar?.id == id) snackbar = null
    }

    /* ---------------- auth ---------------- */
    var authLoading by mutableStateOf(false)
    var authError by mutableStateOf<String?>(null)
    var signedIn by mutableStateOf(false)
    var interests by mutableStateOf(setOf("Photography", "Reels"))

    fun signIn(email: String, password: String, serverUrl: String = "") {
        if (authLoading) return
        authError = null
        if (serverUrl.contains("unreachable", ignoreCase = true)) {
            authError = "Can't reach your server. Check the address and retry."
            return
        }
        authLoading = true
        scope.launch {
            try {
                val u = api.login(email.trim(), password)
                me = u
                users = users.map { if (it.id == u.id) u else it }
                signedIn = true
                backStack.clear()
                route = Route.Interests
            } catch (e: OrbitApiException) {
                authError = e.apiError.message
            } catch (e: Exception) {
                authError = "Can't reach your server. Check your connection and retry."
            } finally {
                authLoading = false
            }
        }
    }

    fun signUp(name: String, handle: String, email: String, password: String) {
        if (authLoading) return
        authError = null
        authLoading = true
        scope.launch {
            try {
                val u = api.register(name.trim(), handle.trim(), email.trim(), password)
                me = u
                users = users.map { if (it.id == u.id) u else it }
                signedIn = true
                backStack.clear()
                route = Route.Interests
            } catch (e: OrbitApiException) {
                authError = e.apiError.message
            } catch (e: Exception) {
                authError = "Can't reach your server. Check your connection and retry."
            } finally {
                authLoading = false
            }
        }
    }

    fun toggleInterest(tag: String) {
        interests = if (tag in interests) interests - tag else interests + tag
    }

    fun finishOnboardingFlow() {
        signedIn = true
        backStack.clear()
        tab = OrbitTab.HOME
        route = Route.Shell
        requestPermission("notifications") { showSnackbar("Notifications are on.") }
        showSnackbar("Welcome to Orbit.")
    }

    fun signOut() {
        signedIn = false
        backStack.clear()
        tab = OrbitTab.HOME
        selectedChatId = null
        resetTo(Route.Onboarding)
    }

    /* ---------------- feed ---------------- */
    fun togglePostLike(postId: String) {
        posts = posts.map { p ->
            if (p.id != postId) p else p.copy(liked = !p.liked, likes = (p.likes + if (p.liked) -1 else 1).coerceAtLeast(0))
        }
    }

    fun togglePostSave(postId: String) {
        var nowSaved = false
        posts = posts.map { p ->
            if (p.id != postId) p else {
                nowSaved = !p.saved
                p.copy(saved = nowSaved)
            }
        }
        showSnackbar(if (nowSaved) "Saved to your collection." else "Removed from saved.")
    }

    fun savedPosts(): List<Post> = posts.filter { it.saved }
    fun savedReels(): List<Reel> = reels.filter { it.saved }

    /* ---------------- stories ---------------- */
    fun markStoryItemSeen(storyId: String, itemId: String) {
        stories = stories.map { s ->
            if (s.id != storyId) s else s.copy(items = s.items.map { if (it.id == itemId) it.copy(seen = true) else it })
        }
    }

    fun replyToStory(story: Story, text: String) {
        val ownerId = story.userId
        val chatId = startChatWith(ownerId)
        if (text.isNotBlank()) {
            val msg = Message(
                id = newId("m"), clientId = newId("c"), chatId = chatId, authorId = me.id,
                body = text, kind = MessageKind.STORY_REPLY, photos = story.items.firstOrNull()?.photo?.let { listOf(it) } ?: emptyList(),
                status = MessageStatus.SENT, sentAt = "now",
            )
            messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        }
        push(Route.Chat(chatId))
    }

    /* ---------------- reels ---------------- */
    fun toggleReelLike(reelId: String) {
        reels = reels.map { r ->
            if (r.id != reelId) r else r.copy(liked = !r.liked, likes = (r.likes + if (r.liked) -1 else 1).coerceAtLeast(0))
        }
    }

    fun toggleReelSave(reelId: String) {
        var nowSaved = false
        reels = reels.map { r ->
            if (r.id != reelId) r else {
                nowSaved = !r.saved
                r.copy(saved = nowSaved)
            }
        }
        showSnackbar(if (nowSaved) "Reel saved." else "Removed from saved.")
    }

    /* ---------------- chats ---------------- */
    fun markRead(chatId: String) {
        chats = chats.map { if (it.id == chatId && it.unread != 0) it.copy(unread = 0) else it }
    }

    fun togglePin(chatId: String) {
        var pinned = false
        chats = chats.map { c ->
            if (c.id != chatId) c else {
                pinned = !c.pinned
                c.copy(pinned = pinned)
            }
        }
        showSnackbar(if (pinned) "Chat pinned." else "Chat unpinned.")
    }

    fun toggleMute(chatId: String) {
        var muted = false
        chats = chats.map { c ->
            if (c.id != chatId) c else {
                muted = !c.muted
                c.copy(muted = muted)
            }
        }
        showSnackbar(if (muted) "Chat muted." else "Chat unmuted.")
    }

    fun toggleUnread(chatId: String) {
        chats = chats.map { c ->
            if (c.id != chatId) c else c.copy(unread = if (c.unread > 0) 0 else 1)
        }
    }

    fun archiveChat(chatId: String) {
        val title = chat(chatId)?.title ?: "Chat"
        chats = chats.map { if (it.id == chatId) it.copy(archived = true) else it }
        if (selectedChatId == chatId) selectedChatId = null
        showSnackbar("$title archived.", "Undo") {
            chats = chats.map { if (it.id == chatId) it.copy(archived = false) else it }
        }
    }

    fun deleteChat(chatId: String) {
        val before = chats
        val title = chat(chatId)?.title ?: "Chat"
        chats = chats.filterNot { it.id == chatId }
        if (selectedChatId == chatId) selectedChatId = null
        showSnackbar("$title deleted.", "Undo") { chats = before }
    }

    fun startChatWith(userId: String): String {
        if (userId == "u_klub") {
            chats.firstOrNull { it.id == "klub" }?.let { return it.id }
        }
        if (userId == me.id) {
            val existing = chats.firstOrNull { it.id == "self" }
            if (existing != null) return existing.id
            val selfChat = Chat(
                id = "self", kind = "dm", title = "You", members = listOf(me.id, me.id),
                lastMessageAt = "now", preview = "Notes to self", previewKind = PreviewKind.TEXT,
            )
            chats = listOf(selfChat) + chats
            messages = messages + ("self" to listOf(systemMessage("self", "Notes to self")))
            return "self"
        }
        val existing = chats.firstOrNull { it.kind == "dm" && userId in it.members && it.id != "self" }
        if (existing != null) return existing.id
        val u = user(userId) ?: return "mira"
        val id = "dm_$userId"
        val newChat = Chat(
            id = id, kind = "dm", title = u.name, members = listOf(me.id, userId),
            lastMessageAt = "now", preview = "No messages yet", previewKind = PreviewKind.TEXT,
            capabilities = Capabilities(),
        )
        chats = listOf(newChat) + chats
        messages = messages + (id to emptyList())
        return id
    }

    fun createBroadcast() {
        val id = newId("broadcast")
        val broadcast = Chat(
            id = id, kind = "broadcast", title = "Broadcast: Weekend plans",
            members = listOf(me.id, "u_mira", "u_tomas", "u_anna"),
            lastMessageAt = "now", preview = "Only you can send messages", previewKind = PreviewKind.TEXT,
            capabilities = Capabilities(call = false, poll = false, vote = false, react = false, edit = true, delete = true, story = false),
        )
        chats = listOf(broadcast) + chats
        messages = messages + (id to listOf(systemMessage(id, "You created a broadcast list. Only you can send messages.")))
        push(Route.Chat(id))
    }

    fun createGroup() {
        val id = newId("group")
        val group = Chat(
            id = id, kind = "group", title = "Weekend plans", members = listOf(me.id, "u_mira", "u_tomas", "u_anna"),
            lastMessageAt = "now", preview = "You created the group", previewKind = PreviewKind.TEXT,
        )
        chats = listOf(group) + chats
        messages = messages + (id to listOf(systemMessage(id, "You created Weekend plans")))
        push(Route.Chat(id))
    }

    private fun systemMessage(chatId: String, text: String) = Message(
        id = newId("sys"), clientId = newId("sys"), chatId = chatId, authorId = "system",
        body = text, status = MessageStatus.SENT, sentAt = "now",
    )

    /* ---------------- messages ---------------- */
    fun setDraft(chatId: String, text: String) {
        drafts = drafts + (chatId to text)
    }

    private fun updateMessage(chatId: String, messageId: String, transform: (Message) -> Message) {
        val list = messages[chatId] ?: return
        messages = messages + (chatId to list.map { if (it.id == messageId) transform(it) else it })
    }

    private fun updateStatus(chatId: String, messageId: String, status: MessageStatus) {
        updateMessage(chatId, messageId) { if (it.status == MessageStatus.FAILED) it else it.copy(status = status) }
    }

    private fun previewOf(m: Message): String = when (m.kind) {
        MessageKind.IMAGE, MessageKind.ALBUM -> "Photo"
        MessageKind.REEL -> "Reel"
        MessageKind.VOICE -> "Voice note"
        MessageKind.POLL -> "Poll"
        MessageKind.DELETED -> "This message was deleted"
        MessageKind.STORY_REPLY -> "Story reply"
        MessageKind.LOCATION -> "Location"
        MessageKind.CONTACT -> "Contact"
        MessageKind.DOCUMENT -> "Document"
        MessageKind.STICKER -> "Sticker"
        MessageKind.TEXT -> m.body
    }

    private fun bumpChatPreview(chatId: String, preview: String, kind: PreviewKind) {
        chats = chats.map {
            if (it.id == chatId) it.copy(preview = preview, previewKind = kind, lastMessageAt = "now") else it
        }
    }

    fun sendMessage(chatId: String, text: String, replyTo: Message?) {
        val body = text.trim()
        if (body.isEmpty()) return
        val c = chat(chatId) ?: return
        if (chatId in blockedChats) {
            showSnackbar("Unblock this chat to send messages.")
            return
        }
        if (!c.capabilities.send) {
            showSnackbar("You can't send messages in this chat.")
            return
        }
        val clientId = newId("c")
        val url = OrbitLogic.detectLink(body)
        val preview = url?.let {
            LinkPreviewData(
                url = it,
                domain = it.removePrefix("https://").removePrefix("http://").substringBefore("/"),
                title = "Orbit link preview",
                photo = "lake",
            )
        }
        val reply = replyTo?.let {
            ReplyRef(it.id, if (it.isMine) "You" else user(it.authorId)?.name ?: "Orbit", previewOf(it))
        }
        val msg = Message(
            id = clientId, clientId = clientId, chatId = chatId, authorId = me.id, body = body,
            kind = MessageKind.TEXT, replyTo = reply, status = MessageStatus.SENDING, sentAt = "now",
            linkPreview = preview,
        )
        messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        drafts = drafts - chatId
        bumpChatPreview(chatId, "You: $body", PreviewKind.TEXT)

        if (dataState == DataState.OFFLINE) {
            showSnackbar("Offline. Sending when online.")
            return
        }
        scope.launch {
            delay(300)
            if (pauseTimers) return@launch
            if (body.startsWith("/fail")) {
                updateMessage(chatId, clientId) { it.copy(status = MessageStatus.FAILED) }
                return@launch
            }
            updateStatus(chatId, clientId, MessageStatus.SENT)
            delay(600)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.DELIVERED)
            delay(900)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.READ)
        }
        // Simulated typing + reply for Mira
        if (c.kind == "dm" && dataState == DataState.READY) {
            scope.launch {
                delay(700)
                if (pauseTimers) return@launch
                setTyping(chatId, true)
                delay(1400)
                if (pauseTimers) return@launch
                setTyping(chatId, false)
                if (chatId == "mira") {
                    val replyBody = if (body.endsWith("?")) "Good question. Let's talk about it Saturday." else "Harbour market it is. Saturday at ten?"
                    val incoming = Message(
                        id = newId("m"), clientId = newId("c"), chatId = chatId, authorId = "u_mira",
                        body = replyBody, status = MessageStatus.READ, sentAt = "now",
                    )
                    messages = messages + (chatId to (messages[chatId].orEmpty() + incoming))
                    bumpChatPreview(chatId, replyBody, PreviewKind.TEXT)
                }
            }
        }
    }

    fun sendAttachment(chatId: String, kind: String) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.send) {
            showSnackbar("You can't send messages in this chat.")
            return
        }
        if (chatId in blockedChats) {
            showSnackbar("Unblock this chat to send messages.")
            return
        }
        if (kind == "poll" && (!c.capabilities.poll || !c.capabilities.vote)) {
            showSnackbar("Polls aren't available in this chat.")
            return
        }
        val clientId = newId("c")
        val base = Message(
            id = clientId, clientId = clientId, chatId = chatId, authorId = me.id, body = "",
            status = MessageStatus.SENDING, sentAt = "now",
        )
        val msg: Message? = when (kind) {
            "photo" -> base.copy(kind = MessageKind.IMAGE, photos = listOf("lake"))
            "view_once" -> base.copy(kind = MessageKind.IMAGE, photos = listOf("fjord"), viewOnce = true, opened = false)
            "camera" -> base.copy(kind = MessageKind.IMAGE, photos = listOf("sq_latte"), body = "Camera photo")
            "video" -> base.copy(kind = MessageKind.REEL, reelId = reels.firstOrNull()?.id ?: "r1", body = "Video clip")
            "gif" -> base.copy(kind = MessageKind.IMAGE, photos = listOf("reel_concert"), body = "GIF")
            "reel" -> base.copy(
                kind = MessageKind.REEL,
                reelId = reels.firstOrNull()?.id ?: "r1",
                body = "Take a look at this reel",
            )
            "voice" -> base.copy(kind = MessageKind.VOICE, voice = VoiceNote(durMs = 8000))
            "audio" -> base.copy(kind = MessageKind.VOICE, voice = VoiceNote(durMs = 22_000), body = "Audio file")
            "document" -> base.copy(kind = MessageKind.DOCUMENT, document = DocumentData("Trip notes.pdf", "248 KB", "PDF"))
            "location" -> base.copy(kind = MessageKind.LOCATION, location = LocationData("Harbour market", "Vltavská náplavka, Prague 2", live = false))
            "contact" -> base.copy(kind = MessageKind.CONTACT, contact = ContactData("Mira Horáková", "+420 601 234 567", "MH", 1, "@mira"))
            "poll" -> base.copy(
                kind = MessageKind.POLL,
                poll = Poll(
                    id = newId("poll"), question = "Best time to meet?",
                    options = listOf(PollOption("o1", "Morning", 1), PollOption("o2", "Afternoon", 0), PollOption("o3", "Evening", 0)),
                    closesIn = "1 day",
                ),
            )
            else -> null
        }
        if (msg == null) {
            showSnackbar("Not available in this demo.")
            return
        }
        if (dataState == DataState.OFFLINE) {
            messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
            bumpChatPreview(chatId, "You: ${previewOf(msg)}", PreviewKind.TEXT)
            showSnackbar("Offline. Sending when online.")
            return
        }
        messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        bumpChatPreview(chatId, "You: ${previewOf(msg)}", PreviewKind.TEXT)
        if (dataState == DataState.OFFLINE) {
            showSnackbar("Offline. Sending when online.")
            return
        }
        scope.launch {
            delay(300)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.SENT)
            delay(600)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.DELIVERED)
            delay(900)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.READ)
        }
    }

    fun sendSticker(chatId: String, emoji: String) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.send) return
        val clientId = newId("c")
        val msg = Message(
            id = clientId, clientId = clientId, chatId = chatId, authorId = me.id, body = emoji,
            kind = MessageKind.STICKER, sticker = emoji, status = MessageStatus.SENT, sentAt = "now",
        )
        messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        bumpChatPreview(chatId, "You: Sticker", PreviewKind.TEXT)
    }

    fun sendAlbum(chatId: String, photos: List<String>, viewOnce: Boolean = false) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.send || photos.isEmpty()) return
        val clientId = newId("c")
        val msg = Message(
            id = clientId, clientId = clientId, chatId = chatId, authorId = me.id, body = "",
            kind = if (photos.size > 1) MessageKind.ALBUM else MessageKind.IMAGE, photos = photos,
            viewOnce = viewOnce, status = MessageStatus.SENDING, sentAt = "now",
        )
        messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        bumpChatPreview(chatId, "You: Photo", PreviewKind.MEDIA)
        if (dataState == DataState.OFFLINE) {
            showSnackbar("Offline. Sending when online.")
            return
        }
        scope.launch {
            delay(400)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.SENT)
            delay(700)
            if (pauseTimers) return@launch
            updateStatus(chatId, clientId, MessageStatus.READ)
        }
    }

    fun sendVoiceRecorded(chatId: String, durationMs: Int) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.send) return
        val clientId = newId("c")
        val msg = Message(
            id = clientId, clientId = clientId, chatId = chatId, authorId = me.id, body = "",
            kind = MessageKind.VOICE, voice = VoiceNote(durMs = durationMs.coerceAtLeast(1000)),
            status = MessageStatus.SENT, sentAt = "now",
        )
        messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        bumpChatPreview(chatId, "You: Voice note", PreviewKind.VOICE)
    }

    fun toggleLiveLocation(chatId: String, messageId: String) {
        updateMessage(chatId, messageId) { m ->
            val loc = m.location ?: return@updateMessage m
            m.copy(location = loc.copy(live = !loc.live))
        }
        showSnackbar("Live location updated.")
    }

    fun forwardMessage(targetChatId: String, message: Message) {
        val c = chat(targetChatId) ?: return
        if (!c.capabilities.send) {
            showSnackbar("You can't send messages in this chat.")
            return
        }
        val clientId = newId("c")
        val from = user(message.authorId)?.name ?: if (message.isMine) "You" else "Orbit"
        val copy = message.copy(
            id = clientId, clientId = clientId, chatId = targetChatId, authorId = me.id,
            status = MessageStatus.SENT, sentAt = "now", forwardedFrom = from,
            replyTo = null, reactions = emptyList(), pinned = false, threadCount = 0,
        )
        messages = messages + (targetChatId to (messages[targetChatId].orEmpty() + copy))
        bumpChatPreview(targetChatId, "You: ${previewOf(copy)}", PreviewKind.TEXT)
        showSnackbar("Forwarded to ${c.title ?: "chat"}.")
    }

    fun scheduleMessage(chatId: String, text: String, whenLabel: String) {
        val body = text.trim()
        if (body.isEmpty()) return
        val c = chat(chatId) ?: return
        if (!c.capabilities.send) return
        val clientId = newId("c")
        val msg = Message(
            id = clientId, clientId = clientId, chatId = chatId, authorId = me.id, body = body,
            status = MessageStatus.SENT, sentAt = whenLabel, scheduledFor = whenLabel,
        )
        scheduledMessages = scheduledMessages + Triple(chatId, body, whenLabel)
        messages = messages + (chatId to (messages[chatId].orEmpty() + msg))
        drafts = drafts - chatId
        bumpChatPreview(chatId, "You: $body", PreviewKind.TEXT)
        showSnackbar("Scheduled for $whenLabel.")
    }

    fun editMessage(chatId: String, messageId: String, body: String) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.edit) return
        val trimmed = body.trim()
        if (trimmed.isEmpty()) return
        updateMessage(chatId, messageId) {
            if (it.isMine && it.kind == MessageKind.TEXT) it.copy(body = trimmed, editedAt = "now") else it
        }
        bumpChatPreview(chatId, "You: $trimmed", PreviewKind.TEXT)
    }

    private fun setTyping(chatId: String, typing: Boolean) {
        chats = chats.map { if (it.id == chatId) it.copy(typing = typing) else it }
        if (typing && dataState != DataState.OFFLINE) {
            val c = chat(chatId)
            if (c != null && c.kind == "dm") {
                val u = c.members.firstOrNull { it != me.id }?.let { user(it) }
                if (u != null) { /* typing shown in row + header */ }
            }
        }
    }

    fun retryMessage(chatId: String, messageId: String) {
        updateMessage(chatId, messageId) { OrbitLogic.retry(it) }
        if (dataState == DataState.OFFLINE) {
            showSnackbar("Still offline. Will retry when online.")
            return
        }
        scope.launch {
            delay(300)
            if (pauseTimers) return@launch
            updateMessage(chatId, messageId) { if (it.id == messageId) it.copy(status = MessageStatus.SENT) else it }
            delay(600)
            if (pauseTimers) return@launch
            updateStatus(chatId, messageId, MessageStatus.DELIVERED)
            delay(900)
            if (pauseTimers) return@launch
            updateStatus(chatId, messageId, MessageStatus.READ)
        }
    }

    fun toggleMessageReaction(chatId: String, messageId: String, emoji: String) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.react) return
        updateMessage(chatId, messageId) { OrbitLogic.toggleReaction(it, emoji) }
    }

    fun votePoll(chatId: String, messageId: String, optionId: String) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.poll || !c.capabilities.vote) return
        updateMessage(chatId, messageId) { m ->
            val p = m.poll ?: return@updateMessage m
            m.copy(poll = OrbitLogic.vote(p, optionId))
        }
    }

    fun deleteMessage(chatId: String, messageId: String) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.delete) return
        updateMessage(chatId, messageId) {
            it.copy(
                kind = MessageKind.DELETED,
                body = "This message was deleted",
                photos = emptyList(),
                poll = null,
                voice = null,
                reelId = null,
                reactions = emptyList(),
            )
        }
    }

    /* Edited flag demo: mark own text message as edited (info sheet action) */
    fun markEdited(chatId: String, messageId: String) {
        updateMessage(chatId, messageId) { if (it.kind == MessageKind.TEXT) it.copy(editedAt = "now") else it }
    }

    /* ---------------- voice notes ---------------- */
    fun toggleVoice(chatId: String, messageId: String) {
        val list = messages[chatId] ?: return
        val target = list.firstOrNull { it.id == messageId }?.voice ?: return
        val startPlaying = !target.playing && target.progress < 1f
        messages = messages + (chatId to list.map { m ->
            val v = m.voice ?: return@map m
            when {
                m.id == messageId -> m.copy(voice = v.copy(playing = if (target.progress >= 1f) true else startPlaying, progress = if (target.progress >= 1f) 0f else v.progress))
                v.playing -> m.copy(voice = v.copy(playing = false))
                else -> m
            }
        })
    }

    fun seekVoice(chatId: String, messageId: String, fraction: Float) {
        updateMessage(chatId, messageId) { m ->
            val v = m.voice ?: return@updateMessage m
            m.copy(voice = v.copy(progress = fraction.coerceIn(0f, 1f)))
        }
    }

    fun cycleVoiceSpeed(chatId: String, messageId: String) {
        updateMessage(chatId, messageId) { m ->
            val v = m.voice ?: return@updateMessage m
            val next = when (v.speed) { 1f -> 1.5f; 1.5f -> 2f; else -> 1f }
            m.copy(voice = v.copy(speed = next))
        }
    }

    fun tickVoices(deltaMs: Long) {
        val hasPlaying = messages.values.any { list -> list.any { it.voice?.playing == true } }
        if (!hasPlaying) return
        messages = messages.mapValues { (_, list) ->
            list.map { m ->
                val v = m.voice
                if (v != null && v.playing) {
                    val next = v.progress + deltaMs * v.speed / v.durMs
                    if (next >= 1f) m.copy(voice = v.copy(progress = 1f, playing = false))
                    else m.copy(voice = v.copy(progress = next))
                } else m
            }
        }
    }

    /* ---------------- calls ---------------- */
    fun startCall(chatId: String, incoming: Boolean = false) {
        val c = chat(chatId) ?: return
        if (!c.capabilities.call) {
            showSnackbar("Calls aren't available for this chat.")
            return
        }
        if (call != null) return
        val peerId = c.members.firstOrNull { it != me.id } ?: "u_mira"
        val started = Call(
            id = newId("call"), chatId = chatId, peerId = peerId,
            dir = if (incoming) "in" else "out",
            state = if (incoming) "ringing" else "connecting",
        )
        call = started
        push(Route.ActiveCall(started.id))
        if (!incoming) {
            scope.launch {
                delay(700)
                if (pauseTimers || call == null) return@launch
                call = call?.copy(state = "connecting")
                delay(900)
                if (pauseTimers || call == null) return@launch
                call = call?.copy(state = "active")
            }
        }
    }

    fun simulateIncomingCall() {
        val target = chats.firstOrNull { it.capabilities.call && it.kind == "dm" } ?: return
        startCall(target.id, incoming = true)
    }

    fun acceptCall() {
        call = call?.copy(state = "active")
    }

    fun toggleCallMute() { call = call?.copy(muted = !(call?.muted ?: false)) }
    fun toggleCallSpeaker() { call = call?.copy(speaker = !(call?.speaker ?: false)) }

    fun tickCall() {
        val c = call ?: return
        if (c.state == "active") call = c.copy(durSec = c.durSec + 1)
    }

    fun retryCall(chatId: String) {
        call = null
        startCall(chatId)
    }

    fun dismissCall() {
        call = null
        if (route is Route.ActiveCall) pop()
    }

    fun endCall() {
        val c = call ?: return
        if (c.state == "ended" || c.state == "failed") return
        val failed = c.state == "ringing" && c.dir == "out"
        val ended = c.copy(state = if (failed) "failed" else "ended")
        call = ended
        val log = CallLog(
            id = newId("cl"), chatId = c.chatId, userId = c.peerId,
            dir = if (failed) "out" else if (c.dir == "in") "in" else "out",
            state = if (failed) "failed" else "ended",
            startedAt = "Just now",
            durSec = c.durSec,
        )
        callLogs = listOf(log) + callLogs
        scope.launch {
            delay(800)
            if (call?.id == c.id) call = null
            if (route is Route.ActiveCall) pop()
        }
    }

    /* ---------------- profile / social ---------------- */
    fun toggleFollow(userId: String) {
        val wasFollowing = userId in followed
        followed = if (wasFollowing) followed - userId else followed + userId
        users = users.map { u ->
            if (u.id != userId) u else u.copy(followers = (u.followers + if (wasFollowing) -1 else 1).coerceAtLeast(0))
        }
        val u = user(userId)
        showSnackbar(if (wasFollowing) "Unfollowed ${u?.name ?: "user"}." else "Following ${u?.name ?: "user"}.", "Undo") {
            followed = if (wasFollowing) followed + userId else followed - userId
            users = users.map { x ->
                if (x.id != userId) x else x.copy(followers = (x.followers + if (wasFollowing) 1 else -1).coerceAtLeast(0))
            }
        }
    }

    fun updateProfile(name: String, handle: String, bio: String) {
        val updated = me.copy(
            name = name.trim().ifBlank { me.name },
            handle = "@" + handle.trim().removePrefix("@").ifBlank { me.handle.removePrefix("@") },
            bio = bio.trim(),
            initials = name.trim().split(" ").filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1) }.uppercase().ifBlank { me.initials },
        )
        me = updated
        users = users.map { if (it.id == me.id) updated else it }
        showSnackbar("Profile updated.")
    }

    /* ---------------- search ---------------- */
    fun search(query: String): SearchResults =
        OrbitLogic.search(query, users, chats, posts, reels, me.id)

    fun rememberSearch(query: String) {
        val q = query.trim()
        if (q.length < 2) return
        searchHistory = (listOf(q) + searchHistory.filterNot { it.equals(q, ignoreCase = true) }).take(6)
    }

    /* ---------------- create ---------------- */
    var createSheetOpen by mutableStateOf(false)
    var createPreset by mutableStateOf<String?>(null)

    fun publishPost(caption: String, photos: List<String>) {
        val post = Post(
            id = newId("p"), authorId = me.id, photos = photos.ifEmpty { listOf("lake") },
            caption = caption.trim().ifBlank { "New from ${me.name}." },
            likes = 0, liked = false, comments = 0, saved = false, createdAt = "Just now",
        )
        posts = listOf(post) + posts
        createSheetOpen = false
        tab = OrbitTab.HOME
        resetTo(Route.Shell)
        showSnackbar("Posted to your feed.")
    }

    fun publishStory(photo: String, caption: String) {
        val item = StoryItem(newId("si"), photo, 5000, caption.trim(), seen = true)
        stories = stories.map { s ->
            if (s.isOwn) s.copy(items = s.items + item, addedAgo = "just now") else s
        }
        createSheetOpen = false
        showSnackbar("Added to your story.")
    }

    fun publishReel(photo: String, caption: String) {
        val reel = Reel(
            id = newId("r"), authorId = me.id, poster = photo,
            caption = caption.trim().ifBlank { "New reel from ${me.name}." },
            audio = "Original audio", likes = 0, liked = false, comments = 0, shares = 0,
            saved = false, durMs = 12_000,
        )
        reels = listOf(reel) + reels
        createSheetOpen = false
        resetTo(Route.ReelsAt(reel.id, fromChat = false))
        tab = OrbitTab.REELS
        showSnackbar("Reel published.")
    }

    fun publishPoll(question: String, options: List<String>) {
        val target = chats.firstOrNull { it.capabilities.poll && it.capabilities.vote } ?: return
        val cleaned = options.map { it.trim() }.filter { it.isNotBlank() }
        if (question.isBlank() || cleaned.size < 2) return
        val poll = Poll(
            id = newId("poll"), question = question.trim(),
            options = cleaned.mapIndexed { i, label -> PollOption("o$i", label, 0) },
            multiple = false, myVotes = emptySet(), closesIn = "1 day",
        )
        val msg = Message(
            id = newId("m"), clientId = newId("c"), chatId = target.id, authorId = me.id,
            body = "", kind = MessageKind.POLL, poll = poll, status = MessageStatus.SENT, sentAt = "now",
        )
        messages = messages + (target.id to (messages[target.id].orEmpty() + msg))
        bumpChatPreview(target.id, "You: Poll", PreviewKind.POLL)
        createSheetOpen = false
        markRead(target.id)
        selectedChatId = target.id
        resetTo(Route.Shell)
        tab = OrbitTab.CHATS
        push(Route.Chat(target.id))
        showSnackbar("Poll sent to ${target.title}.")
    }
}
