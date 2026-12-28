package dev.ppipac.spike.data

/**
 * Trim message `raw_metadata` to the keys this client actually reads, ported
 * from `apps/mobile/lib/raw-metadata.ts` and `lib/cache-sanitize.ts`.
 */
val RAW_METADATA_KEYS: List<String> = listOf(
    "transcript",
    "ephemeral",
    "expires_at",
    "disappearing",
    "media_group_id",
    "media_group_role",
    "caption_of",
    "send_error",
    "sms_error",
    "media_unavailable_reason",
    "media_unavailable_size",
    "content_type",
    "media_unavailable",
    "forwarded_from",
    "mention_jids",
    "mention_all",
    "call_id",
    "status",
    "is_video",
    "is_group",
    "caller_phone_number",
    "instagram_post_url",
    "instagram_shortcode",
)

private val KEPT_RAW_METADATA: Set<String> = RAW_METADATA_KEYS.toSet()

fun trimRawMetadata(raw: Any?): Map<String, Any?>? {
    val source = raw as? Map<*, *> ?: return null
    val trimmed = LinkedHashMap<String, Any?>()
    for ((key, value) in source) {
        if (key !is String || key !in KEPT_RAW_METADATA) continue
        if (value == null) continue
        trimmed[key] = value
    }
    return trimmed.ifEmpty { null }
}

/** Recursively trim `raw_metadata` entries in a persisted/cached value tree. */
fun trimPersistedRawMetadata(value: Any?): Any? {
    if (value is List<*>) {
        var changed = false
        val next = value.map { entry ->
            val cleaned = trimPersistedRawMetadata(entry)
            if (cleaned !== entry) changed = true
            cleaned
        }
        return if (changed) next else value
    }
    if (value !is Map<*, *>) return value
    var changed = false
    val next = LinkedHashMap<Any?, Any?>()
    for ((key, entry) in value) {
        if (key == "raw_metadata" && entry is Map<*, *>) {
            val trimmed = trimRawMetadata(entry)
            next[key] = trimmed
            if (trimmed != entry) changed = true
            continue
        }
        if (key == "raw_metadata" && entry is List<*>) {
            val trimmed = trimRawMetadata(entry)
            next[key] = trimmed
            if (trimmed != entry) changed = true
            continue
        }
        val cleaned = trimPersistedRawMetadata(entry)
        next[key] = cleaned
        if (cleaned !== entry) changed = true
    }
    return if (changed) next else value
}
