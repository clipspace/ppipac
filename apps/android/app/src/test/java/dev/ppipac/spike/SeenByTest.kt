package dev.ppipac.spike

import dev.ppipac.spike.data.MessageRead
import dev.ppipac.spike.data.formatFullTimestamp
import dev.ppipac.spike.data.formatPhone
import dev.ppipac.spike.data.readerLabel
import dev.ppipac.spike.data.seenBySummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * `lib/seen-by.ts` (and the two `lib/format.ts` helpers it reads): the reader
 * label never prints a LID, and the summary counts the tail instead of naming
 * it.
 */
class SeenByTest {

    private fun read(id: String, name: String? = null) = MessageRead(remoteId = id, name = name)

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
    fun `no readers means no line`() {
        assertNull(seenBySummary(emptyList()))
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
}
