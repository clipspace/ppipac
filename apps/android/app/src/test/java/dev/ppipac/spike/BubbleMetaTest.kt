package dev.ppipac.spike

import dev.ppipac.spike.ui.META_GAP
import dev.ppipac.spike.ui.metaFitsOnLastLine
import dev.ppipac.spike.ui.metaReserve
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bubble-meta placement rules from `lib/bubble-meta.ts`. */
class BubbleMetaTest {

    @Test
    fun `a short last line leaves room for the meta`() {
        assertTrue(metaFitsOnLastLine(lastLineWidth = 100f, containerWidth = 300f, metaWidth = 40f))
    }

    @Test
    fun `exactly the gap to spare still fits`() {
        assertTrue(metaFitsOnLastLine(200f, 300f, 96f, 4f))
        assertFalse(metaFitsOnLastLine(200f, 300f, 97f, 4f))
    }

    @Test
    fun `a last line that fills the box has no corner`() {
        assertFalse(metaFitsOnLastLine(300f, 300f, 40f))
    }

    @Test
    fun `unmeasured values never overlap the text`() {
        assertFalse(metaFitsOnLastLine(0f, 300f, 40f))
        assertFalse(metaFitsOnLastLine(100f, 0f, 40f))
        assertFalse(metaFitsOnLastLine(100f, 300f, 0f))
        assertFalse(metaFitsOnLastLine(100f, 300f, 40f, 0f))
    }

    @Test
    fun `non finite numbers are rejected`() {
        assertFalse(metaFitsOnLastLine(Float.NaN, 300f, 40f))
        assertFalse(metaFitsOnLastLine(100f, Float.POSITIVE_INFINITY, 40f))
        assertFalse(metaFitsOnLastLine(100f, 300f, Float.NaN))
        assertFalse(metaFitsOnLastLine(100f, 300f, 40f, Float.NaN))
        assertFalse(metaFitsOnLastLine(100f, 300f, 40f, 4f, Float.NaN))
    }

    @Test
    fun `a right aligned last line keeps the meta out`() {
        assertFalse(metaFitsOnLastLine(100f, 300f, 40f, 4f, lastLineX = 20f))
        assertTrue(metaFitsOnLastLine(100f, 300f, 40f, 4f, lastLineX = 0.5f))
    }

    @Test
    fun `a single line reserves the meta box and its gutter`() {
        assertEquals(44f, metaReserve(timeJoinsLine = true, metaWidth = 40f, gutter = 4), 0.001f)
    }

    @Test
    fun `nothing is reserved before the latch or the measurement`() {
        assertEquals(0f, metaReserve(timeJoinsLine = false, metaWidth = 40f, gutter = 4), 0.001f)
        assertEquals(0f, metaReserve(timeJoinsLine = true, metaWidth = 0f, gutter = 4), 0.001f)
    }

    @Test
    fun `a negative gutter is clamped`() {
        assertEquals(40f, metaReserve(timeJoinsLine = true, metaWidth = 40f, gutter = -10), 0.001f)
    }

    @Test
    fun `the port keeps RN's 4 point gap`() {
        assertEquals(4, META_GAP)
    }
}
