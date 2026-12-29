package dev.ppipac.mobile.notifications

const val DIRECTION_INCOMING = "incoming"
const val DIRECTION_OUTGOING = "outgoing"
const val STATUS_SENT = "sent"
const val STATUS_PENDING = "pending"
const val STATUS_FAILED = "failed"
const val MAX_HISTORY_LINES = 5
const val LINE_TTL_MS = 2 * 60 * 60 * 1000L
const val MAX_PENDING_PUSHES = 50
const val PENDING_PUSH_TTL_MS = 24 * 60 * 60 * 1000L
const val PENDING_TEXT_RECONCILE_MS = 2 * 60 * 1000L

/** One message row kept in a conversation notification. */
data class ThreadLine(
  val at: Long,
  val sender: String,
  val senderId: String,
  val avatar: String,
  val text: String,
  val direction: String = DIRECTION_INCOMING,
  val status: String = STATUS_SENT,
  val clientId: String = "",
  val messageId: String = "",
  val replyToken: String = "",
) {
  val isOutgoing: Boolean get() = direction == DIRECTION_OUTGOING
}

/** A conversation's recent messages, newest last. */
data class NotificationThread(
  val title: String,
  val lines: List<ThreadLine>,
  val isGroup: Boolean,
  val unread: Int,
)

/** One incoming FCM push kept so JS can seed a killed app's chat cache. */
data class PendingPushMessage(
  val chatId: String,
  val messageId: String,
  val text: String,
  val senderName: String,
  val senderId: String,
  val kind: String,
  val timestamp: Long,
  val source: String,
  val picture: String,
  val avatar: String,
  val senderAvatar: String,
  val title: String,
  val isGroup: Boolean,
  val unread: Int,
  val body: String,
  val receivedAt: Long,
)

/**
 * Pure bookkeeping shared by the native notification service/receivers and
 * plain JVM tests. Nothing here touches Android, so ordering, dedupe, TTL and
 * the deterministic inline-reply client id can be tested without a device.
 */
object NotificationLogic {
  /** Text shown in the MessagingStyle row, including send state for own rows. */
  fun lineDisplayText(line: ThreadLine): String = when {
    !line.isOutgoing -> line.text
    line.status == STATUS_PENDING -> "${line.text} · Sending…"
    line.status == STATUS_FAILED -> "${line.text} · Not sent"
    else -> line.text
  }

  fun pruneLines(
    lines: List<ThreadLine>,
    now: Long,
    ttlMs: Long = LINE_TTL_MS,
  ): List<ThreadLine> = lines.filter { now - it.at <= ttlMs }

  /**
   * Append an incoming message. A duplicate FCM delivery with the same
   * messageId is ignored so the thread never doubles a row. Expired rows are
   * dropped and the thread keeps only the newest [maxHistory] rows.
   */
  fun appendIncomingLine(
    lines: List<ThreadLine>,
    line: ThreadLine,
    now: Long,
    maxHistory: Int = MAX_HISTORY_LINES,
  ): List<ThreadLine> {
    val messageId = line.messageId.trim()
    if (messageId.isNotEmpty() && lines.any { !it.isOutgoing && it.messageId == messageId }) {
      return pruneLines(lines, now)
    }
    val live = pruneLines(lines, now)
    return (live + line).takeLast(maxHistory.coerceAtLeast(1))
  }

  /**
   * Append (or refresh) an own reply waiting for its send result. Keyed by
   * the deterministic client id and the reply token, so a replayed receiver
   * action never adds a second pending row.
   */
  fun appendOutgoingPending(
    lines: List<ThreadLine>,
    text: String,
    clientId: String,
    replyToken: String,
    at: Long,
    maxHistory: Int = MAX_HISTORY_LINES,
  ): List<ThreadLine> {
    val id = clientId.trim()
    val token = replyToken.trim()
    val existingIndex = lines.indexOfLast { line ->
      line.isOutgoing &&
        (
          (id.isNotEmpty() && line.clientId == id) ||
            (line.clientId.isEmpty() && token.isNotEmpty() && line.replyToken == token)
          )
    }
    if (existingIndex >= 0) {
      val updated = lines.toMutableList()
      val old = updated[existingIndex]
      updated[existingIndex] = old.copy(
        text = text,
        status = STATUS_PENDING,
        clientId = old.clientId.ifEmpty { id },
        replyToken = old.replyToken.ifEmpty { token },
      )
      return updated.takeLast(maxHistory.coerceAtLeast(1))
    }
    val pending = ThreadLine(
      at = at,
      sender = "You",
      senderId = "me",
      avatar = "",
      text = text,
      direction = DIRECTION_OUTGOING,
      status = STATUS_PENDING,
      clientId = id,
      replyToken = token,
    )
    return (lines + pending).takeLast(maxHistory.coerceAtLeast(1))
  }

