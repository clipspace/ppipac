//Co-created by ai SubQ Savant 1.4
package dev.ppipac.mobile.push

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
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
import org.json.JSONObject

private const val TAG = "ppipac-push"

/** Versioned because a channel's sound cannot be changed after creation. */
private const val CHANNEL_ID = "messages-v2"

/** `res/raw/blub`, copied by `plugins/with-message-notifications.js`. */
private const val SOUND_NAME = "blub"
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
private const val LINE_PREFIX = "line."
private const val LINE_TTL_MS = 2 * 60 * 60 * 1000L
private const val MAX_SUMMARY_LINES = 5
private const val EXTRA_CHAT_ID = "chat_id"

/**
 * Builds message banners in the shade.
 *
 * The server sends data-only messages, so nothing is drawn by the Firebase SDK
 * before we get here. The banner is a `MessagingStyle` conversation: the
 * conversation photo is the large icon, the conversation name is the title and
 * every message keeps its own timestamp. In a group the conversation icon is
 * the group's, never the sender's face. Reply / Mark as Read / Mute are
 * expo-notifications response intents, so their result reaches the JS listener
 * that already handles taps (reply text included).
 *
 * The tap plumbing is expo-notifications' own response intent, so the JS side
 * keeps receiving `/chat/[id]` taps through the listener it already has.
 */
class MessageNotificationService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    val title = data["title"]?.trim().orEmpty()
    val body = data["body"]?.trim().orEmpty()
    if (title.isEmpty() && body.isEmpty()) {
      Log.d(TAG, "dropping a message with no banner text")
      return
    }

    // While the app is on screen the in-app notice already announced this
    // message; a second banner over the conversation would just be noise.
    if (isAppForeground()) return

    val chatId = data["chat_id"]
    val senderName = data["sender_name"]?.trim().orEmpty()
    val senderId = data["sender_id"]
    val text = data["text"]?.trim().orEmpty().ifEmpty { body }
    val timestamp = data["timestamp"]?.toLongOrNull() ?: System.currentTimeMillis()
    val isGroup = data["is_group"] == "true"

    val chatAvatar = data["avatar"]?.let(::fetchBitmap)
    val senderAvatar = data["sender_avatar"]?.let(::fetchBitmap)
    // A group shows the group's icon; only a 1:1 prefers the sender's face.
    val avatar = conversationAvatar(isGroup, chatAvatar, senderAvatar)
    val personIcon = senderIcon(isGroup, chatAvatar, senderAvatar)
    val picture = data["picture"]?.let(::fetchBitmap)

    val expo = expoNotification(message, chatId)
    val builder = NotificationCompat.Builder(this, ensureChannel(this))
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(title.ifEmpty { "ppipac" })
      .setContentText(body)
      .setWhen(timestamp)
      .setShowWhen(true)
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setGroup(GROUP_KEY)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)

    if (avatar != null) {
      builder.setLargeIcon(avatar)
    }

    if (senderName.isNotEmpty()) {
      val person = Person.Builder()
        .setName(senderName)
        .setKey(senderId ?: senderName)
        .apply { if (personIcon != null) setIcon(IconCompat.createWithBitmap(personIcon)) }
        .build()
      val style = NotificationCompat.MessagingStyle(
        Person.Builder().setName("You").setKey("me").build(),
      )
        .addMessage(text, timestamp, person)
      // In a 1:1 the conversation title is the sender's own name; printing it
      // above the bubble would just repeat it. Groups keep their name.
      if (title.isNotEmpty() && !title.equals(senderName, ignoreCase = true)) {
        style.setConversationTitle(title)
      }
      builder.setStyle(style)
    } else if (picture != null) {
      // No sender information (an old server or a silent payload): keep the
      // promoted attachment picture instead of an empty conversation header.
      builder.setStyle(NotificationCompat.BigPictureStyle().bigPicture(picture))
    } else {
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(body))
    }

    if (expo != null) {
      responseIntent(
        expo,
        NotificationAction(NotificationResponse.DEFAULT_ACTION_IDENTIFIER, null, true),
      )?.let(builder::setContentIntent)
      if (chatId != null) {
        replyAction(expo)?.let(builder::addAction)
        buttonAction(expo, ACTION_MARK_READ, "Mark as Read")?.let(builder::addAction)
        buttonAction(expo, ACTION_MUTE, "Mute")?.let(builder::addAction)
      }
    }

    if (chatId != null) {
      builder.setDeleteIntent(deleteIntent(chatId))
    }

    // One tag per chat: a new message replaces the banner for that
    // conversation instead of stacking, and the grouping chevron still works.
    val tag = chatId ?: message.messageId
    try {
      NotificationManagerCompat.from(this).notify(tag, CHILD_ID, builder.build())
    } catch (error: SecurityException) {
      // The permission was revoked; nothing to show and nothing to crash.
      Log.w(TAG, "could not post the banner", error)
      return
    }
    if (chatId != null) {
      rememberLine(this, chatId, title.ifEmpty { senderName.ifEmpty { "ppipac" } }, text)
      updateSummary(this)
    }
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
  private fun replyAction(notification: ExpoNotification): NotificationCompat.Action? {
    val intent = responseIntent(
      notification,
      TextInputNotificationAction(ACTION_REPLY, "Reply", true, "Message"),
    ) ?: return null
    val remoteInput = RemoteInput.Builder(USER_TEXT_KEY).setLabel("Reply").build()
    return NotificationCompat.Action.Builder(applicationInfo.icon, "Reply", intent)
      .addRemoteInput(remoteInput)
      .setAllowGeneratedReplies(true)
      .build()
  }

  /**
   * A plain button. `opensAppToForeground` is true: the work needs the vault
   * and the API, so the honest fallback is to open the app with the action
   * (JS then marks read / mutes), rather than pretend it happened in the
   * background.
   */
  private fun buttonAction(
    notification: ExpoNotification,
    identifier: String,
    label: String,
  ): NotificationCompat.Action? {
    val intent = responseIntent(notification, NotificationAction(identifier, label, true))
      ?: return null
    return NotificationCompat.Action.Builder(applicationInfo.icon, label, intent).build()
  }

  private fun deleteIntent(chatId: String): PendingIntent = PendingIntent.getBroadcast(
    this,
    chatId.hashCode(),
    Intent(this, NotificationDeleteReceiver::class.java).putExtra(EXTRA_CHAT_ID, chatId),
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

  private fun isAppForeground(): Boolean {
    val manager = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
    val pid = Process.myPid()
    return manager.runningAppProcesses?.any { process ->
      process.pid == pid &&
        process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    } == true
  }
}

