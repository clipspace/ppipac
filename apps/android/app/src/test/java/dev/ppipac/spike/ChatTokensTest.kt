package dev.ppipac.spike

import dev.ppipac.spike.ui.PPIPAC_BUBBLE_TOKENS
import dev.ppipac.spike.ui.PPIPAC_VARIANT
import dev.ppipac.spike.ui.SeparatorStyle
import dev.ppipac.spike.ui.SystemRowDecision
import dev.ppipac.spike.ui.bubbleFrame
import dev.ppipac.spike.ui.bubbleLinkInk
import dev.ppipac.spike.ui.bubbleMetaInk
import dev.ppipac.spike.ui.bubbleTextInk
import dev.ppipac.spike.ui.bubbleWallColor
import dev.ppipac.spike.ui.systemRowDecision
import dev.ppipac.spike.ui.tickInk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The ppipac bubble tokens and separator/system-notice rules from RN. */
class ChatTokensTest {

    @Test
    fun ppipacBubbleTokensMatchTheAppearanceSpec() {
        val tokens = PPIPAC_BUBBLE_TOKENS
        assertEquals(16, tokens.bubbleRadius)
        assertEquals(4, tokens.tailRadius)
        assertEquals(11, tokens.padX)
        assertEquals(8, tokens.padY)
        assertEquals(10, tokens.padBottom)
        // The incoming bubble is the palette's raised surface, not bubbleIn.
        assertEquals("#26231F", tokens.incomingColor)
        assertNotEquals("#1F1D1A", tokens.incomingColor)
        assertEquals("#37302A", tokens.outgoingColor)
        assertEquals("#F2EDE4", tokens.incomingText)
        assertEquals("#F2EDE4", tokens.outgoingText)
        assertEquals("#D9A441", tokens.incomingLink)
        assertEquals("#D9A441", tokens.outgoingLink)
        assertEquals("#A29C92", tokens.incomingMeta)
        assertEquals("#A29C92", tokens.outgoingMeta)
        assertEquals("#D9A441", tokens.senderNameColor)
        assertEquals("#26231F", tokens.chipColor)
        assertEquals("#BDB6AA", tokens.chipText)
        assertEquals("#141312", tokens.wallColor)
    }

    @Test
    fun ppipacVariantDefaultsMatchVariantTs() {
        val variant = PPIPAC_VARIANT
        assertEquals(PPIPAC_BUBBLE_TOKENS.bubbleRadius, variant.bubbleRadius)
        assertEquals(PPIPAC_BUBBLE_TOKENS.tailRadius, variant.bubbleTailRadius)
        assertEquals(82, variant.bubbleMaxWidthPct)
        assertEquals(PPIPAC_BUBBLE_TOKENS.padX, variant.bubblePaddingX)
        assertEquals(PPIPAC_BUBBLE_TOKENS.padY, variant.bubblePaddingTop)
        assertEquals(PPIPAC_BUBBLE_TOKENS.padBottom, variant.bubblePaddingBottom)
        assertEquals(22, variant.bubbleLineHeight)
        assertEquals(false, variant.tickRead)
        assertEquals(false, variant.metaEveryBubble)
        assertEquals(SeparatorStyle.Rules, variant.separatorStyle)
        assertEquals(false, variant.chatWallpaper)
    }

    @Test
    fun bubbleFrameUsesTheTokenGeometry() {
        val frame = bubbleFrame(PPIPAC_BUBBLE_TOKENS, PPIPAC_VARIANT)
        assertEquals(11, frame.paddingHorizontal)
        assertEquals(8, frame.paddingTop)
        assertEquals(10, frame.paddingBottom)
        assertEquals(16, frame.borderRadius)
        assertEquals(82, frame.maxWidthPercent)
        assertEquals(22, frame.lineHeight)
    }

