package dev.ppipac.spike

import dev.ppipac.spike.ui.MESSAGE_PAGE_LIMIT
import dev.ppipac.spike.ui.headFetchKey
import dev.ppipac.spike.ui.isHeadStale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The stale-head rule from `lib/message-cache.ts` and `chat/[id].tsx`. */
class ChatHeadTest {

    @Test
    fun `the port keeps RN's 50 message page limit`() {
        assertEquals(50, MESSAGE_PAGE_LIMIT)
    }

    @Test
    fun `stale when the inbox knows a newer message than the log`() {
        assertTrue(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T16:35:00.000Z",
                lastMessageTimestamp = "2026-12-11T18:33:00.000Z",
                chatLastMessageAt = null,
            ),
        )
    }

    @Test
    fun `fresh when the log already has the newest message`() {
        assertFalse(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T18:33:00.000Z",
                lastMessageTimestamp = "2026-12-11T18:33:00.000Z",
                chatLastMessageAt = null,
            ),
        )
    }

    @Test
    fun `falls back to the chat timestamp when the row has no last message`() {
        assertTrue(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T16:35:00.000Z",
                lastMessageTimestamp = null,
                chatLastMessageAt = "2026-12-11T18:33:00.000Z",
            ),
        )
    }

    @Test
    fun `prefers whichever timestamp is newer`() {
        // chat.updated moves last_message_at without repeating the message body.
        assertTrue(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T16:35:00.000Z",
                lastMessageTimestamp = "2026-12-11T16:35:00.000Z",
                chatLastMessageAt = "2026-12-11T18:33:00.000Z",
            ),
        )
        // The reverse: last_message is newer than the chat's own stamp.
        assertTrue(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T16:35:00.000Z",
                lastMessageTimestamp = "2026-12-11T18:33:00.000Z",
                chatLastMessageAt = "2026-12-11T16:35:00.000Z",
            ),
        )
    }

    @Test
    fun `nothing to compare against for an unknown row`() {
        assertFalse(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T18:33:00.000Z",
                lastMessageTimestamp = null,
                chatLastMessageAt = null,
            ),
        )
        assertFalse(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = null,
                lastMessageTimestamp = null,
                chatLastMessageAt = null,
            ),
        )
    }

    @Test
    fun `no log before the first query is never stale`() {
        assertFalse(
            isHeadStale(
                hasLog = false,
                cachedNewestTimestamp = null,
                lastMessageTimestamp = "2026-12-11T18:33:00.000Z",
                chatLastMessageAt = null,
            ),
        )
    }

    @Test
    fun `an existing empty log is stale when the row knows a timestamp`() {
        assertTrue(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = null,
                lastMessageTimestamp = "2026-12-11T18:33:00.000Z",
                chatLastMessageAt = null,
            ),
        )
    }

    @Test
    fun `an unparseable timestamp behaves like RN's NaN to zero`() {
        // Known invalid reads as 0, so a real cached timestamp is newer.
        assertFalse(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "2026-12-11T18:33:00.000Z",
                lastMessageTimestamp = "not-a-date",
                chatLastMessageAt = null,
            ),
        )
        // Cached invalid reads as 0, so any real known timestamp is newer.
        assertTrue(
            isHeadStale(
                hasLog = true,
                cachedNewestTimestamp = "not-a-date",
                lastMessageTimestamp = "2026-12-11T18:33:00.000Z",
                chatLastMessageAt = null,
            ),
        )
    }

    @Test
    fun `a fetch key covers the chat and both row timestamps`() {
        assertEquals("c1::", headFetchKey("c1", null, null))
        assertEquals(
            "c1:2026-12-11T18:33:00.000Z:2026-12-11T18:33:00.000Z",
            headFetchKey("c1", "2026-12-11T18:33:00.000Z", "2026-12-11T18:33:00.000Z"),
        )
        assertFalse(
            headFetchKey("c1", "a", "b") ==
                headFetchKey("c1", "a", "c"),
        )
        assertFalse(
            headFetchKey("c1", "a", "b") ==
                headFetchKey("c2", "a", "b"),
        )
    }
}
