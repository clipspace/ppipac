package dev.ppipac.spike

import dev.ppipac.spike.data.emojiOnlyBackground
import dev.ppipac.spike.data.isEmojiOnly
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The emoji-only rule from `lib/appearance-choices.ts`. */
class EmojiTest {

    @Test
    fun plainTextIsNotAnEmoji() {
        assertFalse(isEmojiOnly("ahoj"))
        assertFalse(isEmojiOnly("😀 hello"))
        assertFalse(isEmojiOnly("1"))
        assertFalse(isEmojiOnly("#"))
        assertFalse(isEmojiOnly("!"))
    }

    @Test
    fun emptyOrBlankIsNotAnEmoji() {
        assertFalse(isEmojiOnly(null))
        assertFalse(isEmojiOnly(""))
        assertFalse(isEmojiOnly("   "))
    }

    @Test
    fun oneEmojiIsEnough() {
        assertTrue(isEmojiOnly("😀"))
        assertTrue(isEmojiOnly("🎉"))
        assertTrue(isEmojiOnly("©"))
        assertTrue(isEmojiOnly("❤"))
    }

    @Test
    fun modifiersGlueToTheirBase() {
        assertTrue(isEmojiOnly("❤️")) // variation selector
        assertTrue(isEmojiOnly("👍🏽")) // skin tone
        assertTrue(isEmojiOnly("👨‍👩‍👧")) // zero-width joiner
        assertTrue(isEmojiOnly("🏴󠁧󠁢󠁥󠁮󠁧󠁿")) // tag characters
    }

    @Test
    fun aKeycapIsAnEmojiBecauseOfItsMark() {
        assertTrue(isEmojiOnly("1️⃣"))
        assertTrue(isEmojiOnly("#️⃣"))
        // The digit alone is text: the keycap check needs the enclosing mark.
        assertFalse(isEmojiOnly("1"))
    }

    @Test
    fun whitespaceBetweenEmojiIsIgnored() {
        assertTrue(isEmojiOnly("😀 🎉"))
        assertTrue(isEmojiOnly("  😀  "))
        assertTrue(isEmojiOnly("\u00a0😀"))
    }

    @Test
    fun thePreferenceCanKeepEveryFill() {
        // Default on: an emoji-only message drops the fill, text keeps it.
        assertFalse(emojiOnlyBackground("😀", enabled = true))
        assertTrue(emojiOnlyBackground("ahoj", enabled = true))
        assertTrue(emojiOnlyBackground(null, enabled = true))
        // Off: every message keeps its bubble, emoji or not.
        assertTrue(emojiOnlyBackground("😀", enabled = false))
        assertTrue(emojiOnlyBackground("ahoj", enabled = false))
    }
}
