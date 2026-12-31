package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.orbit.showcase.ui.icons.Glyph

/** Invitation-style empty state (72dp cobalt-tint icon, title, short body, one primary action). */
@Composable
fun OrbitEmptyState(
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    glyph: Glyph = Glyph.Chats,
    primaryLabel: String? = null,
    onPrimary: (() -> Unit)? = null,
    secondaryLabel: String? = null,
    onSecondary: (() -> Unit)? = null,
) = EmptyState(
    glyph = glyph, title = title, body = body, modifier = modifier,
    primaryLabel = primaryLabel, onPrimary = onPrimary,
    secondaryLabel = secondaryLabel, onSecondary = onSecondary,
)
