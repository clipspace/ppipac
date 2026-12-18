package dev.ppipac.spike.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.Realtime
import dev.ppipac.spike.data.colorForKey
import dev.ppipac.spike.data.inboxTime
import dev.ppipac.spike.data.initials
import dev.ppipac.spike.data.offlineEmptyCopy
import dev.ppipac.spike.data.planMarkAllRead
import dev.ppipac.spike.data.rowMarks
import dev.ppipac.spike.data.rowPreviewText
import dev.ppipac.spike.data.rowUnread
import dev.ppipac.spike.data.truncate
import dev.ppipac.spike.data.unreadBadgeLabel

/** Screen 2: the inbox, one row per chat, newest activity first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(
    state: UiState,
    onOpenChat: (Chat) -> Unit,
    onRefresh: () -> Unit,
    onMarkAllRead: () -> Unit,
    onDismissMarkAllStatus: () -> Unit,
    onRetryConnection: () -> Unit,
    onToggleHud: () -> Unit,
    showHud: Boolean,
    modifier: Modifier = Modifier,
) {
    val insets by rememberInsets()
    var fabOpen by remember { mutableStateOf(false) }
    var confirmMarkAll by remember { mutableStateOf(false) }
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = Ppipac.ground,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = {
                    Column(
                        modifier = Modifier.pointerInput(Unit) {
                            detectTapGestures(onLongPress = { onToggleHud() })
                        },
                    ) {
                        Text("ppipac", style = MaterialTheme.typography.headlineSmall, color = Ppipac.text)
                        Text(
                            text = if (state.demo) "fixture data · no server" else when (state.connection) {
                                Realtime.State.Open -> "live"
                                Realtime.State.Connecting -> "connecting…"
                                Realtime.State.Closed -> "offline · retrying"
                                Realtime.State.Idle -> ""
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = if (state.connection == Realtime.State.Open) Ppipac.success else Ppipac.muted,
                        )
                    }
                },
                actions = {
                    ConnectionDot(state.connection)
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Ppipac.ground,
                    titleContentColor = Ppipac.text,
                ),
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            Column(Modifier.fillMaxSize()) {
                if (state.offline) {
                    OfflineBanner(
                        snapshot = state.connectivity,
                        checking = state.checkingConnection,
                        onRetry = onRetryConnection,
                        modifier = Modifier
                            .padding(horizontal = 16.dp)
                            .padding(top = 8.dp),
                    )
                }
                state.markAllStatus?.let { status ->
                    InboxStatusNotice(
                        status = status,
                        onDismiss = onDismissMarkAllStatus,
                        modifier = Modifier
                            .padding(horizontal = 20.dp)
                            .padding(vertical = 10.dp),
                    )
                }
                Box(Modifier.weight(1f)) {
                    when {
                        state.chats.isNotEmpty() -> {
                            // One driver for the first paint, as the inbox screen's
                            // shared value: a row mounted later sees 1 and stays still.
                            val entrance = remember { Animatable(0f) }
                            LaunchedEffect(Unit) {
                                if (entrance.value == 0f) entrance.animateTo(1f, tween(260))
                            }
                            LazyColumn(Modifier.fillMaxSize()) {
                                itemsIndexed(state.chats, key = { _, chat -> chat.id }) { index, chat ->
                                    ChatRow(
                                        chat = chat,
                                        entrance = entrance.value,
                                        entranceIndex = index,
                                        showDivider = index < state.chats.lastIndex,
                                        onClick = { onOpenChat(chat) },
                                    )
                                }
                            }
                        }
                        state.loadingChats -> LoadingBlock("Loading chats…")
                        state.offline -> OfflineEmpty(onRefresh)
                        else -> EmptyInbox(state.failure, onRefresh)
                    }
                }
            }
            if (showHud) {
                InsetsHud(insets, 0.dp, Modifier.align(Alignment.TopEnd))
            }
            InboxFab(
                open = fabOpen,
                onToggle = { fabOpen = !fabOpen },
                onMarkAllRead = {
                    fabOpen = false
                    confirmMarkAll = true
                },
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 16.dp, bottom = 18.dp),
            )
        }
    }
    if (confirmMarkAll) {
        val dialog = remember { planMarkAllRead() }
        AlertDialog(
            onDismissRequest = { confirmMarkAll = false },
            title = { Text(dialog.title) },
            text = { Text(dialog.message) },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    confirmMarkAll = false
                    onMarkAllRead()
                }) { Text(dialog.confirm.label) }
            },
            dismissButton = {
                androidx.compose.material3.TextButton(onClick = { confirmMarkAll = false }) {
                    Text(dialog.cancel.label)
                }
            },
            containerColor = Ppipac.surface,
            titleContentColor = Ppipac.text,
            textContentColor = Ppipac.mutedStrong,
        )
    }
}

/**
 * The inbox receipt line from `index.tsx`: a `signal` notice (accent rule,
 * body ink) on success and `danger` on failure, with a Dismiss action.
 * `Notice` in `components/ui/notice.tsx` is the frame.
 */
