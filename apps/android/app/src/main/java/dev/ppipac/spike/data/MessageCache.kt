package dev.ppipac.spike.data

import java.io.File

/**
 * The durable half of the message cache, translated from the persistence rules
 * in `apps/mobile/lib/query.ts` and `lib/message-cache.ts`.
 *
 * The RN client dehydrates its react-query cache into key-value storage with a
 * version, a save time and a 24 hour ceiling. This port has no `kv` store; the
 * equivalent is one private file with the chats and the pages this device has
 * already seen. The format is line/tab based and escaped so it can be decoded
 * without pulling a JSON implementation into the JVM tests.
 */

data class CachedWorkspace(
    val savedAt: Long,
    /** The last inbox the device saw, newest first. */
    val chats: List<Chat>,
    /** Older history per chat, chronological (oldest first) like `UiState.messages`. */
    val messages: Map<String, List<Message>> = emptyMap(),
    /**
     * Oldest stamp of the newest page per chat when the workspace was saved,
     * so a refetch after restart still tells older loaded pages from the page
     * the server just replaced (v9).
     */
    val newestPageOldest: Map<String, Long> = emptyMap(),
)

/** A tiny seam so the cache policy can be tested without a real file. */
interface CacheStore {
    fun read(): String?
    fun write(text: String)
    fun clear()
}

/** The app's private file. A failed write is not a user-visible failure. */
class CacheFile(private val file: File) : CacheStore {

    override fun read(): String? = try {
        if (file.exists()) file.readText() else null
    } catch (_: Exception) {
        null
    }

    override fun write(text: String) {
        try {
            file.parentFile?.mkdirs()
            val temporary = File(file.parentFile, "${file.name}.tmp")
            temporary.writeText(text)
            if (!temporary.renameTo(file)) {
                file.writeText(text)
                temporary.delete()
            }
        } catch (_: Exception) {
            // The cache is an optimisation, never a user-visible failure.
        }
    }

    override fun clear() {
        try {
            file.delete()
        } catch (_: Exception) {
            // Ignore.
        }
    }
}

object MessageCache {

    const val VERSION = 9
    const val MAX_AGE_MS = 24L * 60 * 60 * 1000
    const val OPTIMISTIC_PREFIX = "local:"
    const val OUTGOING_MATCH_WINDOW_MS = 60_000L
    const val PRESERVE_RECENT_WINDOW_MS = 5 * 60_000L

    private const val HEADER = "ppipac-cache"
    private const val CHAT = "c"
    private const val MESSAGE = "m"
    private const val PAGE = "p"
    /**
     * The row, the four preview-mark facts (v3), the inbox filter/search
     * fields (v7): archived, pinned, snoozed_until, account_id, source and the
     * newest message's text, the newest message's own timestamp (v8) for the
     * stale-head refresh, and that message's client idempotency key (v9).
     */
    private const val CHAT_FIELDS = 22
    /**
     * Eleven message fields, the attachment ref the bubble draws, the
     * missing-attachment reason/size pair (v4), the poll JSON the card
     * reads (v5), and the client idempotency key (v9). Reader triples follow
     * these fixed fields (v6).
     */
    private const val MESSAGE_FIELDS = 27

    /** The server caps a message at 100 readers, so the merged list does too. */
    const val MAX_READERS = 100

    /** `isOptimisticId()` in `message-cache.ts`. */
    fun isOptimisticId(id: String): Boolean = id.startsWith(OPTIMISTIC_PREFIX)

    /** `messageClientId()`: the usable idempotency key, null when blank/absent. */
    fun messageClientId(value: String?): String? =
        if (value != null && value.trim().isNotEmpty()) value else null

    fun messageClientId(message: Message): String? = messageClientId(message.clientId)

    /**
     * Stable row identity: the client id survives the optimistic `local:*` →
     * saved server id swap (`messageKey()` in `message-cache.ts`).
     */
    fun messageKey(message: Message): String = messageClientId(message) ?: message.id

    /** `createClientId()`: a UUID v4 for one send request. */
    fun createClientId(): String = java.util.UUID.randomUUID().toString()

    /** Load and hydrate the previous cache. A corrupt file is disposable. */
    fun load(store: CacheStore, now: Long): CachedWorkspace? {
        val raw = store.read() ?: return null
        val decoded = decode(raw, now)
        if (decoded == null) store.clear()
        return decoded
    }

