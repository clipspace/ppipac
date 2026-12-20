package dev.ppipac.spike

import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.applyReadChats
import dev.ppipac.spike.data.markAllReadText
import dev.ppipac.spike.data.planMarkAllRead
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** The inbox "Mark all as read" decisions from `lib/mark-all-read.ts`. */
class MarkAllReadTest {

    private fun chat(
        id: String,
        unread: Int,
        title: String = id,
        at: String? = "2026-12-16T10:00:00Z",
        preview: String? = "hi",
        lastMessageId: String? = "m-$id",
        lastDirection: String? = "incoming",
        lastKind: String? = "text",
        lastStatus: String? = null,
        lastMessageText: String? = "hi",
        lastMessageTimestamp: String? = "2026-12-16T10:00:00Z",
    ) = Chat(
        id = id,
        title = title,
        kind = "direct",
        unreadCount = unread,
        muted = false,
        lastMessageAt = at,
        preview = preview,
        lastMessageId = lastMessageId,
        lastDirection = lastDirection,
        lastKind = lastKind,
        lastStatus = lastStatus,
        lastMessageText = lastMessageText,
        lastMessageTimestamp = lastMessageTimestamp,
    )

    @Test
    fun alwaysAsksForTheWholeInboxWithNoSourceFilter() {
        val dialog = planMarkAllRead()
        assertEquals("Mark all as read?", dialog.title)
        assertTrue(dialog.message.contains("every chat"))
        assertFalse(Regex("WhatsApp|Telegram|Discord").containsMatchIn(dialog.message))
    }

    @Test
    fun onlyTheConfirmActionIsPrimary() {
        val dialog = planMarkAllRead()
        assertEquals(listOf("Cancel", "Mark all read"), dialog.actions.map { it.label })
        assertTrue(dialog.cancel.cancel)
        assertFalse(dialog.confirm.cancel)
        assertEquals("Mark all read", dialog.confirm.label)
    }

    @Test
    fun clearsCountersAndKeepsTheOtherRowsAndLastMessageFacts() {
        val rows = listOf(
            chat("a", unread = 3, lastStatus = "read", lastKind = "text"),
            chat("b", unread = 1),
        )
        val returned = chat(
            "a",
            unread = 0,
            preview = null,
            lastMessageId = null,
            lastDirection = null,
            lastKind = null,
            lastStatus = null,
            lastMessageText = null,
            lastMessageTimestamp = null,
        )
        val next = applyReadChats(rows, listOf(returned))

        assertEquals(2, next.size)
        val a = next.first { it.id == "a" }
        assertEquals(0, a.unreadCount)
        assertEquals("m-a", a.lastMessageId)
        assertEquals("incoming", a.lastDirection)
        assertEquals("read", a.lastStatus)
        assertEquals("hi", a.preview)
        assertEquals("hi", a.lastMessageText)
        assertEquals("2026-12-16T10:00:00Z", a.lastMessageTimestamp)
        assertEquals(1, next.first { it.id == "b" }.unreadCount)
    }

    @Test
    fun addsAChatTheInboxHadNotCachedYet() {
        val next = applyReadChats(listOf(chat("a", 3)), listOf(chat("new", 0, lastMessageId = null)))
        assertEquals(2, next.size)
        assertEquals(null, next.first { it.id == "new" }.lastMessageId)
    }

    @Test
    fun emptyResponseKeepsTheSameList() {
        val rows = listOf(chat("a", 3))
        assertSame(rows, applyReadChats(rows, emptyList()))
    }

    @Test
    fun sortsNewestActivityFirstThenAlphabetical() {
        val rows = listOf(
            chat("old", 1, title = "Old", at = "2026-12-15T10:00:00Z"),
            chat("tieB", 1, title = "Beta", at = "2026-12-16T10:00:00Z"),
            chat("tieA", 1, title = "Alpha", at = "2026-12-16T10:00:00Z"),
        )
        val next = applyReadChats(rows, listOf(chat("old", 0, title = "Old", at = "2026-12-15T10:00:00Z")))
        assertEquals(listOf("tieA", "tieB", "old"), next.map { it.id })
    }

    @Test
    fun receiptCopyCountsChats() {
        assertEquals("Nothing was unread.", markAllReadText(0))
        assertEquals("1 chat marked read.", markAllReadText(1))
        assertEquals("3 chats marked read.", markAllReadText(3))
    }
}
