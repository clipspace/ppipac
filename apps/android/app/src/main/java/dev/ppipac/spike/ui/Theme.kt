//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.spike.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ppipac.spike.R

/**
 * The ppipac visual system, translated from `apps/mobile/lib/palettes.ts`
 * (the "graphite" palette) and `lib/appearance.ts` (the default `ppipac`
 * appearance). One palette, no appearance modes: this spike answers whether
 * Compose can carry the look, not which theme the app ships.
 */
object Ppipac {
    // palette: graphite
    val ground = Color(0xFF141312)
    val sunk = Color(0xFF0E0D0C)
    val surface = Color(0xFF1A1917)
    val raised = Color(0xFF26231F)
    val bubbleIn = Color(0xFF1F1D1A)
    val bubbleOut = Color(0xFF37302A)
    val text = Color(0xFFF2EDE4)
    val muted = Color(0xFFA29C92)
    val mutedStrong = Color(0xFFBDB6AA)
    val edge = Color(0xFF4A4540)
    val accent = Color(0xFFD9A441)
    val accentInk = Color(0xFF171512)
    val danger = Color(0xFFE8897D)
    val success = Color(0xFF93C0A3)
    val skeleton = Color(0x12FFFFFF)

    // rules: #FFFFFF14 / #FFFFFF29, pre-multiplied over `ground`.
    val rule = Color(0x14FFFFFF)
    val ruleStrong = Color(0x29FFFFFF)
    val tintSoft = Color(0x0FFFFFFF)

    // appearance: ppipac bubbles
    val bubbleRadius = 16.dp
    val bubbleTail = 4.dp
}

@OptIn(ExperimentalTextApi::class)
private fun displayFamily() = FontFamily(
    Font(R.font.bricolage_grotesque, FontWeight.Normal, variationSettings = FontVariation.Settings(FontVariation.weight(400))),
    Font(R.font.bricolage_grotesque, FontWeight.Medium, variationSettings = FontVariation.Settings(FontVariation.weight(500))),
    Font(R.font.bricolage_grotesque, FontWeight.SemiBold, variationSettings = FontVariation.Settings(FontVariation.weight(600))),
    Font(R.font.bricolage_grotesque, FontWeight.Bold, variationSettings = FontVariation.Settings(FontVariation.weight(700))),
)

@OptIn(ExperimentalTextApi::class)
private fun uiFamily() = FontFamily(
    Font(R.font.instrument_sans, FontWeight.Normal, variationSettings = FontVariation.Settings(FontVariation.weight(400))),
    Font(R.font.instrument_sans, FontWeight.Medium, variationSettings = FontVariation.Settings(FontVariation.weight(500))),
    Font(R.font.instrument_sans, FontWeight.SemiBold, variationSettings = FontVariation.Settings(FontVariation.weight(600))),
    Font(R.font.instrument_sans, FontWeight.Bold, variationSettings = FontVariation.Settings(FontVariation.weight(700))),
)

/** `type` scale from theme.ts, in sp. */
object Type {
    val micro = 11.sp
    val meta = 13.sp
    val ui = 14.sp
    val body = 15.sp
    val message = 16.sp
    val section = 20.sp
    val title = 26.sp
    val display = 34.sp
}

val display = TextStyle(
    fontFamily = displayFamily(),
    fontWeight = FontWeight.SemiBold,
    fontSize = Type.display,
    lineHeight = Type.display * 1.1f,
    letterSpacing = (-0.6).sp,
)

val uiStyle = TextStyle(
    fontFamily = uiFamily(),
    fontSize = Type.body,
    lineHeight = Type.body * 1.35f,
    color = Ppipac.text,
)

val bubbleCorner = RoundedCornerShape(
    topStart = Ppipac.bubbleRadius,
    topEnd = Ppipac.bubbleRadius,
    bottomEnd = Ppipac.bubbleRadius,
    bottomStart = Ppipac.bubbleRadius,
)

@Composable
fun SpikeTheme(content: @Composable () -> Unit) {
    val colors = darkColorScheme(
        primary = Ppipac.accent,
        onPrimary = Ppipac.accentInk,
        primaryContainer = Ppipac.raised,
        onPrimaryContainer = Ppipac.text,
        secondary = Ppipac.mutedStrong,
        onSecondary = Ppipac.accentInk,
        background = Ppipac.ground,
        onBackground = Ppipac.text,
        surface = Ppipac.ground,
        onSurface = Ppipac.text,
        surfaceVariant = Ppipac.raised,
        onSurfaceVariant = Ppipac.muted,
        surfaceContainer = Ppipac.surface,
        surfaceContainerHigh = Ppipac.raised,
        surfaceContainerLow = Ppipac.surface,
        outline = Ppipac.edge,
        outlineVariant = Ppipac.ruleStrong,
        error = Ppipac.danger,
        onError = Ppipac.accentInk,
    )

    val typography = Typography(
        displayLarge = display,
        headlineSmall = TextStyle(
            fontFamily = displayFamily(),
            fontWeight = FontWeight.SemiBold,
            fontSize = Type.title,
            lineHeight = Type.title * 1.15f,
        ),
        titleMedium = TextStyle(fontFamily = uiFamily(), fontWeight = FontWeight.SemiBold, fontSize = Type.message),
        bodyLarge = uiStyle,
        bodyMedium = uiStyle.copy(fontSize = Type.ui),
        bodySmall = uiStyle.copy(fontSize = Type.meta, color = Ppipac.muted),
        labelLarge = TextStyle(
            fontFamily = uiFamily(),
            fontWeight = FontWeight.SemiBold,
            fontSize = Type.ui,
            letterSpacing = 0.2.sp,
        ),
        labelSmall = TextStyle(
            fontFamily = uiFamily(),
            fontWeight = FontWeight.Medium,
            fontSize = Type.micro,
            letterSpacing = 0.4.sp,
        ),
    )

    MaterialTheme(colorScheme = colors, typography = typography, content = content)
}
