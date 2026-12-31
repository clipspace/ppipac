package dev.halo.newdesign.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.halo.newdesign.data.Chat
import dev.halo.newdesign.data.Message
import dev.halo.newdesign.data.MockData
import dev.halo.newdesign.data.Post
import dev.halo.newdesign.ui.theme.HaloColors
import dev.halo.newdesign.ui.theme.rememberReducedMotion
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun HaloApp() {
    val reducedMotion = rememberReducedMotion()
    var tab by remember { mutableIntStateOf(0) }
    var openChatId by remember { mutableStateOf<String?>(null) }
    val chats = remember { mutableStateListOf<Chat>().apply { addAll(MockData.chats) } }
    val haptics = LocalHapticFeedback.current
    var hapticsEnabled by remember { mutableStateOf(true) }

    val openChat = chats.firstOrNull { it.id == openChatId }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            if (openChat == null) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    val items = listOf(
                        Triple(0, "Chats", Icons.Outlined.Email),
                        Triple(1, "Feed", Icons.Outlined.Home),
                        Triple(2, "Profile", Icons.Outlined.Person),
                    )
                    items.forEach { (index, label, icon) ->
                        val unread = chats.sumOf { it.unread }
                        NavigationBarItem(
                            selected = tab == index,
                            onClick = {
                                if (hapticsEnabled) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                tab = index
                            },
                            icon = {
                                if (index == 0 && unread > 0) {
                                    Box {
                                        Icon(icon, contentDescription = label)
                                        Box(
                                            Modifier
                                                .align(Alignment.TopEnd)
                                                .size(8.dp)
                                                .clip(CircleShape)
                                                .background(MaterialTheme.colorScheme.primary),
                                        )
                                    }
                                } else {
                                    Icon(icon, contentDescription = label)
                                }
                            },
                            label = { Text(label) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = MaterialTheme.colorScheme.primary,
                                selectedTextColor = MaterialTheme.colorScheme.primary,
                                indicatorColor = MaterialTheme.colorScheme.primaryContainer,
                            ),
                        )
                    }
                }
            }
        },
    ) { padding ->
        val state = Pair(tab, openChatId)
        AnimatedContent(
            targetState = state,
            transitionSpec = {
                val opening = initialState.second == null && targetState.second != null
                val closing = initialState.second != null && targetState.second == null
                when {
                    reducedMotion -> EnterTransition.None togetherWith ExitTransition.None
                    opening -> (slideInHorizontally(tween(300)) { it } + fadeIn(tween(220))) togetherWith
                        (slideOutHorizontally(tween(300)) { -it / 4 } + fadeOut(tween(220)))
                    closing -> (slideInHorizontally(tween(260)) { -it / 4 } + fadeIn(tween(200))) togetherWith
                        (slideOutHorizontally(tween(260)) { it } + fadeOut(tween(200)))
                    else -> fadeIn(tween(180)) togetherWith fadeOut(tween(120))
                }
            },
            label = "halo-root",
        ) { (currentTab, chatId) ->
            val chat = chats.firstOrNull { it.id == chatId }
            Box(Modifier.fillMaxSize().padding(padding)) {
                if (chat != null) {
                    ChatThread(
                        chat = chat,
                        reducedMotion = reducedMotion,
                        hapticsEnabled = hapticsEnabled,
                        onBack = { openChatId = null },
                        onReplySent = { chatId2, text, _ ->
                            val index = chats.indexOfFirst { it.id == chatId2 }
                            if (index >= 0) {
                                val updated = chats[index].copy(
                                    messages = chats[index].messages + Message(
                                        id = "me-${System.currentTimeMillis()}",
                                        fromMe = true,
                                        text = text,
                                        time = "now",
                                    ),
                                    time = "now",
                                )
                                chats[index] = updated
                            }
                        },
                    )
                } else {
                    when (currentTab) {
                        0 -> ChatsScreen(
                            chats = chats,
                            onOpenChat = { chat ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                chats[chats.indexOfFirst { it.id == chat.id }] = chat.copy(unread = 0)
                                openChatId = chat.id
                            },
                        )
                        1 -> FeedScreen(reducedMotion = reducedMotion, hapticsEnabled = hapticsEnabled)
                        else -> ProfileScreen(
                            hapticsEnabled = hapticsEnabled,
                            onHapticsChange = { hapticsEnabled = it },
                        )
                    }
                }
            }
        }
    }
}

