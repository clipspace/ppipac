package dev.ppipac.spike.data

import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Pure decisions for the in-app Snapchat sign-in, from
 * `apps/mobile/lib/snapchat-session.ts`. The login sheet/WebView and accounts
 * row are not ported yet (row 72); this carries the navigation allow-list,
 * cookie harvesting/validation, sign-in readiness, login handshake config,
 * error copy mapping, redaction and WebView recovery state.
 */

const val SNAPCHAT_LOGIN_URL = "https://accounts.snapchat.com/v2/login"
const val SNAPCHAT_WEB_URL = "https://web.snapchat.com/"
const val SNAPCHAT_ACCOUNTS_ORIGIN = "https://accounts.snapchat.com/"
const val SNAPCHAT_WEB_ORIGIN = "https://web.snapchat.com/"
const val SNAPCHAT_WWW_ORIGIN = "https://www.snapchat.com/"
const val SNAPCHAT_DESKTOP_USER_AGENT =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36"
val SNAPCHAT_COOKIE_DOMAINS = listOf(
    "accounts.snapchat.com",
    "web.snapchat.com",
    ".snapchat.com",
    "www.snapchat.com",
)
const val SNAPCHAT_AUTH_COOKIE = "__Host-sc-a-auth-session"
val SNAPCHAT_AUTH_COOKIE_NAMES = listOf("__Host-sc-a-auth-session", "sc-a-auth-session")
val SNAPCHAT_COOKIE_ORIGINS = listOf(
    SNAPCHAT_ACCOUNTS_ORIGIN,
    SNAPCHAT_WEB_ORIGIN,
    SNAPCHAT_WWW_ORIGIN,
)
const val SNAPCHAT_SESSION_PROBE_TYPE = "ppipac-snapchat-session"
const val SNAPCHAT_CAPTURE_POLL_MS = 800
const val SNAPCHAT_CAPTURE_TIMEOUT_MS = 180_000

const val SNAPCHAT_NOT_SIGNED_IN = "Not signed in to Snapchat yet."
const val SNAPCHAT_SESSION_REJECTED =
    "Snapchat rejected the session. Sign in again — the cookies may have expired."
const val SNAPCHAT_MISSING_COOKIE =
    "Snapchat has not set its session cookie yet. Finish signing in on the page."
const val SNAPCHAT_FINISH_SIGN_IN_HINT = "Finish signing in on Snapchat's page."
const val SNAPCHAT_BROWSER_STOPPED_HINT =
    "Snapchat's page stopped unexpectedly. Tap Reload and sign in again."
const val SNAPCHAT_VERIFY_UNAVAILABLE =
    "Snapchat could not verify the session right now. Try again."

val SNAPCHAT_ALLOWED_HOSTS = listOf("snapchat.com", "sc-cdn.net")
val SNAPCHAT_AUTH_HOSTS = listOf(
    "google.com",
    "gstatic.com",
    "googleusercontent.com",
    "arkoselabs.com",
    "funcaptcha.com",
    "cloudflare.com",
)

private val CONTROL_CHARS = Regex("[\\u0000-\\u001f\\u007f]")
private val HOST_RE = Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$")

private fun cleanUrl(rawUrl: String): String? {
    if (CONTROL_CHARS.containsMatchIn(rawUrl)) return null
    val url = rawUrl.trim()
    if (url.isEmpty() || url.any { it.isWhitespace() }) return null
    return url
}

private fun normalizeHost(rawHost: String): String? {
    val host = rawHost.lowercase(Locale.ROOT).removeSuffix(".")
    if (host.isEmpty() || host.length > 253 || !HOST_RE.matches(host)) return null
    return host
}

private data class HttpUrlParts(val scheme: String, val host: String, val path: String)

private fun parseHttpUrl(url: String): HttpUrlParts? {
    if (url.contains('\\')) return null
    val match = Regex("^(https?):\\/\\/([^/?#:@\\\\]+)(?::\\d+)?(?:[/?#]|$)", RegexOption.IGNORE_CASE)
        .find(url) ?: return null
    val scheme = match.groupValues[1].lowercase(Locale.ROOT)
    if (scheme != "http" && scheme != "https") return null
    val host = normalizeHost(match.groupValues[2]) ?: return null
    val matched = match.value
    val restStart = if (matched.endsWith("/") || matched.endsWith("?") || matched.endsWith("#")) {
        match.range.last
    } else {
        match.range.last + 1
    }
    val rest = url.substring(restStart.coerceAtMost(url.length))
    val path = Regex("^([^?#]*)").find(rest)?.groupValues?.get(1).orEmpty().ifEmpty { "/" }
    return HttpUrlParts(scheme, host, if (path.startsWith("/")) path else "/$path")
}

