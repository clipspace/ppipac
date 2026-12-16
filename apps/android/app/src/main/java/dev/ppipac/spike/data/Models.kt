package dev.ppipac.spike.data

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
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
    /**
     * What the row's preview mark needs from the last message
     * (`previewSemantics` in `lib/chat-preview.ts`). Defaults keep older
     * callers (demo data, a cache written before v3) compiling and honest:
     * no mark when the facts are unknown.
     */
    val lastKind: String? = null,
    val lastMediaKind: String? = null,
    val lastHasPoll: Boolean = false,
    val lastStatus: String? = null,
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
    /**
     * Resolved `@` mentions stored with the message. Only the inbox preview
     * reads them for now; the chat text and composer are row 49.
     */
    val mentions: List<MentionRef> = emptyList(),
    /**
     * The poll's question, for the inbox preview's `Poll: …` label. The poll
     * itself (totals, votes, capability flags) is row 21.
     */
    val pollQuestion: String? = null,
    /**
     * Why the attachment is missing (`raw_metadata`), for the bubble's
     * placeholder. Null when the bridge stored no explanation.
     */
    val mediaUnavailable: MediaUnavailableMeta? = null,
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
    mentions = optJSONArray("mentions")?.let { array ->
        buildList {
            for (index in 0 until array.length()) {
                val ref = array.optJSONObject(index) ?: continue
                val token = ref.optStringOrNull("token") ?: continue
                val name = ref.optStringOrNull("name") ?: continue
                add(MentionRef(token, name))
            }
        }
    } ?: emptyList(),
    pollQuestion = optJSONObject("poll")?.optStringOrNull("question"),
    mediaUnavailable = optJSONObject("raw_metadata")?.let { raw ->
        MediaUnavailableMeta(
            reason = raw.optStringOrNull("media_unavailable_reason"),
            // RN tests `typeof … === "number"`: a string is ignored.
            sizeBytes = (raw.opt("media_unavailable_size") as? Number)?.toDouble(),
        )
    }?.takeIf { it.reason != null || it.sizeBytes != null },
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
private val dayYearFormat = DateTimeFormatter.ofPattern("d MMM yyyy")
private val shortWeekdayFormat = DateTimeFormatter.ofPattern("EEE")
private val longDayFormat = DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.UK)
private val longDayYearFormat = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.UK)

internal fun parseInstant(raw: String?): Instant? = try {
    if (raw.isNullOrEmpty()) null else Instant.parse(raw)
} catch (_: Exception) {
    null
}

/**
 * Inbox timestamps, as `formatRelativeTime` in `lib/format.ts`: the clock for
 * today, "Yesterday", the short weekday within a week, then the date (with the
 * year only outside the current one).
 */
internal fun inboxTime(raw: String?, now: Instant = Instant.now()): String {
    val instant = parseInstant(raw) ?: return ""
    val at = LocalDateTime.ofInstant(instant, zone)
    val today = LocalDateTime.ofInstant(now, zone)
    val date = at.toLocalDate()
    if (date == today.toLocalDate()) return clockFormat.format(at)
    if (date == today.toLocalDate().minusDays(1)) return "Yesterday"
    // RN measures the week branch in elapsed milliseconds, not calendar days.
    val days = (now.toEpochMilli() - instant.toEpochMilli()) / 86_400_000L
    if (days in 0..6) return shortWeekdayFormat.format(at)
    return if (date.year == today.year) dayFormat.format(at) else dayYearFormat.format(at)
}

/** The unread pill's cap, as `chat-row.tsx`: the count up to 99, then `99+`. */
internal fun unreadBadgeLabel(count: Int): String = if (count > 99) "99+" else count.toString()

internal fun messageTime(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    return clockFormat.format(LocalDateTime.ofInstant(instant, zone))
}

