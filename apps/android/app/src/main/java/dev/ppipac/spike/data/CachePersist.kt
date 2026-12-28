package dev.ppipac.spike.data

import java.util.Timer
import java.util.TimerTask

/**
 * Trailing-debounced persistence with a max wait, ported from
 * `apps/mobile/lib/cache-persist.ts`: bursts collapse into one trailing write
 * after [delayMs], while [maxWaitMs] guarantees a continuous stream of events
 * still persists periodically instead of being postponed forever.
 */

fun interface CachePersistTimer {
    /** Arm a one-shot timer; returns a cancel function. */
    fun arm(delayMs: Long, action: () -> Unit): () -> Unit
}

private object DefaultCachePersistTimer : CachePersistTimer {
    private val timer = Timer("ppipac-cache-save", true)
    override fun arm(delayMs: Long, action: () -> Unit): () -> Unit {
        val task = object : TimerTask() {
            override fun run() = action()
        }
        timer.schedule(task, maxOf(0L, delayMs))
        return { task.cancel() }
    }
}

class CachePersistScheduler(
    private val persist: () -> Unit,
    delayMs: Long = 1_000L,
    maxWaitMs: Long = 5_000L,
    private val now: () -> Long = { System.currentTimeMillis() },
    private val timer: CachePersistTimer = DefaultCachePersistTimer,
) {
    private val delayMs: Long = maxOf(0L, delayMs)
    private val maxWaitMs: Long = maxOf(this.delayMs, maxWaitMs)
    private var cancelTimer: (() -> Unit)? = null
    private var dirty = false
    private var firstDirtyAt = 0L

    val pending: Boolean get() = dirty

    /** Mark the cache dirty and (re)arm the trailing write. */
    fun schedule(delayMs: Long = this.delayMs) {
        val at = now()
        if (!dirty) {
            dirty = true
            firstDirtyAt = at
        }
        val trailing = maxOf(0L, delayMs)
        val untilMax = maxOf(0L, firstDirtyAt + maxWaitMs - at)
        val wait = minOf(trailing, untilMax)
        cancelTimer?.invoke()
        cancelTimer = timer.arm(wait) {
            cancelTimer = null
            run()
        }
    }

    /** Write immediately if anything changed since the last write. */
    fun flush() {
        cancelTimer?.invoke()
        cancelTimer = null
        run()
    }

    /** Drop any pending write without persisting (e.g. sign-out). */
    fun cancel() {
        cancelTimer?.invoke()
        cancelTimer = null
        dirty = false
        firstDirtyAt = 0L
    }

    private fun run() {
        if (!dirty) return
        dirty = false
        firstDirtyAt = 0L
        persist()
    }
}
