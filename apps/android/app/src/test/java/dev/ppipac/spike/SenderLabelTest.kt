package dev.ppipac.spike

import dev.ppipac.spike.data.UNKNOWN_MEMBER
import dev.ppipac.spike.data.ChatParticipant
import dev.ppipac.spike.data.Contact
import dev.ppipac.spike.data.SenderContext
import dev.ppipac.spike.data.SenderProfileInput
import dev.ppipac.spike.data.buildContactDirectory
import dev.ppipac.spike.data.hasSenderIdentity
import dev.ppipac.spike.data.isGroupJid
import dev.ppipac.spike.data.isPersonJid
import dev.ppipac.spike.data.isWhatsAppPlaceholder
import dev.ppipac.spike.data.senderKey
import dev.ppipac.spike.data.senderLabel
import dev.ppipac.spike.data.senderPhone
import dev.ppipac.spike.data.senderProfile
import dev.ppipac.spike.data.Message
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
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
    fun aSavedContactOrLidAliasBeatsPushNameAndRejectsMaskedNames() {
        val lid = "247570538430587@lid"
        val pn = "420602051566@s.whatsapp.net"
        val directory = buildContactDirectory(
            listOf(
                Contact(id = lid, name = "Jana Maršálová"),
                Contact(id = pn, name = "+420∙∙∙∙∙∙∙66", phoneNumber = "420602051566"),
            ),
            listOf(ChatParticipant(id = lid, name = "Blbýsek 💀", phoneNumber = "+420602051566")),
        )
        val context = SenderContext(
            chatTitle = "ppipac beta",
            direct = false,
            names = directory.names,
            phones = directory.phones,
        )
        assertEquals(
            "Jana Maršálová",
            senderLabel(message(senderId = lid, senderName = "Blbýsek 💀"), context),
        )
        assertEquals(
            "Jana Maršálová",
            senderLabel(message(senderId = pn, senderName = "+420∙∙∙∙∙∙∙66"), context),
        )
        val phoneDir = buildContactDirectory(
            listOf(
                Contact(id = pn, name = "+420∙∙∙∙∙∙∙66", phoneNumber = "420602051566"),
            ),
            listOf(ChatParticipant(id = lid, name = "+420∙∙∙∙∙∙∙66", phoneNumber = "+420 602 051 566")),
        )
        assertEquals(
            "+420 602 051 566",
            senderLabel(
                message(senderId = lid, senderName = "+420∙∙∙∙∙∙∙66"),
                SenderContext("ppipac beta", false, phones = phoneDir.phones),
            ),
        )
        assertEquals(
            UNKNOWN_MEMBER,
            senderLabel(
                message(senderId = "999@lid", senderName = "247570538430587"),
                context,
            ),
        )
    }

    @Test
    fun directSenderUsesContactTitleThenDerivedPhoneOrSomeone() {
        val lid = "247570538430587@lid"
        val directory = buildContactDirectory(listOf(Contact(id = lid, name = "Jana Maršálová")))
        assertEquals(
            "Jana Maršálová",
            senderLabel(
                message(senderId = lid),
                SenderContext("+420∙∙∙∙∙∙∙66", true, directory.names, directory.phones),
            ),
        )
        assertEquals(
            "Someone",
            senderLabel(
                message(senderId = lid),
                SenderContext("247570538430587", true),
            ),
        )
        assertEquals(
            "+420 602 051 566",
            senderLabel(
                message(senderId = "420602051566@s.whatsapp.net"),
                SenderContext("+420∙∙∙∙∙∙∙66", true),
            ),
        )
    }

    @Test
    fun senderPhoneProfileAndJidHelpers() {
        assertEquals("+420 602 051 566", senderPhone("420602051566@c.us"))
        assertNull(senderPhone(lid(), null, "+420∙∙∙∙∙∙∙66"))
        assertNull(senderPhone(lid(), ChatParticipant(id = lid(), phoneNumber = "+420∙∙∙∙∙∙∙66")))
        assertEquals(
            "Jana Maršálová",
            senderProfile(
                SenderProfileInput(
                    senderId = lid(),
                    senderName = "Blbýsek 💀",
                    chatTitle = "ppipac beta",
                    participant = ChatParticipant(id = lid(), name = "Blbýsek 💀"),
                    contactName = "Jana Maršálová",
                ),
            ).name,
        )
        assertEquals(
            "+420 602 051 566",
            senderProfile(
                SenderProfileInput(
                    senderId = "420602051566@c.us",
                    chatTitle = "ppipac beta",
                ),
            ).name,
        )
        assertTrue(isGroupJid("120@g.us"))
        assertTrue(isPersonJid("420@s.whatsapp.net"))
        assertTrue(hasSenderIdentity(message(senderId = "420@s.whatsapp.net")))
        assertFalse(hasSenderIdentity(message(senderId = "120@g.us")))
        assertFalse(hasSenderIdentity(message(senderId = "420@s.whatsapp.net", direction = "outgoing")))
    }

    private fun lid() = "247570538430587@lid"

    @Test
    fun whatsAppPlaceholdersAreWaitsNotContent() {
        assertTrue(isWhatsAppPlaceholder("Waiting for this message. This may take a while. Learn more."))
        assertTrue(isWhatsAppPlaceholder("  waiting for this message.\nthis may take a while.  "))
        assertFalse(isWhatsAppPlaceholder("Waiting on you"))
        assertFalse(isWhatsAppPlaceholder(""))
        assertFalse(isWhatsAppPlaceholder(null))
    }
}
