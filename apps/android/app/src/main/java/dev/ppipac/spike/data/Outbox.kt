package dev.ppipac.spike.data

import java.net.URLDecoder
import java.time.Instant
import java.util.Locale

/**
 * WhatsApp-like offline outbox: pure state machine, ported from
 * `apps/mobile/lib/outbox.ts` (and the message-duplicate rules of
 * `lib/send-dedupe.ts`).
 *
 * Deliberately free of storage/network/UI so every rule stays testable:
 * classification, backoff, local-media markers, ordering, quota, transitions
 * and send-body assembly.
 */

enum class OutboxStatus(val wire: String) {
    Queued("queued"),
    Uploading("uploading"),
    Sending("sending"),
    Sent("sent"),
    Failed("failed"),
    PausedLocked("paused_locked");

    companion object {
        fun fromWire(value: String): OutboxStatus? = entries.firstOrNull { it.wire == value }
    }
}

enum class OutboxFailureClass { Retryable, Paused, Permanent }
enum class OutboxEnqueueDuplicate { ClientId, Message }
enum class OutboxQuotaReason { Entries, Bytes }

/** The message body stored on an outbox entry; media ids are stripped. */
data class OutboxMessageBody(
    val clientId: String? = null,
    val text: String? = null,
    val mediaIds: List<String>? = null,
    val replyTo: String? = null,
    val viewOnce: Boolean? = null,
    val mentions: List<String>? = null,
    val mentionAll: Boolean? = null,
)

data class OutboxMedia(
    val fileName: String,
    val mime: String,
    /** Persisted copy in the document directory (`outbox/<entryId>/<file>`). */
    val localUri: String,
    val kind: String,
    val viewOnce: Boolean = false,
    val voiceNote: Boolean = false,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    /** Server media id once uploaded; retries never upload the same file twice. */
    val uploadedMediaId: String? = null,
    /** Full server media ref once uploaded (fills the optimistic bubble later). */
    val mediaRef: MediaRef? = null,
    /** Byte count of the local copy, for quota accounting. */
    val sizeBytes: Long? = null,
    /** Whether the upload target requires JPEG bytes (prepare at enqueue). */
    val convertImagesToJpeg: Boolean = false,
)

data class OutboxMediaInput(
    /** Local file to copy into the outbox before the draft is cleared. */
    val asset: UploadAsset? = null,
    /** Already-uploaded server media id (e.g. attach existing photo). */
    val uploadedMediaId: String? = null,
    val mediaRef: MediaRef? = null,
    val kind: String,
    val fileName: String? = null,
    val mime: String? = null,
    val viewOnce: Boolean? = null,
    val voiceNote: Boolean? = null,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    val sizeBytes: Long? = null,
    val convertImagesToJpeg: Boolean = false,
)

data class OutboxEntry(
    val id: String,
    /** Idempotency key, generated once and reused for every retry. */
    val clientId: String,
    val userId: String,
    val chatId: String,
    val body: OutboxMessageBody,
    val media: List<OutboxMedia> = emptyList(),
    val createdAt: Long = 0L,
    val attempts: Int = 0,
    val status: OutboxStatus = OutboxStatus.Queued,
    val lastError: String? = null,
    val nextAttemptAt: Long? = null,
    val optimisticId: String? = null,
)

data class OutboxEntryInput(
    val id: String? = null,
    val clientId: String? = null,
    val userId: String,
    val chatId: String,
    val body: OutboxMessageBody,
    val media: List<OutboxMedia> = emptyList(),
    val createdAt: Long? = null,
    val optimisticId: String? = null,
)

class EnqueueOptions(
    val now: Long = System.currentTimeMillis(),
    val messages: List<Message>? = null,
    val idFactory: (() -> String)? = null,
)

data class OutboxEnqueueResult(
    val entries: List<OutboxEntry>,
    val entry: OutboxEntry?,
    val duplicate: OutboxEnqueueDuplicate?,
    val duplicateMessage: Message? = null,
    val reason: OutboxQuotaReason? = null,
)

data class ServerSendError(
    val code: String,
    val message: String,
)

/* ------------------------------------------------------------------ limits */

/** Backoff after `attempts` consecutive retryable failures (1-based). */
val OUTBOX_BACKOFF_MS: List<Long> = listOf(2_000L, 5_000L, 15_000L, 60_000L)
const val OUTBOX_MAX_ENTRIES = 200
const val OUTBOX_MAX_BYTES = 512L * 1024L * 1024L

