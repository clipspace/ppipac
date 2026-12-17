package dev.ppipac.spike.data

/**
 * Stable per-person sender-name inks for group bubbles, from
 * `lib/sender-color.ts`. The key is the remote id, not the display name, so
 * renaming a contact never repaints them; the hash is the same 32-bit FNV-1a
 * `colorForKey` uses, so avatar and name colours always agree.
 */
internal enum class SenderScheme { Dark, Light }

internal const val SENDER_COLOR_SLOTS = 8

private val SENDER_NAME_PALETTE_DARK = listOf(
    "#E4B363",
    "#8FBF9F",
    "#88AEDB",
    "#C29AD6",
    "#DF9A9A",
    "#76C7BE",
    "#CBB07A",
    "#A3A0DE",
)

private val SENDER_NAME_PALETTE_LIGHT = listOf(
    "#0B6E51",
    "#9C3D8F",
    "#0E5E9B",
    "#7A4E2D",
    "#A03D3D",
    "#2F6B4F",
    "#5C4B8A",
    "#8A5A16",
)

internal fun senderNamePalette(scheme: SenderScheme): List<String> =
    if (scheme == SenderScheme.Light) SENDER_NAME_PALETTE_LIGHT else SENDER_NAME_PALETTE_DARK

/** The palette slot for one sender id; stable for the id's whole life. */
internal fun senderColorIndex(senderId: String): Int =
    ((fnv1a(senderId).toLong() and 0xFFFF_FFFFL) % SENDER_COLOR_SLOTS).toInt()

/**
 * Sender-name ink for one scheme. An empty or whitespace-only id (a 1:1 chat
 * or an unattributed row) keeps `fallback`, the mode's own sender token.
 */
internal fun senderColor(
    senderId: String?,
    scheme: SenderScheme,
    fallback: String,
): String {
    val id = senderId?.trim().orEmpty()
    if (id.isEmpty()) return fallback
    val palette = senderNamePalette(scheme)
    return palette[senderColorIndex(id) % palette.size]
}
