package dev.ppipac.spike.data

/**
 * Pure contact/identity matching shared by the inbox filter, the share picker
 * and local fallbacks in global search, from `apps/mobile/lib/contact-search.ts`.
 *
 * A chat matches when the folded query appears in its title, a username/JID/
 * remote id, a linked contact's name/nickname/phone number, local
 * labels/nickname preferences, a device address-book name saved for one of its
 * phone numbers, or when a phone-like query's normalized digits (at least four)
 * match any phone/JID digits regardless of formatting.
 *
 * Connected account display names and source labels are deliberately excluded.
 * Message previews are only searched for conversations that are not muted.
 */

const val MIN_PHONE_QUERY_DIGITS = 4
private const val MIN_PHONE_LINK_DIGITS = 6
private val PHONE_FORMATTING = Regex("^[\\d+\\-()./\\s]+$")
private val SEARCH_UUID_SHAPE = Regex(
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    RegexOption.IGNORE_CASE,
)

fun normalizePhoneDigits(value: String?): String =
    (value ?: "").filter { it in '0'..'9' }

/** Digits of a query that is only a phone number plus common formatting. */
fun phoneQueryDigits(query: String): String {
    val trimmed = query.trim()
    if (trimmed.isEmpty() || !PHONE_FORMATTING.matches(trimmed)) return ""
    val digits = normalizePhoneDigits(trimmed)
    return if (digits.length >= MIN_PHONE_QUERY_DIGITS) digits else ""
}

private fun comparablePhones(left: String, right: String): Boolean {
    if (left.isEmpty() || right.isEmpty()) return false
    if (left == right) return true
    if (left.length < MIN_PHONE_LINK_DIGITS || right.length < MIN_PHONE_LINK_DIGITS) return false
    return left.endsWith(right) || right.endsWith(left)
}

private fun searchLocalPart(value: String): String =
    value.trim().removePrefix("@").substringBefore('@')

private fun isUuidLike(value: String): Boolean = SEARCH_UUID_SHAPE.matches(value.trim())

/** Per-chat local preferences the search reads (labels/nickname). */
data class ContactSearchPrefs(
    val labels: List<String> = emptyList(),
    val nickname: String? = null,
)

data class ContactSearchOptions(
    val contacts: List<Contact> = emptyList(),
    val labels: List<String> = emptyList(),
    val nickname: String? = null,
    val prefs: Map<String, ContactSearchPrefs> = emptyMap(),
    val deviceContacts: List<DeviceName> = emptyList(),
    val lookupDeviceContactName: ((String, Chat) -> String?)? = null,
    val includePreview: Boolean = true,
)

private fun chatIdentityStrings(chat: Chat): List<String> {
    val values = listOf(
        chat.remoteId.orEmpty(),
        chat.id,
    )
    val seen = LinkedHashSet<String>()
    val result = ArrayList<String>()
    for (raw in values) {
        val value = raw.trim()
        if (value.isEmpty() || isUuidLike(value)) continue
        val key = value.lowercase()
        if (!seen.add(key)) continue
        result.add(value)
        val local = searchLocalPart(value)
        if (local.isNotEmpty() && local.lowercase() != key) {
            if (seen.add(local.lowercase())) result.add(local)
        }
    }
    return result
}

private fun linkedContacts(
    chat: Chat,
    identities: List<String>,
    contacts: List<Contact>,
): List<Contact> {
    if (contacts.isEmpty()) return emptyList()
    val identityKeys = identities.map { it.lowercase() }.toSet()
    val title = chat.title.trim().lowercase()
    val phoneTargets = LinkedHashSet<String>()
    fun addPhoneTarget(value: String?) {
        val digits = normalizePhoneDigits(value)
        if (digits.length >= MIN_PHONE_LINK_DIGITS) phoneTargets.add(digits)
    }
    addPhoneTarget(chat.title)
    for (identity in identities) addPhoneTarget(identity)

    val matches = ArrayList<Contact>()
    for (contact in contacts) {
        val id = contact.id.trim()
        val idLower = id.lowercase()
        val idLocal = searchLocalPart(id).lowercase()
        val name = contact.name.orEmpty().trim().lowercase()
        val nickname = contact.nickname.orEmpty().trim().lowercase()
        val username = contact.username.orEmpty().trim().lowercase()
        val phoneDigits = normalizePhoneDigits(contact.phoneNumber)
        val idDigits = normalizePhoneDigits(id)
        val linkedById = idLower.isNotEmpty() &&
            (idLower in identityKeys || (idLocal.isNotEmpty() && idLocal in identityKeys))
        val linkedByTitle = title.isNotEmpty() &&
            ((name.isNotEmpty() && title == name) ||
                (nickname.isNotEmpty() && title == nickname) ||
                (idLower.isNotEmpty() && title == idLower) ||
                (idLocal.isNotEmpty() && title == idLocal) ||
                (username.isNotEmpty() && title == username))
        var linkedByPhone = false
        if (phoneDigits.isNotEmpty() || idDigits.isNotEmpty()) {
            for (target in phoneTargets) {
                if (comparablePhones(target, phoneDigits) || comparablePhones(target, idDigits)) {
                    linkedByPhone = true
                    break
                }
            }
        }
        if (linkedById || linkedByTitle || linkedByPhone) matches.add(contact)
    }
    return matches
}

