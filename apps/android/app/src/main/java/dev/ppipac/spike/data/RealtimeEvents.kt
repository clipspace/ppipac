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
}
