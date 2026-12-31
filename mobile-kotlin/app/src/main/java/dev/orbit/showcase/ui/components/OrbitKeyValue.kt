package dev.orbit.showcase.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit

/** Literal label/value metadata row (message info, call details, server info). */
@Composable
fun OrbitKeyValue(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    tabular: Boolean = false,
) {
    val c = Orbit.colors
    Row(
        modifier.fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OrbitText(label, style = Orbit.type.bodySm, color = c.text2, modifier = Modifier.weight(1f))
        OrbitText(
            value,
            style = if (tabular) Orbit.type.tabular(Orbit.type.bodySm) else Orbit.type.bodySm,
            color = c.text,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
