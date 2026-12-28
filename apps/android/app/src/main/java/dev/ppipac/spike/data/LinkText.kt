package dev.ppipac.spike.data

import java.net.IDN
import java.util.Locale

/**
 * Link detection and text linkification, from `apps/mobile/lib/link-preview.ts`
 * and `lib/format.ts` (`findLinks`, `normalizeUrl`, `extractUrls`, `linkify`).
 *
 * Explicit http(s) URLs and scheme-less domains are detected in running text;
 * emails, embedded lookalikes, file paths, localhost and filename-like strings
 * are skipped, trailing sentence punctuation stays outside the match, and full
 * Unicode/IDN domains are normalized to punycode for the href/API URL.
 */

data class DetectedLink(
    val text: String,
    val url: String?,
    val href: String,
    val start: Int,
    val end: Int,
)

enum class LinkPartKind { Text, Link, Mention }

data class LinkifiedPart(
    val kind: LinkPartKind,
    val value: String,
    val href: String? = null,
)

private const val MAX_URL_LENGTH = 2048
private const val MAX_PREVIEW_URLS_PER_MESSAGE = 3

private val EXPLICIT_URL_SOURCE = "https?://[^\\s<>\"'`]+"
private val BARE_DOMAIN_SOURCE =
    "(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}\\p{M}-]{0,61}[\\p{L}\\p{N}])?\\.)+(?:[\\p{L}]{2,63}|xn--[A-Za-z0-9-]{2,59})(?::\\d{1,5})?(?:[/?#][^\\s<>\"'`]*)?"
private val LINK_CANDIDATE_PATTERN = Regex(
    "($EXPLICIT_URL_SOURCE)|($BARE_DOMAIN_SOURCE)",
    setOf(RegexOption.IGNORE_CASE),
)
private val TRAILING_DECORATION = Regex("[.,;:!?*_~\"'\u2019\u201d\u00bb\u2026]")
private val BARE_LABEL = Regex("^[\\p{L}\\p{N}](?:[\\p{L}\\p{N}\\p{M}-]*[\\p{L}\\p{N}])?$")
private val BARE_TLD = Regex("^(?:[\\p{L}]{2,63}|xn--[a-z0-9-]{2,59})$", RegexOption.IGNORE_CASE)
private val ASCII_LABEL = Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", RegexOption.IGNORE_CASE)
private val ASCII_TLD = Regex("^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$", RegexOption.IGNORE_CASE)
private val WORD_BEFORE_EXPLICIT = Regex("^[\\p{L}\\p{N}\\p{M}_@]$")
private val WORD_BEFORE_BARE = Regex("^[\\p{L}\\p{N}\\p{M}_@/.:\\\\-]$")
private val WORD_AFTER_BARE = Regex("^[\\p{L}\\p{N}\\p{M}_@-]$")
private val IPV4 = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")
private val BAD_URL_CHARS = Regex("[\\s<>\"'`\\\\]")

private val BLOCKED_BARE_TLDS = setOf(
    "7z", "apk", "avi", "bin", "bmp", "cjs", "csv", "css", "dll", "dmg", "doc",
    "docx", "exe", "flac", "gif", "gz", "htm", "html", "ico", "internal", "ipa",
    "iso", "jpeg", "jpg", "js", "json", "jsx", "local", "localhost", "log",
    "md", "mjs", "mkv", "mov", "mp3", "mp4", "ogg", "pdf", "png", "ppt", "pptx",
    "rar", "rtf", "svg", "tar", "ts", "tsx", "txt", "wav", "webm", "webp", "xls",
    "xlsx", "xml", "yaml", "yml", "zip",
)

private data class ParsedWebUrl(val url: String?, val href: String)

private fun countChar(value: String, char: Char): Int = value.count { it == char }

