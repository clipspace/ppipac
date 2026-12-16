package dev.ppipac.spike.data

/**
 * Emoji-only messages, from `isEmojiOnly`/`emojiOnlyBackground` in
 * `lib/appearance-choices.ts`.
 *
 * An emoji-only bubble keeps its box, padding and radius but drops its fill,
 * so the emoji sits directly on the wall. The ranges are the RN list: the
 * emoji blocks plus the BMP symbols that are drawn as emoji (the RN bundle
 * cannot rely on a `\p{Extended_Pictographic}` escape on Hermes).
 */
private val EMOJI_RANGES = listOf(
    0x00a9..0x00a9, // ©
    0x00ae..0x00ae, // ®
    0x203c..0x203c, // ‼
    0x2049..0x2049, // ⁉
    0x2122..0x2122, // ™
    0x2139..0x2139, // ℹ
    0x2194..0x21aa, // arrows drawn as emoji
    0x231a..0x23ff, // watch, hourglass, media keys
    0x24c2..0x24c2, // Ⓜ
    0x25aa..0x25fe, // geometric shapes
    0x2600..0x27bf, // misc symbols, weather, dingbats
    0x2934..0x2935,
    0x2b05..0x2b55, // big arrows and ⭕
    0x3030..0x3030,
    0x303d..0x303d,
    0x3297..0x3297,
    0x3299..0x3299,
    0x1f000..0x1faff, // faces, flags, skin tones, symbols
)

/** Marks that glue or restyle a base: VS15/16, ZWJ, keycap, skin, tag chars. */
private val EMOJI_MODIFIERS = setOf(0xfe0e, 0xfe0f, 0x200d, 0x20e3)
private val KEYCAP_BASES = setOf<Int>('#'.code, '*'.code) + ('0'.code..'9'.code)

private fun isEmojiBase(codePoint: Int): Boolean =
    EMOJI_RANGES.any { codePoint in it }

private fun isEmojiModifier(codePoint: Int): Boolean =
    codePoint in EMOJI_MODIFIERS ||
        codePoint in 0x1f3fb..0x1f3ff || // Fitzpatrick skin tones
        codePoint in 0xe0020..0xe007f // tag characters a subdivision flag uses

/** JavaScript's `\s`, the set the RN check skips and trims. */
private fun isWhitespace(codePoint: Int): Boolean =
    codePoint in 0x09..0x0d ||
        codePoint == 0x20 || codePoint == 0xa0 || codePoint == 0x1680 ||
        codePoint in 0x2000..0x200a ||
        codePoint == 0x2028 || codePoint == 0x2029 || codePoint == 0x202f ||
        codePoint == 0x205f || codePoint == 0x3000 || codePoint == 0xfeff

/**
 * Whether a message is nothing but emoji (and the marks around them). Text,
 * digits and punctuation make it false; a keycap such as `1️⃣` is an emoji
 * because of its enclosing mark, not because it starts with a digit.
 */
internal fun isEmojiOnly(text: String?): Boolean {
    if (text.isNullOrEmpty()) return false
    val all = text.codePoints().toArray()
    var start = 0
    var end = all.size
    while (start < end && isWhitespace(all[start])) start++
    while (end > start && isWhitespace(all[end - 1])) end--
    if (start == end) return false
    val keycap = (start until end).any { all[it] == 0x20e3 }
    var base = false
    for (index in start until end) {
        val codePoint = all[index]
        if (isWhitespace(codePoint)) continue
        if (isEmojiBase(codePoint)) {
            base = true
            continue
        }
        if (isEmojiModifier(codePoint)) continue
        if (keycap && codePoint in KEYCAP_BASES) continue
        return false
    }
    return base || keycap
}

/**
 * Whether the bubble behind one message should be painted. `enabled` is the
 * user's preference (default on): on, an emoji-only message sits directly on
 * the wall; off, every message keeps its bubble. The toggle is row 34; the
 * port draws ppipac's default.
 */
internal fun emojiOnlyBackground(text: String?, enabled: Boolean = true): Boolean =
    if (enabled) !isEmojiOnly(text) else true
