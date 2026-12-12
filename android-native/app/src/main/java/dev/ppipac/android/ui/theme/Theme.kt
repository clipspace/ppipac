//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ppipac.android.R

/**
 * The ppipac visual system: warm graphite ground, cream text, one brass signal.
 * Values mirror apps/mobile/lib/theme.ts so the native client reads as the same
 * product rather than a reskin.
 */
object PpipacPalette {
    val ground = Color(0xFF141312)
    val sunk = Color(0xFF0E0D0C)
    val surface = Color(0xFF1A1917)
    val raised = Color(0xFF26231F)
    val bubbleIn = Color(0xFF1F1D1A)
    val bubbleOut = Color(0xFF37302A)
    val text = Color(0xFFF2EDE4)
    val muted = Color(0xFFA29C92)
    val mutedStrong = Color(0xFFBDB6AA)
    val rule = Color(0x14FFFFFF)
    val ruleStrong = Color(0x29FFFFFF)
    val edge = Color(0xFF4A4540)
    val accent = Color(0xFFD9A441)
    val accentInk = Color(0xFF171512)
    val accentDim = Color(0xFF8A6A2B)
    val danger = Color(0xFFE8897D)
    val success = Color(0xFF93C0A3)
    val highlight = Color(0x14D9A441)
}

val InstrumentSans = FontFamily(
    Font(R.font.instrument_sans, FontWeight.Normal),
    Font(R.font.instrument_sans, FontWeight.Medium),
    Font(R.font.instrument_sans, FontWeight.SemiBold),
    Font(R.font.instrument_sans, FontWeight.Bold),
)

val BricolageGrotesque = FontFamily(
    Font(R.font.bricolage_grotesque, FontWeight.Normal),
    Font(R.font.bricolage_grotesque, FontWeight.SemiBold),
    Font(R.font.bricolage_grotesque, FontWeight.Bold),
)

private val colors = darkColorScheme(
    primary = PpipacPalette.accent,
    onPrimary = PpipacPalette.accentInk,
    primaryContainer = PpipacPalette.raised,
    onPrimaryContainer = PpipacPalette.text,
    secondary = PpipacPalette.mutedStrong,
    onSecondary = PpipacPalette.accentInk,
    tertiary = PpipacPalette.accentDim,
    background = PpipacPalette.ground,
    onBackground = PpipacPalette.text,
    surface = PpipacPalette.surface,
    onSurface = PpipacPalette.text,
    surfaceVariant = PpipacPalette.raised,
    onSurfaceVariant = PpipacPalette.muted,
    outline = PpipacPalette.edge,
    outlineVariant = PpipacPalette.ruleStrong,
    error = PpipacPalette.danger,
    onError = PpipacPalette.accentInk,
    scrim = Color(0xB80B0A09),
)

private val typography = Typography(
    displayLarge = TextStyle(
        fontFamily = BricolageGrotesque,
        fontWeight = FontWeight.SemiBold,
        fontSize = 34.sp,
        lineHeight = 38.sp,
        letterSpacing = (-0.6).sp,
    ),
    headlineMedium = TextStyle(
        fontFamily = BricolageGrotesque,
        fontWeight = FontWeight.SemiBold,
        fontSize = 26.sp,
        lineHeight = 31.sp,
        letterSpacing = (-0.3).sp,
    ),
    titleLarge = TextStyle(
        fontFamily = BricolageGrotesque,
        fontWeight = FontWeight.SemiBold,
        fontSize = 20.sp,
        lineHeight = 25.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 21.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 23.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.Normal,
        fontSize = 15.sp,
        lineHeight = 21.sp,
    ),
    bodySmall = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.Normal,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    ),
    labelLarge = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 18.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
    ),
    labelSmall = TextStyle(
        fontFamily = InstrumentSans,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 14.sp,
        letterSpacing = 0.3.sp,
    ),
)

private val shapes = Shapes(
    extraSmall = RoundedCornerShape(4.dp),
    small = RoundedCornerShape(6.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(22.dp),
)

@Composable
fun PpipacTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = colors,
        typography = typography,
        shapes = shapes,
        content = content,
    )
}
