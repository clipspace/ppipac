package dev.ppipac.spike.ui

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Per-chat send serialisation, from `sendQueueRef` in `chat/[id].tsx`: the
 * optimistic rows are already on screen, and each chat's network requests run
 * one after another in the order they were queued, so a photo batch keeps its
 * picked order. A failed send releases the queue like a successful one, so the
 * bodies behind it still go out.
 *
 * Not reentrant: a nested [run] for the same chat waits on itself forever.
 * Each chat's mutex is retained for the owner's lifetime (never pruned); the
 * set is bounded by the chats the person sends in.
 */
class ChatSendQueue {

    private val queues = ConcurrentHashMap<String, Mutex>()

    private fun queue(chatId: String): Mutex = queues.computeIfAbsent(chatId) { Mutex() }

    suspend fun <T> run(chatId: String, block: suspend () -> T): T =
        queue(chatId).withLock { block() }
}