fun retryDelayMs(attempts: Double): Long {
    val count = if (attempts.isFinite()) kotlin.math.floor(attempts).toLong() else 1L
    if (count <= 0L) return OUTBOX_BACKOFF_MS[0]
    val index = kotlin.math.min(count - 1L, (OUTBOX_BACKOFF_MS.size - 1).toLong()).toInt()
    return OUTBOX_BACKOFF_MS[index]
}

fun retryDelayMs(attempts: Int): Long = retryDelayMs(attempts.toDouble())

fun nextAttemptAt(now: Long, attempts: Int): Long = now + retryDelayMs(attempts)

/* ------------------------------------------------------------ classification */

private val RETRYABLE_CODES = setOf(
    "network_error",
    "timeout",
    "bridge_unavailable",
    "bridge_error",
    "bridge_down",
    "bridge_timeout",
    "not_connected",
    "unconfirmed",
    "connection_error",
    "econnreset",
    "econnaborted",
    "internal_error",
    "internal",
    "server_error",
    "overloaded",
    "temporarily_unavailable",
    "retry_later",
    "rate_limited",
    "too_many_requests",
    "service_unavailable",
    "bad_gateway",
    "gateway_timeout",
)

private val PAUSED_CODES = setOf(
    "unauthorized",
    "locked",
    "session_locked",
    "token_expired",
    "vault_locked",
)

private val PERMANENT_CODES = setOf(
    "bridge_config",
    "unsupported_capability",
    "unsupported",
    "bad_request",
    "invalid_request",
    "validation_error",
    "file_too_large",
    "media_too_large",
    "payload_too_large",
    "media_type_unsupported",
    "forbidden",
    "not_found",
    "account_not_found",
    "conflict",
    "gone",
    "poll_closed",
    "already_voted",
    "media_upload_failed",
    "upload_failed",
    "media_fetch_failed",
    "media_storage_failed",
    "media_missing",
)

private fun errorStatus(error: Any?): Int? = when (error) {
    is ApiException -> error.status
    is Map<*, *> -> (error["status"] as? Number)?.toInt()
    else -> null
}

private fun errorCode(error: Any?): String = when (error) {
    is ApiException -> error.code.trim().lowercase(Locale.US)
    is Map<*, *> -> (error["code"] as? String)?.trim()?.lowercase(Locale.US) ?: ""
    else -> ""
}

private fun errorMessage(error: Any?): String? = when (error) {
    is ApiException -> error.message
    is Map<*, *> -> error["message"] as? String
    is Throwable -> error.message
    is String -> error
    else -> null
}

/**
 * What a failed upload/send means for the queued entry:
 * `retryable` keeps it queued with backoff, `paused` holds it until unlock, and
 * `permanent` marks the bubble failed for a manual Try again.
 */
fun classifyOutboxFailure(error: Any?): OutboxFailureClass {
    val status = errorStatus(error)
    val code = errorCode(error)
    if (code in PAUSED_CODES) return OutboxFailureClass.Paused
    if (status == 401 || status == 423) return OutboxFailureClass.Paused
    // Permanent domain codes win over a 5xx status fallback (e.g. 502
    // bridge_config is a configuration problem, not a transient outage).
    if (code.isNotEmpty() && code in PERMANENT_CODES) return OutboxFailureClass.Permanent
    if (code.isNotEmpty() && code in RETRYABLE_CODES) return OutboxFailureClass.Retryable
    val httpMatch = Regex("^http_(\\d{3})$").matchEntire(code)
    if (httpMatch != null) {
        val httpStatus = httpMatch.groupValues[1].toInt()
        if (httpStatus == 401 || httpStatus == 423) return OutboxFailureClass.Paused
        if (httpStatus >= 500 || httpStatus == 408 || httpStatus == 425 || httpStatus == 429) {
            return OutboxFailureClass.Retryable
        }
        if (httpStatus >= 400) return OutboxFailureClass.Permanent
    }
    if (status == 0) {
        return if (code == "network_error" || code == "timeout") {
            OutboxFailureClass.Retryable
        } else {
            OutboxFailureClass.Permanent
        }
    }
    if (status == null) return OutboxFailureClass.Permanent
    if (status >= 500) return OutboxFailureClass.Retryable
    if (status == 408 || status == 425 || status == 429) return OutboxFailureClass.Retryable
    if (status >= 400 && status < 500) return OutboxFailureClass.Permanent
    return OutboxFailureClass.Permanent
}

