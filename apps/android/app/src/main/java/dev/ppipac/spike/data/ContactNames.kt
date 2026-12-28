package dev.ppipac.spike.data

import java.util.Locale

/**
 * Shared contact-name validation and lookup, ported from
 * `apps/mobile/lib/contact-names.ts`.
 *
 * Network payloads contain several kinds of non-names that must never reach a
 * bubble, avatar or sheet: masked phone placeholders (`+420∙∙∙∙∙∙∙66`), raw
 * JIDs and LIDs, phone numbers dressed up as names, and generic
 * "Unknown member"/"Someone" fallbacks. Saved contact names, including their
 * LID aliases, are the best label; a push name is only used when no real
 * contact name exists.
 */

private val MASK_CHARS = Regex("[\u2219\u2022*\u25cf\u25aa\u2026]")
private val PHONE_ONLY = Regex("^[\\d+\\-()./\\s]+$")
private val PHONE_INPUT = Regex("^[\\d+\\-()./\\s]+$")
private val PHONE_JID = Regex("@(s\\.whatsapp\\.net|c\\.us)$", RegexOption.IGNORE_CASE)
private val LID_JID = Regex("@(lid|hosted\\.lid)$", RegexOption.IGNORE_CASE)
private val ANY_JID = Regex(
    "@(s\\.whatsapp\\.net|lid|hosted\\.lid|hosted|c\\.us|g\\.us|broadcast|newsletter)$",
    RegexOption.IGNORE_CASE,
)
private val UUID_SHAPE = Regex(
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    RegexOption.IGNORE_CASE,
)
private val EMAIL_LIKE = Regex("^\\S+@\\S+$")
private val NAME_LETTER = Regex("\\p{L}")

private const val MIN_DIGITS = 6
private const val MAX_PHONE_DIGITS = 15
private const val MAX_DISPLAY_NAME = 200

private val FALLBACK_NAMES = setOf(
    "unknown",
    "unknown member",
    "unknown user",
    "unknown contact",
    "unknown person",
    "contact",
    "contact name",
    "whatsapp",
    "whatsapp user",
    "user",
    "unnamed",
    "no name",
    "null",
    "undefined",
    "none",
    "n/a",
    "na",
    "pending",
    "deleted",
    "someone",
    "somebody",
    "anonymous",
    "nobody",
    "you",
    "member",
    "neznamy",
    "neznamy clen",
    "neznámý",
    "neznámý člen",
    "neznámá",
    "neznámé",
    "nekdo",
    "někdo",
    "neznámy",
    "neznámy člen",
    "niekto",
    "unbekannt",
    "unbekanntes mitglied",
    "jemand",
    "membre inconnu",
    "quelqu'un",
    "desconocido",
    "miembro desconocido",
    "alguien",
    "sconosciuto",
    "membro sconosciuto",
    "qualcuno",
    "nieznany",
    "nieznany czlonek",
    "ktoś",
    "desconhecido",
    "membro desconhecido",
    "alguém",
    "неизвестный",
    "неизвестный участник",
    "кто-то",
    "невідомий",
    "невідомий учасник",
    "хтось",
    "onbekend",
    "onbekend lid",
    "iemand",
    "bilinmeyen",
    "bilinmeyen üye",
    "biri",
    "不明",
    "不明なメンバー",
    "誰か",
    "알 수 없음",
    "알 수 없는 멤버",
    "누군가",
    "未知",
    "未知成员",
    "某人",
    "tidak dikenal",
    "anggota tidak dikenal",
    "seseorang",
    "không rõ",
    "thành viên không rõ",
    "một người",
)

/** True when a string carries masked phone glyphs instead of a real name. */
fun isMaskedPlaceholder(value: Any?): Boolean {
    if (value !is String) return false
    val trimmed = value.trim()
    return trimmed.isNotEmpty() && MASK_CHARS.containsMatchIn(trimmed)
}

/** A display-ready human name, or null for placeholders, ids and fallbacks. */
fun validDisplayName(value: Any?): String? {
    if (value !is String) return null
    val name = value.trim()
    if (name.isEmpty() || name.length > MAX_DISPLAY_NAME) return null
    if (MASK_CHARS.containsMatchIn(name)) return null
    if (PHONE_ONLY.matches(name)) return null
    if (UUID_SHAPE.matches(name)) return null
    if (ANY_JID.containsMatchIn(name)) return null
    if (EMAIL_LIKE.matches(name)) return null
    if (!NAME_LETTER.containsMatchIn(name)) return null
    if (FALLBACK_NAMES.contains(name.lowercase(Locale.ROOT))) return null
    return name
}

