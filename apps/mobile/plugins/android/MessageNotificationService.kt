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
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Parcel
import android.os.Parcelable
import android.os.Process
import android.util.Base64
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.FileProvider
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.PathParser
import androidx.core.graphics.drawable.IconCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.ppipac.mobile.notifications.AVATAR_NEGATIVE_CACHE_TTL_MS
import dev.ppipac.mobile.notifications.AvatarNegativeCache
import dev.ppipac.mobile.notifications.NotificationLogic
import dev.ppipac.mobile.notifications.NotificationStore
import dev.ppipac.mobile.notifications.PendingPushMessage
import dev.ppipac.mobile.notifications.ReplyConfirmation
import dev.ppipac.mobile.notifications.ThreadLine
import dev.ppipac.mobile.sms.SmsSync
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.NotificationResponse
import expo.modules.notifications.notifications.model.RemoteNotificationContent
import expo.modules.notifications.notifications.model.TextInputNotificationAction
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.notifications.model.Notification as ExpoNotification
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Date
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

private const val TAG = "ppipac-push"

/** Versioned because a channel's sound cannot be changed after creation. */
private const val CHANNEL_ID = "messages-v3"

/** Background image fetch limits; never block onMessageReceived on the network. */
private const val IMAGE_CONNECT_TIMEOUT_MS = 4000
private const val IMAGE_READ_TIMEOUT_MS = 12000
private const val MAX_REDIRECTS = 3
private const val MAX_IMAGE_EDGE = 512
private const val MAX_AVATAR_BYTES = 1024 * 1024
private const val MAX_IMAGE_BYTES = 8 * 1024 * 1024

/** On-disk avatar cache (shared with SystemUI only through notification bitmaps). */
private const val AVATAR_CACHE_DIR = "notif-avatars"
private const val AVATAR_CACHE_URL_PREFIX = "url-"
private const val AVATAR_CACHE_CHAT_PREFIX = "chat-"
private const val AVATAR_CACHE_SENDER_PREFIX = "sender-"
private const val AVATAR_CACHE_MAX_FILES = 128
private const val AVATAR_CACHE_TTL_MS = 7L * 24 * 60 * 60 * 1000
private const val AVATAR_NEGATIVE_TTL_MS = AVATAR_NEGATIVE_CACHE_TTL_MS
private const val MAX_DISK_AVATAR_BYTES = 2 * 1024 * 1024
private const val AVATAR_WORKERS = 4

/** Private cache folder shared with SystemUI through the notification provider. */
private const val PREVIEW_CACHE_DIR = "notifications"
private const val PREVIEW_MIME = "image/jpeg"
private const val PREVIEW_JPEG_QUALITY = 84
private const val MAX_PREVIEW_FILES = 128
private const val PREVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000L
private const val SYSTEM_UI_PACKAGE = "com.android.systemui"

/**
 * Action identifiers the JS side matches on. They are not expo's category
 * identifiers: this service builds the buttons itself, expo only delivers the
 * response back to `addNotificationResponseReceivedListener`.
 */
private const val ACTION_REPLY = "ppipac-reply"
private const val ACTION_MARK_READ = "ppipac-mark-read"
private const val ACTION_MUTE = "ppipac-mute"
/** Vector drawables bundled by `plugins/with-message-notifications.js`. */
private const val INSTAGRAM_ICON = "ic_notification_instagram"

private const val ACTION_MARK_ALL_READ = "ppipac-mark-all-read"

/**
 * expo-notifications reads inline reply text from exactly this key
 * (`NotificationsService.USER_TEXT_RESPONSE_KEY`); any other name arrives in
 * JS as an empty `userText`.
 */
private const val USER_TEXT_KEY = "userTextResponse"

/** How long the "sent" confirmation replaces a replied banner to end SystemUI's spinner. */
private const val REPLY_CONFIRM_TIMEOUT_MS = 1000L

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
/** Persisted builder inputs so an async avatar can silently re-render a banner. */
private const val BANNER_STATE_PREFIX = "banner."
private const val MAX_BANNER_STATES = 48
/** Last signed avatar URL per `chatId + senderId`, seeded by pushes. */
private const val SENDER_AVATAR_URL_PREFIX = "sender-url."
private const val MAX_SENDER_AVATAR_URLS = 64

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
private const val EXTRA_BANNER_TOKEN = "banner_token"
private const val EXTRA_REPLY_TOKEN = "reply_token"

/** Carried in the notification data so the JS response can resolve its reply. */
private const val REPLY_TOKEN_DATA_KEY = "ppipac_reply_token"

/** A cached notification preview: the FileProvider URI and its backing file. */
private data class NotificationPreview(val uri: Uri, val file: File)

/**
 * Everything needed to rebuild one banner when a slower avatar or attachment
 * image arrives. Stored per notification tag so the background fetch can post
 * a silent update to the exact same `(tag, id)` slot.
 */
private data class BannerState(
  val tag: String,
  val chatId: String?,
  val title: String,
  val text: String,
  val senderName: String,
  val senderId: String,
  val senderAvatar: String?,
  val chatAvatar: String?,
  val source: String,
  val timestamp: Long,
  val isGroup: Boolean,
  val unread: Int?,
  val pictureUrl: String?,
  val replyToken: String,
  val bannerToken: Long,
  val slot: Long,
  val expoBase64: String?,
)

/**
 * The conversation icon URL. A group keeps its own photo; a direct chat
 * prefers the sender, whose photo is the chat, and falls back to the chat
 * photo when the payload has no separate sender photo.
 */
internal fun conversationAvatarUrl(
  isGroup: Boolean,
  chatAvatar: String?,
  senderAvatar: String?,
): String? = NotificationLogic.conversationAvatarUrl(isGroup, chatAvatar, senderAvatar)

/**
 * The face on one MessagingStyle sender row, shared by 1:1 and group banners.
 *
 * A group row uses only that sender's own face (never the group icon). A 1:1
 * row is the contact itself, so when the payload has no separate sender photo
 * (a ppipac-to-ppipac room, or a non-WhatsApp network whose avatar route is
 * WhatsApp-only) the chat photo gives the row the same face instead of an
 * empty slot.
 */
internal fun senderRowAvatar(
  isGroup: Boolean,
  senderAvatar: String?,
  chatAvatar: String?,
): String = NotificationLogic.senderRowAvatarUrl(isGroup, senderAvatar, chatAvatar)

/** The sender name printed above one message row. */
internal fun senderRowName(senderName: String?, conversationTitle: String): String =
  senderName?.trim().orEmpty().ifEmpty { conversationTitle }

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

    // Native SMS sync wake-ups: the server sends no banner payload for these.
    // The module's sync worker talks to the same API and returns immediately,
    // so every other push type below behaves exactly as before.
    val pushType = data["type"]?.trim()?.lowercase()
    if (pushType == "sms.command" || pushType == "sms.sync") {
      SmsSync.handlePush(this, pushType)
      return
    }

    val chatId = data["chat_id"]
    if (data["muted"] == "true") {
      // A muted chat must leave neither a banner nor stored history behind.
      // The server normally suppresses these before FCM; this guards a race
      // or a payload that already carries the flag.
      if (chatId != null) {
        ReplyConfirmation.invalidateBanner(this, chatId)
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

    val senderName = data["sender_name"]?.trim().orEmpty()
    val senderId = data["sender_id"]?.trim().orEmpty()
    val kind = data["kind"]?.trim()?.lowercase().orEmpty()
    // WhatsApp says "<sender>: sent a poll" rather than reading out the poll
    // question. Prefer the server's kind field so an older payload can never
    // leak the question or options into the shade.
    val text = if (kind == "poll") {
      "sent a poll"
    } else {
      data["text"]?.trim().orEmpty().ifEmpty { body }
    }
    val timestamp = data["timestamp"]?.toLongOrNull() ?: System.currentTimeMillis()
    val isGroup = data["is_group"] == "true"
    val rawSenderAvatar = data["sender_avatar"]?.trim()?.ifEmpty { null }
    val chatAvatar = data["avatar"]?.trim()?.ifEmpty { null }
    // A direct chat's sender is the conversation itself, so the chat photo is
    // a valid fallback when the payload omits sender_avatar. A group row must
    // never borrow the group icon as one member's face.
    val senderAvatar = rawSenderAvatar ?: if (!isGroup) chatAvatar else null
    val pictureUrl = data["picture"]?.trim()?.ifEmpty { null }
    // A fresh push invalidates any recent fetch failure for these URLs so the
    // newest avatar is retried immediately instead of staying behind a stale
    // negative-cache entry.
    AssetLoader.clearNegativeForUrls(listOf(rawSenderAvatar, senderAvatar, chatAvatar, pictureUrl))
    if (chatId != null && senderAvatar != null) {
      NotificationLogic.senderAvatarCacheKey(chatId, senderId, senderName)?.let { key ->
        rememberSenderAvatarUrl(this, key, senderAvatar)
      }
    }
    val source = data["source"]?.trim()?.lowercase().orEmpty()
    val unread = data["unread"]?.toIntOrNull()?.takeIf { it > 0 }
    val dataMessageId = data["message_id"]?.trim().orEmpty()
    val conversationTitle = title.ifEmpty { senderName.ifEmpty { "ppipac" } }

    // Keep the push payload even while the app is foregrounded: JS consumes
    // it to seed a chat cache after a killed-app cold start (idempotent via
    // message_id). Muted chats are dropped above.
    if (chatId != null) {
      val media = NotificationLogic.parseMediaMetadata(data)
      NotificationStore.recordPendingPush(
        this,
        PendingPushMessage(
          chatId = chatId,
          messageId = dataMessageId.ifEmpty { message.messageId.orEmpty() },
          text = text,
          senderName = senderName,
          senderId = senderId,
          kind = kind,
          timestamp = timestamp,
          source = source,
          picture = pictureUrl.orEmpty(),
          avatar = chatAvatar.orEmpty(),
          senderAvatar = senderAvatar.orEmpty(),
          title = conversationTitle,
          isGroup = isGroup,
          unread = unread ?: 0,
          body = body,
          receivedAt = System.currentTimeMillis(),
          mediaId = media.mediaId,
          mediaKind = media.mediaKind,
          mediaMimeType = media.mediaMimeType,
          mediaSizeBytes = media.mediaSizeBytes,
          mediaWidth = media.mediaWidth,
          mediaHeight = media.mediaHeight,
          mediaDurationMs = media.mediaDurationMs,
          mediaFileName = media.mediaFileName,
          thumbnailAvailable = media.thumbnailAvailable,
        ),
      )
    }

    // While the app is on screen the in-app notice already announced this
    // message; a second banner over the conversation would just be noise.
    if (isAppForeground(this)) return

    // Allocate this banner's unique token and reply token before building its
    // action PendingIntents: the reply's ownership is captured here, never
    // inferred from "latest generation" when the user finally replies.
    val bannerToken = chatId?.let { ReplyConfirmation.allocateBannerToken(this, it) } ?: 0L
    val replyToken = if (chatId != null) UUID.randomUUID().toString() else ""
    val expo = expoNotification(
      if (chatId != null) withReplyToken(message, replyToken) else message,
      chatId,
    )
    val rowName = senderRowName(senderName, conversationTitle)
    val rowAvatar = senderRowAvatar(isGroup, senderAvatar, chatAvatar)
    if (chatId != null) {
      NotificationStore.appendIncoming(
        this,
        chatId,
        conversationTitle,
        rowName,
        senderId,
        rowAvatar,
        text,
        timestamp,
        isGroup,
        unread,
        messageId = dataMessageId,
      )
    }

    val tag = chatId ?: message.messageId ?: UUID.randomUUID().toString()
    val expoBase64 = expo?.let { marshalNotification(it) }
      ?.let { Base64.encodeToString(it, Base64.NO_WRAP) }
    val state = BannerState(
      tag = tag,
      chatId = chatId,
      title = conversationTitle,
      text = text,
      senderName = senderName,
      senderId = senderId,
      senderAvatar = senderAvatar,
      chatAvatar = chatAvatar,
      source = source,
      timestamp = timestamp,
      isGroup = isGroup,
      unread = unread,
      pictureUrl = pictureUrl,
      replyToken = replyToken,
      bannerToken = bannerToken,
      slot = 0L,
      expoBase64 = expoBase64,
    )

    if (!renderBanner(this, state, expo, initial = true)) return
    updateSummary(this, expo, chatId)
  }
}

