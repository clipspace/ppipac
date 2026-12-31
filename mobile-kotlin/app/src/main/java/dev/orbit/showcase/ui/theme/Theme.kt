package dev.orbit.showcase.ui.theme

import android.provider.Settings
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import android.os.SystemClock
import dev.orbit.showcase.R
import dev.orbit.showcase.data.ThemeMode

@Immutable
data class OrbitColors(
    val isDark: Boolean,
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val surface3: Color,
    val text: Color,
    val text2: Color,
    val text3: Color,
    val hairline: Color,
    val outline: Color,
    /** Fill colour for cobalt actions (buttons, badges, outgoing bubbles). */
    val cobalt: Color,
    val cobaltPressed: Color,
    val onCobalt: Color,
    /** Text/icon cobalt (dark mode uses #7FA3FF). */
    val cobaltText: Color,
    val cobaltTint: Color,
    val cobaltTintText: Color,
    val emerald: Color,
    val danger: Color,
    val dangerFill: Color,
    val scrim: Color,
    val backdrop: Color,
    val glassFill: Color,
    val glassFallback: Color,
    val inverseBg: Color,
    val inverseText: Color,
    val shadowE1: Color,
    val shadowE2: Color,
    val storyGradient: List<Color>,
    val avatarTones: List<Color>,
)

private val AvatarTones = listOf(
    Color(0xFF2F5D62), Color(0xFF7A4E3A), Color(0xFF4E4F9A),
    Color(0xFF8A5A2B), Color(0xFF3F6B4A), Color(0xFF5B4B6E),
)

val PorcelainColors = OrbitColors(
    isDark = false,
    bg = Color(0xFFF5F6F8),
    surface = Color(0xFFFFFFFF),
    surface2 = Color(0xFFECEFF4),
    surface3 = Color(0xFFE4E8EE),
    text = Color(0xFF101318),
    text2 = Color(0xFF4B5563),
    text3 = Color(0xFF5F6979),
    hairline = Color(0xFFE3E7ED),
    outline = Color(0xFF7A8494),
    cobalt = Color(0xFF2457F5),
    cobaltPressed = Color(0xFF1B46D1),
    onCobalt = Color(0xFFFFFFFF),
    cobaltText = Color(0xFF2457F5),
    cobaltTint = Color(0xFFE8EEFF),
    cobaltTintText = Color(0xFF1E46C7),
    emerald = Color(0xFF15803D),
    danger = Color(0xFFB82318),
    dangerFill = Color(0xFFD92D20),
    scrim = Color(0x8C0A0B0D),
    backdrop = Color(0xFF0A0B0D),
    glassFill = Color(0xB8FFFFFF),
    glassFallback = Color(0xF5FFFFFF),
    inverseBg = Color(0xFF101318),
    inverseText = Color(0xFFF5F6F8),
    shadowE1 = Color(0x1A101318),
    shadowE2 = Color(0x29101318),
    storyGradient = listOf(Color(0xFF2457F5), Color(0xFF38BDF8)),
    avatarTones = AvatarTones,
)

val GraphiteColors = OrbitColors(
    isDark = true,
    bg = Color(0xFF0E1116),
    surface = Color(0xFF151A21),
    surface2 = Color(0xFF1E252F),
    surface3 = Color(0xFF232B36),
    text = Color(0xFFF3F5F8),
    text2 = Color(0xFFA7B0BD),
    text3 = Color(0xFF7F8A99),
    hairline = Color(0xFF27303C),
    outline = Color(0xFF6B7889),
    cobalt = Color(0xFF2F5CF0),
    cobaltPressed = Color(0xFF244AD6),
    onCobalt = Color(0xFFFFFFFF),
    cobaltText = Color(0xFF7FA3FF),
    cobaltTint = Color(0xFF1A2745),
    cobaltTintText = Color(0xFF9DB8FF),
    emerald = Color(0xFF34D399),
    danger = Color(0xFFFCA5A5),
    dangerFill = Color(0xFFD92D20),
    scrim = Color(0x8C0A0B0D),
    backdrop = Color(0xFF0A0B0D),
    glassFill = Color(0xB8151A21),
    glassFallback = Color(0xF5151A21),
    inverseBg = Color(0xFFF3F5F8),
    inverseText = Color(0xFF0E1116),
    shadowE1 = Color(0x73000000),
    shadowE2 = Color(0x8C000000),
    storyGradient = listOf(Color(0xFF2457F5), Color(0xFF38BDF8)),
    avatarTones = AvatarTones,
)

