package dev.ppipac.spike

import dev.ppipac.spike.data.UNKNOWN_MEMBER
import dev.ppipac.spike.data.isWhatsAppPlaceholder
import dev.ppipac.spike.data.senderKey
import dev.ppipac.spike.data.senderLabel
import dev.ppipac.spike.data.Message
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The sender rules from `lib/sender-label.ts` and `format.ts`. */
class SenderLabelTest {

    private fun message(
        senderId: String = "420@s.whatsapp.net",
        senderName: String? = null,
        direction: String = "incoming",
        text: String? = null,
    ) = Message(
        id = "m1",
        chatId = "c1",
        senderId = senderId,
        senderName = senderName,
        direction = direction,
        kind = "text",
        text = text,
        timestamp = "2026-12-14T10:00:00Z",
        status = "sent",
        deleted = false,
    )

    @Test
    fun anOutgoingRowIsAlwaysYou() {
        assertEquals("You", senderLabel(message(direction = "outgoing"), "ppipac beta", direct = false))
        assertEquals("You", senderLabel(message(direction = "outgoing"), "Marta", direct = true))
    }

    @Test
    fun aGroupNamesTheStoredSender() {
        assertEquals(
            "Anna",
            senderLabel(message(senderName = "Anna"), "ppipac beta", direct = false),
        )
    }

    @Test
    fun aGroupNeverRepeatsItsOwnTitle() {
        // An older bridge stored the group JID as both sender id and name.
        assertEquals(
            UNKNOWN_MEMBER,
            senderLabel(
                message(senderId = "120@g.us", senderName = "ppipac beta"),
                "ppipac beta",
                direct = false,
            ),
        )
        assertEquals(
            UNKNOWN_MEMBER,
            senderLabel(message(senderId = "120@g.us"), "ppipac beta", direct = false),
        )
    }

    @Test
    fun aGroupDoesNotUseTheMemberListBeforeItLoads() {
        // A person id with no name is still unreadable, so the port stays
        // generic; the label comes from `names` once row 6 lands.
        assertEquals(
            UNKNOWN_MEMBER,
            senderLabel(message(), "ppipac beta", direct = false),
        )
    }

    @Test
    fun aDirectChatFallsBackToItsTitle() {
        assertEquals("Marta", senderLabel(message(), "Marta", direct = true))
        assertEquals("Marta", senderLabel(message(senderName = "Marta"), "Marta", direct = true))
    }

    @Test
    fun aGroupBlockIsKeyedByTheResolvedAuthorNotTheJid() {
        val beta = "ppipac beta"
        val anna = message(senderId = "120@g.us", senderName = "Anna")
        val petr = message(senderId = "120@g.us", senderName = "Petr")
        assertNotEquals(
            senderKey(anna, beta, direct = false),
            senderKey(petr, beta, direct = false),
        )
        // A direct chat keeps the id: two unrelated people cannot share one.
        assertEquals(
            senderKey(message(senderId = "420@s.whatsapp.net"), "Marta", direct = true),
            senderKey(message(senderId = "420@s.whatsapp.net", senderName = "Someone else"), "Marta", direct = true),
        )
    }

    @Test
    fun whatsAppPlaceholdersAreWaitsNotContent() {
        assertTrue(isWhatsAppPlaceholder("Waiting for this message. This may take a while. Learn more."))
        assertTrue(isWhatsAppPlaceholder("  waiting for this message.\nthis may take a while.  "))
        assertFalse(isWhatsAppPlaceholder("Waiting on you"))
        assertFalse(isWhatsAppPlaceholder(""))
        assertFalse(isWhatsAppPlaceholder(null))
    }
}
