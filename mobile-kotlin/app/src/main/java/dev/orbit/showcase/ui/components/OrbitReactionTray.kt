package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import dev.orbit.showcase.data.Message

/** Long-press reaction tray + message action menu (surface r20, e2, pops d5). */
@Composable
fun OrbitReactionTray(
    message: Message,
    canDelete: Boolean = true,
    onReact: (String) -> Unit = {},
    onReply: () -> Unit = {},
    onDelete: () -> Unit = {},
    onDismiss: () -> Unit = {},
    onEdit: (() -> Unit)? = null,
    onCopy: (() -> Unit)? = null,
    onForward: (() -> Unit)? = null,
    onInfo: (() -> Unit)? = null,
    onPin: (() -> Unit)? = null,
    onThread: (() -> Unit)? = null,
) = ReactionTrayOverlay(
    message = message, canDelete = canDelete, onReact = onReact, onReply = onReply,
    onDelete = onDelete, onDismiss = onDismiss, onEdit = onEdit, onCopy = onCopy,
    onForward = onForward, onInfo = onInfo, onPin = onPin, onThread = onThread,
)