/** Spacing scale (dp): 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 56. */
object Space {
    val xxs: Dp = 2.dp
    val xs: Dp = 4.dp
    val xs2: Dp = 6.dp
    val sm: Dp = 8.dp
    val md: Dp = 12.dp
    val lg: Dp = 16.dp
    val xl: Dp = 20.dp
    val xxl: Dp = 24.dp
    val xxxl: Dp = 32.dp
    val huge: Dp = 40.dp
    val giant: Dp = 56.dp
    val gutterCompact: Dp = 16.dp
    val gutterMedium: Dp = 24.dp
    val gutterExpanded: Dp = 32.dp
    val hit: Dp = 48.dp
    val feedMax: Dp = 600.dp
    val messageMax: Dp = 560.dp
}

/** Only these 8 radii exist in the design system. */
object OrbitShapes {
    val tail = RoundedCornerShape(4.dp)
    val small = RoundedCornerShape(8.dp)
    val poll = RoundedCornerShape(12.dp)
    val control = RoundedCornerShape(14.dp)
    val media = RoundedCornerShape(16.dp)
    val bubble = RoundedCornerShape(20.dp)
    val dialog = RoundedCornerShape(24.dp)
    val sheet = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)
    val sheetFull = RoundedCornerShape(28.dp)
    val pill = RoundedCornerShape(999.dp)

    fun bubble(mine: Boolean, tailCorner: Boolean): RoundedCornerShape = when {
        !tailCorner -> RoundedCornerShape(20.dp)
        mine -> RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 20.dp, bottomEnd = 4.dp)
        else -> RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 4.dp, bottomEnd = 20.dp)
    }
}

/** Motion tokens; every spring snaps to tween(0) when reduced motion is on. */
object OrbitMotion {
    val standard = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
    val exit = CubicBezierEasing(0.4f, 0f, 1f, 1f)

    fun <T> d3(reduced: Boolean): FiniteAnimationSpec<T> =
        if (reduced) tween(0) else spring(dampingRatio = 0.9f, stiffness = 700f)

    fun <T> d4(reduced: Boolean): FiniteAnimationSpec<T> =
        if (reduced) tween(0) else spring(dampingRatio = 0.82f, stiffness = 420f)

    fun <T> d5(reduced: Boolean): FiniteAnimationSpec<T> =
        if (reduced) tween(0) else spring(dampingRatio = 0.82f, stiffness = 420f)

    fun <T> detent(reduced: Boolean): FiniteAnimationSpec<T> = tween(if (reduced) 0 else 280, easing = standard)
    fun <T> d2(reduced: Boolean): FiniteAnimationSpec<T> = tween(if (reduced) 0 else 160, easing = standard)
    fun <T> d4Tween(reduced: Boolean): FiniteAnimationSpec<T> = tween(if (reduced) 0 else 320, easing = standard)
    fun <T> exitTween(reduced: Boolean): FiniteAnimationSpec<T> = tween(if (reduced) 0 else 180, easing = exit)
    fun <T> reducedFade(reduced: Boolean, ms: Int = 120): FiniteAnimationSpec<T> =
        tween(if (reduced) 0 else ms, easing = standard)

    fun <T> snap(reduced: Boolean): FiniteAnimationSpec<T> =
        if (reduced) tween(0) else spring(dampingRatio = 0.9f, stiffness = 700f)
}

private val OnestFamily = FontFamily(
    Font(R.font.onest_regular, FontWeight.Normal),
    Font(R.font.onest_medium, FontWeight.Medium),
    Font(R.font.onest_semibold, FontWeight.SemiBold),
    Font(R.font.onest_bold, FontWeight.Bold),
)

