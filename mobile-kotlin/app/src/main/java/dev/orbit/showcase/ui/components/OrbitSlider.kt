package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.theme.OrbitShapes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

/** Orbit slider: 4dp track, 20dp thumb, 48dp touch target, optional value label. */
@Composable
fun OrbitSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    modifier: Modifier = Modifier,
    range: ClosedFloatingPointRange<Float> = 0f..1f,
    enabled: Boolean = true,
    label: String? = null,
    contentDescription: String = "Slider",
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val span = (range.endInclusive - range.start).takeIf { it > 0f } ?: 1f
    val fraction = ((value - range.start) / span).coerceIn(0f, 1f)
    val shape = OrbitShapes.pill
    Column(modifier) {
        if (label != null) {
            OrbitText(label, style = Orbit.type.caption, color = c.text2, modifier = Modifier.padding(bottom = 2.dp))
        }
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .semantics {
                    this.contentDescription = contentDescription
                    progressBarRangeInfo = ProgressBarRangeInfo(value, range)
                    setProgress { target ->
                        if (!enabled) return@setProgress false
                        onValueChange(target.coerceIn(range.start, range.endInclusive))
                        true
                    }
                }
                .pointerInput(enabled, range, span) {
                    if (!enabled) return@pointerInput
                    detectTapGestures { pos ->
                        val f = (pos.x / size.width).coerceIn(0f, 1f)
                        haptics.tick()
                        onValueChange(range.start + span * f)
                    }
                }
                .pointerInput(enabled, range, span) {
                    if (!enabled) return@pointerInput
                    detectHorizontalDragGestures { change, _ ->
                        change.consume()
                        val f = (change.position.x / size.width).coerceIn(0f, 1f)
                        onValueChange(range.start + span * f)
                    }
                },
        ) {
            val trackH = 4.dp.toPx()
            val cy = size.height / 2f
            val inset = 10.dp.toPx()
            val usable = (size.width - inset * 2).coerceAtLeast(1f)
            val thumbX = inset + usable * fraction
            drawRoundRect(c.surface3, Offset(inset, cy - trackH / 2), Size(usable, trackH), CornerRadius(trackH / 2, trackH / 2))
            drawRoundRect(
                c.cobalt,
                Offset(inset, cy - trackH / 2),
                Size(usable * fraction, trackH),
                CornerRadius(trackH / 2, trackH / 2),
            )
            drawCircle(c.surface, radius = 10.dp.toPx(), center = Offset(thumbX, cy))
            drawCircle(c.cobalt, radius = 10.dp.toPx(), center = Offset(thumbX, cy), style = androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx()))
        }
    }
}
