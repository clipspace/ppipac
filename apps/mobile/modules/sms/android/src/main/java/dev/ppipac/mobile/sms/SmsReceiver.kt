package dev.ppipac.mobile.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import android.util.Log
import org.json.JSONObject

private const val TAG = "ppipac-sms"

/**
 * Receives every multipart SMS for the app. It persists the message before it
 * tries the network: the broadcast can be killed at any time, but the queued
 * row survives and the retry alarm (or next app open) uploads it.
 *
 * It deliberately posts no local notification; the system SMS app already
 * does, and ppipac's own banner comes back from the server after ingest.
 */
class SmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    // No gateway config (never enabled, unlinked or logged out): nothing may
    // be queued, or it would upload under the next account.
    if (SmsStore.readConfig(context) == null) return
    val parts = try {
      Telephony.Sms.Intents.getMessagesFromIntent(intent)
    } catch (error: Exception) {
      Log.w(TAG, "could not parse SMS_RECEIVED", error)
      null
    } ?: return
    if (parts.isEmpty()) return

    val body = parts.joinToString(separator = "") {
      it.messageBody ?: it.displayMessageBody ?: ""
    }
    if (body.isEmpty()) return
    val addressRaw = parts.firstOrNull()?.displayOriginatingAddress
      ?: parts.firstOrNull()?.originatingAddress
      ?: ""
    val dateMs = parts.maxOfOrNull { it.timestampMillis } ?: System.currentTimeMillis()

    val pending = goAsync()
    Thread {
      try {
        val address = SmsUtil.normalizeAddress(context, addressRaw)
        val providerId = SmsLogic.receivedProviderId(dateMs, address, body)
        val message = inboundMessage(providerId, address, body, dateMs, "in")
        val added = SmsStore.enqueueInbound(context, listOf(message))
        // Arm the retry alarm before any network call: even if this receiver is
        // killed mid-upload, the persisted row still has a wake-up scheduled.
        SmsScheduler.scheduleIfPending(context)
        if (added > 0) SmsEvents.emitIncoming(address, body, dateMs)

        // Upload immediately when the server is reachable; otherwise the row
        // stays in the persisted queue and the retry alarm takes over. A
        // receiver has a short goAsync window, so one batch and short
        // timeouts only; the next wake continues from the persisted queue.
        val result = SmsHttp.withShortTimeouts {
          SmsSync.drainPendingInbound(context, maxBatches = 1)
        }
        val remaining = (result["remaining"] as? Number)?.toInt() ?: 0
        if (remaining > 0) SmsScheduler.scheduleIfPending(context)
      } catch (error: Throwable) {
        Log.w(TAG, "could not queue an incoming SMS", error)
      } finally {
        pending.finish()
      }
    }.apply { isDaemon = true }.start()
  }
}

/** Sent result for one (part of a) command. */
class SmsSentReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val commandId = intent.getStringExtra(EXTRA_COMMAND_ID) ?: return
    if (SmsStore.readConfig(context) == null) return
    val ok = resultCode == android.app.Activity.RESULT_OK
    val error = if (ok) null else SmsSender.sentError(resultCode)
    val pending = goAsync()
    Thread {
      try {
        SmsStore.enqueueAck(context, commandId, if (ok) "sent" else "failed", error)
        SmsScheduler.scheduleIfPending(context)
        SmsHttp.withShortTimeouts {
          SmsSync.drainPendingAcks(context, maxAcks = 5)
        }
        SmsScheduler.scheduleIfPending(context)
      } catch (error: Throwable) {
        Log.w(TAG, "could not flush the SMS sent ack", error)
      } finally {
        pending.finish()
      }
    }.apply { isDaemon = true }.start()
  }

  companion object {
    const val ACTION = "dev.ppipac.mobile.sms.action.SENT"
    const val EXTRA_COMMAND_ID = "command_id"
    const val EXTRA_PART = "part"
  }
}

/** Delivery report for one (part of a) command. */
class SmsDeliveredReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val commandId = intent.getStringExtra(EXTRA_COMMAND_ID) ?: return
    if (SmsStore.readConfig(context) == null) return
    val pending = goAsync()
    Thread {
      try {
        SmsStore.enqueueAck(context, commandId, "delivered", null)
        SmsScheduler.scheduleIfPending(context)
        SmsHttp.withShortTimeouts {
          SmsSync.drainPendingAcks(context, maxAcks = 5)
        }
        SmsScheduler.scheduleIfPending(context)
      } catch (error: Throwable) {
        Log.w(TAG, "could not flush the SMS delivery ack", error)
      } finally {
        pending.finish()
      }
    }.apply { isDaemon = true }.start()
  }

  companion object {
    const val ACTION = "dev.ppipac.mobile.sms.action.DELIVERED"
    const val EXTRA_COMMAND_ID = "command_id"
    const val EXTRA_PART = "part"
  }
}

/** Alarm retry for the persisted inbound queue and unsent command acks. */
class SmsRetryReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (SmsStore.readConfig(context) == null) {
      // Unlinked/logged out: drop the alarm and the stale queue instead of
      // retrying forever without credentials.
      SmsStore.clearAll(context)
      SmsScheduler.cancel(context)
      return
    }
    // Re-arm before starting I/O so a process death mid-drain does not drop
    // the only pending retry.
    SmsScheduler.scheduleIfPending(context)
    val pending = goAsync()
    Thread {
      try {
        val stillPending = SmsSync.retryPending(context)
        SmsScheduler.afterRetry(context, stillPending)
      } catch (error: Throwable) {
        Log.w(TAG, "SMS retry failed", error)
        SmsScheduler.afterRetry(context, SmsStore.hasPendingWork(context))
      } finally {
        pending.finish()
      }
    }.apply { isDaemon = true }.start()
  }
}

/**
 * Reschedules retries after a reboot or an APK update, and drains anything
 * that arrived while the process was dead. Best effort: the receiver's
 * goAsync window is short, so it only starts the native worker.
 */
class SmsBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED,
      -> Unit
      else -> return
    }
    if (SmsStore.readConfig(context) == null) {
      SmsScheduler.cancel(context)
      return
    }
    // Re-arm before starting I/O so a process death mid-sync does not drop
    // the only pending retry.
    SmsScheduler.scheduleIfPending(context)
    val pending = goAsync()
    Thread {
      try {
        val stillPending = SmsSync.bootSync(context)
        SmsScheduler.afterRetry(context, stillPending)
      } catch (error: Throwable) {
        Log.w(TAG, "SMS boot sync failed", error)
        SmsScheduler.scheduleIfPending(context)
      } finally {
        pending.finish()
      }
    }.apply { isDaemon = true }.start()
  }
}
