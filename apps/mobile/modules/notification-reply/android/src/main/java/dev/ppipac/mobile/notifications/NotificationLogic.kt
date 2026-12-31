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

/** Bounded avatar fetch retry policy shared by the native notification loader. */
const val AVATAR_MAX_RETRIES = 2
private val AVATAR_RETRY_DELAYS_MS = longArrayOf(500L, 1500L)
/** Bounded deferred retries after the immediate attempts fail transiently. */
const val AVATAR_MAX_DEFERRED_RETRIES = 2
private val AVATAR_DEFERRED_RETRY_DELAYS_MS = longArrayOf(5_000L, 20_000L)
const val AVATAR_NEGATIVE_CACHE_TTL_MS = 12L * 1000
/** Transient failures cool down briefly instead of being treated as permanent. */
const val AVATAR_TRANSIENT_NEGATIVE_TTL_MS = 3L * 1000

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
  /** Attachment metadata copied from the FCM data payload (snake_case keys). */
  val mediaId: String = "",
  val mediaKind: String = "",
  val mediaMimeType: String = "",
  val mediaSizeBytes: Long? = null,
  val mediaWidth: Int? = null,
  val mediaHeight: Int? = null,
  val mediaDurationMs: Long? = null,
  val mediaFileName: String = "",
  val thumbnailAvailable: Boolean = false,
)

/** Media metadata extracted from one FCM data map, all strings as FCM sends them. */
data class PushMediaMetadata(
  val mediaId: String = "",
  val mediaKind: String = "",
  val mediaMimeType: String = "",
  val mediaSizeBytes: Long? = null,
  val mediaWidth: Int? = null,
  val mediaHeight: Int? = null,
  val mediaDurationMs: Long? = null,
  val mediaFileName: String = "",
  val thumbnailAvailable: Boolean = false,
)

/**
 * Pure bookkeeping shared by the native notification service/receivers and
 * plain JVM tests. Nothing here touches Android, so ordering, dedupe, TTL and
 * the deterministic inline-reply client id can be tested without a device.
 */
object NotificationLogic {
  /** The effective avatar URL for one MessagingStyle sender row. */
  fun senderRowAvatarUrl(
    isGroup: Boolean,
    senderAvatar: String?,
    chatAvatar: String?,
  ): String {
    val sender = senderAvatar?.trim().orEmpty()
    if (sender.isNotEmpty()) return sender
    if (isGroup) return ""
    return chatAvatar?.trim().orEmpty()
  }

  /**
   * Resolve the sender-row avatar for a stored [ThreadLine]. A line's own URL
   * wins. If it is empty (older stored rows or pushes that omitted
   * `sender_avatar`), use the matching push sender's URL, then the persisted
   * per-sender URL, and only for a 1:1 chat the chat photo. A group row never
   * borrows the group photo as a member's face.
   */
  fun senderRowAvatarUrlForLine(
    isGroup: Boolean,
    lineAvatar: String?,
    lineSenderId: String,
    chatAvatar: String?,
    latestSenderId: String? = null,
    latestSenderAvatar: String? = null,
    persistedSenderAvatarUrl: String? = null,
  ): String {
    val own = lineAvatar?.trim().orEmpty()
    if (own.isNotEmpty()) return own
    val latestId = latestSenderId?.trim().orEmpty()
    val latest = latestSenderAvatar?.trim().orEmpty()
    if (latest.isNotEmpty() && lineSenderId.trim().isNotEmpty() && lineSenderId.trim() == latestId) {
      return latest
    }
    val persisted = persistedSenderAvatarUrl?.trim().orEmpty()
    if (persisted.isNotEmpty()) return persisted
    return senderRowAvatarUrl(isGroup, null, chatAvatar)
  }

  /** The conversation icon URL: group photo, or the 1:1 contact photo. */
  fun conversationAvatarUrl(
    isGroup: Boolean,
    chatAvatar: String?,
    senderAvatar: String?,
  ): String? {
    val chat = chatAvatar?.trim().orEmpty()
    if (isGroup) return chat.ifEmpty { null }
    return senderAvatar?.trim().orEmpty().ifEmpty { chat }.ifEmpty { null }
  }