    fun save(store: CacheStore, cache: CachedWorkspace) {
        store.write(encode(cache))
    }

    /**
     * Rank of a delivery status on the forward-only ladder. `failed` is not on
     * it (see [applyReceipt]); an unknown status ranks like `pending`, exactly
     * as RN's `STATUS_RANK[status] ?? 0`.
     */
    private fun statusRank(status: String): Int = when (status) {
        "sent" -> 1
        "delivered" -> 2
        "read" -> 3
        else -> 0
    }

    /**
     * Apply a receipt's status without ever losing a rejection, exactly
     * `applyReceipt()` in `apps/mobile/lib/message-cache.ts`, which mirrors the
     * server's `promote_status`:
     *
     * - ticks only move forward;
     * - `failed` overrides any optimistic state (our echo may say `read` while
     *   WhatsApp rejected the send);
     * - a later `sent`/`delivered`/`read` recovers a failed row (a resend
     *   landed);
     * - a stale `pending` echo never does, otherwise a replay would hide
     *   "Not sent".
     */
    fun applyReceipt(current: String, incoming: String): String {
        if (current == incoming) return current
        if (incoming == "failed") return incoming
        if (current == "failed") return if (incoming == "pending") current else incoming
        return if (statusRank(incoming) <= statusRank(current)) current else incoming
    }

    /**
     * Apply a receipt to an inbox row's last-message preview, exactly
     * `applyReceiptToChats()` in `apps/mobile/lib/message-cache.ts`.
     *
     * The inbox draws its tick from the row, not from the message log, so a
     * receipt that only patched the log left the preview stale until a
     * refetch. Only the row whose last message is one of [ids] changes, and it
     * follows the same forward-only ladder as [applyReceipt], so a late
     * `delivered` cannot step a `read` back. Every other row is unchanged.
     */
    fun applyReceiptToChats(
        chats: List<Chat>,
        chatId: String,
        ids: Set<String>,
        status: String,
    ): List<Chat> = chats.map { chat ->
        val lastId = chat.lastMessageId
        if (chat.id != chatId || lastId == null || lastId !in ids) {
            chat
        } else {
            val current = chat.lastStatus ?: return@map chat
            val promoted = applyReceipt(current, status)
            if (promoted == current) chat else chat.copy(lastStatus = promoted)
        }
    }

    /** Outgoing optimistic rows match a server echo without a key only nearby. */
    private fun normalizedMediaId(message: Message): String? = message.media?.id

    /**
     * `looksLikeOutgoingEcho()` in `message-cache.ts`: a server row that is
     * the saved echo of an optimistic `local:*` row. Older servers do not echo
     * `client_id`, so the same content inside the match window is the fallback.
     */
    private fun looksLikeOutgoingEcho(temporary: Message, incoming: Message): Boolean {
        if (isOptimisticId(incoming.id)) return false
        if (!isOptimisticId(temporary.id)) return false
        if (temporary.chatId != incoming.chatId) return false
        if (temporary.direction != "outgoing" || incoming.direction != "outgoing") return false
        // Prefer an exact key match when both sides carry one; never merge two
        // different keys.
        val tempClient = messageClientId(temporary)
        val incomingClient = messageClientId(incoming)
        if (tempClient != null && incomingClient != null && tempClient != incomingClient) return false
        if (temporary.text != incoming.text) return false
        // RN also compares reply_to and thread_id; this port does not model
        // those fields yet (rows 23/66).
        if (normalizedMediaId(temporary) != normalizedMediaId(incoming)) return false
        val tempAt = timeValue(temporary.timestamp)
        val incomingAt = timeValue(incoming.timestamp)
        return kotlin.math.abs(tempAt - incomingAt) <= OUTGOING_MATCH_WINDOW_MS
    }

    /** The closest optimistic echo candidate, insertion order on a tie. */
    private fun findCompatibleOptimisticIndex(messages: List<Message>, incoming: Message): Int? {
        var bestIndex: Int? = null
        var bestDistance = Long.MAX_VALUE
        for ((index, message) in messages.withIndex()) {
            if (message.id == incoming.id) continue
            if (!looksLikeOutgoingEcho(message, incoming)) continue
            val distance = kotlin.math.abs(timeValue(message.timestamp) - timeValue(incoming.timestamp))
            if (distance < bestDistance) {
                bestDistance = distance
                bestIndex = index
            }
        }
        return bestIndex
    }

