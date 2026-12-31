@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontFamily
import dev.orbit.showcase.data.ContactData
import dev.orbit.showcase.data.DocumentData
import dev.orbit.showcase.data.LinkPreviewData
import dev.orbit.showcase.data.LocationData
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.orbit.showcase.data.BubbleDensity
import dev.orbit.showcase.data.Capabilities
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.MessageKind
import dev.orbit.showcase.data.MessageStatus
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Poll
import dev.orbit.showcase.data.PollOption
import dev.orbit.showcase.data.Reaction
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.data.ReplyRef
import dev.orbit.showcase.data.VoiceNote
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch
import kotlin.math.abs

val QuickReactions = listOf("❤️", "😂", "😮", "😢", "🙏", "🔥")

/** Renders Slack-style *bold*, _italic_, `code` and ```code blocks``` inside bubbles. */
@Composable
fun RichText(
    text: String,
    color: Color,
    style: TextStyle,
    modifier: Modifier = Modifier,
) {
    val spans = remember(text) { OrbitLogic.parseRichText(text) }
    val simple = spans.size == 1 && !spans[0].bold && !spans[0].italic && !spans[0].code && !spans[0].codeBlock
    if (simple) {
        OrbitText(text, style = style, color = color, modifier = modifier)
    } else {
        val annotated = buildAnnotatedString {
            spans.forEach { span ->
                when {
                    span.codeBlock -> {
                        if (length > 0) append("\n")
                        withStyle(SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp)) {
                            append(span.text.trim())
                        }
                        append("\n")
                    }
                    else -> withStyle(
                        SpanStyle(
                            fontWeight = if (span.bold) FontWeight.Bold else null,
                            fontStyle = if (span.italic) FontStyle.Italic else null,
                            fontFamily = if (span.code) FontFamily.Monospace else null,
                            background = if (span.code) color.copy(alpha = 0.14f) else Color.Unspecified,
                        ),
                    ) { append(span.text) }
                }
            }
        }
        Text(annotated, style = style, color = color, modifier = modifier)
    }
}

