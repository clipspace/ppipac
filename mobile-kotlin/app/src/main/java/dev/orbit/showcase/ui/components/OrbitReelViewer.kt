package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.icons.OrbitIcon

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Embeddable 9:16 reel player: autoplay progress, tap to pause, double-tap like
 * burst, action rail and caption. The full-screen pager lives in ReelsScreen.
 */
@Composable
fun OrbitReelViewer(
    reel: Reel,
    author: OrbitUser,
    modifier: Modifier = Modifier,
    onLike: () -> Unit = {},
    onSave: () -> Unit = {},
    onOpenChat: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    var paused by remember(reel.id) { mutableStateOf(false) }
    var burst by remember(reel.id) { mutableIntStateOf(0) }
    var localLike by remember(reel.id) { mutableStateOf(reel.liked) }
    var localSave by remember(reel.id) { mutableStateOf(reel.saved) }
    val progress = remember(reel.id) { androidx.compose.animation.core.Animatable(0f) }

    LaunchedEffect(reel.id, paused, reduced) {
        if (reduced) { progress.snapTo(0.4f); return@LaunchedEffect }
        if (paused) return@LaunchedEffect
        while (true) {
            progress.animateTo(1f, tween((reel.durMs * (1f - progress.value)).toInt().coerceAtLeast(1), easing = LinearEasing))
            progress.snapTo(0f)
        }
    }

    Box(modifier.clip(OrbitShapes.bubble).background(c.backdrop)) {
        OrbitImage(reel.poster, "Reel by ${author.name}", Modifier.fillMaxSize(), shape = RoundedCornerShape(0.dp))
        Box(Modifier.fillMaxWidth().height(90.dp).background(Brush.verticalGradient(listOf(Color(0x88000000), Color.Transparent))))
        Box(Modifier.fillMaxWidth().height(180.dp).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000)))))
        Box(
            Modifier.fillMaxSize().pointerInput(reel.id) {
                detectTapGestures(
                    onTap = { paused = !paused },
                    onDoubleTap = {
                        burst += 1
                        localLike = true
                        onLike()
                    },
                )
            },
        )
        Box(Modifier.fillMaxWidth().padding(8.dp).height(2.dp).clip(OrbitShapes.pill).background(Color.White.copy(alpha = 0.25f))) {
            Box(Modifier.fillMaxWidth(progress.value.coerceIn(0f, 1f)).height(2.dp).background(Color.White))
        }
        if (paused) {
            Box(Modifier.align(Alignment.Center).size(56.dp).clip(CircleShape).background(Color(0x990A0B0D)), contentAlignment = Alignment.Center) {
                OrbitIcon(Glyph.Play, null, size = 26.dp, tint = Color.White)
            }
        }
        HeartBurst(burst, reducedMotion = reduced, tint = Color.White, size = 88, modifier = Modifier.align(Alignment.Center))
        Column(
            Modifier.align(Alignment.CenterEnd).padding(end = 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            OrbitAvatar(author.initials, author.colorKey, 36.dp)
            OrbitIconButton(
                Glyph.Heart, if (localLike) "Unlike reel" else "Like reel",
                onClick = {
                    if (!localLike) burst += 1
                    localLike = !localLike
                    onLike()
                },
                tint = if (localLike) Color(0xFFFCA5A5) else Color.White, filled = localLike, iconSize = 24.dp, size = 44.dp,
            )
            OrbitText("${reel.likes}", style = Orbit.type.tabular(Orbit.type.caption), color = Color.White)
            OrbitIconButton(
                Glyph.Bookmark, if (localSave) "Remove from saved" else "Save reel",
                onClick = { localSave = !localSave; onSave() },
                tint = Color.White, filled = localSave, iconSize = 22.dp, size = 44.dp,
            )
        }
        Column(Modifier.align(Alignment.BottomStart).padding(12.dp)) {
            OrbitText("@${author.handle.removePrefix("@")}", style = Orbit.type.bodySm.copy(fontWeight = FontWeight.SemiBold), color = Color.White, maxLines = 1)
            OrbitText(reel.caption, style = Orbit.type.caption, color = Color.White.copy(alpha = 0.9f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (onOpenChat != null) {
                Spacer(Modifier.height(6.dp))
                Row(
                    Modifier.height(36.dp).clip(OrbitShapes.pill).background(Color(0xD1151A21)).padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitText("Open chat", style = Orbit.type.caption, color = Color.White)
                }
            }
        }
    }
}