fun isOutboxRetryableFailure(error: Any?): Boolean =
    classifyOutboxFailure(error) == OutboxFailureClass.Retryable

fun isOutboxPausedFailure(error: Any?): Boolean =
    classifyOutboxFailure(error) == OutboxFailureClass.Paused

/** Short, stable code for the optimistic row's `send_error` metadata. */
fun outboxErrorCode(error: Any?): String {
    val code = errorCode(error)
    if (code.isNotEmpty()) return code
    val status = errorStatus(error)
    if (status != null && status >= 100) return "http_$status"
    return "outbox_failed"
}

fun outboxErrorText(error: Any?): String {
    val message = errorMessage(error)?.trim()
    if (!message.isNullOrEmpty()) return message
    val code = when (error) {
        is ApiException -> error.code
        is Map<*, *> -> error["code"] as? String
        else -> null
    }?.trim()
    if (!code.isNullOrEmpty()) return code
    return "Send failed"
}

/** `send_error` metadata shape `lib/send-error.ts` already understands. */
fun outboxSendErrorMetadata(error: Any?, now: Long): Map<String, Any?> =
    mapOf(
        "send_error" to mapOf(
            "code" to outboxErrorCode(error),
            "message" to outboxErrorText(error),
            "at" to Instant.ofEpochMilli(now).toString(),
        ),
    )

/* --------------------------------------------------- local media markers */

const val OUTBOX_LOCAL_MEDIA_PREFIX = "local-media:"

/** Metadata kept on the optimistic bubble until its local file is queued. */
data class OutboxLocalMediaMarker(
    val uri: String,
    val name: String,
    val mime: String,
    val kind: String,
    val voiceNote: Boolean = false,
    val viewOnce: Boolean = false,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    val size: Long? = null,
)

private fun mimeForUri(uri: String): Pair<String, String> {
    val lower = uri.lowercase(Locale.US).split('?', '#').firstOrNull().orEmpty()
    val ext = if (lower.contains('.')) lower.substringAfterLast('.') else ""
    return when (ext) {
        "png" -> "image/png" to "image"
        "gif" -> "image/gif" to "image"
        "webp" -> "image/webp" to "image"
        "heic", "heif" -> "image/heic" to "image"
        "jpg", "jpeg" -> "image/jpeg" to "image"
        "mp4", "m4v" -> "video/mp4" to "video"
        "mov" -> "video/quicktime" to "video"
        "m4a" -> "audio/mp4" to "audio"
        "mp3" -> "audio/mpeg" to "audio"
        "wav" -> "audio/wav" to "audio"
        "ogg" -> "audio/ogg" to "audio"
        "pdf" -> "application/pdf" to "document"
        else -> "application/octet-stream" to "document"
    }
}

private fun fileNameFromUri(uri: String, fallback: String): String {
    val clean = uri.split('?', '#').firstOrNull().orEmpty()
    val base = clean.substringAfterLast('/')
    if (base.isEmpty() || base.contains(':')) return fallback
    val decoded = try {
        // URLDecoder turns '+' into a space; decodeURIComponent does not.
        URLDecoder.decode(base.replace("+", "%2B"), Charsets.UTF_8.name())
    } catch (_: Exception) {
        return base.ifEmpty { fallback }
    }
    return decoded.ifEmpty { fallback }
}

private fun jsonString(value: String): String = buildString {
    append('"')
    for (ch in value) {
        when (ch) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\b' -> append("\\b")
            '\u000C' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (ch < ' ') {
                append("\\u")
                append(ch.code.toString(16).padStart(4, '0'))
            } else {
                append(ch)
            }
        }
    }
    append('"')
}

/** Encode the local asset details for a failed-bubble retry after a queue error. */
fun encodeOutboxLocalMediaMarker(media: OutboxLocalMediaMarker): String {
    val parts = ArrayList<String>()
    parts.add("\"uri\":${jsonString(media.uri)}")
    parts.add("\"name\":${jsonString(media.name)}")
    parts.add("\"mime\":${jsonString(media.mime)}")
    parts.add("\"kind\":${jsonString(media.kind)}")
    if (media.voiceNote) parts.add("\"voiceNote\":true")
    if (media.viewOnce) parts.add("\"viewOnce\":true")
    if (media.width != null) parts.add("\"width\":${media.width}")
    if (media.height != null) parts.add("\"height\":${media.height}")
    if (media.durationMs != null) parts.add("\"durationMs\":${media.durationMs}")
    if (media.size != null) parts.add("\"size\":${media.size}")
    return OUTBOX_LOCAL_MEDIA_PREFIX + "{" + parts.joinToString(",") + "}"
}