@Composable
fun ReplyQuote(ref: ReplyRef, mine: Boolean, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) {
    val c = Orbit.colors
    val fg = if (mine) Color.White else c.text
    val bg = if (mine) Color.White.copy(alpha = 0.14f) else c.surface3
    val bar = if (mine) Color.White.copy(alpha = 0.5f) else c.cobaltText
    Row(
        modifier
            .fillMaxWidth()
            .clip(OrbitShapes.poll)
            .background(bg)
            .height(44.dp)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClickLabel = "Go to replied message", onClick = onClick) else Modifier),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(bar))
        Column(Modifier.padding(horizontal = 8.dp, vertical = 5.dp)) {
            OrbitText(ref.authorName, style = Orbit.type.metaMedium, color = if (mine) Color.White else c.cobaltText, maxLines = 1)
            OrbitText(
                ref.preview,
                style = Orbit.type.meta,
                color = fg.copy(alpha = 0.7f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun BubbleMeta(
    message: Message,
    mine: Boolean,
    modifier: Modifier = Modifier,
    onRetry: () -> Unit = {},
) {
    val c = Orbit.colors
    val color = if (mine) Color.White.copy(alpha = 0.78f) else if (c.isDark) c.text2 else c.text3
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        if (message.editedAt != null) {
            OrbitText("Edited ", style = Orbit.type.caption, color = color)
        }
        OrbitText(message.sentAt, style = Orbit.type.tabular(Orbit.type.caption), color = color, maxLines = 1)
        if (mine) {
            Spacer(Modifier.width(4.dp))
            when (message.status) {
                MessageStatus.SENDING -> OrbitIcon(Glyph.Clock, "Sending", size = 13.dp, tint = color)
                MessageStatus.SENT -> OrbitIcon(Glyph.Check, "Sent", size = 14.dp, tint = color)
                MessageStatus.DELIVERED -> OrbitIcon(Glyph.CheckDouble, "Delivered", size = 15.dp, tint = color.copy(alpha = 0.7f))
                MessageStatus.READ -> OrbitIcon(Glyph.CheckDouble, "Read", size = 15.dp, tint = Color.White)
                MessageStatus.FAILED -> Row(
                    Modifier
                        .clip(OrbitShapes.pill)
                        .clickable(role = Role.Button, onClick = onRetry)
                        .padding(horizontal = 4.dp, vertical = 1.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OrbitIcon(Glyph.Warn, null, size = 13.dp, tint = Color.White)
                    Spacer(Modifier.width(3.dp))
                    OrbitText("Tap to retry", style = Orbit.type.caption, color = Color.White)
                }
            }
        }
    }
}

@Composable
fun PollCard(
    poll: Poll,
    enabled: Boolean,
    onVote: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val canVote = enabled && !poll.closed
    val total = poll.totalVotes
    Column(
        modifier
            .widthIn(max = 300.dp)
            .fillMaxWidth()
            .clip(OrbitShapes.media)
            .background(c.surface2)
            .padding(12.dp),
    ) {
        OrbitText(poll.question, style = Orbit.type.body.copy(fontWeight = FontWeight.SemiBold), color = c.text)
        Spacer(Modifier.height(10.dp))
        poll.options.forEach { option ->
            val selected = option.id in poll.myVotes
            val percent = OrbitLogic.pollPercent(option.votes, total)
            val isWinner = poll.closed && option.votes == poll.options.maxOf { it.votes }
            Box(
                Modifier
                    .fillMaxWidth()
                    .padding(bottom = 6.dp)
                    .heightIn(min = 48.dp)
                    .clip(OrbitShapes.poll)
                    .border(1.dp, c.hairline, OrbitShapes.poll)
                    .then(
                        if (canVote) {
                            Modifier.clickable(role = Role.Button) {
                                haptics.confirm()
                                onVote(option.id)
                            }
                        } else Modifier
                    )
                    .semantics {
                        contentDescription = "${option.label}, $percent percent${if (selected) ", selected" else ""}"
                    },
            ) {
                // Optimistic fill from start
                if (total > 0) {
                    Box(Modifier.matchParentSize()) {
                        Box(
                            Modifier
                                .fillMaxWidth((percent / 100f).coerceIn(0f, 1f))
                                .fillMaxHeight()
                                .background(c.cobaltTint),
                        )
                    }
                }
                if (selected) {
                    Box(Modifier.matchParentSize()) {
                        Box(Modifier.width(2.dp).fillMaxHeight().background(c.cobaltText))
                    }
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PollSelector(selected = selected, multiple = poll.multiple, closed = poll.closed)
                    Spacer(Modifier.width(10.dp))
                    OrbitText(
                        option.label,
                        style = Orbit.type.bodySm.copy(fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal),
                        color = c.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (selected || isWinner) {
                        OrbitIcon(Glyph.Check, "Selected", size = 16.dp, tint = c.cobaltText)
                        Spacer(Modifier.width(4.dp))
                    }
                    OrbitText(
                        "$percent%",
                        style = Orbit.type.tabular(Orbit.type.caption),
                        color = if (selected) c.cobaltTintText else c.text2,
                        maxLines = 1,
                    )
                }
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            OrbitText(
                if (poll.closed) "${OrbitLogic.badgeLabel(total)} votes, Closed" else "${OrbitLogic.badgeLabel(total)} votes, ends in ${poll.closesIn}",
                style = Orbit.type.tabular(Orbit.type.caption),
                color = c.text2,
                modifier = Modifier.weight(1f),
            )
            if (poll.multiple) OrbitText("Multiple choice", style = Orbit.type.caption, color = c.text3)
        }
    }
}

@Composable
private fun PollSelector(selected: Boolean, multiple: Boolean, closed: Boolean) {
    val c = Orbit.colors
    val shape = if (multiple) OrbitShapes.tail else CircleShape
    Box(
        Modifier
            .size(18.dp)
            .clip(shape)
            .background(if (selected) c.cobalt else Color.Transparent)
            .border(1.5.dp, if (selected) c.cobalt else c.outline, shape),
        contentAlignment = Alignment.Center,
    ) {
        if (selected) {
            OrbitIcon(Glyph.Check, null, size = 12.dp, tint = c.onCobalt)
        } else if (closed) {
            // empty box marks closed state
            Spacer(Modifier.size(6.dp))
        }
    }
}

@Composable
private fun VoiceNoteContent(
    voice: VoiceNote,
    mine: Boolean,
    onToggle: () -> Unit,
    onSeek: (Float) -> Unit,
    onSpeed: () -> Unit,
) {
    val c = Orbit.colors
    val fg = if (mine) Color.White else c.text
    val played = if (mine) Color.White else c.cobaltText
    val rest = if (mine) Color.White.copy(alpha = 0.45f) else if (c.isDark) c.text2 else c.text3
    Row(
        Modifier.width(248.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(48.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClickLabel = if (voice.playing) "Pause voice note" else "Play voice note", onClick = onToggle)
                .semantics { contentDescription = if (voice.playing) "Pause voice note" else "Play voice note" },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(if (mine) Color.White else c.cobalt),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(
                    if (voice.playing) Glyph.Pause else Glyph.Play,
                    null,
                    size = 18.dp,
                    tint = if (mine) c.cobaltText else c.onCobalt,
                )
            }
        }
        val bars = voice.bars
        Canvas(
            Modifier
                .weight(1f)
                .height(36.dp)
                .pointerInput(voice.durMs) {
                    detectTapGestures { offset ->
                        onSeek((offset.x / size.width).coerceIn(0f, 1f))
                    }
                }
                .pointerInput(voice.durMs) {
                    detectHorizontalDragGestures { change, _ ->
                        change.consume()
                        onSeek((change.position.x / size.width).coerceIn(0f, 1f))
                    }
                },
        ) {
            val barW = 2.dp.toPx()
            val gap = (size.width - barW * bars.size) / (bars.size - 1).coerceAtLeast(1)
            bars.forEachIndexed { i, level ->
                val x = i * (barW + gap)
                val h = size.height * (0.25f + level * 0.75f)
                val top = (size.height - h) / 2f
                drawRoundRect(rest, Offset(x, top), Size(barW, h), CornerRadius(barW / 2, barW / 2))
                val playedEnd = size.width * voice.progress
                if (x < playedEnd) {
                    val w = (playedEnd - x).coerceAtMost(barW)
                    drawRoundRect(played, Offset(x, top), Size(w, h), CornerRadius(barW / 2, barW / 2))
                }
            }
        }
        Spacer(Modifier.width(6.dp))
        Column(horizontalAlignment = Alignment.End) {
            OrbitText(
                voice.label,
                style = Orbit.type.tabular(Orbit.type.caption),
                color = fg.copy(alpha = 0.85f),
                maxLines = 1,
            )
            if (voice.progress > 0f) {
                OrbitText(
                    "${(voice.durMs * voice.progress / 1000).toInt()}s",
                    style = Orbit.type.tabular(Orbit.type.caption),
                    color = fg.copy(alpha = 0.6f),
                    maxLines = 1,
                )
            }
        }
        Box(
            Modifier
                .heightIn(min = 40.dp)
                .widthIn(min = 44.dp)
                .clip(OrbitShapes.pill)
                .clickable(role = Role.Button, onClickLabel = "Playback speed", onClick = onSpeed)
                .semantics { contentDescription = "Playback speed ${voice.speed}x" },
            contentAlignment = Alignment.Center,
        ) {
            OrbitText(
                if (voice.speed == 1f) "1x" else "${voice.speed}x",
                style = Orbit.type.tabular(Orbit.type.caption),
                color = fg.copy(alpha = 0.85f),
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun ReelCardBubbleContent(
    reel: Reel?,
    reelId: String,
    caption: String,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    Column(modifier) {
        Box(
            Modifier
                .width(168.dp)
                .height(298.dp)
                .clip(OrbitShapes.media)
                .clickable(role = Role.Button, onClickLabel = "Open reel", onClick = { onOpen(reelId) })
                .semantics { contentDescription = "Reel${reel?.let { ", " + it.caption } ?: ""}" },
        ) {
            OrbitImage(
                photo = reel?.poster ?: "reel_golden",
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                shape = OrbitShapes.media,
            )
            Box(
                Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .clip(OrbitShapes.pill)
                    .background(Color(0x990A0B0D))
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            ) {
                OrbitText("Reel", style = Orbit.type.caption, color = Color.White)
            }
            Box(
                Modifier
                    .align(Alignment.Center)
                    .size(48.dp)
                    .clip(CircleShape)
                    .background(Color(0x990A0B0D)),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(Glyph.Play, null, size = 26.dp, tint = Color.White)
            }
        }
        if (caption.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            OrbitText(caption, style = Orbit.type.bodySm, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun MediaBubbleContent(
    photos: List<String>,
    kind: MessageKind,
    onOpen: (Int) -> Unit,
) {
    if (photos.isEmpty()) return
    if (kind == MessageKind.ALBUM && photos.size > 1) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            photos.chunked(2).forEachIndexed { rowIndex, rowPhotos ->
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    rowPhotos.forEachIndexed { colIndex, photo ->
                        val index = rowIndex * 2 + colIndex
                        OrbitImage(
                            photo = photo,
                            contentDescription = "Photo ${index + 1} of ${photos.size}",
                            modifier = Modifier
                                .size(114.dp)
                                .clickable(role = Role.Button, onClickLabel = "Open photo") { onOpen(index) },
                            shape = OrbitShapes.media,
                        )
                    }
                }
            }
        }
    } else {
        OrbitImage(
            photo = photos.first(),
            contentDescription = "Photo",
            modifier = Modifier
                .width(232.dp)
                .height(240.dp)
                .clickable(role = Role.Button, onClickLabel = "Open photo") { onOpen(0) },
            shape = OrbitShapes.media,
        )
    }
}

@Composable
fun MessageBubble(
    message: Message,
    chat: Chat,
    users: Map<String, OrbitUser>,
    reels: Map<String, Reel>,
    density: BubbleDensity,
    tailCorner: Boolean,
    showSenderName: Boolean = false,
    highlighted: Boolean,
    onSwipeReply: () -> Unit,
    onLongPress: () -> Unit,
    onDoubleTap: () -> Unit,
    onVote: (String) -> Unit,
    onRetry: () -> Unit,
    onOpenReel: (String) -> Unit,
    onOpenMedia: (List<String>, Int) -> Unit,
    onVoiceToggle: () -> Unit,
    onVoiceSeek: (Float) -> Unit,
    onVoiceSpeed: () -> Unit,
    onReactionTap: (String) -> Unit,
    onReplyTap: (String) -> Unit = {},
    onOpenThread: (Message) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val mine = message.isMine
    val offsetX = remember(message.id) { Animatable(0f) }
    var armed by remember(message.id) { mutableFloatStateOf(0f) }
    val armPx = with(LocalDensity.current) { 72.dp.toPx() }
    val maxTranslate = with(LocalDensity.current) { 96.dp.toPx() }
    val shape = OrbitShapes.bubble(mine, tailCorner)
    val verticalPad = if (density == BubbleDensity.COMPACT) 6.dp else 8.dp

    val flash = remember(message.id) { Animatable(0f) }
    var burstTick by remember(message.id) { mutableIntStateOf(0) }
    LaunchedEffect(highlighted, reduced) {
        if (highlighted) {
            flash.snapTo(1f)
            if (!reduced) flash.animateTo(0f, tween(900)) else flash.snapTo(1f)
        } else {
            flash.snapTo(0f)
        }
    }

    val bubbleBg = when (message.kind) {
        MessageKind.POLL, MessageKind.LOCATION, MessageKind.CONTACT, MessageKind.DOCUMENT, MessageKind.STICKER -> Color.Transparent
        else -> if (mine) c.cobalt else c.surface2
    }
    val textColor = if (mine) Color.White else c.text
    val senderName = if (message.isSystem) "" else users[message.authorId]?.name ?: chat.title.orEmpty()

    Column(modifier.fillMaxWidth()) {
        // Sender name for group chats (incoming only, first of group handled by caller via tail spacing)
        if (chat.kind == "group" && !mine && !message.isSystem && showSenderName) {
            OrbitText(
                senderName,
                style = Orbit.type.metaMedium,
                color = c.text2,
                modifier = Modifier.padding(start = 46.dp, bottom = 4.dp),
            )
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!mine) {
                SwipeReplyHint(progress = { (offsetX.value / armPx).coerceIn(0f, 1f) }, mirrored = false)
            }
            Box(
                Modifier
                    .widthIn(max = 292.dp)
                    .graphicsLayer { translationX = offsetX.value }
                    .then(
                        if (message.kind in setOf(MessageKind.POLL, MessageKind.LOCATION, MessageKind.CONTACT, MessageKind.DOCUMENT, MessageKind.STICKER)) Modifier else Modifier
                            .drawBehind {
                                if (flash.value > 0f) {
                                    drawRoundRect(
                                        color = c.cobaltTint.copy(alpha = 0.55f * flash.value),
                                        cornerRadius = CornerRadius(20.dp.toPx(), 20.dp.toPx()),
                                    )
                                }
                            }
                            .clip(shape)
                            .background(bubbleBg)
                            .then(
                                if (message.kind == MessageKind.ALBUM || message.kind == MessageKind.IMAGE || message.kind == MessageKind.REEL || message.kind == MessageKind.VOICE) {
                                    Modifier.padding(4.dp)
                                } else Modifier
                            ),
                    )
                    .then(
                        if (!message.isSystem && message.kind != MessageKind.POLL) {
                            Modifier.pointerInput(message.id) {
                                detectTapGestures(
                                    onDoubleTap = {
                                        burstTick += 1
                                        onDoubleTap()
                                    },
                                    onLongPress = {
                                        haptics.medium()
                                        onLongPress()
                                    },
                                )
                            }
                        } else Modifier,
                    )
                    .then(
                        if (message.canSwipeReply && !message.isSystem) {
                            Modifier.pointerInput(message.id, mine, reduced) {
                                val sign = if (mine) -1f else 1f
                                detectHorizontalDragGestures(
                                    onHorizontalDrag = { change, dragAmount ->
                                        change.consume()
                                        val current = offsetX.value * sign
                                        var next = current + dragAmount * sign
                                        // resistance .45 past arm threshold
                                        val translated = if (next > armPx) armPx + (next - armPx) * 0.45f else next
                                        next = translated.coerceIn(-20f, maxTranslate * 1.3f)
                                        if (next >= armPx && armed == 0f) {
                                            armed = 1f
                                            haptics.tick()
                                        } else if (next < armPx - 12f && armed == 1f) {
                                            armed = 0f
                                        }
                                        scope.launch { offsetX.snapTo(next * sign) }
                                    },
                                    onDragEnd = {
                                        val shouldReply = offsetX.value * sign >= armPx
                                        armed = 0f
                                        if (shouldReply) onSwipeReply()
                                        scope.launch {
                                            offsetX.animateTo(0f, OrbitMotion.d3(reduced))
                                        }
                                    },
                                    onDragCancel = {
                                        armed = 0f
                                        scope.launch { offsetX.animateTo(0f, OrbitMotion.d3(reduced)) }
                                    },
                                )
                            }
                        } else Modifier,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                when (message.kind) {
                    MessageKind.POLL -> {
                        message.poll?.let { PollCard(it, enabled = chat.capabilities.vote && chat.capabilities.poll, onVote = onVote) }
                    }
                    MessageKind.DELETED -> {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = verticalPad)) {
                            OrbitText(
                                message.body,
                                style = Orbit.type.body.copy(fontStyle = FontStyle.Italic),
                                color = if (mine) Color.White.copy(alpha = 0.7f) else c.text3,
                            )
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(top = 2.dp), onRetry)
                        }
                    }
                    MessageKind.ALBUM, MessageKind.IMAGE -> {
                        Column(Modifier.padding(2.dp)) {
                            if (message.viewOnce) {
                                Column(
                                    Modifier
                                        .width(232.dp)
                                        .height(160.dp)
                                        .clip(OrbitShapes.media)
                                        .background(c.surface3)
                                        .clickable(role = Role.Button, onClickLabel = "View once photo") { onOpenMedia(message.photos, 0) },
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.Center,
                                ) {
                                    OrbitIcon(Glyph.Eye, null, size = 32.dp, tint = c.cobaltText)
                                    Spacer(Modifier.height(8.dp))
                                    OrbitText("View once photo", style = Orbit.type.bodyMedium, color = c.text)
                                    OrbitText("Tap to view, then it disappears", style = Orbit.type.caption, color = c.text2)
                                }
                            } else {
                                MediaBubbleContent(message.photos, message.kind, onOpen = { idx -> onOpenMedia(message.photos, idx) })
                            }
                            if (message.body.isNotBlank()) {
                                OrbitText(message.body, style = Orbit.type.body, color = textColor, modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp))
                            }
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp, vertical = 2.dp), onRetry)
                        }
                    }
                    MessageKind.REEL -> {
                        Column(Modifier.padding(2.dp)) {
                            ReelCardBubbleContent(
                                reel = message.reelId?.let { reels[it] },
                                reelId = message.reelId ?: "r1",
                                caption = message.body,
                                onOpen = onOpenReel,
                            )
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp, vertical = 2.dp), onRetry)
                        }
                    }
                    MessageKind.VOICE -> {
                        Column(Modifier.padding(horizontal = 2.dp, vertical = 2.dp)) {
                            VoiceNoteContent(
                                voice = message.voice ?: VoiceNote(),
                                mine = mine,
                                onToggle = onVoiceToggle,
                                onSeek = onVoiceSeek,
                                onSpeed = onVoiceSpeed,
                            )
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp, vertical = 2.dp), onRetry)
                        }
                    }
                    MessageKind.STORY_REPLY -> {
                        Column(Modifier.padding(horizontal = 10.dp, vertical = verticalPad)) {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(OrbitShapes.poll)
                                    .background(if (mine) Color.White.copy(alpha = 0.14f) else c.surface3)
                                    .padding(6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(Modifier.width(3.dp).height(32.dp).clip(OrbitShapes.pill).background(if (mine) Color.White.copy(alpha = 0.5f) else c.cobaltText))
                                Spacer(Modifier.width(8.dp))
                                OrbitImage(
                                    photo = message.photos.firstOrNull() ?: "story_david",
                                    contentDescription = null,
                                    modifier = Modifier.size(36.dp),
                                    shape = OrbitShapes.small,
                                )
                                Spacer(Modifier.width(8.dp))
                                Column {
                                    OrbitText("Story reply", style = Orbit.type.metaMedium, color = if (mine) Color.White else c.cobaltText)
                                    OrbitText("Your story", style = Orbit.type.caption, color = (if (mine) Color.White else c.text).copy(alpha = 0.7f))
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            OrbitText(message.body, style = Orbit.type.body, color = textColor)
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(top = 2.dp), onRetry)
                        }
                    }
                    MessageKind.LOCATION -> {
                        Column(Modifier.widthIn(max = 292.dp)) {
                            OrbitLocationCard(
                                location = message.location ?: LocationData("Old Town Square", "Prague 1, Czechia"),
                                onOpenMap = { onLongPress() },
                            )
                            Spacer(Modifier.height(4.dp))
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp), onRetry)
                        }
                    }
                    MessageKind.CONTACT -> {
                        Column(Modifier.widthIn(max = 292.dp)) {
                            OrbitContactCard(
                                contact = message.contact ?: ContactData("Mira Horáková", "+420 601 234 567", "MH", 1, "@mira"),
                                onMessage = { onLongPress() },
                            )
                            Spacer(Modifier.height(4.dp))
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp), onRetry)
                        }
                    }
                    MessageKind.DOCUMENT -> {
                        Column(Modifier.widthIn(max = 292.dp)) {
                            OrbitDocumentCard(
                                document = message.document ?: DocumentData("Trip notes.pdf", "248 KB"),
                                onOpen = { onLongPress() },
                                onDownload = { onRetry() },
                            )
                            Spacer(Modifier.height(4.dp))
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp), onRetry)
                        }
                    }
                    MessageKind.STICKER -> {
                        Column(horizontalAlignment = if (mine) Alignment.End else Alignment.Start, modifier = Modifier.padding(4.dp)) {
                            Text(message.sticker ?: "🦊", fontSize = 64.sp)
                            BubbleMeta(message, mine, Modifier.align(Alignment.End).padding(horizontal = 6.dp), onRetry)
                        }
                    }
                    MessageKind.TEXT -> {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = verticalPad)) {
                            if (message.forwardedFrom != null) {
                                OrbitText("Forwarded from ${message.forwardedFrom}", style = Orbit.type.caption, color = (if (mine) Color.White else c.text2).copy(alpha = 0.8f))
                                Spacer(Modifier.height(2.dp))
                            }
                            if (message.replyTo != null) {
                                ReplyQuote(message.replyTo, mine, onClick = { onReplyTap(message.replyTo.id) })
                                Spacer(Modifier.height(6.dp))
                            }
                            RichText(message.body, color = textColor, style = Orbit.type.body, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                            if (message.linkPreview != null) {
                                Spacer(Modifier.height(6.dp))
                                OrbitLinkPreview(preview = message.linkPreview, onDark = mine)
                            }
                            if (message.scheduledFor != null) {
                                Spacer(Modifier.height(4.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    OrbitIcon(Glyph.Clock, null, size = 13.dp, tint = (if (mine) Color.White else c.text2).copy(alpha = 0.85f))
                                    Spacer(Modifier.width(4.dp))
                                    OrbitText("Scheduled for ${message.scheduledFor}", style = Orbit.type.caption, color = (if (mine) Color.White else c.text2).copy(alpha = 0.85f))
                                }
                            }
                            Spacer(Modifier.height(2.dp))
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                if (message.threadCount > 0) {
                                    Row(
                                        Modifier
                                            .clip(OrbitShapes.pill)
                                            .clickable(role = Role.Button, onClickLabel = "Open thread") { onOpenThread(message) }
                                            .padding(end = 8.dp, top = 2.dp, bottom = 2.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        OrbitIcon(Glyph.Chats, null, size = 13.dp, tint = if (mine) Color.White else c.cobaltText)
                                        Spacer(Modifier.width(4.dp))
                                        OrbitText(
                                            "${message.threadCount} ${if (message.threadCount == 1) "reply" else "replies"}",
                                            style = Orbit.type.caption, color = if (mine) Color.White else c.cobaltText,
                                        )
                                    }
                                    Spacer(Modifier.weight(1f))
                                }
                                BubbleMeta(message, mine, Modifier, onRetry)
                            }
                        }
                    }
                }
                // Heart burst on double tap (one orchestrated moment per conversation)
                HeartBurst(
                    trigger = burstTick,
                    reducedMotion = reduced,
                    tint = Color.White,
                    size = 72,
                    modifier = Modifier.align(Alignment.Center),
                )
            }
            if (mine) {
                SwipeReplyHint(progress = { (-offsetX.value / armPx).coerceIn(0f, 1f) }, mirrored = true)
            }
        }
        if (message.reactions.isNotEmpty()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .offset(y = (-10).dp)
                    .padding(horizontal = 8.dp),
                horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
            ) {
                message.reactions.forEach { reaction ->
                    ReactionPill(reaction, onClick = { onReactionTap(reaction.emoji) })
                }
            }
            Spacer(Modifier.height(2.dp))
        }
    }
}

