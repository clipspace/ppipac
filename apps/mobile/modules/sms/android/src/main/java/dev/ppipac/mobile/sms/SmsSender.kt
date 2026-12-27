package dev.ppipac.mobile.sms

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.telephony.SmsManager
import android.util.Log

private const val TAG = "ppipac-sms"

internal data class SendOutcome(val started: Boolean, val error: String? = null)

/**
 * Hands one claimed command to the telephony stack. The actual result arrives
 * later in [SmsSentReceiver] / [SmsDeliveredReceiver]; those receivers persist
 * their ack, so a process death between send and result loses nothing.
 */
internal object SmsSender {
  fun send(
    context: Context,
    commandId: String,
    to: String,
    body: String,
    subscriptionId: Int?,
  ): SendOutcome {
    val destination = to.trim()
    if (destination.isEmpty()) return SendOutcome(false, "missing_destination")
    if (!SmsLogic.isReplyableAddress(destination)) {
      return SendOutcome(false, "unreplyable_destination")
    }
    if (body.isEmpty()) return SendOutcome(false, "missing_body")

    val manager = try {
      smsManager(context, subscriptionId)
    } catch (error: Exception) {
      Log.w(TAG, "could not get an SmsManager", error)
      return SendOutcome(false, error.message ?: "no_sms_manager")
    } ?: return SendOutcome(false, "no_sms_manager")

    return try {
      val parts = manager.divideMessage(body)
      if (parts.isNullOrEmpty()) {
        SendOutcome(false, "empty_message")
      } else if (parts.size == 1) {
        manager.sendTextMessage(
          destination,
          null,
          body,
          sentIntent(context, commandId, 0),
          deliveryIntent(context, commandId, 0),
        )
        SendOutcome(true)
      } else {
        val sent = ArrayList<PendingIntent>(parts.size)
        val delivered = ArrayList<PendingIntent>(parts.size)
        for (index in parts.indices) {
          sent.add(sentIntent(context, commandId, index))
          delivered.add(deliveryIntent(context, commandId, index))
        }
        manager.sendMultipartTextMessage(destination, null, parts, sent, delivered)
        SendOutcome(true)
      }
    } catch (error: SecurityException) {
      Log.w(TAG, "SEND_SMS permission missing", error)
      SendOutcome(false, "permission_denied")
    } catch (error: Exception) {
      Log.w(TAG, "could not send an SMS command", error)
      SendOutcome(false, error.message ?: "send_exception")
    }
  }

  /**
   * A SIM-specific manager when the command names a subscription; a device
   * whose SIM changed since the command was queued must still send on the
   * default subscription instead of failing.
   */
  private fun smsManager(context: Context, subscriptionId: Int?): SmsManager? {
    val subscription = subscriptionId?.takeIf { it > 0 }
    if (subscription != null) {
      try {
        val specific = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          context.getSystemService(SmsManager::class.java)
            ?.createForSubscriptionId(subscription)
        } else {
          @Suppress("DEPRECATION")
          SmsManager.getSmsManagerForSubscriptionId(subscription)
        }
        if (specific != null) return specific
      } catch (error: IllegalArgumentException) {
        Log.w(TAG, "subscription $subscription is gone; using the default SIM", error)
      } catch (error: Exception) {
        Log.w(TAG, "could not use subscription $subscription; using the default SIM", error)
      }
    }
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(SmsManager::class.java)
      } else {
        @Suppress("DEPRECATION")
        SmsManager.getDefault()
      }
    } catch (error: Exception) {
      Log.w(TAG, "could not get the default SmsManager", error)
      null
    }
  }

  private fun pendingFlags(): Int {
    var flags = PendingIntent.FLAG_UPDATE_CURRENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      // The telephony stack only reports a result code; it never rewrites the
      // intent, so immutable is both correct and what Android recommends for
      // sent/delivered intents. (Android 12+ merely requires an explicit flag.)
      flags = flags or PendingIntent.FLAG_IMMUTABLE
    }
    return flags
  }

  private fun sentIntent(context: Context, commandId: String, part: Int): PendingIntent {
    val intent = Intent(context, SmsSentReceiver::class.java).apply {
      action = SmsSentReceiver.ACTION
      data = Uri.parse("ppipac-sms://sent/${Uri.encode(commandId)}/$part")
      putExtra(SmsSentReceiver.EXTRA_COMMAND_ID, commandId)
      putExtra(SmsSentReceiver.EXTRA_PART, part)
    }
    val requestCode = (commandId.hashCode() * 31) xor part xor 0x53454E54
    return PendingIntent.getBroadcast(context, requestCode, intent, pendingFlags())
  }

  private fun deliveryIntent(context: Context, commandId: String, part: Int): PendingIntent {
    val intent = Intent(context, SmsDeliveredReceiver::class.java).apply {
      action = SmsDeliveredReceiver.ACTION
      data = Uri.parse("ppipac-sms://delivered/${Uri.encode(commandId)}/$part")
      putExtra(SmsDeliveredReceiver.EXTRA_COMMAND_ID, commandId)
      putExtra(SmsDeliveredReceiver.EXTRA_PART, part)
    }
    val requestCode = (commandId.hashCode() * 31) xor part xor 0x44454C56
    return PendingIntent.getBroadcast(context, requestCode, intent, pendingFlags())
  }

  fun sentError(resultCode: Int): String = when (resultCode) {
    Activity.RESULT_OK -> ""
    SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "generic_failure"
    SmsManager.RESULT_ERROR_NO_SERVICE -> "no_service"
    SmsManager.RESULT_ERROR_NULL_PDU -> "null_pdu"
    SmsManager.RESULT_ERROR_RADIO_OFF -> "radio_off"
    else -> "sent_error_$resultCode"
  }
}
