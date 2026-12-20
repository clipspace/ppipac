package dev.ppipac.spike

import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PollOption
import dev.ppipac.spike.data.PollTotal
import dev.ppipac.spike.data.PollVote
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

    private fun poll(
        question: String = "Lunch?",
        totals: List<PollTotal> = listOf(PollTotal("o1", 0), PollTotal("o2", 0)),
        votes: List<PollVote> = emptyList(),
        countsPartial: Boolean = false,
        anonymous: Boolean = false,
    ) = Poll(
        id = "p1",
        question = question,
        options = listOf(PollOption("o1", "Pizza"), PollOption("o2", "Sushi")),
        native = true,
        anonymous = anonymous,
        countsPartial = countsPartial,
        votes = votes,
        totals = totals,
    )

    private fun chat(
        id: String = "c1",
        lastMessageId: String? = "m1",
        preview: String? = "old preview",
        muted: Boolean = false,
    ) = Chat(
        id = id,
        title = "Chat",
        kind = "group",
        unreadCount = 2,
        muted = muted,
        lastMessageAt = "2026-12-19T09:00:00Z",
        preview = preview,
        lastMessageId = lastMessageId,
        lastDirection = "incoming",
        lastKind = "text",
        lastHasPoll = false,
        lastStatus = "sent",
        lastMessageText = "old text",
        lastMessageTimestamp = "2026-12-19T08:00:00Z",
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

    @Test
    fun messageUpdatedMergesTheStoredPollIntoTheIncomingMessage() {
        val stored = message("m1", "2026-12-19T09:00:00Z").copy(
            poll = poll(
                totals = listOf(PollTotal("o1", 5), PollTotal("o2", 4)),
                votes = listOf(PollVote("o1", "me", "Me", "2026-12-19T09:00:00Z")),
            ),
        )
        val incoming = message("m1", "2026-12-19T09:00:00Z").copy(
            poll = poll(
                question = "Dinner?",
                totals = listOf(PollTotal("o1", 2), PollTotal("o2", 1)),
                countsPartial = true,
            ),
        )
        val merged = RealtimeEvents.mergeMessagePoll(incoming, stored)
        assertEquals("Dinner?", merged.poll?.question)
        assertEquals(listOf(5, 4), merged.poll?.totals?.map { it.count })
        assertTrue(merged.poll?.countsPartial == true)
        assertEquals(listOf("o1"), merged.poll?.votes?.map { it.optionId })
    }

    @Test
    fun messageUpdatedKeepsTheIncomingMessageWhenEitherPollIsMissing() {
        val incomingWithPoll = message("m1", "2026-12-19T09:00:00Z").copy(poll = poll())
        val incomingWithoutPoll = message("m1", "2026-12-19T09:00:00Z")
        val storedWithPoll = message("m1", "2026-12-19T09:00:00Z").copy(poll = poll())
        val storedWithoutPoll = message("m1", "2026-12-19T09:00:00Z")

        assertEquals(incomingWithPoll, RealtimeEvents.mergeMessagePoll(incomingWithPoll, null))
        assertEquals(
            incomingWithPoll,
            RealtimeEvents.mergeMessagePoll(incomingWithPoll, storedWithoutPoll),
        )
        assertEquals(
            incomingWithoutPoll,
            RealtimeEvents.mergeMessagePoll(incomingWithoutPoll, storedWithPoll),
        )
    }

    @Test
    fun barePollUpdateMergesOnlyWhenTheStoredMessageHasAPoll() {
        val incoming = poll(
            question = "Dinner?",
            totals = listOf(PollTotal("o1", 2), PollTotal("o2", 1)),
            countsPartial = true,
        )
        assertEquals(incoming, RealtimeEvents.mergeStoredPoll(null, incoming))
        val stored = poll(
            totals = listOf(PollTotal("o1", 5), PollTotal("o2", 4)),
        )
        val merged = RealtimeEvents.mergeStoredPoll(stored, incoming)
        assertEquals("Dinner?", merged.question)
        assertEquals(listOf(5, 4), merged.totals.map { it.count })
        assertTrue(merged.countsPartial)
    }

    @Test
    fun patchLoadedPollReplacesOnlyTheMatchingMessagePoll() {
        val messages = listOf(
            message("m1", "2026-12-19T09:00:00Z").copy(poll = poll()),
            message("m2", "2026-12-19T09:01:00Z", "later"),
        )
        val next = poll(question = "Dinner?")
        val patched = RealtimeEvents.patchLoadedPoll(messages, "m1", next)
        assertEquals(next, patched[0].poll)
        assertEquals("later", patched[1].text)
        assertEquals(null, patched[1].poll)
        assertEquals(messages, RealtimeEvents.patchLoadedPoll(messages, "missing", next))
    }

    @Test
    fun wholeMessagePollUpdateRefreshesOnlyItsInboxRow() {
        val rows = listOf(
            chat(id = "c1", lastMessageId = "m1", preview = "old preview"),
            chat(id = "c2", lastMessageId = "m2", preview = "other chat"),
        )
        val incoming = message("m1", "2026-12-19T09:00:00Z").copy(
            kind = "media",
            direction = "outgoing",
            status = "read",
            poll = poll(question = "Dinner?"),
        )
        val next = RealtimeEvents.applyPollMessageToChats(rows, incoming)
        val updated = next.first { it.id == "c1" }
        assertEquals("Poll: Dinner?", updated.preview)
        assertEquals("outgoing", updated.lastDirection)
        assertEquals("media", updated.lastKind)
        assertTrue(updated.lastHasPoll)
        assertEquals("read", updated.lastStatus)
        assertEquals("2026-12-19T09:00:00Z", updated.lastMessageTimestamp)
        assertEquals(rows[1], next.first { it.id == "c2" })
    }

    @Test
    fun barePollUpdateRefreshesOnlyTheLastMessageRowPreview() {
        val rows = listOf(
            chat(id = "c1", lastMessageId = "m1", preview = "old preview"),
            chat(id = "c2", lastMessageId = "m2", preview = "other chat"),
        )
        val next = RealtimeEvents.applyPollToChats(
            rows,
            "m1",
            poll(question = "Dinner?"),
        )
        val updated = next.first { it.id == "c1" }
        assertEquals("Poll: Dinner?", updated.preview)
        assertTrue(updated.lastHasPoll)
        assertEquals("old text", updated.lastMessageText)
        assertEquals(rows[1], next.first { it.id == "c2" })
    }
}
