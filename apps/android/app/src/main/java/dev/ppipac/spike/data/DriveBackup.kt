package dev.ppipac.spike.data

import java.net.URI
import java.time.Duration
import java.time.Instant
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * Google Drive encrypted backup pure rules, from
 * `apps/mobile/lib/drive-backup.ts` and `drive-callback-pending.ts`.
 *
 * The settings screen/API wiring is not ported yet (row 73); this carries the
 * callback parsing, status/list normalization, retention range, error copy
 * mapping, auth-URL guard and formatted time/size helpers.
 */

const val DRIVE_RETENTION_MIN = 1
const val DRIVE_RETENTION_MAX = 100
const val DRIVE_RETENTION_DEFAULT = 10

val DRIVE_CALLBACK_REASONS: List<String> = listOf(
    "oauth_denied",
    "missing_code",
    "oauth_failed",
    "no_refresh_token",
)

data class DriveCallbackOutcome(
    val result: String,
    val reason: String? = null,
)

data class DriveCallbackToast(val key: String, val tone: String)

private fun normalizeCallbackReason(raw: Any?): String {
    val value = if (raw is String) raw.trim() else ""
    return if (value in DRIVE_CALLBACK_REASONS) value else "unknown"
}

private fun firstParam(value: Any?): Any? = if (value is List<*>) value.firstOrNull() else value

fun parseDriveCallbackParams(
    drive: Any?,
    reason: Any? = null,
): DriveCallbackOutcome? {
    val first = firstParam(drive)
    if (first == "connected") return DriveCallbackOutcome("connected", null)
    if (first == "error") {
        return DriveCallbackOutcome("error", normalizeCallbackReason(firstParam(reason)))
    }
    return null
}

fun parseDriveCallbackQuery(search: String): DriveCallbackOutcome? {
    val raw = search.trim()
    if (raw.isEmpty()) return null
    val query = raw.removePrefix("?")
    var drive: String? = null
    var reason: String? = null
    for (part in query.split("&")) {
        if (part.isEmpty()) continue
        val eq = part.indexOf('=')
        val key = if (eq < 0) part else part.substring(0, eq)
        val value = if (eq < 0) "" else part.substring(eq + 1)
        val decodedKey = decodeQuery(key)
        val decodedValue = decodeQuery(value)
        if (decodedKey == "drive") drive = decodedValue
        if (decodedKey == "reason") reason = decodedValue
    }
    return parseDriveCallbackParams(drive, reason)
}

private fun decodeQuery(value: String): String =
    try {
        java.net.URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
    } catch (_: Exception) {
        value
    }

fun driveCallbackToast(outcome: DriveCallbackOutcome): DriveCallbackToast {
    if (outcome.result == "connected") {
        return DriveCallbackToast("settings.backupDrive.callback.connected", "success")
    }
    return when (outcome.reason) {
        "oauth_denied" -> DriveCallbackToast("settings.backupDrive.callback.oauth_denied", "error")
        "missing_code" -> DriveCallbackToast("settings.backupDrive.callback.missing_code", "error")
        "oauth_failed" -> DriveCallbackToast("settings.backupDrive.callback.oauth_failed", "error")
        "no_refresh_token" -> DriveCallbackToast("settings.backupDrive.callback.no_refresh_token", "error")
        else -> DriveCallbackToast("settings.backupDrive.callback.error", "error")
    }
}

private val DRIVE_ERROR_KEYS = mapOf(
    "drive_not_configured" to "settings.backupDrive.error.notConfigured",
    "plain_mode_unsupported" to "settings.backupDrive.error.plainMode",
    "reconnect_required" to "settings.backupDrive.error.reconnect",
    "google_reconnect_required" to "settings.backupDrive.error.reconnect",
    "invalid_grant" to "settings.backupDrive.error.reconnect",
    "drive_auth_failed" to "settings.backupDrive.error.reconnect",
    "locked" to "settings.backupDrive.error.locked",
    "vault_locked" to "settings.backupDrive.error.locked",
    "drive_not_connected" to "settings.backupDrive.error.notConnected",
    "drive_unavailable" to "settings.backupDrive.error.unavailable",
    "drive_rate_limited" to "settings.backupDrive.error.rateLimited",
    "drive_upload_failed" to "settings.backupDrive.error.upload",
    "archive_failed" to "settings.backupDrive.error.upload",
    "drive_folder_failed" to "settings.backupDrive.error.folder",
    "drive_list_failed" to "settings.backupDrive.error.list",
    "drive_delete_failed" to "settings.backupDrive.error.delete",
    "drive_malformed_response" to "settings.backupDrive.error.malformed",
)

fun driveErrorKey(code: String?): String {
    val normalized = code?.trim()?.lowercase().orEmpty()
    return DRIVE_ERROR_KEYS[normalized] ?: "settings.backupDrive.error.generic"
}

