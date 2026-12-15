package dev.ppipac.spike

import dev.ppipac.spike.ui.FOLLOW_TAIL_SLACK_DP
import dev.ppipac.spike.ui.TAIL_PIN_MS
import dev.ppipac.spike.ui.TailPinEvent
import dev.ppipac.spike.ui.nextTailPin
import dev.ppipac.spike.ui.shouldFollowTail
import dev.ppipac.spike.ui.shouldFollowTailFromBottom
import dev.ppipac.spike.ui.tailPinActive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The tail rules the chat list shares with `lib/chat-scroll.ts`. */
class ChatScrollTest {

    @Test
    fun `the newest row at offset zero is the tail`() {
        assertTrue(shouldFollowTail(firstVisibleIndex = 0, firstVisibleScrollOffset = 0, thresholdPx = 48))
    }

    @Test
    fun `scrolling within the slack still counts as the tail`() {
        assertTrue(shouldFollowTail(0, 47, 48))
        assertTrue(shouldFollowTail(0, 48, 48))
    }

    @Test
    fun `one pixel past the slack is up the history`() {
        assertFalse(shouldFollowTail(0, 49, 48))
    }

    @Test
    fun `any older first visible row is up the history`() {
        assertFalse(shouldFollowTail(1, 0, 48))
        assertFalse(shouldFollowTail(12, 0, 48))
    }

    @Test
    fun `a negative threshold is clamped, not trusted`() {
        assertTrue(shouldFollowTail(0, 0, -40))
        assertFalse(shouldFollowTail(0, 1, -40))
    }

    @Test
    fun `the port keeps RN's 48 point slack`() {
        assertTrue(FOLLOW_TAIL_SLACK_DP == 48)
    }

    @Test
    fun `the RN-shaped rule reads a negative offset as the tail`() {
        // iOS rubber-banding past the end: RN counts it as the tail.
        assertTrue(shouldFollowTailFromBottom(-120, 48))
        assertTrue(shouldFollowTailFromBottom(48, 48))
        assertFalse(shouldFollowTailFromBottom(49, 48))
    }

    @Test
    fun `an unmeasured offset is never the tail`() {
        // The reverse list reports a row other than the first as Int.MAX_VALUE.
        assertFalse(shouldFollowTailFromBottom(Int.MAX_VALUE, 48))
    }

    @Test
    fun `the port keeps RN's 600 ms tail pin`() {
        assertEquals(600L, TAIL_PIN_MS)
    }

    @Test
    fun `a deadline is active strictly before it expires`() {
        assertTrue(tailPinActive(1_000, 1_600))
        assertFalse(tailPinActive(1_600, 1_600))
        assertFalse(tailPinActive(1_601, 1_600))
        // 0 is idle, never active.
        assertFalse(tailPinActive(0, 0))
    }

    @Test
    fun `content at the tail arms a fresh window`() {
        assertEquals(1_600L, nextTailPin(0L, TailPinEvent.Content(now = 1_000, offsetFromBottom = 0, threshold = 48)))
        assertEquals(1_600L, nextTailPin(0L, TailPinEvent.Content(1_000, 48, 48)))
    }

    @Test
    fun `content up the history arms nothing`() {
        assertEquals(0L, nextTailPin(0L, TailPinEvent.Content(1_000, 49, 48)))
        assertEquals(0L, nextTailPin(0L, TailPinEvent.Content(1_000, Int.MAX_VALUE, 48)))
    }

    @Test
    fun `content keeps an armed pin even past the slack`() {
        // The list's own correction after an insert must not disarm the pin.
        assertEquals(1_600L, nextTailPin(1_600L, TailPinEvent.Content(1_100, 900, 48)))
    }

    @Test
    fun `a drag inside the slack keeps the deadline`() {
        assertEquals(1_600L, nextTailPin(1_600L, TailPinEvent.Drag(1_100, 48, 48)))
    }

    @Test
    fun `a drag past the slack clears it`() {
        assertEquals(0L, nextTailPin(1_600L, TailPinEvent.Drag(1_100, 49, 48)))
    }

    @Test
    fun `a drag never arms a pin that was not there`() {
        assertEquals(0L, nextTailPin(0L, TailPinEvent.Drag(1_100, 0, 48)))
    }

    @Test
    fun `a tick keeps the deadline until it expires`() {
        assertEquals(1_600L, nextTailPin(1_600L, TailPinEvent.Tick(1_599)))
        assertEquals(0L, nextTailPin(1_600L, TailPinEvent.Tick(1_600)))
        assertEquals(0L, nextTailPin(1_600L, TailPinEvent.Tick(2_000)))
    }

    @Test
    fun `a garbage window is clamped, not trusted`() {
        assertEquals(1_000L, nextTailPin(0L, TailPinEvent.Content(1_000, 0, 48), window = -600))
    }
}
