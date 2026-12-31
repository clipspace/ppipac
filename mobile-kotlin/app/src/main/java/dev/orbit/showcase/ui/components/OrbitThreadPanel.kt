package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.MessageStatus
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Slack-style thread panel: parent message snippet, reply list and inline reply
 * composer. Stateless except for its own draft; new replies append locally and
 * are reported via [onSend].
 */
@Composable
fun OrbitThreadPanel(
    parent: Message,
    modifier: Modifier = Modifier,
    users: Map<String, OrbitUser> = emptyMap(),
    initialReplies: List<Message> = emptyList(),
    onSend: (String) -> Unit = {},
    onClose: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    val replies = remember(parent.id) { mutableStateListOf<Message>().apply { addAll(initialReplies) } }
    var draft by remember(parent.id) { mutableStateOf("") }
    val parentName = users[parent.authorId]?.name ?: if (parent.isMine) "You" else "Orbit"
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            OrbitText("Thread", style = Orbit.type.title, color = c.text, modifier = Modifier.weight(1f))
            if (replies.isNotEmpty()) {
                OrbitText("${replies.size} ${if (replies.size == 1) "reply" else "replies"}", style = Orbit.type.caption, color = c.text3)
                Spacer(Modifier.width(8.dp))
            }
            if (onClose != null) OrbitIconButton(Glyph.Close, "Close thread", onClick = onClose, iconSize = 20.dp, tint = c.text2)
        }
        Spacer(Modifier.height(8.dp))
        Column(Modifier.fillMaxWidth().clip(OrbitShapes.poll).background(c.surface2).padding(10.dp)) {
            OrbitText(parentName, style = Orbit.type.metaMedium, color = c.cobaltText, maxLines = 1)
            OrbitText(parent.body.ifBlank { "Attachment" }, style = Orbit.type.bodySm, color = c.text, maxLines = 2)
        }
        Spacer(Modifier.height(8.dp))
        if (replies.isEmpty()) {
            OrbitText("No replies yet. Start the thread.", style = Orbit.type.caption, color = c.text3, modifier = Modifier.padding(vertical = 8.dp))
        } else {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 200.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(replies, key = { it.id }) { reply ->
                    Row {
                        OrbitAvatar(users[reply.authorId]?.initials ?: "ME", users[reply.authorId]?.colorKey ?: 3, 28.dp)
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                OrbitText(users[reply.authorId]?.name ?: "You", style = Orbit.type.metaMedium, color = c.text)
                                Spacer(Modifier.width(6.dp))
                                OrbitText(reply.sentAt, style = Orbit.type.caption, color = c.text3)
                            }
                            OrbitText(reply.body, style = Orbit.type.bodySm, color = c.text)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            OrbitTextField(
                value = draft, onValueChange = { draft = it },
                placeholder = "Reply in thread", modifier = Modifier.weight(1f),
                shape = OrbitShapes.pill,
            )
            Spacer(Modifier.width(4.dp))
            OrbitIconButton(
                Glyph.Send, "Send thread reply",
                onClick = {
                    val text = draft.trim()
                    if (text.isNotEmpty()) {
                        replies += Message(
                            id = "thread_${System.currentTimeMillis()}", clientId = "tc", chatId = parent.chatId,
                            authorId = Message.ME, body = text, status = MessageStatus.SENT, sentAt = "now",
                        )
                        onSend(text)
                        draft = ""
                    }
                },
                tint = if (draft.isNotBlank()) c.cobaltText else c.text3,
            )
        }
    }
}