fun driveErrorKeyFor(status: Int?, code: String?): String {
    if (status == 401 || code == "unauthorized") return "settings.backupDrive.error.session"
    return driveErrorKey(code)
}

fun isPlainModeError(status: Int?, code: String?): Boolean =
    status != null && code == "plain_mode_unsupported"

fun isDriveLockedError(status: Int?, code: String?): Boolean =
    status != null && (status == 423 || code == "locked" || code == "vault_locked")

fun isDriveNotConnectedError(status: Int?, code: String?): Boolean =
    status != null && code == "drive_not_connected"

fun isAbortError(status: Int?, code: String?): Boolean =
    status != null && code == "aborted"

private val RECONNECT_CODES = setOf(
    "reconnect_required",
    "google_reconnect_required",
    "invalid_grant",
    "drive_auth_failed",
)

fun isReconnectCode(code: String?): Boolean =
    code != null && code.trim().lowercase() in RECONNECT_CODES

/** Only follow Google's HTTPS OAuth page from the server-supplied auth_url. */
fun isSafeDriveAuthUrl(raw: String): Boolean {
    return try {
        val uri = URI(raw)
        val scheme = uri.scheme?.lowercase()
        if (scheme != "https") return false
        if (uri.rawUserInfo != null) return false
        val host = uri.host?.lowercase() ?: return false
        host == "accounts.google.com" || host.endsWith(".google.com")
    } catch (_: Exception) {
        false
    }
}

fun formatDriveBackupTime(
    value: String?,
    nowMs: Long = System.currentTimeMillis(),
    locale: String = "en",
): String? {
    if (value.isNullOrEmpty()) return null
    val instant = parseInstant(value) ?: return null
    val diffMs = instant.toEpochMilli() - nowMs
    val abs = abs(diffMs)
    val sevenDays = 7L * 24 * 60 * 60 * 1000
    if (abs < sevenDays) {
        if (abs < 45_000) return "now"
        val sign = if (diffMs < 0) -1 else 1
        val suffix = if (sign < 0) "ago" else "from now"
        if (abs < 45 * 60_000) {
            val minutes = maxOf(1L, (abs / 60_000.0).roundToLong())
            return "$minutes minute${if (minutes == 1L) "" else "s"} $suffix"
        }
        if (abs < 22 * 60 * 60_000) {
            val hours = maxOf(1L, (abs / 3_600_000.0).roundToLong())
            return "$hours hour${if (hours == 1L) "" else "s"} $suffix"
        }
        val days = maxOf(1L, (abs / 86_400_000.0).roundToLong())
        return "$days day${if (days == 1L) "" else "s"} $suffix"
    }
    return formatFullTimestamp(value)
}

fun formatDriveBackupSize(bytes: Double?): String? {
    if (bytes == null || !bytes.isFinite() || bytes < 0) return null
    val text = formatBytes(bytes.roundToLong())
    return text.ifEmpty { null }
}

fun formatDriveBackupSize(bytes: Long?): String? =
    formatDriveBackupSize(bytes?.toDouble())

fun parseRetentionKeep(raw: String): Int? {
    val trimmed = raw.trim()
    if (!Regex("^\\d+$").matches(trimmed)) return null
    val value = trimmed.toLongOrNull() ?: return null
    if (value < DRIVE_RETENTION_MIN || value > DRIVE_RETENTION_MAX) return null
    return value.toInt()
}

fun parseRetentionKeep(raw: Int): Int? =
    if (raw in DRIVE_RETENTION_MIN..DRIVE_RETENTION_MAX) raw else null

fun parseRetentionKeep(raw: Double): Int? =
    if (raw.isFinite() && raw == Math.floor(raw) && raw >= DRIVE_RETENTION_MIN && raw <= DRIVE_RETENTION_MAX) {
        raw.toInt()
    } else {
        null
    }

fun stepRetentionKeep(current: Double, delta: Double): Int {
    val base = if (current.isFinite()) current.roundToInt() else DRIVE_RETENTION_DEFAULT
    val step = if (delta.isFinite()) delta.roundToInt() else 0
    return minOf(DRIVE_RETENTION_MAX, maxOf(DRIVE_RETENTION_MIN, base + step))
}

data class DriveBackupStatus(
    val configured: Boolean,
    val connected: Boolean,
    val googleEmail: String?,
    val folderId: String?,
    val lastBackupAt: String?,
    val lastAttemptAt: String?,
    val lastErrorCode: String?,
    val backupCount: Int,
    val lastBackupSize: Long?,
    val autoEnabled: Boolean,
    val includeMedia: Boolean,
    val retentionKeep: Int,
    val dirty: Boolean,
)

data class DriveBackupFile(
    val id: String,
    val name: String,
    val size: Long,
    val sha256: String?,
    val createdAt: String,
)

data class DriveBackupList(val backups: List<DriveBackupFile>)

private fun nullableString(value: Any?): String? {
    if (value !is String) return null
    val trimmed = value.trim()
    return trimmed.ifEmpty { null }
}

