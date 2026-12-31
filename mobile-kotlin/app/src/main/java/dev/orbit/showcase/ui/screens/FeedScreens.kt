@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.data.Story
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.AvatarRing
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitChip
import dev.orbit.showcase.ui.components.OrbitCommentsSheet
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitSheet
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitTab
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitTextField
import dev.orbit.showcase.ui.components.PostCard
import dev.orbit.showcase.ui.components.StoryRing
import dev.orbit.showcase.ui.components.e1
import dev.orbit.showcase.ui.components.pressScale
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Space
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch

@Composable
fun HomeScreen(store: OrbitStore, expanded: Boolean, bottomPad: Dp) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    var filter by remember { mutableStateOf(0) } // 0 For you, 1 Following
    var refreshing by remember { mutableStateOf(false) }
    var previewStory by remember { mutableStateOf<Story?>(null) }
    var commentsPost by remember { mutableStateOf<Post?>(null) }
    val state = store.dataState

    Box(Modifier.fillMaxSize().background(c.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            // Top bar: wordmark + search / bell
            Row(
                Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitText(
                    "orbit",
                    style = Orbit.type.wordmark,
                    color = c.text,
                    modifier = Modifier
                        .padding(start = 12.dp)
                        .weight(1f)
                        .semantics { heading() },
                )
                OrbitIconButton(Glyph.Globe, "Explore", onClick = { store.push(Route.Explore) }, tint = c.text)
                OrbitIconButton(Glyph.Search, "Search Orbit", onClick = { store.push(Route.Search) }, tint = c.text)
                OrbitIconButton(
                    Glyph.Bell,
                    "Notifications",
                    onClick = {
                        if (store.dataState == DataState.OFFLINE) store.showSnackbar("Offline. Notifications will load when you reconnect.")
                        else store.showSnackbar("No new notifications.")
                    },
                    tint = c.text,
                )
            }
            if (state == DataState.OFFLINE) {
                OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Showing saved posts.")
            }
            Row(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.TopCenter) {
                    when (state) {
                        DataState.LOADING -> FeedSkeleton(bottomPad)
                        DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            EmptyState(
                                glyph = Glyph.Warn,
                                title = "Couldn't load your feed.",
                                body = "Check your connection and retry. Saved posts stay available offline.",
                                primaryLabel = "Retry",
                                onPrimary = { store.dataState = DataState.READY },
                            )
                        }
                        DataState.EMPTY -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            EmptyState(
                                glyph = Glyph.Users,
                                title = "Your feed is quiet",
                                body = "Follow people or share your first post.",
                                primaryLabel = "Find people",
                                onPrimary = { store.push(Route.Search) },
                                secondaryLabel = "Create a post",
                                onSecondary = { store.createPreset = "post"; store.createSheetOpen = true },
                            )
                        }
                        else -> {
                            val allPosts = store.posts
                            val visiblePosts = if (filter == 0) allPosts else allPosts.filter { it.authorId in store.followed || it.authorId == store.me.id }
                            PullToRefreshBox(
                                isRefreshing = refreshing,
                                onRefresh = {
                                    refreshing = true
                                    scope.launch {
                                        kotlinx.coroutines.delay(if (reduced) 0 else 900)
                                        refreshing = false
                                        store.showSnackbar("Feed updated.")
                                    }
                                },
                                modifier = Modifier.fillMaxSize(),
                            ) {
                                LazyColumn(
                                    state = rememberLazyListState(),
                                    modifier = Modifier.fillMaxSize().widthIn(max = 600.dp),
                                    contentPadding = PaddingValues(bottom = bottomPad),
                                ) {
                                    item(key = "stories") {
                                        LazyRow(
                                            contentPadding = PaddingValues(horizontal = 12.dp),
                                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                                            modifier = Modifier.padding(vertical = 4.dp),
                                        ) {
                                            items(store.stories, key = { it.id }, contentType = { "story" }) { story ->
                                                val owner = store.user(story.userId) ?: store.me
                                                StoryRing(
                                                    story = story,
                                                    user = if (story.isOwn) owner.copy(name = "Your story", initials = store.me.initials) else owner,
                                                    onClick = {
                                                        if (story.isOwn) {
                                                            store.createPreset = "story"
                                                            store.createSheetOpen = true
                                                        } else {
                                                            haptics.tick()
                                                            store.push(Route.Story(story.id))
                                                        }
                                                    },
                                                    onLongPress = { previewStory = story },
                                                )
                                            }
                                        }
                                    }
                                    item(key = "filters") {
                                        Row(
                                            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            OrbitChip("For you", selected = filter == 0, onClick = { filter = 0 })
                                            OrbitChip("Following", selected = filter == 1, onClick = { filter = 1 })
                                        }
                                    }
                                    if (visiblePosts.isEmpty()) {
                                        item(key = "empty_following") {
                                            EmptyState(
                                                glyph = Glyph.Users,
                                                title = "Nothing from people you follow yet",
                                                body = "Follow a few people to see their posts here.",
                                                primaryLabel = "Find people",
                                                onPrimary = { store.push(Route.Search) },
                                            )
                                        }
                                    }
                                    items(visiblePosts, key = { it.id }, contentType = { "post" }) { post ->
                                        val author = store.user(post.authorId)
                                        PostCard(
                                            post = post,
                                            author = author,
                                            liked = post.liked,
                                            likeCount = post.likes,
                                            saved = post.saved,
                                            commentCount = post.comments,
                                            onToggleLike = {
                                                haptics.tick()
                                                store.togglePostLike(post.id)
                                            },
                                            onToggleSave = {
                                                haptics.tick()
                                                store.togglePostSave(post.id)
                                            },
                                            onOpenComments = { commentsPost = post },
                                            onOpenLightbox = { photos, index ->
                                                store.push(Route.Lightbox(photos, index))
                                            },
                                            onOpenChat = { chatId ->
                                                store.markRead(chatId)
                                                store.push(Route.Chat(chatId))
                                            },
                                            onMore = { store.showSnackbar("Post by ${author?.name ?: "Orbit"}.") },
                                            expandedMedia = expanded && false,
                                        )
                                    }
                                    item(key = "end") {
                                        OrbitText(
                                            "You're all caught up",
                                            style = Orbit.type.meta,
                                            color = c.text3,
                                            textAlign = TextAlign.Center,
                                            modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                if (expanded) {
                    HomeRightRail(store, Modifier.width(300.dp).fillMaxHeight().padding(end = 16.dp))
                }
            }
        }

        commentsPost?.let { post ->
            OrbitSheet(onDismiss = { commentsPost = null }) {
                OrbitCommentsSheet(
                    post = post,
                    author = store.user(post.authorId),
                    onSend = { store.showSnackbar("Comment posted.") },
                    onClose = { commentsPost = null },
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }
        }

        previewStory?.let { story ->
            StoryPreviewOverlay(
                story = story,
                owner = store.user(story.userId) ?: store.me,
                onDismiss = { previewStory = null },
                onOpenStory = {
                    previewStory = null
                    store.push(Route.Story(story.id))
                },
                onOpenChat = {
                    previewStory = null
                    val chatId = store.startChatWith(story.userId)
                    store.markRead(chatId)
                    store.push(Route.Chat(chatId))
                },
            )
        }
    }
}

@Composable
private fun FeedSkeleton(bottomPad: Dp) {
    val c = Orbit.colors
    LazyColumn(
        modifier = Modifier.fillMaxSize().widthIn(max = 600.dp),
        contentPadding = PaddingValues(bottom = bottomPad),
    ) {
        item {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                repeat(5) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        OrbitSkeleton(Modifier.size(56.dp), CircleShape)
                        Spacer(Modifier.height(6.dp))
                        OrbitSkeleton(Modifier.width(42.dp).height(10.dp))
                    }
                }
            }
        }
        items(2) {
            Column(Modifier.padding(bottom = 16.dp)) {
                Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OrbitSkeleton(Modifier.size(40.dp), CircleShape)
                    Spacer(Modifier.width(10.dp))
                    Column {
                        OrbitSkeleton(Modifier.width(120.dp).height(12.dp))
                        Spacer(Modifier.height(6.dp))
                        OrbitSkeleton(Modifier.width(80.dp).height(10.dp))
                    }
                }
                OrbitSkeleton(
                    Modifier.padding(horizontal = 12.dp).fillMaxWidth().aspectRatio(4f / 5f),
                    OrbitShapes.bubble,
                )
                Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OrbitSkeleton(Modifier.size(24.dp), CircleShape)
                    OrbitSkeleton(Modifier.size(24.dp), CircleShape)
                    OrbitSkeleton(Modifier.size(24.dp), CircleShape)
                }
                OrbitSkeleton(Modifier.padding(horizontal = 16.dp).fillMaxWidth(0.7f).height(12.dp))
            }
        }
    }
}

