package dev.ppipac.spike.data

import java.util.Locale

/**
 * Who wrote a bubble, from `apps/mobile/lib/sender-label.ts`.
 *
 * A group JID is a chat, never a person. Older bridge builds fell back to the
 * chat id when a payload carried no `key.participant`, so those rows were
 * stored with the *group* as both sender id and sender name. The row alone
 * cannot say who really wrote it, so the port shows an honest placeholder
 * instead of repeating the group title on every bubble and stacking unrelated
 * people into one sender block.
 */

internal const val UNKNOWN_MEMBER = "Unknown member"
internal const val SENDER_SOMEONE = "Someone"
private const val CONVERSATION_FALLBACK = "Conversation"

private val GROUP_JID = Regex("@(g\\.us|newsletter)$", RegexOption.IGNORE_CASE)
private val PERSON_JID = Regex("@(s\\.whatsapp\\.net|lid|hosted\\.lid|hosted|c\\.us)$", RegexOption.IGNORE_CASE)
private val PHONE_NUMBER_JID = Regex("@(s\\.whatsapp\\.net|c\\.us)$", RegexOption.IGNORE_CASE)
private val LID_SUFFIX = Regex("@lid$", RegexOption.IGNORE_CASE)

/** True for a WhatsApp group or channel id. */
fun isGroupJid(value: String): Boolean = GROUP_JID.containsMatchIn(value.trim())

/** True when `value` can name one person. */
fun isPersonJid(value: String): Boolean = PERSON_JID.containsMatchIn(value.trim())

/** Participant/contact id or alias -> valid saved or member name/phone. */
data class SenderContext(
    val chatTitle: String,
    val direct: Boolean,
    val names: Map<String, String> = emptyMap(),
    val phones: Map<String, String> = emptyMap(),
)

private fun digits(value: String): String = buildString {
    for (ch in value) if (ch in '0'..'9') append(ch)
}

private fun jidUserDigits(value: String): String {
    val at = value.indexOf('@')
    return digits(if (at >= 0) value.substring(0, at) else value)
}

private fun storedName(message: Message, context: SenderContext): String {
    val name = validDisplayName(message.senderName) ?: ""
    if (name.isEmpty()) return ""
    if (!context.direct && name == context.chatTitle.trim()) return ""
    val senderId = message.senderId.trim()
    if (LID_SUFFIX.containsMatchIn(senderId) && digits(name) == jidUserDigits(senderId)) return ""
    return name
}

fun senderLabel(message: Message, context: SenderContext): String {
    if (message.direction == "outgoing") return "You"
    val senderId = message.senderId.trim()
    val known = validDisplayName(lookupIdentityMap(context.names, senderId))
    if (known != null) return known
    val stored = storedName(message, context)
    if (stored.isNotEmpty()) return stored
    val phone = validPhoneNumber(lookupIdentityMap(context.phones, senderId))
    if (phone != null) return phone
    if (context.direct) {
        val title = validDisplayName(context.chatTitle)
        if (title != null && title != CONVERSATION_FALLBACK) return title
        val derived = senderPhone(senderId)
        if (derived != null) return derived
        return SENDER_SOMEONE
    }
    return UNKNOWN_MEMBER
}

/** Compatibility call shape: `chatTitle`/`direct` plus optional directory maps. */
fun senderLabel(
    message: Message,
    chatTitle: String,
    direct: Boolean,
    names: Map<String, String> = emptyMap(),
    phones: Map<String, String> = emptyMap(),
): String = senderLabel(message, SenderContext(chatTitle, direct, names, phones))

/** The number a sender actually shared, formatted, or null. */
fun senderPhone(
    senderId: String,
    participant: ChatParticipant? = null,
    contactPhone: String? = null,
): String? {
    val id = senderId.trim()
    if (id.isEmpty()) return null
    if (PHONE_NUMBER_JID.containsMatchIn(id)) {
        val user = jidUserDigits(id)
        return if (user.isNotEmpty()) formatPhone("+$user") else null
    }
    if (!id.contains('@')) {
        phoneFromIdentity(id)?.let { return it }
    }
    val shared = validPhoneNumber(participant?.phoneNumber)
    val fallback = validPhoneNumber(contactPhone)
    if (LID_SUFFIX.containsMatchIn(id)) {
        val lid = jidUserDigits(id)
        if (shared != null && digits(shared) != lid) return shared
        if (fallback != null && digits(fallback) != lid) return fallback
        return null
    }
    if (shared != null) return shared
    return fallback
}

data class SenderProfile(
    val name: String,
    val phone: String?,
    val admin: String?,
)

/** Everything the sender profile sheet can honestly say about one author. */
fun senderProfile(input: SenderProfileInput): SenderProfile {
    val senderId = input.senderId.trim()
    val phone = senderPhone(senderId, input.participant, input.contactPhone)
    val contactName = validDisplayName(input.contactName) ?: ""
    val participantName = validDisplayName(input.participant?.name) ?: ""
    var stored = validDisplayName(input.senderName) ?: ""
    if (stored.isNotEmpty() && stored == input.chatTitle.trim()) stored = ""
    if (stored.isNotEmpty() && LID_SUFFIX.containsMatchIn(senderId) && digits(stored) == jidUserDigits(senderId)) {
        stored = ""
    }
    val name = listOf(contactName, participantName, stored, phone ?: "").firstOrNull { it.isNotEmpty() }
        ?: UNKNOWN_MEMBER
    return SenderProfile(name = name, phone = phone, admin = input.participant?.admin)
}

data class SenderProfileInput(
    val senderId: String,
    val senderName: String? = null,
    val chatTitle: String,
    val participant: ChatParticipant? = null,
    val contactName: String? = null,
    val contactPhone: String? = null,
)

/**
 * Identity used to decide when consecutive bubbles share one sender block.
 * Keyed by the resolved label, not the stored id; a direct chat keeps its id.
 */
fun senderKey(message: Message, context: SenderContext): String {
    if (context.direct) return message.senderId.trim()
    return senderLabel(message, context)
}

fun senderKey(
    message: Message,
    chatTitle: String,
    direct: Boolean,
    names: Map<String, String> = emptyMap(),
    phones: Map<String, String> = emptyMap(),
): String = senderKey(message, SenderContext(chatTitle, direct, names, phones))

/** True when the row should draw a sender avatar at all. */
fun hasSenderIdentity(message: Message): Boolean {
    if (message.direction == "outgoing") return false
    return isPersonJid(message.senderId)
}
