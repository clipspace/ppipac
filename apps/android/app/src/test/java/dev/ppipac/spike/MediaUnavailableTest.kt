package dev.ppipac.spike

import dev.ppipac.spike.data.MediaUnavailableMeta
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.formatMediaSize
import dev.ppipac.spike.data.isUnavailableViewOnceStub
import dev.ppipac.spike.data.mediaUnavailableText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The missing media placeholder from `lib/beta.ts`. */
class MediaUnavailableTest {

    @Test
    fun formatsTheStanzaSizeInBkbAndMb() {
        assertEquals("512 B", formatMediaSize(512.0))
        assertEquals("1.5 KB", formatMediaSize(1536.0))
        assertEquals("2.0 KB", formatMediaSize(2048.0))
        assertEquals("640 KB", formatMediaSize(640.0 * 1024))
        assertEquals("12 MB", formatMediaSize(12.0 * 1024 * 1024))
    }

    @Test
    fun aMissingOrImpossibleSizeHasNoText() {
        assertNull(formatMediaSize(null))
        assertNull(formatMediaSize(Double.NaN))
        assertNull(formatMediaSize(-1.0))
    }

    @Test
    fun aTooLargeDocumentSaysSoWithItsSize() {
        val text = mediaUnavailableText(
            "document",
            MediaUnavailableMeta(reason = "upload_failed(413)", sizeBytes = 12.0 * 1024 * 1024),
        )
        assertEquals("Document (12 MB)", text?.title)
        assertEquals("Too large to archive on your server.", text?.detail)
    }

    @Test
    fun aLockedVaultIsNamed() {
        val text = mediaUnavailableText(
            "document",
            MediaUnavailableMeta(reason = "upload_failed(423)"),
        )
        assertEquals("Document", text?.title)
        assertEquals("Your vault was locked when it arrived.", text?.detail)
    }

    @Test
    fun anUploadWithoutAStatusStillSaysTheServerRejectedIt() {
        assertEquals(
            "Your server rejected it.",
            mediaUnavailableText("image", MediaUnavailableMeta("upload_failed"))?.detail,
        )
        assertEquals(
            "Your server rejected it (500).",
            mediaUnavailableText("image", MediaUnavailableMeta("upload_failed(500)"))?.detail,
        )
    }

    @Test
    fun expiredMediaIsSeparateFromMediaWhatsAppNeverProvided() {
        assertEquals(
            "Expired on WhatsApp.",
            mediaUnavailableText("video", MediaUnavailableMeta("fetch_failed(404)"))?.detail,
        )
        assertEquals(
            "WhatsApp didn't provide this file.",
            mediaUnavailableText("video", MediaUnavailableMeta("fetch_failed(500)"))?.detail,
        )
        assertEquals(
            "WhatsApp didn't provide this file.",
            mediaUnavailableText("video", MediaUnavailableMeta("no_media_url"))?.detail,
        )
        assertEquals(
            "WhatsApp didn't provide this file.",
            mediaUnavailableText("video", MediaUnavailableMeta("no_media_key"))?.detail,
        )
    }

    @Test
    fun skippedHistoryKeepsTheSizeInTheTitle() {
        val text = mediaUnavailableText(
            "image",
            MediaUnavailableMeta(reason = "history_skipped", sizeBytes = 2048.0),
        )
        assertEquals("Photo (2.0 KB)", text?.title)
        assertEquals("Older history media was not downloaded.", text?.detail)
    }

    @Test
    fun anUnreadableFileSaysItCouldNotBeDecrypted() {
        assertEquals(
            "It couldn't be decrypted.",
            mediaUnavailableText("audio", MediaUnavailableMeta("unreadable"))?.detail,
        )
    }

    @Test
    fun aRowThatPredatesTheReasonKeepsTheGenericLine() {
        val text = mediaUnavailableText("document", null)
        assertEquals("Document unavailable", text?.title)
        assertEquals("This attachment was not archived.", text?.detail)
    }

    @Test
    fun anUnknownReasonFallsBackToTheGenericLine() {
        val text = mediaUnavailableText("sticker", MediaUnavailableMeta("something_new"))
        assertEquals("Sticker", text?.title)
        assertEquals("This attachment was not archived.", text?.detail)
    }

    @Test
    fun onlyAMediaKindGetsAPlaceholder() {
        assertNull(mediaUnavailableText("text", null))
        assertNull(mediaUnavailableText("poll", MediaUnavailableMeta("unreadable")))
    }

    @Test
    fun contentTypeViewOnceUnavailableGetsTheNeutralStub() {
        val text = mediaUnavailableText(
            "system",
            MediaUnavailableMeta(contentType = "view_once_unavailable"),
            viewOnce = true,
        )
        assertEquals("View-once media unavailable", text?.title)
        assertTrue(text?.genericViewOnce == true)
    }

    @Test
    fun systemViewOnceStubIsRecognizedOnlyWhenMarked() {
        fun message(
            kind: String = "system",
            viewOnce: Boolean = true,
            rawMetadata: Map<String, Any?>? = null,
            mediaUnavailable: MediaUnavailableMeta? = null,
            deleted: Boolean = false,
            status: String = "sent",
        ) = Message(
            id = "m1",
            chatId = "c1",
            senderId = "u1",
            senderName = null,
            direction = "incoming",
            kind = kind,
            text = "View-once media",
            timestamp = "2026-12-28T10:00:00Z",
            status = status,
            deleted = deleted,
            viewOnce = viewOnce,
            rawMetadata = rawMetadata,
            mediaUnavailable = mediaUnavailable,
        )
        assertTrue(isUnavailableViewOnceStub(message(mediaUnavailable = MediaUnavailableMeta(contentType = "view_once_unavailable"))))
        assertTrue(isUnavailableViewOnceStub(message(rawMetadata = mapOf("media_unavailable" to true))))
        assertTrue(isUnavailableViewOnceStub(message(rawMetadata = mapOf("content_type" to "View_Once_Unavailable "))))
        assertTrue(isUnavailableViewOnceStub(message(mediaUnavailable = MediaUnavailableMeta("view_once_unavailable"))))
        assertTrue(isUnavailableViewOnceStub(message(kind = "video")))
        assertFalse(isUnavailableViewOnceStub(message()))
        assertFalse(isUnavailableViewOnceStub(message(viewOnce = false)))
        assertFalse(isUnavailableViewOnceStub(message(deleted = true)))
        assertFalse(isUnavailableViewOnceStub(message(status = "pending")))
    }
}
