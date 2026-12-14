package dev.ppipac.spike.data

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import org.json.JSONObject

/**
 * The slice of `@ppipac/contracts` this spike needs. Parsing is tolerant on
 * purpose: the server adds fields between releases and a missing optional field
 * must not blank a screen.
 */

data class Chat(
    val id: String,
    val title: String,
    val kind: String,
    val unreadCount: Int,
    val muted: Boolean,
    val lastMessageAt: String?,
    val preview: String?,
    val lastMessageId: String?,
    val lastDirection: String?,
)

data class Message(
    val id: String,
    val chatId: String,
    val senderId: String,
    val senderName: String?,
    val direction: String,
    val kind: String,
    val text: String?,
    val timestamp: String,
    val status: String,
    val deleted: Boolean,
    /** The attachment this message carries, null for text and polls. */
    val media: MediaRef? = null,
    val viewOnce: Boolean = false,
    /** The server recorded the single view of view-once media. */
    val viewedAt: String? = null,
    /** Set locally for the optimistic bubble until the server answers. */
    val pending: Boolean = false,
    val failed: Boolean = false,
)

data class MessagePage(
    val messages: List<Message>,
    val hasMore: Boolean,
    val nextCursor: String?,
)

data class Vault(
    val encrypted: Boolean,
    val kdfAlgo: String?,
    val kdfKekSource: String?,
    val saltB64: String?,
    val mCost: Int,
    val tCost: Int,
    val pCost: Int,
    val wrappedDekB64: String?,
    val verifierB64: String?,
)

data class Session(val token: String, val vault: Vault)

internal fun JSONObject.optStringOrNull(name: String): String? {
    if (!has(name) || isNull(name)) return null
    val value = optString(name, "")
    return value.ifEmpty { null }
}

internal fun JSONObject.toVault(): Vault {
    val mode = optString("mode", "plain")
    val kdf = optJSONObject("kdf")
    return Vault(
        encrypted = mode == "encrypted",
        kdfAlgo = kdf?.optStringOrNull("algo"),
        kdfKekSource = kdf?.optStringOrNull("kek_source"),
        saltB64 = kdf?.optStringOrNull("salt_b64"),
        mCost = kdf?.optInt("m_cost", 0) ?: 0,
        tCost = kdf?.optInt("t_cost", 0) ?: 0,
        pCost = kdf?.optInt("p_cost", 0) ?: 0,
        wrappedDekB64 = optStringOrNull("wrapped_dek_b64"),
        verifierB64 = optStringOrNull("verifier_b64"),
    )
}

internal fun JSONObject.toMessage(): Message = Message(
    id = optString("id"),
    chatId = optString("chat_id"),
    senderId = optString("sender_id", ""),
    senderName = optStringOrNull("sender_name"),
    direction = optString("direction", "incoming"),
    kind = optString("kind", "text"),
    text = optStringOrNull("text"),
    timestamp = optString("timestamp", ""),
    status = optString("status", "sent"),
    deleted = optBoolean("deleted", false) || optStringOrNull("deleted_at") != null,
    media = optJSONObject("media")?.toMediaRef(),
    viewOnce = optBoolean("view_once", false),
    viewedAt = optStringOrNull("viewed_at"),
)

internal fun JSONObject.toChat(): Chat = Chat(
    id = optString("id"),
    title = optString("title", "Untitled"),
    kind = optString("kind", "direct"),
    unreadCount = optInt("unread_count", 0),
    muted = optBoolean("muted", false) || optStringOrNull("muted_until") != null,
    lastMessageAt = optStringOrNull("last_message_at"),
    preview = optStringOrNull("last_message_preview"),
    lastMessageId = null,
    lastDirection = null,
)

/* ------------------------------------------------------------------ time */

private val zone: ZoneId get() = ZoneId.systemDefault()
private val clockFormat = DateTimeFormatter.ofPattern("HH:mm")
private val dayFormat = DateTimeFormatter.ofPattern("d MMM")

internal fun parseInstant(raw: String?): Instant? = try {
    if (raw.isNullOrEmpty()) null else Instant.parse(raw)
} catch (_: Exception) {
    null
}

/** Inbox timestamps: the time for today, the date before that. */
internal fun inboxTime(raw: String?): String {
    val instant = parseInstant(raw) ?: return ""
    val at = LocalDateTime.ofInstant(instant, zone)
    return if (at.toLocalDate() == LocalDate.now(zone)) clockFormat.format(at) else dayFormat.format(at)
}

internal fun messageTime(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    return clockFormat.format(LocalDateTime.ofInstant(instant, zone))
}

internal fun dayLabel(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    val date = LocalDateTime.ofInstant(instant, zone).toLocalDate()
    val today = LocalDate.now(zone)
    return when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> dayFormat.format(date)
    }
}

internal fun dayKey(raw: String): String {
    val instant = parseInstant(raw) ?: return raw
    return LocalDateTime.ofInstant(instant, zone).toLocalDate().toString()
}

/**
 * WhatsApp's stand-in for a message that has not arrived, from `format.ts`.
 *
 * Some bridges stored it as a normal text row, which then read as a real
 * bubble and turned up again inside reply quotes. It is not content: it is a
 * wait.
 */
private val WHATSAPP_PLACEHOLDER_TEXTS = setOf(
    "waiting for this message. this may take a while. learn more.",
    "waiting for this message. this may take a while.",
)

internal fun isWhatsAppPlaceholder(text: String?): Boolean {
    if (text == null) return false
    val normalized = text.replace(Regex("\\s+"), " ").trim().lowercase()
    if (normalized.isEmpty()) return false
    return normalized in WHATSAPP_PLACEHOLDER_TEXTS
}

/** `messageSnippet()` from the RN client: what the inbox preview shows. */
internal fun previewOf(message: Message?): String? {
    if (message == null) return null
    if (message.deleted) return "Message deleted"
    val text = message.text?.trim()
    if (!text.isNullOrEmpty()) return text
    return when (message.kind) {
        "image", "sticker" -> "Photo"
        "video" -> "Video"
        "audio", "voice" -> "Audio"
        "document", "file" -> "Document"
        "poll" -> "Poll"
        else -> null
    }
}
