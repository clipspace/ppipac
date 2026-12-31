package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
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
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

/** Orbit checkbox with a 48dp touch target and 22dp r8 visual box. */
@Composable
fun OrbitCheckbox(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    contentDescription: String? = null,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier
            .size(48.dp)
            .toggleable(value = checked, enabled = enabled, role = Role.Checkbox) {
                haptics.tick()
                onCheckedChange(!checked)
            }
            .semantics { if (contentDescription != null) this.contentDescription = contentDescription },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(22.dp)
                .clip(shape)
                .background(if (checked) c.cobalt else Color.Transparent)
                .border(1.5.dp, if (checked) c.cobalt else c.outline, shape),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) OrbitIcon(Glyph.Check, null, size = 14.dp, tint = c.onCobalt)
        }
    }
}
