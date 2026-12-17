//Co-created by ai SubQ Savant 1.4
package dev.ppipac.mobile.push

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Parcel
import android.os.Parcelable
import android.os.Process
import android.util.Base64
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.graphics.drawable.IconCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.NotificationResponse
import expo.modules.notifications.notifications.model.RemoteNotificationContent
import expo.modules.notifications.notifications.model.TextInputNotificationAction
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.notifications.model.Notification as ExpoNotification
import java.net.HttpURLConnection
import java.net.URL
import java.util.Date
import org.json.JSONArray
import org.json.JSONObject

private const val TAG = "ppipac-push"

/** Versioned because a channel's sound cannot be changed after creation. */
private const val CHANNEL_ID = "messages-v3"

private const val IMAGE_TIMEOUT_MS = 3000
private const val MAX_IMAGE_EDGE = 512
private const val MAX_IMAGE_BYTES = 8 * 1024 * 1024

/**
 * Action identifiers the JS side matches on. They are not expo's category
 * identifiers: this service builds the buttons itself, expo only delivers the
 * response back to `addNotificationResponseReceivedListener`.
 */
private const val ACTION_REPLY = "ppipac-reply"
private const val ACTION_MARK_READ = "ppipac-mark-read"
private const val ACTION_MUTE = "ppipac-mute"
private const val ACTION_MARK_ALL_READ = "ppipac-mark-all-read"

/**
 * expo-notifications reads inline reply text from exactly this key
 * (`NotificationsService.USER_TEXT_RESPONSE_KEY`); any other name arrives in
 * JS as an empty `userText`.
 */
private const val USER_TEXT_KEY = "userTextResponse"

/** One bundle for every conversation, with a summary row like a messaging app. */
private const val GROUP_KEY = "ppipac.messages"
private const val SUMMARY_TAG = "ppipac.messages:expo-group-summary"
private const val SUMMARY_ID = 0x5050

/**
 * expo-notifications cancels `(tag, id)` pairs and its own id is 0, so a child
 * using `tag = chat_id` and `id = 0` can be dismissed from JS with
 * `dismissNotificationAsync(chat_id)`.
 */
private const val CHILD_ID = 0

private const val PREFS = "ppipac.notifications"
private const val THREAD_PREFIX = "thread."
/** Old builds used `line.<chat_id>`; clean those up too so they cannot leak. */
private const val LEGACY_LINE_PREFIX = "line."
private const val SUMMARY_EXPO_KEY = "summary.expo"
/** Which chat the remembered summary notification payload belongs to. */
private const val SUMMARY_CHAT_KEY = "summary.chat"
private const val LINE_TTL_MS = 2 * 60 * 60 * 1000L

/** Serialises thread/pref edits between the service and the receivers. */
private val STORE_LOCK = Any()

/** How many messages one conversation keeps in its expanded notification. */
private const val MAX_HISTORY = 5
private const val MAX_SUMMARY_LINES = 5

private const val EXTRA_CHAT_ID = "chat_id"
private const val EXTRA_TAG = "notification_tag"
private const val EXTRA_ID = "notification_id"
private const val EXTRA_ACTION_ID = "notification_action"
private const val EXTRA_CANCEL_GROUP = "cancel_group"
private const val EXTRA_NOTIFICATION_BYTES = "notification_bytes"

/** One message line kept per conversation. */
private data class ThreadLine(
  val at: Long,
  val sender: String,
  val senderId: String,
  val avatar: String,
  val text: String,
)

/** A conversation's recent messages, newest last. */
private data class Thread(
  val title: String,
  val lines: List<ThreadLine>,
  val isGroup: Boolean,
)

/**
 * Builds message banners in the shade.
 *
 * The server sends data-only messages, so nothing is drawn by the Firebase SDK
 * before we get here. Each conversation is a `MessagingStyle` notification with
 * its last [MAX_HISTORY] messages, grouped under one inbox summary, like any
 * messaging app. Reply / Mark as Read / Mute are broadcast intents to
 * [NotificationActionReceiver]: the receiver cancels the banner first (that is
 * what ends the system's reply spinner) and then hands the action to the JS
 * listener that already handles taps.
 */
