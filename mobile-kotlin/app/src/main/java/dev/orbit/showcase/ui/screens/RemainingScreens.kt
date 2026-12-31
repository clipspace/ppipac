@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package dev.orbit.showcase.ui.screens
import dev.orbit.showcase.ui.components.OrbitScaffold
import dev.orbit.showcase.data.MockFixtures

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.Call
import dev.orbit.showcase.data.CallLog
import dev.orbit.showcase.data.Capabilities
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.MessageKind
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.data.ThemeMode
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitGalleryGrid
import dev.orbit.showcase.ui.components.OrbitPhotoFilters
import dev.orbit.showcase.ui.components.OrbitPhotoPicker
import dev.orbit.showcase.ui.components.OrbitPhotos
import dev.orbit.showcase.ui.components.OrbitRecorderSheet
import dev.orbit.showcase.ui.components.OrbitStoryCanvas
import dev.orbit.showcase.ui.components.OrbitTrimRange
import dev.orbit.showcase.ui.components.OrbitChip
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitSegmented
import dev.orbit.showcase.ui.components.OrbitSheet
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitSpinner
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitTextField
import dev.orbit.showcase.ui.components.OrbitToggle
import dev.orbit.showcase.ui.components.TopBarTitle
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Space
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/* ================================ Search ================================ */