/**
 * Build and post a banner from [state]. Avatars/pictures already cached in
 * memory or on disk are used immediately; anything missing is scheduled on
 * the worker instead of blocking onMessageReceived. When an image lands the
 * same `(tag, id)` slot is re-posted silently with the real photo.
 */
private fun renderBanner(
    context: Context,
    state: BannerState,
    expo: ExpoNotification?,
    initial: Boolean,
  ): Boolean {
    val chatId = state.chatId
    val pictureUrl = state.pictureUrl
    val thread = chatId?.let { readThreads(context)[it] }
    val conversationUrl = conversationAvatarUrl(state.isGroup, state.chatAvatar, state.senderAvatar)
    val cachedConversation = conversationUrl?.let { cachedAvatar(context, it) }
    val lastGood = chatId?.let { cachedLastGoodAvatar(context, it) }
    // Keep the last real photo for this chat visible while a new URL version
    // downloads, and across transient server/cache failures.
    val realPhoto = cachedConversation ?: lastGood
    if (chatId != null && cachedConversation != null && lastGood == null) {
      // A URL-cache hit from another chat must still seed this chat's last-good
      // fallback before the URL version changes or expires.
      AssetLoader.cacheLastGood(context, chatId, cachedConversation)
    }
    val photo = realPhoto ?: if (state.isGroup) groupGlyph() else null
    val conversationIcon = photo?.let { conversationAvatar(context, it, state.source) }
    val picture = pictureUrl?.let { cachedAvatar(context, it) }
    val missingConversationUrl = conversationUrl?.takeIf { cachedConversation == null }

    val tag = state.tag
    val conversationTitle = state.title
    val preview = if (
      thread != null &&
      picture != null &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
    ) {
      notificationPreviewUri(context, picture)
    } else {
      null
    }
    val previewUri = preview?.uri
    val latestLine = thread?.lines?.lastOrNull()
    val displayText = latestLine?.let { NotificationLogic.lineDisplayText(it) } ?: state.text
    val displayAt = latestLine?.at ?: state.timestamp

    val builder = NotificationCompat.Builder(context, ensureChannel(context))
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(conversationTitle)
      .setContentText(displayText)
      .setWhen(displayAt)
      .setShowWhen(true)
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setGroup(GROUP_KEY)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
    if (!initial) {
      // Silent in-place refresh: no new sound, vibration or heads-up.
      builder.setOnlyAlertOnce(true).setSilent(true)
    }

    if (conversationIcon != null) {
      builder.setLargeIcon(conversationIcon)
    }
    if (chatId != null) {
      // Android 11+ conversation notifications take the header avatar from
      // the dynamic shortcut with the same id. Only a real photo may become
      // the shortcut icon; the placeholder glyph must never stick there.
      if (realPhoto != null) {
        val shortcutIcon = IconCompat.createWithAdaptiveBitmap(
          shortcutBitmap(context, realPhoto, state.source),
        )
        publishConversationShortcut(context, chatId, conversationTitle, shortcutIcon)
      }
      builder.setShortcutId(chatId)
    }

    if (thread != null) {
      // One shared shape for 1:1 and groups, like Beeper's group card: the
      // conversation title above one sender row per message (face, bold name,
      // text). AndroidX leaves isGroupConversation null -> false on modern
      // targets, which makes MIUI render the compact 1:1 layout (no sender
      // row); forcing true matches Beeper's android.isGroupConversation=true
      // so direct chats get the same rows as groups.
      val style = NotificationCompat.MessagingStyle(
        Person.Builder().setName("You").setKey("me").build(),
      )
        .setConversationTitle(conversationTitle)
        .setGroupConversation(true)
      if (thread.unread > 0) builder.setNumber(thread.unread)
      for ((index, line) in thread.lines.withIndex()) {
        val person = if (line.isOutgoing) {
          Person.Builder().setName("You").setKey("me").build()
        } else {
          Person.Builder()
            .setName(line.sender)
            .setKey(line.senderId.ifEmpty { line.sender })
            .setImportant(true)
            .apply {
              val senderKey = NotificationLogic.senderAvatarCacheKey(
                chatId.orEmpty(),
                line.senderId,
                line.sender,
              )
              val rowUrl = NotificationLogic.senderRowAvatarUrlForLine(
                isGroup = thread.isGroup,
                lineAvatar = line.avatar,
                lineSenderId = line.senderId,
                chatAvatar = state.chatAvatar,
                latestSenderId = state.senderId,
                latestSenderAvatar = state.senderAvatar,
                persistedSenderAvatarUrl = senderKey?.let { cachedSenderAvatarUrl(context, it) },
              )
              var icon = if (rowUrl.isEmpty()) null else cachedAvatar(context, rowUrl)
              if (icon != null) {
                // Any URL cache hit also seeds this sender's URL-independent
                // fallback so a later `?v=` change never regresses to initials.
                if (senderKey != null) seedSenderLastGood(context, senderKey, icon)
              } else if (senderKey != null) {
                icon = cachedSenderLastGoodAvatar(context, senderKey)
              }
              if (icon != null) setIcon(IconCompat.createWithBitmap(circleBitmap(icon)))
            }
            .build()
        }
        val row = NotificationCompat.MessagingStyle.Message(
          NotificationLogic.lineDisplayText(line),
          line.at,
          person,
        )
        // Only the newest message gets the preview: one image per
        // notification, never a gallery of older attachments.
        if (index == thread.lines.lastIndex && previewUri != null && !line.isOutgoing) {
          row.setData(PREVIEW_MIME, previewUri)
        }
        style.addMessage(row)
      }
      if (picture != null && previewUri == null) {
        // Android < 9 has no platform MessagingStyle image, and a failed cache
        // or FileProvider write cannot render setData() either. Fall back to
        // the big picture, keeping the title and recent rows in the summary.
        val summary = thread.lines.joinToString("\n") { line ->
          summaryLine(conversationTitle, line)
        }
        builder.setStyle(
          NotificationCompat.BigPictureStyle()
            .bigPicture(picture)
            .setBigContentTitle(conversationTitle)
            .setSummaryText(summary),
        )
      } else {
        builder.setStyle(style)
      }
    } else if (picture != null) {
      // No conversation (an old server or a silent payload): keep the promoted
      // attachment picture instead of an empty conversation header.
      if (conversationIcon == null) builder.setLargeIcon(picture)
      builder.setStyle(
        NotificationCompat.BigPictureStyle()
          .bigPicture(picture)
          .setBigContentTitle(conversationTitle),
      )
    } else {
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(displayText))
    }

    val effectiveExpo = expo ?: decodeExpoNotification(state.expoBase64)
    if (effectiveExpo != null) {
      responseIntent(
        context,
        effectiveExpo,
        NotificationAction(NotificationResponse.DEFAULT_ACTION_IDENTIFIER, null, true),
      )?.let(builder::setContentIntent)
      if (chatId != null) {
        replyAction(context, effectiveExpo, chatId, state.bannerToken, state.replyToken)?.let(builder::addAction)
        actionButton(context, effectiveExpo, chatId, ACTION_MARK_READ, "Mark as Read", state.bannerToken)?.let(builder::addAction)
        actionButton(context, effectiveExpo, chatId, ACTION_MUTE, "Mute", state.bannerToken)?.let(builder::addAction)
      }
    }

    if (chatId != null) {
      builder.setDeleteIntent(deleteIntent(context, chatId))
    }

    // A silent re-post is only useful while the banner is still in the shade.
    if (!initial && !isBannerActive(context, state)) {
      preview?.let { discardPreview(context, it) }
      return false
    }

    // One tag per chat: a new message replaces the banner for that
    // conversation instead of stacking, and the history inside it grows.
    val notification = builder.build()
    var postedSlot = state.slot
    try {
      if (initial && chatId != null && state.bannerToken > 0L) {
        // Publish the banner generation atomically with the successful notify:
        // a delayed reply cleanup can never overwrite this banner, and a reply
        // starting concurrently sees either the old or the new banner in full.
        postedSlot = ReplyConfirmation.postBanner(context, chatId, state.bannerToken) {
          NotificationManagerCompat.from(context).notify(tag, CHILD_ID, notification)
        }
      } else {
        NotificationManagerCompat.from(context).notify(tag, CHILD_ID, notification)
      }
    } catch (error: SecurityException) {
      // The permission was revoked; nothing to show and nothing to crash.
      preview?.let { discardPreview(context, it) }
      Log.w(TAG, "could not post the banner", error)
      return false
    }

    // Every render - the first push as well as silent rebuilds after a reply,
    // history change or late image - schedules any still-missing assets. A
    // rebuild used to only re-post cached faces and leave missing rows stuck
    // on initials forever.
    if (initial) {
      saveBannerState(context, state.copy(slot = postedSlot))
    }
    val appContext = context.applicationContext
    val refresh = {
      refreshBannerAfterAssets(appContext, tag, chatId, state.bannerToken)
    }
    if (missingConversationUrl != null) {
      AssetLoader.load(
        appContext,
        missingConversationUrl,
        MAX_AVATAR_BYTES,
        lastGoodChatId = chatId,
        ignoreNegative = initial,
      ) { refresh() }
    }
    if (thread != null) {
      val rowNeeds = NotificationLogic.senderAvatarNeeds(
        chatId = chatId,
        isGroup = thread.isGroup,
        lines = thread.lines,
        chatAvatar = state.chatAvatar,
        urlCached = { url -> cachedAvatar(context, url) != null },
        senderLastGoodExists = { key -> cachedSenderLastGoodAvatar(context, key) != null },
        latestSenderId = state.senderId,
        latestSenderAvatar = state.senderAvatar,
        persistedSenderAvatarUrl = { key -> cachedSenderAvatarUrl(context, key) },
      )
      for (need in rowNeeds) {
        AssetLoader.load(
          appContext,
          need.url,
          MAX_AVATAR_BYTES,
          lastGoodChatId = null,
          lastGoodSenderKey = need.cacheKey,
          ignoreNegative = initial,
        ) { refresh() }
      }
    }
    if (pictureUrl != null && picture == null) {
      AssetLoader.load(
        appContext,
        pictureUrl,
        MAX_IMAGE_BYTES,
        lastGoodChatId = null,
        ignoreNegative = initial,
      ) { refresh() }
    }
    return true
  }

  /**
   * Called on the main looper after one avatar/picture finished downloading.
   * Re-renders the banner only while its generation and slot still own the
   * conversation and the notification is still in the shade.
   */
  private fun refreshBannerAfterAssets(
    context: Context,
    tag: String,
    chatId: String?,
    bannerToken: Long,
  ) {
    val state = readBannerState(context, tag) ?: return
    if (state.chatId != chatId || state.bannerToken != bannerToken) return
    val update = {
      if (isBannerActive(context, state)) {
        val rendered = renderBanner(context, state, expo = null, initial = false)
        if (rendered) updateSummary(context)
      }
    }
    if (chatId != null && bannerToken > 0L) {
      ReplyConfirmation.updateBannerIfCurrent(
        context,
        chatId,
        bannerToken,
        state.slot,
      ) { update() }
    } else {
      update()
    }
  }

  /** True while `(tag, CHILD_ID)` is still shown; skip updates after dismissal. */
  private fun isBannerActive(context: Context, state: BannerState): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    val active = try {
      manager.activeNotifications
    } catch (error: Exception) {
      null
    } ?: return false
    if (active.any { it.tag == state.tag && it.id == CHILD_ID }) return true
    // Some OEM builds briefly report an empty list for the app's own active
    // notifications while the banner state/token is still current. Treat only
    // that empty-list case as "query unavailable" so the real photo can still
    // replace initials; a non-empty list without our slot means dismissed.
    return active.isEmpty() && state.chatId != null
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
    context: Context,
    notification: ExpoNotification,
    action: NotificationAction,
  ): PendingIntent? = try {
    NotificationsService.createNotificationResponseIntent(context, notification, action)
  } catch (error: Throwable) {
    Log.w(TAG, "could not build the response intent", error)
    null
  }

  /** Inline reply: the system collects the text into [USER_TEXT_KEY]. */
  private fun replyAction(
    context: Context,
    notification: ExpoNotification,
    chatId: String,
    bannerToken: Long,
    replyToken: String,
  ): NotificationCompat.Action? {
    val pending = actionPendingIntent(
      context,
      notification,
      chatId,
      ACTION_REPLY,
      mutable = true,
      bannerToken = bannerToken,
      replyToken = replyToken,
    ) ?: return null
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
    bannerToken: Long,
  ): NotificationCompat.Action? {
    val pending = actionPendingIntent(
      context,
      notification,
      chatId,
      identifier,
      bannerToken = bannerToken,
    ) ?: return null
    return NotificationCompat.Action.Builder(context.applicationInfo.icon, label, pending).build()
  }

  private fun deleteIntent(context: Context, chatId: String): PendingIntent = PendingIntent.getBroadcast(
    context,
    chatId.hashCode(),
    Intent(context, NotificationDeleteReceiver::class.java).apply {
      // The data URI keeps two chats with colliding hash codes apart.
      data = Uri.parse("ppipac://notification/$chatId/delete")
      putExtra(EXTRA_CHAT_ID, chatId)
    },
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

/* ------------------------------------------------------- async image loader */

private class FetchOutcome(val bitmap: Bitmap?, val retryable: Boolean)

private class AssetFetchJob(
  val context: Context,
  val url: String,
  val maxBytes: Int,
) {
  val lastGoodChatIds = LinkedHashSet<String>()
  val lastGoodSenderKeys = LinkedHashSet<String>()
  val callbacks = ArrayList<() -> Unit>()
  @Volatile var running: Boolean = false
  @Volatile var deferredDone: Int = 0
  @Volatile var pendingDeferred: Runnable? = null
}

/**
 * Bounded background loader for avatars and attachment thumbnails. Requests
 * for the same URL coalesce onto one fetch; transient failures get one retry
 * with backoff; non-2xx responses, non-images and bad redirects fall back to
 * whatever cached/placeholder art the banner already shows. There is a short
 * in-memory negative cache so repeated banners do not hammer a 404 route.
 */
private object AssetLoader {
  private val LOCK = Any()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val executor: ExecutorService = Executors.newFixedThreadPool(AVATAR_WORKERS) { runnable ->
    java.lang.Thread(runnable, "ppipac-notification-image").apply { isDaemon = true }
  }
  private val inFlight = HashMap<String, AssetFetchJob>()
  private val negativeCache = AvatarNegativeCache(AVATAR_NEGATIVE_TTL_MS)

  /** Persist an already-loaded real conversation photo as this chat's fallback. */
  fun cacheLastGood(context: Context, chatId: String, bitmap: Bitmap) {
    val app = context.applicationContext
    synchronized(FACE_CACHE) { FACE_CACHE[LAST_GOOD_CACHE_PREFIX + chatId] = bitmap }
    executor.execute {
      writeAvatarFile(app, AVATAR_CACHE_CHAT_PREFIX, chatId, bitmap)
    }
  }

  /** Persist one sender's last-good face keyed by chat + sender identity. */
  fun cacheSenderLastGood(context: Context, senderKey: String, bitmap: Bitmap) {
    val app = context.applicationContext
    synchronized(FACE_CACHE) { FACE_CACHE[SENDER_LAST_GOOD_CACHE_PREFIX + senderKey] = bitmap }
    executor.execute {
      writeAvatarFile(app, AVATAR_CACHE_SENDER_PREFIX, senderKey, bitmap)
    }
  }

  /** Forget recent failures for URLs carried by a new push so they retry now. */
  fun clearNegativeForUrls(rawUrls: Collection<String?>) {
    val toRun = ArrayList<Pair<String, AssetFetchJob>>()
    synchronized(LOCK) {
      val urls = HashSet<String>()
      for (rawUrl in rawUrls) {
        val url = rawUrl?.trim().orEmpty()
        if (url.isEmpty()) continue
        urls.add(url)
        negativeCache.clear("$MAX_AVATAR_BYTES|$url")
        negativeCache.clear("$MAX_IMAGE_BYTES|$url")
      }
      if (urls.isEmpty()) return
      for ((key, job) in inFlight) {
        if (job.url.trim() !in urls) continue
        val pending = job.pendingDeferred
        if (pending != null && !job.running) {
          mainHandler.removeCallbacks(pending)
          job.pendingDeferred = null
          job.deferredDone = 0
          toRun.add(key to job)
        }
      }
    }
    for ((key, job) in toRun) {
      executor.execute { runJob(job, key) }
    }
  }

  fun load(
    context: Context,
    rawUrl: String,
    maxBytes: Int,
    lastGoodChatId: String?,
    lastGoodSenderKey: String? = null,
    ignoreNegative: Boolean = false,
    onAvailable: () -> Unit,
  ) {
    val url = rawUrl.trim()
    if (url.isEmpty()) return
    val app = context.applicationContext
    val jobKey = "$maxBytes|$url"
    val job = synchronized(LOCK) {
      val now = System.currentTimeMillis()
      if (ignoreNegative) negativeCache.clear(jobKey)
      if (negativeCache.isBlocked(jobKey, now)) return
      if (cachedFace(url) != null) {
        mainHandler.post {
          try {
            onAvailable()
          } catch (error: Exception) {
            Log.w(TAG, "avatar callback failed", error)
          }
        }
        return
      }
      val existing = inFlight[jobKey]
      if (existing != null) {
        if (lastGoodChatId != null) existing.lastGoodChatIds.add(lastGoodChatId)
        if (lastGoodSenderKey != null) existing.lastGoodSenderKeys.add(lastGoodSenderKey)
        existing.callbacks.add(onAvailable)
        return
      }
      val created = AssetFetchJob(app, url, maxBytes)
      if (lastGoodChatId != null) created.lastGoodChatIds.add(lastGoodChatId)
      if (lastGoodSenderKey != null) created.lastGoodSenderKeys.add(lastGoodSenderKey)
      created.callbacks.add(onAvailable)
      inFlight[jobKey] = created
      created
    }
    executor.execute { runJob(job, jobKey) }
  }

  private fun runJob(job: AssetFetchJob, jobKey: String) {
    synchronized(LOCK) {
      if (inFlight[jobKey] !== job) return
      if (job.running) return
      job.running = true
    }
    val outcome = try {
      fetchBitmapWithRetry(job.url, job.maxBytes)
    } catch (error: Exception) {
      Log.w(TAG, "could not download a notification image", error)
      FetchOutcome(null, retryable = true)
    }
    val bitmap = outcome.bitmap
    var callbacks: List<() -> Unit> = emptyList()
    if (bitmap != null) {
      rememberFace(job.url, bitmap)
      writeAvatarFile(job.context, AVATAR_CACHE_URL_PREFIX, job.url, bitmap)
      for (chatId in job.lastGoodChatIds) {
        rememberLastGoodAvatar(job.context, chatId, bitmap)
      }
      for (senderKey in job.lastGoodSenderKeys) {
        rememberSenderLastGoodAvatar(job.context, senderKey, bitmap)
      }
      callbacks = synchronized(LOCK) {
        if (inFlight[jobKey] === job) inFlight.remove(jobKey)
        job.running = false
        job.pendingDeferred?.let { mainHandler.removeCallbacks(it) }
        job.pendingDeferred = null
        negativeCache.clear(jobKey)
        val pendingCallbacks = job.callbacks.toList()
        job.callbacks.clear()
        pendingCallbacks
      }
    } else if (NotificationLogic.shouldRetryAvatarLater(outcome.retryable, job.deferredDone)) {
      val delayMs = NotificationLogic.avatarDeferredRetryDelayMs(job.deferredDone)
      val delayed = Runnable {
        synchronized(LOCK) {
          if (inFlight[jobKey] !== job) return@Runnable
          job.pendingDeferred = null
        }
        executor.execute { runJob(job, jobKey) }
      }
      synchronized(LOCK) {
        if (inFlight[jobKey] !== job) return
        job.running = false
        job.deferredDone++
        job.pendingDeferred = delayed
        mainHandler.postDelayed(delayed, delayMs)
      }
      return
    } else {
      synchronized(LOCK) {
        if (inFlight[jobKey] === job) inFlight.remove(jobKey)
        job.running = false
        job.pendingDeferred = null
        negativeCache.markFailed(
          jobKey,
          ttl = NotificationLogic.avatarNegativeTtlMs(outcome.retryable),
        )
      }
    }
    if (callbacks.isNotEmpty()) {
      mainHandler.post {
        for (callback in callbacks) {
          try {
            callback()
          } catch (error: Exception) {
            Log.w(TAG, "avatar callback failed", error)
          }
        }
      }
    }
  }

  private fun fetchBitmapWithRetry(url: String, maxBytes: Int): FetchOutcome {
    var retriesDone = 0
    while (true) {
      val outcome = fetchBitmapOnce(url, maxBytes)
      if (outcome.bitmap != null) return outcome
      if (!NotificationLogic.shouldRetryAvatar(outcome.retryable, retriesDone)) return outcome
      val delayMs = NotificationLogic.avatarRetryDelayMs(retriesDone)
      retriesDone++
      try {
        java.lang.Thread.sleep(delayMs)
      } catch (error: InterruptedException) {
        java.lang.Thread.currentThread().interrupt()
        return FetchOutcome(null, retryable = true)
      }
    }
  }

  private fun fetchBitmapOnce(url: String, maxBytes: Int): FetchOutcome {
    return try {
      var current = URL(url)
      var redirects = 0
      while (true) {
        if (!current.protocol.equals("https", ignoreCase = true)) {
          Log.w(TAG, "refusing a non-HTTPS notification image URL")
          return FetchOutcome(null, retryable = false)
        }
        val connection = current.openConnection() as? HttpURLConnection
          ?: return FetchOutcome(null, retryable = false)
        connection.connectTimeout = IMAGE_CONNECT_TIMEOUT_MS
        connection.readTimeout = IMAGE_READ_TIMEOUT_MS
        connection.instanceFollowRedirects = false
        connection.setRequestProperty("Accept", "image/*")
        connection.setRequestProperty("User-Agent", "ppipac-notifications")
        try {
          val code = connection.responseCode
          if (code in 300..399 && code != 304) {
            val location = connection.getHeaderField("Location")
            if (location.isNullOrBlank() || redirects >= MAX_REDIRECTS) {
              return FetchOutcome(null, retryable = false)
            }
            val next = URL(current, location)
            if (!next.protocol.equals("https", ignoreCase = true)) {
              return FetchOutcome(null, retryable = false)
            }
            current = next
            redirects++
            continue
          }
          if (code !in 200..299) {
            Log.d(TAG, "notification image returned HTTP $code for $url")
            val retryable = NotificationLogic.isRetryableImageStatus(code)
            return FetchOutcome(null, retryable)
          }
          val contentType = connection.contentType?.lowercase().orEmpty()
          if (
            contentType.startsWith("text/") ||
            contentType.contains("json") ||
            contentType.contains("html")
          ) {
            return FetchOutcome(null, retryable = false)
          }
          val declared = connection.contentLengthLong
          if (declared > maxBytes) return FetchOutcome(null, retryable = false)
          val bytes = connection.inputStream.use { readBounded(it, maxBytes) }
            ?: return FetchOutcome(null, retryable = false)
          val bitmap = decodeBitmap(bytes)
          return if (bitmap != null) {
            FetchOutcome(bitmap, retryable = false)
          } else {
            FetchOutcome(null, retryable = false)
          }
        } finally {
          connection.disconnect()
        }
      }
      FetchOutcome(null, retryable = false)
    } catch (error: java.net.MalformedURLException) {
      Log.w(TAG, "invalid notification image URL")
      FetchOutcome(null, retryable = false)
    } catch (error: Exception) {
      Log.w(TAG, "could not download a notification image", error)
      FetchOutcome(null, retryable = true)
    }
  }
}

/** Decode a bounded image and downscale it to at most [MAX_IMAGE_EDGE] px. */
private fun decodeBitmap(bytes: ByteArray): Bitmap? {
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
  if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
  var sample = 1
  while (bounds.outWidth / sample > MAX_IMAGE_EDGE || bounds.outHeight / sample > MAX_IMAGE_EDGE) {
    sample *= 2
  }
  val options = BitmapFactory.Options().apply { inSampleSize = sample }
  return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
}

/** Read at most [limit] bytes; anything larger is rejected before buffering. */
private fun readBounded(stream: java.io.InputStream, limit: Int): ByteArray? {
  val out = java.io.ByteArrayOutputStream()
  val buffer = ByteArray(16 * 1024)
  var total = 0
  while (true) {
    val read = stream.read(buffer)
    if (read < 0) break
    total += read
    if (total > limit) return null
    out.write(buffer, 0, read)
  }
  return out.toByteArray()
}

/** The fallback line for BigPictureStyle: sender prefix only when it differs. */
private fun summaryLine(conversationTitle: String, line: ThreadLine): String {
  val name = senderRowName(line.sender, conversationTitle)
  val text = NotificationLogic.lineDisplayText(line)
  return if (name.equals(conversationTitle, ignoreCase = true)) {
    text
  } else {
    "$name: $text"
  }
}

/**
 * Persist the decoded, <=512px preview as a JPEG in the private cache folder
 * declared by the cache-only FileProvider (`<cache-path
 * path="notifications/">`). Nothing outside our package can reach it except
 * SystemUI through the explicit read-only grant added below.
 */
private fun notificationPreviewUri(context: Context, bitmap: Bitmap): NotificationPreview? {
  var file: File? = null
  return try {
    val dir = File(context.cacheDir, PREVIEW_CACHE_DIR)
    if (!dir.exists() && !dir.mkdirs()) return null
    prunePreviewCache(context, dir, keep = MAX_PREVIEW_FILES - 1)
    val target = File(dir, "preview-${System.currentTimeMillis()}-${System.nanoTime()}.jpg")
    file = target
    val written = FileOutputStream(target).use { out ->
      bitmap.compress(Bitmap.CompressFormat.JPEG, PREVIEW_JPEG_QUALITY, out)
    }
    if (!written) {
      target.delete()
      return null
    }
    val uri = FileProvider.getUriForFile(
      context,
      "${context.packageName}.notificationmedia",
      target,
    )
    // FileProvider with exported=false is enough on AOSP, but MIUI/HyperOS and
    // some One UI builds only paint the message image when SystemUI holds an
    // explicit read grant. Read-only and SystemUI only. If the grant fails
    // (an exotic ROM with a renamed SystemUI), drop the file so the caller
    // uses the BigPictureStyle fallback instead of a broken URI.
    val granted = try {
      context.grantUriPermission(SYSTEM_UI_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      true
    } catch (error: Exception) {
      Log.w(TAG, "could not grant the preview to SystemUI", error)
      false
    }
    if (!granted) {
      target.delete()
      return null
    }
    NotificationPreview(uri, target)
  } catch (error: Exception) {
    file?.delete()
    Log.w(TAG, "could not cache the notification preview", error)
    null
  }
}

/** Keep the preview cache bounded; only our own generated JPEGs are touched. */
private fun prunePreviewCache(context: Context, dir: File, keep: Int) {
  val now = System.currentTimeMillis()
  val files = dir.listFiles()
    ?.filter { it.isFile && it.name.startsWith("preview-") && it.name.endsWith(".jpg") }
    ?.sortedByDescending { it.lastModified() }
    ?: return
  files.forEachIndexed { index, file ->
    if (index >= keep.coerceAtLeast(0) || now - file.lastModified() > PREVIEW_TTL_MS) {
      discardPreviewFile(context, file)
    }
  }
}

/** Delete one expired/pruned preview and revoke its SystemUI read grant. */
private fun discardPreviewFile(context: Context, file: File) {
  val uri = try {
    FileProvider.getUriForFile(context, "${context.packageName}.notificationmedia", file)
  } catch (error: Exception) {
    null
  }
  file.delete()
  if (uri != null) {
    try {
      context.revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    } catch (error: Exception) {
      Log.w(TAG, "could not revoke a preview grant", error)
    }
  }
}

/** Remove a preview that was never posted, including its read grant. */
private fun discardPreview(context: Context, preview: NotificationPreview) {
  preview.file.delete()
  try {
    context.revokeUriPermission(preview.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
  } catch (error: Exception) {
    Log.w(TAG, "could not revoke a preview grant", error)
  }
}

/* ------------------------------------------------------------ avatar art */

private const val FACE_CACHE_LIMIT = 64
private const val LAST_GOOD_CACHE_PREFIX = "last-good:"
private const val SENDER_LAST_GOOD_CACHE_PREFIX = "sender-last-good:"
private val AVATAR_DISK_LOCK = Any()
private const val HEX_DIGITS = "0123456789abcdef"
private const val PHONE_GLYPH_PATH =
  "M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 " +
    "1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 " +
    "0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 " +
    "3.57.11.35.03.74-.25 1.02l-2.2 2.2z"

private val FACE_CACHE = object : LinkedHashMap<String, Bitmap>(16, 0.75f, true) {
  override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap>?): Boolean =
    size > FACE_CACHE_LIMIT
}

private fun cachedFace(url: String): Bitmap? = synchronized(FACE_CACHE) { FACE_CACHE[url] }

private fun rememberFace(url: String, bitmap: Bitmap) {
  synchronized(FACE_CACHE) { FACE_CACHE[url] = bitmap }
}

/**
 * A URL's avatar bitmap: memory first, then the on-disk URL cache keyed by the
 * full URL (including any `?v=` token). Disk reads are bounded and cheap
 * enough to run synchronously while building a banner.
 */
private fun cachedAvatar(context: Context, url: String): Bitmap? {
  if (url.isEmpty()) return null
  cachedFace(url)?.let { return it }
  val file = avatarFile(context, AVATAR_CACHE_URL_PREFIX, url)
  val bitmap = readDiskBitmap(file) ?: return null
  rememberFace(url, bitmap)
  return bitmap
}

/** The last real conversation photo for [chatId], independent of URL version. */
private fun cachedLastGoodAvatar(context: Context, chatId: String): Bitmap? {
  val key = LAST_GOOD_CACHE_PREFIX + chatId
  synchronized(FACE_CACHE) { FACE_CACHE[key] }?.let { return it }
  val bitmap = readDiskBitmap(avatarFile(context, AVATAR_CACHE_CHAT_PREFIX, chatId))
    ?: return null
  synchronized(FACE_CACHE) { FACE_CACHE[key] = bitmap }
  return bitmap
}

private fun rememberLastGoodAvatar(context: Context, chatId: String, bitmap: Bitmap) {
  synchronized(FACE_CACHE) { FACE_CACHE[LAST_GOOD_CACHE_PREFIX + chatId] = bitmap }
  writeAvatarFile(context, AVATAR_CACHE_CHAT_PREFIX, chatId, bitmap)
}

/** One sender's last real face, independent of the URL's `?v=` token. */
private fun cachedSenderLastGoodAvatar(context: Context, senderKey: String): Bitmap? {
  val memoryKey = SENDER_LAST_GOOD_CACHE_PREFIX + senderKey
  synchronized(FACE_CACHE) { FACE_CACHE[memoryKey] }?.let { return it }
  val bitmap = readDiskBitmap(avatarFile(context, AVATAR_CACHE_SENDER_PREFIX, senderKey))
    ?: return null
  synchronized(FACE_CACHE) { FACE_CACHE[memoryKey] = bitmap }
  return bitmap
}

private fun rememberSenderLastGoodAvatar(
  context: Context,
  senderKey: String,
  bitmap: Bitmap,
) {
  synchronized(FACE_CACHE) { FACE_CACHE[SENDER_LAST_GOOD_CACHE_PREFIX + senderKey] = bitmap }
  writeAvatarFile(context, AVATAR_CACHE_SENDER_PREFIX, senderKey, bitmap)
}

/** Persist the latest signed sender-avatar URL for a `chatId + senderId` key. */
private fun rememberSenderAvatarUrl(context: Context, senderKey: String, url: String) {
  val trimmed = url.trim()
  if (senderKey.isEmpty() || trimmed.isEmpty()) return
  try {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val target = SENDER_AVATAR_URL_PREFIX + cacheKey(senderKey)
    val editor = prefs.edit().putString(target, trimmed)
    val existing = prefs.all.keys
      .filter { it.startsWith(SENDER_AVATAR_URL_PREFIX) && it != target }
    if (existing.size >= MAX_SENDER_AVATAR_URLS) {
      for (old in existing.take(existing.size - MAX_SENDER_AVATAR_URLS + 1)) {
        editor.remove(old)
      }
    }
    editor.apply()
  } catch (error: Exception) {
    Log.w(TAG, "could not persist a sender avatar URL", error)
  }
}

/** Last signed avatar URL seen for one sender, used to refetch empty stored lines. */
private fun cachedSenderAvatarUrl(context: Context, senderKey: String): String? {
  if (senderKey.isEmpty()) return null
  return try {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(SENDER_AVATAR_URL_PREFIX + cacheKey(senderKey), null)
      ?.trim()
      ?.ifEmpty { null }
  } catch (error: Exception) {
    null
  }
}

/** Seed the sender fallback when a URL-cache hit already produced the face. */
private fun seedSenderLastGood(context: Context, senderKey: String, bitmap: Bitmap) {
  val memoryKey = SENDER_LAST_GOOD_CACHE_PREFIX + senderKey
  val present = synchronized(FACE_CACHE) { FACE_CACHE.containsKey(memoryKey) }
  if (present) return
  val file = avatarFile(context, AVATAR_CACHE_SENDER_PREFIX, senderKey)
  val freshDisk = file.isFile &&
    System.currentTimeMillis() - file.lastModified() <= AVATAR_CACHE_TTL_MS
  if (freshDisk) {
    synchronized(FACE_CACHE) { FACE_CACHE[memoryKey] = bitmap }
    return
  }
  AssetLoader.cacheSenderLastGood(context, senderKey, bitmap)
}

private fun cacheKey(value: String): String {
  val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
  val out = StringBuilder(digest.size * 2)
  for (byte in digest) {
    val valueByte = byte.toInt() and 0xff
    out.append(HEX_DIGITS[valueByte ushr 4]).append(HEX_DIGITS[valueByte and 0x0f])
  }
  return out.toString()
}

private fun avatarFile(context: Context, prefix: String, key: String): File =
  File(File(context.cacheDir, AVATAR_CACHE_DIR), prefix + cacheKey(key) + ".png")

private fun readDiskBitmap(file: File): Bitmap? {
  return try {
    val bytes = synchronized(AVATAR_DISK_LOCK) {
      if (!file.isFile) return null
      val now = System.currentTimeMillis()
      if (now - file.lastModified() > AVATAR_CACHE_TTL_MS) {
        file.delete()
        return null
      }
      val length = file.length()
      if (length <= 0L || length > MAX_DISK_AVATAR_BYTES) return null
      val data = file.readBytes()
      if (data.isEmpty()) return null
      data
    }
    decodeBitmap(bytes)
  } catch (error: Exception) {
    Log.w(TAG, "could not read a cached avatar", error)
    null
  }
}

private fun writeAvatarFile(context: Context, prefix: String, key: String, bitmap: Bitmap) {
  try {
    val dir = File(context.cacheDir, AVATAR_CACHE_DIR)
    if (!dir.exists() && !dir.mkdirs()) return
    val target = File(dir, prefix + cacheKey(key) + ".png")
    val temp = File(dir, target.name + ".tmp-" + System.nanoTime())
    val written = FileOutputStream(temp).use { out ->
      val ok = bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
      out.flush()
      ok
    }
    if (!written) {
      temp.delete()
      return
    }
    synchronized(AVATAR_DISK_LOCK) {
      if (!temp.renameTo(target)) {
        target.delete()
        if (!temp.renameTo(target)) {
          temp.delete()
          return
        }
      }
      target.setLastModified(System.currentTimeMillis())
      pruneAvatarCache(dir)
    }
  } catch (error: Exception) {
    Log.w(TAG, "could not write the avatar cache", error)
  }
}

/** Cap the cache by count and age; only our own `url-`/`chat-`/`sender-` PNGs are touched. */
private fun pruneAvatarCache(dir: File) {
  val now = System.currentTimeMillis()
  val entries = dir.listFiles() ?: return
  for (file in entries) {
    if (file.isFile && file.name.contains(".tmp-") && now - file.lastModified() > 60 * 60 * 1000L) {
      file.delete()
    }
  }
  val files = entries
    .filter {
      it.isFile &&
        it.name.endsWith(".png") &&
        (
          it.name.startsWith(AVATAR_CACHE_URL_PREFIX) ||
            it.name.startsWith(AVATAR_CACHE_CHAT_PREFIX) ||
            it.name.startsWith(AVATAR_CACHE_SENDER_PREFIX)
          )
    }
    .sortedByDescending { it.lastModified() }
  files.forEachIndexed { index, file ->
    if (index >= AVATAR_CACHE_MAX_FILES || now - file.lastModified() > AVATAR_CACHE_TTL_MS) {
      file.delete()
    }
  }
}

private fun sourceBadgeColor(source: String): Int? = when (source) {
  "whatsapp" -> 0xFF25D366.toInt()
  "telegram" -> 0xFF229ED9.toInt()
  "discord" -> 0xFF5865F2.toInt()
  "slack" -> 0xFF4A154B.toInt()
  "matrix" -> 0xFF0DBD8B.toInt()
  "instagram" -> 0xFFE1306C.toInt()
  "facebook" -> 0xFF1877F2.toInt()
  else -> null
}

/** Center-crop `src` into the square at `(left, top, size)`. */
private fun drawCenterCrop(canvas: Canvas, src: Bitmap, left: Float, top: Float, size: Float) {
  val width = src.width.toFloat()
  val height = src.height.toFloat()
  if (width <= 0f || height <= 0f || size <= 0f) return
  val side = minOf(width, height)
  val sx = (width - side) / 2f
  val sy = (height - side) / 2f
  val source = Rect(
    sx.toInt(),
    sy.toInt(),
    (sx + side).toInt(),
    (sy + side).toInt(),
  )
  val target = RectF(left, top, left + size, top + size)
  canvas.drawBitmap(
    src,
    source,
    target,
    Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG),
  )
}

/** A real person's avatar as a circular bitmap for a Person row. */
private fun circleBitmap(src: Bitmap, size: Int = 160): Bitmap {
  val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(out)
  val clip = Path().apply {
    addCircle(size / 2f, size / 2f, size / 2f, Path.Direction.CW)
  }
  canvas.save()
  canvas.clipPath(clip)
  drawCenterCrop(canvas, src, 0f, 0f, size.toFloat())
  canvas.restore()
  return out
}

/** The conversation's large icon: rectangular crop masked into a circle. */
private fun conversationAvatar(context: Context, src: Bitmap, source: String): Bitmap {
  val size = 256
  val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(out)
  val radius = size / 2f
  val clip = Path().apply { addCircle(radius, radius, radius, Path.Direction.CW) }
  canvas.save()
  canvas.clipPath(clip)
  drawCenterCrop(canvas, src, 0f, 0f, size.toFloat())
  drawSourceBadge(context, canvas, radius + radius * 0.472f, radius + radius * 0.472f, radius * 0.306f, source)
  canvas.restore()
  return out
}

/**
 * The adaptive bitmap behind the dynamic conversation shortcut. Android's
 * masked viewport is the middle 72 of the 108dp canvas, so the source badge
 * sits in the bottom-right of that circle.
 */
private fun shortcutBitmap(context: Context, src: Bitmap, source: String): Bitmap {
  val size = 432
  val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(out)
  drawCenterCrop(canvas, src, 0f, 0f, size.toFloat())
  val visibleRadius = size / 3f
  val center = size / 2f
  drawSourceBadge(
    context,
    canvas,
    center + visibleRadius * 0.472f,
    center + visibleRadius * 0.472f,
    visibleRadius * 0.306f,
    source,
  )
  return out
}

/** Small source badge (WhatsApp green glyph, ...) on the avatar's corner. */
private fun drawSourceBadge(
  context: Context,
  canvas: Canvas,
  cx: Float,
  cy: Float,
  radius: Float,
  source: String,
) {
  val color = sourceBadgeColor(source) ?: return
  val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  paint.color = Color.WHITE
  canvas.drawCircle(cx, cy, radius, paint)
  val inner = radius * 0.86f
  if (source == "instagram") {
    paint.shader = LinearGradient(
      cx - inner,
      cy + inner,
      cx + inner,
      cy - inner,
      intArrayOf(
        0xFFFEDA75.toInt(),
        0xFFFA7E1E.toInt(),
        0xFFD62976.toInt(),
        0xFF962FBF.toInt(),
        0xFF4F5BD5.toInt(),
      ),
      null,
      Shader.TileMode.CLAMP,
    )
  } else {
    paint.color = color
  }
  canvas.drawCircle(cx, cy, inner, paint)
  paint.shader = null
  when {
    source == "whatsapp" -> drawPhoneGlyph(canvas, cx, cy, inner)
    source == "instagram" && drawInstagramGlyph(context, canvas, cx, cy, inner) -> Unit
    else -> {
      val label = source.take(1).uppercase()
      paint.color = Color.WHITE
      paint.textSize = inner * 1.12f
      paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      paint.textAlign = Paint.Align.CENTER
      val baseline = cy - (paint.descent() + paint.ascent()) / 2f
      canvas.drawText(label, cx, baseline, paint)
    }
  }
}

/** The Instagram camera mark as a white vector drawable on the gradient dot. */
private fun drawInstagramGlyph(
  context: Context,
  canvas: Canvas,
  cx: Float,
  cy: Float,
  radius: Float,
): Boolean {
  val resource = context.resources.getIdentifier(
    INSTAGRAM_ICON,
    "drawable",
    context.packageName,
  )
  if (resource == 0) return false
  return try {
    val drawable = context.getDrawable(resource)?.mutate() ?: return false
    val half = radius * 0.67f
    drawable.setBounds(
      (cx - half).toInt(),
      (cy - half).toInt(),
      (cx + half).toInt(),
      (cy + half).toInt(),
    )
    drawable.setTint(Color.WHITE)
    drawable.draw(canvas)
    true
  } catch (error: Throwable) {
    Log.w(TAG, "could not draw the Instagram badge", error)
    false
  }
}

private fun drawPhoneGlyph(canvas: Canvas, cx: Float, cy: Float, radius: Float) {
  val path = try {
    PathParser.createPathFromPathData(PHONE_GLYPH_PATH)
  } catch (error: Throwable) {
    return
  }
  val bounds = RectF()
  path.computeBounds(bounds, true)
  val span = maxOf(bounds.width(), bounds.height())
  if (span <= 0f) return
  val scale = (radius * 1.1f) / span
  val matrix = Matrix()
  matrix.postScale(scale, scale)
  matrix.postTranslate(
    cx - (bounds.left + bounds.width() / 2f) * scale,
    cy - (bounds.top + bounds.height() / 2f) * scale,
  )
  path.transform(matrix)
  canvas.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE })
}

