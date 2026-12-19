package dev.ppipac.mobile.updates

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Launches Android's package installer for the APK ppipac just verified, and
 * checks/opens the per-app "Install unknown apps" permission.
 *
 * The APK lives in the app cache. Android's installer cannot read a `file://`
 * URI from another process, so it is handed over as a `content://` URI from
 * the FileProvider declared by `plugins/with-update-installer.js` under the
 * authority `<packageName>.updates`. The JS fallback uses expo-file-system's
 * provider on older APKs that predate this module (the JS can arrive by OTA).
 */
class UpdateInstallerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("UpdateInstaller")

    /** False only when Android 8+ has the per-app unknown-sources switch off. */
    Function("canInstallPackages") {
      canInstall(context)
    }

    /** Open Settings → Install unknown apps → ppipac. False if no settings screen. */
    Function("openInstallPermissionSettings") {
      openPermissionSettings(context)
    }

    /** Open the system package installer for a cached APK (`file://` or path). */
    Function("openInstaller") { apkUri: String ->
      val file = fileFor(context, apkUri)
      if (!file.exists() || !file.isFile) {
        throw IllegalArgumentException("The downloaded update is missing.")
      }
      val uri = FileProvider.getUriForFile(context, authority(context), file)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(intent)
      } catch (error: Throwable) {
        throw IllegalStateException(
          error.message?.takeIf { it.isNotBlank() }
            ?: "Android could not open the package installer."
        )
      }
    }
  }

  private fun authority(context: Context): String = "${context.packageName}.updates"

  private fun canInstall(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    return try {
      context.packageManager.canRequestPackageInstalls()
    } catch (_: Throwable) {
      false
    }
  }

  private fun openPermissionSettings(context: Context): Boolean {
    val packageUri = Uri.parse("package:${context.packageName}")
    val primary = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      context.startActivity(primary)
      true
    } catch (_: Throwable) {
      try {
        context.startActivity(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        )
        true
      } catch (_: Throwable) {
        false
      }
    }
  }

  private fun fileFor(context: Context, apkUri: String): File {
    val parsed = Uri.parse(apkUri)
    val path = when {
      parsed.scheme == null -> apkUri
      parsed.scheme == "file" -> parsed.path
      else -> null
    }
    if (!path.isNullOrBlank()) return File(path)
    // A content:// URI can only come from our own cache; let FileSystem keep
    // owning that case by rejecting it clearly instead of guessing a file path.
    throw IllegalArgumentException("Expected a local APK path, got $apkUri")
  }
}