@Composable
private fun SwipeReplyHint(progress: () -> Float, mirrored: Boolean) {
    val c = Orbit.colors
    val p = progress()
    if (p > 0.02f) {
        Box(
            Modifier
                .padding(horizontal = 4.dp)
                .size(32.dp)
                .graphicsLayer {
                    alpha = p.coerceIn(0f, 1f)
                    val s = 0.6f + 0.5f * p.coerceIn(0f, 1.1f)
                    scaleX = s
                    scaleY = s
                }
                .clip(CircleShape)
                .background(c.surface3),
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(Glyph.Share, null, size = 16.dp, tint = c.cobaltText, modifier = if (mirrored) Modifier.graphicsLayer { rotationZ = 180f } else Modifier)
        }
    } else {
        Spacer(Modifier.width(0.dp))
    }
}

@Composable
fun ReactionPill(reaction: Reaction, onClick: () -> Unit) {
    val c = Orbit.colors
    Box(
        Modifier
            .height(48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "Reaction ${reaction.emoji}, ${reaction.count}${if (reaction.me) ", yours" else ""}" },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .height(32.dp)
                .clip(OrbitShapes.pill)
                .background(if (reaction.me) c.cobaltTint else c.surface)
                .border(1.dp, if (reaction.me) c.cobaltText.copy(alpha = 0.4f) else c.hairline, OrbitShapes.pill)
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(reaction.emoji, fontSize = 14.sp)
            if (reaction.count > 1) {
                Spacer(Modifier.width(4.dp))
                OrbitText(reaction.count.toString(), style = Orbit.type.tabular(Orbit.type.caption), color = c.text)
            }
        }
    }
}

