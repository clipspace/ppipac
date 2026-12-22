package dev.ppipac.mobile.notifications

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

private const val TAG = "ppipac-push"
private const val CHANNEL_ID = "messages-v3"
private const val GROUP_KEY = "ppipac.messages"
private const val CHILD_ID = 0
private const val PREFS = "ppipac.notifications"
private const val THREAD_PREFIX = "thread."
private const val BANNER_GEN_PREFIX = "reply.banner."
private const val PENDING_GEN_PREFIX = "reply.pending."
private const val SLOT_GEN_PREFIX = "reply.slot."
private const val PLACEHOLDER_SLOT_PREFIX = "reply.placeholder."
private const val STALE_REPLIES_KEY = "reply.stale"
private const val CONFIRM_TIMEOUT_MS = 1000L
private const val PLACEHOLDER_TIMEOUT_MS = 1200L

/**
 * Inline-reply slot bookkeeping shared by the native receiver/service and JS.
 *
 * SystemUI's direct-reply spinner only clears when the app posts an update to
 * the same `(tag = chatId, id = 0)` slot. The receiver posts a neutral
 * self-expiring placeholder; JS calls [finishReply] once the network send
 * resolves, so "Message sent" is only shown after a real success. Generations
 * make sure neither a delayed cleanup nor a late confirmation can overwrite a
 * newer message banner for the same chat.
 */
object ReplyConfirmation {
  private val LOCK = Any()

  /** A new incoming banner takes over the chat's slot and invalidates replies. */
  fun noteBannerPosted(context: Context, chatId: String) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val banner = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L) + 1L
      val slot = prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L) + 1L
      prefs.edit()
        .putLong(BANNER_GEN_PREFIX + chatId, banner)
        .putLong(SLOT_GEN_PREFIX + chatId, slot)
        .apply()
    }
  }

  /**
   * Remember the banner generation this reply answers, then replace the
   * replied banner with a neutral placeholder so SystemUI ends the spinner.
   */
  fun beginReply(
    context: Context,
    chatId: String,
    title: String,
    grouped: Boolean,
  ) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val banner = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L)
      prefs.edit().putLong(PENDING_GEN_PREFIX + chatId, banner).apply()
      postLocked(
        context = context,
        prefs = prefs,
        chatId = chatId,
        title = title.trim().ifEmpty { "ppipac" },
        text = "Sending…",
        grouped = grouped,
        timeoutMs = PLACEHOLDER_TIMEOUT_MS,
        placeholderSlot = true,
      )
    }
  }

  /**
   * Resolve the reply once JS knows the outcome.
   *
   * Returns true only when a "sent" confirmation was posted. When a newer
   * banner arrived in the meantime, both success and failure leave that banner
   * untouched; failure also removes only the placeholder this reply posted.
   */
  fun finishReply(
    context: Context,
    chatId: String,
    sent: Boolean,
    title: String?,
    text: String?,
  ): Boolean {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val pendingKey = PENDING_GEN_PREFIX + chatId
      if (!prefs.contains(pendingKey)) return false
      val pendingBanner = prefs.getLong(pendingKey, -1L)
      val currentBanner = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L)
      val placeholderSlot = prefs.getLong(PLACEHOLDER_SLOT_PREFIX + chatId, 0L)
      if (pendingBanner != currentBanner) {
        // A new message banner owns the slot now; never overwrite or cancel it.
        prefs.edit()
          .remove(pendingKey)
          .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
          .apply()
        return false
      }
      if (!sent) {
        val currentSlot = prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L)
        prefs.edit()
          .remove(pendingKey)
          .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
          .apply()
        if (placeholderSlot != 0L && placeholderSlot == currentSlot) {
          try {
            NotificationManagerCompat.from(context).cancel(chatId, CHILD_ID)
          } catch (error: SecurityException) {
            Log.w(TAG, "could not clear the reply placeholder", error)
          }
        }
        return false
      }
      prefs.edit()
        .remove(pendingKey)
        .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
        .apply()
      val label = text?.trim().orEmpty().ifEmpty { "Message sent" }
      postLocked(
        context = context,
        prefs = prefs,
        chatId = chatId,
        title = title?.trim().orEmpty().ifEmpty { "ppipac" },
        text = label,
        grouped = hasConversations(prefs),
        timeoutMs = CONFIRM_TIMEOUT_MS,
        placeholderSlot = false,
      )
      return true
    }
  }

  /** Persist a reply whose notification payload was lost, for JS to pick up. */
  fun saveStaleReply(context: Context, chatId: String, text: String) {
    if (chatId.isEmpty() || text.isBlank()) return
    synchronized(LOCK) {
      val prefs = prefs(context)
      val replies = readStaleReplies(prefs)
      val existing = replies.optString(chatId, "")
      replies.put(chatId, if (existing.isBlank()) text else existing + "\n" + text)
      prefs.edit().putString(STALE_REPLIES_KEY, replies.toString()).apply()
    }
  }

  /** Return and clear stale reply drafts atomically. */
  fun takeStaleReplies(context: Context): List<Map<String, String>> {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val replies = readStaleReplies(prefs)
      if (replies.length() == 0) return emptyList()
      val out = ArrayList<Map<String, String>>(replies.length())
      val keys = replies.keys()
      while (keys.hasNext()) {
        val chatId = keys.next()
        val text = replies.optString(chatId, "")
        if (chatId.isNotEmpty() && text.isNotBlank()) {
          out.add(mapOf("chatId" to chatId, "text" to text))
        }
      }
      prefs.edit().remove(STALE_REPLIES_KEY).apply()
      return out
    }
  }

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun hasConversations(prefs: SharedPreferences): Boolean =
    prefs.all.keys.any { it.startsWith(THREAD_PREFIX) }

  private fun readStaleReplies(prefs: SharedPreferences): JSONObject =
    try {
      JSONObject(prefs.getString(STALE_REPLIES_KEY, null) ?: "{}")
    } catch (error: Exception) {
      JSONObject()
    }

  /**
   * Post one silent, self-expiring update to `(tag = chatId, id = 0)` and keep
   * its slot generation. The delayed cancel only runs while this exact post is
   * still the latest thing written to the chat's slot.
   */
  private fun postLocked(
    context: Context,
    prefs: SharedPreferences,
    chatId: String,
    title: String,
    text: String,
    grouped: Boolean,
    timeoutMs: Long,
    placeholderSlot: Boolean,
  ) {
    val slot = prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L) + 1L
    val editor = prefs.edit().putLong(SLOT_GEN_PREFIX + chatId, slot)
    if (placeholderSlot) {
      editor.putLong(PLACEHOLDER_SLOT_PREFIX + chatId, slot)
    }
    editor.apply()

    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(text)
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setTimeoutAfter(timeoutMs)
    if (grouped) {
      builder
        .setGroup(GROUP_KEY)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
    }
    try {
      NotificationManagerCompat.from(context).notify(chatId, CHILD_ID, builder.build())
    } catch (error: SecurityException) {
      Log.w(TAG, "could not post the reply update", error)
      return
    }
    val appContext = context.applicationContext
    Handler(Looper.getMainLooper()).postDelayed({
      synchronized(LOCK) {
        val currentSlot = prefs(appContext).getLong(SLOT_GEN_PREFIX + chatId, 0L)
        if (currentSlot != slot) return@postDelayed
        try {
          NotificationManagerCompat.from(appContext).cancel(chatId, CHILD_ID)
        } catch (error: SecurityException) {
          Log.w(TAG, "could not clear the reply update", error)
        }
      }
    }, timeoutMs + 400L)
  }
}
