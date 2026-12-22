package dev.ppipac.mobile.sms

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Everything native SMS needs to survive a process death lives here, in one
 * private SharedPreferences file. Receivers and the FCM service read the same
 * config without a JS runtime, which is the whole point of doing the queue and
 * the HTTP calls natively.
 */
internal object SmsStore {
  private const val PREFS = "ppipac.sms"

  private const val KEY_BASE_URL = "config.base_url"
  private const val KEY_DEVICE_TOKEN = "config.device_token"
  private const val KEY_DEVICE_ID = "config.device_id"

  private const val KEY_INBOUND_QUEUE = "inbound.queue"
  private const val KEY_INBOUND_SEEN = "inbound.seen"
  private const val KEY_PENDING_ACKS = "commands.pending_acks"
  private const val KEY_PROCESSED_COMMANDS = "commands.processed"
  private const val KEY_INFLIGHT = "commands.inflight"

  private const val KEY_IMPORT_DATE = "import.last_date_ms"
  private const val KEY_IMPORT_ID = "import.last_id"
  private const val KEY_RETRY_BACKOFF = "retry.backoff_ms"

  private const val MAX_SEEN_INBOUND = 2000
  private const val MAX_PROCESSED_COMMANDS = 200
  private const val MAX_INFLIGHT_AGE_MS = 15_000L

  /** Serialises every read-modify-write of this preference file. */
  val LOCK = Any()

  internal data class Config(val baseUrl: String, val deviceToken: String, val deviceId: String)

  internal data class Ack(val commandId: String, val outcome: String, val error: String?)

  private fun prefs(context: Context): SharedPreferences =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun parseArray(raw: String?): JSONArray = try {
    if (raw.isNullOrEmpty()) JSONArray() else JSONArray(raw)
  } catch (_: Exception) {
    JSONArray()
  }

  private fun parseObject(raw: String?): JSONObject = try {
    if (raw.isNullOrEmpty()) JSONObject() else JSONObject(raw)
  } catch (_: Exception) {
    JSONObject()
  }

  private fun commit(editor: SharedPreferences.Editor) {
    // apply() can lose the write if the process dies before the disk flush.
    // All callers are on a background thread or a goAsync() worker.
    editor.commit()
  }

  /* ------------------------------------------------------------------ config */

  fun readConfig(context: Context): Config? {
    val prefs = prefs(context)
    val baseUrl = prefs.getString(KEY_BASE_URL, null)?.trim()?.trimEnd('/').orEmpty()
    val storedToken = prefs.getString(KEY_DEVICE_TOKEN, null)?.trim().orEmpty()
    val deviceId = prefs.getString(KEY_DEVICE_ID, null)?.trim().orEmpty()
    val token = if (storedToken.isEmpty()) {
      ""
    } else {
      SmsSecrets.decrypt(storedToken) ?: storedToken
        // An install from before the keystore stored the token in clear:
        // keep it working and rewrite it encrypted once.
        .takeIf { it.startsWith("pp_sms_") && baseUrl.isNotEmpty() && deviceId.isNotEmpty() }
        ?.also { saveConfig(context, baseUrl, it, deviceId) }
        .orEmpty()
    }
    if (baseUrl.isEmpty() || token.isEmpty() || deviceId.isEmpty()) return null
    return Config(baseUrl, token, deviceId)
  }

  fun saveConfig(context: Context, baseUrl: String, deviceToken: String, deviceId: String) {
    val encrypted = SmsSecrets.encrypt(deviceToken.trim())
    synchronized(LOCK) {
      prefs(context).edit()
        .putString(KEY_BASE_URL, baseUrl.trim().trimEnd('/'))
        .putString(KEY_DEVICE_TOKEN, encrypted)
        .putString(KEY_DEVICE_ID, deviceId.trim())
        .commit()
    }
  }

  /**
   * Unlink or logout: wipe everything this gateway kept - config, queued
   * inbound bodies, seen ids, acks, command dedupe, import watermark. Nothing
   * may survive an account switch, and a queued message for a removed config
   * must not upload later under a new account.
   */
  fun clearAll(context: Context) {
    synchronized(LOCK) {
      SmsSecrets.clear()
      prefs(context).edit().clear().commit()
    }
  }

  /* ------------------------------------------------------------- inbound queue */

  fun inboundQueue(context: Context): List<JSONObject> {
    synchronized(LOCK) {
      val array = parseArray(prefs(context).getString(KEY_INBOUND_QUEUE, null))
      return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
    }
  }

  fun inboundQueueSize(context: Context): Int = inboundQueue(context).size

  private fun seenInboundIds(prefs: SharedPreferences): MutableList<String> {
    val array = parseArray(prefs.getString(KEY_INBOUND_SEEN, null))
    val ids = ArrayList<String>(array.length())
    for (index in 0 until array.length()) {
      val id = array.optString(index, "")
      if (id.isNotEmpty()) ids.add(id)
    }
    return ids
  }

  fun isKnownInbound(context: Context, providerId: String): Boolean =
    providerId.isNotEmpty() && providerId in knownInboundIds(context)

