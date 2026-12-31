@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.PreviewKind
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.AvatarRing
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.ChatRow
import dev.orbit.showcase.ui.components.ChatRowMenu
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitChip
import dev.orbit.showcase.ui.components.OrbitListRow
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitSheet
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitTextField
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Space
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun InboxScreen(store: OrbitStore, split: Boolean, bottomPad: Dp, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var openRowId by remember { mutableStateOf<String?>(null) }
    var menuChatId by remember { mutableStateOf<String?>(null) }
    var showFilter by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var showWorkspace by remember { mutableStateOf(false) }
    val state = store.dataState
    val filter = store.inboxFilter

    Box(modifier.fillMaxSize().background(c.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            // Large title + call log action
            Row(
                Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    OrbitText("Chats", style = Orbit.type.headline, color = c.text, modifier = Modifier.semantics { heading() })
                    Row(
                        Modifier.clip(OrbitShapes.pill).clickable(role = Role.Button) { showWorkspace = true }.padding(vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OrbitIcon(Glyph.Globe, null, size = 12.dp, tint = c.text3)
                        Spacer(Modifier.width(4.dp))
                        OrbitText(store.workspace, style = Orbit.type.caption, color = c.text2)
                        Spacer(Modifier.width(2.dp))
                        OrbitIcon(Glyph.ChevronDown, null, size = 14.dp, tint = c.text3)
                    }
                }
                if (store.anyCallCapable && state != DataState.OFFLINE) {
                    OrbitIconButton(Glyph.Phone, "Call log", onClick = { store.push(Route.CallLog) }, tint = c.text)
                }
                OrbitIconButton(Glyph.Plus, "New chat", onClick = { store.push(Route.NewChat) }, tint = c.text)
            }
            // Search pill + filter
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = "Search chats",
                    modifier = Modifier.weight(1f),
                    leadingGlyph = Glyph.Search,
                    shape = OrbitShapes.pill,
                    trailing = {
                        if (query.isNotEmpty()) {
                            OrbitIconButton(Glyph.Close, "Clear search", onClick = { query = "" }, iconSize = 18.dp, tint = c.text2)
                        }
                    },
                )
                OrbitIconButton(
                    Glyph.Filter,
                    if (filter == "all") "Filter chats" else "Filter chats, ${filter}",
                    onClick = { showFilter = true },
                    tint = if (filter == "all") c.text2 else c.cobaltText,
                )
            }
            if (filter != "all") {
                Row(
                    Modifier.padding(start = 16.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitChip(
                        text = if (filter == "unread") "Unread" else "Groups",
                        selected = true,
                        glyph = Glyph.Check,
                        onClick = { store.inboxFilter = "all" },
                    )
                    Spacer(Modifier.width(8.dp))
                    OrbitText("Tap to clear filter", style = Orbit.type.caption, color = c.text3)
                }
            }
            if (state == DataState.OFFLINE) {
                OfflineBanner(onRetry = { store.dataState = DataState.READY })
            }

            when (state) {
                DataState.LOADING -> InboxSkeleton(bottomPad)
                DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    EmptyState(
                        glyph = Glyph.Warn,
                        title = "Couldn't load chats.",
                        body = "Check your connection and retry. Saved chats stay available offline.",
                        primaryLabel = "Retry",
                        onPrimary = { store.dataState = DataState.READY },
                    )
                }
                DataState.EMPTY -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    EmptyState(
                        glyph = Glyph.Chats,
                        title = "No conversations yet",
                        body = "Start a chat with someone or create a group.",
                        primaryLabel = "Start a chat",
                        onPrimary = { store.push(Route.NewChat) },
                        secondaryLabel = "Find people",
                        onSecondary = { store.push(Route.Search) },
                    )
                }
                else -> {
                    val filtered = OrbitLogic.filterChats(store.chats, filter, query)
                    if (filtered.isEmpty()) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            if (query.isNotBlank()) {
                                EmptyState(
                                    glyph = Glyph.Search,
                                    title = "No chats match \"$query\"",
                                    body = "Try a different name or clear the search.",
                                    primaryLabel = "Clear search",
                                    onPrimary = { query = "" },
                                )
                            } else {
                                EmptyState(
                                    glyph = Glyph.Chats,
                                    title = "Nothing here yet",
                                    body = "No chats match this filter.",
                                    primaryLabel = "Show all chats",
                                    onPrimary = { store.inboxFilter = "all" },
                                )
                            }
                        }
                    } else {
                        PullToRefreshBox(
                            isRefreshing = refreshing,
                            onRefresh = {
                                refreshing = true
                                scope.launch {
                                    delay(if (reduced) 0 else 900)
                                    refreshing = false
                                    store.showSnackbar("Chats updated.")
                                }
                            },
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            LazyColumn(
                                state = rememberLazyListState(),
                                modifier = Modifier.fillMaxSize(),
                                contentPadding = PaddingValues(top = 4.dp, bottom = bottomPad),
                            ) {
                                items(filtered, key = { it.id }, contentType = { if (it.kind == "group") "group" else "dm" }) { chat ->
                                    val draft = store.drafts[chat.id]?.takeIf { it.isNotBlank() }
                                    val user = if (chat.kind == "dm") {
                                        chat.members.firstOrNull { it != store.me.id }?.let { store.user(it) }
                                    } else null
                                    val displayChat = if (draft != null) chat.copy(preview = "Draft: $draft", previewKind = PreviewKind.DRAFT) else chat
                                    ChatRow(
                                        chat = displayChat,
                                        user = user,
                                        preview = displayChat.preview,
                                        selected = split && store.selectedChatId == chat.id,
                                        open = openRowId == chat.id,
                                        onOpenChange = { open -> openRowId = if (open) chat.id else null },
                                        onSelect = {
                                            haptics.tick()
                                            openRowId = null
                                            store.markRead(chat.id)
                                            if (split) store.selectedChatId = chat.id else store.push(Route.Chat(chat.id))
                                        },
                                        onLongPress = { menuChatId = chat.id },
                                        onTogglePin = { store.togglePin(chat.id) },
                                        onToggleMute = { store.toggleMute(chat.id) },
                                        onToggleUnread = { store.toggleUnread(chat.id) },
                                        onArchive = { openRowId = null; store.archiveChat(chat.id) },
                                        onDelete = { openRowId = null; store.deleteChat(chat.id) },
                                    )
                                }
                                item(key = "hint") {
                                    OrbitText(
                                        "${filtered.size} ${if (filtered.size == 1) "chat" else "chats"}",
                                        style = Orbit.type.caption,
                                        color = c.text3,
                                        modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp),
                                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        if (showWorkspace) {
            OrbitSheet(onDismiss = { showWorkspace = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText("Workspaces", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(4.dp))
                    OrbitText("Channels and direct messages stay grouped per workspace.", style = Orbit.type.bodySm, color = c.text2)
                    Spacer(Modifier.height(8.dp))
                    store.workspaces.forEach { name ->
                        OrbitListRow(
                            title = name,
                            subtitle = if (name == "Orbit Home") "Personal chats and feeds" else if (name == "Studio") "Design crew channels" else "Klub čtenářů and friends",
                            glyph = if (name == store.workspace) Glyph.Check else Glyph.Globe,
                            onClick = {
                                if (name != store.workspace) store.switchWorkspace(name)
                                showWorkspace = false
                            },
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    OrbitButton("Done", onClick = { showWorkspace = false }, kind = ButtonKind.SECONDARY)
                }
            }
        }
        if (showFilter) {
            OrbitSheet(onDismiss = { showFilter = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText("Filter chats", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("all" to "All", "unread" to "Unread", "groups" to "Groups").forEach { (key, label) ->
                            OrbitChip(
                                text = label,
                                selected = filter == key,
                                glyph = if (filter == key) Glyph.Check else null,
                                onClick = { store.inboxFilter = key },
                            )
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                    OrbitButton("Done", onClick = { showFilter = false })
                }
            }
        }

        menuChatId?.let { id ->
            val chat = store.chat(id)
            if (chat != null) {
                ChatRowMenu(
                    chat = chat,
                    onDismiss = { menuChatId = null },
                    onTogglePin = { store.togglePin(chat.id) },
                    onToggleMute = { store.toggleMute(chat.id) },
                    onToggleUnread = { store.toggleUnread(chat.id) },
                    onArchive = { store.archiveChat(chat.id) },
                    onDelete = { store.deleteChat(chat.id) },
                )
            }
        }
    }
}

@Composable
private fun InboxSkeleton(bottomPad: Dp) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = bottomPad)) {
        items(7) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitSkeleton(Modifier.size(52.dp), CircleShape)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    OrbitSkeleton(Modifier.fillMaxWidth(0.45f).height(14.dp))
                    Spacer(Modifier.height(8.dp))
                    OrbitSkeleton(Modifier.fillMaxWidth(0.8f).height(12.dp))
                }
                Spacer(Modifier.width(12.dp))
                OrbitSkeleton(Modifier.width(28.dp).height(10.dp))
            }
        }
    }
}

