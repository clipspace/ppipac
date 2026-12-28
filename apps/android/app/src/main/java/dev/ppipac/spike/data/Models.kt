package dev.ppipac.spike.data

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/**
 * The slice of `@ppipac/contracts` this spike needs. Parsing is tolerant on
 * purpose: the server adds fields between releases and a missing optional field
 * must not blank a screen.
 */

data class Chat(
    val id: String,
    val title: String,
    val kind: String,
    val unreadCount: Int,
    val muted: Boolean,
    val lastMessageAt: String?,
    val preview: String?,
    val lastMessageId: String?,
    val lastDirection: String?,
    /**
     * What the row's preview mark needs from the last message
     * (`previewSemantics` in `lib/chat-preview.ts`). Defaults keep older
     * callers (demo data, a cache written before v3) compiling and honest:
     * no mark when the facts are unknown.
     */
    val lastKind: String? = null,
    val lastMediaKind: String? = null,
    val lastHasPoll: Boolean = false,
    val lastStatus: String? = null,
    /** Where the chat originated (`Chat.source` in the contract). */
    val source: String = "whatsapp",
    /** Server product state the inbox filters read (`Chat` in the contract). */
    val archived: Boolean = false,
    val pinned: Boolean = false,
    val snoozedUntil: String? = null,
    val accountId: String? = null,
    /**
     * The newest message's raw text: the inbox search haystack includes it in
     * addition to the stored preview, as `index.tsx` does.
     */
    val lastMessageText: String? = null,
    /**
     * The newest message's own timestamp (`last_message.timestamp` in the
     * bootstrap row), beside the chat's `last_message_at`. The stale-head rule
     * in `lib/message-cache.ts` compares the cached log against the newer of
     * the two, because a `chat.updated` can move `last_message_at` without
     * repeating the message body.
     */
    val lastMessageTimestamp: String? = null,
    /**
     * The newest message's client idempotency key (`Message.client_id`), so
     * the inbox preview can follow the optimistic `local:*` row across the
     * saved echo's id swap (`applyMessageToChats` in `message-cache.ts`).
     */
    val lastMessageClientId: String? = null,
    /**
     * Per-chat notification level (`Chat.notification_level` in the contract);
     * older servers omit it and the wire mute boolean stands in.
     */
    val notificationLevel: NotificationLevel = NotificationLevel.All,
    /** Network mute deadline (`Chat.muted_until`), raw RFC 3339 or null. */
    val mutedUntil: String? = null,
    /** Active pinned messages in this chat, newest first (max 3). */
    val pinnedMessages: List<PinnedMessageSummary> = emptyList(),
    /** Network peer id when the server exposes it (`Chat.remote_id`). */
    val remoteId: String? = null,
    /** Labels attached to the chat (`Chat.labels` in the contract). */
    val labels: List<String> = emptyList(),
)

/**
 * One active pinned-message summary (`PinnedMessageSummary` in the contract):
 * ≤3 per chat, newest pin first; view-once captions are never exposed.
 */
data class PinnedMessageSummary(
    val id: String,
    val senderId: String? = null,
    val senderName: String? = null,
    val snippet: String? = null,
    val kind: String = "text",
    val pinnedAt: String,
    val pinnedUntil: String? = null,
    val pinnedBy: String? = null,
)

/**
 * One member of a group chat, the Kotlin half of `ChatParticipant` in
 * `packages/contracts`: the network id, the name and phone the bridge knows,
 * and the admin role (`null` for a normal member).
 */
data class ChatParticipant(
    val id: String,
    val name: String? = null,
    val phoneNumber: String? = null,
    val admin: String? = null,
)

/**
 * One row of the server's contact book (`Contact` in `packages/contracts`),
 * read from `/bootstrap` for reader-label fallbacks. The full contact sync
 * (nickname editing, avatars) is still unported.
 */
