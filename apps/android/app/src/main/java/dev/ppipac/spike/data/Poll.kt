package dev.ppipac.spike.data

import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Poll tally, ballot and copy rules, the Kotlin half of `lib/beta.ts` (the
 * poll section), `lib/poll-text.ts`, `lib/poll-select.ts` and
 * `lib/poll-error.ts`.
 *
 * The card itself is UI; everything here is pure so the edge cases (a partial
 * native tally, a ballot that moves instead of adding, a rejected vote) are
 * tested without a device.
 */

/* ------------------------------------------------------------------ tally */

/**
 * Per-option counts as the poll reports them. A local server may return votes
 * without totals, so counted votes win when they disagree; a native poll can
 * expose totals without individual votes, so its totals are trusted.
 */
fun pollTotals(poll: Poll): List<PollTotal> {
    val counts = LinkedHashMap<String, Int>()
    poll.options.forEach { counts[it.id] = 0 }
    poll.totals.forEach { total ->
        if (counts.containsKey(total.optionId)) {
            counts[total.optionId] = counts.getValue(total.optionId) + total.count
        }
    }
    if (!poll.native && poll.votes.isNotEmpty()) {
        val fromVotes = LinkedHashMap<String, Int>()
        poll.options.forEach { fromVotes[it.id] = 0 }
        poll.votes.forEach { vote ->
            if (fromVotes.containsKey(vote.optionId)) {
                fromVotes[vote.optionId] = fromVotes.getValue(vote.optionId) + 1
            }
        }
        val differs = fromVotes.any { (id, count) -> counts[id] != count }
        if (differs) {
            return poll.options.map { PollTotal(it.id, fromVotes[it.id] ?: 0) }
        }
    }
    return poll.options.map { PollTotal(it.id, counts[it.id] ?: 0) }
}

/**
 * Merge this instance's own ballot into the network's per-option totals. The
 * network total is the count and is never replaced; the local ballot only
 * fills an option the network clearly never saw (a zero), so a ballot the
 * bridge decrypted is not counted twice.
 */
fun mergePollTotals(poll: Poll): List<PollTotal> {
    val totals = pollTotals(poll)
    if (!poll.native || poll.votes.isEmpty()) return totals
    val own = HashMap<String, Int>()
    poll.votes.forEach { vote -> own[vote.optionId] = (own[vote.optionId] ?: 0) + 1 }
    return totals.map { total ->
        val mine = own[total.optionId] ?: 0
        if (mine > total.count) total.copy(count = mine) else total
    }
}

/** Votes this client can see. A native tally belongs to the network. */
fun pollVoteCount(poll: Poll): Int {
    if (poll.native) return mergePollTotals(poll).sumOf { it.count }
    if (poll.votes.isNotEmpty()) {
        if (poll.multiple) return pollTotals(poll).sumOf { it.count }
        return poll.votes.map { it.voterId }.toSet().size
    }
    return pollTotals(poll).sumOf { it.count }
}

/**
 * Fold a `poll_update` into the poll on screen, from `mergePollUpdate()` in
 * `lib/beta.ts`.
 *
 * A native update is authoritative only when it is a complete snapshot (not
 * `counts_partial` and carrying a tally row for every option); a complete
 * snapshot may lower counts or drop voters. A partial or sparse update is
 * merged monotonically: per-option counts never decrease, options are unioned,
 * voters are unioned by identity with known names preserved, and the result
 * stays marked `counts_partial`. This instance's own ballot is never in the
 * network update, so [Poll.votes] is always kept.
 */