private fun deviceSavedNames(
    phoneCandidates: List<String>,
    chat: Chat,
    options: ContactSearchOptions,
): List<String> {
    val names = ArrayList<String>()
    val seen = HashSet<String>()
    fun addName(value: String?) {
        val name = value?.trim().orEmpty()
        if (name.isEmpty()) return
        val key = name.lowercase()
        if (seen.add(key)) names.add(name)
    }
    val searches = LinkedHashSet<String>()
    for (digits in phoneCandidates) {
        if (digits.length < MIN_PHONE_LINK_DIGITS) continue
        searches.add(digits)
        if (digits.length > 9) searches.add(digits.takeLast(9))
        if (digits.length > 10) searches.add(digits.takeLast(10))
    }
    options.lookupDeviceContactName?.let { lookup ->
        for (digits in searches) {
            try {
                addName(lookup(digits, chat))
            } catch (_: Exception) {
                // A lookup failure must not break typing in the search field.
            }
        }
    }
    for (contact in options.deviceContacts) {
        val digits = normalizePhoneDigits(contact.phoneDigits)
        if (digits.length < MIN_PHONE_LINK_DIGITS) continue
        for (candidate in searches) {
            if (comparablePhones(candidate, digits)) {
                addName(contact.name)
                break
            }
        }
    }
    return names
}

/** Searchable text and phone-digit fields for one chat row. */
data class ContactSearchFields(val texts: List<String>, val digits: List<String>)

fun contactSearchFields(
    chat: Chat,
    options: ContactSearchOptions = ContactSearchOptions(),
): ContactSearchFields {
    val texts = ArrayList<String>()
    val digits = LinkedHashSet<String>()
    val seenTexts = HashSet<String>()
    fun addText(value: String?) {
        val text = value?.trim().orEmpty()
        if (text.isEmpty()) return
        if (seenTexts.add(text.lowercase())) texts.add(text)
    }
    fun addDigits(value: String?) {
        val normalized = normalizePhoneDigits(value)
        if (normalized.length >= MIN_PHONE_QUERY_DIGITS) digits.add(normalized)
    }

    val title = chat.title.trim()
    addText(title)
    addDigits(title)

    val identities = chatIdentityStrings(chat)
    for (identity in identities) {
        addText(identity)
        addDigits(identity)
    }

    for (label in chat.labels) addText(label)
    for (label in options.labels) addText(label)
    val prefs = options.prefs[chat.id]
    for (label in prefs?.labels.orEmpty()) addText(label)
    addText(options.nickname)
    addText(prefs?.nickname)

    val contacts = linkedContacts(chat, identities, options.contacts)
    val phoneCandidates = LinkedHashSet<String>()
    fun addCandidate(value: String?) {
        val normalized = normalizePhoneDigits(value)
        if (normalized.length >= MIN_PHONE_LINK_DIGITS) phoneCandidates.add(normalized)
    }
    addCandidate(title)
    for (identity in identities) addCandidate(identity)

    for (contact in contacts) {
        addText(contact.name)
        addText(contact.nickname)
        addText(contact.username)
        val id = contact.id.trim()
        if (id.isNotEmpty()) {
            addText(id)
            val local = searchLocalPart(id)
            if (local.isNotEmpty()) addText(local)
            addDigits(id)
            addCandidate(id)
        }
        addDigits(contact.phoneNumber)
        addCandidate(contact.phoneNumber)
    }

    for (name in deviceSavedNames(phoneCandidates.toList(), chat, options)) addText(name)

    val muted = effectiveNotificationLevel(chat) == NotificationLevel.None
    if (!muted && options.includePreview) {
        addText(chat.preview)
        addDigits(chat.preview)
        addText(chat.lastMessageText)
        addDigits(chat.lastMessageText)
    }

    return ContactSearchFields(texts, digits.toList())
}

private fun matchesText(texts: List<String>, needle: String): Boolean =
    texts.any { foldSearchText(it).contains(needle) }

fun chatMatchesQuery(
    chat: Chat,
    query: String,
    options: ContactSearchOptions = ContactSearchOptions(),
): Boolean {
    val raw = query.trim()
    if (raw.isEmpty()) return true
    val needle = foldSearchText(raw)
    val fields = contactSearchFields(chat, options)
    if (matchesText(fields.texts, needle)) return true
    val queryDigits = phoneQueryDigits(raw)
    return queryDigits.isNotEmpty() && fields.digits.any { it.contains(queryDigits) }
}

fun contactMatchesQuery(
    contact: Contact,
    query: String,
    options: ContactSearchOptions = ContactSearchOptions(),
): Boolean {
    val synthetic = Chat(
        id = contact.id,
        title = "",
        kind = "direct",
        unreadCount = 0,
        muted = false,
        lastMessageAt = null,
        preview = null,
        lastMessageId = null,
        lastDirection = null,
        source = "whatsapp",
        remoteId = contact.id,
        labels = emptyList(),
    )
    val directOptions = options.copy(contacts = listOf(contact))
    return chatMatchesQuery(synthetic, query, directOptions)
}

fun filterChatsByQuery(
    chats: List<Chat>,
    query: String,
    options: ContactSearchOptions = ContactSearchOptions(),
): List<Chat> {
    if (query.trim().isEmpty()) return chats.toList()
    return chats.filter { chatMatchesQuery(it, query, options) }
}