@Composable
fun HeartBurst(
    trigger: Int,
    reducedMotion: Boolean,
    tint: Color,
    size: Int,
    modifier: Modifier = Modifier,
) {
    if (trigger <= 0) return
    val scale = remember(trigger) { Animatable(0.4f) }
    val alpha = remember(trigger) { Animatable(1f) }
    LaunchedEffect(trigger) {
        if (reducedMotion) {
            scale.snapTo(1f)
            alpha.animateTo(0f, tween(120))
        } else {
            scale.animateTo(1.2f, tween(160))
            scale.animateTo(1f, tween(110))
            alpha.animateTo(0f, tween(180))
        }
    }
    Box(modifier.size(size.dp), contentAlignment = Alignment.Center) {
        OrbitIcon(
            Glyph.Heart,
            null,
            size = size.dp,
            tint = tint,
            filled = true,
            modifier = Modifier.graphicsLayer {
                scaleX = scale.value
                scaleY = scale.value
                this.alpha = alpha.value
            },
        )
    }
}

@Composable
fun TypingBubble(reducedMotion: Boolean, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    val shape = OrbitShapes.bubble(mine = false, tailCorner = true)
    Row(
        modifier
            .height(36.dp)
            .widthIn(min = 52.dp)
            .clip(shape)
            .background(c.surface2)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (reducedMotion) {
            OrbitText("typing…", style = Orbit.type.caption, color = c.cobaltText)
        } else {
            val transition = rememberInfiniteTransition(label = "typing")
            for (i in 0 until 3) {
                val y by transition.animateFloat(
                    initialValue = 0f,
                    targetValue = -4f,
                    animationSpec = infiniteRepeatable(
                        animation = tween(600),
                        repeatMode = RepeatMode.Reverse,
                        initialStartOffset = StartOffset(i * 140),
                    ),
                    label = "dot$i",
                )
                Box(
                    Modifier
                        .size(6.dp)
                        .graphicsLayer { translationY = y.dp.toPx() }
                        .clip(CircleShape)
                        .background(c.text3),
                )
            }
        }
    }
}

