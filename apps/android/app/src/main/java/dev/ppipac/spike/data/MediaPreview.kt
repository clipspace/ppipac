package dev.ppipac.spike.data

/**
 * What the media bubble may draw, translated from `lib/media-preview.ts`.
 *
 * View-once media is strictly closed before the tap: no bytes and no thumbnail
 * are fetched or drawn until the user commits. That sends the full file
 * through the one `open=1` request, which records the view on the server. After
 * that the bubble turns into the consumed placeholder, unless the account keeps
 * opened view-once media, in which case it stays viewable as the archived copy.
 * The policy is pure so the renderer cannot invent a state that should stay
 * shut.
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

/**
 * `previewThumbnailAvailable()` from `lib/media-preview.ts`: the server only
 * derives thumbnails for photos and video posters, so an ordinary sticker's own
 * webp is its preview (view-once stays strict).
 */
fun previewThumbnailAvailable(
    kind: String,
    thumbnailAvailable: Boolean,
    viewOnce: Boolean,
): Boolean {
    if (thumbnailAvailable) return true
    return kind == "sticker" && !viewOnce
}

fun mediaPreview(input: MediaPreviewInput): MediaPreview {
    if (!input.viewOnce) {
        return if (input.thumbnailAvailable) MediaPreview.Normal else MediaPreview.Placeholder
    }
    if (input.revealed) {
        return if (input.thumbnailAvailable) MediaPreview.Normal else MediaPreview.Placeholder
    }
    if (!input.viewed && !input.opened) {
        // Not a single pixel before the tap: no thumbnail, no placeholder image.
        return MediaPreview.Placeholder
    }
    if (input.keepViewOnce) {
        return if (input.thumbnailAvailable) MediaPreview.Normal else MediaPreview.Placeholder
    }
    return MediaPreview.Consumed
}

/**
 * `shouldBlurPreview()`: true while the bubble may show a blurred preview.
 * Never true: view-once media stays as a text placeholder until the tap spends
 * the view.
 */
fun shouldBlurPreview(input: MediaPreviewInput): Boolean =
    mediaPreview(input) == MediaPreview.Blurred

/**
 * `needsReveal()`: true when a request for the bytes has to carry `reveal=1`
 * because the archived copy is the only copy left. Only after the server has
 * recorded the view: `opened` is the local "fetch succeeded" state, so it must
 * not turn the very first request into a reveal that would bypass the consume
 * gate.
 */
fun needsReveal(
    viewOnce: Boolean,
    viewed: Boolean,
    opened: Boolean,
    revealed: Boolean,
    keepViewOnce: Boolean,
): Boolean {
    if (revealed) return true
    return viewOnce && keepViewOnce && viewed
}

/**
 * The account preference has no settings screen yet, so the port answers with
 * the RN client's default (`!== false` in `media-view.tsx`, i.e. kept).
 */
const val KEEP_VIEW_ONCE_DEFAULT = true

const val OPEN_ONCE_TITLE = "Open this once?"
const val OPEN_ONCE_BODY =
    "View-once media can only be opened once. Screenshots cannot be prevented."
const val OPEN_ONCE_CONFIRM = "Open"
const val OPEN_ONCE_CANCEL = "Cancel"

/** The confirmation shown before a view-once attachment is opened. */
fun openOnceDialog(onOpen: () -> Unit): DialogRequest = DialogRequest(
    title = OPEN_ONCE_TITLE,
    message = OPEN_ONCE_BODY,
    actions = listOf(
        DialogAction(label = OPEN_ONCE_CANCEL, cancel = true),
        DialogAction(label = OPEN_ONCE_CONFIRM, onPress = onOpen),
    ),
)
