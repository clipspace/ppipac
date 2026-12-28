package dev.ppipac.spike.data

import java.util.Timer
import java.util.TimerTask
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Single-worker outbox runner, ported from `apps/mobile/lib/outbox-runner.ts`.
 *
 * One entry at a time, globally in creation order and FIFO within each chat:
 * upload each media file once (storing its server media id before moving on),
 * then send the message with its stored client id. Network/5xx failures back
 * off (2 s -> 5 s -> 15 s -> 60 s cap) without losing the entry; permanent
 * failures mark the bubble failed; auth/vault locks pause the queue until
 * unlock. All dependencies are injected so every path stays testable on the
 * JVM.
 */

sealed interface OutboxResultEvent {
    data class Sent(val entry: OutboxEntry, val message: Message) : OutboxResultEvent
    data class Failed(
        val entry: OutboxEntry,
        val error: Any?,
        val code: String,
        val metadata: Map<String, Any?>,
        val message: String,
    ) : OutboxResultEvent
    data class Retrying(
        val entry: OutboxEntry,
        val error: Any?,
        val nextAttemptAt: Long,
        val serverMessage: Message? = null,
    ) : OutboxResultEvent
    data class Paused(val entry: OutboxEntry, val error: Any? = null) : OutboxResultEvent
    data class MediaUploaded(
        val entry: OutboxEntry,
        val mediaIndex: Int,
        val media: OutboxMedia,
    ) : OutboxResultEvent
}

interface OutboxTimerHandle {
    fun cancel()
}

fun interface OutboxScheduler {
    fun schedule(callback: suspend () -> Unit, delayMs: Long): OutboxTimerHandle
}

private object DefaultOutboxScheduler : OutboxScheduler {
    private val timer = Timer("ppipac-outbox", true)
    override fun schedule(callback: suspend () -> Unit, delayMs: Long): OutboxTimerHandle {
        val task = object : TimerTask() {
            override fun run() {
                runBlocking { callback() }
            }
        }
        timer.schedule(task, maxOf(0L, delayMs))
        return object : OutboxTimerHandle {
            override fun cancel() {
                task.cancel()
            }
        }
    }
}

class OutboxRunnerDeps(
    val store: OutboxStore,
    val getUser: () -> String?,
    val isUnlocked: () -> Boolean,
    val uploadMedia: (suspend (OutboxMedia, OutboxEntry) -> MediaRef)? = null,
    val sendMessage: suspend (String, OutboxMessageBody, OutboxEntry) -> Message,
    val onResult: (OutboxResultEvent) -> Unit = {},
    val describeError: (Any?) -> String = { outboxErrorText(it) },
    val now: () -> Long = { System.currentTimeMillis() },
    val scheduler: OutboxScheduler = DefaultOutboxScheduler,
)

interface OutboxRunner {
    suspend fun start(userId: String)
    fun stop()
    suspend fun pause()
    suspend fun resume()
    suspend fun kick(ignoreBackoff: Boolean = false)
    suspend fun flush(ignoreBackoff: Boolean = false)
    suspend fun retryEntry(entryIdOrClientId: String): Boolean
    fun cancelTimer()
    fun scheduledAt(): Long?
    fun isPaused(): Boolean
}

