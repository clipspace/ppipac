package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** Orbit segmented control (sliding surface thumb on a surface-2 pill track). */
@Composable
fun OrbitSegmentedControl(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) = OrbitSegmented(options = options, selectedIndex = selectedIndex, onSelect = onSelect, modifier = modifier)
