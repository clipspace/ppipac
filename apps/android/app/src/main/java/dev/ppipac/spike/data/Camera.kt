package dev.ppipac.spike.data

import java.io.File
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * Pure helpers for the custom in-app camera, from
 * `apps/mobile/lib/camera.ts`: permission/mode state, framing/resize, lens
 * chips, recording timer and capture->upload mapping. The native preview and
 * the camera screen itself are not ported yet (row 71).
 */

const val CAMERA_MAX_VIDEO_SECONDS = 60
const val CAMERA_PROGRESS_INTERVAL_SECONDS = 0.2
const val CAMERA_UPLOAD_MAX_BYTES = 50L * 1024L * 1024L
const val CAMERA_PREVIEW_ASPECT = 3.0 / 4.0
const val CAMERA_PHOTO_MAX_EDGE = 4096
const val CAMERA_PHOTO_JPEG_QUALITY = 0.92
private const val ZOOM_PINCH_SENSITIVITY = 0.35

data class CameraFrameSize(val width: Int, val height: Int)

fun cameraFrameSize(screenWidth: Double, screenHeight: Double): CameraFrameSize {
    val width = if (screenWidth.isFinite() && screenWidth > 0) screenWidth else 0.0
    val height = if (screenHeight.isFinite() && screenHeight > 0) screenHeight else 0.0
    val fittedWidth = min(width, height * CAMERA_PREVIEW_ASPECT)
    return CameraFrameSize(
        width = max(0, fittedWidth.roundToLong().toInt()),
        height = max(0, (fittedWidth / CAMERA_PREVIEW_ASPECT).roundToLong().toInt()),
    )
}

data class CameraResizeTarget(val width: Int? = null, val height: Int? = null)

fun cameraPhotoResizeTarget(
    width: Int?,
    height: Int?,
    maxEdge: Int = CAMERA_PHOTO_MAX_EDGE,
): CameraResizeTarget? {
    if (width == null || height == null || width <= 0 || height <= 0) return null
    val cap = if (maxEdge > 0) maxEdge else CAMERA_PHOTO_MAX_EDGE
    if (max(width, height) <= cap) return null
    return if (width >= height) CameraResizeTarget(width = cap) else CameraResizeTarget(height = cap)
}

data class CameraCapture(
    val uri: String,
    val width: Int? = null,
    val height: Int? = null,
    val mimeType: String = "image/jpeg",
    val fileName: String = "photo.jpg",
    val fileSize: Long? = null,
    /** Seconds, videos only. */
    val duration: Double? = null,
)

fun uploadAssetToCameraCapture(asset: UploadAsset): CameraCapture {
    val uri = "file://" + asset.file.absolutePath
    return CameraCapture(
        uri = uri,
        width = asset.width,
        height = asset.height,
        mimeType = asset.type.ifEmpty { "image/jpeg" },
        fileName = asset.name.ifEmpty { "photo-${System.currentTimeMillis()}.jpg" },
        fileSize = asset.size,
    )
}

private fun fileFromUri(uri: String): File {
    val withoutScheme = uri.removePrefix("file://")
    return File(withoutScheme.ifEmpty { uri })
}

data class CameraLensInfo(val deviceType: String, val localizedName: String? = null)

data class CameraLensChip(
    val id: String,
    val deviceType: String,
    val label: String,
    val accessibilityKey: String,
)

fun shouldLoadCameraLenses(platform: String, facing: String): Boolean {
    if (platform == "ios") return true
    if (platform == "android") return facing == "back"
    return false
}

fun cameraLensChips(lenses: List<CameraLensInfo>): List<CameraLensChip> {
    var wide: String? = null
    var ultraWide: String? = null
    for (lens in lenses) {
        val deviceType = lens.deviceType.trim()
        if (deviceType.isEmpty()) continue
        val normalized = deviceType.lowercase()
        if ((normalized.contains("ultrawide") || normalized.contains("ultra-wide")) && ultraWide == null) {
            ultraWide = deviceType
        } else if (
            (normalized.contains("wideangle") || normalized.contains("wide-angle") || normalized == "back-wide") &&
            wide == null
        ) {
            wide = deviceType
        }
    }
    val chips = ArrayList<CameraLensChip>()
    if (ultraWide != null) {
        chips.add(CameraLensChip("ultraWide", ultraWide, "0.5×", "camera.lensUltraWide"))
    }
    if (wide != null) {
        chips.add(CameraLensChip("wide", wide, "1×", "camera.lensWide"))
    }
    return chips
}

fun isCameraCaptureTooLarge(sizeBytes: Long?): Boolean =
    sizeBytes != null && sizeBytes > CAMERA_UPLOAD_MAX_BYTES

fun isCameraCaptureTooLarge(sizeBytes: Double?): Boolean =
    sizeBytes != null && sizeBytes.isFinite() && sizeBytes > CAMERA_UPLOAD_MAX_BYTES

enum class CameraAccessState { Unsupported, Checking, Granted, Request, Blocked }

fun cameraAccessState(
    platform: String,
    status: String?,
    canAskAgain: Boolean = false,
): CameraAccessState {
    if (platform == "web") return CameraAccessState.Unsupported
    if (status.isNullOrEmpty()) return CameraAccessState.Checking
    if (status == "granted") return CameraAccessState.Granted
    return if (canAskAgain) CameraAccessState.Request else CameraAccessState.Blocked
}

enum class CameraFlashChoice { Off, Auto, On }

