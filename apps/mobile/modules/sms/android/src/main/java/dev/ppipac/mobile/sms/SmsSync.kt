package dev.ppipac.mobile.sms

import android.content.Context
import android.util.Log
import org.json.JSONObject

private const val TAG = "ppipac-sms"

/** Bridge from receivers to the Expo event emitter; no-op when JS is dead. */
internal object SmsEvents {
  @Volatile
  var emitter: ((Map<String, Any?>) -> Unit)? = null

  fun emitIncoming(address: String, body: String, dateMs: Long) {
    try {
      emitter?.invoke(
        mapOf(
          "address" to address,
          "body" to body,
          "dateMs" to dateMs,
        ),
      )
    } catch (error: Throwable) {
      Log.w(TAG, "could not emit onSmsReceived", error)
    }
  }
}

object SmsSync {
  /** Serialises command drains, inbound uploads and ack drains across JS/FCM/receivers. */
  private val LOCK = Any()

  /**
   * History import gets its own lock. It can run for minutes over a large
   * provider cursor; sharing [LOCK] would block the SMS receiver and its
   * short goAsync window, losing acks. The queue itself is still protected by
   * [SmsStore.LOCK] per operation.
   */
  private val IMPORT_LOCK = Any()

  fun drainCommands(context: Context): Map<String, Any?> = synchronized(LOCK) {
    drainCommandsLocked(context.applicationContext)
  }

  fun drainPendingInbound(
    context: Context,
    maxBatches: Int = 8,
  ): Map<String, Any?> = synchronized(LOCK) {
    drainPendingInboundLocked(context.applicationContext, maxBatches)
  }

  fun drainPendingAcks(context: Context, maxAcks: Int = 50): Int = synchronized(LOCK) {
    drainPendingAcksLocked(context.applicationContext, maxAcks)
  }

  fun importHistory(context: Context, sinceMs: Long?): Map<String, Any?> =
    synchronized(IMPORT_LOCK) {
      SmsImport.importHistory(context.applicationContext, sinceMs)
    }

  fun retryPending(context: Context): Boolean = synchronized(LOCK) {
    val app = context.applicationContext
    reconcileStaleInflightLocked(app)
    drainPendingAcksLocked(app)
    drainPendingInboundLocked(app)
    SmsStore.hasPendingWork(app)
  }

  fun bootSync(context: Context): Boolean = synchronized(LOCK) {
    val app = context.applicationContext
    drainPendingAcksLocked(app)
    drainPendingInboundLocked(app)
    drainCommandsLocked(app)
    SmsStore.hasPendingWork(app)
  }

  /**
   * Called by MessageNotificationService when FCM carries `type=sms.command`
   * or `type=sms.sync`. Never posts a notification itself.
   */
  @JvmStatic
  fun handlePush(context: Context, type: String?) {
    val app = context.applicationContext
    Thread {
      try {
        when (type) {
          "sms.command", "sms.sync" -> {
            drainCommands(app)
            drainPendingInbound(app)
          }
        }
      } catch (error: Throwable) {
        Log.w(TAG, "native SMS push sync failed", error)
      }
    }.apply { isDaemon = true }.start()
  }

  private fun jsonString(value: JSONObject, key: String): String =
    if (value.isNull(key)) "" else value.optString(key, "")

  /**
   * A command claimed by a previous process that died before calling
   * SmsManager must be resolved, not sent a second time.
   */
  private fun reconcileStaleInflightLocked(context: Context) {
    for (commandId in SmsStore.staleInflight(context)) {
      if (!SmsStore.hasAckFor(context, commandId)) {
        SmsStore.enqueueAck(context, commandId, "failed", "send_not_dispatched")
      }
      SmsStore.clearInflight(context, commandId)
    }
  }