class MessageNotificationService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    val chatId = data["chat_id"]
    if (data["muted"] == "true") {
      // A muted chat must leave neither a banner nor stored history behind.
      // The server normally suppresses these before FCM; this guards a race
      // or a payload that already carries the flag.
      if (chatId != null) {
        NotificationManagerCompat.from(this).cancel(chatId, CHILD_ID)
        removeThread(this, chatId)
        updateSummary(this)
      }
      Log.d(TAG, "dropping a banner for a muted chat")
      return
    }
    val title = data["title"]?.trim().orEmpty()
    val body = data["body"]?.trim().orEmpty()
    if (title.isEmpty() && body.isEmpty()) {
      Log.d(TAG, "dropping a message with no banner text")
      return
    }

    // While the app is on screen the in-app notice already announced this
    // message; a second banner over the conversation would just be noise.
    if (isAppForeground(this)) return

    val senderName = data["sender_name"]?.trim().orEmpty()
    val senderId = data["sender_id"]?.trim().orEmpty()
    val text = data["text"]?.trim().orEmpty().ifEmpty { body }
    val timestamp = data["timestamp"]?.toLongOrNull() ?: System.currentTimeMillis()
    val isGroup = data["is_group"] == "true"
    val senderAvatar = data["sender_avatar"]
    val chatAvatar = data["avatar"]

    // One download per URL for this banner: the conversation icon and a
    // message bubble often want the same photo.
    val faces = HashMap<String, Bitmap?>()
    fun face(url: String?): Bitmap? {
      if (url.isNullOrEmpty()) return null
      if (!faces.containsKey(url)) faces[url] = fetchBitmap(url)
      return faces[url]
    }

    // A group's conversation icon is the group's own photo, never one
    // member's face; a 1:1 prefers the sender, whose photo is the chat.
    val conversationUrl = if (isGroup) chatAvatar else senderAvatar ?: chatAvatar
    val conversationIcon = face(conversationUrl)
      ?: if (isGroup) groupGlyph() else null
    val picture = data["picture"]?.let(::fetchBitmap)

    val expo = expoNotification(message, chatId)
    val conversationTitle = title.ifEmpty { senderName.ifEmpty { "ppipac" } }
    val thread = chatId?.let {
      appendThreadLine(
        this,
        it,
        conversationTitle,
        senderName.ifEmpty { conversationTitle },
        senderId,
        senderAvatar.orEmpty(),
        text,
        timestamp,
        isGroup,
      )
    }

    val builder = NotificationCompat.Builder(this, ensureChannel(this))
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(conversationTitle)
      .setContentText(text)
      .setWhen(timestamp)
      .setShowWhen(true)
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setGroup(GROUP_KEY)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)

    if (conversationIcon != null) {
      builder.setLargeIcon(conversationIcon)
    }

    if (thread != null) {
      val style = NotificationCompat.MessagingStyle(
        Person.Builder().setName("You").setKey("me").build(),
      ).setConversationTitle(conversationTitle)
      for (line in thread.lines) {
        val person = Person.Builder()
          .setName(line.sender)
          .setKey(line.senderId.ifEmpty { line.sender })
          .apply {
            // A group's message lines carry no member's face; the title row
            // and large icon already show the group's own picture.
            if (!thread.isGroup) {
              val icon = face(line.avatar)
              if (icon != null) setIcon(IconCompat.createWithBitmap(icon))
            }
          }
          .build()
        style.addMessage(line.text, line.at, person)
      }
      builder.setStyle(style)
    } else if (picture != null) {
      // No conversation (an old server or a silent payload): keep the promoted
      // attachment picture instead of an empty conversation header.
      builder.setStyle(NotificationCompat.BigPictureStyle().bigPicture(picture))
    } else {
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(text))
    }

    if (expo != null) {
      responseIntent(
        expo,
        NotificationAction(NotificationResponse.DEFAULT_ACTION_IDENTIFIER, null, true),
      )?.let(builder::setContentIntent)
      if (chatId != null) {
        replyAction(this, expo, chatId)?.let(builder::addAction)
        actionButton(this, expo, chatId, ACTION_MARK_READ, "Mark as Read")?.let(builder::addAction)
        actionButton(this, expo, chatId, ACTION_MUTE, "Mute")?.let(builder::addAction)
      }
    }

    if (chatId != null) {
      builder.setDeleteIntent(deleteIntent(chatId))
    }

    // One tag per chat: a new message replaces the banner for that
    // conversation instead of stacking, and the history inside it grows.
    val tag = chatId ?: message.messageId
    try {
      NotificationManagerCompat.from(this).notify(tag, CHILD_ID, builder.build())
    } catch (error: SecurityException) {
      // The permission was revoked; nothing to show and nothing to crash.
      Log.w(TAG, "could not post the banner", error)
      return
    }
    updateSummary(this, expo, chatId)
  }

  /**
   * The notification expo-notifications itself would attach: a tap arrives in
   * JS as a notification response, with the FCM data (including `chat_id`)
   * intact. Actions reuse the same object, so `actionIdentifier` and
   * `userText` arrive through the one listener.
   */
  private fun expoNotification(message: RemoteMessage, chatId: String?): ExpoNotification? = try {
    ExpoNotification(
      NotificationRequest(
        chatId ?: message.messageId ?: CHANNEL_ID,
        RemoteNotificationContent(message),
        FirebaseNotificationTrigger(message),
      ),
      Date(),
    )
  } catch (error: Throwable) {
    // A banner without a tap target is still better than no banner.
    Log.w(TAG, "could not build the notification request", error)
    null
  }

  /** The default tap: expo's own response intent, as before. */
  private fun responseIntent(
    notification: ExpoNotification,
    action: NotificationAction,
  ): PendingIntent? = try {
    NotificationsService.createNotificationResponseIntent(this, notification, action)
  } catch (error: Throwable) {
    Log.w(TAG, "could not build the response intent", error)
    null
  }

  /** Inline reply: the system collects the text into [USER_TEXT_KEY]. */
  private fun replyAction(
    context: Context,
    notification: ExpoNotification,
    chatId: String,
  ): NotificationCompat.Action? {
    val pending = actionPendingIntent(context, notification, chatId, ACTION_REPLY, mutable = true)
      ?: return null
    val remoteInput = RemoteInput.Builder(USER_TEXT_KEY).setLabel("Reply").build()
    return NotificationCompat.Action.Builder(context.applicationInfo.icon, "Reply", pending)
      .addRemoteInput(remoteInput)
      .setAllowGeneratedReplies(true)
      .build()
  }

  private fun actionButton(
    context: Context,
    notification: ExpoNotification,
    chatId: String,
    identifier: String,
    label: String,
  ): NotificationCompat.Action? {
    val pending = actionPendingIntent(context, notification, chatId, identifier) ?: return null
    return NotificationCompat.Action.Builder(context.applicationInfo.icon, label, pending).build()
  }

  private fun deleteIntent(chatId: String): PendingIntent = PendingIntent.getBroadcast(
    this,
    chatId.hashCode(),
    Intent(this, NotificationDeleteReceiver::class.java).apply {
      // The data URI keeps two chats with colliding hash codes apart.
      data = Uri.parse("ppipac://notification/$chatId/delete")
      putExtra(EXTRA_CHAT_ID, chatId)
    },
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  /** Download one picture, bounded in both time and size. */
  private fun fetchBitmap(url: String): Bitmap? {
    return try {
      val connection = URL(url).openConnection() as HttpURLConnection
      connection.connectTimeout = IMAGE_TIMEOUT_MS
      connection.readTimeout = IMAGE_TIMEOUT_MS
      connection.instanceFollowRedirects = true
      connection.setRequestProperty("Accept", "image/*")
      try {
        if (connection.responseCode !in 200..299) return null
        val bytes = connection.inputStream.use { it.readBytes() }
        if (bytes.size > MAX_IMAGE_BYTES) return null
        decode(bytes)
      } finally {
        connection.disconnect()
      }
    } catch (error: Exception) {
      Log.w(TAG, "could not download a banner picture", error)
      null
    }
  }

  private fun decode(bytes: ByteArray): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (bounds.outWidth / sample > MAX_IMAGE_EDGE || bounds.outHeight / sample > MAX_IMAGE_EDGE) {
      sample *= 2
    }
    val options = BitmapFactory.Options().apply { inSampleSize = sample }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
  }
}

