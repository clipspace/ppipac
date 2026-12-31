package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.orbit.showcase.data.BubbleDensity
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.Capabilities
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Reel

private val DemoChat = Chat(
    id = "demo", kind = "dm", title = "Orbit", members = listOf("me", "u_demo"),
    lastMessageAt = "now", preview = "", capabilities = Capabilities(),
)

/** Stateless bubble wrapper (in/out, media, reply, reaction, status, poll, voice). */
@Composable
fun OrbitBubble(
    message: Message,
    modifier: Modifier = Modifier,
    chat: Chat = DemoChat,
    users: Map<String, OrbitUser> = emptyMap(),
    reels: Map<String, Reel> = emptyMap(),
    density: BubbleDensity = BubbleDensity.COMFORTABLE,
    tailCorner: Boolean = true,
    showSenderName: Boolean = false,
    highlighted: Boolean = false,
    onSwipeReply: () -> Unit = {},
    onLongPress: () -> Unit = {},
    onDoubleTap: () -> Unit = {},
    onVote: (String) -> Unit = {},
    onRetry: () -> Unit = {},
    onOpenReel: (String) -> Unit = {},
    onOpenMedia: (List<String>, Int) -> Unit = { _, _ -> },
    onVoiceToggle: () -> Unit = {},
    onVoiceSeek: (Float) -> Unit = {},
    onVoiceSpeed: () -> Unit = {},
    onReactionTap: (String) -> Unit = {},
    onReplyTap: (String) -> Unit = {},
    onOpenThread: (Message) -> Unit = {},
) {
    MessageBubble(
        message = message, chat = chat, users = users, reels = reels, density = density,
        tailCorner = tailCorner, showSenderName = showSenderName, highlighted = highlighted,
        onSwipeReply = onSwipeReply, onLongPress = onLongPress, onDoubleTap = onDoubleTap,
        onVote = onVote, onRetry = onRetry, onOpenReel = onOpenReel, onOpenMedia = onOpenMedia,
        onVoiceToggle = onVoiceToggle, onVoiceSeek = onVoiceSeek, onVoiceSpeed = onVoiceSpeed,
        onReactionTap = onReactionTap, onReplyTap = onReplyTap, onOpenThread = onOpenThread, modifier = modifier,
    )
}
