//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.util

import dev.ppipac.android.data.api.Message
import dev.ppipac.android.data.api.Reaction
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

data class ReactionChip(val emoji: String, val count: Int, val mine: Boolean)

/** Group reactions by emoji. The server keeps one reaction per sender. */
fun summarizeReactions(reactions: List<Reaction>, currentUserId: String): List<ReactionChip> {
    val grouped = linkedMapOf<String, MutableList<Reaction>>()
    for (reaction in reactions) {
        if (reaction.emoji.isBlank()) continue
        grouped.getOrPut(reaction.emoji) { mutableListOf() }.add(reaction)
    }
    return grouped.map { (emoji, entries) ->
        ReactionChip(
            emoji = emoji,
            count = entries.size,
            mine = entries.any { it.senderId == currentUserId },
        )
    }
}

fun myReaction(message: Message, userId: String): String? =
    message.reactions.lastOrNull { it.senderId == userId }?.emoji

/** Short preview text, deliberately matching the mobile client's vocabulary. */
fun messageSnippet(message: Message): String {
    if (message.deleted) return "Message deleted"
    val text = message.text?.takeIf { it.isNotBlank() }
    if (text != null) return text
    return when (message.kind) {
        "image" -> "Photo"
        "video" -> "Video"
        "audio", "voice" -> "Audio"
        "document" -> "Document"
        "sticker" -> "Sticker"
        "poll" -> "Poll"
        "call" -> "Call"
        "system" -> "System"
        else -> "Message"
    }
}

private val timeFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault())
private val weekdayFormatter = DateTimeFormatter.ofPattern("EEE", Locale.getDefault())
private val dateFormatter = DateTimeFormatter.ofPattern("d MMM", Locale.getDefault())

/** Compact timestamp for the chat list. */
fun formatChatTime(iso: String?, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
    if (iso.isNullOrBlank()) return ""
    val instant = parseInstant(iso) ?: return ""
    val date = instant.atZone(zone).toLocalDate()
    val today = now.atZone(zone).toLocalDate()
    return when {
        date == today -> timeFormatter.format(instant.atZone(zone))
        date == today.minusDays(1) -> "Yesterday"
        date.isAfter(today.minusDays(7)) -> weekdayFormatter.format(date)
        else -> dateFormatter.format(date)
    }
}

fun formatMessageTime(iso: String, zone: ZoneId = ZoneId.systemDefault()): String {
    val instant = parseInstant(iso) ?: return ""
    return timeFormatter.format(instant.atZone(zone))
}

fun isSameDay(iso: String, other: LocalDate, zone: ZoneId = ZoneId.systemDefault()): Boolean {
    val instant = parseInstant(iso) ?: return false
    return instant.atZone(zone).toLocalDate() == other
}

private fun parseInstant(value: String): Instant? = runCatching { Instant.parse(value) }.getOrNull()