/**
 * A neutral mark for a group whose photo could not be downloaded: two
 * overlapping people on a grey circle. The app icon would read as "ppipac",
 * not as "this group", so it is deliberately never the fallback here.
 */
private fun groupGlyph(): Bitmap {
  val size = 192
  val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(bitmap)
  val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  paint.color = 0xFF5B6472.toInt()
  canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint)
  paint.color = Color.WHITE
  val head = size * 0.13f
  // The back person first, then the front one, so the overlap reads as a group.
  canvas.drawCircle(size * 0.62f, size * 0.36f, head, paint)
  canvas.drawRoundRect(
    RectF(size * 0.48f, size * 0.52f, size * 0.76f, size * 0.76f),
    head,
    head,
    paint,
  )
  canvas.drawCircle(size * 0.38f, size * 0.40f, head, paint)
  canvas.drawRoundRect(
    RectF(size * 0.24f, size * 0.56f, size * 0.52f, size * 0.80f),
    head,
    head,
    paint,
  )
  return bitmap
}

/**
 * Runs a banner button. Cancelling the notification here - not in JS - is what
 * stops the system's reply spinner even when the app is locked, killed or the
 * JS handler never runs. The action is then forwarded to expo's response
 * listener so `push-bridge` can send, draft, mark read or mute.
 */
class NotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val actionId = intent.getStringExtra(EXTRA_ACTION_ID)
    val tag = intent.getStringExtra(EXTRA_TAG)
    val id = intent.getIntExtra(EXTRA_ID, CHILD_ID)
    val chatId = intent.getStringExtra(EXTRA_CHAT_ID)
    val manager = NotificationManagerCompat.from(context)

    if (actionId == null) {
      // A button left in the shade by an older APK: still dismiss the banner
      // so the inline reply spinner cannot hang on a stale action.
      if (tag != null) manager.cancel(tag, id)
      if (chatId != null) {
        manager.cancel(chatId, CHILD_ID)
        removeThread(context, chatId)
        updateSummary(context)
      }
      return
    }

    val muted = actionId == ACTION_MUTE

    if (intent.getBooleanExtra(EXTRA_CANCEL_GROUP, false)) {
      // "Mark all as read" is about the whole stack, not just the summary.
      manager.activeNotifications
        .filter { it.notification.group == GROUP_KEY }
        .forEach { manager.cancel(it.tag, it.id) }
      clearThreads(context)
    } else if (tag != null) {
      manager.cancel(tag, id)
    }
    if (chatId != null) removeThread(context, chatId)

    // The user dealt with this banner; give the reply back to the app.
    val notification = unmarshalNotification(intent.getByteArrayExtra(EXTRA_NOTIFICATION_BYTES))
    // Muting drops the conversation's history; never re-remember that muted
    // chat's notification payload as the summary's action target.
    updateSummary(context, if (muted) null else notification, chatId)

    // A PendingIntent cached by an older APK can carry a stale tag/id; cancel
    // the conversation's own slot again before forwarding so the reply
    // spinner always ends.
    if (chatId != null) manager.cancel(chatId, CHILD_ID)

    val text = RemoteInput.getResultsFromIntent(intent)
      ?.getCharSequence(USER_TEXT_KEY)
      ?.toString()
    if (notification != null) {
      forward(context, notification, actionId, text)
    } else {
      openApp(context)
    }

    // Mute must leave nothing of that chat in the shade or in shared prefs,
    // even if a race or an older APK re-posted its banner while forwarding.
    if (muted && chatId != null) {
      manager.cancel(chatId, CHILD_ID)
      removeThread(context, chatId)
      updateSummary(context)
    }
  }
}

/**
 * Removes a conversation from the group summary when its banner is swiped
 * away, so the collapsed bundle does not keep a line that is already gone.
 */
class NotificationDeleteReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val chatId = intent.getStringExtra(EXTRA_CHAT_ID) ?: return
    removeThread(context, chatId)
    updateSummary(context)
  }
}

/**
 * Create the message channel once. It keeps the default notification sound:
 * a channel's sound is fixed at creation, so the custom `blub` channel is
 * retired in favour of a new id instead of trying to change it. (`setSound`
 * with null would make the channel silent - the default is what we want.)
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

/* ------------------------------------------------------------ conversations */

/**
 * Add one message to a chat's history, keeping the newest [MAX_HISTORY]. The
 * history lives in shared preferences so it survives the service being
 * recreated between two messages.
 */