/**
 * Publish the conversation as a dynamic shortcut so Android 11+ (and Samsung
 * One UI) renders the chat/group photo in the notification header and keys
 * the conversation in the shade.
 */
private fun publishConversationShortcut(
  context: Context,
  chatId: String,
  title: String,
  icon: IconCompat,
) {
  try {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.parse("ppipac://chat/$chatId")
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    val label = title.ifEmpty { "ppipac" }
    val shortcut = ShortcutInfoCompat.Builder(context, chatId)
      .setShortLabel(label)
      .setLongLabel(label)
      .setIcon(icon)
      .setPerson(
        Person.Builder()
          .setName(label)
          .setKey(chatId)
          .setImportant(true)
          .setIcon(icon)
          .build(),
      )
      .setIntent(launch)
      .setLongLived(true)
      .build()
    val existing = ShortcutManagerCompat.getDynamicShortcuts(context)
    if (existing.none { it.id == chatId }) {
      val max = ShortcutManagerCompat.getMaxShortcutCountPerActivity(context)
      if (max > 0 && existing.size >= max) {
        existing.lastOrNull()?.id?.let { oldest ->
          ShortcutManagerCompat.removeDynamicShortcuts(context, listOf(oldest))
        }
      }
    }
    ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
  } catch (error: Throwable) {
    // A banner without a shortcut still works; it just keeps the app icon.
    Log.w(TAG, "could not publish the conversation shortcut", error)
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
/**
 * Re-render a conversation's banner in place from the persisted thread + the
 * saved banner state. Used after an inline reply starts/finishes and when JS
 * appends an own sent message. Never resurrects a dismissed banner.
 */
private fun refreshConversationNotification(context: Context, chatId: String): Boolean {
  val state = readBannerState(context, chatId) ?: return false
  if (!isBannerActive(context, state)) return false
  synchronized(STORE_LOCK) {
    return renderBanner(context, state, expo = null, initial = false)
  }
}

class NotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val intentAction = intent.action
    if (intentAction == NotificationStore.ACTION_REFRESH_CHAT) {
      val chatId = intent.getStringExtra(EXTRA_CHAT_ID) ?: return
      refreshConversationNotification(context, chatId)
      updateSummary(context)
      return
    }
    if (intentAction == NotificationStore.ACTION_CLEAR_CHAT) {
      val chatId = intent.getStringExtra(EXTRA_CHAT_ID) ?: return
      val manager = NotificationManagerCompat.from(context)
      ReplyConfirmation.invalidateBanner(context, chatId)
      manager.cancel(chatId, CHILD_ID)
      NotificationStore.removePendingForChat(context, chatId)
      removeThread(context, chatId)
      updateSummary(context)
      return
    }

    val actionId = intent.getStringExtra(EXTRA_ACTION_ID)
    val tag = intent.getStringExtra(EXTRA_TAG)
    val id = intent.getIntExtra(EXTRA_ID, CHILD_ID)
    val chatId = intent.getStringExtra(EXTRA_CHAT_ID)
    val bannerToken = intent.getLongExtra(EXTRA_BANNER_TOKEN, 0L)
    val replyToken = intent.getStringExtra(EXTRA_REPLY_TOKEN).orEmpty()
    val manager = NotificationManagerCompat.from(context)

    if (actionId == null) {
      // A button left in the shade by an older APK: still dismiss the banner
      // so the inline reply spinner cannot hang on a stale action.
      if (tag != null) manager.cancel(tag, id)
      if (chatId != null) {
        ReplyConfirmation.cancelBannerIfCurrent(context, chatId, bannerToken) {
          manager.cancel(chatId, CHILD_ID)
        }
        removeThread(context, chatId)
        updateSummary(context)
      }
      return
    }

    val muted = actionId == ACTION_MUTE
    val isReply = actionId == ACTION_REPLY
    val isMarkRead = actionId == ACTION_MARK_READ
    val cancelGroup = intent.getBooleanExtra(EXTRA_CANCEL_GROUP, false)

    if (cancelGroup) {
      // "Mark all as read" is about the whole stack, not just the summary.
      manager.activeNotifications
        .filter { it.notification.group == GROUP_KEY }
        .forEach { manager.cancel(it.tag, it.id) }
      clearThreads(context)
      NotificationStore.clearPending(context)
    } else if (!isReply && tag != null) {
      if (chatId != null && bannerToken > 0L) {
        ReplyConfirmation.cancelBannerIfCurrent(context, chatId, bannerToken) {
          manager.cancel(tag, id)
        }
      } else {
        manager.cancel(tag, id)
      }
    }
    // A reply keeps both its banner slot and the conversation thread: the
    // thread gets an outgoing pending row and the full MessagingStyle banner
    // is rebuilt in place. Every other action (read/dismiss/mute) clears the
    // chat's history normally.
    if (chatId != null && !isReply) removeThread(context, chatId)
    if (chatId != null && (muted || isMarkRead)) {
      NotificationStore.removePendingForChat(context, chatId)
    }

    // The user dealt with this banner; give the reply back to the app.
    val notification = unmarshalNotification(intent.getByteArrayExtra(EXTRA_NOTIFICATION_BYTES))
    // Muting drops the conversation's history; never re-remember that muted
    // chat's notification payload as the summary's action target.
    if (!isReply) {
      updateSummary(context, if (muted) null else notification, chatId)
    }

    // A PendingIntent cached by an older APK can carry a stale tag/id; cancel
    // the conversation's own slot again before forwarding so the reply
    // spinner always ends. Never cancel a newer banner generation, and never
    // cancel the banner of an inline reply (it is rebuilt in place).
    if (chatId != null && !isReply) {
      ReplyConfirmation.cancelBannerIfCurrent(context, chatId, bannerToken) {
        manager.cancel(chatId, CHILD_ID)
      }
    }

    val text = RemoteInput.getResultsFromIntent(intent)
      ?.getCharSequence(USER_TEXT_KEY)
      ?.toString()
    var forwardNotification: ExpoNotification? = notification
    if (isReply) {
      val slotTag = chatId ?: tag
      val replyText = text?.trim().orEmpty()
      if (notification != null && slotTag != null) {
        val title = notification.notificationRequest.content.title
          ?.trim()
          .orEmpty()
          .ifEmpty { "ppipac" }
        val existing = chatId?.let { NotificationStore.readThreads(context)[it] }
        if (chatId != null && replyText.isNotEmpty() && replyToken.isNotEmpty()) {
          val incomingMessageId = existing?.lines
            ?.lastOrNull { !it.isOutgoing }
            ?.messageId
            .orEmpty()
          val notificationId = notification.notificationRequest.identifier ?: slotTag
          val notificationDate = notification.originDate?.time ?: 0L
          // Same deterministic client_id JS derives in inlineReplyClientId,
          // including the per-reply token (nonce) supplied in the intent extra:
          // the pending row added now and the API send later are one message,
          // while a new identical reply on the rebuilt banner gets a new token.
          val clientId = NotificationLogic.inlineReplyClientId(
            notificationId = notificationId,
            notificationDate = notificationDate.toString(),
            messageId = incomingMessageId,
            action = actionId ?: ACTION_REPLY,
            chatId = chatId,
            text = replyText,
            replyToken = replyToken,
          )
          val accepted = ReplyConfirmation.beginReply(
            context,
            slotTag,
            replyToken,
            bannerToken,
            title,
            existing != null,
            clientId,
          )
          if (accepted) {
            NotificationStore.appendOutgoingPending(
              context,
              chatId,
              existing?.title ?: title,
              replyText,
              clientId,
              replyToken,
              System.currentTimeMillis(),
            )
            // Hand JS a matching token in the notification data, then rotate
            // the stored banner token so the next reply action is distinct.
            forwardNotification = withNotificationReplyToken(notification, replyToken)
            rotateBannerReplyToken(context, chatId, replyToken)
            val refreshed = refreshConversationNotification(context, chatId)
            updateSummary(context, forwardNotification, chatId)
            if (!refreshed) {
              ReplyConfirmation.postStalePlaceholder(
                context,
                slotTag,
                title,
                NotificationStore.readThreads(context).isNotEmpty(),
                bannerToken,
              )
            }
          }
        } else if (replyToken.isEmpty()) {
          // A cached PendingIntent from an older APK has no reply token: just
          // end the spinner with the old neutral self-expiring placeholder.
          ReplyConfirmation.postStalePlaceholder(
            context,
            slotTag,
            title,
            NotificationStore.readThreads(context).isNotEmpty(),
            bannerToken,
          )
        } else if (chatId != null) {
          // Empty reply (or summary button): still end the spinner by
          // re-posting the current full conversation notification.
          refreshConversationNotification(context, chatId)
        }
      } else if (chatId != null && !text.isNullOrBlank()) {
        // A PendingIntent cached by an older APK can outlive its notification
        // payload. End the spinner with a neutral self-expiring placeholder,
        // then keep the reply as a draft for the next foreground launch
        // instead of dropping it - and never claim it was sent.
        ReplyConfirmation.postStalePlaceholder(
          context,
          chatId,
          "ppipac",
          NotificationStore.readThreads(context).isNotEmpty(),
          bannerToken,
        )
        ReplyConfirmation.saveStaleReply(context, chatId, text)
      }
    }
    if (forwardNotification != null) {
      forward(context, forwardNotification, actionId, text)
    }

    // Mute must leave nothing of that chat in the shade or in shared prefs,
    // even if a race or an older APK re-posted its banner while forwarding.
    if (muted && chatId != null) {
      ReplyConfirmation.invalidateBanner(context, chatId)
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
 * Drop everything stored for one conversation: its thread history, any
 * legacy line entry, and the summary payload if it was remembered for this
 * chat. Called for read/dismiss, swipe-away, and mute.
 */
private fun removeThread(context: Context, chatId: String) {
  NotificationStore.clearThread(context, chatId)
  synchronized(STORE_LOCK) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val editor = prefs.edit()
      .remove(BANNER_STATE_PREFIX + chatId)
    val summaryChat = prefs.getString(SUMMARY_CHAT_KEY, null)
    if (summaryChat == null || summaryChat == chatId) {
      editor.remove(SUMMARY_EXPO_KEY).remove(SUMMARY_CHAT_KEY)
    }
    editor.apply()
  }
}

private fun clearThreads(context: Context) {
  NotificationStore.clearThreads(context)
  synchronized(STORE_LOCK) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val editor = prefs.edit()
    for (key in prefs.all.keys) {
      if (key.startsWith(BANNER_STATE_PREFIX)) {
        editor.remove(key)
      }
    }
    editor.remove(SUMMARY_EXPO_KEY).remove(SUMMARY_CHAT_KEY)
    editor.apply()
  }
}

/** Every live conversation, oldest first. Expired lines are skipped. */
private fun readThreads(context: Context) = NotificationStore.readThreads(context)

private fun encodeBannerState(state: BannerState): String = JSONObject()
  .put("at", state.timestamp)
  .put("chat_id", state.chatId.orEmpty())
  .put("title", state.title)
  .put("text", state.text)
  .put("sender_name", state.senderName)
  .put("sender_id", state.senderId)
  .put("sender_avatar", state.senderAvatar.orEmpty())
  .put("chat_avatar", state.chatAvatar.orEmpty())
  .put("source", state.source)
  .put("timestamp", state.timestamp)
  .put("is_group", state.isGroup)
  .put("unread", state.unread ?: 0)
  .put("picture_url", state.pictureUrl.orEmpty())
  .put("reply_token", state.replyToken)
  .put("banner_token", state.bannerToken)
  .put("slot", state.slot)
  .put("expo", state.expoBase64.orEmpty())
  .toString()

private fun decodeBannerState(tag: String, raw: String): BannerState? = try {
  val obj = JSONObject(raw)
  BannerState(
    tag = tag,
    chatId = obj.optString("chat_id").ifEmpty { null },
    title = obj.optString("title"),
    text = obj.optString("text"),
    senderName = obj.optString("sender_name"),
    senderId = obj.optString("sender_id"),
    senderAvatar = obj.optString("sender_avatar").ifEmpty { null },
    chatAvatar = obj.optString("chat_avatar").ifEmpty { null },
    source = obj.optString("source"),
    timestamp = obj.optLong("timestamp"),
    isGroup = obj.optBoolean("is_group", false),
    unread = obj.optInt("unread", 0).takeIf { it > 0 },
    pictureUrl = obj.optString("picture_url").ifEmpty { null },
    replyToken = obj.optString("reply_token"),
    bannerToken = obj.optLong("banner_token", 0L),
    slot = obj.optLong("slot", 0L),
    expoBase64 = obj.optString("expo").ifEmpty { null },
  )
} catch (error: Exception) {
  Log.w(TAG, "dropping a broken banner state", error)
  null
}

private fun saveBannerState(context: Context, state: BannerState) {
  synchronized(STORE_LOCK) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val keepKey = BANNER_STATE_PREFIX + state.tag
    val editor = prefs.edit().putString(keepKey, encodeBannerState(state))
    pruneBannerStates(prefs, editor, keepKey)
    editor.apply()
  }
}

