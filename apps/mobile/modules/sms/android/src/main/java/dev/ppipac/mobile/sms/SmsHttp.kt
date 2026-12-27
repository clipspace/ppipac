package dev.ppipac.mobile.sms

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

private const val TAG = "ppipac-sms"
private const val CONNECT_TIMEOUT_MS = 8_000
private const val READ_TIMEOUT_MS = 15_000
// Broadcast receivers only have a short goAsync window; one request must fit.
private const val SHORT_CONNECT_TIMEOUT_MS = 3_000
private const val SHORT_READ_TIMEOUT_MS = 6_000

private val shortTimeouts = ThreadLocal<Boolean>()

internal data class SmsHttpResponse(val code: Int, val body: String?)

/**
 * Minimal native HTTP client. The SMS path must work while JS is dead, so it
 * cannot use fetch or any React Native networking; only the JDK and org.json.
 */
internal object SmsHttp {
  /** Run [block] with receiver-sized HTTP timeouts on this thread. */
  fun <T> withShortTimeouts(block: () -> T): T {
    shortTimeouts.set(true)
    return try {
      block()
    } finally {
      shortTimeouts.remove()
    }
  }

  private fun shortTimeout(): Boolean = shortTimeouts.get() == true

  private fun endpoint(config: SmsStore.Config, path: String): URL {
    val base = config.baseUrl.trim().trimEnd('/')
    return URL("$base/api/v1$path")
  }

  private fun request(
    config: SmsStore.Config,
    method: String,
    path: String,
    body: JSONObject? = null,
  ): SmsHttpResponse {
    var connection: HttpURLConnection? = null
    return try {
      connection = endpoint(config, path).openConnection() as HttpURLConnection
      connection.requestMethod = method
      val short = shortTimeout()
      connection.connectTimeout = if (short) SHORT_CONNECT_TIMEOUT_MS else CONNECT_TIMEOUT_MS
      connection.readTimeout = if (short) SHORT_READ_TIMEOUT_MS else READ_TIMEOUT_MS
      // Never follow a redirect with the device bearer token attached.
      connection.instanceFollowRedirects = false
      connection.setRequestProperty("Accept", "application/json")
      connection.setRequestProperty("Authorization", "Bearer ${config.deviceToken}")
      if (body != null) {
        val bytes = body.toString().toByteArray(Charsets.UTF_8)
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        connection.setFixedLengthStreamingMode(bytes.size)
        connection.outputStream.use { it.write(bytes) }
      }
      val code = connection.responseCode
      val stream = if (code in 200..299) connection.inputStream else connection.errorStream
      val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
      SmsHttpResponse(code, text)
    } catch (error: IOException) {
      Log.d(TAG, "SMS HTTP $method $path failed: ${error.message}")
      SmsHttpResponse(0, null)
    } catch (error: Exception) {
      Log.w(TAG, "SMS HTTP $method $path failed", error)
      SmsHttpResponse(0, null)
    } finally {
      connection?.disconnect()
    }
  }

  fun heartbeat(config: SmsStore.Config): Boolean {
    val response = request(
      config,
      "POST",
      "/sms/heartbeat",
      JSONObject().put("device_id", config.deviceId),
    )
    return response.code in 200..299
  }

  fun commands(config: SmsStore.Config): JSONArray? {
    val response = request(config, "GET", "/sms/commands?limit=20")
    if (response.code !in 200..299) return null
    return try {
      JSONObject(response.body ?: "{}").optJSONArray("commands") ?: JSONArray()
    } catch (error: Exception) {
      Log.w(TAG, "could not parse the SMS command list", error)
      null
    }
  }

  internal data class ClaimResult(val code: Int, val command: JSONObject?)

  /** `code` 200..299 carries the claimed command (or null body); 409/404 means skip. */
  fun claim(config: SmsStore.Config, commandId: String): ClaimResult {
    val encoded = URLEncoder.encode(commandId, "UTF-8").replace("+", "%20")
    val response = request(
      config,
      "POST",
      "/sms/commands/$encoded/claim",
      JSONObject().put("device_id", config.deviceId),
    )
    if (response.code !in 200..299) return ClaimResult(response.code, null)
    val command = try {
      JSONObject(response.body ?: "{}").optJSONObject("command")
    } catch (error: Exception) {
      Log.w(TAG, "could not parse a claimed SMS command", error)
      null
    }
    return ClaimResult(response.code, command)
  }

  fun ack(
    config: SmsStore.Config,
    commandId: String,
    outcome: String,
    error: String?,
  ): Int {
    val encoded = URLEncoder.encode(commandId, "UTF-8").replace("+", "%20")
    val body = JSONObject()
      .put("device_id", config.deviceId)
      .put("outcome", outcome)
      .apply { if (!error.isNullOrEmpty()) put("error", error) }
    return request(config, "POST", "/sms/commands/$encoded/ack", body).code
  }

  fun postInbound(config: SmsStore.Config, messages: List<JSONObject>): Boolean {
    if (messages.isEmpty()) return true
    val array = JSONArray()
    for (message in messages) array.put(JSONObject(message.toString()))
    val body = JSONObject()
      .put("device_id", config.deviceId)
      .put("messages", array)
    if (messages.all { it.optBoolean("import", false) }) {
      body.put("import", true)
    }
    val response = request(config, "POST", "/sms/inbound", body)
    return response.code in 200..299
  }
}