data class Contact(
    val id: String,
    val name: String? = null,
    val nickname: String? = null,
    val phoneNumber: String? = null,
    val avatarUrl: String? = null,
    /** Optional bridge/API aliases (e.g. a PN/LID twin), when exposed. */
    val username: String? = null,
    val aliases: List<String> = emptyList(),
    val aliasIds: List<String> = emptyList(),
)

/** What `/bootstrap` returns that the inbox screen reads. */
data class Bootstrap(
    val chats: List<Pair<Chat, Message?>>,
    val contacts: List<Contact> = emptyList(),
    val whatsappPhone: String? = null,
)

data class PollOption(val id: String, val text: String)

data class PollVote(
    val optionId: String,
    val voterId: String,
    val voterName: String? = null,
    val at: String = "",
)

/**
 * One person's visible ballot on a native poll, `PollVoter` in
 * `apps/mobile/lib/types.ts`. Native polls carry these for anonymous polls
 * too, as far as the bridge could see them; the name is
 * resolved by the server and may be missing for a voter the chat knows nothing
 * about.
 */
data class PollVoter(
    val id: String,
    val name: String? = null,
    val options: List<String> = emptyList(),
)

data class PollTotal(val optionId: String, val count: Int)

/**
 * A poll attached to a message, the Kotlin half of `Poll` in
 * `apps/mobile/lib/types.ts`. Every field is the contract's; parsing tolerates
 * older servers that omit the newer ones.
 */
data class Poll(
    val id: String,
    val question: String,
    val options: List<PollOption>,
    val multiple: Boolean = false,
    val anonymous: Boolean = false,
    val expiresAt: String? = null,
    val closed: Boolean = false,
    val native: Boolean = false,
    /**
     * A native tally that only counts what this bridge saw. With every count
     * at zero it means *unknown*, never "no votes".
     */
    val countsPartial: Boolean = false,
    val votes: List<PollVote> = emptyList(),
    /**
     * Who voted for what on a native poll, as far as the bridge could see;
     * anonymous polls keep the identities the bridge supplied.
     */
    val voters: List<PollVoter> = emptyList(),
    val totals: List<PollTotal> = emptyList(),
)

data class Message(
    val id: String,
    val chatId: String,
    val senderId: String,
    val senderName: String?,
    val direction: String,
    val kind: String,
    val text: String?,
    val timestamp: String,
    val status: String,
    val deleted: Boolean,
    /** The attachment this message carries, null for text and polls. */
    val media: MediaRef? = null,
    val viewOnce: Boolean = false,
    /** The server recorded the single view of view-once media. */
    val viewedAt: String? = null,
    /**
     * Resolved `@` mentions stored with the message. Only the inbox preview
     * reads them for now; the chat text and composer are row 49.
     */
    val mentions: List<MentionRef> = emptyList(),
    /** The poll card's poll: question, options, ballot, totals, capability flags. */
    val poll: Poll? = null,
    /**
     * Why the attachment is missing (`raw_metadata`), for the bubble's
     * placeholder. Null when the bridge stored no explanation.
     */
    val mediaUnavailable: MediaUnavailableMeta? = null,
    /** Set locally for the optimistic bubble until the server answers. */
    val pending: Boolean = false,
    val failed: Boolean = false,
    /**
     * Readers of an outgoing group message, oldest first. Empty when the server
     * sent none (1:1 chats, hidden receipts, older servers).
     */
    val reads: List<MessageRead> = emptyList(),
    /**
     * Client-generated idempotency key echoed from the send request
     * (`Message.client_id` in `packages/contracts`); absent on bridge rows and
     * older servers.
     */
    val clientId: String? = null,
    /** Local-only pending media id on an optimistic row (`pending_media_id`). */
    val pendingMediaId: String? = null,
    /** The server's provider metadata object, kept for send errors/media groups. */
    val rawMetadata: Map<String, Any?>? = null,
    /** Provider-side id echoed on bridge rows (`Message.remote_id` when present). */
    val remoteId: String? = null,
    /** Timed-pin state on the row (`Message.pinned_at/until/by`). */
    val pinnedAt: String? = null,
    val pinnedUntil: String? = null,
    val pinnedBy: String? = null,
)