private fun readBannerState(context: Context, tag: String): BannerState? {
  val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    .getString(BANNER_STATE_PREFIX + tag, null) ?: return null
  return decodeBannerState(tag, raw)
}

private fun pruneBannerStates(
  prefs: SharedPreferences,
  editor: SharedPreferences.Editor,
  keepKey: String,
) {
  val now = System.currentTimeMillis()
  val live = ArrayList<Pair<String, Long>>()
  for ((key, value) in prefs.all) {
    if (!key.startsWith(BANNER_STATE_PREFIX) || key == keepKey) continue
    val at = try {
      JSONObject(value as? String ?: "").optLong("at")
    } catch (error: Exception) {
      0L
    }
    if (now - at > LINE_TTL_MS) {
      editor.remove(key)
    } else {
      live.add(key to at)
    }
  }
  live.sortByDescending { it.second }
  for (index in (MAX_BANNER_STATES - 1) until live.size) {
    if (index >= 0) editor.remove(live[index].first)
  }
}

private fun decodeExpoNotification(encoded: String?): ExpoNotification? {
  if (encoded.isNullOrEmpty()) return null
  return try {
    unmarshalNotification(Base64.decode(encoded, Base64.NO_WRAP))
  } catch (error: Exception) {
    Log.w(TAG, "could not restore the stored notification payload", error)
    null
  }
}