    /**
     * Keep the forward-only receipt rule when the same server row arrives
     * twice (an HTTP response and a slightly older `message.new` echo).
     * Everything else in the incoming payload is authoritative.
     */
    private fun mergeSavedMessage(existing: Message, incoming: Message): Message {
        val promoted = applyReceipt(existing.status, incoming.status)
        return incoming.copy(
            clientId = incoming.clientId ?: existing.clientId,
            status = promoted,
            pending = existing.pending,
            failed = existing.failed && promoted == "failed",
        )
    }

    /**
     * `insertMessage()` in `message-cache.ts`: reconcile by server id, then by
     * client idempotency key, then by content against a pending outgoing
     * `local:*` row (older servers without `client_id`). Every row that
     * represents the same message is removed and one row survives at the
     * primary slot, kept chronological oldest-first like `UiState.messages`.
     */
    fun insertMessage(messages: List<Message>, incoming: Message): List<Message> {
        val incomingClient = messageClientId(incoming)
        val exactIndex = messages.indexOfFirst { it.id == incoming.id }.takeIf { it >= 0 }
        val byClientIndex = if (incomingClient != null) {
            messages.indexOfFirst {
                it.id != incoming.id && messageClientId(it) == incomingClient
            }.takeIf { it >= 0 }
        } else {
            null
        }
        val optimisticIndex = findCompatibleOptimisticIndex(messages, incoming)
        val primaryIndex = exactIndex ?: byClientIndex ?: optimisticIndex
        if (primaryIndex == null) {
            return (messages + incoming).sortedBy { timeValue(it.timestamp) }
        }
        val primary = messages[primaryIndex]
        val removeIds = mutableSetOf(primary.id)
        if (incomingClient != null) {
            for (item in messages) {
                if (messageClientId(item) == incomingClient) removeIds.add(item.id)
            }
        }
        for (index in listOf(exactIndex, byClientIndex, optimisticIndex)) {
            if (index != null) removeIds.add(messages[index].id)
        }
        val primaryIsOptimistic = isOptimisticId(primary.id)
        val reconciled = if (primaryIsOptimistic) {
            incoming.copy(
                clientId = messageClientId(incoming) ?: primary.clientId,
                pending = false,
                failed = false,
            )
        } else {
            mergeSavedMessage(primary, incoming)
        }
        var mappedIndex = primaryIndex
        for (index in 0 until primaryIndex) {
            if (messages[index].id in removeIds) mappedIndex -= 1
        }
        val kept = messages.filterNot { it.id in removeIds }.toMutableList()
        kept.add(
            mappedIndex.coerceIn(0, kept.size),
            reconciled,
        )
        return kept.sortedBy { timeValue(it.timestamp) }
    }

    /**
     * `replaceOptimistic()` in `message-cache.ts`: drop the `local:*`
     * placeholder (a no-op if the WS echo already replaced it), keep its
     * client id when the server omitted one, then upsert the latest payload.
     * Both HTTP-first and WS-first orders converge to the same row.
     */
    fun replaceOptimistic(
        messages: List<Message>,
        temporaryId: String,
        saved: Message,
    ): List<Message> {
        val temporary = messages.firstOrNull { it.id == temporaryId }
        val clientId = messageClientId(saved) ?: temporary?.let { messageClientId(it) }
        val withoutTemporary = messages.filterNot { it.id == temporaryId }
        val reconciled = if (clientId != null && messageClientId(saved) == null) {
            saved.copy(clientId = clientId)
        } else {
            saved
        }
        return insertMessage(withoutTemporary, reconciled)
    }

    private fun validTimeValue(raw: String): Long? = try {
        java.time.OffsetDateTime.parse(raw).toInstant().toEpochMilli()
    } catch (_: Exception) {
        null
    }

    private fun isRecentRow(message: Message, now: Long): Boolean {
        val at = validTimeValue(message.timestamp) ?: return false
        return kotlin.math.abs(now - at) <= PRESERVE_RECENT_WINDOW_MS
    }

