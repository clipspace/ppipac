package dev.ppipac.mobile.sms

import java.security.MessageDigest

/**
 * Pure SMS bookkeeping shared by the Android module and its JVM tests.
 *
 * Nothing here touches Android: provider-id derivation, ack priority and the
 * import watermark are exactly the pieces where a bug loses or duplicates a
 * message, so they live where a plain unit test can exercise them.
 */
internal object SmsLogic {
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

  /**
   * Id for a message the live receiver saw: a content hash. The same PDU
   * imported later from the system provider produces the same id, while two
   * identical texts sent at different times differ by their timestamp.
   */
  fun receivedProviderId(dateMs: Long, address: String, body: String): String =
    "rcv:" + sha1("$dateMs|$address|$body")

  /** Stable id for a system-provider row (history import). */
  fun importProviderId(providerRowId: Long): String = "sms:$providerRowId"

  /**
   * How strongly one ack outcome may replace another. A delivery report is
   * the strongest (it proves the SMS left), `failed` beats an optimistic
   * `sent` but must never downgrade a delivery report, and a late `sent`
   * never hides a `failed` or a delivery report.
   */
  fun ackPriority(outcome: String): Int = when (outcome) {
    "delivered" -> 3
    "failed" -> 2
    else -> 1 // "sent"
  }

  /** The outcome to keep when two reports for the same command arrive. */
  fun mergeAckOutcome(existing: String, incoming: String): String =
    if (ackPriority(incoming) >= ackPriority(existing)) incoming else existing

  /**
   * Strictly ordered `(date, provider id)` watermark: a tie on date advances
   * by id, so an import never re-reads a row it already uploaded.
   */
  fun watermarkAdvances(
    currentDate: Long,
    currentId: Long,
    date: Long,
    id: Long,
  ): Boolean = date > currentDate || (date == currentDate && id > currentId)

  /**
   * Best-effort address fallback when the platform cannot produce E.164. It
   * never invents a country code from leading digits: an explicit `+`/`00`
   * stays international, a bare national number stays digits-only, and a
   * shortcode/name keeps its text.
   */
  fun fallbackAddress(raw: String?): String {
    val trimmed = raw?.trim().orEmpty()
    if (trimmed.isEmpty()) return ""
    val digits = trimmed.filter { it.isDigit() }
    if (digits.isEmpty()) return trimmed
    return when {
      trimmed.startsWith("+") -> "+$digits"
      trimmed.startsWith("00") -> "+" + digits.removePrefix("00")
      else -> digits
    }
  }

  /**
   * Alphanumeric sender ids cannot receive a reply. A number of any length
   * (including a shortcode) can.
   */
  fun isReplyableAddress(address: String): Boolean {
    val trimmed = address.trim()
    if (trimmed.isEmpty()) return false
    if (trimmed.any { it.isLetter() }) return false
    return trimmed.any { it.isDigit() }
  }
}