@Composable
fun SearchScreen(store: OrbitStore) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    var query by remember { mutableStateOf("") }
    val state = store.dataState
    val results = remember(query, store.users, store.chats, store.posts, store.reels) { store.search(query) }

    Column(
        Modifier
            .fillMaxSize()
            .background(c.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitIconButton(Glyph.Back, "Close search", onClick = { store.pop() })
            OrbitTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = "Search people, chats, posts, reels",
                modifier = Modifier.weight(1f),
                leadingGlyph = Glyph.Search,
                shape = OrbitShapes.pill,
                trailing = {
                    if (query.isNotEmpty()) {
                        OrbitIconButton(Glyph.Close, "Clear search", onClick = { query = "" }, iconSize = 18.dp, tint = c.text2)
                    }
                },
            )
            Spacer(Modifier.width(4.dp))
        }
        if (state == DataState.OFFLINE) {
            OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Searching saved items only.")
        }
        when (state) {
            DataState.LOADING -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                repeat(6) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OrbitSkeleton(Modifier.size(44.dp), CircleShape)
                        Spacer(Modifier.width(12.dp))
                        Column {
                            OrbitSkeleton(Modifier.width(140.dp).height(12.dp))
                            Spacer(Modifier.height(6.dp))
                            OrbitSkeleton(Modifier.width(220.dp).height(10.dp))
                        }
                    }
                }
            }
            DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    glyph = Glyph.Warn, title = "Search isn't available.",
                    body = "Check your connection and retry.",
                    primaryLabel = "Retry", onPrimary = { store.dataState = DataState.READY },
                )
            }
            DataState.EMPTY -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    glyph = Glyph.Search, title = "Nothing to search yet",
                    body = "Your demo data is hidden by the developer state panel.",
                    primaryLabel = "Show demo data", onPrimary = { store.dataState = DataState.READY },
                )
            }
            else -> {
                if (query.isBlank()) {
                    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp).verticalScroll(rememberScrollState())) {
                        Spacer(Modifier.height(12.dp))
                        if (store.searchHistory.isNotEmpty()) {
                            OrbitText("Recent", style = Orbit.type.metaMedium, color = c.text3)
                            Spacer(Modifier.height(4.dp))
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                store.searchHistory.forEach { term ->
                                    OrbitChip(text = term, selected = false, onClick = { query = term }, glyph = Glyph.Clock)
                                }
                            }
                        }
                        Spacer(Modifier.height(16.dp))
                        OrbitText("People on Orbit", style = Orbit.type.metaMedium, color = c.text3)
                        Spacer(Modifier.height(4.dp))
                        store.users.filter { it.id != store.me.id && it.id != "u_klub" }.take(5).forEach { u ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(OrbitShapes.bubble)
                                    .clickable(role = Role.Button) {
                                        haptics.tick()
                                        store.push(Route.UserProfile(u.id))
                                    }
                                    .padding(horizontal = 4.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitAvatar(u.initials, u.colorKey, 44.dp, online = u.online)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    OrbitText(u.name, style = Orbit.type.titleSm, color = c.text, maxLines = 1)
                                    OrbitText(u.handle, style = Orbit.type.bodySm, color = c.text2, maxLines = 1)
                                }
                                OrbitIcon(Glyph.ChevronRight, null, size = 18.dp, tint = c.text3)
                            }
                        }
                        Spacer(Modifier.height(24.dp))
                    }
                } else if (results.isEmpty) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        EmptyState(
                            glyph = Glyph.Search,
                            title = "No results for \"$query\"",
                            body = "Try a name, a caption or a keyword.",
                            primaryLabel = "Clear search", onPrimary = { query = "" },
                        )
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(bottom = 24.dp),
                    ) {
                        if (results.people.isNotEmpty()) {
                            item(key = "h_people") { SearchSectionHeader("People") }
                            items(results.people, key = { "u_${it.id}" }) { u ->
                                Row(
                                    Modifier.fillMaxWidth().clickable(role = Role.Button) {
                                        store.rememberSearch(query)
                                        haptics.tick()
                                        store.push(Route.UserProfile(u.id))
                                    }.padding(horizontal = 16.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    OrbitAvatar(u.initials, u.colorKey, 44.dp, online = u.online)
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        OrbitText(u.name, style = Orbit.type.titleSm, color = c.text, maxLines = 1)
                                        OrbitText(u.handle, style = Orbit.type.bodySm, color = c.text2, maxLines = 1)
                                    }
                                }
                            }
                        }
                        if (results.chats.isNotEmpty()) {
                            item(key = "h_chats") { SearchSectionHeader("Chats") }
                            items(results.chats, key = { "c_${it.id}" }) { chat ->
                                Row(
                                    Modifier.fillMaxWidth().clickable(role = Role.Button) {
                                        store.rememberSearch(query)
                                        haptics.tick()
                                        store.markRead(chat.id)
                                        store.push(Route.Chat(chat.id))
                                    }.padding(horizontal = 16.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    OrbitAvatar(
                                        chat.title.orEmpty().take(2).uppercase(),
                                        chat.id.hashCode() and 0x7fffffff,
                                        44.dp,
                                    )
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        OrbitText(chat.title ?: "Chat", style = Orbit.type.titleSm, color = c.text, maxLines = 1)
                                        OrbitText(chat.preview, style = Orbit.type.bodySm, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                        if (results.posts.isNotEmpty()) {
                            item(key = "h_posts") { SearchSectionHeader("Posts") }
                            items(results.posts, key = { "p_${it.id}" }) { post ->
                                val author = store.user(post.authorId)
                                Row(
                                    Modifier.fillMaxWidth().clickable(role = Role.Button) {
                                        store.rememberSearch(query)
                                        store.push(Route.Lightbox(post.photos, 0))
                                    }.padding(horizontal = 16.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    OrbitImage(post.photos.first(), null, Modifier.size(56.dp), shape = OrbitShapes.poll)
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        OrbitText(post.caption, style = Orbit.type.bodySm, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                        OrbitText("${author?.name ?: "Orbit"}, ${post.createdAt}", style = Orbit.type.caption, color = c.text3, maxLines = 1)
                                    }
                                }
                            }
                        }
                        if (results.reels.isNotEmpty()) {
                            item(key = "h_reels") { SearchSectionHeader("Reels") }
                            items(results.reels, key = { "r_${it.id}" }) { reel ->
                                val author = store.user(reel.authorId)
                                Row(
                                    Modifier.fillMaxWidth().clickable(role = Role.Button) {
                                        store.rememberSearch(query)
                                        store.push(Route.ReelsAt(reel.id, fromChat = false))
                                    }.padding(horizontal = 16.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Box(Modifier.width(48.dp).height(72.dp)) {
                                        OrbitImage(reel.poster, null, Modifier.fillMaxSize(), shape = OrbitShapes.poll)
                                        Box(
                                            Modifier.align(Alignment.Center).size(24.dp).clip(CircleShape).background(Color(0x990A0B0D)),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            OrbitIcon(Glyph.Play, null, size = 12.dp, tint = Color.White)
                                        }
                                    }
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        OrbitText(reel.caption, style = Orbit.type.bodySm, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                        OrbitText("${author?.name ?: "Orbit"}, ${OrbitLogic.badgeLabel(reel.likes)} likes", style = Orbit.type.caption, color = c.text3, maxLines = 1)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchSectionHeader(title: String) {
    val c = Orbit.colors
    OrbitText(
        title,
        style = Orbit.type.metaMedium,
        color = c.text3,
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, top = 16.dp, bottom = 4.dp),
    )
}

/* ================================ Saved ================================ */

@Composable
fun SavedScreen(store: OrbitStore) {
    val c = Orbit.colors
    var tabIndex by remember { mutableStateOf(0) }
    val posts = store.savedPosts()
    val reels = store.savedReels()
    val state = store.dataState
    Column(Modifier.fillMaxSize().background(c.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitIconButton(Glyph.Back, "Back", onClick = { store.pop() })
            TopBarTitle("Saved", Modifier.padding(start = 4.dp))
            Spacer(Modifier.weight(1f))
        }
        Column(Modifier.padding(horizontal = 16.dp)) {
            OrbitSegmented(
                options = listOf("Posts", "Reels"),
                selectedIndex = tabIndex,
                onSelect = { tabIndex = it },
            )
            Spacer(Modifier.height(4.dp))
            OrbitText(
                if (tabIndex == 0) "${posts.size} saved ${if (posts.size == 1) "post" else "posts"}" else "${reels.size} saved ${if (reels.size == 1) "reel" else "reels"}",
                style = Orbit.type.caption, color = c.text3,
            )
        }
        if (state == DataState.OFFLINE) {
            Spacer(Modifier.height(4.dp))
            OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Showing saved items.")
        }
        when (state) {
            DataState.LOADING -> SavedSkeleton()
            DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    glyph = Glyph.Warn, title = "Couldn't load saved items.",
                    body = "Check your connection and retry.",
                    primaryLabel = "Retry", onPrimary = { store.dataState = DataState.READY },
                )
            }
            else -> {
                val photos = if (tabIndex == 0) posts.map { it.photos.first() } else reels.map { it.poster }
                if (photos.isEmpty() || state == DataState.EMPTY) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        EmptyState(
                            glyph = Glyph.Bookmark,
                            title = "Nothing saved yet",
                            body = if (tabIndex == 0) "Tap the bookmark on a post to keep it here." else "Tap the bookmark on a reel to keep it here.",
                            primaryLabel = "Browse feed",
                            onPrimary = { store.selectTab(dev.orbit.showcase.ui.components.OrbitTab.HOME) },
                        )
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        items(photos.chunked(3)) { rowPhotos ->
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                rowPhotos.forEach { photo ->
                                    val index = photos.indexOf(photo)
                                    Box(
                                        Modifier
                                            .weight(1f)
                                            .aspectRatio(1f)
                                            .clip(OrbitShapes.poll)
                                            .clickable(role = Role.Button) {
                                                if (tabIndex == 0) {
                                                    val post = posts.firstOrNull { it.photos.first() == photo } ?: posts.firstOrNull()
                                                    if (post != null) store.push(Route.Lightbox(post.photos, 0))
                                                } else {
                                                    val reel = reels.firstOrNull { it.poster == photo } ?: reels.firstOrNull()
                                                    if (reel != null) store.push(Route.ReelsAt(reel.id, fromChat = false))
                                                }
                                            }
                                            .semantics { contentDescription = if (tabIndex == 0) "Saved post" else "Saved reel" },
                                    ) {
                                        OrbitImage(photo, null, Modifier.fillMaxSize(), shape = OrbitShapes.poll)
                                        if (tabIndex == 1) {
                                            Box(
                                                Modifier.align(Alignment.TopEnd).padding(6.dp).size(24.dp).clip(CircleShape).background(Color(0x990A0B0D)),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                OrbitIcon(Glyph.Play, null, size = 12.dp, tint = Color.White)
                                            }
                                        }
                                    }
                                }
                                repeat(3 - rowPhotos.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SavedSkeleton() {
    Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        repeat(2) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                repeat(3) { OrbitSkeleton(Modifier.weight(1f).aspectRatio(1f), OrbitShapes.poll) }
            }
        }
    }
}

/* ================================ Calls ================================ */

@Composable
fun CallLogScreen(store: OrbitStore) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val state = store.dataState
    val offline = state == DataState.OFFLINE
    Column(Modifier.fillMaxSize().background(c.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitIconButton(Glyph.Back, "Back", onClick = { store.pop() })
            TopBarTitle("Calls", Modifier.padding(start = 4.dp))
            Spacer(Modifier.weight(1f))
        }
        if (offline) {
            OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Calls need a connection.")
        }
        if (store.anyCallCapable && !offline && state != DataState.LOADING && state != DataState.ERROR && state != DataState.EMPTY) {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                OrbitButton(
                    "Simulate incoming call",
                    onClick = { haptics.tick(); store.simulateIncomingCall() },
                    kind = ButtonKind.SECONDARY,
                    glyph = Glyph.Phone,
                )
            }
        }
        when (state) {
            DataState.LOADING -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                repeat(6) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OrbitSkeleton(Modifier.size(36.dp), CircleShape)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            OrbitSkeleton(Modifier.width(120.dp).height(12.dp))
                            Spacer(Modifier.height(6.dp))
                            OrbitSkeleton(Modifier.width(80.dp).height(10.dp))
                        }
                        OrbitSkeleton(Modifier.width(70.dp).height(10.dp))
                    }
                }
            }
            DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    glyph = Glyph.Warn, title = "Couldn't load your calls.",
                    body = "Check your connection and retry.",
                    primaryLabel = "Retry", onPrimary = { store.dataState = DataState.READY },
                )
            }
            DataState.EMPTY -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    glyph = Glyph.Phone, title = "No calls yet",
                    body = "Calls you make or receive will show up here.",
                    primaryLabel = "Back to chats", onPrimary = { store.pop() },
                )
            }
            else -> LazyColumn(Modifier.fillMaxSize()) {
                items(store.callLogs, key = { it.id }) { log ->
                    CallLogRow(
                        log = log,
                        chat = store.chat(log.chatId),
                        user = store.user(log.userId),
                        enabled = !offline && (store.chat(log.chatId)?.capabilities?.call == true),
                        onCall = {
                            haptics.tick()
                            store.startCall(log.chatId)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun CallLogRow(
    log: CallLog,
    chat: Chat?,
    user: dev.orbit.showcase.data.OrbitUser?,
    enabled: Boolean,
    onCall: () -> Unit,
) {
    val c = Orbit.colors
    val isBad = log.state == "missed" || log.state == "failed"
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 64.dp)
            .then(if (enabled) Modifier.clickable(role = Role.Button, onClick = onCall) else Modifier)
            .padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp)
            .semantics {
                contentDescription = "${chat?.title ?: user?.name ?: "Call"}, ${OrbitLogic.callSummary(log)}, ${log.startedAt}"
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp).clip(CircleShape).background(if (isBad) c.surface2 else c.surface2),
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(
                when {
                    log.dir == "missed" || log.state == "missed" -> Glyph.CallMissed
                    log.dir == "out" -> Glyph.CallOut
                    else -> Glyph.CallIn
                },
                null,
                size = 18.dp,
                tint = if (isBad) c.danger else c.text2,
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            OrbitText(
                chat?.title ?: user?.name ?: "Unknown",
                style = Orbit.type.titleSm,
                color = if (log.state == "missed") c.danger else c.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            OrbitText(log.startedAt, style = Orbit.type.caption, color = c.text3, maxLines = 1)
        }
        Column(horizontalAlignment = Alignment.End) {
            val summary = OrbitLogic.callSummary(log)
            val word = when {
                log.state == "missed" -> "Missed"
                log.state == "failed" -> "Call failed"
                log.dir == "out" -> "Outgoing"
                else -> "Incoming"
            }
            OrbitText(word, style = Orbit.type.bodySm, color = if (isBad) c.danger else c.text2, maxLines = 1)
            if (!isBad) {
                OrbitText(OrbitLogic.formatCallDuration(log.durSec), style = Orbit.type.tabular(Orbit.type.caption), color = c.text3, maxLines = 1)
            }
            if (summary == "") Spacer(Modifier.height(0.dp))
        }
        if (enabled) {
            OrbitIconButton(Glyph.Phone, "Call ${chat?.title ?: user?.name ?: ""}", onClick = onCall, iconSize = 20.dp, tint = c.text2)
        } else {
            Spacer(Modifier.width(12.dp))
        }
    }
}

@Composable
fun CallScreen(store: OrbitStore) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val call = store.call
    val chat = call?.let { store.chat(it.chatId) }
    if (call == null) {
        LaunchedEffect(Unit) { if (store.route is Route.ActiveCall) store.pop() }
        return
    }
    val peer = store.user(call.peerId) ?: store.me
    val offline = store.dataState == DataState.OFFLINE
    val incomingRinging = call.dir == "in" && call.state == "ringing" && !offline

    LaunchedEffect(call.state, call.id) {
        while (true) {
            delay(1000)
            store.tickCall()
        }
    }

    val statusText = when {
        offline -> "Call failed. Check your connection."
        call.state == "ringing" && call.dir == "in" -> "Incoming call"
        call.state == "ringing" -> "Calling…"
        call.state == "connecting" -> "Connecting…"
        call.state == "active" -> "%02d:%02d".format(call.durSec / 60, call.durSec % 60)
        call.state == "failed" -> "Call failed. Check your connection."
        else -> "Call ended"
    }
    val statusColor = when {
        offline || call.state == "failed" -> c.danger
        call.state == "active" -> c.text
        else -> c.text2
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(c.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 24.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth().height(48.dp), verticalAlignment = Alignment.CenterVertically) {
            OrbitText(if (chat?.kind == "group") "Huddle" else "Call", style = Orbit.type.titleSm, color = c.text, modifier = Modifier.weight(1f))
            if (call.state == "ended" || call.state == "failed" || offline) {
                OrbitIconButton(Glyph.Close, "Close call", onClick = { store.dismissCall() }, tint = c.text2)
            }
        }
        Spacer(Modifier.weight(1f))
        OrbitAvatar(peer.initials, peer.colorKey, 96.dp)
        Spacer(Modifier.height(20.dp))
        OrbitText(peer.name, style = Orbit.type.title.copy(fontWeight = FontWeight.SemiBold), color = c.text, textAlign = TextAlign.Center)
        if (chat?.kind == "group") {
            OrbitText(chat.title ?: "", style = Orbit.type.bodySm, color = c.text2)
        }
        Spacer(Modifier.height(8.dp))
        OrbitText(
            statusText,
            style = if (call.state == "active") Orbit.type.tabular(Orbit.type.bodyMedium) else Orbit.type.bodySm,
            color = statusColor,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { contentDescription = "Call status: $statusText" },
        )
        Spacer(Modifier.weight(1f))

        if (offline) {
            OrbitButton("Retry", onClick = { store.retryCall(call.chatId) })
            Spacer(Modifier.height(8.dp))
            OrbitButton("Close", onClick = { store.dismissCall() }, kind = ButtonKind.SECONDARY)
        } else if (call.state == "ended") {
            OrbitButton("Close", onClick = { store.dismissCall() }, kind = ButtonKind.SECONDARY)
        } else if (call.state == "failed") {
            OrbitButton("Retry", onClick = { store.retryCall(call.chatId) })
            Spacer(Modifier.height(8.dp))
            OrbitButton("Close", onClick = { store.dismissCall() }, kind = ButtonKind.SECONDARY)
        } else if (incomingRinging) {
            Row(
                Modifier.fillMaxWidth().padding(bottom = 24.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                CallRoundButton(
                    glyph = Glyph.PhoneEnd, label = "Decline",
                    bg = c.dangerFill, fg = Color.White,
                    onClick = {
                        haptics.medium()
                        store.endCall()
                    },
                )
                CallRoundButton(
                    glyph = Glyph.Phone, label = "Accept",
                    bg = c.cobalt, fg = c.onCobalt,
                    onClick = {
                        haptics.confirm()
                        store.acceptCall()
                    },
                )
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(bottom = 24.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                CallRoundButton(
                    glyph = if (call.muted) Glyph.Mute else Glyph.Mic,
                    label = if (call.muted) "Unmute" else "Mute",
                    bg = if (call.muted) c.cobaltTint else c.surface2,
                    fg = if (call.muted) c.cobaltTintText else c.text,
                    onClick = { haptics.tick(); store.toggleCallMute() },
                )
                CallRoundButton(
                    glyph = if (call.speaker) Glyph.Speaker else Glyph.SpeakerOff,
                    label = if (call.speaker) "Speaker on" else "Speaker",
                    bg = if (call.speaker) c.cobaltTint else c.surface2,
                    fg = if (call.speaker) c.cobaltTintText else c.text,
                    onClick = { haptics.tick(); store.toggleCallSpeaker() },
                )
                CallRoundButton(
                    glyph = Glyph.PhoneEnd, label = "End",
                    bg = c.dangerFill, fg = Color.White,
                    onClick = {
                        haptics.medium()
                        store.endCall()
                    },
                )
            }
        }
    }
}

@Composable
private fun CallRoundButton(
    glyph: Glyph,
    label: String,
    bg: Color,
    fg: Color,
    onClick: () -> Unit,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val interaction = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.95f else 1f, label = "callBtnScale")
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.width(88.dp),
    ) {
        Box(
            Modifier
                .size(64.dp)
                .graphicsLayer { scaleX = scale; scaleY = scale }
                .clickable(
                    interactionSource = interaction,
                    indication = androidx.compose.foundation.LocalIndication.current,
                    role = Role.Button,
                    onClick = onClick,
                )
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier.size(56.dp).clip(CircleShape).background(bg),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(glyph, null, size = 24.dp, tint = fg)
            }
        }
        Spacer(Modifier.height(6.dp))
        OrbitText(label, style = Orbit.type.caption, color = c.text2, maxLines = 1)
    }
}

/* ================================ Create sheet ================================ */

private val createPhotos = listOf(
    "fjord", "lake", "valley", "cafe", "latte", "pourover",
    "reel_golden", "reel_waves", "lighthouse", "road", "reel_falls", "reel_paddle",
)

@Composable
fun CreateSheetHost(store: OrbitStore) {
    if (!store.createSheetOpen) return
    val initial = store.createPreset
    var mode by remember { mutableStateOf(initial) }
    fun close() {
        store.createSheetOpen = false
        store.createPreset = null
    }
    OrbitSheet(onDismiss = { close() }) {
        if (mode == null) {
            CreateMenu(onPick = { mode = it })
        } else {
            CreateEditor(store, mode ?: "post", onBack = { mode = null }, onClose = { close() })
        }
    }
}

@Composable
private fun CreateMenu(onPick: (String) -> Unit) {
    val c = Orbit.colors
    val options = listOf(
        Triple("post", Glyph.Image, "Post" to "Share photos on your feed"),
        Triple("reel", Glyph.Reels, "Reel" to "A short vertical video"),
        Triple("story", Glyph.PlusCircle, "Story" to "Visible to your story ring for 24 hours"),
        Triple("poll", Glyph.Poll, "Poll" to "Ask a chat a question"),
    )
    Column(Modifier.padding(horizontal = 20.dp)) {
        OrbitText("Create", style = Orbit.type.title, color = c.text)
        Spacer(Modifier.height(4.dp))
        OrbitText("What would you like to make?", style = Orbit.type.bodySm, color = c.text2)
        Spacer(Modifier.height(12.dp))
        options.forEach { (key, glyph, copy) ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(OrbitShapes.bubble)
                    .clickable(role = Role.Button) { onPick(key) }
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(48.dp).clip(CircleShape).background(c.cobaltTint),
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitIcon(glyph, null, size = 22.dp, tint = c.cobaltTintText)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText(copy.first, style = Orbit.type.titleSm, color = c.text)
                    OrbitText(copy.second, style = Orbit.type.bodySm, color = c.text2)
                }
                OrbitIcon(Glyph.ChevronRight, null, size = 18.dp, tint = c.text3)
            }
        }
    }
}

@Composable
private fun CreateEditor(store: OrbitStore, mode: String, onBack: () -> Unit, onClose: () -> Unit) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val title = when (mode) {
        "post" -> "New post"
        "reel" -> "New reel"
        "story" -> "New story"
        else -> "New poll"
    }
    var selected by remember(mode) { mutableStateOf(emptyList<String>()) }
    var filter by remember(mode) { mutableStateOf("Original") }
    var caption by remember(mode) { mutableStateOf("") }
    var question by remember(mode) { mutableStateOf("") }
    var options by remember(mode) { mutableStateOf(listOf("", "")) }
    var storySticker by remember(mode) { mutableStateOf("🌿") }
    var trimRange by remember(mode) { mutableStateOf(0.15f..0.85f) }
    var clipSec by remember(mode) { mutableIntStateOf(12) }
    var showRecorder by remember(mode) { mutableStateOf(false) }
    var publishing by remember(mode) { mutableStateOf(false) }
    var progress by remember(mode) { mutableFloatStateOf(0f) }
    var error by remember(mode) { mutableStateOf<String?>(null) }
    var attempts by remember(mode) { mutableStateOf(0) }

    LaunchedEffect(publishing) {
        if (publishing) {
            progress = 0f
            while (publishing && progress < 0.95f) {
                delay(70)
                progress = (progress + 0.09f).coerceAtMost(0.95f)
            }
        }
    }

    fun publish() {
        if (publishing) return
        error = null
        if (mode == "poll") {
            if (question.isBlank() || options.count { it.isNotBlank() } < 2) {
                error = "Add a question and at least two options."
                haptics.medium()
                return
            }
        } else if (selected.isEmpty()) {
            error = "Pick at least one photo first."
            haptics.medium()
            return
        }
        attempts += 1
        publishing = true
        scope.launch {
            delay(if (reduced) 0 else 600)
            if (caption.contains("/fail") && attempts == 1) {
                publishing = false
                error = "Upload failed. Check your connection and retry."
                haptics.medium()
                return@launch
            }
            publishing = false
            progress = 1f
            haptics.confirm()
            when (mode) {
                "post" -> store.publishPost(caption, selected)
                "reel" -> store.publishReel(selected.first(), caption)
                "story" -> store.publishStory(selected.first(), caption)
                "poll" -> {
                    store.publishPoll(question, options.filter { it.isNotBlank() })
                    store.createSheetOpen = false
                    store.createPreset = null
                }
            }
        }
    }

    if (showRecorder) {
        OrbitRecorderSheet(
            onCaptured = { photo, sec ->
                selected = listOf(photo)
                clipSec = sec.coerceAtLeast(3)
                showRecorder = false
                haptics.confirm()
                store.showSnackbar("Clip recorded, ${sec}s.")
            },
            onClose = { showRecorder = false },
            modifier = Modifier.padding(horizontal = 20.dp),
        )
        return
    }

    Column(
        Modifier
            .padding(horizontal = 20.dp)
            .heightIn(max = 540.dp)
            .verticalScroll(rememberScrollState()),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            OrbitIconButton(Glyph.Back, "Back to create options", onClick = { if (!publishing) onBack() }, iconSize = 20.dp, tint = c.text2)
            OrbitText(title, style = Orbit.type.title, color = c.text, modifier = Modifier.weight(1f))
            OrbitIconButton(Glyph.Close, "Close", onClick = { if (!publishing) onClose() }, iconSize = 20.dp, tint = c.text2)
        }
        if (mode == "poll") {
            Spacer(Modifier.height(8.dp))
            OrbitTextField(
                value = question, onValueChange = { question = it; error = null },
                placeholder = "What should we ask?", label = "Question",
            )
            Spacer(Modifier.height(12.dp))
            options.forEachIndexed { index, value ->
                OrbitTextField(
                    value = value,
                    onValueChange = { next ->
                        options = options.mapIndexed { i, old -> if (i == index) next else old }
                        error = null
                    },
                    placeholder = "Option ${index + 1}",
                    label = "Option ${index + 1}",
                    modifier = Modifier.padding(bottom = 10.dp),
                )
            }
            if (options.size < 4) {
                OrbitButton(
                    "Add option",
                    onClick = { options = options + "" },
                    kind = ButtonKind.TEXT,
                    glyph = Glyph.Plus,
                    fillWidth = false,
                )
            }
            Spacer(Modifier.height(4.dp))
            OrbitText(
                "Sending to ${store.chats.firstOrNull { it.capabilities.poll && it.capabilities.vote }?.title ?: "a chat"}.",
                style = Orbit.type.caption, color = c.text3,
            )
        } else {
            Spacer(Modifier.height(8.dp))
            if (mode == "post") {
                OrbitPhotoPicker(
                    options = createPhotos,
                    selected = selected,
                    onSelectedChange = { selected = it },
                    filter = filter,
                    onFilterChange = { filter = it },
                    maxSelection = 4,
                )
            } else {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    OrbitText(
                        if (mode == "reel") "Cover photo or record a clip" else "Choose a photo",
                        style = Orbit.type.metaMedium, color = c.text3, modifier = Modifier.weight(1f),
                    )
                    if (mode == "reel") {
                        OrbitButton(
                            "Record",
                            onClick = {
                                store.requestPermission("camera") { showRecorder = true }
                            },
                            kind = ButtonKind.SECONDARY,
                            glyph = Glyph.Camera,
                            fillWidth = false,
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
                OrbitGalleryGrid(
                    photos = createPhotos,
                    columns = 3,
                    selected = selected,
                    onToggle = { photo -> selected = if (photo in selected) emptyList() else listOf(photo) },
                    filter = filter,
                )
                Spacer(Modifier.height(8.dp))
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    OrbitPhotoFilters.forEach { name ->
                        OrbitChip(
                            text = name,
                            selected = filter == name,
                            glyph = if (filter == name) Glyph.Check else null,
                            onClick = { filter = name },
                        )
                    }
                }
                if (mode == "reel") {
                    Spacer(Modifier.height(8.dp))
                    OrbitTrimRange(range = trimRange, onRangeChange = { trimRange = it }, durationSec = clipSec)
                }
            }
            if (selected.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                when (mode) {
                    "story" -> {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            OrbitStoryCanvas(
                                photo = selected.first(),
                                text = caption,
                                sticker = storySticker,
                                filter = filter,
                                modifier = Modifier.width(170.dp),
                            )
                            Column(Modifier.weight(1f)) {
                                OrbitText("Sticker", style = Orbit.type.metaMedium, color = c.text3)
                                Spacer(Modifier.height(4.dp))
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    listOf("🌿", "✨", "🔥", "🦊", "☕").forEach { emoji ->
                                        OrbitChip(emoji, selected = storySticker == emoji, onClick = { storySticker = emoji })
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                                OrbitText(
                                    "Drag the overlay on the preview to move it and pinch to resize. Your caption shows on the story.",
                                    style = Orbit.type.caption, color = c.text3,
                                )
                            }
                        }
                    }
                    "reel" -> {
                        Box(Modifier.width(150.dp).aspectRatio(9f / 16f).clip(OrbitShapes.bubble)) {
                            OrbitImage(selected.first(), "Reel cover preview", Modifier.fillMaxSize(), shape = OrbitShapes.bubble, filter = filter)
                            Box(
                                Modifier.align(Alignment.BottomStart).padding(8.dp).clip(OrbitShapes.pill)
                                    .background(Color(0x990A0B0D)).padding(horizontal = 8.dp, vertical = 3.dp),
                            ) {
                                OrbitText(
                                    "0:${"%02d".format((clipSec * (trimRange.endInclusive - trimRange.start)).toInt())}",
                                    style = Orbit.type.tabular(Orbit.type.caption), color = Color.White,
                                )
                            }
                        }
                    }
                    else -> {
                        Box(Modifier.fillMaxWidth().aspectRatio(4f / 5f).clip(OrbitShapes.bubble)) {
                            OrbitImage(selected.first(), "Post preview", Modifier.fillMaxSize(), shape = OrbitShapes.bubble, filter = filter)
                            Box(
                                Modifier.align(Alignment.BottomStart).padding(12.dp).clip(OrbitShapes.pill)
                                    .background(Color(0x990A0B0D)).padding(horizontal = 10.dp, vertical = 4.dp),
                            ) {
                                OrbitText("Cover preview", style = Orbit.type.caption, color = Color.White)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
            OrbitTextField(
                value = caption,
                onValueChange = { caption = it; error = null },
                placeholder = when (mode) {
                    "post" -> "Write a caption"
                    "reel" -> "Describe your reel"
                    else -> "Add text to your story"
                },
                label = if (mode == "story") "Story text and caption" else "Caption",
                singleLine = false,
                maxLines = 3,
                minHeight = 84.dp,
            )
        }
        if (error != null) {
            Spacer(Modifier.height(10.dp))
            Row(
                Modifier.fillMaxWidth().clip(OrbitShapes.poll).background(c.surface2).padding(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(Glyph.Warn, null, size = 16.dp, tint = c.danger)
                Spacer(Modifier.width(8.dp))
                OrbitText(error ?: "", style = Orbit.type.caption, color = c.danger, modifier = Modifier.weight(1f))
            }
        }
        Spacer(Modifier.height(14.dp))
        if (publishing) {
            Column(Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OrbitSpinner(size = 16.dp, color = c.cobaltText)
                    Spacer(Modifier.width(8.dp))
                    OrbitText("Uploading ${(progress * 100).toInt()}%", style = Orbit.type.caption, color = c.text2)
                }
                Spacer(Modifier.height(6.dp))
                Box(Modifier.fillMaxWidth().height(4.dp).clip(OrbitShapes.pill).background(c.surface3)) {
                    Box(Modifier.fillMaxWidth(progress).height(4.dp).background(c.cobalt))
                }
            }
        }
        OrbitButton(
            text = if (error != null) "Retry" else "Publish",
            onClick = { publish() },
            loading = publishing,
            enabled = !publishing,
            modifier = Modifier.padding(bottom = 4.dp),
        )
    }
}

/* ================================ Explore ================================ */

@Composable
fun ExploreScreen(store: OrbitStore) {
    val c = Orbit.colors
    var tab by remember { mutableStateOf(0) }
    val photos = remember { OrbitPhotos.allKeys }
    val reelPosters = remember { MockFixtures.reels.map { it.poster } }
    val shown = when (tab) { 0 -> photos; 1 -> photos.filter { !it.startsWith("reel_") && it != "sq_camera" } + listOf("fjord_lg"); else -> reelPosters }
    OrbitScaffold(title = "Explore", onBack = { store.pop() }) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                OrbitChip("All", selected = tab == 0, onClick = { tab = 0 })
                OrbitChip("Photos", selected = tab == 1, onClick = { tab = 1 })
                OrbitChip("Reels", selected = tab == 2, onClick = { tab = 2 })
            }
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 8.dp)) {
                OrbitGalleryGrid(
                    photos = shown.distinct(),
                    columns = 3,
                    onOpen = { list, idx -> store.push(Route.Lightbox(list, idx)) },
                    gap = 4.dp,
                )
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

/* ================================ Dev panel ================================ */

@Composable
fun DevPanelOverlay(store: OrbitStore, onClose: () -> Unit) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    OrbitSheet(onDismiss = onClose) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OrbitText("Developer states", style = Orbit.type.title, color = c.text, modifier = Modifier.weight(1f))
                OrbitIconButton(Glyph.Close, "Close developer panel", onClick = onClose, tint = c.text2)
            }
            OrbitText("Switch the data state every screen reacts to, or simulate device preferences.", style = Orbit.type.bodySm, color = c.text2)
            Spacer(Modifier.height(12.dp))
            OrbitText("Data state", style = Orbit.type.metaMedium, color = c.text3)
            Spacer(Modifier.height(4.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                listOf(
                    DataState.READY to "Ready",
                    DataState.LOADING to "Loading",
                    DataState.EMPTY to "Empty",
                    DataState.ERROR to "Error",
                    DataState.OFFLINE to "Offline",
                ).forEach { (value, label) ->
                    OrbitChip(
                        text = label,
                        selected = store.dataState == value,
                        glyph = if (store.dataState == value) Glyph.Check else null,
                        onClick = {
                            haptics.tick()
                            store.dataState = value
                        },
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            DevToggleRow("Reduced motion", "Short fades, no scale bursts or auto-advance", store.devReducedMotion) {
                store.devReducedMotion = it
            }
            DevToggleRow("Haptics", "Ticks and confirms on gestures", store.hapticsEnabled) {
                store.hapticsEnabled = it
            }
            DevToggleRow("Pause timers", "Freezes typing, receipts and calls", store.pauseTimers) {
                store.pauseTimers = it
            }
            Spacer(Modifier.height(8.dp))
            OrbitText("Theme", style = Orbit.type.metaMedium, color = c.text3)
            Spacer(Modifier.height(8.dp))
            OrbitSegmented(
                options = listOf("System", "Light", "Dark"),
                selectedIndex = when (store.themeMode) {
                    ThemeMode.SYSTEM -> 0
                    ThemeMode.LIGHT -> 1
                    ThemeMode.DARK -> 2
                },
                onSelect = { index ->
                    store.themeMode = when (index) { 0 -> ThemeMode.SYSTEM; 1 -> ThemeMode.LIGHT; else -> ThemeMode.DARK }
                },
            )
            Spacer(Modifier.height(12.dp))
            OrbitButton(
                "Open component catalog",
                onClick = {
                    store.showDevPanel = false
                    store.push(Route.Catalog)
                },
                kind = ButtonKind.SECONDARY,
                glyph = Glyph.Doc,
            )
            Spacer(Modifier.height(8.dp))
            OrbitButton("Done", onClick = onClose, kind = ButtonKind.SECONDARY)
        }
    }
}

@Composable
private fun DevToggleRow(title: String, subtitle: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val c = Orbit.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            OrbitText(title, style = Orbit.type.label, color = c.text)
            OrbitText(subtitle, style = Orbit.type.caption, color = c.text3)
        }
        OrbitToggle(checked = checked, onCheckedChange = onChange)
    }
}
