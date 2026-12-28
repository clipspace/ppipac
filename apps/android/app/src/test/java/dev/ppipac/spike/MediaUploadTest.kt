package dev.ppipac.spike

import dev.ppipac.spike.data.JpegConverter
import dev.ppipac.spike.data.UploadAsset
import dev.ppipac.spike.data.UploadFieldOptions
import dev.ppipac.spike.data.defaultChatCapabilities
import dev.ppipac.spike.data.fitUploadImageSize
import dev.ppipac.spike.data.prepareUploadAsset
import dev.ppipac.spike.data.requiresJpegImageUpload
import dev.ppipac.spike.data.uploadDecodeSampleSize
import dev.ppipac.spike.data.uploadFormFields
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class MediaUploadTest {

    @get:Rule
    val folder = TemporaryFolder()

    private fun uploadFormFieldsTest() {
        assertEquals(emptyList<Pair<String, String>>(), uploadFormFields(UploadFieldOptions()))
        assertEquals(
            listOf("kind" to "audio", "voice_note" to "true"),
            uploadFormFields(UploadFieldOptions(kind = "audio", voiceNote = true)),
        )
        assertEquals(
            listOf("kind" to "audio"),
            uploadFormFields(UploadFieldOptions(kind = "audio", voiceNote = false)),
        )
        assertEquals(
            listOf("kind" to "audio", "view_once" to "true", "voice_note" to "true"),
            uploadFormFields(UploadFieldOptions(kind = "audio", viewOnce = true, voiceNote = true)),
        )
        assertEquals(
            listOf(
                "kind" to "video",
                "width" to "1080",
                "height" to "1920",
                "duration_ms" to "7400",
            ),
            uploadFormFields(UploadFieldOptions(kind = "video", width = 1080, height = 1920, durationMs = 7400L)),
        )
    }

    @Test
    fun uploadFormFieldsMatchTheMultipartFieldRules() = uploadFormFieldsTest()

    private fun asset(name: String, type: String, size: Long? = 42L): UploadAsset {
        val file = File(folder.root, name).apply { writeBytes(byteArrayOf(1, 2, 3)) }
        return UploadAsset(file, name, type, size = size)
    }

    @Test
    fun prepareNormalizesJpgAndLeavesJpegAndNonImagesUntouched() {
        val jpeg = asset("photo.jpg", "image/jpeg")
        assertSame(jpeg, prepareUploadAsset(jpeg))
        val jpg = prepareUploadAsset(asset("photo.JPG", "image/jpg"))
        assertEquals("photo.jpg", jpg.name)
        assertEquals("image/jpeg", jpg.type)
        val video = asset("clip.mov", "video/quicktime")
        assertSame(video, prepareUploadAsset(video, convertImagesToJpeg = true))
        val png = asset("shot.png", "image/png")
        assertSame(png, prepareUploadAsset(png))
        assertSame(png, prepareUploadAsset(png, web = true, convertImagesToJpeg = true))
        val manualKindVideo = prepareUploadAsset(png, kind = "video", convertImagesToJpeg = true)
        assertSame(png, manualKindVideo)
    }

    @Test
    fun prepareConvertsNonJpegImagesWhenRequiredAndDropsStaleSize() {
        val source = asset("shot.png", "image/png", size = 99L)
        val outFile = File(folder.root, "converted.jpg").apply { writeBytes(byteArrayOf(9, 8, 7, 6)) }
        var seenEdge = 0
        var seenQuality = 0.0
        val converter = JpegConverter { incoming, maxEdge, quality ->
            assertSame(source, incoming)
            seenEdge = maxEdge
            seenQuality = quality
            UploadAsset(outFile, "ignored", "image/jpeg", size = 4L, width = 1000, height = 800)
        }
        val prepared = prepareUploadAsset(source, convertImagesToJpeg = true, converter = converter)
        assertEquals(4096, seenEdge)
        assertEquals(0.9, seenQuality, 0.00001)
        assertSame(outFile, prepared.file)
        assertEquals("shot.jpg", prepared.name)
        assertEquals("image/jpeg", prepared.type)
        assertEquals(null, prepared.size)
        assertEquals(1000, prepared.width)
        assertEquals(800, prepared.height)
    }

    @Test
    fun prepareFailsHonestlyWhenConversionFails() {
        val source = asset("broken.png", "image/png")
        val missingConverter = try {
            prepareUploadAsset(source, convertImagesToJpeg = true, converter = null)
            null
        } catch (cause: IllegalStateException) {
            cause
        }
        assertEquals("The image could not be converted to JPEG.", missingConverter?.message)
        val throwing = JpegConverter { _, _, _ -> throw RuntimeException("native boom") }
        val failed = try {
            prepareUploadAsset(source, convertImagesToJpeg = true, converter = throwing)
            null
        } catch (cause: IllegalStateException) {
            cause
        }
        assertEquals("The image could not be converted to JPEG.", failed?.message)
        val nullResult = JpegConverter { _, _, _ -> null }
        val nullError = try {
            prepareUploadAsset(source, convertImagesToJpeg = true, converter = nullResult)
            null
        } catch (cause: IllegalStateException) {
            cause
        }
        assertEquals("The image could not be converted to JPEG.", nullError?.message)
    }

    @Test
    fun imageSizingPreservesOrientationAndCapsOnlyLargeEdges() {
        assertEquals(3000 to 2000, fitUploadImageSize(3000, 2000, 4096))
        assertEquals(4096 to 2731, fitUploadImageSize(6000, 4000, 4096))
        assertEquals(2048 to 4096, fitUploadImageSize(3000, 6000, 4096))
        assertEquals(4096 to 4096, fitUploadImageSize(5000, 5000, 4096))
        assertEquals(1, uploadDecodeSampleSize(4096, 4096, 4096))
        assertEquals(1, uploadDecodeSampleSize(8192, 4096, 4096))
        assertEquals(2, uploadDecodeSampleSize(9000, 6000, 4096))
        assertEquals(4, uploadDecodeSampleSize(20000, 12000, 4096))
    }

    @Test
    fun sourceCapabilitiesDefaultMatchesTheContractFallback() {
        assertTrue(requiresJpegImageUpload("instagram", defaultChatCapabilities("instagram").mediaCaptions))
        assertFalse(requiresJpegImageUpload("whatsapp", defaultChatCapabilities("whatsapp").mediaCaptions))
        assertFalse(defaultChatCapabilities("whatsapp").mediaCaptions.not())
        assertTrue(defaultChatCapabilities("whatsapp").pin)
        assertFalse(defaultChatCapabilities("instagram").pin)
        assertFalse(defaultChatCapabilities("telegram").pin)
        assertTrue(defaultChatCapabilities("telegram").mediaCaptions)
        assertTrue(defaultChatCapabilities(null).mediaCaptions)
    }
}