  /**
   * Update the status of an own message identified by reply token, client id
   * or network id. A late failure never downgrades an already sent row.
   */
  fun markOutgoingStatus(
    lines: List<ThreadLine>,
    status: String,
    replyToken: String = "",
    clientId: String = "",
    messageId: String = "",
  ): List<ThreadLine> {
    val token = replyToken.trim()
    val client = clientId.trim()
    val remote = messageId.trim()
    if (token.isEmpty() && client.isEmpty() && remote.isEmpty()) return lines
    val byClient = if (client.isNotEmpty()) {
      lines.indexOfLast { it.isOutgoing && it.clientId == client }
    } else {
      -1
    }
    val index = if (byClient >= 0) {
      byClient
    } else {
      lines.indexOfLast { line ->
        line.isOutgoing &&
          ((remote.isNotEmpty() && line.messageId == remote) ||
            (token.isNotEmpty() && line.replyToken == token))
      }
    }
    if (index < 0) return lines
    val old = lines[index]
    val nextStatus = if (old.status == STATUS_SENT && status != STATUS_SENT) {
      old.status
    } else {
      status
    }
    val updated = old.copy(
      status = nextStatus,
      clientId = old.clientId.ifEmpty { client },
      messageId = old.messageId.ifEmpty { remote },
    )
    if (updated == old) return lines
    return lines.toMutableList().also { it[index] = updated }
  }

  /**
   * Record an outgoing message sent from the app/JS while a notification
   * thread exists. Deduped by client id / message id; a matching recent
   * pending inline reply is promoted instead of duplicated. Returns null when
   * the row was already present in the same state (no refresh needed).
   */
  fun appendSentMessage(
    lines: List<ThreadLine>,
    text: String,
    clientId: String,
    messageId: String,
    at: Long,
    maxHistory: Int = MAX_HISTORY_LINES,
  ): List<ThreadLine>? {
    val id = clientId.trim()
    val remote = messageId.trim()
    val duplicateIndex = lines.indexOfLast { line ->
      line.isOutgoing &&
        ((id.isNotEmpty() && line.clientId == id) ||
          (remote.isNotEmpty() && line.messageId == remote))
    }
    if (duplicateIndex >= 0) {
      val old = lines[duplicateIndex]
      val updated = old.copy(
        text = text.ifEmpty { old.text },
        status = STATUS_SENT,
        clientId = if (id.isNotEmpty()) id else old.clientId,
        messageId = if (remote.isNotEmpty()) remote else old.messageId,
      )
      if (updated == old) return null
      return lines.toMutableList().also { it[duplicateIndex] = updated }
    }
    val pendingIndex = lines.indexOfLast { line ->
      line.isOutgoing &&
        line.status == STATUS_PENDING &&
        line.text == text &&
        at - line.at in 0..PENDING_TEXT_RECONCILE_MS
    }
    if (pendingIndex >= 0) {
      val old = lines[pendingIndex]
      val updated = old.copy(
        status = STATUS_SENT,
        clientId = if (id.isNotEmpty()) id else old.clientId,
        messageId = if (remote.isNotEmpty()) remote else old.messageId,
      )
      return lines.toMutableList().also { it[pendingIndex] = updated }
    }
    val sent = ThreadLine(
      at = at,
      sender = "You",
      senderId = "me",
      avatar = "",
      text = text,
      direction = DIRECTION_OUTGOING,
      status = STATUS_SENT,
      clientId = id,
      messageId = remote,
    )
    return (lines + sent).takeLast(maxHistory.coerceAtLeast(1))
  }

  fun pendingPushKey(message: PendingPushMessage): String {
    val id = message.messageId.trim()
    if (id.isNotEmpty()) return "m:$id"
    return "c:${message.chatId}:${message.timestamp}:${message.text.hashCode()}"
  }

  fun prunePendingPushes(
    messages: List<PendingPushMessage>,
    now: Long,
    ttlMs: Long = PENDING_PUSH_TTL_MS,
    max: Int = MAX_PENDING_PUSHES,
  ): List<PendingPushMessage> =
    messages.filter { now - it.receivedAt <= ttlMs }.takeLast(max.coerceAtLeast(1))

  /** Upsert by message id (or chat+time+text), bounded in count and age. */
  fun upsertPendingPush(
    messages: List<PendingPushMessage>,
    incoming: PendingPushMessage,
    now: Long,
    ttlMs: Long = PENDING_PUSH_TTL_MS,
    max: Int = MAX_PENDING_PUSHES,
  ): List<PendingPushMessage> {
    val key = pendingPushKey(incoming)
    val next = messages.filter { pendingPushKey(it) != key }.toMutableList()
    next.add(incoming)
    return prunePendingPushes(next, now, ttlMs, max)
  }

  /** Exact copy of JS `inlineReplyClientId` in `lib/notification-actions.ts`. */
  fun inlineReplyClientId(
    notificationId: String,
    notificationDate: String,
    messageId: String,
    action: String,
    chatId: String,
    text: String,
  ): String {
    val seed = listOf(
      notificationId,
      notificationDate,
      messageId,
      action,
      chatId,
      text,
    ).joinToString("\u0000")
    return listOf(
      "reply",
      replyHash(seed, 0x00000000),
      replyHash(seed, 0x9e3779b9L.toInt()),
      replyHash(seed, 0x85ebca6bL.toInt()),
      replyHash(seed, 0xc2b2ae35L.toInt()),
    ).joinToString("-")
  }

  private fun replyHash(value: String, offset: Int): String {
    var hash = 0x811c9dc5L.toInt() xor offset
    for (char in value) {
      hash = hash xor char.code
      hash *= 0x01000193
    }
    return Integer.toHexString(hash).padStart(8, '0')
  }
}
