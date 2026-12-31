package dev.orbit.showcase.ui.components

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

/** Text tabs with an animated 2dp cobalt underline (48dp targets). */
@Composable
fun OrbitTabs(
    tabs: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        tabs.forEachIndexed { index, title ->
            val active = index == selectedIndex
            Column(
                Modifier
                    .weight(1f)
                    .height(48.dp)
                    .clickable(role = Role.Tab) {
                        if (!active) haptics.tick()
                        onSelect(index)
                    }
                    .semantics { this.selected = active },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                OrbitText(title, style = Orbit.type.bodyMedium, color = if (active) c.text else c.text2, maxLines = 1)
                Spacer(Modifier.height(6.dp))
                Box(
                    Modifier
                        .width(24.dp)
                        .height(2.dp)
                        .background(if (active) c.cobalt else c.surface.copy(alpha = 0f), RoundedCornerShape(999.dp)),
                )
            }
        }
    }
}
