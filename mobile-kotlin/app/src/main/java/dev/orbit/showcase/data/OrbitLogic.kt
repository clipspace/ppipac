package dev.orbit.showcase.data

/** Pure state transitions shared by the UI and unit tests. No Android or Compose imports. */
object OrbitLogic {
    const val BADGE_CAP = 99
    const val DOCK_CAP = 9

    fun vote(poll: Poll, optionId: String): Poll {
        if (poll.closed) return poll
        val option = poll.options.firstOrNull { it.id == optionId } ?: return poll
        val alreadyVoted = optionId in poll.myVotes
        if (!poll.multiple && alreadyVoted) return poll
        if (option.id !in poll.options.map { it.id }) return poll
        val computedVotes: Set<String> = when {
            poll.multiple && alreadyVoted -> poll.myVotes - optionId
            poll.multiple -> poll.myVotes + optionId
            alreadyVoted -> emptySet()
            else -> setOf(optionId)
        }
        val fixedOptions = poll.options.map { opt ->
            when {
                opt.id == optionId && alreadyVoted -> opt.copy(votes = (opt.votes - 1).coerceAtLeast(0))
                opt.id == optionId -> opt.copy(votes = opt.votes + 1)
                !poll.multiple && opt.id in poll.myVotes -> opt.copy(votes = (opt.votes - 1).coerceAtLeast(0))
                else -> opt
            }
        }
        return poll.copy(options = fixedOptions, myVotes = computedVotes)
    }

    fun pollPercent(votes: Int, total: Int): Int =
        if (total <= 0) 0 else kotlin.math.round((votes * 100f) / total).toInt()

    fun toggleReaction(message: Message, emoji: String): Message {
        val existing = message.reactions.firstOrNull { it.emoji == emoji }
        val next = when {
            existing == null -> message.reactions + Reaction(emoji, 1, me = true)
            existing.me -> {
                val updated = existing.copy(count = existing.count - 1, me = false)
                message.reactions.map { if (it.emoji == emoji) updated else it }.filter { it.count > 0 }
            }
            else -> message.reactions.map { if (it.emoji == emoji) it.copy(count = it.count + 1, me = true) else it }
        }
        return message.copy(reactions = next)
    }

    fun toggleReactionCount(reactions: List<Reaction>, emoji: String, forcedOn: Boolean? = null): List<Reaction> {
        val existing = reactions.firstOrNull { it.emoji == emoji }
        val shouldAdd = forcedOn ?: (existing?.me != true)
        return when {
            existing == null && shouldAdd -> reactions + Reaction(emoji, 1, me = true)
            existing == null -> reactions
            shouldAdd && !existing.me -> reactions.map { if (it.emoji == emoji) it.copy(count = it.count + 1, me = true) else it }
            !shouldAdd && existing.me -> reactions.map { if (it.emoji == emoji) it.copy(count = existing.count - 1, me = false) else it }
                .filter { it.count > 0 }
            else -> reactions
        }
    }

    /** Optimistic send progression: sending → sent (+300ms) → delivered (+900ms) → read (+1.8s). */
    fun nextStatus(current: MessageStatus): MessageStatus = when (current) {
        MessageStatus.SENDING -> MessageStatus.SENT
        MessageStatus.SENT -> MessageStatus.DELIVERED
        MessageStatus.DELIVERED -> MessageStatus.READ
        MessageStatus.READ, MessageStatus.FAILED -> current
    }

    fun retry(message: Message): Message = message.copy(status = MessageStatus.SENDING)

    fun fail(message: Message): Message = message.copy(status = MessageStatus.FAILED)

    fun unreadTotal(chats: List<Chat>): Int = chats.sumOf { it.unread }

    fun badgeLabel(count: Int, cap: Int = BADGE_CAP): String = if (count > cap) "$cap+" else count.toString()

    fun dockUnread(total: Int): String? = when {
        total <= 0 -> null
        total > DOCK_CAP -> "$DOCK_CAP+"
        else -> total.toString()
    }

    fun filterChats(chats: List<Chat>, filter: String, query: String): List<Chat> {
        val q = query.trim().lowercase()
        return chats.filter { chat ->
            val matchesFilter = when (filter) {
                "unread" -> chat.unread > 0
                "groups" -> chat.kind == "group"
                "archived" -> chat.archived
                else -> true
            }
            val matchesQuery = q.isEmpty() || chat.title.orEmpty().lowercase().contains(q) ||
                chat.preview.lowercase().contains(q)
            (if (filter == "archived") true else !chat.archived) && matchesFilter && matchesQuery
        }.sortedWith(compareByDescending<Chat> { it.pinned }.thenBy { chats.indexOf(it) })
    }

