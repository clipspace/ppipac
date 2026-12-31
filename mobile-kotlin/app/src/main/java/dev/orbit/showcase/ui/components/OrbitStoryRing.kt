package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Story

/** Story tray ring wrapper (unseen gradient, seen ring, own hairline + plus badge). */
@Composable
fun OrbitStoryRing(
    story: Story,
    user: OrbitUser,
    modifier: Modifier = Modifier,
    onClick: () -> Unit = {},
    onLongPress: () -> Unit = {},
) = StoryRing(story = story, user = user, onClick = onClick, onLongPress = onLongPress, modifier = modifier)
