package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/**
 * Orbit switch. 44×26 track with 22dp thumb, cobalt when on, 160ms d2 animation
 * (jump cut under reduced motion). Callers own the full 56dp row hit target.
 */
@Composable
fun OrbitSwitch(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    OrbitToggle(checked = checked, onCheckedChange = onCheckedChange, modifier = modifier)
}
