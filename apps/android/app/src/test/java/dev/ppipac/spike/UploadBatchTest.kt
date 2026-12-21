package dev.ppipac.spike

import dev.ppipac.spike.ui.MAX_PHOTO_ATTACHMENTS
import dev.ppipac.spike.ui.SerialTaskQueue
import dev.ppipac.spike.ui.planPhotoBatch
import dev.ppipac.spike.ui.photoBatchRoom
import dev.ppipac.spike.ui.stripAfterNonPhotoLanded
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The photo cap and the serial upload queue from `lib/upload-batch.ts`. */
class UploadBatchTest {

    @Test
    fun `the ten-photo ceiling leaves only the free slots`() {
        assertEquals(10, MAX_PHOTO_ATTACHMENTS)
        assertEquals(10, photoBatchRoom(0))
        assertEquals(1, photoBatchRoom(9))
        assertEquals(0, photoBatchRoom(10))
        assertEquals(0, photoBatchRoom(12))
    }

    @Test
    fun `a batch keeps only the prefix that fits`() {
        assertEquals(listOf("a", "b"), planPhotoBatch(listOf("a", "b", "c"), 8))
        assertEquals(emptyList<String>(), planPhotoBatch(listOf("a", "b", "c"), 10))
        assertEquals(listOf("a", "b", "c"), planPhotoBatch(listOf("a", "b", "c"), 0))
    }

    @Test
    fun `a landed non-photo attachment replaces the strip`() {
        val staged = listOf("p1", "p2", "doc")
        assertEquals(
            listOf("doc"),
            stripAfterNonPhotoLanded(staged, "doc") { it },
        )
        // A file removed mid-flight leaves the rest of the strip untouched.
        assertEquals(
            staged,
            stripAfterNonPhotoLanded(staged, "gone") { it },
        )
    }

    @Test
    fun `negative counts read safely`() {
        // A negative staged count can only mean "nothing staged yet".
        assertEquals(10, photoBatchRoom(-3))
        // A negative ceiling has no room at all.
        assertEquals(0, photoBatchRoom(0, max = -1))
        assertEquals(0, photoBatchRoom(-3, max = -1))
    }

    @Test
    fun `a custom ceiling caps the batch`() {
        assertEquals(1, photoBatchRoom(0, max = 1))
        assertEquals(1, planPhotoBatch(listOf("a", "b"), 0, max = 1).size)
    }

    @Test
    fun `a batch queued mid-upload runs after the first one`() = runBlocking {
        withTimeout(5_000) {
            val queue = SerialTaskQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val first = async {
                queue.run {
                    order.add("first-start")
                    firstStarted.complete(Unit)
                    releaseFirst.await()
                    order.add("first-end")
                    "one"
                }
            }
            firstStarted.await()
            val second = async {
                queue.run {
                    order.add("second-start")
                    order.add("second-end")
                    "two"
                }
            }
            yield()
            // The second batch waits; nothing of it has run yet.
            assertEquals(listOf("first-start"), order)
            releaseFirst.complete(Unit)
            assertEquals("one", first.await())
            assertEquals("two", second.await())
            assertEquals(
                listOf("first-start", "first-end", "second-start", "second-end"),
                order,
            )
        }
    }

    @Test
    fun `a failed task does not block the next one and still reaches its caller`() = runBlocking {
        withTimeout(5_000) {
            val queue = SerialTaskQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val failed = async {
                runCatching {
                    queue.run {
                        order.add("failed-start")
                        firstStarted.complete(Unit)
                        releaseFirst.await()
                        throw IllegalStateException("boom")
                    }
                }
            }
            firstStarted.await()
            val next = async {
                queue.run {
                    order.add("next")
                    "ok"
                }
            }
            yield()
            // The next task is still held while the failing one is in flight.
            assertEquals(listOf("failed-start"), order)
            releaseFirst.complete(Unit)
            val outcome = failed.await()
            assertTrue(outcome.isFailure)
            assertEquals("boom", outcome.exceptionOrNull()?.message)
            assertEquals("ok", next.await())
            assertEquals(listOf("failed-start", "next"), order)
        }
    }
}
