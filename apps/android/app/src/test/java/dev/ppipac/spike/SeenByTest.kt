package dev.ppipac.spike

import dev.ppipac.spike.data.ChatParticipant
import dev.ppipac.spike.data.Contact
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageRead
import dev.ppipac.spike.data.ReaderLookup
import dev.ppipac.spike.data.SeenByOptions
import dev.ppipac.spike.data.canShowSeenBy
import dev.ppipac.spike.data.formatFullTimestamp
import dev.ppipac.spike.data.formatPhone
import dev.ppipac.spike.data.groupSelfIds
import dev.ppipac.spike.data.isSelfReader
import dev.ppipac.spike.data.latestSeenByMessageId
import dev.ppipac.spike.data.normalizeReaders
import dev.ppipac.spike.data.readerLabel
import dev.ppipac.spike.data.readerLookup
import dev.ppipac.spike.data.seenByForMessage
import dev.ppipac.spike.data.seenBySummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `lib/seen-by.ts` (and the two `lib/format.ts` helpers it reads): the reader
 * label never prints a LID, the summary counts the tail instead of naming it,
 * and partial group receipts show honest readers.
 */
class SeenByTest {

    private fun read(
        id: String,
        name: String? = null,
        at: String = "",
    ) = MessageRead(remoteId = id, name = name, readAt = at)

    @Test
    fun `a resolved name wins`() {
        assertEquals("Ina", readerLabel(read("420@s.whatsapp.net", "Ina")))
    }

    @Test
    fun `a blank name is no name`() {
        assertEquals("Someone", readerLabel(read("12345@lid", "  ")))
    }

    @Test
    fun `a phone jid falls back to the formatted number`() {
        assertEquals("+420 123 456 789", readerLabel(read("420123456789@s.whatsapp.net")))
        assertEquals("+1 (202) 555-0123", readerLabel(read("12025550123@s.whatsapp.net")))
    }

    @Test
    fun `a lid is never printed`() {
        assertEquals("Someone", readerLabel(read("987654321@lid")))
        assertEquals("Someone", readerLabel(read("abc@s.whatsapp.net")))
    }

    @Test
    fun `reader label falls back to lookup name and phone before the jid`() {
        val lookup = ReaderLookup(
            names = mapOf("28183659290703@lid" to "Ina"),
            phones = mapOf("28183659290703@lid" to "+420 777 123 456"),
        )
        assertEquals("Ina", readerLabel(read("28183659290703@lid"), lookup))
        assertEquals(
            "+420 777 123 456",
            readerLabel(read("28183659290703@lid"), ReaderLookup(phones = lookup.phones)),
        )
        // A server name still wins over the lookup.
        assertEquals(
            "Adam",
            readerLabel(read("222@s.whatsapp.net", "Adam"), ReaderLookup(names = mapOf("222@s.whatsapp.net" to "Other"))),
        )
    }

    @Test
    fun `no readers means no line`() {
        assertNull(seenBySummary(emptyList()))
        assertNull(seenBySummary(null))
    }

    @Test
    fun `one to three names are listed`() {
        assertEquals("Seen by Ina", seenBySummary(listOf(read("a@lid", "Ina"))))
        assertEquals(
            "Seen by Ina and Adam",
            seenBySummary(listOf(read("a@lid", "Ina"), read("b@lid", "Adam"))),
        )
        assertEquals(
            "Seen by Ina, Adam and Áďa",
            seenBySummary(listOf(read("a@lid", "Ina"), read("b@lid", "Adam"), read("c@lid", "Áďa"))),
        )
    }

    @Test
    fun `the tail is a count, singular or plural`() {
        val four = (1..4).map { read("$it@lid", "N$it") }
        assertEquals("Seen by N1, N2, N3 and 1 other", seenBySummary(four))
        val five = (1..5).map { read("$it@lid", "N$it") }
        assertEquals("Seen by N1, N2, N3 and 2 others", seenBySummary(five))
    }

    @Test
    fun `the name cap is configurable but never zero`() {
        val two = listOf(read("a@lid", "Ina"), read("b@lid", "Adam"))
        assertEquals("Seen by Ina and 1 other", seenBySummary(two, maxNames = 1))
        assertEquals("Seen by Ina and 1 other", seenBySummary(two, maxNames = 0))
    }

    @Test
    fun `dedupes readers and orders them by read time`() {
        assertEquals(
            "Seen by Ina and Adam",
            seenBySummary(
                listOf(
                    read("222@s.whatsapp.net", "Adam", "2026-12-11T16:36:00.000Z"),
                    read("111@s.whatsapp.net", "Ina", "2026-12-11T16:35:30.000Z"),
                    read("222@s.whatsapp.net", null, "2026-12-11T16:37:00.000Z"),
                ),
            ),
        )
        val merged = normalizeReaders(
            listOf(
                read("222@s.whatsapp.net", "Adam", "2026-12-11T16:36:00.000Z"),
                read("222@s.whatsapp.net", null, "2026-12-11T16:37:00.000Z"),
            ),
        )
        assertEquals(listOf("Adam"), merged.map { it.name })
        assertEquals("2026-12-11T16:37:00.000Z", merged.single().readAt)
    }

