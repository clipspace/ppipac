package dev.ppipac.mobile.clipboard

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Main-thread dispatcher between the Android TextInput paste hooks and the
 * Expo `ClipboardPaste` module's `onImagePaste` event.
 *
 * Image copies run off the main thread (a 16 MiB provider read must not jank
 * the composer), then emit a small result bundle on the main thread. The same
 * source URI arriving twice within [DEDUPE_WINDOW_MS] (for example a Gboard
 * commitContent followed by the system Paste menu callback) is dropped once so
 * one tap never attaches two copies.
 */
internal object ImagePasteBridge {
  private val executor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "ppipac-image-paste").apply { isDaemon = true }
  }
  private val mainHandler = Handler(Looper.getMainLooper())
  private val listeners = CopyOnWriteArrayList<(Bundle) -> Unit>()
  private val dedupeLock = Any()
  private var lastSource: String? = null
  private var lastAt = 0L

  private const val DEDUPE_WINDOW_MS = 1500L

  fun addListener(listener: (Bundle) -> Unit) {
    listeners.addIfAbsent(listener)
  }

  fun removeListener(listener: (Bundle) -> Unit) {
    listeners.remove(listener)
  }

  /** Copy an image off the main thread, then emit the native result bundle. */
  fun submitCopy(
    source: String,
    release: () -> Unit = {},
    block: () -> ClipboardImageStore.CopyResult,
  ) {
    executor.execute {
      val result = try {
        block()
      } catch (_: Exception) {
        ClipboardImageStore.CopyResult.Error
      } finally {
        runCatching { release() }
      }
      emit(source, ClipboardImageStore.resultBundle(result))
    }
  }

  /** Emit an immediate refusal (for example a denied InputContentInfo grant). */
  fun emitState(source: String, state: String) {
    emit(source, ClipboardImageStore.stateBundle(state))
  }

  private fun emit(source: String, bundle: Bundle) {
    if (!acceptSource(source)) return
    bundle.putString("source", source)
    mainHandler.post {
      for (listener in listeners) {
        runCatching { listener(bundle) }
      }
    }
  }

  private fun acceptSource(source: String): Boolean = synchronized(dedupeLock) {
    val now = System.currentTimeMillis()
    if (source == lastSource && now - lastAt in 0 until DEDUPE_WINDOW_MS) return false
    lastSource = source
    lastAt = now
    true
  }
}