/* ------------------------------- Chats ------------------------------- */

@Composable
private fun ChatsScreen(chats: List<Chat>, onOpenChat: (Chat) -> Unit) {
    var query by remember { mutableStateOf("") }
    val filtered = chats.filter {
        query.isBlank() || it.name.contains(query, ignoreCase = true) || it.messages.lastOrNull()?.text?.contains(query, ignoreCase = true) == true
    }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Chats",
                    style = MaterialTheme.typography.headlineLarge,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = {}) {
                    Icon(Icons.Outlined.Add, contentDescription = "New chat", tint = MaterialTheme.colorScheme.onPrimary)
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(20.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Search, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 15.sp),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    modifier = Modifier.weight(1f),
                    decorationBox = { inner ->
                        if (query.isEmpty()) {
                            Text("Search conversations", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 15.sp)
                        }
                        inner()
                    },
                )
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            items(filtered, key = { it.id }) { chat ->
                ChatRow(chat = chat, onClick = { onOpenChat(chat) })
            }
        }
    }
}

@Composable
private fun ChatRow(chat: Chat, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            InitialsAvatar(chat.initials, chat.accent)
            if (chat.online) {
                Box(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .size(13.dp)
                        .clip(CircleShape)
                        .background(HaloColors.Online)
                        .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    chat.name,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = if (chat.unread > 0) FontWeight.Bold else FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    chat.time,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (chat.unread > 0) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                val last = chat.messages.lastOrNull()
                val preview = buildString {
                    if (chat.muted) append("muted · ")
                    append(last?.text ?: "")
                }
                Text(
                    preview,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (chat.unread > 0) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (chat.unread > 0) {
                    Spacer(Modifier.width(8.dp))
                    Box(
                        Modifier
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primary)
                            .padding(horizontal = 7.dp, vertical = 2.dp),
                    ) {
                        Text(
                            chat.unread.toString(),
                            color = MaterialTheme.colorScheme.onPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun InitialsAvatar(initials: String, accent: Int, size: Int = 46) {
    val index = ((accent % HaloColors.AvatarBgs.size) + HaloColors.AvatarBgs.size) % HaloColors.AvatarBgs.size
    Box(
        Modifier
            .size(size.dp)
            .clip(CircleShape)
            .background(HaloColors.AvatarBgs[index]),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            initials,
            color = HaloColors.AvatarInks[index],
            fontWeight = FontWeight.SemiBold,
            fontSize = (size * 0.34f).sp,
        )
    }
}

/* ------------------------------- Thread ------------------------------- */

@Composable
private fun ChatThread(
    chat: Chat,
    reducedMotion: Boolean,
    hapticsEnabled: Boolean,
    onBack: () -> Unit,
    onReplySent: (String, String, String?) -> Unit,
) {
    val messages = remember(chat.id) { mutableStateListOf<Message>().apply { addAll(chat.messages) } }
    var input by remember(chat.id) { mutableStateOf("") }
    var replyTo by remember(chat.id) { mutableStateOf<Message?>(null) }
    var peerTyping by remember(chat.id) { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current

    LaunchedEffect(messages.size, peerTyping) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem((messages.size - 1).coerceAtLeast(0))
        }
    }

    fun send() {
        val text = input.trim()
        if (text.isEmpty()) return
        val reply = replyTo
        messages.add(
            Message(
                id = "local-${System.currentTimeMillis()}",
                fromMe = true,
                text = text,
                time = "now",
                replyTo = reply?.text,
            ),
        )
        onReplySent(chat.id, text, reply?.id)
        input = ""
        replyTo = null
        scope.launch {
            delay(900)
            peerTyping = true
            delay(1300)
            peerTyping = false
            messages.add(
                Message(
                    id = "auto-${System.currentTimeMillis()}",
                    fromMe = false,
                    text = if (text.endsWith("?")) "Good question — let's talk about it." else "Got it!",
                    time = "now",
                ),
            )
        }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding().navigationBarsPadding()) {
        // Header
        Row(
            Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surface)
                .padding(horizontal = 4.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.Outlined.ArrowBack, contentDescription = "Back to chats", tint = MaterialTheme.colorScheme.onSurface)
            }
            InitialsAvatar(chat.initials, chat.accent, size = 36)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(chat.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    if (peerTyping) "typing…" else chat.status,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (chat.online) HaloColors.Online else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = {}) {
                Icon(Icons.Outlined.MoreVert, contentDescription = "Conversation options", tint = MaterialTheme.colorScheme.onSurface)
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

        // Messages
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            items(messages, key = { it.id }) { message ->
                MessageBubble(
                    message = message,
                    chat = chat,
                    reducedMotion = reducedMotion,
                    onReact = {
                        val idx = messages.indexOfFirst { it.id == message.id }
                        if (idx >= 0) {
                            val current = messages[idx]
                            messages[idx] = if (current.reaction == null) current.copy(reaction = "❤️") else current.copy(reaction = null)
                        }
                        if (hapticsEnabled) haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    },
                    onSwipeReply = {
                        replyTo = message
                        if (hapticsEnabled) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    },
                )
            }
            if (peerTyping) {
                item(key = "typing") {
                    Row(
                        Modifier
                            .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 7.dp))
                            .background(MaterialTheme.colorScheme.surface)
                            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 7.dp))
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                    ) {
                        Text("● ● ●", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
                    }
                }
            }
        }

        // Composer
        Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface).padding(horizontal = 10.dp, vertical = 8.dp)) {
            val reply = replyTo
            if (reply != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(bottom = 6.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("Replying to ${if (reply.fromMe) "yourself" else chat.name}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                        Text(reply.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { replyTo = null }, modifier = Modifier.size(30.dp)) {
                        Icon(Icons.Outlined.Close, contentDescription = "Cancel reply", modifier = Modifier.size(18.dp))
                    }
                }
            }
            Row(verticalAlignment = Alignment.Bottom) {
                IconButton(onClick = {}) {
                    Icon(Icons.Outlined.Add, contentDescription = "Add attachment", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                BasicTextField(
                    value = input,
                    onValueChange = { input = it },
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(22.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = 14.dp, vertical = 11.dp),
                    textStyle = TextStyle(color = MaterialTheme.colorScheme.onSurface, fontSize = 15.sp),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    maxLines = 4,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { send() }),
                    decorationBox = { inner ->
                        if (input.isEmpty()) {
                            Text("Message", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 15.sp)
                        }
                        inner()
                    },
                )
                Spacer(Modifier.width(6.dp))
                val sendEnabled = input.isNotBlank()
                IconButton(
                    onClick = { send() },
                    enabled = sendEnabled,
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(if (sendEnabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant),
                ) {
                    Icon(
                        Icons.Outlined.Send,
                        contentDescription = "Send message",
                        tint = if (sendEnabled) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun MessageBubble(
    message: Message,
    chat: Chat,
    reducedMotion: Boolean,
    onReact: () -> Unit,
    onSwipeReply: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val offsetX = remember(message.id) { androidx.compose.animation.core.Animatable(0f) }
    var showBurst by remember(message.id) { mutableStateOf(false) }
    var burstTick by remember(message.id) { mutableIntStateOf(0) }

    LaunchedEffect(burstTick) {
        if (burstTick > 0) {
            delay(650)
            showBurst = false
        }
    }

    val maxWidth = 300.dp
    val bubbleColor = if (message.fromMe) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface
    val textColor = if (message.fromMe) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    val shape = RoundedCornerShape(
        topStart = 20.dp,
        topEnd = 20.dp,
        bottomStart = if (message.fromMe) 20.dp else 7.dp,
        bottomEnd = if (message.fromMe) 7.dp else 20.dp,
    )

    Column(Modifier.fillMaxWidth()) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = if (message.fromMe) 44.dp else 0.dp, end = if (message.fromMe) 0.dp else 44.dp),
        horizontalArrangement = if (message.fromMe) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Bottom,
    ) {
        if (!message.fromMe) {
            SwipeReplyHint(visible = offsetX.value > 8f, progress = (offsetX.value / 64f).coerceIn(0f, 1f))
            Spacer(Modifier.width(4.dp))
        }
        Box(
            Modifier
                .widthIn(max = maxWidth)
                .graphicsLayer { translationX = offsetX.value }
                .clip(shape)
                .background(bubbleColor)
                .then(
                    if (message.fromMe) Modifier else Modifier.border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape),
                )
                .pointerInput(message.id, reducedMotion) {
                    detectHorizontalDragGestures(
                        onHorizontalDrag = { change, dragAmount ->
                            change.consume()
                            scope.launch {
                                val next = (offsetX.value + dragAmount).coerceIn(-20f, 96f)
                                offsetX.snapTo(next)
                            }
                        },
                        onDragEnd = {
                            val shouldReply = offsetX.value > 56f
                            if (shouldReply) onSwipeReply()
                            scope.launch {
                                offsetX.animateTo(
                                    0f,
                                    if (reducedMotion) tween(0) else spring(dampingRatio = 0.58f, stiffness = Spring.StiffnessMediumLow),
                                )
                            }
                        },
                        onDragCancel = {
                            scope.launch {
                                offsetX.animateTo(0f, if (reducedMotion) tween(0) else spring())
                            }
                        },
                    )
                }
                .pointerInput(message.id) {
                    detectTapGestures(
                        onDoubleTap = {
                            onReact()
                            showBurst = true
                            burstTick += 1
                        },
                    )
                }
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Column {
                if (message.replyTo != null) {
                    Column(
                        Modifier
                            .padding(bottom = 6.dp)
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (message.fromMe) Color.White.copy(alpha = 0.16f) else MaterialTheme.colorScheme.surfaceVariant)
                            .padding(horizontal = 8.dp, vertical = 5.dp),
                    ) {
                        Text(
                            "Reply",
                            color = textColor.copy(alpha = 0.75f),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            message.replyTo,
                            color = textColor.copy(alpha = 0.9f),
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Text(message.text, color = textColor, style = MaterialTheme.typography.bodyLarge)
                Text(
                    message.time,
                    color = textColor.copy(alpha = 0.72f),
                    fontSize = 10.sp,
                    modifier = Modifier.align(Alignment.End).padding(top = 2.dp),
                )
            }

            HeartBurst(
                visible = showBurst,
                reducedMotion = reducedMotion,
                tint = HaloColors.Heart,
                size = 64,
                modifier = Modifier.align(Alignment.Center),
            )
        }
        if (message.fromMe) {
            Spacer(Modifier.width(4.dp))
            SwipeReplyHint(visible = offsetX.value < -8f, progress = (-offsetX.value / 64f).coerceIn(0f, 1f), mirrored = true)
        }
    }

    if (message.reaction != null) {
        Row(
            Modifier.fillMaxWidth().padding(top = 2.dp),
            horizontalArrangement = if (message.fromMe) Arrangement.End else Arrangement.Start,
        ) {
            Box(
                Modifier
                    .padding(horizontal = 6.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape)
                    .padding(horizontal = 7.dp, vertical = 2.dp),
            ) {
                Text(message.reaction, fontSize = 12.sp)
            }
        }
    }
    }
}

@Composable
private fun SwipeReplyHint(visible: Boolean, progress: Float, mirrored: Boolean = false) {
    val bg = MaterialTheme.colorScheme.surfaceVariant
    Box(
        Modifier
            .size(26.dp)
            .graphicsLayer {
                alpha = if (visible) progress else 0f
                scaleX = 0.6f + progress * 0.4f
                scaleY = 0.6f + progress * 0.4f
            }
            .clip(CircleShape)
            .background(bg),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            Icons.Outlined.Send,
            contentDescription = "Reply",
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(14.dp).graphicsLayer { rotationZ = 180f },
        )
    }
}

@Composable
private fun HeartBurst(visible: Boolean, reducedMotion: Boolean, tint: Color, size: Int, modifier: Modifier = Modifier) {
    AnimatedVisibility(
        visible = visible,
        enter = scaleIn(if (reducedMotion) tween(0) else spring(dampingRatio = 0.5f, stiffness = Spring.StiffnessMedium)) + fadeIn(tween(90)),
        exit = scaleOut(tween(160)) + fadeOut(tween(160)),
        modifier = modifier,
    ) {
        Icon(
            Icons.Outlined.Favorite,
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(size.dp),
        )
    }
}

/* ------------------------------- Feed ------------------------------- */

@Composable
private fun FeedScreen(reducedMotion: Boolean, hapticsEnabled: Boolean) {
    val liked = remember { mutableStateMapOf<String, Boolean>().apply { MockData.posts.forEach { put(it.id, it.liked) } } }
    val likeCounts = remember { mutableStateMapOf<String, Int>().apply { MockData.posts.forEach { put(it.id, it.likes) } } }
    val haptics = LocalHapticFeedback.current

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Feed", style = MaterialTheme.typography.headlineLarge, modifier = Modifier.weight(1f))
            Text(
                "Static demo",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            )
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 24.dp),
        ) {
            item(key = "stories") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    items(MockData.stories, key = { it.id }) { story ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Box(
                                Modifier
                                    .size(64.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (story.seen) SolidColor(MaterialTheme.colorScheme.outline)
                                        else Brush.sweepGradient(listOf(HaloColors.Cobalt, Color(0xFF8A63FF), Color(0xFFFF5C85), HaloColors.Cobalt)),
                                    )
                                    .padding(3.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Box(
                                    Modifier
                                        .fillMaxSize()
                                        .clip(CircleShape)
                                        .background(MaterialTheme.colorScheme.surface)
                                        .padding(3.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    InitialsAvatar(story.initials, story.accent, size = 50)
                                }
                            }
                            Spacer(Modifier.height(5.dp))
                            Text(story.name, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            items(MockData.posts, key = { it.id }) { post ->
                PostCard(
                    post = post,
                    liked = liked[post.id] == true,
                    likeCount = likeCounts[post.id] ?: post.likes,
                    reducedMotion = reducedMotion,
                    onToggleLike = {
                        val next = !(liked[post.id] ?: false)
                        liked[post.id] = next
                        likeCounts[post.id] = (likeCounts[post.id] ?: post.likes) + if (next) 1 else -1
                        if (hapticsEnabled) haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    },
                )
                Spacer(Modifier.height(18.dp))
            }
        }
    }
}

@Composable
private fun PostCard(
    post: Post,
    liked: Boolean,
    likeCount: Int,
    reducedMotion: Boolean,
    onToggleLike: () -> Unit,
) {
    var showBurst by remember(post.id) { mutableStateOf(false) }
    var burstTick by remember(post.id) { mutableIntStateOf(0) }

    LaunchedEffect(burstTick) {
        if (burstTick > 0) {
            delay(650)
            showBurst = false
        }
    }

    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            InitialsAvatar(post.initials, post.accent, size = 38)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(post.author, style = MaterialTheme.typography.titleMedium)
                Text(post.handle, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(post.time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        // Media placeholder drawn with gradients; no external images.
        val brush = when (post.media) {
            "dusk" -> Brush.linearGradient(listOf(Color(0xFFFFB56B), Color(0xFFFF7A8A), Color(0xFF8F5BD6), Color(0xFF27306B)))
            "harbor" -> Brush.verticalGradient(listOf(Color(0xFFCFE8FF), Color(0xFF8FC6F5), Color(0xFF2E73B8), Color(0xFF15406F)))
            else -> Brush.linearGradient(listOf(Color(0xFFE7F2E9), Color(0xFFBFE0D2), Color(0xFF6EB7A3), Color(0xFF1D5A54)))
        }
        Box(
            Modifier
                .fillMaxWidth()
                .height(300.dp)
                .background(brush)
                .pointerInput(post.id, reducedMotion) {
                    detectTapGestures(
                        onDoubleTap = {
                            if (!liked) onToggleLike()
                            showBurst = true
                            burstTick += 1
                        },
                    )
                },
            contentAlignment = Alignment.Center,
        ) {
            HeartBurst(
                visible = showBurst,
                reducedMotion = reducedMotion,
                tint = Color.White,
                size = 92,
            )
        }

        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onToggleLike) {
                Icon(
                    if (liked) Icons.Outlined.Favorite else Icons.Outlined.FavoriteBorder,
                    contentDescription = if (liked) "Unlike" else "Like",
                    tint = if (liked) HaloColors.Heart else MaterialTheme.colorScheme.onSurface,
                )
            }
            IconButton(onClick = {}) {
                Icon(Icons.Outlined.Email, contentDescription = "Comments", tint = MaterialTheme.colorScheme.onSurface)
            }
            IconButton(onClick = {}) {
                Icon(Icons.Outlined.Send, contentDescription = "Share", tint = MaterialTheme.colorScheme.onSurface)
            }
        }

        Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 14.dp)) {
            Text("$likeCount likes", style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(2.dp))
            Text(
                buildString { append(post.author); append("  "); append(post.caption) },
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(2.dp))
            Text("View all comments", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/* ------------------------------- Profile ------------------------------- */

@Composable
private fun ProfileScreen(hapticsEnabled: Boolean, onHapticsChange: (Boolean) -> Unit) {
    val dark = androidx.compose.foundation.isSystemInDarkTheme()
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Profile", style = MaterialTheme.typography.headlineLarge, modifier = Modifier.weight(1f))
            Text(
                "Static demo",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            )
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                InitialsAvatar("J", 0, size = 76)
                Spacer(Modifier.width(16.dp))
                Column(Modifier.weight(1f)) {
                    Text("Jáchym", style = MaterialTheme.typography.titleLarge)
                    Text("Demo profile · ${if (dark) "dark" else "light"} system theme", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatCard("Chats", "5", Modifier.weight(1f))
                StatCard("Posts", "3", Modifier.weight(1f))
                StatCard("Services", "4", Modifier.weight(1f))
            }
            Text("Preferences", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(MaterialTheme.colorScheme.surface)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp)),
            ) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Haptics", style = MaterialTheme.typography.titleMedium)
                        Text("A short tick on reactions and swipes", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Switch(
                        checked = hapticsEnabled,
                        onCheckedChange = onHapticsChange,
                        colors = SwitchDefaults.colors(checkedTrackColor = MaterialTheme.colorScheme.primary),
                    )
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Connected services", style = MaterialTheme.typography.titleMedium)
                        Text("WhatsApp, Telegram, Matrix, Discord", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text("Connect", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Backend", style = MaterialTheme.typography.titleMedium)
                        Text("Rust service placeholder — not wired yet", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text("Status", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                }
            }
        }
    }
}

@Composable
private fun StatCard(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp))
            .padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.titleLarge)
    }
}
