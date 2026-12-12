//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import dev.ppipac.android.AppContainer
import dev.ppipac.android.data.ChatUiState
import dev.ppipac.android.data.ChatsState
import dev.ppipac.android.data.RepoEvent
import dev.ppipac.android.data.api.describeApiError
import dev.ppipac.android.data.auth.SessionState
import dev.ppipac.android.data.realtime.ConnectionStatus
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class AppViewModel(private val container: AppContainer) : ViewModel() {

    val session: StateFlow<SessionState> = container.session.state
    val chats: StateFlow<ChatsState> = container.repository.chats
    val connection: StateFlow<ConnectionStatus> = container.repository.connection

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice.asStateFlow()

    private val typingJobs = ConcurrentHashMap<String, Job>()

    init {
        viewModelScope.launch {
            container.session.restore()
        }
        viewModelScope.launch {
            session.collect { state ->
                when (state) {
                    is SessionState.Ready -> {
                        val token = container.session.tokenNow()
                        if (token != null) {
                            container.repository.start(state.serverUrl, token, state.user.id)
                        }
                    }
                    is SessionState.SignedOut -> {
                        container.repository.stop()
                        container.repository.clearData()
                    }
                    is SessionState.Locked -> container.repository.stop()
                    SessionState.Loading -> Unit
                }
            }
        }
        viewModelScope.launch {
            container.repository.events.collect { event ->
                when (event) {
                    RepoEvent.VaultLocked -> container.session.lockLocally()
                    is RepoEvent.Notice -> _notice.value = event.message
                }
            }
        }
    }

    fun login(serverUrl: String, username: String, password: String) {
        if (_busy.value) return
        viewModelScope.launch {
            _busy.value = true
            try {
                container.session.login(serverUrl, username, password)
            } finally {
                _busy.value = false
            }
        }
    }

    fun unlock(secret: String) {
        if (_busy.value) return
        viewModelScope.launch {
            _busy.value = true
            try {
                container.session.unlock(secret)
            } finally {
                _busy.value = false
            }
        }
    }

    fun logout() {
        viewModelScope.launch {
            _busy.value = true
            try {
                container.session.logout()
            } finally {
                _busy.value = false
            }
        }
    }

    fun refreshChats() = container.repository.loadChats()

    fun openChat(chatId: String) = container.repository.openChat(chatId)

    fun closeChat(chatId: String) = container.repository.closeChat(chatId)

    fun loadOlder(chatId: String) = container.repository.loadOlder(chatId)

    fun chatState(chatId: String): StateFlow<ChatUiState> = container.repository.stateFor(chatId)

    fun sendMessage(chatId: String, text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            try {
                container.repository.sendMessage(chatId, trimmed)
                container.repository.sendTyping(chatId, false)
            } catch (error: Throwable) {
                _notice.value = describeApiError(error)
            }
        }
    }

    fun toggleReaction(chatId: String, messageId: String, emoji: String) {
        viewModelScope.launch {
            try {
                container.repository.toggleReaction(chatId, messageId, emoji)
            } catch (error: Throwable) {
                _notice.value = describeApiError(error)
            }
        }
    }

    /** Debounced typing signal; the server ignores it when the source cannot type. */
    fun onComposerChanged(chatId: String, text: String) {
        typingJobs.remove(chatId)?.cancel()
        typingJobs[chatId] = viewModelScope.launch {
            if (text.isEmpty()) {
                delay(200)
                runCatching { container.repository.sendTyping(chatId, false) }
                return@launch
            }
            delay(400)
            runCatching { container.repository.sendTyping(chatId, true) }
            delay(2_500)
            runCatching { container.repository.sendTyping(chatId, false) }
        }
    }

    fun markRead(chatId: String) = container.repository.markRead(chatId)

    fun consumeNotice() {
        _notice.value = null
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T =
            AppViewModel(container) as T
    }
}
