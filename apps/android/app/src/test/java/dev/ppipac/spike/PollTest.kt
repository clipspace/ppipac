package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PollOption
import dev.ppipac.spike.data.PollTotal
import dev.ppipac.spike.data.PollVote
import dev.ppipac.spike.data.PollVoteAffordance
import dev.ppipac.spike.data.applyPollVote
import dev.ppipac.spike.data.ballotToSend
import dev.ppipac.spike.data.mergePollTotals
import dev.ppipac.spike.data.mergePollUpdate
import dev.ppipac.spike.data.nextPollBallot
import dev.ppipac.spike.data.pollCountLabel
import dev.ppipac.spike.data.pollExpired
import dev.ppipac.spike.data.pollFooter
import dev.ppipac.spike.data.pollHint
import dev.ppipac.spike.data.pollIsOpen
import dev.ppipac.spike.data.pollPercent
import dev.ppipac.spike.data.pollPrompt
import dev.ppipac.spike.data.pollTally
import dev.ppipac.spike.data.pollTotals
import dev.ppipac.spike.data.pollVoteAffordance
import dev.ppipac.spike.data.pollVoteCount
import dev.ppipac.spike.data.sameBallot
import dev.ppipac.spike.data.selectedPollOptions
import dev.ppipac.spike.data.voteErrorMessage
import dev.ppipac.spike.data.votersForOption
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The poll card's pure rules from `lib/poll-text.ts`, `poll-select.ts`, `poll-error.ts`. */
class PollTest {

    private fun poll(
        options: List<PollOption> = listOf(PollOption("o1", "Pizza"), PollOption("o2", "Sushi")),
        votes: List<PollVote> = emptyList(),
        totals: List<PollTotal> = emptyList(),
        native: Boolean = false,
        countsPartial: Boolean = false,
        multiple: Boolean = false,
        anonymous: Boolean = false,
        closed: Boolean = false,
        expiresAt: String? = null,
    ) = Poll(
        id = "p1",
        question = "Lunch?",
        options = options,
        multiple = multiple,
        anonymous = anonymous,
        expiresAt = expiresAt,
        closed = closed,
        native = native,
        countsPartial = countsPartial,
        votes = votes,
        totals = totals,
    )

    private fun vote(option: String, voter: String, name: String? = null) =
        PollVote(option, voter, name, "2026-12-16T10:00:00Z")

    @Test
    fun localVotesWinWhenTotalsDisagree() {
        val poll = poll(
            votes = listOf(vote("o1", "a"), vote("o1", "b")),
            totals = listOf(PollTotal("o1", 0), PollTotal("o2", 5)),
        )
        assertEquals(listOf(PollTotal("o1", 2), PollTotal("o2", 0)), pollTotals(poll))
    }

    @Test
    fun nativeTrustsTheNetworkTotals() {
        val poll = poll(
            native = true,
            votes = listOf(vote("o1", "a")),
            totals = listOf(PollTotal("o1", 3), PollTotal("o2", 1)),
        )
        assertEquals(listOf(PollTotal("o1", 3), PollTotal("o2", 1)), pollTotals(poll))
        assertEquals(listOf(PollTotal("o1", 3), PollTotal("o2", 1)), mergePollTotals(poll))
    }

    @Test
    fun mergeOnlyFillsAnOptionTheNetworkLeftAtZero() {
        val poll = poll(
            native = true,
            multiple = true,
            votes = listOf(vote("o1", "a"), vote("o1", "a")),
            totals = listOf(PollTotal("o1", 0), PollTotal("o2", 2)),
        )
        assertEquals(listOf(PollTotal("o1", 2), PollTotal("o2", 2)), mergePollTotals(poll))
    }

    @Test
    fun aPartialTallyWithZeroNetworkCountsIsUnknownEvenWithOwnBallot() {
        val poll = poll(
            native = true,
            countsPartial = true,
            votes = listOf(vote("o1", "a")),
        )
        val tally = pollTally(poll)
        assertFalse(tally.known)
        assertTrue(tally.partial)
        // The local ballot still merges, but the number is never rendered.
        assertEquals(1, tally.total)
        assertEquals("–", pollCountLabel(1, tally))
        assertEquals("Votes hidden", pollFooter(poll, tally))
    }