data class MessagePage(
    val messages: List<Message>,
    val hasMore: Boolean,
    val nextCursor: String?,
)

/** `GET /messages/{id}/context`: target plus its neighbours, oldest first. */
data class MessageContext(
    val message: Message,
    val before: List<Message>,
    val after: List<Message>,
    val hasMoreBefore: Boolean,
    val hasMoreAfter: Boolean,
)

/**
 * One person who read an outgoing group message, the Kotlin half of
 * `MessageRead` in `apps/mobile/lib/types.ts`. [remoteId] is a network id
 * (`…@s.whatsapp.net` or `…@lid`), never printed as-is; [name] is a resolved
 * display name and may be absent. Readers arrive oldest first.
 */
data class MessageRead(
    val remoteId: String,
    val name: String? = null,
    val readAt: String = "",
)

/**
 * A reader delivered by the live receipt socket, tied to its message, the
 * Kotlin half of `MessageReadNotice` in `apps/mobile/lib/types.ts`.
 */
data class MessageReadNotice(
    val messageId: String,
    val read: MessageRead,
)

data class Vault(
    val encrypted: Boolean,
    val kdfAlgo: String?,
    val kdfKekSource: String?,
    val saltB64: String?,
    val mCost: Int,
    val tCost: Int,
    val pCost: Int,
    val wrappedDekB64: String?,
    val verifierB64: String?,
)

data class Session(
    val token: String,
    val vault: Vault,
    /** Who this session is; the poll card needs it to recognise its own ballot. */
    val userId: String? = null,
    val username: String? = null,
)

internal fun JSONObject.optStringOrNull(name: String): String? {
    if (!has(name) || isNull(name)) return null
    val value = optString(name, "")
    return value.ifEmpty { null }
}

internal fun JSONObject.toVault(): Vault {
    val mode = optString("mode", "plain")
    val kdf = optJSONObject("kdf")
    return Vault(
        encrypted = mode == "encrypted",
        kdfAlgo = kdf?.optStringOrNull("algo"),
        kdfKekSource = kdf?.optStringOrNull("kek_source"),
        saltB64 = kdf?.optStringOrNull("salt_b64"),
        mCost = kdf?.optInt("m_cost", 0) ?: 0,
        tCost = kdf?.optInt("t_cost", 0) ?: 0,
        pCost = kdf?.optInt("p_cost", 0) ?: 0,
        wrappedDekB64 = optStringOrNull("wrapped_dek_b64"),
        verifierB64 = optStringOrNull("verifier_b64"),
    )
}

internal fun JSONObject.toMessage(): Message = Message(
    id = optString("id"),
    chatId = optString("chat_id"),
    senderId = optString("sender_id", ""),
    senderName = optStringOrNull("sender_name"),
    clientId = optStringOrNull("client_id"),
    direction = optString("direction", "incoming"),
    kind = optString("kind", "text"),
    text = optStringOrNull("text"),
    timestamp = optString("timestamp", ""),
    status = optString("status", "sent"),
    deleted = optBoolean("deleted", false) || optStringOrNull("deleted_at") != null,
    media = optJSONObject("media")?.toMediaRef(),
    viewOnce = optBoolean("view_once", false),
    viewedAt = optStringOrNull("viewed_at"),
    mentions = optJSONArray("mentions")?.let { array ->
        buildList {
            for (index in 0 until array.length()) {
                val ref = array.optJSONObject(index) ?: continue
                val token = ref.optStringOrNull("token") ?: continue
                val name = ref.optStringOrNull("name") ?: continue
                add(MentionRef(token, name))
            }
        }
    } ?: emptyList(),
    poll = optJSONObject("poll")?.toPoll(),
    mediaUnavailable = optJSONObject("raw_metadata")?.let { raw ->
        MediaUnavailableMeta(
            reason = raw.optStringOrNull("media_unavailable_reason"),
            // RN tests `typeof … === "number"`: a string is ignored.
            sizeBytes = (raw.opt("media_unavailable_size") as? Number)?.toDouble(),
            contentType = raw.optStringOrNull("content_type"),
            markedUnavailable = raw.optBoolean("media_unavailable", false),
        )
    }?.takeIf {
        it.reason != null || it.sizeBytes != null || it.contentType != null || it.markedUnavailable
    },
    reads = optJSONArray("reads")?.toMessageReads() ?: emptyList(),
    pendingMediaId = optStringOrNull("pending_media_id"),
    rawMetadata = trimRawMetadata(optJSONObject("raw_metadata")?.let { RealtimeJson.toMap(it) }),
    remoteId = optStringOrNull("remote_id"),
    pinnedAt = optStringOrNull("pinned_at"),
    pinnedUntil = optStringOrNull("pinned_until"),
    pinnedBy = optStringOrNull("pinned_by"),
)