/** Empty conversation pane for medium / expanded two-pane layouts. */
@Composable
fun EmptyConversationPane(store: OrbitStore, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    Box(modifier.fillMaxSize().background(c.bg), contentAlignment = Alignment.Center) {
        Column(
            Modifier.padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                Modifier.size(72.dp).background(c.cobaltTint, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(Glyph.Chats, null, size = 28.dp, tint = c.cobaltTintText)
            }
            Spacer(Modifier.height(16.dp))
            OrbitText("Pick a chat", style = Orbit.type.title, color = c.text)
            Spacer(Modifier.height(6.dp))
            OrbitText(
                "Choose a conversation on the left or start a new one.",
                style = Orbit.type.bodySm,
                color = c.text2,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            Spacer(Modifier.height(20.dp))
            OrbitButton(
                "New chat",
                onClick = { store.push(Route.NewChat) },
                modifier = Modifier.width(200.dp),
            )
        }
    }
}

@Composable
fun NewChatScreen(store: OrbitStore) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val people = store.users.filter { it.id != store.me.id && it.id != "u_klub" }
    Column(Modifier.fillMaxSize().background(c.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitIconButton(Glyph.Back, "Back", onClick = { store.pop() })
            OrbitText("New chat", style = Orbit.type.title, color = c.text)
        }
        Column(Modifier.fillMaxSize().padding(horizontal = 8.dp)) {
            Row(
                Modifier.fillMaxWidth().clip(OrbitShapes.bubble).clickable(role = Role.Button) {
                    haptics.tick()
                    val id = store.startChatWith(store.me.id)
                    store.push(Route.Chat(id))
                }.padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(48.dp).background(c.cobaltTint, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitIcon(Glyph.You, null, size = 22.dp, tint = c.cobaltTintText)
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    OrbitText("Message yourself", style = Orbit.type.titleSm, color = c.text)
                    OrbitText("Notes, links and reminders", style = Orbit.type.bodySm, color = c.text2)
                }
            }
            Row(
                Modifier.fillMaxWidth().clip(OrbitShapes.bubble).clickable(role = Role.Button) {
                    haptics.tick()
                    store.createGroup()
                }.padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(48.dp).background(c.cobaltTint, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitIcon(Glyph.Users, null, size = 22.dp, tint = c.cobaltTintText)
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    OrbitText("New group", style = Orbit.type.titleSm, color = c.text)
                    OrbitText("Mira, Tomáš and Anna", style = Orbit.type.bodySm, color = c.text2)
                }
            }
            Row(
                Modifier.fillMaxWidth().clip(OrbitShapes.bubble).clickable(role = Role.Button) {
                    haptics.tick()
                    store.createBroadcast()
                }.padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(48.dp).background(c.cobaltTint, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitIcon(Glyph.Globe, null, size = 22.dp, tint = c.cobaltTintText)
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    OrbitText("New broadcast", style = Orbit.type.titleSm, color = c.text)
                    OrbitText("One message to several chats", style = Orbit.type.bodySm, color = c.text2)
                }
            }
            Spacer(Modifier.height(12.dp))
            OrbitText("People", style = Orbit.type.metaMedium, color = c.text3, modifier = Modifier.padding(start = 16.dp, bottom = 6.dp))
            LazyColumn {
                items(people, key = { it.id }) { person ->
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button) {
                            haptics.tick()
                            val id = store.startChatWith(person.id)
                            store.markRead(id)
                            store.push(Route.Chat(id))
                        }.padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OrbitAvatar(person.initials, person.colorKey, 52.dp, online = person.online)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            OrbitText(person.name, style = Orbit.type.titleSm, color = c.text, maxLines = 1)
                            OrbitText(person.handle, style = Orbit.type.bodySm, color = c.text2, maxLines = 1)
                        }
                        if (person.online) {
                            OrbitText("Online", style = Orbit.type.caption, color = c.emerald)
                        }
                    }
                }
            }
        }
    }
}