private fun appendThreadLine(
  context: Context,
  chatId: String,
  title: String,
  sender: String,
  senderId: String,
  avatar: String,
  text: String,
  at: Long,
  isGroup: Boolean,
): Thread {
  synchronized(STORE_LOCK) {
    val existing = readThreads(context)[chatId]
    // A group never shows a member's face on a message line: a line cached by
    // an older build that carries one is dropped as soon as the group posts.
    val previous = (existing?.lines ?: emptyList())
      .filter { !isGroup || it.avatar.isEmpty() }
    val storedAvatar = if (isGroup) "" else avatar
    val lines = (previous + ThreadLine(at, sender, senderId, storedAvatar, text))
      .takeLast(MAX_HISTORY)
    val thread = Thread(title, lines, isGroup)
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val editor = prefs.edit()
    editor.putString(THREAD_PREFIX + chatId, encodeThread(thread))
    editor.remove(LEGACY_LINE_PREFIX + chatId)
    pruneThreads(prefs, editor, THREAD_PREFIX + chatId)
    editor.apply()
    return thread
  }
}

/**
 * Drop everything stored for one conversation: its thread history, any
 * legacy line entry, and the summary payload if it was remembered for this
 * chat. Called for every banner action, swipe-away, and mute.
 */
private fun removeThread(context: Context, chatId: String) {
  synchronized(STORE_LOCK) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val editor = prefs.edit()
      .remove(THREAD_PREFIX + chatId)
      .remove(LEGACY_LINE_PREFIX + chatId)
    val summaryChat = prefs.getString(SUMMARY_CHAT_KEY, null)
    if (summaryChat == null || summaryChat == chatId) {
      editor.remove(SUMMARY_EXPO_KEY).remove(SUMMARY_CHAT_KEY)
    }
    editor.apply()
  }
}

private fun clearThreads(context: Context) {
  synchronized(STORE_LOCK) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val editor = prefs.edit()
    for (key in prefs.all.keys) {
      if (key.startsWith(THREAD_PREFIX) || key.startsWith(LEGACY_LINE_PREFIX)) {
        editor.remove(key)
      }
    }
    editor.remove(SUMMARY_EXPO_KEY).remove(SUMMARY_CHAT_KEY)
    editor.apply()
  }
}

/** Every live conversation, oldest first. Expired lines are skipped. */
private fun readThreads(context: Context): LinkedHashMap<String, Thread> {
  val now = System.currentTimeMillis()
  val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  val threads = LinkedHashMap<String, Thread>()
  for ((key, value) in prefs.all) {
    if (!key.startsWith(THREAD_PREFIX)) continue
    try {
      val objectValue = JSONObject(value as String)
      val array = objectValue.optJSONArray("lines") ?: continue
      val isGroup = objectValue.optBoolean("is_group", false)
      val lines = ArrayList<ThreadLine>()
      for (index in 0 until array.length()) {
        val line = array.optJSONObject(index) ?: continue
        val at = line.optLong("at")
        if (now - at > LINE_TTL_MS) continue
        val senderId = line.optString("sender_id")
        val avatar = line.optString("avatar")
        // A group message line must not carry a member's face.
        if (isGroup && avatar.isNotEmpty()) continue
        // Lines written before per-sender icons existed cannot be attributed
        // to a sender; dropping them beats one face on every row.
        if (!isGroup && senderId.isEmpty() && avatar.isEmpty()) continue
        lines.add(
          ThreadLine(
            at,
            line.optString("sender"),
            senderId,
            avatar,
            line.optString("text"),
          ),
        )
      }
      if (lines.isEmpty()) continue
      threads[key.removePrefix(THREAD_PREFIX)] =
        Thread(objectValue.optString("title"), lines, isGroup)
    } catch (error: Exception) {
      Log.w(TAG, "dropping a broken notification thread", error)
    }
  }
  return threads
}

private fun encodeThread(thread: Thread): String {
  val array = JSONArray()
  for (line in thread.lines) {
    array.put(
      JSONObject()
        .put("at", line.at)
        .put("sender", line.sender)
        .put("sender_id", line.senderId)
        .put("avatar", line.avatar)
        .put("text", line.text),
    )
  }
  return JSONObject()
    .put("title", thread.title)
    .put("is_group", thread.isGroup)
    .put("lines", array)
    .toString()
}