fun isOutboxLocalMediaMarker(value: String?): Boolean =
    value != null && value.startsWith(OUTBOX_LOCAL_MEDIA_PREFIX)

/** Parse the flat marker object; null when malformed. */
private fun parseMarkerJson(text: String): Map<String, Any?>? {
    var at = 0
    fun skipSpace() {
        while (at < text.length && text[at].isWhitespace()) at += 1
    }
    fun parseString(): String? {
        if (at >= text.length || text[at] != '"') return null
        at += 1
        val out = StringBuilder()
        while (at < text.length) {
            val ch = text[at++]
            if (ch == '"') return out.toString()
            if (ch != '\\') {
                out.append(ch)
                continue
            }
            if (at >= text.length) return null
            when (val esc = text[at++]) {
                '"', '\\', '/' -> out.append(esc)
                'b' -> out.append('\b')
                'f' -> out.append('\u000C')
                'n' -> out.append('\n')
                'r' -> out.append('\r')
                't' -> out.append('\t')
                'u' -> {
                    if (at + 4 > text.length) return null
                    val hex = text.substring(at, at + 4)
                    val code = hex.toIntOrNull(16) ?: return null
                    out.append(code.toChar())
                    at += 4
                }
                else -> return null
            }
        }
        return null
    }
    fun parseValue(): Any? {
        skipSpace()
        if (at >= text.length) return null
        return when (text[at]) {
            '"' -> parseString() ?: return null.also { at = -1 }
            't' -> if (text.startsWith("true", at)) { at += 4; true } else null.also { at = -1 }
            'f' -> if (text.startsWith("false", at)) { at += 5; false } else null.also { at = -1 }
            'n' -> if (text.startsWith("null", at)) { at += 4; null } else null.also { at = -1 }
            else -> {
                val start = at
                while (at < text.length && (text[at].isDigit() || text[at] in "+-.eE")) at += 1
                val raw = text.substring(start, at)
                raw.toDoubleOrNull() ?: return null.also { at = -1 }
            }
        }
    }
    skipSpace()
    if (at >= text.length || text[at] != '{') return null
    at += 1
    val out = LinkedHashMap<String, Any?>()
    skipSpace()
    if (at < text.length && text[at] == '}') {
        at += 1
        return if (at == text.length) out else null
    }
    while (at < text.length) {
        skipSpace()
        val key = parseString() ?: return null
        skipSpace()
        if (at >= text.length || text[at] != ':') return null
        at += 1
        val value = parseValue()
        if (at < 0) return null
        out[key] = value
        skipSpace()
        if (at >= text.length) return null
        when (text[at++]) {
            ',' -> continue
            '}' -> return if (at == text.length) out else null
            else -> return null
        }
    }
    return null
}

private fun numberInt(value: Any?): Int? = (value as? Number)?.toInt()
private fun numberLong(value: Any?): Long? = (value as? Number)?.toLong()

/** The optional fields `decodeOutboxLocalMediaMarker` accepts as fallback. */
data class OutboxLocalMediaMarkerFallback(
    val name: String? = null,
    val mime: String? = null,
    val kind: String? = null,
    val voiceNote: Boolean? = null,
    val viewOnce: Boolean? = null,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    val size: Long? = null,
)

/**
 * Decode a local-media marker, also accepting the legacy
 * `local-media:<uri>` form.
 */
