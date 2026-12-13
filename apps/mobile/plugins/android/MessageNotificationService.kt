//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.mobile.push

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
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
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.NotificationResponse
import expo.modules.notifications.notifications.model.RemoteNotificationContent
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.notifications.model.Notification as ExpoNotification
import java.net.HttpURLConnection
import java.net.URL
import java.util.Date

/**
 * Builds message banners in the shade.
 *
 * The server sends data-only messages, so nothing is drawn by the Firebase SDK
 * before we get here. That is what makes two pictures possible: the chat photo
 * is the **large icon** (Android 12+ paints it on the left) and an image
 * attachment is a **promoted big picture** (`BigPictureStyle.bigPicture`, the
 * right-hand thumbnail). A declarative FCM `notification.image` can only ever
 * be one bitmap, painted as both by the SDK.
 *
 * The tap plumbing is expo-notifications' own response intent, so the JS side
 * keeps receiving `/chat/[id]` taps through the listener it already has.
 */
class MessageNotificationService : FirebaseMessagingService() {
  companion object {
    private const val TAG = "ppipac-push"

    /** Versioned because a channel's sound cannot be changed after creation. */
    const val CHANNEL_ID = "messages-v2"

    /** `res/raw/blub`, copied by `plugins/with-message-notifications.js`. */
    private const val SOUND_NAME = "blub"
    private const val IMAGE_TIMEOUT_MS = 3000
    private const val MAX_IMAGE_EDGE = 512
    private const val MAX_IMAGE_BYTES = 8 * 1024 * 1024
  }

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
    val avatar = data["avatar"]?.let(::fetchBitmap)
    val picture = data["picture"]?.let(::fetchBitmap)

    val builder = NotificationCompat.Builder(this, ensureChannel())
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(title.ifEmpty { "ppipac" })
      .setContentText(body)
      .setWhen(System.currentTimeMillis())
      .setShowWhen(true)
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)

    if (avatar != null) {
      builder.setLargeIcon(avatar)
    }
    if (picture != null) {
      // Large icon left, promoted picture right — the layout a normal Android
      // 12+ banner uses for a chat with an image attached. The picture still
      // lands in the right-hand slot when the chat has no photo of its own.
      builder.setStyle(NotificationCompat.BigPictureStyle().bigPicture(picture))
    } else {
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(body))
    }

    tapIntent(message, chatId)?.let(builder::setContentIntent)

    // One tag per chat: a new message replaces the banner for that
    // conversation instead of stacking, and the grouping chevron still works.
    val tag = chatId ?: message.messageId
    val id = (tag ?: "ppipac").hashCode()
    try {
      NotificationManagerCompat.from(this).notify(tag, id, builder.build())
    } catch (error: SecurityException) {
      // The permission was revoked; nothing to show and nothing to crash.
      Log.w(TAG, "could not post the banner", error)
    }
  }

  /**
   * The intent expo-notifications itself would attach: a tap arrives in JS as a
   * notification response, with the FCM data (including `chat_id`) intact.
   */
  private fun tapIntent(message: RemoteMessage, chatId: String?): PendingIntent? = try {
    val content = RemoteNotificationContent(message)
    val request = NotificationRequest(
      chatId ?: message.messageId ?: CHANNEL_ID,
      content,
      FirebaseNotificationTrigger(message),
    )
    val notification = ExpoNotification(request, Date())
    val action = NotificationAction(
      NotificationResponse.DEFAULT_ACTION_IDENTIFIER,
      null,
      true,
    )
    NotificationsService.createNotificationResponseIntent(this, notification, action)
  } catch (error: Throwable) {
    // A banner without a tap target is still better than no banner.
    Log.w(TAG, "could not build the tap intent", error)
    null
  }

  /**
   * Create the message channel once. A missing `res/raw/blub` (the plugin could
   * not copy it) falls back to the system default sound instead of crashing.
   */
  private fun ensureChannel(): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return CHANNEL_ID
    val manager = getSystemService(NotificationManager::class.java) ?: return CHANNEL_ID
    val sound = soundUri()
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Messages",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "New messages in ppipac conversations"
      setSound(
        sound,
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

  private fun soundUri(): Uri {
    val resource = resources.getIdentifier(SOUND_NAME, "raw", packageName)
    return if (resource != 0) {
      Uri.parse("android.resource://$packageName/$resource")
    } else {
      Settings.System.DEFAULT_NOTIFICATION_URI
    }
  }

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
