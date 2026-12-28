package dev.ppipac.spike.ui

import android.app.Application
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.ppipac.spike.data.AndroidJpegConverter
import dev.ppipac.spike.data.Api
import dev.ppipac.spike.data.defaultChatCapabilities
import dev.ppipac.spike.data.prepareUploadAsset
import dev.ppipac.spike.data.requiresJpegImageUpload
import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.CacheFile
import dev.ppipac.spike.data.CacheStore
import dev.ppipac.spike.data.CachedWorkspace
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.ChatParticipant
import dev.ppipac.spike.data.ConnectivityChange
import dev.ppipac.spike.data.ConnectivitySnapshot
import dev.ppipac.spike.data.ConnectivityState
import dev.ppipac.spike.data.CachePersistScheduler
import dev.ppipac.spike.data.CachePersistTimer
import dev.ppipac.spike.data.Contact
import dev.ppipac.spike.data.DemoData
import dev.ppipac.spike.data.KEEP_VIEW_ONCE_DEFAULT
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.OutboxCounts
import dev.ppipac.spike.data.OutboxEntry
import dev.ppipac.spike.data.OutboxEntryInput
import dev.ppipac.spike.data.OutboxFs
import dev.ppipac.spike.data.OutboxKv
import dev.ppipac.spike.data.OutboxMedia
import dev.ppipac.spike.data.OutboxMediaInput
import dev.ppipac.spike.data.OutboxMessageBody
import dev.ppipac.spike.data.OutboxResultEvent
import dev.ppipac.spike.data.OutboxRunner
import dev.ppipac.spike.data.OutboxRunnerDeps
import dev.ppipac.spike.data.OutboxScheduler
import dev.ppipac.spike.data.OutboxStatus
import dev.ppipac.spike.data.OutboxTimerHandle
import dev.ppipac.spike.data.FileOutboxFs
import dev.ppipac.spike.data.FileOutboxKv
import dev.ppipac.spike.data.OutboxStore
import dev.ppipac.spike.data.createOutboxRunner
import dev.ppipac.spike.data.createOutboxStore
import dev.ppipac.spike.data.outboxCounts
import dev.ppipac.spike.data.outboxUploadAsset
import dev.ppipac.spike.data.outboxUploadIsVoiceNote
import dev.ppipac.spike.data.outboxUploadKind
import dev.ppipac.spike.data.applyOutboxFailedToPages
import dev.ppipac.spike.data.applyOutboxMediaUploadedToPages
import dev.ppipac.spike.data.applyOutboxSentToChatRows
import dev.ppipac.spike.data.applyOutboxSentToPages
import dev.ppipac.spike.data.decodeOutboxLocalMediaMarker
import dev.ppipac.spike.data.encodeOutboxLocalMediaMarker
import dev.ppipac.spike.data.findOutboxEntryByClientId
import dev.ppipac.spike.data.isOutboxLocalMediaMarker
import dev.ppipac.spike.data.OutboxLocalMediaMarker
import dev.ppipac.spike.data.OutboxLocalMediaMarkerFallback
import dev.ppipac.spike.data.outboxLocalMediaInput
import dev.ppipac.spike.data.OutboxFailureReconcile
import dev.ppipac.spike.data.OfflineAction
import dev.ppipac.spike.data.PlaybackTarget
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PinnedMessageSummary
import dev.ppipac.spike.data.PIN_DURATION_7D
import dev.ppipac.spike.data.pinsAfterMessageUpdate
import dev.ppipac.spike.data.canPinMessage
import dev.ppipac.spike.data.pinErrorMessage
import dev.ppipac.spike.data.pinnedSummaryForMessage
import dev.ppipac.spike.data.isMessagePinned
import dev.ppipac.spike.data.isPinActive
import dev.ppipac.spike.data.removePinnedSummary
import dev.ppipac.spike.data.upsertPinnedSummary
import dev.ppipac.spike.data.PollCreate
import dev.ppipac.spike.data.Realtime
import dev.ppipac.spike.data.RealtimeBatch
import dev.ppipac.spike.data.RealtimeEvents
import dev.ppipac.spike.data.RealtimeJson
import dev.ppipac.spike.data.UnlockKeyDecision
import dev.ppipac.spike.data.UploadAsset
import dev.ppipac.spike.data.UPLOAD_START
import dev.ppipac.spike.data.UploadEvent
import dev.ppipac.spike.data.UploadPhase
import dev.ppipac.spike.data.UploadState
import dev.ppipac.spike.data.uploadReducer
import dev.ppipac.spike.data.VaultCrypto
import dev.ppipac.spike.data.VaultException
import dev.ppipac.spike.data.applyOutcome
import dev.ppipac.spike.data.applyReadChats
import dev.ppipac.spike.data.applyPollVote
import dev.ppipac.spike.data.markAllReadText
import dev.ppipac.spike.data.decideUnlockKey
import dev.ppipac.spike.data.isAlreadyViewedError
import dev.ppipac.spike.data.isEphemeralDownload
import dev.ppipac.spike.data.isNetworkFailure
import dev.ppipac.spike.data.kindForMime
import dev.ppipac.spike.data.messageBodies
import dev.ppipac.spike.data.needsReveal
import dev.ppipac.spike.data.toMessageReadNotices
import dev.ppipac.spike.data.offlineCopy
import dev.ppipac.spike.data.parseInstant
import dev.ppipac.spike.data.pruneMediaCacheOnce
import dev.ppipac.spike.data.rollbackPollVote
import dev.ppipac.spike.data.chatPreview
import dev.ppipac.spike.data.seedLastContact
import dev.ppipac.spike.data.toChat
import dev.ppipac.spike.data.toChatParticipants
import dev.ppipac.spike.data.toMessage
import dev.ppipac.spike.data.toPoll
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

sealed interface Route {
    data object Connect : Route
    data object Inbox : Route
    data class Chat(
        val id: String,
        val title: String,
        val muted: Boolean,
        val kind: String,
        val source: String = "whatsapp",
    ) : Route
}

data class StagedMedia(
    /** Stable local key: a media id only exists once the upload has landed. */
    val key: String,
    /** The uploaded media; null while the upload is still running. */
    val media: MediaRef?,
    val name: String,
    /** From the picker's MIME while uploading, the same kind after landing. */
    val kind: String,
    /** The picker's byte count, shown while [media] is absent. */
    val size: Long? = null,
    val upload: UploadState = UPLOAD_START,
    /** Local file kept when staging happened offline for the outbox. */
    val asset: UploadAsset? = null,
)

/** The receipt line under the inbox header, from `index.tsx`. */
data class MarkAllStatus(val text: String, val success: Boolean)

/** One composer body before it becomes an optimistic row. */
private data class ComposedSendBody(
    val text: String?,
    val media: MediaRef?,
    val asset: UploadAsset?,
    val kind: String,
    val viewOnce: Boolean,
)

private data class SendPlan(val body: ComposedSendBody, val clientId: String)