/** One `MessageRead` row of a message's `reads`, null without a `remote_id`. */
internal fun JSONObject.toMessageRead(): MessageRead? {
    val remoteId = optStringOrNull("remote_id") ?: return null
    return MessageRead(
        remoteId = remoteId,
        name = optStringOrNull("name"),
        readAt = optStringOrNull("read_at") ?: "",
    )
}

internal fun JSONArray.toMessageReads(): List<MessageRead> = buildList {
    for (index in 0 until length()) {
        add(optJSONObject(index)?.toMessageRead() ?: continue)
    }
}

/**
 * The `reads` of a live `receipt` frame: a [MessageRead] plus the id of the
 * message it belongs to (`MessageReadNotice` in `lib/types.ts`). A row without
 * either id is dropped rather than guessed at.
 */
internal fun JSONArray.toMessageReadNotices(): List<MessageReadNotice> = buildList {
    for (index in 0 until length()) {
        val row = optJSONObject(index) ?: continue
        val messageId = row.optStringOrNull("message_id") ?: continue
        val read = row.toMessageRead() ?: continue
        add(MessageReadNotice(messageId, read))
    }
}

internal fun JSONObject.toChat(): Chat {
    val rawMuted = optBoolean("muted", false)
    val mutedUntil = optStringOrNull("muted_until")
    return Chat(
        id = optString("id"),
        title = optString("title", "Untitled"),
        kind = optString("kind", "direct"),
        unreadCount = optInt("unread_count", 0),
        // The wire `muted` is the server's effective full mute; an expired
        // `muted_until` is resolved by effectiveNotificationLevel, not OR-ed
        // in here.
        muted = rawMuted,
        lastMessageAt = optStringOrNull("last_message_at"),
        preview = optStringOrNull("last_message_preview"),
        lastMessageId = null,
        lastDirection = null,
        source = optString("source", "whatsapp"),
        archived = optBoolean("archived", false),
        pinned = optBoolean("pinned", false),
        snoozedUntil = optStringOrNull("snoozed_until"),
        accountId = optStringOrNull("account_id"),
        notificationLevel = notificationLevelOf(optStringOrNull("notification_level"), rawMuted),
        mutedUntil = mutedUntil,
        pinnedMessages = optJSONArray("pinned_messages")?.toPinnedMessageSummaries() ?: emptyList(),
        remoteId = optStringOrNull("remote_id"),
        labels = optJSONArray("labels")?.let { array ->
            buildList {
                for (index in 0 until array.length()) {
                    val label = array.optString(index, "").trim()
                    if (label.isNotEmpty()) add(label)
                }
            }
        } ?: emptyList(),
    )
}