/** The summary row of the group: one line per conversation, newest first. */
private fun updateSummary(
  context: Context,
  expo: ExpoNotification? = null,
  chatId: String? = null,
) {
  val entries = readThreads(context)
    .entries
    .filter { it.value.lines.isNotEmpty() }
    .sortedByDescending { it.value.lines.last().at }
  val threads = entries.map { it.value }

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
    inbox.addLine("${thread.title}: ${NotificationLogic.lineDisplayText(thread.lines.last())}")
  }

  val latestText = NotificationLogic.lineDisplayText(threads.first().lines.last())
  val builder = NotificationCompat.Builder(context, ensureChannel(context))
    .setSmallIcon(context.applicationInfo.icon)
    .setContentTitle("ppipac")
    .setContentText(latestText)
    .setStyle(inbox)
    .setWhen(threads.first().lines.last().at)
    .setShowWhen(true)
    .setGroup(GROUP_KEY)
    .setGroupSummary(true)
    .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
    .setAutoCancel(true)
  // The summary takes the newest conversation's real photo (never a sender
  // face for a group) so the collapsed stack does not fall back to the app icon.
  val newestChatId = entries.first().key
  val newestState = readBannerState(context, newestChatId)
  cachedLastGoodAvatar(context, newestChatId)?.let { avatar ->
    builder.setLargeIcon(conversationAvatar(context, avatar, newestState?.source.orEmpty()))
  }
  val totalUnread = threads.count { it.unread > 0 }
  if (totalUnread > 0) builder.setNumber(totalUnread)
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
  bannerToken: Long = 0L,
  replyToken: String = "",
): PendingIntent? {
  val bytes = marshalNotification(notification) ?: return null
  val target = chatId ?: SUMMARY_TAG
  // Each banner gets its own action PendingIntent identity (data URI + request
  // code), so FLAG_UPDATE_CURRENT for a new banner never rewrites the token of
  // a reply PendingIntent SystemUI is already holding for an older banner.
  val tokenSegment = if (bannerToken > 0L) {
    if (replyToken.isNotEmpty()) "$bannerToken:$replyToken" else bannerToken.toString()
  } else {
    ""
  }
  val dataUri = if (tokenSegment.isEmpty()) {
    "ppipac://notification/$target/$actionId"
  } else {
    "ppipac://notification/$target/$actionId/$tokenSegment"
  }
  val intent = Intent(context, NotificationActionReceiver::class.java).apply {
    data = Uri.parse(dataUri)
    putExtra(EXTRA_CHAT_ID, chatId)
    putExtra(EXTRA_TAG, target)
    putExtra(EXTRA_ID, if (chatId != null) CHILD_ID else SUMMARY_ID)
    putExtra(EXTRA_ACTION_ID, actionId)
    putExtra(EXTRA_CANCEL_GROUP, cancelGroup)
    putExtra(EXTRA_NOTIFICATION_BYTES, bytes)
    putExtra(EXTRA_BANNER_TOKEN, bannerToken)
    if (replyToken.isNotEmpty()) putExtra(EXTRA_REPLY_TOKEN, replyToken)
  }
  var flags = PendingIntent.FLAG_UPDATE_CURRENT
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
    flags = flags or if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
  }
  // Unique request code per conversation, action and banner; the data URI
  // keeps two chats with the same action apart even if the code collides.
  val identity = "$target:$actionId:$tokenSegment"
  return PendingIntent.getBroadcast(context, identity.hashCode(), intent, flags)
}

