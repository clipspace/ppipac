@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.AvatarRing
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitQrCode
import dev.orbit.showcase.ui.components.OrbitSegmented
import dev.orbit.showcase.ui.components.OrbitSheet
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitTextField
import dev.orbit.showcase.ui.components.TopBarTitle
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Space
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

@Composable
fun ProfileScreen(
    store: OrbitStore,
    userId: String? = null,
    expanded: Boolean = false,
    bottomPad: Dp = 24.dp,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val isOwn = userId == null || userId == store.me.id
    val user = if (isOwn) store.me else store.user(userId ?: "")
    if (user == null) {
        Box(Modifier.fillMaxSize().background(c.bg), contentAlignment = Alignment.Center) {
            EmptyState(
                glyph = Glyph.You, title = "Profile not found",
                body = "This account may have been removed.",
                primaryLabel = "Back", onPrimary = { store.pop() },
            )
        }
        return
    }
    val state = store.dataState
    val tabs = if (isOwn) listOf("Posts", "Reels", "Saved", "Media") else listOf("Posts", "Reels", "Media")
    var tabIndex by remember(user.id) { mutableIntStateOf(0) }
    var showEdit by remember { mutableStateOf(false) }
    var showStats by remember(user.id) { mutableStateOf<String?>(null) }
    var showShare by remember(user.id) { mutableStateOf(false) }
    val userPosts = store.posts.filter { it.authorId == user.id }
    val userReels = store.reels.filter { it.authorId == user.id }
    val savedPosts = store.savedPosts()
    val savedReels = store.savedReels()
    val hasStory = store.stories.any { it.userId == user.id }
    val storySeen = store.stories.firstOrNull { it.userId == user.id }?.allSeen ?: true
    val isFollowing = user.id in store.followed
    val followers = store.users.filter { it.id != user.id && it.id != "u_klub" }.take(5)

    Box(Modifier.fillMaxSize().background(c.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            // Top bar
            Row(
                Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (!isOwn) {
                    OrbitIconButton(Glyph.Back, "Back", onClick = { store.pop() })
                }
                Box(Modifier.weight(1f).padding(start = if (isOwn) 16.dp else 4.dp)) {
                    if (isOwn) TopBarTitle("Profile") else OrbitText("@${user.handle.removePrefix("@")}", style = Orbit.type.titleSm, color = c.text, maxLines = 1)
                }
                if (isOwn) {
                    OrbitIconButton(Glyph.Settings, "Settings", onClick = { store.push(Route.Settings) }, tint = c.text)
                } else {
                    OrbitIconButton(
                        Glyph.Share, "Share profile",
                        onClick = { showShare = true },
                        tint = c.text,
                    )
                }
            }
            if (state == DataState.OFFLINE && !isOwn) {
                OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Showing saved profile.")
            }

            when (state) {
                DataState.LOADING -> ProfileSkeleton(bottomPad)
                DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    EmptyState(
                        glyph = Glyph.Warn, title = "Couldn't load this profile.",
                        body = "Check your connection and retry.",
                        primaryLabel = "Retry", onPrimary = { store.dataState = DataState.READY },
                    )
                }
                else -> {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize().widthIn(max = if (expanded) 760.dp else 680.dp).align(Alignment.CenterHorizontally),
                        contentPadding = PaddingValues(bottom = bottomPad),
                    ) {
                        item(key = "header") {
                            Column(
                                Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Spacer(Modifier.height(8.dp))
                                OrbitAvatar(
                                    initials = user.initials,
                                    colorKey = user.colorKey,
                                    size = 88.dp,
                                    photo = user.photo,
                                    ring = if (hasStory) {
                                        if (isOwn) AvatarRing.OWN else if (storySeen) AvatarRing.SEEN else AvatarRing.STORY
                                    } else AvatarRing.NONE,
                                )
                                if (isOwn && hasStory) {
                                    Spacer(Modifier.height(4.dp))
                                    Row(
                                        Modifier
                                            .height(36.dp)
                                            .clip(OrbitShapes.pill)
                                            .clickable(role = Role.Button) {
                                                store.createPreset = "story"
                                                store.createSheetOpen = true
                                            }
                                            .padding(horizontal = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        OrbitIcon(Glyph.PlusCircle, null, size = 16.dp, tint = c.cobaltText)
                                        Spacer(Modifier.width(4.dp))
                                        OrbitText("Add to story", style = Orbit.type.caption, color = c.cobaltText)
                                    }
                                }
                                Spacer(Modifier.height(10.dp))
                                OrbitText(
                                    user.name,
                                    style = Orbit.type.headline,
                                    color = c.text,
                                    textAlign = TextAlign.Center,
                                    modifier = Modifier.semantics { heading() },
                                )
                                OrbitText(user.handle, style = Orbit.type.bodySm, color = c.text2)
                                if (user.bio.isNotBlank()) {
                                    Spacer(Modifier.height(8.dp))
                                    OrbitText(
                                        user.bio,
                                        style = Orbit.type.bodySm,
                                        color = c.text,
                                        textAlign = TextAlign.Center,
                                        maxLines = 3,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                Spacer(Modifier.height(16.dp))
                                Row(
                                    Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceEvenly,
                                ) {
                                    ProfileStat(userPosts.size.toString(), "Posts") { tabIndex = 0 }
                                    ProfileStat(dev.orbit.showcase.data.OrbitLogic.badgeLabel(user.followers, 99999), "Followers") { showStats = "Followers" }
                                    ProfileStat(dev.orbit.showcase.data.OrbitLogic.badgeLabel(user.following, 99999), "Following") { showStats = "Following" }
                                }
                                Spacer(Modifier.height(16.dp))
                                if (isOwn) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                        OrbitButton("Edit profile", onClick = { showEdit = true }, modifier = Modifier.weight(1f))
                                        OrbitButton(
                                            "Share",
                                            onClick = { showShare = true },
                                            kind = ButtonKind.SECONDARY,
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                } else {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                        OrbitButton(
                                            "Message",
                                            onClick = {
                                                val chatId = store.startChatWith(user.id)
                                                store.markRead(chatId)
                                                store.push(Route.Chat(chatId))
                                            },
                                            modifier = Modifier.weight(1f),
                                        )
                                        OrbitButton(
                                            if (isFollowing) "Following" else "Follow",
                                            onClick = { haptics.tick(); store.toggleFollow(user.id) },
                                            kind = ButtonKind.SECONDARY,
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                }
                                Spacer(Modifier.height(16.dp))
                                OrbitSegmented(
                                    options = tabs,
                                    selectedIndex = tabIndex.coerceIn(0, tabs.lastIndex),
                                    onSelect = { tabIndex = it },
                                )
                                Spacer(Modifier.height(8.dp))
                            }
                        }
                        item(key = "grid") {
                            ProfileGrid(
                                store = store,
                                tab = tabs[tabIndex.coerceIn(0, tabs.lastIndex)],
                                user = user,
                                isOwn = isOwn,
                                userPosts = userPosts,
                                userReels = userReels,
                                savedPosts = savedPosts,
                                savedReels = savedReels,
                                forceEmpty = state == DataState.EMPTY,
                                expanded = expanded,
                            )
                        }
                    }
                }
            }
        }

        if (showEdit) {
            EditProfileSheet(store, onDismiss = { showEdit = false })
        }
        if (showShare) {
            OrbitSheet(onDismiss = { showShare = false }) {
                Column(Modifier.padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    OrbitText("Share ${user.name}", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(4.dp))
                    OrbitText("Let someone scan this code or send them your Orbit link.", style = Orbit.type.bodySm, color = c.text2, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(14.dp))
                    OrbitQrCode(
                        data = "orbit://u/${user.handle.removePrefix("@")}",
                        size = 168.dp,
                        caption = "orbit://u/${user.handle.removePrefix("@")}",
                    )
                    Spacer(Modifier.height(14.dp))
                    OrbitButton(
                        "Copy link",
                        onClick = {
                            store.showSnackbar("Profile link copied.")
                            showShare = false
                        },
                        glyph = Glyph.Share,
                    )
                    Spacer(Modifier.height(6.dp))
                    OrbitButton("Done", onClick = { showShare = false }, kind = ButtonKind.SECONDARY)
                    Spacer(Modifier.height(8.dp))
                }
            }
        }
        showStats?.let { which ->
            OrbitSheet(onDismiss = { showStats = null }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText(which, style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(4.dp))
                    OrbitText(
                        if (which == "Followers") "${user.followers} people follow ${user.name.split(" ").first()}." else "${user.following} accounts ${user.name.split(" ").first()} follows.",
                        style = Orbit.type.bodySm, color = c.text2,
                    )
                    Spacer(Modifier.height(12.dp))
                    followers.forEach { u ->
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 56.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OrbitAvatar(u.initials, u.colorKey, 40.dp)
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                OrbitText(u.name, style = Orbit.type.bodySm, color = c.text, maxLines = 1)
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
            }
        }
    }
}

@Composable
private fun ProfileStat(value: String, label: String, onClick: () -> Unit) {
    val c = Orbit.colors
    Column(
        Modifier
            .clip(OrbitShapes.control)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        OrbitText(value, style = Orbit.type.tabular(Orbit.type.titleSm), color = c.text, maxLines = 1)
        OrbitText(label, style = Orbit.type.caption, color = c.text3, maxLines = 1)
    }
}

@Composable
private fun ProfileGrid(
    store: OrbitStore,
    tab: String,
    user: OrbitUser,
    isOwn: Boolean,
    userPosts: List<Post>,
    userReels: List<Reel>,
    savedPosts: List<Post>,
    savedReels: List<Reel>,
    forceEmpty: Boolean,
    expanded: Boolean,
) {
    val c = Orbit.colors
    val columns = if (expanded) 4 else 3
    val gap = 4.dp

    val photoTiles: List<Pair<String, String>> = when (tab) {
        "Posts" -> if (forceEmpty) emptyList() else userPosts.map { it.photos.first() to "Post by ${user.name}" }
        "Reels" -> if (forceEmpty) emptyList() else userReels.map { it.poster to "Reel by ${user.name}" }
        "Saved" -> if (forceEmpty) emptyList() else (savedPosts.map { it.photos.first() to "Saved post" } + savedReels.map { it.poster to "Saved reel" })
        else -> if (forceEmpty) emptyList() else {
            val fromPosts = userPosts.flatMap { it.photos }
            val fromChats = if (isOwn) store.messagesFor("mira").flatMap { it.photos } else emptyList()
            (fromPosts + fromChats).distinct().map { it to "Media" }
        }
    }

    if (photoTiles.isEmpty()) {
        val title = when (tab) {
            "Posts" -> "No posts yet"
            "Reels" -> "No reels yet"
            "Saved" -> "Nothing saved yet"
            else -> "No media yet"
        }
        val body = when {
            tab == "Posts" && isOwn -> "Share a photo and it will show up on your profile."
            tab == "Posts" -> "${user.name.split(" ").first()} hasn't posted yet."
            tab == "Reels" && isOwn -> "Post a short vertical video from Create."
            tab == "Saved" -> "Tap the bookmark on a post or reel to keep it here."
            tab == "Reels" -> "No reels from ${user.name.split(" ").first()} yet."
            else -> "Photos from posts and chats appear here."
        }
        Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            EmptyState(
                glyph = when (tab) { "Saved" -> Glyph.Bookmark; "Reels" -> Glyph.Reels; "Media" -> Glyph.Image; else -> Glyph.Image },
                title = title,
                body = body,
                primaryLabel = if (tab == "Posts" && isOwn) "Share your first post" else if (tab == "Reels" && isOwn) "Create a reel" else null,
                onPrimary = if (tab == "Posts" && isOwn) {
                    { store.createPreset = "post"; store.createSheetOpen = true }
                } else if (tab == "Reels" && isOwn) {
                    { store.createPreset = "reel"; store.createSheetOpen = true }
                } else null,
            )
        }
        return
    }

    Column(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp),
        verticalArrangement = Arrangement.spacedBy(gap),
    ) {
        photoTiles.chunked(columns).forEach { rowTiles ->
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                rowTiles.forEachIndexed { i, (photo, label) ->
                    val isReel = tab == "Reels" || (tab == "Saved" && savedReels.isNotEmpty() && i >= savedPosts.size && savedPosts.isEmpty())
                    Box(
                        Modifier
                            .weight(1f)
                            .aspectRatio(1f)
                            .clip(OrbitShapes.poll)
                            .clickable(role = Role.Button) {
                                val photos = when (tab) {
                                    "Reels" -> userReels.map { it.poster }
                                    else -> photoTiles.map { it.first }
                                }
                                if (tab == "Reels" && userReels.isNotEmpty()) {
                                    store.push(Route.ReelsAt(userReels.first().id, fromChat = false))
                                } else {
                                    store.push(Route.Lightbox(photos, photoTiles.indexOfFirst { it.first == photo && it.second == label }.coerceAtLeast(0)))
                                }
                            }
                            .semantics { contentDescription = label },
                    ) {
                        OrbitImage(photo, null, Modifier.fillMaxSize(), shape = OrbitShapes.poll)
                        if (isReel) {
                            Box(
                                Modifier
                                    .align(Alignment.TopEnd)
                                    .padding(6.dp)
                                    .size(24.dp)
                                    .clip(CircleShape)
                                    .background(Color(0x990A0B0D)),
                                contentAlignment = Alignment.Center,
                            ) {
                                OrbitIcon(Glyph.Play, null, size = 12.dp, tint = Color.White)
                            }
                        }
                    }
                }
                repeat(columns - rowTiles.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun ProfileSkeleton(bottomPad: Dp) {
    Column(
        Modifier.fillMaxSize().padding(horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(8.dp))
        OrbitSkeleton(Modifier.size(88.dp), CircleShape)
        Spacer(Modifier.height(12.dp))
        OrbitSkeleton(Modifier.width(160.dp).height(22.dp))
        Spacer(Modifier.height(8.dp))
        OrbitSkeleton(Modifier.width(100.dp).height(12.dp))
        Spacer(Modifier.height(14.dp))
        OrbitSkeleton(Modifier.fillMaxWidth(0.8f).height(12.dp))
        Spacer(Modifier.height(18.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            repeat(3) { OrbitSkeleton(Modifier.width(64.dp).height(34.dp)) }
        }
        Spacer(Modifier.height(18.dp))
        OrbitSkeleton(Modifier.fillMaxWidth().height(48.dp), OrbitShapes.pill)
        Spacer(Modifier.height(18.dp))
        repeat(2) {
            Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                repeat(3) { OrbitSkeleton(Modifier.weight(1f).aspectRatio(1f), OrbitShapes.poll) }
            }
        }
    }
}

@Composable
private fun EditProfileSheet(store: OrbitStore, onDismiss: () -> Unit) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    var name by remember { mutableStateOf(store.me.name) }
    var handle by remember { mutableStateOf(store.me.handle.removePrefix("@")) }
    var bio by remember { mutableStateOf(store.me.bio) }
    var nameError by remember { mutableStateOf<String?>(null) }
    OrbitSheet(onDismiss = onDismiss) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            OrbitText("Edit profile", style = Orbit.type.title, color = c.text)
            Spacer(Modifier.height(12.dp))
            OrbitTextField(
                value = name, onValueChange = { name = it; nameError = null },
                placeholder = "Your name", label = "Name", error = nameError,
            )
            Spacer(Modifier.height(12.dp))
            OrbitTextField(
                value = handle, onValueChange = { handle = it },
                placeholder = "yourhandle", label = "Handle", leadingGlyph = Glyph.You,
            )
            Spacer(Modifier.height(12.dp))
            OrbitTextField(
                value = bio, onValueChange = { bio = it },
                placeholder = "A short bio", label = "Bio", singleLine = false, maxLines = 4, minHeight = 96.dp,
            )
            Spacer(Modifier.height(16.dp))
            OrbitButton(
                "Save changes",
                onClick = {
                    if (name.isBlank()) {
                        nameError = "Enter your name."
                        haptics.medium()
                    } else {
                        haptics.confirm()
                        store.updateProfile(name, handle, bio)
                        onDismiss()
                    }
                },
            )
        }
    }
}
