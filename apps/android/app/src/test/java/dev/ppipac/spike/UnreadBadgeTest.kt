package dev.ppipac.spike

import dev.ppipac.spike.data.rowUnread
import dev.ppipac.spike.data.unreadDotSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The unread dot's size rule from `chat-row.tsx`. */
class UnreadBadgeTest {

    @Test
    fun dotIsAtMostTenDpButShrinksWithASmallerBadgeFrame() {
        assertEquals(10, unreadDotSize(21))
        assertEquals(8, unreadDotSize(8))
        assertEquals(10, unreadDotSize(10))
    }

    @Test
    fun aMutedChatNeverShowsUnreadStyling() {
        assertTrue(rowUnread(muted = false, unreadCount = 3))
        assertFalse(rowUnread(muted = true, unreadCount = 3))
        assertFalse(rowUnread(muted = false, unreadCount = 0))
    }
}
