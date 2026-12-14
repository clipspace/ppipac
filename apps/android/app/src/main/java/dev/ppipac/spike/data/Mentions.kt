package dev.ppipac.spike.data

/**
 * Mention display resolution for one-line text: `lib/mentions.ts`'s
 * `mentionSnippet` and the pieces it needs.
 *
 * The RN module also builds an index from participants, contacts and senders
 * and feeds the composer's completion (row 49); this is only the slice the
 * inbox preview and a future reply quote need. It is pure: the caller passes
 * the `mentions` the server persisted with the message, so a `@Jakub Sixta`
 * resolves without the member list.
 */

/** One resolved `@` mention the server stored with a message. */
data class MentionRef(val token: String, val name: String)

/** One run of a rendered text: plain text or a mention. */
data class MentionSegment(
    val type: MentionType,
    /** The source slice, the raw `@token` for a mention. */
    val text: String,
    /** What the UI paints; a mention display already starts with `@`. */
    val display: String,
    /** False only for a numeric token nobody could name. */
    val resolved: Boolean,
    /** The bare identity behind a mention, absent for plain text. */
    val token: String? = null,
)

enum class MentionType { Text, Mention }

private val DIGITS = Regex("^[0-9]+$")
private val TOKEN_BODY = Regex("[A-Za-z0-9_.-]")
private val TOKEN_EDGE = Regex("[._-]+$")
private val WORD = Regex("[A-Za-z0-9_]")
private val USERNAME = Regex("^[A-Za-z][A-Za-z0-9_.-]*$")

/** The id part of a mention token: `123@s.whatsapp.net` → `123`, `@Anna` → `Anna`. */
internal fun mentionToken(value: String): String {
    val body = if (value.startsWith("@")) value.substring(1) else value
    return body.split('@', ':').first()
}

private fun digitsOf(value: String): String = value.filter { it in '0'..'9' }

private fun nameFrom(index: Map<String, String>, token: String): String? =
    index[token]?.takeIf { it.isNotEmpty() } ?: index[token.lowercase()]?.takeIf { it.isNotEmpty() }

/** Names in the index, longest first, for matching a localized `@Jakub Sixta`. */
private fun indexedNames(index: Map<String, String>): List<String> =
    index.values
        .map { it.trim() }
        .filter { it.length > 1 && !DIGITS.matches(it) }
        .distinct()
        .sortedByDescending { it.length }

/**
 * An honest placeholder for a token nobody could name: a phone number when the
 * digits look like one, otherwise the first four digits, never a wall.
 */
internal fun mentionFallback(token: String): String {
    val digits = digitsOf(token)
    if (digits.isEmpty() || digits != token) return "@$token"
    if (digits.length in 9..13) return "+$digits"
    return "@${digits.take(4)}…"
}

private data class TokenSpan(val start: Int, val end: Int, val token: String, val digits: Boolean)

/**
 * A mention token starting at `at` (which must hold `@`), or null. Rejects an
 * `@` inside an e-mail address or a URL path.
 */
private fun mentionAllowed(text: String, at: Int): Boolean {
    val before = if (at > 0) text[at - 1].toString() else ""
    if (before.isEmpty()) return true
    if (Regex("[A-Za-z0-9]").matches(before)) return false
    return !(before in "@._+-/\\")
}

private fun tokenAt(text: String, at: Int): TokenSpan? {
    if (!mentionAllowed(text, at)) return null
    var end = at + 1
    while (end < text.length && TOKEN_BODY.matches(text[end].toString())) end += 1
    val body = text.substring(at + 1, end).replace(TOKEN_EDGE, "")
    end = at + 1 + body.length
    if (body.isEmpty()) return null
    if (DIGITS.matches(body)) {
        if (body.length !in 7..20) return null
        return TokenSpan(at, end, body, digits = true)
    }
    if (!USERNAME.matches(body) || body.length > 64) return null
    return TokenSpan(at, end, body, digits = false)
}

private fun nameEndingAt(text: String, start: Int, name: String): Int? {
    if (!text.startsWith(name, start)) return null
    val next = if (start + name.length < text.length) text[start + name.length].toString() else ""
    if (next.isNotEmpty() && (WORD.matches(next) || next == "@")) return null
    return start + name.length
}

private fun segmentForToken(text: String, span: TokenSpan, index: Map<String, String>): MentionSegment {
    val source = text.substring(span.start, span.end)
    val name = nameFrom(index, span.token)
    if (name != null) {
        return MentionSegment(MentionType.Mention, source, "@$name", resolved = true, token = span.token)
    }
    if (!span.digits) {
        // Already the name the user typed; a username needs no lookup.
        return MentionSegment(MentionType.Mention, source, "@${span.token}", resolved = true, token = span.token)
    }
    return MentionSegment(
        MentionType.Mention,
        source,
        mentionFallback(span.token),
        resolved = false,
        token = span.token,
    )
}

/**
 * Split `text` into ordered text/mention runs. A known full name wins over
 * tokenizing, so the server's `@Jakub Sixta` stays one mention instead of
 * `@Jakub` plus a plain ` Sixta`.
 */
internal fun mentionSegments(text: String, index: Map<String, String>): List<MentionSegment> {
    if (text.isEmpty()) return emptyList()
    val names = indexedNames(index)
    val segments = ArrayList<MentionSegment>()
    val buffer = StringBuilder()
    var cursor = 0
    fun flush(until: Int) {
        if (until > cursor) buffer.append(text, cursor, until)
        if (buffer.isNotEmpty()) {
            val value = buffer.toString()
            segments.add(MentionSegment(MentionType.Text, value, value, resolved = true))
            buffer.clear()
        }
    }
    var at = 0
    while (at < text.length) {
        val indexAt = text.indexOf('@', at)
        if (indexAt < 0) break
        var consumedEnd = -1
        var consumed: MentionSegment? = null
        for (name in names) {
            if (!mentionAllowed(text, indexAt)) break
            val end = nameEndingAt(text, indexAt + 1, name) ?: continue
            consumedEnd = end
            consumed = MentionSegment(
                MentionType.Mention,
                text.substring(indexAt, end),
                "@$name",
                resolved = true,
                token = name,
            )
            break
        }
        if (consumed == null) {
            val span = tokenAt(text, indexAt)
            if (span != null) {
                consumedEnd = span.end
                consumed = segmentForToken(text, span, index)
            }
        }
        if (consumed == null || consumedEnd < 0) {
            at = indexAt + 1
            continue
        }
        flush(indexAt)
        segments.add(consumed)
        cursor = consumedEnd
        at = consumedEnd
    }
    flush(text.length)
    return segments
}

/** The resolved, single-line text for a quote or a preview. */
internal fun mentionSnippet(text: String?, index: Map<String, String>): String {
    if (text.isNullOrEmpty()) return ""
    return mentionSegments(text, index)
        .joinToString("") { it.display }
        .replace(Regex("\\s+"), " ")
        .trim()
}

/** Index from the `mentions` the server persisted with a message. */
internal fun mentionIndexFromRefs(mentions: List<MentionRef>): Map<String, String> {
    val index = HashMap<String, String>()
    for (mention in mentions) {
        val token = mentionToken(mention.token).trim()
        val name = mention.name.trim()
        if (token.isNotEmpty() && name.isNotEmpty()) index[token] = name
    }
    return index
}