private fun parseHttpsUrl(rawUrl: String): HttpUrlParts? {
    val url = cleanUrl(rawUrl) ?: return null
    val parsed = parseHttpUrl(url) ?: return null
    if (parsed.scheme != "https") return null
    return parsed
}

private fun hostMatches(host: String, domains: List<String>): Boolean =
    domains.any { host == it || host.endsWith(".$it") }

private fun isSnapchatHost(host: String): Boolean = hostMatches(host, SNAPCHAT_ALLOWED_HOSTS)
private fun isSnapchatAuthHost(host: String): Boolean = hostMatches(host, SNAPCHAT_AUTH_HOSTS)

private fun isSnapchatDomain(rawDomain: String): Boolean {
    val host = rawDomain.trim().lowercase(Locale.ROOT).trimStart('.').removeSuffix(".")
    return host == "snapchat.com" || host.endsWith(".snapchat.com")
}

fun snapchatHostAllowed(rawUrl: String): Boolean {
    val url = cleanUrl(rawUrl) ?: return false
    if (url == "about:blank" || url == "about:srcdoc") return true
    val parsed = parseHttpUrl(url) ?: return false
    if (parsed.scheme != "https") return false
    return isSnapchatHost(parsed.host) || isSnapchatAuthHost(parsed.host)
}

fun snapchatIsSnapchatHost(rawUrl: String): Boolean {
    val parsed = parseHttpsUrl(rawUrl) ?: return false
    return isSnapchatHost(parsed.host)
}

fun snapchatIsAuthHost(rawUrl: String): Boolean {
    val parsed = parseHttpsUrl(rawUrl) ?: return false
    return isSnapchatAuthHost(parsed.host)
}

fun snapchatPageUrl(rawUrl: String): Boolean {
    val parsed = parseHttpsUrl(rawUrl) ?: return false
    return isSnapchatHost(parsed.host)
}

sealed interface SnapchatNavigationDecision {
    data object Allow : SnapchatNavigationDecision
    data class External(val url: String) : SnapchatNavigationDecision
    data object Block : SnapchatNavigationDecision
}

fun classifySnapchatNavigation(rawUrl: String, isTopFrame: Boolean = true): SnapchatNavigationDecision {
    val url = cleanUrl(rawUrl) ?: return SnapchatNavigationDecision.Block
    if (url == "about:blank" || url == "about:srcdoc") return SnapchatNavigationDecision.Allow
    val scheme = url.substringBefore(':', "").lowercase(Locale.ROOT)
    if (scheme == "http" || scheme == "https") {
        val parsed = parseHttpUrl(url) ?: return SnapchatNavigationDecision.Block
        if (parsed.scheme == "https" && (isSnapchatHost(parsed.host) || isSnapchatAuthHost(parsed.host))) {
            return SnapchatNavigationDecision.Allow
        }
        if (!isTopFrame) return SnapchatNavigationDecision.Block
        return SnapchatNavigationDecision.External(url)
    }
    if (!isTopFrame) return SnapchatNavigationDecision.Block
    if (scheme == "mailto") {
        return if (url.length > "mailto:".length) SnapchatNavigationDecision.External(url) else SnapchatNavigationDecision.Block
    }
    if (scheme == "tel") {
        return if (Regex("^tel:[+0-9().-]+$", RegexOption.IGNORE_CASE).matches(url)) {
            SnapchatNavigationDecision.External(url)
        } else {
            SnapchatNavigationDecision.Block
        }
    }
    return SnapchatNavigationDecision.Block
}

fun snapchatExternalUrl(rawUrl: String): String? =
    (classifySnapchatNavigation(rawUrl) as? SnapchatNavigationDecision.External)?.url

fun snapchatOriginWhitelist(): List<String> = listOf("*")

