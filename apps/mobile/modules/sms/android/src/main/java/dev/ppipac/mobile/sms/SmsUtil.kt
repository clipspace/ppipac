package dev.ppipac.mobile.sms

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.telephony.PhoneNumberUtils
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import java.security.MessageDigest

/** Small helpers shared by the module, the receivers and the history import. */
internal object SmsUtil {
  const val SEND = Manifest.permission.SEND_SMS
  const val RECEIVE = Manifest.permission.RECEIVE_SMS
  const val READ = Manifest.permission.READ_SMS
  const val PHONE_STATE = Manifest.permission.READ_PHONE_STATE

  fun granted(context: Context, permission: String): Boolean =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

  /** The shape the JS module promises for both permission methods. */
  fun permissionMap(context: Context): Map<String, Any?> = mapOf(
    "send" to granted(context, SEND),
    "receive" to granted(context, RECEIVE),
    "read" to granted(context, READ),
    "phoneState" to granted(context, PHONE_STATE),
  )

  /**
   * Best-effort E.164 normalisation. A shortcode (e.g. "1234") is not a phone
   * number and has no country context, so it falls back to the sanitized form
   * instead of being dropped.
   */
  fun normalizeAddress(context: Context, raw: String?): String {
    val trimmed = raw?.trim().orEmpty()
    if (trimmed.isEmpty()) return ""
    val iso = runCatching {
      val telephony = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
      telephony?.networkCountryIso?.takeIf { it.isNotBlank() }
        ?: telephony?.simCountryIso?.takeIf { it.isNotBlank() }
        ?: java.util.Locale.getDefault().country?.takeIf { it.isNotBlank() }
    }.getOrNull()
    val e164 = runCatching {
      PhoneNumberUtils.formatNumberToE164(trimmed, iso)
    }.getOrNull()
    if (!e164.isNullOrEmpty()) return e164

    val digits = trimmed.filter { it.isDigit() }
    if (digits.isEmpty()) return trimmed
    return if (trimmed.startsWith("+")) "+$digits" else digits
  }

  fun sha1(value: String): String {
    val digest = MessageDigest.getInstance("SHA-1")
    val bytes = digest.digest(value.toByteArray(Charsets.UTF_8))
    val out = StringBuilder(bytes.size * 2)
    for (byte in bytes) {
      val number = byte.toInt() and 0xff
      if (number < 0x10) out.append('0')
      out.append(Integer.toHexString(number))
    }
    return out.toString()
  }

  fun asLong(value: Any?): Long? = when (value) {
    is Number -> value.toLong()
    is String -> value.trim().toLongOrNull()
    else -> null
  }
}
