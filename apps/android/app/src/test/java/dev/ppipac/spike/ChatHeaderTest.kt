package dev.ppipac.spike

import dev.ppipac.spike.ui.chatSubtitle
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * `headerSubtitle` in `app/(app)/chat/[id].tsx`: members in a group, presence in
 * a 1:1, and the fallback when nothing better is known.
 */
class ChatHeaderTest {

    private fun subtitle(
        direct: Boolean,
        participantCount: Int = 0,
        typing: Boolean = false,
        online: Boolean = false,
        fallback: String = "live",
    ) = chatSubtitle(direct, participantCount, typing, online, fallback)

    @Test
    fun `a group counts its members, singular or plural`() {
        assertEquals("1 member", subtitle(direct = false, participantCount = 1))
        assertEquals("3 members", subtitle(direct = false, participantCount = 3))
    }

    @Test
    fun `a group with no known members keeps the fallback`() {
        assertEquals("live", subtitle(direct = false, participantCount = 0))
        assertEquals("offline · retrying", subtitle(direct = false, fallback = "offline · retrying"))
    }

    @Test
    fun `a group ignores presence and typing`() {
        assertEquals("2 members", subtitle(direct = false, participantCount = 2, typing = true, online = true))
    }

    @Test
    fun `typing wins over presence in a direct chat`() {
        assertEquals("typing", subtitle(direct = true, typing = true, online = true))
    }

    @Test
    fun `a direct chat says online or offline`() {
        assertEquals("online", subtitle(direct = true, online = true))
        assertEquals("offline", subtitle(direct = true))
    }

    @Test
    fun `a direct chat never shows a member count or the fallback`() {
        assertEquals("offline", subtitle(direct = true, participantCount = 4, fallback = "live"))
    }
}
