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
        while (end < messages.size && sameAlbum(messages[end - 1], messages[end], senderKey)) {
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
/** The bubble leaves 4 dp on each side around media. */
internal const val MEDIA_BUBBLE_PADDING = 4
/** One tall photo may not fill the whole thread. */
internal const val MEDIA_MAX_WIDTH = 340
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
