//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.ppipac.android.data.ChatsState
import dev.ppipac.android.data.api.Chat
import dev.ppipac.android.data.realtime.ConnectionStatus
import dev.ppipac.android.ui.components.Avatar
import dev.ppipac.android.ui.components.ConnectionBadge
import dev.ppipac.android.ui.components.EmptyState
import dev.ppipac.android.ui.components.ErrorBanner
import dev.ppipac.android.ui.components.Hairline
import dev.ppipac.android.ui.theme.PpipacPalette
import dev.ppipac.android.util.formatChatTime

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatListScreen(
    state: ChatsState,
    connection: ConnectionStatus,
    serverUrl: String,
    onOpenChat: (Chat) -> Unit,
    onRefresh: () -> Unit,
    onLogout: () -> Unit,
) {
    var menuOpen by remember { mutableStateOf(false) }

    Scaffold(
        containerColor = PpipacPalette.ground,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = PpipacPalette.ground,
                    titleContentColor = PpipacPalette.text,
                ),
                title = {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text(
                            text = "ppipac",
                            style = MaterialTheme.typography.headlineMedium,
                            color = PpipacPalette.text,
                        )
                        Spacer(Modifier.width(9.dp))
                        Box(
                            Modifier
                                .padding(bottom = 6.dp)
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(PpipacPalette.accent),
                        )
                        Spacer(Modifier.width(14.dp))
                        ConnectionBadge(connection, Modifier.padding(bottom = 4.dp))
                    }
                },
                actions = {
                    IconButton(onClick = onRefresh) {
                        Icon(
                            Icons.Filled.Refresh,
                            contentDescription = "Refresh chats",
                            tint = PpipacPalette.muted,
                        )
                    }
                    Box {
                        IconButton(onClick = { menuOpen = true }) {
                            Icon(
                                Icons.Filled.MoreVert,
                                contentDescription = "More",
                                tint = PpipacPalette.muted,
                            )
                        }
                        DropdownMenu(
                            expanded = menuOpen,
                            onDismissRequest = { menuOpen = false },
                        ) {
                            DropdownMenuItem(
                                text = { Text("Sign out") },
                                onClick = {
                                    menuOpen = false
                                    onLogout()
                                },
                            )
                        }
                    }
                },
            )
        },
    ) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            Hairline()
            if (state.error != null) {
                ErrorBanner(state.error, onRetry = onRefresh)
            }
            when {
                state.chats.isEmpty() && state.loading -> {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(
                            color = PpipacPalette.accent,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(26.dp),
                        )
                    }
                }
                state.chats.isEmpty() -> {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        EmptyState(
                            title = "No conversations yet",
                            body = "Connect a bridge in the web client, or wait for a message. " +
                                "ppipac keeps this inbox on your server.",
                        )
                    }
                }
                else -> {
                    LazyColumn(Modifier.fillMaxSize()) {
                        items(state.chats, key = { it.id }) { chat ->
                            ChatRow(
                                chat = chat,
                                serverUrl = serverUrl,
                                onClick = { onOpenChat(chat) },
                            )
                            Hairline(Modifier.padding(start = 76.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ChatRow(chat: Chat, serverUrl: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(
            title = chat.title,
            avatarUrl = chat.avatarUrl,
            serverUrl = serverUrl,
            size = 48.dp,
        )
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (chat.pinned) {
                    Box(
                        Modifier
                            .padding(end = 6.dp)
                            .size(5.dp)
                            .clip(CircleShape)
                            .background(PpipacPalette.accent),
                    )
                }
                Text(
                    text = chat.title.ifBlank { "Untitled chat" },
                    style = MaterialTheme.typography.titleMedium,
                    color = PpipacPalette.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (chat.source != "local") {
                    Spacer(Modifier.width(7.dp))
                    Text(
                        text = chat.source,
                        style = MaterialTheme.typography.labelSmall,
                        color = PpipacPalette.accentDim,
                        maxLines = 1,
                    )
                }
                Spacer(Modifier.width(8.dp))
                Text(
                    text = formatChatTime(chat.lastMessageAt),
                    style = MaterialTheme.typography.labelSmall,
                    color = PpipacPalette.muted,
                )
            }
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = chat.lastMessagePreview?.takeIf { it.isNotBlank() }
                        ?: "No messages yet",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (chat.lastMessagePreview != null) {
                        PpipacPalette.muted
                    } else {
                        PpipacPalette.edge
                    },
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (chat.unreadCount > 0) {
                    Spacer(Modifier.width(8.dp))
                    Surface(
                        shape = CircleShape,
                        color = if (chat.muted) PpipacPalette.raised else PpipacPalette.accent,
                    ) {
                        Text(
                            text = if (chat.unreadCount > 99) "99+" else chat.unreadCount.toString(),
                            style = MaterialTheme.typography.labelSmall,
                            color = if (chat.muted) PpipacPalette.mutedStrong else PpipacPalette.accentInk,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}