    @Test
    fun aPartialTallyThatCountedSomethingIsKnown() {
        val poll = poll(
            native = true,
            countsPartial = true,
            votes = listOf(vote("o1", "a")),
            totals = listOf(PollTotal("o1", 2)),
        )
        val tally = pollTally(poll)
        assertTrue(tally.known)
        assertEquals(2, tally.total)
        assertEquals("2 votes · partial", pollFooter(poll, tally))
        assertEquals("2", pollCountLabel(2, tally))
    }

    @Test
    fun singleChoiceCountsPeopleNotBallots() {
        val poll = poll(
            votes = listOf(vote("o1", "a"), vote("o2", "a"), vote("o1", "b")),
        )
        assertEquals(2, pollVoteCount(poll))
    }

    @Test
    fun multipleChoiceCountsEveryBallot() {
        val poll = poll(
            multiple = true,
            votes = listOf(vote("o1", "a"), vote("o2", "a")),
        )
        assertEquals(2, pollVoteCount(poll))
    }

    @Test
    fun percentRoundsLikeJsAndEmptyIsZero() {
        assertEquals(33, pollPercent(1, 3))
        assertEquals(67, pollPercent(2, 3))
        assertEquals(0, pollPercent(4, 0))
    }

    @Test
    fun expiryComesFromTheStampAndClosedWins() {
        val past = "2020-01-01T00:00:00Z"
        val future = "2999-01-01T00:00:00Z"
        assertTrue(pollExpired(poll(expiresAt = past)))
        assertFalse(pollIsOpen(poll(expiresAt = past)))
        assertTrue(pollIsOpen(poll(expiresAt = future)))
        assertFalse(pollIsOpen(poll(expiresAt = future, closed = true)))
        // An unparseable stamp is no expiry, not an expired poll.
        assertFalse(pollExpired(poll(expiresAt = "tomorrow")))
        assertEquals("0 votes · Closed", pollFooter(poll(closed = true), pollTally(poll(closed = true))))
    }

    @Test
    fun ballotForThisAccountIsReadFromItsOwnVotes() {
        val poll = poll(votes = listOf(vote("o1", "a"), vote("o2", "b")))
        assertEquals(listOf("o1"), selectedPollOptions(poll, "a"))
        assertEquals(emptyList<String>(), selectedPollOptions(poll, "c"))
        assertEquals(PollVoteAffordance.Settled, pollVoteAffordance(poll, "a"))
        assertEquals(PollVoteAffordance.Vote, pollVoteAffordance(poll, "c"))
    }

    @Test
    fun singleTapMovesOrClearsTheBallot() {
        val poll = poll()
        assertEquals(listOf("o2"), nextPollBallot(poll, listOf("o1"), "o2"))
        assertEquals(emptyList<String>(), nextPollBallot(poll, listOf("o2"), "o2"))
        // An option that is not on the poll changes nothing.
        assertEquals(listOf("o1"), nextPollBallot(poll, listOf("o1"), "nope"))
    }

    @Test
    fun multipleTapToggles() {
        val poll = poll(multiple = true)
        assertEquals(listOf("o1", "o2"), nextPollBallot(poll, listOf("o1"), "o2"))
        assertEquals(listOf("o1"), nextPollBallot(poll, listOf("o1", "o2"), "o2"))
    }

    @Test
    fun sameBallotIgnoresOrder() {
        assertTrue(sameBallot(listOf("o1", "o2"), listOf("o2", "o1")))
        assertFalse(sameBallot(listOf("o1"), listOf("o1", "o2")))
        assertFalse(sameBallot(listOf("o1"), listOf("o2")))
    }

