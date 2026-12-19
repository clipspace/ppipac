package dev.ppipac.spike.ui

import dev.ppipac.spike.data.parseInstant

/** How long a just-arrived message keeps its entrance, as `lib/message-fresh.ts`. */
const val FRESH_WINDOW_MS = 4_000L

/**
 * Whether a message is new enough to play its entrance.
 *
 * Kept pure so the decision is testable without a renderer. The list-level
 * entrance plan in [planMessageEntrance] asks this for every unseen id. An
 * unparseable timestamp is never fresh; a future one (clock skew) is.
 */
fun isFresh(timestamp: String, now: Long, windowMs: Long = FRESH_WINDOW_MS): Boolean {
    val at = parseInstant(timestamp)?.toEpochMilli() ?: return false
    return now - at < windowMs
}
