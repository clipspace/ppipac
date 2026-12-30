package dev.ppipac.mobile.notifications

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Persistent bookkeeping shared by the FCM service, notification receivers
 * and the JS module:
 *
 *  * conversation threads (`thread.<chatId>`) with direction/status/client id,
 *  * bounded pending push payloads (`push.pending.messages`) for seeding a
 *    killed app's chat cache.
 *
 * The pure ordering/dedupe/TTL rules live in [NotificationLogic]; this object
 * only handles JSON + SharedPreferences (`ppipac.notifications`).
 */
object NotificationStore {
  const val PREFS = "ppipac.notifications"
  const val ACTION_REFRESH_CHAT = "dev.ppipac.mobile.notifications.REFRESH_CHAT"
  const val ACTION_CLEAR_CHAT = "dev.ppipac.mobile.notifications.CLEAR_CHAT"
  const val EXTRA_CHAT_ID = "chat_id"

  private const val THREAD_PREFIX = "thread."
  private const val LEGACY_LINE_PREFIX = "line."
  private const val PENDING_PUSH_KEY = "push.pending.messages"
  private const val RECEIVER_CLASS = "dev.ppipac.mobile.push.NotificationActionReceiver"
  private val LOCK = Any()

  fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Ask the app receiver to rebuild a conversation notification in place. */
  fun requestChatRefresh(context: Context, chatId: String) {
    if (chatId.isEmpty()) return
    try {
      val intent = Intent().apply {
        setClassName(context.packageName, RECEIVER_CLASS)
        action = ACTION_REFRESH_CHAT
        putExtra(EXTRA_CHAT_ID, chatId)
      }
      context.sendBroadcast(intent)
    } catch (_: Exception) {
      // A refresh is best-effort; the thread state is already persisted.
    }
  }

  /** Ask the app receiver to clear one chat's thread and banner. */
  fun requestChatClear(context: Context, chatId: String) {
    if (chatId.isEmpty()) return
    try {
      val intent = Intent().apply {
        setClassName(context.packageName, RECEIVER_CLASS)
        action = ACTION_CLEAR_CHAT
        putExtra(EXTRA_CHAT_ID, chatId)
      }
      context.sendBroadcast(intent)
    } catch (_: Exception) {
      // The caller can still clear the thread directly on older handlers.
    }
  }

  /* ------------------------------------------------------------- threads */

  fun readThreads(context: Context): LinkedHashMap<String, NotificationThread> {
    val now = System.currentTimeMillis()
    val prefs = prefs(context)
    val threads = LinkedHashMap<String, NotificationThread>()
    for ((key, value) in prefs.all) {
      if (!key.startsWith(THREAD_PREFIX)) continue
      val thread = decodeThread(value as? String ?: continue, now) ?: continue
      if (thread.lines.isEmpty()) continue
      threads[key.removePrefix(THREAD_PREFIX)] = thread
    }
    return threads
  }

  fun readThread(context: Context, chatId: String): NotificationThread? {
    val raw = prefs(context).getString(THREAD_PREFIX + chatId, null) ?: return null
    return decodeThread(raw, System.currentTimeMillis())
  }

  fun appendIncoming(
    context: Context,
    chatId: String,
    title: String,
    sender: String,
    senderId: String,
    avatar: String,
    text: String,
    at: Long,
    isGroup: Boolean,
    unread: Int?,
    messageId: String = "",
  ): NotificationThread {
    synchronized(LOCK) {
      val now = System.currentTimeMillis()
      val existing = readThreads(context)[chatId]
      val previous = existing?.lines ?: emptyList()
      val incoming = ThreadLine(
        at = at,
        sender = sender,
        senderId = senderId,
        avatar = avatar,
        text = text,
        direction = DIRECTION_INCOMING,
        status = STATUS_SENT,
        messageId = messageId.trim(),
      )
      val duplicate = incoming.messageId.isNotEmpty() &&
        previous.any { !it.isOutgoing && it.messageId == incoming.messageId }
      val lines = NotificationLogic.appendIncomingLine(previous, incoming, now)
      val added = !duplicate && lines != previous
      val count = if (!added) {
        existing?.unread ?: lines.count { !it.isOutgoing }
      } else {
        unread?.takeIf { it > 0 }
          ?: ((existing?.unread ?: previous.size.coerceAtLeast(0)) + 1)
      }
      val thread = NotificationThread(
        title = title.ifEmpty { existing?.title ?: "ppipac" },
        lines = lines,
        isGroup = isGroup,
        unread = count.coerceAtLeast(0),
      )
      writeThread(context, chatId, thread)
      return thread
    }
  }

