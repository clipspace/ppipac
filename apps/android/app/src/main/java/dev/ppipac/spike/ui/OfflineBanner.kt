package dev.ppipac.spike.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.dp
import dev.ppipac.spike.data.ConnectivitySnapshot
import dev.ppipac.spike.data.ConnectivityState
import dev.ppipac.spike.data.OutboxCounts
import dev.ppipac.spike.data.offlineBanner
import dev.ppipac.spike.data.outboxCounts

/**
 * One calm line while the server cannot be reached, translated from
 * `components/offline-banner.tsx` and the `notice` component's `offline` tone.
 *
 * It is derived from request outcomes, so it disappears by itself the moment
 * anything succeeds — including the retry below. It deliberately says nothing
 * about why; the surfaces that need a reason say it where the action was
 * attempted, with `offlineCopy`.
 */
@Composable
fun OfflineBanner(
    snapshot: ConnectivitySnapshot,
    checking: Boolean,
    outbox: OutboxCounts,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val offline = snapshot.state == ConnectivityState.Offline
    val queued = outbox.pending
    val locked = outbox.paused
    val waiting = queued + locked
    if (!offline && waiting == 0) return
    val queueLabel = when {
        queued > 0 -> if (queued == 1) {
            "1 message queued · sends when back online"
        } else {
            "$queued messages queued · sends when back online"
        }
        locked > 0 -> if (locked == 1) {
            "1 message waiting · unlock to send"
        } else {
            "$locked messages waiting · unlock to send"
        }
        else -> null
    }
    val actionLabel = when {
        checking -> "Checking…"
        waiting > 0 -> "Send now"
        else -> "Retry"
    }
    when {
        offline && queueLabel != null -> NoticeLine(
            text = queueLabel,
            offline = true,
            modifier = modifier,
            topLine = offlineBanner(snapshot.lastContactAt),
            action = {
                Text(
                    text = actionLabel,
                    style = MaterialTheme.typography.labelLarge,
                    color = Ppipac.text,
                    modifier = Modifier
                        .clickable(enabled = !checking, onClick = onRetry)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                )
            },
        )
        offline -> NoticeLine(
            text = offlineBanner(snapshot.lastContactAt),
            offline = true,
            modifier = modifier,
            action = {
                Text(
                    text = actionLabel,
                    style = MaterialTheme.typography.labelLarge,
                    color = Ppipac.text,
                    modifier = Modifier
                        .clickable(enabled = !checking, onClick = onRetry)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                )
            },
        )
        else -> NoticeLine(
            text = queueLabel.orEmpty(),
            offline = true,
            modifier = modifier,
            action = {
                Text(
                    text = actionLabel,
                    style = MaterialTheme.typography.labelLarge,
                    color = Ppipac.text,
                    modifier = Modifier
                        .clickable(enabled = !checking, onClick = onRetry)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                )
            },
        )
    }
}

/** The notice frame: a 2 dp left rule, 12 dp of lead-in and 2 dp of air. */
@Composable
fun NoticeLine(
    text: String,
    offline: Boolean,
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
    topLine: String? = null,
) {
    val color = if (offline) Ppipac.muted else Ppipac.danger
    Row(
        modifier = modifier
            .fillMaxWidth()
            .drawBehind { drawRect(color = color, size = Size(2.dp.toPx(), size.height)) }
            .padding(start = 12.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (topLine != null) {
            Column(Modifier.weight(1f)) {
                Text(
                    text = topLine,
                    style = MaterialTheme.typography.bodySmall,
                    color = Ppipac.success,
                )
                Text(
                    text = text,
                    style = MaterialTheme.typography.bodySmall,
                    color = Ppipac.text,
                )
            }
        } else {
            Text(
                text = text,
                style = MaterialTheme.typography.bodySmall,
                color = color,
                modifier = Modifier.weight(1f),
            )
        }
        action?.invoke()
    }
}
