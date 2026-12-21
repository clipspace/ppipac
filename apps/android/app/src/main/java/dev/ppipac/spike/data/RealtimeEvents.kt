package dev.ppipac.spike.data

/**
 * Pure event-handling rules from `apps/mobile/lib/realtime.tsx`.
 *
 * The socket is a hint channel: an event is remembered only after it has been
 * applied to a loaded message log, so a replay is never dropped just because
 * the log was not in memory yet.
 */
object RealtimeEvents {

    /** `SEEN_LIMIT` in realtime.tsx: the bounded dedupe set. */
    const val SEEN_LIMIT = 1_000

    /** A burst of `sync` hints collapses into one catch-up after this delay. */
    const val SYNC_HINT_DELAY_MS = 1_200L

    /**
     * Bounded insertion-ordered seen set, mirroring `seenRef`/`remember`:
     * `remember` returns true when the key was already present and otherwise
     * records it, evicting the oldest key past [limit].
     */
    class SeenEvents(private val limit: Int = SEEN_LIMIT) {
        private val seen = LinkedHashSet<String>()

        val size: Int get() = seen.size

        fun contains(key: String): Boolean = key in seen

        fun remember(key: String): Boolean {
            if (!seen.add(key)) return true
            if (seen.size > limit) {
                val oldest = seen.iterator()
                if (oldest.hasNext()) {
                    oldest.next()
                    oldest.remove()
                }
            }
            return false
        }
    }

    /**
     * What `message.new` should do with one frame.
     *
     * - [applyToLog]: the chat's message log is loaded, so insert/patch it.
     * - [remember]: record the id in the seen set (only with a loaded log).
     * - [catchUp]: the event could not be applied to a loaded log; leave it
     *   unremembered so a replay can apply later and revalidate the active
     *   screen / run a catch-up.
     */
    data class NewMessagePlan(
        val applyToLog: Boolean,
        val remember: Boolean,
        val catchUp: Boolean,
    )

    fun planNewMessage(seen: SeenEvents, key: String, logLoaded: Boolean): NewMessagePlan = when {
        seen.contains(key) -> NewMessagePlan(
            applyToLog = false,
            remember = false,
            catchUp = false,
        )
        logLoaded -> NewMessagePlan(
            applyToLog = true,
            remember = true,
            catchUp = false,
        )
        else -> NewMessagePlan(
            applyToLog = false,
            remember = false,
            catchUp = true,
        )
    }

    /**
     * `insertMessage` in `lib/message-cache.ts`: replace a message with the
     * same id in place, otherwise add it and keep the log chronological
     * (oldest first, like `UiState.messages`).
     */
    fun insertLoadedMessage(messages: List<Message>, message: Message): List<Message> {
        val index = messages.indexOfFirst { it.id == message.id }
        if (index >= 0) {
            return messages.mapIndexed { i, existing ->
                if (i == index) message else existing
            }
        }
        return (messages + message).sortedBy {
            parseInstant(it.timestamp)?.toEpochMilli() ?: 0L
        }
    }

    /**
     * A whole message arriving through `message.updated` or `poll.updated`:
     * when the stored message and the incoming one both carry a poll, fold the
     * incoming poll into the stored one so the local ballot and the known
     * counts survive. Otherwise the incoming message stands as sent.
     */
    fun mergeMessagePoll(incoming: Message, existing: Message?): Message {
        val current = existing?.poll
        val next = incoming.poll
        return if (next != null && current != null) {
            incoming.copy(poll = mergePollUpdate(current, next))
        } else {
            incoming
        }
    }

    /** Fold a bare `poll.updated` poll into the stored poll, if one exists. */
    fun mergeStoredPoll(current: Poll?, incoming: Poll): Poll =
        if (current != null) mergePollUpdate(current, incoming) else incoming

    /** Patch one message's poll in a loaded log, keeping every other field. */
    fun patchLoadedPoll(messages: List<Message>, messageId: String, poll: Poll): List<Message> {
        val index = messages.indexOfFirst { it.id == messageId }
        if (index < 0) return messages
        return messages.mapIndexed { i, message ->
            if (i == index) message.copy(poll = poll) else message
        }
    }

    /**
     * The inbox row whose last message is [message] gets the message's fresh
     * facts and snippet, as `poll.updated` does when the event carries the
     * whole message. Other rows are untouched.
     */
    fun applyPollMessageToChats(chats: List<Chat>, message: Message): List<Chat> =
        chats.map { chat ->
            if (chat.lastMessageId != message.id) {
                chat
            } else {
                chat.copy(
                    preview = previewOf(message) ?: chat.preview,
                    lastDirection = message.direction,
                    lastKind = message.kind,
                    lastMediaKind = message.media?.kind,
                    lastHasPoll = message.poll != null,
                    lastStatus = message.status,
                    lastMessageText = message.text,
                    lastMessageTimestamp = message.timestamp,
                    lastMessageClientId = message.clientId,
                )
            }
        }

    /**
     * The inbox row whose last message is [messageId] gets the bare poll's
     * question as its preview and the poll mark, as `poll.updated` does when
     * the event carries only `message_id` and `poll`.
     */
    fun applyPollToChats(chats: List<Chat>, messageId: String, poll: Poll): List<Chat> =
        chats.map { chat ->
            if (chat.lastMessageId != messageId) {
                chat
            } else {
                chat.copy(preview = "Poll: ${poll.question}", lastHasPoll = true)
            }
        }
}