@Composable
private fun HomeRightRail(store: OrbitStore, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    val active = store.users.filter { it.online }
    val suggestions = store.users.filter { it.id != store.me.id && it.id != "u_klub" && it.id !in store.followed && !it.online }.take(3)
    Column(
        modifier.padding(top = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(
            Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface).padding(16.dp),
        ) {
            OrbitText("Active now", style = Orbit.type.titleSm, color = c.text)
            Spacer(Modifier.height(12.dp))
            active.forEach { u ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 6.dp).clickable(role = Role.Button) {
                        store.push(Route.UserProfile(u.id))
                    },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitAvatar(u.initials, u.colorKey, 36.dp, online = true)
                    Spacer(Modifier.width(10.dp))
                    Column {
                        OrbitText(u.name, style = Orbit.type.bodySm, color = c.text, maxLines = 1)
                        OrbitText(u.handle, style = Orbit.type.caption, color = c.text3, maxLines = 1)
                    }
                }
            }
        }
        Column(
            Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface).padding(16.dp),
        ) {
            OrbitText("Suggested", style = Orbit.type.titleSm, color = c.text)
            Spacer(Modifier.height(8.dp))
            suggestions.forEach { u ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitAvatar(u.initials, u.colorKey, 36.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        OrbitText(u.name, style = Orbit.type.bodySm, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        OrbitText(u.handle, style = Orbit.type.caption, color = c.text3, maxLines = 1)
                    }
                    OrbitButton(
                        if (u.id in store.followed) "Following" else "Follow",
                        onClick = { store.toggleFollow(u.id) },
                        kind = if (u.id in store.followed) ButtonKind.SECONDARY else ButtonKind.PRIMARY,
                        fillWidth = false,
                    )
                }
            }
        }
        Column(
            Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface).padding(16.dp),
        ) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { store.push(Route.Saved) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(Glyph.Bookmark, null, size = 20.dp, tint = c.text2)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText("Saved", style = Orbit.type.label, color = c.text)
                    OrbitText("${store.savedPosts().size + store.savedReels().size} items", style = Orbit.type.caption, color = c.text3)
                }
                OrbitIcon(Glyph.ChevronRight, null, size = 18.dp, tint = c.text3)
            }
        }
    }
}

