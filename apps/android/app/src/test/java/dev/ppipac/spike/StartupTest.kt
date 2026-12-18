package dev.ppipac.spike

import dev.ppipac.spike.ui.AuthStatus
import dev.ppipac.spike.ui.BOOT_DEADLINE_MS
import dev.ppipac.spike.ui.BOOT_FALLBACK_TEXT
import dev.ppipac.spike.ui.BootSignals
import dev.ppipac.spike.ui.RESTORE_DEADLINE_MS
import dev.ppipac.spike.ui.SettleResult
import dev.ppipac.spike.ui.advanceEpoch
import dev.ppipac.spike.ui.epochIsCurrent
import dev.ppipac.spike.ui.resolveBoot
import dev.ppipac.spike.ui.resolveBootSurface
import dev.ppipac.spike.ui.settleWithin
import dev.ppipac.spike.ui.shouldRetryRestoreOnActive
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The boot, settle and lifecycle arithmetic from `apps/mobile/lib/startup.ts`. */
class StartupTest {

    private fun signals(
        cacheReady: Boolean = false,
        fontsLoaded: Boolean = false,
        fontError: Boolean = false,
        timedOut: Boolean = false,
    ) = BootSignals(cacheReady, fontsLoaded, fontError, timedOut)

    @Test
    fun `deadlines are the RN values`() {
        assertEquals(4_000L, BOOT_DEADLINE_MS)
        assertEquals(10_000L, RESTORE_DEADLINE_MS)
    }

    @Test
    fun `boot waits until the cache and the fonts settle`() {
        assertFalse(resolveBoot(signals()).ready)
        assertFalse(resolveBoot(signals(cacheReady = true)).ready)
        assertFalse(resolveBoot(signals(fontsLoaded = true)).ready)
    }

    @Test
    fun `a loaded font or a font error both settle boot`() {
        assertTrue(resolveBoot(signals(cacheReady = true, fontsLoaded = true)).ready)
        assertTrue(resolveBoot(signals(cacheReady = true, fontError = true)).ready)
    }

    @Test
    fun `the deadline renders even when nothing settled`() {
        assertTrue(resolveBoot(signals(timedOut = true)).ready)
    }

    @Test
    fun `boot surface paints the fallback copy until ready`() {
        assertEquals("Opening the workspace…", BOOT_FALLBACK_TEXT)
        val pending = resolveBootSurface(signals())
        assertFalse(pending.ready)
        assertEquals(BOOT_FALLBACK_TEXT, pending.fallback)

        val ready = resolveBootSurface(signals(cacheReady = true, fontsLoaded = true))
        assertTrue(ready.ready)
        assertEquals(null, ready.fallback)
    }

    @Test
    fun `settle reports done for a finished job and timeout for a slow one`() = runBlocking {
        val quick = launch { delay(10) }
        assertEquals(SettleResult.Done, settleWithin(quick, 1_000))

        val gate = CompletableDeferred<Unit>()
        val slow = launch { gate.await() }
        assertEquals(SettleResult.Timeout, settleWithin(slow, 50))
        // The work is not cancelled by the timeout.
        assertFalse(slow.isCompleted)
        gate.complete(Unit)
        slow.join()
    }

    @Test
    fun `a failed job still counts as settled`() = runBlocking {
        val failed = Job()
        failed.completeExceptionally(IllegalStateException("boom"))
        assertEquals(SettleResult.Done, settleWithin(failed, 1_000))
    }

    @Test
    fun `an epoch is only current until the next one starts`() {
        val started = 3L
        assertEquals(4L, advanceEpoch(started))
        assertTrue(epochIsCurrent(started, 3L))
        assertFalse(epochIsCurrent(started, advanceEpoch(started)))
    }

    @Test
    fun `only a failed restore is retried on resume`() {
        assertTrue(shouldRetryRestoreOnActive(AuthStatus.RestoreFailed))
        for (status in AuthStatus.entries - AuthStatus.RestoreFailed) {
            assertFalse(status.name, shouldRetryRestoreOnActive(status))
        }
    }
}
