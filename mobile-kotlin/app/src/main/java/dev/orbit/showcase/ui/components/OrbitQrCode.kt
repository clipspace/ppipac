package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.theme.OrbitShapes
import androidx.compose.ui.draw.clip

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit

/** Deterministic QR-style code drawn on a Canvas (mock for contact/profile sharing). */
@Composable
fun OrbitQrCode(
    data: String,
    modifier: Modifier = Modifier,
    size: Dp = 168.dp,
    caption: String? = null,
) {
    val c = Orbit.colors
    val modules = remember(data) {
        val n = 25
        val rnd = java.util.Random(data.hashCode().toLong() * 31 + 7)
        Array(n) { row ->
            BooleanArray(n) { col ->
                val finder = (row < 7 && col < 7) || (row < 7 && col >= n - 7) || (row >= n - 7 && col < 7)
                if (finder) {
                    val rr = if (row >= n - 7) row - (n - 7) else row
                    val cc = if (col >= n - 7) col - (n - 7) else col
                    val border = rr == 0 || rr == 6 || cc == 0 || cc == 6
                    val core = rr in 2..4 && cc in 2..4
                    border || core
                } else {
                    rnd.nextFloat() > 0.52f
                }
            }
        }
    }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .clip(OrbitShapes.media)
                .background(Color.White)
                .border(1.dp, c.hairline, OrbitShapes.media)
                .padding(12.dp),
        ) {
            Canvas(
                Modifier
                    .size(size)
                    .semantics { contentDescription = "QR code for $data" },
            ) {
                val n = modules.size
                val cell = this.size.minDimension / n
                for (r in 0 until n) for (col in 0 until n) {
                    if (modules[r][col]) {
                        drawRect(Color(0xFF101318), Offset(col * cell, r * cell), Size(cell * 0.94f, cell * 0.94f))
                    }
                }
            }
        }
        if (caption != null) {
            Spacer(Modifier.height(8.dp))
            OrbitText(caption, style = Orbit.type.caption, color = c.text2, textAlign = TextAlign.Center)
        }
    }
}