/** `formatDayLabel`: Today, Yesterday, else the long date in the RN locale. */
internal fun dayLabel(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    val date = LocalDateTime.ofInstant(instant, zone).toLocalDate()
    val today = LocalDate.now(zone)
    return when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> (if (date.year == today.year) longDayFormat else longDayYearFormat).format(date)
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

/**
 * Old bridges turned WhatsApp's duplicate reaction copies into `system` rows,
 * so those rows can be just an emoji and a timestamp. From `format.ts`: a real
 * system notice is a sentence, an emoji-only row is noise.
 */
internal fun isReactionOnlyText(text: String?): Boolean {
    if (text == null) return false
    val trimmed = text.trim()
    if (trimmed.isEmpty()) return false
    val points = trimmed.codePoints().toArray()
    if (points.size > 8) return false
    var hasEmoji = false
    for (point in points) {
        val emoji = point in 0x1f000..0x1faff ||
            point in 0x2600..0x27bf ||
            point in 0x2b00..0x2bff ||
            point == 0x2764 ||
            point == 0x00a9 ||
            point == 0x00ae
        val joiner = point == 0xfe0f ||
            point == 0xfe0e ||
            point == 0x200d ||
            point == 0x20e3 ||
            point in 0x1f3fb..0x1f3ff ||
            point in 0xe0020..0xe007f
        if (emoji) {
            hasEmoji = true
        } else if (!joiner) {
            return false
        }
    }
    return hasEmoji
}

/**
 * `messageSnippet()` from the RN client: what the inbox preview shows.
 *
 * Null means "no snippet" (RN returns an empty string); the caller falls back
 * to the server's stored preview through [chatPreview].
 */
internal fun previewOf(message: Message?): String? {
    if (message == null) return null
    if (message.deleted) return "Message deleted"
    val text = message.text
    if (message.kind == "system") {
        if (text.isNullOrEmpty()) return ""
        if (isReactionOnlyText(text)) return ""
        return if (isWhatsAppPlaceholder(text)) "Message hasn't arrived" else text
    }
    if (!text.isNullOrEmpty() && isWhatsAppPlaceholder(text)) return "Message hasn't arrived"
    message.pollQuestion?.let { return "Poll: $it" }
    val media = message.media?.let { mediaKindLabel(it.kind) }
    if (message.viewOnce && media != null) return "View-once ${media.lowercase()}"
    // Persisted mention names resolve the preview even when the member list is
    // not loaded; an unknown token degrades to a short honest form.
    val names = mentionIndexFromRefs(message.mentions)
    if (!text.isNullOrEmpty() && media != null) {
        return "$media: ${mentionSnippet(text, names)}"
    }
    if (!text.isNullOrEmpty()) return mentionSnippet(text, names)
    return media ?: "Message"
}

/**
 * `chatPreview()` from the RN client: the computed snippet wins, the server's
 * stored preview is the fallback, and an old reaction-only preview is noise.
 */
internal fun chatPreview(preview: String?, last: Message?): String {
    val snippet = previewOf(last)
    if (!snippet.isNullOrEmpty()) return snippet
    if (!preview.isNullOrEmpty() && !isReactionOnlyText(preview)) return preview
    return "No messages yet"
}

/**
 * `initials()` from `lib/format.ts`: a phone number keeps its last two
 * digits, one word its first letter, a name the first letters of two words.
 */
internal fun initials(name: String): String {
    val trimmed = name.trim()
    if (trimmed.isEmpty()) return "?"
    val compact = trimmed.replace(Regex("[\\s().-]"), "")
    if (compact.matches(Regex("^\\+\\d+$"))) return compact.takeLast(2)
    val words = trimmed.split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.size == 1) return words[0].take(1).uppercase()
    return (words[0].take(1) + words[1].take(1)).uppercase()
}

/**
 * WhatsApp gives every contact a stable colour so initials are recognisable
 * without a photo. From `colorForKey()`: the key is the remote id, not the
 * display name, so renaming someone does not change their colour. The hash is
 * JS's 32-bit FNV-1a, so it wraps exactly like `Math.imul`.
 */
private val AVATAR_COLORS = listOf(
    "#E4B363", "#8FBF9F", "#88AEDB", "#C29AD6",
    "#DF9A9A", "#76C7BE", "#CBB07A", "#A3A0DE",
)

internal fun colorForKey(key: String): String {
    var hash = 0x811C9DC5.toInt()
    for (character in key) {
        hash = hash xor character.code
        hash *= 16_777_619
    }
    return AVATAR_COLORS[((hash.toLong() and 0xFFFF_FFFFL) % AVATAR_COLORS.size).toInt()]
}

/** `truncate()` from `lib/format.ts`: cut to [max] and mark the cut with `…`. */
internal fun truncate(text: String, max: Int): String {
    if (max <= 0) return ""
    if (text.length <= max) return text
    return text.take(max - 1).trimEnd() + "…"
}