@Composable
private fun StoryPreviewOverlay(
    story: Story,
    owner: OrbitUser,
    onDismiss: () -> Unit,
    onOpenStory: () -> Unit,
    onOpenChat: () -> Unit,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val pop = remember { Animatable(0f) }
    LaunchedEffect(Unit) { pop.animateTo(1f, OrbitMotion.d5(reduced)) }
    Box(
        Modifier
            .fillMaxSize()
            .background(c.scrim)
            .clickable(
                interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                indication = null,
                onClick = onDismiss,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .padding(24.dp)
                .widthIn(max = 320.dp)
                .fillMaxWidth()
                .graphicsLayer {
                    val s = 0.86f + 0.14f * pop.value
                    scaleX = s; scaleY = s; alpha = pop.value
                }
                .clip(OrbitShapes.bubble)
                .background(c.surface)
                .clickable(
                    interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                )
                .padding(12.dp),
        ) {
            OrbitImage(
                photo = story.items.firstOrNull()?.photo ?: "fjord",
                contentDescription = "Preview of ${owner.name}'s story",
                modifier = Modifier.fillMaxWidth().aspectRatio(4f / 5f),
                shape = OrbitShapes.media,
            )
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                OrbitAvatar(owner.initials, owner.colorKey, 36.dp, ring = AvatarRing.SEEN)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText(owner.name, style = Orbit.type.titleSm, color = c.text, maxLines = 1)
                    OrbitText("${story.items.size} ${if (story.items.size == 1) "item" else "items"}, ${story.addedAgo} ago", style = Orbit.type.caption, color = c.text3)
                }
            }
            Spacer(Modifier.height(12.dp))
            OrbitButton("Open story", onOpenStory)
            Spacer(Modifier.height(8.dp))
            OrbitButton("Open chat", onOpenChat, kind = ButtonKind.SECONDARY)
        }
    }
}

