package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.ConnectivityChange
import dev.ppipac.spike.data.ConnectivitySnapshot
import dev.ppipac.spike.data.ConnectivityState
import dev.ppipac.spike.data.FailureKind
import dev.ppipac.spike.data.OfflineAction
import dev.ppipac.spike.data.UnlockKeyDecision
import dev.ppipac.spike.data.applyOutcome
import dev.ppipac.spike.data.classifyFailure
import dev.ppipac.spike.data.decideUnlockKey
import dev.ppipac.spike.data.formatLastSync
import dev.ppipac.spike.data.isNetworkFailure
import dev.ppipac.spike.data.isOfflineNotice
import dev.ppipac.spike.data.isQuietOfflineAction
import dev.ppipac.spike.data.offlineBanner
import dev.ppipac.spike.data.offlineEmptyCopy
import dev.ppipac.spike.data.seedLastContact
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The decisions in `lib/offline.ts`, without a renderer. */
class OfflineTest {

    private fun error(status: Int, code: String) = ApiException(status, code, "failure")

    @Test
    fun onlyTransportCodesAtStatusZeroMeanOffline() {
        assertEquals(FailureKind.Network, classifyFailure(error(0, "network_error")))
        assertEquals(FailureKind.Network, classifyFailure(error(0, "timeout")))
        assertEquals(FailureKind.Unknown, classifyFailure(error(0, "not_configured")))
        assertEquals(FailureKind.Unknown, classifyFailure(error(0, "")))
        assertEquals(FailureKind.Server, classifyFailure(error(401, "unauthorized")))
        assertEquals(FailureKind.Server, classifyFailure(error(500, "internal")))
        assertEquals(FailureKind.Unknown, classifyFailure(IllegalStateException("boom")))
        assertEquals(FailureKind.Unknown, classifyFailure(null))
        assertTrue(isNetworkFailure(error(0, "network_error")))
        assertFalse(isNetworkFailure(error(500, "internal")))
    }

    @Test
    fun contactFlipsOnlineAndStampsTheTime() {
        val previous = ConnectivitySnapshot(ConnectivityState.Offline, lastContactAt = 5_000L)
        val next = applyOutcome(previous, ConnectivityChange.Contact(9_000L))
        assertEquals(ConnectivityState.Online, next.state)
        assertEquals(9_000L, next.lastContactAt)
    }

    @Test
    fun serverFailureLeavesTheSnapshotAlone() {
        val previous = ConnectivitySnapshot(ConnectivityState.Online, lastContactAt = 5_000L)
        val next = applyOutcome(previous, ConnectivityChange.Failure(9_000L, error(500, "internal")))
        assertEquals(previous, next)
    }

    @Test
    fun networkFailureGoesOfflineButKeepsTheLastContact() {
        val previous = ConnectivitySnapshot(ConnectivityState.Online, lastContactAt = 5_000L)
        val next = applyOutcome(previous, ConnectivityChange.Failure(9_000L, error(0, "network_error")))
        assertEquals(ConnectivityState.Offline, next.state)
        assertEquals(5_000L, next.lastContactAt)
    }

    @Test
    fun cachedLastContactOnlyFillsAHole() {
        val empty = ConnectivitySnapshot()
        assertEquals(7_000L, seedLastContact(empty, 7_000L).lastContactAt)
        assertEquals(empty, seedLastContact(empty, null))
        val live = ConnectivitySnapshot(lastContactAt = 9_000L)
        assertEquals(9_000L, seedLastContact(live, 7_000L).lastContactAt)
    }

    @Test
    fun vaultKeySurvivesATransportFailureAndIsZeroizedWhenTheServerRejectsIt() {
        assertEquals(UnlockKeyDecision.Unlock, decideUnlockKey(null))
        assertEquals(UnlockKeyDecision.Keep, decideUnlockKey(error(0, "network_error")))
        assertEquals(UnlockKeyDecision.Keep, decideUnlockKey(error(0, "timeout")))
        assertEquals(UnlockKeyDecision.Zeroize, decideUnlockKey(error(401, "unauthorized")))
        assertEquals(UnlockKeyDecision.Zeroize, decideUnlockKey(error(423, "locked")))
        assertEquals(UnlockKeyDecision.Zeroize, decideUnlockKey(error(500, "internal")))
        assertEquals(UnlockKeyDecision.Zeroize, decideUnlockKey(error(0, "not_configured")))
        assertEquals(UnlockKeyDecision.Zeroize, decideUnlockKey(IllegalStateException("boom")))
    }

    @Test
    fun markReadIsTheQuietAction() {
        assertEquals("", OfflineAction.MarkRead.copy)
        assertTrue(isQuietOfflineAction(OfflineAction.MarkRead))
        assertTrue(isOfflineNotice(OfflineAction.SendMessage.copy))
        assertFalse(isOfflineNotice(""))
        assertFalse(isOfflineNotice(null))
        assertFalse(isOfflineNotice("Something else"))
        assertTrue(OfflineAction.SendMedia.copy.contains("Sending media"))
    }

    @Test
    fun theOfflineEmptyStateBlamesTheCacheNotTheAccount() {
        val copy = offlineEmptyCopy()
        assertTrue(copy.title.startsWith("Offline."))
        assertTrue(copy.body.contains("cached"))
    }

    @Test
    fun lastSyncPrintsAClockForTodayAndADateBeforeThat() {
        val zone = ZoneId.systemDefault()
        fun at(day: Int, hour: Int, minute: Int): Long =
            ZonedDateTime.of(2026, 12, day, hour, minute, 0, 0, zone).toInstant().toEpochMilli()

        val now = at(14, 15, 30)
        assertEquals("09:05", formatLastSync(at(14, 9, 5), now))
        assertEquals("12 Dec 14:32", formatLastSync(at(12, 14, 32), now))
        assertEquals("Offline · last synced 09:05", offlineBanner(at(14, 9, 5), now))
        assertEquals("Offline · last synced 12 Dec 14:32", offlineBanner(at(12, 14, 32), now))
    }

    @Test
    fun noTimestampMeansNoSyncYet() {
        assertEquals(null, formatLastSync(null, 1_000L))
        assertEquals("Offline · no sync yet", offlineBanner(null, 1_000L))
    }
}