    @Test
    fun bubbleInksFollowTheSide() {
        val tokens = PPIPAC_BUBBLE_TOKENS
        assertEquals("#F2EDE4", bubbleTextInk(tokens, outgoing = false))
        assertEquals("#F2EDE4", bubbleTextInk(tokens, outgoing = true))
        assertEquals("#A29C92", bubbleMetaInk(tokens, outgoing = false))
        assertEquals("#A29C92", bubbleMetaInk(tokens, outgoing = true))
        assertEquals("#D9A441", bubbleLinkInk(tokens, outgoing = false))
        assertEquals("#D9A441", bubbleLinkInk(tokens, outgoing = true))
    }

    @Test
    fun tickInkIsAccentForPpipacAndBlueForReadModes() {
        assertEquals(
            "#D9A441",
            tickInk(PPIPAC_VARIANT, accent = "#D9A441", readBlue = "#53BDEB"),
        )
        assertEquals(
            "#53BDEB",
            tickInk(
                PPIPAC_VARIANT.copy(tickRead = true),
                accent = "#D9A441",
                readBlue = "#53BDEB",
            ),
        )
    }

    @Test
    fun ppipacWallIsOpaqueGroundAndWallpaperModeIsTransparent() {
        assertEquals("#141312", bubbleWallColor(PPIPAC_BUBBLE_TOKENS, PPIPAC_VARIANT))
        assertEquals(
            "transparent",
            bubbleWallColor(
                PPIPAC_BUBBLE_TOKENS,
                PPIPAC_VARIANT.copy(chatWallpaper = true),
            ),
        )
    }

    @Test
    fun unavailableViewOnceStubSystemRowFallsThroughToTheMediaCard() {
        assertEquals(
            SystemRowDecision.NotSystem,
            systemRowDecision(
                kind = "system",
                text = "View-once media",
                hasMedia = false,
                time = "10:42",
                unavailableViewOnceStub = true,
                unavailableMedia = true,
            ),
        )
        val notice = systemRowDecision(
            kind = "system",
            text = "View-once media",
            hasMedia = false,
            time = "10:42",
            unavailableViewOnceStub = true,
            unavailableMedia = false,
        )
        assertTrue(notice is SystemRowDecision.Notice)
    }

    @Test
    fun systemRowShowsTheNoticeWithTime() {
        val decision = systemRowDecision("system", "Anna joined", false, "10:42")
        assertTrue(decision is SystemRowDecision.Notice)
        assertEquals("Anna joined · 10:42", (decision as SystemRowDecision.Notice).text)
    }

    @Test
    fun systemRowSkipsEmptyAndReactionOnlyNoise() {
        assertEquals(
            SystemRowDecision.Skip,
            systemRowDecision("system", null, false, "10:42"),
        )
        assertEquals(
            SystemRowDecision.Skip,
            systemRowDecision("system", "", false, "10:42"),
        )
        assertEquals(
            SystemRowDecision.Skip,
            systemRowDecision("system", "👍", false, "10:42"),
        )
    }

    @Test
    fun whatsappPlaceholderWithoutMediaIsAWaitNotice() {
        val decision = systemRowDecision(
            kind = "text",
            text = "Waiting for this message. This may take a while.",
            hasMedia = false,
            time = "10:42",
        )
        assertTrue(decision is SystemRowDecision.Notice)
        assertEquals(
            "A message hasn’t arrived from WhatsApp · 10:42",
            (decision as SystemRowDecision.Notice).text,
        )
    }

    @Test
    fun placeholderTextWithMediaOrNormalTextStaysAMessage() {
        assertEquals(
            SystemRowDecision.NotSystem,
            systemRowDecision(
                kind = "text",
                text = "Waiting for this message. This may take a while.",
                hasMedia = true,
                time = "10:42",
            ),
        )
        assertEquals(
            SystemRowDecision.NotSystem,
            systemRowDecision("text", "hello", false, "10:42"),
        )
        // The system branch runs before the placeholder branch, as RN.
        val system = systemRowDecision(
            "system",
            "Waiting for this message. This may take a while.",
            false,
            "10:42",
        )
        assertTrue(system is SystemRowDecision.Notice)
        assertEquals(
            "Waiting for this message. This may take a while. · 10:42",
            (system as SystemRowDecision.Notice).text,
        )
    }
}