fun createOutboxRunner(deps: OutboxRunnerDeps): OutboxRunner {
    val store = deps.store
    val now = deps.now
    val describeError = deps.describeError
    val flushMutex = Mutex()

    var activeUser: String? = null
    var paused = false
    var generation = 0L
    var ignoreBackoffPending = false
    var timer: OutboxTimerHandle? = null
    var timerAt: Long? = null
    var persistFailureAttempts = 0
    lateinit var flushImpl: suspend (Boolean) -> Unit

    fun emit(event: OutboxResultEvent) {
        runCatching { deps.onResult(event) }
    }

    fun cancelTimerInternal() {
        runCatching { timer?.cancel() }
        timer = null
        timerAt = null
    }

    fun scheduleWake(userId: String) {
        val entries = store.getEntries(userId)
        val at = nextOutboxWakeAt(entries, now())
        if (at == null) {
            cancelTimerInternal()
            return
        }
        if (timer != null && timerAt != null && timerAt!! <= at) return
        cancelTimerInternal()
        val delay = maxOf(0L, at - now())
        timerAt = at
        val currentGen = generation
        timer = deps.scheduler.schedule({
            timer = null
            timerAt = null
            if (currentGen != generation) return@schedule
            if (activeUser != userId) return@schedule
            runCatching { flushImpl(false) }
        }, delay)
    }

    suspend fun failPermanent(userId: String, entry: OutboxEntry, error: Any?): String {
        store.mutate(userId) { current -> markOutboxFailed(current, entry.id, error) }
        val failed = store.getEntry(userId, entry.id)
        if (failed != null) {
            emit(
                OutboxResultEvent.Failed(
                    entry = failed,
                    error = error,
                    code = outboxErrorCode(error),
                    metadata = outboxSendErrorMetadata(error, now()),
                    message = describeError(error),
                ),
            )
        }
        return "continue"
    }

    suspend fun failRetryable(userId: String, entry: OutboxEntry, error: Any?): String {
        val stamp = now()
        store.mutate(userId) { current -> markOutboxRetryable(current, entry.id, error, stamp) }
        val updated = store.getEntry(userId, entry.id)
        if (updated != null) {
            emit(
                OutboxResultEvent.Retrying(
                    entry = updated,
                    error = error,
                    nextAttemptAt = updated.nextAttemptAt ?: stamp,
                ),
            )
        }
        scheduleWake(userId)
        return "return"
    }

    suspend fun failPaused(userId: String, entry: OutboxEntry, error: Any?): String {
        store.mutate(userId) { current -> markOutboxPaused(current, entry.id, error) }
        cancelTimerInternal()
        paused = true
        val updated = store.getEntry(userId, entry.id)
        if (updated != null) emit(OutboxResultEvent.Paused(updated, error))
        return "return"
    }

    suspend fun doProcessEntry(userId: String, entryId: String, entryGen: Long): String {
        var entry = store.getEntry(userId, entryId) ?: return "continue"
        fun stillActive(): Boolean =
            entryGen == generation && activeUser == userId && !paused && deps.isUnlocked()

        val pendingMedia = entry.media.any {
            it.uploadedMediaId.isNullOrEmpty() && it.mediaRef?.id.isNullOrEmpty()
        }
        store.mutate(userId) { current ->
            if (pendingMedia) markOutboxUploading(current, entryId)
            else markOutboxSending(current, entryId)
        }

        // (a) Upload each attachment once, persisting the media id immediately.
        for (index in entry.media.indices) {
            val fresh = store.getEntry(userId, entryId) ?: return "continue"
            entry = fresh
            val media = entry.media.getOrNull(index) ?: continue
            if (!media.uploadedMediaId.isNullOrEmpty() || !media.mediaRef?.id.isNullOrEmpty()) continue
            if (!stillActive()) {
                store.mutate(userId) { current -> markOutboxPaused(current, entryId) }
                val pausedEntry = store.getEntry(userId, entryId)
                if (pausedEntry != null) emit(OutboxResultEvent.Paused(pausedEntry))
                return "return"
            }
            val exists = runCatching { store.mediaFileExists(media) }.getOrDefault(false)
            if (!exists) {
                val missing = mapOf(
                    "code" to "outbox_media_missing",
                    "message" to "The attachment is no longer on this device.",
                )
                return failPermanent(userId, entry, missing)
            }
            val upload = deps.uploadMedia
            if (upload == null) {
                return failPermanent(
                    userId,
                    entry,
                    mapOf(
                        "code" to "upload_not_configured",
                        "message" to "Media upload is not configured.",
                    ),
                )
            }
            val ref: MediaRef = try {
                upload(media, entry)
            } catch (cause: Exception) {
                if (store.getEntry(userId, entryId) == null) return "continue"
                val failureClass = classifyOutboxFailure(cause)
                if (failureClass == OutboxFailureClass.Paused || paused || !deps.isUnlocked()) {
                    return failPaused(userId, entry, cause)
                }
                if (failureClass == OutboxFailureClass.Retryable) {
                    return failRetryable(userId, entry, cause)
                }
                return failPermanent(userId, entry, cause)
            }
            if (store.getEntry(userId, entryId) == null) return "continue"
            store.mutate(userId) { current ->
                updateOutboxMedia(current, entryId, index) { item ->
                    item.copy(
                        uploadedMediaId = ref.id,
                        mediaRef = ref,
                        sizeBytes = if (ref.sizeBytes > 0L) ref.sizeBytes else item.sizeBytes,
                    )
                }
            }
            val updated = store.getEntry(userId, entryId) ?: return "continue"
            entry = updated
            val savedMedia = entry.media.getOrNull(index)
            if (savedMedia != null) {
                emit(OutboxResultEvent.MediaUploaded(entry, index, savedMedia))
            }
        }

        // (b) Send with the stored client id and the uploaded media ids.
        entry = store.getEntry(userId, entryId) ?: entry
        if (store.getEntry(userId, entryId) == null) return "continue"
        if (!stillActive()) {
            store.mutate(userId) { current -> markOutboxPaused(current, entryId) }
            val pausedEntry = store.getEntry(userId, entryId)
            if (pausedEntry != null) emit(OutboxResultEvent.Paused(pausedEntry))
            return "return"
        }
        store.mutate(userId) { current -> markOutboxSending(current, entryId) }
        val latest = store.getEntry(userId, entryId) ?: return "continue"
        val body = outboxSendBody(latest)
        val saved: Message = try {
            deps.sendMessage(latest.chatId, body, latest)
        } catch (cause: Exception) {
            if (store.getEntry(userId, entryId) == null) return "continue"
            val failureClass = classifyOutboxFailure(cause)
            if (failureClass == OutboxFailureClass.Paused || paused || !deps.isUnlocked()) {
                return failPaused(userId, latest, cause)
            }
            if (failureClass == OutboxFailureClass.Retryable) {
                return failRetryable(userId, latest, cause)
            }
            return failPermanent(userId, latest, cause)
        }
        if (store.getEntry(userId, entryId) == null) return "continue"

        if (saved.status == "failed") {
            val info = parseServerSendError(saved) ?: ServerSendError("send_failed", "Send failed")
            val retryError = mapOf("code" to info.code, "message" to info.message)
            val remoteId = !saved.remoteId.isNullOrBlank()
            if (remoteId) {
                store.removeEntry(userId, entryId, deleteMedia = true)
                emit(OutboxResultEvent.Sent(latest, saved))
                return "continue"
            }
            val failureClass = classifyOutboxFailure(retryError)
            if (failureClass == OutboxFailureClass.Paused || paused || !deps.isUnlocked()) {
                return failPaused(userId, latest, retryError)
            }
            if (failureClass == OutboxFailureClass.Retryable) {
                val stamp = now()
                store.mutate(userId) { current ->
                    markOutboxRetryable(current, entryId, retryError, stamp)
                }
                val updated = store.getEntry(userId, entryId)
                if (updated != null) {
                    emit(
                        OutboxResultEvent.Retrying(
                            entry = updated,
                            error = retryError,
                            nextAttemptAt = updated.nextAttemptAt ?: stamp,
                            serverMessage = saved,
                        ),
                    )
                }
                scheduleWake(userId)
                return "return"
            }
            return failPermanent(userId, latest, retryError)
        }

        store.removeEntry(userId, entryId, deleteMedia = true)
        emit(OutboxResultEvent.Sent(latest, saved))
        return "continue"
    }

    suspend fun doRunFlush(ignoreBackoff: Boolean) {
        var useIgnoreBackoff = ignoreBackoff
        while (true) {
            val user = activeUser
            if (user == null || paused || !deps.isUnlocked() || deps.getUser() != user) return
            val entryGen = generation
            val entries = store.getEntries(user)
            val entry = selectNextOutboxEntry(entries, now(), ignoreBackoff = useIgnoreBackoff)
            if (entry == null) {
                scheduleWake(user)
                return
            }
            if (useIgnoreBackoff) cancelTimerInternal()
            val outcome = try {
                doProcessEntry(user, entry.id, entryGen)
            } catch (error: Exception) {
                val code = (error as? OutboxStoreError)?.code
                if (entryGen != generation || activeUser != user) return
                if (code == "persist_failed" || code == "read_failed") {
                    persistFailureAttempts += 1
                    cancelTimerInternal()
                    val delay = retryDelayMs(persistFailureAttempts)
                    val currentGen = generation
                    timerAt = now() + delay
                    timer = deps.scheduler.schedule({
                        timer = null
                        timerAt = null
                        if (currentGen != generation || activeUser != user) return@schedule
                        runCatching { flushImpl(false) }
                    }, delay)
                    return
                }
                return
            }
            persistFailureAttempts = 0
            if (entryGen != generation) return
            if (outcome == "return") return
            // A successful/local-failed entry consumed ignoreBackoff only for
            // its own backoff; following entries may still use the trigger.
            useIgnoreBackoff = false
        }
    }

    flushImpl = { ignoreBackoff ->
        if (ignoreBackoff) ignoreBackoffPending = true
        flushMutex.withLock {
            val ignore = ignoreBackoffPending
            ignoreBackoffPending = false
            doRunFlush(ignore)
        }
    }

    suspend fun startInternal(userId: String) {
        activeUser = userId
        paused = false
        persistFailureAttempts = 0
        generation += 1
        cancelTimerInternal()
        store.loadUser(userId)
    }

    fun stopInternal() {
        activeUser = null
        paused = false
        persistFailureAttempts = 0
        generation += 1
        cancelTimerInternal()
    }

    suspend fun pauseInternal() {
        paused = true
        cancelTimerInternal()
        val user = activeUser ?: return
        store.mutate(user) { current -> pauseOutboxEntries(current) }
    }

    suspend fun resumeInternal() {
        cancelTimerInternal()
        val user = activeUser
        if (user == null) {
            paused = false
            persistFailureAttempts = 0
            return
        }
        try {
            store.mutate(user) { current -> resumePausedOutboxEntries(current) }
        } catch (error: Exception) {
            paused = true
            throw error
        }
        if (activeUser != user) return
        paused = false
        persistFailureAttempts = 0
        flushImpl(true)
    }

    suspend fun retryEntryInternal(entryIdOrClientId: String): Boolean {
        val user = activeUser ?: deps.getUser() ?: return false
        if (!store.isLoaded(user)) store.loadUser(user)
        val entries = store.getEntries(user)
        val entry = findOutboxEntryById(entries, entryIdOrClientId)
            ?: findOutboxEntryByClientId(entries, entryIdOrClientId)
            ?: return false
        if (entry.status != OutboxStatus.Failed && entry.status != OutboxStatus.PausedLocked) {
            if (deps.isUnlocked()) {
                paused = false
                flushImpl(true)
            }
            return true
        }
        store.mutate(user) { current -> requeueFailedOutboxEntry(current, entry.id) }
        if (deps.isUnlocked()) {
            paused = false
            persistFailureAttempts = 0
            flushImpl(true)
        }
        return true
    }

    return object : OutboxRunner {
        override suspend fun start(userId: String) = startInternal(userId)
        override fun stop() = stopInternal()
        override suspend fun pause() = pauseInternal()
        override suspend fun resume() = resumeInternal()
        override suspend fun kick(ignoreBackoff: Boolean) = flushImpl(ignoreBackoff)
        override suspend fun flush(ignoreBackoff: Boolean) = flushImpl(ignoreBackoff)
        override suspend fun retryEntry(entryIdOrClientId: String): Boolean =
            retryEntryInternal(entryIdOrClientId)
        override fun cancelTimer() = cancelTimerInternal()
        override fun scheduledAt(): Long? = timerAt
        override fun isPaused(): Boolean = paused
    }
}
