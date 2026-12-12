//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.ppipac.android.data.ChatUiState
import dev.ppipac.android.data.api.Chat
import dev.ppipac.android.data.api.Message
import dev.ppipac.android.data.realtime.ConnectionStatus
import dev.ppipac.android.ui.components.Avatar
import dev.ppipac.android.ui.components.ConnectionBadge
import dev.ppipac.android.ui.components.ErrorBanner
import dev.ppipac.android.ui.theme.PpipacPalette
import dev.ppipac.android.util.ReactionChip
import dev.ppipac.android.util.formatMessageTime
import dev.ppipac.android.util.messageSnippet
import dev.ppipac.android.util.myReaction
import dev.ppipac.android.util.summarizeReactions
import kotlinx.coroutines.flow.distinctUntilChanged

private val REACTION_PALETTE = listOf("❤️", "👍", "😂", "😮", "😢", "🔥")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    chatId: String,
    chat: Chat?,
    state: ChatUiState,
    userId: String,
    serverUrl: String,
    connection: ConnectionStatus,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onClose: (String) -> Unit,
    onLoadOlder: () -> Unit,
    onSend: (String) -> Unit,
    onReact: (messageId: String, emoji: String) -> Unit,
    onComposerChanged: (String) -> Unit,
) {
    var draft by rememberSaveable(chatId) { mutableStateOf("") }
    var selectedMessage by remember { mutableStateOf<Message?>(null) }
    val listState = rememberLazyListState()
    val context = LocalContext.current

    LaunchedEffect(chatId) { onOpen(chatId) }
    DisposableEffect(chatId) {
        onDispose { onClose(chatId) }
    }
    BackHandler { onBack() }

    val extraItems = (if (state.typing) 1 else 0) + (if (state.hasMore) 1 else 0)
    LaunchedEffect(chatId, state.messages.size, state.hasMore) {
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1 }
            .distinctUntilChanged()
            .collect { lastVisible ->
                if (state.hasMore && !state.loadingOlder &&
                    lastVisible >= state.messages.size + extraItems - 2
                ) {
                    onLoadOlder()
                }
            }
    }

    Scaffold(
        containerColor = PpipacPalette.ground,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = PpipacPalette.ground,
                    titleContentColor = PpipacPalette.text,
                ),
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Back",
                            tint = PpipacPalette.text,
                        )
                    }
                },
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Avatar(
                            title = chat?.title ?: "Chat",
                            avatarUrl = chat?.avatarUrl,
                            serverUrl = serverUrl,
                            size = 34.dp,
                        )
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text(
                                text = chat?.title ?: "Conversation",
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (chat != null && chat.source != "local") {
                                    Text(
                                        text = chat.source,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = PpipacPalette.accentDim,
                                    )
                                    Spacer(Modifier.width(8.dp))
                                }
                                ConnectionBadge(connection)
                            }
                        }
                    }
                },
            )
        },
        bottomBar = {
            Composer(
                value = draft,
                onValueChange = {
                    draft = it
                    onComposerChanged(it)
                },
                onSend = {
                    if (draft.isNotBlank()) {
                        onSend(draft)
                        draft = ""
                        onComposerChanged("")
                    }
                },
            )
        },
    ) { padding ->
        Box(
            Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            if (state.loading && state.messages.isEmpty()) {
                CircularProgressIndicator(
                    color = PpipacPalette.accent,
                    strokeWidth = 2.dp,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(26.dp),
                )
            } else if (state.messages.isEmpty()) {
                Column(
                    Modifier
                        .align(Alignment.Center)
                        .padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = "No messages",
                        style = MaterialTheme.typography.titleLarge,
                        color = PpipacPalette.text,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Say something, or wait for the bridge to deliver.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = PpipacPalette.muted,
                    )
                }
            }

            LazyColumn(
                state = listState,
                reverseLayout = true,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (state.typing) {
                    item(key = "typing") { TypingRow() }
                }
                items(state.messages, key = { it.id }) { message ->
                    MessageRow(
                        message = message,
                        showSender = chat?.isGroup == true && !message.isOutgoing,
                        userId = userId,
                        onLongPress = { selectedMessage = message },
                    )
                }
                if (state.hasMore || state.loadingOlder) {
                    item(key = "older") {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(vertical = 8.dp),
                            horizontalArrangement = Arrangement.Center,
                        ) {
                            if (state.loadingOlder) {
                                CircularProgressIndicator(
                                    color = PpipacPalette.accent,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(18.dp),
                                )
                            } else {
                                TextButton(onClick = onLoadOlder) {
                                    Text("Load older", color = PpipacPalette.muted)
                                }
                            }
                        }
                    }
                }
            }

            if (state.error != null) {
                ErrorBanner(
                    message = state.error,
                    onRetry = onLoadOlder,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 6.dp),
                )
            }
        }
    }

    selectedMessage?.let { message ->
        val mine = myReaction(message, userId)
        MessageActionSheet(
            message = message,
            myEmoji = mine,
            onDismiss = { selectedMessage = null },
            onReact = { emoji ->
                onReact(message.id, emoji)
                selectedMessage = null
            },
            onCopy = {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(
                    ClipData.newPlainText("ppipac message", message.text.orEmpty()),
                )
                selectedMessage = null
            },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MessageRow(
    message: Message,
    showSender: Boolean,
    userId: String,
    onLongPress: () -> Unit,
) {
    val outgoing = message.isOutgoing
    val chips = summarizeReactions(message.reactions, userId)
    Box(
        modifier = Modifier.fillMaxWidth(),
        contentAlignment = if (outgoing) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth(0.84f),
            horizontalAlignment = if (outgoing) Alignment.End else Alignment.Start,
        ) {
            if (showSender) {
                Text(
                    text = message.senderName ?: "Member",
                    style = MaterialTheme.typography.labelSmall,
                    color = PpipacPalette.accentDim,
                    modifier = Modifier.padding(start = 8.dp, bottom = 3.dp),
                )
            }
            Surface(
                color = if (outgoing) PpipacPalette.bubbleOut else PpipacPalette.bubbleIn,
                shape = RoundedCornerShape(
                    topStart = 18.dp,
                    topEnd = 18.dp,
                    bottomEnd = if (outgoing) 4.dp else 18.dp,
                    bottomStart = if (outgoing) 18.dp else 4.dp,
                ),
                modifier = Modifier.combinedClickable(
                    onClick = {},
                    onLongClick = onLongPress,
                ),
            ) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                    if (message.deleted) {
                        Text(
                            text = "Message deleted",
                            style = MaterialTheme.typography.bodyMedium,
                            color = PpipacPalette.muted,
                            fontStyle = FontStyle.Italic,
                        )
                    } else {
                        val text = message.text
                        if (text != null) {
                            Text(
                                text = text,
                                style = MaterialTheme.typography.bodyLarge,
                                color = PpipacPalette.text,
                            )
                        } else {
                            Text(
                                text = messageSnippet(message),
                                style = MaterialTheme.typography.bodyMedium,
                                color = PpipacPalette.muted,
                                fontStyle = FontStyle.Italic,
                            )
                        }
                    }
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = formatMessageTime(message.timestamp) +
                            (if (message.editedAt != null) "  edited" else ""),
                        style = MaterialTheme.typography.labelSmall,
                        color = PpipacPalette.muted,
                        modifier = Modifier.align(Alignment.End),
                    )
                }
            }
            if (chips.isNotEmpty()) {
                ReactionRow(chips)
            }
            if (outgoing) {
                Text(
                    text = statusGlyph(message.status),
                    style = MaterialTheme.typography.labelSmall,
                    color = if (message.status == "failed") PpipacPalette.danger else PpipacPalette.muted,
                    modifier = Modifier.padding(top = 1.dp, end = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun ReactionRow(chips: List<ReactionChip>) {
    Row(
        Modifier.padding(top = 3.dp, start = 4.dp, end = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        chips.forEach { chip ->
            Surface(
                shape = CircleShape,
                color = if (chip.mine) PpipacPalette.highlight else PpipacPalette.surface,
                border = BorderStroke(
                    1.dp,
                    if (chip.mine) PpipacPalette.accent else PpipacPalette.ruleStrong,
                ),
            ) {
                Text(
                    text = if (chip.count > 1) "${chip.emoji} ${chip.count}" else chip.emoji,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (chip.mine) PpipacPalette.accent else PpipacPalette.mutedStrong,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }
    }
}

@Composable
private fun TypingRow() {
    Row(
        Modifier.padding(start = 8.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "typing",
            style = MaterialTheme.typography.labelSmall,
            color = PpipacPalette.accent,
        )
        Spacer(Modifier.width(6.dp))
        Box(
            Modifier
                .size(5.dp)
                .clip(CircleShape)
                .background(PpipacPalette.accentDim),
        )
        Spacer(Modifier.width(3.dp))
        Box(
            Modifier
                .size(5.dp)
                .clip(CircleShape)
                .background(PpipacPalette.accentDim),
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MessageActionSheet(
    message: Message,
    myEmoji: String?,
    onDismiss: () -> Unit,
    onReact: (String) -> Unit,
    onCopy: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PpipacPalette.surface,
        scrimColor = PpipacPalette.ground.copy(alpha = 0.72f),
        dragHandle = {
            Box(
                Modifier
                    .padding(top = 10.dp, bottom = 4.dp)
                    .size(width = 36.dp, height = 4.dp)
                    .clip(CircleShape)
                    .background(PpipacPalette.ruleStrong),
            )
        },
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
        ) {
            Text(
                text = message.text?.take(160) ?: messageSnippet(message),
                style = MaterialTheme.typography.bodyMedium,
                color = PpipacPalette.muted,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(16.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                REACTION_PALETTE.forEach { emoji ->
                    val selected = emoji == myEmoji
                    Surface(
                        shape = CircleShape,
                        color = if (selected) PpipacPalette.highlight else PpipacPalette.raised,
                        border = BorderStroke(
                            1.dp,
                            if (selected) PpipacPalette.accent else PpipacPalette.rule,
                        ),
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .combinedClickable(
                                onClick = { onReact(emoji) },
                                onLongClick = {},
                            ),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(emoji, style = MaterialTheme.typography.titleLarge)
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                text = "One reaction per person. Choosing another replaces yours.",
                style = MaterialTheme.typography.labelSmall,
                color = PpipacPalette.edge,
            )
            if (myEmoji != null) {
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = { onReact(myEmoji) }) {
                    Text("Remove my reaction $myEmoji", color = PpipacPalette.muted)
                }
            }
            if (!message.text.isNullOrBlank() && !message.deleted) {
                TextButton(onClick = onCopy) {
                    Text("Copy text", color = PpipacPalette.muted)
                }
            }
        }
    }
}

@Composable
private fun Composer(
    value: String,
    onValueChange: (String) -> Unit,
    onSend: () -> Unit,
) {
    Surface(color = PpipacPalette.surface) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            OutlinedTextField(
                value = value,
                onValueChange = onValueChange,
                placeholder = { Text("Message", color = PpipacPalette.edge) },
                shape = RoundedCornerShape(22.dp),
                maxLines = 5,
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.Sentences,
                    imeAction = ImeAction.Send,
                ),
                keyboardActions = KeyboardActions(onSend = { onSend() }),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = PpipacPalette.text,
                    unfocusedTextColor = PpipacPalette.text,
                    focusedBorderColor = PpipacPalette.accent,
                    unfocusedBorderColor = PpipacPalette.ruleStrong,
                    cursorColor = PpipacPalette.accent,
                    focusedContainerColor = PpipacPalette.raised,
                    unfocusedContainerColor = PpipacPalette.raised,
                ),
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(8.dp))
            FilledIconButton(
                onClick = onSend,
                enabled = value.isNotBlank(),
                colors = IconButtonDefaults.filledIconButtonColors(
                    containerColor = PpipacPalette.accent,
                    contentColor = PpipacPalette.accentInk,
                    disabledContainerColor = PpipacPalette.raised,
                    disabledContentColor = PpipacPalette.muted,
                ),
                modifier = Modifier.size(48.dp),
            ) {
                Icon(
                    Icons.AutoMirrored.Filled.Send,
                    contentDescription = "Send",
                )
            }
        }
    }
}

private fun statusGlyph(status: String): String = when (status) {
    "pending" -> "…"
    "read" -> "✓✓"
    "delivered" -> "✓✓"
    "failed" -> "!"
    else -> "✓"
}
