package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit

/** Generic 56dp list row with optional leading glyph, subtitle, value, trailing slot or chevron. */
@Composable
fun OrbitListRow(
    title: String,
    modifier: Modifier = Modifier,
    glyph: Glyph? = null,
    subtitle: String? = null,
    value: String? = null,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    danger: Boolean = false,
    showDivider: Boolean = false,
) {
    val c = Orbit.colors
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (glyph != null) {
                OrbitIcon(glyph, null, size = 22.dp, tint = if (danger) c.danger else c.text2)
                Spacer(Modifier.width(12.dp))
            }
            Column(Modifier.weight(1f)) {
                OrbitText(title, style = Orbit.type.label, color = if (danger) c.danger else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) OrbitText(subtitle, style = Orbit.type.caption, color = c.text3, maxLines = 2)
            }
            if (value != null) {
                OrbitText(value, style = Orbit.type.bodySm, color = c.text2, maxLines = 1)
                Spacer(Modifier.width(6.dp))
            }
            when {
                trailing != null -> trailing()
                onClick != null -> OrbitIcon(Glyph.ChevronRight, null, size = 18.dp, tint = c.text3)
            }
        }
        if (showDivider) {
            Box(Modifier.padding(start = if (glyph != null) 56.dp else 16.dp).fillMaxWidth().height(1.dp).background(c.hairline))
        }
    }
}
