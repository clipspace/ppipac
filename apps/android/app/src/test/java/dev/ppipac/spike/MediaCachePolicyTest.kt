package dev.ppipac.spike

import dev.ppipac.spike.data.JPEG_UPLOAD_QUALITY
import dev.ppipac.spike.data.MEDIA_CACHE_MAX_FILES
import dev.ppipac.spike.data.MediaCacheEntry
import dev.ppipac.spike.data.MAX_UPLOAD_IMAGE_DIMENSION
import dev.ppipac.spike.data.ONE_SHOT_CACHE_MAX_AGE_MS
import dev.ppipac.spike.data.jpegFileName
import dev.ppipac.spike.data.normalizeCacheMtimeMs
import dev.ppipac.spike.data.pruneMediaCacheOnce
import dev.ppipac.spike.data.requiresJpegImageUpload
import dev.ppipac.spike.data.selectMediaCacheDeletions
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaCachePolicyTest {

    private val hour = 60L * 60L * 1000L
    private val now = 1_700_000_000_000L

    @Test
    fun normalizesSecondsAndMilliseconds() {
        assertEquals(1_700_000_000_000L, normalizeCacheMtimeMs(1_700_000_000.0))
        assertEquals(1_700_000_000_000L, normalizeCacheMtimeMs(1_700_000_000_000.0))
        assertEquals(0L, normalizeCacheMtimeMs(Double.NaN))
        assertEquals(0L, normalizeCacheMtimeMs(-1.0))
        assertEquals(0L, normalizeCacheMtimeMs((null as Double?)))
    }

    @Test
    fun deletesFilesOlderThanAgeWindow() {
        val deleted = selectMediaCacheDeletions(
            listOf(
                MediaCacheEntry("old", (now - 2 * hour).toDouble(), 10L),
                MediaCacheEntry("fresh", (now - 1 * hour).toDouble(), 10L),
            ),
            now = now,
            maxAgeMs = hour,
            maxBytes = 1_000L,
            maxFiles = 10,
        )
        assertEquals(listOf("old"), deleted)
    }

    @Test
    fun dropsOldestFilesOverByteCap() {
        val deleted = selectMediaCacheDeletions(
            listOf(
                MediaCacheEntry("a", (now - 3 * hour).toDouble(), 60L),
                MediaCacheEntry("b", (now - 2 * hour).toDouble(), 60L),
                MediaCacheEntry("c", (now - 1 * hour).toDouble(), 60L),
            ),
            now = now,
            maxAgeMs = 24 * hour,
            maxBytes = 100L,
            maxFiles = 10,
        )
        assertEquals(listOf("a", "b"), deleted)
    }

    @Test
    fun dropsOldestFilesOverFileCap() {
        val deleted = selectMediaCacheDeletions(
            listOf(
                MediaCacheEntry("a", (now - 3 * hour).toDouble(), 1L),
                MediaCacheEntry("b", (now - 2 * hour).toDouble(), 1L),
                MediaCacheEntry("c", (now - 1 * hour).toDouble(), 1L),
            ),
            now = now,
            maxAgeMs = 24 * hour,
            maxBytes = 1_000L,
            maxFiles = 2,
        )
        assertEquals(listOf("a"), deleted)
    }

    @Test
    fun keepsEverythingWithinLimits() {
        assertEquals(
            emptyList<String>(),
            selectMediaCacheDeletions(
                listOf(
                    MediaCacheEntry("a", (now - hour).toDouble(), 10L),
                    MediaCacheEntry("b", (now - hour).toDouble(), 10L),
                ),
                now = now,
                maxAgeMs = 24 * hour,
                maxBytes = 100L,
                maxFiles = MEDIA_CACHE_MAX_FILES,
            ),
        )
    }

    @Test
    fun prunesOldSharedAndOneShotFolders() {
        val root = Files.createTempDirectory("ppipac-media-prune").toFile()
        try {
            val media = File(root, "ppipac-media").apply { mkdirs() }
            val once = File(root, "ppipac-once").apply { mkdirs() }
            val oldMedia = File(media, "old.bin").apply { writeText("old") }
            val freshMedia = File(media, "fresh.bin").apply { writeText("fresh") }
            val oldOnce = File(once, "old-once.bin").apply { writeText("once") }
            val freshOnce = File(once, "fresh-once.bin").apply { writeText("once") }
            val stamp = System.currentTimeMillis()
            oldMedia.setLastModified(stamp - 8L * 24 * 60 * 60 * 1000)
            freshMedia.setLastModified(stamp - 1000L)
            oldOnce.setLastModified(stamp - 2L * 60 * 60 * 1000)
            freshOnce.setLastModified(stamp - 1000L)

            val removed = pruneMediaCacheOnce(root, stamp)
            assertEquals(2, removed)
            assertFalse(oldMedia.exists())
            assertTrue(freshMedia.exists())
            assertFalse(oldOnce.exists())
            assertTrue(freshOnce.exists())
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun uploadPrepRulesMatchBeta() {
        assertTrue(requiresJpegImageUpload("instagram", mediaCaptions = false))
        assertFalse(requiresJpegImageUpload("instagram", mediaCaptions = true))
        assertFalse(requiresJpegImageUpload("instagram", mediaCaptions = null))
        assertFalse(requiresJpegImageUpload("whatsapp", mediaCaptions = false))
        assertEquals(4096, MAX_UPLOAD_IMAGE_DIMENSION)
        assertEquals(0.9, JPEG_UPLOAD_QUALITY, 0.0)
        assertEquals("photo.jpg", jpegFileName(null))
        assertEquals("photo.jpg", jpegFileName("   "))
        assertEquals("a.jpg", jpegFileName("dir/folder/a.png"))
        assertEquals("a.jpg", jpegFileName("C:\\pics\\a.webp"))
        assertEquals("noext.jpg", jpegFileName("noext"))
        assertEquals(".hidden.jpg", jpegFileName(".hidden"))
        assertEquals("photo.jpg", jpegFileName("dir/"))
        assertEquals(60L * 60L * 1000L, ONE_SHOT_CACHE_MAX_AGE_MS)
    }
}