fun mergePollUpdate(current: Poll, incoming: Poll): Poll {
    if (!current.native || !incoming.native) return incoming
    val optionIds = LinkedHashSet<String>()
    current.options.forEach { optionIds.add(it.id) }
    incoming.options.forEach { optionIds.add(it.id) }
    fun incomingCountFor(optionId: String): Int? =
        incoming.totals.firstOrNull { it.optionId == optionId }?.count
    val completeSnapshot =
        !incoming.countsPartial &&
            incoming.totals.isNotEmpty() &&
            incoming.options.isNotEmpty() &&
            optionIds.isNotEmpty() &&
            optionIds.all { incomingCountFor(it) != null }

    val options = current.options.map { it.copy() }.toMutableList()
    incoming.options.forEach { option ->
        if (options.none { it.id == option.id }) options.add(option.copy())
    }
    val incomingById = incoming.totals.associate { it.optionId to it.count }
    val totals = options.map { option ->
        val currentCount = current.totals.firstOrNull { it.optionId == option.id }?.count ?: 0
        val incomingCount = incomingById[option.id]
        val count = if (completeSnapshot) {
            incomingCount ?: currentCount
        } else if (incomingCount == null) {
            currentCount
        } else {
            max(currentCount, incomingCount)
        }
        PollTotal(option.id, count)
    }
    val voters: List<PollVoter> = when {
        completeSnapshot -> {
            // A snapshot with positive counts but no voter list is an older
            // bridge that reported totals only: keep the identities already
            // shown.
            if (incoming.voters.isEmpty() && totals.any { it.count > 0 } && current.voters.isNotEmpty()) {
                current.voters
            } else {
                incoming.voters.map { preservePollVoterName(it, current.voters) }
            }
        }
        else -> {
            val merged = current.voters
                .map { it.copy(options = it.options.toList()) }
                .toMutableList()
            incoming.voters.forEach { voter ->
                val position = merged.indexOfFirst { it.id == voter.id }
                if (position >= 0) {
                    val previous = merged[position]
                    val oldName = previous.name?.trim()
                    val name = voter.name?.takeIf { it.isNotBlank() } ?: oldName
                    merged[position] = voter.copy(
                        options = voter.options.toList(),
                        name = name?.takeIf { it.isNotEmpty() },
                    )
                } else {
                    merged.add(preservePollVoterName(voter, current.voters))
                }
            }
            merged
        }
    }
    // The `anonymous` flag is kept as data, but never hides voters: whoever
    // the bridge can name is shown.
    return incoming.copy(
        options = options,
        anonymous = current.anonymous || incoming.anonymous,
        totals = totals,
        votes = current.votes,
        voters = voters,
        countsPartial = !completeSnapshot,
    )
}

/** Keep a name already known for this voter when the update omits it. */
private fun preservePollVoterName(voter: PollVoter, known: List<PollVoter>): PollVoter {
    if (!voter.name.isNullOrBlank()) return voter
    val oldName = known.firstOrNull { it.id == voter.id }?.name?.trim()
    return if (oldName.isNullOrEmpty()) voter else voter.copy(name = oldName)
}

fun pollPercent(count: Int, total: Int): Int {
    if (total <= 0) return 0
    return Math.round((count.toDouble() / total) * 100).toInt()
}

/* ------------------------------------------------------------------ state */

private val pollZone: ZoneId get() = ZoneId.systemDefault()

/** RN's `new Date(raw).getTime()`, tolerant of an offset or a missing one. */
private fun pollInstant(raw: String?): Instant? {
    if (raw.isNullOrEmpty()) return null
    return try {
        Instant.parse(raw)
    } catch (_: Exception) {
        try {
            OffsetDateTime.parse(raw).toInstant()
        } catch (_: Exception) {
            try {
                LocalDateTime.parse(raw).atZone(pollZone).toInstant()
            } catch (_: Exception) {
                null
            }
        }
    }
}

fun pollExpired(poll: Poll, now: Long = System.currentTimeMillis()): Boolean {
    val expires = pollInstant(poll.expiresAt) ?: return false
    return expires.toEpochMilli() <= now
}

fun pollIsOpen(poll: Poll, now: Long = System.currentTimeMillis()): Boolean =
    !poll.closed && !pollExpired(poll, now)

/** The options this account voted for, from its own ballot entries. */
fun selectedPollOptions(poll: Poll, voterId: String): List<String> =
    poll.votes.filter { it.voterId == voterId }.map { it.optionId }

fun hasVotedInPoll(poll: Poll, voterId: String): Boolean =
    poll.votes.any { it.voterId == voterId }

/**
 * Where the bridge may cast a ballot on a native poll. Only WhatsApp: the
 * linked device is the account owner's own client. The server uses the same
 * rule, so the UI never offers a tap guaranteed to fail.
 */
fun supportsNativePollVoting(source: String?): Boolean = source == "whatsapp"

/**
 * Whether this card can cast a vote. Local polls are voted in ppipac; a
 * native poll goes through the bridge, which only works where the source can
 * vote as the account. The port assumes the single WhatsApp-like source
 * (row 43), so the defaults are its capabilities.
 */
fun canVoteInPoll(
    poll: Poll,
    nativePolls: Boolean = true,
    localPolls: Boolean = true,
    source: String? = "whatsapp",
    now: Long = System.currentTimeMillis(),
): Boolean {
    if (!pollIsOpen(poll, now)) return false
    if (poll.native) return nativePolls && supportsNativePollVoting(source)
    return localPolls
}

