package dev.ppipac.spike.data

import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * Conversation row grouping and album runs, from `lib/conversation.ts`:
 *
 * - two messages share a bubble group when they are the same resolved author,
 *   on the same day, closish in time and neither is a tombstone;
 * - consecutive photos/clips from one sender in that same group window are one
 *   album bubble (a sticker, view-once item, caption, reply or poll stays its
 *   own bubble because each needs its own chrome);
 * - the album runs are found over the chronological message list the port
 *   already keeps (oldest first), so the UI can build its rows in one pass.
 */
internal const val GROUP_WINDOW_MS = 5 * 60_000L

/** Largest grid one album bubble may mount (beta 37edd9f). */
internal const val MAX_ALBUM_MESSAGES = 6

internal fun sameConversationGroup(
    older: Message,
    newer: Message,
    senderKey: (Message) -> String,
): Boolean {
    if (older.direction != newer.direction) return false
    if (senderKey(older) != senderKey(newer)) return false
    if (dayKey(older.timestamp) != dayKey(newer.timestamp)) return false
    if (older.deleted || newer.deleted) return false
    val a = parseInstant(older.timestamp)?.toEpochMilli() ?: 0L
    val b = parseInstant(newer.timestamp)?.toEpochMilli() ?: 0L
    return kotlin.math.abs(a - b) <= GROUP_WINDOW_MS
}

/** A photo or clip that may join an album bubble (`albumEligible`). */
internal fun albumEligible(message: Message): Boolean =
    message.media != null &&
        (message.kind == "image" || message.kind == "video") &&
        !message.viewOnce &&
        !message.deleted &&
        message.text.isNullOrEmpty() &&
        message.poll == null

internal fun sameAlbum(
    older: Message,
    newer: Message,
    senderKey: (Message) -> String,
): Boolean =
    albumEligible(older) &&
        albumEligible(newer) &&
        sameConversationGroup(older, newer, senderKey)

/**
 * Index ranges of the album runs in a chronological (oldest-first) list.
 * Every range has at least two messages and is non-overlapping.
 */
internal fun findAlbums(
    messages: List<Message>,
    senderKey: (Message) -> String,
): List<IntRange> {
    val albums = mutableListOf<IntRange>()
    var index = 0
    while (index < messages.size) {
        if (!albumEligible(messages[index])) {
            index += 1
            continue
        }
        var end = index + 1
        while (
            end < messages.size &&
            end - index < MAX_ALBUM_MESSAGES &&
            sameAlbum(messages[end - 1], messages[end], senderKey)
        ) {
            end += 1
        }
        if (end - index > 1) {
            albums += index until end
            index = end
        } else {
            index += 1
        }
    }
    return albums
}

/* -------------------------------------------------------------------------- */
/* Media box geometry, from `lib/bubble-meta.ts`                               */
/* -------------------------------------------------------------------------- */

/** `message-row.tsx` pads every row by this much on each side. */
internal const val MESSAGE_ROW_INSET = 12
/** Group incoming rows reserve 28 pt for the avatar plus an 8 pt gap. */
internal const val GROUP_GUTTER = 36
/** The bubble leaves 4 dp on each side around media. */
internal const val MEDIA_BUBBLE_PADDING = 4
/** One tall photo may not fill the whole thread. */
internal const val MEDIA_MAX_WIDTH = 340
internal const val MEDIA_MIN_HEIGHT = 120
internal const val MEDIA_MAX_HEIGHT = 340
/** Gap between album cells; the bubble's own 4 dp inset frames the grid. */
internal const val ALBUM_GAP = 2

/**
 * Width available to media inside the bubble: the row inset, the mode's
 * max-width share (82 % in ppipac) and the group avatar gutter, capped at 340.
 */
internal fun mediaBoxWidth(
    screenWidth: Int,
    maxWidthPct: Int,
    groupGutter: Int = 0,
): Int {
    val rowWidth = maxOf(0, screenWidth - MESSAGE_ROW_INSET * 2)
    val column = maxOf(0, rowWidth - maxOf(0, groupGutter))
    val cap = column * maxOf(0, maxWidthPct) / 100.0
    return maxOf(
        0,
        minOf(MEDIA_MAX_WIDTH, floor(cap).toInt() - MEDIA_BUBBLE_PADDING * 2),
    )
}

