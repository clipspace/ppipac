package dev.ppipac.spike.data

import java.util.Locale

/**
 * The placeholder for an attachment that never archived, after the missing
 * media section of `apps/mobile/lib/beta.ts`.
 *
 * A history import deliberately skips media, a live download can fail, and a
 * bridge can refuse a file. The server keeps the bridge's own explanation in
 * the message's `raw_metadata`; the bubble must say that instead of leaving an
 * empty grey bar, and must not collapse every case into "not archived".
 */

/** The `raw_metadata` facts the placeholder reads, parsed at the JSON edge. */
data class MediaUnavailableMeta(
    /** `media_unavailable_reason`, e.g. `upload_failed(413)`. */
    val reason: String? = null,
    /** `media_unavailable_size`, the stanza size when the bridge knew it. */
    val sizeBytes: Double? = null,
    /** `content_type`, e.g. `view_once_unavailable`. */
    val contentType: String? = null,
    /** True when `media_unavailable` is literally true. */
    val markedUnavailable: Boolean = false,
)

/** What the placeholder says: a title and one explanatory line. */
data class MediaUnavailableText(
    val title: String,
    val detail: String,
    /** A withheld view-once item: draw a neutral eye icon, not a photo glyph. */
    val genericViewOnce: Boolean = false,
)

/** `MEDIA_KIND_LABELS`: only a kind with a label has a placeholder. */
private val MEDIA_KIND_LABELS = mapOf(
    "image" to "Photo",
    "sticker" to "Sticker",
    "video" to "Video",
    "audio" to "Audio",
    "voice" to "Audio",
    "document" to "Document",
)

/** Human size for a media placeholder, e.g. `12 MB` or `640 KB`. */
fun formatMediaSize(bytes: Double?): String? {
    if (bytes == null || !bytes.isFinite() || bytes < 0) return null
    if (bytes < 1024) return "${Math.round(bytes)} B"
    val kb = bytes / 1024
    if (kb < 1024) return "${sizeText(kb)} KB"
    return "${sizeText(kb / 1024)} MB"
}

/** One decimal below ten, none above, like `toFixed(kb >= 10 ? 0 : 1)`. */
private fun sizeText(value: Double): String =
    String.format(Locale.US, if (value >= 10) "%.0f" else "%.1f", value)

/** `upload_failed(413)` → `upload_failed` and `413`. */
private val MEDIA_REASON = Regex("^([a-z_]+)(?:\\((\\d+)\\))?$")

private fun parseMediaReason(value: String): Pair<String, Int?> {
    val trimmed = value.trim()
    val match = MEDIA_REASON.matchEntire(trimmed) ?: return trimmed to null
    return match.groupValues[1] to match.groupValues[2].toIntOrNull()
}

fun mediaUnavailableText(
    kind: String,
    meta: MediaUnavailableMeta?,
    viewOnce: Boolean = false,
): MediaUnavailableText? {
    val label = MEDIA_KIND_LABELS[kind]
    val rawReason = meta?.reason
    val parsed = if (rawReason == null) null else parseMediaReason(rawReason)
    val contentType = meta?.contentType?.trim()?.lowercase(Locale.ROOT).orEmpty()
    val viewOnceUnavailable = parsed?.first == "view_once_unavailable" ||
        contentType == "view_once_unavailable" ||
        (viewOnce && (parsed == null || label == null))
    if (label == null && !viewOnceUnavailable) return null
    if (viewOnceUnavailable) {
        // The bridge can withhold a view-once item (especially video) before
        // its media type is known: always say the neutral view-once label and
        // draw a neutral eye icon instead of guessing a photo.
        return MediaUnavailableText(
            title = "View-once media unavailable",
            detail = "This view-once media could not be opened. It may have already been viewed.",
            genericViewOnce = true,
        )
    }
    val safeLabel = label ?: return null
    val size = formatMediaSize(meta?.sizeBytes)
    val subject = if (size == null) safeLabel else "$safeLabel ($size)"
    if (rawReason == null) {
        return MediaUnavailableText(
            title = "$safeLabel unavailable",
            detail = "This attachment was not archived.",
        )
    }
    val (reason, status) = parseMediaReason(rawReason)
    return when (reason) {
        "history_skipped" ->
            MediaUnavailableText(subject, "Older history media was not downloaded.")
        "upload_failed" -> MediaUnavailableText(
            subject,
            when (status) {
                413 -> "Too large to archive on your server."
                423 -> "Your vault was locked when it arrived."
                null -> "Your server rejected it."
                else -> "Your server rejected it ($status)."
            },
        )
        "fetch_failed" -> MediaUnavailableText(
            subject,
            if (status == 403 || status == 404 || status == 410) {
                "Expired on WhatsApp."
            } else {
                "WhatsApp didn't provide this file."
            },
        )
        "no_media_url", "no_media_key" ->
            MediaUnavailableText(subject, "WhatsApp didn't provide this file.")
        "unreadable" ->
            MediaUnavailableText(subject, "It couldn't be decrypted.")
        else ->
            MediaUnavailableText(subject, "This attachment was not archived.")
    }
}

/**
 * True when a view-once row is really an unavailable stub that must render the
 * neutral "View-once media" card instead of a generic system notice.
 *
 * The bridge stores a withheld view-once item as `kind: "system"` with
 * `view_once: true`, neutral text, and `raw_metadata.content_type:
 * "view_once_unavailable"` / `media_unavailable: true`. Real system notices
 * never carry those markers, so they stay `SystemNotice` rows.
 */
fun isUnavailableViewOnceStub(message: Message): Boolean {
    if (message.deleted || message.status == "pending" || message.media != null) return false
    if (!message.viewOnce) return false
    val meta = message.mediaUnavailable
    val raw = message.rawMetadata
    val contentType = meta?.contentType
        ?: (raw?.get("content_type") as? String)
    val rawReason = meta?.reason ?: (raw?.get("media_unavailable_reason") as? String)
    val reason = rawReason?.let { parseMediaReason(it).first }
    val marked = meta?.markedUnavailable == true ||
        raw?.get("media_unavailable") == true ||
        contentType?.trim()?.lowercase(Locale.ROOT) == "view_once_unavailable" ||
        reason == "view_once_unavailable"
    if (marked) return true
    // A non-system view-once row with no attachment is the legacy stub shape;
    // system rows only qualify when explicitly marked above.
    return message.kind != "system"
}
