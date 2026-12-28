package dev.ppipac.spike.ui

import dev.ppipac.spike.data.isReactionOnlyText
import dev.ppipac.spike.data.isWhatsAppPlaceholder

/**
 * Bubble ink and geometry tokens plus the mode's separator shape, from
 * `lib/appearance.ts` (the `ppipac` bubble block), `lib/variant.ts` and
 * `lib/variant-style.ts`. Pure values: `ChatScreen` reads them and draws.
 *
 * The port is still fixed to the dark ppipac look (row 34 owns appearance
 * modes), so these are the tokens `theme.ts` resolves for `ppipac` in the dark
 * scheme: the user palette `graphite`, `chat.wallpaper` false, separator rules.
 */

enum class SeparatorStyle { Rules, Chip, Text }

data class BubbleTokens(
    val bubbleRadius: Int,
    val tailRadius: Int,
    val padX: Int,
    val padY: Int,
    val padBottom: Int,
    val incomingColor: String,
    val outgoingColor: String,
    val incomingText: String,
    val outgoingText: String,
    val incomingLink: String,
    val outgoingLink: String,
    val incomingMeta: String,
    val outgoingMeta: String,
    val senderNameColor: String,
    val chipColor: String,
    val chipText: String,
    val wallColor: String,
)

data class BubbleFrame(
    val paddingHorizontal: Int,
    val paddingTop: Int,
    val paddingBottom: Int,
    val borderRadius: Int,
    val maxWidthPercent: Int,
    val lineHeight: Int,
)

/** The `Variant` keys the chat thread reads, resolved for ppipac. */
data class ChatVariant(
    val bubbleRadius: Int,
    val bubbleTailRadius: Int,
    val bubbleMaxWidthPct: Int,
    val bubblePaddingX: Int,
    val bubblePaddingTop: Int,
    val bubblePaddingBottom: Int,
    val bubbleLineHeight: Int,
    /** `meta.tickColor`: ppipac's accent (`read` is WhatsApp's blue). */
    val tickRead: Boolean,
    /** `meta.everyBubble`: ppipac stamps only the newest row of a group. */
    val metaEveryBubble: Boolean,
    val separatorStyle: SeparatorStyle,
    /** `chat.wallpaper`: ppipac has no wallpaper layer. */
    val chatWallpaper: Boolean,
)

internal val PPIPAC_BUBBLE_TOKENS = BubbleTokens(
    bubbleRadius = 16,
    tailRadius = 4,
    padX = 11,
    padY = 8,
    padBottom = 10,
    incomingColor = "#26231F",
    outgoingColor = "#37302A",
    incomingText = "#F2EDE4",
    outgoingText = "#F2EDE4",
    incomingLink = "#D9A441",
    outgoingLink = "#D9A441",
    incomingMeta = "#A29C92",
    outgoingMeta = "#A29C92",
    senderNameColor = "#D9A441",
    chipColor = "#26231F",
    chipText = "#BDB6AA",
    wallColor = "#141312",
)

internal val PPIPAC_VARIANT = ChatVariant(
    bubbleRadius = PPIPAC_BUBBLE_TOKENS.bubbleRadius,
    bubbleTailRadius = PPIPAC_BUBBLE_TOKENS.tailRadius,
    bubbleMaxWidthPct = 82,
    bubblePaddingX = PPIPAC_BUBBLE_TOKENS.padX,
    bubblePaddingTop = PPIPAC_BUBBLE_TOKENS.padY,
    bubblePaddingBottom = PPIPAC_BUBBLE_TOKENS.padBottom,
    bubbleLineHeight = 22,
    tickRead = false,
    metaEveryBubble = false,
    separatorStyle = SeparatorStyle.Rules,
    chatWallpaper = false,
)

/** The bubble's measured box, from its tokens and the variant (`bubbleFrame`). */
internal fun bubbleFrame(tokens: BubbleTokens, variant: ChatVariant): BubbleFrame =
    BubbleFrame(
        paddingHorizontal = tokens.padX,
        paddingTop = tokens.padY,
        paddingBottom = tokens.padBottom,
        borderRadius = tokens.bubbleRadius,
        maxWidthPercent = variant.bubbleMaxWidthPct,
        lineHeight = variant.bubbleLineHeight,
    )

/** Body ink for one bubble, from its own side of the conversation. */
internal fun bubbleTextInk(tokens: BubbleTokens, outgoing: Boolean): String =
    if (outgoing) tokens.outgoingText else tokens.incomingText

/** Timestamp ink inside a bubble. */
internal fun bubbleMetaInk(tokens: BubbleTokens, outgoing: Boolean): String =
    if (outgoing) tokens.outgoingMeta else tokens.incomingMeta

/** Link ink inside a bubble. */
internal fun bubbleLinkInk(tokens: BubbleTokens, outgoing: Boolean): String =
    if (outgoing) tokens.outgoingLink else tokens.incomingLink

/** Read-receipt ink: ppipac's accent, or WhatsApp's measured blue. */
internal fun tickInk(variant: ChatVariant, accent: String, readBlue: String): String =
    if (variant.tickRead) readBlue else accent

/**
 * The row's wall colour. A wallpapered mode paints transparent so its layer
 * shows through; ppipac paints the opaque palette wall behind every row.
 */
internal fun bubbleWallColor(tokens: BubbleTokens, variant: ChatVariant): String =
    if (variant.chatWallpaper) "transparent" else tokens.wallColor

/** What the thread does with a message before drawing a bubble. */
sealed interface SystemRowDecision {
    /** Draw the centred notice (rules, chip or plain text). */
    data class Notice(val text: String) : SystemRowDecision

    /** A system row with no text or only reaction glyphs: draw nothing. */
    data object Skip : SystemRowDecision

    /** A normal message row. */
    data object NotSystem : SystemRowDecision
}

/**
 * The early system-row branches from `message-row.tsx`:
 *
 * - `kind === "system"` rows are notices; empty or reaction-only copies are
 *   dropped as bridge noise.
 * - A media-less WhatsApp placeholder is a wait, not a bubble.
 */
internal fun systemRowDecision(
    kind: String?,
    text: String?,
    hasMedia: Boolean,
    time: String,
    unavailableViewOnceStub: Boolean = false,
    unavailableMedia: Boolean = false,
): SystemRowDecision {
    if (kind == "system" && !(unavailableViewOnceStub && unavailableMedia)) {
        if (text.isNullOrEmpty() || isReactionOnlyText(text)) {
            return SystemRowDecision.Skip
        }
        return SystemRowDecision.Notice("$text · $time")
    }
    if (!hasMedia && isWhatsAppPlaceholder(text)) {
        return SystemRowDecision.Notice("A message hasn’t arrived from WhatsApp · $time")
    }
    return SystemRowDecision.NotSystem
}
