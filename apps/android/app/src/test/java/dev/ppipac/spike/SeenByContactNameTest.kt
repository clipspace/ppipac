package dev.ppipac.spike

import dev.ppipac.spike.data.ChatParticipant
import dev.ppipac.spike.data.Contact
import dev.ppipac.spike.data.MessageRead
import dev.ppipac.spike.data.ReaderLookup
import dev.ppipac.spike.data.participantLabels
import dev.ppipac.spike.data.participantPhones
import dev.ppipac.spike.data.readerLabel
import dev.ppipac.spike.data.readerLookup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SeenByContactNameTest {

    @Test
    fun maskedPlaceholdersAreNeverShownAsNamesOrPhones() {
        assertEquals(
            "Someone",
            readerLabel(MessageRead("247570538430587@lid", name = "+420∙∙∙∙∙∙∙66")),
        )
        assertEquals(
            "Someone",
            readerLabel(
                MessageRead("247570538430587@lid"),
                ReaderLookup(
                    names = mapOf("247570538430587@lid" to "+420∙∙∙∙∙∙∙66"),
                    phones = mapOf("247570538430587@lid" to "+420∙∙∙∙∙∙∙66"),
                ),
            ),
        )
        assertEquals(
            "Ina",
            readerLabel(
                MessageRead("420606000000@s.whatsapp.net"),
                ReaderLookup(names = mapOf("420606000000" to "Ina")),
            ),
        )
        assertEquals(
            "+420 606 000 000",
            readerLabel(
                MessageRead("420606000000@s.whatsapp.net"),
                ReaderLookup(phones = mapOf("420606000000@s.whatsapp.net" to "+420606000000")),
            ),
        )
    }

    @Test
    fun participantAndContactLookupsValidateNamesPhonesAndSkipLidEchoes() {
        val participants = listOf(
            ChatParticipant("1@lid", name = "+420∙∙∙∙∙∙∙66", phoneNumber = "+420∙∙∙∙∙∙∙66"),
            ChatParticipant("247570538430587@lid", name = "Ina", phoneNumber = "247570538430587"),
            ChatParticipant("420606000000@s.whatsapp.net", name = "Unknown member", phoneNumber = "+420606000000"),
        )
        val labels = participantLabels(participants)
        assertFalse(labels.containsKey("1@lid"))
        assertEquals("Ina", labels["247570538430587@lid"])
        assertFalse(labels.containsKey("420606000000@s.whatsapp.net"))
        val phones = participantPhones(participants)
        assertFalse(phones.containsKey("1@lid"))
        // A phone that only echoes the LID's own digits is not a phone label.
        assertFalse(phones.containsKey("247570538430587@lid"))
        assertEquals("+420 606 000 000", phones["420606000000@s.whatsapp.net"])

        val lookup = readerLookup(
            emptyList(),
            listOf(Contact("420606000000", name = "  ", nickname = "Ina", phoneNumber = "+420606000000")),
        )
        assertEquals("Ina", lookup.names["420606000000"])
        assertEquals("+420 606 000 000", lookup.phones["420606000000"])
        assertTrue(lookup.names.values.none { it.contains("∙") })
        // Bare 14-15 digit LID blobs are never dialable phone labels.
        assertEquals(
            "Someone",
            readerLabel(
                MessageRead("247570538430587@lid"),
                ReaderLookup(phones = mapOf("247570538430587@lid" to "125413296730353")),
            ),
        )
        val echoed = readerLookup(
            emptyList(),
            listOf(Contact("247570538430587@lid", name = "Ina", phoneNumber = "247570538430587")),
        )
        assertFalse(echoed.phones.containsKey("247570538430587@lid"))
        val maskedPunctuation = listOf<ChatParticipant>(
            ChatParticipant("1@lid", name = "+420●▪…66", phoneNumber = "+420……66"),
        )
        assertTrue(participantLabels(maskedPunctuation).isEmpty())
        assertTrue(participantPhones(maskedPunctuation).isEmpty())
    }
}