fun isPlaceholderName(value: Any?): Boolean = validDisplayName(value) == null

/**
 * True when a bare numeric string is a WhatsApp LID (14-15 digits) rather
 * than a real E.164 phone number. A leading `+`/`00` or a phone JID user part
 * is still a real phone; bare long digit blobs are never dialable.
 */
fun isBareLidPhone(value: Any?): Boolean {
    if (value !is String) return false
    val raw = value.trim()
    if (raw.isEmpty() || MASK_CHARS.containsMatchIn(raw)) return false
    if (raw.startsWith("+") || raw.startsWith("00")) return false
    if (!Regex("^[\\d\\s().-]+$").matches(raw)) return false
    return digitsOf(raw).length >= 14
}

/** A formatted phone number, or null when masked/invalid/bare LID. */
fun validPhoneNumber(value: Any?): String? {
    if (value !is String) return null
    val raw = value.trim()
    if (raw.isEmpty() || MASK_CHARS.containsMatchIn(raw)) return null
    if (!PHONE_INPUT.matches(raw)) return null
    if (isBareLidPhone(raw)) return null
    val digits = digitsOf(raw)
    if (digits.length < MIN_DIGITS || digits.length > MAX_PHONE_DIGITS) return null
    val normalized = when {
        raw.startsWith("+") -> raw
        raw.startsWith("00") -> "+" + raw.substring(2)
        else -> "+$digits"
    }
    return formatPhone(normalized)
}

/** Phone validation that also rejects a LID echoed as its own phone number. */
fun validPhoneNumberForIdentity(identity: String?, value: Any?): String? {
    val phone = validPhoneNumber(value) ?: return null
    val id = identity?.trim().orEmpty()
    if (LID_JID.containsMatchIn(id)) {
        val local = digitsOf(localPart(id))
        if (local.isNotEmpty() && digitsOf(phone) == local) return null
    }
    return phone
}

private fun digitsOf(value: String): String = buildString {
    for (ch in value) if (ch in '0'..'9') append(ch)
}

private fun localPart(value: String): String {
    val noDevice = value.trim().replace(Regex(":\\d+@"), "@")
    val at = noDevice.indexOf('@')
    val user = if (at >= 0) noDevice.substring(0, at) else noDevice
    return user.substringBefore(':')
}

/**
 * Keys an identity can be looked up under: the raw id (case-insensitive), the
 * JID user part, and — only for phone-like ids — the bare digits. A username
 * containing digits can never masquerade as a phone number.
 */
fun identityLookupKeys(value: String?): List<String> {
    val raw = value?.trim().orEmpty()
    if (raw.isEmpty()) return emptyList()
    val keys = ArrayList<String>()
    fun add(candidate: String) {
        val key = candidate.trim().lowercase(Locale.ROOT)
        if (key.isNotEmpty() && key !in keys) keys.add(key)
    }
    val noDevice = raw.replace(Regex(":\\d+@"), "@")
    add(raw)
    add(noDevice)
    val user = localPart(noDevice)
    add(user)
    val digits = digitsOf(user)
    val numericJid = (PHONE_JID.containsMatchIn(noDevice) || LID_JID.containsMatchIn(noDevice)) &&
        Regex("^\\d+$").matches(user)
    val phoneInput = PHONE_INPUT.matches(noDevice) || PHONE_INPUT.matches(user)
    if ((numericJid || phoneInput) && digits.length >= MIN_DIGITS) add(digits)
    if (!UUID_SHAPE.matches(raw) && PHONE_INPUT.matches(raw)) {
        val rawDigits = digitsOf(raw)
        if (rawDigits.length >= MIN_DIGITS) add(rawDigits)
    }
    return keys
}

/** Look up an identity in a map keyed by raw ids or their normalized aliases. */
fun <T> lookupIdentityMap(map: Map<String, T>?, id: String?): T? {
    if (map == null || id == null) return null
    val raw = id.trim()
    if (raw.isEmpty()) return null
    map[raw]?.let { return it }
    map[raw.lowercase(Locale.ROOT)]?.let { return it }
    for (key in identityLookupKeys(raw)) {
        map[key]?.let { return it }
        map[key.lowercase(Locale.ROOT)]?.let { return it }
    }
    return null
}

private fun lidEcho(id: String, phone: String): Boolean {
    if (!LID_JID.containsMatchIn(id)) return false
    val local = digitsOf(localPart(id))
    return local.isNotEmpty() && digitsOf(phone) == local
}