fun nextCameraFlash(flash: CameraFlashChoice): CameraFlashChoice = when (flash) {
    CameraFlashChoice.Off -> CameraFlashChoice.Auto
    CameraFlashChoice.Auto -> CameraFlashChoice.On
    CameraFlashChoice.On -> CameraFlashChoice.Off
}

fun canSwitchCameraMode(recording: Boolean, capturing: Boolean): Boolean =
    !recording && !capturing

fun clampCameraZoom(zoom: Double): Double {
    if (!zoom.isFinite() || zoom <= 0) return 0.0
    if (zoom >= 1) return 1.0
    return zoom
}

fun zoomFromPinch(base: Double, scale: Double): Double {
    val safeBase = if (base.isFinite()) min(1.0, max(0.0, base)) else 0.0
    val safeScale = if (scale.isFinite() && scale > 0) scale else 1.0
    val next = safeBase + log2(safeScale) * ZOOM_PINCH_SENSITIVITY
    return min(1.0, max(0.0, next))
}

fun formatRecordingTime(seconds: Double?): String {
    if (seconds == null || !seconds.isFinite()) return "0:00"
    val total = max(0.0, floor(seconds)).toLong()
    val hours = total / 3600
    val minutes = (total % 3600) / 60
    val rest = total % 60
    val pad = { value: Long -> value.toString().padStart(2, '0') }
    return if (hours > 0) "$hours:${pad(minutes)}:${pad(rest)}" else "$minutes:${pad(rest)}"
}

fun recordingElapsed(startedAtMs: Double, nowMs: Double): Double {
    if (!startedAtMs.isFinite() || !nowMs.isFinite()) return 0.0
    return max(0.0, (nowMs - startedAtMs) / 1000.0)
}

fun recordingProgress(
    seconds: Double,
    maxSeconds: Double = CAMERA_MAX_VIDEO_SECONDS.toDouble(),
): Double {
    if (!seconds.isFinite() || seconds <= 0) return 0.0
    val maxLen = if (maxSeconds.isFinite() && maxSeconds > 0) maxSeconds else CAMERA_MAX_VIDEO_SECONDS.toDouble()
    return min(1.0, seconds / maxLen)
}

fun recordingDurationSeconds(
    reportedSeconds: Double?,
    startedAtMs: Double,
    stoppedAtMs: Double,
    maxSeconds: Double? = null,
): Double {
    val maxLen = if (maxSeconds != null && maxSeconds.isFinite() && maxSeconds > 0) {
        maxSeconds
    } else {
        CAMERA_MAX_VIDEO_SECONDS.toDouble()
    }
    val raw = if (reportedSeconds != null && reportedSeconds.isFinite() && reportedSeconds > 0) {
        reportedSeconds
    } else {
        recordingElapsed(startedAtMs, stoppedAtMs)
    }
    if (!raw.isFinite() || raw <= 0) return 0.0
    return min(maxLen, raw)
}

fun shouldAbortRecordingForSize(sizeBytes: Long?, alreadyAborting: Boolean): Boolean =
    !alreadyAborting && isCameraCaptureTooLarge(sizeBytes)

fun cleanupUriForDiscardedCapture(uri: String?): String? {
    val trimmed = uri?.trim().orEmpty()
    if (trimmed.isEmpty() || !trimmed.startsWith("file://")) return null
    return trimmed
}

data class CameraCapturedPictureLike(
    val uri: String,
    val width: Int? = null,
    val height: Int? = null,
    val format: String? = null,
)

fun photoCapture(picture: CameraCapturedPictureLike, nowMs: Long): CameraCapture {
    val png = picture.format?.lowercase() == "png"
    val mimeType = if (png) "image/png" else "image/jpeg"
    val extension = if (png) "png" else "jpg"
    val stamp = if (nowMs >= 0) nowMs else System.currentTimeMillis()
    return CameraCapture(
        uri = picture.uri,
        width = picture.width,
        height = picture.height,
        mimeType = mimeType,
        fileName = "photo-$stamp.$extension",
    )
}

data class CameraRecordedVideoLike(val uri: String, val fileSize: Long? = null)

fun videoCapture(
    recording: CameraRecordedVideoLike,
    nowMs: Long,
    durationSeconds: Double,
): CameraCapture {
    val path = recording.uri.split(Regex("[?#]"), limit = 2).firstOrNull() ?: recording.uri
    val rawExtension = Regex("\\.([A-Za-z0-9]+)$").find(path)?.groupValues?.get(1)?.lowercase()
    val extension = if (rawExtension == "mov" || rawExtension == "webm") rawExtension else "mp4"
    val mimeType = when (extension) {
        "mov" -> "video/quicktime"
        "webm" -> "video/webm"
        else -> "video/mp4"
    }
    val stamp = if (nowMs >= 0) nowMs else System.currentTimeMillis()
    val duration = if (durationSeconds.isFinite() && durationSeconds > 0) durationSeconds else 0.0
    return CameraCapture(
        uri = recording.uri,
        mimeType = mimeType,
        fileName = "video-$stamp.$extension",
        fileSize = recording.fileSize?.takeIf { it > 0 },
        duration = duration,
    )
}

fun captureToUploadAsset(capture: CameraCapture): UploadAsset {
    val durationMs = capture.duration
        ?.takeIf { it.isFinite() && it > 0 }
        ?.let { (it * 1000).roundToLong() }
    return UploadAsset(
        file = fileFromUri(capture.uri),
        name = capture.fileName,
        type = capture.mimeType,
        size = capture.fileSize?.takeIf { it > 0 },
        width = capture.width?.takeIf { it > 0 },
        height = capture.height?.takeIf { it > 0 },
        durationMs = durationMs,
    )
}
