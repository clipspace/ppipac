package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PollOption
import dev.ppipac.spike.data.PollTotal
import dev.ppipac.spike.data.PollVote
import dev.ppipac.spike.data.PollVoteAffordance
import dev.ppipac.spike.data.PollVoter
import dev.ppipac.spike.data.applyPollVote
import dev.ppipac.spike.data.ballotToSend
import dev.ppipac.spike.data.canClosePoll
import dev.ppipac.spike.data.canViewPollVotes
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
import dev.ppipac.spike.data.pollVoterGroups
import dev.ppipac.spike.data.pollVoterLabel
import dev.ppipac.spike.data.pollVoteFailure
import dev.ppipac.spike.data.pollVoterSummary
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
        voters: List<PollVoter> = emptyList(),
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
        voters = voters,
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
        assertEquals("No votes seen on this device", pollFooter(poll, tally))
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
    fun anonymousFlagNeverHidesVoters() {
        val votes = listOf(vote("o1", "a", "Anna"), vote("o1", "b"))
        assertEquals(listOf("Anna", null), votersForOption(poll(votes = votes), "o1").map { it.name })
        assertEquals(
            listOf("Anna", null),
            votersForOption(poll(votes = votes, anonymous = true), "o1").map { it.name },
        )
        val voters = listOf(PollVoter("a", "Anna", listOf("o1")), PollVoter("b", null, listOf("o2")))
        val hidden = poll(native = true, anonymous = true, voters = voters)
        assertEquals(listOf("a"), votersForOption(hidden, "o1").map { it.id })
        assertEquals(listOf("b"), votersForOption(hidden, "o2").map { it.id })
        assertTrue(votersForOption(poll(anonymous = true), "o1").isEmpty())
    }

    @Test
    fun anonymousUpdateKeepsAndUnionsVoters() {
        val current = poll(
            native = true,
            voters = listOf(PollVoter("a", "Anna", listOf("o1"))),
            totals = listOf(PollTotal("o1", 1), PollTotal("o2", 0)),
        )
        val anonymous = poll(
            native = true,
            anonymous = true,
            voters = listOf(PollVoter("b", "Boris", listOf("o2"))),
            totals = listOf(PollTotal("o1", 1), PollTotal("o2", 1)),
        )
        val merged = mergePollUpdate(current, anonymous)
        assertTrue(merged.anonymous)
        assertEquals(listOf("b"), merged.voters.map { it.id })
        val partial = poll(
            native = true,
            anonymous = true,
            countsPartial = true,
            voters = listOf(PollVoter("c", "Cyril", listOf("o2"))),
            totals = listOf(PollTotal("o1", 0)),
        )
        assertEquals(
            listOf("a", "c"),
            mergePollUpdate(current, partial).voters.map { it.id },
        )
        val snapshots = poll(
            native = true,
            anonymous = true,
            totals = listOf(PollTotal("o1", 1), PollTotal("o2", 0)),
        )
        assertEquals(listOf("a"), mergePollUpdate(current, snapshots).voters.map { it.id })
    }

    @Test
    fun voterIdentitiesComeFromVotersFirstThenFromVotesIncludingNameless() {
        val voters = listOf(
            PollVoter("a", "Anna", listOf("o1", "o2")),
            PollVoter("b", null, listOf("o2")),
        )
        val withVoters = poll(
            voters = voters,
            votes = listOf(vote("o1", "a", "Anna"), vote("o2", "c", "Cyril")),
        )
        assertEquals(listOf("a"), votersForOption(withVoters, "o1").map { it.id })
        assertEquals(listOf("a", "b"), votersForOption(withVoters, "o2").map { it.id })

        // A server that predates the field keeps identities on the votes,
        // including nameless and whitespace-named voters.
        val fromVotes = poll(
            anonymous = true,
            votes = listOf(
                vote("o1", "a", "Ada"),
                vote("o1", "b"),
                vote("o1", "c", "  "),
                vote("o1", "a", null),
            ),
        )
        val picked = votersForOption(fromVotes, "o1")
        assertEquals(listOf("a", "b", "c"), picked.map { it.id })
        assertEquals(listOf("Ada", null, null), picked.map { it.name })
        assertEquals(listOf("o1"), picked.first().options)
    }

    @Test
    fun aPartialUpdateUnionsVotersByIdentityAndKeepsKnownNames() {
        val current = poll(
            native = true,
            voters = listOf(PollVoter("a", "Anna", listOf("o1"))),
            totals = listOf(PollTotal("o1", 2), PollTotal("o2", 1)),
        )
        val partial = poll(
            native = true,
            countsPartial = true,
            voters = listOf(PollVoter("a", null, listOf("o1", "o2")), PollVoter("b", "Boris", listOf("o2"))),
            totals = listOf(PollTotal("o1", 1)),
        )
        val merged = mergePollUpdate(current, partial)
        assertEquals(listOf("a", "b"), merged.voters.map { it.id })
        assertEquals(listOf("Anna", "Boris"), merged.voters.map { it.name })
        assertEquals(listOf("o1", "o2"), merged.voters.first().options)
    }

    @Test
    fun aCompleteSnapshotReplacesVotersUnlessItIsAnOlderTotalsOnlyBridge() {
        val current = poll(
            native = true,
            voters = listOf(PollVoter("a", "Anna", listOf("o1"))),
            totals = listOf(PollTotal("o1", 2), PollTotal("o2", 1)),
        )
        val complete = poll(
            native = true,
            voters = listOf(PollVoter("b", "Boris", listOf("o2"))),
            totals = listOf(PollTotal("o1", 0), PollTotal("o2", 3)),
        )
        assertEquals(listOf("b"), mergePollUpdate(current, complete).voters.map { it.id })

        val totalsOnly = poll(
            native = true,
            totals = listOf(PollTotal("o1", 4), PollTotal("o2", 0)),
        )
        assertEquals(listOf("a"), mergePollUpdate(current, totalsOnly).voters.map { it.id })
    }

    @Test
    fun voterGroupsIncludeAnonymousAndNamelessVoters() {
        val voters = listOf(
            PollVoter("a", "Anna", listOf("o1")),
            PollVoter("b", " ", listOf("o2")),
            PollVoter("c", "Cyril", listOf("o2")),
        )
        val visible = poll(
            native = true,
            voters = voters,
            totals = listOf(PollTotal("o1", 3), PollTotal("o2", 2)),
        )
        val groups = pollVoterGroups(visible)
        assertEquals(listOf("o1", "o2"), groups.map { it.option.id })
        assertEquals(listOf(3, 2), groups.map { it.count })
        assertEquals(listOf("a"), groups[0].voters.map { it.id })
        assertEquals(listOf("b", "c"), groups[1].voters.map { it.id })
        assertTrue(canViewPollVotes(visible))

        val anonymous = visible.copy(anonymous = true)
        assertTrue(canViewPollVotes(anonymous))
        assertEquals(listOf("o1", "o2"), pollVoterGroups(anonymous).map { it.option.id })
    }

    @Test
    fun voterLabelsAndInlineSummary() {
        assertEquals("Ada", pollVoterLabel(PollVoter("u1", " Ada ", listOf("a"))))
        assertEquals("Unknown voter", pollVoterLabel(PollVoter("u1", "  ", listOf("a"))))
        assertEquals("Unknown voter", pollVoterLabel(PollVoter("u1", null, listOf("a"))))

        val voters = listOf(
            PollVoter("u1", "Ada", listOf("a")),
            PollVoter("u2", null, listOf("a")),
            PollVoter("u3", "Cy", listOf("a")),
            PollVoter("u4", "Dee", listOf("a")),
            PollVoter("u5", "Eve", listOf("a")),
        )
        val summary = pollVoterSummary(voters)
        assertEquals(listOf("Ada", "Cy", "Dee", "Eve"), summary.labels)
        assertEquals(1, summary.extra)
        val two = pollVoterSummary(voters.take(2))
        assertEquals(listOf("Ada", "Unknown voter"), two.labels)
        assertEquals(0, two.extra)

        val unnamed = pollVoterSummary(
            listOf(
                PollVoter("u1", null, listOf("a")),
                PollVoter("u2", null, listOf("a")),
                PollVoter("u3", null, listOf("a")),
            ),
        )
        assertEquals(listOf("Unknown voter ×3"), unnamed.labels)
        assertEquals(0, unnamed.extra)
        val mixed = pollVoterSummary(
            listOf(
                PollVoter("u1", "Ada", listOf("a")),
                PollVoter("u2", null, listOf("a")),
                PollVoter("u3", null, listOf("a")),
            ),
        )
        assertEquals(listOf("Ada", "Unknown voter ×2"), mixed.labels)
        assertEquals(0, mixed.extra)
        // Duplicate names are collapsed and counted in extra; a zero cap
        // leaves every voter in extra.
        val duplicate = pollVoterSummary(
            listOf(PollVoter("u1", "Ada", listOf("a")), PollVoter("u2", "Ada", listOf("a"))),
        )
        assertEquals(listOf("Ada"), duplicate.labels)
        assertEquals(1, duplicate.extra)
        val none = pollVoterSummary(voters, limit = 0)
        assertEquals(emptyList<String>(), none.labels)
        assertEquals(5, none.extra)
    }

    @Test
    fun onlyMyLocalPollCanBeClosed() {
        assertTrue(canClosePoll(poll(), isMine = true))
        assertFalse(canClosePoll(poll(), isMine = false))
        assertFalse(canClosePoll(poll(native = true), isMine = true))
        assertFalse(canClosePoll(poll(closed = true), isMine = true))
        assertFalse(canClosePoll(poll(), isMine = true, localPolls = false))
    }

    @Test
    fun anUnknownTallyReadsAsNoVotesSeen() {
        val unknown = poll(native = true, countsPartial = true)
        assertEquals("No votes seen on this device", pollFooter(unknown, pollTally(unknown)))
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
        assertEquals(
            "WhatsApp didn't share this poll's secret, so it can't be voted from here.",
            voteErrorMessage(ApiException(409, "poll_secret_unavailable", "raw")),
        )
        assertEquals(
            "The connection to this source is down. Try again in a moment.",
            voteErrorMessage(ApiException(502, "x", "raw"), source = "telegram"),
        )
        assertEquals(
            "The connection to this source is down. Try again in a moment.",
            voteErrorMessage(ApiException(409, "bridge_unavailable", "raw"), source = "discord"),
        )
        assertEquals(
            "The WhatsApp connection is down. Try again in a moment.",
            voteErrorMessage(ApiException(502, "x", "raw"), source = "whatsapp"),
        )
        assertEquals(
            "The WhatsApp connection is down. Try again in a moment.",
            voteErrorMessage(ApiException(502, "x", "raw"), source = ""),
        )
        // PollVoteFailure passes the source through and restores the ballot copy.
        val failure = pollVoteFailure(
            listOf("o1"),
            ApiException(409, "bridge_unavailable", "raw"),
            source = "instagram",
        )
        assertEquals(listOf("o1"), failure.selected)
        assertEquals("The connection to this source is down. Try again in a moment.", failure.error)
        // Errors the app raised itself keep their message: it is copy, not a server string.
        assertEquals("You're offline. Voting needs a connection.", voteErrorMessage(Exception("You're offline. Voting needs a connection.")))
        assertEquals("Your vote was not saved.", voteErrorMessage(Exception("")))
    }
}
