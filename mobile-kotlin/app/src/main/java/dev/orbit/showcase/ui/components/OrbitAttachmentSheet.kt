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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.Capabilities
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

private data class AttachTile(val key: String, val glyph: Glyph, val label: String)

/**
 * r28 attachment sheet body: 4-column tile grid. Capability filtered (poll, media);
 * unsupported tiles are omitted, never faked.
 */
@Composable
fun OrbitAttachmentSheet(
    onPick: (String) -> Unit,
    modifier: Modifier = Modifier,
    capabilities: Capabilities = Capabilities(),
) {
    val c = Orbit.colors
    val tiles = buildList {
        if (capabilities.media) {
            add(AttachTile("photo", Glyph.Image, "Photo"))
            add(AttachTile("camera", Glyph.Camera, "Camera"))
            add(AttachTile("video", Glyph.Reels, "Video"))
            add(AttachTile("view_once", Glyph.Eye, "View once"))
        }
        add(AttachTile("voice", Glyph.Mic, "Voice"))
        add(AttachTile("audio", Glyph.Voice, "Audio"))
        if (capabilities.poll && capabilities.vote) add(AttachTile("poll", Glyph.Poll, "Poll"))
        add(AttachTile("document", Glyph.Doc, "File"))
        add(AttachTile("contact", Glyph.Contact, "Contact"))
        add(AttachTile("location", Glyph.Location, "Location"))
        add(AttachTile("sticker", Glyph.Smile, "Stickers"))
        add(AttachTile("gallery", Glyph.Image, "Gallery"))
    }
    Column(modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
        OrbitText("Send", style = Orbit.type.title, color = c.text)
        Spacer(Modifier.height(4.dp))
        OrbitText("Share media, a place, a contact or a poll.", style = Orbit.type.bodySm, color = c.text2)
        Spacer(Modifier.height(14.dp))
        tiles.chunked(4).forEach { rowTiles ->
            Row(Modifier.fillMaxWidth().padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                rowTiles.forEach { tile ->
                    Column(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 80.dp)
                            .clip(OrbitShapes.media)
                            .background(c.surface2)
                            .clickable(role = Role.Button) { onPick(tile.key) }
                            .semantics { contentDescription = tile.label }
                            .padding(vertical = 10.dp, horizontal = 2.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        OrbitIcon(tile.glyph, null, size = 24.dp, tint = c.text)
                        Spacer(Modifier.height(6.dp))
                        OrbitText(tile.label, style = Orbit.type.caption, color = c.text, maxLines = 1, textAlign = TextAlign.Center)
                    }
                }
                repeat(4 - rowTiles.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}