fun snapchatAuthPath(path: String): Boolean {
    val clean = path.ifEmpty { "/" }.split(Regex("[?#]")).firstOrNull().orEmpty().ifEmpty { "/" }
    return Regex(
        "^/(?:v2/)?(?:login|logout|signin|sign-in|signup|sign-up|register|forgot|reset|password|verify(?:-email|_email)?|verification|mfa|two-factor|2fa|challenge|captcha|oauth|callback|connect)(?:/|$)",
        RegexOption.IGNORE_CASE,
    ).containsMatchIn(clean)
}

fun snapchatIsLoginUrl(rawUrl: String): Boolean {
    val parsed = parseHttpsUrl(rawUrl) ?: return false
    return isSnapchatHost(parsed.host) && snapchatAuthPath(parsed.path)
}

fun snapchatSignedInUrl(rawUrl: String): Boolean {
    val parsed = parseHttpsUrl(rawUrl) ?: return false
    if (!isSnapchatHost(parsed.host)) return false
    if (snapchatAuthPath(parsed.path)) return false
    if (parsed.host == "web.snapchat.com") return true
    if (Regex("^/v2/welcome(?:/|$)", RegexOption.IGNORE_CASE).containsMatchIn(parsed.path)) return true
    if (parsed.host == "www.snapchat.com" && Regex("^/welcome(?:/|$)", RegexOption.IGNORE_CASE).containsMatchIn(parsed.path)) return true
    return false
}

fun snapchatCookieOrigins(cookieDomains: List<String>? = null): List<String> {
    val origins = SNAPCHAT_COOKIE_ORIGINS.toMutableList()
    if (cookieDomains == null) return origins
    for (raw in cookieDomains) {
        val host = normalizeHost(raw.trim().trimStart('.')) ?: continue
        if (!isSnapchatDomain(host)) continue
        val origin = "https://$host/"
        if (origin !in origins) origins.add(origin)
    }
    return origins
}

data class SnapchatCookie(
    val name: String,
    val value: String,
    val domain: String? = null,
    val path: String? = null,
    val secure: Boolean = true,
    val httpOnly: Boolean = false,
    val sameSite: String? = null,
    val expirationDate: Double? = null,
)

private const val EPOCH_SECONDS_MS_THRESHOLD = 1e12

private fun expiryFromNumeric(raw: Double): Double? {
    if (!raw.isFinite()) return null
    if (raw <= 0) return raw
    val seconds = if (raw > EPOCH_SECONDS_MS_THRESHOLD) raw / 1000.0 else raw
    if (!seconds.isFinite() || seconds <= 0) return null
    if (seconds > 253_402_300_800.0) return null
    return Math.floor(seconds)
}

fun parseSnapchatCookieExpiry(value: Any?): Double? {
    if (value is Number) return expiryFromNumeric(value.toDouble())
    if (value !is String) return null
    val raw = value.trim()
    if (raw.isEmpty()) return null
    if (Regex("^[+-]?\\d+(?:\\.\\d+)?$").matches(raw)) {
        val number = raw.toDoubleOrNull() ?: return null
        return expiryFromNumeric(number)
    }
    val normalized = normalizeDateString(raw)
    val parsed = parseDateMillis(normalized) ?: return null
    return expiryFromNumeric(parsed / 1000.0)
}

private fun normalizeDateString(raw: String): String {
    val gmt = Regex("\\s*(?:GMT|UTC)([+-])(\\d{1,2})(?::?(\\d{2}))?$", RegexOption.IGNORE_CASE).find(raw)
    if (gmt != null) {
        val hours = gmt.groupValues[2].padStart(2, '0')
        val minutes = gmt.groupValues[3].ifEmpty { "00" }
        return raw.substring(0, gmt.range.first) + "${gmt.groupValues[1]}$hours:$minutes"
    }
    if (Regex("\\s+(?:GMT|UTC)$", RegexOption.IGNORE_CASE).containsMatchIn(raw)) {
        return Regex("\\s+(?:GMT|UTC)$", RegexOption.IGNORE_CASE).replace(raw, " GMT")
    }
    return Regex("([+-]\\d{2})(\\d{2})$").replace(raw, "$1:$2")
}

