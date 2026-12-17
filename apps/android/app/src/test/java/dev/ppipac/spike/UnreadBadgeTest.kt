package dev.ppipac.spike

import dev.ppipac.spike.data.rowUnread
import dev.ppipac.spike.data.unreadBadgeLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The unread pill's cap from `chat-row.tsx`. */
class UnreadBadgeTest {

    @Test
    fun countsBelowTheCapArePlain() {
        assertEquals("1", unreadBadgeLabel(1))
        assertEquals("99", unreadBadgeLabel(99))
    }

    @Test
    fun everythingAboveNinetyNineIsCapped() {
        assertEquals("99+", unreadBadgeLabel(100))
        assertEquals("99+", unreadBadgeLabel(250))
    }

    @Test
    fun aMutedChatNeverShowsUnreadStyling() {
        assertTrue(rowUnread(muted = false, unreadCount = 3))
        assertFalse(rowUnread(muted = true, unreadCount = 3))
        assertFalse(rowUnread(muted = false, unreadCount = 0))
    }
}
