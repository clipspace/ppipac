package dev.ppipac.spike

import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.downloadFileName
import dev.ppipac.spike.data.formatBytes
import dev.ppipac.spike.data.formatDuration
import dev.ppipac.spike.data.isAlreadyViewedError
import dev.ppipac.spike.data.kindForMime
import dev.ppipac.spike.data.mediaKindLabel
import dev.ppipac.spike.data.messageBodies
import dev.ppipac.spike.data.videoLoadingLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/format.ts`, `lib/media.ts` labels and `buildBodies()` from the composer. */
class MediaTest {

    private fun media(
        id: String = "media-1",
        kind: String = "image",
        name: String? = "photo.jpg",
        mime: String = "image/jpeg",
        size: Long = 2048,
    ) = MediaRef(
        id = id,
        kind = kind,
        mimeType = mime,
        fileName = name,
        sizeBytes = size,
        width = null,
        height = null,
        durationMs = null,
        thumbnailAvailable = true,
        viewOnce = false,
    )

    @Test
    fun formatsBytesLikeTheRnClient() {
        assertEquals("0 B", formatBytes(0))
        assertEquals("1023 B", formatBytes(1023))
        assertEquals("1.0 KB", formatBytes(1024))
        assertEquals("10 KB", formatBytes(10L * 1024))
        assertEquals("1.0 MB", formatBytes(1024L * 1024))
        assertEquals("", formatBytes(-1))
    }

    @Test
    fun formatsDurationsAndTreatsMissingAsEmpty() {
        assertEquals("", formatDuration(null))
        assertEquals("0:05", formatDuration(5_000))
        assertEquals("1:05", formatDuration(65_000))
        assertEquals("1:02:03", formatDuration(3_723_000))
    }

    @Test
    fun labelsKindsAndMapsMimeTypes() {
        assertEquals("Photo", mediaKindLabel("image"))
        assertEquals("Video", mediaKindLabel("video"))
        assertEquals("Audio", mediaKindLabel("audio"))
        assertEquals("Document", mediaKindLabel("document"))
        assertEquals("Sticker", mediaKindLabel("sticker"))
        assertEquals("Media", mediaKindLabel("poll"))

        assertEquals("image", kindForMime("image/png"))
        assertEquals("video", kindForMime("video/mp4"))
        assertEquals("audio", kindForMime("audio/ogg"))
        assertEquals("document", kindForMime("application/pdf"))
    }

    @Test
    fun aDownloadKeepsASafeTailOfTheServerName() {
        assertEquals("photo.jpg", downloadFileName(media()))
        assertEquals("no_name_here.pdf", downloadFileName(media(name = "no/name:here.pdf")))
        // No server name: the media id and an extension carry the file.
        assertEquals("media-1.jpg", downloadFileName(media(name = null)))
        assertEquals("media-1.mp4", downloadFileName(media(name = null, mime = "video/mp4")))
    }

    @Test
    fun aFetchingVideoSaysWhatItIsDoing() {
        assertEquals("Loading video", videoLoadingLabel(0f))
        assertEquals("Loading video · 42%", videoLoadingLabel(0.42f))
        assertEquals("Loading video · 100%", videoLoadingLabel(1f))
    }

    @Test
    fun textOnlySendsOneBodyWithTheTrimmedText() {
        val bodies = messageBodies("  hi  ", emptyList())
        assertEquals(1, bodies.size)
        assertEquals("hi", bodies.single().text)
        assertNull(bodies.single().media)
    }

    @Test
    fun nothingToSendProducesNoBody() {
        assertTrue(messageBodies("   ", emptyList()).isEmpty())
    }

    @Test
    fun aBatchPutsTheCaptionOnTheFirstMessageOnly() {
        val first = media(id = "a")
        val second = media(id = "b", name = "second.jpg")
        val bodies = messageBodies("caption", listOf(first, second))
        assertEquals(2, bodies.size)
        assertEquals("caption", bodies[0].text)
        assertEquals(first, bodies[0].media)
        assertNull(bodies[1].text)
        assertEquals(second, bodies[1].media)
    }

    @Test
    fun attachmentsWithoutACaptionAreMediaOnlyBodies() {
        val bodies = messageBodies("", listOf(media()))
        assertEquals(1, bodies.size)
        assertNull(bodies.single().text)
    }

    @Test
    fun viewOnceAppliesOnlyToTheFirstPhotoVideoOrAudio() {
        val first = media(id = "a", kind = "image")
        val second = media(id = "b", kind = "image")
        val marked = messageBodies("caption", listOf(first, second), viewOnce = true, viewOnceAllowed = true)
        assertTrue(marked[0].viewOnce)
        assertFalse(marked[1].viewOnce)

        // A document cannot be view-once, and a source without the capability
        // never marks anything.
        val document = media(id = "d", kind = "document")
        assertFalse(messageBodies("", listOf(document), viewOnce = true, viewOnceAllowed = true).single().viewOnce)
        assertFalse(messageBodies("", listOf(first), viewOnce = true, viewOnceAllowed = false).single().viewOnce)
        assertFalse(messageBodies("hi", emptyList(), viewOnce = true, viewOnceAllowed = true).single().viewOnce)
        // Audio is allowed like a photo or a video.
        assertTrue(
            messageBodies("", listOf(media(kind = "audio")), viewOnce = true, viewOnceAllowed = true)
                .single().viewOnce,
        )
    }

    @Test
    fun anAlreadyViewedAnswerIsRecognized() {
        assertTrue(isAlreadyViewedError("This view-once media has already been opened."))
        assertTrue(isAlreadyViewedError("view-once media was already viewed"))
        assertFalse(isAlreadyViewedError("The server cannot be reached."))
        assertFalse(isAlreadyViewedError(null))
    }
}
