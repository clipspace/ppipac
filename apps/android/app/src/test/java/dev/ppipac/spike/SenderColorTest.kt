package dev.ppipac.spike

import dev.ppipac.spike.data.SENDER_COLOR_SLOTS
import dev.ppipac.spike.data.SenderScheme
import dev.ppipac.spike.data.colorForKey
import dev.ppipac.spike.data.senderColor
import dev.ppipac.spike.data.senderColorIndex
import dev.ppipac.spike.data.senderNamePalette
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The sender-colour rules from `lib/sender-color.ts`. */
class SenderColorTest {

    private val fallback = "#D9A441"

    @Test
    fun bothSchemesAreIndexAlignedAndDistinct() {
        assertEquals(SENDER_COLOR_SLOTS, senderNamePalette(SenderScheme.Dark).size)
        assertEquals(SENDER_COLOR_SLOTS, senderNamePalette(SenderScheme.Light).size)
        assertTrue(SENDER_COLOR_SLOTS >= 6)
        assertNotEquals(senderNamePalette(SenderScheme.Dark), senderNamePalette(SenderScheme.Light))
        assertEquals(
            SENDER_COLOR_SLOTS,
            senderNamePalette(SenderScheme.Dark).toSet().size,
        )
        assertEquals(
            SENDER_COLOR_SLOTS,
            senderNamePalette(SenderScheme.Light).toSet().size,
        )
    }

    @Test
    fun oneIdKeepsItsSlotAndInk() {
        val id = "15550003@s.whatsapp.net"
        assertEquals(senderColorIndex(id), senderColorIndex(id))
        assertEquals(senderColor(id, SenderScheme.Dark, fallback), senderColor(id, SenderScheme.Dark, fallback))
        assertEquals(senderColor(id, SenderScheme.Light, fallback), senderColor(id, SenderScheme.Light, fallback))
        assertEquals(fallback, senderColor(null, SenderScheme.Dark, fallback))
        assertEquals(fallback, senderColor("   ", SenderScheme.Light, fallback))
    }

    @Test
    fun theHashMatchesTheAvatarColourKey() {
        val id = "15550001@s.whatsapp.net"
        // Both helpers use the same FNV-1a and the same eight-slot order.
        assertEquals(
            senderColor(id, SenderScheme.Dark, fallback),
            colorForKey(id),
        )
    }

    @Test
    fun idsSpreadAcrossTheWholePalette() {
        val slots = HashSet<Int>()
        val inks = HashSet<String>()
        for (index in 0 until 200) {
            val id = "1555" + index.toString().padStart(4, '0') + "@s.whatsapp.net"
            slots += senderColorIndex(id)
            inks += senderColor(id, SenderScheme.Dark, fallback)
        }
        assertEquals(SENDER_COLOR_SLOTS, slots.size)
        assertEquals(SENDER_COLOR_SLOTS, inks.size)
    }
}
