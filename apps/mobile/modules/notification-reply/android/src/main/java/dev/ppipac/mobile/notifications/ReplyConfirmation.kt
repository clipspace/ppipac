package dev.ppipac.mobile.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

private const val TAG = "ppipac-push"
private const val CHANNEL_ID = "messages-v3"
private const val GROUP_KEY = "ppipac.messages"
private const val CHILD_ID = 0
private const val PREFS = "ppipac.notifications"
private const val THREAD_PREFIX = "thread."
private const val BANNER_GEN_PREFIX = "reply.banner."
private const val BANNER_SEQ_PREFIX = "reply.bannerseq."
private const val PENDING_PREFIX = "reply.pending."
private const val SLOT_GEN_PREFIX = "reply.slot."
private const val PLACEHOLDER_SLOT_PREFIX = "reply.placeholder."
private const val PLACEHOLDER_OWNER_PREFIX = "reply.placeholder.owner."
private const val STALE_REPLIES_KEY = "reply.stale"
private const val LINE_TTL_MS = 2 * 60 * 60 * 1000L
private const val CONFIRM_TIMEOUT_MS = 1000L
private const val PLACEHOLDER_TIMEOUT_MS = 1200L
private const val MAX_STALE_REPLIES = 50

/**
 * Inline-reply slot bookkeeping shared by the native receiver/service and JS.
 *
 * SystemUI's direct-reply spinner only clears when the app posts an update to
 * the same `(tag = chatId, id = 0)` slot. The receiver posts a neutral
 * self-expiring placeholder; JS calls [finishReply] once the network send
 * resolves, so "Message sent" is only shown after a real success.
 *
 * Every message banner gets a unique banner token (embedded in its action
 * PendingIntents) and every reply PendingIntent gets a unique reply token
 * (also carried in the notification data to JS). Pending state and every
 * placeholder/confirmation write are keyed by `(chatId, replyToken)` and
 * checked against the current banner token, so a delayed finish from an older
 * banner or an older reply can never consume, overwrite or cancel a newer
 * banner/reply.
 */
object ReplyConfirmation {
  private val LOCK = Any()

  private data class PendingReply(val banner: Long, val slot: Long)

  private data class StaleReply(val id: String, val chatId: String, val text: String)

  /** Allocate a fresh banner generation before building a banner's actions. */
  fun allocateBannerToken(context: Context, chatId: String): Long =
    synchronized(LOCK) { nextTokenLocked(prefs(context), chatId) }

