//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.spike.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBars
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Live inset readout. Long-press the "ppipac" title on the connect or inbox
 * screen to show it: this is how the IME claim in the report was checked on
 * both gesture and 3-button navigation, instead of trusting a screenshot.
 */
data class InsetSnapshot(
    val statusBar: Dp,
    val ime: Dp,
    val navigationBar: Dp,
    val safeBottom: Dp,
)

@Composable
fun rememberInsets(): State<InsetSnapshot> {
    val density = LocalDensity.current
    // `WindowInsets.ime` and friends are @Composable reads; capture them here,
    // then read their (snapshot-backed) pixel values inside derivedStateOf.
    val ime = WindowInsets.ime
    val navigationBars = WindowInsets.navigationBars
    val statusBars = WindowInsets.statusBars
    val safeDrawing = WindowInsets.safeDrawing
    return remember(density, ime, navigationBars, statusBars, safeDrawing) {
        derivedStateOf {
            fun px(value: Int): Dp = (value / density.density).dp
            InsetSnapshot(
                statusBar = px(statusBars.getTop(density)),
                ime = px(ime.getBottom(density)),
                navigationBar = px(navigationBars.getBottom(density)),
                safeBottom = px(safeDrawing.getBottom(density)),
            )
        }
    }
}

@Composable
fun InsetsHud(
    snapshot: InsetSnapshot,
    composerBottom: Dp,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .padding(horizontal = 20.dp, vertical = 12.dp)
            .background(Ppipac.sunk.copy(alpha = 0.94f), androidx.compose.foundation.shape.RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text("INSETS", color = Ppipac.accent, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
        HudRow("statusBars.top", snapshot.statusBar)
        HudRow("ime.bottom", snapshot.ime)
        HudRow("navigationBars.bottom", snapshot.navigationBar)
        HudRow("safeDrawing.bottom", snapshot.safeBottom)
        HudRow("composer padding", composerBottom)
        Text(
            "ime open: ${if (snapshot.ime > 0.dp) "yes" else "no"}",
            color = Ppipac.mutedStrong,
            fontSize = 10.sp,
            fontFamily = FontFamily.Monospace,
        )
    }
}

@Composable
private fun HudRow(label: String, value: Dp) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = Ppipac.muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
        Text("${value.value.toInt()} dp", color = Ppipac.text, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
    }
}
