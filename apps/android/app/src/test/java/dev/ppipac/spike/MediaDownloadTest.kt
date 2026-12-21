package dev.ppipac.spike

import dev.ppipac.spike.data.MediaDownloadGate
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.NextOneShot
import dev.ppipac.spike.data.ONE_SHOT_CACHE_DIR
import dev.ppipac.spike.data.MEDIA_CACHE_DIR
import dev.ppipac.spike.data.MEDIA_CACHE_CLEARED
import dev.ppipac.spike.data.deleteIfPresent
import dev.ppipac.spike.data.discardOneShotFile
import dev.ppipac.spike.data.isEphemeralDownload
import dev.ppipac.spike.data.isOneShotFile
import dev.ppipac.spike.data.mediaCacheDirectory
import dev.ppipac.spike.data.mediaDownloadKey
import dev.ppipac.spike.data.mediaDownloadTarget
import dev.ppipac.spike.data.nextOneShotSuffix
import dev.ppipac.spike.data.oneShotRandomPart
import dev.ppipac.spike.data.oneShotSuffix
import dev.ppipac.spike.data.purgeMediaDirectories
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The download gate from `downloadMedia()` in `lib/media.ts`. */
class MediaDownloadTest {

    private fun target(id: String = "m1") = File("/tmp/ppipac-media-test/$id-clip.mp4")

    @Test
    fun keyIncludesTargetAndBothViewOnceFlags() {
        val file = target()
        assertEquals("${file.path}||", mediaDownloadKey(file, reveal = false, open = false))
        assertEquals("${file.path}|open|", mediaDownloadKey(file, reveal = false, open = true))
        assertEquals("${file.path}||reveal", mediaDownloadKey(file, reveal = true, open = false))
        assertEquals("${file.path}|open|reveal", mediaDownloadKey(file, reveal = true, open = true))
    }

    @Test
    fun concurrentCallersJoinOneTaskAndAllGetProgress() = runBlocking {
        val gate = MediaDownloadGate()
        val file = target("joined")
        val key = mediaDownloadKey(file, reveal = false, open = false)
        var runs = 0
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val joined = CompletableDeferred<Unit>()
        val firstProgress = mutableListOf<Float>()
        val secondProgress = mutableListOf<Float>()

        val first = async {
            gate.join(key, file, { firstProgress.add(it) }) { emit ->
                runs += 1
                emit(0.25f)
                started.complete(Unit)
                release.await()
                emit(1f)
                file
            }
        }
        started.await()
        val second = async {
            gate.join(
                key,
                file,
                { fraction ->
                    secondProgress.add(fraction)
                    if (fraction == 0.25f) joined.complete(Unit)
                },
            ) { emit ->
                runs += 1
                emit(1f)
                file
            }
        }
        joined.await()
        release.complete(Unit)

        assertEquals(file, first.await())
        assertEquals(file, second.await())
        assertEquals(1, runs)
        assertEquals(listOf(0.25f, 1f), firstProgress)
        assertTrue(secondProgress.contains(0.25f))
        assertTrue(secondProgress.contains(1f))
    }

    @Test
    fun failedTaskReleasesTheKeyForTheNextAttempt() = runBlocking {
        val gate = MediaDownloadGate()
        val file = target("failed")
        val key = mediaDownloadKey(file, reveal = false, open = false)
        var runs = 0
        val failure = runCatching {
            gate.join(key, file, {}) {
                runs += 1
                throw IllegalStateException("interrupted")
            }
        }.exceptionOrNull()
        assertTrue(failure is IllegalStateException)
        assertEquals(1, runs)

        val result = gate.join(key, file, {}) { emit ->
            runs += 1
            emit(1f)
            file
        }
        assertEquals(file, result)
        assertEquals(2, runs)
    }

    @Test
    fun taintedTargetIsRememberedUntilCleanedAndCleared() {
        val gate = MediaDownloadGate()
        val file = target("tainted")
        assertFalse(gate.isTainted(file))
        gate.markTainted(file)
        assertTrue(gate.isTainted(file))
        gate.clearTainted(file)
        assertFalse(gate.isTainted(file))
    }

    private fun media(
        id: String = "m1",
        name: String? = "clip.mp4",
        mime: String = "video/mp4",
        viewOnce: Boolean = false,
    ) = MediaRef(
        id = id,
        kind = "video",
        mimeType = mime,
        fileName = name,
        sizeBytes = 1024,
        width = null,
        height = null,
        durationMs = null,
        thumbnailAvailable = false,
        viewOnce = viewOnce,
    )

