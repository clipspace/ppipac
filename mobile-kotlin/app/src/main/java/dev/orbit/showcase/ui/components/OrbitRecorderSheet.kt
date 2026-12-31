package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.delay

private val recorderPhotos = listOf("reel_golden", "reel_waves", "reel_falls", "reel_concert")

/** Mock camera recorder: viewfinder, flip camera, tap-to-record timer and capture. */
@Composable
fun OrbitRecorderSheet(
    onCaptured: (photo: String, durationSec: Int) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    var cameraIndex by remember { mutableIntStateOf(0) }
    var recording by remember { mutableStateOf(false) }
    var elapsedSec by remember { mutableIntStateOf(0) }
    val photo = recorderPhotos[cameraIndex % recorderPhotos.size]

    LaunchedEffect(recording) {
        if (recording) {
            elapsedSec = 0
            while (true) {
                delay(1000)
                elapsedSec += 1
            }
        }
    }

    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            OrbitText("Record", style = Orbit.type.title, color = c.text, modifier = Modifier.weight(1f))
            OrbitIconButton(Glyph.Close, "Close recorder", onClick = onClose, iconSize = 20.dp, tint = c.text2)
        }
        Spacer(Modifier.height(8.dp))
        Box(Modifier.fillMaxWidth().height(380.dp).clip(OrbitShapes.bubble).background(c.backdrop)) {
            OrbitImage(photo, "Camera preview", Modifier.fillMaxSize(), shape = OrbitShapes.bubble)
            Row(
                Modifier.align(Alignment.TopStart).padding(10.dp).clip(OrbitShapes.pill).background(Color(0x990A0B0D)).padding(horizontal = 10.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(if (recording) Color(0xFFD92D20) else Color.White.copy(alpha = 0.6f)))
                Spacer(Modifier.width(6.dp))
                OrbitText(
                    if (recording) "REC 0:%02d".format(elapsedSec) else "Ready",
                    style = Orbit.type.tabular(Orbit.type.caption),
                    color = Color.White,
                )
            }
            Column(
                Modifier.align(Alignment.BottomCenter).padding(bottom = 18.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                    OrbitIconButton(
                        Glyph.Refresh, "Flip camera",
                        onClick = {
                            if (!recording) cameraIndex += 1
                            haptics.tick()
                        },
                        tint = Color.White,
                    )
                    Box(
                        Modifier
                            .size(76.dp)
                            .clip(CircleShape)
                            .background(Color(0x660A0B0D))
                            .clickable(role = Role.Button, onClickLabel = if (recording) "Stop recording" else "Start recording") {
                                haptics.confirm()
                                if (!recording) {
                                    recording = true
                                } else {
                                    recording = false
                                    if (elapsedSec >= 1) onCaptured(photo, elapsedSec) else onClose()
                                }
                            }
                            .semantics { contentDescription = if (recording) "Stop recording" else "Start recording" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            Modifier
                                .size(if (recording) 30.dp else 60.dp)
                                .clip(if (recording) OrbitShapes.small else CircleShape)
                                .background(c.dangerFill),
                        )
                    }
                    Spacer(Modifier.size(48.dp))
                }
                Spacer(Modifier.height(8.dp))
                OrbitText(
                    if (recording) "Tap stop to use this clip" else "Tap to record a short reel",
                    style = Orbit.type.caption,
                    color = Color.White.copy(alpha = 0.85f),
                )
            }
        }
    }
}
