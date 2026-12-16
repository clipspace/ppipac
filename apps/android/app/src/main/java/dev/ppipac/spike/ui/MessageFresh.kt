package dev.ppipac.spike.ui

import dev.ppipac.spike.data.parseInstant

/** How long a just-arrived message keeps its entrance, as `lib/message-fresh.ts`. */
const val FRESH_WINDOW_MS = 4_000L

/** `FadeInUp.duration(motion.duration.base)` in `message-row.tsx`. */
const val FRESH_ENTRANCE_MS = 220

/** Reanimated's `FadeInUp` default rise, in dp. */
const val FRESH_ENTRANCE_RISE_DP = 25f

/**
 * Whether a message is new enough to play its entrance.
 *
 * Kept pure so the decision is testable without a renderer. The row asks once
 * per mount: a recycled cell must not restamp an old message as fresh on a
 * later render. An unparseable timestamp is never fresh; a future one (clock
 * skew) is.
 */
fun isFresh(timestamp: String, now: Long, windowMs: Long = FRESH_WINDOW_MS): Boolean {
    val at = parseInstant(timestamp)?.toEpochMilli() ?: return false
    return now - at < windowMs
}
