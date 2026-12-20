package dev.ppipac.spike.ui

/**
 * The newest-page refresh rules from `chat/[id].tsx` and `lib/message-cache.ts`
 * at the synced beta. Pure rules: `SpikeViewModel` owns the requests and the
 * cache merge, `ChatScreen` owns the lifecycle hooks.
 */

/** Page size of `GET /chats/:id/messages`, `limit: 50` in `lib/api.ts`. */
const val MESSAGE_PAGE_LIMIT = 50

/**
 * Whether the server's chat row knows about a message the loaded log has not
 * seen yet, as `isHeadStale()` in `lib/message-cache.ts`.
 *
 * The chat log is cached so scrolling back stays cheap; a cold start or a
 * bridge that was offline for a while can leave the open thread behind the
 * inbox. The row carries two timestamps: `last_message.timestamp` and the
 * chat's `last_message_at` (`chat.updated` can move the latter without
 * repeating the body), and the newer one wins. An unparseable timestamp counts
 * as zero, like JavaScript's `new Date(value).getTime()` falling to NaN then 0.
 *
 * [hasLog] is false before the first query exists (`data === undefined` in RN),
 * which is never stale; a log that exists but has no messages (`pages([null])`)
 * is stale when the row knows a timestamp.
 */
fun isHeadStale(
    hasLog: Boolean,
    cachedNewestTimestamp: String?,
    lastMessageTimestamp: String?,
    chatLastMessageAt: String?,
): Boolean {
    if (!hasLog) return false
    val knownAt = listOfNotNull(lastMessageTimestamp, chatLastMessageAt)
        .map(::headTimeValue)
        .fold(-1L) { latest, value -> maxOf(latest, value) }
    if (knownAt < 0L) return false
    val cached = cachedNewestTimestamp ?: return true
    return headTimeValue(cached) < knownAt
}

/**
 * The de-duplication key of a head refresh: one fetch per chat row version, so
 * a row that has not moved cannot loop fetches. A failed fetch clears the key
 * and waits for the row to move, as RN's `headFetchRef`.
 */
fun headFetchKey(
    chatId: String,
    lastMessageTimestamp: String?,
    chatLastMessageAt: String?,
): String = "$chatId:${lastMessageTimestamp.orEmpty()}:${chatLastMessageAt.orEmpty()}"

/** `timeValue()` in `lib/message-cache.ts`: epoch millis, 0 when unparseable. */
private fun headTimeValue(raw: String): Long = try {
    java.time.OffsetDateTime.parse(raw).toInstant().toEpochMilli()
} catch (_: Exception) {
    0L
}
