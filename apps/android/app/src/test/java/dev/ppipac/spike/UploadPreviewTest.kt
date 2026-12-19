package dev.ppipac.spike

import dev.ppipac.spike.data.UPLOAD_START
import dev.ppipac.spike.data.UploadEvent
import dev.ppipac.spike.data.UploadPhase
import dev.ppipac.spike.data.UploadState
import dev.ppipac.spike.data.isPreviewable
import dev.ppipac.spike.data.isUploading
import dev.ppipac.spike.data.ringFraction
import dev.ppipac.spike.data.uploadReducer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The staged-attachment state machine from `lib/upload-preview.ts`. */
class UploadPreviewTest {

    private fun run(vararg events: UploadEvent): UploadState =
        events.fold(UPLOAD_START, ::uploadReducer)

    @Test
    fun startsUploadingWithAnEmptyRing() {
        assertEquals(UploadPhase.Uploading, UPLOAD_START.phase)
        assertEquals(0f, UPLOAD_START.progress, 0f)
        assertEquals(0f, ringFraction(UPLOAD_START), 0f)
        assertTrue(isUploading(UPLOAD_START))
    }

    @Test
    fun progressMovesTheRingAndClamps() {
        val half = run(UploadEvent.Progress(42))
        assertEquals(UploadPhase.Uploading, half.phase)
        assertEquals(0.42f, half.progress, 0.0001f)
        assertEquals(0.42f, ringFraction(half), 0.0001f)

        assertEquals(1f, run(UploadEvent.Progress(150)).progress, 0f)
        assertEquals(0f, run(UploadEvent.Progress(-5)).progress, 0f)
    }

    @Test
    fun doneFillsTheRingAndIsTerminal() {
        val done = run(UploadEvent.Progress(70), UploadEvent.Done)
        assertEquals(UploadState(UploadPhase.Done, 1f), done)
        assertEquals(1f, ringFraction(done), 0f)
        assertFalse(isUploading(done))
        // A late progress event cannot restart a finished upload.
        assertEquals(done, uploadReducer(done, UploadEvent.Progress(10)))
    }

    @Test
    fun failureFreezesTheRingAndKeepsTheReason() {
        val failed = run(
            UploadEvent.Progress(30),
            UploadEvent.Failed("network"),
        )
        assertEquals(UploadPhase.Failed, failed.phase)
        assertEquals(0.3f, failed.progress, 0.0001f)
        assertEquals("network", failed.error)
        assertEquals(0.3f, ringFraction(failed), 0.0001f)

        val bare = run(UploadEvent.Failed())
        assertNull(bare.error)
        assertEquals(bare, uploadReducer(bare, UploadEvent.Progress(80)))
        assertEquals(doneState(), uploadReducer(bare, UploadEvent.Done))
    }

    private fun doneState(): UploadState = UploadState(UploadPhase.Done, 1f)

    @Test
    fun onlyImageMimeTypesArePreviewable() {
        assertTrue(isPreviewable("image/jpeg"))
        assertTrue(isPreviewable("IMAGE/PNG"))
        assertFalse(isPreviewable("video/mp4"))
        assertFalse(isPreviewable("application/pdf"))
        assertFalse(isPreviewable(null))
        assertFalse(isPreviewable(""))
    }
}