  private fun drainCommandsLocked(context: Context): Map<String, Any?> {
    val config = SmsStore.readConfig(context)
      ?: return mapOf("attempted" to 0, "sent" to 0, "failed" to 0)

    // Best-effort presence update; a failed heartbeat must never block commands.
    runCatching { SmsHttp.heartbeat(config) }

    reconcileStaleInflightLocked(context)

    val commands = SmsHttp.commands(config) ?: run {
      SmsScheduler.scheduleIfPending(context)
      return mapOf("attempted" to 0, "sent" to 0, "failed" to 0)
    }

    var attempted = 0
    var sent = 0
    var failed = 0
    var networkFailed = false

    for (index in 0 until commands.length()) {
      val listed = commands.optJSONObject(index) ?: continue
      val listedId = jsonString(listed, "id").trim()
      if (listedId.isEmpty()) continue
      if (SmsStore.isCommandProcessed(context, listedId)) continue

      val claim = SmsHttp.claim(config, listedId)
      if (claim.code == 409 || claim.code == 404) {
        // Another device claimed it, or the server is done with it. Remember
        // it so the same id cannot be retried forever.
        SmsStore.markCommandProcessed(context, listedId)
        continue
      }
      if (claim.code !in 200..299) {
        // Network/auth/server failure: not our command, retry on the next wake.
        networkFailed = true
        break
      }

      // The claim response is authoritative for the body/to/subscription; the
      // list entry is only a fallback for an older server that returns no body.
      val command = claim.command ?: listed
      val commandId = jsonString(command, "id").trim().ifEmpty { listedId }
      val to = jsonString(command, "to").trim()
      val body = jsonString(command, "body")
      val subscriptionId = if (command.isNull("subscription_id")) {
        null
      } else {
        command.optInt("subscription_id", 0).takeIf { it > 0 }
      }

      // Persist before the radio call: a crash can never send this id twice.
      SmsStore.markCommandInflight(context, commandId)
      SmsScheduler.scheduleIfPending(context)
      attempted++

      val outcome = SmsSender.send(context, commandId, to, body, subscriptionId)
      if (outcome.started) {
        sent++
        // The sent/delivered receivers finish the bookkeeping. Removing the
        // inflight marker now is safe: PendingIntents are owned by the system.
        SmsStore.clearInflight(context, commandId)
      } else {
        failed++
        SmsStore.enqueueAck(context, commandId, "failed", outcome.error)
        SmsStore.clearInflight(context, commandId)
      }
    }

    if (networkFailed) {
      Log.d(TAG, "SMS command drain stopped on a transport/server error")
    }
    drainPendingAcksLocked(context)
    SmsScheduler.scheduleIfPending(context)
    return mapOf("attempted" to attempted, "sent" to sent, "failed" to failed)
  }

  private fun drainPendingInboundLocked(
    context: Context,
    maxBatches: Int = 8,
  ): Map<String, Any?> {
    val config = SmsStore.readConfig(context)
      ?: return mapOf("uploaded" to 0, "remaining" to SmsStore.inboundQueueSize(context))

    var uploaded = 0
    var batches = 0
    // Bounded per invocation: a receiver's goAsync window is short, and the
    // persisted queue plus the retry alarm continue where this stopped.
    while (batches < maxBatches.coerceAtLeast(1)) {
      val queue = SmsStore.inboundQueue(context)
      if (queue.isEmpty()) break
      val batch = queue.take(200)
      if (!SmsHttp.postInbound(config, batch)) break
      batches++
      val removed = SmsStore.removeQueuedInbound(context, batch.mapNotNull {
        it.optString("provider_id").takeIf { id -> id.isNotEmpty() }
      }.toSet())
      // Never spin on a queue that failed to shrink (disk error or bad row).
      if (removed <= 0) break
      uploaded += removed
    }

    val remaining = SmsStore.inboundQueueSize(context)
    SmsScheduler.scheduleIfPending(context)
    return mapOf("uploaded" to uploaded, "remaining" to remaining)
  }

  private fun drainPendingAcksLocked(context: Context, maxAcks: Int = 50): Int {
    val config = SmsStore.readConfig(context) ?: return 0
    var posted = 0
    for (ack in SmsStore.pendingAcks(context)) {
      if (posted >= maxAcks.coerceAtLeast(1)) break
      val code = SmsHttp.ack(config, ack.commandId, ack.outcome, ack.error)
      val done = code in 200..299 || code == 404 || code == 409
      if (done) {
        SmsStore.removeAckIf(context, ack.commandId, ack.outcome)
        posted++
      } else {
        break
      }
    }
    return posted
  }
}

/** Builds the server's inbound message shape; shared by receiver and import. */
internal fun inboundMessage(
  providerId: String,
  address: String,
  body: String,
  dateMs: Long,
  direction: String,
  status: String? = null,
  import: Boolean = false,
): JSONObject = JSONObject()
  .put("provider_id", providerId)
  .put("address", address)
  .put("body", body)
  .put("date_ms", dateMs)
  .put("direction", direction)
  .apply { if (!status.isNullOrEmpty()) put("status", status) }
  // Survives in the persisted queue, so a retried import stays quiet.
  .apply { if (import) put("import", true) }
