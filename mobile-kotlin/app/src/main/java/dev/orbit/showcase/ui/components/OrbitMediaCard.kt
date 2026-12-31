package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.icons.Glyph

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Frameless 4:5 media card (no border, no shadow) with optional author overlay,
 * double-tap like burst and a 48dp like/save action row.
 */
@Composable
fun OrbitMediaCard(
    photo: String,
    modifier: Modifier = Modifier,
    authorName: String? = null,
    caption: String? = null,
    likes: Int = 0,
    liked: Boolean = false,
    saved: Boolean = false,
    filter: String = "Original",
    onLike: (() -> Unit)? = null,
    onSave: (() -> Unit)? = null,
    onOpen: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    var burst by remember { mutableIntStateOf(0) }
    Column(modifier) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(4f / 5f)
                .pointerInput(Unit) {
                    detectTapGestures(
                        onTap = { onOpen?.invoke() },
                        onDoubleTap = {
                            burst += 1
                            if (!liked) onLike?.invoke()
                        },
                    )
                }
                .semantics { contentDescription = caption ?: "Photo" },
        ) {
            OrbitImage(photo, null, Modifier.fillMaxSize(), shape = OrbitShapes.bubble, filter = filter)
            HeartBurst(burst, reducedMotion = reduced, tint = Color.White, size = 92, modifier = Modifier.align(Alignment.Center))
            if (authorName != null || caption != null) {
                Column(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xAA000000))))
                        .padding(12.dp),
                ) {
                    if (authorName != null) OrbitText(authorName, style = Orbit.type.bodySm.copy(fontWeight = FontWeight.SemiBold), color = Color.White, maxLines = 1)
                    if (caption != null) OrbitText(caption, style = Orbit.type.caption, color = Color.White.copy(alpha = 0.86f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        if (onLike != null || onSave != null) {
            Row(Modifier.padding(horizontal = 4.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                if (onLike != null) {
                    OrbitIconButton(
                        Glyph.Heart, if (liked) "Unlike" else "Like",
                        onClick = onLike, tint = if (liked) c.danger else c.text, filled = liked, iconSize = 22.dp,
                    )
                    OrbitText("$likes", style = Orbit.type.tabular(Orbit.type.caption), color = c.text)
                }
                Spacer(Modifier.weight(1f))
                if (onSave != null) {
                    OrbitIconButton(
                        Glyph.Bookmark, if (saved) "Remove from saved" else "Save",
                        onClick = onSave, tint = if (saved) c.cobaltText else c.text, filled = saved, iconSize = 22.dp,
                    )
                }
            }
        }
    }
}
