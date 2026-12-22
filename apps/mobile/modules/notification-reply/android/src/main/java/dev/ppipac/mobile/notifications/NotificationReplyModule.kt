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

    Function("finishReply") { chatId: String, sent: Boolean, title: String?, text: String? ->
      ReplyConfirmation.finishReply(context, chatId, sent, title, text)
    }

    Function("takeStaleReplies") {
      ReplyConfirmation.takeStaleReplies(context)
    }
  }
}
