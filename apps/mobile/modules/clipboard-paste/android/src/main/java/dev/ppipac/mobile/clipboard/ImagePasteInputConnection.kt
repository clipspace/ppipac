package dev.ppipac.mobile.clipboard

import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputContentInfo
import androidx.annotation.RequiresApi

/**
 * Wraps the InputConnection created by ReactEditText so `commitContent` from
 * an IME (Gboard's clipboard image tap) is copied to our cache and routed to
 * JS instead of being rejected or inserted as a URI string.
 *
 * Non-image content is passed straight to the wrapped connection, preserving
 * normal IME behavior. Only created on API 25+ (N_MR1) where InputContentInfo
 * and InputConnection.commitContent exist.
 */
@RequiresApi(Build.VERSION_CODES.N_MR1)
internal class ImagePasteInputConnection(
  target: InputConnection,
  private val editText: ImagePasteEditText,
) : InputConnectionWrapper(target, false) {

  override fun commitContent(
    inputContentInfo: InputContentInfo,
    flags: Int,
    opts: Bundle?,
  ): Boolean {
    if (!editText.acceptsImagePaste()) {
      return super.commitContent(inputContentInfo, flags, opts)
    }

    val uri = inputContentInfo.contentUri
    val description = inputContentInfo.description
    var descriptionHasImage = false
    if (description != null) {
      for (index in 0 until description.mimeTypeCount) {
        val mime = runCatching { description.getMimeType(index) }.getOrNull()
        if (mime != null && mime.lowercase().startsWith("image/")) {
          descriptionHasImage = true
          break
        }
      }
    }

    val appContext = editText.context.applicationContext
    // Only MIME/cheap extension checks on the UI thread; provider reads happen
    // in ClipboardImageStore.copyImage on the bridge executor.
    if (!descriptionHasImage &&
        !ClipboardImageStore.isLikelyImageUri(appContext, uri, queryResolver = false)) {
      return super.commitContent(inputContentInfo, flags, opts)
    }

    val source = uri.toString()
    val permitted = try {
      inputContentInfo.requestPermission()
      true
    } catch (_: SecurityException) {
      false
    } catch (_: Exception) {
      false
    }
    if (!permitted) {
      ImagePasteBridge.emitState(source, "denied")
      return true
    }

    var released = false
    val release = {
      if (!released) {
        released = true
        runCatching { inputContentInfo.releasePermission() }
      }
    }
    ImagePasteBridge.submitCopy(
      source = source,
      block = { ClipboardImageStore.copyImage(appContext, uri, descriptionHasImage) },
      release = release,
    )
    return true
  }

  override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean {
    if (editText.acceptsImagePaste() && text != null) {
      val token = text.toString().trim()
      if (token.isNotEmpty() && !token.any { it.isWhitespace() }) {
        val lower = token.lowercase()
        if (lower.startsWith("content://") || lower.startsWith("file://")) {
          val uri = runCatching { Uri.parse(token) }.getOrNull()
          if (uri != null) {
            val appContext = editText.context.applicationContext
            if (ClipboardImageStore.isLikelyImageUri(appContext, uri, queryResolver = true)) {
              val source = uri.toString()
              ImagePasteBridge.submitCopy(source) {
                ClipboardImageStore.copyImage(appContext, uri, clipHasImage = false)
              }
              return true
            }
          }
        }
      }
    }
    return super.commitText(text, newCursorPosition)
  }
}
