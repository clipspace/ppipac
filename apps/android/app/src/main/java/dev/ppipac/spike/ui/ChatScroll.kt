package dev.ppipac.spike.ui

import androidx.compose.foundation.lazy.LazyListState

/**
 * The follow rules for the conversation list's bottom edge, after
 * `apps/mobile/lib/chat-scroll.ts` at beta c139c30.
 *
 * RN's list is inverted, so `contentOffset.y == 0` is the newest message and any
 * positive offset is further up the history. This port's list is a
 * `reverseLayout` `LazyColumn`, where the newest row is index 0 and
 * [LazyListState.firstVisibleItemScrollOffset] is how much of the first visible
 * row has already scrolled past the bottom edge. The rule is the same one:
 * a reader within [FOLLOW_TAIL_SLACK_DP] of the newest row is "at the tail" and
 * a message that lands must stay glued there; anyone further up keeps the row
 * they are reading where it is.
 */
const val FOLLOW_TAIL_SLACK_DP = 48

/**
 * Whether the reader is close enough to the newest message that a new one must
 * stay glued to the bottom instead of anchoring the row they are looking at.
 *
 * A row other than the first is up the history. Inside the first row, scroll
 * past the slack means the reader has left the tail. A negative threshold is
 * clamped to zero, the way RN clamps its slack: a garbage number must not turn
 * "at the newest message" into "somewhere up the history".
 */
fun shouldFollowTail(
    firstVisibleIndex: Int,
    firstVisibleScrollOffset: Int,
    thresholdPx: Int = 0,
): Boolean {
    val slack = maxOf(0, thresholdPx)
    return firstVisibleIndex <= 0 && firstVisibleScrollOffset <= slack
}

/** [shouldFollowTail] on a live list, so the caller never re-derives the rule. */
fun LazyListState.isFollowingTail(thresholdPx: Int = 0): Boolean =
    shouldFollowTail(firstVisibleItemIndex, firstVisibleItemScrollOffset, thresholdPx)

/**
 * The inverted list's `contentOffset.y` equivalent: how far the bottom edge is
 * from the newest row, in pixels. Zero is the newest message; anything else is
 * up the history, and a row that is not index 0 is reported as
 * [Int.MAX_VALUE] so it can never read as the tail.
 */
fun LazyListState.offsetFromBottom(): Int =
    if (firstVisibleItemIndex <= 0) firstVisibleItemScrollOffset else Int.MAX_VALUE

/**
 * [shouldFollowTail] over an [offsetFromBottom], the shape
 * `lib/chat-scroll.ts` uses. A negative offset (rubber-banding past the end on
 * iOS) counts as the tail, exactly as RN's `offsetFromBottom <= slack`.
 */
fun shouldFollowTailFromBottom(offsetFromBottom: Int, thresholdPx: Int): Boolean =
    shouldFollowTail(0, offsetFromBottom, thresholdPx)

/** How long a tail pin keeps re-asserting the newest row after a send or arrival. */
const val TAIL_PIN_MS = 600L

/** True while the deadline-based tail pin still has time left. */
fun tailPinActive(now: Long, until: Long): Boolean = until > now

/**
 * What happened to the list, the Kotlin twin of `TailPinEvent`. [now] is epoch
 * milliseconds; [offsetFromBottom] and [threshold] are pixels.
 */
sealed interface TailPinEvent {
    /** The content grew (a send or an arrival). */
    data class Content(
        val now: Long,
        val offsetFromBottom: Int,
        val threshold: Int,
    ) : TailPinEvent

    /** A finger started dragging the list. */
    data class Drag(
        val now: Long,
        val offsetFromBottom: Int,
        val threshold: Int,
    ) : TailPinEvent

    /** The pin's own 50 ms timer. */
    data class Tick(val now: Long) : TailPinEvent
}

/**
 * Next deadline for the tail pin, or 0 when it is done, after
 * `nextTailPin()` in `lib/chat-scroll.ts`.
 *
 * `Content` keeps an armed pin even when the offset is past the slack: the
 * list's own offset correction moves the view by the new row's height right
 * after an insert, and reading that scroll as "the reader left" is exactly how
 * a one-shot pin disarms itself. With no pin armed it arms only at the tail, so
 * an incoming message follows but a reader up the history is never yanked
 * down. `Drag` is the finger: inside the slack it keeps the deadline, past it
 * the reader owns the list. `Tick` is the timer.
 */
fun nextTailPin(
    until: Long,
    event: TailPinEvent,
    window: Long = TAIL_PIN_MS,
): Long = when (event) {
    is TailPinEvent.Content -> when {
        tailPinActive(event.now, until) -> until
        !shouldFollowTailFromBottom(event.offsetFromBottom, event.threshold) -> 0L
        else -> event.now + maxOf(0L, window)
    }

    is TailPinEvent.Drag ->
        if (tailPinActive(event.now, until) &&
            shouldFollowTailFromBottom(event.offsetFromBottom, event.threshold)
        ) {
            until
        } else {
            0L
        }

    is TailPinEvent.Tick -> if (tailPinActive(event.now, until)) until else 0L
}
