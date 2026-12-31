package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.orbit.showcase.ui.icons.Glyph

/** Error state: names what failed, the next step, and offers Retry (never "Oops"). */
@Composable
fun OrbitErrorState(
    title: String,
    body: String,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    retryLabel: String = "Retry",
) = EmptyState(
    glyph = Glyph.Warn, title = title, body = body, modifier = modifier,
    primaryLabel = retryLabel, onPrimary = onRetry,
)
