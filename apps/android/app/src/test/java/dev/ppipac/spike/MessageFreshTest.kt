package dev.ppipac.spike

import dev.ppipac.spike.ui.FRESH_WINDOW_MS
import dev.ppipac.spike.ui.isFresh
import java.time.Instant
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bubble-entrance window from `lib/message-fresh.ts`. */
class MessageFreshTest {

    private val now = Instant.parse("2026-12-15T10:00:00Z").toEpochMilli()

    private fun stamp(offsetMs: Long): String = Instant.ofEpochMilli(now + offsetMs).toString()

    @Test
    fun `a message inside the window is fresh`() {
        assertTrue(isFresh(stamp(0), now))
        assertTrue(isFresh(stamp(-1), now))
        assertTrue(isFresh(stamp(-(FRESH_WINDOW_MS - 1)), now))
    }

    @Test
    fun `the window edge and anything older is not`() {
        assertFalse(isFresh(stamp(-FRESH_WINDOW_MS), now))
        assertFalse(isFresh(stamp(-FRESH_WINDOW_MS - 1), now))
        assertFalse(isFresh(stamp(-60_000), now))
    }

    @Test
    fun `a future stamp is fresh so clock skew cannot hide a new message`() {
        assertTrue(isFresh(stamp(1_500), now))
    }

    @Test
    fun `an unparseable stamp never animates`() {
        assertFalse(isFresh("not a date", now))
        assertFalse(isFresh("", now))
    }

    @Test
    fun `the window is an argument`() {
        assertFalse(isFresh(stamp(-500), now, 400))
        assertTrue(isFresh(stamp(-500), now, 600))
    }
}