    @Test
    fun sendRefusesWhilePendingOrWhenNothingChanged() {
        val poll = poll()
        assertNull(ballotToSend(poll, listOf("o1"), "o2", pending = true))
        // Tapping the chosen option takes the vote back: an empty ballot is sent.
        assertEquals(emptyList<String>(), ballotToSend(poll, listOf("o1"), "o1", pending = false))
        // An option that is not on the poll changes nothing, so nothing is sent.
        assertNull(ballotToSend(poll, listOf("o1"), "nope", pending = false))
        assertEquals(listOf("o2"), ballotToSend(poll, listOf("o1"), "o2", pending = false))
    }

    @Test
    fun aVoteReplacesThisAccountsBallotAndRecounts() {
        val poll = poll(votes = listOf(vote("o1", "a"), vote("o2", "b")))
        val voted = applyPollVote(poll, listOf("o2"), "a", "Anna")
        assertEquals(listOf("o2"), selectedPollOptions(voted, "a"))
        // The other person's ballot is untouched.
        assertEquals(listOf("o2"), selectedPollOptions(voted, "b"))
        assertEquals(listOf(PollTotal("o1", 0), PollTotal("o2", 2)), voted.totals)
    }

    @Test
    fun aVoteDropsUnknownOptionsAndKeepsOneForSingleChoice() {
        val poll = poll()
        val voted = applyPollVote(poll, listOf("o2", "nope", "o1"), "a", null)
        assertEquals(listOf("o2"), selectedPollOptions(voted, "a"))
    }

    @Test
    fun multipleVoteKeepsEveryDistinctOption() {
        val poll = poll(multiple = true)
        val voted = applyPollVote(poll, listOf("o1", "o2", "o1"), "a", null)
        assertEquals(listOf("o1", "o2"), selectedPollOptions(voted, "a"))
    }

    @Test
    fun aPollUpdateKeepsTheLocalBallotOnlyForNativePolls() {
        val current = poll(native = true, votes = listOf(vote("o1", "a")))
        val incoming = poll(native = true, totals = listOf(PollTotal("o1", 4)))
        assertEquals(listOf("o1"), mergePollUpdate(current, incoming).votes.map { it.optionId })
        val localCurrent = poll(votes = listOf(vote("o1", "a")))
        val localIncoming = poll(totals = listOf(PollTotal("o1", 4)))
        assertTrue(mergePollUpdate(localCurrent, localIncoming).votes.isEmpty())
    }

    @Test
    fun aPartialNonzeroUpdateNeverRegressesCountsOrDropsTheBallot() {
        val current = poll(
            native = true,
            votes = listOf(vote("o1", "me")),
            totals = listOf(PollTotal("o1", 5), PollTotal("o2", 4)),
        )
        val partial = poll(
            native = true,
            countsPartial = true,
            totals = listOf(PollTotal("o1", 2), PollTotal("o2", 1)),
        )
        val merged = mergePollUpdate(current, partial)
        assertEquals(listOf(5, 4), merged.totals.map { it.count })
        assertTrue(merged.countsPartial)
        assertEquals(listOf("o1"), merged.votes.map { it.optionId })
    }

    @Test
    fun aPartialUpdateUnionsOptionsAndKeepsMissingCounts() {
        val current = poll(
            native = true,
            totals = listOf(PollTotal("o1", 5), PollTotal("o2", 4)),
        )
        val partial = poll(
            native = true,
            options = listOf(PollOption("o1", "Pizza"), PollOption("o3", "Tacos")),
            countsPartial = true,
            totals = listOf(PollTotal("o1", 2), PollTotal("o3", 3)),
        )
        val merged = mergePollUpdate(current, partial)
        assertEquals(listOf("o1", "o2", "o3"), merged.options.map { it.id })
        assertEquals(listOf(5, 4, 3), merged.totals.map { it.count })
        assertTrue(merged.countsPartial)
    }

    @Test
    fun aCompleteSnapshotWithoutEveryTallyRowIsTreatedAsPartial() {
        val current = poll(
            native = true,
            totals = listOf(PollTotal("o1", 5), PollTotal("o2", 4)),
        )
        val sparse = poll(
            native = true,
            totals = listOf(PollTotal("o1", 2)),
        )
        val merged = mergePollUpdate(current, sparse)
        assertEquals(listOf(5, 4), merged.totals.map { it.count })
        assertTrue(merged.countsPartial)
    }