  /**
   * Stable per-sender cache key: `chatId + senderId` (falling back to the
   * display name only for legacy rows that never carried a sender id). Returns
   * null when either half is missing so unattributed rows never share a face.
   */
  fun senderAvatarCacheKey(
    chatId: String,
    senderId: String,
    senderName: String = "",
  ): String? {
    val chat = chatId.trim()
    val identity = senderId.trim().ifEmpty { senderName.trim() }
    if (chat.isEmpty() || identity.isEmpty()) return null
    return "$chat\u0000$identity"
  }

  data class SenderAvatarNeed(
    val url: String,
    val senderId: String,
    val senderName: String,
    val cacheKey: String?,
  )

  /**
   * Decide which sender avatar URLs a banner render still has to fetch.
   *
   * Rows whose URL is already cached need nothing. Rows covered by a
   * per-sender last-good bitmap render immediately from that fallback; only
   * the sender's newest URL is refreshed in the background, so stale history
   * URLs are not re-fetched. Outgoing ("You") rows never request an avatar.
   */
  fun senderAvatarNeeds(
    chatId: String?,
    isGroup: Boolean,
    lines: List<ThreadLine>,
    chatAvatar: String?,
    urlCached: (String) -> Boolean,
    senderLastGoodExists: (String) -> Boolean,
    latestSenderId: String? = null,
    latestSenderAvatar: String? = null,
    persistedSenderAvatarUrl: (String) -> String? = { null },
  ): List<SenderAvatarNeed> {
    val needs = LinkedHashMap<String, SenderAvatarNeed>()
    val latestBySender = LinkedHashMap<String, SenderAvatarNeed>()
    for (line in lines) {
      if (line.isOutgoing) continue
      val cacheKey = senderAvatarCacheKey(chatId.orEmpty(), line.senderId, line.sender)
      val url = senderRowAvatarUrlForLine(
        isGroup = isGroup,
        lineAvatar = line.avatar,
        lineSenderId = line.senderId,
        chatAvatar = chatAvatar,
        latestSenderId = latestSenderId,
        latestSenderAvatar = latestSenderAvatar,
        persistedSenderAvatarUrl = cacheKey?.let(persistedSenderAvatarUrl),
      )
      if (url.isEmpty()) continue
      val need = SenderAvatarNeed(url, line.senderId, line.sender, cacheKey)
      if (cacheKey != null) latestBySender[cacheKey] = need
      if (urlCached(url)) continue
      if (cacheKey != null && senderLastGoodExists(cacheKey)) continue
      needs.putIfAbsent((cacheKey ?: "") + "|" + url, need)
    }
    for ((cacheKey, need) in latestBySender) {
      if (urlCached(need.url)) continue
      needs.putIfAbsent(cacheKey + "|" + need.url, need)
    }
    return needs.values.toList()
  }

  /**
   * Whether an avatar completion may silently re-post a banner. The token is
   * the ownership generation: a newer banner/placeholder blocks the update,
   * while a slot drift from a silent placeholder/confirmation no longer
   * strands the real photo behind initials. A dismissed banner is never
   * resurrected.
   */
  fun shouldRepostBanner(
    expectedChatId: String?,
    currentChatId: String?,
    expectedBannerToken: Long,
    currentBannerToken: Long,
    expectedSlot: Long,
    currentSlot: Long,
    hasPendingPlaceholder: Boolean,
    bannerActive: Boolean,
  ): Boolean {
    if (!bannerActive) return false
    if (expectedChatId != currentChatId) return false
    if (hasPendingPlaceholder) return false
    if (expectedBannerToken > 0L) {
      return expectedBannerToken == currentBannerToken
    }
    return expectedSlot <= 0L || expectedSlot == currentSlot
  }

  /** Whether an HTTP status from an image fetch is worth retrying. */
  fun isRetryableImageStatus(code: Int): Boolean =
    code == 403 ||
      code == 408 ||
      code == 425 ||
      code == 429 ||
      code in 500..599

  /** Backoff before retry [retryIndex] (0-based): 500ms, then 1500ms. */
  fun avatarRetryDelayMs(retryIndex: Int): Long {
    val index = retryIndex.coerceAtLeast(0)
    return AVATAR_RETRY_DELAYS_MS.getOrElse(index) { AVATAR_RETRY_DELAYS_MS.last() }
  }

