package dev.ppipac.spike

import dev.ppipac.spike.data.PreviewSemantics
import dev.ppipac.spike.data.colorForKey
import dev.ppipac.spike.data.inboxTime
import dev.ppipac.spike.data.initials
import dev.ppipac.spike.data.previewSemantics
import java.time.Instant
import java.time.temporal.ChronoUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The inbox preview marks from `lib/chat-preview.ts` and the row time. */
class ChatPreviewTest {

    @Test
    fun systemRowsHaveNoMarks() {
        assertEquals(
            PreviewSemantics(null, null),
            previewSemantics("system", "image", true, "outgoing", "read"),
        )
        assertEquals(
            PreviewSemantics(null, null),
            previewSemantics(null, null, false, "outgoing", "read"),
        )
    }

    @Test
    fun aPollBeatsItsMedia() {
        assertEquals(
            PreviewSemantics("poll", null),
            previewSemantics("poll", "image", true, "incoming", "sent"),
        )
    }

    @Test
    fun mediaKindsMapToGlyphs() {
        for (kind in listOf("image", "video", "audio", "document", "sticker")) {
            assertEquals(kind, previewSemantics("text", kind, false, "incoming", null).glyph)
        }
        // An unknown media kind draws no glyph rather than a wrong one.
        assertNull(previewSemantics("text", "location", false, "incoming", null).glyph)
        assertNull(previewSemantics("text", null, false, "incoming", null).glyph)
    }

    @Test
    fun onlyAnOutgoingRowHasAReceipt() {
        assertEquals("read", previewSemantics("text", null, false, "outgoing", "read").receipt)
        assertEquals("sent", previewSemantics("text", null, false, "outgoing", "sent").receipt)
        assertEquals("sent", previewSemantics("text", null, false, "outgoing", "delivered").receipt)
        assertNull(previewSemantics("text", null, false, "outgoing", "pending").receipt)
        assertNull(previewSemantics("text", null, false, "outgoing", "failed").receipt)
        assertNull(previewSemantics("text", null, false, "incoming", "read").receipt)
    }

    @Test
    fun avatarInitialsAndColoursFollowFormatTs() {
        assertEquals("JS", initials("Jakub Sixta"))
        assertEquals("A", initials("Ada"))
        assertEquals("89", initials("+420 123 456 789"))
        assertEquals("?", initials("  "))
        // Values checked against the RN implementation (FNV-1a, 32-bit).
        assertEquals("#8FBF9F", colorForKey("chat-1"))
        assertEquals("#C29AD6", colorForKey("Ada"))
        assertEquals("#76C7BE", colorForKey("whatsapp-1"))
    }

    @Test
    fun theRowTimeReadsLikeFormatRelativeTime() {
        val now = Instant.parse("2026-12-15T12:00:00Z")
        assertTrue(inboxTime(now.minus(1, ChronoUnit.HOURS).toString(), now).matches(Regex("\\d{2}:\\d{2}")))
        assertEquals("Yesterday", inboxTime(now.minus(1, ChronoUnit.DAYS).toString(), now))
        assertEquals(3, inboxTime(now.minus(3, ChronoUnit.DAYS).toString(), now).length)
        assertTrue(inboxTime(now.minus(10, ChronoUnit.DAYS).toString(), now).contains(" "))
        // A missing timestamp stays quiet.
        assertEquals("", inboxTime(null, now))
    }
}
