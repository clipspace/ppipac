package dev.ppipac.spike.data

/**
 * Which export actions a photo may offer, from `apps/mobile/lib/media-actions.ts`.
 *
 * View-once is the only interesting case: before the one view is spent there is
 * nothing to export; after it, export follows `archive.keep_view_once`. A
 * deleted photo is only readable once its archived copy was revealed.
 */
data class MediaExportInput(
    val hasMedia: Boolean,
    val kind: String,
    val viewOnce: Boolean,
    val viewed: Boolean,
    val opened: Boolean,
    val revealed: Boolean,
    val deleted: Boolean,
    val keepViewOnce: Boolean,
)

fun mediaExportable(input: MediaExportInput): Boolean {
    if (!input.hasMedia) return false
    if (input.viewOnce) {
        if (input.revealed) return true
        if (!input.viewed && !input.opened) return false
        return input.keepViewOnce
    }
    if (input.deleted && !input.revealed) return false
    return true
}

fun exportReveal(input: MediaExportInput): Boolean {
    if (!mediaExportable(input)) return false
    if (input.revealed) return true
    if (input.viewOnce) return input.viewed || input.opened
    return false
}

/**
 * Whether the viewer should say the server keeps an archived copy of a
 * view-once item: only when `keep_view_once` is on and the item was actually
 * viewed/opened or explicitly revealed.
 */
fun showsKeptViewOnceCopy(
    viewOnce: Boolean,
    viewed: Boolean,
    opened: Boolean,
    revealed: Boolean,
    keepViewOnce: Boolean,
): Boolean {
    if (!viewOnce || !keepViewOnce) return false
    return viewed || opened || revealed
}

fun showsKeptViewOnceCopy(input: MediaExportInput): Boolean =
    showsKeptViewOnceCopy(
        viewOnce = input.viewOnce,
        viewed = input.viewed,
        opened = input.opened,
        revealed = input.revealed,
        keepViewOnce = input.keepViewOnce,
    )

fun canSave(input: MediaExportInput): Boolean = mediaExportable(input)

fun canShare(input: MediaExportInput): Boolean = mediaExportable(input)

/**
 * Whether writing to the gallery still needs a runtime permission prompt,
 * from `lib/auto-save.ts`. expo-media-library's legacy factory is used below
 * Android 11 (API 30), so Android 10 (API 29) still needs the prompt while
 * Android 11+ writes through MediaStore without one.
 */
fun galleryPermissionRequired(os: String, version: Int?): Boolean {
    if (os == "web") return false
    if (os == "android" && version != null && version >= 30) return false
    return true
}