    @Test
    fun `older duplicate can fill a missing name`() {
        val merged = normalizeReaders(
            listOf(
                read("222@s.whatsapp.net", null, "2026-12-11T16:37:00.000Z"),
                read("222@s.whatsapp.net", "Adam", "2026-12-11T16:36:00.000Z"),
            ),
        )
        assertEquals("Adam", merged.single().name)
    }

    @Test
    fun `normalize drops blank ids and sorts missing timestamps last`() {
        val merged = normalizeReaders(
            listOf(
                read("   ", "Blank"),
                read(" 111@s.whatsapp.net ", "Ina", ""),
                read("222@s.whatsapp.net", "Adam", "2026-12-11T16:36:00.000Z"),
                read("333@s.whatsapp.net", "Áďa", "not a date"),
            ),
        )
        assertEquals(listOf("222@s.whatsapp.net", "111@s.whatsapp.net", "333@s.whatsapp.net"), merged.map { it.remoteId })
    }

    @Test
    fun `never lists the signed-in account itself`() {
        assertEquals(
            "Seen by Ina",
            seenBySummary(
                listOf(
                    read("420777123456@s.whatsapp.net", "Me"),
                    read("111@s.whatsapp.net", "Ina"),
                ),
                SeenByOptions(selfIds = listOf("420777123456")),
            ),
        )
        assertNull(
            seenBySummary(
                listOf(read("420777123456@s.whatsapp.net", "Me")),
                SeenByOptions(selfIds = listOf("420777123456@s.whatsapp.net")),
            ),
        )
        assertTrue(isSelfReader(read("28183659290703@lid"), listOf("28183659290703@lid")))
        assertFalse(isSelfReader(read("111@s.whatsapp.net"), listOf("420777123456@s.whatsapp.net")))
    }

    @Test
    fun `falls back to participant or contact names and phones`() {
        val lookup = ReaderLookup(
            names = mapOf("28183659290703@lid" to "Ina"),
            phones = mapOf("444@s.whatsapp.net" to "+420 777 123 456"),
        )
        assertEquals(
            "Seen by Ina",
            seenBySummary(listOf(read("28183659290703@lid")), SeenByOptions(names = lookup.names)),
        )
        assertEquals(
            "Seen by +420 777 123 456",
            seenBySummary(listOf(read("444@s.whatsapp.net")), SeenByOptions(phones = lookup.phones)),
        )
        assertEquals(
            "Seen by Adam",
            seenBySummary(
                listOf(read("222@s.whatsapp.net", "Adam")),
                SeenByOptions(names = mapOf("222@s.whatsapp.net" to "Other")),
            ),
        )
    }

    @Test
    fun `groupSelfIds builds jid and digits from a phone`() {
        assertEquals(listOf("420777123456@s.whatsapp.net", "420777123456"), groupSelfIds("+420 777 123 456"))
        assertEquals(emptyList<String>(), groupSelfIds(null))
        assertEquals(emptyList<String>(), groupSelfIds(""))
        assertEquals(emptyList<String>(), groupSelfIds("not a number"))
    }

    @Test
    fun `reader lookup prefers participant values then contact gaps`() {
        val lookup = readerLookup(
            participants = listOf(
                ChatParticipant("111@s.whatsapp.net", name = " Ina ", phoneNumber = "+420 777 111 111"),
                ChatParticipant("222@s.whatsapp.net", name = " ", phoneNumber = null),
            ),
            contacts = listOf(
                Contact("111@s.whatsapp.net", name = "Contact Ina"),
                Contact("222@s.whatsapp.net", name = null, nickname = "Adam", phoneNumber = "+420777222222"),
                Contact("333@s.whatsapp.net", name = "Áďa"),
            ),
        )
        assertEquals("Ina", lookup.names["111@s.whatsapp.net"])
        assertEquals("Adam", lookup.names["222@s.whatsapp.net"])
        assertEquals("Áďa", lookup.names["333@s.whatsapp.net"])
        assertEquals("+420 777 111 111", lookup.phones["111@s.whatsapp.net"])
        assertEquals("+420 777 222 222", lookup.phones["222@s.whatsapp.net"])
    }

    @Test
    fun `canShowSeenBy matches the visible reader statuses`() {
        assertTrue(canShowSeenBy("read"))
        assertTrue(canShowSeenBy("delivered"))
        assertTrue(canShowSeenBy("sent"))
        assertFalse(canShowSeenBy("pending"))
        assertFalse(canShowSeenBy("failed"))
    }

    @Test
    fun `formatPhone leaves what it cannot group alone`() {
        assertEquals("not a number", formatPhone("not a number"))
        assertEquals("+123", formatPhone("+123"))
        assertEquals("+44 2071 234567", formatPhone("+442071234567"))
        assertEquals("+1 (202) 555-0123", formatPhone("+1 202 555 0123"))
    }

    @Test
    fun `formatFullTimestamp is empty for an unparseable stamp`() {
        assertEquals("", formatFullTimestamp(""))
        assertEquals("", formatFullTimestamp("yesterday"))
    }

