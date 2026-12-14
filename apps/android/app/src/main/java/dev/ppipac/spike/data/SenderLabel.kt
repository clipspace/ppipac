package dev.ppipac.spike.data

/**
 * Who wrote a bubble, from `lib/sender-label.ts`.
 *
 * A group JID is a chat, never a person. Older bridge builds fell back to the
 * chat id when a payload carried no `key.participant`, so those rows were
 * stored with the *group* as both sender id and sender name. The row alone
 * cannot say who really wrote it, so the port shows an honest placeholder
 * instead of repeating the group title on every bubble and stacking unrelated
 * people into one sender block.
 */
internal const val UNKNOWN_MEMBER = "Unknown member"

/**
 * Participant id → label, from group metadata. The port still has no member
 * list (row 6), so callers pass nothing until that row lands; the label then
 * falls back to the stored name, exactly as RN does before the list loads.
 */
internal typealias SenderNames = Map<String, String>

/** The name printed above a group bubble. */
internal fun senderLabel(
    message: Message,
    chatTitle: String,
    direct: Boolean,
    names: SenderNames = emptyMap(),
): String {
    if (message.direction == "outgoing") return "You"
    val senderId = message.senderId.trim()
    val known = names[senderId]?.trim().orEmpty()
    if (known.isNotEmpty()) return known
    val stored = message.senderName?.trim().orEmpty()
    // A group row whose name equals the chat title is the leaked subject.
    if (stored.isNotEmpty() && (direct || stored != chatTitle.trim())) return stored
    return if (direct) chatTitle else UNKNOWN_MEMBER
}

/**
 * Identity used to decide when consecutive bubbles share one sender block.
 *
 * Keyed by the resolved label, not the stored id: rows written by the older
 * bridge share the group JID, so the id alone would merge every member of the
 * group into a single block. A direct chat keeps its id, because two unrelated
 * people can never share one.
 */
internal fun senderKey(
    message: Message,
    chatTitle: String,
    direct: Boolean,
    names: SenderNames = emptyMap(),
): String {
    if (direct) return message.senderId.trim()
    return senderLabel(message, chatTitle, direct, names)
}