    @Test
    fun deleteIfPresentRemovesAFileAndAcceptsAMissingOne() {
        val directory = Files.createTempDirectory("ppipac-media-gate").toFile()
        try {
            val file = File(directory, "partial.part")
            file.writeText("half")
            assertTrue(deleteIfPresent(file))
            assertFalse(file.exists())
            assertTrue(deleteIfPresent(file))
        } finally {
            directory.deleteRecursively()
        }
    }

    @Test
    fun openAndViewOnceNonRevealAreEphemeralWhileRevealIsShared() {
        val normal = media()
        val once = media(viewOnce = true)
        assertFalse(isEphemeralDownload(normal, reveal = false, open = false))
        assertTrue(isEphemeralDownload(normal, reveal = false, open = true))
        assertTrue(isEphemeralDownload(once, reveal = false, open = false))
        assertFalse(isEphemeralDownload(once, reveal = true, open = false))
        assertTrue(isEphemeralDownload(once, reveal = true, open = true))
    }

    @Test
    fun cacheDirectoriesSeparateSharedAndOneShotFiles() {
        val root = File("/tmp/cache-root")
        assertEquals(File(root, MEDIA_CACHE_DIR), mediaCacheDirectory(root, ephemeral = false))
        assertEquals(File(root, ONE_SHOT_CACHE_DIR), mediaCacheDirectory(root, ephemeral = true))
        assertEquals("ppipac-media", MEDIA_CACHE_DIR)
        assertEquals("ppipac-once", ONE_SHOT_CACHE_DIR)
    }

    @Test
    fun oneShotNamesAreUniqueAndCarryIdAndSafeTail() {
        val directory = File("/tmp/cache/ppipac-once")
        val media = media(name = "my/clip.mp4")
        val first = mediaDownloadTarget(directory, media, oneShotSuffix(1_700_000_000_000, 1, "abcdef"))
        val second = mediaDownloadTarget(directory, media, oneShotSuffix(1_700_000_000_000, 2, "abcdef"))
        assertEquals("m1-${1_700_000_000_000L.toString(36)}-1-abcdef-my_clip.mp4", first.name)
        assertNotEquals(first, second)
        assertTrue(first.parentFile == directory)
        // Shared downloads keep the stable target name for the cache hit.
        assertEquals(
            "m1-my_clip.mp4",
            mediaDownloadTarget(File("/tmp/cache/ppipac-media"), media, null).name,
        )
    }

    @Test
    fun oneShotSequenceAndRandomPartAreStableAndBounded() {
        val clock = { 1_000_000L }
        val names = NextOneShot(clock)
        val one = names.next()
        val two = names.next()
        assertTrue(one.endsWith("-1-${one.takeLast(6)}"))
        assertTrue(two.endsWith("-2-${two.takeLast(6)}"))
        assertNotEquals(one, two)
        assertEquals(6, oneShotRandomPart(0.0).length)
        assertEquals(6, oneShotRandomPart(0.999999).length)
        assertEquals(oneShotRandomPart(1.0), oneShotRandomPart(2.0))
        assertEquals(oneShotRandomPart(0.0), oneShotRandomPart(-1.0))
        assertTrue(nextOneShotSuffix(clock(), 7, { 0.5 }).contains("-7-"))
        assertEquals("The media cache was cleared.", MEDIA_CACHE_CLEARED)
    }

    @Test
    fun discardOnlyTouchesFilesInsideTheOneShotFolder() {
        val root = Files.createTempDirectory("ppipac-media-cache").toFile()
        try {
            val shared = mediaCacheDirectory(root, ephemeral = false).apply { mkdirs() }
            val once = mediaCacheDirectory(root, ephemeral = true).apply { mkdirs() }
            val sharedFile = File(shared, "shared.mp4").apply { writeText("shared") }
            val onceFile = File(once, "once.mp4").apply { writeText("once") }
            assertFalse(isOneShotFile(sharedFile, once))
            assertTrue(isOneShotFile(onceFile, once))
            assertFalse(discardOneShotFile(sharedFile, once))
            assertTrue(sharedFile.exists())
            assertTrue(discardOneShotFile(onceFile, once))
            assertFalse(onceFile.exists())
            // A missing one-shot file is already clean.
            assertTrue(discardOneShotFile(onceFile, once))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun purgeRemovesBothCacheFoldersAndAcceptsMissingOnes() {
        val root = Files.createTempDirectory("ppipac-media-purge").toFile()
        try {
            val shared = mediaCacheDirectory(root, ephemeral = false).apply { mkdirs() }
            val once = mediaCacheDirectory(root, ephemeral = true).apply { mkdirs() }
            File(shared, "a.mp4").writeText("a")
            File(once, "b.mp4").writeText("b")
            purgeMediaDirectories(root)
            assertFalse(shared.exists())
            assertFalse(once.exists())
            // Idempotent when the folders are already gone.
            purgeMediaDirectories(root)
        } finally {
            root.deleteRecursively()
        }
    }
}
