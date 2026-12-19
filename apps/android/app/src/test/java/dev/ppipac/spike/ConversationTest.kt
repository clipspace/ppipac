package dev.ppipac.spike

import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.albumCellSize
import dev.ppipac.spike.data.albumEligible
import dev.ppipac.spike.data.findAlbums
import dev.ppipac.spike.data.mediaBoxWidth
import dev.ppipac.spike.data.sameAlbum
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Album grouping from `lib/conversation.ts` and the media box math in `lib/bubble-meta.ts`. */
class ConversationTest {

    private val media = MediaRef(
        id = "m1",
        kind = "image",
        mimeType = "image/jpeg",
        fileName = "photo.jpg",
        sizeBytes = 1000,
        width = 800,
        height = 600,
        durationMs = null,
        thumbnailAvailable = false,
        viewOnce = false,
    )

    private fun message(
        id: String = "m1",
        senderId: String = "u1",
        senderName: String? = null,
        direction: String = "incoming",
        kind: String = "image",
        text: String? = null,
        timestamp: String = "2026-12-14T10:00:00Z",
        deleted: Boolean = false,
        viewOnce: Boolean = false,
        hasMedia: Boolean = true,
        poll: Poll? = null,
    ) = Message(
        id = id,
        chatId = "c1",
        senderId = senderId,
        senderName = senderName,
        direction = direction,
        kind = kind,
        text = text,
        timestamp = timestamp,
        status = "sent",
        deleted = deleted,
        media = if (hasMedia) media.copy(id = "media-$id", kind = if (kind == "document") "image" else kind) else null,
        viewOnce = viewOnce,
        poll = poll,
    )

    private val key: (Message) -> String = { it.senderName ?: it.senderId }

    @Test
    fun onlyPlainPhotosAndClipsAreAlbumEligible() {
        assertTrue(albumEligible(message()))
        assertTrue(albumEligible(message(kind = "video")))
        assertFalse(albumEligible(message(kind = "sticker")))
        assertFalse(albumEligible(message(kind = "document")))
        assertFalse(albumEligible(message(hasMedia = false, kind = "text")))
        assertFalse(albumEligible(message(viewOnce = true)))
        assertFalse(albumEligible(message(deleted = true)))
        assertFalse(albumEligible(message(text = "caption")))
        assertFalse(albumEligible(message(poll = Poll(id = "p", question = "q", options = emptyList()))))
    }

    @Test
    fun consecutivePhotosMergeInSendOrder() {
        val messages = listOf(
            message("a", timestamp = "2026-12-14T10:00:00Z"),
            message("b", timestamp = "2026-12-14T10:00:10Z"),
            message("c", timestamp = "2026-12-14T10:00:20Z"),
        )
        assertEquals(listOf(0..2), findAlbums(messages, key))
        assertTrue(sameAlbum(messages[0], messages[1], key))
    }

    @Test
    fun aTextAnotherSenderOrSixMinutesBreaksTheRun() {
        fun photo(id: String, ts: String = "2026-12-14T10:00:00Z", sender: String = "u1") =
            message(id, timestamp = ts, senderId = sender)
        val text = message("text", kind = "text", text = "hi", hasMedia = false)
        assertTrue(findAlbums(listOf(photo("a"), text, photo("b")), key).isEmpty())
        assertTrue(
            findAlbums(
                listOf(photo("a"), photo("b", sender = "u2")),
                key,
            ).isEmpty(),
        )
        assertTrue(
            findAlbums(
                listOf(photo("a"), photo("late", "2026-12-14T10:06:00Z")),
                key,
            ).isEmpty(),
        )
    }

    @Test
    fun groupingUsesTheResolvedAuthorNotOnlyTheStoredId() {
        val a = message("a", senderId = "u1", senderName = "Lucie")
        val b = message("b", senderId = "u1", senderName = "Honza")
        assertFalse(sameAlbum(a, b, key))
        assertTrue(findAlbums(listOf(a, b), key).isEmpty())
    }

    @Test
    fun aCaptionOrViewOncePhotoStaysItsOwnBubble() {
        val caption = message("caption", text = "look")
        val plain = message("plain", timestamp = "2026-12-14T10:00:10Z")
        assertTrue(findAlbums(listOf(caption, plain), key).isEmpty())
        val viewOnce = message("once", viewOnce = true)
        assertTrue(findAlbums(listOf(viewOnce, plain), key).isEmpty())
    }

    @Test
    fun albumCellsAreHalfTheMediaBoxWithAFixedRatio() {
        // 400 dp screen, ppipac's 82 % column, 36 dp group gutter:
        // (400 - 24 - 36) * 82 % = 278.8 -> 278, minus 8 dp bubble inset = 270.
        assertEquals(270, mediaBoxWidth(400, 82, 36))
        assertEquals(AlbumCellExpect(134, 107), albumCellSize(400, 82, 36).toExpect())
    }

    @Test
    fun theMediaBoxIsCappedAt340() {
        assertEquals(340, mediaBoxWidth(600, 82, 0))
        assertEquals(AlbumCellExpect(169, 135), albumCellSize(600, 82, 0).toExpect())
    }

    @Test
    fun anUnmeasureableWidthNeverGoesNegative() {
        assertEquals(0, mediaBoxWidth(0, 82, 0))
        assertEquals(AlbumCellExpect(0, 64), albumCellSize(0, 82, 0).toExpect())
    }

    private data class AlbumCellExpect(val width: Int, val height: Int)
    private fun dev.ppipac.spike.data.AlbumCell.toExpect() = AlbumCellExpect(width, height)
}
