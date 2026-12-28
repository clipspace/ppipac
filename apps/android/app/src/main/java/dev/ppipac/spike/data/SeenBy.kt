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

/** Participant/contact display fallbacks for readers without a server name. */
data class ReaderLookup(
    val names: Map<String, String> = emptyMap(),
    val phones: Map<String, String> = emptyMap(),
)

/** Options of `seenBySummary` / the bubble's seen-by line. */
data class SeenByOptions(
    val names: Map<String, String> = emptyMap(),
    val phones: Map<String, String> = emptyMap(),
    /** Own account identities; never listed as readers. */
    val selfIds: List<String> = emptyList(),
    val maxNames: Int = SEEN_BY_NAMES,
)

private fun readTime(value: String?): Long? {
    if (value.isNullOrEmpty()) return null
    return parseInstant(value)?.toEpochMilli()
}

/** `identityDigits()` in `lib/seen-by.ts`: the user part, ASCII digits only. */
private fun identityDigits(value: String): String {
    val user = value.substringBefore('@').substringBefore(':')
    return buildString {
        for (ch in user) if (ch in '0'..'9') append(ch)
    }
}

/**
 * Whether a reader row is the signed-in account itself. Matching is by exact
 * id or by the digits of a JID/phone, so a LID/PN spelling of our own number
 * cannot slip into the "Seen by" list.
 */
fun isSelfReader(reader: MessageRead, selfIds: List<String>?): Boolean {
    if (selfIds.isNullOrEmpty()) return false
    val remoteId = reader.remoteId.trim()
    if (remoteId.isEmpty()) return true
    val remoteLower = remoteId.lowercase(Locale.ROOT)
    val remoteDigits = identityDigits(remoteId)
    return selfIds.any { selfId ->
        val candidate = selfId.trim()
        if (candidate.isEmpty()) return@any false
        if (candidate.lowercase(Locale.ROOT) == remoteLower) return@any true
        val candidateDigits = identityDigits(candidate)
        candidateDigits.isNotEmpty() && candidateDigits == remoteDigits
    }
}

/**
 * Honest, display-ready reader rows: drop malformed/self rows, collapse
 * duplicate `remote_id`s (newest `read_at` wins, a missing name is filled from
 * the newer row), and sort oldest-first when timestamps are available so
 * partial live receipts and a refreshed DTO produce the same summary order.
 */
fun normalizeReaders(
    readers: List<MessageRead>?,
    selfIds: List<String> = emptyList(),
): List<MessageRead> {
    if (readers.isNullOrEmpty()) return emptyList()
    data class Entry(val reader: MessageRead, val index: Int)

    val byId = LinkedHashMap<String, Entry>()
    readers.forEachIndexed { index, reader ->
        val remoteId = reader.remoteId.trim()
        if (remoteId.isEmpty()) return@forEachIndexed
        val trimmed = if (remoteId == reader.remoteId) reader else reader.copy(remoteId = remoteId)
        if (isSelfReader(trimmed, selfIds)) return@forEachIndexed
        val existing = byId[remoteId]
        if (existing == null) {
            byId[remoteId] = Entry(trimmed, index)
            return@forEachIndexed
        }
        val existingAt = readTime(existing.reader.readAt)
        val nextAt = readTime(trimmed.readAt)
        if (nextAt != null && (existingAt == null || nextAt > existingAt)) {
            byId[remoteId] = Entry(
                trimmed.copy(name = trimmed.name ?: existing.reader.name),
                existing.index,
            )
        } else if (existing.reader.name.isNullOrEmpty() && !trimmed.name.isNullOrEmpty()) {
            byId[remoteId] = Entry(
                existing.reader.copy(name = trimmed.name),
                existing.index,
            )
        }
    }
    return byId.values
        .sortedWith { left, right ->
            val leftAt = readTime(left.reader.readAt)
            val rightAt = readTime(right.reader.readAt)
            when {
                leftAt != null && rightAt != null && leftAt != rightAt -> leftAt.compareTo(rightAt)
                leftAt != null && rightAt == null -> -1
                leftAt == null && rightAt != null -> 1
                else -> left.index.compareTo(right.index)
            }
        }
        .map { it.reader }
}

/**
 * A reader's label: the resolved name, then the participant/contact lookup,
 * then the phone number for a phone JID, then a neutral "Someone". A LID is an
 * identifier, not a person, so it is never printed.
 *
 * `readerLabel()` in `lib/seen-by.ts`.
 */
fun readerLabel(reader: MessageRead, lookup: ReaderLookup = ReaderLookup()): String {
    val name = validDisplayName(reader.name)
        ?: validDisplayName(lookupIdentityMap(lookup.names, reader.remoteId))
    if (name != null) return name
    val phone = validPhoneNumber(lookupIdentityMap(lookup.phones, reader.remoteId))
    if (phone != null) return phone
    val token = reader.remoteId.substringBefore('@').substringBefore(':')
    if (reader.remoteId.endsWith("@s.whatsapp.net") && token.isNotEmpty() && token.all { it in '0'..'9' }) {
        return formatPhone("+$token")
    }
    return UNKNOWN_READER
}

/**
 * The line under an outgoing group bubble:
 * `Seen by Ina, Adam, Áďa and 21 others`. Null when WhatsApp sent no visible
 * reader identities (or only our own), so the UI says nothing instead of
 * "Seen by 0".
 *
 * `seenBySummary()` in `lib/seen-by.ts`; the tail past [SeenByOptions.maxNames]
 * is a count, not a name.
 */
