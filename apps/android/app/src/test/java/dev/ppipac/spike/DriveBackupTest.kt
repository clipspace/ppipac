package dev.ppipac.spike

import dev.ppipac.spike.data.DRIVE_RETENTION_DEFAULT
import dev.ppipac.spike.data.DriveCallbackOutcome
import dev.ppipac.spike.data.DrivePendingStore
import dev.ppipac.spike.data.backupFinished
import dev.ppipac.spike.data.driveCallbackToast
import dev.ppipac.spike.data.driveErrorKey
import dev.ppipac.spike.data.driveErrorKeyFor
import dev.ppipac.spike.data.formatDriveBackupSize
import dev.ppipac.spike.data.formatDriveBackupTime
import dev.ppipac.spike.data.isAbortError
import dev.ppipac.spike.data.isDriveLockedError
import dev.ppipac.spike.data.isDriveNotConnectedError
import dev.ppipac.spike.data.isPlainModeError
import dev.ppipac.spike.data.isReconnectCode
import dev.ppipac.spike.data.isSafeDriveAuthUrl
import dev.ppipac.spike.data.isSettingsCallbackPath
import dev.ppipac.spike.data.normalizeDriveBackupList
import dev.ppipac.spike.data.normalizeDriveBackupStatus
import dev.ppipac.spike.data.parseDriveCallbackParams
import dev.ppipac.spike.data.parseDriveCallbackQuery
import dev.ppipac.spike.data.parsePendingDriveCallback
import dev.ppipac.spike.data.parseRetentionKeep
import dev.ppipac.spike.data.rememberPendingDriveCallback
import dev.ppipac.spike.data.serializeDriveCallback
import dev.ppipac.spike.data.shouldRememberDriveCallback
import dev.ppipac.spike.data.stepRetentionKeep
import dev.ppipac.spike.data.takePendingDriveCallback
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/drive-backup.ts` and `lib/drive-callback-pending.ts`. */
class DriveBackupTest {

    private val nowMs = Instant.parse("2026-12-24T12:00:00.000Z").toEpochMilli()

    private val statusFixture = mapOf<String, Any?>(
        "configured" to true,
        "connected" to true,
        "google_email" to "user@example.com",
        "folder_id" to "folder-1",
        "last_backup_at" to "2026-12-24T11:55:00.000Z",
        "last_attempt_at" to "2026-12-24T11:55:00.000Z",
        "last_error_code" to null,
        "backup_count" to 2,
        "last_backup_size" to 1536,
        "auto_enabled" to true,
        "include_media" to false,
        "retention_keep" to 10,
        "dirty" to false,
    )

    @Test
    fun callbackParamsQueryAndToast() {
        assertEquals(DriveCallbackOutcome("connected", null), parseDriveCallbackParams("connected"))
        assertEquals(
            DriveCallbackOutcome("error", "oauth_denied"),
            parseDriveCallbackParams("error", listOf("oauth_denied")),
        )
        assertEquals(DriveCallbackOutcome("error", "unknown"), parseDriveCallbackParams("error"))
        assertEquals(DriveCallbackOutcome("error", "unknown"), parseDriveCallbackParams("error", "weird"))
        assertNull(parseDriveCallbackParams("other"))

        assertEquals(
            DriveCallbackOutcome("connected", null),
            parseDriveCallbackQuery("?drive=connected&tab=1"),
        )
        assertEquals(
            DriveCallbackOutcome("error", "oauth_denied"),
            parseDriveCallbackQuery("drive=error&reason=oauth_denied"),
        )
        assertEquals(DriveCallbackOutcome("error", "unknown"), parseDriveCallbackQuery("?drive=error"))
        assertNull(parseDriveCallbackQuery("?foo=bar"))
        assertNull(parseDriveCallbackQuery(""))

        assertEquals(
            "settings.backupDrive.callback.connected",
            driveCallbackToast(DriveCallbackOutcome("connected")).key,
        )
        assertEquals("success", driveCallbackToast(DriveCallbackOutcome("connected")).tone)
        for ((reason, key) in listOf(
            "oauth_denied" to "oauth_denied",
            "missing_code" to "missing_code",
            "oauth_failed" to "oauth_failed",
            "no_refresh_token" to "no_refresh_token",
            "unknown" to "error",
        )) {
            val toast = driveCallbackToast(DriveCallbackOutcome("error", reason))
            assertEquals("settings.backupDrive.callback.$key", toast.key)
            assertEquals("error", toast.tone)
        }
    }

    @Test
    fun errorKeyMappingAndGuards() {
        val expected = mapOf(
            "drive_not_configured" to "notConfigured",
            "plain_mode_unsupported" to "plainMode",
            "reconnect_required" to "reconnect",
            "google_reconnect_required" to "reconnect",
            "invalid_grant" to "reconnect",
            "drive_auth_failed" to "reconnect",
            "locked" to "locked",
            "vault_locked" to "locked",
            "drive_not_connected" to "notConnected",
            "drive_unavailable" to "unavailable",
            "drive_rate_limited" to "rateLimited",
            "drive_upload_failed" to "upload",
            "archive_failed" to "upload",
            "drive_folder_failed" to "folder",
            "drive_list_failed" to "list",
            "drive_delete_failed" to "delete",
            "drive_malformed_response" to "malformed",
        )
        for ((code, key) in expected) {
            assertEquals("settings.backupDrive.error.$key", driveErrorKey(code))
        }
        assertEquals("settings.backupDrive.error.reconnect", driveErrorKey("  RECONNECT_REQUIRED  "))
        assertEquals("settings.backupDrive.error.generic", driveErrorKey("something_else"))
        assertEquals("settings.backupDrive.error.generic", driveErrorKey(null))
        assertEquals("settings.backupDrive.error.locked", driveErrorKeyFor(423, "locked"))
        assertEquals("settings.backupDrive.error.session", driveErrorKeyFor(401, "unauthorized"))
        assertEquals("settings.backupDrive.error.notConfigured", driveErrorKeyFor(503, "drive_not_configured"))
        assertEquals("settings.backupDrive.error.generic", driveErrorKeyFor(null, null))
        assertTrue(isReconnectCode("reconnect_required"))
        assertTrue(isReconnectCode("google_reconnect_required"))
        assertTrue(isReconnectCode("invalid_grant"))
        assertTrue(isReconnectCode("drive_auth_failed"))
        assertFalse(isReconnectCode("drive_upload_failed"))
        assertFalse(isReconnectCode(null))
        assertTrue(isPlainModeError(403, "plain_mode_unsupported"))
        assertFalse(isPlainModeError(null, "plain_mode_unsupported"))
        assertTrue(isDriveLockedError(423, "locked"))
        assertTrue(isDriveLockedError(423, "vault_locked"))
        assertTrue(isDriveNotConnectedError(409, "drive_not_connected"))
        assertTrue(isAbortError(0, "aborted"))
        assertFalse(isAbortError(null, "aborted"))
    }

    @Test
    fun safeGoogleAuthUrlOnly() {
        assertTrue(isSafeDriveAuthUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=x"))
        assertTrue(isSafeDriveAuthUrl("https://oauth2.google.com/auth"))
        assertFalse(isSafeDriveAuthUrl("http://accounts.google.com/o/oauth2/v2/auth"))
        assertFalse(isSafeDriveAuthUrl("https://evil.example/auth"))
        assertFalse(isSafeDriveAuthUrl("https://evilgoogle.com/auth"))
        assertFalse(isSafeDriveAuthUrl("https://user@accounts.google.com/auth"))
        assertFalse(isSafeDriveAuthUrl("https://user:pass@accounts.google.com/auth"))
    }

    @Test
    fun timesSizesRetentionAndStatusNormalization() {
        assertEquals("now", formatDriveBackupTime("2026-12-24T11:59:50.000Z", nowMs))
        assertEquals("5 minutes ago", formatDriveBackupTime("2026-12-24T11:55:00.000Z", nowMs))
        assertEquals("3 hours ago", formatDriveBackupTime("2026-12-24T09:00:00.000Z", nowMs))
        assertEquals("2 days ago", formatDriveBackupTime("2026-12-22T12:00:00.000Z", nowMs))
        assertTrue(formatDriveBackupTime("2026-12-01T12:00:00.000Z", nowMs)!!.contains("2026"))
        assertNull(formatDriveBackupTime(null, nowMs))
        assertNull(formatDriveBackupTime("garbage", nowMs))

        assertEquals("0 B", formatDriveBackupSize(0L))
        assertEquals("1.5 KB", formatDriveBackupSize(1536L))
        assertEquals("10 MB", formatDriveBackupSize(10L * 1024 * 1024))
        assertNull(formatDriveBackupSize((null as Long?)))
        assertNull(formatDriveBackupSize(-1L))
        assertNull(formatDriveBackupSize(Double.NaN))

        assertEquals(10, parseRetentionKeep("10"))
        assertEquals(1, parseRetentionKeep(" 1 "))
        assertEquals(100, parseRetentionKeep("100"))
        assertEquals(7, parseRetentionKeep(7))
        assertNull(parseRetentionKeep("0"))
        assertNull(parseRetentionKeep("101"))
        assertNull(parseRetentionKeep("1.5"))
        assertNull(parseRetentionKeep("-3"))
        assertNull(parseRetentionKeep("abc"))
        assertNull(parseRetentionKeep(""))
        assertNull(parseRetentionKeep(0))
        assertNull(parseRetentionKeep(101))
        assertEquals(11, stepRetentionKeep(10.0, 1.0))
        assertEquals(9, stepRetentionKeep(10.0, -1.0))
        assertEquals(1, stepRetentionKeep(1.0, -1.0))
        assertEquals(100, stepRetentionKeep(100.0, 1.0))
        assertEquals(11, stepRetentionKeep(Double.NaN, 1.0))
        assertEquals(10, stepRetentionKeep(10.0, 0.0))

        val full = normalizeDriveBackupStatus(statusFixture)
        assertNotNull(full)
        assertEquals(true, full!!.configured)
        assertEquals("user@example.com", full.googleEmail)
        assertEquals(1536L, full.lastBackupSize)
        assertEquals(10, full.retentionKeep)
        val defaults = normalizeDriveBackupStatus(emptyMap())
        assertEquals(false, defaults!!.configured)
        assertEquals(false, defaults.connected)
        assertNull(defaults.googleEmail)
        assertEquals(0, defaults.backupCount)
        assertNull(defaults.lastBackupSize)
        assertEquals(true, defaults.autoEnabled)
        assertEquals(false, defaults.includeMedia)
        assertEquals(DRIVE_RETENTION_DEFAULT, defaults.retentionKeep)
        assertEquals(false, defaults.dirty)
        val sanitized = normalizeDriveBackupStatus(
            mapOf(
                "configured" to true,
                "connected" to true,
                "backup_count" to -4,
                "last_backup_size" to -1,
                "retention_keep" to "20",
                "auto_enabled" to false,
                "include_media" to true,
                "dirty" to true,
                "last_error_code" to "  drive_upload_failed  ",
            ),
        )!!
        assertEquals(0, sanitized.backupCount)
        assertNull(sanitized.lastBackupSize)
        assertEquals(20, sanitized.retentionKeep)
        assertEquals(false, sanitized.autoEnabled)
        assertEquals(true, sanitized.includeMedia)
        assertEquals(true, sanitized.dirty)
        assertEquals("drive_upload_failed", sanitized.lastErrorCode)
        val badRetention = normalizeDriveBackupStatus(mapOf("retention_keep" to 500, "last_backup_size" to 0))!!
        assertEquals(DRIVE_RETENTION_DEFAULT, badRetention.retentionKeep)
        assertEquals(0L, badRetention.lastBackupSize)
        assertNull(normalizeDriveBackupStatus(null))

        val list = normalizeDriveBackupList(
            mapOf(
                "backups" to listOf(
                    mapOf(
                        "id" to "file-1",
                        "name" to "ppipac-vault-1.ppbak",
                        "size" to 1536,
                        "sha256" to "abc",
                        "created_at" to "2026-12-24T11:55:00.000Z",
                    ),
                    mapOf("id" to "", "name" to "broken", "size" to 1),
                    mapOf("id" to "file-2", "name" to "ppipac-vault-2.ppbak", "size" to -5),
                    "nope",
                ),
            ),
        )!!
        assertEquals(2, list.backups.size)
        assertEquals("file-1", list.backups[0].id)
        assertEquals("abc", list.backups[0].sha256)
        assertEquals(0L, list.backups[1].size)
        assertNull(list.backups[1].sha256)
        assertEquals("", list.backups[1].createdAt)
        assertNull(normalizeDriveBackupList(emptyMap()))
        assertNull(normalizeDriveBackupList(mapOf("backups" to "nope")))
        assertNull(normalizeDriveBackupList(null))

        val previous = full
        assertFalse(backupFinished(previous, previous.copy()))
        assertTrue(backupFinished(previous, previous.copy(lastBackupAt = "2026-12-24T12:00:00.000Z")))
        assertFalse(backupFinished(previous, previous.copy(lastBackupAt = null)))
    }

    @Test
    fun callbackPendingStoreAndSettingsPath() {
        assertTrue(isSettingsCallbackPath("/settings"))
        assertTrue(isSettingsCallbackPath("/(app)/settings/backup"))
        assertTrue(isSettingsCallbackPath("/settings?drive=connected"))
        assertFalse(isSettingsCallbackPath("/settingsx"))
        assertTrue(shouldRememberDriveCallback("locked", "/settings", DriveCallbackOutcome("connected")))
        assertFalse(shouldRememberDriveCallback("unlocked", "/settings", DriveCallbackOutcome("connected")))
        assertFalse(shouldRememberDriveCallback("locked", "/chat", DriveCallbackOutcome("connected")))
        assertFalse(shouldRememberDriveCallback("locked", "/settings", null))
        assertEquals("drive=connected", serializeDriveCallback(DriveCallbackOutcome("connected")))
        assertEquals(
            "drive=error&reason=oauth_denied",
            serializeDriveCallback(DriveCallbackOutcome("error", "oauth_denied")),
        )
        assertEquals(DriveCallbackOutcome("connected"), parsePendingDriveCallback("drive=connected"))
        assertNull(parsePendingDriveCallback(null))

        val map = HashMap<String, String>()
        val store = object : DrivePendingStore {
            override suspend fun get(key: String): String? = map[key]
            override suspend fun set(key: String, value: String) { map[key] = value }
            override suspend fun remove(key: String) { map.remove(key) }
        }
        runBlocking {
            rememberPendingDriveCallback(store, DriveCallbackOutcome("error", "oauth_denied"))
            assertEquals(DriveCallbackOutcome("error", "oauth_denied"), takePendingDriveCallback(store))
            assertNull(takePendingDriveCallback(store))
            map["ppipac.drive.callback.pending"] = "foo=bar"
            assertNull(takePendingDriveCallback(store))
            assertFalse(map.containsKey("ppipac.drive.callback.pending"))
        }
    }
}
