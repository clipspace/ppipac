//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.ppipac.android.data.realtime.ConnectionStatus
import dev.ppipac.android.ui.theme.PpipacPalette

@Composable
fun ConnectionBadge(status: ConnectionStatus, modifier: Modifier = Modifier) {
    val (color, label) = when (status) {
        ConnectionStatus.Open -> PpipacPalette.success to "live"
        ConnectionStatus.Connecting -> PpipacPalette.accent to "connecting"
        ConnectionStatus.Idle -> PpipacPalette.muted to "offline"
        ConnectionStatus.Closed -> PpipacPalette.muted to "reconnecting"
        ConnectionStatus.Error -> PpipacPalette.danger to "offline"
    }
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(color),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = PpipacPalette.muted,
        )
    }
}

@Composable
fun Avatar(
    title: String,
    avatarUrl: String?,
    serverUrl: String?,
    size: Dp = 48.dp,
    modifier: Modifier = Modifier,
) {
    val model = rememberAvatarModel(avatarUrl, serverUrl)
    if (model != null) {
        AsyncImage(
            model = model,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = modifier
                .size(size)
                .clip(CircleShape)
                .background(PpipacPalette.raised),
        )
        return
    }
    Surface(
        modifier = modifier.size(size),
        shape = CircleShape,
        color = PpipacPalette.raised,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                text = initials(title),
                style = MaterialTheme.typography.labelLarge,
                color = PpipacPalette.accent,
            )
        }
    }
}

@Composable
private fun rememberAvatarModel(avatarUrl: String?, serverUrl: String?): String? =
    androidx.compose.runtime.remember(avatarUrl, serverUrl) {
        when {
            avatarUrl.isNullOrBlank() -> null
            avatarUrl.startsWith("http://") || avatarUrl.startsWith("https://") -> avatarUrl
            serverUrl.isNullOrBlank() -> null
            else -> serverUrl.trimEnd('/') + "/" + avatarUrl.trimStart('/')
        }
    }

fun initials(title: String): String {
    val words = title.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return "?"
    return words.take(2).mapNotNull { it.firstOrNull()?.uppercaseChar() }.joinToString("")
}

@Composable
fun ErrorBanner(message: String, onRetry: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    Surface(
        color = PpipacPalette.surface,
        shape = MaterialTheme.shapes.medium,
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Row(
            Modifier.padding(start = 14.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = PpipacPalette.danger,
                modifier = Modifier.weight(1f),
            )
            if (onRetry != null) {
                TextButton(onClick = onRetry) {
                    Text("Retry", color = PpipacPalette.accent)
                }
            }
        }
    }
}

@Composable
fun EmptyState(title: String, body: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            color = PpipacPalette.text,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = body,
            style = MaterialTheme.typography.bodyMedium,
            color = PpipacPalette.muted,
            maxLines = 4,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A hairline that stays visible on the graphite ground. */
@Composable
fun Hairline(modifier: Modifier = Modifier, color: Color = PpipacPalette.rule) {
    Box(
        modifier
            .fillMaxWidth()
            .height(1.dp)
            .background(color),
    )
}
