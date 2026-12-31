package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** Three-dot typing indicator bubble; static "typing…" text under reduced motion. */
@Composable
fun OrbitTypingBubble(reducedMotion: Boolean, modifier: Modifier = Modifier) =
    TypingBubble(reducedMotion = reducedMotion, modifier = modifier)
