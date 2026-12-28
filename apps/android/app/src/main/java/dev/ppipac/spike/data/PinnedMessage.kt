package dev.ppipac.spike.data

import java.time.Instant

/**
 * Pure helpers for "Pin to chat", ported from
 * `apps/mobile/lib/pinned-message.ts`: eligibility, active-pin filtering,
 * banner cycling, author/snippet resolution, optimistic summaries and error
 * copy. WhatsApp is the only source that can pin today; the server owns the
 * real enforcement (three active pins, timed expiry, admin rights) and the
 * client mirrors the visible rules.
 */

const val PIN_DURATION_24H = 86_400
const val PIN_DURATION_7D = 604_800
const val PIN_DURATION_30D = 2_592_000
const val DEFAULT_PIN_DURATION_SECONDS = PIN_DURATION_7D
const val MAX_PINNED_MESSAGES = 3
private const val MAX_PIN_SNIPPET = 120

data class PinDurationOption(
    val id: String,
    val seconds: Int,
    val label: String,
)

val PIN_DURATION_OPTIONS: List<PinDurationOption> = listOf(
    PinDurationOption("24h", PIN_DURATION_24H, "24 hours"),
    PinDurationOption("7d", PIN_DURATION_7D, "7 days"),
    PinDurationOption("30d", PIN_DURATION_30D, "30 days"),
)

private fun pinTime(value: String?): Long {
    if (value.isNullOrEmpty()) return 0L
    return parseInstant(value)?.toEpochMilli() ?: 0L
}

/** Whether a pin timestamp is still live (null/absent means no expiry). */
fun isPinActive(pinnedUntil: String?, now: Long = System.currentTimeMillis()): Boolean {
    if (pinnedUntil.isNullOrEmpty()) return true
    val until = parseInstant(pinnedUntil)?.toEpochMilli() ?: return true
    return until > now
}

/** Active pinned state on a message row, with the same expiry filter. */
fun isMessagePinned(message: Message?, now: Long = System.currentTimeMillis()): Boolean {
    if (message == null) return false
    if (message.deleted) return false
    if (message.pinnedAt.isNullOrEmpty()) return false
    return isPinActive(message.pinnedUntil, now)
}

/**
 * Whether the action sheet may offer Pin/Unpin for this message: only sources
 * with the `pin` capability, never deleted/system messages, never a local
 * optimistic or failed row.
 */
fun canPinMessage(
    pinCapability: Boolean,
    message: Message?,
): Boolean {
    if (!pinCapability || message == null) return false
    if (message.deleted) return false
    if (message.kind == "system") return false
    if (message.status == "failed" || message.failed) return false
    if (MessageCache.isOptimisticId(message.id)) return false
    return true
}

/** Active pins in display order: newest pin first, at most three. */
fun activePins(
    pins: List<PinnedMessageSummary>?,
    now: Long = System.currentTimeMillis(),
): List<PinnedMessageSummary> {
    if (pins == null) return emptyList()
    return pins
        .filter { it.id.isNotEmpty() && isPinActive(it.pinnedUntil, now) }
        .sortedWith { left, right ->
            val delta = pinTime(right.pinnedAt).compareTo(pinTime(left.pinnedAt))
            if (delta != 0) delta else right.id.compareTo(left.id)
        }
        .take(MAX_PINNED_MESSAGES)
}

/** Cycle the banner index across the active pins, wrapping at both ends. */
fun stepPinIndex(current: Int, count: Int, delta: Int): Int {
    if (count <= 0) return 0
    if (delta == 0) return current.coerceIn(0, count - 1)
    return (((current + delta) % count) + count) % count
}

/** Clamp a remembered banner index after pins disappear or expire. */
fun clampPinIndex(current: Int, count: Int): Int {
    if (count <= 0) return 0
    return current.coerceIn(0, count - 1)
}

data class PinAuthorContext(
    val chatTitle: String,
    val direct: Boolean,
    val selfId: String? = null,
    val names: Map<String, String>? = null,
    val phones: Map<String, String>? = null,
)

/** Resolve who wrote the pinned message, with an honest unknown fallback. */
fun pinAuthorName(pin: PinnedMessageSummary, context: PinAuthorContext): String {
    val senderId = pin.senderId?.trim().orEmpty()
    val selfId = context.selfId?.trim().orEmpty()
    if (senderId.isNotEmpty() && selfId.isNotEmpty() && senderId == selfId) {
        return "You"
    }
    if (senderId.isNotEmpty()) {
        lookupIdentityMap(context.names, senderId)?.let { candidate ->
            validDisplayName(candidate)?.let { return it }
        }
    }
    val stored = validDisplayName(pin.senderName).orEmpty()
    if (stored.isNotEmpty() && (context.direct || stored != context.chatTitle.trim())) {
        return stored
    }
    if (senderId.isNotEmpty()) {
        lookupIdentityMap(context.phones, senderId)?.let { candidate ->
            validPhoneNumberForIdentity(senderId, candidate)?.let { return it }
        }
    }
    if (context.direct) {
        validDisplayName(context.chatTitle)?.let { return it }
    }
    return "Unknown member"
}