private fun parseDateMillis(value: String): Long? {
    try {
        return Instant.parse(value).toEpochMilli()
    } catch (_: Exception) {
        // Try common HTTP / RFC formats.
    }
    val patterns = listOf(
        DateTimeFormatter.RFC_1123_DATE_TIME,
        DateTimeFormatter.ofPattern("EEE, dd MMM yyyy HH:mm:ss Z", Locale.US),
        DateTimeFormatter.ofPattern("EEE, dd MMM yyyy HH:mm:ss z", Locale.US),
        DateTimeFormatter.ofPattern("EEE, dd MMM yyyy HH:mm:ss'Z'", Locale.US),
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US),
        DateTimeFormatter.ISO_OFFSET_DATE_TIME,
    )
    for (pattern in patterns) {
        try {
            return ZonedDateTime.parse(value, pattern).toInstant().toEpochMilli()
        } catch (_: Exception) {
            // Next pattern.
        }
    }
    for (pattern in listOf(
        "EEE, dd MMM yyyy HH:mm:ss Z",
        "EEE, dd MMM yyyy HH:mm:ss z",
        "EEE, dd MMM yyyy HH:mm:ss 'Z'",
        "EEE, dd MMM yyyy HH:mm:ss ZZZ",
    )) {
        try {
            val format = java.text.SimpleDateFormat(pattern, Locale.US).apply {
                isLenient = true
                timeZone = java.util.TimeZone.getTimeZone("UTC")
            }
            return format.parse(value)?.time
        } catch (_: Exception) {
            // Next pattern.
        }
    }
    return null
}

private fun parseBoolean(value: Any?): Boolean? = when (value) {
    is Boolean -> value
    is Number -> value.toDouble() != 0.0
    is String -> when (value.trim().lowercase(Locale.ROOT)) {
        "true", "1" -> true
        "false", "0" -> false
        else -> null
    }
    else -> null
}

private fun normalizeSameSite(value: Any?): String? {
    if (value !is String) return null
    val raw = value.trim()
    if (raw.isEmpty()) return null
    return when (raw.lowercase(Locale.ROOT)) {
        "strict" -> "Strict"
        "lax", "unspecified" -> "Lax"
        "none", "no_restriction" -> "None"
        else -> raw.take(32)
    }
}

private fun originHostname(origin: String?): String? {
    if (origin.isNullOrEmpty()) return null
    val match = Regex("^https?://([^/?#:@]+)(?::\\d+)?(?:[/?#]|$)", RegexOption.IGNORE_CASE)
        .find(origin.trim()) ?: return null
    val host = normalizeHost(match.groupValues[1]) ?: return null
    return if (isSnapchatDomain(host)) host else null
}

private data class CookieValue(
    val value: String,
    val domain: String? = null,
    val path: String? = null,
    val secure: Boolean? = null,
    val httpOnly: Boolean? = null,
    val sameSite: String? = null,
    val expirationDate: Double? = null,
)

private fun parseMapValue(raw: String, nowSeconds: Double): CookieValue {
    val parts = raw.split(";")
    var value = parts.firstOrNull()?.trim().orEmpty()
    var domain: String? = null
    var path: String? = null
    var secure: Boolean? = null
    var httpOnly: Boolean? = null
    var sameSite: String? = null
    var expiration: Double? = null
    for (tokenRaw in parts.drop(1)) {
        val token = tokenRaw.trim()
        val eq = token.indexOf('=')
        val key = (if (eq < 0) token else token.substring(0, eq)).trim().lowercase(Locale.ROOT)
        val valuePart = if (eq < 0) "" else token.substring(eq + 1).trim()
        when (key) {
            "domain" -> domain = valuePart
            "path" -> path = valuePart
            "secure" -> secure = true
            "httponly" -> httpOnly = true
            "samesite" -> sameSite = valuePart
            "expires" -> parseSnapchatCookieExpiry(valuePart)?.let { expiration = it }
            "max-age" -> valuePart.toIntOrNull()?.let { expiration = nowSeconds + it }
        }
    }
    return CookieValue(value, domain, path, secure, httpOnly, sameSite, expiration)
}

