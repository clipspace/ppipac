package dev.ppipac.spike

import dev.ppipac.spike.ui.ArrivalAction
import dev.ppipac.spike.ui.IncomingMark
import dev.ppipac.spike.ui.LATEST_PILL_THRESHOLD_DP
import dev.ppipac.spike.ui.planIncomingArrival
import dev.ppipac.spike.ui.shouldShowLatestPill
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The "Latest" pill threshold and incoming arrival rules from `chat/[id].tsx`. */
class LatestPillTest {

    @Test
    fun `the port keeps RN's 96 point Latest threshold`() {
        assertEquals(96, LATEST_PILL_THRESHOLD_DP)
    }

    @Test
    fun `the pill appears strictly past the threshold`() {
        assertFalse(shouldShowLatestPill(0, 96))
        assertFalse(shouldShowLatestPill(96, 96))
        assertTrue(shouldShowLatestPill(97, 96))
        assertFalse(shouldShowLatestPill(-40, 96))
    }

    @Test
    fun `a row other than the newest reports the pill`() {
        // The reverse list reports a row other than the first as Int.MAX_VALUE.
        assertTrue(shouldShowLatestPill(Int.MAX_VALUE, 96))
    }

    @Test
    fun `the first incoming message is a baseline, not an arrival`() {
        val current = IncomingMark("m1", 1_000)
        val plan = planIncomingArrival(
            previous = null,
            current = current,
            atTail = true,
            latestShown = false,
        )
        assertEquals(ArrivalAction.Ignore, plan.action)
        assertEquals(current, plan.mark)
    }

    @Test
    fun `no incoming message leaves the mark alone`() {
        val previous = IncomingMark("m1", 1_000)
        val plan = planIncomingArrival(previous, null, atTail = false, latestShown = true)
        assertEquals(ArrivalAction.Ignore, plan.action)
        assertEquals(previous, plan.mark)
    }

    @Test
    fun `the same incoming id is not an arrival again`() {
        val previous = IncomingMark("m1", 1_000)
        val plan = planIncomingArrival(
            previous = previous,
            current = IncomingMark("m1", 2_000),
            atTail = false,
            latestShown = false,
        )
        assertEquals(ArrivalAction.Ignore, plan.action)
        assertEquals(previous, plan.mark)
    }

    @Test
    fun `a new incoming at the tail follows it`() {
        val plan = planIncomingArrival(
            previous = IncomingMark("m1", 1_000),
            current = IncomingMark("m2", 2_000),
            atTail = true,
            latestShown = false,
        )
        assertEquals(ArrivalAction.FollowTail, plan.action)
        assertEquals(IncomingMark("m2", 2_000), plan.mark)
    }

    @Test
    fun `a new incoming up the history announces the pill`() {
        val plan = planIncomingArrival(
            previous = IncomingMark("m1", 1_000),
            current = IncomingMark("m2", 2_000),
            atTail = false,
            latestShown = false,
        )
        assertEquals(ArrivalAction.ShowLatest, plan.action)
    }

    @Test
    fun `a new incoming while the pill is up is quiet`() {
        val plan = planIncomingArrival(
            previous = IncomingMark("m1", 1_000),
            current = IncomingMark("m2", 2_000),
            atTail = false,
            latestShown = true,
        )
        assertEquals(ArrivalAction.Ignore, plan.action)
        assertEquals(IncomingMark("m2", 2_000), plan.mark)
    }

    @Test
    fun `an older-page merge is not an arrival but still updates the mark`() {
        val older = IncomingMark("old", 500)
        val plan = planIncomingArrival(
            previous = IncomingMark("m1", 1_000),
            current = older,
            atTail = false,
            latestShown = false,
        )
        assertEquals(ArrivalAction.Ignore, plan.action)
        assertEquals(older, plan.mark)
    }

    @Test
    fun `an equal timestamp with a new id is an arrival`() {
        val plan = planIncomingArrival(
            previous = IncomingMark("m1", 1_000),
            current = IncomingMark("m2", 1_000),
            atTail = false,
            latestShown = false,
        )
        assertEquals(ArrivalAction.ShowLatest, plan.action)
    }

    @Test
    fun `an unparseable timestamp behaves like RN's NaN comparison`() {
        val plan = planIncomingArrival(
            previous = IncomingMark("m1", 1_000),
            current = IncomingMark("m2", null),
            atTail = false,
            latestShown = false,
        )
        assertEquals(ArrivalAction.ShowLatest, plan.action)
    }
}
