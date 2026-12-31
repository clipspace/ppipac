@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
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
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.EmptyState
import dev.orbit.showcase.ui.components.OrbitAvatar
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitImage
import dev.orbit.showcase.ui.components.OrbitSkeleton
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch
import kotlin.math.abs

@Composable
fun LightboxScreen(store: OrbitStore, photos: List<String>, initialIndex: Int) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val state = store.dataState
    val post = store.posts.firstOrNull { it.photos == photos }
    val author = post?.authorId?.let { store.user(it) } ?: store.me
    val pagerState = rememberPagerState(initialPage = initialIndex.coerceIn(0, (photos.size - 1).coerceAtLeast(0)), pageCount = { photos.size.coerceAtLeast(1) })
    var localLiked by remember { mutableStateOf(false) }
    var localSaved by remember { mutableStateOf(false) }
    var chromeVisible by remember { mutableStateOf(true) }
    val liked = post?.liked ?: localLiked
    val saved = post?.saved ?: localSaved

    Box(Modifier.fillMaxSize().background(c.backdrop)) {
        when (state) {
            DataState.LOADING -> OrbitSkeleton(Modifier.fillMaxSize(), RoundedCornerShape(0.dp))
            DataState.ERROR -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                EmptyState(
                    glyph = Glyph.Warn, title = "Couldn't load this photo.",
                    body = "Check your connection and retry, or close the viewer.",
                    primaryLabel = "Retry", onPrimary = { store.dataState = DataState.READY },
                    secondaryLabel = "Close", onSecondary = { store.pop() },
                )
            }
            else -> {
                HorizontalPager(
                    state = pagerState,
                    modifier = Modifier.fillMaxSize(),
                    userScrollEnabled = true,
                    key = { photos.getOrElse(it) { "photo_$it" } },
                ) { page ->
                    ZoomablePhoto(
                        photo = photos.getOrElse(page) { "fjord" },
                        onDismiss = { store.pop() },
                        onSingleTap = { chromeVisible = !chromeVisible },
                    )
                }

                // Top bar
                if (chromeVisible) Row(
                    Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIconButton(Glyph.Back, "Close viewer", onClick = { store.pop() }, tint = Color.White)
                    OrbitAvatar(author.initials, author.colorKey, 36.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        OrbitText(author.name, style = Orbit.type.titleSm, color = Color.White, maxLines = 1)
                        OrbitText(post?.createdAt ?: "Shared photo", style = Orbit.type.caption, color = Color.White.copy(alpha = 0.78f), maxLines = 1)
                    }
                    if (photos.size > 1) {
                        OrbitText(
                            "${pagerState.currentPage + 1}/${photos.size}",
                            style = Orbit.type.tabular(Orbit.type.caption),
                            color = Color.White,
                            modifier = Modifier.padding(end = 12.dp),
                        )
                    }
                }

                // Bottom caption + actions
                if (chromeVisible) Column(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000))))
                        .navigationBarsPadding()
                        .padding(horizontal = 12.dp, vertical = 12.dp),
                ) {
                    if (post != null) {
                        OrbitText(
                            "${author.name}  ${post.caption}",
                            style = Orbit.type.bodySm,
                            color = Color.White,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(4.dp))
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        LightboxAction(
                            Glyph.Heart, if (liked) "Unlike" else "Like", active = liked,
                            activeTint = Color(0xFFFCA5A5),
                            onClick = {
                                haptics.tick()
                                if (post != null) store.togglePostLike(post.id) else localLiked = !localLiked
                            },
                        )
                        if (post != null) {
                            OrbitText("${post.likes}", style = Orbit.type.tabular(Orbit.type.caption), color = Color.White)
                        }
                        Spacer(Modifier.width(4.dp))
                        LightboxAction(
                            Glyph.Comment, "Comments",
                            onClick = { store.showSnackbar("Comments are not part of this demo yet.") },
                        )
                        LightboxAction(
                            Glyph.Share, "Share photo",
                            onClick = { store.showSnackbar("Share link copied.") },
                        )
                        Spacer(Modifier.weight(1f))
                        LightboxAction(
                            Glyph.Bookmark, if (saved) "Remove from saved" else "Save photo", active = saved,
                            activeTint = Color.White,
                            onClick = {
                                haptics.tick()
                                if (post != null) store.togglePostSave(post.id) else localSaved = !localSaved
                            },
                        )
                    }
                    if (reduced) {
                        OrbitText(
                            "Pinch or double-tap is off under reduced motion. Use the close button.",
                            style = Orbit.type.caption,
                            color = Color.White.copy(alpha = 0.7f),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun LightboxAction(
    glyph: Glyph,
    label: String,
    active: Boolean = false,
    activeTint: Color = Color.White,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        OrbitIcon(glyph, null, size = 24.dp, tint = if (active) activeTint else Color.White, filled = active)
    }
}

@Composable
private fun ZoomablePhoto(
    photo: String,
    onDismiss: () -> Unit,
    onSingleTap: () -> Unit,
) {
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    var scale by remember(photo) { mutableFloatStateOf(1f) }
    var offsetX by remember(photo) { mutableFloatStateOf(0f) }
    var offsetY by remember(photo) { mutableFloatStateOf(0f) }
    var dragY by remember(photo) { mutableFloatStateOf(0f) }
    var boxW by remember(photo) { mutableFloatStateOf(1f) }
    var boxH by remember(photo) { mutableFloatStateOf(1f) }

    fun clamp() {
        val maxX = (scale - 1f) * boxW / 2f
        val maxY = (scale - 1f) * boxH / 2f
        offsetX = offsetX.coerceIn(-maxX, maxX)
        offsetY = offsetY.coerceIn(-maxY, maxY)
    }

    Box(
        Modifier
            .fillMaxSize()
            .pointerInput(photo) {
                // raw size via this.size
                boxW = size.width.toFloat()
                boxH = size.height.toFloat()
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val dismissProgress = (dragY / (boxH * 0.35f)).coerceIn(0f, 1f)
                    translationY = if (scale <= 1.001f) dragY else 0f
                    val s = scale * (1f - 0.12f * dismissProgress)
                    scaleX = s
                    scaleY = s
                    translationX = offsetX
                    this.alpha = 1f - 0.35f * dismissProgress
                }
                .pointerInput(photo, reduced) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        var zooming = false
                        var draggingDown = false
                        var pinchMoved = false
                        var singleMovedZoomed = false
                        var tapCandidate = true
                        var anyPressed = true
                        while (anyPressed) {
                            val event = awaitPointerEvent()
                            val pressed = event.changes.filter { it.pressed }
                            if (pressed.size >= 2) {
                                zooming = true
                                tapCandidate = false
                                if (!reduced) {
                                    val zoom = event.calculateZoom()
                                    val pan = event.calculatePan()
                                    val nextScale = (scale * zoom).coerceIn(1f, 4f)
                                    scale = nextScale
                                    offsetX += pan.x
                                    offsetY += pan.y
                                    clamp()
                                } else {
                                    scale = 1f
                                }
                                event.changes.forEach { it.consume() }
                            } else if (pressed.size == 1) {
                                val change = pressed.first()
                                val delta = change.positionChange()
                                if (zooming) {
                                    if (abs(delta.x) > 0.5f || abs(delta.y) > 0.5f) {
                                        tapCandidate = false
                                        if (scale > 1.001f) {
                                            offsetX += delta.x
                                            offsetY += delta.y
                                            clamp()
                                        }
                                        change.consume()
                                    }
                                } else if (scale > 1.001f) {
                                    if (!singleMovedZoomed && (abs(delta.x) > viewConfiguration.touchSlop || abs(delta.y) > viewConfiguration.touchSlop)) {
                                        singleMovedZoomed = true
                                        tapCandidate = false
                                    }
                                    if (singleMovedZoomed) {
                                        offsetX += delta.x
                                        offsetY += delta.y
                                        clamp()
                                        change.consume()
                                    }
                                } else {
                                    // 1x: vertical drag dismisses, horizontal is left to the album pager
                                    if (!draggingDown && abs(delta.y) > viewConfiguration.touchSlop && abs(delta.y) > abs(delta.x)) {
                                        draggingDown = true
                                        tapCandidate = false
                                    }
                                    if (draggingDown) {
                                        if (!reduced) {
                                            dragY = (dragY + delta.y).coerceAtLeast(0f)
                                        }
                                        change.consume()
                                    } else if (abs(delta.x) > viewConfiguration.touchSlop || abs(delta.y) > viewConfiguration.touchSlop) {
                                        tapCandidate = false
                                    }
                                }
                            }
                            anyPressed = event.changes.any { it.pressed }
                        }

                        if (tapCandidate && !zooming && !draggingDown && !singleMovedZoomed) {
                            // Single tap: handled by detectTapGestures below? Avoid double; treat as no-op here.
                        }
                        if (draggingDown && scale <= 1.001f) {
                            if (!reduced && dragY > 96.dp.toPx()) {
                                haptics.medium()
                                onDismiss()
                            } else {
                                scope.launch {
                                    Animatable(dragY).animateTo(0f, tween(if (reduced) 0 else 200)) { dragY = value }
                                }
                            }
                        }
                        if (zooming && scale <= 1.001f) {
                            scale = 1f
                            offsetX = 0f
                            offsetY = 0f
                            pinchMoved = false
                        }
                    }
                }
                .pointerInput(photo, reduced) {
                    detectTapGestures(
                        onTap = { onSingleTap() },
                        onDoubleTap = { focal ->
                            if (reduced) return@detectTapGestures
                            val target = if (scale > 1.01f) 1f else 2.5f
                            haptics.tick()
                            val center = Offset(boxW / 2f, boxH / 2f)
                            val startScale = scale
                            val startX = offsetX
                            val startY = offsetY
                            val targetX = if (target == 1f) 0f else (-(focal.x - center.x) * (target - 1f)).coerceIn(-(target - 1f) * boxW / 2f, (target - 1f) * boxW / 2f)
                            val targetY = if (target == 1f) 0f else (-(focal.y - center.y) * (target - 1f)).coerceIn(-(target - 1f) * boxH / 2f, (target - 1f) * boxH / 2f)
                            scope.launch {
                                kotlinx.coroutines.coroutineScope {
                                    launch {
                                        Animatable(startScale).animateTo(target, tween(260)) { scale = value }
                                    }
                                    launch {
                                        val endX = if (target == 1f) 0f else targetX
                                        Animatable(startX).animateTo(endX, tween(260)) { offsetX = value }
                                    }
                                    launch {
                                        val endY = if (target == 1f) 0f else targetY
                                        Animatable(startY).animateTo(endY, tween(260)) { offsetY = value }
                                    }
                                }
                                scale = target
                                offsetX = if (target == 1f) 0f else targetX
                                offsetY = if (target == 1f) 0f else targetY
                            }
                        },
                    )
                },
        ) {
            OrbitImage(
                photo = photo,
                contentDescription = "Photo",
                modifier = Modifier.fillMaxSize(),
                shape = RoundedCornerShape(0.dp),
                contentScale = ContentScale.Fit,
            )
        }
    }
}
