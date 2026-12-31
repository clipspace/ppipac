package dev.orbit.showcase

import dev.orbit.showcase.data.Capabilities
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.MockFixtures
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.MessageKind
import dev.orbit.showcase.data.MessageStatus
import dev.orbit.showcase.data.Poll
import dev.orbit.showcase.data.PollOption
import dev.orbit.showcase.data.Reaction
import dev.orbit.showcase.data.ThemeMode
import dev.orbit.showcase.data.OrbitLogic
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbitLogicTest {
    private fun samplePoll(multiple: Boolean = false, closed: Boolean = false) = Poll(
        id = "p", question = "Where?",
        options = listOf(
            PollOption("a", "Harbour", 5),
            PollOption("b", "Ridge", 4),
            PollOption("c", "Cinema", 3),
        ),
        multiple = multiple, myVotes = emptySet(), closed = closed,
    )

    @Test fun singleVoteReplacesPreviousChoice() {
        val first = OrbitLogic.vote(samplePoll(), "a")
        assertEquals(setOf("a"), first.myVotes)
        assertEquals(6, first.options.first { it.id == "a" }.votes)
        val second = OrbitLogic.vote(first, "b")
        assertEquals(setOf("b"), second.myVotes)
        assertEquals(5, second.options.first { it.id == "a" }.votes)
        assertEquals(5, second.options.first { it.id == "b" }.votes)
        assertEquals(13, second.totalVotes)
    }

    @Test fun singleVoteDoubleVoteIsGuarded() {
        val first = OrbitLogic.vote(samplePoll(), "a")
        val again = OrbitLogic.vote(first, "a")
        assertEquals(first, again)
    }

    @Test fun singleVoteCannotBeDoubleCounted() {
        val voted = OrbitLogic.vote(samplePoll(), "a")
        val again = OrbitLogic.vote(voted, "a")
        assertEquals(setOf("a"), again.myVotes)
        assertEquals(6, again.options.first { it.id == "a" }.votes)
    }

    @Test fun multipleVoteTogglesIndependently() {
        val p = samplePoll(multiple = true)
        val one = OrbitLogic.vote(p, "a")
        val two = OrbitLogic.vote(one, "c")
        assertEquals(setOf("a", "c"), two.myVotes)
        assertEquals(4, two.options.first { it.id == "c" }.votes)
        val three = OrbitLogic.vote(two, "a")
        assertEquals(setOf("c"), three.myVotes)
        assertEquals(5, three.options.first { it.id == "a" }.votes)
    }

    @Test fun closedPollIgnoresVotes() {
        val closed = samplePoll(closed = true)
        assertEquals(closed, OrbitLogic.vote(closed, "a"))
    }

    @Test fun unknownOptionIsIgnored() {
        val p = samplePoll()
        assertEquals(p, OrbitLogic.vote(p, "zzz"))
    }

    @Test fun pollPercentHandlesZeroAndRounding() {
        assertEquals(0, OrbitLogic.pollPercent(0, 0))
        assertEquals(42, OrbitLogic.pollPercent(5, 12))
        assertEquals(100, OrbitLogic.pollPercent(12, 12))
    }

    @Test fun reactionToggleAddsAndRemoves() {
        val msg = Message("m", "c", "x", "u", "hi")
        val reacted = OrbitLogic.toggleReaction(msg, "❤️")
        assertEquals(listOf(Reaction("❤️", 1, me = true)), reacted.reactions)
        val removed = OrbitLogic.toggleReaction(reacted, "❤️")
        assertTrue(removed.reactions.isEmpty())
    }

    @Test fun reactionOnExistingIncomingBumpsCount() {
        val msg = Message("m", "c", "x", "u", "hi", reactions = listOf(Reaction("🔥", 2, me = false)))
        val reacted = OrbitLogic.toggleReaction(msg, "🔥")
        assertEquals(listOf(Reaction("🔥", 3, me = true)), reacted.reactions)
    }

    @Test fun optimisticStatusProgression() {
        assertEquals(MessageStatus.SENT, OrbitLogic.nextStatus(MessageStatus.SENDING))
        assertEquals(MessageStatus.DELIVERED, OrbitLogic.nextStatus(MessageStatus.SENT))
        assertEquals(MessageStatus.READ, OrbitLogic.nextStatus(MessageStatus.DELIVERED))
        assertEquals(MessageStatus.READ, OrbitLogic.nextStatus(MessageStatus.READ))
        assertEquals(MessageStatus.FAILED, OrbitLogic.nextStatus(MessageStatus.FAILED))
    }

    @Test fun failedMessageRetryAndFail() {
        val msg = Message("m", "c", "x", "me", "hi", status = MessageStatus.FAILED)
        assertEquals(MessageStatus.SENDING, OrbitLogic.retry(msg).status)
        assertEquals(MessageStatus.FAILED, OrbitLogic.fail(msg.copy(status = MessageStatus.SENDING)).status)
    }

    @Test fun unreadAndBadgeCaps() {
        assertEquals("9", OrbitLogic.badgeLabel(9))
        assertEquals("99+", OrbitLogic.badgeLabel(120))
        assertEquals("99+", OrbitLogic.badgeLabel(100))
        assertNull(OrbitLogic.dockUnread(0))
        assertEquals("9+", OrbitLogic.dockUnread(12))
        assertEquals("3", OrbitLogic.dockUnread(3))
    }

    @Test fun filtersAndSortsChats() {
        val chats = MockFixtures.chats
        assertEquals(6, chats.size)
        assertEquals(3, chats.count { it.unread > 0 })
        assertEquals(1, chats.count { it.pinned })
        assertEquals(1, chats.count { it.muted })
        assertEquals(1, chats.count { it.kind == "group" })
        assertEquals("mira", OrbitLogic.filterChats(chats, "all", "").first().id)
        assertEquals(3, OrbitLogic.filterChats(chats, "unread", "").size)
        assertEquals(listOf("klub"), OrbitLogic.filterChats(chats, "groups", "").map { it.id })
        assertEquals(listOf("mira"), OrbitLogic.filterChats(chats, "all", "harbour").map { it.id })
    }

    @Test fun archivedChatsAreHidden() {
        val chats = MockFixtures.chats
        val archived = chats.map { if (it.id == "mira") it.copy(archived = true) else it }
        assertFalse(OrbitLogic.filterChats(archived, "all", "").any { it.id == "mira" })
    }

    @Test fun searchIsSectionedAndCaseInsensitive() {
        val r = OrbitLogic.search("MIRA", MockFixtures.users, MockFixtures.chats, MockFixtures.posts, MockFixtures.reels, MockFixtures.ME)
        assertTrue(r.people.any { it.id == "u_mira" })
        assertTrue(r.chats.any { it.id == "mira" })
        assertTrue(r.reels.any { it.id == "r1" })
        val none = OrbitLogic.search("zzzzzz", MockFixtures.users, MockFixtures.chats, MockFixtures.posts, MockFixtures.reels, MockFixtures.ME)
        assertTrue(none.isEmpty)
        assertTrue(OrbitLogic.search("", MockFixtures.users, MockFixtures.chats, MockFixtures.posts, MockFixtures.reels, MockFixtures.ME).isEmpty)
    }

    @Test fun themeResolution() {
        assertTrue(OrbitLogic.resolveDark(ThemeMode.SYSTEM, systemDark = true))
        assertFalse(OrbitLogic.resolveDark(ThemeMode.SYSTEM, systemDark = false))
        assertFalse(OrbitLogic.resolveDark(ThemeMode.LIGHT, systemDark = true))
        assertTrue(OrbitLogic.resolveDark(ThemeMode.DARK, systemDark = false))
    }

    @Test fun callSummaryAndDuration() {
        val ended = MockFixtures.callLogs.first { it.state == "ended" && it.dir == "in" }
        assertTrue(OrbitLogic.callSummary(ended).startsWith("Incoming"))
        val missed = MockFixtures.callLogs.first { it.state == "missed" }
        assertEquals("Missed", OrbitLogic.callSummary(missed))
        val failed = MockFixtures.callLogs.first { it.state == "failed" }
        assertEquals("Call failed", OrbitLogic.callSummary(failed))
        assertEquals("2:14", OrbitLogic.formatCallDuration(134))
    }

    @Test fun passwordStrengthSteps() {
        assertEquals(1, OrbitLogic.passwordStrength("abc"))
        assertEquals(2, OrbitLogic.passwordStrength("abcdef"))
        assertEquals(2, OrbitLogic.passwordStrength("abcdefghi"))
        assertEquals(3, OrbitLogic.passwordStrength("longenough1"))
    }

    @Test fun fixturesMatchContractCountsAndStates() {
        assertEquals(8, MockFixtures.users.size)
        assertEquals(6, MockFixtures.chats.size)
        assertEquals(8, MockFixtures.stories.size)
        assertEquals(6, MockFixtures.posts.size)
        assertEquals(5, MockFixtures.reels.size)
        assertEquals(6, MockFixtures.callLogs.size)
        assertEquals(1, MockFixtures.callLogs.count { it.dir == "missed" })
        assertTrue(MockFixtures.stories.any { it.allSeen && !it.isOwn })
        assertTrue(MockFixtures.stories.any { it.isOwn })
        val callDisabled = MockFixtures.chats.filter { !it.capabilities.call }
        assertEquals(1, callDisabled.size)
        val pollDisabled = MockFixtures.chats.filter { !it.capabilities.poll }
        assertEquals(1, pollDisabled.size)
        assertEquals("group", pollDisabled.single().kind)
        assertTrue(MockFixtures.chats.any { it.typing })
        val miraMessages = MockFixtures.messagesFor("mira")
        val kinds = miraMessages.map { it.kind }.toSet()
        listOf(MessageKind.TEXT, MessageKind.ALBUM, MessageKind.REEL, MessageKind.VOICE, MessageKind.POLL, MessageKind.DELETED).forEach {
            assertTrue("missing $it", it in kinds)
        }
        assertTrue(miraMessages.any { it.replyTo != null })
        assertTrue(miraMessages.any { it.reactions.isNotEmpty() })
        val poll = miraMessages.first { it.poll != null }.poll!!
        assertEquals(4, poll.options.size)
        assertEquals(12, poll.totalVotes)
        assertTrue(MockFixtures.messagesFor("tomas").any { it.status == MessageStatus.SENDING })
        // Media capability gating
        assertEquals(Capabilities(), MockFixtures.chats.first { it.id == "mira" }.capabilities)
        assertFalse(MockFixtures.chats.first { it.id == "david" }.capabilities.call)
        assertFalse(MockFixtures.chats.first { it.id == "klub" }.capabilities.poll)
        // Every message photo key resolves to a bundled drawable? checked at runtime; here verify non-blank keys
        assertTrue(miraMessages.flatMap { it.photos }.isNotEmpty())
    }

    @Test fun mockApiLatencyZeroReplaysFixtures() = runBlocking {
        val api = dev.orbit.showcase.data.MockOrbitApi(latencyMs = 0L..0L)
        assertEquals(6, api.chats().size)
        assertEquals(3, api.chats(filter = "unread").size)
        assertNotNull(api.login("adam@orbit.app", "orbit123"))
        val sent = api.sendMessage("mira", "client-1", "Hello", null)
        assertEquals(MessageStatus.SENT, sent.status)
        // idempotent on clientId
        val again = api.sendMessage("mira", "client-1", "Hello", null)
        assertEquals(sent.id, again.id)
        val pollBefore = api.messages("mira").first { it.poll != null }.poll!!
        val pollAfter = api.vote(pollBefore.id, pollBefore.options.first().id)!!
        assertEquals(setOf(pollBefore.options.first().id), pollAfter.myVotes)
        var failed = false
        try {
            api.login("", "123")
        } catch (e: dev.orbit.showcase.data.OrbitApiException) {
            failed = true
            assertEquals("invalid_credentials", e.apiError.code)
        }
        assertTrue(failed)
    }
    @Test fun archivedFilterShowsOnlyArchivedChats() {
        val chats = MockFixtures.chats.map { if (it.id == "tomas") it.copy(archived = true) else it }
        assertEquals(listOf("tomas"), OrbitLogic.filterChats(chats, "archived", "").map { it.id })
        assertFalse(OrbitLogic.filterChats(chats, "all", "").any { it.id == "tomas" })
    }

    @Test fun linkDetectionFindsFirstUrl() {
        assertEquals("https://orbit.example/guide", OrbitLogic.detectLink("Read https://orbit.example/guide, then reply."))
        assertEquals("http://localhost:8787/health", OrbitLogic.detectLink("server http://localhost:8787/health"))
        assertNull(OrbitLogic.detectLink("no links here"))
    }

    @Test fun richTextParsesBoldItalicCodeAndBlocks() {
        val spans = OrbitLogic.parseRichText("Try *bold*, _italic_ and `code`.")
        assertTrue(spans.any { it.text == "bold" && it.bold })
        assertTrue(spans.any { it.text == "italic" && it.italic })
        assertTrue(spans.any { it.text == "code" && it.code })
        assertEquals("Try bold, italic and code.", spans.joinToString("") { it.text })
        val block = OrbitLogic.parseRichText("Before ```val x = 1``` after")
        assertTrue(block.any { it.codeBlock && it.text.contains("val x = 1") })
        val plain = OrbitLogic.parseRichText("No markup 2 * 3")
        assertEquals(1, plain.size)
        assertFalse(plain.first().bold)
    }

    @Test fun scheduleOptionsAreLiteral() {
        assertEquals("In 1 hour", OrbitLogic.formatScheduleOption(0))
        assertEquals("Tomorrow, 9:00", OrbitLogic.formatScheduleOption(1))
        assertEquals("Monday, 8:00", OrbitLogic.formatScheduleOption(2))
        assertEquals("In 1 week", OrbitLogic.formatScheduleOption(9))
    }

    @Test fun mediaBubblesDisableSwipeReply() {
        val album = Message("a", "a", "c", "u", "", kind = MessageKind.ALBUM)
        val text = Message("t", "t", "c", "u", "hi", kind = MessageKind.TEXT)
        val poll = Message("p", "p", "c", "u", "", kind = MessageKind.POLL)
        val location = Message("l", "l", "c", "u", "", kind = MessageKind.LOCATION)
        assertFalse(album.canSwipeReply)
        assertTrue(text.canSwipeReply)
        assertTrue(poll.canSwipeReply)
        assertTrue(location.canSwipeReply)
    }
}
