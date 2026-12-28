package dev.ppipac.spike

import dev.ppipac.spike.data.EnqueueOptions
import dev.ppipac.spike.data.FileOutboxFs
import dev.ppipac.spike.data.FileOutboxKv
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.OutboxEntry
import dev.ppipac.spike.data.OutboxEntryInput
import dev.ppipac.spike.data.OutboxFs
import dev.ppipac.spike.data.OutboxKv
import dev.ppipac.spike.data.OutboxMedia
import dev.ppipac.spike.data.OutboxMediaInput
import dev.ppipac.spike.data.OutboxMessageBody
import dev.ppipac.spike.data.OutboxQuotaReason
import dev.ppipac.spike.data.OutboxStatus
import dev.ppipac.spike.data.OutboxStoreError
import dev.ppipac.spike.data.OutboxStoreOptions
import dev.ppipac.spike.data.UploadAsset
import dev.ppipac.spike.data.applyOutboxFailedToPages
import dev.ppipac.spike.data.applyOutboxMediaUploadedToPages
import dev.ppipac.spike.data.applyOutboxSentToChatRows
import dev.ppipac.spike.data.applyOutboxSentToPages
import dev.ppipac.spike.data.createOutboxStore
import dev.ppipac.spike.data.decodeOutboxLocalMediaMarker
import dev.ppipac.spike.data.encodeOutboxLocalMediaMarker
import dev.ppipac.spike.data.outboxLocalMediaInput
import dev.ppipac.spike.data.outboxStorageKey
import dev.ppipac.spike.data.outboxUploadAsset
import dev.ppipac.spike.data.outboxUploadKind
import dev.ppipac.spike.data.outboxUploadIsVoiceNote
import dev.ppipac.spike.data.markOutboxFailed
import dev.ppipac.spike.data.markOutboxSending
import dev.ppipac.spike.data.markOutboxUploading
import dev.ppipac.spike.data.OutboxLocalMediaMarker
import dev.ppipac.spike.data.OutboxFailureReconcile
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class OutboxStoreTest {

    @get:Rule
    val folder = TemporaryFolder()

    private class MemoryKv : OutboxKv {
        val values = HashMap<String, String>()
        var failWrites = false
        var failReads = false
        var failRemoves = false
        var reads = 0
        override suspend fun getItem(key: String): String? {
            reads += 1
            if (failReads) throw IllegalStateException("read failed")
            return values[key]
        }
        override suspend fun setItem(key: String, value: String) {
            if (failWrites) throw IllegalStateException("write failed")
            values[key] = value
        }
        override suspend fun removeItem(key: String) {
            if (failRemoves) throw IllegalStateException("remove failed")
            values.remove(key)
        }
        override suspend fun getAllKeys(): List<String> = values.keys.toList()
    }

    private class MemoryFs : OutboxFs {
        val files = HashMap<String, String>()
        val dirs = HashSet<String>()

        private fun dirOf(path: String): String = path.substringBeforeLast('/', "") + "/"

        override suspend fun ensureDir(path: String) {
            dirs.add(path.trimEnd('/') + "/")
        }

        override suspend fun copy(from: String, to: String) {
            val content = files[from] ?: error("missing source $from")
            dirs.add(dirOf(to))
            files[to] = content
        }

        override suspend fun exists(uri: String): Boolean =
            files.containsKey(uri) || dirs.contains(uri.trimEnd('/') + "/")

        override suspend fun remove(uri: String) {
            val normalized = uri.trimEnd('/') + "/"
            files.keys.filter { it.startsWith(uri) }.forEach { files.remove(it) }
            dirs.filter { it.startsWith(normalized) || it == normalized }.forEach { dirs.remove(it) }
        }

        override suspend fun size(uri: String): Long? = files[uri]?.length?.toLong()

        override suspend fun list(uri: String): List<String>? {
            val prefix = uri.trimEnd('/') + "/"
            if (!dirs.contains(prefix) && files.keys.none { it.startsWith(prefix) }) return null
            val names = HashSet<String>()
            for (path in files.keys) {
                if (!path.startsWith(prefix)) continue
                names.add(path.removePrefix(prefix).substringBefore('/'))
            }
            for (dir in dirs) {
                if (dir == prefix || !dir.startsWith(prefix)) continue
                names.add(dir.removePrefix(prefix).trimEnd('/').substringBefore('/'))
            }
            return names.toList()
        }
    }

    private fun nowSequence(): () -> Long {
        var value = 1_000L
        return { value += 10L; value }
    }

    private fun body(clientId: String = "client-1", text: String = "hello") =
        OutboxMessageBody(clientId = clientId, text = text, viewOnce = true)

    @Test
    fun storageKeyHasTheRnPrefix() {
        assertEquals("ppipac.outbox.v1:user-1", outboxStorageKey("user-1"))
    }

    @Test
    fun enqueueCopiesMediaPersistsAndReloads() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        fs.files["/cache/pic.jpg"] = "12345"
        val store = createOutboxStore(
            OutboxStoreOptions(kv, fs, "/outbox/", now = nowSequence()),
        )
        val result = store.enqueueEntry(
            userId = "u1",
            input = OutboxEntryInput(
                userId = "u1",
                chatId = "chat-1",
                body = body(),
                optimisticId = "local:1",
            ),
            mediaInputs = listOf(
                OutboxMediaInput(
                    asset = UploadAsset(File("/cache/pic.jpg"), "my pic.jpg", "image/jpeg", size = 5L),
                    kind = "image",
                    viewOnce = true,
                ),
            ),
        )
        val entry = result.entry!!
        assertEquals("client-1", entry.clientId)
        assertEquals(OutboxStatus.Queued, entry.status)
        assertEquals("local:1", entry.optimisticId)
        val media = entry.media.single()
        assertEquals("my_pic.jpg", media.fileName)
        assertEquals("/outbox/${entry.id}/my_pic.jpg", media.localUri)
        assertEquals(5L, media.sizeBytes)
        assertTrue(media.viewOnce)
        assertTrue(media.convertImagesToJpeg == false)
        assertEquals("12345", fs.files[media.localUri])
        assertTrue(kv.values.containsKey(outboxStorageKey("u1")))
        assertTrue(store.isLoaded("u1"))
        assertEquals(1, store.getCounts("u1").pending)

        // A second store over the same kv reloads the exact entry.
        val reloaded = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        val entries = reloaded.loadUser("u1")
        assertEquals(1, entries.size)
        assertEquals(entry.id, entries[0].id)
        assertEquals(entry.body, entries[0].body)
        assertEquals(entry.media, entries[0].media)
        assertEquals(OutboxStatus.Queued, entries[0].status)
        assertEquals(1, reloaded.getCounts("u1").total)
    }

    @Test
    fun duplicateClientIdReturnsExistingEntryAndDoesNotCopyAgain() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        fs.files["/cache/pic.jpg"] = "bytes"
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        val input = OutboxEntryInput(
            userId = "u1",
            chatId = "chat-1",
            body = body(text = "one"),
            optimisticId = "local:1",
        )
        val first = store.enqueueEntry("u1", input)
        val media = listOf(
            OutboxMediaInput(
                asset = UploadAsset(File("/cache/pic.jpg"), "pic.jpg", "image/jpeg"),
                kind = "image",
            ),
        )
        val second = store.enqueueEntry("u1", input, media)
        assertEquals(dev.ppipac.spike.data.OutboxEnqueueDuplicate.ClientId, second.duplicate)
        assertEquals(first.entry!!.id, second.entry!!.id)
        assertEquals(1, store.getEntries("u1").size)
    }

    @Test
    fun quotaRefusesBeforeCopyingMedia() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        fs.files["/cache/pic.jpg"] = "bytes"
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        store.enqueueEntry(
            userId = "u1",
            input = OutboxEntryInput(userId = "u1", chatId = "c1", body = body("a")),
        )
        val second = store.enqueueEntry(
            userId = "u1",
            input = OutboxEntryInput(userId = "u1", chatId = "c2", body = body("b")),
            mediaInputs = listOf(
                OutboxMediaInput(
                    asset = UploadAsset(File("/cache/pic.jpg"), "pic.jpg", "image/jpeg"),
                    kind = "image",
                    sizeBytes = 600L * 1024L * 1024L,
                ),
            ),
        )
        assertEquals(OutboxQuotaReason.Bytes, second.reason)
        assertNull(second.entry)
        assertTrue(fs.files.keys.none { it.startsWith("/outbox/") })
    }

    @Test
    fun duplicateOutgoingContentAgainstMessagesIsReported() = runBlocking {
        val store = createOutboxStore(OutboxStoreOptions(MemoryKv(), MemoryFs(), "/outbox/"))
        val failed = Message(
            id = "local:1",
            chatId = "chat-1",
            senderId = "me",
            senderName = null,
            direction = "outgoing",
            kind = "text",
            text = "same",
            timestamp = "2026-12-28T10:00:00Z",
            status = "failed",
            deleted = false,
            pending = true,
            failed = true,
        )
        val withMedia = failed.copy(pendingMediaId = "media-1")
        val result = store.enqueueEntry(
            "u1",
            OutboxEntryInput(
                userId = "u1",
                chatId = "chat-1",
                body = OutboxMessageBody(text = "  same  "),
                media = listOf(
                    OutboxMedia(
                        fileName = "pic.jpg",
                        mime = "image/jpeg",
                        localUri = "",
                        kind = "image",
                        uploadedMediaId = "media-1",
                    ),
                ),
            ),
            options = EnqueueOptions(messages = listOf(withMedia)),
        )
        assertEquals(dev.ppipac.spike.data.OutboxEnqueueDuplicate.Message, result.duplicate)
        assertEquals(withMedia, result.duplicateMessage)
        assertEquals(0, store.getEntries("u1").size)
    }

    @Test
    fun missingLocalAssetFailsAndLeavesNoDirectory() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        val error = try {
            store.enqueueEntry(
                "u1",
                OutboxEntryInput(userId = "u1", chatId = "c1", body = body()),
                mediaInputs = listOf(
                    OutboxMediaInput(
                        asset = UploadAsset(File("/cache/missing.jpg"), "x.jpg", "image/jpeg"),
                        kind = "image",
                    ),
                ),
            )
            null
        } catch (cause: OutboxStoreError) {
            cause
        }
        assertNotNull(error)
        assertEquals("media_missing", error!!.code)
        assertTrue(store.getEntries("u1").isEmpty())
        assertTrue(fs.dirs.isEmpty())
    }

    @Test
    fun staleUploadingAndSendingResetToQueuedOnLoadAndCorruptDocIsIgnored() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        val entry = store.enqueueEntry(
            "u1",
            OutboxEntryInput(userId = "u1", chatId = "c1", body = body()),
        ).entry!!
        store.mutate("u1") { current ->
            markOutboxSending(markOutboxUploading(current, entry.id), entry.id)
        }
        assertEquals(OutboxStatus.Sending, store.getEntries("u1").single().status)
        // Simulate a killed process: the key still says uploading/sending.
        val reloaded = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        assertEquals(OutboxStatus.Queued, reloaded.loadUser("u1").single().status)

        kv.values[outboxStorageKey("u2")] = "{bad json"
        assertEquals(emptyList<OutboxEntry>(), reloaded.loadUser("u2"))
        assertEquals(emptyList<OutboxEntry>(), reloaded.loadUser("u2"))
    }

    @Test
    fun failedPersistRollsBackAndRetrySucceeds() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        kv.failWrites = true
        val error = try {
            store.enqueueEntry(
                "u1",
                OutboxEntryInput(userId = "u1", chatId = "c1", body = body()),
            )
            null
        } catch (cause: OutboxStoreError) {
            cause
        }
        assertNotNull(error)
        assertEquals("persist_failed", error!!.code)
        assertTrue(store.getEntries("u1").isEmpty())
        assertNotNull(store.getPersistError("u1"))
        // Failed write of a clear keeps pending clear for retry.
        kv.failWrites = false
        assertTrue(store.retryPersist("u1"))
        assertNull(store.getPersistError("u1"))
        val entry = store.enqueueEntry(
            "u1",
            OutboxEntryInput(userId = "u1", chatId = "c1", body = body()),
        ).entry!!
        kv.failWrites = true
        val mutateError = try {
            store.mutate("u1") { current -> markOutboxFailed(current, entry.id, "boom") }
            null
        } catch (cause: OutboxStoreError) {
            cause
        }
        assertEquals("persist_failed", mutateError?.code)
        assertEquals(OutboxStatus.Queued, store.getEntries("u1").single().status)
    }

    @Test
    fun clearUserRemovesStoredDocumentMediaAndScaleAndClearAllClearsEverything() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        fs.files["/cache/a.jpg"] = "aaaa"
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        val entry = store.enqueueEntry(
            "u1",
            OutboxEntryInput(userId = "u1", chatId = "c1", body = body()),
            mediaInputs = listOf(
                OutboxMediaInput(
                    asset = UploadAsset(File("/cache/a.jpg"), "a.jpg", "image/jpeg"),
                    kind = "image",
                ),
            ),
        ).entry!!
        assertTrue(fs.files.containsKey(entry.media.single().localUri))
        store.clearUser("u1")
        assertFalse(store.isLoaded("u1"))
        assertNull(kv.values[outboxStorageKey("u1")])
        assertTrue(fs.files.keys.none { it.startsWith("/outbox/") })

        store.enqueueEntry("u2", OutboxEntryInput(userId = "u2", chatId = "c2", body = body("b")))
        store.clearAll()
        assertTrue(kv.values.isEmpty())
        assertTrue(fs.files.keys.none { it.startsWith("/outbox/") })
    }

    @Test
    fun cleanupOrphansKeepsReferencedMediaAndDropsStrayDirectoriesAndFiles() = runBlocking {
        val kv = MemoryKv()
        val fs = MemoryFs()
        fs.files["/cache/a.jpg"] = "aaaa"
        val store = createOutboxStore(OutboxStoreOptions(kv, fs, "/outbox/"))
        val entry = store.enqueueEntry(
            "u1",
            OutboxEntryInput(userId = "u1", chatId = "c1", body = body()),
            mediaInputs = listOf(
                OutboxMediaInput(
                    asset = UploadAsset(File("/cache/a.jpg"), "a.jpg", "image/jpeg"),
                    kind = "image",
                ),
            ),
        ).entry!!
        val mediaUri = entry.media.single().localUri
        // Strays: an unreferenced dir, an extra file in the entry dir, a root file.
        fs.ensureDir("/outbox/stray/")
        fs.files["/outbox/stray/x.jpg"] = "x"
        fs.files["/outbox/${entry.id}/extra.jpg"] = "extra"
        fs.files["/outbox/rootfile"] = "r"
        val stats = store.cleanupOrphans()
        assertEquals(1, stats.removedDirs)
        assertTrue(stats.removedFiles >= 2)
        assertTrue(fs.files.containsKey(mediaUri))
        assertFalse(fs.exists("/outbox/stray/x.jpg"))
        assertFalse(fs.files.containsKey("/outbox/${entry.id}/extra.jpg"))
        assertFalse(fs.files.containsKey("/outbox/rootfile"))
    }

    @Test
    fun fileBackedKvAndFsRoundTrip() = runBlocking {
        val dir = folder.newFolder("kv")
        val kv = FileOutboxKv(dir)
        kv.setItem("ppipac.outbox.v1:u1", "{\"a\":1}")
        assertEquals("{\"a\":1}", kv.getItem("ppipac.outbox.v1:u1"))
        assertEquals(listOf("ppipac.outbox.v1:u1"), kv.getAllKeys())
        kv.removeItem("ppipac.outbox.v1:u1")
        assertNull(kv.getItem("ppipac.outbox.v1:u1"))

        val fs = FileOutboxFs()
        val source = File(folder.root, "a.bin").apply { writeText("hello") }
        val target = File(folder.root, "out/entry/a.bin")
        fs.ensureDir(target.parentFile!!.path + "/")
        fs.copy(source.path, target.path)
        assertTrue(fs.exists(target.path))
        assertEquals(5L, fs.size(target.path))
        assertEquals(listOf("a.bin"), fs.list(target.parentFile!!.path))
        fs.remove(target.parentFile!!.path)
        assertFalse(fs.exists(target.path))
    }

    @Test
    fun supportHelpersTranslateMediaAndReconcilePages() {
        val media = OutboxMedia(
            fileName = "voice.m4a",
            mime = "audio/mp4",
            localUri = "/outbox/e/voice.m4a",
            kind = "voice",
            voiceNote = true,
            sizeBytes = 42L,
            width = 20,
            height = 30,
            durationMs = 900L,
        )
        val asset = outboxUploadAsset(media)
        assertEquals("voice.m4a", asset.name)
        assertEquals("audio/mp4", asset.type)
        assertEquals(42L, asset.size)
        assertEquals(20, asset.width)
        assertEquals("audio", outboxUploadKind(media))
        assertTrue(outboxUploadIsVoiceNote(media))

        val marker = OutboxLocalMediaMarker(
            uri = "/cache/pic.jpg",
            name = "pic.jpg",
            mime = "image/jpeg",
            kind = "image",
            viewOnce = true,
            width = 10,
            height = 20,
            durationMs = 30L,
            size = 40L,
        )
        val encoded = encodeOutboxLocalMediaMarker(marker)
        assertEquals(marker, decodeOutboxLocalMediaMarker(encoded))
        val input = outboxLocalMediaInput(marker)
        assertEquals("pic.jpg", input.fileName)
        assertTrue(input.viewOnce == true)
        assertTrue(input.voiceNote == false)

        val entry = entry("e1", "client-1", optimisticId = "local:1")
        val optimistic = outgoing("local:1", "client-1", "hi")
        val saved = incoming("srv-1", "client-1", "hi")
        val replaced = applyOutboxSentToPages(listOf(optimistic), entry, saved)
        assertEquals(listOf("srv-1"), replaced.map { it.id })
        assertEquals("client-1", replaced.single().clientId)

        val failed = applyOutboxFailedToPages(
            listOf(optimistic),
            entry,
            OutboxFailureReconcile("bridge_unavailable", mapOf("send_error" to "down")),
        )
        assertEquals("failed", failed.single().status)
        assertTrue(failed.single().failed)
        assertEquals("down", failed.single().rawMetadata!!["send_error"])

        val uploaded = applyOutboxMediaUploadedToPages(listOf(optimistic), entry, "media-1")
        assertEquals("media-1", uploaded.single().pendingMediaId)

        val chats = listOf(chat("chat-1"))
        val rows = applyOutboxSentToChatRows(chats, entry, saved)
        assertEquals("srv-1", rows.single().lastMessageId)
        assertEquals("sent", rows.single().lastStatus)
    }

    private fun entry(id: String, clientId: String, optimisticId: String) = OutboxEntry(
        id = id,
        clientId = clientId,
        userId = "u1",
        chatId = "chat-1",
        body = OutboxMessageBody(clientId = clientId, text = "hi"),
        optimisticId = optimisticId,
    )

    private fun outgoing(id: String, clientId: String, text: String) = Message(
        id = id,
        chatId = "chat-1",
        senderId = "me",
        senderName = null,
        direction = "outgoing",
        kind = "text",
        text = text,
        timestamp = "2026-12-28T10:00:00Z",
        status = "pending",
        deleted = false,
        pending = true,
        clientId = clientId,
    )

    private fun incoming(id: String, clientId: String, text: String) = Message(
        id = id,
        chatId = "chat-1",
        senderId = "me",
        senderName = null,
        direction = "outgoing",
        kind = "text",
        text = text,
        timestamp = "2026-12-28T10:00:01Z",
        status = "sent",
        deleted = false,
        clientId = clientId,
        remoteId = "wa-1",
    )

    private fun chat(id: String) = dev.ppipac.spike.data.Chat(
        id = id,
        title = "Chat",
        kind = "direct",
        unreadCount = 0,
        muted = false,
        lastMessageAt = "2026-12-28T10:00:00Z",
        preview = "hi",
        lastMessageId = "local:1",
        lastDirection = "outgoing",
        lastMessageClientId = "client-1",
        lastStatus = "pending",
    )
}
