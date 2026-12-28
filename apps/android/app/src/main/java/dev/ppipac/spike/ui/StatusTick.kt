package dev.ppipac.spike.ui

/**
 * Delivery-tick transition rules, after `StatusTick` in
 * `components/message-row.tsx` at beta 0e196f6.
 *
 * The status glyph fades and scales in over [TICK_TRANSITION_MS] when a known
 * message changes status; mounting a row and a recycled cell handed another
 * message land at rest, and reduced motion skips the pulse. The port has no
 * reduced-motion source, so its callers pass `false`.
 */
const val TICK_TRANSITION_MS = 140

/** Opacity at progress 0; the glyph settles at 1. */
const val TICK_START_OPACITY = 0.45f

/** Scale at progress 0; the glyph settles at 1. */
const val TICK_START_SCALE = 0.9f

/**
 * Routine delivery upgrades (pending → sent → delivered → read) replace the
 * glyph in place; failed states stay still too. Only a non-routine non-failed
 * transition (for example a step backwards) gets the settling pulse.
 *
 * `shouldPulseStatusChange()` in `lib/message-cache.ts`.
 */
private val ROUTINE_STATUS_ORDER = listOf("pending", "sent", "delivered", "read")

fun shouldPulseStatusChange(previous: String, next: String): Boolean {
    if (previous == next) return false
    if (previous == "failed" || next == "failed") return false
    val from = ROUTINE_STATUS_ORDER.indexOf(previous)
    val to = ROUTINE_STATUS_ORDER.indexOf(next)
    if (from >= 0 && to > from) return false
    return true
}

/**
 * Whether a status change should animate: only the same message id changing
 * status, never a new id or a repeated status, only a non-routine transition
 * per [shouldPulseStatusChange], and never under reduced motion.
 */
fun tickTransitionAnimates(
    previousId: String,
    previousStatus: String,
    messageId: String,
    status: String,
    reducedMotion: Boolean = false,
): Boolean = previousId == messageId &&
    previousStatus != status &&
    !reducedMotion &&
    shouldPulseStatusChange(previousStatus, status)

/** Interpolated tick opacity for a progress in 0..1. */
fun tickOpacity(progress: Float): Float =
    TICK_START_OPACITY + progress * (1f - TICK_START_OPACITY)

/** Interpolated tick scale for a progress in 0..1. */
fun tickScale(progress: Float): Float =
    TICK_START_SCALE + progress * (1f - TICK_START_SCALE)