/**
 * What the ballot looks like this render:
 * - [PollVoteAffordance.Vote]: this card is the ballot and a tap does something.
 * - [PollVoteAffordance.Settled]: this account already voted; the marker is
 *   still a control, because a tap moves or takes back the ballot.
 * - [PollVoteAffordance.ReadOnly]: closed, expired, or the source cannot cast
 *   a vote here; results only.
 */
enum class PollVoteAffordance { Vote, Settled, ReadOnly }

fun pollVoteAffordance(
    poll: Poll,
    voterId: String,
    canVote: Boolean = canVoteInPoll(poll),
): PollVoteAffordance = when {
    !canVote -> PollVoteAffordance.ReadOnly
    hasVotedInPoll(poll, voterId) -> PollVoteAffordance.Settled
    else -> PollVoteAffordance.Vote
}

/**
 * Whether one of my polls may be closed from the card. Only a local poll can
 * be closed from the app: a native poll belongs to the network (beta e4eb145).
 * The local-polls capability is assumed on until the source matrix (row 43).
 */
fun canClosePoll(
    poll: Poll,
    isMine: Boolean,
    localPolls: Boolean = true,
    now: Long = System.currentTimeMillis(),
): Boolean {
    if (!isMine || !pollIsOpen(poll, now)) return false
    if (poll.native) return false
    return localPolls
}

/* ---------------------------------------------------------------- ballot */

/**
 * The selection a tap produces. WhatsApp polls are not vote-once: another
 * option replaces the ballot and the current one clears it; a multi-choice
 * poll toggles the tapped option.
 */
fun nextPollBallot(poll: Poll, current: List<String>, tapped: String): List<String> {
    if (poll.options.none { it.id == tapped }) return current.toList()
    if (poll.multiple) {
        return if (current.contains(tapped)) current.filter { it != tapped } else current + tapped
    }
    return if (current.contains(tapped)) emptyList() else listOf(tapped)
}

/** Order-insensitive comparison of two ballots. */
fun sameBallot(a: List<String>, b: List<String>): Boolean {
    if (a.size != b.size) return false
    val seen = a.toSet()
    return b.all { seen.contains(it) }
}

/**
 * The ballot a tap should send, or null when nothing may be sent. `pending`
 * is the card's in-flight flag: a second tap during a save must never fire a
 * competing ballot, because both would apply in arrival order.
 */
fun ballotToSend(
    poll: Poll,
    current: List<String>,
    tapped: String,
    pending: Boolean,
): List<String>? {
    if (pending) return null
    val next = nextPollBallot(poll, current, tapped)
    return if (sameBallot(current, next)) null else next
}

/**
 * The optimistic poll after this account casts `optionIds`: its old ballot is
 * dropped, the wanted options are stored under one voter, and the totals are
 * recounted the way the card counts them.
 */
fun applyPollVote(
    poll: Poll,
    optionIds: List<String>,
    voterId: String,
    voterName: String?,
    now: String = Instant.now().toString(),
): Poll {
    val allowed = poll.options.map { it.id }.toSet()
    val wanted = if (poll.multiple) {
        optionIds.filter { allowed.contains(it) }.distinct()
    } else {
        optionIds.filter { allowed.contains(it) }.take(1)
    }
    val votes = poll.votes.filterNot { it.voterId == voterId }.toMutableList()
    wanted.forEach { optionId ->
        votes.add(PollVote(optionId, voterId, voterName, now))
    }
    val voted = poll.copy(votes = votes)
    return voted.copy(totals = pollTotals(voted))
}

/**
 * The people a poll shows as having picked one option.
 *
 * A native poll carries [Poll.voters] as far as the bridge could see them —
 * anonymous polls included; a local poll, or a server that predates the field,
 * keeps identities on [Poll.votes] instead. A voter the server never named is
 * still returned with their id and no name rather than dropped.
 * [Poll.anonymous] is display-only here: it never filters this list.
 */
fun votersForOption(poll: Poll, optionId: String): List<PollVoter> {
    if (poll.voters.isNotEmpty()) {
        return poll.voters.filter { it.options.contains(optionId) }
    }
    val fromVotes = LinkedHashMap<String, PollVoter>()
    poll.votes.forEach { vote ->
        if (vote.optionId != optionId) return@forEach
        val incomingName = vote.voterName?.trim()
        val entry = fromVotes[vote.voterId]
        if (entry != null) {
            if (entry.name.isNullOrEmpty() && !incomingName.isNullOrEmpty()) {
                fromVotes[vote.voterId] = entry.copy(name = incomingName)
            }
            return@forEach
        }
        fromVotes[vote.voterId] = PollVoter(
            id = vote.voterId,
            name = incomingName?.takeIf { it.isNotEmpty() },
            options = listOf(optionId),
        )
    }
    return fromVotes.values.toList()
}