private fun normalizeCookieEntry(
    record: Map<String, Any?>,
    fallbackName: String?,
    origin: String?,
    nowSeconds: Double,
): SnapchatCookie? {
    val name = (record["name"] as? String)?.trim()
        ?: fallbackName?.trim()
        ?: return null
    if (name.isEmpty() || name.length > 256 || Regex("[\\u0000-\\u001f\\u007f;=,\\s]").containsMatchIn(name)) {
        return null
    }
    val value = record["value"]
    if (value !is String || value.length > 4096) return null
    if (Regex("[\\u0000-\\u0008\\u000a-\\u001f\\u007f;]").containsMatchIn(value)) return null

    val rawDomain = listOf("domain", "host", "host_key").firstNotNullOfOrNull { key ->
        (record[key] as? String)?.trim()?.takeIf { it.isNotEmpty() }?.lowercase(Locale.ROOT)
    }.orEmpty()
    val hadExplicitDomain = rawDomain.isNotEmpty()
    var domain = rawDomain.removeSuffix(".")
    if (hadExplicitDomain) {
        if (!Regex("^\\.?[a-z0-9-]+(?:\\.[a-z0-9-]+)+$").matches(domain)) return null
        if (!isSnapchatDomain(domain)) return null
    }
    if (name.startsWith("__Host-")) {
        val bare = domain.trimStart('.')
        if (bare.isEmpty() || bare == "snapchat.com" || !isSnapchatDomain(bare)) {
            val originHost = originHostname(origin)
            domain = if (name == SNAPCHAT_AUTH_COOKIE || name == "sc-a-auth-session") {
                "accounts.snapchat.com"
            } else if (hadExplicitDomain) {
                "web.snapchat.com"
            } else if (originHost != null && originHost != "snapchat.com") {
                originHost
            } else {
                "web.snapchat.com"
            }
        } else {
            domain = bare
        }
    } else if (!hadExplicitDomain) {
        domain = ".snapchat.com"
    } else if (domain == "snapchat.com") {
        domain = ".snapchat.com"
    }

    val rawPath = (record["path"] as? String)?.trim().orEmpty()
    var path = rawPath.ifEmpty { "/" }
    if (!path.startsWith("/") || path.length > 1024 || Regex("[\\u0000-\\u001f\\u007f;]").containsMatchIn(path)) {
        path = "/"
    }
    if (name.startsWith("__Host-")) path = "/"

    val secureRaw = parseBoolean(record["secure"])
    val httpOnlyRaw = parseBoolean(record["httpOnly"] ?: record["httponly"])
    val sameSite = normalizeSameSite(record["sameSite"] ?: record["samesite"])
    val expirationDate = parseSnapchatCookieExpiry(
        record["expirationDate"] ?: record["expires"] ?: record["expiry"],
    )
    if (expirationDate != null && expirationDate <= nowSeconds) return null
    return SnapchatCookie(
        name = name,
        value = value,
        domain = domain,
        path = path,
        secure = secureRaw ?: true,
        httpOnly = httpOnlyRaw ?: false,
        sameSite = sameSite,
        expirationDate = expirationDate,
    )
}

private fun dedupeCookies(cookies: List<SnapchatCookie>): List<SnapchatCookie> {
    val byKey = LinkedHashMap<String, SnapchatCookie>()
    for (cookie in cookies) {
        val key = "${cookie.name}|${cookie.domain.orEmpty()}|${cookie.path ?: "/"}"
        byKey.remove(key)
        byKey[key] = cookie
    }
    return byKey.values.toList()
}

private fun isRecordMap(value: Any?): Boolean = value is Map<*, *>

fun normalizeSnapchatCookies(
    cookies: Any?,
    origin: String? = null,
    nowSeconds: Double = System.currentTimeMillis() / 1000.0,
): List<SnapchatCookie> {
    if (cookies == null) return emptyList()
    val out = ArrayList<SnapchatCookie>()
    when (cookies) {
        is List<*> -> {
            for (entry in cookies) {
                val map = (entry as? Map<*, *>)?.entries
                    ?.filter { it.key is String }
                    ?.associate { (it.key as String) to it.value }
                    ?: continue
                normalizeCookieEntry(map, null, origin, nowSeconds)?.let { out.add(it) }
            }
        }
        is Map<*, *> -> {
            if (cookies.containsKey("cookies")) {
                return normalizeSnapchatCookies(cookies["cookies"], origin, nowSeconds)
            }
            val name = cookies["name"]
            val value = cookies["value"]
            if (name is String && value is String) {
                val map = cookies.entries.filter { it.key is String }.associate { (it.key as String) to it.value }
                normalizeCookieEntry(map, null, origin, nowSeconds)?.let { out.add(it) }
            } else {
                for ((rawName, raw) in cookies) {
                    val cookieName = rawName as? String ?: continue
                    val record: Map<String, Any?> = when (raw) {
                        is String -> {
                            val parsed = parseMapValue(raw, nowSeconds)
                            mapOf(
                                "name" to cookieName,
                                "value" to parsed.value,
                                "domain" to parsed.domain,
                                "path" to parsed.path,
                                "secure" to parsed.secure,
                                "httpOnly" to parsed.httpOnly,
                                "sameSite" to parsed.sameSite,
                                "expirationDate" to parsed.expirationDate,
                            )
                        }
                        is Map<*, *> -> raw.entries.filter { it.key is String }.associate { (it.key as String) to it.value } + ("name" to cookieName)
                        else -> continue
                    }
                    normalizeCookieEntry(record, cookieName, origin, nowSeconds)?.let { out.add(it) }
                }
            }
        }
        is String -> {
            for (part in cookies.split(";")) {
                val token = part.trim()
                val eq = token.indexOf('=')
                if (eq <= 0) continue
                val name = token.substring(0, eq).trim()
                val value = token.substring(eq + 1).trim()
                val record = mapOf("name" to name, "value" to value)
                normalizeCookieEntry(record, null, origin, nowSeconds)?.let { out.add(it) }
            }
        }
    }
    return dedupeCookies(out)
}

