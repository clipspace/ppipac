package dev.ppipac.spike

import dev.ppipac.spike.ui.FOLLOW_TAIL_SLACK_DP
import dev.ppipac.spike.ui.shouldFollowTail
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The tail rule the chat list shares with `lib/chat-scroll.ts`. */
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
}