@Composable
private fun InboxStatusNotice(
    status: MarkAllStatus,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val rule = if (status.success) Ppipac.accent else Ppipac.danger
    val ink = if (status.success) Ppipac.text else Ppipac.danger
    Row(
        modifier = modifier
            .fillMaxWidth()
            .drawBehind { drawRect(color = rule, size = Size(2.dp.toPx(), size.height)) }
            .padding(start = 12.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = status.text,
            style = MaterialTheme.typography.bodySmall,
            color = ink,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier = Modifier
                .heightIn(min = 48.dp)
                .clickable(onClick = onDismiss)
                .padding(horizontal = 12.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Dismiss",
                style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Medium),
                color = Ppipac.text,
            )
        }
    }
}

/**
 * The inbox speed-dial from `components/fab-menu.tsx`: a 60 dp signal FAB
 * that unfolds 48 dp action pills upward. Only "Mark all as read" is ported;
 * the other RN entries belong to unported rows (clip pal, new direct, add apps).
 */
@Composable
private fun InboxFab(
    open: Boolean,
    onToggle: () -> Unit,
    onMarkAllRead: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (open) {
            Surface(
                onClick = onMarkAllRead,
                shape = RoundedCornerShape(24.dp),
                color = Ppipac.ground,
                border = BorderStroke(0.5.dp, Ppipac.rule),
                shadowElevation = 3.dp,
                modifier = Modifier.semantics { contentDescription = "Mark all as read" },
            ) {
                Row(
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .padding(horizontal = 18.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    FabChecksGlyph()
                    Text(
                        text = "Mark all as read",
                        style = MaterialTheme.typography.bodyLarge,
                        color = Ppipac.text,
                    )
                }
            }
        }
        Surface(
            onClick = onToggle,
            shape = CircleShape,
            color = Ppipac.accent,
            shadowElevation = 6.dp,
            modifier = Modifier
                .size(60.dp)
                .semantics {
                    contentDescription = if (open) "Close the action menu" else "Open the action menu"
                },
        ) {
            Box(contentAlignment = Alignment.Center) {
                FabGlyph(open = open)
            }
        }
    }
}

/** The FAB's paperclip and close cross, from `components/ui/icons.tsx`. */
@Composable
private fun FabGlyph(open: Boolean) {
    Canvas(Modifier.size(26.dp)) {
        val scale = size.width / 24f
        val stroke = 1.6f * scale
        // `colors.paper` is the palette ground: dark ink on the accent FAB.
        val ink = Ppipac.ground
        if (open) {
            drawLine(
                ink,
                Offset(6f * scale, 6f * scale),
                Offset(18f * scale, 18f * scale),
                strokeWidth = stroke,
                cap = StrokeCap.Round,
            )
            drawLine(
                ink,
                Offset(18f * scale, 6f * scale),
                Offset(6f * scale, 18f * scale),
                strokeWidth = stroke,
                cap = StrokeCap.Round,
            )
        } else {
            val clip = Path().apply {
                moveTo(20f * scale, 11f * scale)
                lineTo(12.5f * scale, 18.5f * scale)
                cubicTo(
                    10.7f * scale, 20.1f * scale,
                    7.9f * scale, 20.1f * scale,
                    6.1f * scale, 18.5f * scale,
                )
                cubicTo(
                    4.3f * scale, 16.7f * scale,
                    4.3f * scale, 13.9f * scale,
                    6.1f * scale, 12.1f * scale,
                )
                lineTo(14f * scale, 4f * scale)
                cubicTo(
                    15.1f * scale, 2.9f * scale,
                    17f * scale, 2.9f * scale,
                    18.1f * scale, 4f * scale,
                )
                cubicTo(
                    19.2f * scale, 5.1f * scale,
                    19.2f * scale, 7f * scale,
                    18.1f * scale, 8.1f * scale,
                )
                lineTo(10.1f * scale, 16.1f * scale)
                cubicTo(
                    9.4f * scale, 16.8f * scale,
                    8.3f * scale, 16.8f * scale,
                    7.6f * scale, 16.1f * scale,
                )
                cubicTo(
                    6.9f * scale, 15.4f * scale,
                    6.9f * scale, 14.3f * scale,
                    7.6f * scale, 13.6f * scale,
                )
                lineTo(15f * scale, 6.2f * scale)
            }
            drawPath(clip, ink, style = Stroke(width = stroke, cap = StrokeCap.Round))
        }
    }
}

