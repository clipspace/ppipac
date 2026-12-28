package dev.ppipac.spike

import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.NotificationLevel
import dev.ppipac.spike.data.MentionRef
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PollOption
import dev.ppipac.spike.data.PreviewSemantics
import dev.ppipac.spike.data.chatPreview
import dev.ppipac.spike.data.isReactionOnlyText
import dev.ppipac.spike.data.mentionSnippet
import dev.ppipac.spike.data.mentionIndexFromRefs
import dev.ppipac.spike.data.previewOf
import dev.ppipac.spike.data.rowMarks
import dev.ppipac.spike.data.rowPreviewText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The inbox preview from `lib/format.ts` (`messageSnippet`, `chatPreview`). */
class PreviewTest {

    private fun message(
        text: String? = null,
        kind: String = "text",
        deleted: Boolean = false,
        media: MediaRef? = null,
        viewOnce: Boolean = false,
        mentions: List<MentionRef> = emptyList(),
        poll: Poll? = null,
    ) = Message(
        id = "m1",
        chatId = "c1",
        senderId = "420@s.whatsapp.net",
        senderName = null,
        direction = "incoming",
        kind = kind,
        text = text,
        timestamp = "2026-12-14T10:00:00Z",
        status = "sent",
        deleted = deleted,
        media = media,
        viewOnce = viewOnce,
        mentions = mentions,
        poll = poll,
    )

    private fun media(kind: String) = MediaRef(
        id = "media1",
        kind = kind,
        mimeType = "application/octet-stream",
        fileName = null,
        sizeBytes = 1,
        width = null,
        height = null,
        durationMs = null,
        thumbnailAvailable = false,
        viewOnce = false,
    )

    @Test
    fun nullAndDeletedRowsHaveTheirOwnCopy() {
        assertNull(previewOf(null))
        assertEquals("Message deleted", previewOf(message(text = "hi", deleted = true)))
    }

    @Test
    fun whatsAppPlaceholdersAreWaitsNotContent() {
        assertEquals(
            "Message hasn't arrived",
            previewOf(message(text = "Waiting for this message. This may take a while. Learn more.")),
        )
        // A system row carries the same wait.
        assertEquals(
            "Message hasn't arrived",
            previewOf(message(kind = "system", text = "Waiting for this message. This may take a while.")),
        )
    }

    @Test
    fun systemRowsAreSentencesAndNeverLooseReactions() {
        assertEquals("Anna joined the group", previewOf(message(kind = "system", text = "Anna joined the group")))
        assertEquals("", previewOf(message(kind = "system", text = "❤️")))
        assertEquals("", previewOf(message(kind = "system", text = null)))
        assertTrue(isReactionOnlyText("👍🏽"))
        assertTrue(isReactionOnlyText("❤️"))
        assertFalse(isReactionOnlyText("Anna joined the group"))
        assertFalse(isReactionOnlyText("❤️ and a sentence"))
        assertFalse(isReactionOnlyText(""))
    }

    @Test
    fun mediaAndPollRowsUseTheContractLabels() {
        assertEquals("Photo", previewOf(message(media = media("image"))))
        assertEquals("Sticker", previewOf(message(media = media("sticker"))))
        assertEquals("Photo: look at this", previewOf(message(text = "look at this", media = media("image"))))
        assertEquals("View-once photo", previewOf(message(media = media("image"), viewOnce = true)))
        assertEquals(
            "Poll: Lunch?",
            previewOf(
                message(
                    kind = "poll",
                    poll = Poll(
                        id = "p1",
                        question = "Lunch?",
                        options = listOf(PollOption("o1", "Pizza")),
                    ),
                ),
            ),
        )
        assertEquals("Message", previewOf(message(kind = "text")))
    }

    @Test
    fun persistedMentionsResolveInThePreview() {
        val refs = listOf(MentionRef("125413296730353@lid", "Jakub Sixta"))
        assertEquals(
            "hi @Jakub Sixta",
            previewOf(message(text = "hi @125413296730353", mentions = refs)),
        )
        // The server may already have localized the name into the text.
        assertEquals(
            "hi @Jakub Sixta",
            previewOf(message(text = "hi @Jakub Sixta", mentions = refs)),
        )
        // An unknown token degrades instead of printing a wall of digits.
        assertEquals("hi @1254…", previewOf(message(text = "hi @125413296730353")))
    }

    @Test
    fun mentionSnippetKeepsTheWholeNameAndCollapsesNewlines() {
        val index = mentionIndexFromRefs(listOf(MentionRef("125413296730353", "Jakub Sixta")))
        assertEquals("@Jakub Sixta ty des taky", mentionSnippet("@Jakub Sixta ty des taky", index))
        assertEquals("@Jakub Sixta ty des taky", mentionSnippet("@125413296730353 ty des taky", index))
        assertEquals("first line @Jakub Sixta", mentionSnippet("first line\n@Jakub Sixta", index))
    }

    @Test
    fun chatPreviewFallsBackToTheServerRow() {
        // The computed snippet wins over a stale stored preview.
        assertEquals("new", chatPreview("old", message(text = "new")))
        // A reaction-only stored preview is noise, not a preview.
        assertEquals("No messages yet", chatPreview("❤️", message(kind = "system", text = "❤️")))
        assertEquals("No messages yet", chatPreview(null, null))
        assertEquals("server copy", chatPreview("server copy", message(kind = "system", text = "❤️")))
    }

    @Test
    fun aMutedRowReadsMutedAndDropsPreviewMarks() {
        val muted = Chat(
            id = "c1",
            title = "Ada",
            kind = "direct",
            unreadCount = 3,
            muted = true,
            lastMessageAt = "2026-12-14T10:00:00Z",
            preview = "hi",
            lastMessageId = "m1",
            lastDirection = "outgoing",
            lastKind = "text",
            lastStatus = "read",
        )
        assertEquals("Muted", muted.rowPreviewText())
        assertEquals(PreviewSemantics(null, null), muted.rowMarks())
        val open = muted.copy(muted = false)
        assertEquals("hi", open.rowPreviewText())
        assertEquals("read", open.rowMarks().receipt)
    }

    @Test
    fun aMentionsOnlyRowKeepsItsPreviewAndMarksUntilAMuteIsActive() {
        val nowMs = 1_766_000_000_000L // 2025-12-15; before 2027 and after 2020.
        val mentions = Chat(
            id = "c1",
            title = "Ada",
            kind = "group",
            unreadCount = 3,
            muted = false,
            lastMessageAt = "2026-12-14T10:00:00Z",
            preview = "hi",
            lastMessageId = "m1",
            lastDirection = "outgoing",
            lastKind = "text",
            lastStatus = "read",
            notificationLevel = NotificationLevel.Mentions,
            mutedUntil = "2027-01-01T00:00:00Z",
        )
        assertEquals("hi", mentions.rowPreviewText(nowMs))
        assertEquals("read", mentions.rowMarks(nowMs).receipt)

        val expired = mentions.copy(
            notificationLevel = NotificationLevel.All,
            mutedUntil = "2020-01-01T00:00:00Z",
        )
        assertEquals("hi", expired.rowPreviewText(nowMs))
        val future = mentions.copy(
            notificationLevel = NotificationLevel.All,
            mutedUntil = "2027-01-01T00:00:00Z",
        )
        assertEquals("Muted", future.rowPreviewText(nowMs))
        assertEquals(PreviewSemantics(null, null), future.rowMarks(nowMs))
    }
}
