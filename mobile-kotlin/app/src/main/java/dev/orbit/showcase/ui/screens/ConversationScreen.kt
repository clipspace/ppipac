@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)


package dev.orbit.showcase.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.BubbleDensity
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.MessageStatus
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.DatePill
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.MessageBubble
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitBadge
import dev.orbit.showcase.ui.components.OrbitAttachmentSheet
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitComposer
import dev.orbit.showcase.ui.components.OrbitGalleryGrid
import dev.orbit.showcase.ui.components.OrbitKeyValue
import dev.orbit.showcase.ui.components.OrbitListRow
import dev.orbit.showcase.ui.components.OrbitPhotos
import dev.orbit.showcase.ui.components.OrbitRecorderSheet
import dev.orbit.showcase.ui.components.OrbitSegmented
import dev.orbit.showcase.ui.components.OrbitStickerPicker
import dev.orbit.showcase.ui.components.OrbitThreadPanel
import dev.orbit.showcase.ui.components.OrbitVoiceRecorder
import dev.orbit.showcase.ui.components.OrbitChip
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitSheet
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitToggle
import dev.orbit.showcase.ui.components.ReactionTrayOverlay
import dev.orbit.showcase.ui.components.SystemNotice
import dev.orbit.showcase.ui.components.TypingBubble
import dev.orbit.showcase.ui.components.e1
import dev.orbit.showcase.ui.components.glass
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun ConversationScreen(store: OrbitStore, chatId: String, paneMode: Boolean = false) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val chat = store.chat(chatId)
    if (chat == null) {
        Box(Modifier.fillMaxSize().background(c.bg), contentAlignment = Alignment.Center) {
            EmptyState(
                glyph = Glyph.Chats, title = "Chat unavailable",
                body = "This conversation was deleted or is no longer available.",
                primaryLabel = "Back to chats", onPrimary = { store.pop() },
            )
        }
        return
    }
    val user = if (chat.kind == "dm") chat.members.firstOrNull { it != store.me.id }?.let { store.user(it) } else null
    val messages = store.messagesFor(chatId)
    val state = store.dataState
    val listState = rememberLazyListState()
    val input = store.drafts[chatId].orEmpty()
    val focusRequester = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current

    var replyToId by remember(chatId) { mutableStateOf<String?>(null) }
    var editId by remember(chatId) { mutableStateOf<String?>(null) }
    var trayMessageId by remember(chatId) { mutableStateOf<String?>(null) }
    var showAttach by remember(chatId) { mutableStateOf(false) }
    var showInfo by remember(chatId) { mutableStateOf(false) }
    var highlightedId by remember(chatId) { mutableStateOf<String?>(null) }
    var searchQuery by remember(chatId) { mutableStateOf<String?>(null) }
    var threadParentId by remember(chatId) { mutableStateOf<String?>(null) }
    var forwardMessageId by remember(chatId) { mutableStateOf<String?>(null) }
    var infoMessageId by remember(chatId) { mutableStateOf<String?>(null) }
    var showGallery by remember(chatId) { mutableStateOf(false) }
    var galleryViewOnce by remember(chatId) { mutableStateOf(false) }
    var showRecorder by remember(chatId) { mutableStateOf(false) }
    var showVoiceRec by remember(chatId) { mutableStateOf(false) }
    var showStickers by remember(chatId) { mutableStateOf(false) }
    var showSchedule by remember(chatId) { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current
    val pinnedMessage = messages.lastOrNull { it.pinned && !it.isSystem }

    val replyTo = replyToId?.let { id -> messages.firstOrNull { it.id == id } }
    val editTarget = editId?.let { id -> messages.firstOrNull { it.id == id } }
    val visibleMessages = when (state) {
        DataState.EMPTY -> emptyList()
        else -> {
            val q = searchQuery?.trim().orEmpty()
            if (q.isEmpty()) messages else messages.filter { it.authorId == "system" || it.body.contains(q, ignoreCase = true) }
        }
    }
    val typingShown = chat.typing && state != DataState.LOADING && state != DataState.ERROR && state != DataState.EMPTY && visibleMessages.isNotEmpty()

    // Voice playback ticker (50ms while any voice note plays)
    val hasPlayingVoice = messages.any { it.voice?.playing == true }
    LaunchedEffect(hasPlayingVoice) {
        while (hasPlayingVoice) {
            delay(50)
            store.tickVoices(50)
        }
    }

    // Auto-scroll to bottom on new messages / typing
    LaunchedEffect(messages.size, typingShown, state) {
        if (state == DataState.READY || state == DataState.OFFLINE) {
            val target = 0
            if (reduced) listState.scrollToItem(target) else runCatching { listState.animateScrollToItem(target) }
        }
    }

    // Reply highlight flash timeout
    LaunchedEffect(highlightedId) {
        if (highlightedId != null) {
            delay(if (reduced) 1400 else 950)
            highlightedId = null
        }
    }

    fun jumpToMessage(targetId: String) {
        val idx = messages.indexOfFirst { it.id == targetId }
        if (idx < 0) return
        val base = 1 + (if (typingShown) 1 else 0)
        val revIndex = base + (messages.lastIndex - idx)
        highlightedId = targetId
        scope.launch { listState.animateScrollToItem(revIndex.coerceAtLeast(0)) }
    }

    fun submit() {
        val text = input.trim()
        if (text.isEmpty()) return
        if (editTarget != null) {
            store.editMessage(chatId, editTarget.id, text)
            editId = null
            store.setDraft(chatId, "")
            haptics.confirm()
            return
        }
        if (!chat.capabilities.send) {
            store.showSnackbar("You can't send messages in this chat.")
            return
        }
        store.sendMessage(chatId, text, replyTo)
        replyToId = null
        haptics.confirm()
    }

    Box(Modifier.fillMaxSize().background(c.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            // Glass chat top bar (whitelisted glass surface over scrolling content)
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(56.dp)
                    .background(c.glassFill)
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (!paneMode) {
                    OrbitIconButton(Glyph.Back, "Back to chats", onClick = { store.pop() }, tint = c.text)
                } else {
                    Spacer(Modifier.width(8.dp))
                }
                OrbitAvatar(
                    initials = if (chat.kind == "group") chat.title.orEmpty().take(1) else user?.initials ?: "?",
                    colorKey = user?.colorKey ?: 3,
                    size = 36.dp,
                    photo = user?.photo,
                )
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText(
                        chat.title ?: "Chat",
                        style = Orbit.type.titleSm,
                        color = c.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() },
                    )
                    val statusText = when {
                        chat.typing -> "typing…"
                        chat.kind == "group" -> "${chat.members.size} members"
                        user?.online == true -> "online"
                        else -> user?.lastSeen ?: "last seen recently"
                    }
                    OrbitText(
                        statusText,
                        style = Orbit.type.caption,
                        color = when {
                            chat.typing -> c.cobaltText
                            user?.online == true && chat.kind == "dm" -> c.emerald
                            else -> c.text3
                        },
                        maxLines = 1,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                if (chat.capabilities.call) {
                    OrbitIconButton(Glyph.Phone, "Call ${chat.title.orEmpty()}", onClick = { store.startCall(chatId) }, tint = c.text)
                }
                OrbitIconButton(Glyph.Info, "Conversation info", onClick = { showInfo = true }, tint = c.text)
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.hairline))

            if (state == DataState.OFFLINE) {
                OfflineBanner(
                    onRetry = { store.dataState = DataState.READY },
                    text = "Offline. Messages will send when you reconnect.",
                )
            }
            if (!chat.capabilities.send) {
                Row(
                    Modifier.fillMaxWidth().background(c.surface2).padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIcon(Glyph.Lock, null, size = 16.dp, tint = c.text2)
                    Spacer(Modifier.width(8.dp))
                    OrbitText("You can't send messages in this chat.", style = Orbit.type.meta, color = c.text2)
                }
            }
            if (pinnedMessage != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .background(c.surface2)
                        .clickable(role = Role.Button, onClickLabel = "Jump to pinned message") { jumpToMessage(pinnedMessage.id) }
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.width(3.dp).height(20.dp).clip(OrbitShapes.pill).background(c.cobalt))
                    Spacer(Modifier.width(8.dp))
                    OrbitIcon(Glyph.Pin, null, size = 15.dp, tint = c.cobaltText)
                    Spacer(Modifier.width(6.dp))
                    Column(Modifier.weight(1f)) {
                        OrbitText("Pinned message", style = Orbit.type.caption, color = c.cobaltText)
                        OrbitText(
                            pinnedMessage.body.ifBlank { pinnedMessage.kind.name.lowercase() },
                            style = Orbit.type.meta, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    OrbitIcon(Glyph.ArrowDown, null, size = 16.dp, tint = c.text3)
                }
            }
            val disappearingSec = store.disappearing[chatId] ?: 0
            if (disappearingSec > 0) {
                Row(
                    Modifier.fillMaxWidth().background(c.surface2).padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIcon(Glyph.Clock, null, size = 14.dp, tint = c.text2)
                    Spacer(Modifier.width(6.dp))
                    OrbitText(
                        if (disappearingSec == 86400) "Disappearing messages: 24 hours" else "Disappearing messages: 7 days",
                        style = Orbit.type.caption, color = c.text2,
                    )
                }
            }
            if (chatId in store.blockedChats) {
                Row(
                    Modifier.fillMaxWidth().background(c.surface2).padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIcon(Glyph.Lock, null, size = 16.dp, tint = c.danger)
                    Spacer(Modifier.width(8.dp))
                    OrbitText("You blocked ${chat.title.orEmpty()}. Unblock to send messages.", style = Orbit.type.meta, color = c.text, modifier = Modifier.weight(1f))
                    OrbitButton("Unblock", onClick = { store.toggleBlock(chatId) }, kind = ButtonKind.TEXT, fillWidth = false)
                }
            }
            if (searchQuery != null) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    dev.orbit.showcase.ui.components.OrbitTextField(
                        value = searchQuery.orEmpty(),
                        onValueChange = { searchQuery = it },
                        placeholder = "Search in chat",
                        modifier = Modifier.weight(1f),
                        leadingGlyph = Glyph.Search,
                        shape = OrbitShapes.pill,
                    )
                    OrbitIconButton(Glyph.Close, "Close search", onClick = { searchQuery = null }, tint = c.text2)
                }
            }

            // Message area
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when (state) {
                    DataState.LOADING -> ConversationSkeleton()
                    DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        EmptyState(
                            glyph = Glyph.Warn,
                            title = "Couldn't load messages.",
                            body = "Check your connection and retry. Your drafts are saved.",
                            primaryLabel = "Retry",
                            onPrimary = { store.dataState = DataState.READY },
                        )
                    }
                    else -> {
                        val usersMap = store.userMap()
                        val reelsMap = store.reelMap()
                        if (visibleMessages.isEmpty() && searchQuery.isNullOrBlank()) {
                            EmptyConversationChat(store, chatId, chat.title ?: "them", user?.initials ?: "?", user?.colorKey ?: 3)
                        } else if (visibleMessages.isEmpty() && !searchQuery.isNullOrBlank()) {
                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                EmptyState(
                                    glyph = Glyph.Search, title = "No messages match",
                                    body = "Try a different word or close search.",
                                    primaryLabel = "Close search", onPrimary = { searchQuery = null },
                                )
                            }
                        } else {
                            val reversed = visibleMessages.asReversed()
                            LazyColumn(
                                state = listState,
                                reverseLayout = true,
                                modifier = Modifier
                                    .align(Alignment.Center)
                                    .widthIn(max = 560.dp)
                                    .fillMaxWidth()
                                    .fillMaxHeight(),
                                contentPadding = PaddingValues(horizontal = 8.dp),
                            ) {
                                item(key = "bottom_spacer") { Spacer(Modifier.height(112.dp)) }
                                if (typingShown) {
                                    item(key = "typing") {
                                        Row(
                                            Modifier.fillMaxWidth().padding(start = 8.dp, bottom = 4.dp),
                                            horizontalArrangement = Arrangement.Start,
                                        ) {
                                            TypingBubble(reduced)
                                        }
                                    }
                                }
                                items(reversed, key = { it.id }, contentType = { it.kind }) { msg ->
                                    val chronoIndex = visibleMessages.indexOfFirst { it.id == msg.id }
                                    val older = visibleMessages.getOrNull(chronoIndex - 1)
                                    val newer = visibleMessages.getOrNull(chronoIndex + 1)
                                    val topGap = when {
                                        older == null -> 8.dp
                                        older.authorId == "system" -> 8.dp
                                        msg.authorId == "system" -> 16.dp
                                        older.authorId == msg.authorId -> 2.dp
                                        else -> 12.dp
                                    }
                                    Box(Modifier.padding(top = topGap)) {
                                        if (msg.isSystem) {
                                            if (msg.body == "Today" || msg.body.contains(",")) DatePill(msg.body)
                                            else SystemNotice(msg.body)
                                        } else {
                                            val tailCorner = newer == null || newer.authorId != msg.authorId || newer.authorId == "system"
                                            val showName = chat.kind == "group" && !msg.isMine && (older == null || older.authorId != msg.authorId)
                                            MessageBubble(
                                                message = msg,
                                                chat = chat,
                                                users = usersMap,
                                                reels = reelsMap,
                                                density = store.bubbleDensity,
                                                tailCorner = tailCorner,
                                                showSenderName = showName,
                                                highlighted = highlightedId == msg.id,
                                                onSwipeReply = {
                                                    replyToId = msg.id
                                                    editId = null
                                                    haptics.tick()
                                                    focusRequester.requestFocus()
                                                },
                                                onLongPress = { trayMessageId = msg.id },
                                                onDoubleTap = {
                                                    store.toggleMessageReaction(chatId, msg.id, "❤️")
                                                    haptics.tick()
                                                },
                                                onVote = { optionId -> store.votePoll(chatId, msg.id, optionId) },
                                                onRetry = { store.retryMessage(chatId, msg.id) },
                                                onOpenReel = { reelId -> store.push(Route.ReelsAt(reelId, fromChat = true)) },
                                                onOpenMedia = { photos, index -> store.push(Route.Lightbox(photos, index)) },
                                                onVoiceToggle = { store.toggleVoice(chatId, msg.id) },
                                                onVoiceSeek = { f -> store.seekVoice(chatId, msg.id, f) },
                                                onVoiceSpeed = { store.cycleVoiceSpeed(chatId, msg.id) },
                                                onReactionTap = { emoji ->
                                                    store.toggleMessageReaction(chatId, msg.id, emoji)
                                                    haptics.tick()
                                                },
                                                onReplyTap = { targetId -> jumpToMessage(targetId) },
                                                onOpenThread = { msgToOpen -> threadParentId = msgToOpen.id },
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Scroll-to-bottom pill (>600dp from bottom)
                val scrolledUp by remember {
                    derivedStateOf {
                        listState.firstVisibleItemIndex > 3 || (listState.firstVisibleItemIndex > 0 && listState.firstVisibleItemScrollOffset > 300)
                    }
                }
                if (scrolledUp && state != DataState.LOADING && state != DataState.ERROR) {
                    val unreadBelow = messages.count { !it.isMine && !it.isSystem && it.id != highlightedId }
                    Row(
                        Modifier
                            .align(Alignment.BottomCenter)
                            .padding(bottom = 96.dp)
                            .height(48.dp)
                            .e1(OrbitShapes.pill)
                            .clip(OrbitShapes.pill)
                            .background(c.surface)
                            .border(1.dp, c.hairline, OrbitShapes.pill)
                            .clickable(role = Role.Button, onClickLabel = "Scroll to latest message") {
                                haptics.tick()
                                scope.launch {
                                    if (reduced) listState.scrollToItem(0) else listState.animateScrollToItem(0)
                                }
                            }
                            .padding(horizontal = 12.dp)
                            .semantics { contentDescription = "Scroll to latest messages" },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OrbitIcon(Glyph.ArrowDown, null, size = 20.dp, tint = c.text)
                        if (unreadBelow > 0) {
                            Spacer(Modifier.width(8.dp))
                            OrbitBadge(unreadBelow, maxCount = 9)
                        }
                    }
                }
            }
        }

        // Floating glass composer over content, 8dp margin above IME
        if (state != DataState.ERROR && state != DataState.LOADING && chat.capabilities.send && chatId !in store.blockedChats) {
            Column(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .widthIn(max = 640.dp)
                    .navigationBarsPadding()
                    .imePadding()
                    .padding(horizontal = 8.dp, vertical = 8.dp),
            ) {
                // Mention autocomplete for group chats (typing "@")
                if (chat.kind == "group") {
                    val at = input.lastIndexOf('@')
                    if (at >= 0) {
                        val token = input.substring(at + 1)
                        if (token.none { it.isWhitespace() }) {
                            val candidates = chat.members.filter { it != store.me.id }.mapNotNull { store.user(it) }
                                .filter { token.isEmpty() || it.name.startsWith(token, ignoreCase = true) || it.handle.removePrefix("@").startsWith(token, ignoreCase = true) }
                            if (candidates.isNotEmpty()) {
                                Row(
                                    Modifier.fillMaxWidth().padding(bottom = 6.dp).horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    candidates.forEach { u ->
                                        OrbitChip(
                                            text = "${u.name}  ${u.handle}",
                                            selected = false,
                                            glyph = Glyph.You,
                                            onClick = {
                                                store.setDraft(chatId, input.substring(0, at) + "@${u.name.substringBefore(" ")} ")
                                                haptics.tick()
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                OrbitComposer(
                    value = input,
                    onValueChange = { store.setDraft(chatId, it) },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = "Message",
                    replyTitle = when {
                        editTarget != null -> "Editing message"
                        replyTo != null -> "Replying to ${if (replyTo.isMine) "yourself" else (user?.name ?: chat.title ?: "Orbit")}"
                        else -> null
                    },
                    replyPreview = when {
                        editTarget != null -> editTarget.body
                        replyTo != null -> if (replyTo.body.isNotBlank()) replyTo.body else "Attachment"
                        else -> null
                    },
                    editing = editTarget != null,
                    onCancelContext = {
                        if (editTarget != null) {
                            editId = null
                            store.setDraft(chatId, "")
                        } else {
                            replyToId = null
                        }
                    },
                    onAttach = { showAttach = true },
                    onSticker = { showStickers = true },
                    onCamera = { showAttach = true },
                    onSend = { submit() },
                    onSchedule = { showSchedule = true },
                    sendEnabled = input.isNotBlank(),
                )
            }
        }

        // Reaction tray / context menu overlay
        trayMessageId?.let { id ->
            val msg = messages.firstOrNull { it.id == id }
            if (msg != null) {
                ReactionTrayOverlay(
                    message = msg,
                    canDelete = chat.capabilities.delete,
                    onReact = { emoji ->
                        store.toggleMessageReaction(chatId, msg.id, emoji)
                        haptics.confirm()
                    },
                    onReply = {
                        replyToId = msg.id
                        editId = null
                    },
                    onDelete = {
                        store.deleteMessage(chatId, msg.id)
                        haptics.confirm()
                        store.showSnackbar("Message deleted.")
                    },
                    onDismiss = { trayMessageId = null },
                    onEdit = if (chat.capabilities.edit && msg.isMine && msg.kind == dev.orbit.showcase.data.MessageKind.TEXT) {
                        {
                            editId = msg.id
                            replyToId = null
                            store.setDraft(chatId, msg.body)
                        }
                    } else null,
                    onCopy = if (msg.body.isNotBlank()) {
                        {
                            clipboard.setText(AnnotatedString(msg.body))
                            store.showSnackbar("Text copied.")
                        }
                    } else null,
                    onForward = { forwardMessageId = msg.id },
                    onThread = { threadParentId = msg.id },
                    onPin = { store.togglePinMessage(chatId, msg.id) },
                    onInfo = { infoMessageId = msg.id },
                )
            } else {
                trayMessageId = null
            }
        }

        // Attachment sheet (4-column tiles, capability filtered)
        if (showAttach) {
            OrbitSheet(onDismiss = { showAttach = false }) {
                OrbitAttachmentSheet(capabilities = chat.capabilities, onPick = { kind ->
                    showAttach = false
                    haptics.tick()
                    when (kind) {
                        "photo", "gallery" -> { galleryViewOnce = false; showGallery = true }
                        "view_once" -> { galleryViewOnce = true; showGallery = true }
                        "camera" -> store.requestPermission("camera") { store.sendAttachment(chatId, "camera") }
                        "video" -> showRecorder = true
                        "voice" -> store.requestPermission("microphone") { showVoiceRec = true }
                        "audio" -> store.sendAttachment(chatId, "audio")
                        "document" -> store.sendAttachment(chatId, "document")
                        "contact" -> store.sendAttachment(chatId, "contact")
                        "location" -> store.requestPermission("location") { store.sendAttachment(chatId, "location") }
                        "sticker" -> showStickers = true
                        "poll" -> store.sendAttachment(chatId, "poll")
                        "reel" -> store.sendAttachment(chatId, "reel")
                    }
                })
            }
        }

        // Emoji / sticker / GIF picker
        if (showStickers) {
            OrbitSheet(onDismiss = { showStickers = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText("Stickers and emoji", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(8.dp))
                    OrbitStickerPicker(
                        onEmoji = { emoji -> store.setDraft(chatId, input + emoji); showStickers = false },
                        onSticker = { emoji -> showStickers = false; store.sendSticker(chatId, emoji) },
                        onGif = { photo -> showStickers = false; store.sendAlbum(chatId, listOf(photo)) },
                    )
                }
            }
        }

        // Gallery / media picker with multi-select, select-all and view-once mode
        if (showGallery) {
            var gallerySelection by remember(chatId, galleryViewOnce) { mutableStateOf(emptyList<String>()) }
            OrbitSheet(onDismiss = { showGallery = false; galleryViewOnce = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OrbitText(if (galleryViewOnce) "View once photo" else "Choose photos", style = Orbit.type.title, color = c.text, modifier = Modifier.weight(1f))
                        OrbitIconButton(Glyph.Close, "Close gallery", onClick = { showGallery = false; galleryViewOnce = false }, iconSize = 20.dp, tint = c.text2)
                    }
                    OrbitText(
                        if (galleryViewOnce) "The photo disappears after the recipient opens it." else "Pick up to 4 photos to send as an album.",
                        style = Orbit.type.bodySm, color = c.text2,
                    )
                    Spacer(Modifier.height(8.dp))
                    Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                        OrbitGalleryGrid(
                            photos = OrbitPhotos.allKeys,
                            selected = gallerySelection,
                            columns = 3,
                            onToggle = { photo ->
                                gallerySelection = when {
                                    galleryViewOnce -> if (photo in gallerySelection) emptyList() else listOf(photo)
                                    photo in gallerySelection -> gallerySelection - photo
                                    gallerySelection.size < 4 -> gallerySelection + photo
                                    else -> gallerySelection
                                }
                            },
                            onSelectAll = {
                                val all = OrbitPhotos.allKeys
                                gallerySelection = when {
                                    galleryViewOnce -> listOf(all.first())
                                    gallerySelection.size >= all.size -> emptyList()
                                    else -> all.take(4)
                                }
                            },
                            onClearSelection = { gallerySelection = emptyList() },
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    OrbitButton(
                        text = when {
                            gallerySelection.isEmpty() -> "Select photos to send"
                            galleryViewOnce -> "Send view once photo"
                            gallerySelection.size == 1 -> "Send photo"
                            else -> "Send ${gallerySelection.size} photos"
                        },
                        onClick = {
                            if (gallerySelection.isNotEmpty()) {
                                haptics.confirm()
                                store.sendAlbum(chatId, gallerySelection, viewOnce = galleryViewOnce)
                                showGallery = false
                                galleryViewOnce = false
                                gallerySelection = emptyList()
                            }
                        },
                        enabled = gallerySelection.isNotEmpty(),
                    )
                }
            }
        }

        // Mock camera recorder for video / reels
        if (showRecorder) {
            OrbitSheet(onDismiss = { showRecorder = false }) {
                OrbitRecorderSheet(
                    onCaptured = { _, sec ->
                        showRecorder = false
                        haptics.confirm()
                        store.sendAttachment(chatId, "video")
                        store.showSnackbar("Clip recorded, ${sec}s.")
                    },
                    onClose = { showRecorder = false },
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }
        }

        // Hold-to-record voice note
        if (showVoiceRec) {
            OrbitSheet(onDismiss = { showVoiceRec = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText("Voice note", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(8.dp))
                    OrbitVoiceRecorder(
                        onSend = { ms -> showVoiceRec = false; store.sendVoiceRecorded(chatId, ms) },
                        onCancel = { store.showSnackbar("Recording cancelled.") },
                    )
                }
            }
        }

        // Schedule send
        if (showSchedule) {
            OrbitSheet(onDismiss = { showSchedule = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText("Schedule send", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(4.dp))
                    OrbitText("Choose when ${chat.title.orEmpty()} gets this message.", style = Orbit.type.bodySm, color = c.text2)
                    Spacer(Modifier.height(8.dp))
                    (0..3).forEach { i ->
                        val label = OrbitLogic.formatScheduleOption(i)
                        OrbitListRow(
                            title = label,
                            subtitle = if (i == 0) "Sends in one hour" else "Queues while Orbit is closed",
                            glyph = Glyph.Clock,
                            onClick = {
                                if (input.isNotBlank()) {
                                    store.scheduleMessage(chatId, input, label)
                                    showSchedule = false
                                }
                            },
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    OrbitButton("Cancel", onClick = { showSchedule = false }, kind = ButtonKind.SECONDARY)
                }
            }
        }

        // Thread panel
        threadParentId?.let { parentId ->
            val parent = messages.firstOrNull { it.id == parentId }
            if (parent != null) {
                OrbitSheet(onDismiss = { threadParentId = null }) {
                    OrbitThreadPanel(
                        parent = parent,
                        users = store.userMap(),
                        initialReplies = store.threads[parentId].orEmpty(),
                        onSend = { text -> store.addThreadReply(chatId, parentId, text) },
                        onClose = { threadParentId = null },
                        modifier = Modifier.padding(horizontal = 20.dp),
                    )
                }
            }
        }

        // Forward picker
        forwardMessageId?.let { msgId ->
            val msg = messages.firstOrNull { it.id == msgId }
            if (msg != null) {
                OrbitSheet(onDismiss = { forwardMessageId = null }) {
                    Column(Modifier.padding(horizontal = 20.dp)) {
                        OrbitText("Forward to", style = Orbit.type.title, color = c.text)
                        Spacer(Modifier.height(8.dp))
                        Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                            store.chats.filter { it.id != chatId && it.capabilities.send && !it.archived }.forEach { target ->
                                OrbitListRow(
                                    title = target.title ?: "Chat",
                                    subtitle = target.preview,
                                    glyph = if (target.kind == "group") Glyph.Users else Glyph.Chats,
                                    onClick = {
                                        store.forwardMessage(target.id, msg)
                                        forwardMessageId = null
                                    },
                                )
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        OrbitButton("Cancel", onClick = { forwardMessageId = null }, kind = ButtonKind.SECONDARY)
                    }
                }
            }
        }

        // Message info / details
        infoMessageId?.let { msgId ->
            val msg = messages.firstOrNull { it.id == msgId }
            if (msg != null) {
                OrbitSheet(onDismiss = { infoMessageId = null }) {
                    Column(Modifier.padding(horizontal = 20.dp)) {
                        OrbitText("Message info", style = Orbit.type.title, color = c.text)
                        Spacer(Modifier.height(8.dp))
                        OrbitKeyValue("Sent", msg.sentAt)
                        OrbitKeyValue("Type", msg.kind.name.lowercase().replaceFirstChar { it.uppercase() })
                        OrbitKeyValue("Status", msg.status.name.lowercase().replaceFirstChar { it.uppercase() })
                        OrbitKeyValue("Delivered", if (msg.isMine && msg.status.ordinal >= MessageStatus.DELIVERED.ordinal) "Delivered" else "Pending")
                        OrbitKeyValue("Read", if (msg.isMine && msg.status == MessageStatus.READ) "Read" else "Not yet")
                        OrbitKeyValue("Reactions", msg.reactions.joinToString("  ") { "${it.emoji} ${it.count}" }.ifBlank { "None" })
                        OrbitKeyValue("Thread replies", msg.threadCount.toString(), tabular = true)
                        OrbitKeyValue("Pinned", if (msg.pinned) "Yes" else "No")
                        if (msg.viewOnce) OrbitKeyValue("View once", if (msg.opened) "Opened" else "Not opened")
                        if (msg.linkPreview != null) OrbitKeyValue("Link", msg.linkPreview.domain)
                        Spacer(Modifier.height(8.dp))
                        OrbitButton("Close", onClick = { infoMessageId = null }, kind = ButtonKind.SECONDARY)
                    }
                }
            }
        }

        // Info sheet
        if (showInfo) {
            OrbitSheet(onDismiss = { showInfo = false }) {
                ConversationInfoSheetContent(
                    store = store,
                    chatId = chatId,
                    onClose = { showInfo = false },
                    onSearchInChat = {
                        showInfo = false
                        searchQuery = ""
                    },
                    onOpenMedia = { photos, index ->
                        showInfo = false
                        store.push(Route.Lightbox(photos, index))
                    },
                )
            }
        }
    }
}

@Composable
private fun ComposerContextBar(
    title: String,
    preview: String,
    tint: Color,
    barColor: Color,
    editing: Boolean,
    onClose: () -> Unit,
) {
    val c = Orbit.colors
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = 12.dp, end = 4.dp, top = 8.dp)
            .then(if (editing) Modifier.clip(OrbitShapes.poll).background(c.surface3) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(3.dp).height(32.dp).clip(OrbitShapes.pill).background(barColor))
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            OrbitText(title, style = Orbit.type.metaMedium, color = tint, maxLines = 1)
            OrbitText(preview, style = Orbit.type.meta, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        OrbitIconButton(Glyph.Close, if (editing) "Cancel editing" else "Cancel reply", onClick = onClose, iconSize = 20.dp, tint = c.text2)
    }
}

@Composable
private fun ConversationSkeleton() {
    Column(
        Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        repeat(6) { i ->
            val mine = i % 2 == 1
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
            ) {
                OrbitSkeleton(
                    Modifier
                        .widthIn(max = 260.dp)
                        .fillMaxWidth(if (i % 3 == 0) 0.72f else 0.56f)
                        .height(if (i == 2) 120.dp else 46.dp),
                    OrbitShapes.bubble(mine, tailCorner = true),
                )
            }
        }
    }
}

@Composable
private fun EmptyConversationChat(store: OrbitStore, chatId: String, title: String, initials: String, colorKey: Int) {
    val c = Orbit.colors
    val icebreakers = listOf("Hey! How's your week going?", "Did you see the latest reel?", "Coffee on Friday?")
    Column(
        Modifier.fillMaxSize().padding(horizontal = 24.dp).padding(bottom = 100.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        OrbitAvatar(initials, colorKey, 72.dp)
        Spacer(Modifier.height(16.dp))
        OrbitText("Say hi to $title", style = Orbit.type.title, color = c.text)
        Spacer(Modifier.height(6.dp))
        OrbitText("No messages yet. Pick an opener or write your own.", style = Orbit.type.bodySm, color = c.text2)
        Spacer(Modifier.height(16.dp))
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            icebreakers.forEach { text ->
                Box(Modifier.padding(vertical = 2.dp)) {
                    OrbitChip(text = text, selected = false, onClick = { store.setDraft(chatId, text) })
                }
            }
        }
    }
}

@Composable
private fun AttachmentSheetContent(
    store: OrbitStore,
    capabilities: dev.orbit.showcase.data.Capabilities,
    onPick: (String) -> Unit,
) {
    val c = Orbit.colors
    val tiles = buildList {
        if (capabilities.media) {
            add(Triple("photo", Glyph.Image, "Photo"))
            add(Triple("camera", Glyph.Camera, "Camera"))
            add(Triple("reel", Glyph.Reels, "Reel"))
        }
        if (capabilities.poll && capabilities.vote) add(Triple("poll", Glyph.Poll, "Poll"))
        add(Triple("voice", Glyph.Voice, "Voice"))
        add(Triple("document", Glyph.Doc, "Document"))
        add(Triple("contact", Glyph.Contact, "Contact"))
        add(Triple("location", Glyph.Location, "Location"))
    }
    Column(Modifier.padding(horizontal = 20.dp)) {
        OrbitText("Send", style = Orbit.type.title, color = c.text)
        Spacer(Modifier.height(4.dp))
        OrbitText("What would you like to share?", style = Orbit.type.bodySm, color = c.text2)
        Spacer(Modifier.height(16.dp))
        tiles.chunked(4).forEach { rowTiles ->
            Row(
                Modifier.fillMaxWidth().padding(bottom = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                rowTiles.forEach { (key, glyph, label) ->
                    Column(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 80.dp)
                            .clip(OrbitShapes.media)
                            .background(c.surface2)
                            .clickable(role = Role.Button) { onPick(key) }
                            .padding(vertical = 10.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        OrbitIcon(glyph, null, size = 24.dp, tint = c.text)
                        Spacer(Modifier.height(6.dp))
                        OrbitText(label, style = Orbit.type.caption, color = c.text, maxLines = 1)
                    }
                }
                repeat(4 - rowTiles.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun ConversationInfoSheetContent(
    store: OrbitStore,
    chatId: String,
    onClose: () -> Unit,
    onSearchInChat: () -> Unit,
    onOpenMedia: (List<String>, Int) -> Unit,
) {
    val c = Orbit.colors
    val chat = store.chat(chatId) ?: return
    val user = if (chat.kind == "dm") chat.members.firstOrNull { it != store.me.id }?.let { store.user(it) } else null
    val messages = store.messagesFor(chatId)
    val photos = messages.flatMap { it.photos }
    val pinnedCount = messages.count { it.pinned }
    val disappearingSec = store.disappearing[chatId] ?: 0
    Column(Modifier.padding(horizontal = 20.dp).heightIn(max = 560.dp).verticalScroll(rememberScrollState())) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            OrbitAvatar(
                initials = if (chat.kind == "group") chat.title.orEmpty().take(1) else user?.initials ?: "?",
                colorKey = user?.colorKey ?: 3, size = 52.dp, online = user?.online == true,
            )
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                OrbitText(chat.title ?: "Chat", style = Orbit.type.title, color = c.text)
                OrbitText(
                    if (chat.kind == "group") "${chat.members.size} members" else user?.handle.orEmpty(),
                    style = Orbit.type.bodySm, color = c.text2,
                )
            }
            OrbitIconButton(Glyph.Close, "Close info", onClick = onClose, tint = c.text2)
        }
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            OrbitIcon(Glyph.Mute, null, size = 22.dp, tint = c.text2)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                OrbitText("Mute notifications", style = Orbit.type.label, color = c.text)
                OrbitText(if (chat.muted) "Muted" else "Notifications on", style = Orbit.type.caption, color = c.text3)
            }
            OrbitToggle(checked = chat.muted, onCheckedChange = { store.toggleMute(chatId) })
        }
        OrbitListRow(title = "Search in chat", glyph = Glyph.Search, onClick = onSearchInChat)
        OrbitListRow(
            title = "Pinned messages", glyph = Glyph.Pin, value = pinnedCount.toString(),
            onClick = { onClose(); store.showSnackbar(if (pinnedCount == 0) "No pinned messages in this chat." else "$pinnedCount pinned. Tap the banner in the chat to jump.") },
        )
        OrbitListRow(
            title = if (chatId in store.blockedChats) "Unblock ${chat.title.orEmpty()}" else "Block ${chat.title.orEmpty()}",
            glyph = Glyph.Lock, danger = chatId !in store.blockedChats,
            onClick = { store.toggleBlock(chatId) },
        )
        OrbitListRow(
            title = "Clear chat", glyph = Glyph.Trash, danger = true,
            onClick = { store.clearChat(chatId); onClose() },
        )
        Spacer(Modifier.height(8.dp))
        OrbitText("Disappearing messages", style = Orbit.type.metaMedium, color = c.text3)
        Spacer(Modifier.height(6.dp))
        OrbitSegmented(
            options = listOf("Off", "24 hours", "7 days"),
            selectedIndex = when (disappearingSec) { 0 -> 0; 86400 -> 1; else -> 2 },
            onSelect = { index ->
                store.setDisappearing(chatId, when (index) { 0 -> 0; 1 -> 86400; else -> 604800 })
            },
        )
        Spacer(Modifier.height(12.dp))
        if (photos.isNotEmpty()) {
            OrbitText("Shared media", style = Orbit.type.metaMedium, color = c.text3)
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(photos.size) { index ->
                    OrbitImage(
                        photo = photos[index],
                        contentDescription = "Shared photo ${index + 1}",
                        modifier = Modifier.size(72.dp).clickable(role = Role.Button) { onOpenMedia(photos, index) },
                        shape = OrbitShapes.poll,
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        if (chat.capabilities.call) {
            OrbitButton(
                if (chat.kind == "group") "Start huddle" else "Call ${chat.title.orEmpty()}",
                onClick = {
                    onClose()
                    store.startCall(chatId)
                },
                glyph = Glyph.Phone,
            )
        } else {
            Row(
                Modifier.fillMaxWidth().clip(OrbitShapes.media).background(c.surface2).padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(Glyph.Info, null, size = 18.dp, tint = c.text2)
                Spacer(Modifier.width(8.dp))
                OrbitText("Calls aren't available for this chat.", style = Orbit.type.bodySm, color = c.text2)
            }
        }
        Spacer(Modifier.height(8.dp))
    }
}
