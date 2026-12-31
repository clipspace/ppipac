@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.HeartBurst
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch

@Composable
fun ReelsScreen(store: OrbitStore, initialReelId: String? = null, fromChat: Boolean = false, expanded: Boolean = false) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val state = store.dataState
    val reels = store.reels
    val dataSaver = Orbit.dataSaver
    val prefetch = dev.orbit.showcase.data.OrbitPerf.reelPrefetch(dataSaver)

    Box(Modifier.fillMaxSize().background(c.backdrop)) {
        when {
            state == DataState.EMPTY || reels.isEmpty() -> Box(Modifier.fillMaxSize().statusBarsPadding(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    EmptyState(
                        glyph = Glyph.Reels, title = "No reels yet",
                        body = "Share a short vertical video and it will show up here.",
                        primaryLabel = "Create a reel", onPrimary = { store.createPreset = "reel"; store.createSheetOpen = true },
                    )
                }
            }
            state == DataState.ERROR -> ReelsError(onRetry = { store.dataState = DataState.READY })
            state == DataState.LOADING -> Box(Modifier.fillMaxSize().statusBarsPadding(), contentAlignment = Alignment.Center) {
                OrbitSkeleton(Modifier.width(220.dp).aspectRatio(9f / 16f), OrbitShapes.bubble)
            }
            else -> {
                val initial = remember(initialReelId, reels.size) {
                    val idx = reels.indexOfFirst { it.id == initialReelId }
                    if (idx >= 0) idx else 0
                }
                val pager = rememberPagerState(initialPage = initial, pageCount = { reels.size })
                val scope = rememberCoroutineScope()

                // Top controls overlay (outside pages so they persist)
                Box(Modifier.fillMaxSize()) {
                    if (expanded) {
                        // Theatre mode: 9:16 centered on black, action rail outside video
                        BoxWithConstraints(Modifier.fillMaxSize()) {
                            val videoHeight = maxHeight * 0.92f
                            val videoWidth = videoHeight * 9f / 16f
                            Row(
                                Modifier.align(Alignment.Center),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitIconButton(
                                    Glyph.Back, "Previous reel",
                                    onClick = { scope.launch { if (pager.currentPage > 0) pager.animateScrollToPage(pager.currentPage - 1) } },
                                    tint = Color.White, enabled = pager.currentPage > 0,
                                )
                                Box(
                                    Modifier
                                        .width(videoWidth)
                                        .height(videoHeight)
                                        .clip(OrbitShapes.bubble)
                                        .background(Color.Black),
                                ) {
                                    VerticalPager(state = pager, modifier = Modifier.fillMaxSize(), key = { reels.getOrNull(it)?.id ?: it }) { page ->
                                        ReelPage(store, reels[page], isCurrent = page == pager.currentPage, modifier = Modifier.fillMaxSize())
                                    }
                                }
                                OrbitIconButton(
                                    Glyph.ChevronRight, "Next reel",
                                    onClick = { scope.launch { if (pager.currentPage < reels.lastIndex) pager.animateScrollToPage(pager.currentPage + 1) } },
                                    tint = Color.White, enabled = pager.currentPage < reels.lastIndex,
                                )
                            }
                        }
                    } else {
                        VerticalPager(
                            state = pager,
                            modifier = Modifier.fillMaxSize(),
                            beyondViewportPageCount = prefetch,
                            key = { reels.getOrNull(it)?.id ?: it },
                        ) { page ->
                            ReelPage(store, reels[page], isCurrent = page == pager.currentPage, modifier = Modifier.fillMaxSize())
                        }
                    }

                    // Top bar overlay
                    Column(Modifier.fillMaxWidth().statusBarsPadding()) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .height(56.dp)
                                .padding(horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (initialReelId != null) {
                                OrbitIconButton(Glyph.Back, "Back", onClick = { store.pop() }, tint = Color.White)
                            } else {
                                Spacer(Modifier.width(12.dp))
                            }
                            OrbitText(
                                "Reels",
                                style = Orbit.type.titleSm.copy(fontWeight = FontWeight.SemiBold),
                                color = Color.White,
                                modifier = Modifier.weight(1f),
                            )
                            if (!expanded) {
                                OrbitIconButton(Glyph.Search, "Search reels", onClick = { store.push(Route.Search) }, tint = Color.White)
                            }
                            OrbitIconButton(
                                if (store.reelsMuted) Glyph.SpeakerOff else Glyph.Speaker,
                                if (store.reelsMuted) "Unmute reels" else "Mute reels",
                                onClick = {
                                    store.reelsMuted = !store.reelsMuted
                                    store.showSnackbar(if (store.reelsMuted) "Reels muted." else "Sound on.")
                                },
                                tint = Color.White,
                            )
                        }
                        if (state == DataState.OFFLINE) {
                            OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Offline. Showing cached posters only.")
                        }
                        if (fromChat && initialReelId != null) {
                            val reel = reels.getOrNull(initial)
                            val chatTitle = reel?.chatId?.let { store.chat(it)?.title }
                            if (chatTitle != null) {
                                Row(
                                    Modifier.padding(start = 12.dp, top = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Row(
                                        Modifier
                                            .height(36.dp)
                                            .clip(OrbitShapes.pill)
                                            .background(Color(0x990A0B0D))
                                            .clickable(role = Role.Button) {
                                                reel?.chatId?.let { store.push(Route.Chat(it)) }
                                            }
                                            .padding(horizontal = 12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        OrbitIcon(Glyph.Chats, null, size = 16.dp, tint = Color.White)
                                        Spacer(Modifier.width(6.dp))
                                        OrbitText("From chat: $chatTitle", style = Orbit.type.caption, color = Color.White)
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
private fun ReelsError(onRetry: () -> Unit) {
    val c = Orbit.colors
    Box(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier.size(72.dp).clip(CircleShape).background(Color(0xFF1E252F)),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(Glyph.Warn, null, size = 28.dp, tint = Color(0xFFFCA5A5))
            }
            Spacer(Modifier.height(16.dp))
            OrbitText("Couldn't play this reel.", style = Orbit.type.titleSm, color = Color.White)
            Spacer(Modifier.height(6.dp))
            OrbitText(
                "Check your connection and retry.",
                style = Orbit.type.bodySm,
                color = Color(0xFFA7B0BD),
            )
            Spacer(Modifier.height(20.dp))
            OrbitButton("Retry", onRetry, modifier = Modifier.widthIn(max = 240.dp))
        }
    }
}

@Composable
private fun ReelPage(store: OrbitStore, reel: Reel, isCurrent: Boolean, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val dataSaver = Orbit.dataSaver
    val motionReduced = reduced || dataSaver
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val author = store.user(reel.authorId) ?: store.me
    var paused by remember(reel.id) { mutableStateOf(false) }
    var startedByUser by remember(reel.id) { mutableStateOf(!dataSaver) }
    var burstTick by remember(reel.id) { mutableIntStateOf(0) }
    val progress = remember(reel.id) { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(dataSaver) { if (dataSaver) { startedByUser = false; paused = false } }
    val offline = store.dataState == DataState.OFFLINE
    // Data saver: no autoplay and no offscreen preload; a tap starts playback explicitly.
    val active = isCurrent && if (dataSaver && !startedByUser) false else dev.orbit.showcase.data.OrbitPerf.shouldAutoplay(
        dataSaver = false, reducedMotion = reduced, offline = offline, paused = paused,
    )

    LaunchedEffect(reel.id, isCurrent, paused, reduced, dataSaver, startedByUser) {
        if (!isCurrent) {
            progress.snapTo(0f)
            return@LaunchedEffect
        }
        if (dataSaver && !startedByUser) {
            progress.snapTo(0f)
            return@LaunchedEffect
        }
        if (reduced) {
            progress.snapTo(0.35f)
            return@LaunchedEffect
        }
        if (paused || offline) return@LaunchedEffect
        while (true) {
            val remaining = (reel.durMs * (1f - progress.value)).toInt().coerceAtLeast(1)
            progress.animateTo(1f, tween(remaining, easing = LinearEasing))
            progress.snapTo(0f)
        }
    }

    // Audio disc rotation (8s linear, static under reduced motion or Data saver)
    val discRotation = if (motionReduced) 0f else {
        val transition = rememberInfiniteTransition(label = "disc")
        val angle by transition.animateFloat(
            initialValue = 0f,
            targetValue = 360f,
            animationSpec = infiniteRepeatable(tween(8000, easing = LinearEasing)),
            label = "discAngle",
        )
        angle
    }

    Box(modifier) {
        OrbitImage(
            photo = reel.poster,
            contentDescription = "Reel by ${author.name}: ${reel.caption}",
            modifier = Modifier.fillMaxSize(),
            shape = RoundedCornerShape(0.dp),
            contentScale = ContentScale.Crop,
        )
        // Scrims: top 0→45%, bottom for caption
        Box(
            Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .height(180.dp)
                .background(Brush.verticalGradient(listOf(Color(0x73000000), Color.Transparent))),
        )
        Box(
            Modifier
                .fillMaxWidth()
                .align(Alignment.BottomCenter)
                .height(330.dp)
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000)))),
        )

        // Gesture layer: tap pause, double-tap like burst; plus 2dp progress seek hairline on top
        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(reel.id, reduced) {
                    detectTapGestures(
                        onTap = {
                            if (dataSaver && !startedByUser) {
                                startedByUser = true
                                paused = false
                            } else {
                                paused = !paused
                            }
                            haptics.tick()
                        },
                        onDoubleTap = {
                            burstTick += 1
                            haptics.medium()
                            if (!reel.liked) store.toggleReelLike(reel.id)
                        },
                    )
                },
        )
        // Play glyph when paused (fade 120ms)
        val showPlayGlyph = isCurrent && ((dataSaver && !startedByUser) || paused)
        val pauseAlpha by androidx.compose.animation.core.animateFloatAsState(
            targetValue = if (showPlayGlyph) 1f else 0f,
            animationSpec = tween(if (motionReduced) 0 else 120),
            label = "pauseGlyph",
        )
        Box(
            Modifier
                .align(Alignment.Center)
                .size(72.dp)
                .graphicsLayer { alpha = pauseAlpha }
                .clip(CircleShape)
                .background(Color(0x990A0B0D)),
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(Glyph.Play, null, size = 32.dp, tint = Color.White)
        }
        HeartBurst(
            trigger = burstTick,
            reducedMotion = motionReduced,
            tint = Color.White,
            size = 112,
            modifier = Modifier.align(Alignment.Center),
        )
        if (isCurrent && dataSaver && !startedByUser) {
            Box(
                Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 124.dp)
                    .clip(OrbitShapes.pill)
                    .background(Color(0x990A0B0D))
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                OrbitText("Data saver: tap to play", style = Orbit.type.caption, color = Color.White)
            }
        }

        // Top 2dp progress hairline (drag to seek)
        Box(
            Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .height(20.dp)
                .pointerInput(reel.id) {
                    detectHorizontalDragGestures { change, _ ->
                        change.consume()
                        val frac = (change.position.x / size.width).coerceIn(0f, 1f)
                        scope.launch { progress.snapTo(frac) }
                    }
                }
                .pointerInput(reel.id) {
                    detectTapGestures { offset ->
                        val frac = (offset.x / size.width).coerceIn(0f, 1f)
                        scope.launch { progress.snapTo(frac) }
                    }
                },
            contentAlignment = Alignment.TopCenter,
        ) {
            Box(Modifier.fillMaxWidth().height(2.dp).background(Color.White.copy(alpha = 0.25f))) {
                Box(Modifier.fillMaxWidth(progress.value.coerceIn(0f, 1f)).height(2.dp).background(Color.White))
            }
        }

        // Right action rail
        Column(
            Modifier
                .align(Alignment.BottomEnd)
                .navigationBarsPadding()
                .padding(end = 8.dp, bottom = 112.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Column(
                Modifier
                    .size(48.dp)
                    .clickable(role = Role.Button, onClickLabel = "Open profile") {
                        store.push(Route.UserProfile(author.id))
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                OrbitAvatar(author.initials, author.colorKey, 40.dp)
            }
            ReelAction(
                glyph = Glyph.Heart,
                label = "Like",
                count = reel.likes,
                active = reel.liked,
                activeTint = Color(0xFFFCA5A5),
                onClick = {
                    burstTick += 1
                    haptics.medium()
                    store.toggleReelLike(reel.id)
                },
            )
            ReelAction(
                glyph = Glyph.Comment,
                label = "Comments",
                count = reel.comments,
                onClick = { store.showSnackbar("Comments are not part of this demo yet.") },
            )
            ReelAction(
                glyph = Glyph.Share,
                label = "Share",
                count = reel.shares,
                onClick = { store.showSnackbar("Share link copied.") },
            )
            ReelAction(
                glyph = Glyph.Bookmark,
                label = if (reel.saved) "Remove from saved" else "Save reel",
                active = reel.saved,
                activeTint = Color.White,
                onClick = { haptics.tick(); store.toggleReelSave(reel.id) },
            )
            Box(
                Modifier
                    .padding(top = 8.dp)
                    .size(40.dp)
                    .graphicsLayer { rotationZ = if (active) discRotation else 0f }
                    .clip(CircleShape)
                    .background(Color(0x990A0B0D))
                    .padding(2.dp),
                contentAlignment = Alignment.Center,
            ) {
                OrbitAvatar(author.initials, author.colorKey, 34.dp)
            }
        }

        // Bottom caption + Open chat
        Column(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(start = 16.dp, end = 88.dp, bottom = 20.dp),
        ) {
            OrbitText("@${author.handle.removePrefix("@")}", style = Orbit.type.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = Color.White, maxLines = 1)
            Spacer(Modifier.height(4.dp))
            OrbitText(
                reel.caption,
                style = Orbit.type.bodySm,
                color = Color.White,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                OrbitIcon(Glyph.Voice, null, size = 14.dp, tint = Color.White.copy(alpha = 0.8f))
                Spacer(Modifier.width(6.dp))
                OrbitText("${reel.audio}  ${OrbitLogic.formatCallDuration(reel.durMs / 1000)}", style = Orbit.type.caption, color = Color.White.copy(alpha = 0.8f), maxLines = 1)
            }
            Spacer(Modifier.height(12.dp))
            Row(
                Modifier
                    .height(48.dp)
                    .clip(OrbitShapes.pill)
                    .background(Color(0xD1151A21))
                    .clickable(role = Role.Button, onClickLabel = "Open chat") {
                        val chatId = reel.chatId ?: store.startChatWith(reel.authorId)
                        store.markRead(chatId)
                        store.push(Route.Chat(chatId))
                    }
                    .padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIcon(Glyph.Chats, null, size = 18.dp, tint = Color.White)
                Spacer(Modifier.width(8.dp))
                OrbitText("Open chat", style = Orbit.type.button, color = Color.White)
            }
        }
    }
}

@Composable
private fun ReelAction(
    glyph: Glyph,
    label: String,
    count: Int? = null,
    active: Boolean = false,
    activeTint: Color = Color.White,
    onClick: () -> Unit,
) {
    val reduced = Orbit.reducedMotion
    val scale by androidx.compose.animation.core.animateFloatAsState(
        targetValue = if (active) 1f else 0.94f,
        animationSpec = OrbitMotion.d3(reduced),
        label = "reelAction",
    )
    Column(
        Modifier
            .size(width = 48.dp, height = if (count != null) 62.dp else 48.dp)
            .clip(OrbitShapes.pill)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = if (count != null) "$label, $count" else label },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        OrbitIcon(
            glyph, null,
            size = 26.dp,
            tint = if (active) activeTint else Color.White,
            filled = active,
            modifier = Modifier.graphicsLayer { scaleX = scale; scaleY = scale },
        )
        if (count != null) {
            Spacer(Modifier.height(2.dp))
            OrbitText("${OrbitLogic.badgeLabel(count)}", style = Orbit.type.tabular(Orbit.type.caption), color = Color.White, maxLines = 1)
        }
    }
}