/** The double check `checks` icon from `components/ui/icons.tsx`. */
@Composable
private fun FabChecksGlyph() {
    Canvas(Modifier.size(20.dp)) {
        val scale = size.width / 24f
        val stroke = 1.6f * scale
        val first = Path().apply {
            moveTo(2f * scale, 12f * scale)
            lineTo(6f * scale, 16f * scale)
            lineTo(14f * scale, 8f * scale)
        }
        val second = Path().apply {
            moveTo(10f * scale, 15f * scale)
            lineTo(11f * scale, 16f * scale)
            lineTo(21f * scale, 6f * scale)
        }
        drawPath(first, Ppipac.text, style = Stroke(width = stroke, cap = StrokeCap.Round))
        drawPath(second, Ppipac.text, style = Stroke(width = stroke, cap = StrokeCap.Round))
    }
}

@Composable
private fun ConnectionDot(state: Realtime.State) {
    val transition = rememberInfiniteTransition(label = "dot")
    val pulse by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "pulse",
    )
    val color = when (state) {
        Realtime.State.Open -> Ppipac.success
        Realtime.State.Connecting -> Ppipac.accent
        else -> Ppipac.edge
    }
    Box(
        Modifier
            .padding(end = 20.dp)
            .size(8.dp)
            .alpha(if (state == Realtime.State.Connecting) pulse else 1f)
            .background(color, CircleShape),
    )
}

/**
 * `chat-row.tsx` in ppipac dark. The frame is `rowFrame(variant)`: a 72 dp
 * row with a 48 dp avatar, 16 dp inset and 12 dp vertical padding, a 16 sp
 * name, a 13.5 sp snippet and an 11 sp time. The source tag and the WhatsApp
 * chrome/`You:` overrides need multi-source or WhatsApp mode and stay with
 * rows 43/34; the group sender prefix is `row.senderPrefix`-gated, off here.
 */
@Composable
private fun ChatRow(
    chat: Chat,
    entrance: Float,
    entranceIndex: Int,
    showDivider: Boolean,
    onClick: () -> Unit,
) {
    // Eight rows is roughly one phone screen; beyond that the stagger would
    // only make the bottom of the list arrive late (RN caps the index at 8).
    val stagger = minOf(entranceIndex, 8) * 0.055f
    val progress = ((entrance - stagger) / (1f - stagger)).coerceIn(0f, 1f)
    val marks = chat.rowMarks()
    val unread = rowUnread(chat.muted, chat.unreadCount)
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .graphicsLayer {
                    alpha = progress
                    translationY = (1f - progress) * 10.dp.toPx()
                }
                .clickable(onClick = onClick)
                .heightIn(min = 72.dp)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Avatar(chat.id, chat.title)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Text(
                        text = chat.title,
                        fontSize = 16.sp,
                        lineHeight = 21.sp,
                        fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                        color = Ppipac.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Spacer(Modifier.weight(1f))
                    Text(
                        text = inboxTime(chat.lastMessageAt),
                        fontSize = 11.sp,
                        lineHeight = 15.4.sp,
                        // `row.unreadTime` is false in ppipac: the time keeps its ink.
                        color = Ppipac.muted,
                        maxLines = 1,
                    )
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    // Non-WhatsApp order: glyph, then receipt, then the snippet.
                    marks.glyph?.let { PreviewGlyph(it) }
                    marks.receipt?.let { PreviewReceipt(it) }
                    Text(
                        text = truncate(chat.rowPreviewText(), 90),
                        fontSize = 13.5.sp,
                        lineHeight = 18.sp,
                        color = Ppipac.muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (unread) UnreadBadge(chat.unreadCount)
                }
            }
        }
        // `row.divider` is on in ppipac: a hairline inset to the avatar's right edge.
        if (showDivider) {
            HorizontalDivider(
                modifier = Modifier.padding(start = 71.dp),
                thickness = 0.5.dp,
                color = Ppipac.rule,
            )
        }
    }
}

