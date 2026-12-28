package dev.ppipac.spike.data

/**
 * The small marks the inbox preview carries before its text, from
 * `lib/chat-preview.ts`: a glyph saying what the last message was, and a
 * receipt for your own last message.
 */
data class PreviewSemantics(val glyph: String?, val receipt: String?)

/** The media kinds that have a preview glyph; anything else draws none. */
private val MEDIA_GLYPHS = setOf("image", "video", "audio", "document", "sticker")

/**
 * `previewSemantics(message)`: a system row has no marks, a poll beats its
 * media, and only an outgoing row can have a receipt (`read` is the double
 * check, `sent`/`delivered` the single one).
 */
internal fun previewSemantics(
    kind: String?,
    mediaKind: String?,
    hasPoll: Boolean,
    direction: String?,
    status: String?,
): PreviewSemantics {
    if (kind == null || kind == "system") return PreviewSemantics(null, null)
    val glyph = when {
        hasPoll -> "poll"
        mediaKind != null -> mediaKind.takeIf { it in MEDIA_GLYPHS }
        else -> null
    }
    val receipt = if (direction == "outgoing") {
        when (status) {
            "read" -> "read"
            "sent", "delivered" -> "sent"
            else -> null
        }
    } else {
        null
    }
    return PreviewSemantics(glyph, receipt)
}

/** The marks for a chat row, from the last message facts it keeps. */
internal fun Chat.previewMarks(): PreviewSemantics =
    previewSemantics(lastKind, lastMediaKind, lastHasPoll, lastDirection, lastStatus)

/** The quiet preview copy a fully muted row shows (`chat.muted` in `en.ts`). */
internal const val CHAT_MUTED = "Muted"

/** The mentions-only chip copy (`chat.mentions` in `en.ts`). */
internal const val CHAT_MENTIONS = "Mentions"

/** `chat-row.tsx`: a muted row draws no preview glyph or receipt. */
internal fun Chat.rowMarks(nowMs: Long = System.currentTimeMillis()): PreviewSemantics =
    if (effectiveNotificationLevel(this, nowMs) == NotificationLevel.None) {
        PreviewSemantics(null, null)
    } else {
        previewMarks()
    }

/** `chat-row.tsx`: a muted row's preview is the quiet "Muted" copy. */
internal fun Chat.rowPreviewText(nowMs: Long = System.currentTimeMillis()): String =
    if (effectiveNotificationLevel(this, nowMs) == NotificationLevel.None) {
        CHAT_MUTED
    } else {
        preview.orEmpty()
    }
