package dev.ppipac.spike

import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.NotificationLevel
import dev.ppipac.spike.data.effectiveNotificationLevel
import dev.ppipac.spike.data.rowUnread
import dev.ppipac.spike.data.unreadDotSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The unread dot's size rule from `chat-row.tsx`. */
class UnreadBadgeTest {

    @Test
    fun dotIsAtMostTenDpButShrinksWithASmallerBadgeFrame() {
        assertEquals(10, unreadDotSize(21))
        assertEquals(8, unreadDotSize(8))
        assertEquals(10, unreadDotSize(10))
    }

    @Test
    fun aMutedChatNeverShowsUnreadStyling() {
        assertTrue(rowUnread(muted = false, unreadCount = 3))
        assertFalse(rowUnread(muted = true, unreadCount = 3))
        assertFalse(rowUnread(muted = false, unreadCount = 0))
    }

    @Test
    fun aMentionsOnlyChatKeepsUnreadStylingAndAnExpiredMuteDoesNotSilenceIt() {
        val nowMs = 1_766_000_000_000L // 2025-12-15.
        val mentions = Chat(
            id = "c1",
            title = "Ada",
            kind = "group",
            unreadCount = 3,
            muted = false,
            lastMessageAt = "2026-12-28T10:00:00Z",
            preview = "hi",
            lastMessageId = "m1",
            lastDirection = null,
            notificationLevel = NotificationLevel.Mentions,
        )
        assertTrue(
            rowUnread(
                effectiveNotificationLevel(mentions, nowMs) == NotificationLevel.None,
                mentions.unreadCount,
            ),
        )
        val expired = mentions.copy(
            notificationLevel = NotificationLevel.All,
            muted = false,
            mutedUntil = "2020-01-01T00:00:00Z",
        )
        assertTrue(
            rowUnread(
                effectiveNotificationLevel(expired, nowMs) == NotificationLevel.None,
                expired.unreadCount,
            ),
        )
        val muted = mentions.copy(notificationLevel = NotificationLevel.None, muted = true)
        assertFalse(
            rowUnread(
                effectiveNotificationLevel(muted, nowMs) == NotificationLevel.None,
                muted.unreadCount,
            ),
        )
    }
}
