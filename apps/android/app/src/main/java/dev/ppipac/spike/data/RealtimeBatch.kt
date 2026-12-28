package dev.ppipac.spike.data

/**
 * Pure helpers for batching realtime websocket hints, ported from
 * `apps/mobile/lib/realtime-batch.ts`.
 *
 * A bridge backlog arrives as one event per message plus one `chat.updated`
 * per row. The provider buffers events for one short tick and applies them
 * together; only their ordering and last value matter here. Data is a plain
 * map/list JSON shape so these rules stay independent of the socket/org.json.
 */
object RealtimeBatch {

    /** One frame-ish window: live single messages still feel immediate. */
    const val REALTIME_BATCH_MS = 60L

    /** Under a very large backlog, stop waiting and flush this batch now. */
    const val REALTIME_BATCH_MAX = 200

    /**
     * Events that must not sit in the queue: a new connection or lock has to
     * be observed at once, before anything that follows it.
     */
    val REALTIME_IMMEDIATE_TYPES: Set<String> = setOf(
        "ready",
        "vault.locked",
        "error",
    )

    data class Event(val type: String, val data: Map<String, Any?>? = null)

    private fun record(value: Any?): Map<*, *>? = value as? Map<*, *>

    private fun list(value: Any?): List<*>? = value as? List<*>

    private fun nonEmptyString(value: Any?): String? {
        val text = value as? String ?: return null
        return text.takeIf { it.isNotEmpty() }
    }

    private fun messageUpdateId(data: Map<String, Any?>?): String? {
        val message = record(data?.get("message")) ?: return null
        return nonEmptyString(message["id"])
    }

    private fun chatUpdateId(data: Map<String, Any?>?): String? {
        val chat = record(data?.get("chat")) ?: return null
        return nonEmptyString(chat["id"])
    }

    private data class ReceiptShape(val chatId: String, val messageIds: List<String>)

    private fun receiptShape(data: Map<String, Any?>?): ReceiptShape? {
        val record = record(data) ?: return null
        val chatId = nonEmptyString(record["chat_id"]) ?: return null
        val rawIds = list(record["message_ids"]) ?: return null
        val messageIds = rawIds.mapNotNull { nonEmptyString(it) }
        if (messageIds.isEmpty()) return null
        return ReceiptShape(chatId, messageIds)
    }

    private fun receiptKey(chatId: String, messageId: String): String =
        "$chatId\u0000$messageId"

    private fun readMessageId(read: Any?): String? {
        val value = record(read) ?: return null
        return nonEmptyString(value["message_id"])
    }

    private val RECEIPT_STATUS_RANK = mapOf(
        "failed" to -1,
        "pending" to 0,
        "sent" to 1,
        "delivered" to 2,
        "read" to 3,
    )

    /**
     * Fold two receipt statuses with the same forward-only + failed rules the
     * message cache and server use (`promoteReceiptStatus`):
     * `read -> delivered` stays read, while `read -> failed -> sent` ends sent.
     */
    internal fun foldReceiptStatus(current: String?, next: String): String {
        if (current == null) return next
        if (current == next) return current
        if (next == "failed") return next
        if (current == "failed") {
            if (next == "pending") return current
            return next
        }
        if ((RECEIPT_STATUS_RANK[next] ?: 0) <= (RECEIPT_STATUS_RANK[current] ?: 0)) {
            return current
        }
        return next
    }

    private fun receiptStatus(data: Map<String, Any?>?): String? {
        val value = record(data) ?: return null
        return nonEmptyString(value["status"])
    }