/** `ChatAvatar`: initials on the contact's stable colour (no photo loader yet). */
@Composable
private fun Avatar(chatId: String, title: String) {
    Box(
        Modifier
            .size(48.dp)
            .background(Color(android.graphics.Color.parseColor(colorForKey(chatId))), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = initials(title),
            fontSize = 17.28.sp,
            lineHeight = 21.12.sp,
            color = Ppipac.ground,
        )
    }
}

/** The inbox preview's leading glyph, drawn because icons-core has none of these. */
@Composable
private fun PreviewGlyph(name: String) {
    Canvas(Modifier.size(12.dp)) {
        val ink = Ppipac.muted
        val stroke = size.width * 0.09f
        when (name) {
            "image" -> {
                drawRoundRect(
                    color = ink,
                    topLeft = Offset(size.width * 0.08f, size.height * 0.12f),
                    size = Size(size.width * 0.84f, size.height * 0.76f),
                    cornerRadius = androidx.compose.ui.geometry.CornerRadius(size.width * 0.12f),
                    style = Stroke(width = stroke),
                )
                drawCircle(ink, radius = size.width * 0.08f, center = Offset(size.width * 0.32f, size.height * 0.36f))
                val mountains = Path().apply {
                    moveTo(size.width * 0.14f, size.height * 0.8f)
                    lineTo(size.width * 0.4f, size.height * 0.48f)
                    lineTo(size.width * 0.56f, size.height * 0.66f)
                    lineTo(size.width * 0.68f, size.height * 0.54f)
                    lineTo(size.width * 0.86f, size.height * 0.8f)
                }
                drawPath(mountains, ink, style = Stroke(width = stroke, cap = StrokeCap.Round))
            }
            "video" -> {
                drawRoundRect(
                    color = ink,
                    topLeft = Offset(size.width * 0.08f, size.height * 0.16f),
                    size = Size(size.width * 0.84f, size.height * 0.68f),
                    cornerRadius = androidx.compose.ui.geometry.CornerRadius(size.width * 0.14f),
                    style = Stroke(width = stroke),
                )
                drawPlay(ink)
            }
            "audio" -> {
                drawLine(
                    ink,
                    start = Offset(size.width * 0.56f, size.height * 0.2f),
                    end = Offset(size.width * 0.56f, size.height * 0.7f),
                    strokeWidth = stroke,
                    cap = StrokeCap.Round,
                )
                drawLine(
                    ink,
                    start = Offset(size.width * 0.56f, size.height * 0.2f),
                    end = Offset(size.width * 0.8f, size.height * 0.16f),
                    strokeWidth = stroke,
                    cap = StrokeCap.Round,
                )
                drawLine(
                    ink,
                    start = Offset(size.width * 0.8f, size.height * 0.16f),
                    end = Offset(size.width * 0.8f, size.height * 0.36f),
                    strokeWidth = stroke,
                    cap = StrokeCap.Round,
                )
                drawCircle(ink, radius = size.width * 0.13f, center = Offset(size.width * 0.43f, size.height * 0.72f))
            }
            "document" -> {
                val page = Path().apply {
                    moveTo(size.width * 0.2f, size.height * 0.1f)
                    lineTo(size.width * 0.62f, size.height * 0.1f)
                    lineTo(size.width * 0.8f, size.height * 0.3f)
                    lineTo(size.width * 0.8f, size.height * 0.9f)
                    lineTo(size.width * 0.2f, size.height * 0.9f)
                    close()
                }
                drawPath(page, ink, style = Stroke(width = stroke))
                drawLine(ink, Offset(size.width * 0.32f, size.height * 0.48f), Offset(size.width * 0.68f, size.height * 0.48f), stroke, StrokeCap.Round)
                drawLine(ink, Offset(size.width * 0.32f, size.height * 0.68f), Offset(size.width * 0.58f, size.height * 0.68f), stroke, StrokeCap.Round)
            }
            "sticker" -> {
                drawRoundRect(
                    color = ink,
                    topLeft = Offset(size.width * 0.1f, size.height * 0.1f),
                    size = Size(size.width * 0.8f, size.height * 0.8f),
                    cornerRadius = androidx.compose.ui.geometry.CornerRadius(size.width * 0.24f),
                    style = Stroke(width = stroke),
                )
                drawCircle(ink, radius = size.width * 0.07f, center = Offset(size.width * 0.64f, size.height * 0.56f))
            }
            "poll" -> {
                val widths = listOf(0.55f, 0.75f, 0.42f)
                widths.forEachIndexed { index, width ->
                    val y = size.height * (0.25f + index * 0.25f)
                    drawLine(
                        ink,
                        Offset(size.width * 0.12f, y),
                        Offset(size.width * (0.12f + width), y),
                        strokeWidth = stroke,
                        cap = StrokeCap.Round,
                    )
                }
            }
        }
    }
}

