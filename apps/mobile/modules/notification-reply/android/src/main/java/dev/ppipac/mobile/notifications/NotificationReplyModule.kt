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
  }
}