private fun nonNegativeInteger(value: Any?, fallback: Int): Int {
    val number = (value as? Number)?.toDouble() ?: return fallback
    if (!number.isFinite() || number < 0) return fallback
    return Math.floor(number).toInt()
}

fun normalizeDriveBackupStatus(raw: Map<String, Any?>?): DriveBackupStatus? {
    if (raw == null) return null
    val size = (raw["last_backup_size"] as? Number)?.toDouble()
        ?.takeIf { it.isFinite() && it >= 0 }
        ?.roundToLong()
    val retention = when (val value = raw["retention_keep"]) {
        is String -> parseRetentionKeep(value)
        is Number -> parseRetentionKeep(value.toDouble())
        else -> null
    } ?: DRIVE_RETENTION_DEFAULT
    return DriveBackupStatus(
        configured = raw["configured"] as? Boolean ?: false,
        connected = raw["connected"] as? Boolean ?: false,
        googleEmail = nullableString(raw["google_email"]),
        folderId = nullableString(raw["folder_id"]),
        lastBackupAt = nullableString(raw["last_backup_at"]),
        lastAttemptAt = nullableString(raw["last_attempt_at"]),
        lastErrorCode = nullableString(raw["last_error_code"]),
        backupCount = nonNegativeInteger(raw["backup_count"], 0),
        lastBackupSize = size,
        autoEnabled = raw["auto_enabled"] as? Boolean ?: true,
        includeMedia = raw["include_media"] as? Boolean ?: false,
        retentionKeep = retention,
        dirty = raw["dirty"] as? Boolean ?: false,
    )
}

fun normalizeDriveBackupList(raw: Map<String, Any?>?): DriveBackupList? {
    if (raw == null) return null
    val entries = raw["backups"] as? List<*> ?: return null
    val backups = ArrayList<DriveBackupFile>()
    for (entry in entries) {
        val record = entry as? Map<*, *> ?: continue
        val id = nullableString(record["id"]) ?: continue
        val name = nullableString(record["name"]) ?: continue
        backups.add(
            DriveBackupFile(
                id = id,
                name = name,
                size = nonNegativeInteger(record["size"], 0).toLong(),
                sha256 = nullableString(record["sha256"]),
                createdAt = nullableString(record["created_at"]) ?: "",
            ),
        )
    }
    return DriveBackupList(backups)
}

/** A manual backup finished when the server reports a newer `last_backup_at`. */
fun backupFinished(previous: DriveBackupStatus?, next: DriveBackupStatus): Boolean =
    !next.lastBackupAt.isNullOrEmpty() && next.lastBackupAt != previous?.lastBackupAt

/* ---------------------------------------------------- callback pending store */

const val DRIVE_PENDING_CALLBACK_KEY = "ppipac.drive.callback.pending"
private const val DRIVE_GROUP_SEGMENT = "^\\([^)]+\\)$"

fun serializeDriveCallback(outcome: DriveCallbackOutcome): String =
    buildString {
        append("drive=").append(java.net.URLEncoder.encode(outcome.result, "UTF-8"))
        if (outcome.result == "error" && outcome.reason != null) {
            append("&reason=").append(java.net.URLEncoder.encode(outcome.reason, "UTF-8"))
        }
    }

fun parsePendingDriveCallback(raw: String?): DriveCallbackOutcome? {
    if (raw.isNullOrEmpty()) return null
    return parseDriveCallbackQuery(raw)
}

fun isSettingsCallbackPath(pathname: String): Boolean {
    val clean = pathname.split("?").first().split("#").first()
    val parts = clean.split("/").filter { it.isNotEmpty() && !Regex(DRIVE_GROUP_SEGMENT).matches(it) }
    val key = "/" + parts.joinToString("/")
    return key == "/settings" || key.startsWith("/settings/")
}

fun shouldRememberDriveCallback(
    status: String,
    pathname: String,
    outcome: DriveCallbackOutcome?,
): Boolean = status == "locked" && outcome != null && isSettingsCallbackPath(pathname)

/** Storage seam for the pending callback (kv/file in the app, map in tests). */
interface DrivePendingStore {
    suspend fun get(key: String): String?
    suspend fun set(key: String, value: String)
    suspend fun remove(key: String)
}

suspend fun rememberPendingDriveCallback(store: DrivePendingStore, outcome: DriveCallbackOutcome) {
    try {
        store.set(DRIVE_PENDING_CALLBACK_KEY, serializeDriveCallback(outcome))
    } catch (_: Exception) {
        // Storage gone: the callback cannot be restored across unlock.
    }
}

suspend fun takePendingDriveCallback(store: DrivePendingStore): DriveCallbackOutcome? {
    return try {
        val raw = store.get(DRIVE_PENDING_CALLBACK_KEY) ?: return null
        store.remove(DRIVE_PENDING_CALLBACK_KEY)
        parsePendingDriveCallback(raw)
    } catch (_: Exception) {
        null
    }
}
