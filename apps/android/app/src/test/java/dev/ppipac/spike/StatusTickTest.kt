package dev.ppipac.spike

import dev.ppipac.spike.ui.TICK_START_OPACITY
import dev.ppipac.spike.ui.TICK_START_SCALE
import dev.ppipac.spike.ui.TICK_TRANSITION_MS
import dev.ppipac.spike.ui.tickOpacity
import dev.ppipac.spike.ui.tickScale
import dev.ppipac.spike.ui.tickTransitionAnimates
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The delivery-tick transition from `StatusTick` in `message-row.tsx`. */
class StatusTickTest {

    @Test
    fun `a status change on the same message animates`() {
        assertTrue(tickTransitionAnimates("m1", "sent", "m1", "delivered"))
        assertTrue(tickTransitionAnimates("m1", "delivered", "m1", "read"))
        assertTrue(tickTransitionAnimates("m1", "pending", "m1", "failed"))
    }

    @Test
    fun `mounting and a repeated status stay at rest`() {
        assertFalse(tickTransitionAnimates("m1", "sent", "m1", "sent"))
    }

    @Test
    fun `a recycled cell handed another message does not pulse`() {
        assertFalse(tickTransitionAnimates("m1", "sent", "m2", "read"))
    }

    @Test
    fun `reduced motion skips the pulse`() {
        assertFalse(tickTransitionAnimates("m1", "sent", "m1", "read", reducedMotion = true))
    }

    @Test
    fun `the glyph eases from the start constants to rest`() {
        assertEquals(TICK_START_OPACITY, tickOpacity(0f), 0.0001f)
        assertEquals(0.725f, tickOpacity(0.5f), 0.0001f)
        assertEquals(1f, tickOpacity(1f), 0.0001f)

        assertEquals(TICK_START_SCALE, tickScale(0f), 0.0001f)
        assertEquals(0.95f, tickScale(0.5f), 0.0001f)
        assertEquals(1f, tickScale(1f), 0.0001f)

        assertEquals(140, TICK_TRANSITION_MS)
    }
}
