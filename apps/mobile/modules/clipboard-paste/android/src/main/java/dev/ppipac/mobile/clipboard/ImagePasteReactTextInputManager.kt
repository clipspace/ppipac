package dev.ppipac.mobile.clipboard

import android.text.InputType
import android.view.ViewGroup
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.textinput.ReactEditText
import com.facebook.react.views.textinput.ReactTextInputManager

/**
 * Drop-in replacement for ReactTextInputManager registered under the same
 * `AndroidTextInput` name. It only changes the concrete EditText class so the
 * image-paste overrides live in [ImagePasteEditText]; every prop, command,
 * event and shadow node stays inherited from ReactTextInputManager.
 */
class ImagePasteReactTextInputManager : ReactTextInputManager() {
  override fun createViewInstance(context: ThemedReactContext): ReactEditText {
    val editText = ImagePasteEditText(context)
    val inputType = editText.inputType
    editText.inputType = inputType and InputType.TYPE_TEXT_FLAG_MULTI_LINE.inv()
    editText.returnKeyType = "done"
    editText.layoutParams =
        ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        )
    return editText
  }

  override fun onAfterUpdateTransaction(view: ReactEditText) {
    super.onAfterUpdateTransaction(view)
    (view as? ImagePasteEditText)?.syncImagePasteCapability()
  }
}