private fun trimUrlCandidate(raw: String): String {
    var value = raw
    var guard = 0
    while (guard < 12 && value.isNotEmpty()) {
        guard += 1
        val last = value.last()
        if (TRAILING_DECORATION.matches(last.toString())) {
            value = value.dropLast(1)
            continue
        }
        if ((last == ')' && countChar(value, ')') > countChar(value, '(')) ||
            (last == ']' && countChar(value, ']') > countChar(value, '[')) ||
            (last == '}' && countChar(value, '}') > countChar(value, '{'))
        ) {
            value = value.dropLast(1)
            continue
        }
        break
    }
    return value
}

private fun isValidNormalizedHostname(host: String): Boolean {
    if (host.isEmpty() || host.length > 253) return false
    val lower = host.lowercase(Locale.ROOT)
    if (lower.endsWith(".")) return false
    if (IPV4.matches(lower)) return false
    val labels = lower.split(".")
    if (labels.size < 2) return false
    for (label in labels) if (!ASCII_LABEL.matches(label)) return false
    val tld = labels.last()
    if (!ASCII_TLD.matches(tld)) return false
    if (tld in BLOCKED_BARE_TLDS) return false
    return true
}

private fun isValidBareHostname(host: String): Boolean {
    if (host.isEmpty()) return false
    val lower = host.lowercase(Locale.ROOT)
    if (lower == "localhost" || lower.endsWith(".localhost")) return false
    if (lower.endsWith(".")) return false
    if (IPV4.matches(lower)) return false
    val labels = lower.split(".")
    if (labels.size < 2) return false
    for (label in labels) if (!BARE_LABEL.matches(label)) return false
    val tld = labels.last()
    if (!BARE_TLD.matches(tld)) return false
    if (tld in BLOCKED_BARE_TLDS) return false
    return true
}

private data class Authority(val host: String, val port: String?)

private fun splitAuthority(authority: String): Authority? {
    if (authority.isEmpty() || authority.contains('@')) return null
    val colon = authority.indexOf(':')
    if (colon < 0) return Authority(authority, null)
    if (authority.indexOf(':', colon + 1) >= 0) return null
    val host = authority.substring(0, colon)
    val port = authority.substring(colon + 1)
    if (!Regex("^\\d{1,5}$").matches(port)) return null
    val portNumber = port.toIntOrNull() ?: return null
    if (portNumber < 1 || portNumber > 65535) return null
    return Authority(host, port)
}

private fun toAsciiHost(host: String): String? {
    if (host.isEmpty()) return null
    return try {
        val labels = host.lowercase(Locale.ROOT).split(".")
        labels.joinToString(".") { label ->
            if (label.isEmpty()) label
            else if (label.startsWith("xn--")) label.lowercase(Locale.ROOT)
            else IDN.toASCII(label, IDN.USE_STD3_ASCII_RULES).lowercase(Locale.ROOT)
        }
    } catch (_: Exception) {
        null
    }
}

private data class UrlParts(
    val scheme: String,
    val host: String,
    val port: String?,
    val path: String,
    val query: String?,
    val fragment: String?,
)

private fun splitWebUrl(raw: String): UrlParts? {
    val schemeEnd = raw.indexOf("://")
    if (schemeEnd <= 0) return null
    val scheme = raw.substring(0, schemeEnd).lowercase(Locale.ROOT)
    val rest = raw.substring(schemeEnd + 3)
    val authorityEnd = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
    val authority = if (authorityEnd < 0) rest else rest.substring(0, authorityEnd)
    val afterAuthority = if (authorityEnd < 0) "" else rest.substring(authorityEnd)
    val fragmentStart = afterAuthority.indexOf('#')
    val withoutFragment = if (fragmentStart < 0) afterAuthority else afterAuthority.substring(0, fragmentStart)
    val fragment = if (fragmentStart < 0) null else afterAuthority.substring(fragmentStart + 1)
    val queryStart = withoutFragment.indexOf('?')
    val path = if (queryStart < 0) withoutFragment else withoutFragment.substring(0, queryStart)
    val query = if (queryStart < 0) null else withoutFragment.substring(queryStart + 1)
    val split = splitAuthority(authority) ?: return null
    return UrlParts(scheme, split.host, split.port, path, query, fragment)
}

