package dev.ppipac.spike

import dev.ppipac.spike.data.CachedWorkspace
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.InboxFilter
import dev.ppipac.spike.data.InboxFilterPrefs
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.NotificationLevel
import dev.ppipac.spike.data.inboxEmptyCopy
import dev.ppipac.spike.data.inboxSnoozedTotal
import dev.ppipac.spike.data.inboxUnreadTotal
import dev.ppipac.spike.data.isSnoozed
import dev.ppipac.spike.data.visibleInboxChats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The inbox filter chips, totals and search from `app/(app)/index.tsx`. */
class InboxFilterTest {

    private val now = 1_800_000_000_000L

    private fun chat(
        id: String,
        title: String = id,
        unread: Int = 0,
        muted: Boolean = false,
        at: String? = "2026-12-19T10:00:00Z",
        preview: String? = null,
        lastText: String? = null,
        source: String = "whatsapp",
        archived: Boolean = false,
        pinned: Boolean = false,
        snoozedUntil: String? = null,
        accountId: String? = null,
        notificationLevel: NotificationLevel = NotificationLevel.All,
        mutedUntil: String? = null,
    ) = Chat(
        id = id,
        title = title,
        kind = "direct",
        unreadCount = unread,
        muted = muted,
        lastMessageAt = at,
        preview = preview,
        lastMessageId = null,
        lastDirection = null,
        source = source,
        archived = archived,
        pinned = pinned,
        snoozedUntil = snoozedUntil,
        accountId = accountId,
        lastMessageText = lastText,
        notificationLevel = notificationLevel,
        mutedUntil = mutedUntil,
    )

    @Test
    fun unreadTotalCountsChatsNotMessagesAndSkipsMutedAndSnoozed() {
        val chats = listOf(
            chat("a", unread = 7),
            chat("b", unread = 3),
            chat("muted", unread = 9, muted = true),
            chat("snoozed", unread = 2, snoozedUntil = "2030-01-01T00:00:00Z"),
            chat("read", unread = 0),
        )
        assertEquals(2, inboxUnreadTotal(chats, now))
        assertEquals(1, inboxSnoozedTotal(chats, now))
    }

    @Test
    fun aPastOrInvalidSnoozeDoesNotHideTheChat() {
        assertTrue(isSnoozed(chat("a", snoozedUntil = "2030-01-01T00:00:00Z"), now))
        assertFalse(isSnoozed(chat("a", snoozedUntil = "2020-01-01T00:00:00Z"), now))
        assertFalse(isSnoozed(chat("a", snoozedUntil = "not-a-date"), now))
        assertFalse(isSnoozed(chat("a"), now))
    }

    @Test
    fun snoozedChatsOnlyAppearUnderTheSnoozedFilter() {
        val snoozed = chat("s", at = "2026-12-19T11:00:00Z", snoozedUntil = "2030-01-01T00:00:00Z", archived = true)
        val normal = chat("n", at = "2026-12-19T10:00:00Z")
        val chats = listOf(snoozed, normal)
        assertEquals(listOf("n"), visibleInboxChats(chats, "", InboxFilter.All, nowMs = now).map { it.id })
        assertEquals(emptyList<String>(), visibleInboxChats(chats, "", InboxFilter.Archived, nowMs = now).map { it.id })
        assertEquals(listOf("s"), visibleInboxChats(chats, "", InboxFilter.Snoozed, nowMs = now).map { it.id })
    }

    @Test
    fun unreadFilterSkipsMutedAndReadChats() {
        val chats = listOf(
            chat("unread", unread = 1),
            chat("muted", unread = 4, muted = true),
            chat("read"),
        )
        assertEquals(listOf("unread"), visibleInboxChats(chats, "", InboxFilter.Unread, nowMs = now).map { it.id })
    }

    @Test
    fun archivedAndStarredFiltersUseChatAndPrefs() {
        val chats = listOf(chat("a", archived = true), chat("b"), chat("c"))
        assertEquals(listOf("a"), visibleInboxChats(chats, "", InboxFilter.Archived, nowMs = now).map { it.id })
        val prefs = InboxFilterPrefs(starred = setOf("c"))
        assertEquals(listOf("c"), visibleInboxChats(chats, "", InboxFilter.Starred, prefs = prefs, nowMs = now).map { it.id })
    }

    @Test
    fun searchMatchesTitlePreviewLastTextAndLabelsButNotSourceOrAccount() {
        val chats = listOf(
            chat("title", title = "Marta", at = "2026-12-19T05:00:00Z"),
            chat("preview", preview = "see the lease", at = "2026-12-19T04:00:00Z"),
            chat("text", lastText = "the invoice is attached", at = "2026-12-19T03:00:00Z"),
            chat("source", source = "instagram", at = "2026-12-19T02:00:00Z"),
            chat("account", accountId = "acc1", at = "2026-12-19T01:00:00Z"),
            chat("label", at = "2026-12-18T23:00:00Z"),
        )
        val prefs = InboxFilterPrefs(labels = mapOf("label" to listOf("family")))
        fun ids(query: String) =
            visibleInboxChats(chats, query, InboxFilter.All, prefs = prefs, nowMs = now).map { it.id }
        assertEquals(listOf("title"), ids("  MARTA "))
        assertEquals(listOf("preview"), ids("lease"))
        assertEquals(listOf("text"), ids("invoice"))
        assertEquals(emptyList<String>(), ids("instagram"))
        assertEquals(emptyList<String>(), ids("acc1"))
        assertEquals(listOf("label"), ids("family"))
        assertEquals(6, ids("").size)
    }