fun decodeOutboxLocalMediaMarker(
    value: String?,
    fallback: OutboxLocalMediaMarkerFallback? = null,
): OutboxLocalMediaMarker? {
    if (!isOutboxLocalMediaMarker(value)) return null
    val rest = value!!.substring(OUTBOX_LOCAL_MEDIA_PREFIX.length)
    if (rest.startsWith("{")) {
        val parsed = parseMarkerJson(rest)
        val uri = parsed?.get("uri") as? String
        if (parsed != null && !uri.isNullOrEmpty()) {
            val inferred = mimeForUri(uri)
            val rawName = parsed["name"] as? String
            val rawMime = parsed["mime"] as? String
            val rawKind = parsed["kind"] as? String
            return OutboxLocalMediaMarker(
                uri = uri,
                name = if (!rawName.isNullOrEmpty()) rawName else fileNameFromUri(uri, "attachment"),
                mime = if (!rawMime.isNullOrEmpty()) rawMime else inferred.first,
                kind = if (rawKind in setOf("image", "video", "audio", "document", "sticker")) {
                    rawKind!!
                } else {
                    fallback?.kind ?: inferred.second
                },
                voiceNote = parsed["voiceNote"] == true,
                viewOnce = parsed["viewOnce"] == true,
                width = numberInt(parsed["width"]),
                height = numberInt(parsed["height"]),
                durationMs = numberLong(parsed["durationMs"]),
                size = numberLong(parsed["size"]),
            )
        }
    }
    val uri = rest.trim()
    if (uri.isEmpty()) return null
    val inferred = mimeForUri(uri)
    return OutboxLocalMediaMarker(
        uri = uri,
        name = fallback?.name ?: fileNameFromUri(
            uri,
            if (inferred.second == "image") "photo.jpg" else "attachment",
        ),
        mime = fallback?.mime ?: inferred.first,
        kind = fallback?.kind ?: inferred.second,
        voiceNote = fallback?.voiceNote == true,
        viewOnce = fallback?.viewOnce == true,
        width = fallback?.width,
        height = fallback?.height,
        durationMs = fallback?.durationMs,
        size = fallback?.size,
    )
}

/* ------------------------------------------------------ server send errors */

/** Read the server's `raw_metadata.send_error` from a 201 returned row. */
fun parseServerSendError(message: Message?): ServerSendError? {
    val raw = message?.rawMetadata ?: return null
    val rawError = raw["send_error"] as? Map<*, *> ?: return null
    val rawCode = rawError["code"] as? String
    val code = if (!rawCode.isNullOrBlank()) rawCode.trim().lowercase(Locale.US) else "send_failed"
    val rawText = rawError["message"] as? String
    val text = if (!rawText.isNullOrBlank()) rawText.trim() else code
    return ServerSendError(code, text)
}

/* ----------------------------------------------------------------- ordering */

/** Stable creation order: oldest first, insertion order breaks equal stamps. */
fun orderOutboxEntries(entries: List<OutboxEntry>): List<OutboxEntry> =
    entries.withIndex()
        .sortedWith(compareBy({ it.value.createdAt }, { it.index }))
        .map { it.value }

/**
 * Pick the next entry to send. Global order is creation order; each chat is
 * FIFO, so a backed-off/failed/paused head blocks newer entries of that chat
 * while other chats keep moving.
 */
fun selectNextOutboxEntry(
    entries: List<OutboxEntry>,
    now: Long = System.currentTimeMillis(),
    ignoreBackoff: Boolean = false,
): OutboxEntry? {
    val seenChats = HashSet<String>()
    for (entry in orderOutboxEntries(entries)) {
        if (entry.status == OutboxStatus.Sent) continue
        // Strict per-chat FIFO: the oldest non-sent entry of a chat is its
        // head, even when paused/failed/sending/retrying.
        if (!seenChats.add(entry.chatId)) continue
        if (entry.status != OutboxStatus.Queued) continue
        if (!ignoreBackoff && entry.nextAttemptAt != null && entry.nextAttemptAt > now) {
            continue
        }
        return entry
    }
    return null
}

/**
 * Epoch ms of the earliest queued retry, or null when nothing is waiting. Only
 * each chat's FIFO head matters.
 */
fun nextOutboxWakeAt(
    entries: List<OutboxEntry>,
    now: Long = System.currentTimeMillis(),
): Long? {
    val seenChats = HashSet<String>()
    var earliest: Long? = null
    for (entry in orderOutboxEntries(entries)) {
        if (entry.status == OutboxStatus.Sent) continue
        if (!seenChats.add(entry.chatId)) continue
        if (entry.status != OutboxStatus.Queued) continue
        val at = entry.nextAttemptAt
        if (at == null) return now
        if (earliest == null || at < earliest) earliest = at
    }
    return earliest
}

/* --------------------------------------------------------------- enqueue */

private fun cloneBody(body: OutboxMessageBody): OutboxMessageBody = body.copy(
    mediaIds = null,
    mentions = body.mentions?.toList(),
)

private fun cloneMedia(media: OutboxMedia): OutboxMedia = media.copy(
    mediaRef = media.mediaRef?.copy(),
)

fun activeOutboxEntries(entries: List<OutboxEntry>): List<OutboxEntry> =
    entries.filter { it.status != OutboxStatus.Sent }

fun outboxMediaBytes(media: List<OutboxMedia>): Long {
    var total = 0L
    for (item in media) {
        val size = item.sizeBytes
        if (size != null && size > 0L) total += size
    }
    return total
}

