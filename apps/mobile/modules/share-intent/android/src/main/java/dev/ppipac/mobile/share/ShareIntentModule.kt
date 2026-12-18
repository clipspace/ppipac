package dev.ppipac.mobile.share

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Parcelable
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Keeps the original share intent for the lifetime of one share.
 *
 * expo-sharing rewrites the activity intent to `ppipac://expo-sharing` on a
 * cold launch and keeps its own internal copy. We capture our own copy in the
 * lifecycle listener so `ShareIntentModule` can return both files and text,
 * including extras that expo-sharing's parser ignores.
 */
internal object IncomingShareStore {
  @Volatile
  var intent: Intent? = null
}

internal object ShareIntentParser {
  private val shareActions = setOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)

  fun isShareIntent(intent: Intent): Boolean =
    intent.action in shareActions

  /**
   * expo-sharing's onCreate listener changes the activity intent's action to
   * ACTION_VIEW with a synthetic `scheme://expo-sharing` data URI, but leaves
   * the extras and ClipData in place.
   */
  fun isRewrittenShareIntent(intent: Intent): Boolean {
    if (intent.action != Intent.ACTION_VIEW) return false
    val data = intent.data?.toString() ?: return false
    return data.endsWith("://expo-sharing")
  }

  fun parse(context: Context, intent: Intent): Map<String, Any?> {
    val files = mutableListOf<Map<String, Any?>>()
    val seenUris = mutableSetOf<String>()
    val texts = mutableListOf<String>()

    fun addText(raw: CharSequence?) {
      val value = raw?.toString()?.trim().orEmpty()
      if (value.isEmpty()) return
      if (texts.none { it == value }) texts.add(value)
    }

    fun addFile(uri: Uri?, defaultMime: String?) {
      if (uri == null) return
      val value = uri.toString()
      if (value.isEmpty() || !seenUris.add(value)) return
      val resolved = runCatching { context.contentResolver.getType(uri) }.getOrNull()
      val fallback = defaultMime?.trim()?.takeIf {
        it.isNotEmpty() && it != "text/plain" && it != "*/*"
      }
      val mime = resolved?.trim()?.takeIf { it.isNotEmpty() } ?: fallback ?: "application/octet-stream"
      val shareType = when {
        mime.startsWith("image/") -> "image"
        mime.startsWith("video/") -> "video"
        mime.startsWith("audio/") -> "audio"
        else -> "file"
      }
      files.add(
        mapOf(
          "value" to value,
          "shareType" to shareType,
          "mimeType" to mime,
        )
      )
    }

    val type = intent.type

    // EXTRA_TEXT is the message body for both text shares and media captions.
    addText(intent.getCharSequenceExtra(Intent.EXTRA_TEXT))

    // ClipData can carry text items and content URIs (e.g. copied images).
    val clip = intent.clipData
    if (clip != null) {
      for (index in 0 until clip.itemCount) {
        val item = clip.getItemAt(index)
        addText(item.text)
        addFile(item.uri, type)
      }
    }

    // Some apps put the actual body in EXTRA_SUBJECT and leave EXTRA_TEXT empty.
    if (texts.isEmpty()) {
      addText(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT))
    }

    when (intent.action) {
      Intent.ACTION_SEND -> {
        val single = intent.getParcelableExtraCompat<Uri>(Intent.EXTRA_STREAM)
        if (single != null) {
          addFile(single, type)
        } else {
          intent.getParcelableArrayListExtraCompat<Uri>(Intent.EXTRA_STREAM)
            ?.firstOrNull()
            ?.let { addFile(it, type) }
        }
      }
      Intent.ACTION_SEND_MULTIPLE -> {
        intent.getParcelableArrayListExtraCompat<Uri>(Intent.EXTRA_STREAM)
          ?.forEach { addFile(it, type) }
      }
    }

    return mapOf(
      "files" to files,
      "text" to (texts.joinToString("\n").takeIf { it.isNotEmpty() }),
    )
  }

  private inline fun <reified T : Parcelable> Intent.getParcelableExtraCompat(name: String): T? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      getParcelableExtra(name, T::class.java)
    } else {
      @Suppress("DEPRECATION")
      getParcelableExtra<T>(name)
    }
  }

  private inline fun <reified T : Parcelable> Intent.getParcelableArrayListExtraCompat(name: String): ArrayList<T>? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      getParcelableArrayListExtra(name, T::class.java)
    } else {
      @Suppress("DEPRECATION")
      getParcelableArrayListExtra<T>(name)
    }
  }
}

class ShareIntentModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ShareIntent")

    Function("getSharedPayload") {
      val intent = IncomingShareStore.intent
      if (intent == null) {
        return@Function mapOf(
          "files" to emptyList<Map<String, Any?>>(),
          "text" to null,
        )
      }
      val context = appContext.reactContext ?: appContext.currentActivity ?: return@Function mapOf(
        "files" to emptyList<Map<String, Any?>>(),
        "text" to null,
      )
      return@Function ShareIntentParser.parse(context, intent)
    }

    Function("clearSharedPayload") {
      IncomingShareStore.intent = null
    }
  }
}