private fun normalizedUrl(parts: UrlParts): String {
    val scheme = parts.scheme
    val host = toAsciiHost(parts.host) ?: parts.host.lowercase(Locale.ROOT)
    val defaultPort = (scheme == "http" && parts.port == "80") || (scheme == "https" && parts.port == "443")
    val port = if (parts.port != null && !defaultPort) ":${parts.port}" else ""
    val path = if (parts.path.isEmpty()) "/" else parts.path
    val query = if (parts.query != null) "?${parts.query}" else ""
    return "$scheme://$host$port$path$query"
}

private fun parseBrainBare(raw: String): ParsedWebUrl? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > MAX_URL_LENGTH) return null
    if (BAD_URL_CHARS.containsMatchIn(trimmed) || trimmed.contains('\\')) return null
    val authorityEnd = trimmed.indexOfFirst { it == '/' || it == '?' || it == '#' }
    val authority = if (authorityEnd < 0) trimmed else trimmed.substring(0, authorityEnd)
    val split = splitAuthority(authority) ?: return null
    if (!isValidBareHostname(split.host)) return null
    val ascii = toAsciiHost(split.host) ?: return null
    if (!isValidNormalizedHostname(ascii)) return null
    val rest = if (authorityEnd < 0) "" else trimmed.substring(authorityEnd)
    val fragmentStart = rest.indexOf('#')
    val withoutFragment = if (fragmentStart < 0) rest else rest.substring(0, fragmentStart)
    val fragment = if (fragmentStart < 0) null else rest.substring(fragmentStart + 1)
    val queryStart = withoutFragment.indexOf('?')
    val path = if (queryStart < 0) withoutFragment else withoutFragment.substring(0, queryStart)
    val query = if (queryStart < 0) null else withoutFragment.substring(queryStart + 1)
    val parts = UrlParts("https", split.host, split.port, path, query, null)
    val normalized = normalizedUrl(parts)
    val href = if (fragment != null) "$normalized#$fragment" else normalized
    if (href.length > MAX_URL_LENGTH || normalized.length > MAX_URL_LENGTH) return null
    return ParsedWebUrl(normalized, href)
}

private fun parseBareDomainCandidate(raw: String): ParsedWebUrl? = parseBrainBare(raw)

private fun parseExplicitUrl(raw: String): ParsedWebUrl? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > MAX_URL_LENGTH) return null
    val schemeEnd = trimmed.indexOf("://")
    if (schemeEnd <= 0) return null
    val scheme = trimmed.substring(0, schemeEnd).lowercase(Locale.ROOT)
    if (scheme != "http" && scheme != "https") return null
    // Credentials or a missing hostname keeps the typed text as href but never
    // becomes a preview/cache URL, as RN's parseExplicitUrl.
    val rest = trimmed.substring(schemeEnd + 3)
    val authorityEnd = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
    val authority = if (authorityEnd < 0) rest else rest.substring(0, authorityEnd)
    if (authority.isEmpty() || authority.contains('@')) {
        return ParsedWebUrl(null, trimmed)
    }
    val split = splitAuthority(authority)
    if (split == null) {
        if (authority.contains(':') && authority.substringAfter(':').any { !it.isDigit() }) {
            return ParsedWebUrl(null, trimmed)
        }
        // An invalid/ambiguous authority (IPv6 etc.) still parses in JS only
        // when URL accepts it; without a usable host we keep the link text.
        return ParsedWebUrl(null, trimmed)
    }
    val parts = splitWebUrl(trimmed) ?: return ParsedWebUrl(null, trimmed)
    if (parts.host.isEmpty()) return ParsedWebUrl(null, trimmed)
    if (BAD_URL_CHARS.containsMatchIn(parts.host)) return null
    val normalized = normalizedUrl(parts)
    if (normalized.length > MAX_URL_LENGTH) return ParsedWebUrl(null, trimmed)
    return ParsedWebUrl(normalized, trimmed)
}

