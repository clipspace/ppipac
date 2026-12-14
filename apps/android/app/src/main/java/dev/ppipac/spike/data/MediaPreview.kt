package dev.ppipac.spike.data

/**
 * What the media bubble may draw, translated from `lib/media-preview.ts`.
 *
 * View-once media is the awkward case: nothing readable before the deliberate
 * tap, then either the archived copy (when the account keeps opened view-once
 * media) or a consumed placeholder. The policy is pure so the renderer cannot
 * invent a state that should stay shut.
 */
enum class MediaPreview { Blurred, Normal, Consumed, Placeholder }

data class MediaPreviewInput(
    /** The message is a view-once message. */
    val viewOnce: Boolean,
    /** The server already recorded the view (`message.viewed_at`). */
    val viewed: Boolean,
    /** This session already spent the view, before the broadcast lands. */
    val opened: Boolean,
    /** The archived copy was explicitly revealed. */
    val revealed: Boolean,
    /** `prefs.archive.keep_view_once`: opened media stays on the server. */
    val keepViewOnce: Boolean,
    /** The server reports a generated thumbnail (photo, video poster). */
    val thumbnailAvailable: Boolean,
)

fun mediaPreview(input: MediaPreviewInput): MediaPreview {
    if (!input.viewOnce) {
        return if (input.thumbnailAvailable) MediaPreview.Normal else MediaPreview.Placeholder
    }
    if (input.revealed) {
        return if (input.thumbnailAvailable) MediaPreview.Normal else MediaPreview.Placeholder
    }
    if (!input.viewed && !input.opened) {
        // Not a single pixel before the tap.
        return if (input.thumbnailAvailable) MediaPreview.Blurred else MediaPreview.Placeholder
    }
    if (input.keepViewOnce) {
        return if (input.thumbnailAvailable) MediaPreview.Normal else MediaPreview.Placeholder
    }
    return MediaPreview.Consumed
}

/**
 * `needsReveal()`: true when a request for the bytes has to carry `reveal=1`
 * because the archived copy is the only copy left.
 */
fun needsReveal(
    viewOnce: Boolean,
    viewed: Boolean,
    opened: Boolean,
    revealed: Boolean,
    keepViewOnce: Boolean,
): Boolean {
    if (revealed) return true
    return viewOnce && keepViewOnce && (viewed || opened)
}

/**
 * The account preference has no settings screen yet, so the port answers with
 * the RN client's default (`!== false` in `media-view.tsx`, i.e. kept).
 */
const val KEEP_VIEW_ONCE_DEFAULT = true