/** One option's voters, the groups the votes sheet lists. */
data class PollVoterGroup(
    val option: PollOption,
    val count: Int,
    val voters: List<PollVoter>,
)

/**
 * The groups a "View votes" sheet lists: every option with at least one voter,
 * its tally count and the voters in the order the poll gave them. Anonymous
 * polls are included; a voter without a name renders under the fallback label.
 */
fun pollVoterGroups(poll: Poll): List<PollVoterGroup> {
    val tally = pollTally(poll)
    return poll.options.mapNotNull { option ->
        val voters = votersForOption(poll, option.id)
        if (voters.isEmpty()) return@mapNotNull null
        PollVoterGroup(
            option = option,
            count = tally.counts.firstOrNull { it.optionId == option.id }?.count ?: 0,
            voters = voters,
        )
    }
}

/** Whether the card offers "View votes": any poll with at least one voter. */
fun canViewPollVotes(poll: Poll): Boolean = pollVoterGroups(poll).isNotEmpty()

/* ------------------------------------------------------------------- copy */

data class PollTally(
    /** Per-option counts exactly as the poll reports them. */
    val counts: List<PollTotal>,
    /** Votes this client can see; a lower bound when [partial]. */
    val total: Int,
    /** The network's tally is only what this bridge counted. */
    val partial: Boolean,
    /**
     * False when the network's tally is unknown: a native poll whose bridge
     * saw no ballot at all. [total] is meaningless then and never rendered.
     */
    val known: Boolean,
)

/**
 * Split "we counted this" from "we have no idea". WhatsApp hands a linked
 * device no tally it did not count itself, so a zero seen with
 * `counts_partial` means "nothing reached us", not "nobody voted".
 */
fun pollTally(poll: Poll): PollTally {
    val partial = poll.native && poll.countsPartial
    val counts = mergePollTotals(poll)
    val network = pollTotals(poll).sumOf { it.count }
    return PollTally(
        counts = counts,
        total = pollVoteCount(poll),
        partial = partial,
        known = !partial || network > 0,
    )
}

/** The count for one option, or a dash when the tally is unknown. */
fun pollCountLabel(count: Int, tally: PollTally): String =
    if (tally.known) count.toString() else "–"

/** One voter's display label, falling back when the bridge never named them. */
fun pollVoterLabel(voter: PollVoter, unknownLabel: String = "Unknown voter"): String {
    val name = voter.name?.trim()
    return if (name.isNullOrEmpty()) unknownLabel else name
}

data class PollVoterSummary(
    /** Display labels, capped at [limit]; unnamed voters share one `×N` label. */
    val labels: List<String>,
    /** Voters left off the inline summary. */
    val extra: Int,
)

/**
 * The inline list under an option, from `pollVoterSummary()` in
 * `lib/poll-text.ts`: distinct named voters first, then one aggregated
 * fallback for the unnamed ones (`Unknown voter ×3`), at most [limit] labels.
 */
fun pollVoterSummary(
    voters: List<PollVoter>,
    unknownLabel: String = "Unknown voter",
    limit: Int = 4,
): PollVoterSummary {
    val room = maxOf(0, limit)
    val labels = ArrayList<String>()
    val named = HashSet<String>()
    var unnamed = 0
    var covered = 0
    for (voter in voters) {
        val name = voter.name?.trim()
        if (name.isNullOrEmpty()) {
            unnamed += 1
            continue
        }
        if (named.contains(name)) continue
        named.add(name)
        if (labels.size < room) {
            labels.add(name)
            covered += 1
        }
    }
    if (unnamed > 0 && labels.size < room) {
        labels.add(if (unnamed == 1) unknownLabel else "$unknownLabel ×$unnamed")
        covered += unnamed
    }
    return PollVoterSummary(labels, maxOf(0, voters.size - covered))
}

/** The instruction line, only honest while the ballot accepts a vote. */
fun pollPrompt(poll: Poll): String {
    val choice = if (poll.multiple) "Select one or more" else "Select one option"
    return if (poll.anonymous) "$choice · anonymous" else choice
}

private val expiryDateFormat = DateTimeFormatter.ofPattern("d MMM", Locale.UK)

