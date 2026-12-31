package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.LinkPreviewData
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/** Link preview block shown inside text bubbles and composer previews. */
@Composable
fun OrbitLinkPreview(
    preview: LinkPreviewData,
    modifier: Modifier = Modifier,
    onDark: Boolean = false,
    onClick: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    val fg = if (onDark) androidx.compose.ui.graphics.Color.White else c.text
    val sub = if (onDark) androidx.compose.ui.graphics.Color.White.copy(alpha = 0.7f) else c.text2
    Row(
        modifier
            .fillMaxWidth()
            .clip(OrbitShapes.poll)
            .background(if (onDark) androidx.compose.ui.graphics.Color.White.copy(alpha = 0.14f) else c.surface3)
            .clickable(enabled = onClick != null, role = Role.Button, onClickLabel = "Open link", onClick = { onClick?.invoke() })
            .padding(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            OrbitText(preview.domain, style = Orbit.type.caption, color = sub, maxLines = 1)
            OrbitText(preview.title, style = Orbit.type.bodySm, color = fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (preview.photo != null) {
            Spacer(Modifier.width(8.dp))
            OrbitImage(preview.photo, null, Modifier.size(44.dp), shape = OrbitShapes.poll)
        }
    }
}
