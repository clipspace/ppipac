package dev.ppipac.spike.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Upload preparation rules from `apps/mobile/lib/media.ts` and
 * `lib/upload-fields.ts`: the multipart metadata fields, JPEG conversion for
 * sources that require JPEG bytes (Instagram private user sessions), and the
 * source capability fallback needed to decide that.
 */

data class UploadFieldOptions(
    val kind: String? = null,
    val viewOnce: Boolean = false,
    val voiceNote: Boolean = false,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
)

fun uploadFormFields(options: UploadFieldOptions): List<Pair<String, String>> {
    val fields = ArrayList<Pair<String, String>>()
    if (!options.kind.isNullOrEmpty()) fields.add("kind" to options.kind)
    if (options.viewOnce) fields.add("view_once" to "true")
    if (options.voiceNote) fields.add("voice_note" to "true")
    options.width?.let { fields.add("width" to max(0, it).toString()) }
    options.height?.let { fields.add("height" to max(0, it).toString()) }
    options.durationMs?.let { fields.add("duration_ms" to max(0L, it).toString()) }
    return fields
}

/** Minimal source capability fallback until the full matrix row 43 lands. */
data class ChatCapabilities(
    val mediaCaptions: Boolean,
    val pin: Boolean,
)

fun defaultChatCapabilities(source: String?, kind: String? = null): ChatCapabilities = when (source) {
    "instagram" -> ChatCapabilities(mediaCaptions = false, pin = false)
    "whatsapp" -> ChatCapabilities(mediaCaptions = true, pin = true)
    "local" -> ChatCapabilities(mediaCaptions = true, pin = false)
    else -> ChatCapabilities(mediaCaptions = true, pin = false)
}

/** Converts a local image file to a JPEG upload asset (Android Bitmap codec). */
fun interface JpegConverter {
    fun convertToJpeg(asset: UploadAsset, maxEdge: Int, quality: Double): UploadAsset?
}

/**
 * `prepareUploadAsset()` from `lib/media.ts`: normalize image/jpg, leave JPEG
 * bytes untouched, keep original bytes unless the target requires JPEG, and
 * otherwise convert/resize once through [converter].
 */
fun prepareUploadAsset(
    asset: UploadAsset,
    kind: String? = null,
    convertImagesToJpeg: Boolean = false,
    web: Boolean = false,
    converter: JpegConverter? = null,
): UploadAsset {
    val type = asset.type.trim().lowercase(Locale.ROOT)
    val resolvedKind = kind ?: kindForMime(type)
    if (resolvedKind != "image") return asset
    if (type == "image/jpg") {
        return asset.copy(name = jpegFileName(asset.name), type = "image/jpeg")
    }
    if (type == "image/jpeg") return asset
    if (!convertImagesToJpeg || web) return asset
    val converted = try {
        converter?.convertToJpeg(asset, MAX_UPLOAD_IMAGE_DIMENSION, JPEG_UPLOAD_QUALITY)
    } catch (_: Exception) {
        null
    } ?: throw IllegalStateException("The image could not be converted to JPEG.")
    return asset.copy(
        file = converted.file,
        name = jpegFileName(asset.name),
        type = "image/jpeg",
        size = null,
        width = converted.width ?: asset.width,
        height = converted.height ?: asset.height,
    )
}


/** Largest-edge cap preserving the photo's orientation. */
fun fitUploadImageSize(width: Int, height: Int, maxEdge: Int): Pair<Int, Int> {
    if (width <= 0 || height <= 0) return width to height
    val maxDim = max(width, height)
    if (maxDim <= maxEdge) return width to height
    val ratio = maxEdge.toDouble() / maxDim
    return max(1, (width * ratio).roundToInt()) to max(1, (height * ratio).roundToInt())
}

/** Power-of-two BitmapFactory sample size that keeps at least `maxEdge` detail. */
fun uploadDecodeSampleSize(width: Int, height: Int, maxEdge: Int): Int {
    var sample = 1
    while (width / sample > maxEdge * 2 || height / sample > maxEdge * 2) {
        sample *= 2
    }
    return sample
}

/** Android implementation of the Expo image-manipulator JPEG path. */
class AndroidJpegConverter(
    private val outputDir: File,
    private val decodeBounds: (File) -> Pair<Int, Int>? = ::decodeImageBounds,
    private val decode: (File, Int) -> Bitmap? = ::decodeSampled,
) : JpegConverter {

    override fun convertToJpeg(asset: UploadAsset, maxEdge: Int, quality: Double): UploadAsset? {
        val source = asset.file
        val bounds = decodeBounds(source) ?: return null
        val sample = uploadDecodeSampleSize(bounds.first, bounds.second, maxEdge)
        val decoded = decode(source, sample) ?: return null
        val target = fitUploadImageSize(decoded.width, decoded.height, maxEdge)
        val bitmap = if (target.first != decoded.width || target.second != decoded.height) {
            Bitmap.createScaledBitmap(decoded, target.first, target.second, true).also {
                if (it !== decoded) decoded.recycle()
            }
        } else {
            decoded
        }
        return try {
            outputDir.mkdirs()
            val out = File.createTempFile("upload-", ".jpg", outputDir)
            val qualityInt = (quality * 100).roundToInt().coerceIn(0, 100)
            val ok = FileOutputStream(out).use { stream ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, qualityInt, stream)
            }
            if (!ok) {
                out.delete()
                return null
            }
            UploadAsset(
                file = out,
                name = asset.name,
                type = "image/jpeg",
                size = out.length(),
                width = bitmap.width,
                height = bitmap.height,
                durationMs = asset.durationMs,
            )
        } catch (_: Exception) {
            null
        } finally {
            bitmap.recycle()
        }
    }

    companion object {
        private fun decodeImageBounds(file: File): Pair<Int, Int>? {
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, options)
            val width = options.outWidth
            val height = options.outHeight
            return if (width > 0 && height > 0) width to height else null
        }

        private fun decodeSampled(file: File, sample: Int): Bitmap? {
            val options = BitmapFactory.Options().apply { inSampleSize = max(1, sample) }
            return try {
                BitmapFactory.decodeFile(file.path, options)
            } catch (_: Exception) {
                null
            }
        }
    }
}
