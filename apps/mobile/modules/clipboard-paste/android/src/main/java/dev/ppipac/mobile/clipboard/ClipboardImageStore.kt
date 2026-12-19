package dev.ppipac.mobile.clipboard

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicLong

/**
 * Shared image reader for every explicit paste action.
 *
 * The attach sheet's "Paste photo from clipboard" tile calls this through
 * [ClipboardPasteModule.pasteImageAsync]; the chat composer's TextInput calls
 * it from [ImagePasteEditText] (system Paste menu) and
 * [ImagePasteInputConnection] (IME `commitContent`, e.g. tapping a screenshot
 * in Gboard's clipboard). Nothing in this object listens for clipboard changes
 * or probes the clipboard automatically: a read only happens when the user
 * taps paste.
 *
 * Every path inspects all ClipData shapes (uri, text/uri-list, intent data),
 * opens the URI through ContentResolver while the temporary grant is alive,
 * sniffs the header when the provider does not declare an image MIME, caps at
 * 16 MiB, and copies the bytes into cache/clipboard-paste/ so the upload never
 * depends on a transient grant.
 */
internal object ClipboardImageStore {
  sealed class CopyResult {
    data class Image(
      val uri: String,
      val name: String,
      val mimeType: String,
      val size: Long,
      val fingerprint: String,
    ) : CopyResult()

    object Denied : CopyResult()
    data class TooLarge(val size: Long) : CopyResult()
    object NotImage : CopyResult()
    object Error : CopyResult()
  }

  data class ClipInspection(
    val clipHasImage: Boolean,
    val candidates: List<Uri>,
    val text: String?,
    val firstUri: String?,
  )

