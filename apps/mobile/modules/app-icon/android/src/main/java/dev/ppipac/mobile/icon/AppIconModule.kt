package dev.ppipac.mobile.icon

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Switches the launcher icon by enabling one `activity-alias` and disabling
 * the others (declared by plugins/with-app-icons.js).
 *
 * `DONT_KILL_APP` keeps the running process alive. Some launchers repaint the
 * icon immediately, others after a moment or a restart; the app cannot force
 * that, so the JS only reports whether the component states were written.
 */
class AppIconModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AppIcon")

    Function("getIcon") {
      appContext.reactContext?.let { context -> enabledIcon(context) } ?: "default"
    }

    Function("setIcon") { choice: String ->
      appContext.reactContext?.let { context -> applyIcon(context, choice) } ?: false
    }
  }

  private fun aliasName(context: Context, choice: String): String? = when (choice) {
    "default" -> "${context.packageName}.MainActivityDefault"
    "brass" -> "${context.packageName}.MainActivityBrass"
    "mono" -> "${context.packageName}.MainActivityMono"
    else -> null
  }

  /** The alias Android currently has enabled; default when none is explicit. */
  private fun enabledIcon(context: Context): String {
    val packageManager = context.packageManager
    for (choice in listOf("brass", "mono", "default")) {
      val name = aliasName(context, choice) ?: continue
      val state = packageManager.getComponentEnabledSetting(
        ComponentName(context.packageName, name)
      )
      if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return choice
    }
    return "default"
  }

  private fun applyIcon(context: Context, choice: String): Boolean {
    val packageManager = context.packageManager
    val target = aliasName(context, choice) ?: return false
    val targetComponent = ComponentName(context.packageName, target)
    return try {
      // Enable the target first: if anything below fails, the launcher still
      // has one icon. Disabling first could leave no launcher icon at all.
      packageManager.setComponentEnabledSetting(
        targetComponent,
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
        PackageManager.DONT_KILL_APP
      )
      for (option in listOf("default", "brass", "mono")) {
        val name = aliasName(context, option) ?: continue
        if (name == target) continue
        packageManager.setComponentEnabledSetting(
          ComponentName(context.packageName, name),
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          PackageManager.DONT_KILL_APP
        )
      }
      true
    } catch (_: Exception) {
      // The target is already enabled, so the worst case is two icons until
      // the next switch; never zero. Report the failure to the JS caller.
      false
    }
  }
}
