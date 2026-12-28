package dev.ppipac.spike.data

import java.util.Locale

/**
 * The inbox's filter chips and search, from `apps/mobile/app/(app)/index.tsx`:
 * five filters, the unread/snoozed totals counted per chat, and the visible
 * list with snoozed chats parked in their own tab, pinned chats on top and a
 * case-insensitive search over the row's text (a muted chat hides its preview
 * and newest text from search).
 */
enum class InboxFilter { All, Unread, Archived, Starred, Snoozed }

/** Local per-chat prefs the filter/search reads; empty until the prefs row lands. */
data class InboxFilterPrefs(
    val starred: Set<String> = emptySet(),
    val pinned: Set<String> = emptySet(),
    val labels: Map<String, List<String>> = emptyMap(),
    val nicknames: Map<String, String> = emptyMap(),
)

data class InboxEmptyCopy(val title: String, val body: String)

/** `isSnoozed()` in `lib/scheduling.ts`: a snooze in the future hides the chat. */
internal fun isSnoozed(chat: Chat, nowMs: Long): Boolean {
    val until = parseInstant(chat.snoozedUntil)?.toEpochMilli() ?: return false
    return until > nowMs
}

/** `index.tsx` unread total: chats (not messages) with unread > 0, unmuted and not snoozed. */
internal fun inboxUnreadTotal(chats: List<Chat>, nowMs: Long): Int =
    chats.count {
        effectiveNotificationLevel(it, nowMs) != NotificationLevel.None &&
            !isSnoozed(it, nowMs) &&
            it.unreadCount > 0
    }

/** `index.tsx` snoozed total. */
internal fun inboxSnoozedTotal(chats: List<Chat>, nowMs: Long): Int =
    chats.count { isSnoozed(it, nowMs) }

/** `FILTER_LABELS` from `en.ts`. */
internal fun inboxFilterLabel(filter: InboxFilter): String = when (filter) {
    InboxFilter.All -> "All"
    InboxFilter.Unread -> "Unread"
    InboxFilter.Archived -> "Archived"
    InboxFilter.Starred -> "Starred"
    InboxFilter.Snoozed -> "Snoozed"
}

/** The filtered-empty copy from `en.ts`; the filter's copy wins over a query. */
internal fun inboxEmptyCopy(filter: InboxFilter, query: String): InboxEmptyCopy = when (filter) {
    InboxFilter.Unread -> InboxEmptyCopy(
        "Nothing unread.",
        "Every conversation in this filter has been read.",
    )
    InboxFilter.Archived -> InboxEmptyCopy(
        "Nothing archived.",
        "Archived conversations stay here until you unarchive them.",
    )
    InboxFilter.Starred -> InboxEmptyCopy(
        "No starred conversations.",
        "Star a conversation from its details. Stars are local to this device.",
    )
    InboxFilter.Snoozed -> InboxEmptyCopy(
        "Nothing snoozed.",
        "Snooze a conversation from its details to park it here.",
    )
    InboxFilter.All -> InboxEmptyCopy(
        "No conversations match.",
        "Nothing here matches \u201C${query.trim()}\u201D.",
    )
}

/** The "Clear search and filters" button copy. */
internal const val INBOX_CLEAR_FILTERS = "Clear search and filters"

/**
 * The visible inbox rows in display order. A snoozed chat only appears under
 * the Snoozed filter; everything else follows the pinned-first, newest-activity
 * order.
 */
internal fun visibleInboxChats(
    chats: List<Chat>,
    query: String,
    filter: InboxFilter,
    prefs: InboxFilterPrefs = InboxFilterPrefs(),
    contacts: List<Contact> = emptyList(),
    deviceContacts: List<DeviceName> = emptyList(),
    nowMs: Long,
): List<Chat> {
    val searchPrefs = prefs.labels.keys.union(prefs.nicknames.keys).associateWith { id ->
        ContactSearchPrefs(
            labels = prefs.labels[id].orEmpty(),
            nickname = prefs.nicknames[id],
        )
    }
    val searchOptions = ContactSearchOptions(
        contacts = contacts,
        prefs = searchPrefs,
        deviceContacts = deviceContacts,
    )
    val matching = chats.filter { chat ->
        val snoozed = isSnoozed(chat, nowMs)
        if (filter == InboxFilter.Snoozed) {
            if (!snoozed) return@filter false
        } else if (snoozed) {
            return@filter false
        }
        val muted = effectiveNotificationLevel(chat, nowMs) == NotificationLevel.None
        if (filter == InboxFilter.Unread && (muted || chat.unreadCount == 0)) {
            return@filter false
        }
        if (filter == InboxFilter.Archived && !chat.archived) return@filter false
        if (filter == InboxFilter.Starred && chat.id !in prefs.starred) return@filter false
        chatMatchesQuery(chat, query, searchOptions)
    }

    val pinned = prefs.pinned
    return matching.sortedWith(
        compareByDescending<Chat> { if (it.pinned || it.id in pinned) 1 else 0 }
            .thenByDescending {
                val chatAt = parseInstant(it.lastMessageAt)?.toEpochMilli() ?: -1L
                val messageAt = parseInstant(it.lastMessageTimestamp)?.toEpochMilli() ?: -1L
                maxOf(chatAt, messageAt)
            }
            .thenBy { it.title.lowercase(Locale.ROOT) },
    )
}