/** Normalize an absolute http(s) URL, or a scheme-less domain, for previews. */
fun normalizeUrl(raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > MAX_URL_LENGTH) return null
    return if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) {
        parseExplicitUrl(trimmed)?.url?.ifEmpty { null }
    } else {
        parseBareDomainCandidate(trimmed)?.url?.ifEmpty { null }
    }
}

/** Normalize a bare domain like `clipspace.djt-group.com` to an https URL. */
fun normalizeBareDomainUrl(raw: String): String? =
    parseBareDomainCandidate(raw)?.url?.ifEmpty { null }

/** Find explicit http(s) URLs and scheme-less domains in running text. */
fun findLinks(text: String?): List<DetectedLink> {
    if (text.isNullOrEmpty()) return emptyList()
    val found = ArrayList<DetectedLink>()
    for (match in LINK_CANDIDATE_PATTERN.findAll(text)) {
        val raw = match.value
        if (raw.isEmpty()) continue
        val index = match.range.first
        val previous = if (index > 0) text[index - 1].toString() else ""
        val next = if (index + raw.length < text.length) text[index + raw.length].toString() else ""
        val isExplicit = Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(raw)
        if (isExplicit) {
            if (previous.isNotEmpty() && WORD_BEFORE_EXPLICIT.matches(previous)) continue
        } else {
            if (previous.isNotEmpty() && WORD_BEFORE_BARE.matches(previous)) continue
            if (next.isNotEmpty() && WORD_AFTER_BARE.matches(next)) continue
        }
        val trimmed = trimUrlCandidate(raw)
        if (trimmed.isEmpty()) continue
        val parsed = if (isExplicit) parseExplicitUrl(trimmed) else parseBareDomainCandidate(trimmed)
        if (parsed == null) continue
        found.add(
            DetectedLink(
                text = trimmed,
                url = parsed.url?.ifEmpty { null },
                href = parsed.href,
                start = index,
                end = index + trimmed.length,
            ),
        )
    }
    return found
}

/** Extract up to [limit] unique previewable URLs; bare domains promoted to https. */
fun extractUrls(text: String?, limit: Int = MAX_PREVIEW_URLS_PER_MESSAGE): List<String> {
    if (text.isNullOrEmpty() || limit <= 0) return emptyList()
    val found = ArrayList<String>()
    val seen = HashSet<String>()
    for (link in findLinks(text)) {
        if (found.size >= limit) break
        val url = link.url ?: continue
        if (!seen.add(url)) continue
        found.add(url)
    }
    return found
}

/**
 * Split text into links, mentions and plain runs. Links are cut out first so
 * an `@` inside a URL path is never mistaken for a mention.
 */
fun linkify(
    text: String,
    names: Map<String, String> = emptyMap(),
): List<LinkifiedPart> {
    if (text.isEmpty()) return emptyList()
    val parts = ArrayList<LinkifiedPart>()
    fun addText(value: String) {
        if (value.isEmpty()) return
        for (segment in mentionSegments(value, names)) {
            val kind = if (segment.type == MentionType.Mention) LinkPartKind.Mention else LinkPartKind.Text
            parts.add(LinkifiedPart(kind, segment.display))
        }
    }
    var cursor = 0
    for (link in findLinks(text)) {
        if (link.start < cursor) continue
        addText(text.substring(cursor, link.start))
        parts.add(LinkifiedPart(LinkPartKind.Link, link.text, link.href))
        cursor = link.end
    }
    addText(text.substring(cursor))
    return parts.ifEmpty { listOf(LinkifiedPart(LinkPartKind.Text, text)) }
}
