package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

data class OrbitComment(
    val id: String,
    val name: String,
    val initials: String,
    val colorKey: Int,
    val text: String,
    val time: String,
    val likes: Int = 0,
    val liked: Boolean = false,
)

val SampleComments = listOf(
    OrbitComment("c1", "Mira Horáková", "MH", 1, "That light is unreal. Which trail is this?", "2 h", 6, true),
    OrbitComment("c2", "Tomáš Král", "TK", 2, "Adding it to the weekend list.", "1 h", 2),
    OrbitComment("c3", "Petra Nová", "PN", 5, "The framing is so calm.", "42 min", 4),
)

/** Comments sheet body: caption, comment list with like toggles, and inline composer. */
@Composable
fun OrbitCommentsSheet(
    post: Post,
    author: OrbitUser?,
    modifier: Modifier = Modifier,
    initialComments: List<OrbitComment> = SampleComments,
    onSend: (String) -> Unit = {},
    onClose: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val comments = remember(post.id) { mutableStateListOf<OrbitComment>().apply { addAll(initialComments) } }
    var draft by remember(post.id) { mutableStateOf("") }
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            OrbitText("Comments", style = Orbit.type.title, color = c.text, modifier = Modifier.weight(1f))
            OrbitText("${post.comments + comments.size - initialComments.size}", style = Orbit.type.tabular(Orbit.type.caption), color = c.text3)
            if (onClose != null) {
                Spacer(Modifier.width(4.dp))
                OrbitIconButton(Glyph.Close, "Close comments", onClick = onClose, iconSize = 20.dp, tint = c.text2)
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            OrbitAvatar(author?.initials ?: "OR", author?.colorKey ?: 1, 32.dp)
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                OrbitText(author?.name ?: "Orbit", style = Orbit.type.metaMedium, color = c.text)
                OrbitText(post.caption, style = Orbit.type.bodySm, color = c.text, maxLines = 3)
            }
        }
        Spacer(Modifier.height(10.dp))
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 240.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(comments, key = { it.id }) { comment ->
                Row(Modifier.fillMaxWidth()) {
                    OrbitAvatar(comment.initials, comment.colorKey, 36.dp)
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OrbitText(comment.name, style = Orbit.type.metaMedium, color = c.text)
                            Spacer(Modifier.width(6.dp))
                            OrbitText(comment.time, style = Orbit.type.caption, color = c.text3)
                        }
                        OrbitText(comment.text, style = Orbit.type.bodySm, color = c.text)
                    }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        OrbitIconButton(
                            Glyph.Heart, if (comment.liked) "Unlike comment" else "Like comment",
                            onClick = {
                                haptics.tick()
                                val idx = comments.indexOfFirst { it.id == comment.id }
                                if (idx >= 0) {
                                    val old = comments[idx]
                                    comments[idx] = old.copy(
                                        liked = !old.liked,
                                        likes = old.likes + if (old.liked) -1 else 1,
                                    )
                                }
                            },
                            iconSize = 18.dp,
                            tint = if (comment.liked) c.danger else c.text3,
                            filled = comment.liked,
                            size = 40.dp,
                        )
                        if (comment.likes > 0) OrbitText("${comment.likes}", style = Orbit.type.tabular(Orbit.type.caption), color = c.text3)
                    }
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            OrbitAvatar("AN", 3, 32.dp)
            Spacer(Modifier.width(8.dp))
            OrbitTextField(
                value = draft, onValueChange = { draft = it },
                placeholder = "Add a comment", modifier = Modifier.weight(1f),
                shape = OrbitShapes.pill,
            )
            Spacer(Modifier.width(4.dp))
            OrbitIconButton(
                Glyph.Send, "Post comment",
                onClick = {
                    val text = draft.trim()
                    if (text.isNotEmpty()) {
                        haptics.confirm()
                        comments.add(0, OrbitComment("local_${System.currentTimeMillis()}", "Adam Novák", "AN", 3, text, "now"))
                        onSend(text)
                        draft = ""
                    }
                },
                tint = if (draft.isNotBlank()) c.cobaltText else c.text3,
            )
        }
    }
}
