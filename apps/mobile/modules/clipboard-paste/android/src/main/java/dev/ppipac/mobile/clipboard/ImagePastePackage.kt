package dev.ppipac.mobile.clipboard

import com.facebook.react.ReactPackage
import com.facebook.react.ViewManagerOnDemandReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.views.textinput.ReactTextInputManager

/**
 * Supplies the image-paste-aware AndroidTextInput manager.
 *
 * Registered at index 0 of PackageList in MainApplication (via the
 * with-image-paste config plugin) and implements
 * ViewManagerOnDemandReactPackage so RN's lazy view manager resolver asks this
 * package before MainReactPackage's on-demand AndroidTextInput entry.
 */
class ImagePastePackage : ReactPackage, ViewManagerOnDemandReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
      emptyList()

  override fun createViewManagers(
    reactContext: ReactApplicationContext,
  ): List<ViewManager<*, *>> = listOf(ImagePasteReactTextInputManager())

  override fun getViewManagerNames(
    reactContext: ReactApplicationContext,
  ): Collection<String> = listOf(ReactTextInputManager.REACT_CLASS)

  override fun createViewManager(
    reactContext: ReactApplicationContext,
    viewManagerName: String,
  ): ViewManager<*, *>? =
      if (viewManagerName == ReactTextInputManager.REACT_CLASS) {
        ImagePasteReactTextInputManager()
      } else {
        null
      }
}
