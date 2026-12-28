package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.OutboxEntry
import dev.ppipac.spike.data.OutboxEntryInput
import dev.ppipac.spike.data.OutboxFs
import dev.ppipac.spike.data.OutboxKv
import dev.ppipac.spike.data.OutboxMedia
import dev.ppipac.spike.data.OutboxMediaInput
import dev.ppipac.spike.data.OutboxMessageBody
import dev.ppipac.spike.data.OutboxResultEvent
import dev.ppipac.spike.data.OutboxRunnerDeps
import dev.ppipac.spike.data.OutboxScheduler
import dev.ppipac.spike.data.OutboxStatus
import dev.ppipac.spike.data.OutboxStoreOptions
import dev.ppipac.spike.data.OutboxTimerHandle
import dev.ppipac.spike.data.UploadAsset
import dev.ppipac.spike.data.createOutboxRunner
import dev.ppipac.spike.data.createOutboxStore
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OutboxRunnerTest {

    private class MemKv : OutboxKv {
        val values = HashMap<String, String>()
        override suspend fun getItem(key: String): String? = values[key]
        override suspend fun setItem(key: String, value: String) { values[key] = value }
        override suspend fun removeItem(key: String) { values.remove(key) }
        override suspend fun getAllKeys(): List<String> = values.keys.toList()
    }

    private class MemFs : OutboxFs {
        val files = HashMap<String, String>()
        val dirs = HashSet<String>()
        override suspend fun ensureDir(path: String) { dirs.add(path.trimEnd('/') + "/") }
        override suspend fun copy(from: String, to: String) {
            files[to] = files[from] ?: error("missing")
            dirs.add(to.substringBeforeLast('/') + "/")
        }
        override suspend fun exists(uri: String): Boolean =
            files.containsKey(uri) || dirs.contains(uri.trimEnd('/') + "/")
        override suspend fun remove(uri: String) {
            files.keys.filter { it.startsWith(uri) }.forEach { files.remove(it) }
            dirs.filter { it.startsWith(uri.trimEnd('/') + "/") }.forEach { dirs.remove(it) }
        }
        override suspend fun size(uri: String): Long? = files[uri]?.length?.toLong()
        override suspend fun list(uri: String): List<String>? = null
    }

    private class FakeScheduler : OutboxScheduler {
        val scheduled = ArrayList<Pair<Long, suspend () -> Unit>>()
        val cancelled = ArrayList<OutboxTimerHandle>()
        override fun schedule(callback: suspend () -> Unit, delayMs: Long): OutboxTimerHandle {
            scheduled.add(delayMs to callback)
            val handle = object : OutboxTimerHandle {
                var isCancelled = false
                override fun cancel() { isCancelled = true; cancelled.add(this) }
            }
            return handle
        }
    }

    private fun message(
        id: String = "srv-1",
        chatId: String = "chat-1",
        clientId: String? = "client-1",
        status: String = "sent",
        remoteId: String? = "wa-1",
        rawMetadata: Map<String, Any?>? = null,
    ) = Message(
        id = id,
        chatId = chatId,
        senderId = "me",
        senderName = null,
        direction = "outgoing",
        kind = "text",
        text = "hello",
        timestamp = "2026-12-28T10:00:00Z",
        status = status,
        deleted = false,
        clientId = clientId,
        remoteId = remoteId,
        rawMetadata = rawMetadata,
    )

    private suspend fun setup(
        now: Long = 1_000L,
        unlocked: Boolean = true,
    ): Triple<dev.ppipac.spike.data.OutboxStore, FakeScheduler, MutableList<OutboxResultEvent>> {
        val store = createOutboxStore(OutboxStoreOptions(MemKv(), MemFs(), "/outbox/", now = { now }))
        val scheduler = FakeScheduler()
        val events = ArrayList<OutboxResultEvent>()
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { unlocked },
                sendMessage = { _, body, _ -> message(clientId = body.clientId) },
                onResult = { events.add(it) },
                now = { now },
                scheduler = scheduler,
            ),
        )
        return Triple(store, scheduler, events)
    }

    private lateinit var runner: dev.ppipac.spike.data.OutboxRunner

    private suspend fun enqueueText(
        store: dev.ppipac.spike.data.OutboxStore,
        clientId: String = "client-1",
        chatId: String = "chat-1",
        text: String = "hello",
    ): OutboxEntry = store.enqueueEntry(
        "u1",
        OutboxEntryInput(
            userId = "u1",
            chatId = chatId,
            body = OutboxMessageBody(clientId = clientId, text = text),
            optimisticId = "local:$clientId",
        ),
        options = dev.ppipac.spike.data.EnqueueOptions(now = 1_000L),
    ).entry!!

    @Test
    fun sendsQueuedEntryWithStoredClientIdAndRemovesIt() = runBlocking {
        val (store, _, events) = setup()
        val entry = enqueueText(store)
        var sentBody: OutboxMessageBody? = null
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { true },
                sendMessage = { _, body, _ ->
                    sentBody = body
                    message(clientId = body.clientId)
                },
                onResult = { events.add(it) },
                now = { 1_000L },
            ),
        )
        runner.start("u1")
        runner.kick()
        assertEquals("client-1", sentBody?.clientId)
        assertEquals("hello", sentBody?.text)
        assertTrue(store.getEntries("u1").isEmpty())
        val sent = events.filterIsInstance<OutboxResultEvent.Sent>().single()
        assertEquals(entry.id, sent.entry.id)
        assertEquals("srv-1", sent.message.id)
    }

    @Test
    fun uploadsMediaOncePersistsItsIdAndSendsTheMediaId() = runBlocking {
        val kv = MemKv()
        val fs = MemFs()
        fs.files["/cache/pic.jpg"] = "imagebytes"
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/", now = { 1_000L }))
        val scheduler = FakeScheduler()
        val events = ArrayList<OutboxResultEvent>()
        var uploads = 0
        var sentMediaIds: List<String>? = null
        val uploadedRef = MediaRef(
            id = "media-1",
            kind = "image",
            mimeType = "image/jpeg",
            fileName = "pic.jpg",
            sizeBytes = 10L,
            width = 1,
            height = 1,
            durationMs = null,
            thumbnailAvailable = false,
            viewOnce = false,
        )
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { true },
                uploadMedia = { _, _ ->
                    uploads += 1
                    uploadedRef
                },
                sendMessage = { _, body, _ ->
                    sentMediaIds = body.mediaIds
                    message(clientId = body.clientId)
                },
                onResult = { events.add(it) },
                now = { 1_000L },
                scheduler = scheduler,
            ),
        )
        store.enqueueEntry(
            "u1",
            OutboxEntryInput(
                userId = "u1",
                chatId = "chat-1",
                body = OutboxMessageBody(clientId = "client-1", text = "pic"),
            ),
            mediaInputs = listOf(
                OutboxMediaInput(
                    asset = UploadAsset(File("/cache/pic.jpg"), "pic.jpg", "image/jpeg"),
                    kind = "image",
                ),
            ),
        )
        runner.start("u1")
        runner.kick()
        assertEquals(1, uploads)
        assertEquals(listOf("media-1"), sentMediaIds)
        val uploaded = events.filterIsInstance<OutboxResultEvent.MediaUploaded>().single()
        assertEquals("media-1", uploaded.media.uploadedMediaId)
        assertEquals(uploadedRef, uploaded.media.mediaRef)
        assertTrue(events.any { it is OutboxResultEvent.Sent })
        assertTrue(store.getEntries("u1").isEmpty())
    }

    @Test
    fun retryableFailureBacksOffAndSchedulesAWake() = runBlocking {
        val (store, scheduler, events) = setup()
        val entry = enqueueText(store)
        var fail = true
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { true },
                sendMessage = { _, body, _ ->
                    if (fail) throw ApiException(0, "network_error", "offline")
                    message(clientId = body.clientId)
                },
                onResult = { events.add(it) },
                now = { 1_000L },
                scheduler = scheduler,
            ),
        )
        runner.start("u1")
        runner.kick()
        val queued = store.getEntry("u1", entry.id)!!
        assertEquals(OutboxStatus.Queued, queued.status)
        assertEquals(1, queued.attempts)
        assertEquals(3_000L, queued.nextAttemptAt)
        assertTrue(events.single() is OutboxResultEvent.Retrying)
        assertEquals(2_000L, scheduler.scheduled.last().first)
        assertEquals(3_000L, runner.scheduledAt())
        // A normal kick before the backoff does not retry.
        runner.kick()
        assertEquals(OutboxStatus.Queued, store.getEntry("u1", entry.id)!!.status)
        assertEquals(1, store.getEntry("u1", entry.id)!!.attempts)
        // Ignore-backoff does.
        fail = false
        runner.kick(ignoreBackoff = true)
        assertTrue(store.getEntries("u1").isEmpty())
        assertTrue(events.last() is OutboxResultEvent.Sent)
    }

    @Test
    fun permanentFailureMarksFailedAndManualRetryRequeuesWithSameClientId() = runBlocking {
        val (store, _, events) = setup()
        val entry = enqueueText(store)
        var fail = true
        var seenClientId: String? = null
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { true },
                sendMessage = { _, body, _ ->
                    seenClientId = body.clientId
                    if (fail) throw ApiException(400, "bad_request", "bad")
                    message(clientId = body.clientId)
                },
                onResult = { events.add(it) },
                now = { 1_000L },
            ),
        )
        runner.start("u1")
        runner.kick()
        val failed = store.getEntry("u1", entry.id)!!
        assertEquals(OutboxStatus.Failed, failed.status)
        val failedEvent = events.filterIsInstance<OutboxResultEvent.Failed>().single()
        assertEquals("bad_request", failedEvent.code)
        assertTrue(failedEvent.metadata.containsKey("send_error"))
        fail = false
        assertTrue(runner.retryEntry(entry.id))
        assertTrue(store.getEntries("u1").isEmpty())
        assertEquals("client-1", seenClientId)
        assertTrue(events.last() is OutboxResultEvent.Sent)
    }

    @Test
    fun authFailurePausesQueueUntilResume() = runBlocking {
        val (store, _, events) = setup()
        val entry = enqueueText(store)
        var unlocked = true
        var fail = true
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { unlocked },
                sendMessage = { _, body, _ ->
                    if (fail) throw ApiException(401, "unauthorized", "no")
                    message(clientId = body.clientId)
                },
                onResult = { events.add(it) },
                now = { 1_000L },
            ),
        )
        runner.start("u1")
        runner.kick()
        assertEquals(OutboxStatus.PausedLocked, store.getEntry("u1", entry.id)!!.status)
        assertTrue(runner.isPaused())
        assertTrue(events.last() is OutboxResultEvent.Paused)
        // A kick while paused does nothing.
        fail = false
        runner.kick(ignoreBackoff = true)
        assertEquals(OutboxStatus.PausedLocked, store.getEntry("u1", entry.id)!!.status)
        runner.resume()
        assertFalse(runner.isPaused())
        assertTrue(store.getEntries("u1").isEmpty())
        assertTrue(events.last() is OutboxResultEvent.Sent)
    }

    @Test
    fun pauseAndResumeToggleEntries() = runBlocking {
        val (store, _, _) = setup()
        val entry = enqueueText(store)
        runner.start("u1")
        runner.pause()
        assertTrue(runner.isPaused())
        assertEquals(OutboxStatus.PausedLocked, store.getEntry("u1", entry.id)!!.status)
        runner.resume()
        assertFalse(runner.isPaused())
        assertTrue(store.getEntries("u1").isEmpty())
    }

    @Test
    fun server201FailedRowRetriesWithoutDuplicatingAndRemoteFailedReconciles() = runBlocking {
        val (store, _, events) = setup()
        val entry = enqueueText(store)
        var attempt = 0
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { true },
                sendMessage = { _, body, _ ->
                    attempt += 1
                    if (attempt == 1) {
                        message(
                            id = "srv-failed",
                            clientId = body.clientId,
                            status = "failed",
                            remoteId = null,
                            rawMetadata = mapOf(
                                "send_error" to mapOf(
                                    "code" to "bridge_unavailable",
                                    "message" to "bridge down",
                                ),
                            ),
                        )
                    } else {
                        message(id = "srv-ok", clientId = body.clientId)
                    }
                },
                onResult = { events.add(it) },
                now = { 1_000L },
            ),
        )
        runner.start("u1")
        runner.kick()
        val queued = store.getEntry("u1", entry.id)!!
        assertEquals(OutboxStatus.Queued, queued.status)
        val retrying = events.filterIsInstance<OutboxResultEvent.Retrying>().single()
        assertEquals("srv-failed", retrying.serverMessage?.id)
        assertEquals("bridge_unavailable", (retrying.error as Map<*, *>)["code"])
        runner.kick(ignoreBackoff = true)
        assertTrue(store.getEntries("u1").isEmpty())
        assertTrue(events.last() is OutboxResultEvent.Sent)

        // A failed row that already has a remote id reconciles once, no resend.
        val (store2, _, events2) = setup()
        val entry2 = enqueueText(store2, clientId = "client-2")
        var calls = 0
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store2,
                getUser = { "u1" },
                isUnlocked = { true },
                sendMessage = { _, body, _ ->
                    calls += 1
                    message(id = "srv-2", clientId = body.clientId, status = "failed", remoteId = "wa-2")
                },
                onResult = { events2.add(it) },
                now = { 1_000L },
            ),
        )
        runner.start("u1")
        runner.kick()
        assertEquals(1, calls)
        assertTrue(store2.getEntries("u1").isEmpty())
        val sent = events2.filterIsInstance<OutboxResultEvent.Sent>().single()
        assertEquals("srv-2", sent.message.id)
        assertEquals(entry2.id, sent.entry.id)
    }

    @Test
    fun missingMediaFileFailsPermanentlyWithSendErrorMetadata() = runBlocking {
        val kv = MemKv()
        val fs = MemFs()
        fs.files["/cache/pic.jpg"] = "bytes"
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/", now = { 1_000L }))
        val events = ArrayList<OutboxResultEvent>()
        runner = createOutboxRunner(
            OutboxRunnerDeps(
                store = store,
                getUser = { "u1" },
                isUnlocked = { true },
                uploadMedia = { media, _ ->
                    throw ApiException(500, "should_not_upload", media.localUri)
                },
                sendMessage = { _, _, _ -> error("must not send") },
                onResult = { events.add(it) },
                now = { 1_000L },
            ),
        )
        val entry = store.enqueueEntry(
            "u1",
            OutboxEntryInput(
                userId = "u1",
                chatId = "chat-1",
                body = OutboxMessageBody(clientId = "client-1", text = "pic"),
            ),
            mediaInputs = listOf(
                OutboxMediaInput(
                    asset = UploadAsset(File("/cache/pic.jpg"), "pic.jpg", "image/jpeg"),
                    kind = "image",
                ),
            ),
        ).entry!!
        // Remove the copied file to simulate the OS clearing cache.
        fs.files.clear()
        runner.start("u1")
        runner.kick()
        val failed = store.getEntry("u1", entry.id)!!
        assertEquals(OutboxStatus.Failed, failed.status)
        val event = events.filterIsInstance<OutboxResultEvent.Failed>().single()
        assertEquals("outbox_media_missing", event.code)
        assertEquals("failed", failed.status.wire)
    }

    @Test
    fun stopPreventsFlushingAndScheduledWakeIsCancelled() = runBlocking {
        val (store, scheduler, events) = setup()
        enqueueText(store)
        runner.start("u1")
        runner.stop()
        runner.kick()
        assertTrue(store.getEntries("u1").isNotEmpty())
        assertTrue(events.isEmpty())
        assertTrue(scheduler.cancelled.isNotEmpty() || scheduler.scheduled.isEmpty())
    }
}
