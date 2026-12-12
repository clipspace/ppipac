//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.ppipac.android.data.auth.SessionState
import dev.ppipac.android.ui.chat.ChatScreen
import dev.ppipac.android.ui.chats.ChatListScreen
import dev.ppipac.android.ui.login.LoginScreen
import dev.ppipac.android.ui.login.UnlockScreen
import dev.ppipac.android.ui.theme.PpipacPalette

@Composable
fun PpipacRoot(viewModel: AppViewModel) {
    val session by viewModel.session.collectAsStateWithLifecycle()
    val chats by viewModel.chats.collectAsStateWithLifecycle()
    val connection by viewModel.connection.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val notice by viewModel.notice.collectAsStateWithLifecycle()

    var openChatId by rememberSaveable { mutableStateOf<String?>(null) }
    val snackbar = remember { SnackbarHostState() }

    LaunchedEffect(notice) {
        val message = notice
        if (message != null) {
            snackbar.showSnackbar(message)
            viewModel.consumeNotice()
        }
    }
    LaunchedEffect(session) {
        if (session !is SessionState.Ready) openChatId = null
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(PpipacPalette.ground),
    ) {
        when (val current = session) {
            SessionState.Loading -> BootScreen()

            is SessionState.SignedOut -> LoginScreen(
                initialServerUrl = current.serverUrl,
                error = current.error,
                busy = busy,
                onSignIn = viewModel::login,
            )

            is SessionState.Locked -> UnlockScreen(
                username = current.user.username,
                secretKind = current.secretKind,
                error = current.error,
                busy = busy,
                onUnlock = viewModel::unlock,
                onSignOut = viewModel::logout,
            )

            is SessionState.Ready -> {
                val chatId = openChatId
                if (chatId == null) {
                    ChatListScreen(
                        state = chats,
                        connection = connection,
                        serverUrl = current.serverUrl,
                        onOpenChat = { openChatId = it.id },
                        onRefresh = viewModel::refreshChats,
                        onLogout = viewModel::logout,
                    )
                } else {
                    val chat = chats.chats.firstOrNull { it.id == chatId }
                    val chatState by viewModel.chatState(chatId).collectAsStateWithLifecycle()
                    ChatScreen(
                        chatId = chatId,
                        chat = chat,
                        state = chatState,
                        userId = current.user.id,
                        serverUrl = current.serverUrl,
                        connection = connection,
                        onBack = { openChatId = null },
                        onOpen = viewModel::openChat,
                        onClose = viewModel::closeChat,
                        onLoadOlder = { viewModel.loadOlder(chatId) },
                        onSend = { viewModel.sendMessage(chatId, it) },
                        onReact = { messageId, emoji ->
                            viewModel.toggleReaction(chatId, messageId, emoji)
                        },
                        onComposerChanged = { viewModel.onComposerChanged(chatId, it) },
                    )
                }
            }
        }

        SnackbarHost(
            hostState = snackbar,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(16.dp),
        )
    }
}

@Composable
private fun BootScreen() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = "ppipac",
                style = MaterialTheme.typography.displayLarge,
                color = PpipacPalette.text,
            )
            Spacer(Modifier.height(18.dp))
            CircularProgressIndicator(
                color = PpipacPalette.accent,
                strokeWidth = 2.dp,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}
