package dev.orbit.showcase.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.sin

/**
 * Hold-to-record voice note panel: press and hold to record, slide left past
 * 80dp to cancel, release to send. Shows a live waveform and timer.
 */
@Composable
fun OrbitVoiceRecorder(
    modifier: Modifier = Modifier,
    onSend: (durationMs: Int) -> Unit = {},
    onCancel: () -> Unit = {},
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    var recording by remember { mutableStateOf(false) }
    var elapsedMs by remember { mutableIntStateOf(0) }
    var cancelling by remember { mutableStateOf(false) }
    var dragX by remember { mutableFloatStateOf(0f) }
    val cancelPx = with(LocalDensity.current) { 80.dp.toPx() }

    LaunchedEffect(recording) {
        if (recording) {
            elapsedMs = 0
            while (true) {
                delay(50)
                elapsedMs += 50
            }
        }
    }

    Column(
        modifier
            .fillMaxWidth()
            .clip(OrbitShapes.sheetFull)
            .background(c.surface2)
            .padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        OrbitText(
            when {
                !recording -> "Hold to record a voice note"
                cancelling -> "Release to cancel"
                else -> "Release to send"
            },
            style = Orbit.type.bodyMedium,
            color = if (cancelling) c.danger else c.text,
        )
        Spacer(Modifier.height(10.dp))
        Canvas(Modifier.fillMaxWidth().height(48.dp)) {
            val count = 28
            val barW = 3.dp.toPx()
            val gap = (size.width - barW * count) / (count - 1)
            val t = elapsedMs / 90f
            for (i in 0 until count) {
                val base = if (recording) 0.25f + 0.75f * abs(sin((t + i * 0.7f))) else 0.18f
                val h = size.height * base.coerceIn(0.15f, 1f)
                val x = i * (barW + gap)
                val color = when {
                    cancelling -> c.danger.copy(alpha = 0.8f)
                    recording -> c.cobalt
                    else -> c.text3
                }
                drawRoundRect(color, Offset(x, (size.height - h) / 2f), Size(barW, h), CornerRadius(barW / 2, barW / 2))
            }
        }
        Spacer(Modifier.height(4.dp))
        OrbitText(
            "%d:%02d".format(elapsedMs / 1000 / 60, (elapsedMs / 1000) % 60),
            style = Orbit.type.tabular(Orbit.type.metaMedium),
            color = if (cancelling) c.danger else c.text2,
        )
        Spacer(Modifier.height(12.dp))
        Box(
            Modifier
                .size(72.dp)
                .graphicsLayer { translationX = if (recording) dragX * 0.5f else 0f }
                .clip(CircleShape)
                .background(if (cancelling) c.dangerFill else c.cobalt)
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        haptics.medium()
                        recording = true
                        cancelling = false
                        dragX = 0f
                        var finalCancel = false
                        var released = false
                        while (!released) {
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id }
                            if (change == null || !change.pressed) {
                                released = true
                                if (change != null) {
                                    dragX = change.position.x - down.position.x
                                    finalCancel = dragX < -cancelPx
                                }
                            } else {
                                dragX = change.position.x - down.position.x
                                val nowCancel = dragX < -cancelPx
                                if (nowCancel != cancelling) haptics.tick()
                                cancelling = nowCancel
                                change.consume()
                            }
                        }
                        val duration = elapsedMs
                        val wasCancelled = finalCancel || cancelling
                        recording = false
                        cancelling = false
                        dragX = 0f
                        if (wasCancelled || duration < 350) {
                            elapsedMs = 0
                            onCancel()
                        } else {
                            onSend(duration)
                        }
                    }
                }
                .semantics { contentDescription = "Hold to record voice note" },
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(if (cancelling) Glyph.Trash else Glyph.Mic, null, size = 28.dp, tint = Color.White)
        }
        Spacer(Modifier.height(8.dp))
        OrbitText(
            if (recording) "Slide left to cancel" else "Voice notes are capped at 60 seconds in the demo",
            style = Orbit.type.caption,
            color = if (cancelling) c.danger else c.text3,
        )
    }
}
