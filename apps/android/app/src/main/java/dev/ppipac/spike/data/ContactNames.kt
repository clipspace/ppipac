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

private val MASK_CHARS = Regex("[\u2219\u2022*]")
private val PHONE_ONLY = Regex("^[\\d+\\-()./\\s]+$")
private val PHONE_INPUT = Regex("^[\\d+\\-()./\\s]+$")
private val PHONE_JID = Regex("@(s\\.whatsapp\\.net|c\\.us)$", RegexOption.IGNORE_CASE)
private val LID_JID = Regex("@(lid|hosted\\.lid)$", RegexOption.IGNORE_CASE)
private val ANY_JID = Regex(
    "@(s\\.whatsapp\\.net|lid|hosted\\.lid|hosted|c\\.us|g\\.us|newsletter)$",
    RegexOption.IGNORE_CASE,
)
private val UUID_SHAPE = Regex(
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    RegexOption.IGNORE_CASE,
)
private val EMAIL_LIKE = Regex("^\\S+@\\S+$")

private const val MIN_DIGITS = 6
private const val MAX_PHONE_DIGITS = 15

private val FALLBACK_NAMES = setOf(
    "unknown",
    "unknown member",
    "unknown user",
    "unknown contact",
    "unknown person",
    "someone",
    "somebody",
    "unnamed",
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

private fun hasNameSignal(name: String): Boolean {
    for (ch in name) {
        if (ch.isLetter()) return true
        when (Character.getType(ch)) {
            Character.OTHER_SYMBOL.toInt(),
            Character.MODIFIER_SYMBOL.toInt(),
            Character.NON_SPACING_MARK.toInt(),
            Character.ENCLOSING_MARK.toInt(),
            Character.COMBINING_SPACING_MARK.toInt(),
            Character.DASH_PUNCTUATION.toInt(),
            Character.CONNECTOR_PUNCTUATION.toInt(),
            -> return true
        }
    }
    return false
}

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
    if (name.isEmpty() || name.length > 120) return null
    if (MASK_CHARS.containsMatchIn(name)) return null
    if (PHONE_ONLY.matches(name)) return null
    if (UUID_SHAPE.matches(name)) return null
    if (ANY_JID.containsMatchIn(name)) return null
    if (EMAIL_LIKE.matches(name)) return null
    if (FALLBACK_NAMES.contains(name.lowercase(Locale.ROOT))) return null
    if (!hasNameSignal(name)) return null
    return name
}

fun isPlaceholderName(value: Any?): Boolean = validDisplayName(value) == null

/** A formatted phone number, or null when masked/invalid. */
fun validPhoneNumber(value: Any?): String? {
    if (value !is String) return null
    val raw = value.trim()
    if (raw.isEmpty() || MASK_CHARS.containsMatchIn(raw)) return null
    if (!PHONE_INPUT.matches(raw)) return null
    val digits = raw.filter { it in '0'..'9' }
    if (digits.length < MIN_DIGITS || digits.length > MAX_PHONE_DIGITS) return null
    val normalized = when {
        raw.startsWith("+") -> raw
        raw.startsWith("00") -> "+" + raw.substring(2)
        else -> "+$digits"
    }
    return formatPhone(normalized)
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
 * JID user part, and — only for phone-like ids — the bare digits.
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
        val digits = digitsOf(raw)
        if (!raw.startsWith("+") && !raw.startsWith("00") && digits.length > MAX_PHONE_DIGITS - 2) {
            return null
        }
        return validPhoneNumber(raw)
    }
    return null
}