private fun DrawScope.drawPlay(ink: Color) {
    val triangle = Path().apply {
        moveTo(size.width * 0.42f, size.height * 0.34f)
        lineTo(size.width * 0.66f, size.height * 0.5f)
        lineTo(size.width * 0.42f, size.height * 0.66f)
        close()
    }
    drawPath(triangle, ink)
}

/** One check for `sent`, two for `read`; `read` is the accent in ppipac dark. */
@Composable
private fun PreviewReceipt(kind: String) {
    val ink = if (kind == "read") Ppipac.accent else Ppipac.muted
    Canvas(Modifier.size(12.dp)) {
        val stroke = size.width * 0.11f
        if (kind == "read") drawCheck(ink, stroke, shift = -0.12f)
        drawCheck(ink, stroke, shift = if (kind == "read") 0.1f else 0f)
    }
}

private fun DrawScope.drawCheck(ink: Color, stroke: Float, shift: Float) {
    val path = Path().apply {
        moveTo(size.width * (0.16f + shift), size.height * 0.52f)
        lineTo(size.width * (0.4f + shift), size.height * 0.76f)
        lineTo(size.width * (0.84f + shift), size.height * 0.26f)
    }
    drawPath(path, ink, style = Stroke(width = stroke, cap = StrokeCap.Round))
}

@Composable
private fun UnreadBadge(count: Int) {
    // `chat-row.tsx`: min 21 dp square-ish pill, 6 dp side padding, radius half
    // its height, accent fill and accent ink, 11 sp semibold.
    Surface(shape = RoundedCornerShape(10.5.dp), color = Ppipac.accent) {
        Box(
            Modifier
                .height(21.dp)
                .widthIn(min = 21.dp)
                .padding(horizontal = 6.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = unreadBadgeLabel(count),
                style = MaterialTheme.typography.labelSmall.copy(
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.sp,
                ),
                color = Ppipac.accentInk,
            )
        }
    }
}

@Composable
private fun EmptyInbox(failure: String?, onRefresh: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = failure ?: "No chats yet",
            style = MaterialTheme.typography.bodyLarge,
            color = if (failure != null) Ppipac.danger else Ppipac.muted,
        )
        Spacer(Modifier.height(14.dp))
        Text(
            text = "Tap to reload",
            style = MaterialTheme.typography.labelLarge,
            color = Ppipac.accent,
            modifier = Modifier.clickable(onClick = onRefresh),
        )
    }
}

/**
 * Why the inbox is empty while offline. It must not say the account is empty:
 * the device simply has no cache from the last sync.
 */
@Composable
private fun OfflineEmpty(onRefresh: () -> Unit) {
    val copy = offlineEmptyCopy()
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = copy.title,
            style = MaterialTheme.typography.bodyLarge,
            color = Ppipac.text,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = copy.body,
            style = MaterialTheme.typography.bodyMedium,
            color = Ppipac.muted,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        Spacer(Modifier.height(14.dp))
        Text(
            text = "Try again",
            style = MaterialTheme.typography.labelLarge,
            color = Ppipac.accent,
            modifier = Modifier.clickable(onClick = onRefresh),
        )
    }
}

@Composable
fun LoadingBlock(label: String) {
    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        WavyIndicator(color = Ppipac.accent, track = Ppipac.raised)
        Spacer(Modifier.height(14.dp))
        Text(label, style = MaterialTheme.typography.bodySmall, color = Ppipac.muted)
    }
}

@Composable
fun WavyIndicator(color: Color, track: Color) {
    androidx.compose.material3.CircularProgressIndicator(
        modifier = Modifier.size(32.dp),
        color = color,
        trackColor = track,
        strokeWidth = 3.dp,
    )
}
