package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.icons.Glyph

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Story
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import kotlinx.coroutines.launch

/**
 * Embeddable story viewer: segmented progress bars, tap thirds, hold to pause
 * and drag down to dismiss. Reduced motion requires manual taps (static bars).
 */
@Composable
fun OrbitStoryViewer(
    story: Story,
    owner: OrbitUser,
    modifier: Modifier = Modifier,
    onDismiss: () -> Unit = {},
    onReply: (String) -> Unit = {},
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val scope = rememberCoroutineScope()
    if (story.items.isEmpty()) return
    var index by remember(story.id) { mutableIntStateOf(0) }
    var paused by remember(story.id) { mutableStateOf(false) }
    var replyText by remember(story.id) { mutableStateOf("") }
    val progress = remember(story.id, index) { Animatable(0f) }
    val dragY = remember { Animatable(0f) }
    val dismissPx = with(LocalDensity.current) { 96.dp.toPx() }

    fun next() {
        if (index < story.items.lastIndex) index += 1 else onDismiss()
    }

    LaunchedEffect(story.id, index, paused, reduced) {
        if (reduced || paused) return@LaunchedEffect
        val dur = story.items.getOrNull(index)?.durMs ?: 5000
        val remaining = (dur * (1f - progress.value)).toInt().coerceAtLeast(1)
        progress.animateTo(1f, tween(remaining, easing = LinearEasing))
        next()
    }

    val current = story.items.getOrNull(index) ?: story.items.first()
    val dragProgress = (dragY.value / dismissPx).coerceIn(0f, 1f)

    Box(
        modifier
            .clip(OrbitShapes.bubble)
            .background(c.backdrop)
            .graphicsLayer {
                translationY = if (reduced) 0f else dragY.value
                alpha = 1f - 0.4f * dragProgress
            },
    ) {
        OrbitImage(current.photo, current.caption.ifBlank { "${owner.name}'s story" }, Modifier.fillMaxSize(), shape = RoundedCornerShape(0.dp))
        Box(Modifier.fillMaxWidth().height(100.dp).background(Brush.verticalGradient(listOf(Color(0x99000000), Color.Transparent))))
        Box(Modifier.fillMaxWidth().height(120.dp).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xAA000000)))))
        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(story.id) {
                    detectVerticalDragGestures(
                        onVerticalDrag = { change, amount ->
                            if (!reduced && amount > 0) {
                                change.consume()
                                scope.launch { dragY.snapTo((dragY.value + amount).coerceAtLeast(0f)) }
                            }
                        },
                        onDragEnd = {
                            if (!reduced && dragY.value > dismissPx) onDismiss()
                            else scope.launch { dragY.animateTo(0f, OrbitMotion.d3(reduced)) }
                        },
                        onDragCancel = { scope.launch { dragY.animateTo(0f, OrbitMotion.d3(reduced)) } },
                    )
                }
                .pointerInput(story.id, index, paused) {
                    detectTapGestures(
                        onPress = {
                            paused = true
                            tryAwaitRelease()
                            paused = false
                        },
                        onTap = { offset ->
                            if (offset.x > size.width * 2f / 3f) next()
                            else if (offset.x < size.width / 3f) {
                                if (index > 0) index -= 1
                            }
                        },
                    )
                },
        )
        Column(Modifier.fillMaxSize().padding(10.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                story.items.forEachIndexed { i, _ ->
                    Box(Modifier.weight(1f).height(3.dp).clip(OrbitShapes.pill).background(Color.White.copy(alpha = 0.3f))) {
                        val f = when { i < index -> 1f; i == index -> if (reduced) 0f else progress.value; else -> 0f }
                        if (f > 0f) Box(Modifier.fillMaxWidth(f).fillMaxHeight().background(Color.White))
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                OrbitAvatar(owner.initials, owner.colorKey, 32.dp)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText(owner.name, style = Orbit.type.bodySm, color = Color.White, maxLines = 1)
                    OrbitText("${story.addedAgo} ago", style = Orbit.type.caption, color = Color.White.copy(alpha = 0.78f))
                }
                if (reduced) {
                    OrbitIconButton(Glyph.ChevronRight, "Next story item", onClick = { next() }, tint = Color.White, size = 40.dp, iconSize = 18.dp)
                } else {
                    OrbitIconButton(Glyph.Close, "Close story", onClick = onDismiss, tint = Color.White, size = 40.dp, iconSize = 18.dp)
                }
            }
            Spacer(Modifier.weight(1f))
            if (current.caption.isNotBlank()) {
                OrbitText(current.caption, style = Orbit.type.bodySm, color = Color.White)
                Spacer(Modifier.height(8.dp))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                OrbitTextField(
                    value = replyText, onValueChange = { replyText = it },
                    placeholder = "Reply to story", modifier = Modifier.weight(1f),
                    shape = OrbitShapes.pill,
                )
                Spacer(Modifier.width(4.dp))
                OrbitIconButton(
                    Glyph.Send, "Send story reply",
                    onClick = {
                        val t = replyText.trim()
                        if (t.isNotEmpty()) onReply(t)
                        replyText = ""
                    },
                    tint = Color.White, size = 44.dp, iconSize = 20.dp,
                )
            }
        }
    }
}
