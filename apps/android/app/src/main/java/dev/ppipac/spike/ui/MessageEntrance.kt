package dev.ppipac.spike.ui

import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.parseInstant

/** How long a planned bubble entrance runs, as `lib/message-entrance.ts`. */
const val MESSAGE_ENTRANCE_MS = 200

/** How long the list keeps the planned ids alive (entrance plus a hair). */
const val MESSAGE_ENTRANCE_CLEAR_MS = 260L

/** Optimistic bubble id prefix, as `OPTIMISTIC_PREFIX` in `message-row.tsx`. */
const val OPTIMISTIC_PREFIX = "local:"

/** Rise of the entrance, in dp (`translateY: (1 - progress) * 10`). */
const val MESSAGE_ENTRANCE_RISE_DP = 10f

/** Scale the bubble settles from (`scale: 0.96 + progress * 0.04`). */
const val MESSAGE_ENTRANCE_SCALE_FROM = 0.96f

/** The scale at a given entrance progress. */
fun messageEntranceScale(progress: Float): Float =
    MESSAGE_ENTRANCE_SCALE_FROM + progress * (1f - MESSAGE_ENTRANCE_SCALE_FROM)

fun Message.toEntranceMessage(): EntranceMessage =
    EntranceMessage(id = id, timestamp = timestamp, direction = direction)

data class EntranceMessage(
    val id: String,
    val timestamp: String,
    val direction: String? = null,
)

data class MessageEntranceState(
    /** Every message id present on the previous plan. */
    val seen: Set<String> = emptySet(),
    /**
     * Oldest timestamp ever seen in this chat, in ms. An older-page merge sits
     * older than this and must stay still even if its timestamp is recent.
     */
    val oldestAt: Long? = null,
    /** False until the first non-empty snapshot becomes the baseline. */
    val primed: Boolean = false,
)

data class MessageEntrancePlan(
    val state: MessageEntranceState,
    /** Ids whose bubble should play the entrance exactly once. */
    val animate: Set<String>,
)

private val EMPTY_IDS: Set<String> = emptySet()

fun createEntranceState(): MessageEntranceState = MessageEntranceState()

private fun timeValue(timestamp: String): Long? =
    parseInstant(timestamp)?.toEpochMilli()

private fun oldestOf(
    messages: List<EntranceMessage>,
    previous: Long?,
): Long? {
    var oldest = previous
    for (message in messages) {
        val at = timeValue(message.timestamp) ?: continue
        oldest = if (oldest == null) at else minOf(oldest, at)
    }
    return oldest
}

/**
 * Advance the entrance state with the latest message log, as
 * `planMessageEntrance()` in `lib/message-entrance.ts`.
 *
 * - The first non-empty snapshot is a baseline: opening a chat or loading its
 *   history animates nothing.
 * - A later unseen id animates only when it is fresh (sent/received just now)
 *   and not older than the oldest loaded message (so an older-page merge is
 *   silent).
 * - When an optimistic `local:*` id is replaced by its saved server id in the
 *   same update, the saved outgoing id is a replacement, not a new bubble, and
 *   does not animate again.
 * - An empty snapshot keeps the state so a transient empty list cannot make the
 *   loaded history replay as new.
 */
fun planMessageEntrance(
    state: MessageEntranceState,
    messages: List<EntranceMessage>,
    now: Long,
    windowMs: Long = FRESH_WINDOW_MS,
): MessageEntrancePlan {
    if (messages.isEmpty()) {
        return MessageEntrancePlan(state, EMPTY_IDS)
    }

    val ids = messages.mapTo(HashSet()) { it.id }

    if (!state.primed) {
        return MessageEntrancePlan(
            state = MessageEntranceState(
                seen = ids,
                oldestAt = oldestOf(messages, null),
                primed = true,
            ),
            animate = EMPTY_IDS,
        )
    }

    val optimisticVanished = state.seen.any { id ->
        id.startsWith(OPTIMISTIC_PREFIX) && id !in ids
    }

    val animate = HashSet<String>()
    for (message in messages) {
        if (message.id in state.seen) continue
        val optimistic = message.id.startsWith(OPTIMISTIC_PREFIX)
        if (optimisticVanished && message.direction == "outgoing") continue
        if (!optimistic) {
            if (!isFresh(message.timestamp, now, windowMs)) continue
            val at = timeValue(message.timestamp)
            if (state.oldestAt != null && at != null && at < state.oldestAt) continue
        }
        animate.add(message.id)
    }

    return MessageEntrancePlan(
        state = MessageEntranceState(
            seen = ids,
            oldestAt = oldestOf(messages, state.oldestAt),
            primed = true,
        ),
        animate = if (animate.isNotEmpty()) animate else EMPTY_IDS,
    )
}