  /**
   * Post a message banner and publish its generation atomically: a reply
   * starting concurrently either sees the old banner or the new one, never a
   * banner without its generation (or a generation without its banner). The
   * generation is only bumped after `notify` succeeds.
   */
  fun postBanner(context: Context, chatId: String, token: Long, post: () -> Unit): Long {
    synchronized(LOCK) {
      post()
      val prefs = prefs(context)
      val slot = prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L) + 1L
      val editor = prefs.edit()
        .putLong(BANNER_GEN_PREFIX + chatId, token)
        .putLong(SLOT_GEN_PREFIX + chatId, slot)
        .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
        .remove(PLACEHOLDER_OWNER_PREFIX + chatId)
      editor.apply()
      return slot
    }
  }

  /**
   * Silently re-post an existing banner (e.g. after its avatar finished
   * downloading) only while [token] still owns the conversation and the slot
   * generation is still the one that banner posted. A reply placeholder or a
   * confirmation has a newer slot, so an avatar update can never overwrite it.
   */
  fun updateBannerIfCurrent(
    context: Context,
    chatId: String,
    token: Long,
    expectedSlot: Long,
    update: () -> Unit,
  ): Boolean {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val current = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L)
      if (token > 0L && token != current) return false
      if (expectedSlot > 0L && prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L) != expectedSlot) {
        return false
      }
      if (prefs.contains(PLACEHOLDER_SLOT_PREFIX + chatId)) return false
      update()
      return true
    }
  }

  /** Invalidate in-flight replies without posting a banner (muted chat). */
  fun invalidateBanner(context: Context, chatId: String) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val token = nextTokenLocked(prefs, chatId)
      prefs.edit()
        .putLong(BANNER_GEN_PREFIX + chatId, token)
        .putLong(SLOT_GEN_PREFIX + chatId, prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L) + 1L)
        .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
        .remove(PLACEHOLDER_OWNER_PREFIX + chatId)
        .apply()
    }
  }

  /**
   * Cancel the chat slot only while [token] still names the current banner. A
   * cached PendingIntent from an older banner must not dismiss a newer one.
   * `token <= 0` is a legacy pending intent without a token: keep old behavior.
   */
  fun cancelBannerIfCurrent(
    context: Context,
    chatId: String,
    token: Long,
    cancel: () -> Unit,
  ) {
    synchronized(LOCK) {
      val current = prefs(context).getLong(BANNER_GEN_PREFIX + chatId, 0L)
      if (token <= 0L || token == current) cancel()
    }
  }

  /**
   * Remember the reply token and the banner generation this reply answers,
   * then replace the replied banner with a neutral placeholder so SystemUI
   * ends the spinner. A newer banner owns the slot -> no-op.
   */
  fun beginReply(
    context: Context,
    chatId: String,
    replyToken: String,
    bannerToken: Long,
    title: String,
    grouped: Boolean,
  ): Boolean {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val currentBanner = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L)
      if (bannerToken > 0L && bannerToken != currentBanner) return false
      val effectiveBanner = if (bannerToken > 0L) bannerToken else currentBanner
      val token = replyToken.trim()
      if (token.isEmpty()) {
        // A cached PendingIntent from an older APK has no reply token: still
        // end the spinner with a self-expiring placeholder, but register no
        // pending state so finishReply always no-ops for it.
        postLocked(
          context = context,
          prefs = prefs,
          chatId = chatId,
          title = title.trim().ifEmpty { "ppipac" },
          text = "Sending…",
          grouped = grouped,
          timeoutMs = PLACEHOLDER_TIMEOUT_MS,
          placeholderOwner = null,
        )
        return true
      }
      val slot = postLocked(
        context = context,
        prefs = prefs,
        chatId = chatId,
        title = title.trim().ifEmpty { "ppipac" },
        text = "Sending…",
        grouped = grouped,
        timeoutMs = PLACEHOLDER_TIMEOUT_MS,
        placeholderOwner = token,
      )
      val pending = JSONObject()
        .put("banner", effectiveBanner)
        .put("slot", slot)
      prefs.edit()
        .putString(pendingKey(chatId, token), pending.toString())
        .apply()
      return true
    }
  }

  /**
   * Resolve the reply once JS knows the outcome.
   *
   * Keyed by `(chatId, replyToken)`: a missing or wrong token is a no-op, so a
   * delayed finish from an earlier reply can never consume a later reply's
   * state. Returns true only when a "sent" confirmation was posted. When a
   * newer banner arrived in the meantime, both success and failure leave that
   * banner untouched; failure also removes only this reply's placeholder.
   */
  fun finishReply(
    context: Context,
    chatId: String,
    replyToken: String,
    sent: Boolean,
    title: String?,
    text: String?,
  ): Boolean {
    synchronized(LOCK) {
      val token = replyToken.trim()
      if (token.isEmpty()) return false
      val prefs = prefs(context)
      val pendingKey = pendingKey(chatId, token)
      val raw = prefs.getString(pendingKey, null) ?: return false
      prefs.edit().remove(pendingKey).apply()
      val pending = parsePending(raw) ?: return false
      val currentBanner = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L)
      if (pending.banner != currentBanner) {
        // A new message banner owns the slot now; never overwrite or cancel it.
        return false
      }
      val markerSlot = prefs.getLong(PLACEHOLDER_SLOT_PREFIX + chatId, 0L)
      val markerOwner = prefs.getString(PLACEHOLDER_OWNER_PREFIX + chatId, null)
      val ownsPlaceholder =
        markerSlot != 0L && markerSlot == pending.slot && markerOwner == token
      if (!sent) {
        if (ownsPlaceholder) {
          clearPlaceholderLocked(prefs, chatId, markerSlot, token)
          try {
            NotificationManagerCompat.from(context).cancel(chatId, CHILD_ID)
          } catch (error: SecurityException) {
            Log.w(TAG, "could not clear the reply placeholder", error)
          }
        }
        return false
      }
      if (markerSlot != 0L && markerOwner != null && markerOwner != token) {
        // Another reply's placeholder is newer and still owns the slot.
        return false
      }
      prefs.edit()
        .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
        .remove(PLACEHOLDER_OWNER_PREFIX + chatId)
        .apply()
      val label = text?.trim().orEmpty().ifEmpty { "Message sent" }
      postLocked(
        context = context,
        prefs = prefs,
        chatId = chatId,
        title = title?.trim().orEmpty().ifEmpty { "ppipac" },
        text = label,
        grouped = hasLiveConversations(prefs, System.currentTimeMillis()),
        timeoutMs = CONFIRM_TIMEOUT_MS,
        placeholderOwner = null,
      )
      return true
    }
  }

  /**
   * Clear the SystemUI spinner for a cached PendingIntent whose notification
   * payload is gone. Only touches the slot while no newer banner generation
   * owns it; the placeholder is neutral and self-expiring, never "sent".
   */
  fun postStalePlaceholder(
    context: Context,
    chatId: String,
    title: String,
    grouped: Boolean,
    bannerToken: Long,
  ) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val currentBanner = prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L)
      if (bannerToken > 0L && bannerToken != currentBanner) return
      postLocked(
        context = context,
        prefs = prefs,
        chatId = chatId,
        title = title.trim().ifEmpty { "ppipac" },
        text = "Sending…",
        grouped = grouped,
        timeoutMs = PLACEHOLDER_TIMEOUT_MS,
        placeholderOwner = null,
      )
    }
  }

  /** Persist a reply whose notification payload was lost, for JS to pick up. */
  fun saveStaleReply(context: Context, chatId: String, text: String) {
    if (chatId.isEmpty() || text.isBlank()) return
    synchronized(LOCK) {
      val prefs = prefs(context)
      val entries = readStaleEntries(prefs).toMutableList()
      entries.add(StaleReply(UUID.randomUUID().toString(), chatId, text))
      while (entries.size > MAX_STALE_REPLIES) entries.removeAt(0)
      writeStaleEntries(prefs, entries)
    }
  }

  /**
   * Read stale replies without consuming them. JS persists the drafts and
   * then calls [ackStaleReplies], so a crash between save and clear cannot
   * lose the text. Returned as a JSON array string so no Kotlin collection
   * conversion is needed across the Expo bridge.
   */
  fun peekStaleReplies(context: Context): String {
    synchronized(LOCK) {
      val out = JSONArray()
      for (entry in readStaleEntries(prefs(context))) {
        if (entry.chatId.isEmpty() || entry.text.isBlank()) continue
        out.put(
          JSONObject()
            .put("id", entry.id)
            .put("chatId", entry.chatId)
            .put("text", entry.text),
        )
      }
      return out.toString()
    }
  }

  /** Drop stale replies whose ids JS reports as persisted. */
  fun ackStaleReplies(context: Context, idsJson: String): Boolean {
    val ids = try {
      val array = JSONArray(idsJson)
      val set = HashSet<String>()
      for (index in 0 until array.length()) {
        val id = array.optString(index, "")
        if (id.isNotEmpty()) set.add(id)
      }
      set
    } catch (error: Exception) {
      return false
    }
    if (ids.isEmpty()) return true
    synchronized(LOCK) {
      val prefs = prefs(context)
      val entries = readStaleEntries(prefs).toMutableList()
      val removed = entries.removeAll { it.id in ids }
      if (removed) writeStaleEntries(prefs, entries)
      return removed
    }
  }

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun pendingKey(chatId: String, token: String): String =
    PENDING_PREFIX + chatId + "/" + token

  private fun parsePending(raw: String): PendingReply? = try {
    val obj = JSONObject(raw)
    if (!obj.has("banner")) null else PendingReply(obj.optLong("banner"), obj.optLong("slot", 0L))
  } catch (error: Exception) {
    null
  }

  private fun nextTokenLocked(prefs: SharedPreferences, chatId: String): Long {
    val next = maxOf(
      prefs.getLong(BANNER_SEQ_PREFIX + chatId, 0L),
      prefs.getLong(BANNER_GEN_PREFIX + chatId, 0L),
    ) + 1L
    prefs.edit().putLong(BANNER_SEQ_PREFIX + chatId, next).apply()
    return next
  }

  private fun clearPlaceholderLocked(
    prefs: SharedPreferences,
    chatId: String,
    slot: Long,
    owner: String,
  ) {
    val markerSlot = prefs.getLong(PLACEHOLDER_SLOT_PREFIX + chatId, 0L)
    val markerOwner = prefs.getString(PLACEHOLDER_OWNER_PREFIX + chatId, null)
    if (markerSlot != slot || markerOwner != owner) return
    prefs.edit()
      .putLong(SLOT_GEN_PREFIX + chatId, maxOf(prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L), slot) + 1L)
      .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
      .remove(PLACEHOLDER_OWNER_PREFIX + chatId)
      .apply()
  }

  /** Match the live-thread rules used by the service's summary (`readThreads`). */
  private fun hasLiveConversations(prefs: SharedPreferences, now: Long): Boolean {
    for ((key, value) in prefs.all) {
      if (!key.startsWith(THREAD_PREFIX)) continue
      try {
        val obj = JSONObject(value as? String ?: continue)
        val array = obj.optJSONArray("lines") ?: continue
        val isGroup = obj.optBoolean("is_group", false)
        for (index in 0 until array.length()) {
          val line = array.optJSONObject(index) ?: continue
          val at = line.optLong("at")
          if (now - at > LINE_TTL_MS) continue
          val senderId = line.optString("sender_id")
          val avatar = line.optString("avatar")
          // Same rule as readThreads: legacy un-attributed 1:1 rows are dropped.
          if (!isGroup && senderId.isEmpty() && avatar.isEmpty()) continue
          return true
        }
      } catch (error: Exception) {
        // Ignore a broken thread entry, like readThreads does.
      }
    }
    return false
  }

  private fun readStaleEntries(prefs: SharedPreferences): List<StaleReply> {
    val raw = prefs.getString(STALE_REPLIES_KEY, null)?.trim().orEmpty()
    if (raw.isEmpty()) return emptyList()
    return try {
      val out = ArrayList<StaleReply>()
      if (raw.startsWith("[")) {
        val array = JSONArray(raw)
        for (index in 0 until array.length()) {
          val obj = array.optJSONObject(index) ?: continue
          val chatId = obj.optString("chatId")
          val text = obj.optString("text")
          if (chatId.isEmpty() || text.isBlank()) continue
          val id = obj.optString("id").ifEmpty { "legacy:$chatId:${text.hashCode()}" }
          out.add(StaleReply(id, chatId, text))
        }
      } else {
        // Older store: JSON map chatId -> concatenated text.
        val obj = JSONObject(raw)
        val keys = obj.keys()
        while (keys.hasNext()) {
          val chatId = keys.next()
          val text = obj.optString(chatId, "")
          if (chatId.isEmpty() || text.isBlank()) continue
          out.add(StaleReply("legacy:$chatId:${text.hashCode()}", chatId, text))
        }
      }
      out
    } catch (error: Exception) {
      emptyList()
    }
  }

  private fun writeStaleEntries(prefs: SharedPreferences, entries: List<StaleReply>) {
    val editor = prefs.edit()
    if (entries.isEmpty()) {
      editor.remove(STALE_REPLIES_KEY).apply()
      return
    }
    val array = JSONArray()
    for (entry in entries) {
      array.put(
        JSONObject()
          .put("id", entry.id)
          .put("chatId", entry.chatId)
          .put("text", entry.text),
      )
    }
    editor.putString(STALE_REPLIES_KEY, array.toString()).apply()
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
    placeholderOwner: String?,
  ): Long {
    val channelId = ensureChannel(context)
    val slot = prefs.getLong(SLOT_GEN_PREFIX + chatId, 0L) + 1L
    val editor = prefs.edit().putLong(SLOT_GEN_PREFIX + chatId, slot)
    if (placeholderOwner != null) {
      editor.putLong(PLACEHOLDER_SLOT_PREFIX + chatId, slot)
      editor.putString(PLACEHOLDER_OWNER_PREFIX + chatId, placeholderOwner)
    } else {
      editor.remove(PLACEHOLDER_SLOT_PREFIX + chatId)
      editor.remove(PLACEHOLDER_OWNER_PREFIX + chatId)
    }
    editor.apply()

    val builder = NotificationCompat.Builder(context, channelId)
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
      if (placeholderOwner != null) {
        val markerSlot = prefs.getLong(PLACEHOLDER_SLOT_PREFIX + chatId, 0L)
        val markerOwner = prefs.getString(PLACEHOLDER_OWNER_PREFIX + chatId, null)
        if (markerSlot == slot && markerOwner == placeholderOwner) {
          prefs.edit()
            .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
            .remove(PLACEHOLDER_OWNER_PREFIX + chatId)
            .apply()
        }
      }
      return 0L
    }
    val appContext = context.applicationContext
    Handler(Looper.getMainLooper()).postDelayed({
      synchronized(LOCK) {
        val currentPrefs = prefs(appContext)
        val currentSlot = currentPrefs.getLong(SLOT_GEN_PREFIX + chatId, 0L)
        if (currentSlot != slot) return@postDelayed
        try {
          NotificationManagerCompat.from(appContext).cancel(chatId, CHILD_ID)
        } catch (error: SecurityException) {
          Log.w(TAG, "could not clear the reply update", error)
        }
        if (placeholderOwner != null) {
          val markerSlot = currentPrefs.getLong(PLACEHOLDER_SLOT_PREFIX + chatId, 0L)
          val markerOwner = currentPrefs.getString(PLACEHOLDER_OWNER_PREFIX + chatId, null)
          if (markerSlot == slot && markerOwner == placeholderOwner) {
            currentPrefs.edit()
              .remove(PLACEHOLDER_SLOT_PREFIX + chatId)
              .remove(PLACEHOLDER_OWNER_PREFIX + chatId)
              .apply()
          }
        }
      }
    }, timeoutMs + 400L)
    return slot
  }

  /**
   * Recreate the message channel if the user deleted it, so placeholders and
   * confirmations are never silently dropped.
   */
  private fun ensureChannel(context: Context): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return CHANNEL_ID
    val manager = context.getSystemService(NotificationManager::class.java) ?: return CHANNEL_ID
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Messages",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "New messages in ppipac conversations"
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 180, 120, 180)
      enableLights(true)
      lightColor = 0xFFC9A227.toInt()
    }
    manager.createNotificationChannel(channel)
    return CHANNEL_ID
  }
}
