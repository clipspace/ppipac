package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** 48dp offline banner with Retry, placed under the top bar. */
@Composable
fun OrbitOfflineBanner(
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    text: String = "Offline. Showing saved chats.",
) = OfflineBanner(onRetry = onRetry, text = text, modifier = modifier)