/** Drop conversations whose newest line is older than [LINE_TTL_MS]. */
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
    } catch (error: Exception) {
      0L
    }
    if (now - newest > LINE_TTL_MS) editor.remove(key)
  }
}

/** The summary row of the group: one line per conversation, newest first. */
private fun updateSummary(
  context: Context,
  expo: ExpoNotification? = null,
  chatId: String? = null,
) {
  val threads = readThreads(context)
    .values
    .filter { it.lines.isNotEmpty() }
    .sortedByDescending { it.lines.last().at }

  val manager = NotificationManagerCompat.from(context)
  if (threads.isEmpty()) {
    manager.cancel(SUMMARY_TAG, SUMMARY_ID)
    synchronized(STORE_LOCK) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .edit()
        .remove(SUMMARY_EXPO_KEY)
        .remove(SUMMARY_CHAT_KEY)
        .apply()
    }
    return
  }
  // A re-post (after a button or a swipe) keeps the action using the same
  // expo notification the summary was last built with.
  val summaryExpo = expo ?: readSummaryNotification(context)
  if (expo != null) rememberSummaryNotification(context, expo, chatId)

  val inbox = NotificationCompat.InboxStyle().setBigContentTitle("ppipac")
  threads.take(MAX_SUMMARY_LINES).forEach { thread ->
    inbox.addLine("${thread.title}: ${thread.lines.last().text}")
  }

  val builder = NotificationCompat.Builder(context, ensureChannel(context))
    .setSmallIcon(context.applicationInfo.icon)
    .setContentTitle("ppipac")
    .setContentText(threads.first().lines.last().text)
    .setStyle(inbox)
    .setGroup(GROUP_KEY)
    .setGroupSummary(true)
    .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
    .setAutoCancel(true)
  summaryIntent(context)?.let(builder::setContentIntent)
  // Reply and Mute need one conversation; the summary can still clear them all.
  // It is only offered while a recent child notification is known, because the
  // response has to travel through expo's notification model.
  if (summaryExpo != null) {
    pendingAction(context, summaryExpo, null, ACTION_MARK_ALL_READ, mutable = false, cancelGroup = true)
      ?.let { pending ->
        builder.addAction(
          context.applicationInfo.icon,
          "Mark all as Read",
          pending,
        )
      }
  }

  try {
    manager.notify(SUMMARY_TAG, SUMMARY_ID, builder.build())
  } catch (error: SecurityException) {
    Log.w(TAG, "could not post the group summary", error)
  }
}

/** Remember the notification behind the summary so a re-post can offer its action. */
private fun rememberSummaryNotification(
  context: Context,
  notification: ExpoNotification,
  chatId: String?,
) {
  val bytes = marshalNotification(notification) ?: return
  val encoded = Base64.encodeToString(bytes, Base64.NO_WRAP)
  synchronized(STORE_LOCK) {
    val editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(SUMMARY_EXPO_KEY, encoded)
    if (chatId != null) {
      editor.putString(SUMMARY_CHAT_KEY, chatId)
    } else {
      editor.remove(SUMMARY_CHAT_KEY)
    }
    editor.apply()
  }
}

private fun readSummaryNotification(context: Context): ExpoNotification? {
  val encoded = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    .getString(SUMMARY_EXPO_KEY, null) ?: return null
  return try {
    unmarshalNotification(Base64.decode(encoded, Base64.NO_WRAP))
  } catch (error: Exception) {
    Log.w(TAG, "dropping a stored summary notification", error)
    null
  }
}

private fun summaryIntent(context: Context): PendingIntent? {
  val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
  launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
  return PendingIntent.getActivity(
    context,
    0,
    launch,
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )
}

/* ------------------------------------------------------------ action plumbing */

/**
 * A broadcast intent for one banner button. The pending intent carries the
 * notification as a byte array (custom Parcelables do not survive every
 * Android version through a PendingIntent), so the receiver can rebuild the
 * expo response without the UI process.
 */