/** Whether adding one entry fits the active-entry and byte caps. */
fun checkOutboxQuota(
    entries: List<OutboxEntry>,
    additionalCount: Int,
    additionalBytes: Long,
): OutboxQuotaReason? {
    val active = activeOutboxEntries(entries)
    if (active.size + additionalCount > OUTBOX_MAX_ENTRIES) return OutboxQuotaReason.Entries
    var bytes = 0L
    for (entry in active) bytes += outboxMediaBytes(entry.media)
    if (bytes + additionalBytes > OUTBOX_MAX_BYTES) return OutboxQuotaReason.Bytes
    return null
}

data class OutboxSendSignature(
    val clientId: String?,
    val text: String?,
    val mediaIds: List<String>?,
)

fun outboxSignatureForDedupe(
    body: OutboxMessageBody,
    media: List<OutboxMedia>,
): OutboxSendSignature {
    val mediaIds = media.mapNotNull { item ->
        val id = item.uploadedMediaId
        if (!id.isNullOrEmpty()) id else item.mediaRef?.id?.takeIf { it.isNotEmpty() }
    }
    return OutboxSendSignature(
        clientId = body.clientId,
        text = body.text,
        mediaIds = mediaIds.ifEmpty { null } ?: body.mediaIds,
    )
}

/* ---------------------------------------------------- outgoing duplicate */

private data class MediaGroupInfo(val groupId: String, val role: String)