data class SnapchatCookieJar(val origin: String? = null, val cookies: Any?)

fun harvestSnapchatCookies(
    jars: List<SnapchatCookieJar>,
    nowSeconds: Double = System.currentTimeMillis() / 1000.0,
): List<SnapchatCookie> {
    val combined = ArrayList<SnapchatCookie>()
    for (jar in jars) {
        combined.addAll(normalizeSnapchatCookies(jar.cookies, jar.origin, nowSeconds))
    }
    return dedupeCookies(combined)
}

fun isSnapchatAuthCookieName(name: String): Boolean =
    name.trim() in SNAPCHAT_AUTH_COOKIE_NAMES

fun snapchatAuthCookiePresent(cookies: Any?): Boolean =
    normalizeSnapchatCookies(cookies).any { it.value.trim().isNotEmpty() && isSnapchatAuthCookieName(it.name) }

data class SnapchatSessionProbe(
    val url: String,
    val signedInPage: Boolean,
    val hasAppShell: Boolean,
)

private fun jsonStringField(raw: String, key: String): String? {
    val match = Regex("\"" + Regex.escape(key) + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").find(raw)
        ?: return null
    val value = match.groupValues[1]
    return value.replace("\\\"", "\"").replace("\\\\", "\\")
}

private fun jsonBooleanField(raw: String, key: String): Boolean {
    val match = Regex("\"" + Regex.escape(key) + "\"\\s*:\\s*(true|false)").find(raw) ?: return false
    return match.groupValues[1] == "true"
}

fun parseSnapchatProbe(raw: String, expectedNonce: String? = null): SnapchatSessionProbe? {
    if (!raw.trimStart().startsWith("{")) return null
    if (jsonStringField(raw, "type") != SNAPCHAT_SESSION_PROBE_TYPE) return null
    if (!expectedNonce.isNullOrEmpty() && jsonStringField(raw, "nonce") != expectedNonce) return null
    val url = jsonStringField(raw, "url")?.takeIf { it.isNotEmpty() && it.length <= 2048 } ?: return null
    if (!snapchatPageUrl(url)) return null
    return SnapchatSessionProbe(
        url = url,
        signedInPage = jsonBooleanField(raw, "signedInPage"),
        hasAppShell = jsonBooleanField(raw, "hasAppShell"),
    )
}

data class SnapchatSignInReadiness(
    val hasCookies: Boolean,
    val hasAuthCookie: Boolean,
    val signedInPage: Boolean,
    val ready: Boolean,
)

fun snapchatSignInReady(
    cookies: Any?,
    url: String,
    probe: SnapchatSessionProbe? = null,
): SnapchatSignInReadiness {
    val list = normalizeSnapchatCookies(cookies)
    val hasCookies = list.isNotEmpty()
    val hasAuthCookie = list.any { it.value.trim().isNotEmpty() && isSnapchatAuthCookieName(it.name) }
    val probeSignedIn = probe != null && probe.signedInPage && probe.url.isNotEmpty() && snapchatPageUrl(probe.url)
    val signedInPage = snapchatSignedInUrl(url) || probeSignedIn
    return SnapchatSignInReadiness(
        hasCookies = hasCookies,
        hasAuthCookie = hasAuthCookie,
        signedInPage = signedInPage,
        ready = signedInPage && hasAuthCookie,
    )
}

data class SnapchatWebSession(
    val cookies: List<SnapchatCookie>,
    val userAgent: String,
    val loginUrl: String? = null,
)

fun buildSnapchatWebSession(
    cookies: List<SnapchatCookie>,
    userAgent: String,
    loginUrl: String? = null,
    nowSeconds: Double = System.currentTimeMillis() / 1000.0,
): SnapchatWebSession? {
    val normalized = dedupeCookies(
        cookies.filter { cookie ->
            cookie.name.trim().isNotEmpty() &&
                cookie.value.length <= 4096 &&
                !(cookie.expirationDate != null && cookie.expirationDate.isFinite() && cookie.expirationDate <= nowSeconds)
        },
    )
    if (normalized.isEmpty()) return null
    val ua = userAgent.trim()
    if (ua.isEmpty() || ua.length > 512 || Regex("[\\r\\n\\u0000]").containsMatchIn(ua)) return null
    return SnapchatWebSession(normalized, ua, loginUrl?.takeIf { it.isNotEmpty() })
}

fun shouldDeletePendingSnapchatAccount(
    reconnecting: Boolean,
    verifyAttempted: Boolean,
    clearRejection: Boolean,
): Boolean {
    if (reconnecting) return false
    if (!verifyAttempted) return true
    return clearRejection
}

data class SnapchatVerifyRequest(val cookies: List<SnapchatCookie>, val userAgent: String)

fun snapchatVerifyRequest(session: SnapchatWebSession): SnapchatVerifyRequest =
    SnapchatVerifyRequest(session.cookies, session.userAgent)

data class SnapchatLoginConfig(
    val loginUrl: String,
    val userAgent: String,
    val cookieDomains: List<String>,
)

val SNAPCHAT_DEFAULT_LOGIN_CONFIG = SnapchatLoginConfig(
    SNAPCHAT_LOGIN_URL,
    SNAPCHAT_DESKTOP_USER_AGENT,
    SNAPCHAT_COOKIE_DOMAINS,
)

fun snapchatLoginConfig(
    loginUrl: String? = null,
    userAgent: String? = null,
    cookieDomains: List<String>? = null,
): SnapchatLoginConfig {
    val rawUrl = loginUrl?.let { cleanUrl(it) }
    val parsedUrl = rawUrl?.let { parseHttpsUrl(it) }
    val resolvedUrl = if (
        rawUrl != null &&
        rawUrl.length <= 2048 &&
        parsedUrl != null &&
        isSnapchatHost(parsedUrl.host) &&
        snapchatAuthPath(parsedUrl.path)
    ) {
        rawUrl
    } else {
        SNAPCHAT_LOGIN_URL
    }
    val rawUa = userAgent?.trim().orEmpty()
    val resolvedUa = if (rawUa.isNotEmpty() && rawUa.length <= 512 && !Regex("[\\r\\n\\u0000]").containsMatchIn(rawUa)) {
        rawUa
    } else {
        SNAPCHAT_DESKTOP_USER_AGENT
    }
    val domains = ArrayList<String>()
    for (entry in cookieDomains.orEmpty()) {
        val domain = entry.trim().lowercase(Locale.ROOT)
        if (domain.isEmpty() || !Regex("^\\.?[a-z0-9-]+(?:\\.[a-z0-9-]+)+$").matches(domain)) continue
        if (!isSnapchatDomain(domain)) continue
        if (domain !in domains) domains.add(domain)
    }
    return SnapchatLoginConfig(
        loginUrl = resolvedUrl,
        userAgent = resolvedUa,
        cookieDomains = if (domains.isNotEmpty()) domains else SNAPCHAT_COOKIE_DOMAINS,
    )
}

private fun errorText(code: Any?, message: Any?, detail: Any? = null, error: Any? = null): String =
    listOf(code, message, detail, error)
        .filterIsInstance<String>()
        .joinToString(" ")
        .lowercase(Locale.ROOT)

fun snapchatSessionError(code: String? = null, message: String? = null): String? {
    val text = errorText(code, message)
    if (text.trim().isEmpty()) return null
    if (Regex("browser_unavailable|could not be opened for verification|browser missing|failed to launch|chromium").containsMatchIn(text)) {
        return SNAPCHAT_VERIFY_UNAVAILABLE
    }
    if (Regex("cookies? (?:are|is) required|no usable snapchat cookies|missing cookies|cookies missing|cookies are missing|storage_state contains no usable").containsMatchIn(text)) {
        return SNAPCHAT_MISSING_COOKIE
    }
    if (Regex("login_rejected|did not accept these cookies|invalid cookie|session rejected|rejected the session|authentication failed|unauthorized|login_required|expired or signed out|cookies? (?:have )?expired|signed out").containsMatchIn(text)) {
        return SNAPCHAT_SESSION_REJECTED
    }
    if (Regex("not signed in|sign in again").containsMatchIn(text)) return SNAPCHAT_NOT_SIGNED_IN
    return null
}

fun snapchatLoginCodeMessage(code: String?): String? = when (code?.trim()?.lowercase(Locale.ROOT)) {
    "login_rejected" -> SNAPCHAT_SESSION_REJECTED
    "browser_unavailable" -> SNAPCHAT_VERIFY_UNAVAILABLE
    else -> null
}

fun snapchatAccountFailure(status: String?, lastError: String?): String? {
    val raw = lastError?.trim().orEmpty()
    val mapped = snapchatSessionError(message = raw.ifEmpty { null })
    if (mapped != null) return mapped
    if (status != "error") return null
    if (raw.isNotEmpty()) return raw
    return SNAPCHAT_SESSION_REJECTED
}

private fun scrubSnapchatText(value: String, max: Int): String {
    var out = value
    out = Regex("https?://\\S+", RegexOption.IGNORE_CASE).replace(out, "[url]")
    out = Regex("\\b(?:Cookie|Set-Cookie)\\s*:\\s*[^\\r\\n]+", RegexOption.IGNORE_CASE).replace(out, "Cookie: [redacted]")
    out = Regex("\\bAuthorization\\s*:\\s*Bearer\\s+\\S+", RegexOption.IGNORE_CASE)
        .replace(out, "Authorization: Bearer [redacted]")
    out = Regex("\\bBearer\\s+[A-Za-z0-9._~+/=-]+", RegexOption.IGNORE_CASE).replace(out, "Bearer [redacted]")
    out = Regex("\\b(?:__Host-[A-Za-z0-9_-]+|sc-a-[A-Za-z0-9_-]+|sc-[A-Za-z0-9_-]+)=([^\\s&;]+)", RegexOption.IGNORE_CASE)
        .replace(out) { match -> match.value.substringBefore('=') + "=[redacted]" }
    out = Regex("\\b(?:cookies|user_agent|session|token|secret|password)=([^\\s&;]+)", RegexOption.IGNORE_CASE)
        .replace(out) { match -> match.value.substringBefore('=') + "=[redacted]" }
    out = out.replace(Regex("\\s+"), " ").trim()
    return out.take(max)
}

fun redactSnapchatSecrets(value: String, max: Int = 180): String = scrubSnapchatText(value, max)

fun snapchatIssueLine(stage: String, errorName: String = "Error", errorMessage: String = ""): String {
    val safeName = scrubSnapchatText(errorName.ifEmpty { "Error" }, 80).ifEmpty { "Error" }
    val cleaned = scrubSnapchatText(errorMessage, 180)
    return "ppipac snapchat-login $stage: $safeName${if (cleaned.isNotEmpty()) ": $cleaned" else ""}"
}

data class SnapchatLoginRecovery(
    val generation: Int = 0,
    val stopped: Boolean = false,
    val reloading: Boolean = false,
)

val SNAPCHAT_LOGIN_RECOVERY_INITIAL = SnapchatLoginRecovery()

fun snapchatRecoveryReset(state: SnapchatLoginRecovery): SnapchatLoginRecovery =
    state.copy(stopped = false, reloading = false)

fun snapchatRecoveryReloadStarted(state: SnapchatLoginRecovery): SnapchatLoginRecovery =
    state.copy(generation = state.generation + 1, stopped = false, reloading = true)

fun snapchatRecoveryLoadStarted(state: SnapchatLoginRecovery): SnapchatLoginRecovery =
    state.copy(stopped = false, reloading = false)

fun snapchatRecoveryProcessGone(
    state: SnapchatLoginRecovery,
    visible: Boolean,
    generation: Int,
): SnapchatLoginRecovery {
    if (!visible) return state
    if (generation != state.generation) return state
    if (state.reloading || state.stopped) return state
    return state.copy(stopped = true)
}