  private val imageExtensions =
      setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "avif")

  fun stateBundle(state: String): Bundle = Bundle().apply { putString("state", state) }

  /** Native result bundle consumed by `clipboardNativeResult` in JS. */
  fun resultBundle(result: CopyResult, notImageState: String = "error"): Bundle =
      when (result) {
        is CopyResult.Image ->
            Bundle().apply {
              putString("state", "image")
              putString("uri", result.uri)
              putString("name", result.name)
              putString("mimeType", result.mimeType)
              putLong("size", result.size)
              putString("fingerprint", result.fingerprint)
            }
        CopyResult.Denied -> stateBundle("denied")
        is CopyResult.TooLarge ->
            stateBundle("too-large").apply { putLong("size", result.size) }
        CopyResult.NotImage -> stateBundle(notImageState)
        CopyResult.Error -> stateBundle("error")
      }

  // ------------------------------------------------------------------
  // Clipboard reading (only reached from an explicit paste action)
  // ------------------------------------------------------------------

  /** The original clipboard read behind the explicit attach-sheet paste tile. */
  fun readClipboard(context: Context): Bundle {
    val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
      ?: return stateBundle("error")

    val clip: ClipData = try {
      manager.primaryClip
    } catch (_: SecurityException) {
      return stateBundle("denied")
    } catch (_: Exception) {
      return stateBundle("error")
    } ?: return stateBundle("none")

    if (clip.itemCount == 0) return stateBundle("none")

    val inspection = inspectClip(context, clip)
    var firstUri = inspection.firstUri
    var sawDenied = false
    var sawError = false

    for (uri in inspection.candidates) {
      when (val result = copyImage(context, uri, inspection.clipHasImage)) {
        is CopyResult.Image -> return resultBundle(result)
        CopyResult.Denied -> sawDenied = true
        is CopyResult.TooLarge -> return resultBundle(result)
        CopyResult.NotImage -> {
          if (firstUri == null) firstUri = uri.toString()
        }
        CopyResult.Error -> sawError = true
      }
    }

    if (sawDenied) return stateBundle("denied")
    val clipboardText = inspection.text
    if (clipboardText != null && clipboardText.isNotBlank()) {
      return stateBundle("text").apply { putString("text", clipboardText) }
    }
    if (firstUri != null) {
      return stateBundle("uri").apply { putString("uri", firstUri) }
    }
    if (sawError) return stateBundle("error")
    return stateBundle("none")
  }

  /** Every URI/text shape a ClipData can hold, without reading any image bytes. */
  fun inspectClip(
    context: Context,
    clip: ClipData,
    textUriTokens: Boolean = true,
    coerceText: Boolean = true,
  ): ClipInspection {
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
          token.startsWith("/") -> addUri(Uri.fromFile(File(token)))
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
          ?: if (coerceText) {
            runCatching { item.coerceToText(context)?.toString() }.getOrNull()
          } else {
            null
          }
      if (textUriTokens) {
        parseText(itemText)
      } else if (itemText != null && text == null && itemText.trim().isNotEmpty()) {
        text = itemText
      }
      if (item.uri != null) firstUri = firstUri ?: item.uri.toString()
    }

    return ClipInspection(clipHasImage, candidates, text, firstUri)
  }

  /**
   * Paste-menu inspection: only structural ClipData URIs (item URI, intent
   * data, clip URI) and genuine `text/uri-list` / declared-image clip text may
   * become candidates. Plain prose that happens to contain a file path or URL
   * stays plain text so the normal Paste action is never swallowed. No
   * `coerceToText` provider I/O runs on the main thread.
   */
  fun inspectClipForPaste(context: Context, clip: ClipData): ClipInspection {
    val description = clip.description
    var clipHasImage = false
    var hasUriList = false
    if (description != null) {
      for (index in 0 until description.mimeTypeCount) {
        val mime = runCatching { description.getMimeType(index) }.getOrNull()
        if (mime == null) continue
        val lower = mime.lowercase()
        if (lower.startsWith("image/")) clipHasImage = true
        if (lower == "text/uri-list") hasUriList = true
      }
    }
    return inspectClip(
        context = context,
        clip = clip,
        textUriTokens = clipHasImage || hasUriList,
        coerceText = false,
    )
  }

  /** True when a system Paste menu tap should be handled as an image paste. */
  fun inspectionHasImage(context: Context, inspection: ClipInspection): Boolean {
    if (inspection.candidates.isEmpty()) return false
    if (inspection.clipHasImage) return true
    return inspection.candidates.any { isLikelyImageUri(context, it) }
  }

  /**
   * Copy the first image candidate from an already-inspected clip. Returns
   * null when the clip only holds non-image text/URIs, so the normal text paste
   * can proceed.
   */
  fun copyImageFromInspection(context: Context, inspection: ClipInspection): CopyResult? {
    var sawDenied = false
    var sawError = false
    for (uri in inspection.candidates) {
      if (!inspection.clipHasImage && !isLikelyImageUri(context, uri)) continue
      when (val result = copyImage(context, uri, inspection.clipHasImage)) {
        is CopyResult.Image -> return result
        CopyResult.Denied -> sawDenied = true
        is CopyResult.TooLarge -> return result
        CopyResult.NotImage -> continue
        CopyResult.Error -> sawError = true
      }
    }
    if (inspection.clipHasImage) {
      return when {
        sawDenied -> CopyResult.Denied
        sawError -> CopyResult.Error
        else -> CopyResult.Error
      }
    }
    return null
  }

  /** Source key shared by the IME and Paste-menu paths for JS-side dedupe. */
  fun inspectionSourceKey(inspection: ClipInspection): String {
    inspection.candidates.firstOrNull()?.let { return it.toString() }
    inspection.text?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    inspection.firstUri?.let { return it }
    return "clipboard"
  }

  /**
   * Declared MIME or a common image extension. Pass `queryResolver = false` on
   * the UI thread when only the cheap extension / scheme hint is needed.
   */
  fun isLikelyImageUri(
    context: Context,
    uri: Uri,
    queryResolver: Boolean = true,
  ): Boolean {
    val scheme = uri.scheme?.lowercase()
    if (scheme != "content" && scheme != "file") return false
    if (queryResolver) {
      val declared = try {
        context.contentResolver.getType(uri)
      } catch (_: Exception) {
        null
      }?.lowercase()
      if (declared != null) {
        if (declared.startsWith("image/")) return true
        if (declared != "*/*" && declared != "application/octet-stream") return false
      }
    }
    val name = (uri.lastPathSegment ?: uri.path ?: "").lowercase()
    val extension = name.substringAfterLast('.', "")
    return extension in imageExtensions
  }

  // ------------------------------------------------------------------
  // Copying one URI into cache/clipboard-paste/
  // ------------------------------------------------------------------

  /**
   * Serialized because the explicit tile (IO dispatcher) and the TextInput
   * paste bridge (its own single thread) can copy at the same time; cleanup
   * must never delete another copy's temp file or collide on a name.
   */
  @Synchronized
  fun copyImage(context: Context, uri: Uri, clipHasImage: Boolean): CopyResult {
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

    val stamp = "${System.currentTimeMillis()}-${stampSeq.incrementAndGet()}"
    val temp = File(pasteDir, "clipboard-$stamp.tmp")
    val header = ByteArray(32)
    var headerLength = 0
    var total = 0L
    val digest = MessageDigest.getInstance("SHA-256")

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
            digest.update(buffer, 0, read)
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

    val digestBytes = digest.digest()
    val fingerprintBuilder = StringBuilder(digestBytes.size * 2)
    for (byte in digestBytes) {
      val value = byte.toInt() and 0xFF
      if (value < 16) fingerprintBuilder.append('0')
      fingerprintBuilder.append(value.toString(16))
    }

    return CopyResult.Image(
      uri = Uri.fromFile(finalFile).toString(),
      name = finalFile.name,
      mimeType = mime,
      size = total,
      fingerprint = fingerprintBuilder.toString(),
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

  /** Must match MAX_CLIPBOARD_IMAGE_BYTES in lib/clipboard-image.ts. */
  private val stampSeq = AtomicLong(0)
  private const val MAX_BYTES = 16L * 1024L * 1024L
  private const val PASTE_DIRECTORY = "clipboard-paste"
  private const val CACHE_MAX_AGE_MS = 24L * 60L * 60L * 1000L
  private const val MAX_CACHED_FILES = 4
}
