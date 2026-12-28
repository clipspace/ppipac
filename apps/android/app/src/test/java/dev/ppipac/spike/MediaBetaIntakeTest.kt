package dev.ppipac.spike

import dev.ppipac.spike.data.MAX_ALBUM_MESSAGES
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.MediaUnavailableMeta
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.downloadFileName
import dev.ppipac.spike.data.extensionForMime
import dev.ppipac.spike.data.findAlbums
import dev.ppipac.spike.data.mediaDownloadTarget
import dev.ppipac.spike.data.mediaUnavailableText
import dev.ppipac.spike.data.resolveDownloadFileName
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaBetaIntakeTest {

    private fun msg(index: Int) = Message(
        id = "m$index",
        chatId = "c1",
        senderId = "u1",
        senderName = "Ada",
        direction = "incoming",
        kind = "image",
        text = null,
        timestamp = "2026-12-28T10:00:${index.toString().padStart(2, '0')}Z",
        status = "sent",
        deleted = false,
        media = MediaRef(
            id = "media-$index",
            kind = "image",
            mimeType = "image/jpeg",
            fileName = "p$index.jpg",
            sizeBytes = 1,
            width = 1,
            height = 1,
            durationMs = null,
            thumbnailAvailable = true,
            viewOnce = false,
        ),
    )

    @Test
    fun withheldViewOnceStubIsNeutralRegardlessOfPlaceholderKind() {
        val photo = mediaUnavailableText(
            "image",
            MediaUnavailableMeta("view_once_unavailable"),
            viewOnce = true,
        )
        assertEquals("View-once media unavailable", photo?.title)
        assertEquals(
            "This view-once media could not be opened. It may have already been viewed.",
            photo?.detail,
        )
        assertTrue(photo?.genericViewOnce == true)
        // A view-once message with no media kind at all still gets the stub.
        val unknown = mediaUnavailableText("system", null, viewOnce = true)
        assertEquals("View-once media unavailable", unknown?.title)
        assertTrue(unknown?.genericViewOnce == true)
        // Without view-once, a kindless row still has no placeholder.
        assertNull(mediaUnavailableText("system", null, viewOnce = false))
        // The voice kind maps to the Audio label.
        assertEquals(
            "Audio (1.0 KB)",
            mediaUnavailableText(
                "voice",
                MediaUnavailableMeta("history_skipped", sizeBytes = 1024.0),
            )?.title,
        )
        // Generic view-once takes priority over a kind-specific reason label.
        val kindReason = mediaUnavailableText(
            "video",
            MediaUnavailableMeta("view_once_unavailable", sizeBytes = 2048.0),
            viewOnce = true,
        )
        assertEquals("View-once media unavailable", kindReason?.title)
        assertTrue(kindReason?.genericViewOnce == true)
    }

    @Test
    fun downloadNamesUseMimeExtensionsAndTrustOnlyRealBasenames() {
        assertEquals("jpg", extensionForMime("image/jpeg"))
        assertEquals("png", extensionForMime("image/png"))
        assertEquals("gif", extensionForMime("image/gif"))
        assertEquals("webp", extensionForMime("image/webp"))
        assertEquals("heic", extensionForMime("image/heic"))
        assertEquals("heif", extensionForMime("image/heif"))
        assertEquals("mp4", extensionForMime("video/mp4"))
        assertEquals("mov", extensionForMime("video/quicktime"))
        assertEquals("webm", extensionForMime("video/webm"))
        assertEquals("3gp", extensionForMime("video/3gpp"))
        assertEquals("3g2", extensionForMime("video/3gpp2"))
        assertEquals("ogg", extensionForMime("audio/ogg"))
        assertEquals("opus", extensionForMime("audio/opus"))
        assertEquals("m4a", extensionForMime("audio/mp4"))
        assertEquals("mp3", extensionForMime("audio/mpeg"))
        assertEquals("wav", extensionForMime("audio/wav"))
        assertEquals("aac", extensionForMime("audio/aac"))
        assertEquals("pdf", extensionForMime("application/pdf"))
        assertEquals("bin", extensionForMime("application/octet-stream"))
        assertEquals("bin", extensionForMime(null))

        assertEquals("media-1.jpg", resolveDownloadFileName("media-1", null, "image/jpeg"))
        assertEquals("media-2.mp4", resolveDownloadFileName("media-2", "file", "video/mp4"))
        assertEquals("media-3.png", resolveDownloadFileName("media-3", "   ", "image/png"))
        assertEquals("media-4.webp", resolveDownloadFileName("media-4", "no-extension", "image/webp"))
        assertEquals("media-5.mov", resolveDownloadFileName("media-5", "file.unknownext", "video/quicktime"))
        assertEquals("clip.mp4", resolveDownloadFileName("media-1", "clip.mp4", "video/mp4"))
        assertEquals("photo.PNG", resolveDownloadFileName("media-1", "photo.PNG", "image/png"))
        assertEquals("passwd.jpg", resolveDownloadFileName("media-1", "../../etc/passwd.jpg", "image/jpeg"))

        val media = MediaRef(
            id = "media-9",
            kind = "video",
            mimeType = "video/mp4",
            fileName = null,
            sizeBytes = 1,
            width = null,
            height = null,
            durationMs = null,
            thumbnailAvailable = false,
            viewOnce = false,
        )
        assertEquals("media-9.mp4", downloadFileName(media))
        assertEquals(
            "media-9.mp4",
            mediaDownloadTarget(File("/tmp/cache/ppipac-media"), media, null).name,
        )
    }

    @Test
    fun albumRunsCapAtSixPhotosAndTheRestFormTheirOwnRows() {
        assertEquals(6, MAX_ALBUM_MESSAGES)
        val sender: (Message) -> String = { it.senderId }
        val seven = (0 until 7).map(::msg)
        val albums = findAlbums(seven, sender)
        assertEquals(1, albums.size)
        assertEquals(0..5, albums.single())
        val twelve = (0 until 12).map { msg(it) }
        // Same-day window: timestamps 10:00:00..10:00:11 stay within 5 minutes.
        val twoAlbums = findAlbums(twelve, sender)
        assertEquals(listOf(0..5, 6..11), twoAlbums)
    }
}
