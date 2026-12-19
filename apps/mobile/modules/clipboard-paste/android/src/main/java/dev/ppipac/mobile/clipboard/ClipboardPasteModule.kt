package dev.ppipac.mobile.clipboard

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible

/**
 * Reads a photo off the Android clipboard on explicit user action and forwards
 * image pastes captured by the composer TextInput.
 *
 * `pasteImageAsync()` is the attach-sheet "Paste photo from clipboard" tile.
 * `onImagePaste` is emitted when the user pastes an image into a TextInput that
 * opted into image paste (Gboard clipboard tap through `commitContent`, or the
 * system Paste menu). Both paths share [ClipboardImageStore] and only run on an
 * explicit paste action; this module never listens for clipboard changes.
 */
class ClipboardPasteModule : Module() {
  private var bridgeListener: ((android.os.Bundle) -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("ClipboardPaste")
    Events("onImagePaste")

    OnCreate {
      val listener: (android.os.Bundle) -> Unit = { payload ->
        sendEvent("onImagePaste", payload)
      }
      bridgeListener = listener
      ImagePasteBridge.addListener(listener)
    }

    OnDestroy {
      bridgeListener?.let { ImagePasteBridge.removeListener(it) }
      bridgeListener = null
    }

    AsyncFunction("pasteImageAsync") Coroutine { ->
      val context = appContext.reactContext ?: return@Coroutine ClipboardImageStore.stateBundle("error")
      runInterruptible(Dispatchers.IO) { ClipboardImageStore.readClipboard(context) }
    }
  }
}