fun seenBySummary(
    readers: List<MessageRead>?,
    options: SeenByOptions = SeenByOptions(),
): String? {
    val visible = normalizeReaders(readers, options.selfIds)
    if (visible.isEmpty()) return null
    val lookup = ReaderLookup(options.names, options.phones)
    val labels = visible.map { readerLabel(it, lookup) }
    val maxNames = maxOf(1, options.maxNames)
    val shown = labels.take(maxNames)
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

/** Convenience overload for the old `(readers, maxNames)` call shape. */
fun seenBySummary(readers: List<MessageRead>?, maxNames: Int): String? =
    seenBySummary(readers, SeenByOptions(maxNames = maxNames))

/**
 * Statuses whose reader rows may be shown. `read` is the complete receipt;
 * `delivered`/`sent` carry partial group readers on servers that gate read
 * promotion on every participant. `failed`/`pending` never claim readers.
 */
fun canShowSeenBy(status: String): Boolean =
    status == "read" || status == "delivered" || status == "sent"

private fun ownIdsFor(message: Message, selfIds: List<String>?): List<String> {
    val sender = message.senderId.trim()
    return if (sender.isNotEmpty()) (selfIds ?: emptyList()) + sender else selfIds.orEmpty()
}

/**
 * The `Seen by` line of one bubble: our own group bubbles show a reader line
 * whenever the readers are real — a full `read` or a partial `delivered`/`sent`
 * group read. A 1:1 keeps the ticks, an incoming bubble has nobody to list, and
 * failed/pending sends never claim readers. With no visible readers it returns
 * null rather than claiming "Seen by 0".
 *
 * `seenBy` in `components/message-row.tsx`.
 */
fun seenByForMessage(
    message: Message,
    direct: Boolean,
    options: SeenByOptions = SeenByOptions(),
): String? {
    if (message.direction != "outgoing") return null
    if (direct) return null
    if (!canShowSeenBy(message.status)) return null
    val ownIds = ownIdsFor(message, options.selfIds)
    return seenBySummary(
        message.reads,
        options.copy(selfIds = ownIds),
    )
}

/**
 * The id of the newest outgoing message that carries visible readers, as
 * `latestSeenByMessageId()` in `lib/seen-by.ts`. Beeper semantics: the
 * `Seen by` line belongs only to the latest own message with receipts, never
 * to every bubble above it. Partial group receipts (delivered/sent with some
 * readers) qualify so the summary stays honest while the ticks stay uncoloured;
 * failed/pending sends and complete direct chats never show the line.
 *
 * RN walks its newest-first thread and stops at the first match; the Kotlin
 * log is chronological (oldest first), so the walk starts at the tail.
 */
fun latestSeenByMessageId(
    messages: List<Message>,
    direct: Boolean = false,
    selfIds: List<String>? = null,
): String? {
    if (direct) return null
    for (message in messages.asReversed()) {
        if (message.direction != "outgoing") continue
        if (!canShowSeenBy(message.status)) continue
        val ownIds = ownIdsFor(message, selfIds)
        if (normalizeReaders(message.reads, ownIds).isEmpty()) continue
        return message.id
    }
    return null
}

/** `groupSelfIds()` in `lib/beta.ts`: the phone in JID and bare-digit forms. */
fun groupSelfIds(phoneNumber: String?): List<String> {
    val digits = (phoneNumber ?: "").filter { it in '0'..'9' }
    if (digits.isEmpty()) return emptyList()
    return listOf("$digits@s.whatsapp.net", digits)
}

/** Participant labels, `participantLabels()` in `lib/sender-label.ts`. */
fun participantLabels(participants: List<ChatParticipant>): Map<String, String> = buildMap {
    for (participant in participants) {
        val name = validDisplayName(participant.name)
        if (name != null) put(participant.id, name)
    }
}

/** Participant phones, `participantPhones()` in `lib/sender-label.ts`. */
fun participantPhones(participants: List<ChatParticipant>): Map<String, String> = buildMap {
    for (participant in participants) {
        val id = participant.id.trim()
        val phone = validPhoneNumber(participant.phoneNumber) ?: continue
        if (Regex("@(lid|hosted\\.lid)$", RegexOption.IGNORE_CASE).containsMatchIn(id)) {
            val lid = id.substringBefore('@').substringBefore(':').filter { it in '0'..'9' }
            val phoneDigits = phone.filter { it in '0'..'9' }
            if (lid.isNotEmpty() && phoneDigits == lid) continue
        }
        put(participant.id, phone)
    }
}

/**
 * The chat screen's reader lookup from `chat/[id].tsx`: participant rows
 * first, then contacts fill gaps without overwriting a participant value.
 */
fun readerLookup(
    participants: List<ChatParticipant>,
    contacts: List<Contact> = emptyList(),
): ReaderLookup {
    val names = participantLabels(participants).toMutableMap()
    val phones = participantPhones(participants).toMutableMap()
    for (contact in contacts) {
        val name = validDisplayName(contact.name) ?: validDisplayName(contact.nickname)
        if (name != null && !names.containsKey(contact.id)) names[contact.id] = name
        val phone = validPhoneNumber(contact.phoneNumber)
        if (phone != null && !phones.containsKey(contact.id)) {
            phones[contact.id] = phone
        }
    }
    return ReaderLookup(names, phones)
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
