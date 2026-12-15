package dev.ppipac.spike

import dev.ppipac.spike.data.unreadBadgeLabel
import org.junit.Assert.assertEquals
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
}
