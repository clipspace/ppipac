package dev.ppipac.spike.ui

/**
 * The "Latest" pill and incoming-message arrival rules from `chat/[id].tsx`,
 * at the synced beta. Pure rules: `ChatScreen` owns the state and drawing.
 */

/**
 * Distance up the history where the "Latest" pill appears, much closer than a
 * phone screen (`LATEST_PILL_THRESHOLD` in `chat/[id].tsx`): a reply below the
 * fold must announce itself even when the reader only nudged a couple of
 * bubbles up.
 */
const val LATEST_PILL_THRESHOLD_DP = 96

/**
 * Whether the reader is far enough up the history for the pill to show,
 * `offsetFromBottom > LATEST_PILL_THRESHOLD` in RN. [offsetFromBottom] is the
 * same inverted-list offset the tail pin uses (zero at the newest row).
 */
fun shouldShowLatestPill(offsetFromBottom: Int, thresholdPx: Int): Boolean =
    offsetFromBottom > thresholdPx

/** The newest incoming message the arrival rule last looked at. */
data class IncomingMark(
    val id: String,
    /** Epoch milliseconds; null when RN's `new Date(timestamp)` would be NaN. */
    val timestampMs: Long?,
)

/** What a new incoming message does to the list and the "Latest" pill. */
enum class ArrivalAction {
    /** Not an arrival: first load, an older-page merge, a replay, or the pill is already up. */
    Ignore,

    /** The reader is at the tail: arm the pin and follow the newest row. */
    FollowTail,

    /** The reader is up the history: announce the message with the pill. */
    ShowLatest,
}

data class ArrivalPlan(
    /** What the arrival mark becomes after this look. */
    val mark: IncomingMark?,
    val action: ArrivalAction,
)

/**
 * Plan the "Latest" pill and tail follow for a new incoming message, as the
 * `newestIncoming` effect in `chat/[id].tsx`:
 *
 * - No incoming message, or the same id, changes nothing.
 * - The mark is recorded before any ignore test, so an arrival while the app
 *   was away is not re-announced later.
 * - The first incoming message of a load is a baseline, not an arrival, and an
 *   older-page merge (an earlier stamp than the previous mark) stays silent.
 * - At the tail the list follows; up the history the pill appears only when it
 *   is not already up.
 *
 * RN also skips an unfocused screen and keeps the pill up across a quote jump;
 * this screen exists only while focused and quote jumps are row 23.
 */
fun planIncomingArrival(
    previous: IncomingMark?,
    current: IncomingMark?,
    atTail: Boolean,
    latestShown: Boolean,
): ArrivalPlan {
    if (current == null) return ArrivalPlan(previous, ArrivalAction.Ignore)
    if (previous?.id == current.id) return ArrivalPlan(previous, ArrivalAction.Ignore)
    val previousStamp = previous?.timestampMs
    val stamp = current.timestampMs
    // RN compares `stamp < previousStamp`; an unparseable stamp is NaN and
    // never compares less, so it counts as an arrival.
    if (previous == null || (stamp != null && previousStamp != null && stamp < previousStamp)) {
        return ArrivalPlan(current, ArrivalAction.Ignore)
    }
    return when {
        atTail -> ArrivalPlan(current, ArrivalAction.FollowTail)
        !latestShown -> ArrivalPlan(current, ArrivalAction.ShowLatest)
        else -> ArrivalPlan(current, ArrivalAction.Ignore)
    }
}