  /** Backoff before deferred retry [retryIndex]: 5s, then 20s. */
  fun avatarDeferredRetryDelayMs(retryIndex: Int): Long {
    val index = retryIndex.coerceAtLeast(0)
    return AVATAR_DEFERRED_RETRY_DELAYS_MS.getOrElse(index) {
      AVATAR_DEFERRED_RETRY_DELAYS_MS.last()
    }
  }

  fun shouldRetryAvatar(
    retryable: Boolean,
    retriesDone: Int,
    maxRetries: Int = AVATAR_MAX_RETRIES,
  ): Boolean = retryable && retriesDone < maxRetries.coerceAtLeast(0)

  fun shouldRetryAvatarLater(
    retryable: Boolean,
    deferredRetriesDone: Int,
    maxRetries: Int = AVATAR_MAX_DEFERRED_RETRIES,
  ): Boolean = retryable && deferredRetriesDone < maxRetries.coerceAtLeast(0)

  /** Negative-cache cooldown: permanent failures wait longer than transient ones. */
  fun avatarNegativeTtlMs(retryableFailure: Boolean): Long =
    if (retryableFailure) AVATAR_TRANSIENT_NEGATIVE_TTL_MS else AVATAR_NEGATIVE_CACHE_TTL_MS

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

  /**
   * Parse the server push's media metadata strings (`media_id`, `media_kind`,
   * `media_mime_type`, `media_size_bytes`, `media_width`, `media_height`,
   * `media_duration_ms`, `media_file_name`, `thumbnail_available`). Missing,
   * blank or malformed values become defaults/null instead of throwing.
   */
  fun parseMediaMetadata(data: Map<String, String>): PushMediaMetadata {
    fun value(key: String): String = data[key]?.trim().orEmpty()
    fun nonNegativeLong(key: String): Long? =
      value(key).toLongOrNull()?.takeIf { it >= 0L }
    fun positiveInt(key: String): Int? =
      value(key).toIntOrNull()?.takeIf { it > 0 }
    val thumb = value("thumbnail_available").lowercase()
    return PushMediaMetadata(
      mediaId = value("media_id"),
      mediaKind = value("media_kind"),
      mediaMimeType = value("media_mime_type"),
      mediaSizeBytes = nonNegativeLong("media_size_bytes"),
      mediaWidth = positiveInt("media_width"),
      mediaHeight = positiveInt("media_height"),
      mediaDurationMs = nonNegativeLong("media_duration_ms"),
      mediaFileName = value("media_file_name"),
      thumbnailAvailable = thumb == "true" || thumb == "1" || thumb == "yes",
    )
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
    replyToken: String = "",
  ): String {
    val fields = mutableListOf(
      notificationId,
      notificationDate,
      messageId,
      action,
      chatId,
      text,
    )
    // Per-reply nonce (rotated after every inline reply): same action replay
    // keeps the same token/client id; a new identical reply gets a new one.
    val token = replyToken.trim()
    if (token.isNotEmpty()) fields.add(token)
    val seed = fields.joinToString("\u0000")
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

/**
 * Short in-memory negative cache for failed avatar fetches. A new message/push
 * clears the affected URLs so the latest avatar is retried right away instead
 * of staying stuck behind an old failure.
 */
class AvatarNegativeCache(private val ttlMs: Long = AVATAR_NEGATIVE_CACHE_TTL_MS) {
  private val blockedUntil = HashMap<String, Long>()

  fun isBlocked(key: String, now: Long = System.currentTimeMillis()): Boolean {
    val until = blockedUntil[key] ?: return false
    if (until <= now) {
      blockedUntil.remove(key)
      return false
    }
    return true
  }

  fun markFailed(
    key: String,
    now: Long = System.currentTimeMillis(),
    ttl: Long = ttlMs,
  ) {
    blockedUntil[key] = now + ttl.coerceAtLeast(0L)
  }

  fun clear(key: String) {
    blockedUntil.remove(key)
  }

  fun clearAll() {
    blockedUntil.clear()
  }
}
