package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.DocumentData
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/** Document attachment card with 40dp type tile and a 48dp download/preview action. */
@Composable
fun OrbitDocumentCard(
    document: DocumentData,
    modifier: Modifier = Modifier,
    onOpen: (() -> Unit)? = null,
    onDownload: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    Row(
        modifier
            .widthIn(max = 280.dp)
            .fillMaxWidth()
            .clip(OrbitShapes.media)
            .background(c.surface2)
            .clickable(enabled = onOpen != null, role = Role.Button, onClickLabel = "Preview ${document.name}", onClick = { onOpen?.invoke() })
            .padding(10.dp)
            .semantics { contentDescription = "Document ${document.name}, ${document.size}" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp).clip(OrbitShapes.poll).background(c.surface3),
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(Glyph.Doc, null, size = 20.dp, tint = c.cobaltText)
        }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            OrbitText(document.name, style = Orbit.type.bodySm, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            OrbitText("${document.kind}, ${document.size}", style = Orbit.type.caption, color = c.text2, maxLines = 1)
        }
        if (onDownload != null) {
            OrbitIconButton(Glyph.ArrowDown, "Download ${document.name}", onClick = onDownload, iconSize = 20.dp, tint = c.text2)
        }
    }
}
