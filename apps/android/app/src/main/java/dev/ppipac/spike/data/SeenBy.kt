package dev.ppipac.spike.data

import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Who read an outgoing group message, translated from `lib/seen-by.ts` (and
 * the `formatPhone` / `formatFullTimestamp` helpers of `lib/format.ts`).
 *
 * Pure rules only: the bubble and the reader sheet own the drawing.
 */

/** What a reader with no name and no phone fallback is called. Never the LID. */
const val UNKNOWN_READER = "Someone"

/** Names shown before the summary switches to "and N others". */
const val SEEN_BY_NAMES = 3

/**
 * A reader's label: the resolved name, then the phone number for a phone JID,
 * then a neutral "Someone". A LID is an identifier, not a person, so it is
 * never printed.
 *
 * `readerLabel()` in `lib/seen-by.ts`.
 */
fun readerLabel(reader: MessageRead): String {
    val name = reader.name?.trim()
    if (!name.isNullOrEmpty()) return name
    val token = reader.remoteId.substringBefore('@').substringBefore(':')
    if (reader.remoteId.endsWith("@s.whatsapp.net") && token.isNotEmpty() && token.all { it.isDigit() }) {
        return formatPhone("+$token")
    }
    return UNKNOWN_READER
}

/**
 * The line under an outgoing group bubble:
 * `Seen by Ina, Adam, Áďa and 21 others`. Null when WhatsApp sent no reader
 * identities, so the UI says nothing instead of "Seen by 0".
 *
 * `seenBySummary()` in `lib/seen-by.ts`; the tail past [maxNames] is a count,
 * not a name.
 */
fun seenBySummary(readers: List<MessageRead>, maxNames: Int = SEEN_BY_NAMES): String? {
    if (readers.isEmpty()) return null
    val labels = readers.map(::readerLabel)
    val shown = labels.take(maxOf(1, maxNames))
    val others = labels.size - shown.size
    if (others > 0) {
        val noun = if (others == 1) "other" else "others"
        return "Seen by ${shown.joinToString(", ")} and $others $noun"
    }
    val joined = if (shown.size == 1) {
        shown[0]
    } else {
        shown.dropLast(1).joinToString(", ") + " and " + shown.last()
    }
    return "Seen by $joined"
}

/**
 * The `Seen by` line of one bubble: only an outgoing group message that was
 * actually read gets one. A 1:1 keeps the ticks, an incoming bubble has nobody
 * to list, and a delivered-only bubble never turns a delivery ack into
 * "Seen by"; with no readers it returns null rather than claiming "Seen by 0".
 *
 * `seenBy` in `components/message-row.tsx`.
 */
fun seenByForMessage(message: Message, direct: Boolean): String? {
    if (message.direction != "outgoing") return null
    if (direct) return null
    if (message.status != "read") return null
    return seenBySummary(message.reads)
}

/**
 * The id of the newest outgoing message that carries a reader list from a real
 * read, as `latestSeenByMessageId()` in `lib/seen-by.ts`. Beeper semantics: the
 * `Seen by` line belongs only to the latest own message with receipts, never
 * to every bubble above it. A delivered-only message (or one whose stale
 * readers came from a delivery ack) never qualifies. Direct chats never show
 * the line.
 *
 * RN walks its newest-first thread and stops at the first match; the Kotlin
 * log is chronological (oldest first), so the walk starts at the tail.
 */
fun latestSeenByMessageId(
    messages: List<Message>,
    direct: Boolean = false,
): String? {
    if (direct) return null
    for (message in messages.asReversed()) {
        if (message.direction != "outgoing") continue
        if (message.status != "read") continue
        if (message.reads.isEmpty()) continue
        return message.id
    }
    return null
}

/**
 * `formatPhone()` in `lib/format.ts`: a plausible international number gets
 * grouped digits (US, UK and DE have their own shapes), anything else is
 * returned unchanged.
 */
fun formatPhone(value: String): String {
    val compact = value.replace(Regex("[\\s().-]"), "")
    if (!Regex("^\\+\\d{8,15}$").matches(compact)) return value
    val digits = compact.substring(1)
    if (digits.length == 11 && digits.startsWith("1")) {
        return "+1 (${digits.substring(1, 4)}) ${digits.substring(4, 7)}-${digits.substring(7)}"
    }
    if (digits.length == 12 && digits.startsWith("44")) {
        return "+44 ${digits.substring(2, 6)} ${digits.substring(6)}"
    }
    if (digits.length == 12 && digits.startsWith("49")) {
        return "+49 ${digits.substring(2, 5)} ${digits.substring(5)}"
    }
    val countryLength = minOf(3, maxOf(1, digits.length - 9))
    val rest = digits.substring(countryLength)
    return "+${digits.take(countryLength)} ${rest.chunked(3).joinToString(" ")}"
}

private val fullStampFormat: DateTimeFormatter =
    DateTimeFormatter.ofPattern("d MMMM yyyy, HH:mm", Locale.UK)

/**
 * `formatFullTimestamp()` in `lib/format.ts`: the day, long month, year, hour
 * and minute of a stamp in the device zone. Empty for an unparseable one, as
 * RN's `toDate()` returns null.
 */
fun formatFullTimestamp(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    return fullStampFormat.format(LocalDateTime.ofInstant(instant, ZoneId.systemDefault()))
}
