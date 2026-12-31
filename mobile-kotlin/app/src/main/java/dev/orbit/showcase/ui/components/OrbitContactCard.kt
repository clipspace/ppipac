package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.ContactData
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/** Shared contact card (name, phone, initials avatar) with an optional Message action. */
@Composable
fun OrbitContactCard(
    contact: ContactData,
    modifier: Modifier = Modifier,
    onMessage: (() -> Unit)? = null,
    onTap: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    Row(
        modifier
            .widthIn(max = 280.dp)
            .fillMaxWidth()
            .clip(OrbitShapes.media)
            .background(c.surface2)
            .clickable(enabled = onTap != null, role = Role.Button, onClick = { onTap?.invoke() })
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OrbitAvatar(contact.initials, contact.colorKey, 44.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            OrbitText(contact.name, style = Orbit.type.bodyMedium, color = c.text, maxLines = 1)
            OrbitText(contact.phone, style = Orbit.type.caption, color = c.text2, maxLines = 1)
            if (contact.handle.isNotBlank()) OrbitText(contact.handle, style = Orbit.type.caption, color = c.text3, maxLines = 1)
        }
        if (onMessage != null) {
            OrbitIconButton(Glyph.Chats, "Message ${contact.name}", onClick = onMessage, iconSize = 20.dp, tint = c.cobaltText)
        }
    }
}