    fun search(
        query: String,
        users: List<OrbitUser>,
        chats: List<Chat>,
        posts: List<Post>,
        reels: List<Reel>,
        meId: String,
    ): SearchResults {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return SearchResults()
        fun match(text: String) = text.lowercase().contains(q)
        return SearchResults(
            people = users.filter { it.id != meId && (match(it.name) || match(it.handle) || match(it.bio)) },
            chats = chats.filter { match(it.title.orEmpty()) || match(it.preview) },
            posts = posts.filter {
                match(it.caption) || users.firstOrNull { u -> u.id == it.authorId }?.let { u -> match(u.name) || match(u.handle) } == true
            },
            reels = reels.filter {
                match(it.caption) || match(it.audio) || users.firstOrNull { u -> u.id == it.authorId }?.let { u -> match(u.name) || match(u.handle) } == true
            },
        )
    }

    fun resolveDark(mode: ThemeMode, systemDark: Boolean): Boolean = when (mode) {
        ThemeMode.SYSTEM -> systemDark
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    fun formatCallDuration(sec: Int): String {
        val m = sec / 60
        val s = sec % 60
        return "%d:%02d".format(m, s)
    }

    fun callSummary(log: CallLog): String = when {
        log.state == "missed" -> "Missed"
        log.state == "failed" -> "Call failed"
        log.dir == "out" -> "Outgoing, ${formatCallDuration(log.durSec)}"
        else -> "Incoming, ${formatCallDuration(log.durSec)}"
    }

    data class RichSpan(
        val text: String,
        val bold: Boolean = false,
        val italic: Boolean = false,
        val code: Boolean = false,
        val codeBlock: Boolean = false,
    )

    private val urlRegex = Regex("https?://[^\\s]+")

    /** Returns the first URL in [text] for link previews, or null. */
    fun detectLink(text: String): String? = urlRegex.find(text)?.value?.trimEnd('.', ',', ')')

    /** Minimal Slack-style markup: *bold*, _italic_, `code`, ```code block```. */
    fun parseRichText(text: String): List<RichSpan> {
        if (text.contains("```")) {
            val out = mutableListOf<RichSpan>()
            var rest = text
            while (rest.isNotEmpty()) {
                val start = rest.indexOf("```")
                if (start < 0) {
                    out += parseInlineRich(rest)
                    break
                }
                if (start > 0) out += parseInlineRich(rest.substring(0, start))
                val after = rest.substring(start + 3)
                val end = after.indexOf("```")
                if (end < 0) {
                    out += RichSpan(after, codeBlock = true)
                    break
                }
                if (end > 0) out += RichSpan(after.substring(0, end), codeBlock = true)
                rest = after.substring(end + 3)
            }
            return out.filter { it.text.isNotEmpty() }
        }
        return parseInlineRich(text)
    }

    private fun parseInlineRich(text: String): List<RichSpan> {
        val out = mutableListOf<RichSpan>()
        var i = 0
        val plain = StringBuilder()
        fun flush() {
            if (plain.isNotEmpty()) {
                out += RichSpan(plain.toString())
                plain.clear()
            }
        }
        while (i < text.length) {
            val ch = text[i]
            if (ch == '`') {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    flush()
                    out += RichSpan(text.substring(i + 1, end), code = true)
                    i = end + 1
                    continue
                }
            } else if (ch == '*' || ch == '_') {
                val end = text.indexOf(ch, i + 1)
                if (end > i + 1 && end < text.length) {
                    flush()
                    val inner = text.substring(i + 1, end)
                    out += RichSpan(inner, bold = ch == '*', italic = ch == '_')
                    i = end + 1
                    continue
                }
            }
            plain.append(ch)
            i += 1
        }
        flush()
        return out
    }

    fun formatScheduleOption(index: Int): String = when (index) {
        0 -> "In 1 hour"
        1 -> "Tomorrow, 9:00"
        2 -> "Monday, 8:00"
        else -> "In 1 week"
    }

    fun passwordStrength(password: String): Int = when {
        password.length < 6 -> 1
        password.length < 10 -> 2
        else -> 3
    }
}