@Composable
fun StoryViewerScreen(store: OrbitStore, storyId: String) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val dataSaver = Orbit.dataSaver
    val manualMode = reduced || dataSaver
    val haptics = rememberOrbitHaptics()
    val story = store.stories.firstOrNull { it.id == storyId }
    val scope = rememberCoroutineScope()

    if (story == null) {
        Box(Modifier.fillMaxSize().background(c.backdrop).statusBarsPadding(), contentAlignment = Alignment.Center) {
            EmptyState(
                glyph = Glyph.Image, title = "Story unavailable",
                body = "This story may have expired or was removed.",
                primaryLabel = "Close", onPrimary = { store.pop() },
            )
        }
        return
    }
    if (store.dataState == DataState.OFFLINE && !story.isOwn) {
        Box(Modifier.fillMaxSize().background(c.backdrop).statusBarsPadding(), contentAlignment = Alignment.Center) {
            EmptyState(
                glyph = Glyph.Globe, title = "Stories need a connection.",
                body = "Reconnect to load ${story.isOwn.let { if (it) "your" else "this" }} story.",
                primaryLabel = "Retry", onPrimary = { store.dataState = DataState.READY },
                secondaryLabel = "Close", onSecondary = { store.pop() },
            )
        }
        return
    }
    if (store.dataState == DataState.LOADING) {
        Box(Modifier.fillMaxSize().background(c.backdrop), contentAlignment = Alignment.Center) {
            OrbitSkeleton(Modifier.fillMaxSize(), RoundedCornerShape(0.dp))
        }
        return
    }

    val items = story.items
    var index by remember(storyId) { mutableIntStateOf(0) }
    var paused by remember(storyId) { mutableStateOf(false) }
    var replyOpen by remember(storyId) { mutableStateOf(false) }
    var replyText by remember(storyId) { mutableStateOf("") }
    val progress = remember(storyId, index) { Animatable(0f) }
    val dragY = remember { Animatable(0f) }
    val dismissThresholdPx = with(LocalDensity.current) { 110.dp.toPx() }
    val owner = store.user(story.userId) ?: store.me

    fun finish() {
        items.forEach { store.markStoryItemSeen(story.id, it.id) }
        store.pop()
    }

    fun next() {
        haptics.tick()
        if (index < items.lastIndex) index += 1 else finish()
    }

    fun prev() {
        if (index > 0) index -= 1 else progress.snapToSafe(scope, 0f)
    }

    // Mark current item seen and drive progress
    LaunchedEffect(storyId, index) {
        items.getOrNull(index)?.let { store.markStoryItemSeen(story.id, it.id) }
    }
    LaunchedEffect(storyId, index, paused, reduced, dataSaver) {
        if (manualMode || paused) return@LaunchedEffect
        val dur = items.getOrNull(index)?.durMs ?: 5000
        val remaining = (dur * (1f - progress.value)).toInt().coerceAtLeast(1)
        progress.animateTo(1f, tween(remaining, easing = LinearEasing))
        if (index < items.lastIndex) index += 1 else finish()
    }

    val current = items.getOrNull(index) ?: items.first()
    val dragProgress = (dragY.value / dismissThresholdPx).coerceIn(0f, 1f)

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .graphicsLayer {
                translationY = dragY.value
                val s = 1f - 0.06f * dragProgress
                scaleX = s; scaleY = s
                alpha = 1f - 0.4f * dragProgress
            },
    ) {
        OrbitImage(
            photo = current.photo,
            contentDescription = current.caption.ifBlank { "${owner.name}'s story" },
            modifier = Modifier.fillMaxSize(),
            shape = RoundedCornerShape(0.dp),
        )
        // Scrims top/bottom for white text contrast
        Box(
            Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .height(160.dp)
                .background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color(0xB3000000), Color.Transparent))),
        )
        Box(
            Modifier
                .fillMaxWidth()
                .align(Alignment.BottomCenter)
                .height(240.dp)
                .background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000)))),
        )

        // Tap/hold zones + swipe-down dismiss
        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(storyId, index) {
                    detectVerticalDragGestures(
                        onVerticalDrag = { change, amount ->
                            if (amount > 0 || dragY.value > 0f) {
                                change.consume()
                                scope.launch { dragY.snapTo((dragY.value + amount).coerceAtLeast(0f)) }
                            }
                        },
                        onDragEnd = {
                            if (dragY.value > dismissThresholdPx) {
                                haptics.medium()
                                finish()
                            } else {
                                scope.launch { dragY.animateTo(0f, OrbitMotion.d3(reduced)) }
                            }
                        },
                        onDragCancel = { scope.launch { dragY.animateTo(0f, OrbitMotion.d3(reduced)) } },
                    )
                }
                .pointerInput(storyId, index, paused, items.size) {
                    detectTapGestures(
                        onPress = {
                            paused = true
                            tryAwaitRelease()
                            paused = false
                        },
                        onTap = { offset ->
                            if (replyOpen) return@detectTapGestures
                            val third = size.width / 3f
                            when {
                                offset.x < third -> prev()
                                offset.x > third * 2 -> next()
                            }
                        },
                    )
                },
        )

        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            // Progress bars
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                items.forEachIndexed { i, _ ->
                    Box(
                        Modifier
                            .weight(1f)
                            .height(3.dp)
                            .clip(OrbitShapes.pill)
                            .background(Color.White.copy(alpha = 0.3f)),
                    ) {
                        val fraction = when {
                            i < index -> 1f
                            i == index -> if (manualMode) 0f else progress.value
                            else -> 0f
                        }
                        if (fraction > 0f) {
                            Box(
                                Modifier
                                    .fillMaxWidth(fraction)
                                    .fillMaxHeight()
                                    .background(Color.White),
                            )
                        }
                    }
                }
            }
            // Header
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spacer(Modifier.width(4.dp))
                OrbitAvatar(owner.initials, owner.colorKey, 40.dp)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText(owner.name, style = Orbit.type.bodyMedium.copy(fontSize = 15.sp), color = Color.White, maxLines = 1)
                    OrbitText("${story.addedAgo} ago", style = Orbit.type.caption, color = Color.White.copy(alpha = 0.78f))
                }
                OrbitIconButton(Glyph.Close, "Close story", onClick = { finish() }, tint = Color.White)
            }
            if (manualMode) {
                Row(
                    Modifier.padding(start = 16.dp, top = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIconButton(Glyph.Back, "Previous item", onClick = { prev() }, tint = Color.White, size = 40.dp, iconSize = 18.dp)
                    OrbitText("${index + 1} of ${items.size}", style = Orbit.type.tabular(Orbit.type.caption), color = Color.White)
                    OrbitButton(
                        "Next", onClick = { next() }, kind = ButtonKind.TEXT, fillWidth = false,
                    )
                }
            }
            Spacer(Modifier.weight(1f))
            // Caption + reply pill
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                if (current.caption.isNotBlank()) {
                    OrbitText(current.caption, style = Orbit.type.body.copy(fontSize = 15.sp), color = Color.White)
                    Spacer(Modifier.height(12.dp))
                }
                if (replyOpen) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OrbitTextField(
                            value = replyText,
                            onValueChange = { replyText = it },
                            placeholder = if (story.isOwn) "Add to your story" else "Reply to ${owner.name.split(" ").first()}",
                            modifier = Modifier.weight(1f),
                            shape = OrbitShapes.pill,
                        )
                        Spacer(Modifier.width(8.dp))
                        OrbitIconButton(
                            Glyph.Send,
                            if (story.isOwn) "Add to story" else "Send reply",
                            onClick = {
                                if (story.isOwn) {
                                    store.publishStory(current.photo, replyText)
                                    replyText = ""
                                    replyOpen = false
                                } else {
                                    val text = replyText
                                    replyText = ""
                                    replyOpen = false
                                    store.replyToStory(story, text)
                                }
                            },
                            tint = Color.White,
                        )
                    }
                } else {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .clip(OrbitShapes.pill)
                            .background(Color(0x660A0B0D))
                            .border(1.dp, Color.White.copy(alpha = 0.35f), OrbitShapes.pill)
                            .clickable(role = Role.Button) {
                                if (story.isOwn) {
                                    store.createPreset = "story"
                                    store.createSheetOpen = true
                                    finish()
                                } else {
                                    replyOpen = true
                                }
                            }
                            .padding(horizontal = 16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OrbitIcon(if (story.isOwn) Glyph.Plus else Glyph.Share, null, size = 18.dp, tint = Color.White)
                        Spacer(Modifier.width(8.dp))
                        OrbitText(
                            if (story.isOwn) "Add to story" else "Reply to story",
                            style = Orbit.type.bodySm,
                            color = Color.White,
                        )
                    }
                }
            }
        }
    }
}

private fun Animatable<Float, *>.snapToSafe(scope: kotlinx.coroutines.CoroutineScope, value: Float) {
    scope.launch { snapTo(value) }
}
