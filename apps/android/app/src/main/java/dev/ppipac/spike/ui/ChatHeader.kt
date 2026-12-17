package dev.ppipac.spike.ui

/**
 * The chat header's subtitle, from `headerSubtitle` in
 * `app/(app)/chat/[id].tsx`: in a group it says how many members the chat has,
 * in a 1:1 it says whether the other side is there (typing first, then
 * presence).
 *
 * RN falls back to the chat's source label when nothing better is known; the
 * port has no source labels yet (row 43), so [fallback] is the connection line
 * it already drew. A group whose bridge reports no members (`mentions` off)
 * keeps that fallback instead of claiming "0 members".
 *
 * Presence is assumed to be a capability of the source, as WhatsApp advertises
 * it; the capability matrix is row 43. An empty presence map reads as offline,
 * exactly like `realtime.presence[chatId] ?? false`.
 */
internal fun chatSubtitle(
    direct: Boolean,
    participantCount: Int,
    typing: Boolean,
    online: Boolean,
    fallback: String,
): String {
    if (!direct) {
        if (participantCount <= 0) return fallback
        return "$participantCount ${if (participantCount == 1) "member" else "members"}"
    }
    return when {
        typing -> "typing"
        online -> "online"
        else -> "offline"
    }
}
