package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.theme.OrbitShapes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.VoiceNote
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

/** Voice note bubble content: 48dp play target, 28-bar scrubbable waveform, speed chip. */
@Composable
fun OrbitVoiceNote(
    voice: VoiceNote,
    modifier: Modifier = Modifier,
    mine: Boolean = false,
    onToggle: () -> Unit = {},
    onSeek: (Float) -> Unit = {},
    onSpeed: () -> Unit = {},
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val fg = if (mine) Color.White else c.text
    val played = if (mine) Color.White else c.cobaltText
    val rest = if (mine) Color.White.copy(alpha = 0.45f) else if (c.isDark) c.text2 else c.text3
    Row(modifier.widthIn(min = 248.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClickLabel = if (voice.playing) "Pause voice note" else "Play voice note", onClick = onToggle)
                .semantics { contentDescription = if (voice.playing) "Pause voice note" else "Play voice note" },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(36.dp).clip(CircleShape).background(if (mine) Color.White else c.cobalt), contentAlignment = Alignment.Center) {
                OrbitIcon(if (voice.playing) Glyph.Pause else Glyph.Play, null, size = 18.dp, tint = if (mine) c.cobaltText else c.onCobalt)
            }
        }
        val bars = voice.bars
        Canvas(
            Modifier
                .weight(1f)
                .height(40.dp)
                .semantics { contentDescription = "Waveform, ${(voice.progress * 100).toInt()} percent played" }
                .pointerInput(voice.durMs) {
                    detectTapGestures { pos ->
                        onSeek((pos.x / size.width).coerceIn(0f, 1f))
                        haptics.tick()
                    }
                }
                .pointerInput(voice.durMs) {
                    detectHorizontalDragGestures { change, _ ->
                        change.consume()
                        onSeek((change.position.x / size.width).coerceIn(0f, 1f))
                    }
                },
        ) {
            val barW = 2.dp.toPx()
            val gap = (size.width - barW * bars.size) / (bars.size - 1).coerceAtLeast(1)
            bars.forEachIndexed { i, level ->
                val x = i * (barW + gap)
                val h = size.height * (0.22f + level * 0.78f)
                val top = (size.height - h) / 2f
                drawRoundRect(rest, Offset(x, top), Size(barW, h), CornerRadius(barW / 2, barW / 2))
                val playedEnd = size.width * voice.progress
                if (x < playedEnd) {
                    val w = (playedEnd - x).coerceAtMost(barW)
                    drawRoundRect(played, Offset(x, top), Size(w, h), CornerRadius(barW / 2, barW / 2))
                }
            }
        }
        Spacer(Modifier.width(6.dp))
        Column(horizontalAlignment = Alignment.End) {
            OrbitText(voice.label, style = Orbit.type.tabular(Orbit.type.caption), color = fg.copy(alpha = 0.85f), maxLines = 1)
            OrbitText("${(voice.durMs * voice.progress / 1000).toInt()}s", style = Orbit.type.tabular(Orbit.type.caption), color = fg.copy(alpha = 0.6f), maxLines = 1)
        }
        Box(
            Modifier.heightIn(min = 44.dp).widthIn(min = 44.dp).clip(OrbitShapes.pill)
                .clickable(role = Role.Button, onClickLabel = "Playback speed", onClick = onSpeed)
                .semantics { contentDescription = "Playback speed ${voice.speed}x" },
            contentAlignment = Alignment.Center,
        ) {
            OrbitText(if (voice.speed == 1f) "1x" else "${voice.speed}x", style = Orbit.type.tabular(Orbit.type.caption), color = fg.copy(alpha = 0.85f), maxLines = 1)
        }
    }
}
