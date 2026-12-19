package dev.ppipac.spike

import dev.ppipac.spike.data.MediaPreview
import dev.ppipac.spike.data.MediaPreviewInput
import dev.ppipac.spike.data.mediaPreview
import dev.ppipac.spike.data.needsReveal
import dev.ppipac.spike.data.previewThumbnailAvailable
import dev.ppipac.spike.data.shouldBlurPreview
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The view-once rules from `lib/media-preview.ts`. */
class MediaPreviewTest {

    private fun input(
        viewOnce: Boolean = false,
        viewed: Boolean = false,
        opened: Boolean = false,
        revealed: Boolean = false,
        keepViewOnce: Boolean = true,
        thumbnailAvailable: Boolean = true,
    ) = MediaPreviewInput(
        viewOnce = viewOnce,
        viewed = viewed,
        opened = opened,
        revealed = revealed,
        keepViewOnce = keepViewOnce,
        thumbnailAvailable = thumbnailAvailable,
    )

    @Test
    fun ordinaryMediaIsNormalWithAThumbnailAndAPlaceholderWithout() {
        assertEquals(MediaPreview.Normal, mediaPreview(input()))
        assertEquals(MediaPreview.Placeholder, mediaPreview(input(thumbnailAvailable = false)))
    }

    @Test
    fun anUnopenedViewOnceMessageStaysAPlainPlaceholder() {
        // No bytes and no thumbnail are drawn before the tap, even when the
        // server has a thumbnail available.
        assertEquals(MediaPreview.Placeholder, mediaPreview(input(viewOnce = true)))
        assertEquals(MediaPreview.Placeholder, mediaPreview(input(viewOnce = true, thumbnailAvailable = false)))
        assertFalse(shouldBlurPreview(input(viewOnce = true)))
        // `opened` is the session's own tap: the archived copy is readable at
        // once when the account keeps it, exactly like a spent view.
        assertEquals(MediaPreview.Normal, mediaPreview(input(viewOnce = true, opened = true)))
        assertEquals(
            MediaPreview.Consumed,
            mediaPreview(input(viewOnce = true, opened = true, keepViewOnce = false)),
        )
    }

    @Test
    fun aSpentViewFallsBackToTheArchivedCopyOnlyWhenItIsKept() {
        assertEquals(
            MediaPreview.Normal,
            mediaPreview(input(viewOnce = true, viewed = true, keepViewOnce = true)),
        )
        assertEquals(
            MediaPreview.Consumed,
            mediaPreview(input(viewOnce = true, viewed = true, keepViewOnce = false)),
        )
        assertEquals(
            MediaPreview.Consumed,
            mediaPreview(
                input(viewOnce = true, viewed = true, keepViewOnce = false, thumbnailAvailable = false),
            ),
        )
    }

    @Test
    fun aRevealedMessageIsReadableAgain() {
        assertEquals(
            MediaPreview.Normal,
            mediaPreview(input(viewOnce = true, viewed = true, revealed = true, keepViewOnce = false)),
        )
    }

    @Test
    fun aStickerUsesItsOwnWebpAsThePreviewUnlessItIsViewOnce() {
        // The server never derives a JPEG thumbnail for a sticker.
        assertTrue(previewThumbnailAvailable("sticker", thumbnailAvailable = false, viewOnce = false))
        assertFalse(previewThumbnailAvailable("sticker", thumbnailAvailable = false, viewOnce = true))
        // A real thumbnail always counts, even for view-once (the preview
        // itself stays hidden until the tap).
        assertTrue(previewThumbnailAvailable("image", thumbnailAvailable = true, viewOnce = true))
        assertFalse(previewThumbnailAvailable("image", thumbnailAvailable = false, viewOnce = false))
    }

    @Test
    fun revealIsOnlyAskedForWhenTheArchivedCopyIsTheOnlyCopy() {
        assertFalse(needsReveal(viewOnce = false, viewed = false, opened = false, revealed = false, keepViewOnce = true))
        assertFalse(needsReveal(viewOnce = true, viewed = false, opened = false, revealed = false, keepViewOnce = true))
        assertTrue(needsReveal(viewOnce = true, viewed = true, opened = false, revealed = false, keepViewOnce = true))
        // Local `opened` alone must never turn the first open into a reveal.
        assertFalse(needsReveal(viewOnce = true, viewed = false, opened = true, revealed = false, keepViewOnce = true))
        // An account that does not keep the copy has nothing to reveal.
        assertFalse(needsReveal(viewOnce = true, viewed = true, opened = false, revealed = false, keepViewOnce = false))
        assertTrue(needsReveal(viewOnce = false, viewed = true, opened = false, revealed = true, keepViewOnce = false))
    }
}