fun phoneFromIdentity(value: String?): String? {
    val raw = value?.trim().orEmpty()
    if (raw.isEmpty() || MASK_CHARS.containsMatchIn(raw)) return null
    if (PHONE_JID.containsMatchIn(raw)) {
        val digits = digitsOf(localPart(raw))
        if (digits.length in MIN_DIGITS..MAX_PHONE_DIGITS) {
            return formatPhone("+$digits")
        }
        return null
    }
    if (PHONE_INPUT.matches(raw)) {
        // Bare 14-15 digit blobs are raw LIDs, not dialable numbers; prefixed
        // E.164 numbers (and 00 international prefixes) still format normally.
        return validPhoneNumber(raw)
    }
    return null
}

/** The best display name on a contact row: `name`, then owner nickname. */
fun contactDisplayName(contact: Contact): String? =
    validDisplayName(contact.name) ?: validDisplayName(contact.nickname)

/** One identity -> best valid name/phone and source contact row. */
data class ContactDirectory(
    val names: Map<String, String> = emptyMap(),
    val phones: Map<String, String> = emptyMap(),
    val contactByIdentity: Map<String, Contact> = emptyMap(),
) {
    fun nameFor(id: String?): String? =
        lookupIdentityMap(names, id)?.let { validDisplayName(it) }

    fun phoneFor(id: String?): String? =
        lookupIdentityMap(phones, id)?.let { validPhoneNumber(it) }

    fun contactFor(id: String?): Contact? = lookupIdentityMap(contactByIdentity, id)
}

val EMPTY_CONTACT_DIRECTORY = ContactDirectory()

private data class Candidate(val value: String, val score: Int)

private data class ContactCandidate(val contact: Contact, val score: Int)

private data class DirectoryEntity(
    val keys: List<String>,
    val names: MutableList<Candidate> = ArrayList(),
    val phones: MutableList<Candidate> = ArrayList(),
    val contacts: MutableList<ContactCandidate> = ArrayList(),
)

private fun contactScore(contact: Contact, phone: String?): Int {
    val name = validDisplayName(contact.name)
    val nickname = validDisplayName(contact.nickname)
    val lid = LID_JID.containsMatchIn(contact.id.trim())
    val savedBonus = if (lid) 0 else 100
    if (name != null) return 1000 + savedBonus
    if (nickname != null) return 800 + savedBonus
    if (phone != null) return 50 + if (lid) 0 else 10
    return 1
}

/**
 * Merge API contacts and group participants into one alias-aware directory.
 * Unioning identity keys lets a LID contact's valid name reach the phone-number
 * twin and a LID-only participant inherit the saved contact name; invalid
 * placeholder names are ignored at every step.
 */