    private fun shouldPreserveCachedRow(message: Message, now: Long): Boolean {
        if (isOptimisticId(message.id)) return true
        if (message.pending || message.failed) return true
        if (message.status == "pending" || message.status == "failed") return true
        if (messageClientId(message) != null) return true
        return isRecentRow(message, now)
    }

    private fun coveredBy(message: Message, saved: Message): Boolean {
        if (saved.id == message.id) return true
        val clientId = messageClientId(message)
        return clientId != null && messageClientId(saved) == clientId
    }

    /**
     * `preserveOptimisticOnPage()` in `message-cache.ts`: merge a freshly
     * fetched newest page without wiping a bubble that was sent or reconciled
     * mid-flight. Rows the page knows by id/client_id supersede cached copies;
     * an unmatched cached row survives only when it is optimistic, pending or
     * failed, carries a client id, or is within the five-minute window.
     * [olderThanMs] is the previous newest page's oldest stamp: rows strictly
     * older belong to already-loaded older pages and stay untouched.
     * Returns the log chronological oldest-first.
     */
    fun mergeNewestPage(
        existing: List<Message>,
        page: List<Message>,
        olderThanMs: Long?,
        now: Long,
    ): List<Message> {
        val olderHistory = if (olderThanMs == null) {
            emptyList()
        } else {
            existing.filter { timeValue(it.timestamp) < olderThanMs }
        }
        val candidates = if (olderThanMs == null) {
            existing
        } else {
            existing.filter { timeValue(it.timestamp) >= olderThanMs }
        }
        val preserved = ArrayList<Message>()
        for (candidate in candidates) {
            if (!shouldPreserveCachedRow(candidate, now)) continue
            if (page.any { coveredBy(candidate, it) }) continue
            if (preserved.any { coveredBy(candidate, it) }) continue
            preserved.add(candidate)
        }
        return (page + preserved + olderHistory).sortedBy { timeValue(it.timestamp) }
    }

    /** Oldest parseable timestamp in a page, the next page boundary. */
    fun pageOldestMs(page: List<Message>): Long? =
        page.mapNotNull { validTimeValue(it.timestamp) }.minOrNull()

    /**
     * Apply an incoming message to the chat list without waiting for
     * `chat.updated`, exactly `applyMessageToChats()` in
     * `apps/mobile/lib/message-cache.ts`:
     *
     * - a replay of the same message id (or client idempotency key) never bumps
     *   the unread count twice, and an echo carrying the client id replaces an
     *   optimistic `local:*` preview row;
     * - a muted chat reveals nothing arrived: no unread bump, and the preview
     *   and last-message facts stay as they were (the activity stamp still
     *   moves when the message is newest, as RN's `last_message_at` does);
     * - a message for the open chat does not bump unread;
     * - only the newest message replaces the preview and last-message facts.
     */
    fun applyMessageToChats(
        chats: List<Chat>,
        message: Message,
        activeChatId: String?,
    ): List<Chat> {
        val index = chats.indexOfFirst { it.id == message.chatId }
        if (index < 0) return chats
        val current = chats[index]
        val currentStamp = current.lastMessageTimestamp ?: current.lastMessageAt.orEmpty()
        val incomingClient = messageClientId(message)
        val sameAsLast = current.lastMessageId != null &&
            (
                current.lastMessageId == message.id ||
                    (
                        incomingClient != null &&
                            messageClientId(current.lastMessageClientId) == incomingClient
                        )
                )
        val isNewest = sameAsLast || timeValue(message.timestamp) >= timeValue(currentStamp)
        val alreadyCounted = sameAsLast
        val muted = current.muted
        val unread = if (
            !alreadyCounted &&
            !muted &&
            message.direction == "incoming" &&
            message.chatId != activeChatId &&
            isNewest
        ) {
            current.unreadCount + 1
        } else {
            current.unreadCount
        }
        val chat = when {
            sameAsLast -> current.copy(
                unreadCount = unread,
                preview = if (muted) current.preview else chatPreview(current.preview, message),
                lastMessageAt = message.timestamp,
                lastMessageId = message.id,
                lastMessageClientId = message.clientId,
                lastDirection = message.direction,
                lastKind = message.kind,
                lastMediaKind = message.media?.kind,
                lastHasPoll = message.poll != null,
                lastStatus = message.status,
                lastMessageText = message.text,
                lastMessageTimestamp = message.timestamp,
            )
            muted -> current.copy(
                unreadCount = unread,
                lastMessageAt = if (isNewest) message.timestamp else current.lastMessageAt,
            )
            isNewest -> current.copy(
                unreadCount = unread,
                preview = chatPreview(current.preview, message),
                lastMessageAt = message.timestamp,
                lastMessageId = message.id,
                lastMessageClientId = message.clientId,
                lastDirection = message.direction,
                lastKind = message.kind,
                lastMediaKind = message.media?.kind,
                lastHasPoll = message.poll != null,
                lastStatus = message.status,
                lastMessageText = message.text,
                lastMessageTimestamp = message.timestamp,
            )
            else -> current.copy(unreadCount = unread)
        }
        val next = chats.toMutableList()
        next[index] = chat
        return next.sortedByDescending {
            parseInstant(it.lastMessageAt)?.toEpochMilli() ?: 0L
        }
    }