    @Test
    fun aCompleteSnapshotMayLowerCountsAndBecomesAuthoritative() {
        val current = poll(
            native = true,
            votes = listOf(vote("o1", "me")),
            totals = listOf(PollTotal("o1", 5), PollTotal("o2", 4)),
        )
        val complete = poll(
            native = true,
            totals = listOf(PollTotal("o1", 1), PollTotal("o2", 0)),
        )
        val merged = mergePollUpdate(current, complete)
        assertEquals(listOf(1, 0), merged.totals.map { it.count })
        assertFalse(merged.countsPartial)
        assertEquals(listOf("o1"), merged.votes.map { it.optionId })
    }

    @Test
    fun anonymitySticksAcrossMerges() {
        val hidden = poll(
            native = true,
            anonymous = true,
            totals = listOf(PollTotal("o1", 1), PollTotal("o2", 0)),
        )
        val visible = poll(
            native = true,
            anonymous = false,
            totals = listOf(PollTotal("o1", 1), PollTotal("o2", 0)),
        )
        assertTrue(mergePollUpdate(hidden, visible).anonymous)
        assertTrue(mergePollUpdate(visible, hidden).anonymous)
    }

    @Test
    fun namedVotersAreHiddenOnAnAnonymousPoll() {
        val votes = listOf(vote("o1", "a", "Anna"), vote("o1", "b"))
        assertEquals(listOf("Anna"), votersForOption(poll(votes = votes), "o1").map { it.voterName })
        assertTrue(votersForOption(poll(votes = votes, anonymous = true), "o1").isEmpty())
    }

    @Test
    fun promptAndHintCopy() {
        assertEquals("Select one option", pollPrompt(poll()))
        assertEquals("Select one or more · anonymous", pollPrompt(poll(multiple = true, anonymous = true)))
        assertEquals("You voted", pollHint(poll(), PollVoteAffordance.Settled))
        assertEquals("Results only", pollHint(poll(), PollVoteAffordance.ReadOnly))
        assertNull(pollHint(poll(closed = true), PollVoteAffordance.ReadOnly))
    }

    @Test
    fun readOnlyWhenClosedOrCannotVote() {
        val open = poll()
        assertEquals(PollVoteAffordance.ReadOnly, pollVoteAffordance(open, "a", canVote = false))
        assertEquals(PollVoteAffordance.ReadOnly, pollVoteAffordance(poll(closed = true), "a"))
    }

    @Test
    fun voteErrorsMapTheCodeThenTheStatusNeverTheServerString() {
        assertEquals(
            "You have already voted in this poll.",
            voteErrorMessage(ApiException(409, "already_voted", "raw bridge text")),
        )
        assertEquals("This poll is closed.", voteErrorMessage(ApiException(410, "gone", "raw")))
        assertEquals("This poll is closed.", voteErrorMessage(ApiException(410, "other", "raw")))
        assertEquals(
            "The server did not answer in time.",
            voteErrorMessage(ApiException(0, "timeout", "raw")),
        )
        assertEquals(
            "You're offline. Try again when you're connected.",
            voteErrorMessage(ApiException(0, "network_error", "raw")),
        )
        assertEquals(
            "The WhatsApp connection is down. Try again in a moment.",
            voteErrorMessage(ApiException(502, "x", "raw")),
        )
        assertEquals(
            "The vault is locked. Unlock to continue.",
            voteErrorMessage(ApiException(423, "locked", "raw")),
        )
        assertEquals(
            "Your vote was not saved.",
            voteErrorMessage(ApiException(500, "weird", "raw server string")),
        )
        // Errors the app raised itself keep their message: it is copy, not a server string.
        assertEquals("You're offline. Voting needs a connection.", voteErrorMessage(Exception("You're offline. Voting needs a connection.")))
        assertEquals("Your vote was not saved.", voteErrorMessage(Exception("")))
    }
}
