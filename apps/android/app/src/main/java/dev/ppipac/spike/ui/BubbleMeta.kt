package dev.ppipac.spike.ui

/**
 * Where the time/tick row can sit inside a text bubble, after
 * `apps/mobile/lib/bubble-meta.ts` (`nextTimeRowDecision` unchanged since beta
 * 9fe2edc, synced at beta 9357a6d).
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
 * The outcome of one text layout pass for the single-line time row, after
 * `TimeRowDecision` in `lib/bubble-meta.ts`.
 */
data class TimeRowDecision(
    val timeJoinsLine: Boolean,
    val timeRowWrapped: Boolean,
)

/**
 * Decide whether the time may share the text line from one layout pass, after
 * `nextTimeRowDecision()` in `lib/bubble-meta.ts`.
 *
 * A one-line measurement taken without the reserve is only a trial: the next
 * pass lays the text out with the reserve applied. It latches only when that
 * second measurement is still one line. If the reserve wraps the text onto a
 * second line, the row is rejected and the bubble stays stacked (with the full
 * text and no right padding) at this width. A garbage line count keeps the
 * previous decision.
 */
fun nextTimeRowDecision(
    lineCount: Int,
    previousJoinsLine: Boolean,
    previouslyWrapped: Boolean,
    metaWidth: Float,
): TimeRowDecision {
    if (lineCount <= 0) {
        return TimeRowDecision(previousJoinsLine, previouslyWrapped)
    }
    val reserveApplied = previousJoinsLine && metaWidth > 0f
    if (lineCount > 1) {
        if (reserveApplied) {
            return TimeRowDecision(timeJoinsLine = false, timeRowWrapped = true)
        }
        return TimeRowDecision(previousJoinsLine, previouslyWrapped)
    }
    if (previouslyWrapped) {
        return TimeRowDecision(timeJoinsLine = false, timeRowWrapped = true)
    }
    if (previousJoinsLine) {
        // Keep waiting until the meta width is known and the reserve is applied.
        return TimeRowDecision(timeJoinsLine = true, timeRowWrapped = previouslyWrapped)
    }
    // A one-line bubble tries the row once; the next pass has the reserve.
    return TimeRowDecision(timeJoinsLine = true, timeRowWrapped = false)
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

/* -------------------------------------------------------------------------- */
/* Measure cache                                                               */
/* -------------------------------------------------------------------------- */

/** The last laid-out text line, as `lastLine` in `lib/bubble-meta.ts`. */
data class LastLine(val count: Int, val width: Float, val x: Float)

/** The measured bubble geometry one message keeps across a list recycle. */
data class CachedBubbleMeasure(
    val lastLine: LastLine?,
    val textBoxWidth: Float,
    val metaWidth: Float,
    /** Latched: a bubble with a single text line widens for the time. */
    val timeJoinsLine: Boolean,
    /**
     * The single line wrapped once the meta reserve was applied. Kept so the
     * bubble stays stacked instead of flipping back to a one-line trial forever.
     */
    val timeRowWrapped: Boolean = false,
    /**
     * Screen width (dp) this measure was taken at. An entry from another width
     * (rotation, split screen) is dropped, as RN drops a measurement taken at
     * another `textBoxWidth`. The layout width cannot be used for that check
     * here because the meta reserve itself changes the Text's measured width.
     */
    val layoutScreenWidth: Int = 0,
)

/**
 * A tiny LRU keyed by message id, after `createMeasureCache()` in
 * `lib/bubble-meta.ts`. A virtualised list disposes a row that scrolls out, so
 * without it the row that scrolls back starts stacked and jumps inline again;
 * with it the first composition already has the numbers from the last visit.
 * Entries carry their own `textBoxWidth`, and the caller drops one measured at
 * another width.
 */
class MeasureCache(limit: Int = DEFAULT_MEASURE_CACHE_LIMIT) {
    /** RN's `createMeasureCache(limit = 60)`, floored so the cache always holds one. */
    private val max = maxOf(1, limit)
    private val entries = LinkedHashMap<String, CachedBubbleMeasure>()

    fun get(messageId: String): CachedBubbleMeasure? {
        // Touch: the most recently read entry is the last to be evicted.
        val hit = entries.remove(messageId) ?: return null
        entries[messageId] = hit
        return hit
    }

    fun set(messageId: String, measure: CachedBubbleMeasure) {
        entries.remove(messageId)
        entries[messageId] = measure
        while (entries.size > max) {
            val oldest = entries.keys.firstOrNull() ?: break
            entries.remove(oldest)
        }
    }

    fun size(): Int = entries.size
}

const val DEFAULT_MEASURE_CACHE_LIMIT = 60
