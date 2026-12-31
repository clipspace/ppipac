package dev.halo.newdesign.ui.theme

import android.provider.Settings
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// Design tokens — same roles as web/css/tokens.css, expressed as Compose colours.
object HaloColors {
    val Cobalt = Color(0xFF2F5BFF)
    val CobaltPressed = Color(0xFF2347D8)
    val CobaltWash = Color(0xFFE8EDFF)
    val CobaltDark = Color(0xFF7F97FF)
    val CobaltWashDark = Color(0xFF1B2444)
    val Ink = Color(0xFF0F172A)
    val InkDark = Color(0xFFE9EDF4)
    val Heart = Color(0xFFE0245E)
    val Online = Color(0xFF12A56A)
    val AvatarBgs = listOf(
        Color(0xFFDBE4FF), Color(0xFFD6F3E7), Color(0xFFFFE4CC),
        Color(0xFFF1DCFF), Color(0xFFFFE0E6), Color(0xFFD8F0FF),
    )
    val AvatarInks = listOf(
        Color(0xFF1D3BB8), Color(0xFF0C6B48), Color(0xFF8A4307),
        Color(0xFF6724A3), Color(0xFF9C1F3C), Color(0xFF0B5A86),
    )
}

private val LightScheme = lightColorScheme(
    primary = HaloColors.Cobalt,
    onPrimary = Color.White,
    primaryContainer = HaloColors.CobaltWash,
    onPrimaryContainer = Color(0xFF14266E),
    background = Color(0xFFF1F3F6),
    onBackground = HaloColors.Ink,
    surface = Color.White,
    onSurface = HaloColors.Ink,
    surfaceVariant = Color(0xFFF7F8FA),
    onSurfaceVariant = Color(0xFF5F6B7D),
    outline = Color(0xFFCBD2DC),
    outlineVariant = Color(0xFFE2E6EC),
    secondaryContainer = Color(0xFFECECFF),
    onSecondaryContainer = Color(0xFF1D1B4F),
    error = Color(0xFFC62F45),
)

private val DarkScheme = darkColorScheme(
    primary = HaloColors.CobaltDark,
    onPrimary = Color(0xFF0B1020),
    primaryContainer = HaloColors.CobaltWashDark,
    onPrimaryContainer = Color(0xFFDCE2FF),
    background = Color(0xFF0D1015),
    onBackground = HaloColors.InkDark,
    surface = Color(0xFF151A22),
    onSurface = HaloColors.InkDark,
    surfaceVariant = Color(0xFF1B212B),
    onSurfaceVariant = Color(0xFF94A0B2),
    outline = Color(0xFF374252),
    outlineVariant = Color(0xFF262E3A),
    secondaryContainer = Color(0xFF2A2F55),
    onSecondaryContainer = Color(0xFFE3E5FF),
    error = Color(0xFFFF7A8C),
)

private val HaloTypography = Typography().let { base ->
    base.copy(
        headlineLarge = base.headlineLarge.copy(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Bold, fontSize = 28.sp, letterSpacing = (-0.5).sp),
        titleLarge = base.titleLarge.copy(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Bold, fontSize = 22.sp, letterSpacing = (-0.3).sp),
        titleMedium = base.titleMedium.copy(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 16.sp),
        bodyLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 21.sp),
        bodyMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 18.sp),
        labelMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 12.sp),
        labelSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 11.sp),
    )
}

@Composable
fun HaloTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkScheme else LightScheme,
        typography = HaloTypography,
        content = content,
    )
}

/** Reads Android's animator duration scale; 0 means the user asked for reduced motion. */
@Composable
fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember {
        runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        }.getOrDefault(false)
    }
}