  /** Snapshot of queued and recently seen provider ids for bulk history imports. */
  fun knownInboundIds(context: Context): Set<String> {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val ids = HashSet<String>()
      val queue = parseArray(prefs.getString(KEY_INBOUND_QUEUE, null))
      for (index in 0 until queue.length()) {
        queue.optJSONObject(index)?.optString("provider_id")?.takeIf { it.isNotEmpty() }
          ?.let(ids::add)
      }
      ids.addAll(seenInboundIds(prefs))
      return ids
    }
  }

  /** Adds new messages once and returns how many were actually queued. */
  fun enqueueInbound(context: Context, messages: List<JSONObject>): Int {
    if (messages.isEmpty()) return 0
    synchronized(LOCK) {
      val prefs = prefs(context)
      val queue = parseArray(prefs.getString(KEY_INBOUND_QUEUE, null))
      val seen = seenInboundIds(prefs)
      val queuedIds = HashSet<String>()
      for (index in 0 until queue.length()) {
        queue.optJSONObject(index)?.optString("provider_id")?.let(queuedIds::add)
      }
      var added = 0
      for (message in messages) {
        val providerId = message.optString("provider_id").trim()
        if (providerId.isEmpty() || providerId in queuedIds || providerId in seen) continue
        queue.put(JSONObject(message.toString()))
        queuedIds.add(providerId)
        seen.add(providerId)
        added++
      }
      if (added > 0) {
        val editor = prefs.edit().putString(KEY_INBOUND_QUEUE, queue.toString())
        while (seen.size > MAX_SEEN_INBOUND) seen.removeAt(0)
        editor.putString(KEY_INBOUND_SEEN, JSONArray(seen).toString())
        commit(editor)
      }
      return added
    }
  }

  /** Removes the uploaded rows and returns how many were actually dropped. */
  fun removeQueuedInbound(context: Context, providerIds: Set<String>): Int {
    if (providerIds.isEmpty()) return 0
    synchronized(LOCK) {
      val prefs = prefs(context)
      val queue = parseArray(prefs.getString(KEY_INBOUND_QUEUE, null))
      val kept = JSONArray()
      var removed = 0
      for (index in 0 until queue.length()) {
        val item = queue.optJSONObject(index) ?: continue
        if (item.optString("provider_id") in providerIds) {
          removed++
        } else {
          kept.put(item)
        }
      }
      if (removed > 0) {
        commit(prefs.edit().putString(KEY_INBOUND_QUEUE, kept.toString()))
      }
      return removed
    }
  }

  /* --------------------------------------------------------------- command acks */

  fun pendingAcks(context: Context): List<Ack> {
    synchronized(LOCK) {
      val array = parseArray(prefs(context).getString(KEY_PENDING_ACKS, null))
      return (0 until array.length()).mapNotNull { index ->
        val item = array.optJSONObject(index) ?: return@mapNotNull null
        val id = item.optString("command_id").trim()
        if (id.isEmpty()) return@mapNotNull null
        Ack(
          commandId = id,
          outcome = item.optString("outcome", "failed"),
          error = item.optString("error", "").takeIf { it.isNotEmpty() },
        )
      }
    }
  }

  /**
   * Stores the strongest known outcome for one command. A late `failed` can
   * replace an earlier `sent`; a stale `sent` can never hide a `failed` or a
   * delivery report.
   */
  fun enqueueAck(context: Context, commandId: String, outcome: String, error: String? = null) {
    if (commandId.isEmpty()) return
    synchronized(LOCK) {
      val prefs = prefs(context)
      val array = parseArray(prefs.getString(KEY_PENDING_ACKS, null))
      var found = false
      for (index in 0 until array.length()) {
        val item = array.optJSONObject(index) ?: continue
        if (item.optString("command_id") != commandId) continue
        found = true
        val existing = item.optString("outcome", "sent")
        if (SmsLogic.ackPriority(outcome) >= SmsLogic.ackPriority(existing)) {
          item.put("outcome", SmsLogic.mergeAckOutcome(existing, outcome))
          if (error.isNullOrEmpty()) item.remove("error") else item.put("error", error)
        }
        break
      }
      if (!found) {
        array.put(
          JSONObject()
            .put("command_id", commandId)
            .put("outcome", outcome)
            .apply { if (!error.isNullOrEmpty()) put("error", error) },
        )
      }
      clearInflightLocked(prefs, commandId)
      commit(prefs.edit().putString(KEY_PENDING_ACKS, array.toString()))
    }
  }

  fun removeAckIf(context: Context, commandId: String, outcome: String) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val array = parseArray(prefs.getString(KEY_PENDING_ACKS, null))
      val kept = JSONArray()
      for (index in 0 until array.length()) {
        val item = array.optJSONObject(index) ?: continue
        val same = item.optString("command_id") == commandId &&
          item.optString("outcome") == outcome
        if (!same) kept.put(item)
      }
      commit(prefs.edit().putString(KEY_PENDING_ACKS, kept.toString()))
    }
  }

  fun hasAckFor(context: Context, commandId: String): Boolean =
    pendingAcks(context).any { it.commandId == commandId }

  /* ---------------------------------------------------------- command dedupe */

  fun isCommandProcessed(context: Context, commandId: String): Boolean {
    synchronized(LOCK) {
      val array = parseArray(prefs(context).getString(KEY_PROCESSED_COMMANDS, null))
      for (index in 0 until array.length()) {
        if (array.optString(index) == commandId) return true
      }
      return false
    }
  }

  /** Persisted before the SMS is handed to the radio, so it cannot be sent twice. */
  fun markCommandProcessed(context: Context, commandId: String) {
    if (commandId.isEmpty()) return
    synchronized(LOCK) {
      val prefs = prefs(context)
      val array = parseArray(prefs.getString(KEY_PROCESSED_COMMANDS, null))
      for (index in 0 until array.length()) {
        if (array.optString(index) == commandId) return
      }
      array.put(commandId)
      while (array.length() > MAX_PROCESSED_COMMANDS) array.remove(0)
      commit(prefs.edit().putString(KEY_PROCESSED_COMMANDS, array.toString()))
    }
  }

  /**
   * Persists that a claimed command is about to be handed to the radio and
   * records it as inflight in one atomic commit. The processed id prevents a
   * second send; the inflight marker lets the next process emit a failed ack
   * if this one dies before SmsManager is called.
   */
  fun markCommandInflight(context: Context, commandId: String) {
    if (commandId.isEmpty()) return
    synchronized(LOCK) {
      val prefs = prefs(context)
      val array = parseArray(prefs.getString(KEY_PROCESSED_COMMANDS, null))
      var present = false
      for (index in 0 until array.length()) {
        if (array.optString(index) == commandId) {
          present = true
          break
        }
      }
      if (!present) {
        array.put(commandId)
        while (array.length() > MAX_PROCESSED_COMMANDS) array.remove(0)
      }
      val inflight = parseObject(prefs.getString(KEY_INFLIGHT, null))
      inflight.put(commandId, System.currentTimeMillis())
      commit(
        prefs.edit()
          .putString(KEY_PROCESSED_COMMANDS, array.toString())
          .putString(KEY_INFLIGHT, inflight.toString()),
      )
    }
  }

  /* --------------------------------------------------------------- inflight */

  fun clearInflight(context: Context, commandId: String) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      clearInflightLocked(prefs, commandId)
    }
  }

  private fun clearInflightLocked(prefs: SharedPreferences, commandId: String) {
    val inflight = parseObject(prefs.getString(KEY_INFLIGHT, null))
    if (!inflight.has(commandId)) return
    inflight.remove(commandId)
    commit(prefs.edit().putString(KEY_INFLIGHT, inflight.toString()))
  }

  /**
   * Commands claimed but never handed to SmsManager (the process died in
   * between) are acked as failed instead of being sent a second time.
   */
  fun staleInflight(context: Context): List<String> {
    synchronized(LOCK) {
      val inflight = parseObject(prefs(context).getString(KEY_INFLIGHT, null))
      val now = System.currentTimeMillis()
      return inflight.keys().asSequence().filter { id ->
        now - inflight.optLong(id, 0L) > MAX_INFLIGHT_AGE_MS
      }.toList()
    }
  }

  /* --------------------------------------------------------------- import */

  fun importWatermark(context: Context): Pair<Long, Long> {
    synchronized(LOCK) {
      val prefs = prefs(context)
      return prefs.getLong(KEY_IMPORT_DATE, 0L) to prefs.getLong(KEY_IMPORT_ID, 0L)
    }
  }

  fun setImportWatermark(context: Context, dateMs: Long, providerId: Long) {
    synchronized(LOCK) {
      val prefs = prefs(context)
      val (currentDate, currentId) = prefs.getLong(KEY_IMPORT_DATE, 0L) to
        prefs.getLong(KEY_IMPORT_ID, 0L)
      if (SmsLogic.watermarkAdvances(currentDate, currentId, dateMs, providerId)) {
        commit(
          prefs.edit()
            .putLong(KEY_IMPORT_DATE, dateMs)
            .putLong(KEY_IMPORT_ID, providerId),
        )
      }
    }
  }

  /* ---------------------------------------------------------------- retry */

  fun hasPendingWork(context: Context): Boolean {
    if (readConfig(context) == null) return false
    if (inboundQueueSize(context) > 0 || pendingAcks(context).isNotEmpty()) return true
    return synchronized(LOCK) {
      parseObject(prefs(context).getString(KEY_INFLIGHT, null)).length() > 0
    }
  }

  fun retryBackoff(context: Context): Long =
    prefs(context).getLong(KEY_RETRY_BACKOFF, 60_000L).coerceIn(60_000L, 15 * 60_000L)

  fun setRetryBackoff(context: Context, value: Long) {
    prefs(context).edit().putLong(KEY_RETRY_BACKOFF, value.coerceIn(60_000L, 15 * 60_000L)).apply()
  }

  fun resetRetryBackoff(context: Context) {
    prefs(context).edit().remove(KEY_RETRY_BACKOFF).apply()
  }
}
