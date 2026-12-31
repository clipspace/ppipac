package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/** 9:16 reel poster card (168×298) with Reel chip and centered play glyph. */
@Composable
fun OrbitReelCard(
    reel: Reel,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit = {},
    showCaption: Boolean = true,
    captionOverride: String? = null,
) {
    val c = Orbit.colors
    Column(
        modifier
            .width(168.dp)
            .clip(OrbitShapes.bubble)
            .background(c.surface2)
            .clickable(role = Role.Button, onClickLabel = "Open reel", onClick = onOpen)
            .semantics { contentDescription = "Reel: ${reel.caption}" },
    ) {
        Box(Modifier.width(168.dp).height(298.dp)) {
            OrbitImage(reel.poster, null, Modifier.fillMaxSize(), shape = OrbitShapes.bubble)
            Box(
                Modifier.align(Alignment.TopStart).padding(8.dp).clip(OrbitShapes.pill).background(Color(0x990A0B0D)).padding(horizontal = 8.dp, vertical = 3.dp),
            ) {
                OrbitText("Reel", style = Orbit.type.caption, color = Color.White)
            }
            Box(
                Modifier.align(Alignment.Center).size(48.dp).clip(CircleShape).background(Color(0x990A0B0D)),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(Glyph.Play, null, size = 26.dp, tint = Color.White)
            }
        }
        if (showCaption) {
            OrbitText(
                captionOverride ?: reel.caption,
                style = Orbit.type.bodySm,
                color = c.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(8.dp),
            )
        }
    }
}
