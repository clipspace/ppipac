package dev.ppipac.mobile.notifications

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Thin JS bridge for inline-reply outcomes. Optional on older APKs: JS falls
 * back to dismissing the chat slot when this module is absent.
 */
class NotificationReplyModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("NotificationReply")

    Function("supportsReplyTokens") { true }

    Function("finishReply") { chatId: String, token: String?, sent: Boolean, title: String?, text: String? ->
      ReplyConfirmation.finishReply(context, chatId, token.orEmpty(), sent, title, text)
    }

    Function("peekStaleReplies") {
      ReplyConfirmation.peekStaleReplies(context)
    }

    Function("ackStaleReplies") { idsJson: String ->
      ReplyConfirmation.ackStaleReplies(context, idsJson)
    }

    /** Add/promote an outgoing message in an active notification thread. */
    Function("appendSentMessage") {
        chatId: String,
        text: String?,
        clientId: String?,
        messageId: String?,
        timestamp: Double?,
      ->
      val at = timestamp
        ?.takeIf { it > 0.0 }
        ?.toLong()
        ?: System.currentTimeMillis()
      val updated = NotificationStore.appendSentMessage(
        context,
        chatId,
        text.orEmpty(),
        clientId.orEmpty(),
        messageId.orEmpty(),
        at,
      )
      if (updated) NotificationStore.requestChatRefresh(context, chatId)
      updated
    }

    /**
     * Pending FCM pushes for killed-app chat seeding; removes what it returns.
     * Returned as a JSON array string (sync; JS may also await a string).
     */
    Function("consumePendingMessages") {
      NotificationStore.consumePendingMessages(context)
    }

    /** Same payloads without consuming them, as a JSON array string. */
    Function("peekPendingMessages") {
      NotificationStore.peekPendingMessages(context)
    }

    /** Clear a chat's notification thread/banner when the user opens/reads it. */
    Function("clearChatNotification") { chatId: String ->
      NotificationStore.requestChatClear(context, chatId)
      true
    }

    /**
     * Logout / account switch: clear all persisted threads, pending payloads,
     * banner/reply state and cancel shown notifications in one call.
     */
    Function("clearAllNotifications") {
      NotificationStore.clearAll(context)
    }
  }
}
