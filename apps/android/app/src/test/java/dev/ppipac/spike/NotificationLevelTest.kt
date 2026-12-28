package dev.ppipac.spike

import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.NotificationLevel
import dev.ppipac.spike.data.chatNotificationPatch
import dev.ppipac.spike.data.effectiveNotificationLevel
import dev.ppipac.spike.data.notificationLevelOf
import dev.ppipac.spike.data.parseNotificationLevel
import dev.ppipac.spike.data.withNotificationLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Per-chat notification level rules from `lib/notification-level.ts`. */
class NotificationLevelTest {

    private val now = 1_766_000_000_000L

    private fun chat(
        muted: Boolean = false,
        notificationLevel: NotificationLevel = NotificationLevel.All,
        mutedUntil: String? = null,
        snoozedUntil: String? = null,
    ) = Chat(
        id = "c1",
        title = "Ada",
        kind = "group",
        unreadCount = 2,
        muted = muted,
        lastMessageAt = "2026-12-28T10:00:00Z",
        preview = "hi",
        lastMessageId = "m1",
        lastDirection = null,
        notificationLevel = notificationLevel,
        mutedUntil = mutedUntil,
        snoozedUntil = snoozedUntil,
    )

    @Test
    fun parseAcceptsOnlyTheThreeExactWireValues() {
        assertEquals(NotificationLevel.All, parseNotificationLevel("all"))
        assertEquals(NotificationLevel.Mentions, parseNotificationLevel("mentions"))
        assertEquals(NotificationLevel.None, parseNotificationLevel("none"))
        assertNull(parseNotificationLevel("All"))
        assertNull(parseNotificationLevel("loud"))
        assertNull(parseNotificationLevel(null))
        assertNull(parseNotificationLevel(""))
    }

    @Test
    fun legacyMuteBooleanIsTheFallbackWhenTheServerOmitsTheLevel() {
        assertEquals(NotificationLevel.Mentions, notificationLevelOf("mentions", muted = true))
        assertEquals(NotificationLevel.None, notificationLevelOf("bogus", muted = true))
        assertEquals(NotificationLevel.All, notificationLevelOf("", muted = false))
        assertEquals(NotificationLevel.All, notificationLevelOf(null, muted = false))
    }

    @Test
    fun effectiveLevelRespectsMentionsAuthorityAndMuteDeadlines() {
        // mentions is authoritative even if a legacy/wire mute flag is set.
        assertEquals(
            NotificationLevel.Mentions,
            effectiveNotificationLevel(
                chat(notificationLevel = NotificationLevel.Mentions, muted = true, mutedUntil = "2027-01-01T00:00:00Z"),
                now,
            ),
        )
        // none is always a full mute.
        assertEquals(
            NotificationLevel.None,
            effectiveNotificationLevel(chat(notificationLevel = NotificationLevel.None), now),
        )
        // all + muted true -> none.
        assertEquals(
            NotificationLevel.None,
            effectiveNotificationLevel(chat(muted = true), now),
        )
        // all + future muted_until -> none; past/invalid -> all.
        assertEquals(
            NotificationLevel.None,
            effectiveNotificationLevel(chat(mutedUntil = "2027-01-01T00:00:00Z"), now),
        )
        assertEquals(
            NotificationLevel.All,
            effectiveNotificationLevel(chat(mutedUntil = "2020-01-01T00:00:00Z"), now),
        )
        assertEquals(
            NotificationLevel.All,
            effectiveNotificationLevel(chat(mutedUntil = "not a date"), now),
        )
        assertEquals(NotificationLevel.All, effectiveNotificationLevel(chat(), now))
    }

    @Test
    fun optimisticUpdateMatchesTheServerSemantics() {
        val base = chat(muted = true, mutedUntil = "2027-01-01T00:00:00Z")
        val all = withNotificationLevel(base, NotificationLevel.All)
        assertEquals(NotificationLevel.All, all.notificationLevel)
        assertEquals(false, all.muted)
        assertNull(all.mutedUntil)

        val mentions = withNotificationLevel(base, NotificationLevel.Mentions)
        assertEquals(NotificationLevel.Mentions, mentions.notificationLevel)
        assertEquals(false, mentions.muted)
        assertEquals("2027-01-01T00:00:00Z", mentions.mutedUntil)

        val none = withNotificationLevel(chat(), NotificationLevel.None)
        assertEquals(NotificationLevel.None, none.notificationLevel)
        assertEquals(true, none.muted)
        assertNull(none.mutedUntil)
    }

    @Test
    fun patchBodyCarriesLevelAndLegacyMute() {
        val all = chatNotificationPatch(NotificationLevel.All)
        assertEquals(NotificationLevel.All, all.notificationLevel)
        assertEquals(false, all.muted)
        val mentions = chatNotificationPatch(NotificationLevel.Mentions)
        assertEquals(NotificationLevel.Mentions, mentions.notificationLevel)
        assertEquals(false, mentions.muted)
        val none = chatNotificationPatch(NotificationLevel.None)
        assertEquals(NotificationLevel.None, none.notificationLevel)
        assertEquals(true, none.muted)
    }
}