@Composable
fun DatePill(text: String, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    Box(modifier.fillMaxWidth().padding(vertical = 6.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .clip(OrbitShapes.pill)
                .background(c.surface2)
                .padding(horizontal = 10.dp, vertical = 4.dp),
        ) {
            OrbitText(text, style = Orbit.type.caption, color = c.text2)
        }
    }
}

@Composable
fun SystemNotice(text: String, modifier: Modifier = Modifier) {
    OrbitText(
        text,
        style = Orbit.type.caption,
        color = Orbit.colors.text3,
        modifier = modifier.fillMaxWidth().padding(vertical = 6.dp),
        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
    )
}

/** Long-press context menu + quick reaction tray (surface r20, e2, pops d5). */
@Composable
fun ReactionTrayOverlay(
    message: Message,
    canDelete: Boolean,
    onReact: (String) -> Unit,
    onReply: () -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
    onEdit: (() -> Unit)? = null,
    onCopy: (() -> Unit)? = null,
    onForward: (() -> Unit)? = null,
    onInfo: (() -> Unit)? = null,
    onPin: (() -> Unit)? = null,
    onThread: (() -> Unit)? = null,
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
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClickLabel = "Dismiss menu",
                onClick = onDismiss,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .padding(24.dp)
                .graphicsLayer {
                    val s = 0.85f + 0.15f * pop.value
                    scaleX = s
                    scaleY = s
                    alpha = pop.value
                }
                .e2(OrbitShapes.bubble)
                .clip(OrbitShapes.bubble)
                .background(c.surface)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                )
                .heightIn(max = 520.dp)
                .verticalScroll(androidx.compose.foundation.rememberScrollState())
                .padding(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.padding(horizontal = 4.dp)) {
                QuickReactions.forEach { emoji ->
                    Box(
                        Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .clickable(role = Role.Button) {
                                onReact(emoji)
                                onDismiss()
                            }
                            .semantics { contentDescription = "React with $emoji" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(emoji, fontSize = 22.sp)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.hairline).padding(horizontal = 8.dp))
            if (message.canSwipeReply) {
                TrayAction(Glyph.Share, "Reply", onClick = { onReply(); onDismiss() })
            }
            if (onEdit != null && message.isMine && message.kind == MessageKind.TEXT) {
                TrayAction(Glyph.Edit, "Edit", onClick = { onEdit(); onDismiss() })
            }
            if (onCopy != null && message.body.isNotBlank()) {
                TrayAction(Glyph.Doc, "Copy text", onClick = { onCopy(); onDismiss() })
            }
            if (onForward != null) {
                TrayAction(Glyph.Share, "Forward", onClick = { onForward(); onDismiss() })
            }
            if (onThread != null && message.kind == MessageKind.TEXT) {
                TrayAction(Glyph.Chats, "Reply in thread", onClick = { onThread(); onDismiss() })
            }
            if (onPin != null) {
                TrayAction(Glyph.Pin, if (message.pinned) "Unpin message" else "Pin message", onClick = { onPin(); onDismiss() })
            }
            if (onInfo != null) {
                TrayAction(Glyph.Info, "Message info", onClick = { onInfo(); onDismiss() })
            }
            if (message.isMine && canDelete && message.kind != MessageKind.DELETED) {
                TrayAction(Glyph.Trash, "Delete", danger = true, onClick = { onDelete(); onDismiss() })
            }
            if (message.status == MessageStatus.FAILED && message.isMine) {
                TrayAction(Glyph.Refresh, "Retry", onClick = { onDismiss() })
            }
        }
    }
}

@Composable
private fun TrayAction(glyph: Glyph, label: String, danger: Boolean = false, onClick: () -> Unit) {
    val c = Orbit.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OrbitIcon(glyph, null, size = 20.dp, tint = if (danger) c.danger else c.text2)
        Spacer(Modifier.width(10.dp))
        OrbitText(label, style = Orbit.type.label, color = if (danger) c.danger else c.text)
    }
}