internal fun JSONObject.toPinnedMessageSummary(): PinnedMessageSummary? {
    val id = optStringOrNull("id") ?: return null
    val pinnedAt = optStringOrNull("pinned_at") ?: return null
    return PinnedMessageSummary(
        id = id,
        senderId = optStringOrNull("sender_id"),
        senderName = optStringOrNull("sender_name"),
        snippet = optStringOrNull("snippet"),
        kind = optString("kind", "text"),
        pinnedAt = pinnedAt,
        pinnedUntil = optStringOrNull("pinned_until"),
        pinnedBy = optStringOrNull("pinned_by"),
    )
}

internal fun JSONArray.toPinnedMessageSummaries(): List<PinnedMessageSummary> = buildList {
    for (index in 0 until length()) {
        add(optJSONObject(index)?.toPinnedMessageSummary() ?: continue)
    }
}

/** One member row; an entry without an id is dropped rather than guessed at. */
internal fun JSONObject.toChatParticipant(): ChatParticipant? {
    val id = optStringOrNull("id") ?: return null
    return ChatParticipant(
        id = id,
        name = optStringOrNull("name"),
        phoneNumber = optStringOrNull("phone_number"),
        admin = optStringOrNull("admin"),
    )
}

internal fun JSONArray.toChatParticipants(): List<ChatParticipant> = buildList {
    for (index in 0 until length()) {
        add(optJSONObject(index)?.toChatParticipant() ?: continue)
    }
}

internal fun JSONObject.toContact(): Contact? {
    val id = optStringOrNull("id") ?: return null
    return Contact(
        id = id,
        name = optStringOrNull("name"),
        nickname = optStringOrNull("nickname"),
        phoneNumber = optStringOrNull("phone_number"),
        avatarUrl = optStringOrNull("avatar_url"),
        username = optStringOrNull("username"),
    )
}

internal fun JSONArray.toContacts(): List<Contact> = buildList {
    for (index in 0 until length()) {
        add(optJSONObject(index)?.toContact() ?: continue)
    }
}

/* -------------------------------------------------------------- polls */

/** `normalizePollOptions` in `lib/beta.ts`: strings get a positional id. */
private fun normalizePollOptions(input: Any?): List<PollOption> {
    val array = input as? JSONArray ?: return emptyList()
    val options = ArrayList<PollOption>(array.length())
    for (index in 0 until array.length()) {
        when (val entry = array.opt(index)) {
            is String -> options.add(PollOption("option-${index + 1}", entry))
            is JSONObject -> {
                val text = entry.optStringOrNull("text") ?: continue
                options.add(PollOption(entry.optStringOrNull("id") ?: "option-${index + 1}", text))
            }
        }
    }
    return options
}

private fun normalizePollVotes(input: Any?): List<PollVote> {
    val array = input as? JSONArray ?: return emptyList()
    val votes = ArrayList<PollVote>(array.length())
    for (index in 0 until array.length()) {
        val record = array.optJSONObject(index) ?: continue
        val optionId = record.optStringOrNull("option_id") ?: record.optStringOrNull("optionId") ?: continue
        votes.add(
            PollVote(
                optionId = optionId,
                voterId = record.optStringOrNull("voter_id")
                    ?: record.optStringOrNull("voterId")
                    ?: "unknown",
                voterName = record.optStringOrNull("voter_name")
                    ?: record.optStringOrNull("voterName"),
                at = record.optStringOrNull("at") ?: Instant.now().toString(),
            ),
        )
    }
    return votes
}

private fun normalizePollVoters(input: Any?, options: List<PollOption>): List<PollVoter> {
    val array = input as? JSONArray ?: return emptyList()
    val valid = options.map { it.id }.toSet()
    val voters = ArrayList<PollVoter>(array.length())
    for (index in 0 until array.length()) {
        val record = array.optJSONObject(index) ?: continue
        val id = record.optStringOrNull("id")
            ?: record.optStringOrNull("voter_id")
            ?: record.optStringOrNull("voterId")
            ?: continue
        val selected = ArrayList<String>()
        val raw = record.opt("options") as? JSONArray
        if (raw != null) {
            for (optionIndex in 0 until raw.length()) {
                val optionId = raw.opt(optionIndex) as? String ?: continue
                if (valid.contains(optionId)) selected.add(optionId)
            }
        }
        voters.add(
            PollVoter(
                id = id,
                name = record.optStringOrNull("name")
                    ?: record.optStringOrNull("voter_name")
                    ?: record.optStringOrNull("voterName"),
                options = selected,
            ),
        )
    }
    return voters
}