private val SoraFamily = FontFamily(
    Font(R.font.sora_semibold, FontWeight.SemiBold),
    Font(R.font.sora_bold, FontWeight.Bold),
)

private fun orbitStyle(
    family: FontFamily,
    weight: FontWeight,
    size: Int,
    line: Int,
    trackingEm: Float = 0f,
    tabular: Boolean = false,
) = TextStyle(
    fontFamily = family,
    fontWeight = weight,
    fontSize = size.sp,
    lineHeight = line.sp,
    letterSpacing = (size * trackingEm).sp,
    fontFeatureSettings = if (tabular) "tnum" else null,
    platformStyle = PlatformTextStyle(includeFontPadding = false),
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
)

/** 9-size scale: 34, 26, 22, 20, 17, 15, 14, 13, 12. Nothing below 12. */
@Immutable
data class OrbitType(
    val display: TextStyle = orbitStyle(SoraFamily, FontWeight.Bold, 34, 40, -0.02f),
    val headline: TextStyle = orbitStyle(SoraFamily, FontWeight.SemiBold, 26, 32, -0.015f),
    val wordmark: TextStyle = orbitStyle(SoraFamily, FontWeight.Bold, 22, 26, -0.02f),
    val title: TextStyle = orbitStyle(OnestFamily, FontWeight.SemiBold, 20, 26, -0.015f),
    val titleSm: TextStyle = orbitStyle(OnestFamily, FontWeight.SemiBold, 17, 24, -0.015f),
    val body: TextStyle = orbitStyle(OnestFamily, FontWeight.Normal, 15, 21),
    val bodyMedium: TextStyle = orbitStyle(OnestFamily, FontWeight.Medium, 15, 21),
    val bodySm: TextStyle = orbitStyle(OnestFamily, FontWeight.Normal, 14, 20),
    val label: TextStyle = orbitStyle(OnestFamily, FontWeight.Medium, 15, 21),
    val meta: TextStyle = orbitStyle(OnestFamily, FontWeight.Normal, 13, 18),
    val metaMedium: TextStyle = orbitStyle(OnestFamily, FontWeight.SemiBold, 13, 18),
    val caption: TextStyle = orbitStyle(OnestFamily, FontWeight.Medium, 12, 16),
    val captionBold: TextStyle = orbitStyle(OnestFamily, FontWeight.Bold, 12, 16),
    val button: TextStyle = orbitStyle(OnestFamily, FontWeight.SemiBold, 15, 21),
) {
    fun tabular(style: TextStyle): TextStyle = style.copy(fontFeatureSettings = "tnum")
}

private val OrbitTypography = Typography(
    displayLarge = OrbitType().display,
    headlineLarge = OrbitType().headline,
    headlineMedium = OrbitType().title,
    titleLarge = OrbitType().title,
    titleMedium = OrbitType().titleSm,
    bodyLarge = OrbitType().body,
    bodyMedium = OrbitType().bodySm,
    labelLarge = OrbitType().button,
    labelMedium = OrbitType().caption,
    labelSmall = OrbitType().caption,
)

private fun orbitMaterialColors(c: OrbitColors) = if (c.isDark) {
    darkColorScheme(
        primary = c.cobalt, onPrimary = c.onCobalt, primaryContainer = c.cobaltTint, onPrimaryContainer = c.cobaltTintText,
        secondary = c.cobaltText, onSecondary = c.onCobalt, background = c.bg, onBackground = c.text,
        surface = c.surface, onSurface = c.text, surfaceVariant = c.surface2, onSurfaceVariant = c.text2,
        outline = c.outline, outlineVariant = c.hairline, error = c.danger, onError = c.onCobalt,
        scrim = c.scrim, surfaceContainer = c.surface, surfaceContainerHigh = c.surface2,
    )
} else {
    lightColorScheme(
        primary = c.cobalt, onPrimary = c.onCobalt, primaryContainer = c.cobaltTint, onPrimaryContainer = c.cobaltTintText,
        secondary = c.cobaltText, onSecondary = c.onCobalt, background = c.bg, onBackground = c.text,
        surface = c.surface, onSurface = c.text, surfaceVariant = c.surface2, onSurfaceVariant = c.text2,
        outline = c.outline, outlineVariant = c.hairline, error = c.danger, onError = c.onCobalt,
        scrim = c.scrim, surfaceContainer = c.surface, surfaceContainerHigh = c.surface2,
    )
}

