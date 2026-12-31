package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** Floating glass pill dock (56dp, r28, e1) over scrolling content on compact widths. */
@Composable
fun OrbitBottomDock(
    selected: OrbitTab,
    unreadTotal: Int,
    onSelect: (OrbitTab) -> Unit,
    onCreate: () -> Unit,
    modifier: Modifier = Modifier,
) = GlassDock(selected = selected, unreadTotal = unreadTotal, onSelect = onSelect, onCreate = onCreate, modifier = modifier)