private fun mediaGroupInfo(message: Message): MediaGroupInfo? {
    val metadata = message.rawMetadata ?: return null
    val groupId = (metadata["media_group_id"] as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val role = (metadata["media_group_role"] as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    if (role != "media" && role != "caption") return null
    return MediaGroupInfo(groupId, role)
}

private fun clientIdOf(message: Message): String? {
    val value = message.clientId ?: return null
    val trimmed = value.trim()
    return trimmed.takeIf { it.isNotEmpty() }
}

private fun mediaIdOf(message: Message): String? {
    val value = message.pendingMediaId ?: message.media?.id ?: return null
    return value.takeIf { it.trim().isNotEmpty() }
}

data class DuplicateSendMatch(val message: Message, val reason: String)

/**
 * Detect a composer submit whose content is already represented by a failed
 * or in-flight outgoing row (`findDuplicateOutgoingSend` in send-dedupe.ts).
 */
fun findDuplicateOutgoingSend(
    messages: List<Message>,
    clientId: String?,
    text: String?,
    mediaIds: List<String>?,
): DuplicateSendMatch? {
    val wantedClient = clientId?.trim().orEmpty()
    if (wantedClient.isNotEmpty()) {
        for (message in messages) {
            if (message.direction != "outgoing") continue
            if (clientIdOf(message) == wantedClient) {
                return DuplicateSendMatch(message, "client_id")
            }
        }
    }
    val mediaId = mediaIds?.firstOrNull()?.takeIf { it.isNotEmpty() } ?: return null
    val caption = text.orEmpty().trim()
    for (message in messages) {
        if (message.direction != "outgoing") continue
        if (mediaIdOf(message) != mediaId) continue
        if (message.status != "failed" && message.status != "pending") continue
        if (message.text.orEmpty().trim() != caption) continue
        return DuplicateSendMatch(message, "media")
    }
    // Instagram's split media+caption send can leave the media row sent and
    // only the linked caption failed; restaging the same photo + caption must
    // focus that caption row instead of starting a third message.
    for (message in messages) {
        if (message.direction != "outgoing" || message.status != "failed") continue
        if (message.text.orEmpty().trim() != caption) continue
        val info = mediaGroupInfo(message) ?: continue
        if (info.role != "caption") continue
        val media = messages.firstOrNull { candidate ->
            val candidateInfo = mediaGroupInfo(candidate)
            candidateInfo?.role == "media" &&
                candidateInfo.groupId == info.groupId &&
                mediaIdOf(candidate) == mediaId
        }
        if (media != null) return DuplicateSendMatch(message, "media")
    }
    return null
}

/**
 * Add an entry to the outbox, deduping by `client_id` and (against the chat's
 * existing message rows) by already-represented media/content.
 */
fun enqueueOutboxEntry(
    entries: List<OutboxEntry>,
    input: OutboxEntryInput,
    options: EnqueueOptions = EnqueueOptions(),
): OutboxEnqueueResult {
    val now = options.now
    val clientId = input.clientId?.trim()?.takeIf { it.isNotEmpty() }
        ?: input.body.clientId?.trim()?.takeIf { it.isNotEmpty() }
        ?: MessageCache.createClientId()
    val existing = entries.firstOrNull { it.clientId.trim() == clientId }
    if (existing != null) {
        return OutboxEnqueueResult(entries, existing, OutboxEnqueueDuplicate.ClientId)
    }
    val media = input.media.map(::cloneMedia)
    val body = cloneBody(input.body.copy(clientId = clientId))
    if (options.messages != null && options.messages.isNotEmpty()) {
        val signature = outboxSignatureForDedupe(body, media)
        val match = findDuplicateOutgoingSend(
            options.messages,
            signature.clientId,
            signature.text,
            signature.mediaIds,
        )
        if (match != null) {
            return OutboxEnqueueResult(
                entries = entries,
                entry = null,
                duplicate = OutboxEnqueueDuplicate.Message,
                duplicateMessage = match.message,
            )
        }
    }
    val quota = checkOutboxQuota(entries, 1, outboxMediaBytes(media))
    if (quota != null) {
        return OutboxEnqueueResult(entries, null, null, reason = quota)
    }
    val id = input.id?.trim()?.takeIf { it.isNotEmpty() }
        ?: (options.idFactory?.invoke() ?: MessageCache.createClientId())
    val entry = OutboxEntry(
        id = id,
        clientId = clientId,
        userId = input.userId,
        chatId = input.chatId,
        body = body,
        media = media,
        createdAt = input.createdAt ?: now,
        attempts = 0,
        status = OutboxStatus.Queued,
        optimisticId = input.optimisticId?.takeIf { it.isNotEmpty() },
    )
    return OutboxEnqueueResult(entries + entry, entry, null)
}

/* ---------------------------------------------------------- transitions */

private fun patchEntry(
    entries: List<OutboxEntry>,
    id: String,
    patch: (OutboxEntry) -> OutboxEntry,
): List<OutboxEntry> {
    var changed = false
    val next = entries.map { entry ->
        if (entry.id != id) return@map entry
        val updated = patch(entry)
        if (updated != entry) changed = true
        updated
    }
    return if (changed) next else entries
}

fun markOutboxUploading(entries: List<OutboxEntry>, id: String): List<OutboxEntry> =
    patchEntry(entries, id) { entry ->
        if (entry.status == OutboxStatus.Uploading) entry else entry.copy(status = OutboxStatus.Uploading)
    }

fun markOutboxSending(entries: List<OutboxEntry>, id: String): List<OutboxEntry> =
    patchEntry(entries, id) { entry ->
        if (entry.status == OutboxStatus.Sending) entry else entry.copy(status = OutboxStatus.Sending)
    }

fun markOutboxSent(entries: List<OutboxEntry>, id: String): List<OutboxEntry> =
    patchEntry(entries, id) { entry ->
        if (entry.status == OutboxStatus.Sent) entry else entry.copy(status = OutboxStatus.Sent, lastError = null)
    }

fun markOutboxRetryable(
    entries: List<OutboxEntry>,
    id: String,
    error: Any?,
    now: Long = System.currentTimeMillis(),
): List<OutboxEntry> = patchEntry(entries, id) { entry ->
    val attempts = entry.attempts + 1
    entry.copy(
        status = OutboxStatus.Queued,
        attempts = attempts,
        lastError = outboxErrorText(error),
        nextAttemptAt = nextAttemptAt(now, attempts),
    )
}

fun markOutboxFailed(
    entries: List<OutboxEntry>,
    id: String,
    error: Any?,
): List<OutboxEntry> = patchEntry(entries, id) { entry ->
    entry.copy(
        status = OutboxStatus.Failed,
        lastError = outboxErrorText(error),
        nextAttemptAt = null,
    )
}

private val NO_PAUSE_ERROR = Any()

fun markOutboxPaused(
    entries: List<OutboxEntry>,
    id: String,
    error: Any? = NO_PAUSE_ERROR,
): List<OutboxEntry> = patchEntry(entries, id) { entry ->
    entry.copy(
        status = OutboxStatus.PausedLocked,
        attempts = entry.attempts + 1,
        lastError = if (error !== NO_PAUSE_ERROR) outboxErrorText(error) else entry.lastError,
        nextAttemptAt = null,
    )
}

/** Pause every live entry when the vault locks or the session is locked. */
fun pauseOutboxEntries(entries: List<OutboxEntry>): List<OutboxEntry> {
    var changed = false
    val next = entries.map { entry ->
        if (entry.status != OutboxStatus.Queued &&
            entry.status != OutboxStatus.Uploading &&
            entry.status != OutboxStatus.Sending
        ) {
            return@map entry
        }
        changed = true
        entry.copy(status = OutboxStatus.PausedLocked, nextAttemptAt = null)
    }
    return if (changed) next else entries
}

fun resumePausedOutboxEntries(entries: List<OutboxEntry>): List<OutboxEntry> {
    var changed = false
    val next = entries.map { entry ->
        if (entry.status != OutboxStatus.PausedLocked) return@map entry
        changed = true
        entry.copy(status = OutboxStatus.Queued, nextAttemptAt = null)
    }
    return if (changed) next else entries
}

/** Manual Try again on a permanently failed or paused outbox entry. */
fun requeueFailedOutboxEntry(entries: List<OutboxEntry>, id: String): List<OutboxEntry> =
    patchEntry(entries, id) { entry ->
        if (entry.status != OutboxStatus.Failed && entry.status != OutboxStatus.PausedLocked) {
            entry
        } else {
            entry.copy(
                status = OutboxStatus.Queued,
                attempts = 0,
                lastError = null,
                nextAttemptAt = null,
            )
        }
    }

fun updateOutboxMedia(
    entries: List<OutboxEntry>,
    id: String,
    index: Int,
    patch: (OutboxMedia) -> OutboxMedia,
): List<OutboxEntry> = patchEntry(entries, id) { entry ->
    val current = entry.media.getOrNull(index) ?: return@patchEntry entry
    val updated = patch(current)
    if (updated == current) entry else {
        entry.copy(media = entry.media.mapIndexed { at, item -> if (at == index) updated else item })
    }
}

/**
 * Reset entries left in `uploading`/`sending` by a killed app back to
 * `queued`, so boot resumes them. Failed/sent/paused entries are untouched.
 */
fun resetStaleOutboxEntries(entries: List<OutboxEntry>): List<OutboxEntry> {
    var changed = false
    val next = entries.map { entry ->
        if (entry.status != OutboxStatus.Uploading && entry.status != OutboxStatus.Sending) {
            return@map entry
        }
        changed = true
        entry.copy(status = OutboxStatus.Queued, nextAttemptAt = null)
    }
    return if (changed) next else entries
}

fun removeOutboxEntry(entries: List<OutboxEntry>, id: String): List<OutboxEntry> =
    if (entries.none { it.id == id }) entries else entries.filterNot { it.id == id }

fun findOutboxEntryById(entries: List<OutboxEntry>, id: String): OutboxEntry? =
    entries.firstOrNull { it.id == id }

fun findOutboxEntryByClientId(entries: List<OutboxEntry>, clientId: String?): OutboxEntry? {
    val trimmed = clientId?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    return entries.firstOrNull { it.clientId.trim() == trimmed }
}

/* ------------------------------------------------------------- summaries */

data class OutboxCounts(
    val total: Int,
    val queued: Int,
    val uploading: Int,
    val sending: Int,
    /** queued + uploading + sending: messages still waiting to leave. */
    val pending: Int,
    val paused: Int,
    val failed: Int,
    val sent: Int,
)

fun outboxCounts(entries: List<OutboxEntry>): OutboxCounts {
    var queued = 0
    var uploading = 0
    var sending = 0
    var paused = 0
    var failed = 0
    var sent = 0
    for (entry in entries) {
        when (entry.status) {
            OutboxStatus.Queued -> queued += 1
            OutboxStatus.Uploading -> uploading += 1
            OutboxStatus.Sending -> sending += 1
            OutboxStatus.PausedLocked -> paused += 1
            OutboxStatus.Failed -> failed += 1
            OutboxStatus.Sent -> sent += 1
        }
    }
    return OutboxCounts(
        total = entries.size,
        queued = queued,
        uploading = uploading,
        sending = sending,
        pending = queued + uploading + sending,
        paused = paused,
        failed = failed,
        sent = sent,
    )
}

/** Build the send body from an entry once uploads have produced media ids. */
fun outboxSendBody(entry: OutboxEntry): OutboxMessageBody {
    val mediaIds = entry.media.mapNotNull { item ->
        val id = item.uploadedMediaId
        if (!id.isNullOrEmpty()) id else item.mediaRef?.id?.takeIf { it.isNotEmpty() }
    }
    return entry.body.copy(
        clientId = entry.clientId,
        mediaIds = mediaIds.ifEmpty { null },
    )
}