fun buildContactDirectory(
    contacts: List<Contact> = emptyList(),
    participants: List<ChatParticipant> = emptyList(),
): ContactDirectory {
    val parent = LinkedHashMap<String, String>()
    fun ensure(key: String): String {
        if (!parent.containsKey(key)) parent[key] = key
        return key
    }
    fun find(key: String): String {
        var root = key
        while (parent[root] != root) root = parent[root] ?: root
        var current = key
        while (parent[current] != root) {
            val next = parent[current] ?: root
            parent[current] = root
            current = next
        }
        return root
    }
    fun union(left: String, right: String) {
        if (!parent.containsKey(left) || !parent.containsKey(right)) return
        val a = find(left)
        val b = find(right)
        if (a != b) parent[b] = a
    }

    val entities = ArrayList<DirectoryEntity>()
    fun addEntity(keys: List<String>): DirectoryEntity {
        val unique = ArrayList<String>()
        for (key in keys) {
            val lower = key.trim().lowercase(Locale.ROOT)
            if (lower.isEmpty() || lower in unique) continue
            unique.add(lower)
            ensure(lower)
        }
        for (index in 1 until unique.size) union(unique[0], unique[index])
        val entity = DirectoryEntity(unique)
        entities.add(entity)
        return entity
    }

    for (contact in contacts) {
        val id = contact.id.trim()
        if (id.isEmpty()) continue
        val phoneRaw = contact.phoneNumber?.trim().orEmpty()
        val phone = validPhoneNumber(phoneRaw)
        val usablePhone = if (phone != null && !lidEcho(id, phone)) phone else null
        val keys = ArrayList<String>()
        keys.addAll(identityLookupKeys(id))
        for (alias in contact.aliases + contact.aliasIds) {
            keys.addAll(identityLookupKeys(alias))
        }
        if (usablePhone != null) keys.addAll(identityLookupKeys(phoneRaw))
        if (keys.isEmpty()) continue
        val entity = addEntity(keys)
        val lid = LID_JID.containsMatchIn(id)
        val savedBonus = if (lid) 0 else 100
        val name = validDisplayName(contact.name)
        val nickname = validDisplayName(contact.nickname)
        if (name != null) entity.names.add(Candidate(name, 1000 + savedBonus))
        if (nickname != null) entity.names.add(Candidate(nickname, 800 + savedBonus))
        if (usablePhone != null) entity.phones.add(Candidate(usablePhone, 200 + savedBonus))
        entity.contacts.add(ContactCandidate(contact, contactScore(contact, usablePhone)))
    }

    for (participant in participants) {
        val id = participant.id.trim()
        if (id.isEmpty()) continue
        val phoneRaw = participant.phoneNumber?.trim().orEmpty()
        val phone = validPhoneNumber(phoneRaw)
        val usablePhone = if (phone != null && !lidEcho(id, phone)) phone else null
        val keys = ArrayList<String>()
        keys.addAll(identityLookupKeys(id))
        if (usablePhone != null) keys.addAll(identityLookupKeys(phoneRaw))
        if (keys.isEmpty()) continue
        val entity = addEntity(keys)
        val name = validDisplayName(participant.name)
        if (name != null) entity.names.add(Candidate(name, 100))
        if (usablePhone != null) entity.phones.add(Candidate(usablePhone, 100))
    }

    val bestNames = LinkedHashMap<String, Candidate>()
    val bestPhones = LinkedHashMap<String, Candidate>()
    val bestContacts = LinkedHashMap<String, ContactCandidate>()
    for (entity in entities) {
        if (entity.keys.isEmpty()) continue
        val root = find(entity.keys[0])
        for (candidate in entity.names) {
            val current = bestNames[root]
            if (current == null || candidate.score > current.score) bestNames[root] = candidate
        }
        for (candidate in entity.phones) {
            val current = bestPhones[root]
            if (current == null || candidate.score > current.score) bestPhones[root] = candidate
        }
        for (candidate in entity.contacts) {
            val current = bestContacts[root]
            if (current == null || candidate.score > current.score) bestContacts[root] = candidate
        }
    }

    val names = LinkedHashMap<String, String>()
    val phones = LinkedHashMap<String, String>()
    val contactByIdentity = LinkedHashMap<String, Contact>()
    for (key in parent.keys) {
        val root = find(key)
        bestNames[root]?.let { names[key] = it.value }
        bestPhones[root]?.let { phones[key] = it.value }
        bestContacts[root]?.let { contactByIdentity[key] = it.contact }
    }

    return ContactDirectory(names, phones, contactByIdentity)
}

/** One saved device-address-book row for title/search fallbacks. */
data class DeviceName(val name: String, val phoneDigits: String = "")

/** Resolve one sender's display label: contact map, stored push name, phone. */
fun senderDisplayName(
    id: String?,
    storedName: String?,
    directory: ContactDirectory? = null,
): String? {
    validDisplayName(directory?.nameFor(id))?.let { return it }
    validDisplayName(storedName)?.let { return it }
    validPhoneNumberForIdentity(id, directory?.phoneFor(id))?.let { return it }
    return phoneFromIdentity(id)
}

private fun matchesDigits(left: String, right: String): Boolean {
    if (left.length < MIN_DIGITS || right.length < MIN_DIGITS) return false
    return left == right || left.endsWith(right) || right.endsWith(left)
}

private fun deviceContactName(
    identities: List<String>,
    deviceContacts: List<DeviceName>?,
): String? {
    if (deviceContacts.isNullOrEmpty()) return null
    val candidates = identities.map { digitsOf(it) }.filter { it.length >= MIN_DIGITS }
    if (candidates.isEmpty()) return null
    var best: DeviceName? = null
    var bestLength = -1
    for (contact in deviceContacts) {
        val name = validDisplayName(contact.name) ?: continue
        val saved = digitsOf(contact.phoneDigits)
        if (saved.length < MIN_DIGITS) continue
        if (!candidates.any { matchesDigits(saved, it) }) continue
        if (saved.length > bestLength) {
            best = contact
            bestLength = saved.length
        }
    }
    return best?.let { validDisplayName(it.name) }
}

/** The structural fields `resolveChatTitle`/`contactForChat` read. */
data class ChatTitleLike(
    val id: String? = null,
    val source: String? = null,
    val kind: String? = null,
    val title: String? = null,
    val remoteId: String? = null,
    val username: String? = null,
    val jid: String? = null,
)

private fun chatIdentities(chat: ChatTitleLike): List<String> {
    val values = listOf(chat.remoteId, chat.jid, chat.username, chat.id)
    val result = ArrayList<String>()
    for (value in values) {
        val trimmed = value?.trim().orEmpty()
        if (trimmed.isNotEmpty() && trimmed !in result) result.add(trimmed)
    }
    return result
}

