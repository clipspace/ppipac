package dev.ppipac.mobile.share

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Captures every incoming share intent for [ShareIntentModule]. This lives in
 * its own `*Package.kt` file because Expo autolinking discovers lifecycle
 * packages by scanning for files whose name ends in `Package.kt`.
 */
class ShareIntentLifecycleListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    val intent = activity?.intent ?: return
    if (
      ShareIntentParser.isShareIntent(intent) ||
      (ShareIntentParser.isRewrittenShareIntent(intent) && hasExtras(intent))
    ) {
      IncomingShareStore.intent = Intent(intent)
    }
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    if (intent != null && ShareIntentParser.isShareIntent(intent)) {
      IncomingShareStore.intent = Intent(intent)
    }
    return false
  }

  private fun hasExtras(intent: Intent): Boolean {
    if (intent.clipData != null) return true
    return intent.hasExtra(Intent.EXTRA_TEXT) ||
      intent.hasExtra(Intent.EXTRA_STREAM) ||
      intent.hasExtra(Intent.EXTRA_SUBJECT)
  }
}

class ShareIntentPackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context?
  ): List<ReactActivityLifecycleListener> {
    return listOf(ShareIntentLifecycleListener())
  }
}