private val OrbitMaterialShapes = Shapes(
    extraSmall = OrbitShapes.small,
    small = OrbitShapes.control,
    medium = OrbitShapes.media,
    large = OrbitShapes.bubble,
    extraLarge = OrbitShapes.sheet,
)

val LocalOrbitColors = staticCompositionLocalOf { PorcelainColors }
val LocalOrbitType = staticCompositionLocalOf { OrbitType() }
val LocalReducedMotion = staticCompositionLocalOf { false }
val LocalOrbitDark = staticCompositionLocalOf { false }
val LocalOrbitDataSaver = staticCompositionLocalOf { false }

object Orbit {
    val colors: OrbitColors @Composable get() = LocalOrbitColors.current
    val type: OrbitType @Composable get() = LocalOrbitType.current
    val reducedMotion: Boolean @Composable get() = LocalReducedMotion.current
    val isDark: Boolean @Composable get() = LocalOrbitDark.current
    /** True when the user enabled Data saver or Android's system Data Saver is active. */
    val dataSaver: Boolean @Composable get() = LocalOrbitDataSaver.current
}

@Composable
fun OrbitTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    reducedMotion: Boolean = false,
    dataSaver: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colors = if (darkTheme) GraphiteColors else PorcelainColors
    val type = remember { OrbitType() }
    CompositionLocalProvider(
        LocalOrbitColors provides colors,
        LocalOrbitType provides type,
        LocalReducedMotion provides reducedMotion,
        LocalOrbitDark provides darkTheme,
        LocalOrbitDataSaver provides dataSaver,
    ) {
        MaterialTheme(
            colorScheme = orbitMaterialColors(colors),
            typography = OrbitTypography,
            shapes = OrbitMaterialShapes,
            content = content,
        )
    }
}

/** Reads Android's animator duration scale; 0 means the user asked for reduced motion. */
@Composable
fun rememberSystemReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        }.getOrDefault(false)
    }
}

@Composable
fun isSystemDark(): Boolean = isSystemInDarkTheme()

/** Reads Android's system Data Saver without any runtime permission (ACCESS_NETWORK_STATE is normal). */
@Composable
fun rememberSystemDataSaver(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        runCatching {
            val cm = context.getSystemService(android.net.ConnectivityManager::class.java)
            cm != null && cm.restrictBackgroundStatus == android.net.ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED
        }.getOrDefault(false)
    }
}

fun resolveDark(mode: ThemeMode, systemDark: Boolean): Boolean = when (mode) {
    ThemeMode.SYSTEM -> systemDark
    ThemeMode.LIGHT -> false
    ThemeMode.DARK -> true
}

/** Haptic wrapper: light tick, medium, confirm; throttled to ≥80ms apart. */
class OrbitHaptics internal constructor(
    private val perform: (HapticFeedbackType) -> Unit,
    private val enabled: Boolean,
) {
    private var lastAt = 0L

    private fun fire(type: HapticFeedbackType) {
        if (!enabled) return
        val now = SystemClock.uptimeMillis()
        if (now - lastAt < 80L) return
        lastAt = now
        perform(type)
    }

    fun tick() = fire(HapticFeedbackType.TextHandleMove)
    fun medium() = fire(HapticFeedbackType.LongPress)
    fun confirm() = fire(HapticFeedbackType.Confirm)
}

@Composable
fun rememberOrbitHaptics(enabled: Boolean = true): OrbitHaptics {
    val haptic = LocalHapticFeedback.current
    return remember(haptic, enabled) {
        OrbitHaptics(perform = { haptic.performHapticFeedback(it) }, enabled = enabled)
    }
}