/**
 * Removes a conversation from the group summary when its banner is swiped
 * away, so the collapsed bundle does not keep a line that is already gone.
 */
class NotificationDeleteReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val chatId = intent.getStringExtra(EXTRA_CHAT_ID) ?: return
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .remove(LINE_PREFIX + chatId)
      .apply()
    updateSummary(context)
  }
}

/**
 * The conversation icon (left of the banner). In a group it is always the
 * chat's own photo -- never a member's face -- and in a 1:1 the sender is the
 * conversation, so the sender photo wins with the chat photo as fallback.
 */
internal fun conversationAvatar(isGroup: Boolean, chat: Bitmap?, sender: Bitmap?): Bitmap? =
  if (isGroup) chat else sender ?: chat

/**
 * The face next to one message bubble. A group already shows its own icon as
 * the conversation icon, so a bubble keeps only the sender's name; a 1:1
 * repeats the sender photo shown on the left.
 */
internal fun senderIcon(isGroup: Boolean, chat: Bitmap?, sender: Bitmap?): Bitmap? =
  if (isGroup) null else sender ?: chat

/**
 * Create the message channel once. A missing `res/raw/blub` (the plugin could
 * not copy it) falls back to the system default sound instead of crashing.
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
    setSound(
      soundUri(context),
      AudioAttributes.Builder()
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
        .build(),
    )
    enableVibration(true)
    vibrationPattern = longArrayOf(0, 180, 120, 180)
    enableLights(true)
    lightColor = 0xFFC9A227.toInt()
  }
  manager.createNotificationChannel(channel)
  return CHANNEL_ID
}

private fun soundUri(context: Context): Uri {
  val resource = context.resources.getIdentifier(SOUND_NAME, "raw", context.packageName)
  return if (resource != 0) {
    Uri.parse("android.resource://${context.packageName}/$resource")
  } else {
    Settings.System.DEFAULT_NOTIFICATION_URI
  }
}

/** Remember the newest line per conversation for the collapsed summary. */
private fun rememberLine(context: Context, chatId: String, title: String, text: String) {
  val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  val now = System.currentTimeMillis()
  val editor = prefs.edit()
  for ((key, value) in prefs.all) {
    if (key.startsWith(LINE_PREFIX) && lineAge(value) > LINE_TTL_MS) editor.remove(key)
  }
  val line = JSONObject().put("at", now).put("title", title).put("text", text)
  editor.putString(LINE_PREFIX + chatId, line.toString()).apply()
}

private fun lineAge(value: Any?): Long {
  return try {
    System.currentTimeMillis() - JSONObject(value as String).optLong("at")
  } catch (error: Exception) {
    Long.MAX_VALUE
  }
}

/** The summary row of the group: one line per conversation, newest first. */
private fun updateSummary(context: Context) {
  val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  val lines = prefs.all
    .filterKeys { it.startsWith(LINE_PREFIX) }
    .mapNotNull { (_, value) ->
      try {
        val line = JSONObject(value as String)
        if (System.currentTimeMillis() - line.optLong("at") > LINE_TTL_MS) return@mapNotNull null
        line.optLong("at") to "${line.optString("title")}: ${line.optString("text")}"
      } catch (error: Exception) {
        null
      }
    }
    .sortedByDescending { it.first }
    .take(MAX_SUMMARY_LINES)
    .map { it.second }

  val manager = NotificationManagerCompat.from(context)
  if (lines.isEmpty()) {
    manager.cancel(SUMMARY_TAG, SUMMARY_ID)
    return
  }
  val inbox = NotificationCompat.InboxStyle().setBigContentTitle("ppipac")
  lines.forEach(inbox::addLine)
  val builder = NotificationCompat.Builder(context, ensureChannel(context))
    .setSmallIcon(context.applicationInfo.icon)
    .setContentTitle("ppipac")
    .setContentText(lines.first())
    .setStyle(inbox)
    .setGroup(GROUP_KEY)
    .setGroupSummary(true)
    .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
    .setAutoCancel(true)
  summaryIntent(context)?.let(builder::setContentIntent)
  try {
    manager.notify(SUMMARY_TAG, SUMMARY_ID, builder.build())
  } catch (error: SecurityException) {
    Log.w(TAG, "could not post the group summary", error)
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
