package dev.ppipac.mobile.sms

import android.content.Context
import android.net.Uri
import android.provider.Telephony
import android.util.Log
import org.json.JSONObject

private const val TAG = "ppipac-sms"
private const val BATCH_SIZE = 200
private const val SMS_URI = "content://sms"

/**
 * One-shot (incremental) import from the system SMS provider.
 *
 * The watermark advances only after a batch is accepted by the server. When
 * the server is unreachable the batch goes into the persisted inbound queue
 * and the watermark stays put; the queue's provider ids keep a later import
 * from enqueueing the same rows twice.
 */
internal object SmsImport {
  fun importHistory(context: Context, sinceMs: Long?): Map<String, Any?> {
    val app = context.applicationContext
    val queueBefore = SmsStore.inboundQueueSize(app)
    if (!SmsUtil.granted(app, SmsUtil.READ)) {
      Log.d(TAG, "history import skipped: READ_SMS not granted")
      return mapOf("imported" to 0, "uploaded" to 0, "remaining" to queueBefore)
    }
    val config = SmsStore.readConfig(app)
      ?: return mapOf("imported" to 0, "uploaded" to 0, "remaining" to queueBefore)

    val (watermarkDate, watermarkId) = SmsStore.importWatermark(app)
    val lowerBound = maxOf(sinceMs ?: 0L, watermarkDate)
    val selection = if (lowerBound > 0L) {
      "type IN (1,2,5) AND date >= ?"
    } else {
      "type IN (1,2,5)"
    }
    val selectionArgs = if (lowerBound > 0L) arrayOf(lowerBound.toString()) else null
    val projection = arrayOf("_id", "address", "body", "date", "type")

    var imported = 0
    var uploaded = 0
    var stopped = false
    var cursor: android.database.Cursor? = null

    try {
      cursor = app.contentResolver.query(
        Uri.parse(SMS_URI),
        projection,
        selection,
        selectionArgs,
        "date ASC, _id ASC",
      )
      if (cursor == null) {
        Log.d(TAG, "history import: the SMS provider returned no cursor")
        return mapOf("imported" to 0, "uploaded" to 0, "remaining" to SmsStore.inboundQueueSize(app))
      }

      val idIndex = cursor.getColumnIndex("_id")
      val addressIndex = cursor.getColumnIndex("address")
      val bodyIndex = cursor.getColumnIndex("body")
      val dateIndex = cursor.getColumnIndex("date")
      val typeIndex = cursor.getColumnIndex("type")
      if (idIndex < 0 || dateIndex < 0 || typeIndex < 0) {
        Log.w(TAG, "history import: the SMS provider lacks required columns")
        return mapOf("imported" to 0, "uploaded" to 0, "remaining" to SmsStore.inboundQueueSize(app))
      }

      val batch = ArrayList<JSONObject>(BATCH_SIZE)
      var batchMaxDate = 0L
      var batchMaxId = 0L
      val knownInbound = SmsStore.knownInboundIds(app).toMutableSet()

      fun flush(): Boolean {
        if (batch.isEmpty()) return true
        val messages = batch.toList()
        val posted = SmsHttp.postInbound(config, messages)
        if (!posted) {
          SmsStore.enqueueInbound(app, messages)
          SmsScheduler.scheduleIfPending(app)
          return false
        }
        uploaded += messages.size
        SmsStore.setImportWatermark(app, batchMaxDate, batchMaxId)
        batch.clear()
        batchMaxDate = 0L
        batchMaxId = 0L
        return true
      }

      while (!stopped && cursor.moveToNext()) {
        val providerId = cursor.getLong(idIndex)
        val dateMs = cursor.getLong(dateIndex)
        val type = cursor.getInt(typeIndex)
        // A tie on `date` is common for imported threads; `_id` keeps the
        // watermark strictly ordered.
        if (dateMs < watermarkDate) continue
        if (dateMs == watermarkDate && providerId <= watermarkId) continue

        val direction: String
        val status: String?
        when (type) {
          Telephony.Sms.MESSAGE_TYPE_INBOX -> {
            direction = "in"
            status = null
          }
          Telephony.Sms.MESSAGE_TYPE_SENT -> {
            direction = "out"
            status = "sent"
          }
          Telephony.Sms.MESSAGE_TYPE_FAILED -> {
            direction = "out"
            status = "failed"
          }
          else -> continue
        }

        val address = SmsUtil.normalizeAddress(
          app,
          if (addressIndex >= 0) cursor.getString(addressIndex) else null,
        )
        val body = if (bodyIndex >= 0) cursor.getString(bodyIndex).orEmpty() else ""
        // Inbound rows use the same content-hash id as the live receiver, so a
        // message that arrived live and is imported later dedupes by id. Sent
        // rows keep the stable provider row id (they reconcile with the
        // ppipac-sent message by body/timestamp on the server).
        val smsId = if (direction == "in") {
          SmsLogic.receivedProviderId(dateMs, address, body)
        } else {
          SmsLogic.importProviderId(providerId)
        }
        // The row may already be waiting in the queue from an earlier failed
        // import; posting it again would duplicate the message.
        if (smsId in knownInbound) continue

        batch.add(inboundMessage(smsId, address, body, dateMs, direction, status, import = true))
        knownInbound.add(smsId)
        imported++
        if (dateMs > batchMaxDate || (dateMs == batchMaxDate && providerId > batchMaxId)) {
          batchMaxDate = dateMs
          batchMaxId = providerId
        }
        if (batch.size >= BATCH_SIZE) {
          if (!flush()) {
            stopped = true
          }
        }
      }

      if (!stopped) flush()
    } catch (error: SecurityException) {
      Log.w(TAG, "history import lacks READ_SMS", error)
    } catch (error: Exception) {
      Log.w(TAG, "history import failed", error)
    } finally {
      try {
        cursor?.close()
      } catch (_: Exception) {
        // Nothing useful to do; the cursor is already unusable.
      }
    }

    val remaining = SmsStore.inboundQueueSize(app)
    SmsScheduler.scheduleIfPending(app)
    return mapOf("imported" to imported, "uploaded" to uploaded, "remaining" to remaining)
  }
}