private fun looksLikePlaceholderTitle(rawTitle: String): Boolean =
    MASK_CHARS.containsMatchIn(rawTitle) ||
        PHONE_ONLY.matches(rawTitle) ||
        UUID_SHAPE.matches(rawTitle) ||
        ANY_JID.containsMatchIn(rawTitle)

/**
 * The title a direct chat should show: saved contact name, LID alias, device
 * address-book name, a valid stored title, then a formatted phone number — or
 * null when only a masked placeholder/raw LID exists. Group titles keep their
 * subject unless it is itself a masked/numeric placeholder.
 */
fun resolveChatTitle(
    chat: ChatTitleLike?,
    directory: ContactDirectory = EMPTY_CONTACT_DIRECTORY,
    deviceContacts: List<DeviceName> = emptyList(),
): String? {
    if (chat == null) return null
    val rawTitle = chat.title?.trim().orEmpty()
    val direct = (chat.kind ?: "direct") == "direct"
    val identities = chatIdentities(chat)

    if (!direct) {
        if (rawTitle.isEmpty()) return null
        if (looksLikePlaceholderTitle(rawTitle)) return null
        return rawTitle
    }

    val titleIsPhoneLike =
        rawTitle.isNotEmpty() && !MASK_CHARS.containsMatchIn(rawTitle) && PHONE_ONLY.matches(rawTitle)
    val titleDigits = if (titleIsPhoneLike) digitsOf(rawTitle) else ""
    val lidDigits = identities
        .filter { LID_JID.containsMatchIn(it) }
        .map { digitsOf(localPart(it)) }
        .filter { it.isNotEmpty() }
    val titleIsRawLid = titleDigits.isNotEmpty() && lidDigits.any { it == titleDigits }
    val lookupIds = if (titleIsPhoneLike) identities + rawTitle else identities

    if (chat.source == "sms") {
        deviceContactName(lookupIds, deviceContacts)?.let { return it }
        for (id in lookupIds) directory.nameFor(id)?.let { return it }
        validDisplayName(rawTitle)?.let { return it }
        return phoneFromIdentity(rawTitle)
    }

    for (id in lookupIds) directory.nameFor(id)?.let { return it }
    deviceContactName(lookupIds + rawTitle, deviceContacts)?.let { return it }
    validDisplayName(rawTitle)?.let { return it }
    for (id in lookupIds) directory.phoneFor(id)?.let { return it }
    for (id in lookupIds) phoneFromIdentity(id)?.let { return it }
    return if (titleIsRawLid) null else phoneFromIdentity(rawTitle)
}

fun resolveChatTitle(
    chat: Chat,
    directory: ContactDirectory = EMPTY_CONTACT_DIRECTORY,
    deviceContacts: List<DeviceName> = emptyList(),
): String? = resolveChatTitle(
    ChatTitleLike(
        id = chat.id,
        source = chat.source,
        kind = chat.kind,
        title = chat.title,
        remoteId = chat.remoteId,
    ),
    directory,
    deviceContacts,
)

/** The contact row behind a direct chat (identity or phone alias, not title). */
fun contactForChat(
    chat: ChatTitleLike?,
    directory: ContactDirectory,
): Contact? {
    if (chat == null) return null
    val rawTitle = chat.title?.trim().orEmpty()
    val ids = chatIdentities(chat).toMutableList()
    if (rawTitle.isNotEmpty() && !MASK_CHARS.containsMatchIn(rawTitle) && PHONE_ONLY.matches(rawTitle)) {
        ids.add(rawTitle)
    }
    for (id in ids) directory.contactFor(id)?.let { return it }
    return null
}

fun contactForChat(chat: Chat, directory: ContactDirectory): Contact? =
    contactForChat(
        ChatTitleLike(
            id = chat.id,
            source = chat.source,
            kind = chat.kind,
            title = chat.title,
            remoteId = chat.remoteId,
        ),
        directory,
    )

/**
 * Resolve a group participant's display name from the directory, falling back
 * to a valid participant name, formatted phone, then a neutral placeholder.
 */
fun participantDisplayName(
    participant: ChatParticipant,
    directory: ContactDirectory? = null,
    fallback: String = "Unknown member",
): String {
    validDisplayName(directory?.nameFor(participant.id))?.let { return it }
    validDisplayName(participant.name)?.let { return it }
    val phone = validPhoneNumberForIdentity(participant.id, directory?.phoneFor(participant.id))
        ?: validPhoneNumberForIdentity(participant.id, participant.phoneNumber)
    if (phone != null) return phone
    return fallback
}