    /** `timeValue()` in `message-cache.ts`: epoch millis, 0 when unparseable. */
    private fun timeValue(raw: String): Long = try {
        java.time.OffsetDateTime.parse(raw).toInstant().toEpochMilli()
    } catch (_: Exception) {
        0L
    }

    /**
     * Merge live reader notices into the message log, exactly
     * `applyReceiptReaders()` in `apps/mobile/lib/message-cache.ts`.
     *
     * A group receipt arrives once per participant and a reconnect can replay
     * one. Readers are keyed by `remote_id` per message: a replay with an older
     * timestamp is ignored, a newer one replaces the row, and the list stays
     * sorted oldest-first like the server's DTO. The merged list is capped at
     * [MAX_READERS], as the server caps a message.
     *
     * Returns the same list when nothing changed, like RN's identity check.
     */
    fun applyReceiptReaders(
        messages: List<Message>,
        readers: List<MessageReadNotice>,
    ): List<Message> {
        if (readers.isEmpty()) return messages
        var changed = false
        val next = messages.map { message ->
            val incoming = readers.filter { it.messageId == message.id }
            if (incoming.isEmpty()) return@map message
            var rows = message.reads
            for (notice in incoming) {
                val row = notice.read
                val index = rows.indexOfFirst { it.remoteId == row.remoteId }
                if (index < 0) {
                    rows = rows + row
                } else if (timeValue(row.readAt) > timeValue(rows[index].readAt)) {
                    rows = rows.mapIndexed { i, existing -> if (i == index) row else existing }
                }
            }
            val sorted = rows.sortedBy { timeValue(it.readAt) }.take(MAX_READERS)
            if (sorted == message.reads) {
                message
            } else {
                changed = true
                message.copy(reads = sorted)
            }
        }
        return if (changed) next else messages
    }

    /**
     * The receipt handler's reader rule in `apps/mobile/lib/realtime.tsx`:
     * only a real `read` receipt merges its `reads` into the loaded log; a
     * `sent`, `delivered` or `failed` ack never turns into a `Seen by` row.
     */
    fun applyReceiptEventReaders(
        messages: List<Message>,
        status: String,
        readers: List<MessageReadNotice>,
    ): List<Message> =
        if (status == "read") applyReceiptReaders(messages, readers) else messages

    /** `null` for a missing, too old, wrong-version or corrupt cache. */
    fun decode(raw: String?, now: Long): CachedWorkspace? {
        if (raw.isNullOrEmpty()) return null
        val lines = raw.split('\n')
        val header = lines.firstOrNull()?.split('\t') ?: return null
        if (header.size != 3 || header[0] != HEADER) return null
        if (header[1].toIntOrNull() != VERSION) return null
        val savedAt = header[2].toLongOrNull() ?: return null
        if (now - savedAt > MAX_AGE_MS) return null

        val chats = ArrayList<Chat>()
        val messages = LinkedHashMap<String, MutableList<Message>>()
        val pages = LinkedHashMap<String, Long>()
        for (line in lines.drop(1)) {
            if (line.isEmpty()) continue
            val fields = line.split('\t')
            when (fields.firstOrNull()) {
                CHAT -> decodeChat(fields)?.let { chats.add(it) }
                MESSAGE -> decodeMessage(fields)?.let { (chatId, message) ->
                    messages.getOrPut(chatId) { ArrayList() }.add(message)
                }
                PAGE -> if (fields.size == 3) {
                    val chatId = unescape(fields[1])
                    val oldest = fields[2].toLongOrNull()
                    if (chatId.isNotEmpty() && oldest != null) pages[chatId] = oldest
                }
                else -> Unit
            }
        }
        return CachedWorkspace(savedAt, chats, messages, pages)
    }

