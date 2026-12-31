package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** 80dp navigation rail used at ≥600dp with the same tabs, badge and Create action as the dock. */
@Composable
fun OrbitNavigationRail(
    selected: OrbitTab,
    unreadTotal: Int,
    onSelect: (OrbitTab) -> Unit,
    onCreate: () -> Unit,
    onSettings: () -> Unit,
    modifier: Modifier = Modifier,
) = NavRail(selected = selected, unreadTotal = unreadTotal, onSelect = onSelect, onCreate = onCreate, onSettings = onSettings, modifier = modifier)