/** One-line banner copy: the server snippet, or a neutral fallback. */
fun pinSnippet(pin: PinnedMessageSummary?): String {
    val snippet = pin?.snippet?.trim().orEmpty()
    return if (snippet.isNotEmpty()) snippet else "Message"
}

private fun truncateSnippet(value: String): String? {
    val trimmed = value.replace(Regex("\\s+"), " ").trim()
    if (trimmed.isEmpty()) return null
    if (trimmed.length <= MAX_PIN_SNIPPET) return trimmed
    return trimmed.take(MAX_PIN_SNIPPET) + "…"
}

/** Build the chat-summary row the server would send for a pinned message. */
fun pinnedSummaryForMessage(
    message: Message,
    now: Long = System.currentTimeMillis(),
): PinnedMessageSummary {
    val senderId = message.senderId.trim()
    val senderName = message.senderName?.trim().orEmpty()
    return PinnedMessageSummary(
        id = message.id,
        senderId = senderId.ifEmpty { null },
        senderName = senderName.ifEmpty { null },
        snippet = truncateSnippet(previewOf(message).orEmpty()),
        kind = message.kind,
        pinnedAt = message.pinnedAt ?: Instant.ofEpochMilli(now).toString(),
        pinnedUntil = message.pinnedUntil,
        pinnedBy = message.pinnedBy,
    )
}

private fun comparePinned(a: PinnedMessageSummary, b: PinnedMessageSummary): Int {
    val delta = pinTime(b.pinnedAt).compareTo(pinTime(a.pinnedAt))
    if (delta != 0) return delta
    return b.id.compareTo(a.id)
}

/** Insert/replace one active summary, keeping newest-first and the 3-pin cap. */
fun upsertPinnedSummary(
    pins: List<PinnedMessageSummary>?,
    summary: PinnedMessageSummary,
    now: Long = System.currentTimeMillis(),
): List<PinnedMessageSummary> {
    val rest = (pins ?: emptyList()).filter {
        it.id != summary.id && isPinActive(it.pinnedUntil, now)
    }
    if (!isPinActive(summary.pinnedUntil, now)) return rest
    return (listOf(summary) + rest).sortedWith(::comparePinned).take(MAX_PINNED_MESSAGES)
}

/** Remove one pin from the summary list. */
fun removePinnedSummary(
    pins: List<PinnedMessageSummary>?,
    messageId: String,
): List<PinnedMessageSummary> = (pins ?: emptyList()).filter { it.id != messageId }

private fun sameSummary(left: PinnedMessageSummary, right: PinnedMessageSummary): Boolean =
    left == right

/**
 * Apply a `message.updated` pin change to the chat's summary list. Returns the
 * original list reference when nothing changed.
 */
fun pinsAfterMessageUpdate(
    pins: List<PinnedMessageSummary>?,
    message: Message,
    now: Long = System.currentTimeMillis(),
): List<PinnedMessageSummary>? {
    val current = pins ?: emptyList()
    if (message.deleted) {
        if (current.none { it.id == message.id }) return pins
        return removePinnedSummary(current, message.id)
    }
    if (isMessagePinned(message, now)) {
        val summary = pinnedSummaryForMessage(message, now)
        val existing = current.firstOrNull { it.id == message.id }
        if (existing != null && sameSummary(existing, summary)) return pins
        return upsertPinnedSummary(current, summary, now)
    }
    if (current.none { it.id == message.id }) return pins
    return removePinnedSummary(current, message.id)
}

/** Copy for a refused pin/unpin, mapped from the server error codes. */
fun pinErrorMessage(cause: Any?, unpin: Boolean = false): String {
    val fallback = if (unpin) "The message could not be unpinned." else "The message could not be pinned."
    val status: Int?
    val code: String
    when (cause) {
        is ApiException -> {
            status = cause.status
            code = cause.code.trim().lowercase()
        }
        is Map<*, *> -> {
            status = (cause["status"] as? Number)?.toInt()
            code = (cause["code"] as? String)?.trim()?.lowercase().orEmpty()
        }
        else -> {
            status = null
            code = ""
        }
    }
    if (cause is ApiException || cause is Map<*, *>) {
        if (status == 0) {
            return if (code == "timeout") "The server did not answer in time." else "The server cannot be reached."
        }
        when (code) {
            "pin_limit" -> return "A chat can have at most 3 pinned messages."
            "forbidden", "pin_failed" -> return "Only a WhatsApp group admin can pin this message."
            "unsupported_capability" -> return "Pinning isn't available for this chat."
            "bad_request" -> return "This message can't be pinned."
        }
        when (status) {
            401 -> return "Your session has ended. Sign in again."
            403 -> return "Only a WhatsApp group admin can pin this message."
            404, 410 -> return "That pinned message is no longer available."
            409 -> return "That action conflicts with the current state."
            422 -> return "Pinning isn't available for this chat."
            423 -> return "The vault is locked. Unlock to continue."
            502 -> return "The bridge for this source is not reachable."
            else -> return fallback
        }
    }
    if (cause is Throwable) {
        val message = cause.message?.trim().orEmpty()
        if (message.isNotEmpty()) return message
    }
    return fallback
}
