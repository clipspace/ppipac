package dev.ppipac.spike

import dev.ppipac.spike.ui.ChatSendQueue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Test

/** The per-chat send queue from `sendQueueRef` in `chat/[id].tsx`. */
class ChatSendQueueTest {

    @Test
    fun `sends of one chat run one after another in call order`() = runBlocking {
        withTimeout(5_000) {
            val queue = ChatSendQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val first = async {
                queue.run("c1") {
                    order.add("first-start")
                    firstStarted.complete(Unit)
                    releaseFirst.await()
                    order.add("first-end")
                }
            }
            firstStarted.await()
            val second = async {
                queue.run("c1") { order.add("second") }
            }
            yield()
            // The second send waits for the first one to settle.
            assertEquals(listOf("first-start"), order)
            releaseFirst.complete(Unit)
            first.await()
            second.await()
            assertEquals(listOf("first-start", "first-end", "second"), order)
        }
    }

    @Test
    fun `a failed send releases the queue for the queued waiter`() = runBlocking {
        withTimeout(5_000) {
            val queue = ChatSendQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val first = async {
                runCatching {
                    queue.run("c1") {
                        order.add("failed-start")
                        firstStarted.complete(Unit)
                        releaseFirst.await()
                        throw IllegalStateException("offline")
                    }
                }
            }
            firstStarted.await()
            val second = async {
                queue.run("c1") { order.add("next") }
            }
            yield()
            // The waiter is still held while the first send is in flight.
            assertEquals(listOf("failed-start"), order)
            releaseFirst.complete(Unit)
            first.await()
            second.await()
            assertEquals(listOf("failed-start", "next"), order)
        }
    }

    @Test
    fun `three waiters run in FIFO order`() = runBlocking {
        withTimeout(5_000) {
            val queue = ChatSendQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val first = async {
                queue.run("c1") {
                    order.add("first-start")
                    firstStarted.complete(Unit)
                    releaseFirst.await()
                    order.add("first-end")
                }
            }
            firstStarted.await()
            val second = async { queue.run("c1") { order.add("second") } }
            yield()
            val third = async { queue.run("c1") { order.add("third") } }
            yield()
            assertEquals(listOf("first-start"), order)
            releaseFirst.complete(Unit)
            first.await()
            second.await()
            third.await()
            assertEquals(listOf("first-start", "first-end", "second", "third"), order)
        }
    }

    @Test
    fun `a cancelled waiter leaves the queue usable`() = runBlocking {
        withTimeout(5_000) {
            val queue = ChatSendQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val first = async {
                queue.run("c1") {
                    order.add("first-start")
                    firstStarted.complete(Unit)
                    releaseFirst.await()
                    order.add("first-end")
                }
            }
            firstStarted.await()
            val second = async { queue.run("c1") { order.add("second") } }
            yield()
            second.cancelAndJoin()
            releaseFirst.complete(Unit)
            first.await()
            queue.run("c1") { order.add("third") }
            assertEquals(listOf("first-start", "first-end", "third"), order)
        }
    }

    @Test
    fun `another chat does not wait for this chat's send`() = runBlocking {
        withTimeout(5_000) {
            val queue = ChatSendQueue()
            val order = mutableListOf<String>()
            val firstStarted = CompletableDeferred<Unit>()
            val releaseFirst = CompletableDeferred<Unit>()
            val first = async {
                queue.run("c1") {
                    order.add("c1-start")
                    firstStarted.complete(Unit)
                    releaseFirst.await()
                    order.add("c1-end")
                }
            }
            firstStarted.await()
            queue.run("c2") { order.add("c2") }
            assertEquals(listOf("c1-start", "c2"), order)
            releaseFirst.complete(Unit)
            first.await()
            assertEquals(listOf("c1-start", "c2", "c1-end"), order)
        }
    }
}
