package dev.ppipac.spike.ui

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Cold-start and resume arithmetic, from `apps/mobile/lib/startup.ts`.
 *
 * The RN app used to wait forever on promises it does not control: the fonts
 * and query cache at boot, and the keystore/server during restore. These
 * helpers put a bound on both, and guard the auth lifecycle against stale
 * async results. They are pure so the screen only renders the outcome.
 */

/** How long a cold start may wait for fonts and the query cache. */
const val BOOT_DEADLINE_MS: Long = 4_000

/** How long restore may sit on the server or the device keystore. */
const val RESTORE_DEADLINE_MS: Long = 10_000

/** Copy painted by the root window while boot is still pending. */
const val BOOT_FALLBACK_TEXT = "Opening the workspace…"

data class BootSignals(
    val cacheReady: Boolean,
    val fontsLoaded: Boolean,
    val fontError: Boolean,
    /** The boot deadline passed; stop waiting and show something. */
    val timedOut: Boolean,
)

data class BootDecision(
    /** Render the app tree. */
    val ready: Boolean,
)

data class BootSurface(
    val ready: Boolean,
    /** What the root layout paints while [ready] is false; never empty. */
    val fallback: String?,
)

/**
 * Whether the window may render yet.
 *
 * There is no font flag in the result: unloaded fonts fall back to the platform
 * default, so rendering is the whole fallback.
 */
fun resolveBoot(signals: BootSignals): BootDecision {
    val fontsSettled = signals.fontsLoaded || signals.fontError
    if (signals.cacheReady && fontsSettled) return BootDecision(ready = true)
    // Render anyway after the deadline: a late cache can still hydrate, and
    // unloaded fonts fall back instead of taking the whole window down.
    if (signals.timedOut) return BootDecision(ready = true)
    return BootDecision(ready = false)
}

/**
 * Boot decision plus the fallback copy for the native window. The root layout
 * used to return null while boot was pending; on an Activity re-creation the
 * one-shot splash was already spent, so null left a bare window until fonts
 * and cache settled.
 */
fun resolveBootSurface(signals: BootSignals): BootSurface {
    val decision = resolveBoot(signals)
    return if (decision.ready) {
        BootSurface(ready = true, fallback = null)
    } else {
        BootSurface(ready = false, fallback = BOOT_FALLBACK_TEXT)
    }
}

enum class SettleResult { Done, Timeout }

/**
 * Wait for [work], but not longer than [ms]. The work is not cancelled (it may
 * still finish and update a cache); the caller just stops blocking on it. A
 * failed job counts as settled, exactly like a rejected promise in RN.
 */
suspend fun settleWithin(work: Job, ms: Long): SettleResult =
    withTimeoutOrNull(ms) {
        work.join()
        SettleResult.Done
    } ?: SettleResult.Timeout

/* --------------------------------------------------------- auth lifecycle */

/**
 * A monotonically increasing epoch for the auth lifecycle. A long-running
 * action captures the epoch it started in and may only apply its result if the
 * epoch is unchanged, i.e. no unlock started in the meantime.
 */
fun advanceEpoch(epoch: Long): Long = epoch + 1

fun epochIsCurrent(startedAt: Long, current: Long): Boolean = startedAt == current

/**
 * Coming back to the app retries only a restore that failed. `locked`,
 * `signed_out` and `needs_setup` are settled states with a screen of their own:
 * retrying flips auth to `booting`, unmounts the form (a typed password is
 * lost) and can land a locked user in `restore_failed` after the deadline.
 * `unlocked` has nothing to restore, and `booting` is already a retry in flight.
 */
fun shouldRetryRestoreOnActive(status: AuthStatus): Boolean =
    status == AuthStatus.RestoreFailed

/* ---------------------------------------------------------- boot gathering */

data class BootAuthReaders<C, S>(
    val refreshQuickUnlock: suspend () -> Unit,
    val loadServerUrl: suspend () -> C,
    val readSession: suspend () -> S,
)

data class BootAuthReads<C, S>(
    val configured: C?,
    val stored: S?,
)

/**
 * Run the three independent local boot reads at once instead of one after the
 * other. The URL and session readers are defensive: a failure reads as absent.
 * A quick-unlock failure still propagates so the caller's restore error path
 * stays the same.
 */
suspend fun <C, S> gatherBootAuth(readers: BootAuthReaders<C, S>): BootAuthReads<C, S> =
    coroutineScope {
        val quick = async { readers.refreshQuickUnlock() }
        val configured = async {
            try {
                readers.loadServerUrl()
            } catch (_: Exception) {
                null
            }
        }
        val stored = async {
            try {
                readers.readSession()
            } catch (_: Exception) {
                null
            }
        }
        quick.await()
        BootAuthReads(configured.await(), stored.await())
    }

/**
 * A value that may turn out not to be needed (e.g. the OS keystore DEK while
 * the session check is still in flight). Whoever owns the value must [dispose]
 * on every early return; a load that resolves after disposal is handed
 * straight to the disposer so a secret is never stranded.
 */
class PrefetchedValue<T> internal constructor(
    scope: CoroutineScope,
    load: suspend () -> T,
    private val dispose: (T) -> Unit,
) {
    private enum class State { Pending, Ready, Taken, Disposed }

    private var state = State.Pending
    private var value: T? = null

    /** Resolves when the load settled; never fails. */
    val job: Job = scope.launch {
        val result = try {
            load()
        } catch (_: Exception) {
            return@launch
        }
        val release = synchronized(this@PrefetchedValue) {
            if (state == State.Pending) {
                value = result
                state = State.Ready
                false
            } else {
                true
            }
        }
        if (release) dispose(result)
    }

    /** Use the value once. Call after awaiting [job]. */
    fun take(): T? = synchronized(this) {
        when (state) {
            State.Ready -> {
                state = State.Taken
                val result = value
                value = null
                result
            }
            State.Pending -> {
                state = State.Taken
                null
            }
            else -> null
        }
    }

    /** Abandon the value; a late resolution is disposed immediately. */
    fun dispose() {
        val toDispose = synchronized(this) {
            val ready = if (state == State.Ready) value else null
            value = null
            state = State.Disposed
            ready
        }
        if (toDispose != null) dispose(toDispose)
    }
}

fun <T> prefetchValue(
    scope: CoroutineScope,
    load: suspend () -> T,
    dispose: (T) -> Unit,
): PrefetchedValue<T> = PrefetchedValue(scope, load, dispose)

/**
 * A restore generation's DEK prefetch slot. A timeout/unmount can zeroize a
 * ready key right away even while the keystore read is still hanging, and a
 * value that resolves later is disposed on arrival.
 */
class PrefetchScope<T>(private val scope: CoroutineScope) {
    private var active: PrefetchedValue<T>? = null

    /** Start the scope's prefetch, disposing any previous one first. */
    fun start(load: suspend () -> T, dispose: (T) -> Unit): PrefetchedValue<T> {
        active?.dispose()
        return prefetchValue(scope, load, dispose).also { active = it }
    }

    /** Abandon whatever the scope holds now. Safe after the caller took it. */
    fun dispose() {
        active?.dispose()
        active = null
    }
}
