@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.PreviewKind
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch

@Composable
fun ChatRow(
    chat: Chat,
    user: OrbitUser?,
    preview: String,
    selected: Boolean,
    open: Boolean,
    onOpenChange: (Boolean) -> Unit,
    onSelect: () -> Unit,
    onLongPress: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleMute: () -> Unit,
    onToggleUnread: () -> Unit,
    onArchive: () -> Unit,
    onDelete: () -> Unit,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val offsetX = remember(chat.id) { Animatable(0f) }
    val density = LocalDensity.current
    val zonePx = with(density) { 72.dp.toPx() }
    val archivePx = with(density) { 190.dp.toPx() }
    val unreadFullPx = with(density) { 150.dp.toPx() }
    var armedPin by remember(chat.id) { androidx.compose.runtime.mutableIntStateOf(0) }

    LaunchedEffect(open) {
        if (!open) offsetX.animateTo(0f, OrbitMotion.d3(reduced))
    }

    val title = chat.title ?: user?.name ?: "Chat"
    val initials = if (chat.kind == "group") {
        title.split(" ").take(2).joinToString("") { it.take(1) }.uppercase()
    } else user?.initials ?: title.take(2).uppercase()
    val colorKey = user?.colorKey ?: (chat.id.hashCode() and 0x7fffffff)
    val online = user?.online == true && chat.kind == "dm"
    val previewColor = when {
        chat.typing -> c.cobaltText
        chat.previewKind == PreviewKind.DRAFT || chat.previewKind == PreviewKind.OUTBOX -> c.cobaltText
        chat.unread > 0 -> c.text
        else -> c.text2
    }
    val shownPreview = when {
        chat.typing -> "typing…"
        chat.muted && chat.previewKind == PreviewKind.TEXT && chat.unread > 0 -> chat.preview
        else -> preview
    }

    Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble)) {
        // Behind-row action zones
        Box(Modifier.matchParentSize()) {
            // Left swipe reveals Pin + Archive on the end side
            Row(
                Modifier
                    .align(Alignment.CenterEnd)
                    .fillMaxHeight()
                    .width(144.dp)
                    .graphicsLayer { alpha = if (offsetX.value < -4f) 1f else 0f },
            ) {
                SwipeZone(Glyph.Pin, if (chat.pinned) "Unpin" else "Pin", Modifier.weight(1f)) {
                    haptics.confirm()
                    onTogglePin()
                    onOpenChange(false)
                    scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                }
                SwipeZone(Glyph.Archive, "Archive", Modifier.weight(1f)) {
                    haptics.confirm()
                    onArchive()
                    onOpenChange(false)
                    scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                }
            }
            // Right swipe reveals unread toggle on the start side
            Row(
                Modifier
                    .align(Alignment.CenterStart)
                    .fillMaxHeight()
                    .width(72.dp)
                    .graphicsLayer { alpha = if (offsetX.value > 4f) 1f else 0f },
            ) {
                SwipeZone(Glyph.Eye, if (chat.unread > 0) "Mark read" else "Unread", Modifier.fillMaxSize()) {
                    haptics.confirm()
                    onToggleUnread()
                    onOpenChange(false)
                    scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                }
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 72.dp)
                .graphicsLayer { translationX = offsetX.value }
                .clip(OrbitShapes.bubble)
                .background(if (selected) c.cobaltTint else c.bg)
                .pointerInput(chat.id, reduced, open) {
                    detectHorizontalDragGestures(
                        onHorizontalDrag = { change, dragAmount ->
                            change.consume()
                            val next = (offsetX.value + dragAmount).coerceIn(-archivePx - 60f, unreadFullPx + 60f)
                            if (next < -zonePx && armedPin == 0) {
                                armedPin = 1
                                haptics.tick()
                            } else if (next > 50f && armedPin == 0) {
                                armedPin = 1
                                haptics.tick()
                            }
                            scope.launch { offsetX.snapTo(next) }
                        },
                        onDragEnd = {
                            armedPin = 0
                            val x = offsetX.value
                            when {
                                x <= -archivePx -> {
                                    haptics.medium()
                                    onArchive()
                                    scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                                }
                                x <= -zonePx * 0.75f -> {
                                    haptics.medium()
                                    onOpenChange(true)
                                    scope.launch { offsetX.animateTo(-144.dp.toPx(), OrbitMotion.d3(reduced)) }
                                }
                                x >= unreadFullPx -> {
                                    haptics.medium()
                                    onToggleUnread()
                                    scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                                }
                                x >= 50f -> {
                                    haptics.medium()
                                    onOpenChange(true)
                                    scope.launch { offsetX.animateTo(72.dp.toPx(), OrbitMotion.d3(reduced)) }
                                }
                                else -> {
                                    onOpenChange(false)
                                    scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                                }
                            }
                        },
                        onDragCancel = {
                            armedPin = 0
                            onOpenChange(false)
                            scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                        },
                    )
                }
                .pointerInput(chat.id, open) {
                    detectTapGestures(
                        onLongPress = {
                            haptics.medium()
                            onOpenChange(false)
                            scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                            onLongPress()
                        },
                        onTap = {
                            if (open || offsetX.value != 0f) {
                                onOpenChange(false)
                                scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                            } else {
                                onSelect()
                            }
                        },
                    )
                }
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .semantics {
                    contentDescription = buildString {
                        append(title)
                        if (chat.unread > 0) append(", ${chat.unread} unread")
                        if (chat.pinned) append(", pinned")
                        if (chat.muted) append(", muted")
                        append(", $shownPreview")
                    }
                },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitAvatar(
                initials = initials,
                colorKey = colorKey,
                size = 52.dp,
                photo = user?.photo,
                online = online,
            )
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OrbitText(
                        title,
                        style = Orbit.type.titleSm,
                        color = c.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(8.dp))
                    OrbitText(
                        chat.lastMessageAt,
                        style = Orbit.type.tabular(Orbit.type.caption),
                        color = c.text3,
                        maxLines = 1,
                    )
                }
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (chat.previewKind == PreviewKind.OUTBOX) {
                        OrbitIcon(Glyph.Clock, null, size = 14.dp, tint = c.text3)
                        Spacer(Modifier.width(4.dp))
                    }
                    OrbitText(
                        shownPreview,
                        style = Orbit.type.bodySm,
                        color = previewColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (chat.unread > 0) {
                        Spacer(Modifier.width(8.dp))
                        OrbitBadge(chat.unread)
                    } else if (chat.pinned || chat.muted) {
                        Spacer(Modifier.width(8.dp))
                        if (chat.pinned) OrbitIcon(Glyph.Pin, "Pinned", size = 14.dp, tint = c.text3)
                        if (chat.muted) {
                            Spacer(Modifier.width(4.dp))
                            OrbitIcon(Glyph.Mute, "Muted", size = 14.dp, tint = c.text3)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SwipeZone(glyph: Glyph, label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = Orbit.colors
    Column(
        modifier
            .fillMaxHeight()
            .background(c.surface2)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        OrbitIcon(glyph, null, size = 20.dp, tint = c.text)
        Spacer(Modifier.height(4.dp))
        OrbitText(label, style = Orbit.type.caption, color = c.text, maxLines = 1)
    }
}

/** Row context menu (long-press / right-click equivalent): Pin, Mute, Mark unread, Archive, Delete. */
@Composable
fun ChatRowMenu(
    chat: Chat,
    onDismiss: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleMute: () -> Unit,
    onToggleUnread: () -> Unit,
    onArchive: () -> Unit,
    onDelete: () -> Unit,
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
                .width(280.dp)
                .graphicsLayer {
                    val s = 0.86f + 0.14f * pop.value
                    scaleX = s
                    scaleY = s
                    alpha = pop.value
                }
                .e2(OrbitShapes.bubble)
                .clip(OrbitShapes.bubble)
                .background(c.surface)
                .clickable(
                    interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                )
                .padding(vertical = 8.dp),
        ) {
            OrbitText(
                chat.title ?: "Chat",
                style = Orbit.type.titleSm,
                color = c.text,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            MenuRow(Glyph.Pin, if (chat.pinned) "Unpin" else "Pin to top") { onDismiss(); onTogglePin() }
            MenuRow(Glyph.Mute, if (chat.muted) "Unmute" else "Mute") { onDismiss(); onToggleMute() }
            MenuRow(Glyph.Eye, if (chat.unread > 0) "Mark as read" else "Mark unread") { onDismiss(); onToggleUnread() }
            MenuRow(Glyph.Archive, "Archive") { onDismiss(); onArchive() }
            MenuRow(Glyph.Trash, "Delete", danger = true) { onDismiss(); onDelete() }
        }
    }
}

@Composable
private fun MenuRow(glyph: Glyph, label: String, danger: Boolean = false, onClick: () -> Unit) {
    val c = Orbit.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OrbitIcon(glyph, null, size = 20.dp, tint = if (danger) c.danger else c.text2)
        Spacer(Modifier.width(12.dp))
        OrbitText(label, style = Orbit.type.label, color = if (danger) c.danger else c.text)
    }
}
