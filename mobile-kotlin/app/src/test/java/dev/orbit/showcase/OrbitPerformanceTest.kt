package dev.orbit.showcase

import dev.orbit.showcase.data.MockOrbitApi
import dev.orbit.showcase.data.OrbitHttpClient
import dev.orbit.showcase.data.OrbitPerf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbitPerformanceTest {
    @Test fun dataSaverIsUserOrSystem() {
        assertTrue(OrbitPerf.effectiveDataSaver(userSetting = true, systemSaver = false))
        assertTrue(OrbitPerf.effectiveDataSaver(userSetting = false, systemSaver = true))
        assertTrue(OrbitPerf.effectiveDataSaver(userSetting = true, systemSaver = true))
        assertFalse(OrbitPerf.effectiveDataSaver(userSetting = false, systemSaver = false))
    }

    @Test fun sampleSizeIsPowerOfTwoAndNeverUpscales() {
        assertEquals(1, OrbitPerf.sampleSizeFor(400, 300, 400))
        assertEquals(1, OrbitPerf.sampleSizeFor(600, 600, 400))
        assertEquals(2, OrbitPerf.sampleSizeFor(1200, 800, 400))
        assertEquals(4, OrbitPerf.sampleSizeFor(1600, 1600, 360))
        assertEquals(1, OrbitPerf.sampleSizeFor(0, 0, 360))
        assertEquals(1, OrbitPerf.sampleSizeFor(800, 600, -1))
    }

    @Test fun dataSaverRequestsThumbnails() {
        assertEquals(1080, OrbitPerf.imageRequestWidth(1080, dataSaver = false))
        assertEquals(270, OrbitPerf.imageRequestWidth(1080, dataSaver = true))
        assertEquals(96, OrbitPerf.imageRequestWidth(200, dataSaver = true))
        assertEquals("eco", OrbitPerf.imageQuality(true))
        assertEquals("full", OrbitPerf.imageQuality(false))
    }

    @Test fun pagingAndPrefetchShrinkInDataSaver() {
        assertEquals(20, OrbitPerf.pageSize(false))
        assertEquals(10, OrbitPerf.pageSize(true))
        assertEquals(1, OrbitPerf.reelPrefetch(false))
        assertEquals(0, OrbitPerf.reelPrefetch(true))
    }

    @Test fun autoplayPolicy() {
        assertTrue(OrbitPerf.shouldAutoplay(dataSaver = false, reducedMotion = false, offline = false, paused = false))
        assertFalse(OrbitPerf.shouldAutoplay(dataSaver = true, reducedMotion = false, offline = false, paused = false))
        assertFalse(OrbitPerf.shouldAutoplay(dataSaver = false, reducedMotion = true, offline = false, paused = false))
        assertFalse(OrbitPerf.shouldAutoplay(dataSaver = false, reducedMotion = false, offline = true, paused = false))
        assertFalse(OrbitPerf.shouldAutoplay(dataSaver = false, reducedMotion = false, offline = false, paused = true))
    }

    @Test fun bitmapCacheBudgetIsClamped() {
        assertEquals(4 * 1024 * 1024, OrbitPerf.bitmapCacheBytes(8L * 1024 * 1024))
        assertEquals(24 * 1024 * 1024, OrbitPerf.bitmapCacheBytes(1024L * 1024 * 1024))
        assertEquals(16 * 1024 * 1024, OrbitPerf.bitmapCacheBytes(128L * 1024 * 1024))
    }

    @Test fun retryBackoffAndPolicy() {
        assertEquals(300L, OrbitPerf.retryDelayMs(0))
        assertEquals(800L, OrbitPerf.retryDelayMs(1))
        assertEquals(2000L, OrbitPerf.retryDelayMs(2))
        assertEquals(2000L, OrbitPerf.retryDelayMs(9))
        assertTrue(OrbitPerf.shouldRetry(null, 0))
        assertTrue(OrbitPerf.shouldRetry(503, 1))
        assertTrue(OrbitPerf.shouldRetry(429, 0))
        assertFalse(OrbitPerf.shouldRetry(404, 0))
        assertFalse(OrbitPerf.shouldRetry(500, 2))
        assertFalse(OrbitPerf.shouldRetry(503, 0, idempotent = false))
    }

    @Test fun etagAndConditionalGet() {
        assertNull(OrbitPerf.ifNoneMatch(null))
        assertNull(OrbitPerf.ifNoneMatch("  "))
        assertEquals("W/\"1\"", OrbitPerf.ifNoneMatch("W/\"1\""))
        assertTrue(OrbitPerf.isNotModified(304, "W/\"1\"", "W/\"1\""))
        assertFalse(OrbitPerf.isNotModified(200, "W/\"1\"", "W/\"1\""))
        assertFalse(OrbitPerf.isNotModified(304, "W/\"2\"", "W/\"1\""))
    }

    @Test fun compactJsonStripsWhitespaceOutsideStrings() {
        assertEquals("{\"a\":1,\"b\":\"x y\"}", OrbitHttpClient.compactJson("{ \"a\": 1, \"b\": \"x y\" }"))
        assertEquals("{}", OrbitHttpClient.compactJson(" { \n } "))
        assertEquals("{\"s\":\"a \\\" b\"}", OrbitHttpClient.compactJson("{ \"s\" : \"a \\\" b\" }"))
    }

    @Test fun mockApiPagesAreSmallAndCursorBased() = runBlocking {
        val api = MockOrbitApi(latencyMs = 0L..0L)
        val page1 = api.chatsPage(limit = 4)
        assertEquals(4, page1.items.size)
        assertEquals("4", page1.nextCursor)
        val page2 = api.chatsPage(cursor = page1.nextCursor, limit = 4)
        assertEquals(2, page2.items.size)
        assertNull(page2.nextCursor)
        val small = api.chatsPage(limit = OrbitPerf.pageSize(true))
        assertEquals(6, small.items.size)
        val msgs = api.messagesPage("mira", limit = 3)
        assertEquals(3, msgs.items.size)
        assertTrue(msgs.nextCursor != null)
        val newer = api.messagesPage("mira", cursor = msgs.nextCursor, limit = 50)
        assertTrue(newer.items.isNotEmpty())
        assertNull(newer.nextCursor)
    }

    @Test fun mockFeedCachedSupportsEtag304AndDataSaver() = runBlocking {
        val api = MockOrbitApi(latencyMs = 0L..0L)
        val first = api.feedCached(dataSaver = false, ifNoneMatch = null)
        assertFalse(first.notModified)
        assertEquals(6, first.value!!.size)
        val second = api.feedCached(dataSaver = false, ifNoneMatch = first.etag)
        assertTrue(second.notModified)
        assertNull(second.value)
        assertTrue(first.etag != api.feedCached(dataSaver = true).etag)
        val eco = api.feedCached(dataSaver = true, ifNoneMatch = first.etag)
        assertFalse(eco.notModified)
        assertEquals(4, eco.value!!.size)
        assertTrue(eco.value!!.all { it.photos.size == 1 })
    }
}
