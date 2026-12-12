//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.util

/**
 * Parsing for the server address a user types. Mirrors
 * apps/mobile/lib/server-url.ts so the two clients accept the same input.
 */
object ServerUrl {

    fun normalize(raw: String): String {
        var value = raw.trim()
        require(value.isNotEmpty()) { "Enter the address of your ppipac server." }

        if (!Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE).containsMatchIn(value)) {
            val bare = value.split(Regex("[/?#]"), limit = 2).first()
            val hostOnly = bare.replace(Regex(":\\d+$"), "")
            value = "${if (isLocalHost(hostOnly)) "http" else "https"}://$value"
        }

        val match = Regex("^(https?)://([^/?#]+)(/[^?#]*)?(?:[?#].*)?$", RegexOption.IGNORE_CASE)
            .matchEntire(value)
            ?: throw IllegalArgumentException("That is not a valid address. Try http://192.168.1.20:8080.")

        var protocol = (match.groupValues[1]).lowercase()
        if (protocol != "http" && protocol != "https") {
            throw IllegalArgumentException("Use http:// or https://.")
        }

        val host = match.groupValues[2].trim()
        if (host.isEmpty() || host.any { it.isWhitespace() } || host.contains("@")) {
            throw IllegalArgumentException("That is not a valid address. Try http://192.168.1.20:8080.")
        }
        if (!host.contains(".") && !host.contains(":") && host != "localhost") {
            throw IllegalArgumentException("Add a port, for example http://myserver:8080.")
        }

        val explicitPort = if (host.startsWith("[")) {
            Regex("^\\[[^]]+]:\\d+$").matches(host)
        } else {
            Regex(":\\d+$").containsMatchIn(host)
        }
        val hostOnly = if (host.startsWith("[")) {
            host.replace(Regex("]:\\d+$"), "]")
        } else {
            host.replace(Regex(":\\d+$"), "")
        }
        if (protocol == "http" && !explicitPort && !isLocalHost(hostOnly)) {
            protocol = "https"
        }

        var path = match.groupValues[3].replace(Regex("/+$"), "")
        path = path.replace(Regex("/api/v1$", RegexOption.IGNORE_CASE), "")
        return "$protocol://$host$path"
    }

    /** Hosts that are only reachable on a LAN and therefore use plain http. */
    fun isLocalHost(host: String): Boolean {
        val name = host.lowercase()
        return name == "localhost" ||
            name.endsWith(".local") ||
            name == "[::1]" ||
            name == "::1" ||
            name.startsWith("127.") ||
            name.startsWith("10.") ||
            name.startsWith("192.168.") ||
            name.startsWith("169.254.") ||
            Regex("^172\\.(1[6-9]|2\\d|3[01])\\.").containsMatchIn(name) ||
            name.startsWith("[fc") ||
            name.startsWith("[fd") ||
            name.startsWith("[fe80")
    }
}
