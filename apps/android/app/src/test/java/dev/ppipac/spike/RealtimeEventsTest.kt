package dev.ppipac.spike

import dev.ppipac.spike.data.RealtimeEvents
import dev.ppipac.spike.data.Message
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RealtimeEventsTest {

    private fun message(id: String, timestamp: String, text: String = id) = Message(
        id = id,
        chatId = "c1",
        senderId = "u1",
        senderName = "Ana",
        direction = "incoming",
        kind = "text",
        text = text,
        timestamp = timestamp,
        status = "sent",
        deleted = false,
    )

    @Test
    fun seenSetRemembersOnceAndEvictsOldest() {
        val seen = RealtimeEvents.SeenEvents(limit = 3)
        assertFalse(seen.remember("a"))
        assertTrue(seen.remember("a"))
        assertTrue(seen.contains("a"))
        assertFalse(seen.remember("b"))
        assertFalse(seen.remember("c"))
        assertEquals(3, seen.size)
        assertFalse(seen.remember("d"))
        assertEquals(3, seen.size)
        assertFalse(seen.contains("a"))
        assertTrue(seen.contains("b"))
        assertTrue(seen.contains("d"))
        assertEquals(1_000, RealtimeEvents.SEEN_LIMIT)
    }

    @Test
    fun duplicateMessageIsIgnoredBeforeRemembering() {
        val seen = RealtimeEvents.SeenEvents()
        seen.remember("new:m1")
        val plan = RealtimeEvents.planNewMessage(seen, "new:m1", logLoaded = true)
        assertFalse(plan.applyToLog)
        assertFalse(plan.remember)
        assertFalse(plan.catchUp)
    }

    @Test
    fun loadedLogAppliesAndRemembers() {
        val seen = RealtimeEvents.SeenEvents()
        val plan = RealtimeEvents.planNewMessage(seen, "new:m1", logLoaded = true)
        assertTrue(plan.applyToLog)
        assertTrue(plan.remember)
        assertFalse(plan.catchUp)
    }

    @Test
    fun missingLogLeavesEventUnrememberedForReplay() {
        val seen = RealtimeEvents.SeenEvents()
        val first = RealtimeEvents.planNewMessage(seen, "new:m1", logLoaded = false)
        assertFalse(first.applyToLog)
        assertFalse(first.remember)
        assertTrue(first.catchUp)
        assertFalse(seen.contains("new:m1"))

        val replay = RealtimeEvents.planNewMessage(seen, "new:m1", logLoaded = true)
        assertTrue(replay.applyToLog)
        assertTrue(replay.remember)
        assertFalse(replay.catchUp)
    }

    @Test
    fun insertReplacesExistingIdInPlace() {
        val existing = listOf(
            message("m1", "2026-12-18T09:00:00Z", "old"),
            message("m2", "2026-12-18T09:01:00Z", "second"),
        )
        val next = RealtimeEvents.insertLoadedMessage(
            existing,
            message("m1", "2026-12-18T09:00:00Z", "new"),
        )
        assertEquals(listOf("m1", "m2"), next.map { it.id })
        assertEquals("new", next.first().text)
    }

    @Test
    fun insertAddsNewMessageInChronologicalOrder() {
        val existing = listOf(
            message("m1", "2026-12-18T09:00:00Z"),
            message("m3", "2026-12-18T09:02:00Z"),
        )
        val next = RealtimeEvents.insertLoadedMessage(
            existing,
            message("m2", "2026-12-18T09:01:00Z"),
        )
        assertEquals(listOf("m1", "m2", "m3"), next.map { it.id })
    }
}