/** One album cell in dp: half the media box, 0.8× tall, never under 64 dp. */
internal data class AlbumCell(val width: Int, val height: Int)

internal fun albumCellSize(
    screenWidth: Int,
    maxWidthPct: Int,
    groupGutter: Int = 0,
): AlbumCell {
    val boxWidth = mediaBoxWidth(screenWidth, maxWidthPct, groupGutter)
    val cell = maxOf(0, floor((boxWidth - ALBUM_GAP) / 2.0).toInt())
    val height = maxOf(64, (cell * 0.8).roundToInt())
    return AlbumCell(cell, height)
}

/** A media box in dp (`MediaBox` in `lib/bubble-meta.ts`). */
internal data class MediaBox(val width: Int, val height: Int)

/**
 * Fit an image ratio inside the media box without cropping it: cap the height
 * first, then let the width shrink to keep the ratio (`fitMediaBox`).
 */
internal fun fitMediaBox(width: Int, ratio: Float): MediaBox {
    if (width <= 0) return MediaBox(0, MEDIA_MIN_HEIGHT)
    val safeRatio = if (ratio.isFinite() && ratio > 0f) ratio else 1f
    val height = maxOf(
        MEDIA_MIN_HEIGHT,
        minOf(MEDIA_MAX_HEIGHT, Math.round(width / safeRatio)),
    )
    return MediaBox(
        width = maxOf(0, minOf(width, Math.round(height * safeRatio))),
        height = height,
    )
}

/** `videoAspectRatio()` from `lib/video-playback.ts`: null without both sides. */
internal fun videoAspectRatio(width: Int?, height: Int?): Float? {
    if (width == null || height == null) return null
    if (width <= 0 || height <= 0) return null
    return width.toFloat() / height.toFloat()
}

/** `videoFitRatio()`: the clip's own ratio, else the square the bubble assumes. */
internal fun videoFitRatio(width: Int?, height: Int?): Float =
    videoAspectRatio(width, height) ?: 1f

/** The ratio a photo/video bubble fits with, as `media-view.tsx` chooses it. */
internal fun mediaFitRatio(media: MediaRef): Float {
    if (media.kind == "video") return videoFitRatio(media.width, media.height)
    val width = media.width ?: 0
    val height = media.height ?: 0
    if (width <= 0 || height <= 0) return 1f
    return width.toFloat() / height.toFloat()
}

/**
 * A sticker keeps its own aspect but never takes a photo's place in the thread:
 * cap the long edge at `min(148, 34 % of the screen)` with a 48 dp floor.
 */
internal fun stickerBox(screenWidth: Int, width: Int?, height: Int?): MediaBox {
    val stickerMax = minOf(148, Math.round(screenWidth * 0.34f))
    val ratio = if (width != null && height != null && width > 0 && height > 0) {
        width.toFloat() / height.toFloat()
    } else {
        1f
    }
    val stickerWidth = if (ratio >= 1f) {
        stickerMax
    } else {
        maxOf(48, Math.round(stickerMax * ratio))
    }
    val stickerHeight = if (ratio <= 1f) {
        stickerMax
    } else {
        maxOf(48, Math.round(stickerMax / ratio))
    }
    return MediaBox(stickerWidth, stickerHeight)
}

/**
 * `media-view.tsx`'s box for one attachment: an album cell keeps the grid's
 * uniform tile, a sticker keeps its capped own aspect, and everything else
 * fits the media column without cropping.
 */
internal fun mediaBoxSize(
    screenWidth: Int,
    maxWidthPct: Int,
    groupGutter: Int,
    media: MediaRef,
    cellWidth: Int? = null,
    fixedHeight: Int? = null,
): MediaBox {
    if (media.kind == "sticker") return stickerBox(screenWidth, media.width, media.height)
    val photoWidth = cellWidth ?: mediaBoxWidth(screenWidth, maxWidthPct, groupGutter)
    if (fixedHeight != null) return MediaBox(photoWidth, fixedHeight)
    return fitMediaBox(photoWidth, mediaFitRatio(media))
}
