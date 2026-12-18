package dev.ppipac.mobile.clipboard

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible

/**
 * Reads a photo off the Android clipboard on explicit user action.
 *
 * `expo-clipboard`'s `getImageAsync()` only looks at the first ClipData item's
 * `uri` and only when the ClipDescription advertises an image MIME type. Gallery apps
 * commonly copy a photo as `text/uri-list` (or put the `content://` URI in the
 * item text / intent instead), so that read returns null and the JS fell
 * through to "the clipboard has no image — only text".
 *
 * This module inspects every ClipData item (uri, intent data, intent clip,
 * text/uri-list), opens the candidate through ContentResolver while the
 * transient read grant is still live, sniffs the bytes when the provider does
 * not declare a type, and copies the image into the app cache. It never runs
 * unless JS calls `pasteImageAsync()` from the explicit paste tile.
 */
class ClipboardPasteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ClipboardPaste")

    AsyncFunction("pasteImageAsync") Coroutine { ->
      val context = appContext.reactContext ?: return@Coroutine state("error")
      runInterruptible(Dispatchers.IO) { readClipboard(context) }
    }
  }

  private fun readClipboard(context: Context): Bundle {
    val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
      ?: return state("error")

    val clip: ClipData = try {
      manager.primaryClip
    } catch (_: SecurityException) {
      return state("denied")
    } catch (_: Exception) {
      return state("error")
    } ?: return state("none")

    if (clip.itemCount == 0) return state("none")

    val description = clip.description
    var clipHasImage = false
    if (description != null) {
      for (index in 0 until description.mimeTypeCount) {
        val mime = runCatching { description.getMimeType(index) }.getOrNull()
        if (mime != null && mime.lowercase().startsWith("image/")) clipHasImage = true
      }
    }

    val candidates = mutableListOf<Uri>()
    var text: String? = null
    var firstUri: String? = null

    fun addUri(uri: Uri?) {
      if (uri == null) return
      val scheme = uri.scheme?.lowercase()
      if (scheme != "content" && scheme != "file") return
      if (candidates.none { it == uri }) candidates.add(uri)
    }

    fun parseText(raw: String?) {
      if (raw == null) return
      val trimmed = raw.trim()
      if (trimmed.isEmpty()) return
      if (text == null) text = raw
      for (token in trimmed.split(Regex("\\s+"))) {
        val lower = token.lowercase()
        when {
          lower.startsWith("content://") || lower.startsWith("file://") ->
            addUri(runCatching { Uri.parse(token) }.getOrNull())
          token.startsWith("/") ->
            addUri(Uri.fromFile(File(token)))
        }
      }
    }

    for (index in 0 until clip.itemCount) {
      val item = clip.getItemAt(index)
      addUri(item.uri)
      val intent = item.intent
      addUri(intent?.data)
      intent?.clipData?.let { inner ->
        for (innerIndex in 0 until inner.itemCount) {
          addUri(inner.getItemAt(innerIndex).uri)
        }
      }
      val itemText = item.text?.toString()
        ?: runCatching { item.coerceToText(context)?.toString() }.getOrNull()
      parseText(itemText)
      if (item.uri != null) firstUri = firstUri ?: item.uri.toString()
    }

    var sawDenied = false
    var sawError = false

    for (uri in candidates) {
      when (val result = copyImage(context, uri, clipHasImage)) {
        is CopyResult.Image -> return image(result)
        CopyResult.Denied -> sawDenied = true
        is CopyResult.TooLarge -> return state("too-large").apply {
          putLong("size", result.size)
        }
        CopyResult.NotImage -> {
          if (firstUri == null) firstUri = uri.toString()
        }
        CopyResult.Error -> sawError = true
      }
    }

    if (sawDenied) return state("denied")
    val clipboardText = text
    if (clipboardText != null && clipboardText.isNotBlank()) {
      return state("text").apply { putString("text", clipboardText) }
    }
    if (firstUri != null) {
      return state("uri").apply { putString("uri", firstUri) }
    }
    if (sawError) return state("error")
    return state("none")
  }

  private fun state(name: String): Bundle = Bundle().apply { putString("state", name) }

  private fun image(result: CopyResult.Image): Bundle = Bundle().apply {
    putString("state", "image")
    putString("uri", result.uri)
    putString("name", result.name)
    putString("mimeType", result.mimeType)
    putLong("size", result.size)
  }

  private sealed class CopyResult {
    data class Image(
      val uri: String,
      val name: String,
      val mimeType: String,
      val size: Long,
    ) : CopyResult()

    object Denied : CopyResult()
    data class TooLarge(val size: Long) : CopyResult()
    object NotImage : CopyResult()
    object Error : CopyResult()
  }

  private fun copyImage(context: Context, uri: Uri, clipHasImage: Boolean): CopyResult {
    val resolver = context.contentResolver
    val declaredMime = try {
      resolver.getType(uri)
    } catch (_: SecurityException) {
      return CopyResult.Denied
    } catch (_: Exception) {
      null
    }

    val pasteDir = File(context.cacheDir, PASTE_DIRECTORY)
    if (!pasteDir.exists()) pasteDir.mkdirs()
    cleanupCache(pasteDir)

    val stamp = System.currentTimeMillis()
    val temp = File(pasteDir, "clipboard-$stamp.tmp")
    val header = ByteArray(32)
    var headerLength = 0
    var total = 0L

    try {
      val input = try {
        resolver.openInputStream(uri)
      } catch (_: SecurityException) {
        return CopyResult.Denied
      } catch (_: Exception) {
        null
      } ?: return CopyResult.NotImage

      input.use { stream ->
        FileOutputStream(temp).use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = stream.read(buffer)
            if (read < 0) break
            if (read == 0) continue
            if (headerLength < header.size) {
              val copy = minOf(read, header.size - headerLength)
              System.arraycopy(buffer, 0, header, headerLength, copy)
              headerLength += copy
            }
            total += read
            if (total > MAX_BYTES) {
              output.close()
              temp.delete()
              return CopyResult.TooLarge(total)
            }
            output.write(buffer, 0, read)
          }
        }
      }
    } catch (_: SecurityException) {
      temp.delete()
      return CopyResult.Denied
    } catch (_: IOException) {
      temp.delete()
      return CopyResult.Error
    } catch (_: Exception) {
      temp.delete()
      return CopyResult.Error
    }

    if (total == 0L) {
      temp.delete()
      return CopyResult.NotImage
    }

    val declaredLower = declaredMime?.lowercase()
    val declaredIsImage = declaredLower != null && declaredLower.startsWith("image/")
    val sniffed = sniffImageMime(header, headerLength)
    val mime = when {
      declaredIsImage -> declaredLower
      sniffed != null -> sniffed
      clipHasImage -> "image/jpeg"
      else -> null
    }
    if (mime == null) {
      temp.delete()
      return CopyResult.NotImage
    }

    val extension = extensionFor(mime)
    val finalFile = File(pasteDir, "clipboard-$stamp.$extension")
    if (!temp.renameTo(finalFile)) {
      temp.delete()
      return CopyResult.Error
    }

    // The copy in our cache is what we upload; persistence is only a harmless
    // best-effort when the provider offered a persistable grant.
    if (uri.scheme?.lowercase() == "content") {
      try {
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      } catch (_: SecurityException) {
        // Most clipboard grants are transient; the file is already copied.
      } catch (_: Exception) {
        // Ignore providers that do not support persistable grants.
      }
    }

    return CopyResult.Image(
      uri = Uri.fromFile(finalFile).toString(),
      name = finalFile.name,
      mimeType = mime,
      size = total,
    )
  }

  /**
   * Keep the cache bounded: drop leftovers older than a day and keep the four
   * newest pastes. A paste that is currently uploading is the newest one.
   */
  private fun cleanupCache(directory: File) {
    val files = directory.listFiles()?.filter { it.isFile } ?: return
    val cutoff = System.currentTimeMillis() - CACHE_MAX_AGE_MS
    for (file in files) {
      if (file.lastModified() < cutoff || file.name.endsWith(".tmp")) {
        file.delete()
      }
    }
    val remaining = directory.listFiles()?.filter { it.isFile } ?: return
    remaining
      .sortedByDescending { it.lastModified() }
      .drop(MAX_CACHED_FILES)
      .forEach { it.delete() }
  }

  private fun extensionFor(mime: String): String = when {
    mime == "image/png" -> "png"
    mime == "image/webp" -> "webp"
    mime == "image/gif" -> "gif"
    mime == "image/heic" || mime == "image/heif" -> "heic"
    mime == "image/avif" -> "avif"
    mime == "image/bmp" -> "bmp"
    else -> "jpeg"
  }

  private fun sniffImageMime(bytes: ByteArray, length: Int): String? {
    fun at(index: Int): Int = if (index < length) bytes[index].toInt() and 0xFF else -1
    fun ascii(offset: Int, value: String): Boolean {
      if (offset + value.length > length) return false
      for (i in value.indices) {
        if (at(offset + i) != value[i].code) return false
      }
      return true
    }
    if (length >= 3 && at(0) == 0xFF && at(1) == 0xD8 && at(2) == 0xFF) return "image/jpeg"
    if (length >= 8 && at(0) == 0x89 && ascii(1, "PNG")) return "image/png"
    if (ascii(0, "GIF8")) return "image/gif"
    if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
    if (ascii(0, "BM")) return "image/bmp"
    if (length >= 12 && ascii(4, "ftyp")) {
      val brand = String(bytes, 8, 4, Charsets.US_ASCII).lowercase()
      return when (brand) {
        "heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1" -> "image/heic"
        "avif", "avis" -> "image/avif"
        else -> null
      }
    }
    return null
  }

  companion object {
    /** Must match MAX_CLIPBOARD_IMAGE_BYTES in lib/clipboard-image.ts. */
    private const val MAX_BYTES = 16L * 1024L * 1024L
    private const val PASTE_DIRECTORY = "clipboard-paste"
    private const val CACHE_MAX_AGE_MS = 24L * 60L * 60L * 1000L
    private const val MAX_CACHED_FILES = 4
  }
}
