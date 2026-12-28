package dev.ppipac.spike

import dev.ppipac.spike.data.CachePersistScheduler
import dev.ppipac.spike.data.CachePersistTimer
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PollOption
import dev.ppipac.spike.data.RAW_METADATA_KEYS
import dev.ppipac.spike.data.trimPersistedRawMetadata
import dev.ppipac.spike.data.trimRawMetadata
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class Row17Test {

    private class FakeTimer : CachePersistTimer {
        data class Task(
            val due: Long,
            val action: () -> Unit,
            var cancelled: Boolean = false,
            var fired: Boolean = false,
        )

        var clock = 0L
        val tasks = ArrayList<Task>()

        override fun arm(delayMs: Long, action: () -> Unit): () -> Unit {
            val task = Task(clock + maxOf(0L, delayMs), action)
            tasks.add(task)
            return { task.cancelled = true }
        }

        fun advance(ms: Long) {
            clock += ms
            while (true) {
                val next = tasks
                    .filter { !it.cancelled && !it.fired && it.due <= clock }
                    .minByOrNull { it.due } ?: break
                next.fired = true
                next.action()
            }
        }
    }

    private fun scheduler(
        persist: () -> Unit,
        delayMs: Long = 1_000,
        maxWaitMs: Long = 5_000,
        timer: FakeTimer,
    ) = CachePersistScheduler(
        persist = persist,
        delayMs = delayMs,
        maxWaitMs = maxWaitMs,
        now = { timer.clock },
        timer = timer,
    )

    @Test
    fun persistSchedulerDebouncesABurstIntoOneTrailingWrite() {
        val timer = FakeTimer()
        var calls = 0
        val s = scheduler({ calls += 1 }, timer = timer)
        s.schedule()
        timer.advance(600)
        s.schedule()
        timer.advance(600)
        s.schedule()
        assertEquals(0, calls)
        timer.advance(999)
        assertEquals(0, calls)
        timer.advance(1)
        assertEquals(1, calls)
        assertFalse(s.pending)
    }

    @Test
    fun persistSchedulerForcesWriteWithinMaxWaitDuringContinuousEvents() {
        val timer = FakeTimer()
        var calls = 0
        val s = scheduler({ calls += 1 }, delayMs = 1_000, maxWaitMs = 3_000, timer = timer)
        repeat(4) {
            s.schedule()
            timer.advance(600)
        }
        s.schedule()
        // 2400ms elapsed; max wait leaves 600ms.
        assertEquals(0, calls)
        timer.advance(599)
        assertEquals(0, calls)
        timer.advance(1)
        assertEquals(1, calls)
        assertFalse(s.pending)
    }

    @Test
    fun persistSchedulerFlushCancelImmediateAndFreshWindow() {
        val timer = FakeTimer()
        var calls = 0
        val s = scheduler({ calls += 1 }, timer = timer)
        s.schedule()
        assertTrue(s.pending)
        s.flush()
        assertEquals(1, calls)
        assertFalse(s.pending)
        s.flush()
        assertEquals(1, calls)
        timer.advance(5_000)
        assertEquals(1, calls)

        s.schedule(0)
        assertEquals(1, calls)
        timer.advance(0)
        assertEquals(2, calls)

        s.schedule()
        s.cancel()
        assertFalse(s.pending)
        timer.advance(5_000)
        assertEquals(2, calls)
        s.schedule()
        timer.advance(1_000)
        assertEquals(3, calls)

        val timer2 = FakeTimer()
        var calls2 = 0
        val s2 = scheduler({ calls2 += 1 }, delayMs = 1_000, maxWaitMs = 2_000, timer = timer2)
        s2.schedule()
        timer2.advance(2_000)
        assertEquals(1, calls2)
        s2.schedule()
        timer2.advance(999)
        assertEquals(1, calls2)
        timer2.advance(1)
        assertEquals(2, calls2)
    }

    @Test
    fun rawMetadataTrimsToTheClientAllowlistAndNullsEmpty() {
        assertTrue(RAW_METADATA_KEYS.contains("send_error"))
        val raw = linkedMapOf<String, Any?>(
            "transcript" to "hi",
            "media_group_id" to "g1",
            "huge_payload" to "x".repeat(100),
            "unknown" to true,
        )
        assertEquals(
            mapOf("transcript" to "hi", "media_group_id" to "g1"),
            trimRawMetadata(raw),
        )
        assertNull(trimRawMetadata(null))
        assertNull(trimRawMetadata("text"))
        assertNull(trimRawMetadata(listOf(1, 2)))
        assertNull(trimRawMetadata(mapOf("only_unused" to true)))
        assertNull(trimRawMetadata(emptyMap<String, Any?>()))
        // Nested persisted tree keeps non-metadata fields untouched.
        val tree = linkedMapOf<String, Any?>(
            "queries" to listOf(
                linkedMapOf(
                    "queryKey" to listOf("messages", "c1"),
                    "state" to linkedMapOf(
                        "data" to linkedMapOf(
                            "pages" to listOf(
                                linkedMapOf(
                                    "messages" to listOf(
                                        linkedMapOf(
                                            "id" to "m1",
                                            "text" to "hi",
                                            "raw_metadata" to linkedMapOf(
                                                "transcript" to "hi",
                                                "huge_payload" to "x".repeat(100),
                                            ),
                                        ),
                                    ),
                                ),
                            ),
                        ),
                    ),
                ),
            ),
        )
        val cleaned = trimPersistedRawMetadata(tree) as Map<*, *>
        val cleanedMessage = (((((cleaned["queries"] as List<*>)[0] as Map<*, *>)["state"] as Map<*, *>)["data"] as Map<*, *>)["pages"] as List<*>)[0]
            .let { it as Map<*, *> }
            .let { (it["messages"] as List<*>)[0] as Map<*, *> }
        assertEquals(mapOf("transcript" to "hi"), cleanedMessage["raw_metadata"])
        assertEquals("hi", cleanedMessage["text"])
        // Non-message tree is returned by reference.
        val untouched = linkedMapOf<String, Any?>("chats" to listOf(1), "raw_metadata" to null)
        assertSame(untouched, trimPersistedRawMetadata(untouched))
    }

    private fun outgoing(
        id: String,
        clientId: String? = null,
        status: String = "pending",
        text: String? = "hello",
        remoteId: String? = null,
        media: MediaRef? = null,
        rawMetadata: Map<String, Any?>? = null,
        poll: Poll? = null,
        viewedAt: String? = null,
        timestamp: String = "2026-12-20T10:00:00Z",
        mentions: List<dev.ppipac.spike.data.MentionRef> = emptyList(),
    ) = Message(
        id = id,
        chatId = "c1",
        senderId = "me",
        senderName = "Me",
        direction = "outgoing",
        kind = if (media != null) media.kind else "text",
        text = text,
        timestamp = timestamp,
        status = status,
        deleted = false,
        media = media,
        poll = poll,
        viewedAt = viewedAt,
        pending = status == "pending",
        failed = status == "failed",
        clientId = clientId,
        rawMetadata = rawMetadata,
        remoteId = remoteId,
        mentions = mentions,
    )

    private fun media(id: String = "media-1") = MediaRef(
        id = id,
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

    @Test
    fun dedupeMergesLocalAndSavedByClientIdKeepingCaptionAndRemovingSendError() {
        val local = outgoing(
            id = "local:1:2",
            clientId = "cid-1",
            status = "failed",
            text = "sunset caption",
            rawMetadata = mapOf(
                "send_error" to mapOf(
                    "code" to "unconfirmed",
                    "message" to "no send response",
                    "at" to "2026-12-20T10:00:01.000Z",
                ),
            ),
        ).copy(kind = "image", pendingMediaId = "media-1")
        val saved = outgoing(
            id = "server-1",
            clientId = "cid-1",
            status = "sent",
            text = null,
            media = media(),
            remoteId = "wa-remote-1",
        )
        val rows = MessageCache.dedupeMessages(listOf(local, saved))
        assertEquals(1, rows.size)
        val row = rows.single()
        assertEquals("server-1", row.id)
        assertEquals("cid-1", row.clientId)
        assertEquals("sent", row.status)
        assertEquals("media-1", row.media?.id)
        assertEquals("sunset caption", row.text)
        assertEquals("wa-remote-1", row.remoteId)
        assertNull(row.rawMetadata?.get("send_error"))
    }

    @Test
    fun dedupeMergesRemoteIdDuplicatesAndKeepsDistinctServerMessages() {
        val first = outgoing("server-1", status = "sent", remoteId = "wa-1")
        val duplicate = outgoing("server-2", status = "delivered", remoteId = "wa-1")
        val merged = MessageCache.dedupeMessages(listOf(first, duplicate))
        assertEquals(1, merged.size)
        assertEquals("delivered", merged.single().status)
        assertEquals("wa-1", merged.single().remoteId)
        val two = MessageCache.dedupeMessages(
            listOf(
                first,
                outgoing("server-3", status = "sent", remoteId = "wa-2"),
            ),
        )
        assertEquals(2, two.size)
    }

    @Test
    fun dedupeMergesMediaGroupDuplicatesAndKeepsCaptionSeparate() {
        val firstMedia = outgoing(
            id = "server-m1",
            clientId = "cid-media",
            status = "failed",
            text = null,
            media = media(),
            rawMetadata = mapOf("media_group_id" to "group-1", "media_group_role" to "media"),
        )
        val duplicateMedia = outgoing(
            id = "server-m2",
            clientId = "other-cid",
            status = "sent",
            text = null,
            media = media(),
            rawMetadata = mapOf("media_group_id" to "group-1", "media_group_role" to "media"),
        )
        val caption = outgoing(
            id = "server-cap",
            clientId = "caption:abc",
            status = "sent",
            text = "caption",
            rawMetadata = mapOf(
                "media_group_id" to "group-1",
                "media_group_role" to "caption",
                "caption_of" to "server-m1",
            ),
        )
        val rows = MessageCache.dedupeMessages(listOf(firstMedia, duplicateMedia, caption))
        assertEquals(listOf("server-cap", "server-m2"), rows.map { it.id }.sorted())
        assertEquals("sent", rows.first { it.id == "server-m2" }.status)
    }

    @Test
    fun dedupeKeepsFailedOverPendingAndLoserOnlyVisibleState() {
        val pending = outgoing("server-pending", clientId = "cid-1", status = "pending")
        val failed = outgoing(
            "server-failed",
            clientId = "cid-1",
            status = "failed",
            rawMetadata = mapOf(
                "send_error" to mapOf(
                    "code" to "unconfirmed",
                    "message" to "no send response",
                    "at" to "2026-12-20T10:00:01.000Z",
                ),
            ),
        )
        val keptFailed = MessageCache.dedupeMessages(listOf(pending, failed)).single()
        assertEquals("failed", keptFailed.status)
        @Suppress("UNCHECKED_CAST")
        assertEquals(
            "unconfirmed",
            ((keptFailed.rawMetadata!!["send_error"] as Map<String, Any?>)["code"]),
        )

        val poll = Poll(
            id = "poll-1",
            question = "Q?",
            options = listOf(PollOption("o1", "Yes")),
        )
        val winner = outgoing("server-1", clientId = "cid-1", status = "sent")
        val loser = outgoing(
            "server-2",
            clientId = "cid-1",
            status = "pending",
            poll = poll,
            viewedAt = "2026-12-20T10:00:06Z",
        )
        val merged = MessageCache.dedupeMessages(listOf(winner, loser)).single()
        assertEquals("sent", merged.status)
        assertEquals("poll-1", merged.poll?.id)
        assertEquals("2026-12-20T10:00:06Z", merged.viewedAt)
    }

    @Test
    fun insertReconcilesByRemoteIdAndMediaGroupAndPreservesPageDedupe() {
        val first = outgoing("server-1", clientId = null, status = "pending", remoteId = "wa-1")
        val echo = outgoing("server-2", clientId = null, status = "sent", remoteId = "wa-1")
        val rows = MessageCache.insertMessage(listOf(first), echo)
        assertEquals(1, rows.size)
        assertEquals("sent", rows.single().status)

        val mediaRow = outgoing(
            "server-m1",
            clientId = "cid-media",
            status = "failed",
            text = null,
            media = media(),
            rawMetadata = mapOf("media_group_id" to "g-1", "media_group_role" to "media"),
        )
        val dupMedia = outgoing(
            "server-m2",
            clientId = "other-cid",
            status = "sent",
            text = null,
            media = media(),
            rawMetadata = mapOf("media_group_id" to "g-1", "media_group_role" to "media"),
        )
        val inserted = MessageCache.insertMessage(
            MessageCache.insertMessage(emptyList(), mediaRow),
            dupMedia,
        )
        assertEquals(1, inserted.size)
        assertEquals("sent", inserted.single().status)

        val page = listOf(first, echo)
        val preserved = MessageCache.preserveOptimisticOnPage(
            existing = emptyList(),
            page = page,
            olderThanMs = null,
            now = 1_798_286_400_000L,
        )
        assertEquals(1, preserved.size)
        assertEquals("sent", preserved.single().status)
    }

    @Test
    fun cacheV12RoundTripsRemoteIdAndTrimmedRawMetadataAndDedupesOnDecode() {
        val local = outgoing(
            id = "local:1",
            clientId = "cid-1",
            status = "failed",
            text = "caption",
            rawMetadata = mapOf(
                "media_group_id" to "g-1",
                "media_group_role" to "media",
                "unknown_huge" to "x".repeat(100),
            ),
        )
        val saved = outgoing(
            id = "server-1",
            clientId = "cid-1",
            status = "sent",
            text = null,
            media = media(),
            remoteId = "wa-remote-1",
            rawMetadata = mapOf("transcript" to "voice"),
        )
        val raw = MessageCache.encode(
            dev.ppipac.spike.data.CachedWorkspace(
                savedAt = 1_000L,
                chats = emptyList(),
                messages = mapOf("c1" to listOf(saved, local)),
            ),
        )
        val decoded = MessageCache.decode(raw, 1_000L)!!
        val rows = decoded.messages["c1"]!!
        assertEquals(1, rows.size)
        val row = rows.single()
        assertEquals("server-1", row.id)
        assertEquals("wa-remote-1", row.remoteId)
        assertEquals("caption", row.text)
        assertEquals("voice", row.rawMetadata?.get("transcript"))
        assertNull(row.rawMetadata?.get("unknown_huge"))
        // A trimmed raw_metadata JSON never keeps unknown provider keys.
        val raw2 = MessageCache.encode(
            dev.ppipac.spike.data.CachedWorkspace(
                savedAt = 1_000L,
                chats = emptyList(),
                messages = mapOf("c1" to listOf(saved)),
            ),
        )
        val decoded2 = MessageCache.decode(raw2, 1_000L)!!
        assertEquals("transcript", decoded2.messages["c1"]!!.single().rawMetadata?.keys?.single())
    }
}