private fun actionPendingIntent(
  context: Context,
  notification: ExpoNotification,
  chatId: String,
  actionId: String,
  mutable: Boolean = false,
  bannerToken: Long = 0L,
  replyToken: String = "",
): PendingIntent? = pendingAction(
  context,
  notification,
  chatId,
  actionId,
  mutable,
  bannerToken = bannerToken,
  replyToken = replyToken,
)

/** Copy the FCM data with the reply token added, for the JS response payload. */
private fun withReplyToken(message: RemoteMessage, replyToken: String): RemoteMessage {
  val data = HashMap(message.data)
  data[REPLY_TOKEN_DATA_KEY] = replyToken
  val messageId = message.messageId ?: ""
  return RemoteMessage.Builder(messageId)
    .setData(data)
    .setMessageId(messageId)
    .setMessageType(message.messageType)
    .setTtl(message.ttl)
    .setCollapseKey(message.collapseKey)
    .build()
}

/**
 * Forward a copy of the notification whose FCM data carries the exact reply
 * token the receiver used for this action. The stored banner's expo payload
 * still holds its creation token after rotation, so JS reads the per-action
 * token from here and derives the same client id as native.
 */
private fun withNotificationReplyToken(
  notification: ExpoNotification,
  replyToken: String,
): ExpoNotification {
  val request = notification.notificationRequest
  val trigger = request.trigger
  if (trigger !is FirebaseNotificationTrigger) return notification
  return try {
    val message = withReplyToken(trigger.remoteMessage, replyToken)
    ExpoNotification(
      NotificationRequest(
        request.identifier,
        RemoteNotificationContent(message),
        FirebaseNotificationTrigger(message),
      ),
      notification.originDate,
    )
  } catch (error: Throwable) {
    Log.w(TAG, "could not attach the reply token to the forwarded notification", error)
    notification
  }
}

