package dev.ppipac.spike

import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.albumCellSize
import dev.ppipac.spike.data.albumEligible
import dev.ppipac.spike.data.findAlbums
import dev.ppipac.spike.data.fitMediaBox
import dev.ppipac.spike.data.mediaBoxSize
import dev.ppipac.spike.data.mediaBoxWidth
import dev.ppipac.spike.data.mediaFitRatio
import dev.ppipac.spike.data.sameAlbum
import dev.ppipac.spike.data.stickerBox
import dev.ppipac.spike.data.videoFitRatio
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

    private data class BoxExpect(val width: Int, val height: Int)
    private fun dev.ppipac.spike.data.MediaBox.toExpect() = BoxExpect(width, height)

    private fun withSize(
        id: String = "m",
        kind: String = "image",
        width: Int? = 800,
        height: Int? = 600,
    ) = media.copy(id = id, kind = kind, width = width, height = height)

    @Test
    fun aPhotoFitsInsideItsBoxWithoutCropping() {
        // Wide photo: the height shrinks to the box width / ratio.
        assertEquals(BoxExpect(300, 150), fitMediaBox(300, 2f).toExpect())
        // Tall screenshot: the height caps at 340 and the width shrinks so
        // nothing is cropped.
        assertEquals(BoxExpect(102, 340), fitMediaBox(300, 0.3f).toExpect())
        // Square at a wide box: height caps at 340 and width shrinks with it.
        assertEquals(BoxExpect(340, 340), fitMediaBox(400, 1f).toExpect())
        // A very wide ratio keeps the minimum height.
        assertEquals(BoxExpect(300, 120), fitMediaBox(300, 4f).toExpect())
        // Missing/invalid input answers the safe defaults.
        assertEquals(BoxExpect(0, 120), fitMediaBox(0, 2f).toExpect())
        assertEquals(BoxExpect(300, 300), fitMediaBox(300, 0f).toExpect())
        assertEquals(BoxExpect(300, 300), fitMediaBox(300, Float.NaN).toExpect())
    }

    @Test
    fun videoRatioComesFromItsMetadataOrFallsBackToSquare() {
        assertEquals(16f / 9f, videoFitRatio(1920, 1080), 0.0001f)
        assertEquals(1f, videoFitRatio(null, 1080), 0f)
        assertEquals(1f, videoFitRatio(0, 1080), 0f)
        assertEquals(1.5f, mediaFitRatio(withSize(kind = "image", width = 300, height = 200)), 0.0001f)
        assertEquals(2f, mediaFitRatio(withSize(kind = "video", width = 800, height = 400)), 0.0001f)
        assertEquals(1f, mediaFitRatio(withSize(kind = "image", width = null, height = 400)), 0f)
        assertEquals(1f, mediaFitRatio(withSize(kind = "image", width = 300, height = 0)), 0f)
    }

    @Test
    fun aStickerKeepsItsAspectWithALongEdgeCap() {
        // 400 dp screen: min(148, round(136)) = 136.
        assertEquals(BoxExpect(136, 136), stickerBox(400, 800, 800).toExpect())
        assertEquals(BoxExpect(136, 68), stickerBox(400, 800, 400).toExpect())
        assertEquals(BoxExpect(68, 136), stickerBox(400, 400, 800).toExpect())
        // A wide screen caps the sticker at 148 and an extreme ratio floors
        // the short side at 48.
        assertEquals(BoxExpect(148, 148), stickerBox(600, 500, 500).toExpect())
        assertEquals(BoxExpect(148, 48), stickerBox(600, 1000, 100).toExpect())
        assertEquals(BoxExpect(48, 148), stickerBox(600, 100, 1000).toExpect())
        // Missing dimensions are a square.
        assertEquals(BoxExpect(136, 136), stickerBox(400, null, null).toExpect())
    }

    @Test
    fun theBubbleMediaBoxUsesTheGutterRatioAndAlbumTile() {
        // 400 dp, no gutter: 300 dp box, 4:3 photo fits to 300×225.
        assertEquals(
            BoxExpect(300, 225),
            mediaBoxSize(400, 82, 0, withSize(width = 800, height = 600)).toExpect(),
        )
        // Group incoming: 36 dp gutter gives a 270 dp box; 4:3 fits to
        // 270×203.
        assertEquals(
            BoxExpect(270, 203),
            mediaBoxSize(400, 82, 36, withSize(width = 800, height = 600)).toExpect(),
        )
        // An album cell keeps the grid's uniform tile.
        assertEquals(
            BoxExpect(134, 107),
            mediaBoxSize(
                400,
                82,
                36,
                withSize(width = 800, height = 600),
                cellWidth = 134,
                fixedHeight = 107,
            ).toExpect(),
        )
        // A sticker ignores the photo column and uses its own capped box.
        assertEquals(
            BoxExpect(136, 68),
            mediaBoxSize(400, 82, 0, withSize(kind = "sticker", width = 800, height = 400)).toExpect(),
        )
    }
}
