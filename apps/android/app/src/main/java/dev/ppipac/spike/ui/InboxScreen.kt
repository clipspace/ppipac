package dev.ppipac.spike.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.Realtime
import dev.ppipac.spike.data.inboxTime
import dev.ppipac.spike.data.offlineEmptyCopy
import dev.ppipac.spike.data.unreadBadgeLabel

/** Screen 2: the inbox, one row per chat, newest activity first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(
    state: UiState,
    onOpenChat: (Chat) -> Unit,
    onRefresh: () -> Unit,
    onRetryConnection: () -> Unit,
    onToggleHud: () -> Unit,
    showHud: Boolean,
    modifier: Modifier = Modifier,
) {
    val insets by rememberInsets()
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
                Box(Modifier.weight(1f)) {
                    when {
                        state.chats.isNotEmpty() -> LazyColumn(Modifier.fillMaxSize()) {
                            items(state.chats, key = { it.id }) { chat ->
                                ChatRow(chat, onClick = { onOpenChat(chat) })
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
        }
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

@Composable
private fun ChatRow(chat: Chat, onClick: () -> Unit) {
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClick = onClick)
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Avatar(chat.title)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = chat.title,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = if (chat.unreadCount > 0) FontWeight.SemiBold else FontWeight.Normal,
                        color = Ppipac.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (chat.muted) {
                        Spacer(Modifier.width(6.dp))
                        MutedBell()
                    }
                    Spacer(Modifier.weight(1f))
                    Text(
                        text = inboxTime(chat.lastMessageAt),
                        style = MaterialTheme.typography.labelSmall,
                        // `row.unreadTime` is false in ppipac: the time keeps its ink.
                        color = Ppipac.muted,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = chat.preview.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ppipac.muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (chat.unreadCount > 0) {
                        Spacer(Modifier.width(6.dp))
                        UnreadBadge(chat.unreadCount)
                    }
                }
            }
        }
        HorizontalDivider(
            modifier = Modifier.padding(start = 74.dp, end = 20.dp),
            thickness = 0.5.dp,
            color = Ppipac.rule,
        )
    }
}

@Composable
private fun Avatar(title: String) {
    val initial = title.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?"
    Box(
        Modifier
            .size(44.dp)
            .background(Ppipac.raised, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = initial,
            style = MaterialTheme.typography.headlineSmall.copy(fontSize = 18.sp),
            color = Ppipac.mutedStrong,
        )
    }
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

/** A slashed disc: the mute mark, drawn so the spike needs no icon pack. */
@Composable
private fun MutedBell() {
    Canvas(Modifier.size(11.dp)) {
        val stroke = size.width * 0.11f
        drawCircle(
            color = Ppipac.muted,
            radius = size.minDimension / 2 - stroke,
            style = androidx.compose.ui.graphics.drawscope.Stroke(width = stroke),
        )
        drawLine(
            color = Ppipac.muted,
            start = Offset(size.width * 0.12f, size.height * 0.88f),
            end = Offset(size.width * 0.88f, size.height * 0.12f),
            strokeWidth = stroke,
            cap = StrokeCap.Round,
        )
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
