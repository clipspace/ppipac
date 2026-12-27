package dev.ppipac.mobile.sms

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

private const val TAG = "ppipac-sms"
private const val RETRY_REQUEST_CODE = 0x534D53
internal const val ACTION_RETRY = "dev.ppipac.mobile.sms.action.RETRY"

/**
 * One inexact, allow-while-idle alarm for queued inbound/acks. It is only
 * armed while there is work and a configured server, so an idle device with
 * nothing pending sleeps normally.
 */
internal object SmsScheduler {
  fun scheduleIfPending(context: Context) {
    if (!SmsStore.hasPendingWork(context)) {
      SmsStore.resetRetryBackoff(context)
      cancel(context)
      return
    }
    schedule(context, SmsStore.retryBackoff(context))
  }

  fun schedule(context: Context, delayMs: Long) {
    if (!SmsStore.hasPendingWork(context)) return
    val manager = context.getSystemService(AlarmManager::class.java) ?: return
    val triggerAt = System.currentTimeMillis() + delayMs.coerceAtLeast(5_000L)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, retryIntent(context))
      } else {
        manager.set(AlarmManager.RTC_WAKEUP, triggerAt, retryIntent(context))
      }
    } catch (error: Throwable) {
      Log.w(TAG, "could not schedule the SMS retry alarm", error)
    }
  }

  fun cancel(context: Context) {
    val manager = context.getSystemService(AlarmManager::class.java) ?: return
    try {
      manager.cancel(retryIntent(context))
    } catch (error: Throwable) {
      Log.w(TAG, "could not cancel the SMS retry alarm", error)
    }
  }

  fun afterRetry(context: Context, stillPending: Boolean) {
    if (!stillPending) {
      SmsStore.resetRetryBackoff(context)
      cancel(context)
      return
    }
    val next = (SmsStore.retryBackoff(context) * 2).coerceAtMost(15 * 60_000L)
    SmsStore.setRetryBackoff(context, next)
    schedule(context, next)
  }

  private fun retryIntent(context: Context): PendingIntent {
    val intent = Intent(context, SmsRetryReceiver::class.java).apply {
      action = ACTION_RETRY
    }
    var flags = PendingIntent.FLAG_UPDATE_CURRENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      flags = flags or PendingIntent.FLAG_IMMUTABLE
    }
    return PendingIntent.getBroadcast(context, RETRY_REQUEST_CODE, intent, flags)
  }
}