/**
 * Rotate the stored banner's reply token after an inline reply action. The
 * just-forwarded response keeps the old token, so replays of that action reuse
 * the same client id; the next reply action's PendingIntent carries the new
 * token and gets its own client id even with identical text.
 */
private fun rotateBannerReplyToken(context: Context, chatId: String, usedToken: String) {
  synchronized(STORE_LOCK) {
    val state = readBannerState(context, chatId) ?: return
    if (state.replyToken.isNotEmpty() && state.replyToken != usedToken) return
    saveBannerState(context, state.copy(replyToken = UUID.randomUUID().toString()))
  }
}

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
    // Hand the response to expo-notifications only. Inline replies stay in the
    // shade; when the app is not running expo's background notification task
    // wakes JS headlessly. Launching an Activity from this receiver would be a
    // notification trampoline, which Android 12+ blocks anyway.
    context.sendBroadcast(broadcast)
  } catch (error: Exception) {
    Log.w(TAG, "could not forward a notification action", error)
  }
}

private fun actionLabel(actionId: String): String = when (actionId) {
  ACTION_REPLY -> "Reply"
  ACTION_MARK_READ -> "Mark as Read"
  ACTION_MUTE -> "Mute"
  ACTION_MARK_ALL_READ -> "Mark all as Read"
  else -> actionId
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
