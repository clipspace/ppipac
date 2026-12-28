package dev.ppipac.spike.data

/**
 * Per-chat notification level rules from `lib/notification-level.ts`: the
 * stored level, the effective level (with a legacy mute boolean and the
 * network mute deadline), the optimistic cache update and the legacy-compatible
 * PATCH body.
 */
enum class NotificationLevel(val wire: String) {
    All("all"),
    Mentions("mentions"),
    None("none"),
}

/** `isNotificationLevel()`: only the three exact wire strings are valid. */
fun parseNotificationLevel(raw: String?): NotificationLevel? = when (raw) {
    "all" -> NotificationLevel.All
    "mentions" -> NotificationLevel.Mentions
    "none" -> NotificationLevel.None
    else -> null
}

/**
 * The level stored on the chat. Older servers omit `notification_level`, so
 * fall back to the effective mute boolean they do send.
 */
fun notificationLevelOf(raw: String?, muted: Boolean): NotificationLevel =
    parseNotificationLevel(raw) ?: if (muted) NotificationLevel.None else NotificationLevel.All

/**
 * The level the user actually experiences, mirroring
 * `effective_notification_level_at` on the server: `none` is always a full
 * mute; `mentions` is authoritative and never narrowed by a network mute;
 * `all` becomes `none` while `muted` is true or `muted_until` is in the future.
 */
fun effectiveNotificationLevel(chat: Chat, nowMs: Long = System.currentTimeMillis()): NotificationLevel {
    return when (chat.notificationLevel) {
        NotificationLevel.Mentions -> NotificationLevel.Mentions
        NotificationLevel.None -> NotificationLevel.None
        NotificationLevel.All -> {
            if (chat.muted) return NotificationLevel.None
            val until = parseInstant(chat.mutedUntil)?.toEpochMilli()
            if (until != null && until > nowMs) NotificationLevel.None else NotificationLevel.All
        }
    }
}

/** Optimistic local copy after choosing a level; `all` clears a network mute. */
fun withNotificationLevel(chat: Chat, level: NotificationLevel): Chat = chat.copy(
    notificationLevel = level,
    muted = level == NotificationLevel.None,
    mutedUntil = if (level == NotificationLevel.All) null else chat.mutedUntil,
)

/** Legacy-compatible PATCH body for a notification level. */
data class NotificationPatch(
    val notificationLevel: NotificationLevel,
    val muted: Boolean,
)

fun chatNotificationPatch(level: NotificationLevel): NotificationPatch =
    NotificationPatch(level, level == NotificationLevel.None)
