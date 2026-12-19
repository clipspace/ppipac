package dev.ppipac.spike

import dev.ppipac.spike.data.MediaDownloadGate
import dev.ppipac.spike.data.deleteIfPresent
import dev.ppipac.spike.data.mediaDownloadKey
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
}
