package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Text
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Interactive story creator canvas: local photo with a draggable / pinchable
 * text + sticker overlay (rememberTransformableState) and active photo filter.
 */
@Composable
fun OrbitStoryCanvas(
    photo: String,
    modifier: Modifier = Modifier,
    text: String = "",
    sticker: String? = null,
    filter: String = "Original",
    interactive: Boolean = true,
) {
    val c = Orbit.colors
    var scale by remember(photo) { mutableFloatStateOf(1f) }
    var offsetX by remember(photo) { mutableFloatStateOf(0f) }
    var offsetY by remember(photo) { mutableFloatStateOf(0f) }
    val transformState = rememberTransformableState { zoom, pan, _ ->
        if (interactive) {
            scale = (scale * zoom).coerceIn(0.6f, 2.6f)
            offsetX += pan.x
            offsetY += pan.y
        }
    }
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio(9f / 16f)
            .clip(OrbitShapes.bubble)
            .background(c.surface2),
    ) {
        OrbitImage(photo, "Story preview", Modifier.fillMaxSize(), shape = OrbitShapes.bubble, filter = filter)
        Box(
            Modifier
                .fillMaxWidth()
                .align(Alignment.BottomCenter)
                .height(160.dp)
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0x66000000)))),
        )
        if (text.isNotBlank() || sticker != null) {
            Column(
                Modifier
                    .align(Alignment.Center)
                    .graphicsLayer {
                        translationX = offsetX
                        translationY = offsetY
                        scaleX = scale
                        scaleY = scale
                    }
                    .then(if (interactive) Modifier.transformable(transformState) else Modifier)
                    .padding(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (sticker != null) {
                    Text(sticker, fontSize = 40.sp)
                    Spacer(Modifier.height(4.dp))
                }
                if (text.isNotBlank()) {
                    Text(
                        text,
                        style = Orbit.type.title.copy(fontWeight = FontWeight.Bold, color = Color.White, fontSize = 22.sp),
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color(0x880A0B0D))
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
            }
        }
        Box(
            Modifier
                .align(Alignment.TopStart)
                .padding(10.dp)
                .clip(OrbitShapes.pill)
                .background(Color(0x990A0B0D))
                .padding(horizontal = 8.dp, vertical = 3.dp),
        ) {
            OrbitText(if (interactive) "Drag and pinch overlay" else "Story preview", style = Orbit.type.caption, color = Color.White)
        }
    }
}
