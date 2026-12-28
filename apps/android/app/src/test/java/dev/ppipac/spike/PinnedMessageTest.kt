package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.CachedWorkspace
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.PIN_DURATION_7D
import dev.ppipac.spike.data.PIN_DURATION_24H
import dev.ppipac.spike.data.PIN_DURATION_30D
import dev.ppipac.spike.data.PIN_DURATION_OPTIONS
import dev.ppipac.spike.data.PinAuthorContext
import dev.ppipac.spike.data.PinnedMessageSummary
import dev.ppipac.spike.data.activePins
import dev.ppipac.spike.data.canPinMessage
import dev.ppipac.spike.data.clampPinIndex
import dev.ppipac.spike.data.identityLookupKeys
import dev.ppipac.spike.data.isMaskedPlaceholder
import dev.ppipac.spike.data.isMessagePinned
import dev.ppipac.spike.data.isPinActive
import dev.ppipac.spike.data.lookupIdentityMap
import dev.ppipac.spike.data.pinAuthorName
import dev.ppipac.spike.data.pinErrorMessage
import dev.ppipac.spike.data.pinSnippet
import dev.ppipac.spike.data.pinnedSummaryForMessage
import dev.ppipac.spike.data.pinsAfterMessageUpdate
import dev.ppipac.spike.data.removePinnedSummary
import dev.ppipac.spike.data.stepPinIndex
import dev.ppipac.spike.data.upsertPinnedSummary
import dev.ppipac.spike.data.validDisplayName
import dev.ppipac.spike.data.validPhoneNumber
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class PinnedMessageTest {

    private val now = 1_798_286_400_000L // 2026-12-26T12:00:00Z

    private fun message(
        id: String = "m1",
        overrides: Message.() -> Message = { this },
    ) = Message(
        id = id,
        chatId = "c1",
        senderId = "u1",
        senderName = "Ada",
        direction = "incoming",
        kind = "text",
        text = "hello world",
        timestamp = "2026-12-20T10:00:00Z",
        status = "sent",
        deleted = false,
    ).overrides()

    private fun pin(
        id: String,
        pinnedAt: String,
        pinnedUntil: String? = null,
        snippet: String? = id,
        senderId: String? = "u1",
        senderName: String? = "Ada",
    ) = PinnedMessageSummary(
        id = id,
        senderId = senderId,
        senderName = senderName,
        snippet = snippet,
        kind = "text",
        pinnedAt = pinnedAt,
        pinnedUntil = pinnedUntil,
        pinnedBy = "u1",
    )

    @Test
    fun durationOptionsAre24h7d30dWith7dDefault() {
        assertEquals(PIN_DURATION_7D, dev.ppipac.spike.data.DEFAULT_PIN_DURATION_SECONDS)
        assertEquals(listOf("24h", "7d", "30d"), PIN_DURATION_OPTIONS.map { it.id })
        assertEquals(listOf(PIN_DURATION_24H, PIN_DURATION_7D, PIN_DURATION_30D), PIN_DURATION_OPTIONS.map { it.seconds })
        assertEquals(listOf("24 hours", "7 days", "30 days"), PIN_DURATION_OPTIONS.map { it.label })
    }

    @Test
    fun pinEligibilityMatchesCapabilityAndMessageState() {
        assertTrue(canPinMessage(true, message()))
        assertTrue(canPinMessage(true, message { copy(direction = "outgoing") }))
        assertFalse(canPinMessage(false, message()))
        assertFalse(canPinMessage(true, null))
        assertFalse(canPinMessage(true, message { copy(deleted = true) }))
        assertFalse(canPinMessage(true, message { copy(kind = "system") }))
        assertFalse(canPinMessage(true, message { copy(status = "failed") }))
        assertFalse(canPinMessage(true, message { copy(id = "local:temp") }))
    }

    @Test
    fun expiredPinsAreInactiveAndOpenPinsAreActive() {
        assertTrue(isPinActive(null, now))
        assertTrue(isPinActive("2026-12-26T12:00:01Z", now))
        assertFalse(isPinActive("2026-12-26T12:00:00Z", now))
        assertTrue(isPinActive("not-a-date", now))
        assertFalse(isMessagePinned(message(), now))
        assertFalse(
            isMessagePinned(
                message {
                    copy(
                        pinnedAt = "2026-12-20T10:00:00Z",
                        pinnedUntil = "2026-12-21T10:00:00Z",
                    )
                },
                now,
            ),
        )
        assertFalse(
            isMessagePinned(
                message { copy(pinnedAt = "2026-12-20T10:00:00Z", pinnedUntil = null, deleted = true) },
                now,
            ),
        )
        assertTrue(
            isMessagePinned(
                message { copy(pinnedAt = "2026-12-20T10:00:00Z", pinnedUntil = "2027-01-02T10:00:00Z") },
                now,
            ),
        )
    }

    @Test
    fun activePinsFilterExpiredSortNewestFirstAndCapAtThree() {
        val list = listOf(
            pin("old", "2026-12-20T10:00:00Z", "2026-12-21T10:00:00Z"),
            pin("a", "2026-12-22T10:00:00Z"),
            pin("d", "2026-12-25T10:00:00Z", "2026-12-26T12:00:01Z"),
            pin("b", "2026-12-24T10:00:00Z", null),
            pin("c", "2026-12-23T10:00:00Z", "2026-12-27T10:00:00Z"),
        )
        assertEquals(listOf("d", "b", "c"), activePins(list, now).map { it.id })
        assertEquals(emptyList<PinnedMessageSummary>(), activePins(null, now))
    }

    @Test
    fun bannerIndexCyclesWithWrapAroundAndClamps() {
        assertEquals(1, stepPinIndex(0, 3, 1))
        assertEquals(0, stepPinIndex(2, 3, 1))
        assertEquals(2, stepPinIndex(0, 3, -1))
        assertEquals(0, stepPinIndex(1, 3, -1))
        assertEquals(0, stepPinIndex(5, 0, 1))
        assertEquals(2, clampPinIndex(9, 3))
        assertEquals(0, clampPinIndex(-4, 3))
        assertEquals(0, clampPinIndex(1, 0))
    }

    @Test
    fun authorResolutionUsesSelfKnownStoredPhoneAndDirectFallbacks() {
        val names = mapOf("u1" to "Anna")
        val phones = mapOf("u1" to "+420 606 000 000")
        assertEquals(
            "You",
            pinAuthorName(pin("m1", "2026-12-20T10:00:00Z", senderId = "me", senderName = "Me"), PinAuthorContext("Group", false, selfId = "me")),
        )
        assertEquals(
            "Anna",
            pinAuthorName(pin("m1", "2026-12-20T10:00:00Z", senderName = "Push"), PinAuthorContext("Group", false, names = names)),
        )
        assertEquals(
            "Push",
            pinAuthorName(pin("m1", "2026-12-20T10:00:00Z", senderId = "u2", senderName = "Push"), PinAuthorContext("Group", false)),
        )
        assertEquals(
            "Unknown member",
            pinAuthorName(pin("m1", "2026-12-20T10:00:00Z", senderId = "u2", senderName = "Group"), PinAuthorContext("Group", false)),
        )
        assertEquals(
            "+420 606 000 000",
            pinAuthorName(pin("m1", "2026-12-20T10:00:00Z", senderName = null), PinAuthorContext("Group", false, phones = phones)),
        )
        assertEquals(
            "Alice",
            pinAuthorName(pin("m1", "2026-12-20T10:00:00Z", senderId = "u9", senderName = ""), PinAuthorContext("Alice", true)),
        )
    }

    @Test
    fun maskedPlaceholdersAreRejectedAsNamesAndPhones() {
        assertTrue(isMaskedPlaceholder("+420∙∙∙∙∙∙∙66"))
        assertNull(validDisplayName("+420∙∙∙∙∙∙∙66"))
        assertNull(validPhoneNumber("+420∙∙∙∙∙∙∙66"))
        assertNull(validDisplayName("Unknown member"))
        assertNull(validDisplayName("247570538430587@lid"))
        assertNull(validDisplayName("+420606000000"))
        assertEquals("Ada", validDisplayName("  Ada  "))
        assertEquals("+420 606 000 000", validPhoneNumber("+420606000000"))
        assertTrue(identityLookupKeys("420606000000@s.whatsapp.net").contains("420606000000"))
        assertEquals("Anna", lookupIdentityMap(mapOf("420606000000" to "Anna"), "+420 606 000 000"))
        assertEquals(
            "Unknown member",
            pinAuthorName(
                pin(
                    "m1",
                    "2026-12-20T10:00:00Z",
                    senderId = "247570538430587@lid",
                    senderName = "+420∙∙∙∙∙∙∙66",
                ),
                PinAuthorContext(
                    "Group",
                    false,
                    names = mapOf("247570538430587@lid" to "+420∙∙∙∙∙∙∙66"),
                ),
            ),
        )
        assertEquals(
            "Unknown member",
            pinAuthorName(
                pin("m1", "2026-12-20T10:00:00Z", senderId = "247570538430587@lid", senderName = "+420∙∙∙∙∙∙∙66"),
                PinAuthorContext("+420∙∙∙∙∙∙∙66", true),
            ),
        )
    }

    @Test
    fun snippetFallsBackToNeutralCopy() {
        assertEquals("hi", pinSnippet(pin("m1", "2026-12-20T10:00:00Z", snippet = "  hi  ")))
        assertEquals("Message", pinSnippet(pin("m1", "2026-12-20T10:00:00Z", snippet = null)))
        assertEquals("Message", pinSnippet(null))
    }

    @Test
    fun optimisticSummaryTruncatesLongSnippetsTo120Characters() {
        val long = message {
            copy(
                text = "x".repeat(150),
                pinnedAt = "2026-12-26T10:00:00Z",
                pinnedUntil = "2027-01-02T10:00:00Z",
            )
        }
        val summary = pinnedSummaryForMessage(long, now)
        assertEquals("m1", summary.id)
        assertEquals("u1", summary.senderId)
        assertEquals("Ada", summary.senderName)
        assertEquals("text", summary.kind)
        assertEquals("2026-12-26T10:00:00Z", summary.pinnedAt)
        assertEquals("2027-01-02T10:00:00Z", summary.pinnedUntil)
        assertTrue(summary.snippet!!.endsWith("…"))
        assertEquals(121, summary.snippet!!.length)
    }

    @Test
    fun upsertKeepsNewestFirstThreePinCapAndReplacesRepin() {
        val base = listOf(
            pin("a", "2026-12-24T10:00:00Z"),
            pin("b", "2026-12-23T10:00:00Z"),
            pin("c", "2026-12-22T10:00:00Z"),
        )
        val next = upsertPinnedSummary(base, pin("d", "2026-12-26T10:00:00Z"), now)
        assertEquals(listOf("d", "a", "b"), next.map { it.id })
        val repinned = upsertPinnedSummary(next, pin("b", "2026-12-26T11:00:00Z"), now)
        assertEquals(listOf("b", "d", "a"), repinned.map { it.id })
        assertEquals(listOf("d", "b"), removePinnedSummary(next, "a").map { it.id })
        val expiredSummary = pin("e", "2026-12-20T10:00:00Z", "2026-12-21T10:00:00Z")
        assertEquals(next, upsertPinnedSummary(next, expiredSummary, now))
    }

    @Test
    fun pinsAfterMessageUpdateHandlesDeleteEditAddRemoveAndReferenceIdentity() {
        val list = listOf(
            pin("m1", "2026-12-26T10:00:00Z", "2027-01-02T10:00:00Z"),
            pin("a", "2026-12-24T10:00:00Z"),
        )
        val deleted = message {
            copy(
                deleted = true,
                pinnedAt = "2026-12-26T10:00:00Z",
                pinnedUntil = "2027-01-02T10:00:00Z",
                pinnedBy = "u1",
            )
        }
        assertEquals(listOf("a"), pinsAfterMessageUpdate(list, deleted, now)!!.map { it.id })
        val edited = message {
            copy(
                text = "edited text",
                pinnedAt = "2026-12-26T10:00:00Z",
                pinnedUntil = "2027-01-02T10:00:00Z",
                pinnedBy = "u1",
            )
        }
        val kept = pinsAfterMessageUpdate(list, edited, now)!!
        assertEquals("edited text", kept.first { it.id == "m1" }.snippet)
        val otherDeleted = message {
            copy(id = "other", deleted = true, pinnedAt = "2026-12-26T10:00:00Z")
        }
        assertSame(list, pinsAfterMessageUpdate(list, otherDeleted, now))

        val base = listOf(pin("a", "2026-12-24T10:00:00Z"))
        val pinned = message {
            copy(
                pinnedAt = "2026-12-26T10:00:00Z",
                pinnedUntil = "2027-01-02T10:00:00Z",
                pinnedBy = "u1",
            )
        }
        val added = pinsAfterMessageUpdate(base, pinned, now)!!
        assertEquals(listOf("m1", "a"), added.map { it.id })
        assertSame(added, pinsAfterMessageUpdate(added, pinned, now))
        val unpinned = message { copy(pinnedAt = null, pinnedUntil = null, pinnedBy = null) }
        assertEquals(listOf("a"), pinsAfterMessageUpdate(added, unpinned, now)!!.map { it.id })
        val untouched = message { copy(id = "other") }
        assertSame(base, pinsAfterMessageUpdate(base, untouched, now))
    }

    @Test
    fun pinErrorCopyMapsServerCodesStatusesAndOfflineErrors() {
        assertEquals("A chat can have at most 3 pinned messages.", pinErrorMessage(ApiException(409, "pin_limit", "raw")))
        assertEquals("Only a WhatsApp group admin can pin this message.", pinErrorMessage(ApiException(403, "forbidden", "raw")))
        assertEquals("Only a WhatsApp group admin can pin this message.", pinErrorMessage(ApiException(403, "pin_failed", "raw")))
        assertEquals("Pinning isn't available for this chat.", pinErrorMessage(ApiException(409, "unsupported_capability", "raw")))
        assertEquals("This message can't be pinned.", pinErrorMessage(ApiException(400, "bad_request", "raw")))
        assertEquals("That pinned message is no longer available.", pinErrorMessage(ApiException(404, "not_found", "raw")))
        assertEquals("You're offline.", pinErrorMessage(RuntimeException("You're offline.")))
        assertEquals("The server did not answer in time.", pinErrorMessage(ApiException(0, "timeout", "t")))
        assertEquals("The server cannot be reached.", pinErrorMessage(ApiException(0, "network_error", "t")))
        assertEquals("The message could not be pinned.", pinErrorMessage(ApiException(500, "internal", "raw")))
        assertEquals("The message could not be unpinned.", pinErrorMessage(ApiException(500, "internal", "raw"), unpin = true))
    }

    @Test
    fun cacheRoundTripsPinnedFieldsAndChatSummaries() {
        val summary = pin("m1", "2026-12-26T10:00:00Z", "2027-01-02T10:00:00Z", snippet = "hi there")
        val chat = Chat(
            id = "c1",
            title = "Ada",
            kind = "direct",
            unreadCount = 0,
            muted = false,
            lastMessageAt = "2026-12-26T10:00:00Z",
            preview = "hi",
            lastMessageId = "m1",
            lastDirection = "incoming",
            pinnedMessages = listOf(summary),
        )
        val msg = message {
            copy(
                id = "m1",
                pinnedAt = "2026-12-26T10:00:00Z",
                pinnedUntil = "2027-01-02T10:00:00Z",
                pinnedBy = "u1",
            )
        }
        val encoded = MessageCache.encode(
            CachedWorkspace(savedAt = now, chats = listOf(chat), messages = mapOf("c1" to listOf(msg))),
        )
        val decoded = MessageCache.decode(encoded, now)!!
        assertEquals(listOf(summary), decoded.chats.single().pinnedMessages)
        val decodedMsg = decoded.messages["c1"]!!.single()
        assertEquals("2026-12-26T10:00:00Z", decodedMsg.pinnedAt)
        assertEquals("2027-01-02T10:00:00Z", decodedMsg.pinnedUntil)
        assertEquals("u1", decodedMsg.pinnedBy)
    }

    @Test
    fun pinAuthorPhoneRejectsBareLidAndMaskedNumbers() {
        val pin = PinnedMessageSummary(
            id = "m1",
            senderId = "247570538430587@lid",
            senderName = null,
            snippet = "hi",
            kind = "text",
            pinnedAt = "2026-12-28T10:00:00Z",
        )
        assertEquals(
            "Unknown member",
            pinAuthorName(
                pin,
                PinAuthorContext(
                    chatTitle = "Group",
                    direct = false,
                    phones = mapOf("247570538430587@lid" to "125413296730353"),
                ),
            ),
        )
        assertEquals(
            "+420 602 051 566",
            pinAuthorName(
                pin,
                PinAuthorContext(
                    chatTitle = "Group",
                    direct = false,
                    phones = mapOf("247570538430587@lid" to "+420 602 051 566"),
                ),
            ),
        )
    }
}
