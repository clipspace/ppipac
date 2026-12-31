package dev.orbit.showcase.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlin.math.abs

/** Two-handle video trim range (0..1 fractions) for the mock reel editor. */
@Composable
fun OrbitTrimRange(
    range: ClosedFloatingPointRange<Float>,
    onRangeChange: (ClosedFloatingPointRange<Float>) -> Unit,
    modifier: Modifier = Modifier,
    durationSec: Int = 14,
    minSpan: Float = 0.12f,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    var activeHandle by remember { mutableIntStateOf(-1) }

    fun fmt(fraction: Float): String {
        val sec = (durationSec * fraction).toInt()
        return "0:%02d".format(sec)
    }

    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            OrbitText("Trim", style = Orbit.type.metaMedium, color = c.text3, modifier = Modifier.weight(1f))
            OrbitText(
                "${fmt(range.start)} to ${fmt(range.endInclusive)} (${fmt(range.endInclusive - range.start).removePrefix("0:")}s)",
                style = Orbit.type.tabular(Orbit.type.caption), color = c.text2,
            )
        }
        Spacer(Modifier.height(4.dp))
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .semantics { contentDescription = "Trim from ${fmt(range.start)} to ${fmt(range.endInclusive)}" }
                .pointerInput(range, minSpan) {
                    detectHorizontalDragGestures(
                        onDragStart = { pos ->
                            val x = (pos.x / size.width).coerceIn(0f, 1f)
                            activeHandle = if (abs(x - range.start) <= abs(x - range.endInclusive)) 0 else 1
                        },
                        onHorizontalDrag = { change, _ ->
                            change.consume()
                            val x = (change.position.x / size.width).coerceIn(0f, 1f)
                            if (activeHandle == 0) {
                                val next = x.coerceIn(0f, range.endInclusive - minSpan)
                                if (next != range.start) onRangeChange(next..range.endInclusive)
                            } else if (activeHandle == 1) {
                                val next = x.coerceIn(range.start + minSpan, 1f)
                                if (next != range.endInclusive) onRangeChange(range.start..next)
                            }
                        },
                        onDragEnd = { activeHandle = -1; haptics.tick() },
                        onDragCancel = { activeHandle = -1 },
                    )
                },
        ) {
            val trackH = 28.dp.toPx()
            val cy = size.height / 2f
            val top = cy - trackH / 2f
            drawRoundRect(c.surface3, Offset(0f, top), Size(size.width, trackH), CornerRadius(8.dp.toPx(), 8.dp.toPx()))
            val startX = size.width * range.start
            val endX = size.width * range.endInclusive
            drawRoundRect(c.cobaltTint, Offset(startX, top), Size((endX - startX).coerceAtLeast(1f), trackH), CornerRadius(8.dp.toPx(), 8.dp.toPx()))
            val handleW = 6.dp.toPx()
            drawRoundRect(c.cobalt, Offset(startX - handleW / 2, top - 4.dp.toPx()), Size(handleW, trackH + 8.dp.toPx()), CornerRadius(handleW / 2, handleW / 2))
            drawRoundRect(c.cobalt, Offset(endX - handleW / 2, top - 4.dp.toPx()), Size(handleW, trackH + 8.dp.toPx()), CornerRadius(handleW / 2, handleW / 2))
        }
    }
}