private fun normalizePollTotals(input: Any?, options: List<PollOption>): List<PollTotal> {
    if (input is JSONArray) {
        val totals = ArrayList<PollTotal>(input.length())
        for (index in 0 until input.length()) {
            val record = input.optJSONObject(index) ?: continue
            val optionId = record.optStringOrNull("option_id")
                ?: record.optStringOrNull("optionId")
                ?: continue
            totals.add(PollTotal(optionId, (record.opt("count") as? Number)?.toInt() ?: 0))
        }
        if (totals.isNotEmpty()) return totals
    } else if (input is JSONObject) {
        return input.keys().asSequence()
            .map { key -> PollTotal(key, (input.opt(key) as? Number)?.toInt() ?: 0) }
            .toList()
    }
    return options.map { PollTotal(it.id, 0) }
}

/**
 * `normalizePoll()` in `lib/beta.ts`: a poll needs a question and at least one
 * option; everything else tolerates its absence.
 */
internal fun JSONObject.toPoll(): Poll? {
    val question = optStringOrNull("question") ?: return null
    val options = normalizePollOptions(opt("options"))
    if (options.isEmpty()) return null
    return Poll(
        id = optStringOrNull("id") ?: "poll",
        question = question,
        options = options,
        multiple = optBoolean("multiple", false),
        anonymous = optBoolean("anonymous", false),
        expiresAt = optStringOrNull("expires_at") ?: optStringOrNull("expiresAt"),
        closed = optBoolean("closed", false),
        native = optBoolean("native", false),
        countsPartial = opt("counts_partial") == true,
        votes = normalizePollVotes(opt("votes")),
        voters = normalizePollVoters(opt("voters"), options),
        totals = normalizePollTotals(opt("totals"), options),
    )
}

/** The poll JSON the message cache writes back, read by [toPoll]. */
internal fun pollToJson(poll: Poll): JSONObject = JSONObject()
    .put("id", poll.id)
    .put("question", poll.question)
    .put(
        "options",
        JSONArray().apply {
            poll.options.forEach { put(JSONObject().put("id", it.id).put("text", it.text)) }
        },
    )
    .put("multiple", poll.multiple)
    .put("anonymous", poll.anonymous)
    .put("expires_at", poll.expiresAt ?: JSONObject.NULL)
    .put("closed", poll.closed)
    .put("native", poll.native)
    .put("counts_partial", poll.countsPartial)
    .put(
        "votes",
        JSONArray().apply {
            poll.votes.forEach {
                put(
                    JSONObject()
                        .put("option_id", it.optionId)
                        .put("voter_id", it.voterId)
                        .put("voter_name", it.voterName ?: JSONObject.NULL)
                        .put("at", it.at),
                )
            }
        },
    )
    .put(
        "voters",
        JSONArray().apply {
            poll.voters.forEach { voter ->
                put(
                    JSONObject()
                        .put("id", voter.id)
                        .put("name", voter.name ?: JSONObject.NULL)
                        .put("options", JSONArray().apply { voter.options.forEach { put(it) } }),
                )
            }
        },
    )
    .put(
        "totals",
        JSONArray().apply {
            poll.totals.forEach { put(JSONObject().put("option_id", it.optionId).put("count", it.count)) }
        },
    )

/* ------------------------------------------------------------------ time */

private val zone: ZoneId get() = ZoneId.systemDefault()
private val clockFormat = DateTimeFormatter.ofPattern("HH:mm")
private val dayFormat = DateTimeFormatter.ofPattern("d MMM")
private val dayYearFormat = DateTimeFormatter.ofPattern("d MMM yyyy")
private val shortWeekdayFormat = DateTimeFormatter.ofPattern("EEE")
private val longDayFormat = DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.UK)
private val longDayYearFormat = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.UK)

