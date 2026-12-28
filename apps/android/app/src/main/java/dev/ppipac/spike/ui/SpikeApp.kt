package dev.ppipac.spike.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

/**
 * Three screens, no navigation library: the route lives in the view model.
 * A real port would want a `NavHost` and deep links; the spike does not.
 */
@Composable
fun SpikeApp(viewModel: SpikeViewModel, modifier: Modifier = Modifier) {
    val state = viewModel.state
    var showHud by remember { mutableStateOf(false) }
    val toggleHud = { showHud = !showHud }
    val dialogHost = rememberDialogHost()

    // System back leaves the conversation before it leaves the app, like the
    // router does in the Expo client.
    BackHandler(enabled = state.route is Route.Chat) { viewModel.back() }

    // App foreground wakes the offline outbox (and retries a failed persist),
    // as OutboxBridge's AppState `active` listener does.
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> viewModel.onForeground()
                Lifecycle.Event.ON_STOP -> viewModel.onBackground()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    PpipacDialogHost(dialogHost) {
        Crossfade(targetState = state.route, animationSpec = tween(160), label = "route") { route ->
            when (route) {
                Route.Connect -> ConnectScreen(
                    state = state,
                    onConnect = viewModel::connect,
                    onLookAround = viewModel::lookAround,
                    onToggleHud = toggleHud,
                    showHud = showHud,
                    modifier = modifier,
                )

                Route.Inbox -> InboxScreen(
                    state = state,
                    onOpenChat = viewModel::openChat,
                    onRefresh = viewModel::refreshInbox,
                    onMarkAllRead = viewModel::markAllRead,
                    onDismissMarkAllStatus = viewModel::dismissMarkAllStatus,
                    onRetryConnection = viewModel::retryConnection,
                    onToggleHud = toggleHud,
                    showHud = showHud,
                    modifier = modifier,
                )

                is Route.Chat -> ChatScreen(
                    route = route,
                    state = state,
                    onBack = viewModel::back,
                    onDraft = viewModel::updateDraft,
                    onViewOnce = viewModel::updateViewOnce,
                    onSend = viewModel::send,
                    onAttachPhotos = viewModel::attachPhotos,
                    onAttachFiles = viewModel::attachFiles,
                    onRemoveStaged = viewModel::removeStaged,
                    onOpenMedia = viewModel::openMedia,
                    onVotePoll = viewModel::votePoll,
                    onClosePoll = viewModel::closePoll,
                    onCreatePoll = viewModel::createPoll,
                    onLoadOlder = viewModel::loadOlder,
                    onChatResumed = viewModel::onChatResumed,
                    onCheckStaleHead = viewModel::refreshStaleHead,
                    onRetry = viewModel::retryMessage,
                    onPinMessage = viewModel::pinMessage,
                    onUnpinPinned = viewModel::unpinPinned,
                    onUnpinMessage = viewModel::unpinMessage,
                    onJumpToPinned = viewModel::jumpToPinnedMessage,
                    onRetryConnection = viewModel::retryConnection,
                    onToggleHud = toggleHud,
                    showHud = showHud,
                    modifier = modifier,
                )
            }
        }
    }
}
