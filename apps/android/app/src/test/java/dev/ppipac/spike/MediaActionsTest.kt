package dev.ppipac.spike

import dev.ppipac.spike.data.MediaExportInput
import dev.ppipac.spike.data.canSave
import dev.ppipac.spike.data.canShare
import dev.ppipac.spike.data.exportReveal
import dev.ppipac.spike.data.galleryPermissionRequired
import dev.ppipac.spike.data.mediaExportable
import dev.ppipac.spike.data.showsKeptViewOnceCopy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/media-actions.ts` export gates and `lib/auto-save.ts` permission rule. */
class MediaActionsTest {

    private val ordinary = MediaExportInput(
        hasMedia = true,
        kind = "image",
        viewOnce = false,
        viewed = false,
        opened = false,
        revealed = false,
        deleted = false,
        keepViewOnce = false,
    )
    private val viewOnce = ordinary.copy(viewOnce = true)

    @Test
    fun ordinaryAndStickerAndVideoPosterAreExportable() {
        assertTrue(canSave(ordinary))
        assertTrue(canShare(ordinary))
        assertTrue(canSave(ordinary.copy(kind = "sticker")))
        assertTrue(canSave(ordinary.copy(kind = "video")))
    }

    @Test
    fun unopenedViewOnceIsNeverExportable() {
        assertFalse(canSave(viewOnce))
        assertFalse(canShare(viewOnce))
        assertFalse(canSave(viewOnce.copy(keepViewOnce = true)))
        assertFalse(canShare(viewOnce.copy(keepViewOnce = true)))
    }

    @Test
    fun openedViewOnceFollowsKeepViewOnce() {
        assertFalse(canSave(viewOnce.copy(viewed = true)))
        assertFalse(canShare(viewOnce.copy(opened = true)))
        assertTrue(canSave(viewOnce.copy(viewed = true, keepViewOnce = true)))
        assertTrue(canShare(viewOnce.copy(opened = true, keepViewOnce = true)))
        assertTrue(canSave(viewOnce.copy(viewed = true, opened = true, keepViewOnce = true)))
    }

    @Test
    fun revealedArchivedCopiesAndDeletedPhotos() {
        val revealed = viewOnce.copy(deleted = true, revealed = true)
        assertTrue(canSave(revealed))
        assertTrue(canShare(revealed))
        assertTrue(canSave(ordinary.copy(deleted = true, revealed = true)))
        assertFalse(canSave(ordinary.copy(deleted = true)))
        assertFalse(canShare(ordinary.copy(deleted = true)))
        assertFalse(canSave(ordinary.copy(deleted = true, hasMedia = false)))
        assertFalse(canSave(ordinary.copy(hasMedia = false)))
    }

    @Test
    fun exportRevealFreezesTheArchivedRead() {
        assertTrue(exportReveal(viewOnce.copy(opened = true, keepViewOnce = true)))
        assertTrue(exportReveal(viewOnce.copy(viewed = true, keepViewOnce = true)))
        assertTrue(exportReveal(viewOnce.copy(viewed = true, opened = true, keepViewOnce = true)))
        assertFalse(exportReveal(viewOnce.copy(keepViewOnce = true)))
        assertFalse(exportReveal(viewOnce.copy(opened = true, keepViewOnce = false)))
        assertFalse(exportReveal(ordinary.copy(opened = true)))
        assertFalse(exportReveal(ordinary.copy(viewed = true)))
        assertTrue(exportReveal(viewOnce.copy(deleted = true, revealed = true)))
        assertTrue(exportReveal(ordinary.copy(deleted = true, revealed = true)))
        val video = viewOnce.copy(kind = "video")
        assertTrue(exportReveal(video.copy(opened = true, keepViewOnce = true)))
        assertFalse(exportReveal(video.copy(keepViewOnce = true)))
    }

    @Test
    fun keptViewOnceCopyOnlyForSpentKeptItems() {
        assertFalse(showsKeptViewOnceCopy(true, true, true, false, false))
        assertFalse(showsKeptViewOnceCopy(true, false, true, false, false))
        assertTrue(showsKeptViewOnceCopy(true, true, true, false, true))
        assertTrue(showsKeptViewOnceCopy(true, false, false, true, true))
        assertFalse(showsKeptViewOnceCopy(true, false, false, false, true))
        assertFalse(showsKeptViewOnceCopy(false, true, true, true, true))
    }

    @Test
    fun android11WritesWithoutAGalleryPermissionPrompt() {
        assertFalse(galleryPermissionRequired("android", 30))
        assertFalse(galleryPermissionRequired("android", 34))
        assertTrue(galleryPermissionRequired("android", 29))
        assertTrue(galleryPermissionRequired("android", null))
        assertTrue(galleryPermissionRequired("ios", null))
        assertFalse(galleryPermissionRequired("web", null))
    }

    @Test
    fun mediaExportableNeverWidensTheGateThroughRevealAndKeep() {
        val spent = viewOnce.copy(viewed = true, opened = true)
        assertFalse(mediaExportable(spent))
        assertTrue(mediaExportable(spent.copy(keepViewOnce = true)))
        assertTrue(mediaExportable(spent.copy(revealed = true)))
        assertEquals(true, mediaExportable(ordinary))
    }
}