    fun encode(cache: CachedWorkspace): String = buildString {
        append(HEADER).append('\t').append(VERSION).append('\t').append(cache.savedAt).append('\n')
        cache.chats.forEach { chat ->
            append(CHAT)
            appendField(chat.id)
            appendField(chat.title)
            appendField(chat.kind)
            appendField(chat.unreadCount.toString())
            appendField(chat.muted.toString())
            appendField(chat.lastMessageAt.orEmpty())
            appendField(chat.preview.orEmpty())
            appendField(chat.lastMessageId.orEmpty())
            appendField(chat.lastDirection.orEmpty())
            appendField(chat.lastKind.orEmpty())
            appendField(chat.lastMediaKind.orEmpty())
            appendField(chat.lastHasPoll.toString())
            appendField(chat.lastStatus.orEmpty())
            appendField(chat.archived.toString())
            appendField(chat.pinned.toString())
            appendField(chat.snoozedUntil.orEmpty())
            appendField(chat.accountId.orEmpty())
            appendField(chat.source)
            appendField(chat.lastMessageText.orEmpty())
            appendField(chat.lastMessageTimestamp.orEmpty())
            appendField(chat.lastMessageClientId.orEmpty())
            append('\n')
        }
        cache.messages.forEach { (chatId, messages) ->
            messages.forEach { message ->
                append(MESSAGE)
                appendField(chatId)
                appendField(message.id)
                appendField(message.senderId)
                appendField(message.senderName.orEmpty())
                appendField(message.direction)
                appendField(message.kind)
                appendField(message.text.orEmpty())
                appendField(message.timestamp)
                appendField(message.status)
                appendField(message.deleted.toString())
                appendField(message.viewOnce.toString())
                appendField(message.viewedAt.orEmpty())
                val media = message.media
                appendField(media?.id.orEmpty())
                appendField(media?.kind.orEmpty())
                appendField(media?.mimeType.orEmpty())
                appendField(media?.fileName.orEmpty())
                appendField(media?.sizeBytes?.toString().orEmpty())
                appendField(media?.width?.toString().orEmpty())
                appendField(media?.height?.toString().orEmpty())
                appendField(media?.durationMs?.toString().orEmpty())
                appendField(media?.thumbnailAvailable?.toString().orEmpty())
                appendField(media?.viewOnce?.toString().orEmpty())
                appendField(message.mediaUnavailable?.reason.orEmpty())
                appendField(message.mediaUnavailable?.sizeBytes?.toString().orEmpty())
                appendField(message.poll?.let { pollToJson(it).toString() }.orEmpty())
                appendField(message.clientId.orEmpty())
                message.reads.forEach { read ->
                    appendField(read.remoteId)
                    appendField(read.name.orEmpty())
                    appendField(read.readAt)
                }
                append('\n')
            }
        }
        cache.newestPageOldest.forEach { (chatId, oldest) ->
            append(PAGE).appendField(chatId)
            appendField(oldest.toString())
            append('\n')
        }
    }

    private fun StringBuilder.appendField(value: String) {
        append('\t').append(escape(value))
    }

