package dev.ppipac.mobile.clipboard

import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.view.DragEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import androidx.core.view.inputmethod.EditorInfoCompat
import com.facebook.react.views.textinput.ReactEditText

/**
 * ReactEditText subclass used for the chat composer.
 *
 * Opting in happens through RN's existing `experimental_acceptDragAndDropTypes`
 * prop containing an image MIME wildcard (see composer.tsx). That prop is already
 * parsed by Fabric on RN 0.88 and forwarded to ReactTextInputManager's
 * `dragAndDropFilter`; reusing it avoids a patch-package patch against
 * ReactAndroid, which this app consumes as a prebuilt AAR.
 *
 * When opted in:
 *  - `onCreateInputConnection` advertises an `image` wildcard MIME in
 *    `EditorInfo.contentMimeTypes`
 *    so Gboard knows the field accepts clipboard images and calls
 *    `commitContent` when the user taps one;
 *  - `onTextContextMenuItem` handles the system Paste menu when the primary
 *    clip is an image and otherwise falls through to ReactEditText's plain-text
 *    paste unchanged;
 *  - `onDragEvent` is left out of scope (the prop is a capability flag here).
 *
 * Without the prop every override delegates to ReactEditText exactly as before,
 * so every other TextInput in the app stays text-only. The clipboard is never
 * read outside an explicit paste action.
 */
class ImagePasteEditText(context: Context) : ReactEditText(context) {
  private var advertisedImagePaste: Boolean? = null

  internal fun acceptsImagePaste(): Boolean {
    val filters = dragAndDropFilter ?: return false
    return filters.any { filter ->
      val mime = filter.trim().lowercase()
      mime == "image/*" || mime.startsWith("image/")
    }
  }

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
    val connection = super.onCreateInputConnection(outAttrs) ?: return null
    val accepts = acceptsImagePaste()
    advertisedImagePaste = accepts
    if (!accepts) return connection

    // EditorInfoCompat writes EditorInfo.contentMimeTypes on API 25+ and the
    // compat extras bundle on API 24, so Gboard on Android 7.0 sees it too.
    val mimeTypes = EditorInfoCompat.getContentMimeTypes(outAttrs).toMutableList()
    val alreadyAdvertised = mimeTypes.any { type ->
      val mime = type.trim().lowercase()
      mime == "image/*" || mime.startsWith("image/")
    }
    if (!alreadyAdvertised) mimeTypes.add("image/*")
    EditorInfoCompat.setContentMimeTypes(outAttrs, mimeTypes.toTypedArray())

    // InputContentInfo / InputConnection.commitContent are API 25 (N_MR1).
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
      ImagePasteInputConnection(connection, this)
    } else {
      connection
    }
  }

  /** Called after prop updates; restarts the IME if opt-in flipped while focused. */
  internal fun syncImagePasteCapability() {
    val accepts = acceptsImagePaste()
    val advertised = advertisedImagePaste ?: return
    if (accepts == advertised || !isFocused) return
    advertisedImagePaste = null
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.restartInput(this)
  }

  override fun onTextContextMenuItem(id: Int): Boolean {
    if (acceptsImagePaste() && (id == android.R.id.paste || id == android.R.id.pasteAsPlainText)) {
      val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
      val clip = try {
        manager?.primaryClip
      } catch (_: SecurityException) {
        null
      } catch (_: Exception) {
        null
      }
      if (clip != null && clip.itemCount > 0) {
        val inspection = ClipboardImageStore.inspectClipForPaste(context, clip)
        if (ClipboardImageStore.inspectionHasImage(context, inspection)) {
          val source = ClipboardImageStore.inspectionSourceKey(inspection)
          val appContext = context.applicationContext
          val strongImage = inspection.clipHasImage
          ImagePasteBridge.submitCopy(source) {
            ClipboardImageStore.copyImageFromInspection(appContext, inspection)
                ?: if (strongImage) ClipboardImageStore.CopyResult.Error else ClipboardImageStore.CopyResult.NotImage
          }
          return true
        }
      }
    }
    return super.onTextContextMenuItem(id)
  }

  override fun onDragEvent(event: DragEvent): Boolean {
    // The drag/drop MIME list is used only as the opt-in capability flag.
    if (acceptsImagePaste()) return false
    return super.onDragEvent(event)
  }
}
