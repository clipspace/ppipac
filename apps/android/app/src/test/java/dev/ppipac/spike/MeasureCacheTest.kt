package dev.ppipac.spike

import dev.ppipac.spike.ui.CachedBubbleMeasure
import dev.ppipac.spike.ui.LastLine
import dev.ppipac.spike.ui.MeasureCache
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The measure cache from `lib/bubble-meta.ts`. */
class MeasureCacheTest {

    private fun measure(
        width: Float,
        timeJoinsLine: Boolean = false,
        timeRowWrapped: Boolean = false,
        layoutScreenWidth: Int = 393,
    ) = CachedBubbleMeasure(
        lastLine = LastLine(count = 2, width = width, x = 0f),
        textBoxWidth = width,
        metaWidth = 40f,
        timeJoinsLine = timeJoinsLine,
        timeRowWrapped = timeRowWrapped,
        layoutScreenWidth = layoutScreenWidth,
    )

    @Test
    fun `a measure round trips through the cache`() {
        val cache = MeasureCache()
        cache.set(
            "m1",
            measure(257f, timeJoinsLine = true, timeRowWrapped = true, layoutScreenWidth = 360),
        )
        val hit = cache.get("m1")
        assertEquals(257f, hit?.textBoxWidth ?: 0f, 0.001f)
        assertEquals(2, hit?.lastLine?.count)
        assertEquals(40f, hit?.metaWidth ?: 0f, 0.001f)
        assertEquals(true, hit?.timeJoinsLine)
        assertEquals(true, hit?.timeRowWrapped)
        assertEquals(360, hit?.layoutScreenWidth)
        assertNull(cache.get("m2"))
    }

    @Test
    fun `a read makes the entry the last to evict`() {
        val cache = MeasureCache(3)
        cache.set("a", measure(100f))
        cache.set("b", measure(101f))
        cache.set("c", measure(102f))
        // "a" is the oldest, but a read moves it to the newest slot.
        assertEquals(100f, cache.get("a")?.textBoxWidth ?: 0f, 0.001f)
        cache.set("d", measure(103f))
        assertNull(cache.get("b"))
        assertEquals(3, cache.size())
    }

    @Test
    fun `the oldest entry goes first`() {
        val cache = MeasureCache(2)
        cache.set("a", measure(1f))
        cache.set("b", measure(2f))
        cache.set("c", measure(3f))
        assertNull(cache.get("a"))
        assertEquals(2, cache.size())
    }

    @Test
    fun `setting an existing id refreshes it`() {
        val cache = MeasureCache(2)
        cache.set("a", measure(1f))
        cache.set("b", measure(2f))
        cache.set("a", measure(9f))
        cache.set("c", measure(3f))
        assertNull(cache.get("b"))
        assertEquals(9f, cache.get("a")?.textBoxWidth ?: 0f, 0.001f)
    }

    @Test
    fun `the limit floors at one`() {
        val cache = MeasureCache(0)
        cache.set("a", measure(1f))
        cache.set("b", measure(2f))
        assertEquals(1, cache.size())
        assertNull(cache.get("a"))
        assertEquals(2f, cache.get("b")?.textBoxWidth ?: 0f, 0.001f)
    }

    @Test
    fun `the default limit is RN's 60`() {
        val cache = MeasureCache()
        repeat(61) { cache.set("m$it", measure(it.toFloat())) }
        assertEquals(60, cache.size())
        assertNull(cache.get("m0"))
        assertEquals(60f, cache.get("m60")?.textBoxWidth ?: 0f, 0.001f)
    }
}
