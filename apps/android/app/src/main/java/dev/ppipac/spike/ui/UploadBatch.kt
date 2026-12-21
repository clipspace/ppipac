package dev.ppipac.spike.ui

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The same ceiling WhatsApp uses for one photo message, as `MAX_PHOTO_ATTACHMENTS`. */
const val MAX_PHOTO_ATTACHMENTS = 10

/**
 * Free photo slots left for a batch given how many items are already staged,
 * from `photoBatchRoom` in `lib/upload-batch.ts`: the ceiling floored at zero
 * minus the staged count floored at zero, never below zero.
 *
 * RN also guards against non-finite numbers (a NaN `max` reads as 0, a NaN
 * count as "the limit is already used"). A Kotlin [Int] is always finite, so
 * those branches have no equivalent here and are deliberately not invented.
 */
fun photoBatchRoom(stagedCount: Int, max: Int = MAX_PHOTO_ATTACHMENTS): Int {
    val limit = max.coerceAtLeast(0)
    val used = stagedCount.coerceAtLeast(0)
    return (limit - used).coerceAtLeast(0)
}

/**
 * The prefix of [assets] that actually fits in the remaining photo slots, as
 * `planPhotoBatch` in `lib/upload-batch.ts`.
 */
fun <T> planPhotoBatch(
    assets: List<T>,
    stagedCount: Int,
    max: Int = MAX_PHOTO_ATTACHMENTS,
): List<T> = assets.take(photoBatchRoom(stagedCount, max))

/**
 * A non-photo attachment (file/audio) is one per message: once it lands it
 * replaces the strip, exactly as `updateStaged` in `components/composer.tsx`
 * does. If it was removed mid-flight, the rest of the strip stays untouched.
 */
fun <T> stripAfterNonPhotoLanded(
    current: List<T>,
    key: String,
    keyOf: (T) -> String,
): List<T> {
    val uploaded = current.firstOrNull { keyOf(it) == key } ?: return current
    return listOf(uploaded)
}

/**
 * Runs suspend tasks one at a time in call order, as `SerialTaskQueue` in
 * `lib/upload-batch.ts`: a task that throws releases the queue for the next one,
 * and the exception still reaches its own caller.
 *
 * [Mutex] is fair, so waiters start in the order they queued. This class owns
 * no scope: the caller must run [run] inside a coroutine. RN's promise chain
 * starts a task even when nobody awaits its promise; the Kotlin form has no
 * promise chain, so a [run] that is never launched simply never runs.
 *
 * Not reentrant: a nested [run] waits on itself forever.
 */
class SerialTaskQueue {

    private val mutex = Mutex()

    suspend fun <T> run(task: suspend () -> T): T = mutex.withLock { task() }
}