    private fun decodeChat(fields: List<String>): Chat? {
        if (fields.size != CHAT_FIELDS) return null
        val unread = fields[4].toIntOrNull() ?: return null
        val id = unescape(fields[1])
        if (id.isEmpty()) return null
        return Chat(
            id = id,
            title = unescape(fields[2]),
            kind = unescape(fields[3]),
            unreadCount = unread,
            muted = fields[5] == "true",
            lastMessageAt = unescape(fields[6]).ifEmpty { null },
            preview = unescape(fields[7]).ifEmpty { null },
            lastMessageId = unescape(fields[8]).ifEmpty { null },
            lastDirection = unescape(fields[9]).ifEmpty { null },
            lastKind = unescape(fields[10]).ifEmpty { null },
            lastMediaKind = unescape(fields[11]).ifEmpty { null },
            lastHasPoll = fields[12] == "true",
            lastStatus = unescape(fields[13]).ifEmpty { null },
            archived = fields[14] == "true",
            pinned = fields[15] == "true",
            snoozedUntil = unescape(fields[16]).ifEmpty { null },
            accountId = unescape(fields[17]).ifEmpty { null },
            source = unescape(fields[18]).ifEmpty { "whatsapp" },
            lastMessageText = unescape(fields[19]).ifEmpty { null },
            lastMessageTimestamp = unescape(fields[20]).ifEmpty { null },
            lastMessageClientId = unescape(fields[21]).ifEmpty { null },
        )
    }

    private fun decodeMessage(fields: List<String>): Pair<String, Message>? {
        // The fixed fields, then one (remote_id, name, read_at) triple per
        // reader of an outgoing group message.
        if (fields.size < MESSAGE_FIELDS || (fields.size - MESSAGE_FIELDS) % 3 != 0) return null
        val chatId = unescape(fields[1])
        val id = unescape(fields[2])
        if (chatId.isEmpty() || id.isEmpty()) return null
        val mediaId = unescape(fields[13])
        val media = if (mediaId.isEmpty()) {
            null
        } else {
            MediaRef(
                id = mediaId,
                kind = unescape(fields[14]).ifEmpty { "document" },
                mimeType = unescape(fields[15]).ifEmpty { "application/octet-stream" },
                fileName = unescape(fields[16]).ifEmpty { null },
                sizeBytes = fields[17].toLongOrNull() ?: 0L,
                width = fields[18].toIntOrNull(),
                height = fields[19].toIntOrNull(),
                durationMs = fields[20].toLongOrNull(),
                thumbnailAvailable = fields[21] == "true",
                viewOnce = fields[22] == "true",
            )
        }
        return chatId to Message(
            id = id,
            chatId = chatId,
            senderId = unescape(fields[3]),
            senderName = unescape(fields[4]).ifEmpty { null },
            clientId = unescape(fields[26]).ifEmpty { null },
            direction = unescape(fields[5]),
            kind = unescape(fields[6]),
            // An empty string and an absent body render the same on every surface.
            text = unescape(fields[7]).ifEmpty { null },
            timestamp = unescape(fields[8]),
            status = unescape(fields[9]),
            deleted = fields[10] == "true",
            media = media,
            viewOnce = fields[11] == "true",
            viewedAt = unescape(fields[12]).ifEmpty { null },
            mediaUnavailable = run {
                val reason = unescape(fields[23]).ifEmpty { null }
                val size = fields[24].toDoubleOrNull()
                if (reason == null && size == null) null else MediaUnavailableMeta(reason, size)
            },
            poll = run {
                val raw = unescape(fields[25])
                if (raw.isEmpty()) null else try {
                    org.json.JSONObject(raw).toPoll()
                } catch (_: Exception) {
                    null
                }
            },
            reads = buildList {
                var field = MESSAGE_FIELDS
                while (field + 2 < fields.size) {
                    add(
                        MessageRead(
                            remoteId = unescape(fields[field]),
                            name = unescape(fields[field + 1]).ifEmpty { null },
                            readAt = unescape(fields[field + 2]),
                        ),
                    )
                    field += 3
                }
            },
        )
    }

    private fun escape(value: String): String = buildString(value.length) {
        value.forEach { char ->
            when (char) {
                '\\' -> append("\\\\")
                '\t' -> append("\\t")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                else -> append(char)
            }
        }
    }

    private fun unescape(value: String): String {
        if ('\\' !in value) return value
        val out = StringBuilder(value.length)
        var index = 0
        while (index < value.length) {
            val char = value[index]
            if (char == '\\' && index + 1 < value.length) {
                when (value[index + 1]) {
                    't' -> out.append('\t')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    '\\' -> out.append('\\')
                    else -> out.append(value[index + 1])
                }
                index += 2
            } else {
                out.append(char)
                index += 1
            }
        }
        return out.toString()
    }
}
