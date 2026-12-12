//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import dev.ppipac.android.data.api.Message
import dev.ppipac.android.data.api.Reaction
import dev.ppipac.android.util.formatChatTime
import dev.ppipac.android.util.formatMessageTime
import dev.ppipac.android.util.messageSnippet
import dev.ppipac.android.util.myReaction
import dev.ppipac.android.util.summarizeReactions
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class FormattingTest {
    private val zone = ZoneId.of("UTC")
    private lateinit var previousLocale: Locale

    @Before
    fun setUp() {
        previousLocale = Locale.getDefault()
        Locale.setDefault(Locale.UK)
    }

    @After
    fun tearDown() {
        Locale.setDefault(previousLocale)
    }

    @Test
    fun chatTimeUsesTodayYesterdayAndWeekday() {
        val now = Instant.parse("2026-12-12T12:00:00Z") // Saturday
        assertEquals("14:00", formatChatTime("2026-12-12T14:00:00Z", now, zone))
        assertEquals("Yesterday", formatChatTime("2026-12-11T20:00:00Z", now, zone))
        assertEquals("Tue", formatChatTime("2026-12-08T20:00:00Z", now, zone))
        assertEquals("1 Dec", formatChatTime("2026-12-01T20:00:00Z", now, zone))
    }

    @Test
    fun messageTimeIsHoursAndMinutes() {
        assertEquals("09:05", formatMessageTime("2026-12-12T09:05:30Z", zone))
    }

    @Test
    fun reactionsGroupAndMarkTheCurrentUser() {
        val reactions = listOf(
            Reaction("❤️", "u1", "2026-12-12T10:00:00Z"),
            Reaction("❤️", "u2", "2026-12-12T10:01:00Z"),
            Reaction("👍", "u3", "2026-12-12T10:02:00Z"),
        )
        val chips = summarizeReactions(reactions, "u1")
        assertEquals(2, chips.size)
        assertEquals(2, chips[0].count)
        assertTrue(chips[0].mine)
        assertEquals("👍", chips[1].emoji)
        assertEquals("❤️", myReaction(Message(reactions = reactions), "u1"))
        assertNull(myReaction(Message(reactions = reactions), "u9"))
    }

    @Test
    fun snippetsCoverDeletedAndMedia() {
        assertEquals("Message deleted", messageSnippet(Message(deleted = true, text = null)))
        assertEquals("Photo", messageSnippet(Message(kind = "image", text = null)))
        assertEquals("hello", messageSnippet(Message(kind = "text", text = "hello")))
    }
}
