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

    const val VERSION = 13
    const val MAX_AGE_MS = 24L * 60 * 60 * 1000
    const val OPTIMISTIC_PREFIX = "local:"
    const val OUTGOING_MATCH_WINDOW_MS = 60_000L
    const val PRESERVE_RECENT_WINDOW_MS = 5 * 60_000L
    const val DELETED_FAILED_TOMBSTONE_MS = 5 * 60_000L

    /** Server-reserved client-id namespaces a user retry must never post. */
    private val RESERVED_CLIENT_ID_PREFIXES = listOf("ppipac:", "caption:")

    /** Failed local sends deleted within the last five minutes, by client id. */
    private val deletedFailedTombstones = HashMap<String, Long>()

    private const val HEADER = "ppipac-cache"
    private const val CHAT = "c"
    private const val MESSAGE = "m"
    private const val PAGE = "p"
    /**
     * The row, the four preview-mark facts (v3), the inbox filter/search
     * fields (v7): archived, pinned, snoozed_until, account_id, source and the
     * newest message's text, the newest message's own timestamp (v8) for the
     * stale-head refresh, that message's client idempotency key (v9), and the
     * per-chat notification level + network mute deadline (v10).
     */
    private const val CHAT_FIELDS = 27
    /**
     * Eleven message fields, the attachment ref the bubble draws, the
     * missing-attachment reason/size pair (v4), the poll JSON the card
     * reads (v5), and the client idempotency key (v9). Reader triples follow
     * these fixed fields (v6).
     */
    private const val MESSAGE_FIELDS = 32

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

    /** Whether a client id uses a server-reserved namespace (e.g. caption rows). */
    fun isReservedClientId(clientId: String?): Boolean {
        val trimmed = clientId?.trim().orEmpty()
        if (trimmed.isEmpty()) return false
        return RESERVED_CLIENT_ID_PREFIXES.any { trimmed.startsWith(it) }
    }

    /**
     * Hide a deleted failed local send's future server echo by its client id
     * for five minutes, as `tombstoneFailedMessage()` in message-cache.ts.
     */
    fun tombstoneFailedMessage(message: Message, now: Long = System.currentTimeMillis()) {
        val clientId = messageClientId(message) ?: return
        val iterator = deletedFailedTombstones.entries.iterator()
        while (iterator.hasNext()) {
            if (iterator.next().value <= now) iterator.remove()
        }
        deletedFailedTombstones[clientId] = now + DELETED_FAILED_TOMBSTONE_MS
    }

    /** Whether an incoming row belongs to a recently deleted failed local send. */
    fun isMessageTombstoned(message: Message, now: Long = System.currentTimeMillis()): Boolean {
        val clientId = messageClientId(message) ?: return false
        val expiresAt = deletedFailedTombstones[clientId] ?: return false
        if (expiresAt <= now) {
            deletedFailedTombstones.remove(clientId)
            return false
        }
        return true
    }

    /** Test seam: forget every failed-delete tombstone. */
    fun clearFailedMessageTombstones() {
        deletedFailedTombstones.clear()
    }

    /**
     * Whether the row may be retried (`canRetryMessage()` in message-cache.ts):
     * a failed outgoing row is retryable when it is local (`local:*`) or carries
     * a usable, non-reserved client id so the server claims the failed row.
     */
    fun canRetryMessage(message: Message): Boolean {
        if (message.direction != "outgoing" || message.status != "failed") return false
        if (isOptimisticId(message.id)) return true
        val clientId = messageClientId(message) ?: return false
        return !isReservedClientId(clientId)
    }

    /** Drop chat ids the server reported deleted, keeping the rest in order. */
    fun withoutDeletedChats(chats: List<Chat>, deletedIds: List<String>?): List<Chat> {
        if (deletedIds.isNullOrEmpty()) return chats
        val deleted = deletedIds.toSet()
        return chats.filterNot { it.id in deleted }
    }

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
     * The patch RN applies to a local optimistic row whose send threw:
     * `pending: false`, `failed: true` and the persisted `status: "failed"`
     * (`chat/[id].tsx`'s send/retry catch). The status is what survives the
     * cache; [isRetryableFailed] turns it back into the local flag on decode.
     */
    fun markFailed(message: Message): Message = message.copy(
        pending = false,
        failed = true,
        status = "failed",
    )

    /**
     * The patch RN applies when a failed local row is retried: back to
     * `pending`, clearing the local failure flags so the row shows the sending
     * tick again (`status: "pending"` in `chat/[id].tsx`'s retry).
     */
    fun markRetrying(message: Message): Message = message.copy(
        pending = true,
        failed = false,
        status = "pending",
    )

    /**
     * Only a local `local:*` row that failed is retryable; a server-id row with
     * `status = "failed"` keeps its "Not sent" line but no "Try again" button
     * (row 29).
     */
    fun isRetryableFailed(id: String, status: String): Boolean =
        status == "failed" && isOptimisticId(id)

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
    private fun looksLikeOutgoingEcho(
        temporary: Message,
        incoming: Message,
        times: MutableMap<String, Long>,
    ): Boolean {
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
        // RN's `Number.isFinite` guard in `message-cache.ts` is dead code:
        // `timeValue()` maps NaN to 0, so two unparseable stamps are 0 ms apart
        // just like any other pair inside the match window.
        val tempAt = timeValue(temporary.timestamp, times)
        val incomingAt = timeValue(incoming.timestamp, times)
        return kotlin.math.abs(tempAt - incomingAt) <= OUTGOING_MATCH_WINDOW_MS
    }

    /** The closest optimistic echo candidate, insertion order on a tie. */
    private fun findCompatibleOptimisticIndex(
        messages: List<Message>,
        incoming: Message,
        times: MutableMap<String, Long>,
    ): Int? {
        var bestIndex: Int? = null
        var bestDistance = Long.MAX_VALUE
        val incomingAt = timeValue(incoming.timestamp, times)
        for ((index, message) in messages.withIndex()) {
            if (message.id == incoming.id) continue
            if (!looksLikeOutgoingEcho(message, incoming, times)) continue
            val at = timeValue(message.timestamp, times)
            val distance = kotlin.math.abs(at - incomingAt)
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
            reads = mergeSavedReads(existing.reads, incoming.reads),
        )
    }

    /**
     * `mergeSavedReads()` in `apps/mobile/lib/message-cache.ts`: a stale saved
     * snapshot must not drop readers a live receipt already merged. Readers
     * are unioned by `remote_id`, the newer `read_at` wins while a missing
     * name survives, sorted oldest-first then by id, and capped at
     * [MAX_READERS].
     */
    internal fun mergeSavedReads(
        existing: List<MessageRead>,
        incoming: List<MessageRead>,
    ): List<MessageRead> {
        val byReader = LinkedHashMap<String, MessageRead>()
        fun consider(row: MessageRead) {
            val current = byReader[row.remoteId]
            if (current == null) {
                byReader[row.remoteId] = row
                return
            }
            val currentAt = timeValue(current.readAt)
            val rowAt = timeValue(row.readAt)
            if (rowAt > currentAt) {
                byReader[row.remoteId] = row.copy(name = row.name ?: current.name)
            } else if (current.name.isNullOrEmpty() && !row.name.isNullOrEmpty()) {
                byReader[row.remoteId] = current.copy(name = row.name)
            }
        }
        for (row in existing) consider(row)
        for (row in incoming) consider(row)
        return byReader.values
            .sortedWith { left, right ->
                val byTime = timeValue(left.readAt).compareTo(timeValue(right.readAt))
                if (byTime != 0) byTime else left.remoteId.compareTo(right.remoteId)
            }
            .take(MAX_READERS)
    }

    /* -------------------------------------------- duplicate reconciliation */

    private data class MediaGroupKey(val groupId: String, val role: String)

    private fun mediaGroupInfo(message: Message): MediaGroupKey? {
        val metadata = message.rawMetadata ?: return null
        val groupId = (metadata["media_group_id"] as? String)?.trim()
            ?.takeIf { it.isNotEmpty() } ?: return null
        val role = (metadata["media_group_role"] as? String)?.trim()
            ?.takeIf { it.isNotEmpty() } ?: return null
        if (role != "media" && role != "caption") return null
        return MediaGroupKey(groupId, role)
    }

    private fun messageRemoteId(message: Message): String? =
        message.remoteId?.trim()?.takeIf { it.isNotEmpty() }

    private fun sameMessageRemote(left: Message, right: Message): Boolean {
        if (left.chatId != right.chatId) return false
        val leftRemote = messageRemoteId(left) ?: return false
        return leftRemote == messageRemoteId(right)
    }

    private fun sameMediaGroupRole(left: Message, right: Message): Boolean {
        if (left.chatId != right.chatId) return false
        val leftInfo = mediaGroupInfo(left) ?: return false
        val rightInfo = mediaGroupInfo(right) ?: return false
        return leftInfo == rightInfo
    }

    private fun messageIdentityKeys(message: Message): List<String> {
        val keys = ArrayList<String>()
        keys.add("id:${message.id}")
        messageClientId(message)?.let { keys.add("client:${it.trim()}") }
        messageRemoteId(message)?.let { keys.add("remote:${message.chatId}:$it") }
        mediaGroupInfo(message)?.let { info ->
            keys.add("group:${message.chatId}:${info.groupId}:${info.role}")
        }
        return keys
    }

    private fun duplicateRank(status: String): Int = when (status) {
        "failed" -> -1
        "pending" -> 0
        "sent" -> 1
        "delivered" -> 2
        "read" -> 3
        else -> 0
    }

    private fun duplicateStatusScore(status: String): Int = when (status) {
        "failed" -> 1
        "pending" -> 0
        else -> 2 + duplicateRank(status)
    }

    private fun duplicateMessageScore(message: Message): List<Long> = listOf(
        if (isOptimisticId(message.id)) 0L else 1L,
        if (messageRemoteId(message) != null) 1L else 0L,
        duplicateStatusScore(message.status).toLong(),
        if (message.media != null) 1L else 0L,
        timeValue(message.timestamp),
    )

    private fun compareDuplicateScores(left: List<Long>, right: List<Long>): Int {
        for (index in left.indices) {
            val delta = (left.getOrNull(index) ?: 0L) - (right.getOrNull(index) ?: 0L)
            if (delta != 0L) return if (delta > 0) 1 else -1
        }
        return 0
    }

    private fun preferredDuplicateStatus(left: String, right: String): String {
        if (left == right) return left
        if (left == "failed") return if (right == "pending") left else right
        if (right == "failed") return if (left == "pending") right else left
        return if (duplicateRank(left) >= duplicateRank(right)) left else right
    }

    private fun mergeDuplicateRawMetadata(winner: Message, loser: Message): Map<String, Any?>? {
        val winnerRaw = winner.rawMetadata
        val loserRaw = loser.rawMetadata
        val merged: Map<String, Any?>? = when {
            winnerRaw == null -> loserRaw
            loserRaw == null -> winnerRaw
            else -> LinkedHashMap<String, Any?>().apply {
                putAll(loserRaw)
                putAll(winnerRaw)
            }
        }
        if (winner.status != "failed" && merged != null && "send_error" in merged) {
            val copy = LinkedHashMap(merged)
            copy.remove("send_error")
            return copy.ifEmpty { null }
        }
        return merged
    }

    private fun carryLocalPending(target: Message, source: Message): Message = target.copy(
        mentions = if (target.mentions.isNotEmpty()) target.mentions else source.mentions,
        pendingMediaId = target.pendingMediaId
            ?: if (target.media == null) source.pendingMediaId else null,
    )

    /** Merge two rows representing the same message (RN `mergeDuplicateMessages`). */
    private fun mergeDuplicateMessages(left: Message, right: Message): Message {
        val leftScore = duplicateMessageScore(left)
        val rightScore = duplicateMessageScore(right)
        val winner = if (compareDuplicateScores(leftScore, rightScore) >= 0) left else right
        val loser = if (winner === left) right else left
        if (winner === loser) return winner
        val layered = carryLocalPending(
            winner.copy(
                senderName = winner.senderName ?: loser.senderName,
                media = winner.media ?: loser.media,
                mediaUnavailable = winner.mediaUnavailable ?: loser.mediaUnavailable,
            ),
            loser,
        )
        val text = layered.text ?: if (!layered.deleted && !loser.deleted) loser.text else null
        val media = layered.media ?: loser.media
        val status = preferredDuplicateStatus(layered.status, loser.status)
        return layered.copy(
            clientId = layered.clientId ?: loser.clientId,
            text = text,
            media = media,
            mentions = if (layered.mentions.isNotEmpty()) layered.mentions else loser.mentions,
            pendingMediaId = layered.pendingMediaId
                ?: if (media == null) loser.pendingMediaId else null,
            status = status,
            pending = status == "pending",
            failed = status == "failed",
            reads = mergeSavedReads(layered.reads, loser.reads),
            rawMetadata = mergeDuplicateRawMetadata(layered, loser),
            poll = layered.poll ?: loser.poll,
            viewedAt = layered.viewedAt ?: loser.viewedAt,
            senderName = layered.senderName ?: loser.senderName,
            viewOnce = layered.viewOnce || loser.viewOnce,
            deleted = layered.deleted || loser.deleted,
            remoteId = layered.remoteId ?: loser.remoteId,
            pinnedAt = layered.pinnedAt ?: loser.pinnedAt,
            pinnedUntil = layered.pinnedUntil ?: loser.pinnedUntil,
            pinnedBy = layered.pinnedBy ?: loser.pinnedBy,
        )
    }

    private fun collapseDuplicateMessages(messages: List<Message>): Pair<List<Message?>, Boolean> {
        val count = messages.size
        if (count <= 1) return messages.toList() to false
        val quickOwners = HashSet<String>()
        var hasDuplicate = false
        for (message in messages) {
            for (key in messageIdentityKeys(message)) {
                if (!quickOwners.add(key)) {
                    hasDuplicate = true
                    break
                }
            }
            if (hasDuplicate) break
        }
        if (!hasDuplicate) return messages.toList() to false
        val parent = IntArray(count) { it }
        fun find(index: Int): Int {
            var root = index
            while (parent[root] != root) root = parent[root]
            var current = index
            while (parent[current] != current) {
                val next = parent[current]
                parent[current] = root
                current = next
            }
            return root
        }
        fun union(left: Int, right: Int) {
            val leftRoot = find(left)
            val rightRoot = find(right)
            if (leftRoot != rightRoot) parent[rightRoot] = leftRoot
        }
        val owners = HashMap<String, Int>()
        for (index in messages.indices) {
            for (key in messageIdentityKeys(messages[index])) {
                val owner = owners[key]
                if (owner == null) owners[key] = index else union(index, owner)
            }
        }
        val groups = LinkedHashMap<Int, MutableList<Int>>()
        for (index in messages.indices) {
            groups.getOrPut(find(index)) { ArrayList() }.add(index)
        }
        val result = messages.toMutableList<Message?>()
        for (indices in groups.values) {
            if (indices.size <= 1) continue
            var merged = messages[indices[0]]
            for (position in 1 until indices.size) {
                merged = mergeDuplicateMessages(merged, messages[indices[position]])
            }
            result[indices[0]] = merged
            for (position in 1 until indices.size) result[indices[position]] = null
        }
        return result to true
    }

    /** Merge duplicate rows sharing an id, non-empty client id, remote id or media group. */
    fun dedupeMessages(messages: List<Message>): List<Message> {
        if (messages.size <= 1) return messages
        val (result, changed) = collapseDuplicateMessages(messages)
        if (!changed) return messages
        return result.filterNotNull()
    }

    /**
     * `insertMessage()` in `message-cache.ts`: reconcile by server id, then by
     * client idempotency key, then by content against a pending outgoing
     * `local:*` row (older servers without `client_id`). Every row that
     * represents the same message is removed and the reconciled row is
     * inserted at its chronological slot by [insertionIndex]; equal-timestamp
     * rows therefore order by id. The log stays oldest-first with
     * `(timestamp ASC, id ASC)`, RN's newest-first sort reversed.
     */
    fun insertMessage(messages: List<Message>, incoming: Message): List<Message> {
        val times = HashMap<String, Long>()
        return insertMessage(chronologically(messages, times), incoming, times)
    }

    /**
     * [messages] must already be chronological; the result keeps that order by
     * binary insertion instead of re-sorting, and [times] carries the parsed
     * timestamps across a merge loop so each stamp is parsed once.
     */
    private fun insertMessage(
        messages: List<Message>,
        incoming: Message,
        times: MutableMap<String, Long>,
    ): List<Message> {
        val incomingClient = messageClientId(incoming)
        if (isMessageTombstoned(incoming)) {
            fun drop(item: Message): Boolean =
                item.id == incoming.id ||
                    (incomingClient != null && messageClientId(item) == incomingClient)
            if (messages.none(::drop)) return messages
            return messages.filterNot(::drop)
        }
        val exactIndex = messages.indexOfFirst { it.id == incoming.id }.takeIf { it >= 0 }
        val byClientIndex = if (incomingClient != null) {
            messages.indexOfFirst {
                it.id != incoming.id && messageClientId(it) == incomingClient
            }.takeIf { it >= 0 }
        } else {
            null
        }
        val byRemoteIndex = messages.indexOfFirst {
            it.id != incoming.id && sameMessageRemote(it, incoming)
        }.takeIf { it >= 0 }
        val byGroupIndex = messages.indexOfFirst {
            it.id != incoming.id && sameMediaGroupRole(it, incoming)
        }.takeIf { it >= 0 }
        val optimisticIndex = findCompatibleOptimisticIndex(messages, incoming, times)
        val primaryIndex = exactIndex ?: byClientIndex ?: byRemoteIndex ?: byGroupIndex ?: optimisticIndex
        if (primaryIndex == null) {
            val next = messages.toMutableList()
            next.add(insertionIndex(messages, incoming, times), incoming)
            return next
        }
        val primary = messages[primaryIndex]
        val removeIds = mutableSetOf(primary.id)
        if (incomingClient != null) {
            for (item in messages) {
                if (messageClientId(item) == incomingClient) removeIds.add(item.id)
            }
        }
        for (item in messages) {
            if (sameMessageRemote(item, incoming) || sameMediaGroupRole(item, incoming)) {
                removeIds.add(item.id)
            }
        }
        for (index in listOf(exactIndex, byClientIndex, byRemoteIndex, byGroupIndex, optimisticIndex)) {
            if (index != null) removeIds.add(messages[index].id)
        }
        val primaryIsOptimistic = isOptimisticId(primary.id)
        val reconciled = if (primaryIsOptimistic) {
            carryLocalPending(
                incoming.copy(
                    clientId = messageClientId(incoming) ?: primary.clientId,
                    pending = false,
                    failed = false,
                ),
                primary,
            )
        } else {
            mergeSavedMessage(primary, incoming)
        }
        val kept = messages.filterNot { it.id in removeIds }.toMutableList()
        kept.add(insertionIndex(kept, reconciled, times), reconciled)
        return kept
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
        // Drop an optimistic placeholder first (no-op once the WS echo already
        // replaced it), then upsert the latest saved payload. A saved server
        // row (failed-message retry by UUID) is upserted in place so
        // insertMessage merges with the forward-only receipt rule instead of
        // deleting and reinserting an older HTTP snapshot.
        val withoutTemporary = if (temporary != null && isOptimisticId(temporaryId)) {
            messages.filterNot { it.id == temporaryId }
        } else {
            messages
        }
        val base = if (clientId != null && messageClientId(saved) == null) {
            saved.copy(clientId = clientId)
        } else {
            saved
        }
        return insertMessage(withoutTemporary, base)
    }

    /**
     * Patch a row by id or idempotency key (`patchMessageInPlace` in
     * message-cache.ts). Used by retry state transitions when an echo may have
     * swapped the row id mid-request; [onlyStatuses] restricts which rows are
     * touched (e.g. only a `failed` one).
     */
    fun patchMessageInPlace(
        messages: List<Message>,
        targetId: String,
        targetClientId: String?,
        onlyStatuses: Set<String>? = null,
        patch: (Message) -> Message,
    ): List<Message> {
        val clientId = messageClientId(targetClientId)
        var changed = false
        val next = messages.map { message ->
            if (onlyStatuses != null && message.status !in onlyStatuses) return@map message
            val matches = message.id == targetId ||
                (clientId != null && messageClientId(message) == clientId)
            if (!matches) return@map message
            val updated = patch(message)
            if (updated != message) changed = true
            updated
        }
        return if (changed) next else messages
    }

    private const val NO_TIME = Long.MIN_VALUE

    private fun validTimeValue(raw: String): Long? = try {
        java.time.OffsetDateTime.parse(raw).toInstant().toEpochMilli()
    } catch (_: Exception) {
        null
    }

    /** Parse once per timestamp for one insert/merge pass; caches failures too. */
    private fun parsedTime(raw: String, times: MutableMap<String, Long>): Long? {
        val cached = times[raw]
        if (cached != null) return if (cached == NO_TIME) null else cached
        val parsed = validTimeValue(raw)
        times[raw] = parsed ?: NO_TIME
        return parsed
    }

    private fun timeValue(raw: String, times: MutableMap<String, Long>): Long =
        parsedTime(raw, times) ?: 0L

    /**
     * The Kotlin log is chronological oldest-first: `(timestamp ASC, id ASC)`,
     * RN's newest-first `(timestamp DESC, id DESC)` reversed.
     */
    private fun chronologically(
        messages: List<Message>,
        times: MutableMap<String, Long>,
    ): List<Message> = messages.sortedWith(
        compareBy<Message>({ timeValue(it.timestamp, times) }, { it.id }),
    )

    /** First slot where [message] belongs in an already chronological [messages]. */
    private fun insertionIndex(
        messages: List<Message>,
        message: Message,
        times: MutableMap<String, Long>,
    ): Int {
        val at = timeValue(message.timestamp, times)
        var low = 0
        var high = messages.size
        while (low < high) {
            val mid = (low + high) ushr 1
            val other = messages[mid]
            val otherAt = timeValue(other.timestamp, times)
            if (otherAt < at || (otherAt == at && other.id < message.id)) {
                low = mid + 1
            } else {
                high = mid
            }
        }
        return low
    }

    private fun isRecentRow(
        message: Message,
        now: Long,
        times: MutableMap<String, Long>,
    ): Boolean {
        // `Number.isFinite(new Date(...).getTime())` in `message-cache.ts`.
        val at = parsedTime(message.timestamp, times) ?: return false
        return kotlin.math.abs(now - at) <= PRESERVE_RECENT_WINDOW_MS
    }

    private fun shouldPreserveCachedRow(
        message: Message,
        now: Long,
        times: MutableMap<String, Long>,
    ): Boolean {
        if (isOptimisticId(message.id)) return true
        if (message.pending || message.failed) return true
        if (message.status == "pending" || message.status == "failed") return true
        if (messageClientId(message) != null) return true
        return isRecentRow(message, now, times)
    }

    private fun coveredBy(message: Message, saved: Message): Boolean {
        if (saved.id == message.id) return true
        val clientId = messageClientId(message)
        return clientId != null && messageClientId(saved) == clientId
    }

    /**
     * `preserveOptimisticOnPage()` in `message-cache.ts`, used by the
     * infinite query's first-page fetch (`pageParam === null` in
     * `chat/[id].tsx`): replace the newest-page region of the cached log with
     * the fresh page.
     *
     * [olderThanMs] is the previous newest page's oldest stamp, the port's
     * stand-in for RN's page index. When it is null, the fresh page's own
     * oldest stamp ([pageOldestMs]) is the boundary instead; without one every
     * cached row is in the replaced region.
     *
     * Candidates are the page-region rows (`timestamp >= boundary`) plus the
     * optimistic `local:*` rows from older history, matching RN's page-0 rows
     * plus optimistic rows from older pages. Each candidate is skipped when the
     * page or an already-kept candidate covers it by id or client id, and is
     * kept only when [shouldPreserveCachedRow] passes (optimistic, pending or
     * failed, carries a client id, or within the five-minute window). Older
     * non-optimistic rows stay untouched. The final concatenation dedupes by
     * id with the fresh page winning. Returns the log chronological
     * oldest-first: `(timestamp ASC, id ASC)`.
     */
    fun preserveOptimisticOnPage(
        existing: List<Message>,
        page: List<Message>,
        olderThanMs: Long?,
        now: Long,
    ): List<Message> {
        val times = HashMap<String, Long>()
        val visiblePage = dedupeMessages(page.filterNot { isMessageTombstoned(it, now) })
        val boundary = olderThanMs ?: pageOldestMs(visiblePage)
        val olderHistory = ArrayList<Message>()
        val pageRegion = ArrayList<Message>()
        for (message in existing) {
            if (boundary != null && timeValue(message.timestamp, times) < boundary) {
                olderHistory.add(message)
            } else {
                pageRegion.add(message)
            }
        }
        val candidates = dedupeMessages(pageRegion + olderHistory.filter { isOptimisticId(it.id) })
        val preserved = ArrayList<Message>()
        for (candidate in candidates) {
            if (isMessageTombstoned(candidate, now)) continue
            if (!shouldPreserveCachedRow(candidate, now, times)) continue
            if (visiblePage.any { coveredBy(candidate, it) }) continue
            if (preserved.any { coveredBy(candidate, it) }) continue
            preserved.add(candidate)
        }
        val merged = LinkedHashMap<String, Message>()
        for (message in olderHistory) {
            if (!isOptimisticId(message.id)) merged[message.id] = message
        }
        for (message in visiblePage) merged[message.id] = message
        for (message in preserved) if (message.id !in merged) merged[message.id] = message
        return dedupeMessages(chronologically(merged.values.toList(), times))
    }

    /**
     * `mergeMessages()` in `message-cache.ts`, used by the stale-head refresh
     * (`chat/[id].tsx:685-695`), `refreshNewestPage()` (`:712-727`) and the
     * delta-sync catch-up: fold the fresh page into the cached log through
     * [insertMessage]'s reconciliation, keeping every cached row the page does
     * not supersede (unlike [preserveOptimisticOnPage], nothing is dropped).
     * The parsed-timestamp cache is shared across the whole loop and each row
     * is placed by binary insertion instead of re-sorting the log. Returns the
     * log chronological oldest-first: `(timestamp ASC, id ASC)`.
     */
    fun mergeNewestPage(
        existing: List<Message>,
        page: List<Message>,
    ): List<Message> {
        if (page.isEmpty()) return existing
        val times = HashMap<String, Long>()
        var merged = dedupeMessages(chronologically(existing, times))
        for (message in page) merged = insertMessage(merged, message, times)
        return dedupeMessages(merged)
    }

    /**
     * Prepend one fetched older page to the loaded log. The server answers
     * newest-first (`timestamp DESC, id DESC`); rows the log already has by id
     * are dropped and the rest go through the same chronological order as the
     * log (`(timestamp ASC, id ASC)`).
     */
    fun prependOlderPage(existing: List<Message>, page: List<Message>): List<Message> {
        if (page.isEmpty()) return existing
        val normalizedPage = dedupeMessages(page)
        val known = existing.mapTo(HashSet()) { it.id }
        val older = normalizedPage.filter { it.id !in known }
        if (older.isEmpty()) return existing
        val times = HashMap<String, Long>()
        return dedupeMessages(chronologically(existing + older, times))
    }

    /**
     * Snapshot one chat's log into the durable workspace, as RN's
     * `rememberChatMessage` and the message-cache write do: [chats] replaces
     * the cached inbox rows, [messages] replaces the log of [chatId] (inserting
     * it when the cache had none), and every other chat's log plus the
     * newest-page boundaries stay intact.
     */
    fun withPatchedLog(
        workspace: CachedWorkspace?,
        chats: List<Chat>,
        chatId: String,
        messages: List<Message>,
        savedAt: Long,
    ): CachedWorkspace = CachedWorkspace(
        savedAt = savedAt,
        chats = chats,
        messages = (workspace?.messages ?: emptyMap()) + (chatId to messages),
        newestPageOldest = workspace?.newestPageOldest ?: emptyMap(),
    )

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
        if (isMessageTombstoned(message)) return chats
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
    private fun timeValue(raw: String): Long = validTimeValue(raw) ?: 0L

    /**
     * Merge live reader notices into the message log, exactly
     * `applyReceiptReaders()` in `apps/mobile/lib/message-cache.ts`.
     *
     * A group receipt arrives once per participant and a reconnect can replay
     * one. Readers are keyed by `remote_id` per message: a row without an id
     * is skipped, a replay with an older timestamp is ignored, a newer one
     * replaces the row (keeping the old name when the newer row has none), and
     * an older row can fill a missing name. The list stays sorted oldest-first
     * like the server's DTO, capped at [MAX_READERS].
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
                val incomingRow = notice.read
                val remoteId = incomingRow.remoteId.trim()
                if (remoteId.isEmpty()) continue
                val row = incomingRow.copy(remoteId = remoteId)
                val index = rows.indexOfFirst { it.remoteId == row.remoteId }
                if (index < 0) {
                    rows = rows + row
                    continue
                }
                val existing = rows[index]
                if (timeValue(row.readAt) > timeValue(existing.readAt)) {
                    rows = rows.mapIndexed { i, current ->
                        if (i == index) {
                            row.copy(name = row.name ?: current.name)
                        } else {
                            current
                        }
                    }
                } else if (existing.name.isNullOrEmpty() && !row.name.isNullOrEmpty()) {
                    rows = rows.mapIndexed { i, current ->
                        if (i == index) current.copy(name = row.name) else current
                    }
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
     * every non-empty `reads` array merges into the loaded log, whatever the
     * receipt's status — partial group reads arrive with `delivered`/`sent`
     * while only a complete read promotes the tick. Status promotion stays in
     * [applyReceipt].
     */
    fun applyReceiptEventReaders(
        messages: List<Message>,
        readers: List<MessageReadNotice>,
    ): List<Message> =
        if (readers.isNotEmpty()) applyReceiptReaders(messages, readers) else messages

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
        val deduped = LinkedHashMap<String, List<Message>>()
        for ((chatId, rows) in messages) deduped[chatId] = dedupeMessages(rows)
        return CachedWorkspace(savedAt, chats, deduped, pages)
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
            appendField(chat.notificationLevel.wire)
            appendField(chat.mutedUntil.orEmpty())
            appendField(encodePinnedMessages(chat.pinnedMessages))
            appendField(chat.remoteId.orEmpty())
            appendField(chat.labels.joinToString("\u001f"))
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
                appendField(message.pinnedAt.orEmpty())
                appendField(message.pinnedUntil.orEmpty())
                appendField(message.pinnedBy.orEmpty())
                appendField(message.remoteId.orEmpty())
                appendField(message.rawMetadata?.let { OutboxCodec.encodeValue(it) }.orEmpty())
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
            notificationLevel = notificationLevelOf(
                unescape(fields[22]),
                fields[5] == "true",
            ),
            mutedUntil = unescape(fields[23]).ifEmpty { null },
            pinnedMessages = decodePinnedMessages(unescape(fields[24])),
            remoteId = unescape(fields[25]).ifEmpty { null },
            labels = unescape(fields[26]).split('\u001f').filter { it.isNotEmpty() },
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
        val status = unescape(fields[9])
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
            pinnedAt = unescape(fields[27]).ifEmpty { null },
            pinnedUntil = unescape(fields[28]).ifEmpty { null },
            pinnedBy = unescape(fields[29]).ifEmpty { null },
            remoteId = unescape(fields[30]).ifEmpty { null },
            rawMetadata = run {
                val raw = unescape(fields[31])
                if (raw.isEmpty()) return@run null
                try {
                    trimRawMetadata(OutboxCodec.decodeValue(raw))
                } catch (_: Exception) {
                    null
                }
            },
            direction = unescape(fields[5]),
            kind = unescape(fields[6]),
            // An empty string and an absent body render the same on every surface.
            text = unescape(fields[7]).ifEmpty { null },
            timestamp = unescape(fields[8]),
            status = status,
            deleted = fields[10] == "true",
            // The format persists `status` only; a failed local row comes back
            // retryable so "Not sent" + "Try again" survive a restart.
            failed = isRetryableFailed(id, status),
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

    private const val PIN_ENTRY_SEP = "\u001e"
    private const val PIN_FIELD_SEP = "\u001f"

    private fun encodePinnedMessages(pins: List<PinnedMessageSummary>): String =
        pins.joinToString(PIN_ENTRY_SEP) { pin ->
            listOf(
                pin.id,
                pin.senderId.orEmpty(),
                pin.senderName.orEmpty(),
                pin.snippet.orEmpty(),
                pin.kind,
                pin.pinnedAt,
                pin.pinnedUntil.orEmpty(),
                pin.pinnedBy.orEmpty(),
            ).joinToString(PIN_FIELD_SEP)
        }

    private fun decodePinnedMessages(raw: String): List<PinnedMessageSummary> {
        if (raw.isEmpty()) return emptyList()
        return raw.split(PIN_ENTRY_SEP).mapNotNull { entry ->
            val parts = entry.split(PIN_FIELD_SEP)
            if (parts.size < 8) return@mapNotNull null
            val id = parts[0]
            val pinnedAt = parts[5]
            if (id.isEmpty() || pinnedAt.isEmpty()) return@mapNotNull null
            PinnedMessageSummary(
                id = id,
                senderId = parts[1].ifEmpty { null },
                senderName = parts[2].ifEmpty { null },
                snippet = parts[3].ifEmpty { null },
                kind = parts[4].ifEmpty { "text" },
                pinnedAt = pinnedAt,
                pinnedUntil = parts[6].ifEmpty { null },
                pinnedBy = parts[7].ifEmpty { null },
            )
        }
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
