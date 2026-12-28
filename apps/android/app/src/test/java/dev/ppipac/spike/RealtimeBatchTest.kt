package dev.ppipac.spike

import dev.ppipac.spike.data.RealtimeBatch
import dev.ppipac.spike.data.RealtimeBatch.Event
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class RealtimeBatchTest {

    private fun messageNew(id: String) = Event("message.new", mapOf("message" to mapOf("id" to id)))

    private fun receipt(
        chatId: String,
        ids: List<String>,
        status: String? = null,
        reads: List<Map<String, Any?>>? = null,
    ) = Event(
        "receipt",
        buildMap {
            put("chat_id", chatId)
            put("message_ids", ids)
            if (status != null) put("status", status)
            if (reads != null) put("reads", reads)
        },
    )

    @Test
    fun repeatedMessageUpdatedKeepsLatestPosition() {
        val events = listOf(
            Event("message.updated", mapOf("message" to mapOf("id" to "m1", "text" to "a"))),
            messageNew("m2"),
            Event("message.updated", mapOf("message" to mapOf("id" to "m1", "text" to "b"))),
        )
        val out = RealtimeBatch.coalesceRealtimeEvents(events)
        assertEquals(listOf(messageNew("m2"), events[2]), out)
    }

    @Test
    fun chatUpdatedDedupedPerChatIdLatestWins() {
        val events = listOf(
            Event("chat.updated", mapOf("chat" to mapOf("id" to "c1", "title" to "old"))),
            Event("chat.updated", mapOf("chat" to mapOf("id" to "c2", "title" to "two"))),
            Event("chat.updated", mapOf("chat" to mapOf("id" to "c1", "title" to "new"))),
        )
        val out = RealtimeBatch.coalesceRealtimeEvents(events)
        assertEquals(listOf(events[1], events[2]), out)
    }

    @Test
    fun preservesOrderAndMultiplicityOfNewAndDeleted() {
        val events = listOf(
            messageNew("m1"),
            Event("message.deleted", mapOf("message_id" to "m0", "chat_id" to "c1")),
            messageNew("m2"),
            messageNew("m1"),
            receipt("c1", listOf("m1")),
        )
        assertEquals(events, RealtimeBatch.coalesceRealtimeEvents(events))
    }

    @Test
    fun repeatedReceiptForOneMessageKeepsLatest() {
        val events = listOf(
            Event(
                "receipt",
                mapOf(
                    "chat_id" to "c1",
                    "message_ids" to listOf("m1"),
                    "status" to "pending",
                    "timestamp" to "2026-12-09T10:00:00.000Z",
                ),
            ),
            messageNew("m2"),
            Event(
                "receipt",
                mapOf(
                    "chat_id" to "c1",
                    "message_ids" to listOf("m1"),
                    "status" to "delivered",
                    "timestamp" to "2026-12-09T10:00:00.050Z",
                ),
            ),
            Event(
                "receipt",
                mapOf(
                    "chat_id" to "c1",
                    "message_ids" to listOf("m1"),
                    "status" to "read",
                    "timestamp" to "2026-12-09T10:00:00.080Z",
                ),
            ),
        )
        assertEquals(listOf(messageNew("m2"), events[3]), RealtimeBatch.coalesceRealtimeEvents(events))
    }

    @Test
    fun keepsReceiptsForDifferentChatsAndMessages() {
        val events = listOf(
            receipt("c1", listOf("m1"), "sent"),
            receipt("c1", listOf("m2"), "sent"),
            receipt("c2", listOf("m1"), "sent"),
        )
        assertEquals(events, RealtimeBatch.coalesceRealtimeEvents(events))
    }

    @Test
    fun foldsReceiptStatusForwardOnlyWithFailedRules() {
        fun onlyStatus(statuses: List<String>): String? {
            val events = statuses.map { receipt("c1", listOf("m1"), it) }
            val out = RealtimeBatch.coalesceRealtimeEvents(events)
            assertEquals(1, out.size)
            return out[0].data?.get("status") as? String
        }
        assertEquals("read", onlyStatus(listOf("read", "delivered")))
        assertEquals("failed", onlyStatus(listOf("read", "failed")))
        assertEquals("sent", onlyStatus(listOf("read", "failed", "sent")))
    }

    @Test
    fun keepsPartialReadersAcrossDeliveredCoalescing() {
        val reader = mapOf(
            "message_id" to "m1",
            "remote_id" to "u1",
            "name" to "Ina",
            "read_at" to "t1",
        )
        val out = RealtimeBatch.coalesceRealtimeEvents(
            listOf(
                receipt("c1", listOf("m1"), "delivered", listOf(reader)),
                receipt("c1", listOf("m1"), "delivered"),
            ),
        )
        assertEquals(1, out.size)
        assertEquals("delivered", out[0].data?.get("status"))
        assertEquals(listOf(reader), out[0].data?.get("reads"))
    }

    @Test
    fun keepsPartialReadersWhenLaterReceiptPromotesToRead() {
        val first = mapOf("message_id" to "m1", "remote_id" to "u1", "name" to "Ina", "read_at" to "t1")
        val second = mapOf("message_id" to "m1", "remote_id" to "u2", "name" to "Adam", "read_at" to "t2")
        val out = RealtimeBatch.coalesceRealtimeEvents(
            listOf(
                receipt("c1", listOf("m1"), "delivered", listOf(first)),
                receipt("c1", listOf("m1"), "read", listOf(second)),
            ),
        )
        assertEquals(1, out.size)
        assertEquals("read", out[0].data?.get("status"))
        assertEquals(listOf(second, first), out[0].data?.get("reads"))
    }

    @Test
    fun keepsReadReadersOnSurvivingFailedReceipt() {
        val reader = mapOf("message_id" to "m1", "remote_id" to "u1", "read_at" to "t1")
        val out = RealtimeBatch.coalesceRealtimeEvents(
            listOf(
                receipt("c1", listOf("m1"), "read", listOf(reader)),
                receipt("c1", listOf("m1"), "failed"),
            ),
        )
        assertEquals(1, out.size)
        assertEquals("failed", out[0].data?.get("status"))
        assertEquals(listOf(reader), out[0].data?.get("reads"))
    }

    @Test
    fun keepsUncoveredMultiMessageIdsAndCarriesReadersForward() {
        val first = mapOf("message_id" to "m1", "remote_id" to "u1", "read_at" to "t1")
        val second = mapOf("message_id" to "m2", "remote_id" to "u2", "read_at" to "t2")
        val third = mapOf("message_id" to "m1", "remote_id" to "u3", "read_at" to "t3")
        val out = RealtimeBatch.coalesceRealtimeEvents(
            listOf(
                receipt("c1", listOf("m1", "m2"), "read", listOf(first, second)),
                receipt("c1", listOf("m1"), "read", listOf(third)),
            ),
        )
        assertEquals(2, out.size)
        assertEquals(listOf("m2"), out[0].data?.get("message_ids"))
        assertEquals(listOf(second), out[0].data?.get("reads"))
        assertEquals(listOf("m1"), out[1].data?.get("message_ids"))
        assertEquals(listOf(third, first), out[1].data?.get("reads"))
    }

    @Test
    fun splitsSingleReceiptByStatus() {
        val out = RealtimeBatch.coalesceRealtimeEvents(
            listOf(
                receipt("c1", listOf("m1"), "delivered"),
                receipt("c1", listOf("m2"), "read"),
                receipt("c1", listOf("m1", "m2"), "read"),
            ),
        )
        // m1's final status is read (last receipt), so the combined receipt keeps
        // both ids in the read group at the last position.
        assertEquals(1, out.size)
        assertEquals(listOf("m1", "m2"), out[0].data?.get("message_ids"))
        assertEquals("read", out[0].data?.get("status"))
    }

    @Test
    fun keepsUnkeyedUpdatesAndEmptyBatch() {
        val events = listOf(
            Event("message.updated", emptyMap()),
            Event("chat.updated", emptyMap()),
        )
        assertEquals(events, RealtimeBatch.coalesceRealtimeEvents(events))
        assertEquals(emptyList<Event>(), RealtimeBatch.coalesceRealtimeEvents(emptyList()))
    }

    @Test
    fun flushesImmediatelyForReadyLockAndAtCap() {
        assertTrue(RealtimeBatch.shouldFlushRealtimeEvent("ready", 1))
        assertTrue(RealtimeBatch.shouldFlushRealtimeEvent("vault.locked", 1))
        assertTrue(RealtimeBatch.shouldFlushRealtimeEvent("error", 1))
        assertEquals(false, RealtimeBatch.shouldFlushRealtimeEvent("message.new", 1))
        assertTrue(
            RealtimeBatch.shouldFlushRealtimeEvent(
                "message.new",
                RealtimeBatch.REALTIME_BATCH_MAX,
            ),
        )
        assertTrue(RealtimeBatch.REALTIME_BATCH_MS in 1..150)
    }

    @Test
    fun runRealtimeEventsIsolatesThrowingHandler() {
        val seen = ArrayList<String>()
        val errors = ArrayList<String>()
        RealtimeBatch.runRealtimeEvents(
            events = listOf(
                Event("message.new", mapOf("id" to "m1")),
                Event("message.updated", mapOf("id" to "bad")),
                Event("chat.updated", mapOf("id" to "c1")),
            ),
            handle = { event ->
                if (event.type == "message.updated") error("bad payload")
                seen.add(event.type)
            },
            onError = { _, event -> errors.add(event.type) },
        )
        assertEquals(listOf("message.new", "chat.updated"), seen)
        assertEquals(listOf("message.updated"), errors)
    }

    private data class Notice(
        override val chatId: String,
        val title: String,
        val body: String,
        val at: Long,
    ) : RealtimeBatch.Notice

    private fun set(chatId: String, body: String) =
        RealtimeBatch.NoticeOp.SetNotice(Notice(chatId, "t", body, 1))

    private fun clear(chatId: String): RealtimeBatch.NoticeOp<Notice> =
        RealtimeBatch.NoticeOp.ClearNotice(chatId)

    @Test
    fun noticeOpsKeepLatestAndClearMatchingChatOnly() {
        val latest = RealtimeBatch.applyNoticeOps(
            null,
            listOf(set("c1", "one"), set("c2", "two"), set("c3", "three")),
        )
        assertEquals(Notice("c3", "t", "three", 1), latest)

        assertNull(RealtimeBatch.applyNoticeOps(Notice("c1", "t", "one", 1), listOf(set("c1", "one"), clear("c1"))))
        assertEquals(
            Notice("c1", "t", "one", 1),
            RealtimeBatch.applyNoticeOps(Notice("c2", "t", "other", 1), listOf(set("c1", "one"), clear("c2"))),
        )
        val current = Notice("c1", "t", "one", 1)
        assertSame(current, RealtimeBatch.applyNoticeOps(current, emptyList()))
    }
}
