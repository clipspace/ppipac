package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.PollDraft
import dev.ppipac.spike.data.PollDraftCheck
import dev.ppipac.spike.data.PollExpiryChoice
import dev.ppipac.spike.data.createPollErrorMessage
import dev.ppipac.spike.data.expiryIso
import dev.ppipac.spike.data.pollComposerPresentation
import dev.ppipac.spike.data.pollExpiryChoices
import dev.ppipac.spike.data.pollSourceLabel
import dev.ppipac.spike.data.validatePollDraft
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The poll composer's pure rules from `lib/poll-composer.ts` and `lib/beta.ts`. */
class PollComposerTest {

    private fun draft(
        question: String = "Lunch?",
        options: List<String> = listOf("Pizza", "Sushi"),
        multiple: Boolean = false,
        anonymous: Boolean = false,
        expires: PollExpiryChoice = PollExpiryChoice.None,
    ) = PollDraft(question, options, multiple, anonymous, expires)

    private fun error(draft: PollDraft): String =
        (validatePollDraft(draft) as PollDraftCheck.Invalid).error

    /* --------------------------------------------------------------- expiry */

    @Test
    fun `every expiry chip but none adds its span`() {
        assertEquals(
            listOf(PollExpiryChoice.None, PollExpiryChoice.Hour1, PollExpiryChoice.Day1, PollExpiryChoice.Day3, PollExpiryChoice.Week1),
            pollExpiryChoices,
        )
        assertEquals(
            listOf("No expiry", "1 hour", "1 day", "3 days", "1 week"),
            pollExpiryChoices.map { it.label },
        )
        val now = 1_700_000_000_000L
        assertNull(expiryIso(PollExpiryChoice.None, now))
        assertEquals("2023-11-14T23:13:20Z", expiryIso(PollExpiryChoice.Hour1, now))
        assertEquals("2023-11-15T22:13:20Z", expiryIso(PollExpiryChoice.Day1, now))
        assertEquals("2023-11-17T22:13:20Z", expiryIso(PollExpiryChoice.Day3, now))
        assertEquals("2023-11-21T22:13:20Z", expiryIso(PollExpiryChoice.Week1, now))
    }

    /* ----------------------------------------------------------- validation */

    @Test
    fun `a valid draft is trimmed, blank options dropped and the rest kept in order`() {
        val check = validatePollDraft(
            draft(question = "  Lunch?  ", options = listOf("  Pizza ", "", "Sushi  ", " ")),
        )
        assertEquals(PollDraftCheck.Valid("Lunch?", listOf("Pizza", "Sushi")), check)
    }

    @Test
    fun `a poll needs a question`() {
        assertEquals("A poll needs a question.", error(draft(question = "   ")))
    }

    @Test
    fun `the question is capped at 500 characters`() {
        assertEquals(
            "Keep the question under 500 characters.",
            error(draft(question = "q".repeat(501))),
        )
        assertTrue(validatePollDraft(draft(question = "q".repeat(500))) is PollDraftCheck.Valid)
    }

    @Test
    fun `two options are the minimum`() {
        assertEquals("Add at least two options.", error(draft(options = listOf("Pizza", " "))))
    }

    @Test
    fun `ten options are the maximum`() {
        val eleven = (1..11).map { "Option $it" }
        assertEquals(
            "A poll can have at most ten options.",
            error(draft(options = eleven)),
        )
        assertTrue(validatePollDraft(draft(options = eleven.take(10))) is PollDraftCheck.Valid)
    }

    @Test
    fun `options must differ, case-insensitively`() {
        assertEquals(
            "Each option must be different.",
            error(draft(options = listOf("Pizza", "pizza"))),
        )
    }

    @Test
    fun `each option is capped at 200 characters and the duplicate rule runs first per option`() {
        assertEquals(
            "Keep each option under 200 characters.",
            error(draft(options = listOf("Pizza", "o".repeat(201)))),
        )
        assertTrue(
            validatePollDraft(draft(options = listOf("Pizza", "o".repeat(200)))) is PollDraftCheck.Valid,
        )
    }

    /* --------------------------------------------------------- presentation */

    @Test
    fun `a native whatsapp poll hides the expiry chips but keeps the audience`() {
        val view = pollComposerPresentation(nativePolls = true, source = "whatsapp")
        assertTrue(view.native)
        assertTrue(view.showAudienceOptions)
        assertFalse(view.showExpiryOptions)
        assertFalse(view.defaultAnonymous)
        assertEquals("Native poll on WhatsApp", view.subtitle)
        assertEquals(
            "The poll is created on the network. Votes happen there; a bot cannot vote on your behalf.",
            view.note,
        )
    }

    @Test
    fun `a local poll shows expiry and says where its votes live`() {
        val view = pollComposerPresentation(nativePolls = false, source = "local")
        assertFalse(view.native)
        assertTrue(view.showAudienceOptions)
        assertTrue(view.showExpiryOptions)
        assertEquals("Local ppipac poll on ppipac", view.subtitle)
        assertEquals(
            "Votes are stored in ppipac. The bridge posts a readable summary to the chat, and results stay editable here.",
            view.note,
        )
    }

    @Test
    fun `a native poll on a local room still shows expiry`() {
        assertTrue(pollComposerPresentation(nativePolls = true, source = "local").showExpiryOptions)
    }

    @Test
    fun `source labels name what the port knows`() {
        assertEquals("WhatsApp", pollSourceLabel("whatsapp"))
        assertEquals("ppipac", pollSourceLabel("local"))
        assertEquals("ppipac", pollSourceLabel(null))
        assertEquals("ppipac", pollSourceLabel(" "))
        assertEquals("telegram", pollSourceLabel("telegram"))
    }

    /* --------------------------------------------------------------- errors */

    @Test
    fun `a network failure reads as offline, a timeout as a timeout`() {
        assertEquals(
            "You're offline. Try again when you're connected.",
            createPollErrorMessage(ApiException(0, "network_error", "The server cannot be reached.")),
        )
        assertEquals(
            "The server did not answer in time.",
            createPollErrorMessage(ApiException(0, "timeout", "timed out")),
        )
    }

    @Test
    fun `status and code map to their own copy`() {
        assertEquals(
            "Polls aren't available for this chat.",
            createPollErrorMessage(ApiException(400, "unsupported_capability", "nope")),
        )
        assertEquals(
            "The WhatsApp connection is down. Try again in a moment.",
            createPollErrorMessage(ApiException(502, "bad_gateway", "bad gateway")),
        )
        assertEquals(
            "Your session has ended. Sign in again.",
            createPollErrorMessage(ApiException(401, "unauthorized", "unauthorized")),
        )
        assertEquals(
            "The vault is locked. Unlock to continue.",
            createPollErrorMessage(ApiException(423, "locked", "locked")),
        )
        assertEquals(
            "The server said no.",
            createPollErrorMessage(ApiException(400, "bad_request", "The server said no.")),
        )
    }

    @Test
    fun `an exception without a message falls back to the create copy`() {
        assertEquals("The poll was not created.", createPollErrorMessage(RuntimeException()))
        assertEquals("boom", createPollErrorMessage(RuntimeException("boom")))
    }
}