fun pollExpiryLabel(poll: Poll, now: Long = System.currentTimeMillis()): String {
    if (poll.closed) return "Closed"
    val expires = pollInstant(poll.expiresAt) ?: return "No expiry"
    if (pollExpired(poll, now)) return "Expired"
    val remaining = expires.toEpochMilli() - now
    val minutes = max(1, (remaining / 60_000.0).roundToInt())
    if (minutes < 60) return "Closes in $minutes min"
    val hours = (minutes / 60.0).roundToInt()
    if (hours < 48) return "Closes in $hours h"
    val date = LocalDateTime.ofInstant(expires, pollZone).toLocalDate()
    return "Closes ${expiryDateFormat.format(date)}"
}

/** `7 votes`, the hidden tally, plus the closed/expiry state. */
fun pollFooter(poll: Poll, tally: PollTally, now: Long = System.currentTimeMillis()): String {
    val votes = if (tally.known) {
        val plural = if (tally.total == 1) "vote" else "votes"
        "${tally.total} $plural${if (tally.partial) " · partial" else ""}"
    } else {
        "No votes seen on this device"
    }
    val expiry = if (poll.closed || poll.expiresAt != null) pollExpiryLabel(poll, now) else ""
    return if (expiry.isEmpty()) votes else "$votes · $expiry"
}

/**
 * The right-hand footer note: a settled ballot says so instead of offering
 * the Vote button; an open poll that cannot be voted here says why only when
 * no Closed/Expired word already does.
 */
fun pollHint(
    poll: Poll,
    affordance: PollVoteAffordance,
    now: Long = System.currentTimeMillis(),
): String? = when {
    affordance == PollVoteAffordance.Settled -> "You voted"
    affordance == PollVoteAffordance.ReadOnly && pollIsOpen(poll, now) -> "Results only"
    else -> null
}

/* ----------------------------------------------------------------- errors */

private const val POLL_FALLBACK = "Your vote was not saved."
private const val POLL_OFFLINE = "You're offline. Try again when you're connected."
private const val POLL_BRIDGE_DOWN = "The WhatsApp connection is down. Try again in a moment."
private const val POLL_BRIDGE_DOWN_OTHER = "The connection to this source is down. Try again in a moment."
private const val POLL_CLOSED = "This poll is closed."
private const val POLL_SECRET_UNAVAILABLE =
    "WhatsApp didn't share this poll's secret, so it can't be voted from here."

/**
 * Map a rejected vote to human copy. A server string is never printed
 * verbatim: an [ApiException] is mapped by code and status, and only an error
 * the app itself raised (offline notice, validation hint) keeps its message.
 */
fun voteErrorMessage(cause: Throwable, source: String? = null): String {
    if (cause is ApiException) {
        if (cause.status == 0) {
            return if (cause.code == "timeout") "The server did not answer in time." else POLL_OFFLINE
        }
        val bridgeDown = if (!source.isNullOrEmpty() && source != "whatsapp") {
            POLL_BRIDGE_DOWN_OTHER
        } else {
            POLL_BRIDGE_DOWN
        }
        when (cause.code) {
            "unsupported_capability" -> return "Voting isn't available for this chat."
            "poll_secret_unavailable" -> return POLL_SECRET_UNAVAILABLE
            "poll_closed", "gone" -> return POLL_CLOSED
            "already_voted" -> return "You have already voted in this poll."
            "bad_request" -> return "That choice isn't valid for this poll."
            "bridge_unavailable" -> return bridgeDown
            "account_not_found" -> return "That account is no longer on this server."
        }
        return when (cause.status) {
            401 -> "Your session has ended. Sign in again."
            410 -> POLL_CLOSED
            423 -> "The vault is locked. Unlock to continue."
            502 -> bridgeDown
            else -> POLL_FALLBACK
        }
    }
    val message = cause.message?.trim().orEmpty()
    return message.ifEmpty { POLL_FALLBACK }
}

/** What the card does when a ballot is rejected: put the old ballot back and explain. */
data class PollVoteFailure(val selected: List<String>, val error: String)

fun pollVoteFailure(
    previous: List<String>,
    cause: Throwable,
    source: String? = null,
): PollVoteFailure = PollVoteFailure(previous.toList(), voteErrorMessage(cause, source))

/**
 * The poll to put back in the cache after a rejected ballot: the pre-vote poll
 * is always the rollback, and a fresh server poll wins when one did arrive.
 */
fun rollbackPollVote(original: Poll?, fresh: Poll?): Poll? = fresh ?: original
