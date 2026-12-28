package dev.ppipac.spike

import dev.ppipac.spike.data.CAMERA_MAX_VIDEO_SECONDS
import dev.ppipac.spike.data.CAMERA_PHOTO_MAX_EDGE
import dev.ppipac.spike.data.CAMERA_PREVIEW_ASPECT
import dev.ppipac.spike.data.CAMERA_UPLOAD_MAX_BYTES
import dev.ppipac.spike.data.CameraAccessState
import dev.ppipac.spike.data.CameraCapturedPictureLike
import dev.ppipac.spike.data.CameraFlashChoice
import dev.ppipac.spike.data.CameraLensInfo
import dev.ppipac.spike.data.CameraRecordedVideoLike
import dev.ppipac.spike.data.CameraRouteBridge
import dev.ppipac.spike.data.UploadAsset
import dev.ppipac.spike.data.cameraAccessState
import dev.ppipac.spike.data.cameraFrameSize
import dev.ppipac.spike.data.cameraLensChips
import dev.ppipac.spike.data.cameraPhotoResizeTarget
import dev.ppipac.spike.data.canSwitchCameraMode
import dev.ppipac.spike.data.captureToUploadAsset
import dev.ppipac.spike.data.clampCameraZoom
import dev.ppipac.spike.data.cleanupUriForDiscardedCapture
import dev.ppipac.spike.data.formatRecordingTime
import dev.ppipac.spike.data.isCameraCaptureTooLarge
import dev.ppipac.spike.data.nextCameraFlash
import dev.ppipac.spike.data.photoCapture
import dev.ppipac.spike.data.recordingDurationSeconds
import dev.ppipac.spike.data.recordingElapsed
import dev.ppipac.spike.data.recordingProgress
import dev.ppipac.spike.data.shouldAbortRecordingForSize
import dev.ppipac.spike.data.shouldLoadCameraLenses
import dev.ppipac.spike.data.uploadAssetToCameraCapture
import dev.ppipac.spike.data.videoCapture
import dev.ppipac.spike.data.zoomFromPinch
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/camera.ts` pure camera helpers and `lib/camera-route.ts`. */
class CameraTest {

    @Test
    fun accessStateMapsWebStatusAndCanAskAgain() {
        assertEquals(CameraAccessState.Unsupported, cameraAccessState("web", "granted"))
        assertEquals(CameraAccessState.Checking, cameraAccessState("ios", null))
        assertEquals(CameraAccessState.Checking, cameraAccessState("android", null))
        assertEquals(CameraAccessState.Granted, cameraAccessState("android", "granted"))
        assertEquals(CameraAccessState.Request, cameraAccessState("android", "denied", true))
        assertEquals(CameraAccessState.Blocked, cameraAccessState("ios", "denied", false))
    }

    @Test
    fun flashModeSwitchAndZoomHelpers() {
        assertEquals(CameraFlashChoice.Auto, nextCameraFlash(CameraFlashChoice.Off))
        assertEquals(CameraFlashChoice.On, nextCameraFlash(CameraFlashChoice.Auto))
        assertEquals(CameraFlashChoice.Off, nextCameraFlash(CameraFlashChoice.On))
        assertTrue(canSwitchCameraMode(false, false))
        assertFalse(canSwitchCameraMode(true, false))
        assertFalse(canSwitchCameraMode(false, true))
        assertEquals(0.0, clampCameraZoom(-1.0), 0.0)
        assertEquals(0.4, clampCameraZoom(0.4), 0.0)
        assertEquals(1.0, clampCameraZoom(2.0), 0.0)
        assertEquals(0.0, clampCameraZoom(Double.NaN), 0.0)
        assertEquals(0.0, zoomFromPinch(0.0, 1.0), 0.0)
        assertTrue(zoomFromPinch(0.0, 2.0) > 0.0)
        assertEquals(1.0, zoomFromPinch(0.9, 4.0), 0.0)
        assertEquals(0.5, zoomFromPinch(0.5, 0.0), 0.0)
        assertEquals(0.0, zoomFromPinch(0.0, 0.5), 0.0)
        assertTrue(zoomFromPinch(Double.NaN, 2.0) > 0.0)
    }

    @Test
    fun recordingClockProgressAndDuration() {
        assertEquals("0:00", formatRecordingTime(0.0))
        assertEquals("0:07", formatRecordingTime(7.9))
        assertEquals("0:59", formatRecordingTime(59.9))
        assertEquals("1:00", formatRecordingTime(CAMERA_MAX_VIDEO_SECONDS.toDouble()))
        assertEquals("1:01:01", formatRecordingTime(3661.0))
        assertEquals("0:00", formatRecordingTime(-3.0))
        assertEquals("0:00", formatRecordingTime(null))
        assertEquals("0:00", formatRecordingTime(Double.NaN))
        assertEquals(2.5, recordingElapsed(1000.0, 3500.0), 0.0)
        assertEquals(0.0, recordingElapsed(3000.0, 1000.0), 0.0)
        assertEquals(0.0, recordingElapsed(Double.NaN, 1000.0), 0.0)
        assertEquals(0.0, recordingProgress(0.0), 0.0)
        assertEquals(0.0, recordingProgress(-4.0), 0.0)
        assertEquals(0.25, recordingProgress(15.0), 0.0)
        assertEquals(1.0, recordingProgress(999.0), 0.0)
        assertEquals(0.5, recordingProgress(15.0, 30.0), 0.0)
        assertEquals(0.25, recordingProgress(15.0, 0.0), 0.0)
        assertEquals(2.5, recordingDurationSeconds(null, 1000.0, 3500.0), 0.0)
        assertEquals(7.4, recordingDurationSeconds(7.4, 1000.0, 3500.0), 0.0)
        assertEquals(0.0, recordingDurationSeconds(null, 5000.0, 1000.0), 0.0)
        assertEquals(60.0, recordingDurationSeconds(null, 0.0, 90000.0), 0.0)
        assertEquals(60.0, recordingDurationSeconds(999.0, 0.0, 1000.0), 0.0)
        assertEquals(0.0, recordingDurationSeconds(Double.NaN, Double.NaN, 1000.0), 0.0)
        assertFalse(shouldAbortRecordingForSize(null, false))
        assertFalse(shouldAbortRecordingForSize(CAMERA_UPLOAD_MAX_BYTES, false))
        assertTrue(shouldAbortRecordingForSize(CAMERA_UPLOAD_MAX_BYTES + 1, false))
        assertFalse(shouldAbortRecordingForSize(CAMERA_UPLOAD_MAX_BYTES + 1, true))
        assertEquals("file:///cache/Camera/v.mp4", cleanupUriForDiscardedCapture(" file:///cache/Camera/v.mp4 "))
        assertEquals("file:///cache/p.jpg", cleanupUriForDiscardedCapture("file:///cache/p.jpg"))
        assertNull(cleanupUriForDiscardedCapture("blob:https://example.test/1"))
        assertNull(cleanupUriForDiscardedCapture("data:image/jpeg;base64,AAAA"))
        assertNull(cleanupUriForDiscardedCapture("content://media/external/1"))
        assertNull(cleanupUriForDiscardedCapture("https://example.test/p.jpg"))
        assertNull(cleanupUriForDiscardedCapture(""))
        assertNull(cleanupUriForDiscardedCapture(null))
    }

    @Test
    fun framingResizeLensAndCaptureMapping() {
        assertEquals(0.75, CAMERA_PREVIEW_ASPECT, 0.0001)
        val portrait = cameraFrameSize(390.0, 844.0)
        assertEquals(390, portrait.width)
        assertEquals(520, portrait.height)
        val short = cameraFrameSize(800.0, 400.0)
        assertEquals(400, short.height)
        assertEquals(300, short.width)
        assertEquals(0, cameraFrameSize(Double.NaN, 0.0).width)

        assertNull(cameraPhotoResizeTarget(4000, 3000))
        assertEquals(CAMERA_PHOTO_MAX_EDGE, cameraPhotoResizeTarget(8064, 6048)?.width)
        assertEquals(CAMERA_PHOTO_MAX_EDGE, cameraPhotoResizeTarget(3024, 8064)?.height)
        assertNull(cameraPhotoResizeTarget(null, 5000))

        val systemAsset = UploadAsset(
            file = File("/cache/sys.jpg"),
            name = "IMG_1.jpg",
            type = "image/jpeg",
            size = 1234,
            width = 4032,
            height = 3024,
        )
        val mapped = uploadAssetToCameraCapture(systemAsset)
        assertEquals("file:///cache/sys.jpg", mapped.uri)
        assertEquals("IMG_1.jpg", mapped.fileName)
        assertEquals("image/jpeg", mapped.mimeType)
        assertEquals(1234L, mapped.fileSize)
        assertEquals(4032, mapped.width)
        assertEquals(3024, mapped.height)
        val fallback = uploadAssetToCameraCapture(
            UploadAsset(file = File("/cache/sys.jpg"), name = "", type = ""),
        )
        assertTrue(fallback.fileName.matches(Regex("photo-\\d+\\.jpg")))
        assertEquals("image/jpeg", fallback.mimeType)

        assertEquals(
            listOf("ultraWide", "wide"),
            cameraLensChips(
                listOf(
                    CameraLensInfo("AVCaptureDeviceTypeBuiltInWideAngleCamera"),
                    CameraLensInfo("AVCaptureDeviceTypeBuiltInUltraWideCamera"),
                    CameraLensInfo("AVCaptureDeviceTypeBuiltInTelephotoCamera"),
                ),
            ).map { it.id },
        )
        val androidChips = cameraLensChips(
            listOf(
                CameraLensInfo("back-wide", "Back Wide Angle Camera"),
                CameraLensInfo("back-ultra-wide", "Back Ultra Wide Camera"),
            ),
        )
        assertEquals(listOf("ultraWide", "wide"), androidChips.map { it.id })
        assertEquals(listOf("0.5×", "1×"), androidChips.map { it.label })
        assertEquals(
            listOf("camera.lensUltraWide", "camera.lensWide"),
            androidChips.map { it.accessibilityKey },
        )
        assertTrue(cameraLensChips(emptyList()).isEmpty())
        assertTrue(cameraLensChips(listOf(CameraLensInfo("AVCaptureDeviceTypeBuiltInTelephotoCamera"))).isEmpty())
        assertTrue(shouldLoadCameraLenses("ios", "back"))
        assertTrue(shouldLoadCameraLenses("ios", "front"))
        assertTrue(shouldLoadCameraLenses("android", "back"))
        assertFalse(shouldLoadCameraLenses("android", "front"))
        assertFalse(shouldLoadCameraLenses("web", "back"))

        val capture = photoCapture(
            CameraCapturedPictureLike("file:///cache/Camera/photo.jpg", 1080, 1920, "jpg"),
            1_700_000_000_000L,
        )
        assertEquals("image/jpeg", capture.mimeType)
        assertEquals("photo-1700000000000.jpg", capture.fileName)
        val asset = captureToUploadAsset(capture)
        assertEquals("file:///cache/Camera/photo.jpg", "file://" + asset.file.absolutePath)
        assertEquals("photo-1700000000000.jpg", asset.name)
        assertEquals("image/jpeg", asset.type)
        assertEquals(1080, asset.width)
        assertEquals(1920, asset.height)
        val png = photoCapture(CameraCapturedPictureLike("blob:picture", format = "png"), 42L)
        assertEquals("image/png", png.mimeType)
        assertEquals("photo-42.png", png.fileName)
        assertFalse(isCameraCaptureTooLarge(null as Long?))
        assertFalse(isCameraCaptureTooLarge(CAMERA_UPLOAD_MAX_BYTES))
        assertTrue(isCameraCaptureTooLarge(CAMERA_UPLOAD_MAX_BYTES + 1))
        assertFalse(isCameraCaptureTooLarge(Double.NaN))

        val android = videoCapture(CameraRecordedVideoLike("file:///cache/Camera/video.mp4", 2048), 1000L, 7.4)
        assertEquals("video/mp4", android.mimeType)
        assertEquals("video-1000.mp4", android.fileName)
        assertEquals(2048L, android.fileSize)
        assertEquals(7.4, android.duration!!, 0.0)
        val videoAsset = captureToUploadAsset(android)
        assertEquals(7400L, videoAsset.durationMs)
        val ios = videoCapture(CameraRecordedVideoLike("file:///var/mobile/Camera/ABC.mov?token=1"), 2000L, Double.NaN)
        assertEquals("video/quicktime", ios.mimeType)
        assertEquals("video-2000.mov", ios.fileName)
        assertEquals(0.0, ios.duration!!, 0.0)
        assertNull(ios.fileSize)
        val unknown = videoCapture(CameraRecordedVideoLike("file:///cache/Camera/recording", 0), 3000L, -1.0)
        assertEquals("video/mp4", unknown.mimeType)
        assertEquals("video-3000.mp4", unknown.fileName)
        assertNull(unknown.fileSize)
        assertEquals(0.0, unknown.duration!!, 0.0)
    }

    @Test
    fun cameraRouteBridgeJoinsClampsSettlesAndRecoversFromNavigationFailure() {
        val bridge = CameraRouteBridge()
        val pushes = ArrayList<Int>()
        val asset = UploadAsset(File("/cache/Camera/photo.jpg"), "photo-1.jpg", "image/jpeg")
        runBlocking {
            val first = bridge.open(4.8, navigate = { pushes.add(it) })
            assertEquals(listOf(4), pushes)
            val second = bridge.open(3, navigate = { pushes.add(it) })
            assertTrue(first === second)
            assertEquals(1, pushes.size)
            bridge.takeResult(listOf(asset))
            assertEquals(listOf(asset), first.await())
            assertEquals(listOf(asset), second.await())

            val cancelled = bridge.open(1, navigate = { pushes.add(it) })
            bridge.takeResult(null)
            assertTrue(cancelled.await().isEmpty())

            val beforeFailure = pushes.size
            val failed = CameraRouteBridge().open(2, navigate = { throw IllegalStateException("navigation not ready") })
            assertTrue(failed.await().isEmpty())
            val retryBridge = CameraRouteBridge()
            val retry = retryBridge.open(2, navigate = { retryBridge.let { _ -> } })
            retryBridge.takeResult(listOf(asset))
            assertEquals(listOf(asset), retry.await())
            assertEquals(beforeFailure + 0, pushes.size)
        }
    }
}
