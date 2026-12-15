package dev.ppipac.spike.ui

/**
 * Where the time/tick row can sit inside a text bubble, after
 * `apps/mobile/lib/bubble-meta.ts` at beta c139c30.
 *
 * WhatsApp hugs the text with the timestamp: when the last line of a message is
 * short, the time is drawn on that same line, right aligned. RN has no CSS
 * float, so the row is drawn absolutely in the bottom-right corner of the text
 * box and the text is left untouched. That only works if the corner is provably
 * empty, which is what this decision is for.
 *
 * The decision is pure so the geometry can be unit tested without a device: the
 * caller feeds the measured last line (from `onTextLayout`), the width of the
 * text box it wrapped inside, the measured width of the whole meta row (time,
 * ticks, "Not sent") and the minimum air it wants between them.
 */

/** Air between the last glyph of the text and the timestamp. */
const val META_GAP = 4

/**
 * `true` only when the meta row fits beside the last line with [gap] to spare.
 * Everything unmeasured, empty or non-finite answers `false`: a stacked row is
 * always readable, an overlapping one is not.
 */
fun metaFitsOnLastLine(
    lastLineWidth: Float,
    containerWidth: Float,
    metaWidth: Float,
    gap: Float = META_GAP.toFloat(),
    lastLineX: Float = 0f,
): Boolean {
    if (!lastLineWidth.isFinite() ||
        !containerWidth.isFinite() ||
        !metaWidth.isFinite() ||
        !gap.isFinite() ||
        !lastLineX.isFinite()
    ) {
        return false
    }
    // No text to hug, nothing measured yet, or no air to give.
    if (lastLineWidth <= 0f || containerWidth <= 0f || metaWidth <= 0f || gap <= 0f) {
        return false
    }
    // The last line must start at the left edge: in RTL the free space is on
    // the other side, and a right-anchored row would land on top of the text.
    if (lastLineX > 0.5f) return false

    // Space left over after the last line, which is where the row would go.
    val free = containerWidth - lastLineWidth
    return free >= metaWidth + gap
}

/**
 * Right padding a single-line bubble reserves once the time joins its line, so
 * the text is laid out against the final width in one pass instead of
 * re-wrapping after the meta mounts.
 */
fun metaReserve(timeJoinsLine: Boolean, metaWidth: Float, gutter: Int): Float {
    if (!timeJoinsLine || metaWidth <= 0f) return 0f
    return metaWidth + maxOf(0, gutter)
}