    /**
     * Collapse repeated `message.updated` per message id, `chat.updated` per
     * chat id, and `receipt` batches per message id to one event at the
     * position of that message's last occurrence, so ordering relative to
     * `message.new`/`message.deleted` stays faithful. Statuses are folded with
     * the forward-only receipt rule, a multi-message receipt keeps its
     * uncovered ids (split by status when needed), and reader rows from earlier
     * receipts are carried to the surviving event. Everything else is kept in
     * arrival order.
     */
    fun coalesceRealtimeEvents(events: List<Event>): List<Event> {
        val slots = ArrayList<Event?>()
        val messageSlots = LinkedHashMap<String, Int>()
        val chatSlots = LinkedHashMap<String, Int>()

        val receiptLast = LinkedHashMap<String, Int>()
        val receiptFinalStatus = LinkedHashMap<String, String>()
        for (index in events.indices) {
            val event = events[index]
            if (event.type != "receipt") continue
            val shape = receiptShape(event.data) ?: continue
            val status = receiptStatus(event.data)
            val seen = HashSet<String>()
            for (id in shape.messageIds) {
                if (!seen.add(id)) continue
                val key = receiptKey(shape.chatId, id)
                receiptLast[key] = index
                if (status != null) {
                    receiptFinalStatus[key] =
                        foldReceiptStatus(receiptFinalStatus[key], status)
                }
            }
        }
        val carriedReads = LinkedHashMap<String, MutableList<Any?>>()

        for (index in events.indices) {
            val event = events[index]
            if (event.type == "message.updated") {
                val id = messageUpdateId(event.data)
                if (id != null) {
                    val previous = messageSlots[id]
                    if (previous != null) slots[previous] = null
                    slots.add(event)
                    messageSlots[id] = slots.size - 1
                    continue
                }
            } else if (event.type == "chat.updated") {
                val id = chatUpdateId(event.data)
                if (id != null) {
                    val previous = chatSlots[id]
                    if (previous != null) slots[previous] = null
                    slots.add(event)
                    chatSlots[id] = slots.size - 1
                    continue
                }
            } else if (event.type == "receipt") {
                val shape = receiptShape(event.data)
                if (shape != null) {
                    val record = event.data ?: emptyMap()
                    val existingReads = list(record["reads"]) ?: emptyList<Any?>()
                    val keptIds = ArrayList<String>()
                    val keptSet = HashSet<String>()
                    for (id in shape.messageIds) {
                        if (!keptSet.add(id)) continue
                        val key = receiptKey(shape.chatId, id)
                        if (receiptLast[key] == index) keptIds.add(id)
                    }
                    val currentReads = LinkedHashMap<String, MutableList<Any?>>()
                    val untypedReads = ArrayList<Any?>()
                    for (read in existingReads) {
                        val messageId = readMessageId(read)
                        if (messageId == null) {
                            untypedReads.add(read)
                            continue
                        }
                        val key = receiptKey(shape.chatId, messageId)
                        if (receiptLast[key] == index && keptSet.contains(messageId)) {
                            currentReads.getOrPut(messageId) { ArrayList() }.add(read)
                        } else {
                            carriedReads.getOrPut(key) { ArrayList() }.add(read)
                        }
                    }
                    if (keptIds.isEmpty()) continue

                    val eventStatus = receiptStatus(event.data)
                    data class Group(
                        val status: String?,
                        val ids: MutableList<String> = ArrayList(),
                        val reads: MutableList<Any?> = ArrayList(),
                    )

                    val groups = LinkedHashMap<String, Group>()
                    for (id in keptIds) {
                        val key = receiptKey(shape.chatId, id)
                        val status = receiptFinalStatus[key] ?: eventStatus
                        val groupKey = status ?: "\u0000no-status"
                        val group = groups.getOrPut(groupKey) { Group(status) }
                        group.ids.add(id)
                        val current = currentReads[id].orEmpty()
                        val carried = carriedReads.remove(key).orEmpty()
                        group.reads.addAll(current)
                        group.reads.addAll(carried)
                    }
                    if (untypedReads.isNotEmpty()) {
                        val first = groups.values.firstOrNull()
                        if (first != null) first.reads.addAll(untypedReads)
                    }

                    for (group in groups.values) {
                        val sameShape =
                            groups.size == 1 &&
                                group.ids.size == shape.messageIds.size &&
                                group.ids.indices.all { group.ids[it] == shape.messageIds[it] } &&
                                group.status == eventStatus &&
                                group.reads.size == existingReads.size &&
                                group.reads.indices.all { group.reads[it] == existingReads[it] }
                        if (sameShape) {
                            slots.add(event)
                            continue
                        }
                        val nextData = LinkedHashMap<String, Any?>(record)
                        nextData["message_ids"] = group.ids.toList()
                        if (group.status != null) nextData["status"] = group.status
                        if (group.reads.isNotEmpty() || record["reads"] is List<*>) {
                            nextData["reads"] = group.reads.toList()
                        }
                        slots.add(Event(event.type, nextData))
                    }
                    continue
                }
            }
            slots.add(event)
        }

        return slots.filterNotNull()
    }

    /**
     * Run a flushed batch through [handle], isolating a throwing handler: one
     * malformed payload must not drop the events after it. Errors are reported
     * to [onError] and never rethrown.
     */
    fun runRealtimeEvents(
        events: List<Event>,
        handle: (Event) -> Unit,
        onError: ((Throwable, Event) -> Unit)? = null,
    ) {
        for (event in events) {
            try {
                handle(event)
            } catch (error: Throwable) {
                onError?.invoke(error, event)
            }
        }
    }

    /** Whether an incoming event should flush the queue synchronously. */
    fun shouldFlushRealtimeEvent(type: String, pendingCount: Int): Boolean =
        REALTIME_IMMEDIATE_TYPES.contains(type) || pendingCount >= REALTIME_BATCH_MAX

    interface Notice {
        val chatId: String
    }

    /** One ordered in-app notice operation produced while draining a batch. */
    sealed interface NoticeOp<T : Notice> {
        val chatId: String

        data class SetNotice<T : Notice>(val notice: T) : NoticeOp<T> {
            override val chatId: String get() = notice.chatId
        }

        data class ClearNotice<T : Notice>(override val chatId: String) : NoticeOp<T>
    }

    /**
     * Apply a batch's notice operations to the current notice in order, so a
     * burst of incoming messages ends with only the latest notice rendered and
     * a muted-chat update still clears the right one.
     */
    fun <T : Notice> applyNoticeOps(current: T?, ops: List<NoticeOp<T>>): T? {
        var next = current
        for (op in ops) {
            when (op) {
                is NoticeOp.SetNotice -> next = op.notice
                is NoticeOp.ClearNotice -> if (next?.chatId == op.chatId) next = null
            }
        }
        return next
    }
}
