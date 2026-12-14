package dev.ppipac.spike.ui

import androidx.compose.foundation.lazy.LazyListState

/**
 * The follow rules for the conversation list's bottom edge, after
 * `apps/mobile/lib/chat-scroll.ts` at beta 5186234.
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