    @Test
    fun searchFoldsDiacriticsAndResolvesLinkedContactsAndRemoteIds() {
        val chats = listOf(
            chat("diacritic", title = "Jáchym Šolta", at = "2026-12-19T05:00:00Z"),
            chat("remote", title = "Project Alpha", at = "2026-12-19T04:00:00Z")
                .copy(remoteId = "marie@lid"),
        )
        val contacts = listOf(
            dev.ppipac.spike.data.Contact(
                id = "marie@lid",
                name = "Marie Nováková",
                nickname = "Mamka",
                phoneNumber = "+420 777 123 456",
            ),
        )
        fun ids(query: String) = visibleInboxChats(
            chats,
            query,
            InboxFilter.All,
            contacts = contacts,
            nowMs = now,
        ).map { it.id }
        assertEquals(listOf("diacritic"), ids("jachym solta"))
        assertEquals(listOf("remote"), ids("marie novakova"))
        assertEquals(listOf("remote"), ids("mamka"))
        assertEquals(listOf("remote"), ids("777 123"))
        assertEquals(listOf("remote"), ids("777123456"))
        assertEquals(emptyList<String>(), ids("123"))
    }

    @Test
    fun aMutedChatHidesItsPreviewAndNewestTextFromSearch() {
        val muted = chat(
            "muted",
            title = "Quiet group",
            muted = true,
            preview = "secret preview",
            lastText = "secret text",
        )
        assertEquals(emptyList<String>(), visibleInboxChats(listOf(muted), "secret", InboxFilter.All, nowMs = now).map { it.id })
        assertEquals(listOf("muted"), visibleInboxChats(listOf(muted), "quiet", InboxFilter.All, nowMs = now).map { it.id })
    }

    @Test
    fun mentionsOnlyChatsStayUnreadWhileAnActiveNetworkMuteSilences() {
        val chats = listOf(
            chat("mentions", unread = 2, notificationLevel = NotificationLevel.Mentions, preview = "hey @me"),
            chat("future", unread = 3, notificationLevel = NotificationLevel.All, mutedUntil = "2030-01-01T00:00:00Z", preview = "hidden"),
            chat("expired", unread = 1, notificationLevel = NotificationLevel.All, mutedUntil = "2020-01-01T00:00:00Z", preview = "visible"),
        )
        assertEquals(2, inboxUnreadTotal(chats, now))
        assertEquals(
            setOf("mentions", "expired"),
            visibleInboxChats(chats, "", InboxFilter.Unread, nowMs = now).map { it.id }.toSet(),
        )
        assertEquals(
            listOf("mentions"),
            visibleInboxChats(chats, "@me", InboxFilter.All, nowMs = now).map { it.id },
        )
        assertEquals(
            emptyList<String>(),
            visibleInboxChats(chats, "hidden", InboxFilter.All, nowMs = now).map { it.id },
        )
    }

    @Test
    fun pinnedChatsStayOnTopThenNewestActivityThenTitle() {
        val chats = listOf(
            chat("old", title = "Alpha", at = "2026-12-18T10:00:00Z"),
            chat("new", title = "Zulu", at = "2026-12-19T10:00:00Z"),
            chat("pinnedServer", title = "Beta", at = "2026-12-17T10:00:00Z", pinned = true),
            chat("pinnedLocal", title = "Gamma", at = "2026-12-16T10:00:00Z"),
            chat("sameA", title = "Bravo", at = "2026-12-18T10:00:00Z"),
        )
        val prefs = InboxFilterPrefs(pinned = setOf("pinnedLocal"))
        val order = visibleInboxChats(chats, "", InboxFilter.All, prefs = prefs, nowMs = now).map { it.id }
        assertEquals(
            listOf("pinnedServer", "pinnedLocal", "new", "old", "sameA"),
            order,
        )
    }

    @Test
    fun filteredEmptyCopyFollowsTheActiveFilterThenTheQuery() {
        assertEquals("Nothing unread.", inboxEmptyCopy(InboxFilter.Unread, "x").title)
        assertEquals("Archived conversations stay here until you unarchive them.", inboxEmptyCopy(InboxFilter.Archived, "x").body)
        assertEquals("No starred conversations.", inboxEmptyCopy(InboxFilter.Starred, "x").title)
        assertEquals("Nothing snoozed.", inboxEmptyCopy(InboxFilter.Snoozed, "x").title)
        val noMatch = inboxEmptyCopy(InboxFilter.All, "  marta ")
        assertEquals("No conversations match.", noMatch.title)
        assertEquals("Nothing here matches \u201Cmarta\u201D.", noMatch.body)
    }

    @Test
    fun theCacheKeepsTheInboxFilterAndSearchFields() {
        val row = chat(
            "c1",
            preview = "preview",
            lastText = "last text",
            source = "instagram",
            archived = true,
            pinned = true,
            snoozedUntil = "2030-01-01T00:00:00Z",
            accountId = "acc1",
        )
        val cache = CachedWorkspace(savedAt = now, chats = listOf(row))
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(row, decoded!!.chats.single())
    }
}