private fun pendingAction(
  context: Context,
  notification: ExpoNotification,
  chatId: String?,
  actionId: String,
  mutable: Boolean,
  cancelGroup: Boolean = false,
): PendingIntent? {
  val bytes = marshalNotification(notification) ?: return null
  val target = chatId ?: SUMMARY_TAG
  val intent = Intent(context, NotificationActionReceiver::class.java).apply {
    data = Uri.parse("ppipac://notification/$target/$actionId")
    putExtra(EXTRA_CHAT_ID, chatId)
    putExtra(EXTRA_TAG, target)
    putExtra(EXTRA_ID, if (chatId != null) CHILD_ID else SUMMARY_ID)
    putExtra(EXTRA_ACTION_ID, actionId)
    putExtra(EXTRA_CANCEL_GROUP, cancelGroup)
    putExtra(EXTRA_NOTIFICATION_BYTES, bytes)
  }
  var flags = PendingIntent.FLAG_UPDATE_CURRENT
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
    flags = flags or if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
  }
  // Unique request code per conversation and action; the data URI keeps two
  // chats with the same action apart even if the code collides.
  return PendingIntent.getBroadcast(context, "$target:$actionId".hashCode(), intent, flags)
}

private fun actionPendingIntent(
  context: Context,
  notification: ExpoNotification,
  chatId: String,
  actionId: String,
  mutable: Boolean = false,
): PendingIntent? = pendingAction(context, notification, chatId, actionId, mutable)

private fun forward(
  context: Context,
  notification: ExpoNotification,
  actionId: String,
  text: String?,
) {
  val action = if (text != null) {
    TextInputNotificationAction(actionId, "Reply", false, "Message")
  } else {
    NotificationAction(actionId, actionLabel(actionId), false)
  }
  val seed = Intent().apply {
    putExtra(NotificationsService.NOTIFICATION_KEY, notification)
    putExtra(NotificationsService.NOTIFICATION_ACTION_KEY, action as Parcelable)
    if (text != null) {
      val remoteInput = RemoteInput.Builder(USER_TEXT_KEY).build()
      val results = Bundle().apply { putString(USER_TEXT_KEY, text) }
      RemoteInput.addResultsToIntent(arrayOf(remoteInput), this, results)
    }
  }
  try {
    val broadcast = NotificationsService.createNotificationResponseBroadcastIntent(context, seed)
    val response = NotificationsService.getNotificationResponseFromBroadcastIntent(broadcast)
    openApp(context, response)
    context.sendBroadcast(broadcast)
  } catch (error: Exception) {
    Log.w(TAG, "could not forward a notification action", error)
    openApp(context)
  }
}

private fun actionLabel(actionId: String): String = when (actionId) {
  ACTION_REPLY -> "Reply"
  ACTION_MARK_READ -> "Mark as Read"
  ACTION_MUTE -> "Mute"
  ACTION_MARK_ALL_READ -> "Mark all as Read"
  else -> actionId
}

/** Bring the app forward so the unlocked session can act on the response. */
private fun openApp(context: Context, response: NotificationResponse? = null) {
  if (isAppForeground(context)) return
  val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
  launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
  if (response != null) NotificationsService.setNotificationResponseToIntent(launch, response)
  try {
    context.startActivity(launch)
  } catch (error: Exception) {
    // The response is still queued inside expo; the next app start sees it.
    Log.w(TAG, "could not bring the app forward", error)
  }
}

private fun marshalNotification(notification: ExpoNotification): ByteArray? = try {
  val parcel = Parcel.obtain()
  notification.writeToParcel(parcel, 0)
  val bytes = parcel.marshall()
  parcel.recycle()
  bytes
} catch (error: Exception) {
  Log.w(TAG, "could not marshal the notification for an action", error)
  null
}

private fun unmarshalNotification(bytes: ByteArray?): ExpoNotification? {
  if (bytes == null) return null
  return try {
    val parcel = Parcel.obtain()
    parcel.unmarshall(bytes, 0, bytes.size)
    parcel.setDataPosition(0)
    val notification = ExpoNotification.CREATOR.createFromParcel(parcel)
    parcel.recycle()
    notification
  } catch (error: Exception) {
    Log.w(TAG, "could not restore the notification for an action", error)
    null
  }
}

/** The app is on screen, so a banner (or a foreground launch) is not needed. */
private fun isAppForeground(context: Context): Boolean {
  val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
  val pid = Process.myPid()
  return manager.runningAppProcesses?.any { process ->
    process.pid == pid &&
      process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  } == true
}