  /**
   * Append (or refresh) the user's own inline reply as a pending outgoing row.
   * The thread is created if the banner's history had expired so the reply is
   * still visible in the notification.
   */
  fun appendOutgoingPending(
    context: Context,
    chatId: String,
    title: String,
    text: String,
    clientId: String,
    replyToken: String,
    at: Long,
  ): NotificationThread {
    synchronized(LOCK) {
      val existing = readThreads(context)[chatId]
      val previous = existing?.lines ?: emptyList()
      val lines = NotificationLogic.appendOutgoingPending(
        previous,
        text,
        clientId,
        replyToken,
        at,
      )
      val thread = NotificationThread(
        title = existing?.title?.ifEmpty { null } ?: title.ifEmpty { "ppipac" },
        lines = lines,
        isGroup = existing?.isGroup ?: false,
        unread = existing?.unread ?: 0,
      )
      writeThread(context, chatId, thread)
      return thread
    }
  }

  /** Mark the outgoing inline reply as sent/failed; keeps failed rows visible. */
  fun markOutgoingResult(
    context: Context,
    chatId: String,
    status: String,
    replyToken: String = "",
    clientId: String = "",
    messageId: String = "",
  ): Boolean {
    synchronized(LOCK) {
      val existing = readThread(context, chatId) ?: return false
      val lines = NotificationLogic.markOutgoingStatus(
        existing.lines,
        status,
        replyToken = replyToken,
        clientId = clientId,
        messageId = messageId,
      )
      if (lines == existing.lines) return false
      writeThread(context, chatId, existing.copy(lines = lines))
      return true
    }
  }

  /**
   * Append/promote an own outgoing message sent from the app or another
   * device, only while this chat still has a notification thread. Deduped by
   * client id/message id and reconciles a recent inline reply pending row.
   */
  fun appendSentMessage(
    context: Context,
    chatId: String,
    text: String,
    clientId: String,
    messageId: String,
    at: Long,
  ): Boolean {
    if (chatId.isEmpty() || text.isBlank()) return false
    synchronized(LOCK) {
      val existing = readThread(context, chatId) ?: return false
      val lines = NotificationLogic.appendSentMessage(
        existing.lines,
        text,
        clientId,
        messageId,
        at,
      ) ?: return false
      writeThread(context, chatId, existing.copy(lines = lines))
      return true
    }
  }

  fun clearThread(context: Context, chatId: String) {
    synchronized(LOCK) {
      prefs(context).edit()
        .remove(THREAD_PREFIX + chatId)
        .remove(LEGACY_LINE_PREFIX + chatId)
        .apply()
    }
  }