internal fun parseInstant(raw: String?): Instant? = try {
    if (raw.isNullOrEmpty()) null else Instant.parse(raw)
} catch (_: Exception) {
    null
}

/**
 * Inbox timestamps, as `formatRelativeTime` in `lib/format.ts`: the clock for
 * today, "Yesterday", the short weekday within a week, then the date (with the
 * year only outside the current one).
 */
internal fun inboxTime(raw: String?, now: Instant = Instant.now()): String {
    val instant = parseInstant(raw) ?: return ""
    val at = LocalDateTime.ofInstant(instant, zone)
    val today = LocalDateTime.ofInstant(now, zone)
    val date = at.toLocalDate()
    if (date == today.toLocalDate()) return clockFormat.format(at)
    if (date == today.toLocalDate().minusDays(1)) return "Yesterday"
    // RN measures the week branch in elapsed milliseconds, not calendar days.
    val days = (now.toEpochMilli() - instant.toEpochMilli()) / 86_400_000L
    if (days in 0..6) return shortWeekdayFormat.format(at)
    return if (date.year == today.year) dayFormat.format(at) else dayYearFormat.format(at)
}

/** `chat-row.tsx`: the unread marker is a dot, `min(frame.badge, 10)` dp across. */
internal fun unreadDotSize(badge: Int): Int = minOf(badge, 10)

/** `chat-row.tsx`: a muted chat reveals nothing missed, so no unread styling or dot. */
internal fun rowUnread(muted: Boolean, unreadCount: Int): Boolean = !muted && unreadCount > 0

internal fun messageTime(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    return clockFormat.format(LocalDateTime.ofInstant(instant, zone))
}

/** `formatDayLabel`: Today, Yesterday, else the long date in the RN locale. */
internal fun dayLabel(raw: String): String {
    val instant = parseInstant(raw) ?: return ""
    val date = LocalDateTime.ofInstant(instant, zone).toLocalDate()
    val today = LocalDate.now(zone)
    return when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> (if (date.year == today.year) longDayFormat else longDayYearFormat).format(date)
    }
}

internal fun dayKey(raw: String): String {
    val instant = parseInstant(raw) ?: return raw
    return LocalDateTime.ofInstant(instant, zone).toLocalDate().toString()
}

/**
 * WhatsApp's stand-in for a message that has not arrived, from `format.ts`.
 *
 * Some bridges stored it as a normal text row, which then read as a real
 * bubble and turned up again inside reply quotes. It is not content: it is a
 * wait.
 */
private val WHATSAPP_PLACEHOLDER_TEXTS = setOf(
    "waiting for this message. this may take a while. learn more.",
    "waiting for this message. this may take a while.",
)

internal fun isWhatsAppPlaceholder(text: String?): Boolean {
    if (text == null) return false
    val normalized = text.replace(Regex("\\s+"), " ").trim().lowercase()
    if (normalized.isEmpty()) return false
    return normalized in WHATSAPP_PLACEHOLDER_TEXTS
}

/**
 * Old bridges turned WhatsApp's duplicate reaction copies into `system` rows,
 * so those rows can be just an emoji and a timestamp. From `format.ts`: a real
 * system notice is a sentence, an emoji-only row is noise.
 */
internal fun isReactionOnlyText(text: String?): Boolean {
    if (text == null) return false
    val trimmed = text.trim()
    if (trimmed.isEmpty()) return false
    val points = trimmed.codePoints().toArray()
    if (points.size > 8) return false
    var hasEmoji = false
    for (point in points) {
        val emoji = point in 0x1f000..0x1faff ||
            point in 0x2600..0x27bf ||
            point in 0x2b00..0x2bff ||
            point == 0x2764 ||
            point == 0x00a9 ||
            point == 0x00ae
        val joiner = point == 0xfe0f ||
            point == 0xfe0e ||
            point == 0x200d ||
            point == 0x20e3 ||
            point in 0x1f3fb..0x1f3ff ||
            point in 0xe0020..0xe007f
        if (emoji) {
            hasEmoji = true
        } else if (!joiner) {
            return false
        }
    }
    return hasEmoji
}