    @Test
    fun `formatFullTimestamp renders a parseable stamp`() {
        assertEquals(true, formatFullTimestamp("2026-12-17T00:11:51Z").isNotEmpty())
    }

    private fun message(
        id: String,
        direction: String = "outgoing",
        status: String = "read",
        reads: List<MessageRead> = emptyList(),
        senderId: String = "me",
    ) = Message(
        id = id,
        chatId = "chat-1",
        senderId = senderId,
        senderName = null,
        direction = direction,
        kind = "text",
        text = id,
        timestamp = "2026-12-17T00:00:00Z",
        status = status,
        deleted = false,
        reads = reads,
    )

    @Test
    fun `the seen-by line belongs to the newest outgoing message with readers`() {
        val older = message("m1", reads = listOf(read("a@lid", "Ina")))
        val newest = message("m2", reads = listOf(read("b@lid", "Adam")))
        // Chronological input (oldest first), as the Kotlin log is stored.
        assertEquals("m2", latestSeenByMessageId(listOf(older, newest)))
    }

    @Test
    fun `messages without readers and incoming messages are skipped`() {
        val withReaders = message("m1", reads = listOf(read("a@lid", "Ina")))
        val noReaders = message("m2")
        val incoming = message(
            "m3",
            direction = "incoming",
            reads = listOf(read("b@lid", "Adam")),
        )
        assertEquals("m1", latestSeenByMessageId(listOf(withReaders, noReaders, incoming)))
        assertNull(latestSeenByMessageId(listOf(noReaders, incoming)))
    }

    @Test
    fun `direct chats never show the seen-by line`() {
        val read = message("m1", reads = listOf(read("a@lid", "Ina")))
        assertNull(latestSeenByMessageId(listOf(read), direct = true))
    }

    @Test
    fun `picks delivered and sent partial readers over an older full read`() {
        val full = message("m1", status = "read", reads = listOf(read("a@lid", "Ina")))
        val delivered = message("m2", status = "delivered", reads = listOf(read("b@lid", "Adam")))
        val sent = message("m3", status = "sent", reads = listOf(read("c@lid", "Áďa")))
        assertEquals("m2", latestSeenByMessageId(listOf(full, delivered)))
        assertEquals("m3", latestSeenByMessageId(listOf(full, delivered, sent)))
    }

    @Test
    fun `skips failed and pending bubbles with stale readers`() {
        val read = message("m1", status = "read", reads = listOf(read("a@lid", "Ina")))
        val delivered = message("m2", status = "delivered", reads = listOf(read("b@lid", "Adam")))
        val pending = message("m3", status = "pending", reads = listOf(read("c@lid", "C")))
        val failed = message("m4", status = "failed", reads = listOf(read("d@lid", "D")))
        assertEquals("m2", latestSeenByMessageId(listOf(read, delivered, pending, failed)))
        assertNull(latestSeenByMessageId(listOf(pending, failed)))
    }

    @Test
    fun `skips bubbles whose only reader is our own account`() {
        val mine = message(
            "m1",
            status = "delivered",
            reads = listOf(read("111@s.whatsapp.net", "Me")),
            senderId = "111@s.whatsapp.net",
        )
        val older = message(
            "m0",
            reads = listOf(read("222@s.whatsapp.net", "Ina")),
        )
        assertEquals("m0", latestSeenByMessageId(listOf(older, mine), selfIds = listOf("111@s.whatsapp.net")))
        assertNull(
            latestSeenByMessageId(
                listOf(mine),
                selfIds = listOf("111@s.whatsapp.net"),
            ),
        )
        assertNull(latestSeenByMessageId(listOf(mine)))
    }

    @Test
    fun `the seen-by line shows for read delivered and sent group messages with readers`() {
        val readers = listOf(read("a@lid", "Ina"))
        for (status in listOf("read", "delivered", "sent")) {
            assertEquals(
                "Seen by Ina",
                seenByForMessage(message("m1", status = status, reads = readers), direct = false),
            )
        }
        assertNull(seenByForMessage(message("m1", reads = readers), direct = true))
        for (status in listOf("pending", "failed")) {
            assertNull(
                seenByForMessage(message("m1", status = status, reads = readers), direct = false),
            )
        }
        assertNull(
            seenByForMessage(
                message("m1", direction = "incoming", reads = readers),
                direct = false,
            ),
        )
        assertNull(seenByForMessage(message("m1"), direct = false))
    }

    @Test
    fun `seen-by line filters self and applies lookup`() {
        val msg = message(
            "m1",
            status = "delivered",
            senderId = "420777123456@s.whatsapp.net",
            reads = listOf(
                read("420777123456@s.whatsapp.net", "Me"),
                read("28183659290703@lid"),
                read("420123456789@s.whatsapp.net"),
            ),
        )
        assertEquals(
            "Seen by Ina and +420 123 456 789",
            seenByForMessage(
                msg,
                direct = false,
                SeenByOptions(
                    names = mapOf("28183659290703@lid" to "Ina"),
                    selfIds = listOf("420777123456"),
                ),
            ),
        )
    }
}
