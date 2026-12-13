//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.spike.ui

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier

/**
 * Three screens, no navigation library: the route lives in the view model.
 * A real port would want a `NavHost` and deep links; the spike does not.
 */
@Composable
fun SpikeApp(viewModel: SpikeViewModel, modifier: Modifier = Modifier) {
    val state = viewModel.state
    var showHud by remember { mutableStateOf(false) }
    val toggleHud = { showHud = !showHud }

    Crossfade(targetState = state.route, animationSpec = tween(160), label = "route") { route ->
        when (route) {
            Route.Connect -> ConnectScreen(
                state = state,
                onConnect = viewModel::connect,
                onToggleHud = toggleHud,
                showHud = showHud,
                modifier = modifier,
            )

            Route.Inbox -> InboxScreen(
                state = state,
                onOpenChat = viewModel::openChat,
                onRefresh = viewModel::refreshInbox,
                onToggleHud = toggleHud,
                showHud = showHud,
                modifier = modifier,
            )

            is Route.Chat -> ChatScreen(
                route = route,
                state = state,
                onBack = viewModel::back,
                onDraft = viewModel::updateDraft,
                onSend = viewModel::send,
                onLoadOlder = viewModel::loadOlder,
                onRetry = viewModel::retryFailed,
                onToggleHud = toggleHud,
                showHud = showHud,
                modifier = modifier,
            )
        }
    }
}