  fun clearThreads(context: Context) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val editor = prefs.edit()
      for (key in prefs.all.keys) {
        if (key.startsWith(THREAD_PREFIX) || key.startsWith(LEGACY_LINE_PREFIX)) {
          editor.remove(key)
        }
      }
      editor.apply()
    }
  }

  /**
   * Wipe everything persisted for notifications (threads, legacy lines,
   * pending push payloads, banner state, summary target and inline-reply
   * drafts/tokens) and cancel every shown banner. Used on logout and account
   * switch so no plaintext message survives for the next user.
   */
  fun clearAll(context: Context): Boolean {
    clearAllState(prefs(context)) { cancelAllNotifications(context) }
    return true
  }

  internal fun clearAllState(
    prefs: SharedPreferences,
    cancelNotifications: () -> Unit,
  ) {
    synchronized(LOCK) {
      prefs.edit().clear().apply()
    }
    try {
      cancelNotifications()
    } catch (_: Exception) {
      // Persisted content is gone; cancelling the shade is best-effort.
    }
  }

  private fun cancelAllNotifications(context: Context) {
    try {
      val manager =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      manager?.cancelAll()
    } catch (_: Exception) {
      // No notification service on a stripped device: persisted state is gone.
    }
  }

  private fun writeThread(context: Context, chatId: String, thread: NotificationThread) {
    val prefs = prefs(context)
    val keepKey = THREAD_PREFIX + chatId
    val editor = prefs.edit()
      .putString(keepKey, encodeThread(thread))
      .remove(LEGACY_LINE_PREFIX + chatId)
    pruneThreads(prefs, editor, keepKey)
    editor.apply()
  }

  private fun encodeThread(thread: NotificationThread): String {
    val array = JSONArray()
    for (line in thread.lines) {
      array.put(
        JSONObject()
          .put("at", line.at)
          .put("sender", line.sender)
          .put("sender_id", line.senderId)
          .put("avatar", line.avatar)
          .put("text", line.text)
          .put("direction", line.direction)
          .put("status", line.status)
          .put("client_id", line.clientId)
          .put("message_id", line.messageId)
          .put("reply_token", line.replyToken),
      )
    }
    return JSONObject()
      .put("title", thread.title)
      .put("is_group", thread.isGroup)
      .put("unread", thread.unread)
      .put("lines", array)
      .toString()
  }

  private fun decodeThread(raw: String, now: Long): NotificationThread? {
    return try {
      val objectValue = JSONObject(raw)
      val array = objectValue.optJSONArray("lines") ?: return null
      val isGroup = objectValue.optBoolean("is_group", false)
      val lines = ArrayList<ThreadLine>()
      for (index in 0 until array.length()) {
        val line = array.optJSONObject(index) ?: continue
        val at = line.optLong("at")
        if (now - at > LINE_TTL_MS) continue
        val senderId = line.optString("sender_id")
        val avatar = line.optString("avatar")
        val direction = line.optString("direction").let {
          if (it == DIRECTION_OUTGOING) DIRECTION_OUTGOING else DIRECTION_INCOMING
        }
        val status = when (line.optString("status")) {
          STATUS_PENDING -> STATUS_PENDING
          STATUS_FAILED -> STATUS_FAILED
          else -> STATUS_SENT
        }
        // Legacy un-attributed 1:1 incoming rows cannot be attributed to a
        // sender; dropping them beats one face on every row. Outgoing rows are
        // always our own ("You") and must survive even without an avatar.
        if (!isGroup && direction != DIRECTION_OUTGOING && senderId.isEmpty() && avatar.isEmpty()) {
          continue
        }
        lines.add(
          ThreadLine(
            at = at,
            sender = line.optString("sender"),
            senderId = senderId,
            avatar = avatar,
            text = line.optString("text"),
            direction = direction,
            status = status,
            clientId = line.optString("client_id"),
            messageId = line.optString("message_id"),
            replyToken = line.optString("reply_token"),
          ),
        )
      }
      if (lines.isEmpty()) return null
      val unread = if (objectValue.has("unread")) {
        objectValue.optInt("unread", 0).coerceAtLeast(0)
      } else {
        lines.size
      }
      NotificationThread(
        title = objectValue.optString("title"),
        lines = lines,
        isGroup = isGroup,
        unread = unread,
      )
    } catch (_: Exception) {
      null
    }
  }

  private fun pruneThreads(
    prefs: SharedPreferences,
    editor: SharedPreferences.Editor,
    keepKey: String,
  ) {
    val now = System.currentTimeMillis()
    for ((key, value) in prefs.all) {
      if (!key.startsWith(THREAD_PREFIX) || key == keepKey) continue
      val newest = try {
        val array = JSONObject(value as String).optJSONArray("lines")
        if (array == null || array.length() == 0) {
          0L
        } else {
          array.optJSONObject(array.length() - 1)?.optLong("at") ?: 0L
        }
      } catch (_: Exception) {
        0L
      }
      if (now - newest > LINE_TTL_MS) editor.remove(key)
    }
  }

  /* ----------------------------------------------------- pending pushes */

  fun recordPendingPush(
    context: Context,
    message: PendingPushMessage,
    now: Long = System.currentTimeMillis(),
  ) {
    if (message.chatId.isEmpty()) return
    synchronized(LOCK) {
      val existing = readPending(context)
      val next = NotificationLogic.upsertPendingPush(existing, message, now)
      writePending(context, next)
    }
  }

  /** Read pending push payloads without consuming them, as a JSON array. */
  fun peekPendingMessages(context: Context): String {
    synchronized(LOCK) {
      val now = System.currentTimeMillis()
      val existing = readPending(context)
      val live = NotificationLogic.prunePendingPushes(existing, now)
      if (live.size != existing.size) writePending(context, live)
      return encodePendingList(live)
    }
  }

  /** Read and remove pending push payloads for JS chat-cache seeding. */
  fun consumePendingMessages(context: Context): String {
    synchronized(LOCK) {
      val now = System.currentTimeMillis()
      val existing = readPending(context)
      val live = NotificationLogic.prunePendingPushes(existing, now)
      if (existing.isNotEmpty()) writePending(context, emptyList())
      return encodePendingList(live)
    }
  }

  fun removePendingForChat(context: Context, chatId: String) {
    if (chatId.isEmpty()) return
    synchronized(LOCK) {
      val existing = readPending(context)
      val next = existing.filter { it.chatId != chatId }
      if (next.size != existing.size) writePending(context, next)
    }
  }

  fun clearPending(context: Context) {
    synchronized(LOCK) {
      writePending(context, emptyList())
    }
  }

  private fun readPending(context: Context): List<PendingPushMessage> {
    val raw = prefs(context).getString(PENDING_PUSH_KEY, null)?.trim().orEmpty()
    if (raw.isEmpty()) return emptyList()
    return decodePendingList(raw)
  }

  private fun writePending(context: Context, list: List<PendingPushMessage>) {
    val editor = prefs(context).edit()
    if (list.isEmpty()) {
      editor.remove(PENDING_PUSH_KEY).apply()
      return
    }
    editor.putString(PENDING_PUSH_KEY, encodePendingList(list)).apply()
  }

  private fun JSONObject.optText(key: String): String {
    if (!has(key) || isNull(key)) return ""
    return optString(key, "")
  }

  private fun JSONObject.optNullableLong(key: String): Long? {
    if (!has(key) || isNull(key)) return null
    return when (val value = opt(key)) {
      is Number -> value.toLong()
      is String -> value.trim().toLongOrNull()
      else -> null
    }
  }

  private fun JSONObject.optNullableInt(key: String): Int? {
    if (!has(key) || isNull(key)) return null
    return when (val value = opt(key)) {
      is Number -> value.toInt()
      is String -> value.trim().toIntOrNull()
      else -> null
    }
  }

  private fun JSONObject.optBoolCompat(key: String): Boolean {
    if (!has(key) || isNull(key)) return false
    return when (val value = opt(key)) {
      is Boolean -> value
      is Number -> value.toInt() != 0
      is String -> {
        val text = value.trim().lowercase()
        text == "true" || text == "1" || text == "yes"
      }
      else -> false
    }
  }

  /** Decode the persisted pending list; legacy records without media keys get defaults. */
  internal fun decodePendingList(raw: String): List<PendingPushMessage> {
    val value = raw.trim()
    if (value.isEmpty()) return emptyList()
    return try {
      val array = JSONArray(value)
      val out = ArrayList<PendingPushMessage>(array.length())
      for (index in 0 until array.length()) {
        val obj = array.optJSONObject(index) ?: continue
        val chatId = obj.optText("chat_id").trim()
        if (chatId.isEmpty()) continue
        val timestamp = obj.optLong("timestamp", 0L)
        out.add(
          PendingPushMessage(
            chatId = chatId,
            messageId = obj.optText("message_id").trim(),
            text = obj.optText("text"),
            senderName = obj.optText("sender_name"),
            senderId = obj.optText("sender_id"),
            kind = obj.optText("kind"),
            timestamp = timestamp,
            source = obj.optText("source"),
            picture = obj.optText("picture"),
            avatar = obj.optText("avatar"),
            senderAvatar = obj.optText("sender_avatar"),
            title = obj.optText("title"),
            isGroup = obj.optBoolean("is_group", false),
            unread = obj.optInt("unread", 0),
            body = obj.optText("body"),
            receivedAt = obj.optLong("received_at", timestamp),
            mediaId = obj.optText("media_id").trim(),
            mediaKind = obj.optText("media_kind").trim(),
            mediaMimeType = obj.optText("media_mime_type").trim(),
            mediaSizeBytes = obj.optNullableLong("media_size_bytes")?.takeIf { it >= 0L },
            mediaWidth = obj.optNullableInt("media_width")?.takeIf { it > 0 },
            mediaHeight = obj.optNullableInt("media_height")?.takeIf { it > 0 },
            mediaDurationMs = obj.optNullableLong("media_duration_ms")?.takeIf { it >= 0L },
            mediaFileName = obj.optText("media_file_name").trim(),
            thumbnailAvailable = obj.optBoolCompat("thumbnail_available"),
          ),
        )
      }
      out
    } catch (_: Exception) {
      emptyList()
    }
  }

  /** Encode the pending list as the JSON array JS `extractNotificationPayloads` expects. */
  internal fun encodePendingList(list: List<PendingPushMessage>): String {
    val array = JSONArray()
    for (message in list) {
      val obj = JSONObject()
        .put("chat_id", message.chatId)
        .put("message_id", message.messageId)
        .put("text", message.text)
        .put("sender_name", message.senderName)
        .put("sender_id", message.senderId)
        .put("kind", message.kind)
        .put("timestamp", message.timestamp)
        .put("source", message.source)
        .put("picture", message.picture)
        .put("avatar", message.avatar)
        .put("sender_avatar", message.senderAvatar)
        .put("title", message.title)
        .put("is_group", message.isGroup)
        .put("unread", message.unread)
        .put("body", message.body)
        .put("received_at", message.receivedAt)
        .put("media_id", message.mediaId)
        .put("media_kind", message.mediaKind)
        .put("media_mime_type", message.mediaMimeType)
        .put("media_file_name", message.mediaFileName)
        .put("thumbnail_available", message.thumbnailAvailable)
      message.mediaSizeBytes?.let { obj.put("media_size_bytes", it) }
      message.mediaWidth?.let { obj.put("media_width", it) }
      message.mediaHeight?.let { obj.put("media_height", it) }
      message.mediaDurationMs?.let { obj.put("media_duration_ms", it) }
      array.put(obj)
    }
    return array.toString()
  }
}
