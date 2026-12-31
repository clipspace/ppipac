package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.orbit.showcase.data.Poll

/** Poll card wrapper: optimistic fill, selected start bar + check, tabular percentages. */
@Composable
fun OrbitPollCard(
    poll: Poll,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onVote: (String) -> Unit = {},
) = PollCard(poll = poll, enabled = enabled, onVote = onVote, modifier = modifier)