data class UiState(
    val route: Route = Route.Connect,
    val server: String = Api.DEFAULT_SERVER,
    val busy: Boolean = false,
    val notice: String? = null,
    val failure: String? = null,
    /** The technical line behind "Details" on the connect screen. */
    val failureDetails: String? = null,
    /** Which sign-in step is running; drawn only while busy. */
    val signInStep: SignInStep? = null,
    val connection: Realtime.State = Realtime.State.Idle,
    /** Derived from request outcomes, never from a NetInfo module. */
    val connectivity: ConnectivitySnapshot = ConnectivitySnapshot(),
    val checkingConnection: Boolean = false,
    val chats: List<Chat> = emptyList(),
    /** The last "Mark all as read" result, auto-dismissed after 4 s. */
    val markAllStatus: MarkAllStatus? = null,
    val loadingChats: Boolean = false,
    val messages: List<Message> = emptyList(),
    val loadingMessages: Boolean = false,
    val loadingOlder: Boolean = false,
    val hasOlder: Boolean = false,
    val cursor: String? = null,
    /**
     * Oldest timestamp of the newest page for the open chat. Rows strictly
     * older belong to loaded older pages and survive a newest-page refresh;
     * rows at or newer are checked by `preserveOptimisticOnPage`.
     */
    val newestPageOldestMs: Long? = null,
    val draft: String = "",
    /** Picked attachments, including uploads still running or failed. */
    val staged: List<StagedMedia> = emptyList(),
    val uploading: Boolean = false,
    val uploadProgress: Int = 0,
    val attachError: String? = null,
    /** The composer's "Send as view once" checkbox. */
    val viewOnce: Boolean = false,
    /** The media id being fetched, and 0..1 of its bytes. */
    val downloadingMedia: String? = null,
    val downloadProgress: Float = 0f,
    val mediaNotice: String? = null,
    val typing: Boolean = false,
    /**
     * Group members from `GET /chats/:id/participants`. Empty means "none
     * known" (a direct chat, a source without mentions, or a failed fetch),
     * never "the group is empty".
     */
    val participants: List<ChatParticipant> = emptyList(),
    /** Contact-book rows from `/bootstrap`, used for reader-label fallbacks. */
    val contacts: List<Contact> = emptyList(),
    /** WhatsApp account phone from `/bootstrap`; own reader ids derive from it. */
    val whatsappPhone: String? = null,
    /**
     * The last `presence` frame per chat id, as `realtime.presence` in
     * `lib/realtime.tsx`. A chat with no frame reads as offline.
     */
    val presence: Map<String, Boolean> = emptyMap(),
    val vaultMs: Long? = null,
    /** The signed-in account, for "your vote" and the optimistic ballot. */
    val userId: String? = null,
    /** The poll whose ballot or close is in flight. */
    val pollBusyId: String? = null,
    /** Fixture mode: no server, no network, used to check the keyboard on a device. */
    val demo: Boolean = false,
    /**
     * The vault opened locally while `/auth/unlock` was unreachable; the
     * server confirmation is retried on the next contact, as
     * `serverCheckPending` in `lib/auth.tsx`.
     */
    val serverCheckPending: Boolean = false,
    /** Durable outbox entries for the signed-in user (row 69). */
    val outboxEntries: List<OutboxEntry> = emptyList(),
    /** The bubble a search/pin jump just landed on, tinted briefly. */
    val highlightMessageId: String? = null,
) {
    val offline: Boolean get() = connectivity.state == ConnectivityState.Offline
    val outbox: OutboxCounts get() = outboxCounts(outboxEntries)
    /** The staged items that hold real media, i.e. what a send can carry. */
    val stagedReady: List<StagedMedia> get() = staged.filter { it.media != null || it.asset != null }
    val canSend: Boolean
        get() = !uploading && (draft.isNotBlank() || stagedReady.isNotEmpty())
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
    private val cacheSave: CachePersistScheduler = CachePersistScheduler(
        persist = { persistWorkspaceNow() },
        delayMs = 1_000L,
        maxWaitMs = 5_000L,
        now = { System.currentTimeMillis() },
        timer = CachePersistTimer { delayMs, action ->
            val job = viewModelScope.launch {
                if (delayMs > 0L) delay(delayMs)
                action()
            }
            ({ job.cancel() })
        },
    )
    private var markAllStatusJob: Job? = null
    private var catchUpJob: Job? = null
    private val seenEvents = RealtimeEvents.SeenEvents()
    /** Realtime hints buffered for one short tick, as `eventQueue` in realtime.tsx. */
    private val eventQueue = ArrayList<RealtimeBatch.Event>()
    private var eventTimer: Job? = null
    /** Per-chat send serialisation, as `sendQueueRef` in `chat/[id].tsx`. */
    private val sendQueue = ChatSendQueue()
    /** Photo upload loops run one after another, as `uploadQueue` in `components/composer.tsx`. */
    private val uploadQueue = SerialTaskQueue()
    /** Batches copying or uploading now; [UiState.uploading] clears when it reaches 0. */
    private var pendingUploads = 0
    /** The chat row version of the last stale-head fetch, as `headFetchRef`. */
    private var headFetchKey: String? = null
    private var pending = 0
    private var uploadSeq = 0
    /** One-shot view-once downloads waiting to be discarded on viewer close. */
    private val oneShotFiles = HashSet<File>()
    /** Media cache pruning runs at most once per app session, as RN's `started`. */
    private var mediaPruned = false
    /** A locally verified DEK waiting for its server unlock confirmation. */
    private var pendingServerDek: ByteArray? = null
    private var confirmingServerUnlock = false

    /* ----------------------------------------------------------- outbox */
    private val jpegConverter = AndroidJpegConverter(File(application.cacheDir, "uploads"))
    private val outboxStore: OutboxStore = createOutboxStore(
        dev.ppipac.spike.data.OutboxStoreOptions(
            kv = FileOutboxKv(File(application.filesDir, "outbox-kv")),
            fs = FileOutboxFs(),
            outboxDir = File(application.filesDir, "outbox").absolutePath + "/",
            now = { System.currentTimeMillis() },
        ),
    )
    private var outboxUserId: String? = null
    private var outboxAuthUserId: String? = null
    private var outboxUnlocked = false
    private val pinBusyIds = HashSet<String>()
    private var pinJumpAttempt: String? = null
    private var highlightJob: Job? = null
    private val outboxRunner: OutboxRunner = createOutboxRunner(
        OutboxRunnerDeps(
            store = outboxStore,
            getUser = { outboxUserId },
            isUnlocked = { outboxUnlocked && outboxUserId != null && outboxAuthUserId == outboxUserId },
            uploadMedia = { media, _ ->
                val asset = outboxUploadAsset(media)
                val kind = outboxUploadKind(media)
                val prepared = prepareForUpload(asset, kind, media.convertImagesToJpeg)
                try {
                    api.uploadMedia(
                        prepared,
                        kind,
                        viewOnce = media.viewOnce,
                        voiceNote = outboxUploadIsVoiceNote(media),
                        width = prepared.width ?: media.width,
                        height = prepared.height ?: media.height,
                        durationMs = prepared.durationMs ?: media.durationMs,
                    )
                } finally {
                    if (prepared.file.absolutePath != asset.file.absolutePath) prepared.file.delete()
                }
            },
            sendMessage = { chatId, body, _ ->
                api.send(
                    chatId,
                    body.text,
                    body.mediaIds?.firstOrNull(),
                    viewOnce = body.viewOnce == true,
                    clientId = body.clientId,
                )
            },
            onResult = ::handleOutboxResult,
            describeError = { error -> outboxErrorTextOf(error) },
            scheduler = OutboxScheduler { callback, delayMs ->
                val job = viewModelScope.launch {
                    if (delayMs > 0L) delay(delayMs)
                    callback()
                }
                object : OutboxTimerHandle {
                    override fun cancel() {
                        job.cancel()
                    }
                }
            },
        ),
    )

    var state by mutableStateOf(UiState())
        private set

    init {
        api.onOutcome = ::noteOutcome
        realtime.onState = { connection ->
            state = state.copy(connection = connection)
            if (connection == Realtime.State.Open) refreshOpenChat()
        }
        realtime.onEvent = ::enqueueEvent
        outboxStore.subscribe { refreshOutboxState() }
        outboxStore.subscribeCount { refreshOutboxState() }
    }

    /**
     * Buffer a socket hint for one short tick (or flush at the cap / on an
     * immediate type), as `enqueueEvent`/`flushEvents` in lib/realtime.tsx.
     */
    private fun enqueueEvent(type: String, data: JSONObject?) {
        eventQueue.add(RealtimeBatch.Event(type, RealtimeJson.toMap(data)))
        if (RealtimeBatch.shouldFlushRealtimeEvent(type, eventQueue.size)) {
            flushEvents()
            return
        }
        if (eventTimer?.isActive != true) {
            eventTimer = viewModelScope.launch {
                delay(RealtimeBatch.REALTIME_BATCH_MS)
                eventTimer = null
                flushEvents()
            }
        }
    }

    private fun flushEvents() {
        eventTimer?.cancel()
        eventTimer = null
        if (eventQueue.isEmpty()) return
        val batch = RealtimeBatch.coalesceRealtimeEvents(eventQueue)
        eventQueue.clear()
        RealtimeBatch.runRealtimeEvents(
            events = batch,
            handle = { event -> handleEvent(event.type, RealtimeJson.toJson(event.data)) },
            onError = { error, event ->
                Log.w("ppipac", "realtime handler failed for ${event.type}", error)
            },
        )
    }

    private fun discardEvents() {
        eventQueue.clear()
        eventTimer?.cancel()
        eventTimer = null
    }

    /* ------------------------------------------------------------- connect */

    fun connect(url: String, username: String, password: String) {
        if (state.busy) return
        clearPendingServerUnlock()
        state = state.copy(
            busy = true,
            failure = null,
            failureDetails = null,
            notice = null,
            serverCheckPending = false,
            signInStep = SignInStep.SigningIn,
        )
        viewModelScope.launch {
            /*
             * Where a failure happened decides its copy: the login phase maps
             * 401/409 like `login.tsx`, the vault and the server unlock get
             * `lib/sign-in.ts`'s sentences, and anything after sign-in keeps
             * the plain description.
             */
            var stage: SignInStage? = null
            var signedIn = false
            try {
                api.configure(url)
                state = state.copy(server = api.baseUrl)
                api.health()

                val now = System.currentTimeMillis()
                val session = api.login(username.trim(), password)
                if (session.vault.encrypted) {
                    stage = SignInStage.Vault
                    state = state.copy(signInStep = SignInStep.OpeningVault)
                    // Argon2id is deliberately slow; never on the main thread.
                    val dek = withContext(Dispatchers.Default) {
                        VaultCrypto.unlock(session.vault, password, username.trim())
                    }
                    stage = SignInStage.Server
                    state = state.copy(signInStep = SignInStep.UnlockingServer)
                    val unlockError: Exception? = try {
                        api.unlock(dek)
                        null
                    } catch (error: Exception) {
                        error
                    }
                    /*
                     * A transport failure is not a rejected key: the password
                     * just verified the vault locally, so keep the DEK and
                     * confirm with the server on the next contact. Any server
                     * answer (401/423/…) zeroizes it.
                     */
                    when (decideUnlockKey(unlockError)) {
                        UnlockKeyDecision.Zeroize -> {
                            dek.fill(0)
                            throw unlockError ?: IllegalStateException("Unlock failed.")
                        }
                        UnlockKeyDecision.Keep -> {
                            pendingServerDek?.fill(0)
                            pendingServerDek = dek
                            state = state.copy(serverCheckPending = true)
                        }
                        UnlockKeyDecision.Unlock -> {
                            pendingServerDek?.fill(0)
                            pendingServerDek = null
                            state = state.copy(serverCheckPending = false)
                        }
                    }
                    state = state.copy(vaultMs = System.currentTimeMillis() - now)
                }
                signedIn = true
                attachOutboxUser(session.userId)
                // A fresh session never inherits cached media bytes; the RN
                // client purges both cache folders in adoptSession/dropSession.
                clearMediaCaches()
                if (!mediaPruned) {
                    mediaPruned = true
                    withContext(Dispatchers.IO) {
                        try {
                            pruneMediaCacheOnce(cacheRoot())
                        } catch (_: Exception) {
                            // The cache is only an optimization.
                        }
                    }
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
                        signInStep = null,
                        chats = cached.chats,
                        loadingChats = false,
                        route = Route.Inbox,
                        userId = session.userId,
                        connectivity = seedLastContact(state.connectivity, cached.savedAt),
                    )
                }

                val bootstrap = try {
                    api.inbox()
                } catch (error: ApiException) {
                    if (cached == null) throw error
                    // Cached rows stay on screen; the banner says why they are stale.
                    state = state.copy(
                        busy = false,
                        signInStep = null,
                        loadingChats = false,
                        userId = session.userId,
                        failure = if (isNetworkFailure(error)) null else describe(error),
                    )
                    realtime.start(viewModelScope)
                    return@launch
                }
                val chats = bootstrap.chats.map { it.first }

                state = state.copy(
                    busy = false,
                    signInStep = null,
                    chats = chats,
                    contacts = bootstrap.contacts,
                    whatsappPhone = bootstrap.whatsappPhone,
                    loadingChats = false,
                    route = Route.Inbox,
                    notice = null,
                    userId = session.userId,
                )
                rememberWorkspace()
                realtime.start(viewModelScope)
            } catch (error: Exception) {
                val at = System.currentTimeMillis()
                val failure = when {
                    signedIn -> SignInFailure(describe(error), null)
                    stage == SignInStage.Vault -> describeSignInFailure(error, SignInStage.Vault, at)
                    stage == SignInStage.Server -> describeSignInFailure(error, SignInStage.Server, at)
                    else -> describeLoginFailure(error, at)
                }
                state = state.copy(
                    busy = false,
                    signInStep = null,
                    failure = failure.message,
                    failureDetails = failure.details,
                )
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
        if (next != state.connectivity) {
            state = state.copy(connectivity = next)
            if (next.state == ConnectivityState.Online) {
                if (state.serverCheckPending) {
                    viewModelScope.launch { confirmPendingServerUnlock() }
                }
                if (outboxUnlocked && outboxUserId != null) {
                    viewModelScope.launch {
                        runCatching { outboxRunner.kick(ignoreBackoff = true) }
                        refreshOutboxState()
                    }
                }
            }
        }
    }

    /** Zero the retained DEK; callers update [UiState.serverCheckPending] themselves. */
    private fun clearPendingServerUnlock() {
        pendingServerDek?.fill(0)
        pendingServerDek = null
    }

    /* ------------------------------------------------------------ outbox */

    private fun outboxErrorTextOf(error: Any?): String = when (error) {
        is Throwable -> describe(error)
        is Map<*, *> -> (error["message"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
            ?: dev.ppipac.spike.data.outboxErrorText(error)
        else -> dev.ppipac.spike.data.outboxErrorText(error)
    }

    private fun refreshOutboxState() {
        val user = outboxUserId ?: outboxAuthUserId
        val entries = if (user != null) outboxStore.getEntries(user) else emptyList()
        if (entries != state.outboxEntries) state = state.copy(outboxEntries = entries)
    }

    /** Bind the active user's outbox (or switch accounts, clearing the old queue). */
    private fun attachOutboxUser(userId: String?) {
        if (userId == null) return
        viewModelScope.launch {
            if (outboxAuthUserId != null && outboxAuthUserId != userId) {
                outboxAuthUserId?.let { runCatching { outboxStore.clearUser(it) } }
            }
            outboxAuthUserId = userId
            if (outboxUserId != userId) {
                outboxRunner.stop()
                outboxUserId = userId
                refreshOutboxState()
                try {
                    outboxRunner.start(userId)
                } catch (_: Exception) {
                    refreshOutboxState()
                    return@launch
                }
                runCatching { outboxStore.cleanupOrphans() }
                refreshOutboxState()
            }
            outboxUnlocked = true
            refreshOutboxState()
            runCatching { outboxRunner.resume() }
            refreshOutboxState()
        }
    }

    /** Vault lock: keep the queue on disk but pause live entries. */
    private fun pauseOutboxForLock() {
        outboxUnlocked = false
        viewModelScope.launch {
            runCatching { outboxRunner.pause() }
            refreshOutboxState()
        }
    }

    /** App foreground: retry a failed persist, then wake/resume the queue. */
    fun onForeground() {
        val user = outboxUserId ?: return
        if (!outboxUnlocked) return
        viewModelScope.launch {
            val persistError = outboxStore.getPersistError(user)
            if (persistError != null) {
                val ok = runCatching { outboxStore.retryPersist(user) }.getOrDefault(false)
                if (!ok) return@launch
                runCatching { outboxStore.cleanupOrphans() }
            }
            if (outboxRunner.isPaused()) {
                runCatching { outboxRunner.resume() }
            } else {
                runCatching { outboxRunner.kick(ignoreBackoff = true) }
            }
            refreshOutboxState()
        }
    }

    private suspend fun retryOutboxNow() {
        if (outboxUserId == null || !outboxUnlocked) return
        if (outboxRunner.isPaused()) {
            runCatching { outboxRunner.resume() }
        } else {
            runCatching { outboxRunner.kick(ignoreBackoff = true) }
        }
        refreshOutboxState()
    }

    private fun patchOutboxChatFailure(
        chats: List<Chat>,
        entry: OutboxEntry,
        metadata: Map<String, Any?>,
    ): List<Chat> {
        var changed = false
        val next = chats.map { row ->
            if (row.id != entry.chatId) return@map row
            val matches = row.lastMessageClientId?.trim() == entry.clientId.trim() ||
                (entry.optimisticId != null && row.lastMessageId == entry.optimisticId)
            if (!matches) return@map row
            changed = true
            row.copy(lastStatus = "failed")
        }
        return if (changed) next else chats
    }

    private fun handleOutboxResult(event: OutboxResultEvent) {
        when (event) {
            is OutboxResultEvent.Sent -> {
                state = state.copy(
                    chats = applyOutboxSentToChatRows(state.chats, event.entry, event.message),
                )
                val open = patchSettledLog(event.entry.chatId) { messages ->
                    applyOutboxSentToPages(messages, event.entry, event.message)
                }
                if (open) rememberWorkspace()
            }
            is OutboxResultEvent.Failed -> {
                state = state.copy(
                    chats = patchOutboxChatFailure(state.chats, event.entry, event.metadata),
                )
                val open = patchSettledLog(event.entry.chatId) { messages ->
                    applyOutboxFailedToPages(
                        messages,
                        event.entry,
                        OutboxFailureReconcile(event.code, event.metadata),
                    )
                }
                if (open) {
                    state = state.copy(failure = event.message)
                    rememberWorkspace()
                }
            }
            is OutboxResultEvent.MediaUploaded -> {
                val mediaId = event.media.uploadedMediaId
                if (!mediaId.isNullOrEmpty()) {
                    val open = patchSettledLog(event.entry.chatId) { messages ->
                        applyOutboxMediaUploadedToPages(messages, event.entry, mediaId)
                    }
                    if (open) rememberWorkspace()
                }
            }
            is OutboxResultEvent.Retrying -> {
                val serverMessage = event.serverMessage
                if (serverMessage != null) {
                    state = state.copy(
                        chats = applyOutboxSentToChatRows(state.chats, event.entry, serverMessage),
                    )
                    val open = patchSettledLog(event.entry.chatId) { messages ->
                        applyOutboxSentToPages(messages, event.entry, serverMessage)
                    }
                    if (open) rememberWorkspace()
                }
            }
            is OutboxResultEvent.Paused -> Unit
        }
        refreshOutboxState()
    // placeholder marker
    }

    /**
     * Confirm a locally opened vault with the server once connectivity
     * returns. A transport failure leaves the key and the pending flag in
     * place; any server rejection locks and drops the key material, as
     * `confirmPendingServerUnlock` in `lib/auth.tsx`.
     */
    private suspend fun confirmPendingServerUnlock() {
        if (!state.serverCheckPending || confirmingServerUnlock) return
        val dek = pendingServerDek ?: return
        confirmingServerUnlock = true
        try {
            api.unlock(dek)
            pendingServerDek = null
            state = state.copy(serverCheckPending = false)
        } catch (error: Exception) {
            if (decideUnlockKey(error) != UnlockKeyDecision.Zeroize) return
            pendingServerDek?.fill(0)
            pendingServerDek = null
            state = state.copy(serverCheckPending = false)
            api.clearSession()
            pauseOutboxForLock()
            realtime.stop()
            discardEvents()
            clearMediaCaches()
            cache = cache?.copy(messages = emptyMap())
            scheduleSave(0L)
            state = UiState(server = state.server, failure = "The vault was locked. Sign in again.")
        } finally {
            confirmingServerUnlock = false
        }
    }

    /** The banner's Retry: probe the server (or flush the outbox), like `probeConnectivity`/`retryOutboxNow`. */
    fun retryConnection() {
        if (state.checkingConnection) return
        state = state.copy(checkingConnection = true)
        viewModelScope.launch {
            val waiting = state.outbox.pending + state.outbox.paused
            try {
                api.health()
            } catch (error: ApiException) {
                if (isNetworkFailure(error)) {
                    if (waiting > 0) retryOutboxNow()
                    state = state.copy(checkingConnection = false)
                    return@launch
                }
                // The server answered with an error: the route works.
                noteOutcome(null)
            } catch (_: Exception) {
                // Nothing learned; keep the last known state.
            }
            if (waiting > 0) retryOutboxNow()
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
                val bootstrap = api.inbox()
                state = state.copy(
                    chats = bootstrap.chats.map { it.first },
                    contacts = bootstrap.contacts,
                    whatsappPhone = bootstrap.whatsappPhone,
                    loadingChats = false,
                    failure = null,
                )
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

    /**
     * Clear unread counters everywhere, like `markAllRead()` in `index.tsx`:
     * the server answers with the chats it cleared, their rows update in place
     * (keeping each row's last message), and a receipt line appears under the
     * header for four seconds. A failure shows the same line in the danger tone.
     */
    fun markAllRead() {
        if (state.demo) return
        markAllStatusJob?.cancel()
        state = state.copy(markAllStatus = null)
        viewModelScope.launch {
            try {
                val updated = api.markAllRead()
                state = state.copy(chats = applyReadChats(state.chats, updated))
                rememberWorkspace()
                showMarkAllStatus(MarkAllStatus(markAllReadText(updated.size), success = true))
            } catch (error: Exception) {
                showMarkAllStatus(MarkAllStatus(describe(error), success = false))
            }
        }
    }

    fun dismissMarkAllStatus() {
        markAllStatusJob?.cancel()
        state = state.copy(markAllStatus = null)
    }

    private fun showMarkAllStatus(status: MarkAllStatus) {
        state = state.copy(markAllStatus = status)
        markAllStatusJob?.cancel()
        markAllStatusJob = viewModelScope.launch {
            delay(4_000L)
            if (state.markAllStatus == status) state = state.copy(markAllStatus = null)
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
        releaseOneShotFiles()
        if (state.demo) {
            val messages = DemoData.messages(chat.id)
            state = state.copy(
                route = Route.Chat(chat.id, chat.title, chat.muted, chat.kind, chat.source),
                messages = messages,
                loadingMessages = false,
                chats = state.chats.map { if (it.id == chat.id) it.copy(unreadCount = 0) else it },
                draft = "",
                staged = emptyList(),
                viewOnce = false,
                participants = emptyList(),
            )
            return
        }
        // What this device already saw, painted before the request answers.
        val stored = cache?.messages?.get(chat.id).orEmpty()
        headFetchKey = null
        state = state.copy(
            route = Route.Chat(chat.id, chat.title, chat.muted, chat.kind, chat.source),
            messages = stored,
            loadingMessages = stored.isEmpty(),
            cursor = null,
            hasOlder = false,
            newestPageOldestMs = cache?.newestPageOldest?.get(chat.id),
            draft = "",
            staged = emptyList(),
            viewOnce = false,
            attachError = null,
            mediaNotice = null,
            failure = null,
            participants = emptyList(),
        )
        if (chat.kind == "group") {
            // The header's member count (later: the @-list and the profile
            // sheet). A failure is quiet: the header falls back to the
            // connection line, and the message load already reports failures.
            viewModelScope.launch {
                try {
                    val members = api.participants(chat.id)
                    if ((state.route as? Route.Chat)?.id != chat.id) return@launch
                    state = state.copy(participants = members)
                } catch (_: Exception) {
                    // Nothing to draw.
                }
            }
        }
        viewModelScope.launch {
            try {
                val page = api.messages(chat.id, limit = MESSAGE_PAGE_LIMIT)
                if ((state.route as? Route.Chat)?.id != chat.id) return@launch
                val merged = MessageCache.preserveOptimisticOnPage(
                    existing = state.messages,
                    page = page.messages,
                    olderThanMs = state.newestPageOldestMs,
                    now = System.currentTimeMillis(),
                )
                state = state.copy(
                    messages = merged,
                    newestPageOldestMs = MessageCache.pageOldestMs(page.messages)
                        ?: state.newestPageOldestMs,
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
            markChatReadNow(chat.id)
        }
    }

    /**
     * The open chat came back to the foreground: catch up the newest page and
     * refresh the read receipt, as the AppState `active` listener in
     * `chat/[id].tsx` does after a background/inactive pass. Best effort and
     * silent; the socket and delta sync remain the live path.
     */
    fun onChatResumed() {
        // Returning from the external viewer/player is the viewer close: drop
        // any one-shot view-once temp file before doing the catch-up refresh.
        releaseOneShotFiles()
        val route = state.route as? Route.Chat ?: return
        if (state.demo) return
        refreshNewestPage()
        viewModelScope.launch { markChatReadNow(route.id) }
    }

    /**
     * Pull just the newest page and merge it into the loaded log, as
     * `refreshNewestPage()` in `chat/[id].tsx`: the older pages the reader can
     * scroll back to stay untouched, and a failure is quiet because the next
     * focus retries.
     */
    private fun refreshNewestPage() {
        val route = state.route as? Route.Chat ?: return
        if (state.demo) return
        viewModelScope.launch {
            try {
                val page = api.messages(route.id, limit = MESSAGE_PAGE_LIMIT)
                if ((state.route as? Route.Chat)?.id != route.id) return@launch
                state = state.copy(
                    messages = MessageCache.mergeNewestPage(
                        existing = state.messages,
                        page = page.messages,
                    ),
                    newestPageOldestMs = MessageCache.pageOldestMs(page.messages)
                        ?: state.newestPageOldestMs,
                )
                rememberWorkspace()
            } catch (_: Exception) {
                // Best effort; the socket and delta sync remain the live path.
            }
        }
    }

    /**
     * If the inbox row knows a newer message than the loaded log, pull just the
     * newest page once for this row version, as the `staleHead` effect in
     * `chat/[id].tsx`. A failure clears the key so the next row move retries.
     */
    fun refreshStaleHead() {
        val route = state.route as? Route.Chat ?: return
        if (state.demo || state.loadingMessages) return
        val row = state.chats.firstOrNull { it.id == route.id } ?: return
        val newest = state.messages.lastOrNull()?.timestamp
        if (!isHeadStale(true, newest, row.lastMessageTimestamp, row.lastMessageAt)) return
        val key = headFetchKey(route.id, row.lastMessageTimestamp, row.lastMessageAt)
        if (headFetchKey == key) return
        headFetchKey = key
        viewModelScope.launch {
            try {
                val page = api.messages(route.id, limit = MESSAGE_PAGE_LIMIT)
                if ((state.route as? Route.Chat)?.id != route.id) return@launch
                state = state.copy(
                    messages = MessageCache.mergeNewestPage(
                        existing = state.messages,
                        page = page.messages,
                    ),
                    newestPageOldestMs = MessageCache.pageOldestMs(page.messages)
                        ?: state.newestPageOldestMs,
                )
                rememberWorkspace()
            } catch (_: Exception) {
                if (headFetchKey == key) headFetchKey = null
            }
        }
    }

    /** Mark the open chat read and clear its local unread count, quietly. */
    private suspend fun markChatReadNow(chatId: String) {
        try {
            api.markRead(chatId)
            state = state.copy(
                chats = state.chats.map { if (it.id == chatId) it.copy(unreadCount = 0) else it },
            )
            rememberWorkspace()
        } catch (_: Exception) {
            // The banner already explains why the unread badge is not clearing.
        }
    }

    fun back() {
        headFetchKey = null
        releaseOneShotFiles()
        state = state.copy(
            route = Route.Inbox,
            messages = emptyList(),
            newestPageOldestMs = null,
            highlightMessageId = null,
            failure = null,
            staged = emptyList(),
            viewOnce = false,
            attachError = null,
            mediaNotice = null,
        )
    }

    /** Older page, for the lazy list's top edge. */
    fun loadOlder() {
        val route = state.route as? Route.Chat ?: return
        val cursor = state.cursor ?: return
        if (state.loadingOlder || !state.hasOlder) return
        state = state.copy(loadingOlder = true)
        viewModelScope.launch {
            try {
                val page = api.messages(route.id, before = cursor, limit = MESSAGE_PAGE_LIMIT)
                state = state.copy(
                    messages = MessageCache.prependOlderPage(state.messages, page.messages),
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

    fun updateViewOnce(value: Boolean) {
        state = state.copy(viewOnce = value)
    }

    private suspend fun prepareForUpload(
        asset: UploadAsset,
        kind: String,
        convertImagesToJpeg: Boolean,
    ): UploadAsset = withContext(Dispatchers.Default) {
        prepareUploadAsset(
            asset = asset,
            kind = kind,
            convertImagesToJpeg = convertImagesToJpeg,
            converter = jpegConverter,
        )
    }

    private suspend fun uploadPreparedAsset(
        asset: UploadAsset,
        kind: String,
        viewOnce: Boolean = false,
        voiceNote: Boolean = false,
        convertImagesToJpeg: Boolean = false,
        onProgress: (Int) -> Unit = {},
    ): MediaRef {
        val prepared = prepareForUpload(asset, kind, convertImagesToJpeg)
        try {
            return api.uploadMedia(
                prepared,
                kind,
                viewOnce = viewOnce,
                voiceNote = voiceNote,
                width = prepared.width ?: asset.width,
                height = prepared.height ?: asset.height,
                durationMs = prepared.durationMs ?: asset.durationMs,
                onProgress = onProgress,
            )
        } finally {
            if (prepared.file.absolutePath != asset.file.absolutePath) prepared.file.delete()
        }
    }

    private fun convertImagesForSource(source: String?): Boolean =
        requiresJpegImageUpload(source, defaultChatCapabilities(source).mediaCaptions)

    /* ------------------------------------------------------------ attachments */

    /**
     * `pickImages()` lands here. The cap is checked synchronously against the
     * staged list before anything is staged, only the fitting prefix is
     * copied and staged, and the upload loop is serialized with every other
     * photo batch, as `uploadPhotos()` in `components/composer.tsx`: a batch
     * that arrives mid-upload queues behind it instead of being dropped or
     * starting a second loop. Photos keep the picker's MIME type; a provider
     * that reports none falls back to `image/jpeg`, exactly like `lib/media.ts`.
     */
    fun attachPhotos(uris: List<Uri>) {
        if (uris.isEmpty() || state.demo) return
        val batch = planPhotoBatch(uris, state.staged.size)
        if (batch.isEmpty()) return
        state = state.copy(attachError = null)
        if (state.offline) {
            // Offline picks keep the bytes locally for the outbox (markStagedLocal
            // equivalent); they upload when the connection returns.
            viewModelScope.launch {
                try {
                    val assets = withContext(Dispatchers.IO) {
                        batch.map { uri ->
                            readAsset(uri, "image/jpeg")
                                ?: throw ApiException(0, "invalid_response", "The attachment could not be read.")
                        }
                    }
                    var staged = state.staged
                    for (asset in assets) {
                        uploadSeq += 1
                        val key = "upload-$uploadSeq"
                        val item = StagedMedia(
                            key = key,
                            media = null,
                            name = asset.name,
                            kind = kindForMime(asset.type),
                            size = asset.file.length(),
                            upload = UploadState(UploadPhase.Done, 1f),
                            asset = asset,
                        )
                        staged = (staged + item).take(MAX_PHOTO_ATTACHMENTS)
                    }
                    state = state.copy(staged = staged)
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    state = state.copy(
                        attachError = error.message
                            ?: "The attachment could not be read.",
                    )
                }
            }
            return
        }
        beginUpload()
        viewModelScope.launch {
            try {
                // Copy every picked file first and put its chip in the strip
                // before the first upload starts, so each ring is visible for
                // the whole transfer instead of appearing at the end.
                val assets = withContext(Dispatchers.IO) {
                    batch.map { uri ->
                        readAsset(uri, "image/jpeg")
                            ?: throw ApiException(0, "invalid_response", "The attachment could not be read.")
                    }
                }
                val entries = assets.map { asset ->
                    uploadSeq += 1
                    val key = "upload-$uploadSeq"
                    val item = StagedMedia(
                        key = key,
                        media = null,
                        name = asset.name,
                        kind = kindForMime(asset.type),
                        size = asset.file.length(),
                        upload = UPLOAD_START,
                    )
                    state = state.copy(
                        staged = (state.staged + item).take(MAX_PHOTO_ATTACHMENTS),
                    )
                    item to asset
                }
                uploadQueue.run {
                    for ((item, asset) in entries) {
                        state = state.copy(uploadProgress = 0)
                        var keepLocal = false
                        try {
                            val media = uploadPreparedAsset(
                                asset = asset,
                                kind = item.kind,
                                viewOnce = false,
                                convertImagesToJpeg = convertImagesForSource((state.route as? Route.Chat)?.source),
                            ) { percent ->
                                viewModelScope.launch {
                                    applyUpload(item.key, UploadEvent.Progress(percent))
                                    if (state.uploading) state = state.copy(uploadProgress = percent)
                                }
                            }
                            applyUpload(item.key, UploadEvent.Done, media)
                        } catch (error: CancellationException) {
                            throw error
                        } catch (error: Exception) {
                            if (isNetworkFailure(error)) {
                                // The bytes stay on the phone; the outbox uploads when back.
                                markStagedLocal(item.key, asset)
                                keepLocal = true
                            } else {
                                val message = error.message
                                    ?: "The attachment did not upload. It is still attached; try again."
                                applyUpload(item.key, UploadEvent.Failed(message))
                                state = state.copy(attachError = message)
                            }
                        } finally {
                            if (!keepLocal) {
                                withContext(Dispatchers.IO) { asset.file.delete() }
                            }
                        }
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                state = state.copy(
                    attachError = error.message
                        ?: "The attachment did not upload. It is still attached; try again.",
                )
            } finally {
                endUpload()
            }
        }
    }

    /** An upload hit a dead network: keep the local file for the outbox. */
    private fun markStagedLocal(key: String, asset: UploadAsset) {
        state = state.copy(
            staged = state.staged.map { item ->
                if (item.key != key) item
                else item.copy(
                    asset = asset,
                    media = null,
                    upload = UploadState(UploadPhase.Done, 1f),
                    size = asset.file.length(),
                )
            },
        )
    }

    /**
     * `pickDocument()` / `pickAudio()` land here. Each URI is copied to the
     * cache, uploaded on its own so the bar shows real per-file progress, then
     * staged for the send button. A provider that reports no MIME type falls
     * back to `application/octet-stream`, exactly like `lib/media.ts`. Unlike
     * the photo path, a pick is still refused while another upload runs.
     */
    fun attachFiles(uris: List<Uri>) = attachFile(uris)

    fun removeStaged(key: String) {
        val next = state.staged.filterNot { it.key == key }
        state = state.copy(
            staged = next,
            viewOnce = if (next.isEmpty()) false else state.viewOnce,
        )
    }

    /** Feed one event to a staged item through the pure upload reducer. */
    private fun applyUpload(key: String, event: UploadEvent, media: MediaRef? = null) {
        state = state.copy(
            staged = state.staged.map { item ->
                if (item.key != key) {
                    item
                } else {
                    item.copy(
                        upload = uploadReducer(item.upload, event),
                        media = media ?: item.media,
                    )
                }
            },
        )
    }

    /**
     * Mark one upload batch active; [UiState.uploading] clears only when every
     * queued batch has settled, as `beginUpload` / `endUpload` in
     * `components/composer.tsx`.
     */
    private fun beginUpload() {
        pendingUploads += 1
        state = state.copy(uploading = true)
    }

    private fun endUpload() {
        pendingUploads = (pendingUploads - 1).coerceAtLeast(0)
        if (pendingUploads == 0) state = state.copy(uploading = false, uploadProgress = 0)
    }

    private fun attachFile(uris: List<Uri>) {
        if (uris.isEmpty() || state.uploading || state.demo) return
        state = state.copy(attachError = null, uploadProgress = 0)
        if (state.offline) {
            viewModelScope.launch {
                try {
                    val assets = withContext(Dispatchers.IO) {
                        uris.map { uri ->
                            readAsset(uri, null)
                                ?: throw ApiException(0, "invalid_response", "The attachment could not be read.")
                        }
                    }
                    for (asset in assets) {
                        uploadSeq += 1
                        val key = "upload-$uploadSeq"
                        val item = StagedMedia(
                            key = key,
                            media = null,
                            name = asset.name,
                            kind = kindForMime(asset.type),
                            size = asset.file.length(),
                            upload = UploadState(UploadPhase.Done, 1f),
                            asset = asset,
                        )
                        state = state.copy(
                            staged = stripAfterNonPhotoLanded(state.staged + item, key) { it.key },
                        )
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    state = state.copy(
                        attachError = error.message
                            ?: "The attachment could not be read.",
                    )
                }
            }
            return
        }
        beginUpload()
        viewModelScope.launch {
            try {
                // Copy every picked file first and put its chip in the strip
                // before the first upload starts, so each ring is visible for
                // the whole transfer instead of appearing at the end.
                val assets = withContext(Dispatchers.IO) {
                    uris.map { uri ->
                        readAsset(uri, null)
                            ?: throw ApiException(0, "invalid_response", "The attachment could not be read.")
                    }
                }
                val entries = assets.map { asset ->
                    uploadSeq += 1
                    val key = "upload-$uploadSeq"
                    val item = StagedMedia(
                        key = key,
                        media = null,
                        name = asset.name,
                        kind = kindForMime(asset.type),
                        size = asset.file.length(),
                        upload = UPLOAD_START,
                    )
                    state = state.copy(staged = state.staged + item)
                    item to asset
                }
                for ((item, asset) in entries) {
                    var keepLocal = false
                    try {
                        val media = uploadPreparedAsset(
                            asset = asset,
                            kind = item.kind,
                            viewOnce = false,
                            convertImagesToJpeg = convertImagesForSource((state.route as? Route.Chat)?.source),
                        ) { percent ->
                            viewModelScope.launch {
                                applyUpload(item.key, UploadEvent.Progress(percent))
                                if (state.uploading) state = state.copy(uploadProgress = percent)
                            }
                        }
                        applyUpload(item.key, UploadEvent.Done, media)
                        // A non-photo attachment is one per message: it
                        // replaces the strip once it lands, as in composer.tsx.
                        state = state.copy(
                            staged = stripAfterNonPhotoLanded(state.staged, item.key) { it.key },
                        )
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Exception) {
                        if (isNetworkFailure(error)) {
                            markStagedLocal(item.key, asset)
                            keepLocal = true
                            state = state.copy(
                                staged = stripAfterNonPhotoLanded(state.staged, item.key) { it.key },
                            )
                        } else {
                            val message = error.message
                                ?: "The attachment did not upload. It is still attached; try again."
                            applyUpload(item.key, UploadEvent.Failed(message))
                            state = state.copy(attachError = message)
                        }
                    } finally {
                        if (!keepLocal) {
                            withContext(Dispatchers.IO) { asset.file.delete() }
                        }
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                state = state.copy(
                    attachError = error.message
                        ?: "The attachment did not upload. It is still attached; try again.",
                )
            } finally {
                endUpload()
            }
        }
    }

    /** Copy a `content://` pick to the cache so it has a length to report. */
    private fun readAsset(uri: Uri, fallbackMime: String?): UploadAsset? {
        val app = getApplication<Application>()
        val resolver = app.contentResolver
        val type = resolver.getType(uri)?.takeIf { it.isNotBlank() }
            ?: fallbackMime
            ?: "application/octet-stream"
        var picked: String? = null
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) picked = cursor.getString(0)
            }
        } catch (_: Exception) {
            // A provider without a display name still has bytes.
        }
        val name = picked?.takeIf { it.isNotBlank() }
            ?: "attachment-${System.currentTimeMillis()}.${dev.ppipac.spike.data.extensionFor(type)}"
        val directory = File(app.cacheDir, "uploads").apply { mkdirs() }
        val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_").takeLast(60).ifEmpty { "attachment" }
        val target = File(directory, "${System.currentTimeMillis()}-$safe")
        return try {
            val input = resolver.openInputStream(uri) ?: return null
            input.use { source -> target.outputStream().use { sink -> source.copyTo(sink) } }
            UploadAsset(target, name, type, size = target.length())
        } catch (error: Exception) {
            target.delete()
            throw error
        }
    }

    /** App-private cache root holding the shared and one-shot media folders. */
    private fun cacheRoot(): File = getApplication<Application>().cacheDir

    /**
     * `releaseAllOneShot()` from `components/media-view.tsx`: delete every
     * one-shot view-once temp file once its viewer/player is done. Called when
     * the chat resumes after an external viewer, when leaving/opening a chat,
     * and before the next download.
     */
    private fun releaseOneShotFiles() {
        if (oneShotFiles.isEmpty()) return
        val files = oneShotFiles.toList()
        oneShotFiles.clear()
        val root = cacheRoot()
        files.forEach { api.discardMediaDownload(it, root) }
    }

    /**
     * `purgeMediaCache()` on logout / account switch / vault lock: drop both
     * media cache folders and cancel in-flight downloads.
     */
    private fun clearMediaCaches() {
        oneShotFiles.clear()
        api.purgeMediaCache(cacheRoot())
    }

    /**
     * Download the attachment and hand it to the platform, mirroring
     * `openFile()` in `components/media-view.tsx`. A view-once message spends
     * its one view only here, and only when the bubble was still unopened.
     */
    fun openMedia(message: Message) {
        val media = message.media ?: return
        if (state.downloadingMedia != null || state.demo) return
        // A new open releases any previous one-shot file before downloading,
        // exactly like openFile()'s releaseAllOneShot().
        releaseOneShotFiles()
        val viewed = message.viewedAt != null
        // Frozen at tap time, as `viewerRequest` in media-view.tsx: the one
        // deliberate tap is a single `open=1` commit, never a reveal.
        val reveal = needsReveal(
            viewOnce = message.viewOnce,
            viewed = viewed,
            opened = false,
            revealed = false,
            keepViewOnce = KEEP_VIEW_ONCE_DEFAULT,
        )
        val open = message.viewOnce && !viewed
        val ephemeral = isEphemeralDownload(media, reveal = reveal, open = open)
        state = state.copy(downloadingMedia = media.id, downloadProgress = 0f, mediaNotice = null)
        viewModelScope.launch {
            var lastPercent = -1
            try {
                val file = api.downloadMedia(media, cacheRoot(), reveal = reveal, open = open) { fraction ->
                    val percent = (fraction * 100).toInt()
                    if (percent != lastPercent) {
                        lastPercent = percent
                        viewModelScope.launch {
                            if (state.downloadingMedia == media.id) {
                                state = state.copy(downloadProgress = fraction)
                            }
                        }
                    }
                }
                if (ephemeral) oneShotFiles.add(file)
                if (open) recordView(message)
                if (media.kind == "video") {
                    // `playMediaFile()`: a clip goes to something that actually
                    // plays it, and a sheet fallback is reported, never passed
                    // off as playback.
                    if (playDownloaded(file, media.mimeType) == PlaybackTarget.Sheet) {
                        state = state.copy(
                            mediaNotice = "This build has no video player — the file opened in the share sheet.",
                        )
                    }
                } else {
                    openDownloaded(file, media.mimeType)
                }
            } catch (error: Exception) {
                val reason = error.message ?: "The media could not be opened."
                if (message.viewOnce && isAlreadyViewedError(reason)) {
                    markViewedLocally(message.id)
                    state = state.copy(mediaNotice = "Already viewed.")
                } else {
                    state = state.copy(mediaNotice = reason)
                }
            } finally {
                state = state.copy(downloadingMedia = null, downloadProgress = 0f)
            }
        }
    }

    /**
     * `recordView()`: the bytes were served, so the one view is spent. Patch
     * the local bubble first (even offline the bubble turns into Already
     * viewed), then send the receipt unless the request was offline.
     */
    private fun recordView(message: Message) {
        if (!message.viewOnce || message.viewedAt != null) return
        markViewedLocally(message.id)
        if (state.offline) return
        viewModelScope.launch {
            try {
                api.markViewed(message.id)
            } catch (error: Exception) {
                state = state.copy(mediaNotice = describe(error))
            }
        }
    }

    /** Patch one message's `viewed_at` in the loaded thread and the cache. */
    private fun markViewedLocally(messageId: String) {
        val at = java.time.Instant.now().toString()
        state = state.copy(
            messages = state.messages.map {
                if (it.id == messageId && it.viewedAt == null) it.copy(viewedAt = at) else it
            },
        )
        rememberWorkspace()
    }

    private fun openDownloaded(file: File, mimeType: String) {
        val app = getApplication<Application>()
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, mimeType.ifBlank { "application/octet-stream" })
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            app.startActivity(
                Intent.createChooser(view, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (_: ActivityNotFoundException) {
            state = state.copy(mediaNotice = "No app on this device can open that file.")
        }
    }

    /**
     * `playMediaFile()` on Android: a downloaded clip goes to the system player
     * with a `VIEW` intent on the cached copy, and the share sheet is only the
     * fallback when no app accepts it. Null means even the sheet could not open.
     */
    private fun playDownloaded(file: File, mimeType: String): PlaybackTarget? {
        val app = getApplication<Application>()
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, mimeType.ifBlank { "video/*" })
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            app.startActivity(view)
            PlaybackTarget.Player
        } catch (_: ActivityNotFoundException) {
            shareDownloaded(file, mimeType)
        }
    }

    /** `shareFile()`: a real hand-over, but it is not playback. */
    private fun shareDownloaded(file: File, mimeType: String): PlaybackTarget? {
        val app = getApplication<Application>()
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND)
            .setType(mimeType.ifBlank { "application/octet-stream" })
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return try {
            app.startActivity(
                Intent.createChooser(send, "Play video").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            PlaybackTarget.Sheet
        } catch (_: ActivityNotFoundException) {
            state = state.copy(mediaNotice = "No app on this device can open that file.")
            null
        }
    }

    /* ----------------------------------------------------------------- pin */

    private fun findCachedMessage(messageId: String): Message? {
        val route = state.route as? Route.Chat
        if (route != null) {
            state.messages.firstOrNull { it.id == messageId }?.let { return it }
        }
        val workspace = cache ?: return null
        for (page in workspace.messages.values) {
            page.firstOrNull { it.id == messageId }?.let { return it }
        }
        return null
    }

    private fun patchPinFieldsLocal(
        chatId: String,
        messageId: String,
        pinnedAt: String?,
        pinnedUntil: String?,
        pinnedBy: String?,
    ) {
        fun patch(message: Message): Message =
            if (message.id == messageId) {
                message.copy(pinnedAt = pinnedAt, pinnedUntil = pinnedUntil, pinnedBy = pinnedBy)
            } else {
                message
            }
        val route = state.route as? Route.Chat
        if (route?.id == chatId) {
            state = state.copy(messages = state.messages.map(::patch))
        }
        val cached = cache?.messages?.get(chatId)
        if (cached != null) {
            cache = cache?.copy(messages = cache!!.messages + (chatId to cached.map(::patch)))
        }
    }

    private fun setChatPins(
        chatId: String,
        updater: (List<PinnedMessageSummary>) -> List<PinnedMessageSummary>,
    ) {
        var changed = false
        val next = state.chats.map { row ->
            if (row.id != chatId) return@map row
            val updated = updater(row.pinnedMessages)
            if (updated == row.pinnedMessages) return@map row
            changed = true
            row.copy(pinnedMessages = updated)
        }
        if (changed) state = state.copy(chats = next)
    }

    private fun scheduleHighlightClear(messageId: String) {
        highlightJob?.cancel()
        highlightJob = viewModelScope.launch {
            delay(3_200L)
            if (state.highlightMessageId == messageId) {
                state = state.copy(highlightMessageId = null)
            }
        }
    }

    /** Jump to a pinned message: scroll/highlight a loaded row or fetch context once. */
    fun jumpToPinnedMessage(messageId: String) {
        if (messageId.isEmpty()) return
        val route = state.route as? Route.Chat ?: return
        val loaded = state.messages.any { it.id == messageId }
        if (loaded) {
            state = state.copy(highlightMessageId = messageId)
            scheduleHighlightClear(messageId)
            return
        }
        if (pinJumpAttempt == messageId) return
        pinJumpAttempt = messageId
        viewModelScope.launch {
            try {
                val context = api.messageContext(messageId, 25, 25)
                if ((state.route as? Route.Chat)?.id != route.id) return@launch
                val merged = MessageCache.mergeNewestPage(
                    existing = state.messages,
                    page = context.before + context.message + context.after,
                )
                state = state.copy(messages = merged, highlightMessageId = messageId)
                rememberWorkspace()
                scheduleHighlightClear(messageId)
            } catch (_: Exception) {
                if ((state.route as? Route.Chat)?.id == route.id) {
                    state = state.copy(failure = "That pinned message is no longer available.")
                }
            } finally {
                if (pinJumpAttempt == messageId) pinJumpAttempt = null
            }
        }
    }

    /** Pin or unpin one message with an optimistic cache + banner update. */
    private fun applyPinChange(
        messageId: String,
        durationSeconds: Int?,
        knownMessage: Message? = null,
        knownSummary: PinnedMessageSummary? = null,
    ) {
        if (messageId.isEmpty() || !pinBusyIds.add(messageId)) return
        val pinning = durationSeconds != null
        val route = state.route as? Route.Chat
        val chatId = knownMessage?.chatId ?: route?.id
        if (chatId == null) {
            pinBusyIds.remove(messageId)
            return
        }
        if (state.offline) {
            pinBusyIds.remove(messageId)
            state = state.copy(failure = offlineCopy(OfflineAction.Pin))
            return
        }
        val base = knownMessage ?: findCachedMessage(messageId)
        val cachedBase = base?.let { findCachedMessage(messageId) ?: it }
        val previousSummary = state.chats.firstOrNull { it.id == chatId }?.pinnedMessages
            ?.firstOrNull { it.id == messageId } ?: knownSummary
        val previousFields = Triple(cachedBase?.pinnedAt, cachedBase?.pinnedUntil, cachedBase?.pinnedBy)
        val now = System.currentTimeMillis()
        val optimisticFields: Triple<String?, String?, String?>
        var optimisticSummary: PinnedMessageSummary? = null
        if (pinning && durationSeconds != null) {
            if (cachedBase == null) {
                pinBusyIds.remove(messageId)
                state = state.copy(failure = "This message can't be pinned.")
                return
            }
            val pinnedAt = java.time.Instant.ofEpochMilli(now).toString()
            val pinnedUntil = java.time.Instant.ofEpochMilli(now + durationSeconds * 1000L).toString()
            val pinnedBy = state.userId
            optimisticFields = Triple(pinnedAt, pinnedUntil, pinnedBy)
            optimisticSummary = pinnedSummaryForMessage(
                cachedBase.copy(pinnedAt = pinnedAt, pinnedUntil = pinnedUntil, pinnedBy = pinnedBy),
                now,
            )
        } else {
            optimisticFields = Triple(null, null, null)
        }
        if (cachedBase != null) {
            patchPinFieldsLocal(chatId, messageId, optimisticFields.first, optimisticFields.second, optimisticFields.third)
        }
        if (pinning && optimisticSummary != null) {
            val summary = optimisticSummary
            setChatPins(chatId) { pins -> upsertPinnedSummary(pins, summary, now) }
        } else {
            setChatPins(chatId) { pins -> removePinnedSummary(pins, messageId) }
        }
        rememberWorkspace()
        viewModelScope.launch {
            try {
                val saved = if (pinning && durationSeconds != null) {
                    api.pinMessage(messageId, durationSeconds)
                } else {
                    api.unpinMessage(messageId)
                }
                patchPinFieldsLocal(chatId, messageId, saved.pinnedAt, saved.pinnedUntil, saved.pinnedBy)
                val savedAt = System.currentTimeMillis()
                val savedSummary = if (isMessagePinned(saved, savedAt)) {
                    pinnedSummaryForMessage(saved, savedAt)
                } else {
                    null
                }
                setChatPins(chatId) { pins ->
                    val cleaned = removePinnedSummary(pins, messageId)
                    if (savedSummary != null) upsertPinnedSummary(cleaned, savedSummary, savedAt) else cleaned
                }
                rememberWorkspace()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (cachedBase != null) {
                    patchPinFieldsLocal(chatId, messageId, previousFields.first, previousFields.second, previousFields.third)
                }
                val createdAt = System.currentTimeMillis()
                setChatPins(chatId) { pins ->
                    val cleaned = removePinnedSummary(pins, messageId)
                    if (previousSummary != null && isPinActive(previousSummary.pinnedUntil, createdAt)) {
                        upsertPinnedSummary(cleaned, previousSummary, createdAt)
                    } else {
                        cleaned
                    }
                }
                state = state.copy(failure = pinErrorMessage(error, unpin = !pinning))
                rememberWorkspace()
            } finally {
                pinBusyIds.remove(messageId)
            }
        }
    }

    /** Pin a message for one of the allowed durations (default 7 days). */
    fun pinMessage(message: Message, durationSeconds: Int = PIN_DURATION_7D) {
        applyPinChange(message.id, durationSeconds, message)
    }

    /** Unpin a message from the banner or action sheet. */
    fun unpinPinned(pin: PinnedMessageSummary) {
        applyPinChange(pin.id, null, null, pin)
    }

    /** Unpin a message row from the action sheet. */
    fun unpinMessage(message: Message) {
        applyPinChange(message.id, null, message)
    }

    /** Whether the current chat/source advertises the pin capability. */
    fun canPin(message: Message): Boolean =
        canPinMessage(defaultChatCapabilities((state.route as? Route.Chat)?.source).pin, message)

    /* ----------------------------------------------------------------- chat */

    fun send() {
        val route = state.route as? Route.Chat ?: return
        val ready = state.stagedReady
        val trimmed = state.draft.trim()
        val firstKind = ready.firstOrNull()?.let { item ->
            item.media?.kind ?: dev.ppipac.spike.data.kindForMime(item.asset?.type ?: "")
        }
        val markViewOnce = state.viewOnce &&
            route.source == "whatsapp" &&
            (firstKind == "image" || firstKind == "video" || firstKind == "audio")
        val composed = if (ready.isEmpty()) {
            if (trimmed.isEmpty()) emptyList()
            else listOf(ComposedSendBody(trimmed, null, null, "text", false))
        } else {
            ready.mapIndexed { index, item ->
                val media = item.media
                val asset = if (media == null) item.asset else null
                ComposedSendBody(
                    text = if (index == 0) trimmed.ifEmpty { null } else null,
                    media = media,
                    asset = asset,
                    kind = media?.kind
                        ?: dev.ppipac.spike.data.kindForMime(asset?.type ?: ""),
                    viewOnce = index == 0 && markViewOnce,
                )
            }
        }
        if (composed.isEmpty()) return
        if (state.demo) {
            val message = Message(
                id = "demo-sent-${pending++}",
                chatId = route.id,
                senderId = "me",
                senderName = null,
                direction = "outgoing",
                kind = composed.first().kind,
                text = composed.first().text,
                timestamp = java.time.Instant.now().toString(),
                status = "sent",
                deleted = false,
            )
            state = state.copy(draft = "", viewOnce = false, messages = state.messages + message)
            patchChatPreview(message)
            return
        }
        val plans = composed.mapIndexedNotNull { _, body ->
            val clientId = MessageCache.createClientId()
            val localMarker = body.asset?.let { asset ->
                encodeOutboxLocalMediaMarker(
                    OutboxLocalMediaMarker(
                        uri = asset.file.path,
                        name = asset.name,
                        mime = asset.type,
                        kind = body.kind,
                        viewOnce = body.viewOnce,
                        width = asset.width,
                        height = asset.height,
                        durationMs = asset.durationMs,
                        size = asset.size ?: asset.file.length(),
                    ),
                )
            }
            val probeMedia = body.media?.id?.let { listOf(it) }
                ?: localMarker?.let { listOf(it) }
            val duplicate = dev.ppipac.spike.data.findDuplicateOutgoingSend(
                state.messages,
                clientId,
                body.text,
                probeMedia,
            )
            if (duplicate != null) {
                state = state.copy(
                    failure = "This message is already in the chat — showing the original.",
                )
                null
            } else {
                SendPlan(body, clientId)
            }
        }
        if (plans.isEmpty()) {
            if (state.failure == "This message is already in the chat — showing the original.") {
                state = state.copy(draft = "", staged = emptyList(), viewOnce = false)
            }
            return
        }
        val localIds = plans.map { "local:${pending++}" }
        val optimistic = plans.mapIndexed { index, plan ->
            val body = plan.body
            val localMarker = body.asset?.let { asset ->
                encodeOutboxLocalMediaMarker(
                    OutboxLocalMediaMarker(
                        uri = asset.file.path,
                        name = asset.name,
                        mime = asset.type,
                        kind = body.kind,
                        viewOnce = body.viewOnce,
                        width = asset.width,
                        height = asset.height,
                        durationMs = asset.durationMs,
                        size = asset.size ?: asset.file.length(),
                    ),
                )
            }
            Message(
                id = localIds[index],
                chatId = route.id,
                senderId = "me",
                senderName = null,
                direction = "outgoing",
                kind = body.kind,
                text = body.text,
                timestamp = java.time.Instant.now().toString(),
                status = "pending",
                deleted = false,
                media = body.media,
                viewOnce = body.viewOnce,
                pending = true,
                clientId = plan.clientId,
                pendingMediaId = body.media?.id
                    ?: localMarker
                    ?: if (body.asset != null) "outbox:${plan.clientId}" else null,
            )
        }
        val durableQueue = state.offline || plans.any { it.body.asset != null }
        var nextChats = state.chats
        optimistic.forEach { message ->
            nextChats = MessageCache.applyMessageToChats(nextChats, message, route.id)
        }
        state = if (durableQueue) {
            state.copy(
                attachError = null,
                failure = null,
                chats = nextChats,
                messages = state.messages + optimistic,
            )
        } else {
            state.copy(
                draft = "",
                staged = emptyList(),
                viewOnce = false,
                attachError = null,
                failure = null,
                chats = nextChats,
                messages = state.messages + optimistic,
            )
        }
        rememberWorkspace()
        if (durableQueue) {
            /*
             * Offline (or local, not-yet-uploaded) sends persist the message
             * and media copies in the outbox before the composer clears its
             * draft; the runner uploads/sends now if online or on reconnect.
             */
            viewModelScope.launch {
                sendQueue.run(route.id) {
                    var failed = false
                    for ((index, plan) in plans.withIndex()) {
                        val localId = localIds[index]
                        val body = plan.body
                        try {
                            val user = outboxUserId ?: state.userId
                                ?: throw Exception("No session token.")
                            val convertJpeg = convertImagesForSource(route.source)
                            var preparedTemp: File? = null
                            val mediaInput = try {
                                body.asset?.let { asset ->
                                    val prepared = prepareForUpload(asset, body.kind, convertJpeg)
                                    if (prepared.file.absolutePath != asset.file.absolutePath) {
                                        preparedTemp = prepared.file
                                    }
                                    OutboxMediaInput(
                                        asset = prepared,
                                        kind = body.kind,
                                        fileName = prepared.name,
                                        mime = prepared.type,
                                        viewOnce = body.viewOnce,
                                        sizeBytes = prepared.file.length(),
                                        width = prepared.width ?: asset.width,
                                        height = prepared.height ?: asset.height,
                                        durationMs = prepared.durationMs ?: asset.durationMs,
                                        convertImagesToJpeg = convertJpeg && body.kind == "image",
                                    )
                                } ?: body.media?.let { media ->
                                    OutboxMediaInput(
                                        uploadedMediaId = media.id,
                                        mediaRef = media,
                                        kind = media.kind,
                                        fileName = media.fileName,
                                        mime = media.mimeType,
                                        viewOnce = body.viewOnce || media.viewOnce,
                                        sizeBytes = media.sizeBytes,
                                        width = media.width,
                                        height = media.height,
                                        durationMs = media.durationMs,
                                    )
                                }
                            } catch (error: Exception) {
                                preparedTemp?.delete()
                                throw error
                            }
                            val result = try {
                                outboxStore.enqueueEntry(
                                userId = user,
                                input = OutboxEntryInput(
                                    clientId = plan.clientId,
                                    userId = user,
                                    chatId = route.id,
                                    body = OutboxMessageBody(
                                        clientId = plan.clientId,
                                        text = body.text,
                                        viewOnce = body.viewOnce.takeIf { it },
                                    ),
                                    optimisticId = localId,
                                ),
                                mediaInputs = mediaInput?.let { listOf(it) } ?: emptyList(),
                                    options = dev.ppipac.spike.data.EnqueueOptions(
                                        now = System.currentTimeMillis(),
                                        messages = state.messages,
                                    ),
                                )
                            } finally {
                                preparedTemp?.delete()
                            }
                            if (result.reason != null) {
                                throw Exception(
                                    "Too many messages are waiting to send. Send or delete some first.",
                                )
                            }
                            if (result.duplicate != null && result.entry == null) {
                                patchSettledLog(route.id) { messages ->
                                    messages.filterNot { it.id == localId }
                                }
                            }
                        } catch (error: CancellationException) {
                            throw error
                        } catch (error: Exception) {
                            failed = true
                            val open = patchSettledLog(route.id) { messages ->
                                messages.map {
                                    if (it.id == localId) {
                                        MessageCache.markFailed(it).copy(
                                            rawMetadata = dev.ppipac.spike.data.outboxSendErrorMetadata(
                                                error,
                                                System.currentTimeMillis(),
                                            ),
                                        )
                                    } else {
                                        it
                                    }
                                }
                            }
                            state = state.copy(
                                failure = describe(error).ifEmpty {
                                    "Couldn't save the message on this device. Try again."
                                },
                            )
                            if (open) rememberWorkspace()
                        }
                    }
                    if (!failed) {
                        state = state.copy(
                            draft = "",
                            staged = emptyList(),
                            viewOnce = false,
                            attachError = null,
                            failure = null,
                        )
                        rememberWorkspace()
                    }
                    if (outboxUnlocked && outboxUserId != null) {
                        runCatching { outboxRunner.kick(ignoreBackoff = false) }
                    }
                    refreshOutboxState()
                }
            }
            return
        }
        /*
         * The optimistic rows are on screen now. The network requests wait
         * behind this chat's queue, body after body, as the composer hands
         * every body to the chained `sendQueueRef` in `chat/[id].tsx`. Every
         * body is sent and settles independently (`Promise.allSettled`): a
         * failure marks only its own row and the bodies after it still go out.
         */
        viewModelScope.launch {
            sendQueue.run(route.id) {
                for ((index, plan) in plans.withIndex()) {
                    val localId = localIds[index]
                    val body = plan.body
                    try {
                        val stored = api.send(
                            route.id,
                            body.text,
                            body.media?.id,
                            viewOnce = body.viewOnce,
                            clientId = plan.clientId,
                        )
                        patchChatPreview(stored)
                        if (patchSettledLog(route.id) { messages ->
                                MessageCache.replaceOptimistic(messages, localId, stored)
                            }) {
                            rememberWorkspace()
                        }
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Exception) {
                        val open = patchSettledLog(route.id) { messages ->
                            messages.map {
                                if (it.id == localId) MessageCache.markFailed(it) else it
                            }
                        }
                        if (open) {
                            state = state.copy(
                                failure = if (isNetworkFailure(error)) {
                                    offlineCopy(OfflineAction.SendMessage)
                                } else {
                                    describe(error)
                                },
                            )
                            rememberWorkspace()
                        }
                    }
                }
            }
        }
    }

    /** Retry one failed row, the button RN draws on a failed outgoing message. */
    fun retryMessage(id: String) {
        val message = state.messages.firstOrNull {
            it.id == id && MessageCache.canRetryMessage(it)
        } ?: return
        retry(message)
    }

    /** Re-send one failed row; outbox entries requeue, local markers re-enqueue. */
    private fun retry(message: Message) {
        val route = state.route as? Route.Chat ?: return
        val outboxEntry = message.clientId?.let {
            findOutboxEntryByClientId(state.outboxEntries, it)
        }
        if (outboxEntry != null) {
            state = state.copy(
                messages = MessageCache.patchMessageInPlace(
                    messages = state.messages,
                    targetId = message.id,
                    targetClientId = message.clientId,
                    onlyStatuses = setOf("failed", "pending"),
                ) { item ->
                    item.copy(status = "pending", pending = true, failed = false, rawMetadata = null)
                },
                failure = null,
            )
            rememberWorkspace()
            viewModelScope.launch {
                runCatching { outboxRunner.retryEntry(outboxEntry.id) }
                refreshOutboxState()
            }
            return
        }
        val fallbackKind = when (message.kind) {
            "voice" -> "audio"
            "image", "video", "audio", "document", "sticker" -> message.kind
            else -> "image"
        }
        val localMarker = decodeOutboxLocalMediaMarker(
            message.pendingMediaId,
            OutboxLocalMediaMarkerFallback(
                kind = fallbackKind,
                viewOnce = message.viewOnce,
                voiceNote = message.kind == "voice",
            ),
        )
        if (localMarker != null) {
            val clientId = message.clientId ?: MessageCache.createClientId()
            state = state.copy(
                messages = MessageCache.patchMessageInPlace(
                    messages = state.messages,
                    targetId = message.id,
                    targetClientId = message.clientId,
                    onlyStatuses = setOf("failed", "pending"),
                ) { item ->
                    item.copy(
                        status = "pending",
                        pending = true,
                        failed = false,
                        clientId = item.clientId ?: clientId,
                        rawMetadata = null,
                    )
                },
                failure = null,
            )
            rememberWorkspace()
            viewModelScope.launch {
                sendQueue.run(route.id) {
                    try {
                        val user = outboxUserId ?: state.userId
                            ?: throw Exception("No session token.")
                        val baseInput = outboxLocalMediaInput(localMarker, message.viewOnce)
                        val convertJpeg = convertImagesForSource(route.source)
                        val baseAsset = baseInput.asset
                        var preparedTemp: File? = null
                        val input = if (baseAsset != null) {
                            val prepared = prepareForUpload(baseAsset, baseInput.kind, convertJpeg)
                            if (prepared.file.absolutePath != baseAsset.file.absolutePath) {
                                preparedTemp = prepared.file
                            }
                            baseInput.copy(
                                asset = prepared,
                                fileName = prepared.name,
                                mime = prepared.type,
                                sizeBytes = prepared.file.length(),
                                width = prepared.width ?: baseInput.width,
                                height = prepared.height ?: baseInput.height,
                                durationMs = prepared.durationMs ?: baseInput.durationMs,
                                convertImagesToJpeg = convertJpeg && baseInput.kind == "image",
                            )
                        } else {
                            baseInput
                        }
                        val result = try {
                            outboxStore.enqueueEntry(
                                userId = user,
                                input = OutboxEntryInput(
                                    clientId = clientId,
                                    userId = user,
                                    chatId = route.id,
                                    body = OutboxMessageBody(
                                        clientId = clientId,
                                        text = message.text,
                                        viewOnce = message.viewOnce.takeIf { it },
                                    ),
                                    optimisticId = message.id,
                                ),
                                mediaInputs = listOf(input),
                                options = dev.ppipac.spike.data.EnqueueOptions(
                                    now = System.currentTimeMillis(),
                                    messages = state.messages,
                                ),
                            )
                        } finally {
                            preparedTemp?.delete()
                        }
                        if (result.reason != null) {
                            throw Exception(
                                "Too many messages are waiting to send. Send or delete some first.",
                            )
                        }
                        if (outboxUnlocked && outboxUserId != null) {
                            runCatching { outboxRunner.kick(ignoreBackoff = false) }
                        }
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Exception) {
                        val open = patchSettledLog(route.id) { messages ->
                            MessageCache.patchMessageInPlace(
                                messages = messages,
                                targetId = message.id,
                                targetClientId = message.clientId,
                                onlyStatuses = setOf("pending", "failed"),
                            ) { MessageCache.markFailed(it) }
                        }
                        if (open) {
                            state = state.copy(failure = describe(error))
                            rememberWorkspace()
                        }
                    }
                    refreshOutboxState()
                }
            }
            return
        }
        if (state.offline) {
            // Keep the failed bubble as it is; the text is still there to
            // retry once the connection is back (`chat/[id].tsx`).
            state = state.copy(failure = offlineCopy(OfflineAction.SendMessage))
            return
        }
        // Retry carries the original idempotency key, so if the first attempt
        // actually reached the server the answer is that row, not a duplicate.
        val clientId = message.clientId ?: MessageCache.createClientId()
        state = state.copy(
            messages = MessageCache.patchMessageInPlace(
                messages = state.messages,
                targetId = message.id,
                targetClientId = message.clientId,
            ) {
                MessageCache.markRetrying(it).copy(clientId = it.clientId ?: clientId)
            },
            failure = null,
        )
        viewModelScope.launch {
            sendQueue.run(route.id) {
                try {
                    val stored = api.send(
                        route.id,
                        message.text,
                        message.media?.id,
                        viewOnce = message.viewOnce,
                        clientId = clientId,
                    )
                    patchChatPreview(stored)
                    if (patchSettledLog(route.id) { messages ->
                            MessageCache.replaceOptimistic(messages, message.id, stored)
                        }) {
                        rememberWorkspace()
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    val open = patchSettledLog(route.id) { messages ->
                        MessageCache.patchMessageInPlace(
                            messages = messages,
                            targetId = message.id,
                            targetClientId = message.clientId,
                        ) { MessageCache.markFailed(it) }
                    }
                    if (open) {
                        state = state.copy(
                            failure = if (isNetworkFailure(error)) {
                                offlineCopy(OfflineAction.SendMessage)
                            } else {
                                describe(error)
                            },
                        )
                        rememberWorkspace()
                    }
                }
            }
        }
    }

    /**
     * Cast or move this account's ballot, then keep the card in step with the
     * server. The card owns its pending/error state; this owns the cached
     * poll: an optimistic ballot, the server's answer, or the pre-vote poll put
     * back (plus a fresh read when one arrives) before the error is rethrown.
     */
    suspend fun votePoll(message: Message, optionIds: List<String>) {
        val poll = message.poll ?: return
        if (state.offline) throw Exception(offlineCopy(OfflineAction.Vote))
        state = state.copy(pollBusyId = message.id)
        val userId = state.userId.orEmpty()
        patchPoll(message, applyPollVote(poll, optionIds, userId, null))
        try {
            patchPoll(message, api.votePoll(message.id, optionIds))
        } catch (cause: Exception) {
            // The pre-vote poll is the rollback, independent of the network: a
            // refresh that also fails must not leave the refused vote cached.
            patchPoll(message, poll)
            // A fresh read can still add the server's real ballot and totals;
            // it improves the rollback, but is never what performs it.
            val fresh = try {
                api.poll(message.id)
            } catch (_: Exception) {
                null
            }
            val restored = rollbackPollVote(poll, fresh)
            if (restored != null && restored != poll) {
                patchPoll(message, restored)
            }
            throw cause
        } finally {
            state = state.copy(pollBusyId = null)
        }
    }

    /** Close one of my polls; the server answers with the updated poll. */
    suspend fun closePoll(message: Message) {
        if (state.pollBusyId != null) return
        state = state.copy(pollBusyId = message.id)
        try {
            patchPoll(message, api.closePoll(message.id))
        } catch (error: Exception) {
            state = state.copy(failure = describe(error))
        } finally {
            state = state.copy(pollBusyId = null)
        }
    }

    /**
     * Create a poll in the open chat. The server sends it where the chat lives
     * and answers with the saved message; the log and the inbox rows take it
     * in place, as `createPoll` in `chat/[id].tsx` inserts the answer into the
     * message cache and remembers it. The chat is captured before the request,
     * so an answer that arrives after the reader left lands in that chat's
     * cached page instead of whatever is open now. A failure propagates to the
     * sheet so it can keep the draft open and print the reason.
     */
    suspend fun createPoll(poll: PollCreate) {
        val chatId = (state.route as? Route.Chat)?.id ?: return
        val saved = api.createPoll(chatId, poll)
        val route = state.route as? Route.Chat
        if (route?.id == chatId && !state.loadingMessages) {
            state = state.copy(messages = MessageCache.insertMessage(state.messages, saved))
        } else {
            val workspace = cache
            val page = workspace?.messages?.get(chatId)
            if (workspace != null && page != null) {
                cache = workspace.copy(
                    messages = workspace.messages +
                        (chatId to MessageCache.insertMessage(page, saved)),
                )
            }
        }
        state = state.copy(
            chats = MessageCache.applyMessageToChats(state.chats, saved, chatId),
        )
        rememberWorkspace()
    }

    /**
     * Replace one message's poll in the open log or in the page cached for its
     * chat, refresh the inbox row and save. A response must land in the chat
     * that asked for it even when the reader has already left it.
     */
    private fun patchPoll(message: Message, poll: Poll) {
        val chatId = message.chatId
        if ((state.route as? Route.Chat)?.id == chatId) {
            state = state.copy(
                messages = RealtimeEvents.patchLoadedPoll(state.messages, message.id, poll),
            )
        } else {
            val workspace = cache
            val page = workspace?.messages?.get(chatId)
            if (workspace != null && page != null) {
                val next = RealtimeEvents.patchLoadedPoll(page, message.id, poll)
                if (next != page) {
                    cache = workspace.copy(messages = workspace.messages + (chatId to next))
                }
            }
        }
        state = state.copy(
            chats = MessageCache.applyMessageToChats(
                state.chats,
                message.copy(poll = poll),
                chatId,
            ),
        )
        rememberWorkspace()
    }

    private fun refreshOpenChat() {
        val route = state.route as? Route.Chat ?: return
        if (state.loadingMessages) return
        viewModelScope.launch {
            try {
                val page = api.messages(route.id, limit = MESSAGE_PAGE_LIMIT)
                state = state.copy(
                    messages = MessageCache.mergeNewestPage(
                        existing = state.messages,
                        page = page.messages,
                    ),
                    newestPageOldestMs = MessageCache.pageOldestMs(page.messages)
                        ?: state.newestPageOldestMs,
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

            "sync" -> {
                // The server took in a backlog and asks clients to catch up.
                // Hints arrive per message; collapse the burst into one
                // revalidation instead of one sync per event.
                scheduleCatchUp(RealtimeEvents.SYNC_HINT_DELAY_MS)
            }

            "message.new" -> {
                val message = parseEventMessage(data) ?: return
                val key = "new:${message.id}"
                if (seenEvents.contains(key)) return
                val loaded = isLogLoaded(message.chatId)
                val plan = RealtimeEvents.planNewMessage(seenEvents, key, loaded)
                if (plan.remember) seenEvents.remember(key)
                if (plan.applyToLog) applyToLoadedLog(message)
                val rows = state.chats
                val nextRows = MessageCache.applyMessageToChats(
                    rows,
                    message,
                    (state.route as? Route.Chat)?.id,
                )
                if (nextRows != rows) state = state.copy(chats = nextRows)
                if (plan.catchUp) {
                    // The event could not be applied to a loaded message log.
                    // It was not remembered, so a replay can apply later.
                    if ((state.route as? Route.Chat)?.id == message.chatId) {
                        refreshOpenChat()
                    }
                    if (rows.none { it.id == message.chatId }) scheduleCatchUp(0L)
                }
                if (plan.applyToLog || rows.isNotEmpty()) rememberWorkspace()
            }

            "message.updated" -> {
                val message = parseEventMessage(data) ?: return
                val existing = loadedMessage(message.chatId, message.id)
                val merged = RealtimeEvents.mergeMessagePoll(message, existing)
                if (isLogLoaded(message.chatId)) {
                    applyToLoadedLog(merged)
                }
                val now = System.currentTimeMillis()
                var pinsChanged = false
                val nextChats = state.chats.map { row ->
                    if (row.id != merged.chatId) return@map row
                    val nextPins = pinsAfterMessageUpdate(row.pinnedMessages, merged, now)
                    if (nextPins != null && nextPins !== row.pinnedMessages) {
                        pinsChanged = true
                        row.copy(pinnedMessages = nextPins)
                    } else {
                        row
                    }
                }
                if (pinsChanged) state = state.copy(chats = nextChats)
                if (isLogLoaded(message.chatId) || pinsChanged) rememberWorkspace()
            }

            "receipt" -> {
                val event = data ?: return
                val chatId = event.optString("chat_id")
                val status = event.optString("status")
                val ids = event.optJSONArray("message_ids") ?: return
                val set = buildSet { for (i in 0 until ids.length()) add(ids.optString(i)) }
                val withStatus = state.messages.map {
                    if (it.chatId == chatId && it.id in set) {
                        // A receipt is server truth: rank it like RN's
                        // applyReceipt so a rejection is never lost.
                        it.copy(status = MessageCache.applyReceipt(it.status, status))
                    } else {
                        it
                    }
                }
                // A group receipt also names who read what (MessageReadNotice);
                // merge those readers like applyReceiptReaders, but only on a
                // real read: a delivered/played ack never becomes "Seen by".
                val reads = event.optJSONArray("reads")?.toMessageReadNotices() ?: emptyList()
                state = state.copy(
                    messages = MessageCache.applyReceiptEventReaders(withStatus, reads),
                    // The inbox row draws its own tick, so patch the preview
                    // too (applyReceiptToChats) or it stays stale until a
                    // refetch.
                    chats = MessageCache.applyReceiptToChats(state.chats, chatId, set, status),
                )
                rememberWorkspace()
            }

            "poll.updated" -> {
                val event = data ?: return
                // A poll event may carry the whole message or just the poll.
                val incoming = event.optJSONObject("message")?.let {
                    try {
                        it.toMessage()
                    } catch (_: Exception) {
                        null
                    }
                }
                if (incoming != null && incoming.id.isNotEmpty()) {
                    if (isLogLoaded(incoming.chatId)) {
                        val existing = loadedMessage(incoming.chatId, incoming.id)
                        val merged = RealtimeEvents.mergeMessagePoll(incoming, existing)
                        applyToLoadedLog(merged)
                        state = state.copy(
                            chats = RealtimeEvents.applyPollMessageToChats(state.chats, merged),
                        )
                    } else {
                        state = state.copy(
                            chats = RealtimeEvents.applyPollMessageToChats(state.chats, incoming),
                        )
                    }
                    rememberWorkspace()
                    return
                }
                val messageId = event.optString("message_id")
                val chatId = event.optString("chat_id")
                val poll = event.optJSONObject("poll")?.toPoll() ?: return
                if (messageId.isEmpty() || chatId.isEmpty()) return
                // The network's update is anonymous but carries every option's
                // total: merge it so the local ballot and known counts survive.
                val stored = loadedMessage(chatId, messageId)?.poll
                val mergedPoll = RealtimeEvents.mergeStoredPoll(stored, poll)
                patchPollInLoadedLog(chatId, messageId, mergedPoll)
                state = state.copy(
                    chats = RealtimeEvents.applyPollToChats(state.chats, messageId, mergedPoll),
                )
                rememberWorkspace()
            }

            "typing" -> {                val event = data ?: return
                val route = state.route as? Route.Chat ?: return
                if (event.optString("chat_id") != route.id) return
                val typing = event.optBoolean("is_typing", false)
                state = state.copy(typing = typing)
            }

            "presence" -> {
                // `presence` in lib/realtime.tsx keeps one flag per chat id.
                val event = data ?: return
                val chatId = event.optString("chat_id")
                if (chatId.isEmpty()) return
                state = state.copy(
                    presence = state.presence + (chatId to (event.optString("status") == "online")),
                )
            }

            "chat.participants" -> {
                // The same members the participants endpoint returns, pushed
                // when the group changes; only the open chat is kept.
                val event = data ?: return
                val route = state.route as? Route.Chat ?: return
                if (event.optString("chat_id") != route.id) return
                state = state.copy(
                    participants = event.optJSONArray("participants")?.toChatParticipants()
                        ?: emptyList(),
                )
            }

            "chat.updated" -> {
                val chat = data?.optJSONObject("chat") ?: return
                val updated = try {
                    chat.toChat()
                } catch (_: Exception) {
                    return
                }
                state = state.copy(
                    chats = state.chats.map {
                        if (it.id == updated.id) {
                            // A chat event carries no last message: keep what
                            // the row already knew about it. An absent
                            // pinned_messages keeps the row's pins too.
                            updated.copy(
                                preview = it.preview,
                                lastMessageId = it.lastMessageId,
                                lastMessageClientId = it.lastMessageClientId,
                                lastDirection = it.lastDirection,
                                lastKind = it.lastKind,
                                lastMediaKind = it.lastMediaKind,
                                lastHasPoll = it.lastHasPoll,
                                lastStatus = it.lastStatus,
                                lastMessageText = it.lastMessageText,
                                lastMessageTimestamp = it.lastMessageTimestamp,
                                pinnedMessages = if (chat.has("pinned_messages")) {
                                    updated.pinnedMessages
                                } else {
                                    it.pinnedMessages
                                },
                            )
                        } else {
                            it
                        }
                    },
                )
                rememberWorkspace()
            }

            "chat.deleted" -> {
                val id = data?.optString("chat_id") ?: return
                val canonical = data.optString("canonical_chat_id")
                state = state.copy(chats = state.chats.filterNot { it.id == id })
                cache = cache?.let { it.copy(messages = it.messages - id) }
                val openRoute = state.route as? Route.Chat
                if (openRoute?.id == id) {
                    if (canonical.isNotEmpty() && canonical != id) {
                        // The chat was merged into a surviving one (LID alias):
                        // follow the messages instead of dropping the reader in
                        // the inbox, as chat.deleted does in realtime.tsx.
                        val row = state.chats.firstOrNull { it.id == canonical }
                        if (row != null) openChat(row) else back()
                    } else {
                        back()
                    }
                }
                rememberWorkspace()
            }

            "vault.locked" -> {
                discardEvents()
                api.clearSession()
                pauseOutboxForLock()
                realtime.stop()
                clearPendingServerUnlock()
                clearMediaCaches()
                // Plaintext bodies and media refs do not outlive the vault.
                cache = cache?.copy(messages = emptyMap())
                scheduleSave(0L)
                state = UiState(server = state.server, failure = "The vault was locked. Sign in again.")
            }
        }
    }

    private fun parseEventMessage(data: JSONObject?): Message? {
        val raw = data?.optJSONObject("message") ?: return null
        val message = try {
            raw.toMessage()
        } catch (_: Exception) {
            return null
        }
        return message.takeIf { it.id.isNotEmpty() }
    }

    /**
     * A chat's message log is loaded when the open chat has finished loading
     * (or was painted from the cache), or when a previously opened chat's
     * pages are still in the durable workspace. An unknown chat has no log.
     */
    private fun isLogLoaded(chatId: String): Boolean {
        val route = state.route as? Route.Chat
        if (route?.id == chatId) return !state.loadingMessages
        return cache?.messages?.containsKey(chatId) == true
    }

    /** The stored copy of one message in the open log or a cached page. */
    private fun loadedMessage(chatId: String, messageId: String): Message? {
        val route = state.route as? Route.Chat
        if (route?.id == chatId && !state.loadingMessages) {
            return state.messages.firstOrNull { it.id == messageId }
        }
        return cache?.messages?.get(chatId)?.firstOrNull { it.id == messageId }
    }

    /** Patch one loaded/cached message's poll without touching other fields. */
    private fun patchPollInLoadedLog(chatId: String, messageId: String, poll: Poll) {
        val route = state.route as? Route.Chat
        if (route?.id == chatId && !state.loadingMessages) {
            val next = RealtimeEvents.patchLoadedPoll(state.messages, messageId, poll)
            if (next != state.messages) state = state.copy(messages = next)
            return
        }
        val workspace = cache ?: return
        val page = workspace.messages[chatId] ?: return
        val next = RealtimeEvents.patchLoadedPoll(page, messageId, poll)
        if (next != page) {
            cache = workspace.copy(messages = workspace.messages + (chatId to next))
        }
    }

    private fun applyToLoadedLog(message: Message) {
        val route = state.route as? Route.Chat
        if (route?.id == message.chatId && !state.loadingMessages) {
            state = state.copy(
                messages = MessageCache.insertMessage(state.messages, message),
            )
            return
        }
        val workspace = cache ?: return
        val page = workspace.messages[message.chatId] ?: return
        val updated = workspace.messages + (
            message.chatId to MessageCache.insertMessage(page, message)
            )
        cache = workspace.copy(messages = updated)
    }

    /** Coalesce catch-up hints; only the first pending job runs. */
    private fun scheduleCatchUp(delayMs: Long) {
        if (catchUpJob?.isActive == true) return
        catchUpJob = viewModelScope.launch {
            if (delayMs > 0L) delay(delayMs)
            catchUp()
        }
    }

    private suspend fun catchUp() {
        try {
            val bootstrap = api.inbox()
            state = state.copy(
                chats = bootstrap.chats.map { it.first },
                contacts = bootstrap.contacts,
                whatsappPhone = bootstrap.whatsappPhone,
            )
            rememberWorkspace()
        } catch (_: Exception) {
            // The hint is best effort; REST stays the fallback.
        }
        refreshOpenChat()
    }

    /**
     * Patch one chat's log after a send settled. While that chat is still the
     * open one its visible log is updated and the caller snapshots it; once the
     * reader moved to another chat or the inbox, the row is patched into the
     * cached log for [chatId] (an absent log starts empty so the row is still
     * kept), the current inbox rows are snapshotted into the workspace, the
     * page boundaries stay intact, and a save is scheduled. Returns true when
     * the open chat's visible log was patched.
     */
    private fun patchSettledLog(
        chatId: String,
        update: (List<Message>) -> List<Message>,
    ): Boolean {
        val route = state.route as? Route.Chat
        if (route?.id == chatId) {
            state = state.copy(messages = update(state.messages))
            return true
        }
        val page = cache?.messages?.get(chatId).orEmpty()
        cache = MessageCache.withPatchedLog(
            workspace = cache,
            chats = state.chats,
            chatId = chatId,
            messages = update(page),
            savedAt = System.currentTimeMillis(),
        )
        scheduleSave()
        return false
    }

    private fun patchChatPreview(message: Message) {
        state = state.copy(
            chats = MessageCache.applyMessageToChats(
                chats = state.chats,
                message = message,
                activeChatId = (state.route as? Route.Chat)?.id,
            ),
        )
    }

    /**
     * Snapshot what the device has seen. Written behind the same one second
     * debounce as `scheduleQueryCacheSave()` so a burst of events is one write.
     */
    private fun rememberWorkspace() {
        val openChat = state.route as? Route.Chat
        val messages = LinkedHashMap(cache?.messages ?: emptyMap())
        if (openChat != null) messages[openChat.id] = state.messages
        val pages = LinkedHashMap(cache?.newestPageOldest ?: emptyMap())
        if (openChat != null) {
            val boundary = state.newestPageOldestMs
            if (boundary != null) pages[openChat.id] = boundary else pages.remove(openChat.id)
        }
        cache = CachedWorkspace(
            savedAt = System.currentTimeMillis(),
            chats = state.chats,
            messages = messages,
            newestPageOldest = pages,
        )
        scheduleSave()
    }

    private fun scheduleSave(delayMs: Long = 1_000L) {
        cacheSave.schedule(delayMs)
    }

    private fun persistWorkspaceNow() {
        val snapshot = cache ?: return
        viewModelScope.launch(Dispatchers.IO) { MessageCache.save(cacheStore, snapshot) }
    }

    /** App background: flush a pending cache write now, as query.ts does. */
    fun onBackground() {
        cacheSave.flush()
    }

    override fun onCleared() {
        discardEvents()
        releaseOneShotFiles()
        outboxRunner.stop()
        cacheSave.flush()
        realtime.stop()
        super.onCleared()
    }
}
