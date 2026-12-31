package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.PreviewKind

/** Stateless catalog-friendly wrapper around the swipeable chat row. */
@Composable
fun OrbitChatRow(
    chat: Chat,
    user: OrbitUser? = null,
    preview: String = chat.preview,
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    onSelect: () -> Unit = {},
    onLongPress: () -> Unit = {},
    onTogglePin: () -> Unit = {},
    onToggleMute: () -> Unit = {},
    onToggleUnread: () -> Unit = {},
    onArchive: () -> Unit = {},
    onDelete: () -> Unit = {},
) {
    // ChatRow does not take a modifier; wrap in a column-free host via Box-free direct call.
    ChatRow(
        chat = chat.copy(preview = preview, previewKind = if (preview.startsWith("Draft:")) PreviewKind.DRAFT else chat.previewKind),
        user = user,
        preview = preview,
        selected = selected,
        open = false,
        onOpenChange = {},
        onSelect = onSelect,
        onLongPress = onLongPress,
        onTogglePin = onTogglePin,
        onToggleMute = onToggleMute,
        onToggleUnread = onToggleUnread,
        onArchive = onArchive,
        onDelete = onDelete,
    )
}