/**
 * `messageSnippet()` from the RN client: what the inbox preview shows.
 *
 * Null means "no snippet" (RN returns an empty string); the caller falls back
 * to the server's stored preview through [chatPreview].
 */
internal fun previewOf(message: Message?): String? {
    if (message == null) return null
    if (message.deleted) return "Message deleted"
    val text = message.text
    if (message.kind == "system") {
        if (text.isNullOrEmpty()) return ""
        if (isReactionOnlyText(text)) return ""
        return if (isWhatsAppPlaceholder(text)) "Message hasn't arrived" else text
    }
    if (!text.isNullOrEmpty() && isWhatsAppPlaceholder(text)) return "Message hasn't arrived"
    message.poll?.question?.let { return "Poll: $it" }
    val media = message.media?.let { mediaKindLabel(it.kind) }
    if (message.viewOnce && media != null) return "View-once ${media.lowercase()}"
    // Persisted mention names resolve the preview even when the member list is
    // not loaded; an unknown token degrades to a short honest form.
    val names = mentionIndexFromRefs(message.mentions)
    if (!text.isNullOrEmpty() && media != null) {
        return "$media: ${mentionSnippet(text, names)}"
    }
    if (!text.isNullOrEmpty()) return mentionSnippet(text, names)
    return media ?: "Message"
}

/**
 * `chatPreview()` from the RN client: the computed snippet wins, the server's
 * stored preview is the fallback, and an old reaction-only preview is noise.
 */
internal fun chatPreview(preview: String?, last: Message?): String {
    val snippet = previewOf(last)
    if (!snippet.isNullOrEmpty()) return snippet
    if (!preview.isNullOrEmpty() && !isReactionOnlyText(preview)) return preview
    return "No messages yet"
}

/**
 * `initials()` from `lib/format.ts`: a phone number keeps its last two
 * digits, one word its first letter, a name the first letters of two words.
 */
internal fun initials(name: String): String {
    val trimmed = name.trim()
    if (trimmed.isEmpty()) return "?"
    val compact = trimmed.replace(Regex("[\\s().-]"), "")
    if (compact.matches(Regex("^\\+\\d+$"))) return compact.takeLast(2)
    val words = trimmed.split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.size == 1) return words[0].take(1).uppercase()
    return (words[0].take(1) + words[1].take(1)).uppercase()
}

/**
 * WhatsApp gives every contact a stable colour so initials are recognisable
 * without a photo. From `colorForKey()`: the key is the remote id, not the
 * display name, so renaming someone does not change their colour. The hash is
 * JS's 32-bit FNV-1a, so it wraps exactly like `Math.imul`.
 */
private val AVATAR_COLORS = listOf(
    "#E4B363", "#8FBF9F", "#88AEDB", "#C29AD6",
    "#DF9A9A", "#76C7BE", "#CBB07A", "#A3A0DE",
)

internal fun fnv1a(text: String): Int {
    var hash = 0x811C9DC5.toInt()
    for (character in text) {
        hash = hash xor character.code
        hash *= 16_777_619
    }
    return hash
}

internal fun colorForKey(key: String): String {
    return AVATAR_COLORS[((fnv1a(key).toLong() and 0xFFFF_FFFFL) % AVATAR_COLORS.size).toInt()]
}

/** `truncate()` from `lib/format.ts`: cut to [max] and mark the cut with `…`. */
internal fun truncate(text: String, max: Int): String {
    if (max <= 0) return ""
    if (text.length <= max) return text
    return text.take(max - 1).trimEnd() + "…"
}
